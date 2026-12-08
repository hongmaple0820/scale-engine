import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type {
  AgentHostId,
  AppActionResponse,
  DiscoveredHostWorkspace,
  HostWorkspaceGroup,
  RegisteredWorkspace,
  StudioAppState,
} from '../types'
import { Icon } from './Icon'
import { SessionPickerModal } from './SessionPickerModal'

interface WorkspaceSwitcherProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onOpenWorkspaceTab: () => void
}

function deriveWorkspaceLabel(dir: string | null | undefined, active?: RegisteredWorkspace | null): string {
  if (active?.alias?.trim()) return active.alias.trim()
  if (active?.name?.trim()) return active.name.trim()
  if (!dir) return '未绑定工作区'
  const clean = dir.replace(/[\\/]+$/, '')
  const parts = clean.split(/[\\/]/)
  return parts[parts.length - 1] || clean
}

function normalizeDirKey(dir: string | null | undefined): string {
  return (dir ?? '').trim().replace(/[\\/]+$/, '').toLowerCase()
}

function normalizeWorkspaceList(state: StudioAppState): RegisteredWorkspace[] {
  if (state.workspace.workspaces && state.workspace.workspaces.length > 0) {
    const seen = new Set<string>()
    return state.workspace.workspaces.filter(ws => {
      const k = normalizeDirKey(ws.projectDir)
      if (!k || seen.has(k)) return false
      seen.add(k)
      return true
    })
  }
  const seen = new Set<string>()
  const dirs: string[] = []
  for (const d of [state.workspace.activeDir, ...(state.workspace.recentDirs ?? [])]) {
    if (!d) continue
    const k = normalizeDirKey(d)
    if (!k || seen.has(k)) continue
    seen.add(k)
    dirs.push(d)
  }
  return dirs.map(dir => ({
    id: dir,
    name: deriveWorkspaceLabel(dir),
    projectDir: dir,
    lastOpenedAt: '',
    createdAt: '',
  }))
}

function WorkspaceOptionRow({
  ws,
  isActive,
  busy,
  onSwitch,
  onTogglePin,
}: {
  ws: RegisteredWorkspace
  isActive: boolean
  busy: boolean
  onSwitch: (ws: RegisteredWorkspace) => void
  onTogglePin: (ws: RegisteredWorkspace) => void
}) {
  return (
    <div class={`ws-option ${isActive ? 'active' : ''}`}>
      <button
        type="button"
        class="ws-option-main"
        style={{ border: 0, background: 'transparent', padding: 0, textAlign: 'left', cursor: 'pointer', flex: 1, color: 'inherit', font: 'inherit' }}
        data-testid="workspace-option-btn"
        data-project-dir={ws.projectDir}
        disabled={busy}
        onClick={() => onSwitch(ws)}
      >
        <span class="ws-option-title">
          {isActive ? <Icon name="check" size={13} /> : null}
          <span>{deriveWorkspaceLabel(ws.projectDir, ws)}</span>
        </span>
        <span class="ws-option-path">{ws.projectDir}</span>
      </button>
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        title={ws.pinned ? '取消置顶' : '置顶项目'}
        disabled={busy}
        onClick={() => onTogglePin(ws)}
      >
        <Icon name="pin" size={12} />
      </button>
    </div>
  )
}

