// SCALE Engine — Three-Tier Security Self-Heal Engine & Audit Ledger (Phase S3)
// 统一安全态体检、不可篡改链式脱敏审计日志与 L1 / L2 / L3 分级安全自愈：
//   - L1 静默自愈：补齐安全策略与机密边界配置、收紧 vault 文件权限、清理过期检疫区、修复 .git/info/exclude 托管段
//   - L2 一键自愈：迁移历史 Vault v1 条目至 v2+AAD、将 MCP JSON 中的明文密钥自动备份并迁入 CredentialVault (vault:<key>)、重编缺失的 Shield Hook
//   - L3 应急熔断：将已确认投毒/木马的外部 Skill 目录物理移入检疫区、生成脱敏取证事件报告并列出需立即轮换的凭据清单

import { createHash, randomUUID } from 'node:crypto'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  inspectVaultProtectionStatus,
  migrateLegacyVaultEntries,
  setVaultSecret,
  type VaultKeyProtectionTier,
  type VaultOptions,
  type VaultProtectionStatus,
} from './CredentialVault.js'
import {
  DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS,
  inspectAndSanitizeText,
  type SecurityPolicyTier,
} from './DataGuard.js'
import {
  listQuarantineRecords,
  pruneExpiredQuarantine,
  quarantineDirectory,
  type QuarantineRecord,
} from './QuarantineManager.js'
import { scanSkillDirectory } from './SupplyChainScanner.js'
import { detectGitStatus, ensureLocalGitExclude, LOCAL_EXCLUDE_BEGIN, resolveLocalGitExcludePath } from '../setup/GitGuardian.js'
import { activateShield } from '../shield/ShieldActivation.js'
import { verifyProjectSecurity, type SecurityVerifyFinding, type SecurityVerifyReport } from '../shield/SecurityVerifier.js'
import { discoverHostMcpServers, type DiscoveredHostMcpServer } from '../workflow/McpGovernance.js'

/** 安全策略持久化契约（.scale/security.policy.json） */
export interface SecurityPolicyConfig {
  version: 1
  tier: SecurityPolicyTier
  antiTelemetry: boolean
  autoHealL1: boolean
  quarantineRetentionDays: number
  updatedAt: string
}

/** 安全自愈分级 */
export type SecuritySelfHealTier = 'L1' | 'L2' | 'L3'

/** 单项安全体检状态 */
export type SecurityCheckStatus = 'ok' | 'warn' | 'error'

/** 单项安全体检与自愈元数据 */
export interface SecuritySelfHealCheckItem {
  id: string
  title: string
  tier: SecuritySelfHealTier
  status: SecurityCheckStatus
  summary: string
  autoHealable: boolean
  details?: string[]
  recommendation?: string
}

/** 统一安全态势体检报告 */
export interface SecurityPostureReport {
  checkedAt: string
  projectDir?: string
  homeDir: string
  policy: SecurityPolicyConfig
  score: number
  status: SecurityCheckStatus
  autoHealableCount: number
  blockingCount: number
  autoHealedL1?: string[]
  vaultStatus: VaultProtectionStatus
  quarantineCount: number
  discoveredMcpCount: number
  securityVerify?: SecurityVerifyReport
  checks: SecuritySelfHealCheckItem[]
  summary: string
}

/** 零写入安全自愈计划预览 */
export interface SecuritySelfHealPlanItem {
  id: string
  title: string
  tier: SecuritySelfHealTier
  status: SecurityCheckStatus
  summary: string
  effectSummary: string
  backupRequired: boolean
}

export interface SecuritySelfHealPlanPreview {
  beforeScore: number
  estimatedAfterScore: number
  policyTier: SecurityPolicyTier
  currentChecks: SecuritySelfHealCheckItem[]
  planItems: SecuritySelfHealPlanItem[]
  l3EmergencyItems: SecuritySelfHealCheckItem[]
}

/** L3 应急熔断脱敏取证报告 */
export interface SecurityIncidentReport {
  incidentId: string
  createdAt: string
  projectDir: string
  summary: string
  quarantinedSkills: Array<{
    skillId: string
    originalPath: string
    quarantineId: string
    findingsCount: number
  }>
  rotationChecklist: Array<{
    source: string
    envKey: string
    recommendation: string
  }>
  affectedHosts: string[]
  evidenceFilePath: string
}

/** 安全自愈执行结果 */
export interface SecuritySelfHealResult {
  ok: boolean
  beforeScore: number
  afterScore: number
  healedChecks: string[]
  migratedVaultEntries: number
  migratedMcpSecrets: number
  quarantinedAssets: QuarantineRecord[]
  backupPaths: string[]
  incidentReport?: SecurityIncidentReport
  remainingIssues: SecuritySelfHealCheckItem[]
  report: SecurityPostureReport
}

/** 链式不可篡改脱敏安全审计日志条目 */
export interface SecurityAuditEvent {
  seq: number
  timestamp: string
  action:
    | 'policy-update'
    | 'l1-auto-heal'
    | 'l2-self-heal'
    | 'l3-emergency-response'
    | 'secret-migrated'
    | 'asset-quarantined'
    | 'posture-check'
  actor: 'system' | 'user' | 'cli' | 'lifecycle'
  outcome: 'ok' | 'warn' | 'blocked' | 'error'
  detail: string
  prevHash: string
  entryHash: string
}

export interface SecuritySelfHealOptions {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  vaultOptions?: VaultOptions
  checkIds?: readonly string[]
  /** 是否在体检阶段先执行静默 L1 自愈 */
  autoHealL1?: boolean
  /** 执行自愈时是否允许 L3 应急隔离已确认投毒的 Skill（默认 false，需显式开启） */
  allowL3Quarantine?: boolean
  /** 是否包含多宿主只读 MCP 盘点（默认 true） */
  includeHostMcp?: boolean
  /** 测试注入当前时间戳 */
  nowMs?: number
}

const SECURITY_POLICY_FILE = 'security.policy.json'
const CONFIDENTIAL_IGNORE_FILE = 'confidential.ignore'
const AUDIT_LOG_REL = join('security', 'audit.jsonl')
const INCIDENTS_DIR_REL = join('security', 'incidents')
const GENESIS_HASH = '0'.repeat(64)

