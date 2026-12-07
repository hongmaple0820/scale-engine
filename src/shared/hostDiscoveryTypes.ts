// SCALE Engine — Shared Host Workspace & Session Discovery Types
// 单一数据源：供 HostWorkspaceScanner 与前端 WorkspaceSwitcher / IntegrationsView 共用，零 Node 运行时依赖。

/** 宿主扫描源标识（覆盖主流 Agent 平台、CLI 与桌面 IDE）。 */
export type HostWorkspaceSourceId =
  | 'antigravity'
  | 'dsh'
  | 'vscode'
  | 'cursor'
  | 'trae'
  | 'windsurf'
  | 'agnes'
  | 'zed'
  | 'claude-code'
  | 'codex'
  | 'cwd'

/** 标准化 Agent / IDE 宿主平台 ID。 */
export type AgentHostId = HostWorkspaceSourceId

/** 宿主平台分类。 */
export type AgentHostKind = 'agent-platform' | 'ide' | 'cli'

/** 扫描发现的单个工作区条目（向后兼容既有 hasGit/hasScale/registered 字段）。 */
export interface DiscoveredHostWorkspace {
  projectDir: string
  name: string
  sources: HostWorkspaceSourceId[]
  sourceLabels?: string[]
  hasGit: boolean
  hasScale: boolean
  registered: boolean
  isCurrent?: boolean
  sessionCount?: number
  activeSessionCount?: number
  lastActiveAt?: string
}

/** 从各 Agent 平台本地状态还原出的隔离会话摘要。 */
export interface HostSessionSummary {
  id: string
  hostId: AgentHostId
  title: string
  workspacePath?: string
  workspaceName?: string
  active: boolean
  updatedAt?: string
  model?: string
  provider?: string
  summary?: string
}

/** 按宿主平台隔离聚合的工作区与会话快照。 */
export interface HostWorkspaceGroup {
  hostId: AgentHostId
  displayName: string
  kind: AgentHostKind
  detected: boolean
  isCurrentHost: boolean
  workspaceCount: number
  sessionCount: number
  activeSessionCount: number
  workspaces: DiscoveredHostWorkspace[]
  sessions: HostSessionSummary[]
}

/** 宿主工作区与会话隔离扫描全量快照。 */
export interface HostDiscoverySnapshot {
  currentHostId: AgentHostId | 'unknown'
  scannedAt: string
  hosts: HostWorkspaceGroup[]
  allWorkspaces: DiscoveredHostWorkspace[]
  totalSessions: number
  activeSessions: number
}
