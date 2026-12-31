// SCALE Engine — Unified Security Center Facade & App Actions (Phase S4)
// 聚合安全态势体检、受守护资产台账（Skills / MCP / CLI）、隔离检疫区、
// 机密源码边界、实时 DLP 演练、L1–L3 自愈闭环与脱敏审计报告导出，
// 供 HTTP REST 路由（routes/security.ts）与 SEP-1865 MCP App（mcpAppDashboard.ts）共用。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS,
  inspectAndSanitizeText,
  type DataGuardDirection,
  type SecurityPolicyTier,
} from '../security/DataGuard.js'
import {
  listQuarantineRecords,
  pruneExpiredQuarantine,
  purgeQuarantineRecord,
  releaseQuarantineRecord,
  type QuarantineRecord,
} from '../security/QuarantineManager.js'
import {
  appendSecurityAuditEvent,
  diagnoseSecurityPosture,
  previewSecuritySelfHealPlan,
  readSecurityAuditEvents,
  runSecuritySelfHeal,
  verifySecurityAuditChain,
  writeSecurityPolicy,
} from '../security/SecuritySelfHeal.js'
import { readTrustLock } from '../security/TrustLockStore.js'
import type {
  SecurityAssetRow,
  SecurityCenterPolicyTier,
  SecurityCenterSnapshot,
  SecurityDlpPreviewResult,
  SecurityExportReportResult,
  SecurityHealApplyView,
  SecurityHealPreviewView,
  SecurityQuarantineItemView,
} from '../shared/securityCenterTypes.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import { discoverHostMcpServers } from '../workflow/McpGovernance.js'

export interface SecurityFacadeScope {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}

const CONFIDENTIAL_IGNORE_FILENAME = 'confidential.ignore'

function resolveScope(scope: SecurityFacadeScope): {
  homeDir: string
  projectDir: string | null
  scaleDir: string
  scaleRoot: string
} {
  const homeDir = scope.homeDir ?? process.env.HOME ?? process.env.USERPROFILE ?? homedir()
  const projectDir = scope.projectDir ? resolve(scope.projectDir) : null
  const scaleDir = scope.scaleDir ?? '.scale'
  const scaleRoot = projectDir
    ? (isAbsolute(scaleDir) ? scaleDir : join(projectDir, scaleDir))
    : join(resolve(homeDir), '.scale')
  return { homeDir, projectDir, scaleDir, scaleRoot }
}

function readConfidentialIgnoreText(scaleRoot: string): { path: string; text: string } {
  const filePath = join(scaleRoot, CONFIDENTIAL_IGNORE_FILENAME)
  if (existsSync(filePath)) {
    try {
      return { path: filePath, text: readFileSync(filePath, 'utf-8') }
    } catch {
      // fall back to default template
    }
  }
  const fallback = [
    '# SCALE Engine — Tier 3 Confidential Source Boundary (.scale/confidential.ignore)',
    '# 命中以下规则的文件禁止发送至外部 MCP 或非本地模型（支持 ! 取反规则）',
    ...DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS,
    '',
  ].join('\n')
  return { path: filePath, text: fallback }
}

