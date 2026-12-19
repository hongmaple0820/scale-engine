import { render } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { CommandPalette, type CommandItem } from './components/CommandPalette'
import { Icon, type IconName } from './components/Icon'
import { OnboardingGuide } from './components/OnboardingGuide'
import { WorkspaceSwitcher } from './components/WorkspaceSwitcher'
import { HttpStudioTransport, McpStudioTransport, readEmbeddedSnapshot, type StudioTransport } from './transport'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  ContentSubTab,
  CrossModuleAssetPayload,
  DeliverySubTab,
  ExplorerSubTab,
  PrimaryDomainId,
  SettingsSubTab,
  StudioAppState,
  WorkspaceDomainId,
} from './types'
import { markOnboardingDismissed, type OnboardingStep } from './utils/onboarding'
import { applyThemeToDocument, readStoredTheme, saveStoredTheme, type ThemeMode } from './utils/theme'
import { ContentStudioView } from './views/ContentStudioView'
import { DeliveryView } from './views/DeliveryView'
import { HomeView } from './views/HomeView'
import { MemoryPromptsView } from './views/MemoryPromptsView'
import { SettingsCenterView } from './views/SettingsCenterView'
import { SkillsHubView } from './views/SkillsHubView'

interface ToastMessage {
  id: number
  text: string
  tone: 'ok' | 'error'
}

interface RouteState {
  domain: PrimaryDomainId
  explorerSub: ExplorerSubTab
  contentSub: ContentSubTab
  settingsSub: SettingsSubTab
  govMode: 'standards' | 'evolution'
}

const DOMAIN_NAV: Array<{ id: PrimaryDomainId; icon: IconName; label: string; shortcut: string }> = [
  { id: 'home', icon: 'home', label: '工作台', shortcut: 'Alt+1' },
  { id: 'explorer', icon: 'layers', label: '文档与产物', shortcut: 'Alt+2' },
  { id: 'content', icon: 'palette', label: '创作中心', shortcut: 'Alt+3' },
  { id: 'settings', icon: 'sliders', label: '配置中心', shortcut: 'Alt+4' },
]

