import { useEffect, useState } from 'preact/hooks'
import {
  CONTENT_PROVIDER_PRESETS,
  type ContentProviderPreset,
} from '../../../../src/shared/contentPresetsData.js'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  ContentProviderTestResult,
  ContentStudioSettingsSnapshot,
  WechatThemeId,
} from '../types'

type ConfigTabId = 'providers' | 'video-music' | 'budget' | 'wechat'

interface ContentConfigDrawerProps {
  open: boolean
  settings?: ContentStudioSettingsSnapshot
  busy: boolean
  onClose: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

interface ConfigDraft {
  channelId: string
  channelName: string
  presetId: string
  imageBaseUrl: string
  imageModel: string
  videoModel: string
  allowLocal: boolean
  imageSecretPlaintext: string
  speechMode: 'off' | 'mock' | 'live'
  speechBaseUrl: string
  speechModel: string
  speechVoice: string
  speechSecretPlaintext: string
  videoMode: 'off' | 'mock' | 'live'
  musicEnabled: boolean
  sunoBaseUrl: string
  dailyBudgetCny: string
  approvalMode: 'off' | 'threshold' | 'always'
  approvalThresholdCny: string
  wechatAppId: string
  wechatAuthor: string
  wechatTheme: WechatThemeId
  wechatSecretPlaintext: string
}

function buildInitialDraft(s?: ContentStudioSettingsSnapshot): ConfigDraft {
  const activeCh = s?.channels?.find(c => c.id === s.activeImageChannelId) ?? s?.channels?.[0]
  return {
    channelId: activeCh?.id ?? 'default',
    channelName: activeCh?.name ?? 'OpenAI 官方',
    presetId: activeCh?.presetId ?? 'openai',
    imageBaseUrl: activeCh?.baseUrl ?? s?.image.baseUrl ?? 'https://api.openai.com/v1',
    imageModel: activeCh?.model ?? s?.image.model ?? 'gpt-image-1',
    videoModel: activeCh?.videoModel ?? 'sora-2',
    allowLocal: activeCh?.allowLocal ?? s?.image.allowLocal ?? false,
    imageSecretPlaintext: '',
    speechMode: s?.speech.mode ?? 'off',
    speechBaseUrl: s?.speech.baseUrl ?? 'https://api.openai.com/v1',
    speechModel: s?.speech.model ?? 'gpt-4o-mini-tts',
    speechVoice: s?.speech.voice ?? 'alloy',
    speechSecretPlaintext: '',
    videoMode: s?.video.mode ?? 'off',
    musicEnabled: s?.music.experimentalEnabled ?? false,
    sunoBaseUrl: s?.music.sunoBaseUrl ?? '',
    dailyBudgetCny: String(s?.budget.dailyBudgetCny ?? 50),
    approvalMode: s?.budget.approvalMode ?? 'threshold',
    approvalThresholdCny: String(s?.budget.approvalThresholdCny ?? 5),
    wechatAppId: s?.wechat.appId ?? '',
    wechatAuthor: s?.wechat.defaultAuthor ?? '',
    wechatTheme: s?.wechat.defaultTheme ?? 'editorial',
    wechatSecretPlaintext: '',
  }
}

function PresetCatalogBar({
  activePresetId,
  onSelectPreset,
  onOpenKeyUrl,
}: {
  activePresetId: string
  onSelectPreset: (p: ContentProviderPreset) => void
  onOpenKeyUrl: (url: string, name: string) => void
}) {
  const currentPreset = CONTENT_PROVIDER_PRESETS.find(p => p.id === activePresetId)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="field-label">{`11 家供应商一键预设 (${CONTENT_PROVIDER_PRESETS.length})`}</span>
        {currentPreset ? (
          <button
            type="button"
            class="btn btn-soft btn-sm"
            data-testid="preset-apply-key-btn"
            onClick={() => onOpenKeyUrl(currentPreset.keyConsoleUrl, currentPreset.name)}
          >
            <Icon name="externalLink" size={12} />
            <span>{`去 ${currentPreset.name} 申请 Key`}</span>
          </button>
        ) : null}
      </div>
      <div class="preset-chip-grid" data-testid="content-preset-grid">
        {CONTENT_PROVIDER_PRESETS.map(p => (
          <button
            key={p.id}
            type="button"
            class={`preset-chip ${activePresetId === p.id ? 'active' : ''}`}
            data-testid={`preset-chip-${p.id}`}
            onClick={() => onSelectPreset(p)}
          >
            <span>{p.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

function ProvidersTab({
  draft,
  settings,
  busy,
  discoveredModels,
  testResult,
  onPatch,
  onSelectPreset,
  onSelectChannel,
  onSaveChannel,
  onDeleteChannel,
  onDiscoverModels,
  onOpenKeyUrl,
  onTest,
}: {
  draft: ConfigDraft
  settings?: ContentStudioSettingsSnapshot
  busy: boolean
  discoveredModels: string[]
  testResult: ContentProviderTestResult | null
  onPatch: (patch: Partial<ConfigDraft>) => void
  onSelectPreset: (p: ContentProviderPreset) => void
  onSelectChannel: (id: string) => void
  onSaveChannel: () => void
  onDeleteChannel: (id: string) => void
  onDiscoverModels: () => void
  onOpenKeyUrl: (url: string, name: string) => void
  onTest: (target: 'image' | 'speech') => void
}) {
  const channels = settings?.channels ?? []
  const presetModels = CONTENT_PROVIDER_PRESETS.find(p => p.id === draft.presetId)?.suggestedModels ?? []
  const modelChoices = [...new Set([...discoveredModels, ...presetModels, draft.imageModel].filter(Boolean))]

  return (
    <div class="list" style={{ gap: '10px' }}>
      <PresetCatalogBar activePresetId={draft.presetId} onSelectPreset={onSelectPreset} onOpenKeyUrl={onOpenKeyUrl} />

      <div class="channel-list-pills">
        {channels.map(ch => (
          <div key={ch.id} class="row-actions" style={{ gap: '4px' }}>
            <button
              type="button"
              class={`host-pill ${draft.channelId === ch.id ? 'active' : ''}`}
              data-testid={`content-channel-pill-${ch.id}`}
              onClick={() => onSelectChannel(ch.id)}
            >
              <span>{ch.name}</span>
              {ch.secretConfigured ? <span class="pill pill-ok" style={{ fontSize: '9px', padding: '0 4px' }}>已配</span> : null}
            </button>
            {channels.length > 1 && ch.id !== 'default' ? (
              <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} onClick={() => onDeleteChannel(ch.id)}>×</button>
            ) : null}
          </div>
        ))}
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          data-testid="content-channel-new-btn"
          onClick={() => onPatch({ channelId: `ch_${Date.now().toString(36)}`, channelName: '新增通道', imageSecretPlaintext: '' })}
        >
          + 新建通道
        </button>
      </div>

      <div class="content-split">
        <div class="field-group">
          <label class="field-label">通道名称</label>
          <input class="input" value={draft.channelName} onInput={e => onPatch({ channelName: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-group">
          <label class="field-label">生图接口 Base URL</label>
          <input class="input mono" data-testid="content-image-baseurl" value={draft.imageBaseUrl} onInput={e => onPatch({ imageBaseUrl: (e.target as HTMLInputElement).value })} />
        </div>
      </div>

      <div class="content-split">
        <div class="field-group">
          <label class="field-label">默认生图模型</label>
          <div class="row-actions">
            <input class="input mono" style={{ flex: 1 }} data-testid="content-image-model" value={draft.imageModel} onInput={e => onPatch({ imageModel: (e.target as HTMLInputElement).value })} />
            <button type="button" class="btn btn-ghost btn-sm" data-testid="content-discover-models-btn" disabled={busy} onClick={onDiscoverModels}>
              拉取模型
            </button>
          </div>
          {modelChoices.length > 0 ? (
            <select class="select" style={{ marginTop: '4px' }} value={draft.imageModel} onChange={e => onPatch({ imageModel: (e.target as HTMLSelectElement).value })}>
              {modelChoices.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          ) : null}
        </div>
        <div class="field-group">
          <label class="field-label">{`API Key (${settings?.image.secretConfigured ? settings.image.secretHint || '已配置' : '未配置'})`}</label>
          <input class="input mono" type="password" placeholder="留空保留已存密钥；输入将加密存 Vault" value={draft.imageSecretPlaintext} onInput={e => onPatch({ imageSecretPlaintext: (e.target as HTMLInputElement).value })} />
          <label class="field-label" style={{ marginTop: '4px' }}>默认视频模型</label>
          <input class="input mono" value={draft.videoModel} onInput={e => onPatch({ videoModel: (e.target as HTMLInputElement).value })} />
        </div>
      </div>

      <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <Switch checked={draft.allowLocal} label="允许本地回环 HTTP (127.0.0.1)" onChange={() => onPatch({ allowLocal: !draft.allowLocal })} />
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-testid="content-save-channel-btn" disabled={busy} onClick={onSaveChannel}>保存此通道</button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="content-test-provider-btn" disabled={busy} onClick={() => onTest('image')}>
            <Icon name="zap" size={12} /><span>测试连通</span>
          </button>
        </div>
      </div>

      <div class="content-split">
        <div class="field-group">
          <label class="field-label">语音合成模式 (TTS)</label>
          <select class="select" value={draft.speechMode} onChange={e => onPatch({ speechMode: (e.target as HTMLSelectElement).value as 'off' | 'mock' | 'live' })}>
            <option value="off">off (关闭)</option><option value="mock">mock (本地模拟)</option><option value="live">live (OpenAI 兼容)</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label">默认音色 (Voice)</label>
          <input class="input mono" value={draft.speechVoice} onInput={e => onPatch({ speechVoice: (e.target as HTMLInputElement).value })} />
        </div>
      </div>
      {testResult ? (
        <div class={`row-card ${testResult.ok ? 'pill-ok' : 'pill-warn'}`} data-testid="content-provider-test-result">
          <span class="row-sub">{`${testResult.target}: ${testResult.message}`}</span>
        </div>
      ) : null}
    </div>
  )
}

function VideoMusicTab({ draft, onPatch, busy, onTest }: {
  draft: ConfigDraft
  onPatch: (patch: Partial<ConfigDraft>) => void
  busy: boolean
  onTest: (target: 'music') => void
}) {
  return (
    <div class="list" style={{ gap: '10px' }}>
      <div class="field-group">
        <label class="field-label">视频生成模式</label>
        <select class="select" value={draft.videoMode} onChange={e => onPatch({ videoMode: (e.target as HTMLSelectElement).value as 'off' | 'mock' | 'live' })}>
          <option value="off">off (仅分镜预规划与导出)</option>
          <option value="mock">mock (本地模拟渲染)</option>
          <option value="live">live (预留接入口)</option>
        </select>
      </div>
      <Switch checked={draft.musicEnabled} label="启用实验性 Suno 音乐适配器 (需自托管 suno-api)" onChange={() => onPatch({ musicEnabled: !draft.musicEnabled })} />
      <div class="field-group">
        <label class="field-label">Suno 服务 Base URL</label>
        <input class="input mono" placeholder="http://127.0.0.1:3000" value={draft.sunoBaseUrl} onInput={e => onPatch({ sunoBaseUrl: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => onTest('music')}>测试 Suno 连通</button>
      </div>
    </div>
  )
}

function BudgetTab({ draft, onPatch }: { draft: ConfigDraft; onPatch: (patch: Partial<ConfigDraft>) => void }) {
  return (
    <div class="list" style={{ gap: '10px' }}>
      <div class="field-group">
        <label class="field-label">每日预算上限 (CNY)</label>
        <input class="input num" type="number" min={0} data-testid="content-budget-input" value={draft.dailyBudgetCny} onInput={e => onPatch({ dailyBudgetCny: (e.target as HTMLInputElement).value })} />
      </div>
      <div class="content-split">
        <div class="field-group">
          <label class="field-label">费用审批策略</label>
          <select class="select" value={draft.approvalMode} onChange={e => onPatch({ approvalMode: (e.target as HTMLSelectElement).value as 'off' | 'threshold' | 'always' })}>
            <option value="threshold">threshold (超阈值需审批)</option>
            <option value="always">always (每次生成均审批)</option>
            <option value="off">off (免审批)</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label">审批触发阈值 (CNY)</label>
          <input class="input num" type="number" min={0} data-testid="content-threshold-input" value={draft.approvalThresholdCny} onInput={e => onPatch({ approvalThresholdCny: (e.target as HTMLInputElement).value })} />
        </div>
      </div>
    </div>
  )
}

function WechatCredentialsTab({
  draft,
  settings,
  busy,
  onPatch,
  onTest,
}: {
  draft: ConfigDraft
  settings?: ContentStudioSettingsSnapshot
  busy: boolean
  onPatch: (patch: Partial<ConfigDraft>) => void
  onTest: (target: 'wechat') => void
}) {
  return (
    <div class="list" style={{ gap: '10px' }}>
      <div class="content-split">
        <div class="field-group">
          <label class="field-label">公众号 AppID</label>
          <input class="input mono" data-testid="wechat-appid-input" placeholder="wx..." value={draft.wechatAppId} onInput={e => onPatch({ wechatAppId: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-group">
          <label class="field-label">{`AppSecret (${settings?.wechat.secretConfigured ? settings.wechat.secretHint || '已配置' : '未配置'})`}</label>
          <input class="input mono" type="password" data-testid="wechat-secret-input" placeholder="输入后 AES-256-GCM 加密入库" value={draft.wechatSecretPlaintext} onInput={e => onPatch({ wechatSecretPlaintext: (e.target as HTMLInputElement).value })} />
        </div>
      </div>
      <div class="content-split">
        <div class="field-group">
          <label class="field-label">默认署名作者</label>
          <input class="input" value={draft.wechatAuthor} onInput={e => onPatch({ wechatAuthor: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field-group">
          <label class="field-label">默认排版主题</label>
          <select class="select" value={draft.wechatTheme} onChange={e => onPatch({ wechatTheme: (e.target as HTMLSelectElement).value as WechatThemeId })}>
            <option value="editorial">深度编辑 (微信绿)</option>
            <option value="tech-minimal">极客蓝调</option>
            <option value="warm-magazine">暖刊杂志</option>
            <option value="dark-accent">夜航专栏</option>
          </select>
        </div>
      </div>
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="row-sub">需在微信公众平台将本机出口 IP 加入白名单</span>
        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => onTest('wechat')}>测试公众号鉴权</button>
      </div>
    </div>
  )
}

/** 内容创作全量可编辑设置抽屉（11 家预设/多模型通道/Vault 密钥/预算阈值/公众号凭据）。 */
export function ContentConfigDrawer({ open, settings, busy, onClose, onRunAction }: ContentConfigDrawerProps) {
  const [tab, setTab] = useState<ConfigTabId>('providers')
  const [draft, setDraft] = useState<ConfigDraft>(() => buildInitialDraft(settings))
  const [dirty, setDirty] = useState(false)
  const [testResult, setTestResult] = useState<ContentProviderTestResult | null>(null)
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([])

  useEffect(() => {
    if (!open) return
    setDraft(buildInitialDraft(settings))
    setDirty(false)
    setTestResult(null)
    const activeCh = settings?.channels?.find(c => c.id === settings.activeImageChannelId) ?? settings?.channels?.[0]
    setDiscoveredModels(activeCh?.discoveredModels ?? [])
  }, [open, settings])

  const patchDraft = (patch: Partial<ConfigDraft>) => {
    setDraft(prev => ({ ...prev, ...patch }))
    setDirty(true)
  }

  const selectChannel = (id: string) => {
    const ch = settings?.channels?.find(c => c.id === id)
    if (!ch) return
    setDiscoveredModels(ch.discoveredModels ?? [])
    patchDraft({
      channelId: ch.id,
      channelName: ch.name,
      presetId: ch.presetId ?? 'openai',
      imageBaseUrl: ch.baseUrl,
      imageModel: ch.model,
      videoModel: ch.videoModel ?? 'sora-2',
      allowLocal: ch.allowLocal,
      imageSecretPlaintext: '',
    })
  }

  const applyPreset = (p: ContentProviderPreset) => {
    patchDraft({
      presetId: p.id,
      channelName: p.name,
      imageBaseUrl: p.baseUrl,
      imageModel: p.defaultImageModel,
      videoModel: p.defaultVideoModel ?? draft.videoModel,
      allowLocal: Boolean(p.allowLocal),
    })
  }

  const saveChannel = async () => {
    await onRunAction('save_content_channel', {
      id: draft.channelId,
      name: draft.channelName,
      presetId: draft.presetId,
      baseUrl: draft.imageBaseUrl,
      model: draft.imageModel,
      videoModel: draft.videoModel,
      allowLocal: draft.allowLocal,
      activateFor: 'both',
      ...(draft.imageSecretPlaintext.trim() ? { secretPlaintext: draft.imageSecretPlaintext.trim() } : {}),
    }, `模型通道「${draft.channelName}」已保存`)
    setDirty(false)
  }

  const discoverModels = async () => {
    const res = await onRunAction('discover_content_models', {
      channelId: draft.channelId,
      baseUrl: draft.imageBaseUrl,
      allowLocal: draft.allowLocal,
      ...(draft.imageSecretPlaintext.trim() ? { secretPlaintext: draft.imageSecretPlaintext.trim() } : {}),
    })
    if (res.discoveredModels?.models?.length) {
      setDiscoveredModels(res.discoveredModels.models)
      patchDraft({ imageModel: res.discoveredModels.models[0] })
    }
  }

  const runTest = async (target: 'image' | 'speech' | 'music' | 'wechat') => {
    const res = await onRunAction('test_content_provider', { target })
    if (res.providerTest) setTestResult(res.providerTest)
  }

  const saveAll = async () => {
    await onRunAction('save_content_config', {
      activeImageChannelId: draft.channelId,
      activeVideoChannelId: draft.channelId,
      channel: {
        id: draft.channelId,
        name: draft.channelName,
        presetId: draft.presetId,
        baseUrl: draft.imageBaseUrl,
        model: draft.imageModel,
        videoModel: draft.videoModel,
        allowLocal: draft.allowLocal,
        activateFor: 'both',
        ...(draft.imageSecretPlaintext.trim() ? { secretPlaintext: draft.imageSecretPlaintext.trim() } : {}),
      },
      image: {
        baseUrl: draft.imageBaseUrl,
        model: draft.imageModel,
        allowLocal: draft.allowLocal,
        ...(draft.imageSecretPlaintext.trim() ? { secretPlaintext: draft.imageSecretPlaintext.trim() } : {}),
      },
      speech: {
        mode: draft.speechMode,
        baseUrl: draft.speechBaseUrl,
        model: draft.speechModel,
        voice: draft.speechVoice,
        ...(draft.speechSecretPlaintext.trim() ? { secretPlaintext: draft.speechSecretPlaintext.trim() } : {}),
      },
      video: { mode: draft.videoMode },
      music: { experimentalEnabled: draft.musicEnabled, sunoBaseUrl: draft.sunoBaseUrl },
      budget: {
        dailyBudgetCny: Number(draft.dailyBudgetCny) || 50,
        approvalMode: draft.approvalMode,
        approvalThresholdCny: Number(draft.approvalThresholdCny) || 5,
      },
      wechat: {
        appId: draft.wechatAppId,
        defaultAuthor: draft.wechatAuthor,
        defaultTheme: draft.wechatTheme,
        ...(draft.wechatSecretPlaintext.trim() ? { secretPlaintext: draft.wechatSecretPlaintext.trim() } : {}),
      },
    }, '内容创作配置已保存并加密写入本机 Vault')
    setDirty(false)
  }

  return (
    <Drawer open={open} title="内容创作供应商与预算配置" onClose={onClose}>
      <div class="seg" style={{ marginBottom: '12px' }}>
        <button type="button" class="seg-btn" data-active={tab === 'providers' ? 'true' : 'false'} onClick={() => setTab('providers')}>模型通道</button>
        <button type="button" class="seg-btn" data-active={tab === 'video-music' ? 'true' : 'false'} onClick={() => setTab('video-music')}>视频与音乐</button>
        <button type="button" class="seg-btn" data-active={tab === 'budget' ? 'true' : 'false'} onClick={() => setTab('budget')}>预算与审批</button>
        <button type="button" class="seg-btn" data-active={tab === 'wechat' ? 'true' : 'false'} onClick={() => setTab('wechat')}>公众号凭据</button>
      </div>
      {tab === 'providers' ? (
        <ProvidersTab
          draft={draft}
          settings={settings}
          busy={busy}
          discoveredModels={discoveredModels}
          testResult={testResult}
          onPatch={patchDraft}
          onSelectPreset={applyPreset}
          onSelectChannel={selectChannel}
          onSaveChannel={() => void saveChannel()}
          onDeleteChannel={id => void onRunAction('delete_content_channel', { channelId: id }, '已删除通道')}
          onDiscoverModels={() => void discoverModels()}
          onOpenKeyUrl={(url, name) => void onRunAction('open_external_url', { url }, `已打开 ${name} 密钥控制台`)}
          onTest={t => void runTest(t)}
        />
      ) : null}
      {tab === 'video-music' ? <VideoMusicTab draft={draft} busy={busy} onPatch={patchDraft} onTest={t => void runTest(t)} /> : null}
      {tab === 'budget' ? <BudgetTab draft={draft} onPatch={patchDraft} /> : null}
      {tab === 'wechat' ? <WechatCredentialsTab draft={draft} settings={settings} busy={busy} onPatch={patchDraft} onTest={t => void runTest(t)} /> : null}
      <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '14px', paddingTop: '12px', borderTop: '1px solid var(--line-1)' }}>
        <span class="row-sub">{dirty ? '有未保存更改' : `配置文件: ${settings?.configPath ?? '~/.scale/content-studio.json'}`}</span>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}>关闭</button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="content-save-config-btn" disabled={busy} onClick={() => void saveAll()}>保存配置</button>
        </div>
      </div>
    </Drawer>
  )
}
