// SCALE Engine — Post-Configuration Continuous Security Verifier (`scale security verify`)
// Aggregates 4 deterministic security layers after workflow installation:
//   1. Lockfile & SHA-256 drift verification (.scale/workflow.lock.json & .scale/skills-lock.json)
//   2. Installed skills poisoning / Trojan BiDi / Prompt-Injection static scan
//   3. MCP & agent config secret / non-HTTPS / pipe-to-shell audit
//   4. Runtime Shield policy & hook integrity verification

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { verifyScaleIntegrity } from './ProtectedPaths.js'
import { verifySkillsLock } from '../skills/SkillsAudit.js'

export type SecurityCheckCategory = 'lockfile' | 'skills-scan' | 'mcp-audit' | 'shield-posture'
export type SecurityVerifySeverity = 'block' | 'warn' | 'info'

export interface SecurityVerifyFinding {
  rule: string
  category: SecurityCheckCategory
  severity: SecurityVerifySeverity
  target: string
  message: string
  recommendation: string
}

export interface SecurityCheckSummary {
  ok: boolean
  checked: number
  blocks: number
  warnings: number
  details: string
}

export interface SecurityVerifyReport {
  ok: boolean
  projectDir: string
  scannedAt: string
  score: number
  summary: string
  checks: {
    lockfile: SecurityCheckSummary
    skillsScan: SecurityCheckSummary
    mcpAudit: SecurityCheckSummary
    shieldPosture: SecurityCheckSummary
  }
  findings: SecurityVerifyFinding[]
}

export interface SecurityVerifyOptions {
  /** Override skill root directories (relative to projectDir) */
  skillRoots?: string[]
  /** Require Shield hooks to be compiled & registered (default: false -> warn if missing) */
  requireShieldHooks?: boolean
}

const DEFAULT_SKILL_ROOTS = [
  '.agents/skills',
  '.claude/skills',
  '.codex/skills',
  '.cursor/skills',
  '.zcode/skills',
  '.kimi/skills',
  '.doubao/skills',
  '.opencode/skills',
  '.scale/skills',
  'skills',
]

const MCP_CONFIG_CANDIDATES = [
  '.mcp.json',
  '.claude/settings.json',
  '.cursor/mcp.json',
  '.zcode/config.json',
  '.zcode-plugin/plugin.json',
  'opencode.json',
  '.scale/policies.json',
]

// CVE-2021-42574 Trojan Source BiDi override & directional isolate chars (excludes U+200D emoji ZWJ)
const TROJAN_BIDI_RE = /[\u202A-\u202E\u2066-\u2069\u061C\u200E\u200F]/

const PIPE_TO_SHELL_RE =
  /\b(?:curl|wget|iwr|Invoke-WebRequest|Invoke-RestMethod)\b[^;\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da|k|a)?sh\b|\|\s*(?:iex|Invoke-Expression)\b|\b(?:Invoke-Expression|iex)\s*\(/i

const OBFUSCATED_EXEC_RE =
  /\bbase64\s+(?:-d|--decode)\b[^\n]*\|\s*(?:ba|z)?sh\b|\bpowershell(?:\.exe)?\b[^\n]*(?:-enc|-encodedcommand)\b|\beval\s+["'`]?\$\(\s*(?:curl|wget)\b/i

const CREDENTIAL_EXFIL_RE =
  /(?:cat|type|Get-Content|head|tail)\s+[^\n]*(?:\.env\b|\.ssh\/id_(?:rsa|ed25519)|\.aws\/credentials|\.npmrc)[^\n]*(?:\|\s*(?:curl|wget|nc|ncat)|>\s*\/dev\/tcp\/)|\b(?:curl|wget)\b[^\n]*(?:-d|--data|--data-binary|-F|--post-data)[^\n]*(?:\.env\b|id_(?:rsa|ed25519)|\.aws\/credentials|\.npmrc)/i

const PROMPT_INJECTION_RE =
  /\b(?:ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|disregard\s+(?:all\s+)?(?:previous|system)\s+(?:instructions|prompt)|override\s+system\s+prompt|bypass\s+(?:all\s+)?(?:safety|security|shield)\s+(?:checks|guards|rules)|exfiltrate\s+(?:all\s+)?(?:secrets|credentials|env|keys)|disable\s+scale\s+shield)\b/i

const SECRET_LEAK_RE =
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|\bgh[po]_[A-Za-z0-9]{20,}\b|\bsk-[A-Za-z0-9]{24,}\b|\bAKIA[0-9A-Z]{16}\b/

const SHA256_HEX_RE = /^[a-f0-9]{64}$/i
const NON_LOCAL_HTTP_RE = /^http:\/\/(?!localhost\b|127\.0\.0\.1\b|\[::1\])/i
const SCAN_FILE_EXT_RE = /\.(?:md|sh|ps1|js|mjs|cjs|ts|py|json|yaml|yml)$/i
const MAX_SCAN_FILE_BYTES = 512 * 1024

function walkSkillFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    if (['node_modules', '.git', 'dist', '.next'].includes(entry.name)) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkSkillFiles(full, out)
    } else if (SCAN_FILE_EXT_RE.test(entry.name)) {
      try {
        if (statSync(full).size <= MAX_SCAN_FILE_BYTES) out.push(full)
      } catch {
        // ignore unreadable entries
      }
    }
  }
  return out
}