function routeFromHash(rawHash: string = window.location.hash): Partial<RouteState> {
  const hash = (rawHash || '').replace(/^#\/?/, '').trim().toLowerCase()
  if (hash === 'home' || hash === 'overview' || hash === 'command' || hash === 'costs') return { domain: 'home' }
  if (hash === 'explorer' || hash === 'delivery' || hash === 'documents') return { domain: 'explorer', explorerSub: 'documents' }
  if (hash === 'memory-prompts' || hash === 'memory' || hash === 'knowledge') return { domain: 'explorer', explorerSub: 'memory' }
  if (hash === 'prompts') return { domain: 'explorer', explorerSub: 'prompts' }
  if (hash === 'skills' || hash === 'skill-hub' || hash === 'skill-market' || hash === 'skill-composer') return { domain: 'explorer', explorerSub: 'skills' }
  if (hash === 'agentos') return { domain: 'explorer', explorerSub: 'agentos' }
  if (hash === 'workflow') return { domain: 'explorer', explorerSub: 'workflow' }
  if (hash === 'topology') return { domain: 'explorer', explorerSub: 'topology' }
  if (hash === 'monitoring' || hash === 'shield') return { domain: 'explorer', explorerSub: 'shield' }
  if (hash === 'canvas') return { domain: 'content', contentSub: 'canvas' }
  if (hash === 'pose') return { domain: 'content', contentSub: 'pose' }
  if (hash === 'comfyui') return { domain: 'content', contentSub: 'comfyui' }
  if (hash === 'content' || hash === 'wechat') return { domain: 'content', contentSub: 'wechat' }
  if (hash === 'media' || hash === 'image') return { domain: 'content', contentSub: 'image' }
  if (hash === 'video') return { domain: 'content', contentSub: 'video' }
  if (hash === 'audio' || hash === 'music') return { domain: 'content', contentSub: 'audio' }
  if (hash === 'settings' || hash === 'providers') return { domain: 'settings', settingsSub: 'providers' }
  if (hash === 'comfyui-settings') return { domain: 'settings', settingsSub: 'comfyui' }
  if (hash === 'wechat-settings') return { domain: 'settings', settingsSub: 'wechat' }
  if (hash === 'channels-governance' || hash === 'integrations' || hash === 'channels' || hash === 'im') return { domain: 'settings', settingsSub: 'im' }
  if (hash === 'sessions') return { domain: 'settings', settingsSub: 'sessions' }
  if (hash === 'governance' || hash === 'standards') return { domain: 'settings', settingsSub: 'governance', govMode: 'standards' }
  if (hash === 'evolution') return { domain: 'settings', settingsSub: 'governance', govMode: 'evolution' }
  if (hash === 'agents') return { domain: 'settings', settingsSub: 'agents' }
  if (hash === 'workspace') return { domain: 'settings', settingsSub: 'workspace' }
  return {}
}

function hashForRoute(r: RouteState): string {
  if (r.domain === 'home') return 'home'
  if (r.domain === 'explorer') return r.explorerSub === 'shield' ? 'monitoring' : r.explorerSub
  if (r.domain === 'content') return r.contentSub === 'wechat' ? 'content' : r.contentSub
  if (r.settingsSub === 'im') return 'integrations'
  if (r.settingsSub === 'comfyui') return 'comfyui-settings'
  if (r.settingsSub === 'wechat') return 'wechat-settings'
  if (r.settingsSub === 'governance') return r.govMode
  return r.settingsSub
}

function buildCommandItems(
  navigate: (domain: WorkspaceDomainId, subTab?: string) => void,
  runAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>,
  setTheme: (mode: ThemeMode) => void,
  isEmbedded: boolean,
  openBrowser: () => void,
): CommandItem[] {
  return [
    { id: 'home-main', label: '工作台 · 场景启动与待办收件箱 (Alt+1)', group: '工作台', run: () => navigate('home') },
    { id: 'exp-docs', label: '文档与产物 · 分区文件树与媒体画廊 (Alt+2)', group: '文档与产物', run: () => navigate('explorer', 'documents') },
    { id: 'exp-mem', label: '文档与产物 · 多源记忆 Hub', group: '文档与产物', run: () => navigate('explorer', 'memory') },
    { id: 'exp-pr', label: '文档与产物 · Prompt 工坊', group: '文档与产物', run: () => navigate('explorer', 'prompts') },
    { id: 'exp-skills', label: '文档与产物 · 技能中心 / 云市场 / 工作流编排', group: '文档与产物', run: () => navigate('explorer', 'skills') },
    { id: 'exp-os', label: '文档与产物 · AgentOS 任务队列', group: '文档与产物', run: () => navigate('explorer', 'agentos') },
    { id: 'exp-shield', label: '文档与产物 · Shield 拦截流', group: '文档与产物', run: () => navigate('explorer', 'shield') },
    { id: 'cnt-canvas', label: '创作中心 · 无限节点画布 (Alt+3)', group: '创作中心', run: () => navigate('content', 'canvas') },
    { id: 'cnt-pose', label: '创作中心 · 17 关节 3D 姿势库', group: '创作中心', run: () => navigate('content', 'pose') },
    { id: 'cnt-img', label: '创作中心 · AI 生图三栏工作台', group: '创作中心', run: () => navigate('content', 'image') },
    { id: 'cnt-comfy', label: '创作中心 · ComfyUI 本地工作流', group: '创作中心', run: () => navigate('content', 'comfyui') },
    { id: 'cnt-vid', label: '创作中心 · 视频与代码动效 (huashu)', group: '创作中心', run: () => navigate('content', 'video') },
    { id: 'cnt-wx', label: '创作中心 · 公众号 (wewrite) 闭环', group: '创作中心', run: () => navigate('content', 'wechat') },
    { id: 'set-prov', label: '配置中心 · 多模型通道与映射表 (Alt+4)', group: '配置中心', run: () => navigate('settings', 'providers') },
    { id: 'set-im', label: '配置中心 · 飞书与多端 IM 集成', group: '配置中心', run: () => navigate('settings', 'im') },
    { id: 'set-gov', label: '配置中心 · 规范中心与进化审核', group: '配置中心', run: () => navigate('settings', 'governance') },
    { id: 'set-ws', label: '配置中心 · 23 宿主插件与项目发布', group: '配置中心', run: () => navigate('settings', 'workspace') },
    { id: 'act-diag', label: '立即执行 6 项治理体检', group: '快捷动作', run: () => void runAction('diagnose_health', {}, '已完成 6 项治理体检') },
    { id: 'act-sync', label: '一键同步全部已检出宿主', group: '快捷动作', run: () => void runAction('sync_agents', {}, '已同步全部已检出宿主') },
    { id: 'act-scan', label: '扫描当前工作区增量门禁', group: '快捷动作', run: () => void runAction('scan_workspace', {}, '已完成增量门禁扫描') },
    { id: 'theme-light', label: '切换主题 · 亮色模式', group: '外观主题', run: () => setTheme('light') },
    { id: 'theme-dark', label: '切换主题 · 暗色模式', group: '外观主题', run: () => setTheme('dark') },
    { id: 'theme-system', label: '切换主题 · 跟随系统', group: '外观主题', run: () => setTheme('system') },
    ...(isEmbedded ? [{ id: 'act-browser', label: '在新窗口打开浏览器控制台', group: '快捷动作', run: openBrowser }] : []),
  ]
}

function ThemeSegmentedToggle({ theme, onChange }: { theme: ThemeMode; onChange: (m: ThemeMode) => void }) {
  const options: ReadonlyArray<{ id: ThemeMode; icon: IconName; label: string }> = [
    { id: 'light', icon: 'sun', label: '亮色主题' },
    { id: 'dark', icon: 'moon', label: '暗色主题' },
    { id: 'system', icon: 'monitor', label: '跟随系统' },
  ]
  return (
    <div class="theme-seg" data-testid="theme-toggle" role="group" aria-label="主题切换">
      {options.map(opt => (
        <button
          key={opt.id}
          type="button"
          class={`theme-btn ${theme === opt.id ? 'active' : ''}`}
          data-testid={`theme-btn-${opt.id}`}
          title={opt.label}
          aria-pressed={theme === opt.id}
          onClick={() => onChange(opt.id)}
        >
          <Icon name={opt.icon} size={13} />
        </button>
      ))}
    </div>
  )
}

function StudioTopbar({
  state,
  busy,
  theme,
  onThemeChange,
  onOpenCmd,
  onNavigate,
  onOpenGuide,
  onRefresh,
  onRunAction,
}: {
  state: StudioAppState
  busy: boolean
  theme: ThemeMode
  onThemeChange: (m: ThemeMode) => void
  onOpenCmd: () => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenGuide: () => void
  onRefresh: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const healthTone = state.health.status === 'error' ? 'error' : state.health.status === 'warn' ? 'warn' : 'ok'
  return (
    <header class="topbar">
      <div class="topbar-left">
        <div class="brand">
          <span class="brand-mark">S</span>
          <span>SCALE Studio</span>
          <span class="brand-ver num">{`v${state.version}`}</span>
        </div>
        <WorkspaceSwitcher
          state={state}
          busy={busy}
          onRunAction={onRunAction}
          onOpenWorkspaceTab={() => onNavigate('channels-governance', 'workspace')}
        />
      </div>
      <div class="topbar-right">
        <button type="button" class="cmd-trigger" onClick={onOpenCmd}>
          <Icon name="search" size={13} />
          <span>跳转 / 命令</span>
          <span class="kbd">Ctrl+K</span>
        </button>
        <ThemeSegmentedToggle theme={theme} onChange={onThemeChange} />
        <button
          type="button"
          class={`pill pill-${healthTone}`}
          style={{ border: 0, cursor: 'pointer' }}
          onClick={() => onNavigate('home')}
        >
          <span class="num">{`健康 ${state.health.score}`}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="onboarding-reopen-btn" onClick={onOpenGuide}>
          引导
        </button>
        <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={onRefresh}>
          <Icon name="refresh" size={13} />
          <span>{busy ? '同步中…' : '刷新'}</span>
        </button>
        <span class="hidden" data-page="shadow-replay">shadow-replay</span>
      </div>
    </header>
  )
}

function resolveSubTabItems(
  domain: PrimaryDomainId,
  state: StudioAppState,
  explorerSub: ExplorerSubTab,
  contentSub: ContentSubTab,
  settingsSub: SettingsSubTab,
  onExplorerSub: (tab: ExplorerSubTab) => void,
  onContentSub: (tab: ContentSubTab) => void,
  onSettingsSub: (tab: SettingsSubTab) => void,
): { active: string; items: Array<readonly [string, string]>; onSelect: (id: string) => void } | null {
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const installedCount = state.agents.filter(a => a.installed).length
  const promptTotal = state.knowledge.promptLibrary?.counts.total ?? state.knowledge.prompts.templates.length
  if (domain === 'explorer') {
    return {
      active: explorerSub,
      items: [
        ['documents', `文件与资产 (${state.knowledge.documents.length})`],
        ['memory', `多源记忆 (${state.knowledge.memoryHub?.availableCount ?? state.knowledge.memory.totalNodes})`],
        ['prompts', `提示词库 · Prompt 工坊 (${promptTotal})`],
        ['skills', `技能中心 (${state.skillHub?.uniqueSlugs ?? 0})`],
        ['agentos', `AgentOS (${state.workflow.taskCounts.total})`],
        ['workflow', `产物状态机 (${state.workflow.artifacts.length})`],
        ['topology', '多会话拓扑'],
        ['shield', `Shield (${state.commandCenter.totalObservations})`],
      ],
      onSelect: id => onExplorerSub(id as ExplorerSubTab),
    }
  }
  if (domain === 'content') {
    if (!state.contentStudio) {
      return { active: 'media', items: [['media', `Media 工坊 (${state.knowledge.media.jobsCount})`]], onSelect: () => {} }
    }
    return {
      active: contentSub,
      items: [
        ['canvas', '无限画布'],
        ['pose', '姿势图库'],
        ['image', 'AI 生图'],
        ['comfyui', 'ComfyUI'],
        ['video', '视频与分镜'],
        ['wechat', `公众号 (${state.contentStudio.wechat.drafts.length})`],
        ['audio', '音乐与配音'],
      ],
      onSelect: id => onContentSub(id as ContentSubTab),
    }
  }
  if (domain === 'settings') {
    const enabledImCount = Math.max(
      state.imHub?.channels.filter(c => c.enabled).length ?? 0,
      state.integrations.feishuRoutes.length,
    )
    return {
      active: settingsSub,
      items: [
        ['providers', `模型供应商 (${state.contentStudio?.settings?.channels.length ?? 0})`],
        ['comfyui', 'ComfyUI'],
        ['wechat', '公众号与预算'],
        ['im', `IM 通道 (${enabledImCount})`],
        ['sessions', `Agent 控制队列 (${state.integrations.sessions.length})`],
        ['governance', `规范与进化${pendingEvo > 0 ? ` (${pendingEvo})` : ''}`],
        ['agents', `多平台插件 (${installedCount}/${state.agents.length})`],
        ['workspace', '项目与发布'],
      ],
      onSelect: id => onSettingsSub(id as SettingsSubTab),
    }
  }
  return null
}

function DomainSubNav(props: {
  domain: PrimaryDomainId
  state: StudioAppState
  explorerSub: ExplorerSubTab
  contentSub: ContentSubTab
  settingsSub: SettingsSubTab
  onExplorerSub: (tab: ExplorerSubTab) => void
  onContentSub: (tab: ContentSubTab) => void
  onSettingsSub: (tab: SettingsSubTab) => void
}) {
  const config = resolveSubTabItems(
    props.domain, props.state, props.explorerSub, props.contentSub, props.settingsSub,
    props.onExplorerSub, props.onContentSub, props.onSettingsSub,
  )
  if (!config) return null
  return (
    <div class="subnav">
      {config.items.map(([id, label]) => (
        <button key={id} type="button" class="subtab" data-active={config.active === id ? 'true' : 'false'} onClick={() => config.onSelect(id)}>
          {label}
        </button>
      ))}
    </div>
  )
}

function DomainBody({
  domain, state, explorerSub, contentSub, settingsSub, govMode, busy, shieldFilter, pendingAsset,
  onConsumeAsset, onDispatchAsset, onGovModeChange, onShieldFilterChange, onNavigate, onOpenShield, onRunAction, onToast,
}: {
  domain: PrimaryDomainId
  state: StudioAppState
  explorerSub: ExplorerSubTab
  contentSub: ContentSubTab
  settingsSub: SettingsSubTab
  govMode: 'standards' | 'evolution'
  busy: boolean
  shieldFilter: string
  pendingAsset: CrossModuleAssetPayload | null
  onConsumeAsset: () => void
  onDispatchAsset: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onGovModeChange: (next: 'standards' | 'evolution') => void
  onShieldFilterChange: (next: string) => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenShield: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}) {
  if (domain === 'home') {
    return <HomeView state={state} busy={busy} onNavigate={onNavigate} onOpenShield={onOpenShield} onRunAction={onRunAction} onToast={onToast} />
  }
  if (domain === 'explorer') {
    if (explorerSub === 'memory' || explorerSub === 'prompts') {
      return <MemoryPromptsView state={state} subTab={explorerSub} busy={busy} onRunAction={onRunAction} onToast={onToast} />
    }
    if (explorerSub === 'skills') {
      return <SkillsHubView state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
    }
    return (
      <DeliveryView
        state={state}
        subTab={explorerSub as DeliverySubTab}
        busy={busy}
        shieldFilter={shieldFilter}
        onShieldFilterChange={onShieldFilterChange}
        onOpenShield={onOpenShield}
        onRunAction={onRunAction}
        onDispatchAsset={(target, p) => onDispatchAsset(target, { path: p.path, name: p.path.split('/').pop() || p.path, dataUri: p.dataUri, kind: p.kind })}
        onToast={onToast}
      />
    )
  }
  if (domain === 'content') {
    return (
      <ContentStudioView
        state={state}
        subTab={contentSub}
        busy={busy}
        pendingAsset={pendingAsset}
        onConsumeAsset={onConsumeAsset}
        onDispatchAsset={onDispatchAsset}
        onOpenSettings={() => onNavigate('settings', 'providers')}
        onRunAction={onRunAction}
        onToast={onToast}
      />
    )
  }
  return (
    <SettingsCenterView
      state={state}
      subTab={settingsSub}
      govMode={govMode}
      busy={busy}
      onGovModeChange={onGovModeChange}
      onRunAction={onRunAction}
      onToast={onToast}
    />
  )
}

function StudioSidebar({
  domain,
  collapsed,
  state,
  onToggleCollapse,
  onSelectDomain,
}: {
  domain: PrimaryDomainId
  collapsed: boolean
  state: StudioAppState
  onToggleCollapse: () => void
  onSelectDomain: (d: PrimaryDomainId) => void
}) {
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const docCount = state.knowledge.documents.length
  const activeTaskCount = state.workflow.taskCounts.total

  return (
    <aside class="sidebar" data-collapsed={collapsed ? 'true' : 'false'}>
      <div class="sidebar-head">
        {!collapsed ? <span>工作台导航</span> : null}
        <button type="button" class="btn btn-ghost btn-sm" onClick={onToggleCollapse} title="折叠侧边栏">
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={13} />
        </button>
      </div>
      {DOMAIN_NAV.map((item) => {
        const badge = item.id === 'home' ? String(state.health.score)
          : item.id === 'explorer' ? (activeTaskCount > 0 ? String(activeTaskCount) : String(docCount))
            : item.id === 'settings' && pendingEvo > 0 ? String(pendingEvo) : undefined
        return (
          <button key={item.id} type="button" class="nav-btn" data-testid={`nav-domain-${item.id}`} data-active={domain === item.id ? 'true' : 'false'} onClick={() => onSelectDomain(item.id)} title={`${item.label} (${item.shortcut})`}>
            <span class="nav-left">
              <span class="nav-icon"><Icon name={item.icon} size={16} /></span>
              <span class={collapsed ? 'nav-rail-caption' : ''}>{item.label}</span>
            </span>
            {!collapsed && badge ? (
              <span class={`pill num ${item.id === 'settings' && pendingEvo > 0 ? 'pill-warn' : 'pill-neutral'}`}>{badge}</span>
            ) : null}
          </button>
        )
      })}
    </aside>
  )
}

function useStudioEvents(
  transport: StudioTransport,
  onState: (s: StudioAppState) => void,
  onRoute: (next: Partial<RouteState>, options?: { fromHash?: boolean }) => void,
  onToggleCmd: () => void,
  onCloseCmd: () => void,
) {
  useEffect(() => {
    const unsub = transport.onPushPayload((payload) => { if (payload.state) onState(payload.state) })
    void transport.connect().catch(() => { /* fallback to embedded snapshot */ })
    const onHash = (e: HashChangeEvent) => {
      let nextHash = window.location.hash
      if (e?.newURL) {
        try {
          nextHash = new URL(e.newURL).hash
        } catch {
          nextHash = window.location.hash
        }
      }
      onRoute(routeFromHash(nextHash), { fromHash: true })
    }
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); onToggleCmd(); return }
      if (e.key === 'Escape') { onCloseCmd(); return }
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const target = e.target as HTMLElement | null
      const tag = target?.tagName?.toUpperCase()
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      const map: Record<string, PrimaryDomainId> = { '1': 'home', '2': 'explorer', '3': 'content', '4': 'settings' }
      const nextDomain = map[e.key]
      if (nextDomain) { e.preventDefault(); onRoute({ domain: nextDomain }) }
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('keydown', onKey)
    return () => { unsub(); window.removeEventListener('hashchange', onHash); window.removeEventListener('keydown', onKey); transport.destroy() }
  }, [])
}

