import { useEffect, useMemo, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { EmptyState } from '../components/StateNotice'
import { copyContentText } from '../utils/contentStudio'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  ComfyUiProbeResult,
  ComfyUiWorkflowTemplate,
  ContentStudioSnapshot,
  CrossModuleAssetPayload,
  StudioAppState,
} from '../types'

interface ComfyUiStudioViewProps {
  state?: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onDispatchAsset: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function extractPlaceholders(workflowJson: string): string[] {
  const keys = new Set<string>()
  const re = /\{\{([a-zA-Z0-9_]+)\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(workflowJson)) !== null) {
    if (m[1]) keys.add(m[1])
  }
  return [...keys]
}

/** ComfyUI 本地工作流引擎台：连接探测、Checkpoint/LoRA 自动枚举、模板参数化表单与结果出图。 */
export function ComfyUiStudioView({
  state,
  cs,
  busy,
  pendingAsset,
  onConsumeAsset,
  onRunAction,
  onDispatchAsset,
  onToast,
}: ComfyUiStudioViewProps) {
  const [baseUrl, setBaseUrl] = useState(() => cs.settings?.comfyui?.baseUrl || 'http://127.0.0.1:8188')
  const [templates, setTemplates] = useState<ComfyUiWorkflowTemplate[]>([])
  const [selectedTplId, setSelectedTplId] = useState('')
  const [workflowJson, setWorkflowJson] = useState('{}')
  const [probe, setProbe] = useState<ComfyUiProbeResult | null>(null)
  const [bindings, setBindings] = useState<Record<string, string>>({
    prompt: 'Studio product hero lighting, crisp details, 8k',
    negative_prompt: 'blurry, lowres, watermark',
    seed: '102488',
    checkpoint: cs.settings?.comfyui?.defaultCheckpoint || '',
    image: '',
  })
  const [outputs, setOutputs] = useState<string[]>([])
  const [lastStatus, setLastStatus] = useState('')

  useEffect(() => {
    void onRunAction('list_comfyui_templates', {}).then(res => {
      if (res.comfyTemplates && res.comfyTemplates.length > 0) {
        setTemplates(res.comfyTemplates)
        setSelectedTplId(res.comfyTemplates[0].id)
        setWorkflowJson(res.comfyTemplates[0].workflowJson)
      }
    })
  }, [])

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'comfyui-ref') return
    const imgTpl = templates.find(t => t.id === 'comfy-img2img-pose')
    if (imgTpl) {
      setSelectedTplId(imgTpl.id)
      setWorkflowJson(imgTpl.workflowJson)
    }
    setBindings(prev => ({ ...prev, image: pendingAsset.path || pendingAsset.dataUri || '' }))
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」填入 ComfyUI 姿态控制参数`, 'ok')
  }, [pendingAsset?.id, templates.length])

  const fields = useMemo(() => extractPlaceholders(workflowJson), [workflowJson])

  const runProbe = async () => {
    const res = await onRunAction('probe_comfyui', { baseUrl, allowLocal: true })
    if (res.comfyProbe) {
      setProbe(res.comfyProbe)
      if (res.comfyProbe.ok && res.comfyProbe.checkpoints.length > 0 && !bindings.checkpoint) {
        setBindings(prev => ({ ...prev, checkpoint: res.comfyProbe!.checkpoints[0] }))
      }
      onToast(res.comfyProbe.message, res.comfyProbe.ok ? 'ok' : 'error')
    }
  }

  const runWorkflow = async () => {
    const res = await onRunAction('run_comfyui', { baseUrl, allowLocal: true, workflowJson, bindings })
    if (res.comfyRun) {
      setLastStatus(res.comfyRun.message)
      if (res.comfyRun.outputUrls.length > 0) setOutputs(res.comfyRun.outputUrls)
      onToast(res.comfyRun.message, res.comfyRun.ok ? 'ok' : 'error')
    }
  }

  const defaultSession = state?.integrations.sessions[0]
  const buildComfyAgentPrompt = () => {
    const activeTpl = templates.find(t => t.id === selectedTplId)
    const boundLines = Object.entries(bindings)
      .filter(([, v]) => Boolean(v?.trim()))
      .map(([k, v]) => `  - ${k}: ${v.slice(0, 140)}`)
    return [
      '请通过 SCALE Engine 的 ComfyUI 控制器执行本地工作流出图并验收结果：',
      `- ComfyUI 地址：${baseUrl}`,
      `- 工作流模板：${activeTpl ? `${activeTpl.name} (${activeTpl.id})` : '自定义 API JSON'}`,
      probe?.ok ? `- 已探测模型：${probe.checkpoints.slice(0, 6).join(', ') || '无'} | LoRA: ${probe.loras.slice(0, 6).join(', ') || '无'}` : '- 请先执行 probe_comfyui 探测可用 Checkpoint 与 LoRA',
      '- 当前绑定参数：',
      ...(boundLines.length > 0 ? boundLines : ['  - (使用工作流默认参数)']),
      '- 执行动作：调用 `POST /api/app/action` (`action: "run_comfyui"`) 或 MCP 对应工具，完成后汇报输出图片路径与耗时。',
    ].join('\n')
  }

  const dispatchComfyToAgent = async (dispatch: boolean) => {
    const prompt = buildComfyAgentPrompt()
    if (dispatch && defaultSession) {
      await onRunAction(
        'send_control_message',
        { sessionId: defaultSession.sessionId, text: prompt, dryRun: defaultSession.mode === 'dry-run' },
        `已派发 ComfyUI 控制任务至 ${defaultSession.name}`,
      )
      return
    }
    const ok = await copyContentText(prompt)
    onToast(ok ? '已复制 ComfyUI Agent 控制指令' : 'ComfyUI 控制指令已生成', 'ok')
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="comfyui-studio-view">
      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div class="row-actions">
            <h3 class="card-title">ComfyUI 本地生图与工作流引擎</h3>
            <span class={`pill ${probe?.ok ? 'pill-ok' : 'pill-neutral'}`}>
              {probe ? (probe.ok ? `在线 · ${probe.checkpoints.length} 模型 / ${probe.loras.length} LoRA` : '未连通') : '待探测'}
            </span>
            {probe?.gpuName ? <span class="pill pill-accent mono">{probe.gpuName}</span> : null}
          </div>
          <div class="row-actions">
            <input class="input mono" style={{ width: '240px' }} data-testid="comfyui-url-input" value={baseUrl} onInput={e => setBaseUrl((e.target as HTMLInputElement).value)} />
            <button type="button" class="btn btn-soft btn-sm" data-testid="comfyui-probe-btn" disabled={busy} onClick={() => void runProbe()}>
              <Icon name="refresh" size={12} /><span>探测连接 & 模型</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="comfyui-agent-copy-btn" onClick={() => void dispatchComfyToAgent(false)}>
              <Icon name="copy" size={12} /><span>复制 Agent 控制指令</span>
            </button>
            {defaultSession ? (
              <button type="button" class="btn btn-soft btn-sm" data-testid="comfyui-agent-dispatch-btn" disabled={busy} onClick={() => void dispatchComfyToAgent(true)}>
                <Icon name="play" size={12} /><span>派发 Agent 执行</span>
              </button>
            ) : null}
            <button type="button" class="btn btn-primary btn-sm" data-testid="comfyui-run-btn" disabled={busy} onClick={() => void runWorkflow()}>
              <Icon name="play" size={12} /><span>运行 ComfyUI 工作流</span>
            </button>
          </div>
        </div>
      </div>

      <div class="comfy-studio-grid">
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">工作流模板 & API JSON</h3>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {templates.map(tpl => (
              <button
                key={tpl.id}
                type="button"
                class={`preset-chip ${selectedTplId === tpl.id ? 'active' : ''}`}
                data-testid={`comfy-tpl-${tpl.id}`}
                onClick={() => { setSelectedTplId(tpl.id); setWorkflowJson(tpl.workflowJson) }}
              >
                <div>{tpl.name}</div>
                <div class="row-sub">{tpl.description}</div>
              </button>
            ))}
            <label class="field-label" style={{ marginTop: '6px' }}>导入或编辑 Workflow API JSON</label>
            <textarea class="textarea mono" rows={10} data-testid="comfyui-json-editor" value={workflowJson} onInput={e => setWorkflowJson((e.target as HTMLTextAreaElement).value)} />
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3 class="card-title">动态提取参数表单</h3>
            <span class="pill pill-neutral num">{`${fields.length} 个占位变量`}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {fields.length === 0 ? <div class="row-sub">当前 JSON 中无 `{'{{param}}'}` 占位变量，运行将原样提交图谱。</div> : null}
            {fields.map(key => (
              <div key={key} class="field-group">
                <label class="field-label mono">{key}</label>
                {key === 'checkpoint' && (probe?.checkpoints.length ?? 0) > 0 ? (
                  <select class="select" value={bindings[key] ?? ''} onChange={e => setBindings(prev => ({ ...prev, [key]: (e.target as HTMLSelectElement).value }))}>
                    {probe!.checkpoints.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                ) : (
                  <input
                    class="input mono"
                    data-testid={`comfyui-field-${key}`}
                    value={bindings[key] ?? ''}
                    onInput={e => setBindings(prev => ({ ...prev, [key]: (e.target as HTMLInputElement).value }))}
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        <div class="card">
          <div class="card-head">
            <h3 class="card-title">出图结果与跨模块流转</h3>
          </div>
          {lastStatus ? <div class="row-sub" style={{ marginBottom: '8px' }}>{lastStatus}</div> : null}
          {outputs.length === 0 ? (
            <EmptyState icon="image" title="等待 ComfyUI 出图" description="运行工作流后将自动抓取输出图像，并支持一键送入画布或设为封面。" />
          ) : (
            <div class="list">
              {outputs.map((url, idx) => (
                <div key={idx} class="media-asset-card">
                  <img class="media-preview-img" src={url} alt={`Comfy Output ${idx + 1}`} />
                  <div class="row-actions" style={{ marginTop: '6px' }}>
                    <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('canvas', { name: `ComfyUI-${idx + 1}`, dataUri: url, kind: 'image' })}>
                      送入画布
                    </button>
                    <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('wechat-cover', { name: `ComfyUI-${idx + 1}`, dataUri: url, kind: 'image' })}>
                      设为封面
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
