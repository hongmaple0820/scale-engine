// Shared contract for Unified Multi-Agent Skills Hub, Open Cloud Skill Market,
// and Dynamic Composable Skill Workflow Engine.
// Zero runtime dependencies: imported by both src/ and dashboard/mcp-app/src/.

export type SkillRootScope = 'project' | 'universal' | 'agent' | 'plugin'

export interface SkillRootInventory {
  id: string
  label: string
  platformId: string
  scope: SkillRootScope
  rootDir: string
  exists: boolean
  skillCount: number
  overloaded: boolean
  writable: boolean
}

export interface UnifiedInstalledSkill {
  id: string
  slug: string
  name: string
  description: string
  domain?: string
  tags: string[]
  version?: string
  author?: string
  license?: string
  platformId: string
  platformLabel: string
  scope: SkillRootScope
  rootDir: string
  skillDir: string
  skillMdPath: string
  sha256: string
  enabled: boolean
  isSymlink: boolean
  editable: boolean
  sizeBytes: number
  lineCount: number
  updatedAt: string
  hasScripts: boolean
  hasReferences: boolean
  frontmatterValid: boolean
  duplicatePlatforms?: string[]
  conflict?: boolean
}

export interface SkillHubDuplicateGroup {
  slug: string
  platforms: string[]
  hasContentDrift: boolean
  sha256Set: string[]
}

export type SkillMarketSourceKind =
  | 'maple-official'
  | 'curated'
  | 'skills-sh'
  | 'github'
  | 'well-known'
  | 'registry-json'

export type SkillMarketInstallState = 'available' | 'installed' | 'update' | 'conflict'

export interface SkillMarketSourceEntry {
  id: string
  kind: SkillMarketSourceKind
  label: string
  location: string
  enabled: boolean
  builtin?: boolean
  lastSyncedAt?: string
}

export interface SkillMarketSourceError {
  sourceId: string
  label: string
  error: string
}

export interface SkillMarketItem {
  slug: string
  title: string
  titleZh?: string
  description: string
  descriptionZh?: string
  category?: string
  domain?: string
  version?: string
  author?: string
  license?: string
  sourceId: string
  sourceKind: SkillMarketSourceKind
  repoOrUrl: string
  skillMdUrl?: string
  installCommand?: string
  sha256?: string
  trust: 'official' | 'ecosystem' | 'community'
  tags: string[]
  combineWith?: string[]
  installState?: SkillMarketInstallState
  installedPlatforms?: string[]
  installedSha256?: string
}

export interface SkillMarketAuditFinding {
  rule: string
  severity: 'warn' | 'block'
  message: string
}

export interface SkillMarketPreview {
  item: SkillMarketItem
  skillMarkdown: string
  verifiedSha256: string
  merkleHash?: string
  trustScore?: number
  riskLevel?: 'P0' | 'P1' | 'P2' | 'P3'
  sizeBytes: number
  lineCount: number
  blocked: boolean
  risk: 'low' | 'medium' | 'high' | 'blocked'
  findings: SkillMarketAuditFinding[]
  requiredChecks: string[]
  installState: SkillMarketInstallState
  existingSha256?: string
}

export interface SkillMarketSearchResult {
  ok: boolean
  query: string
  total: number
  items: SkillMarketItem[]
  sources: SkillMarketSourceEntry[]
  errors: SkillMarketSourceError[]
  fromCache: boolean
  offlineOnly: boolean
  generatedAt: string
}

export type SkillInstallStageId = 'fetch' | 'audit' | 'write' | 'ledger'

export interface SkillInstallStage {
  id: SkillInstallStageId
  label: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped'
  durationMs: number
  detail?: string
}

