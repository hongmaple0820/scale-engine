import { useMemo, useState } from 'preact/hooks'
import type { AppActionResponse, RegisteredWorkspace, StudioAppState } from '../types'
import { Icon } from './Icon'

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

function normalizeWorkspaceList(state: StudioAppState): RegisteredWorkspace[] {
  if (state.workspace.workspaces && state.workspace.workspaces.length > 0) {
    return state.workspace.workspaces
  }
  const dirs = new Set<string>()
  if (state.workspace.activeDir) dirs.add(state.workspace.activeDir)
  for (const d of state.workspace.recentDirs ?? []) {
    if (d) dirs.add(d)
  }
  return [...dirs].map(dir => ({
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
  activeDir,
  activeWs,
  busy,
  newPath,
  onNewPath,
  onSwitch,
  onTogglePin,
  onRegister,
  onManage,
}: {
  workspaces: RegisteredWorkspace[]
  activeDir: string | null
  activeWs?: RegisteredWorkspace | null
  busy: boolean
  newPath: string
  onNewPath: (v: string) => void
  onSwitch: (ws: RegisteredWorkspace) => void
  onTogglePin: (ws: RegisteredWorkspace) => void
  onRegister: () => void
  onManage: () => void
}) {
  return (
    <div class="ws-menu" role="dialog" aria-label="切换项目工作区" data-testid="workspace-switcher-menu">
      <div class="ws-menu-head">
        <span>已注册项目工作区</span>
        <button type="button" class="btn btn-ghost btn-sm" onClick={onManage}>管理</button>
      </div>
      <div class="ws-list">
        {workspaces.length === 0 ? (
          <div class="row-sub" style={{ padding: '6px' }}>暂无已注册项目，请在下方输入路径</div>
        ) : workspaces.map(ws => (
          <WorkspaceOptionRow
            key={ws.id}
            ws={ws}
            isActive={activeDir === ws.projectDir || Boolean(activeWs && activeWs.id === ws.id)}
            busy={busy}
            onSwitch={onSwitch}
            onTogglePin={onTogglePin}
          />
        ))}
      </div>
      <div class="ws-add-row">
        <input
          class="input"
          data-testid="workspace-register-input"
          placeholder="输入项目路径，例如 F:\\maple\\app"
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

/** 顶部多项目工作区切换器：支持切换项目分区、注册新仓库路径、置顶与管理入口。 */
export function WorkspaceSwitcher({ state, busy, onRunAction, onOpenWorkspaceTab }: WorkspaceSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [newPath, setNewPath] = useState('')
  const workspaces = useMemo(() => normalizeWorkspaceList(state), [state.workspace])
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

  const handleRegister = async () => {
    const dir = newPath.trim()
    if (!dir) return
    setNewPath('')
    setOpen(false)
    await onRunAction('register_workspace', { projectDir: dir, activate: true }, `已注册并切换至 ${deriveWorkspaceLabel(dir)}`)
  }

  const handleTogglePin = async (ws: RegisteredWorkspace) => {
    await onRunAction(
      'update_workspace_meta',
      { workspaceId: ws.id, projectDir: ws.projectDir, pinned: !ws.pinned },
      ws.pinned ? '已取消置顶' : '已置顶项目',
    )
  }

  return (
    <div class="ws-switcher">
      <button
        type="button"
        class="ws-trigger"
        data-testid="workspace-switcher-btn"
        title={activeDir ?? '选择或注册项目工作区'}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="folder" size={14} />
        <span class="ws-trigger-name">{triggerLabel}</span>
        <Icon name="chevronDown" size={13} />
      </button>
      {open ? (
        <WorkspaceDropdownMenu
          workspaces={workspaces}
          activeDir={activeDir}
          activeWs={activeWs}
          busy={busy}
          newPath={newPath}
          onNewPath={setNewPath}
          onSwitch={ws => void handleSwitch(ws)}
          onTogglePin={ws => void handleTogglePin(ws)}
          onRegister={() => void handleRegister()}
          onManage={() => { setOpen(false); onOpenWorkspaceTab() }}
        />
      ) : null}
    </div>
  )
}