const PASSIVE_READ_ACTIONS = new Set([
  'read_document',
  'load_canvas',
  'list_canvases',
  'list_pose_presets',
  'list_comfyui_templates',
  'get_im_onboarding_kit',
  'feishu_list_chats',
])

function useStudioAppState() {
  const initialHash = useMemo(() => routeFromHash(), [])
  const [state, setState] = useState<StudioAppState | null>(() => readEmbeddedSnapshot())
  const [domain, setDomain] = useState<PrimaryDomainId>(initialHash.domain ?? 'home')
  const [explorerSub, setExplorerSub] = useState<ExplorerSubTab>(initialHash.explorerSub ?? 'documents')
  const [contentSub, setContentSub] = useState<ContentSubTab>(initialHash.contentSub ?? 'wechat')
  const [settingsSub, setSettingsSub] = useState<SettingsSubTab>(initialHash.settingsSub ?? 'providers')
  const [govMode, setGovMode] = useState<'standards' | 'evolution'>(initialHash.govMode ?? 'standards')
  const [pendingAsset, setPendingAsset] = useState<CrossModuleAssetPayload | null>(null)
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme())
  const [collapsed, setCollapsed] = useState(true)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [busyCount, setBusyCount] = useState(0)
  const busy = busyCount > 0
  const incrementBusy = () => setBusyCount(c => c + 1)
  const decrementBusy = () => setBusyCount(c => Math.max(0, c - 1))
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [shieldFilter, setShieldFilter] = useState('')
  const [guideOpen, setGuideOpen] = useState(false)
  const isEmbedded = Boolean(window.parent && window.parent !== window)
  const transportRef = useRef<StudioTransport | null>(null)
  if (!transportRef.current) {
    transportRef.current = isEmbedded ? new McpStudioTransport(state?.version ?? '0.58.0') : new HttpStudioTransport('')
  }
  return {
    state, setState, domain, setDomain, explorerSub, setExplorerSub,
    contentSub, setContentSub, settingsSub, setSettingsSub, govMode, setGovMode,
    pendingAsset, setPendingAsset, theme, setTheme, collapsed, setCollapsed,
    cmdOpen, setCmdOpen, busy, incrementBusy, decrementBusy, toasts, setToasts, shieldFilter, setShieldFilter,
    guideOpen, setGuideOpen, isEmbedded, transport: transportRef.current,
  }
}