export interface SkillMarketInstallResult {
  ok: boolean
  slug: string
  installedTargets: Array<{ platformId: string; rootDir: string; skillMdPath: string; sha256: string }>
  skippedTargets: Array<{ platformId: string; reason: string }>
  blocked?: boolean
  risk?: 'low' | 'medium' | 'high' | 'blocked'
  trustScore?: number
  merkleHash?: string
  quarantineId?: string
  trustLockUpdated?: boolean
  findings?: SkillMarketAuditFinding[]
  lockUpdated?: boolean
  error?: string
  stages?: SkillInstallStage[]
  totalDurationMs?: number
  summaryMessage?: string
  jobId?: string
}

export interface SkillInstallJobRecord {
  jobId: string
  slug: string
  sourceId: string
  targetPlatformIds: string[]
  status: 'running' | 'succeeded' | 'warning' | 'failed'
  progressPct?: number
  startedAt: string
  finishedAt?: string
  durationMs?: number
  summaryMessage: string
  error?: string
  stages: SkillInstallStage[]
  installedCount: number
  skippedCount: number
}

export type SkillWorkflowStage = 'DEFINE' | 'PLAN' | 'BUILD' | 'VERIFY' | 'REVIEW' | 'SHIP'

export interface ComposedSkillNode {
  skillId: string
  name: string
  stage: SkillWorkflowStage
  role: 'primary' | 'supporting' | 'verifier'
  source: 'project-skill' | 'local-installed' | 'policy-required' | 'market-suggested'
  installed: boolean
  platformId?: string
  skillMdPath?: string
  score: number
  lexicalScore: number
  domainScore: number
  outcomeBoost: number
  dependsOn: string[]
  inputs: string[]
  outputs: string[]
  evidenceRequired: string[]
  fallback: string
  rationale: string
}

export interface ComposedSkillEdge {
  from: string
  to: string
  reason: string
}

export interface ComposedSkillWorkflow {
  id: string
  task: string
  level: 'S' | 'M' | 'L' | 'CRITICAL'
  generatedAt: string
  detectedDomains: Array<{ domain: string; score: number }>
  stages: Array<{ stage: SkillWorkflowStage; nodeIds: string[] }>
  nodes: ComposedSkillNode[]
  edges: ComposedSkillEdge[]
  missingRecommended: string[]
  contextBudgetTokens: number
  totalCandidatesScanned: number
  promptBundle: string
  workflowMarkdown: string
  fallbackPolicy: string
}

export interface SkillOutcomeRecord {
  id: string
  timestamp: string
  taskId?: string
  compositionId?: string
  domain: string
  skillIds: string[]
  success: boolean
  gatePassed: boolean
  durationMs?: number
  tokenCost?: number
  notes?: string
}

export interface SkillOutcomeStats {
  skillId: string
  runs: number
  successes: number
  gatePasses: number
  winRate: number
  bayesianScore: number
  outcomeBoost: number
}

export interface SkillSynergyStats {
  pairKey: string
  skills: [string, string]
  runs: number
  successes: number
  winRate: number
}

export interface SkillHubSummarySnapshot {
  generatedAt: string
  totalSkills: number
  uniqueSlugs: number
  enabledCount: number
  disabledCount: number
  overloadedRootCount: number
  duplicateCount: number
  conflictCount: number
  roots: SkillRootInventory[]
  skills: UnifiedInstalledSkill[]
  skillsTruncated?: boolean
  duplicates: SkillHubDuplicateGroup[]
  marketSources: SkillMarketSourceEntry[]
  outcomeTopSkills: SkillOutcomeStats[]
  trashCount?: number
  trackedSkillCount?: number
  updatePolicy?: SkillUpdatePolicy
}

