import { render } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ActivityProgressDock, type ActivityTaskItem } from './components/ActivityProgressDock'
import { BootSplash, isExplicitBootQuery, shouldShowBootSplash } from './components/BootSplash'
import { CommandPalette, type CommandItem } from './components/CommandPalette'
import { Icon, type IconName } from './components/Icon'
import { OnboardingGuide } from './components/OnboardingGuide'
import { WorkspaceSwitcher } from './components/WorkspaceSwitcher'
import { usePresence } from './hooks/usePresence'
import { HttpStudioTransport, McpStudioTransport, readEmbeddedSnapshot, type StudioTransport } from './transport'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  ContentSubTab,
  CrossModuleAssetPayload,
  DeliverySubTab,
  ExplorerSubTab,
  LearningSubTab,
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
import { LearningAcademyView } from './views/LearningAcademyView'
import { MemoryPromptsView } from './views/MemoryPromptsView'
import { SettingsCenterView } from './views/SettingsCenterView'
import { SkillsHubView } from './views/SkillsHubView'

interface ToastMessage {
  id: number
  text: string
  tone: 'ok' | 'error'
  closing?: boolean
}

function ToastCard({ toast, onDismiss }: { toast: ToastMessage; onDismiss: (id: number) => void }) {
  const { mounted, state } = usePresence(!toast.closing, 170, true)
  if (!mounted) return null
  return (
    <div
      class="toast toast-rich"
      data-state={state}
      style={{ borderColor: toast.tone === 'error' ? 'var(--danger)' : 'var(--brand)' }}
    >
      <Icon name={toast.tone === 'error' ? 'xCircle' : 'checkCircle'} size={14} />
      <span class="toast-body">{toast.text}</span>
      <button type="button" class="btn-icon-quiet" aria-label="关闭通知" onClick={() => onDismiss(toast.id)}>
        <Icon name="x" size={12} />
      </button>
    </div>
  )
}

interface RouteState {
  domain: PrimaryDomainId
  explorerSub: ExplorerSubTab
  contentSub: ContentSubTab
  settingsSub: SettingsSubTab
  learningTab: LearningSubTab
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
  if (hash === 'academy' || hash === 'study' || hash === 'learn') return { domain: 'explorer', explorerSub: 'academy' }
  if (hash === 'agentos') return { domain: 'explorer', explorerSub: 'agentos' }
  if (hash === 'workflow') return { domain: 'explorer', explorerSub: 'workflow' }
  if (hash === 'topology') return { domain: 'explorer', explorerSub: 'topology' }
  if (hash === 'monitoring' || hash === 'shield') return { domain: 'explorer', explorerSub: 'shield' }
  if (hash === 'pipeline' || hash === 'self-media' || hash === 'editorial') return { domain: 'content', contentSub: 'pipeline' }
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
  if (hash === 'sync' || hash === 'cloud-sync') return { domain: 'settings', settingsSub: 'sync' }
  if (hash === 'vault' || hash === 'secrets' || hash === 'credentials') return { domain: 'settings', settingsSub: 'vault' }
  if (hash === 'security' || hash === 'security-center' || hash === 'trust') return { domain: 'settings', settingsSub: 'security' }
  if (hash === 'learning' || hash === 'distillation') return { domain: 'settings', settingsSub: 'learning', learningTab: 'switches' }
  if (hash === 'learning-skills') return { domain: 'settings', settingsSub: 'learning', learningTab: 'skills' }
  if (hash === 'learning-prompts') return { domain: 'settings', settingsSub: 'learning', learningTab: 'prompts' }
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
  if (r.settingsSub === 'learning') {
    if (r.learningTab === 'skills') return 'learning-skills'
    if (r.learningTab === 'prompts') return 'learning-prompts'
    return 'learning'
  }
  if (r.settingsSub === 'governance') return r.govMode
  return r.settingsSub
}

