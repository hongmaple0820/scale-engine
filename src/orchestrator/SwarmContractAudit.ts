import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import yaml from 'js-yaml'
import { DEFAULT_POLICY, type OrchestratorPolicy } from './PolicyLoader.js'

export type AuditSeverity = 'error' | 'warn'

export interface AuditFinding {
  ruleId: string
  severity: AuditSeverity
  message: string
  mastCode?: string
  file?: string
  detail?: string
}

export interface AlwaysOnDocStat {
  path: string
  bytes: number
  estimatedTokens: number
}

export interface RepoGovernanceAuditOptions {
  maxTokens?: number
  strict?: boolean
}

export interface RepoGovernanceAuditReport {
  ok: boolean
  projectDir: string
  strict: boolean
  maxTokens: number
  alwaysOnFiles: AlwaysOnDocStat[]
  totalAlwaysOnTokens: number
  findings: AuditFinding[]
  errors: number
  warnings: number
}

export type SwarmLaneRole = 'author' | 'verifier' | 'coordinator' | 'monitor'

export interface SwarmLaneSpec {
  id: string
  role: SwarmLaneRole
  ownedPaths: string[]
  doneCriteria?: string
  maxTurns?: number
  timeoutMinutes?: number
}

export interface SwarmHandoffSpec {
  from: string
  to: string
  artifact: string
  evidenceRequired: string
}

export interface SwarmContractSpec {
  goal?: string
  requireIndependentVerifier?: boolean
  lanes: SwarmLaneSpec[]
  handoffs?: SwarmHandoffSpec[]
}

export interface SwarmContractAuditOptions {
  strict?: boolean
}

export interface SwarmContractAuditReport {
  ok: boolean
  strict: boolean
  goal?: string
  laneCount: number
  handoffCount: number
  findings: AuditFinding[]
  errors: number
  warnings: number
}

export interface CombinedOrchAuditReport {
  ok: boolean
  projectDir: string
  strict: boolean
  repo: RepoGovernanceAuditReport
  swarm?: SwarmContractAuditReport
}

const ALWAYS_ON_DOC_CANDIDATES = ['AGENTS.md', 'GEMINI.md', 'CLAUDE.md'] as const

const VERIFICATION_GATE_RE = /(?:npm\s+(?:test|run\s+(?:typecheck|lint|test|build|verify|check|docs:health))|pnpm\s+(?:test|typecheck|lint)|yarn\s+(?:test|lint)|vitest|pytest|jest|cargo\s+test|go\s+test|make\s+(?:test|gate|preflight|verify|check)|scale\s+(?:verify|gate|orch\s+audit|qa\s+audit)|tsc\b|eslint\b)/i
const REDLINE_BOUNDARY_RE = /(?:红线|redline|forbidden|prohibited|\bnever\b|\bmust\s+not\b|\bdo\s+not\b|\bdon't\b|严禁|禁止|禁\s*`?|不得)/i
const REVIEW_SEPARATION_RE = /(?:verifier|reviewer|independent\s+review|separate\s+reviewer|author[\s/&-]+reviewer|读写分离|独立审校|独立验证|使用与执行者不同的模型)/i

const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(([^)]+)\)/g
const RELATIVE_FILE_REF_RE = /(?:^|[\s`('"])((?:\.\.?\/)?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+\.[A-Za-z0-9]{1,10})(?=$|[\s`)'",:;])/g

/**
 * CJK-aware token estimator: Math.ceil(cjk * 0.7 + other / 4).
 */
export function estimateCjkAwareTokens(text: string): number {
  if (!text) return 0
  const cjkMatches = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]/g)
  const cjk = cjkMatches ? cjkMatches.length : 0
  const other = text.length - cjk
  return Math.ceil(cjk * 0.7 + other / 4)
}