function atomicWriteUtf8(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`
  writeFileSync(tmpPath, content, { encoding: 'utf-8', mode: 0o644 })
  renameSync(tmpPath, filePath)
}

function parseTier(raw: unknown): SecurityPolicyTier | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'standard' || s === 'strict' || s === 'air-gapped') return s
  return undefined
}

function mapQuarantineItem(rec: QuarantineRecord): SecurityQuarantineItemView {
  return {
    quarantineId: rec.quarantineId,
    kind: rec.kind,
    assetId: rec.assetId,
    quarantinedAt: rec.quarantinedAt,
    reason: rec.reason,
    verdict: rec.verdict,
    trustScore: rec.trustScore,
    riskLevel: rec.riskLevel,
    filesCount: rec.filesCount,
    merkleHash: rec.merkleHash,
    ...(rec.originalPath ? { originalPath: rec.originalPath } : {}),
    findings: rec.findings.slice(0, 20).map(f => ({
      ruleId: f.ruleId,
      severity: f.severity,
      file: f.file,
      line: f.line,
      title: f.title,
      detail: f.detail,
      recommendation: f.recommendation,
    })),
  }
}

/**
 * 采集 Unified Studio `#security` 安全守护中心完整只读快照（严格脱敏、零明文密钥）。
 */
export function collectSecurityCenterSnapshot(scope: SecurityFacadeScope = {}): SecurityCenterSnapshot {
  const { homeDir, projectDir, scaleDir, scaleRoot } = resolveScope(scope)

  const posture = diagnoseSecurityPosture({
    homeDir,
    projectDir,
    scaleDir,
    autoHealL1: false,
    includeHostMcp: true,
  })
  const trustLock = projectDir ? readTrustLock(projectDir, scaleDir) : null
  const discoveredMcps = discoverHostMcpServers({
    homeDir,
    ...(projectDir ? { projectDir } : {}),
  })
  const quarantineRecords = listQuarantineRecords({ homeDir })
  const auditChain = verifySecurityAuditChain({ projectDir, scaleDir, homeDir })
  const recentAudits = readSecurityAuditEvents({ projectDir, scaleDir, homeDir, limit: 40 }).reverse()
  const confIgnore = readConfidentialIgnoreText(scaleRoot)

  const assets: SecurityAssetRow[] = []

  // 1. TrustLock 中登记的受信任 Skills
  if (trustLock) {
    for (const skill of Object.values(trustLock.skills)) {
      assets.push({
        id: `skill:${skill.id}`,
        kind: 'skill',
        name: skill.id,
        sourceLabel: skill.sourceUrl ? '云市场 / 外部仓库' : '本地锁基线',
        trustLabel: `信任分 ${skill.trustScore}`,
        riskLevel: skill.riskLevel,
        status: 'verified',
        statusLabel: '已验证',
        summary: `全树 Merkle 哈希锁定（${skill.filesCount} 个文件）`,
        detailLines: [
          `Merkle SHA-256: ${skill.merkleHash}`,
          `SKILL.md SHA-256: ${skill.skillMdSha256}`,
          `批准方式: ${skill.approvedBy} · ${skill.approvedAt}`,
          ...(skill.sourceUrl ? [`来源: ${skill.sourceUrl}`] : []),
        ],
        merkleHash: skill.merkleHash,
        updatedAt: skill.approvedAt,
      })
    }

    // 2. TrustLock 中登记的外部 CLI
    for (const cli of Object.values(trustLock.cliTools)) {
      assets.push({
        id: `cli:${cli.command}`,
        kind: 'cli',
        name: cli.command,
        sourceLabel: '外部 CLI 基线',
        trustLabel: cli.version ? `v${cli.version}` : '已锁定路径',
        riskLevel: 'P3',
        status: 'verified',
        statusLabel: '已验证',
        summary: `锁定路径 ${cli.resolvedPath}`,
        detailLines: [
          `命令: ${cli.command}`,
          `解析路径: ${cli.resolvedPath}`,
          ...(cli.version ? [`版本: ${cli.version}`] : []),
          ...(cli.binarySha256 ? [`SHA-256: ${cli.binarySha256}`] : []),
          `登记时间: ${cli.approvedAt}`,
        ],
        updatedAt: cli.approvedAt,
      })
    }
  }

  // 3. 多宿主只读发现的 MCP Server 资产（零明文回显）
  const seenMcp = new Set<string>()
  for (const mcp of discoveredMcps) {
    const key = `${mcp.hostId}:${mcp.serverId}`
    if (seenMcp.has(key)) continue
    seenMcp.add(key)

    const pinned = trustLock?.mcpServers[mcp.serverId]
    const hasRisk = !mcp.envAudit.ok || mcp.riskLevel === 'critical' || mcp.riskLevel === 'high'
    const riskLevel = mcp.transport === 'stdio' ? 'P3' : 'P2'

    assets.push({
      id: `mcp:${key}`,
      kind: 'mcp',
      name: mcp.serverId,
      sourceLabel: `${mcp.hostId} (${mcp.transport})`,
      trustLabel: hasRisk ? `高风险 (${mcp.riskLevel})` : pinned ? '已锁 Schema' : '待审查',
      riskLevel,
      status: hasRisk ? 'drifted' : pinned ? 'verified' : 'review',
      statusLabel: hasRisk ? '有风险' : pinned ? '已验证' : '待审查',
      summary: hasRisk
        ? mcp.envAudit.summary
        : `${mcp.url ?? mcp.command ?? mcp.transport} · ${mcp.envKeys.length} 项环境变量`,
      detailLines: [
        `配置文件: ${mcp.configPath}`,
        `传输协议: ${mcp.transport}`,
        `目标: ${(mcp.url ?? [mcp.command, ...(mcp.args ?? [])].filter(Boolean).join(' ')) || '-'}`,
        `环境变量键: ${mcp.envKeys.length > 0 ? mcp.envKeys.join(', ') : '无'}`,
        ...mcp.envAudit.findings.map(f => `[${f.severity.toUpperCase()}] ${f.key}: ${f.reason} -> ${f.recommendation}`),
      ],
      ...(pinned ? { merkleHash: pinned.toolsSchemaHash, updatedAt: pinned.approvedAt } : {}),
    })
  }

  // 4. 隔离检疫区资产
  const quarantine = quarantineRecords.map(mapQuarantineItem)
  for (const q of quarantine) {
    assets.push({
      id: `quarantine:${q.quarantineId}`,
      kind: q.kind,
      name: q.assetId,
      sourceLabel: '隔离检疫区',
      trustLabel: `信任分 ${q.trustScore}`,
      riskLevel: q.riskLevel,
      status: 'quarantined',
      statusLabel: '已隔离',
      summary: q.reason,
      detailLines: [
        `检疫 ID: ${q.quarantineId}`,
        `裁决: ${q.verdict} · 文件数: ${q.filesCount}`,
        `Merkle SHA-256: ${q.merkleHash}`,
        ...(q.originalPath ? [`原路径: ${q.originalPath}`] : []),
        ...q.findings.slice(0, 8).map(f => `[${f.severity.toUpperCase()}] ${f.ruleId} @ ${f.file}:${f.line} — ${f.title}`),
      ],
      quarantineId: q.quarantineId,
      merkleHash: q.merkleHash,
      updatedAt: q.quarantinedAt,
    })
  }

  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000
  const recentBlockedCount7d = recentAudits.filter(ev => {
    const ts = Date.parse(ev.timestamp)
    if (!Number.isFinite(ts) || ts < sevenDaysAgo) return false
    return ev.outcome === 'blocked' || ev.action === 'secret-migrated' || ev.action === 'asset-quarantined' || ev.action === 'l3-emergency-response'
  }).length + quarantine.filter(q => {
    const ts = Date.parse(q.quarantinedAt)
    return Number.isFinite(ts) && ts >= sevenDaysAgo
  }).length

  return {
    generatedAt: new Date().toISOString(),
    projectDir,
    score: posture.score,
    status: posture.status,
    summary: posture.summary,
    policy: posture.policy,
    vault: {
      platform: posture.vaultStatus.platform,
      activeBackend: posture.vaultStatus.activeBackend,
      osKeychainAvailable: posture.vaultStatus.osKeychainAvailable,
      degraded: posture.vaultStatus.degraded,
      ...(posture.vaultStatus.degradedReason ? { degradedReason: posture.vaultStatus.degradedReason } : {}),
      schemaVersion: posture.vaultStatus.schemaVersion,
      entryCount: posture.vaultStatus.entryCount,
      v2EntryCount: posture.vaultStatus.v2EntryCount,
      legacyV1EntryCount: posture.vaultStatus.legacyV1EntryCount,
    },
    autoHealableCount: posture.autoHealableCount,
    blockingCount: posture.blockingCount,
    checks: posture.checks,
    assetCounts: {
      total: assets.length,
      skills: assets.filter(a => a.kind === 'skill').length,
      mcp: assets.filter(a => a.kind === 'mcp').length,
      cli: assets.filter(a => a.kind === 'cli').length,
      quarantined: quarantine.length,
      risky: assets.filter(a => a.status === 'drifted' || a.status === 'quarantined').length,
    },
    assets,
    quarantine,
    confidentialIgnoreText: confIgnore.text,
    confidentialIgnorePath: confIgnore.path,
    auditChain,
    recentAudits,
    recentBlockedCount7d,
  }
}

/** 更新安全策略档位、反遥测或 L1 自动自愈配置 */
export function updateSecurityPolicyAction(
  patch: {
    tier?: SecurityCenterPolicyTier
    antiTelemetry?: boolean
    autoHealL1?: boolean
    quarantineRetentionDays?: number
  },
  scope: SecurityFacadeScope = {},
): SecurityCenterSnapshot {
  const { homeDir, projectDir, scaleDir } = resolveScope(scope)
  writeSecurityPolicy(projectDir, patch, { homeDir, scaleDir, actor: 'user' })
  return collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir })
}

