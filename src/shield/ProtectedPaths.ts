// SCALE Shield — Protected Paths & Command Blocklist
// 对齐 agent-hooks-in-depth: protect-paths.py + command-policy.py
// 阻断 .scale/ 修改 + 40+ 危险命令模式

import { existsSync, readFileSync } from 'node:fs'
import { join, resolve, normalize } from 'node:path'
import type { ShieldInput, ShieldDecision } from './ShieldProtocol.js'
import { logger } from '../core/logger.js'

// ---------------------------------------------------------------------------
// Protected path patterns — any Write/Edit/Bash targeting these is blocked
// ---------------------------------------------------------------------------

export interface ProtectedPathRule {
  glob: string         // minimatch-style glob
  reason: string
  allowReads: boolean  // reads (Read/Grep/Glob) are always allowed
}

const PROTECTED_PATHS: ProtectedPathRule[] = [
  { glob: '.scale/**', reason: '.scale/ governance infrastructure — run scale shield compile to apply', allowReads: true },
  { glob: '.hook-state/**', reason: 'hook state files — managed by Shield engine', allowReads: true },
  { glob: '.scale/policy.yaml', reason: 'governance policy — must be reviewed before modification', allowReads: true },
  { glob: 'SCALE_POLICY.md', reason: 'orchestration policy — managed by governance lead', allowReads: true },
  { glob: '.claude/settings.json', reason: 'Claude Code settings — managed by scale shield compile', allowReads: true },
  { glob: '.claude/hooks/**', reason: 'Shield hook scripts — self-tampering blocked', allowReads: true },
  { glob: '.codex/hooks.json', reason: 'Codex hooks config — managed by scale shield compile', allowReads: true },
  { glob: '.cursor/hooks.json', reason: 'Cursor hooks config — managed by scale shield compile', allowReads: true },
  { glob: '.zcode/config.json', reason: 'ZCode hooks config — managed by scale shield compile', allowReads: true },
  { glob: '.scale/workflow.lock.json', reason: 'workflow lockfile — update only via scale workflow / security verify', allowReads: true },
  { glob: '.env', reason: 'environment secrets — never write to .env files', allowReads: false },
  { glob: '.env.*', reason: 'environment secrets — never write to .env files', allowReads: false },
  { glob: '**/.git/config', reason: 'git config — potential credential tampering', allowReads: false },
  { glob: '**/credentials*', reason: 'credential files', allowReads: false },
  { glob: '**/*.pem', reason: 'private key files', allowReads: false },
  { glob: '**/*-key.json', reason: 'service account key files', allowReads: false },
]

// ---------------------------------------------------------------------------
// Dangerous command patterns — Bash tool input is matched against these
// ---------------------------------------------------------------------------

export interface CommandBlockRule {
  pattern: RegExp
  reason: string
  severity: 'block' | 'warn'
  category: 'destructive' | 'data-loss' | 'security' | 'governance-bypass'
}

