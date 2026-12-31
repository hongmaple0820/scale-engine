// SCALE Engine — `scale security` CLI Commands (Phase S3)
// 提供企业级安全体检、外部 Skills/MCP 审计、三级安全自愈、策略档位与检疫区管理：
//   - scale security verify       (post-config 4 层连续验证)
//   - scale security scan         (统一 6 维安全态势体检 + Vault/检疫/多宿主 MCP)
//   - scale security audit-skill  (单目录或已装 Skill 双层供应链 + AST 查杀)
//   - scale security audit-mcp    (23+ 宿主只读 MCP 资产盘点与零明文风险体检)
//   - scale security heal         (L1/L2 预览或一键自愈，--quarantine 触发 L3 应急隔离)
//   - scale security policy       (查看或切换 standard / strict / air-gapped 档位)
//   - scale security quarantine   (list / release / purge / prune 检疫区管理)

import { defineCommand } from 'citty'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { SecurityPolicyTier } from '../security/DataGuard.js'
import {
  listQuarantineRecords,
  pruneExpiredQuarantine,
  purgeQuarantineRecord,
  releaseQuarantineRecord,
} from '../security/QuarantineManager.js'
import {
  diagnoseSecurityPosture,
  previewSecuritySelfHealPlan,
  readSecurityPolicy,
  runSecuritySelfHeal,
  verifySecurityAuditChain,
  writeSecurityPolicy,
} from '../security/SecuritySelfHeal.js'
import { scanSkillDirectory } from '../security/SupplyChainScanner.js'
import { verifyProjectSecurity } from '../shield/SecurityVerifier.js'
import { discoverHostMcpServers } from '../workflow/McpGovernance.js'
import { isInteractiveTty } from './CliBrand.js'

function writeOut(line = ''): void {
  process.stdout.write(`${line}\n`)
}

function parsePolicyTier(raw: unknown): SecurityPolicyTier | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'standard' || s === 'strict' || s === 'air-gapped') return s
  return undefined
}

function parseOptionalBool(raw: unknown): boolean | undefined {
  if (typeof raw === 'boolean') return raw
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'true' || s === 'on' || s === '1') return true
  if (s === 'false' || s === 'off' || s === '0') return false
  return undefined
}

/** 按路径或已装技能 slug 解析本地待审计 Skill 目录 */
export function resolveSkillTargetDir(
  target: string,
  options: { projectDir?: string; homeDir?: string } = {},
): string {
  const trimmed = target.trim()
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const home = options.homeDir ?? homedir()

  const direct = resolve(projectDir, trimmed)
  if (existsSync(direct)) return direct

  const candidates = [
    join(projectDir, '.scale', 'skills', trimmed),
    join(projectDir, '.agents', 'skills', trimmed),
    join(projectDir, '.claude', 'skills', trimmed),
    join(projectDir, '.codex', 'skills', trimmed),
    join(projectDir, 'skills', trimmed),
    join(home, '.agents', 'skills', trimmed),
    join(home, '.claude', 'skills', trimmed),
    join(home, '.codex', 'skills', trimmed),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return direct
}

export const securityVerifyCommand = defineCommand({
  meta: {
    name: 'verify',
    description: 'Run post-config continuous security verification (lockfile drift, skill poisoning/BiDi/Prompt-Injection scan, MCP audit, Shield posture)',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Target project directory' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON report' },
    strict: { type: 'boolean', default: false, description: 'Fail on warnings and require compiled Shield hooks' },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const strict = Boolean(args.strict)
    const report = verifyProjectSecurity(projectDir, { requireShieldHooks: strict })
    const failed = !report.ok || (strict && report.findings.some(f => f.severity === 'warn'))

    if (args.json) {
      writeOut(JSON.stringify(report, null, 2))
      if (failed) process.exitCode = 1
      return
    }

    writeOut(`\nSCALE Security Verify — ${report.summary}\n`)
    writeOut(`  1. Lockfile Integrity : ${report.checks.lockfile.details}`)
    writeOut(`  2. Installed Skills   : ${report.checks.skillsScan.details}`)
    writeOut(`  3. MCP & Agent Config : ${report.checks.mcpAudit.details}`)
    writeOut(`  4. Shield Posture     : ${report.checks.shieldPosture.details}`)

    if (report.findings.length > 0) {
      writeOut('\nFindings:')
      for (const f of report.findings) {
        const icon = f.severity === 'block' ? '[BLOCK]' : '[WARN]'
        writeOut(`  ${icon} [${f.rule}] ${f.target}`)
        writeOut(`     ${f.message}`)
        writeOut(`     -> ${f.recommendation}`)
      }
    }
    writeOut('')

    if (failed) process.exitCode = 1
  },
})

