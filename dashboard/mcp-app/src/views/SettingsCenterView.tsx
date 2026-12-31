import { useState } from 'preact/hooks'
import { WECHAT_THEME_CATALOG } from '../../../../src/shared/contentStudioTypes.js'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  ContentStudioSettingsSnapshot,
  LearningSubTab,
  SettingsSubTab,
  StudioAppState,
  WechatThemeId,
  WorkspaceDomainId,
} from '../types'
import { ChannelEditorPanel } from './ChannelEditorPanel'
import { ChannelsGovernanceView } from './ChannelsGovernanceView'
import { CloudSyncView } from './CloudSyncView'
import { LearningDistillationView } from './LearningDistillationView'
import { SecurityCenterView } from './SecurityCenterView'
import { VaultHubView } from './VaultHubView'

interface SettingsCenterViewProps {
  state: StudioAppState
  subTab: SettingsSubTab
  learningTab?: LearningSubTab
  govMode: 'standards' | 'evolution'
  busy: boolean
  onLearningTabChange?: (next: LearningSubTab) => void
  onGovModeChange: (next: 'standards' | 'evolution') => void
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function ComfyUiConfigSection({
  settings,
  busy,
  onRunAction,
  onToast,
}: {
  settings: ContentStudioSettingsSnapshot
  busy: boolean
  onRunAction: SettingsCenterViewProps['onRunAction']
  onToast: SettingsCenterViewProps['onToast']
}) {
  const [baseUrl, setBaseUrl] = useState(settings.comfyui?.baseUrl ?? 'http://127.0.0.1:8188')
  const [allowLocal, setAllowLocal] = useState(settings.comfyui?.allowLocal ?? true)
  const [defaultCheckpoint, setDefaultCheckpoint] = useState(settings.comfyui?.defaultCheckpoint ?? '')

  return (
    <div class="card" data-testid="settings-comfyui-panel">
      <div class="card-head">
        <h3 class="card-title">本地 ComfyUI 服务连接配置</h3>
        <button
          type="button"
          class="btn btn-soft btn-sm"
          disabled={busy}
          onClick={() => void onRunAction('probe_comfyui', { baseUrl, allowLocal }).then(r => r.comfyProbe && onToast(r.comfyProbe.message, r.comfyProbe.ok ? 'ok' : 'error'))}
        >
          立即探测连接
        </button>
      </div>
      <div class="settings-form-grid">
        <div class="field-group">
          <label class="field-label">ComfyUI HTTP 地址</label>
          <input class="input mono" value={baseUrl} onInput={e => setBaseUrl((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">默认 Checkpoint 模型</label>
          <input class="input mono" placeholder="可选，如 flux1-dev.safetensors" value={defaultCheckpoint} onInput={e => setDefaultCheckpoint((e.target as HTMLInputElement).value)} />
        </div>
      </div>
      <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '10px' }}>
        <Switch checked={allowLocal} label="允许本地回环 127.0.0.1 HTTP" onChange={() => setAllowLocal(v => !v)} />
        <button
          type="button"
          class="btn btn-primary btn-sm"
          disabled={busy}
          onClick={() => void onRunAction('save_content_config', { settings: { comfyui: { baseUrl, allowLocal, defaultCheckpoint } } }, 'ComfyUI 配置已保存')}
        >
          保存 ComfyUI 配置
        </button>
      </div>
    </div>
  )
}

function WechatAndBudgetSection({
  settings,
  busy,
  onRunAction,
}: {
  settings: ContentStudioSettingsSnapshot
  busy: boolean
  onRunAction: SettingsCenterViewProps['onRunAction']
}) {
  const [appId, setAppId] = useState(settings.wechat.appId)
  const [appSecret, setAppSecret] = useState('')
  const [defaultAuthor, setDefaultAuthor] = useState(settings.wechat.defaultAuthor)
  const [defaultTheme, setDefaultTheme] = useState<WechatThemeId>(settings.wechat.defaultTheme)
  const [videoMode, setVideoMode] = useState(settings.video.mode)
  const [dailyBudgetCny, setDailyBudgetCny] = useState(settings.budget.dailyBudgetCny)
  const [approvalMode, setApprovalMode] = useState(settings.budget.approvalMode)

  const handleSave = () => {
    void onRunAction('save_content_config', {
      settings: {
        video: { mode: videoMode },
        budget: { dailyBudgetCny: Number(dailyBudgetCny) || 50, approvalMode },
        wechat: {
          appId: appId.trim(),
          defaultAuthor: defaultAuthor.trim(),
          defaultTheme,
          ...(appSecret.trim() ? { secretPlaintext: appSecret.trim() } : {}),
        },
      },
    }, '公众号与预算策略已保存')
    setAppSecret('')
  }

  return (
    <div class="card" data-testid="settings-wechat-budget-panel">
      <div class="card-head">
        <h3 class="card-title">微信公众号凭据与内容成本护栏</h3>
        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void onRunAction('test_content_provider', { target: 'wechat' }, '已完成公众号鉴权检查')}>
          验证微信草稿箱权限
        </button>
      </div>
      <div class="settings-form-grid">
        <div class="field-group">
          <label class="field-label">公众号 AppID</label>
          <input class="input mono" value={appId} onInput={e => setAppId((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">AppSecret（AES-256-GCM 加密入库）</label>
          <input class="input mono" type="password" placeholder={settings.wechat.secretRef ? '已加密配置' : '输入 AppSecret'} value={appSecret} onInput={e => setAppSecret((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">默认作者</label>
          <input class="input" value={defaultAuthor} onInput={e => setDefaultAuthor((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field-group">
          <label class="field-label">默认排版主题 (wewrite 14 套)</label>
          <select class="select" value={defaultTheme} onChange={e => setDefaultTheme((e.target as HTMLSelectElement).value as WechatThemeId)}>
            {WECHAT_THEME_CATALOG.map(t => (
              <option key={t.id} value={t.id}>{`${t.label} — ${t.desc.slice(0, 14)}`}</option>
            ))}
          </select>
        </div>
        <div class="field-group">
          <label class="field-label">视频引擎执行模式</label>
          <select class="select" value={videoMode} onChange={e => setVideoMode((e.target as HTMLSelectElement).value as 'off' | 'mock' | 'live')}>
            <option value="off">关闭</option>
            <option value="mock">Mock 联调仿真</option>
            <option value="live">Live 在线视频通道</option>
          </select>
        </div>
        <div class="field-group">
          <label class="field-label">日预算上限 (CNY)</label>
          <input class="input num" type="number" min={0} value={dailyBudgetCny} onInput={e => setDailyBudgetCny(Number((e.target as HTMLInputElement).value))} />
        </div>
        <div class="field-group">
          <label class="field-label">高成本审批门禁</label>
          <select class="select" value={approvalMode} onChange={e => setApprovalMode((e.target as HTMLSelectElement).value as 'off' | 'threshold' | 'always')}>
            <option value="threshold">超阈值需审批</option>
            <option value="always">每次人工审批</option>
            <option value="off">免审批</option>
          </select>
        </div>
      </div>
      <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '12px' }}>
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={handleSave}>保存公众号与预算配置</button>
      </div>
    </div>
  )
}

/** 全局统一配置中心：整合多供应商模型通道、ComfyUI、公众号与预算、IM 集成、治理规范、宿主管理与发布。 */
export function SettingsCenterView({
  state,
  subTab,
  learningTab,
  govMode,
  busy,
  onLearningTabChange,
  onGovModeChange,
  onNavigate,
  onRunAction,
  onToast,
}: SettingsCenterViewProps) {
  const settings = state.contentStudio?.settings
  if (subTab === 'providers' && settings) {
    return <ChannelEditorPanel settings={settings} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'comfyui' && settings) {
    return <ComfyUiConfigSection settings={settings} busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  if (subTab === 'wechat' && settings) {
    return <WechatAndBudgetSection settings={settings} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'sync') {
    return <CloudSyncView state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  if (subTab === 'vault') {
    return (
      <VaultHubView
        state={state}
        busy={busy}
        onNavigate={(d, s) => onNavigate?.(d, s)}
        onRunAction={onRunAction}
        onToast={onToast}
      />
    )
  }
  if (subTab === 'security') {
    return (
      <SecurityCenterView
        state={state}
        busy={busy}
        onNavigate={onNavigate}
        onRunAction={onRunAction}
        onToast={onToast}
      />
    )
  }
  if (subTab === 'learning') {
    return (
      <LearningDistillationView
        state={state}
        activeTab={learningTab}
        onTabChange={onLearningTabChange}
        onNavigate={onNavigate}
        busy={busy}
        onRunAction={onRunAction}
        onToast={onToast}
      />
    )
  }
  if (subTab === 'im') {
    return <ChannelsGovernanceView state={state} subTab="channels" busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  if (subTab === 'governance') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="settings-governance-panel">
        <div class="seg" style={{ width: 'fit-content' }}>
          <button type="button" class="seg-btn" data-active={govMode === 'standards' ? 'true' : 'false'} onClick={() => onGovModeChange('standards')}>规范与拦截规则</button>
          <button type="button" class="seg-btn" data-active={govMode === 'evolution' ? 'true' : 'false'} onClick={() => onGovModeChange('evolution')}>进化 Diff 审核</button>
        </div>
        <ChannelsGovernanceView state={state} subTab={govMode} busy={busy} onRunAction={onRunAction} onToast={onToast} />
      </div>
    )
  }
  const resolvedSubTab = subTab === 'sessions' || subTab === 'agents' || subTab === 'workspace' ? subTab : 'workspace'
  return <ChannelsGovernanceView state={state} subTab={resolvedSubTab} busy={busy} onRunAction={onRunAction} onToast={onToast} />
}