function normalizeNavRoute(nextDomain: WorkspaceDomainId, subTab?: string): Partial<RouteState> {
  if (nextDomain === 'delivery') {
    return { domain: 'explorer', explorerSub: (subTab as ExplorerSubTab) || 'documents' }
  }
  if (nextDomain === 'memory-prompts') {
    return { domain: 'explorer', explorerSub: subTab === 'prompts' ? 'prompts' : 'memory' }
  }
  if (nextDomain === 'channels-governance') {
    if (subTab === 'evolution') return { domain: 'settings', settingsSub: 'governance', govMode: 'evolution' }
    if (subTab === 'standards') return { domain: 'settings', settingsSub: 'governance', govMode: 'standards' }
    if (subTab === 'channels') return { domain: 'settings', settingsSub: 'im' }
    return { domain: 'settings', settingsSub: (subTab as SettingsSubTab) || 'im' }
  }
  if (nextDomain === 'explorer') return { domain: 'explorer', ...(subTab ? { explorerSub: subTab as ExplorerSubTab } : {}) }
  if (nextDomain === 'content') return { domain: 'content', ...(subTab && subTab !== 'media' ? { contentSub: subTab as ContentSubTab } : {}) }
  if (nextDomain === 'settings') return { domain: 'settings', ...(subTab ? { settingsSub: subTab as SettingsSubTab } : {}) }
  return { domain: 'home' }
}