function isIgnoredDocRef(raw: string): boolean {
  const target = raw.trim()
  if (!target || target.startsWith('#')) return true
  if (/^(?:https?:|mailto:|tel:|file:|data:)/i.test(target) || target.includes('://')) return true
  if (target.startsWith('<') || target.endsWith('>') || /[<>]/.test(target)) return true
  if (/[*?{}]/.test(target)) return true
  if (/\.local\.[^/\\]+$/i.test(target) || /\.local\./i.test(target)) return true
  return false
}

function extractRelativeDocRefs(content: string): string[] {
  const refs = new Set<string>()

  // 1. Markdown link targets containing '/'
  for (const match of content.matchAll(MARKDOWN_LINK_RE)) {
    const rawTarget = (match[1] ?? '').trim().split('#')[0]?.trim() ?? ''
    if (!rawTarget.includes('/')) continue
    if (isIgnoredDocRef(rawTarget)) continue
    refs.add(rawTarget)
  }

  // 2. Relative file path tokens with '/' and an extension (skipping URLs first)
  const withoutUrls = content.replace(/https?:\/\/\S+/gi, ' ')
  for (const match of withoutUrls.matchAll(RELATIVE_FILE_REF_RE)) {
    const candidate = (match[1] ?? '').trim()
    if (!candidate.includes('/')) continue
    if (isIgnoredDocRef(candidate)) continue
    refs.add(candidate)
  }

  return Array.from(refs)
}

function summarizeReport(findings: AuditFinding[], strict: boolean): { ok: boolean; errors: number; warnings: number } {
  const errors = findings.filter(f => f.severity === 'error').length
  const warnings = findings.filter(f => f.severity === 'warn').length
  const ok = strict ? (errors === 0 && warnings === 0) : errors === 0
  return { ok, errors, warnings }
}

/**
 * Audit repository-level governance & orchestration readiness contract.
 */
