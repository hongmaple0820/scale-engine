import { useEffect, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import type { AppActionResponse, ContentSkillProbe, ContentStudioSnapshot, CrossModuleAssetPayload, StudioAppState } from '../types'
import { copyContentText } from '../utils/contentStudio'

interface CodeVideoTrackViewProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

type CodeVideoSubMode = 'huashu-motion' | 'huashu-art-motion'

function buildSampleStoryboard(mode: CodeVideoSubMode, idea: string, firstFrame?: string): string {
  const title = (idea || (mode === 'huashu-motion' ? '产品功能演进动画' : '潮流动态排版片头')).slice(0, 80)
  const accent = mode === 'huashu-motion' ? '#2563eb' : '#f43f5e'
  return JSON.stringify({
    schemaVersion: '0.4',
    title,
    engine: mode,
    canvas: { width: 1280, height: 720, fps: 30, background: mode === 'huashu-motion' ? '#0f172a' : '#18181b' },
    scenes: [
      {
        id: 'scene-intro',
        durationMs: 3500,
        narrationText: title,
        elements: [
          { type: 'text', x: 'center', y: 310, content: title, fontFamily: 'sans-serif', fontSize: 44, color: '#f8fafc' },
          ...(firstFrame ? [{ type: 'image-ref', src: firstFrame, x: 420, y: 420, accent }] : []),
        ],
      },
      {
        id: 'scene-detail',
        durationMs: 4000,
        narrationText: mode === 'huashu-motion' ? '展示数据指标跃迁与核心工作流闭环' : '视觉冲击渐变排版与声画卡点节奏',
        elements: [{ type: 'text', x: 'center', y: 350, content: mode === 'huashu-motion' ? 'Metric Growth · 3.2x' : 'TYPE · MOTION', fontFamily: 'sans-serif', fontSize: 36, color: accent }],
      },
    ],
  }, null, 2)
}

function SkillStatusBanner({ probe }: { probe?: ContentSkillProbe }) {
  const installed = Boolean(probe?.installed)
  return (
    <div class="row-actions" style={{ justifyContent: 'space-between', padding: '8px 12px', borderRadius: '8px', border: '1px solid var(--line-2)', background: 'var(--surface-0)' }}>
      <div class="row-actions">
        <span class={`pill ${installed ? 'pill-ok' : 'pill-warn'}`}>{installed ? '技能已就绪' : '未检测到本地技能'}</span>
        <span class="mono">{probe?.id ?? 'huashu-motion'}</span>
        {probe?.skillMdPath ? <span class="row-sub mono">{probe.skillMdPath}</span> : null}
      </div>
      {!installed ? (
        <span class="row-sub">可点击下方生成命令或将脚本直接交由内置视频引擎执行</span>
      ) : null}
    </div>
  )
}

/** 代码生视频双轨工作室：支持 huashu-motion（产品/数据动效）与 huashu-art-motion（艺术字体排版）。 */
export function CodeVideoTrackView({
  state,
  cs,
  busy,
  pendingAsset,
  onConsumeAsset,
  onRunAction,
  onToast,
}: CodeVideoTrackViewProps) {
  const [subMode, setSubMode] = useState<CodeVideoSubMode>('huashu-motion')
  const [idea, setIdea] = useState('SCALE Studio v5 全链路创作工作台发布会开场')
  const [firstFrame, setFirstFrame] = useState('')
  const [scriptJson, setScriptJson] = useState(() => buildSampleStoryboard('huashu-motion', 'SCALE Studio v5 全链路创作工作台发布会开场'))

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'video-first-frame') return
    const nextRef = pendingAsset.path || pendingAsset.dataUri || ''
    setFirstFrame(nextRef)
    setScriptJson(buildSampleStoryboard(subMode, idea, nextRef))
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」设为代码生视频首帧`, 'ok')
  }, [pendingAsset?.id])

  const activeProbe = cs.motionSkills.find(s => s.id === subMode) ?? cs.motionSkills[0]
  const session = state.integrations.sessions[0]

  const switchMode = (next: CodeVideoSubMode) => {
    setSubMode(next)
    setScriptJson(buildSampleStoryboard(next, idea, firstFrame || undefined))
  }

  const handleDispatchPrompt = async (dispatch: boolean) => {
    const res = await onRunAction('build_media_prompt', {
      track: 'video',
      prompt: `[${subMode}] ${idea.trim()}${firstFrame ? ` (首帧参考: ${firstFrame})` : ''}`,
    })
    const text = res.promptResult?.prompt
    if (!text) return
    if (dispatch && session) {
      await onRunAction('send_control_message', { sessionId: session.sessionId, text, dryRun: session.mode === 'dry-run' }, `已派发 ${subMode} 指令至会话 ${session.name}`)
      return
    }
    const ok = await copyContentText(text)
    onToast(ok ? `已复制 ${subMode} 执行召唤词` : '召唤词已生成', 'ok')
  }

  const handleRenderStoryboard = () => {
    try {
      const storyboard = JSON.parse(scriptJson) as Record<string, unknown>
      void onRunAction('create_content_job', {
        track: 'storyboard',
        mediaType: 'render',
        storyboard,
        prompt: idea.trim() || subMode,
        autoRun: true,
      }, '已提交代码分镜视频渲染任务')
    } catch {
      onToast('分镜 JSON 语法无效，请检查格式后重试', 'error')
    }
  }

  return (
    <div class="card" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="code-video-track-view">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="row-actions">
          <h3 class="card-title">代码生视频双引擎</h3>
          <div class="seg">
            <button type="button" class="seg-btn" data-testid="codevideo-track-motion" data-active={subMode === 'huashu-motion' ? 'true' : 'false'} onClick={() => switchMode('huashu-motion')}>
              huashu-motion (产品/数据)
            </button>
            <button type="button" class="seg-btn" data-testid="codevideo-track-art" data-active={subMode === 'huashu-art-motion' ? 'true' : 'false'} onClick={() => switchMode('huashu-art-motion')}>
              huashu-art-motion (艺术排版)
            </button>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setScriptJson(buildSampleStoryboard(subMode, idea, firstFrame || undefined))}>
            重建分镜 JSON
          </button>
          <button type="button" class="btn btn-soft btn-sm" disabled={busy || !idea.trim()} onClick={() => void handleDispatchPrompt(false)}>
            <Icon name="copy" size={12} /><span>复制技能指令</span>
          </button>
          {session ? (
            <button type="button" class="btn btn-soft btn-sm" disabled={busy || !idea.trim()} onClick={() => void handleDispatchPrompt(true)}>
              <Icon name="play" size={12} /><span>派发当前 Agent</span>
            </button>
          ) : null}
          <button type="button" class="btn btn-primary btn-sm" data-testid="codevideo-render-btn" disabled={busy} onClick={handleRenderStoryboard}>
            <Icon name="zap" size={12} /><span>渲染代码分镜</span>
          </button>
        </div>
      </div>

      <SkillStatusBanner probe={activeProbe} />

      <div class="form-row">
        <div class="field-group">
          <label class="field-label">脚本创意主题</label>
          <input class="input" data-testid="codevideo-idea-input" value={idea} onInput={e => setIdea((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">绑定首帧资产（支持 Asset Bus 自动注入）</label>
          <input class="input mono" placeholder="可选：相对路径或 Data URI" value={firstFrame} onInput={e => setFirstFrame((e.target as HTMLInputElement).value)} />
        </div>
      </div>

      <div class="field-group">
        <label class="field-label">Scene / Storyboard JSON 定义（可直接编辑参数并渲染）</label>
        <textarea class="textarea mono" rows={11} data-testid="codevideo-json-editor" value={scriptJson} onInput={e => setScriptJson((e.target as HTMLTextAreaElement).value)} />
      </div>
    </div>
  )
}