function WorkspaceDropdownMenu({
  workspaces,
  discovered,
  hostGroups,
  currentHostId,
  selectedHost,
  onSelectHost,
  activeDir,
  activeWs,
  busy,
  newPath,
  onNewPath,
  onSwitch,
  onTogglePin,
  onAdoptDiscovered,
  onScanHosts,
  onOpenSessions,
  onRegister,
  onManage,
}: {
  workspaces: RegisteredWorkspace[]
  discovered: DiscoveredHostWorkspace[]
  hostGroups: HostWorkspaceGroup[]
  currentHostId?: AgentHostId | 'unknown'
  selectedHost: 'all' | AgentHostId
  onSelectHost: (h: 'all' | AgentHostId) => void
  activeDir: string | null
  activeWs?: RegisteredWorkspace | null
  busy: boolean
  newPath: string
  onNewPath: (v: string) => void
  onSwitch: (ws: RegisteredWorkspace) => void
  onTogglePin: (ws: RegisteredWorkspace) => void
  onAdoptDiscovered: (projectDir: string, name: string) => void
  onScanHosts: () => void
  onOpenSessions: () => void
  onRegister: () => void
  onManage: () => void
}) {
  const registeredKeys = new Set(workspaces.map(w => normalizeDirKey(w.projectDir)))
  const scopedList = selectedHost === 'all'
    ? discovered
    : (hostGroups.find(h => h.hostId === selectedHost)?.workspaces ?? discovered.filter(d => d.sources.includes(selectedHost)))
  const visibleDiscovered = selectedHost === 'all'
    ? scopedList.filter(d => !d.registered && !registeredKeys.has(normalizeDirKey(d.projectDir)))
    : scopedList
  const activeGroup = selectedHost !== 'all' ? hostGroups.find(h => h.hostId === selectedHost) : undefined

  return (
    <div class="ws-menu" role="dialog" aria-label="切换项目工作区" data-testid="workspace-switcher-menu">
      <div class="ws-menu-head">
        <span>已注册项目工作区</span>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-testid="open-session-picker-btn" onClick={onOpenSessions}>宿主会话</button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="workspace-scan-btn" disabled={busy} onClick={onScanHosts}>扫描宿主</button>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onManage}>管理</button>
        </div>
      </div>
      <div class="ws-list">
        {workspaces.length === 0 ? (
          <div class="row-sub" style={{ padding: '6px' }}>暂无已注册项目，可直接选用下方扫描结果</div>
        ) : workspaces.map(ws => (
          <WorkspaceOptionRow
            key={ws.id}
            ws={ws}
            isActive={normalizeDirKey(activeDir) === normalizeDirKey(ws.projectDir) || Boolean(activeWs && activeWs.id === ws.id)}
            busy={busy}
            onSwitch={onSwitch}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
      {hostGroups.length > 0 ? (
        <div class="host-filter-bar" style={{ borderTop: '1px solid var(--line-2)', paddingTop: '8px' }}>
          <button type="button" class={`host-pill ${selectedHost === 'all' ? 'active' : ''}`} data-testid="host-filter-all" onClick={() => onSelectHost('all')}>
            {`全部 (${discovered.length})`}
          </button>
          {hostGroups.map(g => (
            <button key={g.hostId} type="button" class={`host-pill ${selectedHost === g.hostId ? 'active' : ''}`} data-testid={`host-filter-${g.hostId}`} onClick={() => onSelectHost(g.hostId)}>
              <span>{g.displayName}</span>
              <span class="num">{g.workspaceCount}</span>
              {currentHostId === g.hostId ? <span class="pill pill-ok" style={{ fontSize: '9px', padding: '0 4px' }}>当前宿主</span> : null}
            </button>
          ))}
        </div>
      ) : null}
      <div class="ws-menu-head">
        <span>
          {activeGroup
            ? `${activeGroup.displayName} · ${visibleDiscovered.length} 个工作区 / ${activeGroup.sessionCount} 会话`
            : `未注册的宿主项目 (${visibleDiscovered.length})`}
        </span>
      </div>
      <div class="ws-list" data-testid="workspace-discovered-list">
        {visibleDiscovered.length === 0 ? (
          <div class="row-sub" style={{ padding: '4px 6px' }}>当前筛选宿主下暂无待接入工作区</div>
        ) : visibleDiscovered.slice(0, 14).map(item => {
          const isRegistered = item.registered || registeredKeys.has(normalizeDirKey(item.projectDir))
          return (
            <button
              key={`${item.projectDir}-${selectedHost}`}
              type="button"
              class="ws-option"
              data-testid="workspace-discovered-btn"
              data-project-dir={item.projectDir}
              disabled={busy}
              onClick={() => onAdoptDiscovered(item.projectDir, item.name)}
            >
              <span class="ws-option-main" style={{ flex: 1 }}>
                <span class="ws-option-title">
                  <span>{item.name}</span>
                  {isRegistered ? <span class="pill pill-ok" style={{ fontSize: '10px', padding: '0 5px' }}>已注册</span> : null}
                  {item.sources.slice(0, 3).map(src => (
                    <span key={src} class="pill pill-accent" style={{ fontSize: '10px', padding: '0 5px' }}>{src}</span>
                  ))}
                  {item.sessionCount ? <span class="pill pill-neutral num" style={{ fontSize: '10px', padding: '0 5px' }}>{`${item.sessionCount} 会话`}</span> : null}
                </span>
                <span class="ws-option-path">{item.projectDir}</span>
              </span>
            </button>
          )
        })}
      </div>
      <div class="ws-add-row">
        <input
          class="input"
          data-testid="workspace-register-input"
          placeholder="手动输入项目路径，例如 F:\\maple\\app"
          value={newPath}
          onInput={e => onNewPath((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onRegister() }}
        />
        <button type="button" class="btn btn-primary btn-sm" data-testid="workspace-register-btn" disabled={busy || !newPath.trim()} onClick={onRegister}>
          添加
        </button>
      </div>
    </div>
  )
}

/** 顶部多项目工作区切换器：按 Antigravity / DSH / IDE 宿主平台隔离筛选工作区与会话。 */
export function WorkspaceSwitcher({ state, busy, onRunAction, onOpenWorkspaceTab }: WorkspaceSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [sessionModalOpen, setSessionModalOpen] = useState(false)
  const [selectedHost, setSelectedHost] = useState<'all' | AgentHostId>('all')
  const [newPath, setNewPath] = useState('')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const openRef = useRef(open)
  openRef.current = open
  const workspaces = useMemo(() => normalizeWorkspaceList(state), [state.workspace])

  useEffect(() => {
    const onPointerDown = (e: Event) => {
      if (!openRef.current) return
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (openRef.current && e.key === 'Escape') setOpen(false)
    }
    const onHash = () => { if (openRef.current) setOpen(false) }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('hashchange', onHash)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('hashchange', onHash)
    }
  }, [])

  const hostDiscovery = state.workspace.hostDiscovery
  const hostGroups = useMemo(
    () => (hostDiscovery?.hosts ?? []).filter(h => h.detected || h.workspaceCount > 0 || h.sessionCount > 0),
    [hostDiscovery],
  )
  const discovered = state.workspace.discoveredWorkspaces ?? []
  const activeWs = state.workspace.activeWorkspace
  const activeDir = activeWs?.projectDir ?? state.workspace.activeDir
  const triggerLabel = deriveWorkspaceLabel(activeDir, activeWs)

  const handleSwitch = async (ws: RegisteredWorkspace) => {
    setOpen(false)
    await onRunAction(
      'switch_workspace',
      ws.id !== ws.projectDir ? { workspaceId: ws.id, projectDir: ws.projectDir } : { projectDir: ws.projectDir },
      `已切换工作区：${deriveWorkspaceLabel(ws.projectDir, ws)}`,
    )
  }

  const handleRegister = async (dirOverride?: string, nameOverride?: string) => {
    const dir = (dirOverride ?? newPath).trim()
    if (!dir) return
    if (!dirOverride) setNewPath('')
    setOpen(false)
    await onRunAction(
      'register_workspace',
      { projectDir: dir, ...(nameOverride ? { name: nameOverride } : {}), activate: true },
      `已切换至项目：${nameOverride || deriveWorkspaceLabel(dir)}`,
    )
  }

  const handleTogglePin = async (ws: RegisteredWorkspace) => {
    await onRunAction(
      'update_workspace_meta',
      { workspaceId: ws.id, projectDir: ws.projectDir, pinned: !ws.pinned },
      ws.pinned ? '已取消置顶' : '已置顶项目',
    )
  }

  return (
    <div class="ws-switcher" ref={containerRef}>
      <button
        type="button"
        class="ws-trigger"
        data-testid="workspace-switcher-btn"
        title={activeDir ?? '选择或自动发现宿主工作区'}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="folder" size={14} />
        <span class="ws-trigger-name">{triggerLabel}</span>
        {hostDiscovery && hostDiscovery.totalSessions > 0 ? (
          <span class="pill pill-neutral num" style={{ fontSize: '10px', padding: '0 5px' }}>{`${hostDiscovery.totalSessions} 会话`}</span>
        ) : null}
        <Icon name="chevronDown" size={13} />
      </button>
      {open ? (
        <WorkspaceDropdownMenu
          workspaces={workspaces}
          discovered={discovered}
          hostGroups={hostGroups}
          currentHostId={hostDiscovery?.currentHostId}
          selectedHost={selectedHost}
          onSelectHost={setSelectedHost}
          activeDir={activeDir}
          activeWs={activeWs}
          busy={busy}
          newPath={newPath}
          onNewPath={setNewPath}
          onSwitch={ws => void handleSwitch(ws)}
          onTogglePin={ws => void handleTogglePin(ws)}
          onAdoptDiscovered={(dir, name) => void handleRegister(dir, name)}
          onScanHosts={() => void onRunAction('scan_host_workspaces', {}, '已重新扫描本机宿主工作区')}
          onOpenSessions={() => { setOpen(false); setSessionModalOpen(true) }}
          onRegister={() => void handleRegister()}
          onManage={() => { setOpen(false); onOpenWorkspaceTab() }}
        />
      ) : null}
      <SessionPickerModal
        open={sessionModalOpen}
        hostDiscovery={hostDiscovery}
        busy={busy}
        onClose={() => setSessionModalOpen(false)}
        onSelectWorkspace={(dir, name) => void handleRegister(dir, name)}
      />
    </div>
  )
}