/** 保存项目 `.scale/confidential.ignore` 机密源码边界规则 */
export function saveConfidentialIgnoreAction(
  content: string,
  scope: SecurityFacadeScope = {},
): SecurityCenterSnapshot {
  const { homeDir, projectDir, scaleDir, scaleRoot } = resolveScope(scope)
  const filePath = join(scaleRoot, CONFIDENTIAL_IGNORE_FILENAME)
  const normalized = content.replace(/\r\n/g, '\n')
  atomicWriteUtf8(filePath, normalized.endsWith('\n') ? normalized : `${normalized}\n`)
  appendSecurityAuditEvent(
    {
      action: 'policy-update',
      actor: 'user',
      outcome: 'ok',
      detail: `updated confidential.ignore (${normalized.split('\n').filter(l => l.trim() && !l.trim().startsWith('#')).length} rules)`,
    },
    { homeDir, projectDir, scaleDir },
  )
  return collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir })
}

/** 实时演练 DataGuard 三级出站脱敏与拦截效果 */
export function previewDlpRedactionAction(
  input: {
    text: string
    direction?: DataGuardDirection
    policyTier?: SecurityPolicyTier
    filePath?: string
  },
  scope: SecurityFacadeScope = {},
): SecurityDlpPreviewResult {
  const { projectDir } = resolveScope(scope)
  const res = inspectAndSanitizeText(input.text, {
    direction: input.direction ?? 'outbound-mcp',
    policyTier: input.policyTier ?? 'standard',
    filePath: input.filePath,
    projectDir: projectDir ?? undefined,
  })
  return {
    allowed: res.allowed,
    action: res.action,
    sanitizedText: res.sanitizedText,
    counts: res.counts,
    matches: res.matches.map(m => ({
      id: m.id,
      tier: m.tier,
      category: m.category,
      ruleId: m.ruleId,
      severity: m.severity,
      line: m.line,
      placeholder: m.placeholder,
      preview: m.preview,
      reason: m.reason,
    })),
    summary: res.summary,
  }
}

