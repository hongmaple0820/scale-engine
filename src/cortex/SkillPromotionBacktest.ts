import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export interface SkillEvalCheckItem {
  id: string
  description: string
  severity: 'must' | 'should'
  requiredTerms?: string[]
}

export interface SkillEvalCase {
  id: string
  skillSlug: string
  title: string
  prompt: string
  context?: string
  requiresImage?: boolean
  enabled: boolean
  checks: SkillEvalCheckItem[]
  createdAt?: string
}

export interface SkillEvalCheckJudgment {
  checkId: string
  baselinePassed: boolean
  candidatePassed: boolean
}

export interface SkillBacktestCaseResult {
  caseId: string
  title: string
  skippedImage?: boolean
  baselinePassed: boolean
  candidatePassed: boolean
  baselineScore: number
  candidateScore: number
  mustRegressed: boolean
  notes?: string
}

export interface LoadSkillBacktestCasesOptions {
  skillId: string
  projectDir?: string
  scaleDir?: string
  memloomDir?: string
  evalsFile?: string
  skillDir?: string
}

export interface LoadedSkillBacktestCases {
  cases: SkillEvalCase[]
  sources: string[]
  warnings: string[]
}

export interface SkillPromotionBacktestOptions {
  skillId: string
  baselineMarkdown: string
  candidateMarkdown: string
  cases?: SkillEvalCase[]
  sources?: string[]
  judgmentsByCase?: Record<string, SkillEvalCheckJudgment[]>
  requireCases?: boolean
  minDelta?: number
  executedBy?: 'host-agent' | 'background-llm' | 'rubric-matcher'
}

export interface SkillPromotionBacktestReport {
  skillId: string
  executedBy: 'host-agent' | 'background-llm' | 'rubric-matcher'
  totalCases: number
  evaluatedCases: number
  skippedImageCases: number
  baselineScore: number
  candidateScore: number
  delta: number
  minDelta: number
  mustRegressed: boolean
  hygieneIssues: string[]
  passedGate: boolean
  blockedReasons: string[]
  caseResults: SkillBacktestCaseResult[]
  sources: string[]
  evaluatedAt: string
}