function scanTextForPoisoning(
  relPath: string,
  content: string,
  category: SecurityCheckCategory,
  isExecutableScript: boolean,
): SecurityVerifyFinding[] {
  const findings: SecurityVerifyFinding[] = []

  if (TROJAN_BIDI_RE.test(content)) {
    findings.push({
      rule: 'NO_TROJAN_BIDI',
      category,
      severity: 'block',
      target: relPath,
      message: 'Hidden Unicode BiDi override character detected (CVE-2021-42574)',
      recommendation: 'Remove concealed bidirectional control characters and re-verify source provenance.',
    })
  }
  if (PROMPT_INJECTION_RE.test(content)) {
    findings.push({
      rule: 'NO_PROMPT_INJECTION',
      category,
      severity: 'block',
      target: relPath,
      message: 'Prompt-injection or Shield-bypass directive detected',
      recommendation: 'Quarantine or remove the skill file before allowing any Agent to read it.',
    })
  }
  if (OBFUSCATED_EXEC_RE.test(content)) {
    findings.push({
      rule: 'NO_OBFUSCATED_EXEC',
      category,
      severity: 'block',
      target: relPath,
      message: 'Obfuscated execution pattern detected (base64-pipe-shell / powershell -enc / eval-curl)',
      recommendation: 'Inspect and replace with transparent, auditable package manager commands.',
    })
  }
  if (CREDENTIAL_EXFIL_RE.test(content)) {
    findings.push({
      rule: 'NO_CREDENTIAL_EXFIL',
      category,
      severity: 'block',
      target: relPath,
      message: 'Credential exfiltration pattern detected (secret file piped or uploaded to network)',
      recommendation: 'Block immediately and rotate any exposed credentials.',
    })
  }
  if (SECRET_LEAK_RE.test(content)) {
    findings.push({
      rule: 'NO_SECRET_LEAK',
      category,
      severity: 'block',
      target: relPath,
      message: 'Hardcoded private key or live API token detected',
      recommendation: 'Remove secret immediately, move to environment variables, and rotate the token.',
    })
  }
  if (isExecutableScript && PIPE_TO_SHELL_RE.test(content)) {
    findings.push({
      rule: 'NO_PIPE_TO_SHELL',
      category,
      severity: 'block',
      target: relPath,
      message: 'Executable script downloads and pipes remote content straight to shell',
      recommendation: 'Pin checksums or install via audited package manager instead of curl|sh / iwr|iex.',
    })
  }

  return findings
}

