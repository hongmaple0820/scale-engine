// SCALE Engine — Shared Types for Unified Studio #security Center (Phase S4)
// 纯类型定义（零 Node 依赖），供后端 SecurityFacade/routes 与前端 Preact SecurityCenterView 共享。

export type SecurityCenterPolicyTier = 'standard' | 'strict' | 'air-gapped'
export type SecurityCenterCheckStatus = 'ok' | 'warn' | 'error'
export type SecurityCenterHealTier = 'L1' | 'L2' | 'L3'
export type SecurityCenterAssetKind = 'skill' | 'mcp' | 'cli'
export type SecurityCenterAssetStatus = 'verified' | 'review' | 'drifted' | 'quarantined'
export type SecurityCenterRiskLevel = 'P0' | 'P1' | 'P2' | 'P3'
export type SecurityCenterSubTab = 'assets' | 'privacy' | 'audit'

export interface SecurityCenterPolicyView {
  version: 1
  tier: SecurityCenterPolicyTier
  antiTelemetry: boolean
  autoHealL1: boolean
  quarantineRetentionDays: number
  updatedAt: string
}

export interface SecurityCenterVaultView {
  platform: string
  activeBackend: 'os-dpapi' | 'os-keychain' | 'os-libsecret' | 'machine-salt'
  osKeychainAvailable: boolean
  degraded: boolean
  degradedReason?: string
  schemaVersion: 1 | 2
  entryCount: number
  v2EntryCount: number
  legacyV1EntryCount: number
}

export interface SecurityCenterCheckView {
  id: string
  title: string
  tier: SecurityCenterHealTier
  status: SecurityCenterCheckStatus
  summary: string
  autoHealable: boolean
  details?: string[]
  recommendation?: string
}

export interface SecurityAssetRow {
  id: string
  kind: SecurityCenterAssetKind
  name: string
  sourceLabel: string
  trustLabel: string
  riskLevel: SecurityCenterRiskLevel
  status: SecurityCenterAssetStatus
  statusLabel: string
  summary: string
  detailLines: string[]
  quarantineId?: string
  merkleHash?: string
  updatedAt?: string
}

export interface SecurityQuarantineItemView {
  quarantineId: string
  kind: SecurityCenterAssetKind
  assetId: string
  quarantinedAt: string
  reason: string
  verdict: string
  trustScore: number
  riskLevel: SecurityCenterRiskLevel
  filesCount: number
  merkleHash: string
  originalPath?: string
  findings: Array<{
    ruleId: string
    severity: string
    file: string
    line: number
    title: string
    detail: string
    recommendation: string
  }>
}

export interface SecurityAuditEventView {
  seq: number
  timestamp: string
  action: string
  actor: string
  outcome: 'ok' | 'warn' | 'blocked' | 'error'
  detail: string
  entryHash: string
}

export interface SecurityAuditChainView {
  intact: boolean
  count: number
  brokenAtSeq?: number
  reason?: string
}

export interface SecurityCenterSnapshot {
  generatedAt: string
  projectDir: string | null
  score: number
  status: SecurityCenterCheckStatus
  summary: string
  policy: SecurityCenterPolicyView
  vault: SecurityCenterVaultView
  autoHealableCount: number
  blockingCount: number
  checks: SecurityCenterCheckView[]
  assetCounts: {
    total: number
    skills: number
    mcp: number
    cli: number
    quarantined: number
    risky: number
  }
  assets: SecurityAssetRow[]
  quarantine: SecurityQuarantineItemView[]
  confidentialIgnoreText: string
  confidentialIgnorePath: string
  auditChain: SecurityAuditChainView
  recentAudits: SecurityAuditEventView[]
  recentBlockedCount7d: number
}

export interface SecurityDlpPreviewResult {
  allowed: boolean
  action: 'allow' | 'redact' | 'block'
  sanitizedText: string
  counts: {
    secrets: number
    pii: number
    confidential: number
  }
  matches: Array<{
    id: string
    tier: string
    category: string
    ruleId: string
    severity: string
    line: number
    placeholder: string
    preview: string
    reason: string
  }>
  summary: string
}

export interface SecurityHealPreviewView {
  beforeScore: number
  estimatedAfterScore: number
  policyTier: SecurityCenterPolicyTier
  planItems: Array<{
    id: string
    title: string
    tier: SecurityCenterHealTier
    status: SecurityCenterCheckStatus
    summary: string
    effectSummary: string
    backupRequired: boolean
  }>
  l3EmergencyItems: SecurityCenterCheckView[]
}

export interface SecurityHealApplyView {
  ok: boolean
  beforeScore: number
  afterScore: number
  healedChecks: string[]
  migratedVaultEntries: number
  migratedMcpSecrets: number
  quarantinedCount: number
  backupPaths: string[]
  incidentId?: string
  summary: string
}

export interface SecurityExportReportResult {
  format: 'json' | 'md'
  filename: string
  generatedAt: string
  content: string
}