const LOCAL_PATH_LEAK_RE = /(?:[A-Za-z]:[\\/](?:Users|project|projects|workspace)\b|(?:\/Users\/|\/home\/)[^\s'"`)\]]+)/i
const TERM_TOKEN_RE = /[a-z0-9_.-]{3,}|[\u4e00-\u9fff]{2,}/g

export function slugifySkillKey(input: string): string {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function normalizeCheckItem(raw: unknown, idx: number): SkillEvalCheckItem | null {
  if (!isRecord(raw)) return null
  const description = typeof raw.description === 'string' ? raw.description.trim() : ''
  if (!description) return null
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `chk-${idx + 1}`
  const severity = raw.severity === 'should' ? 'should' : 'must'
  const requiredTerms = Array.isArray(raw.requiredTerms)
    ? raw.requiredTerms.map(t => String(t).trim()).filter(Boolean)
    : undefined
  return {
    id,
    description,
    severity,
    ...(requiredTerms && requiredTerms.length > 0 ? { requiredTerms } : {}),
  }
}

function normalizeEvalCase(raw: unknown, fallbackSlug: string, idx: number): SkillEvalCase | null {
  if (!isRecord(raw)) return null
  const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `Eval case ${idx + 1}`
  const prompt = typeof raw.prompt === 'string' && raw.prompt.trim() ? raw.prompt.trim() : title
  const rawChecks = Array.isArray(raw.checks) ? raw.checks : []
  const checks = rawChecks
    .map((item, cIdx) => normalizeCheckItem(item, cIdx))
    .filter((item): item is SkillEvalCheckItem => Boolean(item))
  if (checks.length === 0) return null

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `case-${idx + 1}`
  const skillSlug = typeof raw.skillSlug === 'string' && raw.skillSlug.trim()
    ? slugifySkillKey(raw.skillSlug)
    : fallbackSlug

  return {
    id,
    skillSlug,
    title,
    prompt,
    ...(typeof raw.context === 'string' && raw.context.trim() ? { context: raw.context.trim() } : {}),
    requiresImage: Boolean(raw.requiresImage),
    enabled: raw.enabled !== false,
    checks,
    ...(typeof raw.createdAt === 'string' ? { createdAt: raw.createdAt } : {}),
  }
}

function extractCasesFromPayload(payload: unknown, targetSkillId: string): SkillEvalCase[] {
  const targetSlug = slugifySkillKey(targetSkillId)

  if (Array.isArray(payload)) {
    return payload
      .map((item, idx) => normalizeEvalCase(item, targetSlug, idx))
      .filter((item): item is SkillEvalCase => Boolean(item))
      .filter(item => !item.skillSlug || item.skillSlug === targetSlug)
  }

  if (!isRecord(payload)) return []

  // Memloom / dsh-mnemon `skills/evals.json` shape: { version: 1, cases: Record<slug, EvalCase[]> }
  if (isRecord(payload.cases)) {
    const matched: SkillEvalCase[] = []
    for (const [key, list] of Object.entries(payload.cases)) {
      if (!Array.isArray(list)) continue
      if (key !== targetSkillId && slugifySkillKey(key) !== targetSlug) continue
      for (let i = 0; i < list.length; i += 1) {
        const normalized = normalizeEvalCase(list[i], targetSlug, i)
        if (normalized) matched.push(normalized)
      }
    }
    return matched
  }

  // Standalone single-skill JSON shape: { skillSlug?: string, cases: EvalCase[] }
  if (Array.isArray(payload.cases)) {
    const fileSlug = typeof payload.skillSlug === 'string' && payload.skillSlug.trim()
      ? slugifySkillKey(payload.skillSlug)
      : targetSlug
    if (fileSlug !== targetSlug) return []
    return payload.cases
      .map((item, idx) => normalizeEvalCase(item, targetSlug, idx))
      .filter((item): item is SkillEvalCase => Boolean(item))
  }

  return []
}

export function loadSkillBacktestCases(options: LoadSkillBacktestCasesOptions): LoadedSkillBacktestCases {
  const candidateFiles: string[] = []
  const pushUnique = (filePath: string | undefined): void => {
    if (!filePath) return
    const abs = resolve(filePath)
    if (!candidateFiles.includes(abs)) candidateFiles.push(abs)
  }

  if (options.evalsFile) {
    pushUnique(options.evalsFile)
  }
  if (options.memloomDir) {
    const memloomAbs = resolve(options.memloomDir)
    pushUnique(join(memloomAbs, 'skills', 'evals.json'))
    pushUnique(join(memloomAbs, 'evals.json'))
  }
  const scaleAbs = options.scaleDir
    ? resolve(options.scaleDir)
    : options.projectDir
      ? join(resolve(options.projectDir), '.scale')
      : undefined
  if (scaleAbs) {
    const slug = slugifySkillKey(options.skillId)
    pushUnique(join(scaleAbs, 'evals', 'skills', `${options.skillId}.json`))
    if (slug && slug !== options.skillId) {
      pushUnique(join(scaleAbs, 'evals', 'skills', `${slug}.json`))
    }
    pushUnique(join(scaleAbs, 'evals', 'skills.evals.json'))
  }
  if (options.skillDir) {
    pushUnique(join(resolve(options.skillDir), 'evals', 'cases.json'))
  }

  const cases: SkillEvalCase[] = []
  const seenCaseIds = new Set<string>()
  const sources: string[] = []
  const warnings: string[] = []

  for (const filePath of candidateFiles) {
    if (!existsSync(filePath)) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    } catch (error) {
      warnings.push(`Failed to parse skill evals file ${filePath}: ${(error as Error).message}`)
      continue
    }

    const extracted = extractCasesFromPayload(parsed, options.skillId)
    if (extracted.length === 0) continue
    sources.push(filePath)
    for (const item of extracted) {
      if (seenCaseIds.has(item.id)) continue
      seenCaseIds.add(item.id)
      cases.push(item)
    }
  }

  return { cases, sources, warnings }
}

function checkCandidateHygiene(skillId: string, candidateMarkdown: string): string[] {
  const issues: string[] = []
  const normalized = candidateMarkdown.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---/)
  if (!fmMatch) {
    issues.push('Candidate SKILL.md is missing valid YAML frontmatter.')
  } else {
    const fmBody = fmMatch[1]
    const nameMatch = fmBody.match(/^name:\s*(.+)$/m)
    const descMatch = fmBody.match(/^description:\s*(.+)$/m)
    const parsedName = nameMatch ? nameMatch[1].trim().replace(/^['"]|['"]$/g, '') : ''
    const parsedDesc = descMatch ? descMatch[1].trim().replace(/^['"]|['"]$/g, '') : ''
    if (!parsedName) {
      issues.push('Candidate SKILL.md frontmatter is missing "name".')
    } else if (parsedName !== skillId) {
      issues.push(`Candidate SKILL.md frontmatter name "${parsedName}" does not match skillId "${skillId}".`)
    }
    if (!parsedDesc) {
      issues.push('Candidate SKILL.md frontmatter is missing "description".')
    }
  }

  if (LOCAL_PATH_LEAK_RE.test(normalized)) {
    issues.push('Candidate SKILL.md contains a local machine path leak.')
  }
  return issues
}

/**
 * Deterministic Memloom-compatible Baseline vs Candidate backtest gate:
 * - `must` checks carry 2x weight, `should` checks carry 1x weight
 * - `requiresImage: true` cases are skipped and excluded from score denominators
 * - Blocks promotion on hygiene failures, any `must` check regression, score drop,
 *   delta below `minDelta`, or 0 executable cases when `requireCases` is true.
 */
export function evaluateSkillPromotionBacktest(
  options: SkillPromotionBacktestOptions,
): SkillPromotionBacktestReport {
  const minDelta = Number.isFinite(options.minDelta) ? (options.minDelta as number) : 0
  const enabledCases = (options.cases ?? []).filter(item => item.enabled)
  const hygieneIssues = checkCandidateHygiene(options.skillId, options.candidateMarkdown)

  const baseLower = options.baselineMarkdown.toLowerCase()
  const candLower = options.candidateMarkdown.toLowerCase()

  const caseResults: SkillBacktestCaseResult[] = []
  let evaluatedCases = 0
  let skippedImageCases = 0
  let totalBasePoints = 0
  let totalCandPoints = 0
  let totalMaxPoints = 0
  let anyMustRegressed = false

  for (const evalCase of enabledCases) {
    if (evalCase.requiresImage) {
      skippedImageCases += 1
      caseResults.push({
        caseId: evalCase.id,
        title: evalCase.title,
        skippedImage: true,
        baselinePassed: false,
        candidatePassed: false,
        baselineScore: 0,
        candidateScore: 0,
        mustRegressed: false,
        notes: 'Skipped: case requires image input',
      })
      continue
    }

    evaluatedCases += 1
    const caseJudgments = options.judgmentsByCase?.[evalCase.id]
    let caseMax = 0
    let basePts = 0
    let candPts = 0
    let baseAllMust = true
    let candAllMust = true
    let caseMustRegressed = false

    for (const chk of evalCase.checks) {
      const weight = chk.severity === 'must' ? 2 : 1
      caseMax += weight

      const explicit = caseJudgments?.find(j => j.checkId === chk.id)
      let basePass = false
      let candPass = false

      if (explicit) {
        basePass = explicit.baselinePassed
        candPass = explicit.candidatePassed
      } else {
        const terms = chk.requiredTerms && chk.requiredTerms.length > 0
          ? chk.requiredTerms.map(t => t.toLowerCase())
          : (chk.description.toLowerCase().match(TERM_TOKEN_RE) ?? []).slice(0, 4)
        const needed = Math.max(1, Math.ceil(terms.length * 0.6))
        basePass = terms.length > 0 && terms.filter(t => baseLower.includes(t)).length >= needed
        candPass = terms.length > 0 && terms.filter(t => candLower.includes(t)).length >= needed
      }

      if (basePass) basePts += weight
      else if (chk.severity === 'must') baseAllMust = false

      if (candPass) candPts += weight
      else if (chk.severity === 'must') candAllMust = false

      if (chk.severity === 'must' && basePass && !candPass) {
        caseMustRegressed = true
        anyMustRegressed = true
      }
    }

    const baseScore = caseMax > 0 ? Math.round((basePts / caseMax) * 100) : 100
    const candScore = caseMax > 0 ? Math.round((candPts / caseMax) * 100) : 100
    totalBasePoints += basePts
    totalCandPoints += candPts
    totalMaxPoints += caseMax

    caseResults.push({
      caseId: evalCase.id,
      title: evalCase.title,
      baselinePassed: baseAllMust && baseScore >= 60,
      candidatePassed: candAllMust && candScore >= 60,
      baselineScore: baseScore,
      candidateScore: candScore,
      mustRegressed: caseMustRegressed,
    })
  }

  const baselineScore = totalMaxPoints > 0 ? Math.round((totalBasePoints / totalMaxPoints) * 100) : 0
  const candidateScore = totalMaxPoints > 0 ? Math.round((totalCandPoints / totalMaxPoints) * 100) : 0
  const delta = candidateScore - baselineScore

  const blockedReasons: string[] = [...hygieneIssues]
  if (options.requireCases && evaluatedCases === 0) {
    blockedReasons.push(
      `Backtest required (--require-backtest) but 0 executable EvalCase records were found for "${options.skillId}".`,
    )
  }
  if (anyMustRegressed) {
    blockedReasons.push(`One or more must-severity checks regressed from baseline to candidate for "${options.skillId}".`)
  }
  if (evaluatedCases > 0 && candidateScore < baselineScore) {
    blockedReasons.push(
      `Candidate backtest score (${candidateScore}) regressed below baseline (${baselineScore}) for "${options.skillId}".`,
    )
  } else if (evaluatedCases > 0 && delta < minDelta) {
    blockedReasons.push(
      `Candidate backtest delta (${delta}) is below required minDelta (${minDelta}) for "${options.skillId}".`,
    )
  }

  return {
    skillId: options.skillId,
    executedBy: options.executedBy ?? (options.judgmentsByCase ? 'host-agent' : 'rubric-matcher'),
    totalCases: enabledCases.length,
    evaluatedCases,
    skippedImageCases,
    baselineScore,
    candidateScore,
    delta,
    minDelta,
    mustRegressed: anyMustRegressed,
    hygieneIssues,
    passedGate: blockedReasons.length === 0,
    blockedReasons,
    caseResults,
    sources: options.sources ?? [],
    evaluatedAt: new Date().toISOString(),
  }
}