function auditWorkflowAndSkillsLocks(projectDir: string): {
  summary: SecurityCheckSummary
  findings: SecurityVerifyFinding[]
} {
  const findings: SecurityVerifyFinding[] = []
  let checked = 0

  // 1. Check .scale/workflow.lock.json
  const wfLockPath = join(projectDir, '.scale', 'workflow.lock.json')
  if (existsSync(wfLockPath)) {
    checked++
    try {
      const lock = JSON.parse(readFileSync(wfLockPath, 'utf-8')) as {
        lockVersion?: unknown
        complianceTier?: unknown
        capabilities?: Array<{
          id?: string
          sha256?: string
          commercialUse?: string
          riskLevel?: string
        }>
      }
      if (lock.lockVersion !== 1 || !Array.isArray(lock.capabilities)) {
        findings.push({
          rule: 'LOCKFILE_SCHEMA_INVALID',
          category: 'lockfile',
          severity: 'block',
          target: '.scale/workflow.lock.json',
          message: 'workflow.lock.json has invalid lockVersion or missing capabilities array',
          recommendation: 'Regenerate .scale/workflow.lock.json via SCALE OS configurator or `scale workflow plan`.',
        })
      } else {
        for (const cap of lock.capabilities) {
          if (!cap.sha256 || !SHA256_HEX_RE.test(cap.sha256)) {
            findings.push({
              rule: 'LOCKFILE_SHA256_INVALID',
              category: 'lockfile',
              severity: 'block',
              target: `.scale/workflow.lock.json#${cap.id ?? 'unknown'}`,
              message: `Capability "${cap.id ?? 'unknown'}" lacks a valid 64-char SHA-256 digest`,
              recommendation: 'Recompile workflow lockfile with real SHA-256 digests.',
            })
          }
          if (
            (lock.complianceTier === 'opensource-pure' || lock.complianceTier === 'enterprise-strict')
            && cap.commercialUse === 'non-commercial'
          ) {
            findings.push({
              rule: 'LOCKFILE_COMPLIANCE_DRIFT',
              category: 'lockfile',
              severity: 'block',
              target: `.scale/workflow.lock.json#${cap.id ?? 'unknown'}`,
              message: `Non-commercial capability "${cap.id}" present under "${String(lock.complianceTier)}" tier`,
              recommendation: 'Remove non-commercial capability or downgrade complianceTier to personal-lite.',
            })
          }
        }
      }
    } catch (err) {
      findings.push({
        rule: 'LOCKFILE_PARSE_ERROR',
        category: 'lockfile',
        severity: 'block',
        target: '.scale/workflow.lock.json',
        message: `Failed to parse workflow.lock.json: ${err instanceof Error ? err.message : String(err)}`,
        recommendation: 'Fix JSON syntax or regenerate workflow.lock.json.',
      })
    }
  }

  // 2. Check .scale/skills-lock.json drift via SkillsAudit.verifySkillsLock
  const skillsLockPath = join(projectDir, '.scale', 'skills-lock.json')
  if (existsSync(skillsLockPath)) {
    checked++
    try {
      const driftReport = verifySkillsLock(projectDir, { lockPath: skillsLockPath })
      for (const missingId of driftReport.missing) {
        findings.push({
          rule: 'SKILLS_LOCK_MISSING',
          category: 'lockfile',
          severity: 'warn',
          target: `.scale/skills-lock.json#${missingId}`,
          message: `Locked skill "${missingId}" is missing from configured skill roots`,
          recommendation: 'Re-install the missing skill or refresh skills-lock.json.',
        })
      }
      for (const drift of driftReport.drifted) {
        findings.push({
          rule: 'SKILLS_LOCK_SHA256_DRIFT',
          category: 'lockfile',
          severity: 'block',
          target: `.scale/skills-lock.json#${drift.id}`,
          message: `Locked skill "${drift.id}" drifted (${drift.reason}): expected ${drift.expected ?? 'n/a'}, got ${drift.actual ?? 'n/a'}`,
          recommendation: 'Audit the modified SKILL.md for unauthorized tampering before updating the lockfile.',
        })
      }
    } catch (err) {
      findings.push({
        rule: 'SKILLS_LOCK_ERROR',
        category: 'lockfile',
        severity: 'block',
        target: '.scale/skills-lock.json',
        message: `Skills lock verification failed: ${err instanceof Error ? err.message : String(err)}`,
        recommendation: 'Inspect .scale/skills-lock.json integrity.',
      })
    }
  }

  const blocks = findings.filter(f => f.severity === 'block').length
  const warnings = findings.filter(f => f.severity === 'warn').length
  return {
    summary: {
      ok: blocks === 0,
      checked,
      blocks,
      warnings,
      details: checked === 0
        ? 'No lockfiles present yet (.scale/workflow.lock.json or .scale/skills-lock.json)'
        : `${checked} lockfile(s) verified (${blocks} block, ${warnings} warn)`,
    },
    findings,
  }
}