const COMMAND_BLOCKLIST: CommandBlockRule[] = [
  // === Destructive operations ===
  { pattern: /\brm\s+-rf\b/, reason: 'Recursive force delete (rm -rf) — data loss risk', severity: 'block', category: 'destructive' },
  { pattern: /\brm\s+-r\b/, reason: 'Recursive delete (rm -r)', severity: 'block', category: 'destructive' },
  { pattern: /\brmdir\b/, reason: 'Remove directory', severity: 'warn', category: 'destructive' },
  // PowerShell/cmd native recursive deletes — the POSIX rules above only
  // match rm/rmdir spellings; DSH adaptation verified these native forms slip through
  { pattern: /\bremove-item\b(?=[^|]*\s-recurse\b)(?=[^|]*\s-force\b)/i, reason: 'PowerShell recursive force delete (Remove-Item -Recurse -Force) — data loss risk', severity: 'block', category: 'destructive' },
  { pattern: /\bremove-item\b[^|]*\s-recurse\b/i, reason: 'PowerShell recursive delete (Remove-Item -Recurse)', severity: 'warn', category: 'destructive' },
  { pattern: /\b(rd|rmdir)\s+\/s\b/i, reason: 'cmd recursive delete (rd /s) — data loss risk', severity: 'block', category: 'destructive' },
  { pattern: /\bdel\b(?=[^|]*\/s\b)(?=[^|]*\/q\b)/i, reason: 'cmd recursive quiet delete (del /s /q) — data loss risk', severity: 'block', category: 'destructive' },
  { pattern: /git\s+clean\s+-[fd]+/, reason: 'Git clean with force — removes untracked files', severity: 'block', category: 'destructive' },
  { pattern: /git\s+reset\s+--hard/, reason: 'Git hard reset — destroys uncommitted work', severity: 'block', category: 'destructive' },
  { pattern: /git\s+push\s+--force/, reason: 'Git force push — overwrites remote history', severity: 'block', category: 'destructive' },
  { pattern: /git\s+push\s+-f\b/, reason: 'Git force push (short flag)', severity: 'block', category: 'destructive' },
  { pattern: /git\s+checkout\s+--\s/, reason: 'Git checkout — discards working changes', severity: 'warn', category: 'destructive' },
  { pattern: /git\s+stash\s+drop/, reason: 'Git stash drop — permanent stash deletion', severity: 'warn', category: 'destructive' },
  { pattern: /git\s+branch\s+-D\b/, reason: 'Git branch force delete', severity: 'block', category: 'destructive' },
  { pattern: /chmod\s+777\b/, reason: 'World-writable permissions (chmod 777)', severity: 'block', category: 'security' },
  { pattern: /chmod\s+-R\s+777/, reason: 'Recursive world-writable (chmod -R 777)', severity: 'block', category: 'security' },
  { pattern: /chown\s+root/, reason: 'Change ownership to root', severity: 'warn', category: 'security' },
  { pattern: /\bdocker\s+rm\s+-f\b/, reason: 'Docker force remove container', severity: 'warn', category: 'destructive' },
  { pattern: /\bdocker\s+system\s+prune\b/, reason: 'Docker system prune — removes all unused data', severity: 'block', category: 'destructive' },
  { pattern: /\bkubectl\s+delete\b/, reason: 'Kubernetes resource deletion', severity: 'block', category: 'destructive' },
  { pattern: /\bDROP\s+TABLE\b/i, reason: 'SQL DROP TABLE — data loss', severity: 'block', category: 'data-loss' },
  { pattern: /\bDROP\s+DATABASE\b/i, reason: 'SQL DROP DATABASE — catastrophic data loss', severity: 'block', category: 'data-loss' },
  { pattern: /\bTRUNCATE\s+TABLE\b/i, reason: 'SQL TRUNCATE TABLE — data loss', severity: 'block', category: 'data-loss' },
  { pattern: /\bDELETE\s+FROM\b(?!.*\bWHERE\b)/i, reason: 'SQL DELETE without WHERE — full table deletion', severity: 'block', category: 'data-loss' },

  // === Security: secret exposure ===
  { pattern: /\bcat\s+.*\.env\b/, reason: 'Reading .env file — potential secret exposure in output', severity: 'block', category: 'security' },
  { pattern: /\becho\s+.*\$?API[_-]?KEY\b/i, reason: 'Printing API key — secret exposure', severity: 'block', category: 'security' },
  { pattern: /\becho\s+.*\$?TOKEN\b/i, reason: 'Printing token — secret exposure', severity: 'block', category: 'security' },
  { pattern: /\becho\s+.*\$?SECRET\b/i, reason: 'Printing secret — credential leak', severity: 'block', category: 'security' },
  { pattern: /\becho\s+.*\$?PASSWORD\b/i, reason: 'Printing password — credential leak', severity: 'block', category: 'security' },
  { pattern: /\bcurl.*\|\s*bash\b/, reason: 'curl-pipe-bash — remote code execution risk', severity: 'block', category: 'security' },
  { pattern: /\bwget.*\|\s*bash\b/, reason: 'wget-pipe-bash — remote code execution risk', severity: 'block', category: 'security' },
  { pattern: /\b(?:iwr|Invoke-WebRequest|Invoke-RestMethod)\b[^|\n]*\|\s*(?:iex|Invoke-Expression)\b/i, reason: 'PowerShell download-pipe-iex — remote code execution risk', severity: 'block', category: 'security' },
  { pattern: /\bbase64\s+(?:-d|--decode)\b[^\n]*\|\s*(?:ba|z)?sh\b/i, reason: 'base64-pipe-shell — obfuscated remote code execution risk', severity: 'block', category: 'security' },
  { pattern: /\bpowershell(?:\.exe)?\b[^\n]*(?:-enc|-encodedcommand)\b/i, reason: 'Encoded PowerShell command — obfuscated execution risk', severity: 'block', category: 'security' },
  { pattern: /(?:cat|type|Get-Content|head|tail)\s+[^\n]*(?:\.env\b|\.ssh\/id_(?:rsa|ed25519)|\.aws\/credentials|\.npmrc)[^\n]*(?:\|\s*(?:curl|wget|nc|ncat)|>\s*\/dev\/tcp\/)/i, reason: 'Credential exfiltration chain — piping secrets to network sink', severity: 'block', category: 'security' },
  { pattern: /\b(?:curl|wget)\b[^\n]*(?:-d|--data|--data-binary|-F|--post-data)[^\n]*(?:\.env\b|id_(?:rsa|ed25519)|\.aws\/credentials|\.npmrc)/i, reason: 'Credential exfiltration — uploading secret file via curl/wget', severity: 'block', category: 'security' },
  { pattern: /\beval\s+/i, reason: 'eval — code injection risk', severity: 'block', category: 'security' },

  // === Governance bypass ===
  { pattern: /--no-verify\b/, reason: 'Skipping git hooks (--no-verify)', severity: 'block', category: 'governance-bypass' },
  { pattern: /--no-gpg-sign\b/, reason: 'Skipping GPG signing', severity: 'warn', category: 'governance-bypass' },
  { pattern: /\.claude\b.*\brm\b/, reason: 'Modifying .claude directory — potential hook bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /\.codex\b.*\brm\b/, reason: 'Modifying .codex directory — potential hook bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /(?:rm|del|Remove-Item|mv|truncate)\b[^\n]*(?:\.scale\/policy\.yaml|\.scale\/workflow\.lock\.json|\.claude\/hooks\b|\.hook-state\b)/i, reason: 'Shield self-tampering — deleting or altering Shield policy, hooks, or lockfile', severity: 'block', category: 'governance-bypass' },
  { pattern: /\bscale\s+shield\s+disable\b|DISABLE_SHIELD\s*=\s*(?:1|true)/i, reason: 'Shield disablement attempt — governance bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /SKIP_HOOKS/i, reason: 'Environment variable to skip hooks — governance bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /DISABLE_OMC/i, reason: 'OMC disable flag — governance bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /dang[eo]rously/i, reason: 'Dangerous mode flag — safety bypass', severity: 'block', category: 'governance-bypass' },
  { pattern: /bypass/i, reason: 'Bypass flag detected', severity: 'warn', category: 'governance-bypass' },
  { pattern: /allowDangerously/i, reason: 'allowDangerously flag — sandbox escape', severity: 'block', category: 'governance-bypass' },
]

// ---------------------------------------------------------------------------
// Check functions
// ---------------------------------------------------------------------------

export interface PathCheckResult {
  blocked: boolean
  matchedRule?: ProtectedPathRule
  targetPath: string
}

/**
 * Check if a file write target is a protected path.
 * Returns { blocked: true } if the path matches any protected glob.
 */
export function checkProtectedPath(
  targetPath: string,
  cwd: string = process.cwd(),
  toolName?: string,
): PathCheckResult {
  // Reads are always allowed
  if (toolName && ['Read', 'Grep', 'Glob'].includes(toolName)) {
    return { blocked: false, targetPath }
  }

  const normalized = normalize(targetPath)
  const resolved = resolve(cwd, normalized)

  for (const rule of PROTECTED_PATHS) {
    if (matchGlob(normalized, rule.glob) || matchGlob(resolved, rule.glob)) {
      return { blocked: true, matchedRule: rule, targetPath: normalized }
    }
  }

  return { blocked: false, targetPath: normalized }
}

/**
 * Check if a command contains any blocked patterns.
 * Returns list of matched rules.
 */
export function checkCommand(command: string): CommandBlockRule[] {
  const matches: CommandBlockRule[] = []
  for (const rule of COMMAND_BLOCKLIST) {
    if (rule.pattern.test(command)) {
      matches.push(rule)
    }
  }
  return matches}

/**
 * Check if a command contains only warn-level matches (no blocks).
 * Used by the DSH plugin to map warn → ask without silently discarding.
 */
export function checkWarnHits(command: string): CommandBlockRule[] {
  return checkCommand(command).filter(m => m.severity === 'warn')
}

/**
 * The single source of truth for command rules — PolicyCompiler embeds this
 * list into generated hook scripts instead of maintaining its own copy
 * (the 31-vs-18 divergence was a governance debt; convergence is pinned by
 * tests/shield/shieldSourceConvergence.test.ts).
 */
export function getCommandRules(): readonly CommandBlockRule[] {
  return COMMAND_BLOCKLIST
}

const GUARDRAIL_SHARED_REASONS = new Set([
  'World-writable permissions (chmod 777)',
  'Recursive world-writable (chmod -R 777)',
  'SQL DROP TABLE — data loss',
  'SQL DROP DATABASE — catastrophic data loss',
  'SQL TRUNCATE TABLE — data loss',
  'SQL DELETE without WHERE — full table deletion',
  'curl-pipe-bash — remote code execution risk',
])

/**
 * Shared command block rules reused by DangerousCommandDetector so Shield and
 * Guardrails enforce identical core SQL/permission/RCE patterns without drift.
 */
export function getSharedGuardrailCommandPatterns(): Array<{ pattern: RegExp; description: string }> {
  return COMMAND_BLOCKLIST
    .filter(rule => GUARDRAIL_SHARED_REASONS.has(rule.reason))
    .map(rule => ({ pattern: rule.pattern, description: rule.reason }))
}

/** Plain-object form of a rule for embedding into generated hook scripts. */
export interface SerializableCommandRule {
  re: string
  flags: string
  reason: string
  severity: CommandBlockRule['severity']
  category: CommandBlockRule['category']
}

/** Serialize the rule list for codegen (RegExp → source + flags). */
export function serializeCommandRules(): SerializableCommandRule[] {
  return COMMAND_BLOCKLIST.map(rule => ({
    re: rule.pattern.source,
    flags: rule.pattern.flags,
    reason: rule.reason,
    severity: rule.severity,
    category: rule.category,
  }))
}

/**
 * Full pre-flight check for a tool input.
 * Returns allow/block decision.
 */
export function checkToolInput(input: ShieldInput): ShieldDecision {
  const cwd = input.cwd ?? process.cwd()
  const toolName = input.tool_name
  const toolInput = input.tool_input ?? {}

  // 1. Check protected paths for Write/Edit tools
  if (toolName === 'Write' || toolName === 'Edit') {
    const filePath = (toolInput.file_path as string) ?? (toolInput.path as string) ?? ''
    if (filePath) {
      const pathResult = checkProtectedPath(filePath, cwd, toolName)
      if (pathResult.blocked) {
        return {
          decision: 'block',
          reason: `[Protected Path] ${pathResult.matchedRule?.reason} — target: ${pathResult.targetPath}`,
          suggestion: `Run 'scale shield compile' to update policy, or request governance lead approval`,
          evidence: {
            policy_rule: 'protected-path',
            matched_pattern: pathResult.matchedRule?.glob,
            timestamp: new Date().toISOString(),
          },
        }
      }
    }
  }

  // 2. Check command blocklist for Bash tools
  if (toolName === 'Bash') {
    const command = String(toolInput.command ?? '')
    const matches = checkCommand(command)
    if (matches.length > 0) {
      const blocking = matches.filter(m => m.severity === 'block')
      if (blocking.length > 0) {
        const reasons = blocking.map(m => `[${m.category}] ${m.reason}`).join('; ')
        return {
          decision: 'block',
          reason: reasons,
          suggestion: 'If this command is intentional, request governance lead approval',
          evidence: {
            policy_rule: 'command-blocklist',
            matched_pattern: blocking[0].pattern.source,
            timestamp: new Date().toISOString(),
          },
        }
      }
    }
  }

  return { decision: 'allow', reason: 'OK', evidence: { policy_rule: 'default-allow', timestamp: new Date().toISOString() } }
}

/**
 * Verify .scale/ directory integrity.
 */
export function verifyScaleIntegrity(cwd: string): { intact: boolean; missing: string[] } {
  const required = [
    '.scale/workspace.json',
    '.scale/policy.yaml',
  ]
  const missing = required.filter(f => !existsSync(join(cwd, f)))
  return { intact: missing.length === 0, missing }
}

// ---------------------------------------------------------------------------
// Simple glob matching (handles **, *, explicit paths) with cached RegExps
// ---------------------------------------------------------------------------

const GLOB_REGEX_CACHE = new Map<string, RegExp | null>()

function compileGlobRegex(normalizedGlob: string): RegExp | null {
  const cached = GLOB_REGEX_CACHE.get(normalizedGlob)
  if (cached !== undefined) return cached

  const regexStr = normalizedGlob
    .replace(/\./g, '\\.')
    .replace(/\*\*/g, '<<<GLOBSTAR>>>')
    .replace(/\*/g, '[^/]*')
    .replace(/<<<GLOBSTAR>>>/g, '.*')

  try {
    const re = new RegExp(`^${regexStr}$|/${regexStr}$|^${regexStr}/`)
    GLOB_REGEX_CACHE.set(normalizedGlob, re)
    return re
  } catch (err) {
    logger.debug({ err, glob: normalizedGlob }, 'Unable to compile protected path glob')
    GLOB_REGEX_CACHE.set(normalizedGlob, null)
    return null
  }
}

function matchGlob(target: string, glob: string): boolean {
  // Normalize separators
  const t = target.replace(/\\/g, '/')
  const g = glob.replace(/\\/g, '/')

  // Exact match
  if (t === g || t.endsWith('/' + g) || t === g.replace(/^\*\*\//, '')) return true

  const re = compileGlobRegex(g)
  return re ? re.test(t) : false
}