function App() {
  const s = useStudioAppState()
  const pushToast = (text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    s.setToasts(prev => [...prev.slice(-2), { id, text, tone }])
    window.setTimeout(() => s.setToasts(prev => prev.filter(t => t.id !== id)), 3000)
  }
  const routeRef = useRef<RouteState>({
    domain: s.domain,
    explorerSub: s.explorerSub,
    contentSub: s.contentSub,
    settingsSub: s.settingsSub,
    govMode: s.govMode,
  })
  routeRef.current = {
    domain: s.domain,
    explorerSub: s.explorerSub,
    contentSub: s.contentSub,
    settingsSub: s.settingsSub,
    govMode: s.govMode,
  }
  const applyRoute = (next: Partial<RouteState>, options?: { fromHash?: boolean }) => {
    const merged: RouteState = { ...routeRef.current, ...next }
    routeRef.current = merged
    if (next.domain) s.setDomain(next.domain)
    if (next.explorerSub) s.setExplorerSub(next.explorerSub)
    if (next.contentSub) s.setContentSub(next.contentSub)
    if (next.settingsSub) s.setSettingsSub(next.settingsSub)
    if (next.govMode) s.setGovMode(next.govMode)
    if (!options?.fromHash && !s.isEmbedded) {
      const targetHash = `#${hashForRoute(merged)}`
      if (window.location.hash !== targetHash) window.history.replaceState(null, '', targetHash)
    }
  }
  const navigate = (nextDomain: WorkspaceDomainId, subTab?: string) => applyRoute(normalizeNavRoute(nextDomain, subTab))

  const dispatchAsset = (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => {
    const validKind = payload.kind as import('./types').CrossModuleAssetPayload['kind']
    s.setPendingAsset({ id: `asset_${Date.now()}`, target, ...payload, kind: validKind })
    const subMap: Record<AssetDispatchTarget, ContentSubTab> = {
      canvas: 'canvas',
      'image-ref': 'image',
      'comfyui-ref': 'comfyui',
      'wechat-cover': 'wechat',
      'video-first-frame': 'video',
    }
    applyRoute({ domain: 'content', contentSub: subMap[target] })
  }

  const handleThemeChange = (next: ThemeMode) => { s.setTheme(next); saveStoredTheme(next) }
  useEffect(() => { applyThemeToDocument(s.theme) }, [s.theme])
  useStudioEvents(s.transport, s.setState, applyRoute, () => s.setCmdOpen(o => !o), () => s.setCmdOpen(false))

  const runAction = async (action: string, params: Record<string, unknown>, okMessage?: string): Promise<AppActionResponse> => {
    const tracksBusy = !PASSIVE_READ_ACTIONS.has(action)
    if (tracksBusy) s.incrementBusy()
    try {
      const activeDir = s.state?.workspace.activeWorkspace?.projectDir ?? s.state?.workspace.activeDir
      const injectDir = activeDir && !params.projectDir && !params.workspaceId && !params.id
      const res = await s.transport.callAction(action, { ...(injectDir ? { projectDir: activeDir } : {}), ...params })
      if (res.state) s.setState(res.state)
      if (okMessage) pushToast(okMessage, 'ok')
      return res
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      pushToast(msg, 'error'); return { ok: false, error: msg }
    } finally {
      if (tracksBusy) s.decrementBusy()
    }
  }
  const commandItems = useMemo(
    () => buildCommandItems(navigate, runAction, handleThemeChange, s.isEmbedded, () => void s.transport.openPageInBrowser('agents')),
    [s.state?.workspace.activeDir, s.isEmbedded],
  )
  if (!s.state) return <div class="content"><div class="card">正在加载 SCALE Studio...</div></div>

  return (
    <div class="studio">
      <StudioTopbar state={s.state} busy={s.busy} theme={s.theme} onThemeChange={handleThemeChange} onOpenCmd={() => s.setCmdOpen(true)} onNavigate={navigate} onOpenGuide={() => s.setGuideOpen(true)} onRefresh={() => void s.transport.refreshState()} onRunAction={runAction} />
      <div class="body">
        <StudioSidebar domain={s.domain} collapsed={s.collapsed} state={s.state} onToggleCollapse={() => s.setCollapsed(c => !c)} onSelectDomain={d => applyRoute({ domain: d })} />
        <div class="main-col">
          <DomainSubNav domain={s.domain} state={s.state} explorerSub={s.explorerSub} contentSub={s.contentSub} settingsSub={s.settingsSub} onExplorerSub={t => applyRoute({ explorerSub: t })} onContentSub={t => applyRoute({ contentSub: t })} onSettingsSub={t => applyRoute({ settingsSub: t })} />
          <main class="content">
            <OnboardingGuide open={s.guideOpen} onDemoStep={(step: OnboardingStep) => navigate(step.domain, step.subTab)} onClose={() => { markOnboardingDismissed(); s.setGuideOpen(false) }} />
            <DomainBody
              domain={s.domain} state={s.state} explorerSub={s.explorerSub} contentSub={s.contentSub} settingsSub={s.settingsSub} govMode={s.govMode}
              busy={s.busy} shieldFilter={s.shieldFilter} pendingAsset={s.pendingAsset}
              onConsumeAsset={() => s.setPendingAsset(null)} onDispatchAsset={dispatchAsset} onGovModeChange={m => applyRoute({ govMode: m })}
              onShieldFilterChange={s.setShieldFilter} onNavigate={navigate}
              onOpenShield={(q) => { applyRoute({ domain: 'explorer', explorerSub: 'shield' }); if (q !== undefined) s.setShieldFilter(q) }}
              onRunAction={runAction} onToast={pushToast}
            />
          </main>
        </div>
      </div>
      <CommandPalette open={s.cmdOpen} items={commandItems} onClose={() => s.setCmdOpen(false)} />
      <div class="toast-wrap" aria-live="polite">
        {s.toasts.map(t => (<div key={t.id} class="toast" style={{ borderColor: t.tone === 'error' ? 'var(--danger)' : 'var(--brand)' }}>{t.text}</div>))}
      </div>
    </div>
  )
}

const rootEl = document.getElementById('app')
if (rootEl) render(<App />, rootEl)
