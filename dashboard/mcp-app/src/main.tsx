import { render } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { CommandPalette, type CommandItem } from './components/CommandPalette'
import { Icon, type IconName } from './components/Icon'
import { OnboardingGuide } from './components/OnboardingGuide'
import { WorkspaceSwitcher } from './components/WorkspaceSwitcher'
import { HttpStudioTransport, McpStudioTransport, readEmbeddedSnapshot, type StudioTransport } from './transport'
import type {
  AppActionResponse,
  ChannelsGovernanceSubTab,
  ContentSubTab,
  DeliverySubTab,
  MemoryPromptsSubTab,
  StudioAppState,
  WorkspaceDomainId,
} from './types'
import { markOnboardingDismissed, readOnboardingDismissed, type OnboardingStep } from './utils/onboarding'
import { applyThemeToDocument, readStoredTheme, saveStoredTheme, type ThemeMode } from './utils/theme'
import { ChannelsGovernanceView } from './views/ChannelsGovernanceView'
import { ContentStudioView } from './views/ContentStudioView'
import { DeliveryView } from './views/DeliveryView'
import { HomeView } from './views/HomeView'
import { MemoryPromptsView } from './views/MemoryPromptsView'

interface ToastMessage {
  id: number
  text: string
  tone: 'ok' | 'error'
}

interface RouteState {
  domain: WorkspaceDomainId
  deliverySub: DeliverySubTab
  memPromptSub: MemoryPromptsSubTab
  contentSub: ContentSubTab
  chanGovSub: ChannelsGovernanceSubTab
}

const DOMAIN_NAV: Array<{ id: WorkspaceDomainId; icon: IconName; label: string }> = [
  { id: 'home', icon: 'home', label: '首页' },
  { id: 'delivery', icon: 'layers', label: '研发交付' },
  { id: 'memory-prompts', icon: 'book', label: '记忆与 Prompt' },
  { id: 'content', icon: 'palette', label: '内容创作' },
  { id: 'channels-governance', icon: 'sliders', label: '通道与治理' },
]