/** 预览安全自愈计划（零写入） */
export function previewSecurityHealAction(
  options: { checkIds?: string[] } = {},
  scope: SecurityFacadeScope = {},
): SecurityHealPreviewView {
  const { homeDir, projectDir, scaleDir } = resolveScope(scope)
  const plan = previewSecuritySelfHealPlan({
    homeDir,
    projectDir,
    scaleDir,
    checkIds: options.checkIds,
  })
  return {
    beforeScore: plan.beforeScore,
    estimatedAfterScore: plan.estimatedAfterScore,
    policyTier: plan.policyTier,
    planItems: plan.planItems,
    l3EmergencyItems: plan.l3EmergencyItems,
  }
}

/** 执行 L1/L2 一键安全自愈（可选启用 L3 应急隔离） */
export function applySecurityHealAction(
  options: { checkIds?: string[]; allowL3Quarantine?: boolean } = {},
  scope: SecurityFacadeScope = {},
): { heal: SecurityHealApplyView; securityCenter: SecurityCenterSnapshot } {
  const { homeDir, projectDir, scaleDir } = resolveScope(scope)
  const res = runSecuritySelfHeal({
    homeDir,
    projectDir,
    scaleDir,
    checkIds: options.checkIds,
    allowL3Quarantine: Boolean(options.allowL3Quarantine),
  })
  const heal: SecurityHealApplyView = {
    ok: res.ok,
    beforeScore: res.beforeScore,
    afterScore: res.afterScore,
    healedChecks: res.healedChecks,
    migratedVaultEntries: res.migratedVaultEntries,
    migratedMcpSecrets: res.migratedMcpSecrets,
    quarantinedCount: res.quarantinedAssets.length,
    backupPaths: res.backupPaths,
    ...(res.incidentReport ? { incidentId: res.incidentReport.incidentId } : {}),
    summary: `安全评分 ${res.beforeScore} → ${res.afterScore}，已修复 ${res.healedChecks.length} 项`
      + (res.migratedMcpSecrets > 0 ? `，迁入 Vault 密钥 ${res.migratedMcpSecrets} 处` : '')
      + (res.quarantinedAssets.length > 0 ? `，隔离高危资产 ${res.quarantinedAssets.length} 项` : ''),
  }
  return {
    heal,
    securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
  }
}