function resolveScaleRoot(projectDir?: string | null, scaleDir = '.scale', homeDir: string = homedir()): string {
  if (projectDir && projectDir.trim()) {
    return isAbsolute(scaleDir) ? scaleDir : join(resolve(projectDir), scaleDir)
  }
  return join(resolve(homeDir), '.scale')
}

function atomicWriteText(filePath: string, content: string, mode = 0o600): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`
  writeFileSync(tmpPath, content, { encoding: 'utf-8', mode })
  renameSync(tmpPath, filePath)
}

/** 构造默认安全策略（默认标准守护 Standard，开启全栈反遥测与 L1 静默自愈） */
export function defaultSecurityPolicy(tier: SecurityPolicyTier = 'standard'): SecurityPolicyConfig {
  return {
    version: 1,
    tier,
    antiTelemetry: true,
    autoHealL1: true,
    quarantineRetentionDays: 30,
    updatedAt: new Date().toISOString(),
  }
}

/** 读取安全策略配置（缺失或损坏时安全回退默认标准策略） */
export function readSecurityPolicy(
  projectDir?: string | null,
  options: { scaleDir?: string; homeDir?: string } = {},
): SecurityPolicyConfig {
  const root = resolveScaleRoot(projectDir, options.scaleDir, options.homeDir)
  const filePath = join(root, SECURITY_POLICY_FILE)
  if (!existsSync(filePath)) return defaultSecurityPolicy()
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')) as Partial<SecurityPolicyConfig>
    const tier: SecurityPolicyTier =
      raw.tier === 'strict' || raw.tier === 'air-gapped' ? raw.tier : 'standard'
    return {
      version: 1,
      tier,
      antiTelemetry: raw.antiTelemetry !== false,
      autoHealL1: raw.autoHealL1 !== false,
      quarantineRetentionDays:
        typeof raw.quarantineRetentionDays === 'number' && raw.quarantineRetentionDays >= 1
          ? Math.min(365, Math.floor(raw.quarantineRetentionDays))
          : 30,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
    }
  } catch {
    return defaultSecurityPolicy()
  }
}

/** 写入或更新安全策略配置（原子落盘并记录链式审计事件） */
export function writeSecurityPolicy(
  projectDir: string | null | undefined,
  patch: Partial<Omit<SecurityPolicyConfig, 'version' | 'updatedAt'>>,
  options: { scaleDir?: string; homeDir?: string; actor?: SecurityAuditEvent['actor'] } = {},
): { path: string; policy: SecurityPolicyConfig } {
  const current = readSecurityPolicy(projectDir, options)
  const next: SecurityPolicyConfig = {
    version: 1,
    tier: patch.tier ?? current.tier,
    antiTelemetry: patch.antiTelemetry ?? current.antiTelemetry,
    autoHealL1: patch.autoHealL1 ?? current.autoHealL1,
    quarantineRetentionDays: patch.quarantineRetentionDays ?? current.quarantineRetentionDays,
    updatedAt: new Date().toISOString(),
  }
  const root = resolveScaleRoot(projectDir, options.scaleDir, options.homeDir)
  const filePath = join(root, SECURITY_POLICY_FILE)
  atomicWriteText(filePath, `${JSON.stringify(next, null, 2)}\n`, 0o644)
  appendSecurityAuditEvent(
    {
      action: 'policy-update',
      actor: options.actor ?? 'user',
      outcome: 'ok',
      detail: `tier=${next.tier}, antiTelemetry=${next.antiTelemetry}, autoHealL1=${next.autoHealL1}`,
    },
    { projectDir, scaleDir: options.scaleDir, homeDir: options.homeDir },
  )
  return { path: filePath, policy: next }
}

/** 写入一条经 DataGuard 脱敏且带 SHA-256 链式防篡改哈希的安全审计事件 */
export function appendSecurityAuditEvent(
  input: {
    action: SecurityAuditEvent['action']
    actor: SecurityAuditEvent['actor']
    outcome: SecurityAuditEvent['outcome']
    detail: string
  },
  options: { projectDir?: string | null; scaleDir?: string; homeDir?: string } = {},
): SecurityAuditEvent {
  const root = resolveScaleRoot(options.projectDir, options.scaleDir, options.homeDir)
  const logPath = join(root, AUDIT_LOG_REL)
  mkdirSync(dirname(logPath), { recursive: true })

  const existing = readSecurityAuditEvents(options)
  const last = existing[existing.length - 1]
  const seq = last ? last.seq + 1 : 1
  const prevHash = last ? last.entryHash : GENESIS_HASH
  const timestamp = new Date().toISOString()

  // 严禁任何明文密钥或 PII 落入审计日志
  const sanitizedDetail = inspectAndSanitizeText(input.detail, {
    direction: 'storage-log',
  }).sanitizedText

  const payloadForHash = JSON.stringify({
    seq,
    timestamp,
    action: input.action,
    actor: input.actor,
    outcome: input.outcome,
    detail: sanitizedDetail,
    prevHash,
  })
  const entryHash = createHash('sha256').update(payloadForHash, 'utf8').digest('hex')

  const record: SecurityAuditEvent = {
    seq,
    timestamp,
    action: input.action,
    actor: input.actor,
    outcome: input.outcome,
    detail: sanitizedDetail,
    prevHash,
    entryHash,
  }

  const existingRaw = existsSync(logPath) ? readFileSync(logPath, 'utf-8') : ''
  const nextRaw = `${existingRaw}${existingRaw && !existingRaw.endsWith('\n') ? '\n' : ''}${JSON.stringify(record)}\n`
  atomicWriteText(logPath, nextRaw, 0o600)
  return record
}

/** 读取链式安全审计日志 */
export function readSecurityAuditEvents(
  options: { projectDir?: string | null; scaleDir?: string; homeDir?: string; limit?: number } = {},
): SecurityAuditEvent[] {
  const root = resolveScaleRoot(options.projectDir, options.scaleDir, options.homeDir)
  const logPath = join(root, AUDIT_LOG_REL)
  if (!existsSync(logPath)) return []
  try {
    const lines = readFileSync(logPath, 'utf-8')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(Boolean)
    const parsed: SecurityAuditEvent[] = []
    for (const line of lines) {
      try {
        const item = JSON.parse(line) as SecurityAuditEvent
        if (item && typeof item.seq === 'number' && typeof item.entryHash === 'string') {
          parsed.push(item)
        }
      } catch {
        // 跳过损坏行（会在 verifySecurityAuditChain 中被检出）
      }
    }
    if (options.limit && options.limit > 0 && parsed.length > options.limit) {
      return parsed.slice(parsed.length - options.limit)
    }
    return parsed
  } catch {
    return []
  }
}

/** 校验安全审计日志哈希链是否完整未被篡改 */
export function verifySecurityAuditChain(
  options: { projectDir?: string | null; scaleDir?: string; homeDir?: string } = {},
): { intact: boolean; count: number; brokenAtSeq?: number; reason?: string } {
  const events = readSecurityAuditEvents(options)
  let expectedPrev = GENESIS_HASH
  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i]!
    if (ev.seq !== i + 1 || ev.prevHash !== expectedPrev) {
      return {
        intact: false,
        count: events.length,
        brokenAtSeq: ev.seq,
        reason: `审计链在第 ${ev.seq} 条发生序号或前置哈希断裂`,
      }
    }
    const recomputed = createHash('sha256')
      .update(
        JSON.stringify({
          seq: ev.seq,
          timestamp: ev.timestamp,
          action: ev.action,
          actor: ev.actor,
          outcome: ev.outcome,
          detail: ev.detail,
          prevHash: ev.prevHash,
        }),
        'utf8',
      )
      .digest('hex')
    if (recomputed !== ev.entryHash) {
      return {
        intact: false,
        count: events.length,
        brokenAtSeq: ev.seq,
        reason: `审计日志第 ${ev.seq} 条内容哈希校验失败（疑似被篡改）`,
      }
    }
    expectedPrev = ev.entryHash
  }
  return { intact: true, count: events.length }
}

/**
 * L1 静默安全自愈（零破坏性、幂等，可在启动 / 更新 / 安装时安全自动运行）：
 * - 补齐默认安全策略与 `.scale/confidential.ignore` 机密边界模板
 * - 收紧 `~/.scale/vault.enc.json` 与 `.vault.salt` 的 POSIX 0600 权限
 * - 清理过期隔离检疫记录
 * - 为拥有独立 Git 仓库的项目补齐 `.git/info/exclude` 零污染托管段
 */
export function runSecurityL1AutoHeal(options: SecuritySelfHealOptions = {}): string[] {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir ? resolve(options.projectDir) : undefined
  const scaleRoot = resolveScaleRoot(projectDir, options.scaleDir, homeDir)
  const policy = readSecurityPolicy(projectDir, { scaleDir: options.scaleDir, homeDir })
  const healed: string[] = []

  // 1. 补齐安全策略与机密源码边界模板（仅在已有工作区或全局 .scale 目录存在时落盘）
  const policyPath = join(scaleRoot, SECURITY_POLICY_FILE)
  const confIgnorePath = join(scaleRoot, CONFIDENTIAL_IGNORE_FILE)
  let touchedPolicy = false
  if (!existsSync(policyPath)) {
    atomicWriteText(policyPath, `${JSON.stringify(defaultSecurityPolicy(policy.tier), null, 2)}\n`, 0o644)
    touchedPolicy = true
  }
  if (!existsSync(confIgnorePath)) {
    const template = [
      '# SCALE Engine — Tier 3 Confidential Source Boundary (.scale/confidential.ignore)',
      '# 命中以下规则的文件禁止发送至外部 MCP 或非本地模型（支持 ! 取反规则）',
      ...DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS,
      '',
    ].join('\n')
    atomicWriteText(confIgnorePath, template, 0o644)
    touchedPolicy = true
  }
  if (touchedPolicy) {
    healed.push('security-policy-and-anti-telemetry')
  }

  // 2. 收紧 Vault 权限与清理过期检疫区
  let touchedHygiene = false
  if (process.platform !== 'win32') {
    for (const rel of ['vault.enc.json', '.vault.salt', '.vault.key.dpapi']) {
      const f = join(homeDir, '.scale', rel)
      if (!existsSync(f)) continue
      try {
        const mode = statSync(f).mode & 0o777
        if ((mode & 0o077) !== 0) {
          chmodSync(f, 0o600)
          touchedHygiene = true
        }
      } catch {
        // 忽略受限文件系统权限调整失败
      }
    }
  }
  const pruned = pruneExpiredQuarantine(policy.quarantineRetentionDays, {
    homeDir,
    nowMs: options.nowMs,
  })
  if (pruned > 0) touchedHygiene = true
  if (touchedHygiene) {
    healed.push('quarantine-hygiene')
  }

  // 3. 修复项目 .git/info/exclude 托管段（绝不触碰共享 .gitignore）
  if (projectDir && existsSync(projectDir) && typeof detectGitStatus === 'function' && typeof ensureLocalGitExclude === 'function') {
    try {
      const gitStatus = detectGitStatus(projectDir)
      if (gitStatus.ownsRepository && gitStatus.status !== 'broken') {
        const res = ensureLocalGitExclude(projectDir)
        if (res.ok && res.updated) {
          healed.push('git-local-exclude-hygiene')
        }
      }
    } catch {
      // 非 Git 目录或不可写时静默跳过
    }
  }

  if (healed.length > 0) {
    appendSecurityAuditEvent(
      {
        action: 'l1-auto-heal',
        actor: 'system',
        outcome: 'ok',
        detail: `healed=${healed.join(',')}`,
      },
      { projectDir, scaleDir: options.scaleDir, homeDir },
    )
  }

  return healed
}

/**
 * 综合诊断当前工作区与本机的安全态势（6 大维度，L1/L2/L3 分级），返回 0-100 安全健康分。
 */
export function diagnoseSecurityPosture(options: SecuritySelfHealOptions = {}): SecurityPostureReport {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir ? resolve(options.projectDir) : undefined
  const scaleRoot = resolveScaleRoot(projectDir, options.scaleDir, homeDir)

  const autoHealedL1 = options.autoHealL1 ? runSecurityL1AutoHeal(options) : undefined
  const policy = readSecurityPolicy(projectDir, { scaleDir: options.scaleDir, homeDir })
  const vaultStatus = inspectVaultProtectionStatus({
    homeDir,
    ...(options.vaultOptions ?? {}),
  })
  const quarantineRecords = listQuarantineRecords({ homeDir })
  const discoveredMcps = options.includeHostMcp === false
    ? []
    : discoverHostMcpServers({ homeDir, projectDir })
  const securityVerify = projectDir && existsSync(projectDir)
    ? verifyProjectSecurity(projectDir, { requireShieldHooks: policy.tier !== 'standard' })
    : undefined

  const checks: SecuritySelfHealCheckItem[] = [
    checkSecurityPolicyIntegrity(scaleRoot, policy),
    checkQuarantineAndVaultPerms(homeDir, quarantineRecords, policy, options.nowMs),
    checkGitLocalExcludeIntegrity(projectDir),
    checkVaultUpgradePosture(vaultStatus),
    checkMcpPlaintextSecrets(discoveredMcps),
    checkSkillsAndShieldPosture(securityVerify, policy),
  ]

  const penalty = checks.reduce((sum, item) => sum + scorePenalty(item), 0)
  const score = Math.max(0, 100 - penalty)
  const blockingCount = checks.filter(c => c.status === 'error').length
  const status: SecurityCheckStatus = blockingCount > 0
    ? 'error'
    : checks.some(c => c.status === 'warn')
      ? 'warn'
      : 'ok'
  const autoHealableCount = checks.filter(c => c.status !== 'ok' && c.autoHealable).length

  const summary = status === 'ok'
    ? `安全守护状态良好（${score}/100 · 档位 ${policy.tier} · Vault ${vaultStatus.activeBackend}）`
    : status === 'warn'
      ? `发现 ${checks.filter(c => c.status !== 'ok').length} 项安全优化项（${score}/100 · ${autoHealableCount} 项可一键自愈）`
      : `发现 ${blockingCount} 项高危安全阻断（${score}/100 · 建议立即执行安全自愈或隔离处置）`

  return {
    checkedAt: new Date().toISOString(),
    ...(projectDir ? { projectDir } : {}),
    homeDir,
    policy,
    score,
    status,
    autoHealableCount,
    blockingCount,
    ...(autoHealedL1?.length ? { autoHealedL1 } : {}),
    vaultStatus,
    quarantineCount: quarantineRecords.length,
    discoveredMcpCount: discoveredMcps.length,
    ...(securityVerify ? { securityVerify } : {}),
    checks,
    summary,
  }
}

/** 零写入预览安全自愈计划（展示 L1/L2 可自动修复项与 L3 应急/人工确认项） */
export function previewSecuritySelfHealPlan(
  options: SecuritySelfHealOptions = {},
): SecuritySelfHealPlanPreview {
  const report = diagnoseSecurityPosture({ ...options, autoHealL1: false })
  const filterSet = options.checkIds?.length ? new Set(options.checkIds) : null
  const planItems: SecuritySelfHealPlanItem[] = []
  let recoveredPenalty = 0

  for (const item of report.checks) {
    if (item.status === 'ok' || !item.autoHealable) continue
    if (filterSet && !filterSet.has(item.id)) continue

    const meta = describePlanEffect(item)
    recoveredPenalty += scorePenalty(item)
    planItems.push({
      id: item.id,
      title: item.title,
      tier: item.tier,
      status: item.status,
      summary: item.summary,
      effectSummary: meta.effectSummary,
      backupRequired: meta.backupRequired,
    })
  }

  return {
    beforeScore: report.score,
    estimatedAfterScore: Math.min(100, report.score + recoveredPenalty),
    policyTier: report.policy.tier,
    currentChecks: report.checks,
    planItems,
    l3EmergencyItems: report.checks.filter(c => c.tier === 'L3' && c.status !== 'ok'),
  }
}

/**
 * 执行 L1 + L2 一键安全自愈（带备份快照），并可选联动 L3 应急熔断隔离投毒 Skill。
 */
export function runSecuritySelfHeal(options: SecuritySelfHealOptions = {}): SecuritySelfHealResult {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir ? resolve(options.projectDir) : undefined
  const filterSet = options.checkIds?.length ? new Set(options.checkIds) : null

  const before = diagnoseSecurityPosture({ ...options, autoHealL1: false })
  const healedChecks: string[] = []
  const backupPaths: string[] = []
  const quarantinedAssets: QuarantineRecord[] = []
  let migratedVaultEntries = 0
  let migratedMcpSecrets = 0
  let incidentReport: SecurityIncidentReport | undefined

  const shouldRun = (id: string): boolean => !filterSet || filterSet.has(id)

  // L1 静默项
  if (
    shouldRun('security-policy-and-anti-telemetry')
    || shouldRun('quarantine-hygiene')
    || shouldRun('git-local-exclude-hygiene')
  ) {
    const l1Healed = runSecurityL1AutoHeal(options)
    for (const id of l1Healed) {
      if (shouldRun(id)) healedChecks.push(id)
    }
  }

  // L2: 迁移历史 Vault v1 条目至 v2 + AAD
  const vaultCheck = before.checks.find(c => c.id === 'vault-protection-upgrade')
  if (vaultCheck && vaultCheck.status !== 'ok' && vaultCheck.autoHealable && shouldRun('vault-protection-upgrade')) {
    const mig = migrateLegacyVaultEntries({
      homeDir,
      ...(options.vaultOptions ?? {}),
    })
    migratedVaultEntries = mig.migrated
    if (mig.migrated > 0 && mig.failed.length === 0) {
      healedChecks.push('vault-protection-upgrade')
    }
  }

  // L2: 将 JSON MCP 配置中的明文密钥自动备份并迁入 CredentialVault (`vault:<key>`)
  const mcpCheck = before.checks.find(c => c.id === 'mcp-plaintext-secret-migration')
  if (mcpCheck && mcpCheck.status !== 'ok' && shouldRun('mcp-plaintext-secret-migration')) {
    const discovered = options.includeHostMcp === false
      ? []
      : discoverHostMcpServers({ homeDir, projectDir })
    const migRes = migratePlaintextMcpSecretsToVault(discovered, {
      homeDir,
      vaultOptions: options.vaultOptions,
    })
    migratedMcpSecrets = migRes.migratedCount
    backupPaths.push(...migRes.backupPaths)
    if (migRes.migratedCount > 0) {
      healedChecks.push('mcp-plaintext-secret-migration')
      appendSecurityAuditEvent(
        {
          action: 'secret-migrated',
          actor: 'user',
          outcome: 'ok',
          detail: `migratedMcpSecrets=${migRes.migratedCount}, backups=${migRes.backupPaths.length}`,
        },
        { projectDir, scaleDir: options.scaleDir, homeDir },
      )
    }
  }

  // L2: 缺失或未编译的 Shield 钩子自动编译恢复
  const shieldAndSkillsCheck = before.checks.find(c => c.id === 'poisoned-skills-and-shield-posture')
  if (projectDir && shieldAndSkillsCheck && shieldAndSkillsCheck.status !== 'ok' && shouldRun('poisoned-skills-and-shield-posture')) {
    const shieldFindings = (before.securityVerify?.findings ?? []).filter(f => f.category === 'shield-posture')
    if (shieldFindings.length > 0) {
      const act = activateShield(projectDir, { scaleDir: options.scaleDir ?? '.scale' })
      if (act.ok) {
        healedChecks.push('shield-hooks-recompiled')
      }
    }

    // L3 应急熔断（仅当显式开启 allowL3Quarantine 时物理隔离投毒 Skill）
    if (options.allowL3Quarantine) {
      const poisonedFindings = (before.securityVerify?.findings ?? []).filter(
        f => f.category === 'skills-scan' && f.severity === 'block',
      )
      if (poisonedFindings.length > 0) {
        const emergency = triggerSecurityEmergencyResponse({
          projectDir,
          scaleDir: options.scaleDir,
          homeDir,
          verifyReport: before.securityVerify,
          discoveredMcps: options.includeHostMcp === false
            ? []
            : discoverHostMcpServers({ homeDir, projectDir }),
        })
        incidentReport = emergency.incidentReport
        quarantinedAssets.push(...emergency.quarantinedRecords)
        if (emergency.quarantinedRecords.length > 0) {
          healedChecks.push('poisoned-skills-and-shield-posture')
        }
      }
    }
  }

  const after = diagnoseSecurityPosture({ ...options, autoHealL1: false })
  appendSecurityAuditEvent(
    {
      action: 'l2-self-heal',
      actor: 'user',
      outcome: after.blockingCount === 0 ? 'ok' : 'warn',
      detail: `score=${before.score}->${after.score}, healed=${healedChecks.join(',') || 'none'}, vaultMigrated=${migratedVaultEntries}, mcpSecretsMigrated=${migratedMcpSecrets}, quarantined=${quarantinedAssets.length}`,
    },
    { projectDir, scaleDir: options.scaleDir, homeDir },
  )

  return {
    ok: after.blockingCount === 0,
    beforeScore: before.score,
    afterScore: after.score,
    healedChecks,
    migratedVaultEntries,
    migratedMcpSecrets,
    quarantinedAssets,
    backupPaths,
    ...(incidentReport ? { incidentReport } : {}),
    remainingIssues: after.checks.filter(c => c.status !== 'ok'),
    report: after,
  }
}

/**
 * L3 应急熔断响应：
 * - 将项目中检出高危投毒/木马/外泄的外部 Skill 目录物理移出活动路径至 `~/.scale/quarantine/skill/`
 * - 生成脱敏取证事件报告（`.scale/security/incidents/<incidentId>.json`），列出受影响宿主与需轮换密钥清单
 * - 写入不可篡改链式安全审计日志
 */
export function triggerSecurityEmergencyResponse(input: {
  projectDir: string
  scaleDir?: string
  homeDir?: string
  verifyReport?: SecurityVerifyReport
  discoveredMcps?: readonly DiscoveredHostMcpServer[]
}): {
  incidentReport: SecurityIncidentReport
  quarantinedRecords: QuarantineRecord[]
} {
  const projectDir = resolve(input.projectDir)
  const homeDir = input.homeDir ?? homedir()
  const scaleRoot = resolveScaleRoot(projectDir, input.scaleDir, homeDir)
  const verifyReport = input.verifyReport ?? verifyProjectSecurity(projectDir)
  const discoveredMcps = input.discoveredMcps ?? discoverHostMcpServers({ homeDir, projectDir })

  const poisonedTargets = verifyReport.findings.filter(
    f => f.category === 'skills-scan' && f.severity === 'block',
  )

  // 从命中的相对文件路径推导其所属 Skill 目录
  const skillDirsToQuarantine = new Map<string, { skillId: string; dir: string; findings: SecurityVerifyFinding[] }>()
  for (const finding of poisonedTargets) {
    const resolvedSkill = resolveSkillDirFromTarget(projectDir, finding.target)
    if (!resolvedSkill) continue
    const existing = skillDirsToQuarantine.get(resolvedSkill.dir)
    if (existing) {
      existing.findings.push(finding)
    } else {
      skillDirsToQuarantine.set(resolvedSkill.dir, {
        skillId: resolvedSkill.skillId,
        dir: resolvedSkill.dir,
        findings: [finding],
      })
    }
  }

  const quarantinedRecords: QuarantineRecord[] = []
  const quarantinedSkills: SecurityIncidentReport['quarantinedSkills'] = []

  for (const entry of skillDirsToQuarantine.values()) {
    if (!existsSync(entry.dir)) continue
    const scReport = scanSkillDirectory(entry.dir)
    const qRec = quarantineDirectory({
      kind: 'skill',
      assetId: entry.skillId,
      sourceDir: entry.dir,
      report: scReport,
      reason: `L3 应急熔断：检测到高危投毒/木马规则 (${entry.findings.map(f => f.rule).join(', ')})`,
      removeSource: true,
      homeDir,
    })
    quarantinedRecords.push(qRec)
    quarantinedSkills.push({
      skillId: entry.skillId,
      originalPath: relative(projectDir, entry.dir).split(sep).join('/'),
      quarantineId: qRec.quarantineId,
      findingsCount: entry.findings.length,
    })
  }

  const rotationChecklist: SecurityIncidentReport['rotationChecklist'] = []
  const affectedHostSet = new Set<string>()

  for (const f of verifyReport.findings) {
    if (f.rule === 'MCP_HARDCODED_SECRET' || f.rule === 'NO_SECRET_LEAK' || f.rule === 'NO_CREDENTIAL_EXFIL') {
      rotationChecklist.push({
        source: f.target,
        envKey: f.target.split('.env.').pop() || f.rule,
        recommendation: '立即吊销并轮换可能暴露的凭据，改由 CredentialVault (vault:<key>) 管理',
      })
    }
  }
  for (const mcp of discoveredMcps) {
    if (!mcp.envAudit.ok) {
      affectedHostSet.add(mcp.hostId)
      for (const ef of mcp.envAudit.findings) {
        if (ef.category === 'plaintext-secret-value' || ef.category === 'sensitive-key') {
          rotationChecklist.push({
            source: `${mcp.hostId}:${mcp.serverId}`,
            envKey: ef.key,
            recommendation: ef.recommendation,
          })
        }
      }
    }
  }

  const incidentId = `incident-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 6)}`
  const evidenceFilePath = join(scaleRoot, INCIDENTS_DIR_REL, `${incidentId}.json`)

  const incidentReport: SecurityIncidentReport = {
    incidentId,
    createdAt: new Date().toISOString(),
    projectDir,
    summary: `L3 应急响应完成：已隔离 ${quarantinedSkills.length} 个高危 Skill，识别 ${rotationChecklist.length} 项建议轮换凭据`,
    quarantinedSkills,
    rotationChecklist,
    affectedHosts: [...affectedHostSet].sort(),
    evidenceFilePath,
  }

  const redactedEvidence = inspectAndSanitizeText(JSON.stringify(incidentReport, null, 2), {
    direction: 'storage-log',
  }).sanitizedText
  atomicWriteText(evidenceFilePath, `${redactedEvidence}\n`, 0o600)

  appendSecurityAuditEvent(
    {
      action: 'l3-emergency-response',
      actor: 'system',
      outcome: 'blocked',
      detail: `incidentId=${incidentId}, quarantinedSkills=${quarantinedSkills.length}, rotationItems=${rotationChecklist.length}`,
    },
    { projectDir, scaleDir: input.scaleDir, homeDir },
  )

  return { incidentReport, quarantinedRecords }
}

// ---------------------------------------------------------------------------
// Individual posture checks & helpers
// ---------------------------------------------------------------------------

function checkSecurityPolicyIntegrity(scaleRoot: string, policy: SecurityPolicyConfig): SecuritySelfHealCheckItem {
  const policyExists = existsSync(join(scaleRoot, SECURITY_POLICY_FILE))
  const ignoreExists = existsSync(join(scaleRoot, CONFIDENTIAL_IGNORE_FILE))

  if (policyExists && ignoreExists && policy.antiTelemetry) {
    return {
      id: 'security-policy-and-anti-telemetry',
      title: '安全档位策略与反遥测基线',
      tier: 'L1',
      status: 'ok',
      summary: `档位 ${policy.tier} · 全栈反遥测已开启 · 机密边界规则就绪`,
      autoHealable: true,
    }
  }

  const missing: string[] = []
  if (!policyExists) missing.push(SECURITY_POLICY_FILE)
  if (!ignoreExists) missing.push(CONFIDENTIAL_IGNORE_FILE)
  if (!policy.antiTelemetry) missing.push('antiTelemetry 已关闭')

  return {
    id: 'security-policy-and-anti-telemetry',
    title: '安全档位策略与反遥测基线',
    tier: 'L1',
    status: 'warn',
    summary: `尚未初始化安全基线文件：${missing.join('、')}`,
    autoHealable: true,
    details: missing,
    recommendation: '执行 scale security heal --apply 自动补齐默认安全策略与机密边界模板',
  }
}

function checkQuarantineAndVaultPerms(
  homeDir: string,
  records: readonly QuarantineRecord[],
  policy: SecurityPolicyConfig,
  nowMs: number = Date.now(),
): SecuritySelfHealCheckItem {
  const maxAgeMs = policy.quarantineRetentionDays * 24 * 60 * 60 * 1000
  const expiredCount = records.filter(r => {
    const ts = Date.parse(r.quarantinedAt)
    return Number.isFinite(ts) && nowMs - ts > maxAgeMs
  }).length

  const loosePermFiles: string[] = []
  if (process.platform !== 'win32') {
    for (const rel of ['vault.enc.json', '.vault.salt', '.vault.key.dpapi']) {
      const f = join(homeDir, '.scale', rel)
      if (!existsSync(f)) continue
      try {
        if ((statSync(f).mode & 0o077) !== 0) loosePermFiles.push(rel)
      } catch {
        // ignore
      }
    }
  }

  if (expiredCount === 0 && loosePermFiles.length === 0) {
    return {
      id: 'quarantine-hygiene',
      title: '隔离检疫区与凭据文件权限',
      tier: 'L1',
      status: 'ok',
      summary: `检疫区 ${records.length} 条记录（0 过期）· 凭据文件权限合规`,
      autoHealable: true,
    }
  }

  const details: string[] = []
  if (expiredCount > 0) details.push(`${expiredCount} 条隔离记录超过 ${policy.quarantineRetentionDays} 天可清理`)
  if (loosePermFiles.length > 0) details.push(`权限过宽的文件: ${loosePermFiles.join(', ')}`)

  return {
    id: 'quarantine-hygiene',
    title: '隔离检疫区与凭据文件权限',
    tier: 'L1',
    status: loosePermFiles.length > 0 ? 'error' : 'warn',
    summary: details.join('；'),
    autoHealable: true,
    details,
    recommendation: '执行 L1 安全自愈自动收紧文件权限并清理过期检疫记录',
  }
}

function checkGitLocalExcludeIntegrity(projectDir?: string): SecuritySelfHealCheckItem {
  if (!projectDir || !existsSync(projectDir) || typeof detectGitStatus !== 'function' || typeof resolveLocalGitExcludePath !== 'function') {
    return {
      id: 'git-local-exclude-hygiene',
      title: 'Git 私有排除段防污染（.git/info/exclude）',
      tier: 'L1',
      status: 'ok',
      summary: '未绑定项目工作区（跳过）',
      autoHealable: false,
    }
  }

  const git = detectGitStatus(projectDir)
  if (!git.ownsRepository || git.status === 'broken') {
    return {
      id: 'git-local-exclude-hygiene',
      title: 'Git 私有排除段防污染（.git/info/exclude）',
      tier: 'L1',
      status: 'ok',
      summary: '非独立 Git 仓库（跳过）',
      autoHealable: false,
    }
  }

  try {
    const excludePath = resolveLocalGitExcludePath(projectDir)
    const content = existsSync(excludePath) ? readFileSync(excludePath, 'utf-8') : ''
    if (content.includes(LOCAL_EXCLUDE_BEGIN)) {
      return {
        id: 'git-local-exclude-hygiene',
        title: 'Git 私有排除段防污染（.git/info/exclude）',
        tier: 'L1',
        status: 'ok',
        summary: '.git/info/exclude 已含 # SCALE:BEGIN 托管段，共享 .gitignore 零污染',
        autoHealable: true,
      }
    }
  } catch {
    // fallthrough to warn
  }

  return {
    id: 'git-local-exclude-hygiene',
    title: 'Git 私有排除段防污染（.git/info/exclude）',
    tier: 'L1',
    status: 'warn',
    summary: '.git/info/exclude 尚未写入 SCALE 托管忽略段，宿主派生目录可能产生 git status 噪音',
    autoHealable: true,
    recommendation: '执行 L1 自愈幂等补齐 .git/info/exclude（不修改团队共享 .gitignore）',
  }
}

function checkVaultUpgradePosture(vaultStatus: VaultProtectionStatus): SecuritySelfHealCheckItem {
  if (vaultStatus.legacyV1EntryCount > 0) {
    return {
      id: 'vault-protection-upgrade',
      title: 'CredentialVault v2 加密与主密钥保护',
      tier: 'L2',
      status: 'warn',
      summary: `检测到 ${vaultStatus.legacyV1EntryCount} 条历史 v1 凭据条目，可一键升级至 v2 (AAD 防挪用 + ${vaultStatus.activeBackend})`,
      autoHealable: true,
      details: [
        `当前主密钥后端: ${vaultStatus.activeBackend}`,
        ...(vaultStatus.degradedReason ? [vaultStatus.degradedReason] : []),
      ],
      recommendation: '执行 scale security heal --apply 一键平滑迁移至 Vault v2',
    }
  }

  return {
    id: 'vault-protection-upgrade',
    title: 'CredentialVault v2 加密与主密钥保护',
    tier: 'L2',
    status: 'ok',
    summary: vaultStatus.degraded
      ? `Vault v2 就绪（${vaultStatus.v2EntryCount} 条 · 诚实降级: ${vaultStatus.activeBackend}）`
      : `Vault v2 原生保护已激活（${vaultStatus.v2EntryCount} 条 · ${vaultStatus.activeBackend}）`,
    autoHealable: false,
    ...(vaultStatus.degradedReason ? { details: [vaultStatus.degradedReason] } : {}),
  }
}

function checkMcpPlaintextSecrets(discovered: readonly DiscoveredHostMcpServer[]): SecuritySelfHealCheckItem {
  const riskyServers = discovered.filter(s => !s.envAudit.ok)
  if (riskyServers.length === 0) {
    return {
      id: 'mcp-plaintext-secret-migration',
      title: '多宿主 MCP 环境变量零明文防护',
      tier: 'L2',
      status: 'ok',
      summary: `已盘点 ${discovered.length} 个 MCP 服务，0 处明文密钥或危险加载器暴露`,
      autoHealable: false,
    }
  }

  const hasCritical = riskyServers.some(s => s.riskLevel === 'critical')
  const details = riskyServers.slice(0, 8).map(
    s => `${s.hostId}:${s.serverId} (${s.envAudit.findings.map(f => f.key).join(', ')})`,
  )
  const canAutoMigrate = riskyServers.some(s =>
    s.configPath.toLowerCase().endsWith('.json')
    && s.envAudit.findings.some(f => f.category === 'plaintext-secret-value' || f.category === 'sensitive-key'),
  )

  return {
    id: 'mcp-plaintext-secret-migration',
    title: '多宿主 MCP 环境变量零明文防护',
    tier: 'L2',
    status: hasCritical ? 'error' : 'warn',
    summary: `${riskyServers.length} 个 MCP 服务配置存在明文凭据或危险加载器变量`,
    autoHealable: canAutoMigrate,
    details,
    recommendation: '执行 scale security heal --apply 自动备份并迁入 CredentialVault (vault:<key>)',
  }
}

function checkSkillsAndShieldPosture(
  verifyReport: SecurityVerifyReport | undefined,
  policy: SecurityPolicyConfig,
): SecuritySelfHealCheckItem {
  if (!verifyReport) {
    return {
      id: 'poisoned-skills-and-shield-posture',
      title: '已装 Skills 投毒查杀与 Shield 运行时防线',
      tier: 'L3',
      status: 'ok',
      summary: '未指定项目目录（跳过项目级 Skills/Shield 校验）',
      autoHealable: false,
    }
  }

  const poisonedSkills = verifyReport.findings.filter(f => f.category === 'skills-scan' && f.severity === 'block')
  const shieldIssues = verifyReport.findings.filter(f => f.category === 'shield-posture')
  const lockBlocks = verifyReport.findings.filter(f => f.category === 'lockfile' && f.severity === 'block')

  if (poisonedSkills.length > 0) {
    return {
      id: 'poisoned-skills-and-shield-posture',
      title: '已装 Skills 投毒查杀与 Shield 运行时防线',
      tier: 'L3',
      status: 'error',
      summary: `检出 ${poisonedSkills.length} 处高危 Skill 投毒/木马/外泄阻断项（建议立即 L3 隔离）`,
      autoHealable: false,
      details: poisonedSkills.slice(0, 6).map(f => `[${f.rule}] ${f.target}`),
      recommendation: '执行 scale security heal --apply --quarantine 物理隔离高危 Skill 并生成应急取证报告',
    }
  }

  if (lockBlocks.length > 0) {
    return {
      id: 'poisoned-skills-and-shield-posture',
      title: '已装 Skills 投毒查杀与 Shield 运行时防线',
      tier: 'L3',
      status: 'error',
      summary: `检出 ${lockBlocks.length} 处锁文件完整性或合规漂移阻断项`,
      autoHealable: false,
      details: lockBlocks.slice(0, 6).map(f => `[${f.rule}] ${f.target}`),
      recommendation: '审查变更来源后重新签发 .scale/workflow.lock.json 或 .scale/skills.lock.json',
    }
  }

  if (shieldIssues.length > 0) {
    return {
      id: 'poisoned-skills-and-shield-posture',
      title: '已装 Skills 投毒查杀与 Shield 运行时防线',
      tier: 'L2',
      status: policy.tier === 'standard' ? 'warn' : 'error',
      summary: `Shield 策略或编译钩子不完整（${shieldIssues.length} 项）`,
      autoHealable: true,
      details: shieldIssues.map(f => `[${f.rule}] ${f.message}`),
      recommendation: '执行 scale security heal --apply 自动重新编译并激活 Shield Hook',
    }
  }

  return {
    id: 'poisoned-skills-and-shield-posture',
    title: '已装 Skills 投毒查杀与 Shield 运行时防线',
    tier: 'L2',
    status: 'ok',
    summary: `Skills 扫描与 Shield 钩子校验通过（SecurityVerify ${verifyReport.score}/100）`,
    autoHealable: false,
  }
}

function migratePlaintextMcpSecretsToVault(
  discovered: readonly DiscoveredHostMcpServer[],
  options: { homeDir: string; vaultOptions?: VaultOptions },
): { migratedCount: number; backupPaths: string[] } {
  const byFile = new Map<string, DiscoveredHostMcpServer[]>()
  for (const srv of discovered) {
    if (!srv.configPath.toLowerCase().endsWith('.json')) continue
    if (!existsSync(srv.configPath)) continue
    const hasMigratable = srv.envAudit.findings.some(
      f => f.category === 'plaintext-secret-value' || f.category === 'sensitive-key',
    )
    if (!hasMigratable) continue
    const list = byFile.get(srv.configPath) ?? []
    list.push(srv)
    byFile.set(srv.configPath, list)
  }

  let migratedCount = 0
  const backupPaths: string[] = []
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')

  for (const [configPath, servers] of byFile.entries()) {
    let parsed: Record<string, unknown>
    try {
      parsed = JSON.parse(readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, '')) as Record<string, unknown>
    } catch {
      continue
    }

    let fileChanged = false
    for (const srv of servers) {
      const targetKeys = new Set(
        srv.envAudit.findings
          .filter(f => f.category === 'plaintext-secret-value' || f.category === 'sensitive-key')
          .map(f => f.key),
      )
      for (const rootKey of ['mcpServers', 'mcp', 'servers']) {
        const section = parsed[rootKey]
        if (!section || typeof section !== 'object' || Array.isArray(section)) continue
        const srvObj = (section as Record<string, unknown>)[srv.serverId]
        if (!srvObj || typeof srvObj !== 'object' || Array.isArray(srvObj)) continue
        const envObj = (srvObj as Record<string, unknown>).env
        if (!envObj || typeof envObj !== 'object' || Array.isArray(envObj)) continue
        const envRec = envObj as Record<string, unknown>

        for (const envKey of targetKeys) {
          const rawVal = envRec[envKey]
          if (typeof rawVal !== 'string' || !rawVal.trim() || /^(?:vault:|env:|\$)/i.test(rawVal.trim())) continue
          const vaultKey = `mcp.${srv.serverId}.${envKey}`
            .toLowerCase()
            .replace(/[^a-z0-9._-]/g, '_')
            .slice(0, 78)
          const saved = setVaultSecret(vaultKey, rawVal, {
            homeDir: options.homeDir,
            ...(options.vaultOptions ?? {}),
          })
          envRec[envKey] = saved.ref
          migratedCount += 1
          fileChanged = true
        }
      }
    }

    if (fileChanged) {
      const backupPath = `${configPath}.bak.${stamp}`
      copyFileSync(configPath, backupPath)
      backupPaths.push(backupPath)
      atomicWriteText(configPath, `${JSON.stringify(parsed, null, 2)}\n`, 0o600)
    }
  }

  return { migratedCount, backupPaths }
}

function resolveSkillDirFromTarget(
  projectDir: string,
  relTarget: string,
): { skillId: string; dir: string } | null {
  const norm = relTarget.replace(/\\/g, '/').replace(/^\.\//, '')
  const segments = norm.split('/').filter(Boolean)
  const skillsIdx = segments.indexOf('skills')
  if (skillsIdx < 0 || skillsIdx + 1 >= segments.length) return null
  const skillId = segments[skillsIdx + 1]!
  const relSkillDir = segments.slice(0, skillsIdx + 2).join('/')
  const absDir = resolve(projectDir, relSkillDir)
  const relCheck = relative(projectDir, absDir)
  if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) return null
  return { skillId, dir: absDir }
}

function scorePenalty(item: SecuritySelfHealCheckItem): number {
  if (item.status === 'error') return 25
  if (item.status === 'warn') return 10
  return 0
}

function describePlanEffect(item: SecuritySelfHealCheckItem): { effectSummary: string; backupRequired: boolean } {
  switch (item.id) {
    case 'security-policy-and-anti-telemetry':
      return { effectSummary: '自动补齐 .scale/security.policy.json 与 .scale/confidential.ignore 默认规则', backupRequired: false }
    case 'quarantine-hygiene':
      return { effectSummary: '收紧凭据文件权限为 0600 并清理超过保留期的隔离记录', backupRequired: false }
    case 'git-local-exclude-hygiene':
      return { effectSummary: '幂等补齐 .git/info/exclude 托管段（不修改共享 .gitignore）', backupRequired: false }
    case 'vault-protection-upgrade':
      return { effectSummary: '将历史 Vault v1 条目无损重加密升级为 v2 (AES-256-GCM + AAD)', backupRequired: false }
    case 'mcp-plaintext-secret-migration':
      return { effectSummary: '创建 MCP 配置回滚备份，将明文密钥安全迁入 CredentialVault 并替换为 vault:<key>', backupRequired: true }
    case 'poisoned-skills-and-shield-posture':
      return { effectSummary: '重新编译并激活运行时 Shield PreToolUse 拦截钩子', backupRequired: false }
    default:
      return { effectSummary: '执行标准安全自愈修复', backupRequired: false }
  }
}

export type { VaultKeyProtectionTier }