function routeFromHash(): Partial<RouteState> {
  const hash = (window.location.hash || '').replace(/^#\/?/, '').trim().toLowerCase()
  if (hash === 'home' || hash === 'overview' || hash === 'command' || hash === 'costs') return { domain: 'home' }
  if (hash === 'delivery' || hash === 'documents') return { domain: 'delivery', deliverySub: 'documents' }
  if (hash === 'workflow') return { domain: 'delivery', deliverySub: 'workflow' }
  if (hash === 'agentos') return { domain: 'delivery', deliverySub: 'agentos' }
  if (hash === 'topology') return { domain: 'delivery', deliverySub: 'topology' }
  if (hash === 'monitoring' || hash === 'shield') return { domain: 'delivery', deliverySub: 'shield' }
  if (hash === 'memory-prompts' || hash === 'memory' || hash === 'knowledge') return { domain: 'memory-prompts', memPromptSub: 'memory' }
  if (hash === 'prompts') return { domain: 'memory-prompts', memPromptSub: 'prompts' }
  if (hash === 'content' || hash === 'wechat') return { domain: 'content', contentSub: 'wechat' }
  if (hash === 'media' || hash === 'image') return { domain: 'content', contentSub: 'image' }
  if (hash === 'video') return { domain: 'content', contentSub: 'video' }
  if (hash === 'audio' || hash === 'music') return { domain: 'content', contentSub: 'audio' }
  if (hash === 'channels-governance' || hash === 'integrations' || hash === 'channels') return { domain: 'channels-governance', chanGovSub: 'channels' }
  if (hash === 'sessions') return { domain: 'channels-governance', chanGovSub: 'sessions' }
  if (hash === 'governance' || hash === 'standards') return { domain: 'channels-governance', chanGovSub: 'standards' }
  if (hash === 'evolution') return { domain: 'channels-governance', chanGovSub: 'evolution' }
  if (hash === 'agents') return { domain: 'channels-governance', chanGovSub: 'agents' }
  if (hash === 'workspace') return { domain: 'channels-governance', chanGovSub: 'workspace' }
  return {}
}

function hashForRoute(r: RouteState): string {
  if (r.domain === 'home') return 'home'
  if (r.domain === 'delivery') return r.deliverySub === 'shield' ? 'monitoring' : r.deliverySub
  if (r.domain === 'memory-prompts') return r.memPromptSub
  if (r.domain === 'content') return r.contentSub === 'wechat' ? 'content' : r.contentSub
  return r.chanGovSub
}

function buildCommandItems(
  navigate: (domain: WorkspaceDomainId, subTab?: string) => void,
  runAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>,
  setTheme: (mode: ThemeMode) => void,
  isEmbedded: boolean,
  openBrowser: () => void,
): CommandItem[] {
  return [
    { id: 'home-main', label: '首页 · 场景启动与待办收件箱', group: '首页', run: () => navigate('home') },
    { id: 'del-docs', label: '研发交付 · 分区项目文档树', group: '研发交付', run: () => navigate('delivery', 'documents') },
    { id: 'del-os', label: '研发交付 · AgentOS 任务队列', group: '研发交付', run: () => navigate('delivery', 'agentos') },
    { id: 'del-wf', label: '研发交付 · Artifact 产物状态机', group: '研发交付', run: () => navigate('delivery', 'workflow') },
    { id: 'del-topo', label: '研发交付 · 多会话分层拓扑图', group: '研发交付', run: () => navigate('delivery', 'topology') },
    { id: 'del-shield', label: '研发交付 · Shield 拦截流', group: '研发交付', run: () => navigate('delivery', 'shield') },
    { id: 'mp-mem', label: '记忆与 Prompt · MemoryBrain 记忆库', group: '记忆与 Prompt', run: () => navigate('memory-prompts', 'memory') },
    { id: 'mp-pr', label: '记忆与 Prompt · Prompt 结构化优化', group: '记忆与 Prompt', run: () => navigate('memory-prompts', 'prompts') },
    { id: 'cnt-media', label: '内容创作 · 媒体与分镜工坊', group: '内容创作', run: () => navigate('content') },
    { id: 'cg-ch', label: '通道与治理 · 飞书路由与连通自愈', group: '通道与治理', run: () => navigate('channels-governance', 'channels') },
    { id: 'cg-sess', label: '通道与治理 · Agent 控制队列', group: '通道与治理', run: () => navigate('channels-governance', 'sessions') },
    { id: 'cg-std', label: '通道与治理 · 规范中心', group: '通道与治理', run: () => navigate('channels-governance', 'standards') },
    { id: 'cg-evo', label: '通道与治理 · 进化 Diff 审核', group: '通道与治理', run: () => navigate('channels-governance', 'evolution') },
    { id: 'cg-agents', label: '通道与治理 · 23 平台插件矩阵', group: '通道与治理', run: () => navigate('channels-governance', 'agents') },
    { id: 'cg-ws', label: '通道与治理 · 工作区与发布', group: '通道与治理', run: () => navigate('channels-governance', 'workspace') },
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
  domain: WorkspaceDomainId,
  state: StudioAppState,
  deliverySub: DeliverySubTab,
  memPromptSub: MemoryPromptsSubTab,
  contentSub: ContentSubTab,
  chanGovSub: ChannelsGovernanceSubTab,
  onDeliverySub: (tab: DeliverySubTab) => void,
  onMemPromptSub: (tab: MemoryPromptsSubTab) => void,
  onContentSub: (tab: ContentSubTab) => void,
  onChanGovSub: (tab: ChannelsGovernanceSubTab) => void,
): { active: string; items: Array<readonly [string, string]>; onSelect: (id: string) => void } | null {
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const installedCount = state.agents.filter(a => a.installed).length
  if (domain === 'delivery') {
    return {
      active: deliverySub,
      items: [
        ['documents', `项目文档 (${state.knowledge.documents.length})`],
        ['agentos', `AgentOS 运行态 (${state.workflow.taskCounts.total})`],
        ['workflow', `工作流产物 (${state.workflow.artifacts.length})`],
        ['topology', '多会话拓扑'],
        ['shield', `Shield 拦截流 (${state.commandCenter.totalObservations})`],
      ],
      onSelect: id => onDeliverySub(id as DeliverySubTab),
    }
  }
  if (domain === 'memory-prompts') {
    const promptTotal = state.knowledge.promptLibrary?.counts.total ?? state.knowledge.prompts.templates.length
    return {
      active: memPromptSub,
      items: [
        ['memory', `多源记忆 Hub (${state.knowledge.memoryHub?.availableCount ?? state.knowledge.memory.totalNodes})`],
        ['prompts', `提示词库 · Prompt 工坊 (${promptTotal})`],
      ],
      onSelect: id => onMemPromptSub(id as MemoryPromptsSubTab),
    }
  }
  if (domain === 'content') {
    if (!state.contentStudio) {
      return { active: 'media', items: [['media', `Media 工坊 (${state.knowledge.media.jobsCount})`]], onSelect: () => {} }
    }
    return {
      active: contentSub,
      items: [
        ['wechat', `公众号 (${state.contentStudio.wechat.drafts.length})`],
        ['image', 'AI 生图'],
        ['video', '视频与分镜'],
        ['audio', '音乐与配音'],
      ],
      onSelect: id => onContentSub(id as ContentSubTab),
    }
  }
  if (domain === 'channels-governance') {
    return {
      active: chanGovSub,
      items: [
        ['channels', `飞书与外部通道 (${state.integrations.feishuRoutes.length})`],
        ['sessions', `Agent 控制队列 (${state.integrations.sessions.length})`],
        ['standards', '规范中心'],
        ['evolution', `进化审核${pendingEvo > 0 ? ` (${pendingEvo})` : ''}`],
        ['agents', `多平台插件 (${installedCount}/${state.agents.length})`],
        ['workspace', '项目与发布'],
      ],
      onSelect: id => onChanGovSub(id as ChannelsGovernanceSubTab),
    }
  }
  return null
}

function DomainSubNav(props: {
  domain: WorkspaceDomainId
  state: StudioAppState
  deliverySub: DeliverySubTab
  memPromptSub: MemoryPromptsSubTab
  contentSub: ContentSubTab
  chanGovSub: ChannelsGovernanceSubTab
  onDeliverySub: (tab: DeliverySubTab) => void
  onMemPromptSub: (tab: MemoryPromptsSubTab) => void
  onContentSub: (tab: ContentSubTab) => void
  onChanGovSub: (tab: ChannelsGovernanceSubTab) => void
}) {
  const config = resolveSubTabItems(
    props.domain, props.state, props.deliverySub, props.memPromptSub, props.contentSub, props.chanGovSub,
    props.onDeliverySub, props.onMemPromptSub, props.onContentSub, props.onChanGovSub,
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
  domain, state, deliverySub, memPromptSub, contentSub, chanGovSub, busy, shieldFilter,
  onShieldFilterChange, onNavigate, onOpenShield, onRunAction, onToast,
}: {
  domain: WorkspaceDomainId
  state: StudioAppState
  deliverySub: DeliverySubTab
  memPromptSub: MemoryPromptsSubTab
  contentSub: ContentSubTab
  chanGovSub: ChannelsGovernanceSubTab
  busy: boolean
  shieldFilter: string
  onShieldFilterChange: (next: string) => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenShield: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}) {
  if (domain === 'home') {
    return <HomeView state={state} busy={busy} onNavigate={onNavigate} onOpenShield={onOpenShield} onRunAction={onRunAction} onToast={onToast} />
  }
  if (domain === 'delivery') {
    return (
      <DeliveryView
        state={state} subTab={deliverySub} busy={busy} shieldFilter={shieldFilter}
        onShieldFilterChange={onShieldFilterChange} onOpenShield={onOpenShield} onRunAction={onRunAction} onToast={onToast}
      />
    )
  }
  if (domain === 'memory-prompts') {
    return <MemoryPromptsView state={state} subTab={memPromptSub} busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  if (domain === 'content') {
    return <ContentStudioView state={state} subTab={contentSub} busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  return <ChannelsGovernanceView state={state} subTab={chanGovSub} busy={busy} onRunAction={onRunAction} onToast={onToast} />
}

function StudioSidebar({
  domain,
  collapsed,
  state,
  onToggleCollapse,
  onSelectDomain,
}: {
  domain: WorkspaceDomainId
  collapsed: boolean
  state: StudioAppState
  onToggleCollapse: () => void
  onSelectDomain: (d: WorkspaceDomainId) => void
}) {
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const docCount = state.knowledge.documents.length
  const activeTaskCount = state.workflow.taskCounts.total

  return (
    <aside class="sidebar" data-collapsed={collapsed ? 'true' : 'false'}>
      <div class="sidebar-head">
        {!collapsed ? <span>场景工作台</span> : null}
        <button type="button" class="btn btn-ghost btn-sm" onClick={onToggleCollapse} title="折叠侧边栏">
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={13} />
        </button>
      </div>
      {DOMAIN_NAV.map((item) => {
        const badge = item.id === 'home' ? String(state.health.score)
          : item.id === 'delivery' ? (activeTaskCount > 0 ? String(activeTaskCount) : String(docCount))
            : item.id === 'channels-governance' && pendingEvo > 0 ? String(pendingEvo) : undefined
        return (
          <button key={item.id} type="button" class="nav-btn" data-active={domain === item.id ? 'true' : 'false'} onClick={() => onSelectDomain(item.id)} title={item.label}>
            <span class="nav-left">
              <span class="nav-icon"><Icon name={item.icon} size={16} /></span>
              <span class={collapsed ? 'nav-rail-caption' : ''}>{item.label}</span>
            </span>
            {!collapsed && badge ? (
              <span class={`pill num ${item.id === 'channels-governance' && pendingEvo > 0 ? 'pill-warn' : 'pill-neutral'}`}>{badge}</span>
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
  onRoute: (next: Partial<RouteState>) => void,
  onToggleCmd: () => void,
  onCloseCmd: () => void,
) {
  useEffect(() => {
    const unsub = transport.onPushPayload((payload) => { if (payload.state) onState(payload.state) })
    void transport.connect().catch(() => { /* fallback to embedded snapshot */ })
    const onHash = () => onRoute(routeFromHash())
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); onToggleCmd() }
      else if (e.key === 'Escape') onCloseCmd()
    }
    window.addEventListener('hashchange', onHash)
    window.addEventListener('keydown', onKey)
    return () => { unsub(); window.removeEventListener('hashchange', onHash); window.removeEventListener('keydown', onKey); transport.destroy() }
  }, [])
}

function useStudioAppState() {
  const initialHash = useMemo(() => routeFromHash(), [])
  const [state, setState] = useState<StudioAppState | null>(() => readEmbeddedSnapshot())
  const [domain, setDomain] = useState<WorkspaceDomainId>(initialHash.domain ?? 'home')
  const [deliverySub, setDeliverySub] = useState<DeliverySubTab>(initialHash.deliverySub ?? 'documents')
  const [memPromptSub, setMemPromptSub] = useState<MemoryPromptsSubTab>(initialHash.memPromptSub ?? 'memory')
  const [contentSub, setContentSub] = useState<ContentSubTab>(initialHash.contentSub ?? 'wechat')
  const [chanGovSub, setChanGovSub] = useState<ChannelsGovernanceSubTab>(initialHash.chanGovSub ?? 'channels')
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme())
  const [collapsed, setCollapsed] = useState(true)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [shieldFilter, setShieldFilter] = useState('')
  const [guideOpen, setGuideOpen] = useState(() => !readOnboardingDismissed())
  const isEmbedded = Boolean(window.parent && window.parent !== window)
  const transportRef = useRef<StudioTransport | null>(null)
  if (!transportRef.current) {
    transportRef.current = isEmbedded ? new McpStudioTransport(state?.version ?? '0.58.0') : new HttpStudioTransport('')
  }
  return {
    state, setState, domain, setDomain, deliverySub, setDeliverySub, memPromptSub, setMemPromptSub,
    contentSub, setContentSub, chanGovSub, setChanGovSub, theme, setTheme, collapsed, setCollapsed,
    cmdOpen, setCmdOpen, busy, setBusy, toasts, setToasts, shieldFilter, setShieldFilter,
    guideOpen, setGuideOpen, isEmbedded, transport: transportRef.current,
  }
}

function App() {
  const s = useStudioAppState()
  const pushToast = (text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    s.setToasts(prev => [...prev.slice(-2), { id, text, tone }])
    window.setTimeout(() => s.setToasts(prev => prev.filter(t => t.id !== id)), 3000)
  }
  const navigate = (nextDomain: WorkspaceDomainId, subTab?: string) => {
    s.setDomain(nextDomain)
    if (nextDomain === 'delivery' && subTab) s.setDeliverySub(subTab as DeliverySubTab)
    else if (nextDomain === 'memory-prompts' && subTab) s.setMemPromptSub(subTab as MemoryPromptsSubTab)
    else if (nextDomain === 'content' && subTab && subTab !== 'media') s.setContentSub(subTab as ContentSubTab)
    else if (nextDomain === 'channels-governance' && subTab) s.setChanGovSub(subTab as ChannelsGovernanceSubTab)
  }
  const handleThemeChange = (next: ThemeMode) => { s.setTheme(next); saveStoredTheme(next) }
  useEffect(() => { applyThemeToDocument(s.theme) }, [s.theme])
  useStudioEvents(
    s.transport,
    s.setState,
    (next) => {
      if (next.domain) s.setDomain(next.domain)
      if (next.deliverySub) s.setDeliverySub(next.deliverySub)
      if (next.memPromptSub) s.setMemPromptSub(next.memPromptSub)
      if (next.contentSub) s.setContentSub(next.contentSub)
      if (next.chanGovSub) s.setChanGovSub(next.chanGovSub)
    },
    () => s.setCmdOpen(o => !o),
    () => s.setCmdOpen(false),
  )
  useEffect(() => {
    if (s.isEmbedded) return
    const targetHash = `#${hashForRoute({ domain: s.domain, deliverySub: s.deliverySub, memPromptSub: s.memPromptSub, contentSub: s.contentSub, chanGovSub: s.chanGovSub })}`
    if (window.location.hash !== targetHash) window.history.replaceState(null, '', targetHash)
  }, [s.isEmbedded, s.domain, s.deliverySub, s.memPromptSub, s.contentSub, s.chanGovSub])

  const runAction = async (action: string, params: Record<string, unknown>, okMessage?: string): Promise<AppActionResponse> => {
    s.setBusy(true)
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
    } finally { s.setBusy(false) }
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
        <StudioSidebar domain={s.domain} collapsed={s.collapsed} state={s.state} onToggleCollapse={() => s.setCollapsed(c => !c)} onSelectDomain={s.setDomain} />
        <div class="main-col">
          <DomainSubNav domain={s.domain} state={s.state} deliverySub={s.deliverySub} memPromptSub={s.memPromptSub} contentSub={s.contentSub} chanGovSub={s.chanGovSub} onDeliverySub={s.setDeliverySub} onMemPromptSub={s.setMemPromptSub} onContentSub={s.setContentSub} onChanGovSub={s.setChanGovSub} />
          <main class="content">
            <OnboardingGuide open={s.guideOpen} onDemoStep={(step: OnboardingStep) => navigate(step.domain, step.subTab)} onClose={() => { markOnboardingDismissed(); s.setGuideOpen(false) }} />
            <DomainBody domain={s.domain} state={s.state} deliverySub={s.deliverySub} memPromptSub={s.memPromptSub} contentSub={s.contentSub} chanGovSub={s.chanGovSub} busy={s.busy} shieldFilter={s.shieldFilter} onShieldFilterChange={s.setShieldFilter} onNavigate={navigate} onOpenShield={(q) => { s.setDomain('delivery'); s.setDeliverySub('shield'); if (q !== undefined) s.setShieldFilter(q) }} onRunAction={runAction} onToast={pushToast} />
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
