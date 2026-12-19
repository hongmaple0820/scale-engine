import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  CONTENT_PROVIDER_PRESETS,
  MODEL_MODALITY_LABELS,
  type ContentProviderPreset,
  type ModelModality,
} from '../../../../src/shared/contentPresetsData.js'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { Switch } from '../components/Switch'
import { paginateItems } from '../utils/pagination'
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
  modalities: ModelModality[]
  baseUrl: string
  llmModel: string
  model: string
  videoModel: string
  audioModel: string
  embeddingModel: string
  llmModels: ModelMapping[]
  models: ModelMapping[]
  videoModels: ModelMapping[]
  audioModels: ModelMapping[]
  embeddingModels: ModelMapping[]
  allowLocal: boolean
  secretRef: string
  secretPlaintext: string
  activateModalities: ModelModality[]
}

type PresetCategory = 'all' | ModelModality | 'local'

const ALL_MODALITIES: readonly ModelModality[] = ['llm', 'image', 'video', 'audio', 'embedding']

const PROTOCOL_OPTIONS: ReadonlyArray<{ id: ChannelProtocolPreference; label: string }> = [
  { id: 'auto', label: '自动识别 (Auto)' },
  { id: 'openai-chat', label: 'OpenAI 全模态兼容 (/v1)' },
  { id: 'anthropic-messages', label: 'Anthropic Messages (/v1/messages)' },
  { id: 'google-native', label: 'Google Gemini Native' },
  { id: 'images', label: 'OpenAI /images/generations' },
  { id: 'chat-completions', label: 'Chat Completions 图生' },
  { id: 'qwen-draw', label: '通义万相 DashScope' },
  { id: 'comfyui', label: 'ComfyUI 本地节点图' },
]

