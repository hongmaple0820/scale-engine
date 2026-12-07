import { useMemo, useState } from 'preact/hooks'
import type { AgentHostId, HostDiscoverySnapshot, HostSessionSummary } from '../types'
import { Icon } from './Icon'

interface SessionPickerModalProps {
  open: boolean
  hostDiscovery?: HostDiscoverySnapshot
  busy: boolean
  onClose: () => void
  onSelectWorkspace: (projectDir: string, name?: string) => void
}

function formatUpdatedAt(iso?: string): string {
  if (!iso) return '未知时间'
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return iso
  return new Date(ts).toLocaleString()
}

function SessionCard({
  session,
  busy,
  onSelectWorkspace,
}: {
  session: HostSessionSummary
  busy: boolean
  onSelectWorkspace: (projectDir: string, name?: string) => void
}) {
  return (
    <div class="row-card" data-testid={`host-session-card-${session.hostId}`}>
      <div class="row-main">
        <div class="row-title">
          <span>{session.title}</span>
          {session.active ? <span class="pill pill-ok">运行中</span> : null}
          {session.model ? <span class="pill pill-neutral mono">{session.model}</span> : null}
        </div>
        <div class="row-sub mono">
          {session.workspacePath
            ? `${session.workspacePath} · ${formatUpdatedAt(session.updatedAt)}`
            : formatUpdatedAt(session.updatedAt)}
        </div>
      </div>
      <div class="row-actions">
        {session.workspacePath ? (
          <button
            type="button"
            class="btn btn-soft btn-sm"
            disabled={busy}
            onClick={() => onSelectWorkspace(session.workspacePath!, session.workspaceName)}
          >
            切换到此工作区
          </button>
        ) : null}
      </div>
    </div>
  )
}

/** 各宿主原生会话选择器弹窗：按 Antigravity / DSH / Claude Code 等平台严格隔离展示会话与工作区。 */
export function SessionPickerModal({
  open,
  hostDiscovery,
  busy,
  onClose,
  onSelectWorkspace,
}: SessionPickerModalProps) {
  const hostGroups = useMemo(
    () => (hostDiscovery?.hosts ?? []).filter(h => h.detected || h.sessionCount > 0 || h.workspaceCount > 0),
    [hostDiscovery],
  )
  const [selectedHost, setSelectedHost] = useState<AgentHostId | ''>('')
  const [search, setSearch] = useState('')

  if (!open) return null

  const activeHost = hostGroups.find(h => h.hostId === selectedHost)
    ?? hostGroups.find(h => h.isCurrentHost)
    ?? hostGroups[0]
  const q = search.trim().toLowerCase()
  const filteredSessions = (activeHost?.sessions ?? []).filter(s => {
    if (!q) return true
    return `${s.title} ${s.workspacePath ?? ''} ${s.model ?? ''}`.toLowerCase().includes(q)
  })

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal-card modal-wide" data-testid="session-picker-modal" onClick={e => e.stopPropagation()}>
        <div class="drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="terminal" size={16} />
            <strong>宿主原生会话与工作区（按平台隔离）</strong>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </div>

        <div class="host-filter-bar" style={{ padding: '0 2px' }}>
          {hostGroups.map(h => (
            <button
              key={h.hostId}
              type="button"
              class={`host-pill ${activeHost?.hostId === h.hostId ? 'active' : ''}`}
              data-testid={`session-host-tab-${h.hostId}`}
              onClick={() => setSelectedHost(h.hostId)}
            >
              <span>{h.displayName}</span>
              <span class="pill pill-neutral num">{h.sessionCount}</span>
              {h.isCurrentHost ? <span class="pill pill-ok">当前宿主</span> : null}
            </button>
          ))}
        </div>

        <div class="row-actions" style={{ marginTop: '4px' }}>
          <input
            class="input"
            style={{ flex: 1 }}
            placeholder="搜索会话标题、工作区路径或模型名称…"
            value={search}
            onInput={e => setSearch((e.target as HTMLInputElement).value)}
          />
        </div>

        <div class="modal-scroll-list">
          {filteredSessions.length === 0 ? (
            <div class="row-card">
              <span class="row-sub">
                {activeHost ? `${activeHost.displayName} 暂无匹配的原生会话记录（共发现 ${activeHost.workspaceCount} 个工作区）` : '暂未检测到本机宿主会话'}
              </span>
            </div>
          ) : filteredSessions.map(s => (
            <SessionCard
              key={s.id}
              session={s}
              busy={busy}
              onSelectWorkspace={(dir, name) => {
                onClose()
                onSelectWorkspace(dir, name)
              }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
