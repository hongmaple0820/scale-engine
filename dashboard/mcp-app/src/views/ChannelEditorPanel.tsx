import { useEffect, useState } from 'preact/hooks'
import { CONTENT_PROVIDER_PRESETS, type ContentProviderPreset } from '../../../../src/shared/contentPresetsData.js'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  ChannelProtocolPreference,
  ContentModelChannelView,
  ContentStudioSettingsSnapshot,
  ModelMapping,
} from '../types'

interface ChannelEditorPanelProps {
  settings: ContentStudioSettingsSnapshot
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

interface ChannelDraft {
  id: string
  name: string
  presetId: string
  protocol: ChannelProtocolPreference
  baseUrl: string
  model: string
  videoModel: string
  models: ModelMapping[]
  videoModels: ModelMapping[]
  allowLocal: boolean
  secretRef: string
  secretPlaintext: string
  activateFor: 'image' | 'video' | 'both'
}

type PresetCategory = 'all' | 'image' | 'video' | 'local'

const PROTOCOL_OPTIONS: ReadonlyArray<{ id: ChannelProtocolPreference; label: string }> = [
  { id: 'auto', label: '自动识别 (Auto)' },
  { id: 'images', label: 'OpenAI /images/generations' },
  { id: 'chat-completions', label: 'Chat Completions 图生' },
  { id: 'google-native', label: 'Google Gemini Native' },
  { id: 'qwen-draw', label: '通义万相 DashScope' },
  { id: 'comfyui', label: 'ComfyUI 本地节点图' },
]

function toDraft(ch?: ContentModelChannelView): ChannelDraft {
  return {
    id: ch?.id ?? 'default',
    name: ch?.name ?? '默认主通道',
    presetId: ch?.presetId ?? '',
    protocol: ch?.protocol ?? 'auto',
    baseUrl: ch?.baseUrl ?? 'https://api.openai.com/v1',
    model: ch?.model ?? 'gpt-image-1',
    videoModel: ch?.videoModel ?? '',
    models: ch?.models?.length ? [...ch.models] : (ch?.model ? [{ alias: ch.model, upstream: ch.model, kind: 'image' }] : []),
    videoModels: ch?.videoModels?.length ? [...ch.videoModels] : (ch?.videoModel ? [{ alias: ch.videoModel, upstream: ch.videoModel, kind: 'video' }] : []),
    allowLocal: Boolean(ch?.allowLocal),
    secretRef: ch?.secretRef ?? '',
    secretPlaintext: '',
    activateFor: 'both',
  }
}

function ModelMappingTable({
  title,
  rows,
  testIdPrefix,
  onChange,
}: {
  title: string
  rows: ModelMapping[]
  testIdPrefix: string
  onChange: (next: ModelMapping[]) => void
}) {
  return (
    <div class="mapping-table-box" data-testid={`${testIdPrefix}-table`}>
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="field-label">{title}</span>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          data-testid={`${testIdPrefix}-add-btn`}
          onClick={() => onChange([...rows, { alias: '', upstream: '' }])}
        >
          <Icon name="plus" size={12} /><span>添加映射</span>
        </button>
      </div>
      {rows.length === 0 ? <div class="row-sub">暂无别名映射，直接透传主模型 ID。</div> : null}
      {rows.map((row, idx) => (
        <div key={idx} class="mapping-row">
          <input
            class="input mono"
            placeholder="工作台别名 (如 flux-pro)"
            value={row.alias}
            onInput={e => onChange(rows.map((r, i) => (i === idx ? { ...r, alias: (e.target as HTMLInputElement).value } : r)))}
          />
          <span style={{ color: 'var(--ink-3)' }}>→</span>
          <input
            class="input mono"
            placeholder="上游真实模型 ID"
            value={row.upstream}
            onInput={e => onChange(rows.map((r, i) => (i === idx ? { ...r, upstream: (e.target as HTMLInputElement).value } : r)))}
          />
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onClick={() => onChange(rows.filter((_, i) => i !== idx))}
          >
            <Icon name="trash" size={12} />
          </button>
        </div>
      ))}
    </div>
  )
}

/** 多供应商通道编辑器（复刻 dsh-imagegen-video SettingsCard：预设筛选、协议选择、生图/视频双映射表与模型发现）。 */
export function ChannelEditorPanel({ settings, busy, onRunAction }: ChannelEditorPanelProps) {
  const [presetCat, setPresetCat] = useState<PresetCategory>('all')
  const [mappingTab, setMappingTab] = useState<'image' | 'video'>('image')
  const [draft, setDraft] = useState<ChannelDraft>(() => toDraft(settings.channels[0]))
  const [discovered, setDiscovered] = useState<string[]>([])
  const [selectedImport, setSelectedImport] = useState<string[]>([])
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    const matched = settings.channels.find(c => c.id === draft.id)
    if (matched) setDraft(toDraft(matched))
  }, [settings.updatedAt])

  const filteredPresets = CONTENT_PROVIDER_PRESETS.filter(p => {
    if (presetCat === 'video') return Boolean(p.defaultVideoModel)
    if (presetCat === 'local') return p.region === 'local'
    return true
  })

  const applyPreset = (p: ContentProviderPreset) => {
    setDraft(prev => ({
      ...prev,
      id: prev.id === 'default' ? p.id : prev.id,
      name: p.name,
      presetId: p.id,
      protocol: p.id === 'gemini' ? 'google-native' : p.id === 'comfyui-local' ? 'comfyui' : 'auto',
      baseUrl: p.baseUrl,
      model: p.defaultImageModel,
      videoModel: p.defaultVideoModel ?? '',
      models: [{ alias: p.defaultImageModel, upstream: p.defaultImageModel, kind: 'image' }],
      videoModels: p.defaultVideoModel ? [{ alias: p.defaultVideoModel, upstream: p.defaultVideoModel, kind: 'video' }] : [],
      allowLocal: Boolean(p.allowLocal),
    }))
  }

  const handleDiscover = async () => {
    const res = await onRunAction('discover_content_models', {
      channelId: draft.id,
      baseUrl: draft.baseUrl,
      allowLocal: draft.allowLocal,
      ...(draft.secretPlaintext.trim() ? { secretPlaintext: draft.secretPlaintext.trim() } : {}),
    })
    if (res.discoveredModels) {
      setDiscovered(res.discoveredModels.models)
      setSelectedImport(res.discoveredModels.models.slice(0, 4))
      setTestResult({ ok: res.discoveredModels.ok, message: res.discoveredModels.message })
    }
  }

  const importSelectedModels = () => {
    const nextRows = selectedImport.map(id => ({ alias: id, upstream: id, kind: mappingTab }))
    if (mappingTab === 'video') {
      setDraft(prev => ({ ...prev, videoModel: selectedImport[0] || prev.videoModel, videoModels: [...prev.videoModels, ...nextRows] }))
    } else {
      setDraft(prev => ({ ...prev, model: selectedImport[0] || prev.model, models: [...prev.models, ...nextRows] }))
    }
    setDiscovered([])
  }

  const handleSave = async () => {
    await onRunAction('save_content_channel', {
      channel: {
        id: draft.id,
        name: draft.name,
        presetId: draft.presetId || undefined,
        protocol: draft.protocol,
        baseUrl: draft.baseUrl,
        model: draft.model,
        ...(draft.videoModel.trim() ? { videoModel: draft.videoModel.trim() } : {}),
        models: draft.models,
        videoModels: draft.videoModels,
        allowLocal: draft.allowLocal,
        activateFor: draft.activateFor,
        ...(draft.secretPlaintext.trim()
          ? { secretPlaintext: draft.secretPlaintext.trim() }
          : draft.secretRef.trim() ? { secretRef: draft.secretRef.trim() } : {}),
      },
    }, `模型通道「${draft.name}」已加密保存`)
    setDraft(prev => ({ ...prev, secretPlaintext: '' }))
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="settings-providers-panel">
      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">1. 快速填充主流供应商预设</h3>
          <div class="seg">
            {([['all', '全部'], ['image', '生图'], ['video', '视频'], ['local', '本地 ComfyUI']] as const).map(([id, lbl]) => (
              <button key={id} type="button" class="seg-btn" data-active={presetCat === id ? 'true' : 'false'} onClick={() => setPresetCat(id)}>{lbl}</button>
            ))}
          </div>
        </div>
        <div class="preset-chip-grid" data-testid="settings-preset-grid">
          {filteredPresets.map(p => (
            <button key={p.id} type="button" class={`preset-chip ${draft.presetId === p.id ? 'active' : ''}`} onClick={() => applyPreset(p)}>
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">2. 多模型通道列表与详情配置</h3>
          <div class="channel-list-pills">
            {settings.channels.map(ch => (
              <button
                key={ch.id}
                type="button"
                class={`host-pill ${draft.id === ch.id ? 'active' : ''}`}
                onClick={() => setDraft(toDraft(ch))}
              >
                <span>{ch.name}</span>
                {settings.activeImageChannelId === ch.id ? <span class="pill pill-accent">图默认</span> : null}
                {settings.activeVideoChannelId === ch.id ? <span class="pill pill-ok">视默认</span> : null}
              </button>
            ))}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => setDraft({
                id: `ch_${Date.now().toString(36)}`,
                name: '新增通道',
                presetId: '',
                protocol: 'auto',
                baseUrl: 'https://api.openai.com/v1',
                model: 'gpt-image-1',
                videoModel: '',
                models: [],
                videoModels: [],
                allowLocal: false,
                secretRef: '',
                secretPlaintext: '',
                activateFor: 'both',
              })}
            >
              + 新建通道
            </button>
          </div>
        </div>

        <div class="settings-form-grid" style={{ marginTop: '10px' }}>
          <div class="field-group">
            <label class="field-label">通道名称</label>
            <input class="input" value={draft.name} onInput={e => setDraft(prev => ({ ...prev, name: (e.target as HTMLInputElement).value }))} />
          </div>
          <div class="field-group">
            <label class="field-label">接口协议类型</label>
            <select class="select" data-testid="channel-protocol-select" value={draft.protocol} onChange={e => setDraft(prev => ({ ...prev, protocol: (e.target as HTMLSelectElement).value as ChannelProtocolPreference }))}>
              {PROTOCOL_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">API Base URL</label>
            <input class="input mono" value={draft.baseUrl} onInput={e => setDraft(prev => ({ ...prev, baseUrl: (e.target as HTMLInputElement).value }))} />
          </div>
          <div class="field-group">
            <label class="field-label">API Key（AES-256-GCM 本机 Vault 加密存储）</label>
            <input class="input mono" type="password" placeholder={draft.secretRef ? `已绑定 ${draft.secretRef}` : 'sk-... 或 $ENV_VAR'} value={draft.secretPlaintext} onInput={e => setDraft(prev => ({ ...prev, secretPlaintext: (e.target as HTMLInputElement).value }))} />
          </div>
        </div>

        <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '10px' }}>
          <Switch checked={draft.allowLocal} label="允许本地回环 HTTP (127.0.0.1)" onChange={() => setDraft(prev => ({ ...prev, allowLocal: !prev.allowLocal }))} />
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void handleDiscover()}>
              <Icon name="search" size={12} /><span>拉取 /models 模型列表</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void onRunAction('test_content_provider', { target: 'image' }).then(r => r.providerTest && setTestResult(r.providerTest))}
            >
              测试连通
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-testid="settings-save-channel-btn" disabled={busy} onClick={() => void handleSave()}>
              保存通道配置
            </button>
          </div>
        </div>

        {testResult ? (
          <div class="row-sub" style={{ marginTop: '8px', color: testResult.ok ? 'var(--ok)' : 'var(--danger)' }}>
            {testResult.message}
          </div>
        ) : null}

        {discovered.length > 0 ? (
          <div class="mapping-table-box" style={{ marginTop: '10px' }}>
            <div class="row-actions" style={{ justifyContent: 'space-between' }}>
              <span class="field-label">{`发现 ${discovered.length} 个模型（勾选导入到${mappingTab === 'image' ? '生图' : '视频'}映射）`}</span>
              <button type="button" class="btn btn-soft btn-sm" onClick={importSelectedModels}>{`批量导入 (${selectedImport.length})`}</button>
            </div>
            <div class="channel-list-pills">
              {discovered.slice(0, 16).map(m => {
                const checked = selectedImport.includes(m)
                return (
                  <button
                    key={m}
                    type="button"
                    class={`host-pill ${checked ? 'active' : ''}`}
                    onClick={() => setSelectedImport(prev => (checked ? prev.filter(x => x !== m) : [...prev, m]))}
                  >
                    <span class="mono">{m}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <div style={{ marginTop: '14px' }}>
          <div class="seg" style={{ marginBottom: '8px' }}>
            <button type="button" class="seg-btn" data-testid="mapping-tab-image" data-active={mappingTab === 'image' ? 'true' : 'false'} onClick={() => setMappingTab('image')}>
              {`生图模型映射 (${draft.models.length})`}
            </button>
            <button type="button" class="seg-btn" data-testid="mapping-tab-video" data-active={mappingTab === 'video' ? 'true' : 'false'} onClick={() => setMappingTab('video')}>
              {`视频模型映射 (${draft.videoModels.length})`}
            </button>
          </div>
          {mappingTab === 'image' ? (
            <ModelMappingTable
              title="生图别名 → 上游真实模型映射"
              rows={draft.models}
              testIdPrefix="image-mapping"
              onChange={models => setDraft(prev => ({ ...prev, model: models[0]?.upstream || prev.model, models }))}
            />
          ) : (
            <ModelMappingTable
              title="视频别名 → 上游真实模型映射"
              rows={draft.videoModels}
              testIdPrefix="video-mapping"
              onChange={videoModels => setDraft(prev => ({ ...prev, videoModel: videoModels[0]?.upstream || prev.videoModel, videoModels }))}
            />
          )}
        </div>
      </div>
    </div>
  )
}