export function auditRepoGovernanceContract(
  projectDir: string,
  options: RepoGovernanceAuditOptions = {},
): RepoGovernanceAuditReport {
  const root = resolve(projectDir)
  const maxTokens = options.maxTokens ?? 1500
  const strict = options.strict ?? false
  const findings: AuditFinding[] = []

  const alwaysOnFiles: AlwaysOnDocStat[] = []
  const fileContents = new Map<string, string>()

  for (const relPath of ALWAYS_ON_DOC_CANDIDATES) {
    const absPath = join(root, relPath)
    if (!existsSync(absPath)) continue
    const content = readFileSync(absPath, 'utf-8').replace(/^\uFEFF/, '')
    alwaysOnFiles.push({
      path: relPath,
      bytes: Buffer.byteLength(content, 'utf-8'),
      estimatedTokens: estimateCjkAwareTokens(content),
    })
    fileContents.set(relPath, content)
  }

  const totalAlwaysOnTokens = alwaysOnFiles.reduce((sum, item) => sum + item.estimatedTokens, 0)
  const combinedContent = Array.from(fileContents.values()).join('\n\n')

  // (1) always-on-present
  if (alwaysOnFiles.length === 0) {
    findings.push({
      ruleId: 'always-on-present',
      severity: 'error',
      message: 'Missing always-on governance doc: at least one of AGENTS.md, GEMINI.md, or CLAUDE.md is required.',
    })
  }

  // (2) always-on-budget
  if (alwaysOnFiles.length > 0 && totalAlwaysOnTokens > maxTokens) {
    findings.push({
      ruleId: 'always-on-budget',
      severity: 'error',
      message: `Always-on governance docs exceed token budget (${totalAlwaysOnTokens} > ${maxTokens}).`,
      detail: alwaysOnFiles.map(f => `${f.path}=${f.estimatedTokens}`).join(', '),
    })
  }

  // (3) verification-gate-command
  if (alwaysOnFiles.length > 0 && !VERIFICATION_GATE_RE.test(combinedContent)) {
    findings.push({
      ruleId: 'verification-gate-command',
      severity: 'error',
      message: 'Always-on governance docs must specify at least one executable verification gate command (e.g., npm test, typecheck, eslint, vitest, scale verify).',
    })
  }

  // (4) redline-boundaries
  if (alwaysOnFiles.length > 0 && !REDLINE_BOUNDARY_RE.test(combinedContent)) {
    findings.push({
      ruleId: 'redline-boundaries',
      severity: 'error',
      message: 'Always-on governance docs must define explicit redline/prohibition boundaries.',
    })
  }

  // (5) no-dead-doc-refs
  const linkedDocsContent: string[] = []
  for (const [relPath, content] of fileContents.entries()) {
    const refs = extractRelativeDocRefs(content)
    for (const refPath of refs) {
      const targetAbs = resolve(root, decodeURI(refPath))
      if (!existsSync(targetAbs)) {
        findings.push({
          ruleId: 'no-dead-doc-refs',
          severity: 'error',
          file: relPath,
          message: `Dead relative reference "${refPath}" in ${relPath}.`,
        })
      } else if (refPath.endsWith('.md') && statSync(targetAbs).isFile()) {
        linkedDocsContent.push(readFileSync(targetAbs, 'utf-8').replace(/^\uFEFF/, ''))
      }
    }
  }

  // (6) author-reviewer-separation (warn)
  if (alwaysOnFiles.length > 0) {
    const reviewCorpus = `${combinedContent}\n${linkedDocsContent.join('\n')}`
    if (!REVIEW_SEPARATION_RE.test(reviewCorpus)) {
      findings.push({
        ruleId: 'author-reviewer-separation',
        severity: 'warn',
        message: 'Governance docs do not explicitly document author/verifier separation or independent review.',
      })
    }
  }

  // (7) orchestrator-policy-budget
  const policyPath = join(root, 'SCALE_POLICY.md')
  if (existsSync(policyPath)) {
    const rawPolicy = readFileSync(policyPath, 'utf-8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    try {
      const frontmatterMatch = rawPolicy.match(/^---\n([\s\S]*?)\n---/)
      if (!frontmatterMatch) {
        throw new Error('SCALE_POLICY.md missing YAML frontmatter (---...---)')
      }
      const loadedYaml = yaml.load(frontmatterMatch[1])
      if (typeof loadedYaml !== 'object' || loadedYaml === null || Array.isArray(loadedYaml)) {
        throw new Error('SCALE_POLICY.md frontmatter must be a YAML mapping')
      }
      const rawSection = loadedYaml as Record<string, unknown>
      const pollingObj = typeof rawSection.polling === 'object' && rawSection.polling !== null
        ? rawSection.polling as Partial<OrchestratorPolicy['polling']>
        : {}
      const agentObj = typeof rawSection.agent === 'object' && rawSection.agent !== null
        ? rawSection.agent as Partial<OrchestratorPolicy['agent']>
        : {}

      const maxParallelRaw = pollingObj.maxParallelWorkspaces ?? DEFAULT_POLICY.polling.maxParallelWorkspaces
      const maxTurnsRaw = agentObj.maxTurns ?? DEFAULT_POLICY.agent.maxTurns
      const timeoutMinutesRaw = agentObj.timeoutMinutes ?? DEFAULT_POLICY.agent.timeoutMinutes

      const maxParallel = typeof maxParallelRaw === 'number' ? maxParallelRaw : Number.NaN
      const maxTurns = typeof maxTurnsRaw === 'number' ? maxTurnsRaw : Number.NaN
      const timeoutMinutes = typeof timeoutMinutesRaw === 'number' ? timeoutMinutesRaw : Number.NaN

      if (!Number.isFinite(maxParallel) || maxParallel < 1 || maxParallel > 16) {
        findings.push({
          ruleId: 'orchestrator-policy-budget',
          severity: 'error',
          file: 'SCALE_POLICY.md',
          message: `polling.maxParallelWorkspaces must be within 1..16 (got ${String(maxParallelRaw)}).`,
        })
      }
      if (!Number.isFinite(maxTurns) || maxTurns < 1 || maxTurns > 500) {
        findings.push({
          ruleId: 'orchestrator-policy-budget',
          severity: 'error',
          file: 'SCALE_POLICY.md',
          message: `agent.maxTurns must be within 1..500 (got ${String(maxTurnsRaw)}).`,
        })
      }
      if (!Number.isFinite(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 240) {
        findings.push({
          ruleId: 'orchestrator-policy-budget',
          severity: 'error',
          file: 'SCALE_POLICY.md',
          message: `agent.timeoutMinutes must be within 1..240 (got ${String(timeoutMinutesRaw)}).`,
        })
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      findings.push({
        ruleId: 'orchestrator-policy-budget',
        severity: 'error',
        file: 'SCALE_POLICY.md',
        message: `Failed to parse SCALE_POLICY.md: ${message}`,
      })
    }
  }

  const summary = summarizeReport(findings, strict)
  return {
    ok: summary.ok,
    projectDir: root,
    strict,
    maxTokens,
    alwaysOnFiles,
    totalAlwaysOnTokens,
    findings,
    errors: summary.errors,
    warnings: summary.warnings,
  }
}

function normalizeOwnedPath(rawPath: string): string {
  let normalized = rawPath.trim().replace(/\\/g, '/')
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2)
  }
  while (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1)
  }
  return normalized
}