export interface SkillHubQueryResult {
  items: UnifiedInstalledSkill[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export type SkillUpdateCheckIntervalHours = 6 | 24 | 168

export interface SkillUpdatePolicy {
  autoCheck: boolean
  checkIntervalHours: SkillUpdateCheckIntervalHours
  lastCheckedAt?: string
}

export interface SkillLedgerEntry {
  slug: string
  sourceId: string
  sourceKind: SkillMarketSourceKind
  repoOrUrl: string
  skillMdUrl?: string
  installedVersion?: string
  installedSha256: string
  installedAt: string
  platforms: string[]
}

export interface SkillLedgerDocument {
  version: 1
  entries: Record<string, SkillLedgerEntry>
  updatePolicy: SkillUpdatePolicy
}

export type SkillUpdateStatus = 'up-to-date' | 'update-available' | 'modified-locally'

export interface SkillUpdateCheckItem {
  slug: string
  status: SkillUpdateStatus
  sourceId: string
  sourceKind: SkillMarketSourceKind
  repoOrUrl: string
  skillMdUrl?: string
  installedVersion?: string
  latestVersion?: string
  installedSha256: string
  localSha256?: string
  remoteSha256?: string
  platforms: string[]
  localModifiedPlatforms: string[]
  marketItem?: SkillMarketItem
  reason: string
}

export interface SkillUpdateCheckResult {
  ok: boolean
  checkedAt: string
  totalTracked: number
  upToDateCount: number
  updateAvailableCount: number
  modifiedLocallyCount: number
  items: SkillUpdateCheckItem[]
  policy: SkillUpdatePolicy
}

export interface SkillBatchUpdateItemResult {
  slug: string
  status: 'updated' | 'skipped-up-to-date' | 'skipped-modified-locally' | 'blocked' | 'not-found' | 'error'
  installedTargets: Array<{ platformId: string; rootDir: string; skillMdPath: string; sha256: string }>
  skippedTargets: Array<{ platformId: string; reason: string }>
  findings?: SkillMarketAuditFinding[]
  error?: string
}

export interface SkillBatchUpdateResult {
  ok: boolean
  checkedAt: string
  updatedCount: number
  skippedCount: number
  blockedCount: number
  errorCount: number
  results: SkillBatchUpdateItemResult[]
}

export interface SkillTrashItem {
  trashName: string
  slug: string
  trashPath: string
  removedAt: string
  fileCount: number
  hasSkillMd: boolean
  sha256?: string
  description?: string
}

export interface SkillTrashRestoreResult {
  ok: boolean
  trashName: string
  slug: string
  targetPlatformId: string
  restoredDir: string
  skillMdPath: string
  fileCount: number
  error?: string
}

export interface SkillDedupeActionItem {
  slug: string
  keepPlatformId: string
  keepPlatformLabel: string
  keepRootDir: string
  removePlatformId: string
  removePlatformLabel: string
  removeRootDir: string
  removeSkillDir: string
  hasContentDrift: boolean
  action: 'trash' | 'skip-conflict' | 'skip-readonly' | 'skip-symlink'
  reason: string
  trashPath?: string
}

export interface SkillDedupeResult {
  ok: boolean
  dryRun: boolean
  totalDuplicateGroups: number
  plannedRemovals: number
  removedCount: number
  skippedConflictCount: number
  skippedOtherCount: number
  actions: SkillDedupeActionItem[]
  overloadedRootsBefore: number
  overloadedRootsAfter: number
}

export interface SkillUninstallPreviewResult {
  ok: boolean
  dryRun: boolean
  skillDir: string
  trashPath: string
  fileCount: number
  preservedNotice: string
  removed?: boolean
  permanent?: boolean
  error?: string
}

export interface SkillSyncResult {
  ok: boolean
  slug: string
  sourceSkillDir: string
  synced: Array<{ platformId: string; rootDir: string; targetDir: string; sha256: string }>
  skipped: Array<{ platformId: string; reason: string }>
}

export interface SkillSaveResult {
  ok: boolean
  skillMdPath: string
  sha256: string
  lineCount: number
  frontmatterValid: boolean
  errors: string[]
}

export interface SkillPlaybookDraft {
  title: string
  summary: string
  domain: 'explorer'
  subTab: 'skills'
  steps: string[]
  promptTemplate: string
}
