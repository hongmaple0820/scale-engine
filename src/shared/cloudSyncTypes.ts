// SCALE Engine — Shared Multi-Device Cloud Sync Contract
// Zero Node runtime dependencies: imported by both backend src/sync/ and frontend Studio UI.

export type CloudSyncProvider = 'none' | 'folder' | 'webdav' | 's3' | 'git'

export type CloudSyncDomainId =
  | 'standards'
  | 'prompts'
  | 'skillsManifest'
  | 'contentStudio'
  | 'memoryHub'
  | 'editorialDrafts'
  | 'encryptedVault'

export interface CloudSyncDomainMeta {
  id: CloudSyncDomainId
  label: string
  description: string
  defaultEnabled: boolean
  requiresE2ee?: boolean
  scopeHint: 'global' | 'project' | 'vault'
  itemCount: number
}

export interface CloudSyncConfig {
  schemaVersion: 1
  provider: CloudSyncProvider
  enabled: boolean
  endpoint?: string
  bucket?: string
  region?: string
  folderPath?: string
  remoteUrl?: string
  branch?: string
  e2eeEnabled: boolean
  autoSyncOnChange: boolean
  domains: Record<CloudSyncDomainId, boolean>
  deviceId?: string
  deviceName?: string
  lastSyncedAt?: string
  lastSyncSummary?: string
}

export interface CloudSyncCredentialsPresence {
  hasWebdavCredentials: boolean
  hasS3Credentials: boolean
  hasGitToken: boolean
  hasE2eePassphrase: boolean
}

export interface DetectedCloudTarget {
  id: string
  provider: CloudSyncProvider
  label: string
  detail: string
  folderPath?: string
  endpoint?: string
  bucket?: string
  remoteUrl?: string
  branch?: string
  source: 'local-cloud-drive' | 'memloom-reuse'
}

export interface CloudSyncRecordMeta {
  key: string
  domain: CloudSyncDomainId
  hash: string
  rev: number
  updatedAt: string
  updatedByDevice: string
  deleted?: boolean
  bytes: number
}

export interface CloudSyncDiffPreview {
  ok: boolean
  provider: CloudSyncProvider
  remoteOnlyCount: number
  localOnlyCount: number
  fastForwardPullCount: number
  fastForwardPushCount: number
  trueConflictsCount: number
  conflicts: Array<{ key: string; domain: CloudSyncDomainId; localRev: number; remoteRev: number }>
  error?: string
}

export interface CloudSyncConflictItem {
  id: string
  key: string
  domain: CloudSyncDomainId
  detectedAt: string
  remoteDevice: string
  localPreview: string
  remotePreview: string
  localHash: string
  remoteHash: string
  remoteRev: number
  remoteContent: string
}

export interface CloudSyncSnapshotItem {
  id: string
  label: string
  createdAt: string
  fileCount: number
  totalBytes: number
}

export interface CloudSyncReport {
  ok: boolean
  provider: CloudSyncProvider
  direction: 'both' | 'push' | 'pull'
  encrypted: boolean
  pulled: number
  pushed: number
  skipped: number
  conflictsCount: number
  snapshotId?: string
  syncedAt: string
  durationMs: number
  summaryMessage: string
  error?: string
}

export interface CloudSyncStatusSnapshot {
  config: CloudSyncConfig
  credentials: CloudSyncCredentialsPresence
  domains: CloudSyncDomainMeta[]
  detectedTargets: DetectedCloudTarget[]
  pendingConflicts: CloudSyncConflictItem[]
  snapshots: CloudSyncSnapshotItem[]
  lastReport?: CloudSyncReport
  deviceId: string
  deviceName: string
}

export interface CloudSyncPortablePack {
  format: 'scale-sync-pack'
  version: 1
  exportedAt: string
  deviceName: string
  encrypted: boolean
  payload: string
}

export const CLOUD_SYNC_DEFAULT_DOMAINS: Record<CloudSyncDomainId, boolean> = {
  standards: true,
  prompts: true,
  skillsManifest: true,
  contentStudio: true,
  memoryHub: true,
  editorialDrafts: true,
  encryptedVault: false,
}

export const CLOUD_SYNC_DOMAIN_CATALOG: ReadonlyArray<Omit<CloudSyncDomainMeta, 'itemCount'>> = [
  {
    id: 'standards',
    label: '工程规范与自定义规则',
    description: 'rules.local.md 与 overrides.json，跨电脑保持同一套编码宪法。',
    defaultEnabled: true,
    scopeHint: 'global',
  },
  {
    id: 'prompts',
    label: 'Prompt 模板与收藏',
    description: '全局自定义提示词模板、变量配置与收藏列表。',
    defaultEnabled: true,
    scopeHint: 'global',
  },
  {
    id: 'skillsManifest',
    label: '技能市场源与溯源账本',
    description: '自定义市场源、技能版本账本与本地技能清单（不含大体积脚本缓存）。',
    defaultEnabled: true,
    scopeHint: 'global',
  },
  {
    id: 'contentStudio',
    label: '创作台模型与身份锚点',
    description: '非敏供应商配置、默认参数、角色/风格锚点与 3D 姿势预设。',
    defaultEnabled: true,
    scopeHint: 'global',
  },
  {
    id: 'memoryHub',
    label: '多源记忆路由偏好',
    description: '记忆供应商启停与优先级排序（~/.scale/memory-hub.json）。',
    defaultEnabled: true,
    scopeHint: 'global',
  },
  {
    id: 'editorialDrafts',
    label: '自媒体选题与文稿画布',
    description: '选题流水线、公众号 Markdown 草稿与无限画布 JSON（不同步大视频/图片）。',
    defaultEnabled: true,
    scopeHint: 'project',
  },
  {
    id: 'encryptedVault',
    label: 'API 密钥凭据库 (E2EE)',
    description: '强制使用 E2EE 主口令端到端加密并在新设备重封入本机 Vault，绝不以明文同步。',
    defaultEnabled: false,
    requiresE2ee: true,
    scopeHint: 'vault',
  },
]