function pathsOverlap(pathA: string, pathB: string): boolean {
  const a = normalizeOwnedPath(pathA)
  const b = normalizeOwnedPath(pathB)
  if (!a || !b) return false
  if (a === b) return true
  if (a === '.' || b === '.') return true
  return b.startsWith(`${a}/`) || a.startsWith(`${b}/`)
}

/**
 * Audit an Anti-MAST multi-agent swarm orchestration contract.
 */
export function auditSwarmContract(
  spec: SwarmContractSpec,
  options: SwarmContractAuditOptions = {},
): SwarmContractAuditReport {
  const strict = options.strict ?? false
  const findings: AuditFinding[] = []
  const lanes = Array.isArray(spec.lanes) ? spec.lanes : []
  const handoffs = Array.isArray(spec.handoffs) ? spec.handoffs : []

  // (1) goal-defined [FM-1.1]
  if (typeof spec.goal !== 'string' || spec.goal.trim().length === 0) {
    findings.push({
      ruleId: 'goal-defined',
      mastCode: 'FM-1.1',
      severity: 'error',
      message: 'Swarm contract must define a non-empty goal.',
    })
  }

  // (2) unique-lane-ids [FM-1.3]
  const seenIds = new Set<string>()
  const validLaneIds = new Set<string>()
  for (const lane of lanes) {
    const id = typeof lane.id === 'string' ? lane.id.trim() : ''
    if (!id) {
      findings.push({
        ruleId: 'unique-lane-ids',
        mastCode: 'FM-1.3',
        severity: 'error',
        message: 'Every lane must define a non-empty id.',
      })
      continue
    }
    if (seenIds.has(id)) {
      findings.push({
        ruleId: 'unique-lane-ids',
        mastCode: 'FM-1.3',
        severity: 'error',
        message: `Duplicate lane id "${id}" detected.`,
      })
    } else {
      seenIds.add(id)
      validLaneIds.add(id)
    }
  }

  // (3) disjoint-write-ownership [FM-2.2]
  const authorLanes = lanes.filter(l => l.role === 'author')
  for (let i = 0; i < authorLanes.length; i += 1) {
    for (let j = i + 1; j < authorLanes.length; j += 1) {
      const laneA = authorLanes[i]
      const laneB = authorLanes[j]
      const pathsA = Array.isArray(laneA.ownedPaths) ? laneA.ownedPaths : []
      const pathsB = Array.isArray(laneB.ownedPaths) ? laneB.ownedPaths : []
      let reportedPair = false
      for (const pA of pathsA) {
        if (reportedPair) break
        for (const pB of pathsB) {
          if (pathsOverlap(pA, pB)) {
            findings.push({
              ruleId: 'disjoint-write-ownership',
              mastCode: 'FM-2.2',
              severity: 'error',
              message: `Write ownership overlap between author lanes "${laneA.id}" (${pA}) and "${laneB.id}" (${pB}).`,
            })
            reportedPair = true
            break
          }
        }
      }
    }
  }

  // (4) verifier-read-only [FM-3.1]
  const verifierLanes = lanes.filter(l => l.role === 'verifier')
  for (const verifier of verifierLanes) {
    const owned = Array.isArray(verifier.ownedPaths)
      ? verifier.ownedPaths.filter(p => typeof p === 'string' && p.trim().length > 0)
      : []
    if (owned.length > 0) {
      findings.push({
        ruleId: 'verifier-read-only',
        mastCode: 'FM-3.1',
        severity: 'error',
        message: `Verifier lane "${verifier.id}" must be read-only with empty ownedPaths (found: ${owned.join(', ')}).`,
      })
    }
  }

  // (5) independent-verifier-present [FM-3.2]
  if (authorLanes.length >= 1 && spec.requireIndependentVerifier !== false && verifierLanes.length === 0) {
    findings.push({
      ruleId: 'independent-verifier-present',
      mastCode: 'FM-3.2',
      severity: 'error',
      message: 'At least one independent verifier lane is required when >= 1 author lane is present.',
    })
  }

  // (6) done-criteria-defined [FM-1.2]
  for (const lane of lanes) {
    if (lane.role !== 'author' && lane.role !== 'verifier') continue
    if (typeof lane.doneCriteria !== 'string' || lane.doneCriteria.trim().length === 0) {
      findings.push({
        ruleId: 'done-criteria-defined',
        mastCode: 'FM-1.2',
        severity: 'error',
        message: `Lane "${lane.id}" (${lane.role}) must define non-empty doneCriteria.`,
      })
    }
  }

  // (7) handoff-integrity [FM-2.4]
  for (let idx = 0; idx < handoffs.length; idx += 1) {
    const handoff = handoffs[idx]
    const from = typeof handoff.from === 'string' ? handoff.from.trim() : ''
    const to = typeof handoff.to === 'string' ? handoff.to.trim() : ''
    const artifact = typeof handoff.artifact === 'string' ? handoff.artifact.trim() : ''
    const evidence = typeof handoff.evidenceRequired === 'string' ? handoff.evidenceRequired.trim() : ''

    if (!from || !validLaneIds.has(from)) {
      findings.push({
        ruleId: 'handoff-integrity',
        mastCode: 'FM-2.4',
        severity: 'error',
        message: `Handoff #${idx + 1} references unknown "from" lane "${from}".`,
      })
    }
    if (!to || !validLaneIds.has(to)) {
      findings.push({
        ruleId: 'handoff-integrity',
        mastCode: 'FM-2.4',
        severity: 'error',
        message: `Handoff #${idx + 1} references unknown "to" lane "${to}".`,
      })
    }
    if (from && to && from === to) {
      findings.push({
        ruleId: 'handoff-integrity',
        mastCode: 'FM-2.4',
        severity: 'error',
        message: `Handoff #${idx + 1} cannot hand off from "${from}" to itself.`,
      })
    }
    if (!artifact) {
      findings.push({
        ruleId: 'handoff-integrity',
        mastCode: 'FM-2.4',
        severity: 'error',
        message: `Handoff #${idx + 1} (${from || '?'} -> ${to || '?'}) must specify a non-empty artifact.`,
      })
    }
    if (!evidence) {
      findings.push({
        ruleId: 'handoff-integrity',
        mastCode: 'FM-2.4',
        severity: 'error',
        message: `Handoff #${idx + 1} (${from || '?'} -> ${to || '?'}) must specify non-empty evidenceRequired.`,
      })
    }
  }

  // (8) budget-guardrails [FM-1.5]
  for (const author of authorLanes) {
    const validTurns = typeof author.maxTurns === 'number' &&
      Number.isFinite(author.maxTurns) &&
      author.maxTurns >= 1 &&
      author.maxTurns <= 200
    const validTimeout = typeof author.timeoutMinutes === 'number' &&
      Number.isFinite(author.timeoutMinutes) &&
      author.timeoutMinutes >= 1 &&
      author.timeoutMinutes <= 180

    if (!validTurns || !validTimeout) {
      findings.push({
        ruleId: 'budget-guardrails',
        mastCode: 'FM-1.5',
        severity: 'warn',
        message: `Author lane "${author.id}" should specify maxTurns (1..200) and timeoutMinutes (1..180).`,
      })
    }
  }

  const summary = summarizeReport(findings, strict)
  return {
    ok: summary.ok,
    strict,
    goal: spec.goal,
    laneCount: lanes.length,
    handoffCount: handoffs.length,
    findings,
    errors: summary.errors,
    warnings: summary.warnings,
  }
}