/** 检疫区记录管理（释放、永久清除、清理过期） */
export function manageQuarantineAction(
  input: {
    operation: 'release' | 'purge' | 'prune'
    quarantineId?: string
    targetDir?: string
    overwrite?: boolean
    maxAgeDays?: number
  },
  scope: SecurityFacadeScope = {},
): { ok: boolean; message: string; securityCenter: SecurityCenterSnapshot } {
  const { homeDir, projectDir, scaleDir } = resolveScope(scope)

  if (input.operation === 'prune') {
    const days = Math.max(1, Number(input.maxAgeDays) || 30)
    const pruned = pruneExpiredQuarantine(days, { homeDir })
    return {
      ok: true,
      message: `已清理 ${pruned} 条超过 ${days} 天的过期隔离记录`,
      securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
    }
  }

  const qId = String(input.quarantineId ?? '').trim()
  if (!qId) {
    return {
      ok: false,
      message: '缺少 quarantineId',
      securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
    }
  }

  if (input.operation === 'purge') {
    const removed = purgeQuarantineRecord(qId, { homeDir })
    if (removed) {
      appendSecurityAuditEvent(
        { action: 'asset-quarantined', actor: 'user', outcome: 'ok', detail: `purged quarantineId=${qId}` },
        { homeDir, projectDir, scaleDir },
      )
    }
    return {
      ok: removed,
      message: removed ? `已永久清除隔离记录 ${qId}` : `未找到隔离记录 ${qId}`,
      securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
    }
  }

  const targetDir = String(input.targetDir ?? '').trim()
  if (!targetDir) {
    return {
      ok: false,
      message: '释放隔离资产需要指定 targetDir',
      securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
    }
  }
  const rel = releaseQuarantineRecord(qId, {
    targetDir,
    overwrite: Boolean(input.overwrite),
    homeDir,
  })
  if (rel.ok) {
    appendSecurityAuditEvent(
      { action: 'asset-quarantined', actor: 'user', outcome: 'warn', detail: `released quarantineId=${qId} files=${rel.filesRestored}` },
      { homeDir, projectDir, scaleDir },
    )
  }
  return {
    ok: rel.ok,
    message: rel.ok ? `已释放 ${rel.filesRestored} 个文件到目标目录` : (rel.error ?? '释放失败'),
    securityCenter: collectSecurityCenterSnapshot({ homeDir, projectDir, scaleDir }),
  }
}