export const securityScanCommand = defineCommand({
  meta: {
    name: 'scan',
    description: 'Run unified 6-dimension security posture scan (Vault v2, quarantine, .git/info/exclude, host MCPs, Skills & Shield)',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Target project directory' },
    'all-hosts': { type: 'boolean', default: true, description: 'Include read-only multi-host MCP asset discovery (default true)' },
    'auto-heal-l1': { type: 'boolean', default: false, description: 'Run silent non-destructive L1 security auto-heal before scoring' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON report' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const machineOutput = Boolean(args.json) || !isInteractiveTty()
    const report = diagnoseSecurityPosture({
      projectDir,
      includeHostMcp: args['all-hosts'] !== false,
      autoHealL1: Boolean(args['auto-heal-l1']),
    })
    const auditChain = verifySecurityAuditChain({ projectDir })

    if (machineOutput) {
      writeOut(JSON.stringify({ ...report, auditChain }, null, 2))
      if (report.blockingCount > 0) process.exitCode = 2
      return
    }

    writeOut(`\nSCALE Security Posture — ${report.summary}`)
    writeOut(`  Policy Tier : ${report.policy.tier} | Anti-Telemetry: ${report.policy.antiTelemetry ? 'on' : 'off'}`)
    writeOut(`  Vault v2    : ${report.vaultStatus.activeBackend}${report.vaultStatus.degraded ? ' (degraded)' : ''} · ${report.vaultStatus.v2EntryCount} v2 / ${report.vaultStatus.legacyV1EntryCount} legacy`)
    writeOut(`  Assets      : ${report.discoveredMcpCount} host MCP(s) · ${report.quarantineCount} quarantined · Audit Chain ${auditChain.intact ? 'intact' : 'BROKEN'} (${auditChain.count})\n`)
    for (const check of report.checks) {
      const marker = check.status === 'ok' ? '[OK]' : check.status === 'warn' ? '[WARN]' : '[BLOCK]'
      writeOut(`  ${marker} [${check.tier}] ${check.title}: ${check.summary}`)
      if (check.recommendation && check.status !== 'ok') {
        writeOut(`         -> ${check.recommendation}`)
      }
    }
    writeOut('')
    if (report.blockingCount > 0) process.exitCode = 2
  },
})

export const securityAuditSkillCommand = defineCommand({
  meta: {
    name: 'audit-skill',
    description: 'Deep supply-chain & AST security audit of an external skill directory or installed slug',
  },
  args: {
    target: { type: 'positional', required: true, description: 'Skill directory path or installed skill slug' },
    dir: { type: 'string', default: process.cwd(), description: 'Project root used to resolve skill slugs' },
    tier: { type: 'string', default: 'standard', description: 'Policy tier: standard | strict | air-gapped' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON report' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const targetDir = resolveSkillTargetDir(String(args.target), { projectDir })
    const policyTier = parsePolicyTier(args.tier) ?? 'standard'
    const report = scanSkillDirectory(targetDir, { policyTier })
    const machineOutput = Boolean(args.json) || !isInteractiveTty()

    if (machineOutput) {
      writeOut(JSON.stringify({ targetDir, ...report }, null, 2))
      if (report.blocked) process.exitCode = 2
      return
    }

    writeOut(`\nSCALE Skill Audit — ${report.targetId} (${report.verdict.toUpperCase()})`)
    writeOut(`  Path       : ${targetDir}`)
    writeOut(`  Trust      : ${report.trustScore}/100 | Risk: ${report.riskLevel} | Files: ${report.filesScanned}`)
    writeOut(`  Merkle Hash: ${report.merkleHash}`)
    writeOut(`  Summary    : ${report.humanSummary}`)
    if (report.findings.length > 0) {
      writeOut('\nFindings:')
      for (const f of report.findings) {
        writeOut(`  [${f.severity.toUpperCase()}/${f.confirmedBy}] ${f.ruleId} @ ${f.file}:${f.line}`)
        writeOut(`    ${f.title}: ${f.detail}`)
        writeOut(`    -> ${f.recommendation}`)
      }
    }
    writeOut('')
    if (report.blocked) process.exitCode = 2
  },
})

export const securityAuditMcpCommand = defineCommand({
  meta: {
    name: 'audit-mcp',
    description: 'Read-only discovery and zero-plaintext security audit of MCP servers across connected AI hosts',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Target project directory' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON report' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const servers = discoverHostMcpServers({ projectDir })
    const criticalCount = servers.filter(s => s.riskLevel === 'critical').length
    const highCount = servers.filter(s => s.riskLevel === 'high').length
    const machineOutput = Boolean(args.json) || !isInteractiveTty()

    if (machineOutput) {
      writeOut(JSON.stringify({
        ok: criticalCount === 0 && highCount === 0,
        projectDir,
        total: servers.length,
        criticalCount,
        highCount,
        servers,
      }, null, 2))
      if (criticalCount > 0) process.exitCode = 2
      return
    }

    writeOut(`\nSCALE MCP Security Audit — ${servers.length} server(s) discovered (critical=${criticalCount}, high=${highCount})\n`)
    if (servers.length === 0) {
      writeOut('  No host or project MCP server configurations detected.\n')
      return
    }
    for (const s of servers) {
      writeOut(`  [${s.riskLevel.toUpperCase()}] ${s.hostId}:${s.serverId} (${s.transport})`)
      writeOut(`    Config : ${s.configPath}`)
      writeOut(`    Target : ${s.url ?? [s.command, ...(s.args ?? [])].filter(Boolean).join(' ')}`)
      if (s.envKeys.length > 0) {
        writeOut(`    EnvKeys: ${s.envKeys.join(', ')} (${s.envAudit.summary})`)
      }
      for (const f of s.envAudit.findings) {
        writeOut(`    - [${f.severity.toUpperCase()}] ${f.key}: ${f.reason} -> ${f.recommendation}`)
      }
    }
    writeOut('')
    if (criticalCount > 0) process.exitCode = 2
  },
})

export const securityHealCommand = defineCommand({
  meta: {
    name: 'heal',
    description: 'Preview or execute L1/L2 security self-heal (Vault v2 migration, MCP plaintext secret vaulting, Shield hooks) and optional L3 quarantine',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Target project directory' },
    apply: { type: 'boolean', default: false, description: 'Apply heal actions (dry-run preview by default)' },
    quarantine: { type: 'boolean', default: false, description: 'Enable L3 emergency quarantine of confirmed poisoned Skills (requires --apply)' },
    checks: { type: 'string', default: '', description: 'Optional comma-separated security check IDs to heal' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const checkIds = String(args.checks ?? '').split(',').map(s => s.trim()).filter(Boolean)
    const machineOutput = Boolean(args.json) || !isInteractiveTty()

    if (!args.apply) {
      const plan = previewSecuritySelfHealPlan({
        projectDir,
        ...(checkIds.length > 0 ? { checkIds } : {}),
      })
      if (machineOutput) {
        writeOut(JSON.stringify({ dryRun: true, ...plan }, null, 2))
        return
      }
      writeOut(`\nSCALE Security Self-Heal Preview (dry-run, pass --apply to execute)`)
      writeOut(`  Score: ${plan.beforeScore}/100 -> ~${plan.estimatedAfterScore}/100 (tier=${plan.policyTier})\n`)
      if (plan.planItems.length === 0) {
        writeOut('  No L1/L2 auto-heal actions pending.')
      } else {
        for (const item of plan.planItems) {
          writeOut(`  [${item.tier}] ${item.title}: ${item.effectSummary}${item.backupRequired ? ' (auto-backup)' : ''}`)
        }
      }
      if (plan.l3EmergencyItems.length > 0) {
        writeOut('\n  L3 Emergency / Manual Items (pass --apply --quarantine to isolate poisoned skills):')
        for (const item of plan.l3EmergencyItems) {
          writeOut(`  [L3] ${item.title}: ${item.summary}`)
        }
      }
      writeOut('')
      return
    }

    const result = runSecuritySelfHeal({
      projectDir,
      allowL3Quarantine: Boolean(args.quarantine),
      ...(checkIds.length > 0 ? { checkIds } : {}),
    })
    if (machineOutput) {
      writeOut(JSON.stringify(result, null, 2))
      if (!result.ok) process.exitCode = 2
      return
    }

    writeOut(`\nSCALE Security Self-Heal Complete`)
    writeOut(`  Score      : ${result.beforeScore}/100 -> ${result.afterScore}/100`)
    writeOut(`  Healed     : ${result.healedChecks.join(', ') || 'none'}`)
    writeOut(`  Vault Mig  : ${result.migratedVaultEntries} v1 entry(ies) · MCP Secrets Vaulted: ${result.migratedMcpSecrets}`)
    if (result.backupPaths.length > 0) {
      writeOut(`  Backups    : ${result.backupPaths.join(', ')}`)
    }
    if (result.incidentReport) {
      writeOut(`  L3 Incident: ${result.incidentReport.incidentId} (${result.incidentReport.evidenceFilePath})`)
    }
    writeOut('')
    if (!result.ok) process.exitCode = 2
  },
})

export const securityPolicyCommand = defineCommand({
  meta: {
    name: 'policy',
    description: 'Inspect or update the workspace security policy tier (standard | strict | air-gapped)',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Target project directory' },
    tier: { type: 'string', default: '', description: 'Set policy tier: standard | strict | air-gapped' },
    'anti-telemetry': { type: 'string', default: '', description: 'Toggle anti-telemetry: on | off' },
    'auto-heal-l1': { type: 'string', default: '', description: 'Toggle L1 auto-heal: on | off' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const requestedTier = String(args.tier ?? '').trim()
    const tier = requestedTier ? parsePolicyTier(requestedTier) : undefined
    if (requestedTier && !tier) {
      writeOut(`Invalid --tier "${requestedTier}". Allowed: standard | strict | air-gapped`)
      process.exitCode = 1
      return
    }
    const antiTelemetry = String(args['anti-telemetry'] ?? '').trim()
      ? parseOptionalBool(args['anti-telemetry'])
      : undefined
    const autoHealL1 = String(args['auto-heal-l1'] ?? '').trim()
      ? parseOptionalBool(args['auto-heal-l1'])
      : undefined

    const hasMutation = tier !== undefined || antiTelemetry !== undefined || autoHealL1 !== undefined
    const machineOutput = Boolean(args.json) || !isInteractiveTty()

    if (hasMutation) {
      const updated = writeSecurityPolicy(
        projectDir,
        {
          ...(tier !== undefined ? { tier } : {}),
          ...(antiTelemetry !== undefined ? { antiTelemetry } : {}),
          ...(autoHealL1 !== undefined ? { autoHealL1 } : {}),
        },
        { actor: 'cli' },
      )
      if (machineOutput) {
        writeOut(JSON.stringify({ ok: true, updated: true, ...updated }, null, 2))
        return
      }
      writeOut(`Updated security policy (${updated.path}): tier=${updated.policy.tier}, antiTelemetry=${updated.policy.antiTelemetry}, autoHealL1=${updated.policy.autoHealL1}`)
      return
    }

    const current = readSecurityPolicy(projectDir)
    if (machineOutput) {
      writeOut(JSON.stringify({ ok: true, updated: false, policy: current }, null, 2))
      return
    }
    writeOut(`SCALE Security Policy: tier=${current.tier} | antiTelemetry=${current.antiTelemetry ? 'on' : 'off'} | autoHealL1=${current.autoHealL1 ? 'on' : 'off'} | quarantineRetentionDays=${current.quarantineRetentionDays}`)
  },
})

export const securityQuarantineCommand = defineCommand({
  meta: {
    name: 'quarantine',
    description: 'Inspect, release, purge, or prune quarantined external assets (~/.scale/quarantine)',
  },
  args: {
    action: { type: 'positional', default: 'list', description: 'Action: list | release | purge | prune' },
    id: { type: 'string', default: '', description: 'Quarantine record ID (for release / purge)' },
    target: { type: 'string', default: '', description: 'Target directory to restore files into (for release)' },
    overwrite: { type: 'boolean', default: false, description: 'Allow overwriting existing target directory on release' },
    days: { type: 'string', default: '30', description: 'Retention days for prune action (default 30)' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  async run({ args }) {
    const action = String(args.action ?? 'list').trim().toLowerCase()
    const machineOutput = Boolean(args.json) || !isInteractiveTty()

    if (action === 'list') {
      const records = listQuarantineRecords()
      if (machineOutput) {
        writeOut(JSON.stringify({ ok: true, count: records.length, records }, null, 2))
        return
      }
      writeOut(`\nSCALE Security Quarantine (${records.length} record(s))\n`)
      for (const r of records) {
        writeOut(`  - ${r.quarantineId} [${r.kind}/${r.verdict}] score=${r.trustScore} files=${r.filesCount} @ ${r.quarantinedAt}`)
        writeOut(`    Reason: ${r.reason}`)
      }
      writeOut('')
      return
    }

    if (action === 'release') {
      const id = String(args.id ?? '').trim()
      const targetDir = String(args.target ?? '').trim()
      if (!id || !targetDir) {
        writeOut('Missing --id or --target for quarantine release.')
        process.exitCode = 1
        return
      }
      const res = releaseQuarantineRecord(id, { targetDir, overwrite: Boolean(args.overwrite) })
      if (machineOutput) {
        writeOut(JSON.stringify(res, null, 2))
      } else {
        writeOut(res.ok ? `Released ${id} -> ${res.targetDir} (${res.filesRestored} files)` : `Release failed: ${res.error}`)
      }
      if (!res.ok) process.exitCode = 1
      return
    }

    if (action === 'purge') {
      const id = String(args.id ?? '').trim()
      if (!id) {
        writeOut('Missing --id for quarantine purge.')
        process.exitCode = 1
        return
      }
      const ok = purgeQuarantineRecord(id)
      if (machineOutput) {
        writeOut(JSON.stringify({ ok, quarantineId: id }, null, 2))
      } else {
        writeOut(ok ? `Purged quarantine record ${id}` : `Quarantine record not found: ${id}`)
      }
      if (!ok) process.exitCode = 1
      return
    }

    if (action === 'prune') {
      const days = Math.max(1, Number(args.days) || 30)
      const pruned = pruneExpiredQuarantine(days)
      if (machineOutput) {
        writeOut(JSON.stringify({ ok: true, pruned, maxAgeDays: days }, null, 2))
      } else {
        writeOut(`Pruned ${pruned} expired quarantine record(s) older than ${days} days.`)
      }
      return
    }

    writeOut(`Unknown quarantine action "${action}". Allowed: list | release | purge | prune`)
    process.exitCode = 1
  },
})

export const securityCommand = defineCommand({
  meta: {
    name: 'security',
    description: 'Enterprise zero-trust security verification, supply-chain audit, L1-L3 self-heal, and quarantine management',
  },
  subCommands: {
    verify: securityVerifyCommand,
    scan: securityScanCommand,
    'audit-skill': securityAuditSkillCommand,
    'audit-mcp': securityAuditMcpCommand,
    heal: securityHealCommand,
    policy: securityPolicyCommand,
    quarantine: securityQuarantineCommand,
  },
})