function buildCommandItems(
  navigate: (domain: WorkspaceDomainId, subTab?: string) => void,
  runAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>,
  setTheme: (mode: ThemeMode) => void,
  onReplayBoot: () => void,
  isEmbedded: boolean,
  openBrowser: () => void,
): CommandItem[] {
  return [
    { id: 'home-main', label: '工作台 · 场景启动与待办收件箱 (Alt+1)', group: '工作台', run: () => navigate('home') },
    { id: 'exp-docs', label: '项目资源治理 (AIDE) · 多格式编辑/预览/下载 (Alt+2)', group: '能力与资产', run: () => navigate('explorer', 'documents') },
    { id: 'exp-mem', label: '文档与产物 · 多源记忆 Hub', group: '文档与产物', run: () => navigate('explorer', 'memory') },
    { id: 'exp-pr', label: '文档与产物 · Prompt 工坊', group: '文档与产物', run: () => navigate('explorer', 'prompts') },
    { id: 'exp-skills', label: '能力与资产 · 技能中心 / 云市场 / 工作流编排', group: '能力与资产', run: () => navigate('explorer', 'skills') },
    { id: 'exp-academy', label: '能力与资产 · 认知成长台 (SM-2 复习 / 费曼 AI 导师)', group: '能力与资产', run: () => navigate('explorer', 'academy') },
    { id: 'set-vault', label: '系统配置 · 凭据保险库 (SSH/云平台/网站 E2EE 密钥)', group: '系统配置', run: () => navigate('settings', 'vault') },
    { id: 'set-security', label: '系统配置 · 安全守护中心 (资产体检 / 脱敏演练 / L1-L3 自愈)', group: '系统配置', run: () => navigate('settings', 'security') },
    { id: 'exp-os', label: '文档与产物 · AgentOS 任务队列', group: '文档与产物', run: () => navigate('explorer', 'agentos') },
    { id: 'exp-shield', label: '文档与产物 · Shield 拦截流', group: '文档与产物', run: () => navigate('explorer', 'shield') },
    { id: 'cnt-pipe', label: '创作中心 · 自媒体流水线 (选题→发布→复盘)', group: '创作中心', run: () => navigate('content', 'pipeline') },
    { id: 'cnt-canvas', label: '创作中心 · 无限节点画布 (Alt+3)', group: '创作中心', run: () => navigate('content', 'canvas') },
    { id: 'cnt-pose', label: '创作中心 · 17 关节 3D 姿势库', group: '创作中心', run: () => navigate('content', 'pose') },
    { id: 'cnt-img', label: '创作中心 · AI 生图三栏工作台', group: '创作中心', run: () => navigate('content', 'image') },
    { id: 'cnt-comfy', label: '创作中心 · ComfyUI 本地工作流', group: '创作中心', run: () => navigate('content', 'comfyui') },
    { id: 'cnt-vid', label: '创作中心 · 视频与代码动效 (huashu)', group: '创作中心', run: () => navigate('content', 'video') },
    { id: 'cnt-wx', label: '创作中心 · 公众号 (wewrite) 闭环', group: '创作中心', run: () => navigate('content', 'wechat') },
    { id: 'set-prov', label: '配置中心 · 多模型通道与映射表 (Alt+4)', group: '配置中心', run: () => navigate('settings', 'providers') },
    { id: 'set-sync', label: '配置中心 · 多设备云同步 (E2EE)', group: '配置中心', run: () => navigate('settings', 'sync') },
    { id: 'set-learning', label: '配置中心 · 学习沉淀与 Token 开关', group: '配置中心', run: () => navigate('settings', 'learning') },
    { id: 'set-im', label: '配置中心 · 飞书与多端 IM 集成', group: '配置中心', run: () => navigate('settings', 'im') },
    { id: 'set-gov', label: '配置中心 · 规范中心与进化审核', group: '配置中心', run: () => navigate('settings', 'governance') },
    { id: 'set-ws', label: '配置中心 · 23 宿主插件与项目发布', group: '配置中心', run: () => navigate('settings', 'workspace') },
    { id: 'act-diag', label: '立即执行 6 项治理体检', group: '快捷动作', run: () => void runAction('diagnose_health', {}, '已完成 6 项治理体检') },
    { id: 'act-sync', label: '一键同步全部已检出宿主', group: '快捷动作', run: () => void runAction('sync_agents', {}, '已同步全部已检出宿主') },
    { id: 'act-scan', label: '扫描当前工作区增量门禁', group: '快捷动作', run: () => void runAction('scan_workspace', {}, '已完成增量门禁扫描') },
    { id: 'theme-light', label: '切换主题 · 亮色模式', group: '外观主题', run: () => setTheme('light') },
    { id: 'theme-dark', label: '切换主题 · 暗色模式', group: '外观主题', run: () => setTheme('dark') },
    { id: 'theme-system', label: '切换主题 · 跟随系统', group: '外观主题', run: () => setTheme('system') },
    { id: 'theme-replay-boot', label: '重播开机加载动画 (5.4s)', group: '外观主题', run: onReplayBoot },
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
  onOpenMobileNav,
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
  onOpenMobileNav: () => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenGuide: () => void
  onRefresh: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const healthTone = state.health.status === 'error' ? 'error' : state.health.status === 'warn' ? 'warn' : 'ok'
  return (
    <header class="topbar">
      <div class="topbar-left">
        <button
          type="button"
          class="mobile-menu-btn"
          data-testid="mobile-menu-btn"
          aria-label="打开导航菜单"
          onClick={onOpenMobileNav}
        >
          <Icon name="layers" size={16} />
        </button>
        <div class="brand">
          <svg class="brand-logo-svg" viewBox="0 0 512 512" width="24" height="24" aria-hidden="true">
            <rect x="16" y="16" width="480" height="480" rx="104" fill="#F6F8F5" />
            <path d="M256 62 L410 136 L410 282 Q410 388 256 448 Q102 388 102 282 L102 136 Z" fill="none" stroke="#1F4D36" strokeWidth="24" strokeLinejoin="round" />
            <path d="M350 155 H205 Q172 155 172 188 V204 Q172 235 203 248 L309 289 Q340 301 340 333 V347 Q340 378 309 378 H162" fill="none" stroke="#1F4D36" strokeWidth="45" strokeLinecap="square" strokeLinejoin="bevel" />
            <path d="M172 309 V347 Q172 378 203 378 H244" fill="none" stroke="#56B36B" strokeWidth="45" strokeLinecap="square" />
            <path d="M86 286 C105 369 218 404 331 354 C384 331 421 291 438 250" fill="none" stroke="#56B36B" strokeWidth="14" strokeLinecap="round" />
            <path d="M438 205 L449 232 L476 243 L449 254 L438 281 L427 254 L400 243 L427 232 Z" fill="#56B36B" />
          </svg>
          <span class="brand-title-text">SCALE Studio</span>
          <span class="brand-ver num desktop-only">{`v${state.version}`}</span>
        </div>
        <div class="desktop-only">
          <WorkspaceSwitcher
            state={state}
            busy={busy}
            onRunAction={onRunAction}
            onOpenWorkspaceTab={() => onNavigate('channels-governance', 'workspace')}
          />
        </div>
      </div>
      <div class="topbar-right">
        <button type="button" class="cmd-trigger" aria-label="跳转或搜索命令" onClick={onOpenCmd}>
          <Icon name="search" size={14} />
          <span class="desktop-only">跳转 / 命令</span>
          <span class="kbd desktop-only">Ctrl+K</span>
        </button>
        <button
          type="button"
          class={`topbar-sync-pill ${(state.cloudSync?.pendingConflicts.length ?? 0) > 0 ? 'conflict' : state.cloudSync?.config.enabled ? 'synced' : ''}`}
          data-testid="topbar-sync-pill"
          title="多设备云同步状态与配置"
          onClick={() => onNavigate('settings', 'sync')}
        >
          <Icon name={state.cloudSync?.config.enabled ? 'cloud' : 'cloudOff'} size={13} />
          <span class="desktop-only">
            {(state.cloudSync?.pendingConflicts.length ?? 0) > 0
              ? `冲突 ${state.cloudSync!.pendingConflicts.length}`
              : state.cloudSync?.config.enabled
                ? '已同步'
                : '云同步'}
          </span>
        </button>
        <ThemeSegmentedToggle theme={theme} onChange={onThemeChange} />
        <button
          type="button"
          class={`pill pill-${healthTone} desktop-only`}
          style={{ border: 0, cursor: 'pointer' }}
          onClick={() => onNavigate('home')}
        >
          <span class="num">{`健康 ${state.health.score}`}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm desktop-only" data-testid="onboarding-reopen-btn" onClick={onOpenGuide}>
          引导
        </button>
        <button type="button" class="btn btn-ghost btn-sm desktop-only" disabled={busy} onClick={onRefresh}>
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
  const promptTotal = state.knowledge.promptLibrary?.counts.total ?? state.knowledge.prompts.templates.length

  // Only show concise contextual sub-tabs (2-5 items) for multi-mode clusters;
  // top-level dedicated workspaces (home / skills / documents / pipeline / wechat / canvas / sync) need ZERO top subnav!
  if (domain === 'explorer') {
    if (explorerSub === 'memory' || explorerSub === 'prompts') {
      return {
        active: explorerSub,
        items: [
          ['memory', `多源记忆 (${state.knowledge.memoryHub?.availableCount ?? state.knowledge.memory.totalNodes})`],
          ['prompts', `提示词工坊 (${promptTotal})`],
        ],
        onSelect: id => onExplorerSub(id as ExplorerSubTab),
      }
    }
    if (explorerSub === 'agentos' || explorerSub === 'workflow' || explorerSub === 'topology' || explorerSub === 'shield') {
      return {
        active: explorerSub,
        items: [
          ['agentos', `AgentOS (${state.workflow.taskCounts.total})`],
          ['workflow', `产物状态机 (${state.workflow.artifacts.length})`],
          ['topology', '多会话拓扑'],
          ['shield', `Shield (${state.commandCenter.totalObservations})`],
        ],
        onSelect: id => onExplorerSub(id as ExplorerSubTab),
      }
    }
    return null
  }
  if (domain === 'content') {
    if (!state.contentStudio) return null
    if (contentSub === 'image' || contentSub === 'video' || contentSub === 'comfyui' || contentSub === 'pose' || contentSub === 'audio') {
      return {
        active: contentSub,
        items: [
          ['image', 'AI 生图'],
          ['video', '视频与分镜'],
          ['comfyui', 'ComfyUI'],
          ['pose', '3D 姿势库'],
          ['audio', '音乐与配音'],
        ],
        onSelect: id => onContentSub(id as ContentSubTab),
      }
    }
    return null
  }
  if (domain === 'settings') {
    if (settingsSub === 'providers' || settingsSub === 'comfyui' || settingsSub === 'wechat' || settingsSub === 'im' || settingsSub === 'sessions') {
      return {
        active: settingsSub,
        items: [
          ['providers', `模型通道 (${state.contentStudio?.settings?.channels.length ?? 0})`],
          ['wechat', '公众号与预算'],
          ['comfyui', 'ComfyUI'],
          ['im', 'IM 通道'],
          ['sessions', `控制队列 (${state.integrations.sessions.length})`],
        ],
        onSelect: id => onSettingsSub(id as SettingsSubTab),
      }
    }
    if (settingsSub === 'governance' || settingsSub === 'learning') {
      return {
        active: settingsSub,
        items: [
          ['governance', `规范与进化${pendingEvo > 0 ? ` (${pendingEvo})` : ''}`],
          ['learning', '学习沉淀与 Token 护栏'],
        ],
        onSelect: id => onSettingsSub(id as SettingsSubTab),
      }
    }
    if (settingsSub === 'agents' || settingsSub === 'workspace') {
      return {
        active: settingsSub,
        items: [
          ['agents', `多宿主插件 (${state.agents.filter(a => a.installed).length}/${state.agents.length})`],
          ['workspace', '项目与发版'],
        ],
        onSelect: id => onSettingsSub(id as SettingsSubTab),
      }
    }
    return null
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
  domain, state, explorerSub, contentSub, settingsSub, learningTab, govMode, busy, shieldFilter, pendingAsset,
  onConsumeAsset, onDispatchAsset, onLearningTabChange, onGovModeChange, onShieldFilterChange, onNavigate, onOpenShield, onRunAction, onToast,
}: {
  domain: PrimaryDomainId
  state: StudioAppState
  explorerSub: ExplorerSubTab
  contentSub: ContentSubTab
  settingsSub: SettingsSubTab
  learningTab: LearningSubTab
  govMode: 'standards' | 'evolution'
  busy: boolean
  shieldFilter: string
  pendingAsset: CrossModuleAssetPayload | null
  onConsumeAsset: () => void
  onDispatchAsset: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onLearningTabChange: (next: LearningSubTab) => void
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
      return <MemoryPromptsView state={state} subTab={explorerSub} busy={busy} onNavigate={onNavigate} onRunAction={onRunAction} onToast={onToast} />
    }
    if (explorerSub === 'skills') {
      return <SkillsHubView state={state} busy={busy} onNavigate={onNavigate} onRunAction={onRunAction} onToast={onToast} />
    }
    if (explorerSub === 'academy') {
      return <LearningAcademyView state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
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
        onSelectSubTab={t => onNavigate('content', t)}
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
      learningTab={learningTab}
      govMode={govMode}
      busy={busy}
      onLearningTabChange={onLearningTabChange}
      onGovModeChange={onGovModeChange}
      onNavigate={onNavigate}
      onRunAction={onRunAction}
      onToast={onToast}
    />
  )
}

interface SidebarNavItem {
  id: string
  label: string
  icon: IconName
  domain: PrimaryDomainId
  subTab?: string
  testId?: string
  badge?: string
  badgeTone?: 'neutral' | 'warn' | 'ok'
  match: (r: RouteState) => boolean
}

function buildSidebarNavGroups(state: StudioAppState): ReadonlyArray<{ label: string; items: SidebarNavItem[] }> {
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const editorialTotal = state.contentStudio?.editorial?.kpis.total ?? 0
  const draftCount = state.contentStudio?.wechat.drafts.length ?? 0
  const skillSlugs = state.skillHub?.uniqueSlugs ?? 0
  const syncConflicts = state.cloudSync?.pendingConflicts.length ?? 0
  const vaultTotal = state.vaultHub?.total ?? 0
  const securityScore = state.securityCenter?.score
  const securityBlocking = state.securityCenter?.blockingCount ?? 0
  const academyDue = state.academy?.dueCount ?? 0

  return [
    {
      label: '总览',
      items: [
        {
          id: 'home',
          label: '工作台',
          icon: 'home',
          domain: 'home',
          testId: 'nav-domain-home',
          badge: String(state.health.score),
          badgeTone: state.health.score >= 85 ? 'ok' : 'warn',
          match: r => r.domain === 'home',
        },
      ],
    },
    {
      label: '内容创作',
      items: [
        {
          id: 'pipeline',
          label: '内容产线',
          icon: 'kanban',
          domain: 'content',
          subTab: 'pipeline',
          testId: 'nav-domain-content',
          badge: editorialTotal > 0 ? String(editorialTotal) : undefined,
          match: r => r.domain === 'content' && r.contentSub === 'pipeline',
        },
        {
          id: 'wechat',
          label: '稿件与排版',
          icon: 'edit',
          domain: 'content',
          subTab: 'wechat',
          badge: draftCount > 0 ? String(draftCount) : undefined,
          match: r => r.domain === 'content' && r.contentSub === 'wechat',
        },
        {
          id: 'media-hub',
          label: '视觉与音视频',
          icon: 'palette',
          domain: 'content',
          subTab: 'image',
          match: r => r.domain === 'content' && ['image', 'video', 'comfyui', 'pose', 'audio'].includes(r.contentSub),
        },
        {
          id: 'canvas',
          label: '无限画布',
          icon: 'layout',
          domain: 'content',
          subTab: 'canvas',
          match: r => r.domain === 'content' && r.contentSub === 'canvas',
        },
      ],
    },
    {
      label: '能力与资产',
      items: [
        {
          id: 'skills',
          label: '技能中心',
          icon: 'sparkles',
          domain: 'explorer',
          subTab: 'skills',
          badge: skillSlugs > 0 ? String(skillSlugs) : undefined,
          match: r => r.domain === 'explorer' && r.explorerSub === 'skills',
        },
        {
          id: 'academy',
          label: '认知成长台',
          icon: 'compass',
          domain: 'explorer',
          subTab: 'academy',
          testId: 'nav-item-academy',
          badge: academyDue > 0 ? String(academyDue) : undefined,
          badgeTone: academyDue > 0 ? 'warn' : 'neutral',
          match: r => r.domain === 'explorer' && r.explorerSub === 'academy',
        },
        {
          id: 'memory-prompts',
          label: '记忆与提示词',
          icon: 'book',
          domain: 'explorer',
          subTab: 'memory',
          match: r => r.domain === 'explorer' && (r.explorerSub === 'memory' || r.explorerSub === 'prompts'),
        },
        {
          id: 'documents',
          label: '项目资源治理',
          icon: 'layers',
          domain: 'explorer',
          subTab: 'documents',
          testId: 'nav-domain-explorer',
          badge: state.knowledge.documents.length > 0 ? String(state.knowledge.documents.length) : undefined,
          match: r => r.domain === 'explorer' && r.explorerSub === 'documents',
        },
        {
          id: 'runtime',
          label: '工程运行',
          icon: 'activity',
          domain: 'explorer',
          subTab: 'agentos',
          match: r => r.domain === 'explorer' && ['agentos', 'workflow', 'topology', 'shield'].includes(r.explorerSub),
        },
      ],
    },
    {
      label: '系统配置',
      items: [
        {
          id: 'security',
          label: '安全守护',
          icon: 'shield',
          domain: 'settings',
          subTab: 'security',
          testId: 'nav-item-security',
          badge: securityBlocking > 0 ? `${securityBlocking}!` : securityScore !== undefined ? String(securityScore) : undefined,
          badgeTone: securityBlocking > 0 ? 'warn' : (securityScore ?? 100) >= 85 ? 'ok' : 'warn',
          match: r => r.domain === 'settings' && r.settingsSub === 'security',
        },
        {
          id: 'vault',
          label: '凭据保险库',
          icon: 'lock',
          domain: 'settings',
          subTab: 'vault',
          testId: 'nav-item-vault',
          badge: vaultTotal > 0 ? String(vaultTotal) : undefined,
          match: r => r.domain === 'settings' && r.settingsSub === 'vault',
        },
        {
          id: 'sync',
          label: '多端云同步',
          icon: 'cloud',
          domain: 'settings',
          subTab: 'sync',
          badge: syncConflicts > 0 ? `${syncConflicts}!` : state.cloudSync?.config.enabled ? 'ON' : undefined,
          badgeTone: syncConflicts > 0 ? 'warn' : state.cloudSync?.config.enabled ? 'ok' : 'neutral',
          match: r => r.domain === 'settings' && r.settingsSub === 'sync',
        },
        {
          id: 'providers',
          label: '模型与通道',
          icon: 'sliders',
          domain: 'settings',
          subTab: 'providers',
          testId: 'nav-domain-settings',
          match: r => r.domain === 'settings' && ['providers', 'wechat', 'comfyui', 'im', 'sessions'].includes(r.settingsSub),
        },
        {
          id: 'governance',
          label: '规范与学习',
          icon: 'shield',
          domain: 'settings',
          subTab: 'governance',
          badge: pendingEvo > 0 ? String(pendingEvo) : undefined,
          badgeTone: pendingEvo > 0 ? 'warn' : 'neutral',
          match: r => r.domain === 'settings' && (r.settingsSub === 'governance' || r.settingsSub === 'learning'),
        },
        {
          id: 'agents',
          label: '宿主与工作区',
          icon: 'terminal',
          domain: 'settings',
          subTab: 'agents',
          match: r => r.domain === 'settings' && (r.settingsSub === 'agents' || r.settingsSub === 'workspace'),
        },
      ],
    },
  ]
}

function StudioSidebar({
  route,
  collapsed,
  state,
  onToggleCollapse,
  onNavigate,
}: {
  route: RouteState
  collapsed: boolean
  state: StudioAppState
  onToggleCollapse: () => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
}) {
  const groups = buildSidebarNavGroups(state)

  return (
    <aside class="sidebar sidebar-grouped" data-collapsed={collapsed ? 'true' : 'false'}>
      <div class="sidebar-head">
        {!collapsed ? <span>SCALE 工作台</span> : null}
        <button type="button" class="btn btn-ghost btn-sm" onClick={onToggleCollapse} title={collapsed ? '展开导航' : '折叠导航'}>
          <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={13} />
        </button>
      </div>
      {groups.map((grp, gi) => (
        <div key={grp.label} class="nav-group" style={gi > 0 && !collapsed ? { marginTop: '8px' } : undefined}>
          {!collapsed ? <div class="nav-group-label">{grp.label}</div> : null}
          {grp.items.map(item => {
            const active = item.match(route)
            return (
              <button
                key={item.id}
                type="button"
                class="nav-btn"
                data-testid={item.testId ?? `nav-item-${item.id}`}
                data-active={active ? 'true' : 'false'}
                title={item.label}
                onClick={() => onNavigate(item.domain, item.subTab)}
              >
                <span class="nav-left">
                  <span class="nav-icon"><Icon name={item.icon} size={15} /></span>
                  {!collapsed ? <span>{item.label}</span> : null}
                </span>
                {!collapsed && item.badge ? (
                  <span class={`nav-badge num tone-${item.badgeTone ?? 'neutral'}`}>{item.badge}</span>
                ) : null}
              </button>
            )
          })}
        </div>
      ))}
    </aside>
  )
}

function MobileNavDrawer({
  open,
  route,
  state,
  busy,
  onClose,
  onNavigate,
  onRefresh,
  onOpenGuide,
  onRunAction,
}: {
  open: boolean
  route: RouteState
  state: StudioAppState
  busy: boolean
  onClose: () => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onRefresh: () => void
  onOpenGuide: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const { mounted, state: presenceState } = usePresence(open, 210)
  // Register synchronously on DOM commit so Escape works immediately once the mobile drawer is visible
  useLayoutEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!mounted) return null
  const groups = buildSidebarNavGroups(state)

  return (
    <div class="mobile-nav-backdrop" data-state={presenceState} data-testid="mobile-nav-drawer" onClick={onClose}>
      <div class="mobile-nav-sheet" data-state={presenceState} role="dialog" aria-modal="true" aria-label="移动端主导航" onClick={e => e.stopPropagation()}>
        <div class="mobile-nav-head">
          <div class="row-actions" style={{ gap: '8px' }}>
            <strong style={{ fontSize: '14px' }}>SCALE Studio</strong>
            <span class="row-sub mono">{`v${state.version}`}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" aria-label="关闭导航" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>

        <div class="mobile-nav-ws">
          <WorkspaceSwitcher
            state={state}
            busy={busy}
            onRunAction={onRunAction}
            onOpenWorkspaceTab={() => { onClose(); onNavigate('channels-governance', 'workspace') }}
          />
          <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '8px' }}>
            <button type="button" class="btn btn-soft btn-sm" style={{ flex: 1 }} onClick={() => { onClose(); onOpenGuide() }}>
              新手引导
            </button>
            <button type="button" class="btn btn-ghost btn-sm" style={{ flex: 1 }} disabled={busy} onClick={() => { onRefresh(); onClose() }}>
              <Icon name="refresh" size={13} /><span>{busy ? '同步中…' : '刷新数据'}</span>
            </button>
          </div>
        </div>

        <div class="mobile-nav-scroll">
          {groups.map((grp, gi) => (
            <div key={grp.label} class="nav-group" style={gi > 0 ? { marginTop: '10px' } : undefined}>
              <div class="nav-group-label">{grp.label}</div>
              {grp.items.map(item => {
                const active = item.match(route)
                return (
                  <button
                    key={item.id}
                    type="button"
                    class="nav-btn mobile-nav-item"
                    data-testid={`mobile-nav-${item.id}`}
                    data-active={active ? 'true' : 'false'}
                    onClick={() => { onNavigate(item.domain, item.subTab); onClose() }}
                  >
                    <span class="nav-left">
                      <span class="nav-icon"><Icon name={item.icon} size={16} /></span>
                      <span>{item.label}</span>
                    </span>
                    {item.badge ? (
                      <span class={`nav-badge num tone-${item.badgeTone ?? 'neutral'}`}>{item.badge}</span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function MobileBottomNav({
  route,
  onNavigate,
  onOpenMore,
}: {
  route: RouteState
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenMore: () => void
}) {
  const items: ReadonlyArray<{ id: string; label: string; icon: IconName; active: boolean; run: () => void }> = [
    { id: 'home', label: '工作台', icon: 'home', active: route.domain === 'home', run: () => onNavigate('home') },
    { id: 'content', label: '创作', icon: 'edit', active: route.domain === 'content', run: () => onNavigate('content', 'wechat') },
    { id: 'docs', label: '资源', icon: 'layers', active: route.domain === 'explorer' && route.explorerSub === 'documents', run: () => onNavigate('explorer', 'documents') },
    { id: 'skills', label: '技能', icon: 'sparkles', active: route.domain === 'explorer' && route.explorerSub === 'skills', run: () => onNavigate('explorer', 'skills') },
    { id: 'more', label: '更多', icon: 'sliders', active: route.domain === 'settings', run: onOpenMore },
  ]
  return (
    <nav class="mobile-bottom-nav" data-testid="mobile-bottom-nav" aria-label="底部快捷导航">
      {items.map(it => (
        <button
          key={it.id}
          type="button"
          class="mobile-tab-btn"
          data-testid={`mobile-tab-${it.id}`}
          data-active={it.active ? 'true' : 'false'}
          onClick={it.run}
        >
          <Icon name={it.icon} size={17} />
          <span>{it.label}</span>
        </button>
      ))}
    </nav>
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
  'skill_hub_query',
  'skill_market_search',
  'skill_market_install',
  'skill_market_batch_update',
  'skill_market_install_jobs',
  'cloud_sync_status',
  'cloud_sync_check_diff',
  'cloud_sync_run',
  'learning_distill_status',
  'learning_distill_preview_skills',
  'learning_distill_preview_prompts',
  'security_scan',
  'security_dlp_preview',
  'security_heal_preview',
  'security_audit_export',
])

const TRACKED_ACTIVITY_LABELS: Record<string, { title: string; category: ActivityTaskItem['category'] }> = {
  skill_market_install: { title: '安装云市场技能', category: 'skill' },
  skill_market_batch_update: { title: '批量更新技能', category: 'skill' },
  cloud_sync_run: { title: '多设备云同步', category: 'sync' },
  cloud_sync_quick_setup: { title: '一键配置云同步', category: 'sync' },
  create_content_job: { title: '内容创作生成任务', category: 'content' },
  learning_distill_apply_skills: { title: '应用 Skills 沉淀与整理', category: 'skill' },
  learning_distill_apply_prompts: { title: '写入精选提示词库', category: 'content' },
}

function useStudioAppState() {
  const initialHash = useMemo(() => routeFromHash(), [])
  const [state, setState] = useState<StudioAppState | null>(() => readEmbeddedSnapshot())
  const [domain, setDomain] = useState<PrimaryDomainId>(initialHash.domain ?? 'home')
  const [explorerSub, setExplorerSub] = useState<ExplorerSubTab>(initialHash.explorerSub ?? 'documents')
  const [contentSub, setContentSub] = useState<ContentSubTab>(initialHash.contentSub ?? 'wechat')
  const [settingsSub, setSettingsSub] = useState<SettingsSubTab>(initialHash.settingsSub ?? 'providers')
  const [learningTab, setLearningTab] = useState<LearningSubTab>(initialHash.learningTab ?? 'switches')
  const [govMode, setGovMode] = useState<'standards' | 'evolution'>(initialHash.govMode ?? 'standards')
  const [pendingAsset, setPendingAsset] = useState<CrossModuleAssetPayload | null>(null)
  const [theme, setTheme] = useState<ThemeMode>(() => readStoredTheme())
  const [collapsed, setCollapsed] = useState(() => (typeof window !== 'undefined' ? window.innerWidth < 1024 : false))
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
    contentSub, setContentSub, settingsSub, setSettingsSub, learningTab, setLearningTab, govMode, setGovMode,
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
  if (nextDomain === 'settings') {
    if (subTab === 'learning-skills') return { domain: 'settings', settingsSub: 'learning', learningTab: 'skills' }
    if (subTab === 'learning-prompts') return { domain: 'settings', settingsSub: 'learning', learningTab: 'prompts' }
    if (subTab === 'learning') return { domain: 'settings', settingsSub: 'learning', learningTab: 'switches' }
    return { domain: 'settings', ...(subTab ? { settingsSub: subTab as SettingsSubTab } : {}) }
  }
  return { domain: 'home' }
}

function App() {
  const s = useStudioAppState()
  const [bootVisible, setBootVisible] = useState<boolean>(() => shouldShowBootSplash())
  const [bootReplay, setBootReplay] = useState<boolean>(() => isExplicitBootQuery())
  const [bootReplayKey, setBootReplayKey] = useState(0)
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [activities, setActivities] = useState<ActivityTaskItem[]>([])
  const [dockOpen, setDockOpen] = useState(false)
  const [showBackTop, setShowBackTop] = useState(false)
  const contentRef = useRef<HTMLElement | null>(null)
  const inFlightKeysRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const el = contentRef.current
    if (!el) return
    const onScroll = () => setShowBackTop(el.scrollTop >= 480)
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [Boolean(s.state)])

  useEffect(() => {
    if (!s.state) return
    void s.transport.callAction('skill_market_install_jobs', { limit: 8 }).then(res => {
      if (!Array.isArray(res.installJobs) || res.installJobs.length === 0) return
      setActivities(prev => {
        const existingIds = new Set(prev.map(p => p.id))
        const hydrated: ActivityTaskItem[] = res.installJobs!
          .filter(j => !existingIds.has(j.jobId))
          .map(j => ({
            id: j.jobId,
            title: `安装云市场技能 · ${j.slug}`,
            category: 'skill',
            status: j.status,
            progressPct: j.progressPct ?? (j.status === 'running' ? 40 : 100),
            summary: j.summaryMessage,
            error: j.error,
            startedAt: Date.parse(j.startedAt) || Date.now(),
            finishedAt: j.finishedAt ? Date.parse(j.finishedAt) : undefined,
            stages: j.stages.map(st => ({ id: st.id, label: st.label, status: st.status, detail: st.detail, durationMs: st.durationMs })),
          }))
        return hydrated.length > 0 ? [...prev, ...hydrated].slice(0, 20) : prev
      })
    }).catch(() => {})
  }, [Boolean(s.state)])
  const dismissToast = (id: number) => {
    s.setToasts(prev => prev.map(t => (t.id === id ? { ...t, closing: true } : t)))
    window.setTimeout(() => s.setToasts(prev => prev.filter(t => t.id !== id)), 190)
  }
  const pushToast = (text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.floor(Math.random() * 1000)
    s.setToasts(prev => [...prev.slice(-2), { id, text, tone, closing: false }])
    const duration = tone === 'error' ? 6500 : 3800
    window.setTimeout(() => dismissToast(id), duration)
  }
  const routeRef = useRef<RouteState>({
    domain: s.domain,
    explorerSub: s.explorerSub,
    contentSub: s.contentSub,
    settingsSub: s.settingsSub,
    learningTab: s.learningTab,
    govMode: s.govMode,
  })
  routeRef.current = {
    domain: s.domain,
    explorerSub: s.explorerSub,
    contentSub: s.contentSub,
    settingsSub: s.settingsSub,
    learningTab: s.learningTab,
    govMode: s.govMode,
  }
  const applyRoute = (next: Partial<RouteState>, options?: { fromHash?: boolean }) => {
    const merged: RouteState = { ...routeRef.current, ...next }
    routeRef.current = merged
    setDockOpen(false)
    setMobileNavOpen(false)
    if (next.domain) s.setDomain(next.domain)
    if (next.explorerSub) s.setExplorerSub(next.explorerSub)
    if (next.contentSub) s.setContentSub(next.contentSub)
    if (next.settingsSub) s.setSettingsSub(next.settingsSub)
    if (next.learningTab) s.setLearningTab(next.learningTab)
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
    const mutKey = tracksBusy ? `${action}:${String((params.id ?? (params.item as { slug?: string } | undefined)?.slug ?? params.slug ?? ''))}` : ''
    if (mutKey && inFlightKeysRef.current.has(mutKey)) {
      return { ok: false, error: '该操作正在执行中，请勿重复点击' }
    }
    if (mutKey) inFlightKeysRef.current.add(mutKey)
    if (tracksBusy) s.incrementBusy()
    const actMeta = TRACKED_ACTIVITY_LABELS[action]
    const actId = actMeta ? `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` : null
    const slugHint = (params.item as { slug?: string } | undefined)?.slug
    if (actId && actMeta) {
      setActivities(prev => [{
        id: actId,
        title: slugHint ? `${actMeta.title} · ${slugHint}` : actMeta.title,
        category: actMeta.category,
        status: 'running',
        progressPct: 18,
        summary: '正在执行中…',
        startedAt: Date.now(),
      }, ...prev.slice(0, 19)])
      if (action === 'skill_market_install' || action === 'skill_market_batch_update' || action === 'cloud_sync_run') {
        setDockOpen(true)
      }
    }
    let stageSettled = false
    let stagePoller: number | null = null
    if (actId && action === 'skill_market_install' && slugHint) {
      stagePoller = window.setInterval(() => {
        if (stageSettled) return
        void s.transport.callAction('skill_market_install_jobs', { limit: 5 }).then(jr => {
          if (stageSettled) return
          const live = jr.installJobs?.find(j => j.slug === slugHint && j.status === 'running')
          if (!live) return
          setActivities(prev => prev.map(item => (item.id === actId && item.status === 'running') ? {
            ...item,
            progressPct: live.progressPct ?? 45,
            summary: live.summaryMessage,
            stages: live.stages.map(st => ({ id: st.id, label: st.label, status: st.status, detail: st.detail, durationMs: st.durationMs })),
          } : item))
        }).catch(() => {})
      }, 400)
    }
    try {
      const activeDir = s.state?.workspace.activeWorkspace?.projectDir ?? s.state?.workspace.activeDir
      const injectDir = activeDir && !params.projectDir && !params.workspaceId && !params.id
      const res = await s.transport.callAction(action, { ...(injectDir ? { projectDir: activeDir } : {}), ...params })

      // Merge full state OR partial domain slices immediately so UI never goes stale
      if (res.state) {
        s.setState(res.state)
      } else if (res.skillHub || res.cloudSync || res.editorial || res.learningDistillation || res.securityCenter || res.knowledge) {
        s.setState(prev => {
          if (!prev) return prev
          return {
            ...prev,
            ...(res.skillHub ? { skillHub: res.skillHub } : {}),
            ...(res.cloudSync ? { cloudSync: res.cloudSync } : {}),
            ...(res.learningDistillation ? { learningDistillation: res.learningDistillation } : {}),
            ...(res.securityCenter ? { securityCenter: res.securityCenter } : {}),
            ...(res.knowledge ? { knowledge: res.knowledge } : {}),
            ...(res.editorial && prev.contentStudio
              ? { contentStudio: { ...prev.contentStudio, editorial: res.editorial } }
              : {}),
          }
        })
      }

      const succeeded = res.ok !== false
      if (actId) {
        const install = res.marketInstall
        const syncRep = res.syncReport
        const summary = install?.summaryMessage || syncRep?.summaryMessage || (succeeded ? (okMessage || '执行完成') : (res.error || '未完成，请查看详情'))
        const status: ActivityTaskItem['status'] = !succeeded
          ? (install?.blocked ? 'failed' : install ? 'warning' : 'failed')
          : ((install?.skippedTargets?.length ?? 0) > 0 || (syncRep?.conflictsCount ?? 0) > 0 ? 'warning' : 'succeeded')
        setActivities(prev => prev.map(item => item.id === actId ? {
          ...item,
          status,
          progressPct: 100,
          summary,
          error: !succeeded ? (res.error || summary) : undefined,
          finishedAt: Date.now(),
          stages: install?.stages?.map(st => ({ id: st.id, label: st.label, status: st.status, detail: st.detail, durationMs: st.durationMs })),
        } : item))
      }

      if (!succeeded) {
        if (res.error) pushToast(res.error, 'error')
      } else if (okMessage) {
        pushToast(okMessage, 'ok')
      }
      return res
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (actId) {
        setActivities(prev => prev.map(item => item.id === actId ? {
          ...item,
          status: 'failed',
          progressPct: 100,
          summary: '执行异常',
          error: msg,
          finishedAt: Date.now(),
        } : item))
      }
      pushToast(msg, 'error')
      return { ok: false, error: msg }
    } finally {
      stageSettled = true
      if (stagePoller !== null) window.clearInterval(stagePoller)
      if (mutKey) inFlightKeysRef.current.delete(mutKey)
      if (tracksBusy) s.decrementBusy()
    }
  }
  const commandItems = useMemo(
    () => buildCommandItems(
      navigate,
      runAction,
      handleThemeChange,
      () => { setBootReplay(true); setBootReplayKey(k => k + 1); setBootVisible(true) },
      s.isEmbedded,
      () => void s.transport.openPageInBrowser('agents'),
    ),
    [s.state?.workspace.activeDir, s.isEmbedded],
  )
  return (
    <div class="studio">
      <BootSplash
        key={bootReplayKey}
        visible={bootVisible}
        replay={bootReplay}
        state={s.state}
        onFinish={() => { setBootVisible(false); setBootReplay(false) }}
      />
      {!s.state ? (
        <StudioBootSkeleton />
      ) : (
        <>
          <StudioTopbar state={s.state} busy={s.busy} theme={s.theme} onThemeChange={handleThemeChange} onOpenCmd={() => s.setCmdOpen(true)} onOpenMobileNav={() => setMobileNavOpen(true)} onNavigate={navigate} onOpenGuide={() => s.setGuideOpen(true)} onRefresh={() => void s.transport.refreshState()} onRunAction={runAction} />
          <div class="body">
            <StudioSidebar
              route={routeRef.current}
              collapsed={s.collapsed}
              state={s.state}
              onToggleCollapse={() => s.setCollapsed(c => !c)}
              onNavigate={navigate}
            />
            <div class="main-col">
              <DomainSubNav domain={s.domain} state={s.state} explorerSub={s.explorerSub} contentSub={s.contentSub} settingsSub={s.settingsSub} onExplorerSub={t => applyRoute({ explorerSub: t })} onContentSub={t => applyRoute({ contentSub: t })} onSettingsSub={t => applyRoute({ settingsSub: t })} />
              <main class="content" ref={contentRef}>
                <OnboardingGuide open={s.guideOpen} onDemoStep={(step: OnboardingStep) => navigate(step.domain, step.subTab)} onClose={() => { markOnboardingDismissed(); s.setGuideOpen(false) }} />
                <DomainBody
                  domain={s.domain} state={s.state} explorerSub={s.explorerSub} contentSub={s.contentSub} settingsSub={s.settingsSub} learningTab={s.learningTab} govMode={s.govMode}
                  busy={s.busy} shieldFilter={s.shieldFilter} pendingAsset={s.pendingAsset}
                  onConsumeAsset={() => s.setPendingAsset(null)} onDispatchAsset={dispatchAsset}
                  onLearningTabChange={t => applyRoute({ learningTab: t })}
                  onGovModeChange={m => applyRoute({ govMode: m })}
                  onShieldFilterChange={s.setShieldFilter} onNavigate={navigate}
                  onOpenShield={(q) => { applyRoute({ domain: 'explorer', explorerSub: 'shield' }); if (q !== undefined) s.setShieldFilter(q) }}
                  onRunAction={runAction} onToast={pushToast}
                />
              </main>
            </div>
          </div>
          <MobileBottomNav route={routeRef.current} onNavigate={navigate} onOpenMore={() => setMobileNavOpen(true)} />
          <MobileNavDrawer
            open={mobileNavOpen}
            route={routeRef.current}
            state={s.state}
            busy={s.busy}
            onClose={() => setMobileNavOpen(false)}
            onNavigate={navigate}
            onRefresh={() => void s.transport.refreshState()}
            onOpenGuide={() => s.setGuideOpen(true)}
            onRunAction={runAction}
          />
          <CommandPalette open={s.cmdOpen} items={commandItems} onClose={() => s.setCmdOpen(false)} />
          {showBackTop ? (
            <button
              type="button"
              class="back-to-top-btn"
              data-testid="back-to-top-btn"
              aria-label="返回顶部"
              title="返回顶部"
              onClick={() => {
                const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                contentRef.current?.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' })
              }}
            >
              <Icon name="arrowUp" size={15} />
            </button>
          ) : null}
          <ActivityProgressDock
            items={activities}
            open={dockOpen}
            onToggleOpen={() => setDockOpen(o => !o)}
            onClearDone={() => setActivities(prev => prev.filter(i => i.status === 'running'))}
            onDismiss={id => setActivities(prev => prev.filter(i => i.id !== id))}
          />
          <div class="toast-wrap" aria-live="polite">
            {s.toasts.map(t => (
              <ToastCard key={t.id} toast={t} onDismiss={dismissToast} />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

function StudioBootSkeleton() {
  return (
    <div class="studio-boot-skeleton" data-testid="studio-boot-skeleton" aria-busy="true" aria-label="正在加载 SCALE Studio">
      <div class="skel-topbar">
        <div class="row-actions">
          <div class="skeleton" style={{ width: '24px', height: '24px', borderRadius: '6px' }} />
          <div class="skeleton" style={{ width: '132px', height: '16px' }} />
          <div class="skeleton" style={{ width: '168px', height: '28px', borderRadius: '8px' }} />
        </div>
        <div class="row-actions">
          <div class="skeleton" style={{ width: '120px', height: '28px', borderRadius: '8px' }} />
          <div class="skeleton" style={{ width: '78px', height: '28px', borderRadius: '8px' }} />
        </div>
      </div>
      <div class="skel-body">
        <aside class="skel-sidebar">
          <div class="skeleton" style={{ width: '48%', height: '12px' }} />
          <div class="skeleton" style={{ width: '100%', height: '32px' }} />
          <div class="skeleton" style={{ width: '92%', height: '32px' }} />
          <div class="skeleton" style={{ width: '54%', height: '12px', marginTop: '8px' }} />
          <div class="skeleton" style={{ width: '100%', height: '32px' }} />
          <div class="skeleton" style={{ width: '88%', height: '32px' }} />
          <div class="skeleton" style={{ width: '96%', height: '32px' }} />
        </aside>
        <main class="skel-main">
          <div class="skeleton skel-hero" />
          <div class="skel-kpi-grid">
            <div class="skeleton skel-kpi" />
            <div class="skeleton skel-kpi" />
            <div class="skeleton skel-kpi" />
            <div class="skeleton skel-kpi" />
          </div>
          <div class="skel-grid">
            {[0, 1, 2].map(idx => (
              <div key={idx} class="skel-card">
                <div class="skeleton" style={{ width: '58%', height: '16px' }} />
                <div class="skeleton" style={{ width: '100%', height: '34px' }} />
                <div class="skeleton" style={{ width: '40%', height: '14px' }} />
              </div>
            ))}
          </div>
        </main>
      </div>
    </div>
  )
}

const rootEl = document.getElementById('app')
if (rootEl) render(<App />, rootEl)