/** 导出脱敏后的企业合规审计报告（JSON 或 Markdown） */
export function exportSecurityAuditReportAction(
  format: 'json' | 'md' = 'md',
  scope: SecurityFacadeScope = {},
): SecurityExportReportResult {
  const snapshot = collectSecurityCenterSnapshot(scope)
  const generatedAt = new Date().toISOString()
  const stamp = generatedAt.slice(0, 10)

  if (format === 'json') {
    const raw = JSON.stringify(
      {
        schema: 'scale-security-audit-export-v1',
        generatedAt,
        score: snapshot.score,
        status: snapshot.status,
        policy: snapshot.policy,
        vault: snapshot.vault,
        auditChain: snapshot.auditChain,
        checks: snapshot.checks,
        assetCounts: snapshot.assetCounts,
        assets: snapshot.assets,
        recentAudits: snapshot.recentAudits,
      },
      null,
      2,
    )
    const sanitized = inspectAndSanitizeText(raw, { direction: 'storage-log' }).sanitizedText
    return {
      format: 'json',
      filename: `scale-security-audit-${stamp}.json`,
      generatedAt,
      content: `${sanitized}\n`,
    }
  }

  const lines: string[] = [
    `# SCALE 企业级安全合规审计报告 (${stamp})`,
    '',
    `- **生成时间**: ${generatedAt}`,
    `- **安全健康评分**: **${snapshot.score} / 100**（状态：\`${snapshot.status}\`）`,
    `- **当前安全档位**: \`${snapshot.policy.tier}\` · 全栈反遥测：${snapshot.policy.antiTelemetry ? '开启' : '关闭'}`,
    `- **凭据库保护**: \`${snapshot.vault.activeBackend}\`（v2 条目 ${snapshot.vault.v2EntryCount}，遗留 v1 条目 ${snapshot.vault.legacyV1EntryCount}）`,
    `- **审计链完整性**: ${snapshot.auditChain.intact ? '完整未篡改' : `异常 (${snapshot.auditChain.reason ?? 'chain broken'})`}（共 ${snapshot.auditChain.count} 条）`,
    '',
    '## 一、六维安全体检项',
    '',
    '| 分级 | 体检项 | 状态 | 摘要 |',
    '| :---: | :--- | :---: | :--- |',
    ...snapshot.checks.map(c => `| ${c.tier} | ${c.title} | ${c.status} | ${c.summary.replace(/\|/g, '\\|')} |`),
    '',
    `## 二、受守护外部资产台账（共 ${snapshot.assetCounts.total} 项）`,
    '',
    '| 类型 | 名称 | 来源 | 权限 | 状态 |',
    '| :---: | :--- | :--- | :---: | :---: |',
    ...(snapshot.assets.length > 0
      ? snapshot.assets.map(a => `| ${a.kind} | ${a.name} | ${a.sourceLabel} | ${a.riskLevel} | ${a.statusLabel} |`)
      : ['| - | 暂无已登记外部资产 | - | - | - |']),
    '',
    `## 三、近期拦截与自愈审计轨迹（最近 ${snapshot.recentAudits.length} 条）`,
    '',
    ...(snapshot.recentAudits.length > 0
      ? snapshot.recentAudits.map(ev => `- \`#${ev.seq}\` [${ev.timestamp}] **${ev.action}** (${ev.outcome}) — ${ev.detail}`)
      : ['- 暂无历史审计记录。']),
    '',
  ]

  const sanitizedMd = inspectAndSanitizeText(lines.join('\n'), { direction: 'storage-log' }).sanitizedText
  return {
    format: 'md',
    filename: `scale-security-audit-${stamp}.md`,
    generatedAt,
    content: sanitizedMd,
  }
}