function toDraft(ch?: ContentModelChannelView, settings?: ContentStudioSettingsSnapshot): ChannelDraft {
  const modalities: ModelModality[] = ch?.modalities?.length
    ? [...ch.modalities]
    : ['image']
  const activeDefaults: ModelModality[] = []
  if (ch && settings) {
    if (settings.activeLlmChannelId === ch.id) activeDefaults.push('llm')
    if (settings.activeImageChannelId === ch.id) activeDefaults.push('image')
    if (settings.activeVideoChannelId === ch.id) activeDefaults.push('video')
    if (settings.activeAudioChannelId === ch.id) activeDefaults.push('audio')
    if (settings.activeEmbeddingChannelId === ch.id) activeDefaults.push('embedding')
  }
  return {
    id: ch?.id ?? 'default',
    name: ch?.name ?? '默认主通道',
    presetId: ch?.presetId ?? '',
    protocol: ch?.protocol ?? 'auto',
    modalities,
    baseUrl: ch?.baseUrl ?? 'https://api.openai.com/v1',
    llmModel: ch?.llmModel ?? '',
    model: ch?.model ?? 'gpt-image-1',
    videoModel: ch?.videoModel ?? '',
    audioModel: ch?.audioModel ?? '',
    embeddingModel: ch?.embeddingModel ?? '',
    llmModels: ch?.llmModels?.length ? [...ch.llmModels] : (ch?.llmModel ? [{ alias: ch.llmModel, upstream: ch.llmModel, kind: 'llm' }] : []),
    models: ch?.models?.length ? [...ch.models] : (ch?.model ? [{ alias: ch.model, upstream: ch.model, kind: 'image' }] : []),
    videoModels: ch?.videoModels?.length ? [...ch.videoModels] : (ch?.videoModel ? [{ alias: ch.videoModel, upstream: ch.videoModel, kind: 'video' }] : []),
    audioModels: ch?.audioModels?.length ? [...ch.audioModels] : (ch?.audioModel ? [{ alias: ch.audioModel, upstream: ch.audioModel, kind: 'audio' }] : []),
    embeddingModels: ch?.embeddingModels?.length ? [...ch.embeddingModels] : (ch?.embeddingModel ? [{ alias: ch.embeddingModel, upstream: ch.embeddingModel, kind: 'embedding' }] : []),
    allowLocal: Boolean(ch?.allowLocal),
    secretRef: ch?.secretRef ?? '',
    secretPlaintext: '',
    activateModalities: activeDefaults.length > 0 ? activeDefaults : modalities,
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
      {rows.length === 0 ? <div class="row-sub">暂无映射，默认使用该模态主模型</div> : null}
      {rows.map((row, idx) => (
        <div key={idx} class="mapping-row">
          <input
            class="input mono"
            placeholder="工作台别名 (如 claude-sonnet / flux-pro)"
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

/** 全模态模型与供应商统一配置中心：覆盖语言/多模态 LLM、图像、视频、语音音频与向量检索。 */
export function ChannelEditorPanel({ settings, busy, onRunAction }: ChannelEditorPanelProps) {
  const [presetCat, setPresetCat] = useState<PresetCategory>('all')
  const [mappingTab, setMappingTab] = useState<ModelModality>('image')
  const [draft, setDraft] = useState<ChannelDraft>(() => toDraft(settings.channels[0], settings))
  const [discovered, setDiscovered] = useState<string[]>([])
  const [discoverQuery, setDiscoverQuery] = useState('')
  const [discoverPage, setDiscoverPage] = useState(1)
  const [selectedImport, setSelectedImport] = useState<string[]>([])
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false)

  useEffect(() => {
    const matched = settings.channels.find(c => c.id === draft.id)
    if (matched) setDraft(toDraft(matched, settings))
  }, [settings.updatedAt])

  const filteredDiscovered = useMemo(() => {
    const q = discoverQuery.trim().toLowerCase()
    return q ? discovered.filter(m => m.toLowerCase().includes(q)) : discovered
  }, [discovered, discoverQuery])
  const pagedDiscovered = useMemo(() => paginateItems(filteredDiscovered, discoverPage, 16), [filteredDiscovered, discoverPage])
  const isExistingChannel = settings.channels.some(c => c.id === draft.id)
  const canDeleteChannel = isExistingChannel && settings.channels.length > 1

  const filteredPresets = CONTENT_PROVIDER_PRESETS.filter(p => {
    if (presetCat === 'all') return true
    if (presetCat === 'local') return p.region === 'local'
    return p.modalities.includes(presetCat)
  })

  const applyPreset = (p: ContentProviderPreset) => {
    const proto: ChannelProtocolPreference = p.id === 'anthropic'
      ? 'anthropic-messages'
      : p.id === 'gemini'
        ? 'google-native'
        : p.id === 'comfyui-local'
          ? 'comfyui'
          : 'openai-chat'
    setDraft(prev => ({
      ...prev,
      id: prev.id === 'default' ? p.id : prev.id,
      name: p.name,
      presetId: p.id,
      protocol: proto,
      modalities: [...p.modalities],
      baseUrl: p.baseUrl,
      llmModel: p.defaultLlmModel ?? '',
      model: p.defaultImageModel,
      videoModel: p.defaultVideoModel ?? '',
      audioModel: p.defaultAudioModel ?? '',
      embeddingModel: p.defaultEmbeddingModel ?? '',
      llmModels: p.defaultLlmModel ? [{ alias: p.defaultLlmModel, upstream: p.defaultLlmModel, kind: 'llm' }] : [],
      models: p.defaultImageModel ? [{ alias: p.defaultImageModel, upstream: p.defaultImageModel, kind: 'image' }] : [],
      videoModels: p.defaultVideoModel ? [{ alias: p.defaultVideoModel, upstream: p.defaultVideoModel, kind: 'video' }] : [],
      audioModels: p.defaultAudioModel ? [{ alias: p.defaultAudioModel, upstream: p.defaultAudioModel, kind: 'audio' }] : [],
      embeddingModels: p.defaultEmbeddingModel ? [{ alias: p.defaultEmbeddingModel, upstream: p.defaultEmbeddingModel, kind: 'embedding' }] : [],
      allowLocal: Boolean(p.allowLocal),
      activateModalities: [...p.modalities],
    }))
    if (p.modalities.length > 0 && !p.modalities.includes(mappingTab)) {
      setMappingTab(p.modalities[0]!)
    }
  }

  const toggleModality = (mod: ModelModality) => {
    setDraft(prev => {
      const has = prev.modalities.includes(mod)
      const nextMods = has ? prev.modalities.filter(m => m !== mod) : [...prev.modalities, mod]
      const nextAct = has ? prev.activateModalities.filter(m => m !== mod) : prev.activateModalities
      return { ...prev, modalities: nextMods.length > 0 ? nextMods : [mod], activateModalities: nextAct }
    })
  }

  const toggleDefaultRoute = (mod: ModelModality) => {
    setDraft(prev => {
      const has = prev.activateModalities.includes(mod)
      const nextAct = has ? prev.activateModalities.filter(m => m !== mod) : [...prev.activateModalities, mod]
      const nextMods = !has && !prev.modalities.includes(mod) ? [...prev.modalities, mod] : prev.modalities
      return { ...prev, modalities: nextMods, activateModalities: nextAct }
    })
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
      setDiscoverQuery('')
      setDiscoverPage(1)
      setSelectedImport(res.discoveredModels.models.slice(0, 4))
      setTestResult({ ok: res.discoveredModels.ok, message: res.discoveredModels.message })
    }
  }

  const importSelectedModels = () => {
    const nextRows = selectedImport.map(id => ({ alias: id, upstream: id, kind: mappingTab }))
    setDraft(prev => {
      if (mappingTab === 'llm') return { ...prev, llmModel: selectedImport[0] || prev.llmModel, llmModels: [...prev.llmModels, ...nextRows] }
      if (mappingTab === 'video') return { ...prev, videoModel: selectedImport[0] || prev.videoModel, videoModels: [...prev.videoModels, ...nextRows] }
      if (mappingTab === 'audio') return { ...prev, audioModel: selectedImport[0] || prev.audioModel, audioModels: [...prev.audioModels, ...nextRows] }
      if (mappingTab === 'embedding') return { ...prev, embeddingModel: selectedImport[0] || prev.embeddingModel, embeddingModels: [...prev.embeddingModels, ...nextRows] }
      return { ...prev, model: selectedImport[0] || prev.model, models: [...prev.models, ...nextRows] }
    })
    setDiscovered([])
  }

  const handleSave = async () => {
    await onRunAction('save_content_channel', {
      channel: {
        id: draft.id,
        name: draft.name,
        presetId: draft.presetId || undefined,
        protocol: draft.protocol,
        modalities: draft.modalities,
        baseUrl: draft.baseUrl,
        llmModel: draft.llmModel.trim(),
        model: draft.model.trim(),
        videoModel: draft.videoModel.trim(),
        audioModel: draft.audioModel.trim(),
        embeddingModel: draft.embeddingModel.trim(),
        llmModels: draft.llmModels,
        models: draft.models,
        videoModels: draft.videoModels,
        audioModels: draft.audioModels,
        embeddingModels: draft.embeddingModels,
        allowLocal: draft.allowLocal,
        activateModalities: draft.activateModalities,
        ...(draft.secretPlaintext.trim()
          ? { secretPlaintext: draft.secretPlaintext.trim() }
          : draft.secretRef.trim() ? { secretRef: draft.secretRef.trim() } : {}),
      },
    }, `全模态模型通道「${draft.name}」已加密保存`)
    setDraft(prev => ({ ...prev, secretPlaintext: '' }))
  }

  const handleDeleteChannel = async () => {
    setConfirmDeleteChannel(false)
    const id = draft.id
    const res = await onRunAction('delete_content_channel', { channelId: id }, `已删除模型通道「${draft.name}」`)
    if (res.ok !== false) {
      const nextCh = settings.channels.find(c => c.id !== id)
      setDraft(toDraft(nextCh, settings))
    }
  }

  const mappingCountFor = (mod: ModelModality): number => {
    if (mod === 'llm') return draft.llmModels.length
    if (mod === 'video') return draft.videoModels.length
    if (mod === 'audio') return draft.audioModels.length
    if (mod === 'embedding') return draft.embeddingModels.length
    return draft.models.length
  }

  const activeMappingRows = (): ModelMapping[] => {
    if (mappingTab === 'llm') return draft.llmModels
    if (mappingTab === 'video') return draft.videoModels
    if (mappingTab === 'audio') return draft.audioModels
    if (mappingTab === 'embedding') return draft.embeddingModels
    return draft.models
  }

  const updateActiveMappings = (rows: ModelMapping[]) => {
    setDraft(prev => {
      const first = rows[0]?.upstream
      if (mappingTab === 'llm') return { ...prev, llmModel: first || prev.llmModel, llmModels: rows }
      if (mappingTab === 'video') return { ...prev, videoModel: first || prev.videoModel, videoModels: rows }
      if (mappingTab === 'audio') return { ...prev, audioModel: first || prev.audioModel, audioModels: rows }
      if (mappingTab === 'embedding') return { ...prev, embeddingModel: first || prev.embeddingModel, embeddingModels: rows }
      return { ...prev, model: first || prev.model, models: rows }
    })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="settings-providers-panel">
      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">全模态主流供应商预设</h3>
          <div class="seg" data-testid="provider-modality-filter">
            {([
              ['all', '全部'],
              ['llm', '语言/多模态'],
              ['image', '生图'],
              ['video', '视频'],
              ['audio', '音频'],
              ['embedding', '向量'],
              ['local', '本地'],
            ] as const).map(([id, lbl]) => (
              <button key={id} type="button" class="seg-btn" data-active={presetCat === id ? 'true' : 'false'} onClick={() => setPresetCat(id)}>{lbl}</button>
            ))}
          </div>
        </div>
        <div class="preset-chip-grid" data-testid="settings-preset-grid">
          {filteredPresets.map(p => (
            <button key={p.id} type="button" class={`preset-chip ${draft.presetId === p.id ? 'active' : ''}`} title={p.description} onClick={() => applyPreset(p)}>
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">{`模型通道与多模态默认路由 (${settings.channels.length})`}</h3>
          <div class="channel-list-pills">
            {settings.channels.map(ch => {
              const roles = [
                settings.activeLlmChannelId === ch.id ? 'LLM' : '',
                settings.activeImageChannelId === ch.id ? '图' : '',
                settings.activeVideoChannelId === ch.id ? '视' : '',
                settings.activeAudioChannelId === ch.id ? '音' : '',
                settings.activeEmbeddingChannelId === ch.id ? 'Vec' : '',
              ].filter(Boolean).join('/')
              return (
                <button
                  key={ch.id}
                  type="button"
                  class={`host-pill ${draft.id === ch.id ? 'active' : ''}`}
                  onClick={() => setDraft(toDraft(ch, settings))}
                >
                  <span>{ch.name}</span>
                  {roles ? <span class="meta-kind">{roles}</span> : null}
                </button>
              )
            })}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              data-testid="channel-new-btn"
              onClick={() => setDraft({
                id: `ch_${Date.now().toString(36)}`,
                name: '新增通道',
                presetId: '',
                protocol: 'openai-chat',
                modalities: ['llm', 'image'],
                baseUrl: 'https://api.openai.com/v1',
                llmModel: 'gpt-4.1',
                model: 'gpt-image-1',
                videoModel: '',
                audioModel: '',
                embeddingModel: '',
                llmModels: [],
                models: [],
                videoModels: [],
                audioModels: [],
                embeddingModels: [],
                allowLocal: false,
                secretRef: '',
                secretPlaintext: '',
                activateModalities: ['llm'],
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
            <label class="field-label">协议类型</label>
            <select class="select" data-testid="channel-protocol-select" value={draft.protocol} onChange={e => setDraft(prev => ({ ...prev, protocol: (e.target as HTMLSelectElement).value as ChannelProtocolPreference }))}>
              {PROTOCOL_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">API 地址</label>
            <input class="input mono" value={draft.baseUrl} onInput={e => setDraft(prev => ({ ...prev, baseUrl: (e.target as HTMLInputElement).value }))} />
          </div>
          <div class="field-group">
            <label class="field-label">API 密钥</label>
            <input class="input mono" type="password" placeholder={draft.secretRef ? '已加密保存（留空保留）' : '输入 API Key 或 $ENV_VAR'} value={draft.secretPlaintext} onInput={e => setDraft(prev => ({ ...prev, secretPlaintext: (e.target as HTMLInputElement).value }))} />
          </div>
        </div>

        <div class="modality-matrix-strip" data-testid="channel-modality-routing">
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <span class="field-label" style={{ margin: 0 }}>支持能力：</span>
            {ALL_MODALITIES.map(mod => (
              <label key={`cap-${mod}`} class={`filter-chip ${draft.modalities.includes(mod) ? 'active' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                <input type="checkbox" checked={draft.modalities.includes(mod)} onChange={() => toggleModality(mod)} />
                <span>{MODEL_MODALITY_LABELS[mod]}</span>
              </label>
            ))}
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '8px', marginTop: '6px' }}>
            <span class="field-label" style={{ margin: 0 }}>设为默认：</span>
            {ALL_MODALITIES.map(mod => (
              <label key={`def-${mod}`} class={`filter-chip ${draft.activateModalities.includes(mod) ? 'active' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                <input type="checkbox" checked={draft.activateModalities.includes(mod)} onChange={() => toggleDefaultRoute(mod)} />
                <span>{`默认${MODEL_MODALITY_LABELS[mod].split(' ')[0]}`}</span>
              </label>
            ))}
          </div>
        </div>

        <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: '10px' }}>
          <Switch checked={draft.allowLocal} label="允许本机地址 (127.0.0.1)" onChange={() => setDraft(prev => ({ ...prev, allowLocal: !prev.allowLocal }))} />
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            {canDeleteChannel ? (
              <button type="button" class="btn btn-danger btn-sm" data-testid="channel-delete-btn" disabled={busy} onClick={() => setConfirmDeleteChannel(true)}>
                删除通道
              </button>
            ) : null}
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void handleDiscover()}>
              <Icon name="search" size={12} /><span>自动发现模型</span>
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void onRunAction('test_content_provider', { target: mappingTab, ...(isExistingChannel ? { channelId: draft.id } : {}) }).then(r => r.providerTest && setTestResult(r.providerTest))}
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
            <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <span class="field-label">{`发现 ${filteredDiscovered.length} 个模型（导入至「${MODEL_MODALITY_LABELS[mappingTab]}」）`}</span>
              <div class="row-actions">
                {discovered.length > 16 ? (
                  <input
                    class="input"
                    style={{ width: '160px' }}
                    placeholder="筛模型 ID…"
                    value={discoverQuery}
                    onInput={e => { setDiscoverQuery((e.target as HTMLInputElement).value); setDiscoverPage(1) }}
                  />
                ) : null}
                <button type="button" class="btn btn-soft btn-sm" onClick={importSelectedModels}>{`批量导入 (${selectedImport.length})`}</button>
              </div>
            </div>
            <div class="channel-list-pills">
              {pagedDiscovered.items.map(m => {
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
            {filteredDiscovered.length > 16 ? (
              <PaginationBar
                page={pagedDiscovered.page}
                pageSize={pagedDiscovered.pageSize}
                total={pagedDiscovered.total}
                onPageChange={setDiscoverPage}
                onPageSizeChange={() => {}}
                pageSizeOptions={[16]}
                testId="discovered-models-pagination"
                unitLabel="个模型"
              />
            ) : null}
          </div>
        ) : null}

        <div style={{ marginTop: '14px' }}>
          <div class="seg" style={{ marginBottom: '8px', flexWrap: 'wrap' }}>
            {ALL_MODALITIES.map(mod => (
              <button
                key={mod}
                type="button"
                class="seg-btn"
                data-testid={`mapping-tab-${mod}`}
                data-active={mappingTab === mod ? 'true' : 'false'}
                onClick={() => setMappingTab(mod)}
              >
                {`${MODEL_MODALITY_LABELS[mod]} (${mappingCountFor(mod)})`}
              </button>
            ))}
          </div>
          <ModelMappingTable
            title={`${MODEL_MODALITY_LABELS[mappingTab]} · 别名 → 上游真实模型映射`}
            rows={activeMappingRows()}
            testIdPrefix={`${mappingTab}-mapping`}
            onChange={updateActiveMappings}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmDeleteChannel}
        title="删除模型通道"
        message={`确认删除模型通道「${draft.name}」？删除后依赖该通道的默认路由将自动切回剩余通道。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="channel-delete-confirm"
        onCancel={() => setConfirmDeleteChannel(false)}
        onConfirm={() => void handleDeleteChannel()}
      />
    </div>
  )
}