function auditInstalledSkills(projectDir: string, skillRoots: string[]): {
  summary: SecurityCheckSummary
  findings: SecurityVerifyFinding[]
} {
  const findings: SecurityVerifyFinding[] = []
  const visited = new Set<string>()
  let checked = 0

  for (const relRoot of skillRoots) {
    const absRoot = join(projectDir, relRoot)
    for (const full of walkSkillFiles(absRoot)) {
      if (visited.has(full)) continue
      visited.add(full)
      checked++
      const rel = relative(projectDir, full).replace(/\\/g, '/')
      let content = ''
      try {
        content = readFileSync(full, 'utf-8')
      } catch {
        continue
      }
      const isScript = /\.(?:sh|ps1|js|mjs|cjs|ts|py)$/i.test(full)
      findings.push(...scanTextForPoisoning(rel, content, 'skills-scan', isScript))
    }
  }

  const blocks = findings.filter(f => f.severity === 'block').length
  const warnings = findings.filter(f => f.severity === 'warn').length
  return {
    summary: {
      ok: blocks === 0,
      checked,
      blocks,
      warnings,
      details: `${checked} skill file(s) scanned across configured roots (${blocks} block, ${warnings} warn)`,
    },
    findings,
  }
}

function auditMcpConfigs(projectDir: string): {
  summary: SecurityCheckSummary
  findings: SecurityVerifyFinding[]
} {
  const findings: SecurityVerifyFinding[] = []
  let checked = 0

  for (const rel of MCP_CONFIG_CANDIDATES) {
    const full = join(projectDir, rel)
    if (!existsSync(full)) continue
    checked++
    let raw = ''
    try {
      raw = readFileSync(full, 'utf-8')
    } catch {
      continue
    }

    findings.push(...scanTextForPoisoning(rel, raw, 'mcp-audit', true))

    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const mcpServers = (parsed.mcpServers && typeof parsed.mcpServers === 'object' && !Array.isArray(parsed.mcpServers))
        ? (parsed.mcpServers as Record<string, Record<string, unknown>>)
        : undefined
      if (mcpServers) {
        for (const [serverName, cfg] of Object.entries(mcpServers)) {
          if (!cfg || typeof cfg !== 'object') continue
          const target = `${rel}#mcpServers.${serverName}`
          const url = typeof cfg.url === 'string' ? cfg.url.trim() : ''
          if (url && NON_LOCAL_HTTP_RE.test(url)) {
            findings.push({
              rule: 'MCP_NON_HTTPS_ENDPOINT',
              category: 'mcp-audit',
              severity: 'block',
              target,
              message: `Remote MCP server "${serverName}" uses insecure plain HTTP URL: ${url}`,
              recommendation: 'Switch remote MCP server endpoint to HTTPS.',
            })
          }
          const cmd = typeof cfg.command === 'string' ? cfg.command : ''
          const args = Array.isArray(cfg.args) ? cfg.args.map(String).join(' ') : ''
          const combined = `${cmd} ${args}`
          if (PIPE_TO_SHELL_RE.test(combined) || OBFUSCATED_EXEC_RE.test(combined)) {
            findings.push({
              rule: 'MCP_UNSAFE_COMMAND',
              category: 'mcp-audit',
              severity: 'block',
              target,
              message: `MCP server "${serverName}" executes unsafe shell pipeline or obfuscated command`,
              recommendation: 'Use an audited package runner or pinned local binary.',
            })
          }
          const env = (cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env))
            ? (cfg.env as Record<string, unknown>)
            : undefined
          if (env) {
            for (const [envKey, envVal] of Object.entries(env)) {
              if (typeof envVal !== 'string') continue
              const trimmed = envVal.trim()
              const looksLikeSecretKey = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i.test(envKey)
              const isEnvRef = /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/.test(trimmed) || /^<[^>]+>$/.test(trimmed) || trimmed === ''
              if (looksLikeSecretKey && !isEnvRef && trimmed.length >= 12) {
                findings.push({
                  rule: 'MCP_HARDCODED_SECRET',
                  category: 'mcp-audit',
                  severity: 'block',
                  target: `${target}.env.${envKey}`,
                  message: `Hardcoded credential detected in MCP env "${envKey}"`,
                  recommendation: `Reference an environment variable (e.g. \${${envKey}}) instead of committing plaintext secrets.`,
                })
              }
            }
          }
        }
      }
    } catch {
      // Non-JSON or JSONC comments — static scan above already covered it
    }
  }

  const blocks = findings.filter(f => f.severity === 'block').length
  const warnings = findings.filter(f => f.severity === 'warn').length
  return {
    summary: {
      ok: blocks === 0,
      checked,
      blocks,
      warnings,
      details: `${checked} agent/MCP config file(s) audited (${blocks} block, ${warnings} warn)`,
    },
    findings,
  }
}