/** 统一处理 SEP-1865 MCP App 与 HTTP `/api/app/action` 的 `security_*` 动作 */
export function handleSecurityCenterAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: { homeDir: string; projectDir?: string; scaleDir?: string },
): Record<string, unknown> | null {
  if (!action.startsWith('security_')) return null

  const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir) ?? (ctx.projectDir ? resolve(ctx.projectDir) : null)
  const scope: SecurityFacadeScope = {
    homeDir: ctx.homeDir,
    projectDir: activeDir,
    scaleDir: ctx.scaleDir ?? '.scale',
  }

  if (action === 'security_scan') {
    const securityCenter = collectSecurityCenterSnapshot(scope)
    return { ok: true, action, securityCenter }
  }

  if (action === 'security_update_policy') {
    const tier = parseTier(args.tier)
    const patch: {
      tier?: SecurityCenterPolicyTier
      antiTelemetry?: boolean
      autoHealL1?: boolean
      quarantineRetentionDays?: number
    } = {}
    if (tier) patch.tier = tier
    if (typeof args.antiTelemetry === 'boolean') patch.antiTelemetry = args.antiTelemetry
    if (typeof args.autoHealL1 === 'boolean') patch.autoHealL1 = args.autoHealL1
    if (typeof args.quarantineRetentionDays === 'number') patch.quarantineRetentionDays = args.quarantineRetentionDays

    const securityCenter = updateSecurityPolicyAction(patch, scope)
    return { ok: true, action, securityCenter }
  }

  if (action === 'security_save_confidential_ignore') {
    const text = typeof args.content === 'string' ? args.content : ''
    const securityCenter = saveConfidentialIgnoreAction(text, scope)
    return { ok: true, action, securityCenter }
  }

  if (action === 'security_dlp_preview') {
    const text = typeof args.text === 'string' ? args.text : ''
    const rawDir = String(args.direction ?? 'outbound-mcp')
    const direction: DataGuardDirection =
      rawDir === 'outbound-model' || rawDir === 'storage-log' || rawDir === 'memory-sync'
        ? rawDir
        : 'outbound-mcp'
    const dlpPreview = previewDlpRedactionAction(
      {
        text,
        direction,
        policyTier: parseTier(args.policyTier),
        filePath: typeof args.filePath === 'string' && args.filePath.trim() ? args.filePath.trim() : undefined,
      },
      scope,
    )
    return { ok: true, action, dlpPreview }
  }

  if (action === 'security_heal_preview') {
    const checkIds = Array.isArray(args.checkIds) ? args.checkIds.map(String).filter(Boolean) : undefined
    const securityHealPreview = previewSecurityHealAction({ checkIds }, scope)
    return { ok: true, action, securityHealPreview }
  }

  if (action === 'security_heal_apply') {
    const checkIds = Array.isArray(args.checkIds) ? args.checkIds.map(String).filter(Boolean) : undefined
    const res = applySecurityHealAction(
      { checkIds, allowL3Quarantine: Boolean(args.allowL3Quarantine) },
      scope,
    )
    return { ok: res.heal.ok, action, securityHealResult: res.heal, securityCenter: res.securityCenter }
  }

  if (action === 'security_quarantine_manage') {
    const opRaw = String(args.operation ?? 'prune')
    const operation: 'release' | 'purge' | 'prune' =
      opRaw === 'release' || opRaw === 'purge' ? opRaw : 'prune'
    const res = manageQuarantineAction(
      {
        operation,
        quarantineId: typeof args.quarantineId === 'string' ? args.quarantineId : undefined,
        targetDir: typeof args.targetDir === 'string' ? args.targetDir : undefined,
        overwrite: Boolean(args.overwrite),
        maxAgeDays: typeof args.maxAgeDays === 'number' ? args.maxAgeDays : undefined,
      },
      scope,
    )
    return { ok: res.ok, action, summary: res.message, securityCenter: res.securityCenter }
  }

  if (action === 'security_audit_export') {
    const format = args.format === 'json' ? 'json' : 'md'
    const securityExport = exportSecurityAuditReportAction(format, scope)
    return { ok: true, action, securityExport }
  }

  return null
}