function formatFindingsLines(findings: AuditFinding[]): string[] {
  if (findings.length === 0) return ['  Findings:   none']
  return [
    '  Findings:',
    ...findings.map((finding) => {
      const mast = finding.mastCode ? ` [${finding.mastCode}]` : ''
      const file = finding.file ? ` (${finding.file})` : ''
      return `    - [${finding.severity.toUpperCase()}] ${finding.ruleId}${mast}${file}: ${finding.message}`
    }),
  ]
}

function isCombinedReport(
  report: RepoGovernanceAuditReport | SwarmContractAuditReport | CombinedOrchAuditReport,
): report is CombinedOrchAuditReport {
  return 'repo' in report
}

function isRepoReport(
  report: RepoGovernanceAuditReport | SwarmContractAuditReport | CombinedOrchAuditReport,
): report is RepoGovernanceAuditReport {
  return 'alwaysOnFiles' in report
}

/**
 * Format repository governance and/or Anti-MAST swarm audit report for terminal output.
 */
export function formatSwarmContractReport(
  report: RepoGovernanceAuditReport | SwarmContractAuditReport | CombinedOrchAuditReport,
): string {
  if (isCombinedReport(report)) {
    const lines = [
      formatSwarmContractReport(report.repo),
      ...(report.swarm ? ['', formatSwarmContractReport(report.swarm)] : []),
      '',
      `Overall: ${report.ok ? 'PASS' : 'FAIL'} (strict=${String(report.strict)})`,
    ]
    return lines.join('\n')
  }

  if (isRepoReport(report)) {
    const docList = report.alwaysOnFiles.length > 0
      ? report.alwaysOnFiles.map(f => `${f.path} (${f.estimatedTokens} tok)`).join(', ')
      : 'none'
    return [
      `SCALE Repo Governance Audit — ${report.ok ? 'PASS' : 'FAIL'}`,
      `  Directory:  ${report.projectDir}`,
      `  Always-on:  ${docList} (total ${report.totalAlwaysOnTokens}/${report.maxTokens} tokens)`,
      `  Summary:    ${report.errors} error(s), ${report.warnings} warning(s), strict=${String(report.strict)}`,
      ...formatFindingsLines(report.findings),
    ].join('\n')
  }

  return [
    `SCALE Anti-MAST Swarm Contract Audit — ${report.ok ? 'PASS' : 'FAIL'}`,
    `  Goal:       ${report.goal?.trim() || '(unset)'}`,
    `  Topology:   ${report.laneCount} lane(s), ${report.handoffCount} handoff(s)`,
    `  Summary:    ${report.errors} error(s), ${report.warnings} warning(s), strict=${String(report.strict)}`,
    ...formatFindingsLines(report.findings),
  ].join('\n')
}