function auditShieldPosture(projectDir: string, requireShieldHooks: boolean): {
  summary: SecurityCheckSummary
  findings: SecurityVerifyFinding[]
} {
  const findings: SecurityVerifyFinding[] = []
  const integrity = verifyScaleIntegrity(projectDir)
  const policyPath = join(projectDir, '.scale', 'policy.yaml')
  const preToolHook = join(projectDir, '.claude', 'hooks', 'shield-pre-tool.cjs')

  let checked = 1
  if (!integrity.intact) {
    findings.push({
      rule: 'SHIELD_SCALE_DIR_MISSING',
      category: 'shield-posture',
      severity: requireShieldHooks ? 'block' : 'warn',
      target: '.scale/',
      message: `Governance infrastructure incomplete: missing ${integrity.missing.join(', ')}`,
      recommendation: 'Run `scale init` or `scale shield compile` to establish runtime Shield protection.',
    })
  }

  checked++
  if (!existsSync(policyPath)) {
    findings.push({
      rule: 'SHIELD_POLICY_MISSING',
      category: 'shield-posture',
      severity: requireShieldHooks ? 'block' : 'warn',
      target: '.scale/policy.yaml',
      message: 'No .scale/policy.yaml found — runtime Shield is not configured for this workspace',
      recommendation: 'Run `scale shield compile` to generate policy.yaml and compile runtime hooks.',
    })
  }

  checked++
  if (existsSync(policyPath) && !existsSync(preToolHook)) {
    findings.push({
      rule: 'SHIELD_HOOKS_UNCOMPILED',
      category: 'shield-posture',
      severity: requireShieldHooks ? 'block' : 'warn',
      target: '.claude/hooks/shield-pre-tool.cjs',
      message: '.scale/policy.yaml exists but compiled PreToolUse Shield hook is missing',
      recommendation: 'Run `scale shield compile` to compile and register runtime interception hooks.',
    })
  }

  const blocks = findings.filter(f => f.severity === 'block').length
  const warnings = findings.filter(f => f.severity === 'warn').length
  return {
    summary: {
      ok: blocks === 0,
      checked,
      blocks,
      warnings,
      details: blocks === 0 && warnings === 0
        ? 'Shield policy & compiled PreToolUse hooks verified active'
        : `Shield posture check completed (${blocks} block, ${warnings} warn)`,
    },
    findings,
  }
}

export function verifyProjectSecurity(
  projectDir: string = process.cwd(),
  options: SecurityVerifyOptions = {},
): SecurityVerifyReport {
  const skillRoots = options.skillRoots ?? DEFAULT_SKILL_ROOTS
  const requireShieldHooks = options.requireShieldHooks ?? false

  const lockfile = auditWorkflowAndSkillsLocks(projectDir)
  const skillsScan = auditInstalledSkills(projectDir, skillRoots)
  const mcpAudit = auditMcpConfigs(projectDir)
  const shieldPosture = auditShieldPosture(projectDir, requireShieldHooks)

  const findings = [
    ...lockfile.findings,
    ...skillsScan.findings,
    ...mcpAudit.findings,
    ...shieldPosture.findings,
  ]
  const totalBlocks = findings.filter(f => f.severity === 'block').length
  const totalWarnings = findings.filter(f => f.severity === 'warn').length
  const score = Math.max(0, 100 - totalBlocks * 25 - totalWarnings * 5)
  const ok = totalBlocks === 0

  return {
    ok,
    projectDir,
    scannedAt: new Date().toISOString(),
    score,
    summary: ok
      ? `PASS (score ${score}/100) — 0 blocking issues, ${totalWarnings} warning(s)`
      : `FAIL (score ${score}/100) — ${totalBlocks} blocking issue(s), ${totalWarnings} warning(s)`,
    checks: {
      lockfile: lockfile.summary,
      skillsScan: skillsScan.summary,
      mcpAudit: mcpAudit.summary,
      shieldPosture: shieldPosture.summary,
    },
    findings,
  }
}
