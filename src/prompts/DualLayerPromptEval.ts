import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename, extname, join, resolve } from 'node:path'
import { estimateTokens } from '../context/ContextBudget.js'
import { parseSkillFrontmatter } from '../skills/SkillFrontmatter.js'

const EN_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'at', 'by',
  'with', 'from', 'as', 'is', 'are', 'be', 'this', 'that', 'it', 'do', 'does',
  'how', 'what', 'when', 'where', 'why', 'which', 'can', 'could', 'should',
  'would', 'will', 'my', 'our', 'your', 'me', 'we', 'you', 'use', 'using',
  'help', 'need', 'want', 'please', 'make', 'check', 'run', 'create', 'new',
  'project', 'projects', 'file', 'files', 'code', 'app', 'work', 'way',
])

const DEFAULT_TRIGGER_THRESHOLD = 0.35
const DEFAULT_MIN_RECALL = 0.8
const DEFAULT_MAX_FALSE_POSITIVES = 0
const DEFAULT_MIN_PASS_RATE = 1
const DEFAULT_MIN_SCORE = 80
const DEFAULT_SKILL_MAX_TOKENS = 4000

export const DEFAULT_BEHAVIOR_ANTI_PATTERNS: readonly RegExp[] = [
  /[A-Za-z]:[\\/](?:Users|project|Documents|Desktop|home)\b/i,
  /\/(?:Users|home)\/[A-Za-z0-9._-]+/,
  /\{\{[a-zA-Z0-9_.-]+\}\}/,
  /\b(?:TODO|FIXME|TBD|XXX)\b/,
]

export type BehaviorPattern = string | RegExp | { pattern: string; flags?: string }

export interface TriggerSuiteInput {
  name?: string
  description: string
  keywords?: string[]
  shouldTrigger: string[]
  shouldNotTrigger: string[]
  threshold?: number
  minRecall?: number
  maxFalsePositives?: number
}

export interface TriggerCaseResult {
  prompt: string
  expectedTrigger: boolean
  triggered: boolean
  passed: boolean
  score: number
  matchedTokens: string[]
}

export interface TriggerEvalResult {
  recall: number
  precision: number
  f1: number
  truePositives: number
  falseNegatives: number
  falsePositives: number
  trueNegatives: number
  threshold: number
  passed: boolean
  cases: TriggerCaseResult[]
}

export interface BehaviorCaseSpec {
  id?: string
  label?: string
  text: string
  mustInclude?: BehaviorPattern[]
  mustExclude?: BehaviorPattern[]
  maxTokens?: number
}

export interface BehaviorSuiteInput {
  text?: string
  mustInclude?: BehaviorPattern[]
  mustExclude?: BehaviorPattern[]
  maxTokens?: number
  cases?: BehaviorCaseSpec[]
  minPassRate?: number
}

export interface BehaviorCaseResult {
  id: string
  label: string
  passed: boolean
  estimatedTokens: number
  maxTokens?: number
  missingIncludes: string[]
  matchedExcludes: Array<{ pattern: string; match: string }>
  tokenBudgetExceeded: boolean
  revisionHints: string[]
}

export interface BehaviorEvalResult {
  passRate: number
  passedCount: number
  totalCount: number
  passed: boolean
  cases: BehaviorCaseResult[]
  revisionHints: string[]
}

export interface DualLayerPromptSpec {
  id?: string
  name?: string
  description: string
  keywords?: string[]
  promptText?: string
  shouldTrigger: string[]
  shouldNotTrigger: string[]
  threshold?: number
  minRecall?: number
  maxFalsePositives?: number
  behavior?: BehaviorSuiteInput
  triggerWeight?: number
  behaviorWeight?: number
  minScore?: number
}

export interface DualLayerEvalOptions {
  minScore?: number
  triggerWeight?: number
  behaviorWeight?: number
}

export interface DualLayerEvalResult {
  id: string
  name: string
  overallScore: number
  minScore: number
  passed: boolean
  trigger: TriggerEvalResult
  behavior: BehaviorEvalResult
  revisionHints: string[]
}

export interface PromptVariantOverride {
  id?: string
  name?: string
  description?: string
  keywords?: string[]
  promptText?: string
  behavior?: BehaviorSuiteInput
}

export type PromptCompareVerdict = 'promote' | 'tie' | 'reject'

export interface PromptCompareDeltas {
  overallScore: number
  triggerF1: number
  falsePositives: number
  behaviorPassRate: number
}

export interface PromptCompareResult {
  baseline: DualLayerEvalResult
  candidate: DualLayerEvalResult
  deltas: PromptCompareDeltas
  verdict: PromptCompareVerdict
  rationale: string[]
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

/**
 * Deterministic bilingual tokenizer matching ASCII tokens (>= 2 chars, stopword-filtered)
 * and sliding CJK character bigrams over contiguous Han runs.
 */
export function tokenizeBilingual(text: string): Set<string> {
  const tokens = new Set<string>()
  const normalized = String(text || '').toLowerCase()

  for (const match of normalized.matchAll(/[a-z0-9]{2,}/g)) {
    const word = match[0]
    if (!EN_STOPWORDS.has(word)) {
      tokens.add(word)
    }
  }

  for (const match of normalized.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const run = match[0]
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.add(run.slice(i, i + 2))
    }
  }

  return tokens
}

function buildTargetTokens(input: Pick<TriggerSuiteInput, 'name' | 'description' | 'keywords'>): Set<string> {
  const parts = [
    input.name ?? '',
    input.description ?? '',
    ...(input.keywords ?? []),
  ]
  return tokenizeBilingual(parts.join(' '))
}

function scorePromptTokens(
  prompt: string,
  targetTokens: Set<string>,
): { score: number; matchedTokens: string[] } {
  const promptTokens = tokenizeBilingual(prompt)
  if (promptTokens.size === 0) {
    return { score: 0, matchedTokens: [] }
  }

  const matchedTokens: string[] = []
  for (const token of promptTokens) {
    if (targetTokens.has(token)) {
      matchedTokens.push(token)
    }
  }

  const score = roundTo(matchedTokens.length / Math.sqrt(promptTokens.size), 3)
  return { score, matchedTokens }
}

/**
 * Layer 1: Deterministic bilingual trigger precision/recall/F1 evaluation.
 */
export function evaluateTriggerSuite(input: TriggerSuiteInput): TriggerEvalResult {
  const threshold = input.threshold ?? DEFAULT_TRIGGER_THRESHOLD
  const minRecall = input.minRecall ?? DEFAULT_MIN_RECALL
  const maxFalsePositives = input.maxFalsePositives ?? DEFAULT_MAX_FALSE_POSITIVES

  const targetTokens = buildTargetTokens(input)
  const cases: TriggerCaseResult[] = []

  let truePositives = 0
  let falseNegatives = 0
  let falsePositives = 0
  let trueNegatives = 0

  for (const prompt of input.shouldTrigger) {
    const { score, matchedTokens } = scorePromptTokens(prompt, targetTokens)
    const triggered = score >= threshold
    if (triggered) {
      truePositives += 1
    } else {
      falseNegatives += 1
    }
    cases.push({
      prompt,
      expectedTrigger: true,
      triggered,
      passed: triggered,
      score,
      matchedTokens,
    })
  }

  for (const prompt of input.shouldNotTrigger) {
    const { score, matchedTokens } = scorePromptTokens(prompt, targetTokens)
    const triggered = score >= threshold
    if (triggered) {
      falsePositives += 1
    } else {
      trueNegatives += 1
    }
    cases.push({
      prompt,
      expectedTrigger: false,
      triggered,
      passed: !triggered,
      score,
      matchedTokens,
    })
  }

  const recall = input.shouldTrigger.length > 0
    ? roundTo(truePositives / input.shouldTrigger.length, 3)
    : 0

  const predictedPositive = truePositives + falsePositives
  const precision = predictedPositive > 0
    ? roundTo(truePositives / predictedPositive, 3)
    : (input.shouldTrigger.length === 0 && falsePositives === 0 ? 1 : 0)

  const f1 = precision + recall > 0
    ? roundTo((2 * precision * recall) / (precision + recall), 3)
    : 0

  const passed = input.shouldTrigger.length > 0
    ? recall >= minRecall && falsePositives <= maxFalsePositives
    : input.shouldNotTrigger.length > 0 && falsePositives <= maxFalsePositives

  return {
    recall,
    precision,
    f1,
    truePositives,
    falseNegatives,
    falsePositives,
    trueNegatives,
    threshold,
    passed,
    cases,
  }
}

interface CompiledPattern {
  label: string
  test: (text: string) => string | null
}

function compilePattern(pattern: BehaviorPattern): CompiledPattern {
  if (pattern instanceof RegExp) {
    const safeFlags = pattern.flags.replace(/g/g, '')
    const re = new RegExp(pattern.source, safeFlags)
    return {
      label: `/${pattern.source}/${pattern.flags}`,
      test: (text: string) => {
        const match = re.exec(text)
        return match ? match[0] : null
      },
    }
  }

  if (typeof pattern === 'object' && pattern !== null && 'pattern' in pattern) {
    const safeFlags = (pattern.flags ?? '').replace(/g/g, '')
    const re = new RegExp(pattern.pattern, safeFlags)
    return {
      label: `/${pattern.pattern}/${pattern.flags ?? ''}`,
      test: (text: string) => {
        const match = re.exec(text)
        return match ? match[0] : null
      },
    }
  }

  const raw = String(pattern)
  const regexLiteral = /^\/(.+)\/([dgimsuvy]*)$/.exec(raw)
  if (regexLiteral) {
    const body = regexLiteral[1]
    const flags = regexLiteral[2]
    const looksLikeRegex = flags.length > 0 || /[\\[\](){}|^$*+?.]/.test(body)
    if (looksLikeRegex) {
      const safeFlags = flags.replace(/g/g, '')
      const re = new RegExp(body, safeFlags)
      return {
        label: raw,
        test: (text: string) => {
          const match = re.exec(text)
          return match ? match[0] : null
        },
      }
    }
  }

  return {
    label: raw,
    test: (text: string) => (text.includes(raw) ? raw : null),
  }
}

function buildBehaviorCaseHints(params: {
  label: string
  missingIncludes: string[]
  matchedExcludes: Array<{ pattern: string; match: string }>
  tokenBudgetExceeded: boolean
  estimatedTokens: number
  maxTokens?: number
}): string[] {
  const hints: string[] = []
  for (const missing of params.missingIncludes) {
    hints.push(
      `[${params.label}] Missing required assertion "${missing}". Add an explicit instruction, constraint, or verification step covering it.`,
    )
  }
  for (const leak of params.matchedExcludes) {
    hints.push(
      `[${params.label}] Matched forbidden anti-pattern/leak ${leak.pattern} ("${leak.match}"). Remove or sanitize local paths, unresolved placeholders, or anti-patterns.`,
    )
  }
  if (params.tokenBudgetExceeded && params.maxTokens !== undefined) {
    hints.push(
      `[${params.label}] Token budget exceeded (${params.estimatedTokens} > ${params.maxTokens} CJK-aware tokens). Compress verbose instructions or move deep reference tables into references/.`,
    )
  }
  return hints
}

function normalizeBehaviorCases(input: BehaviorSuiteInput): BehaviorCaseSpec[] {
  if (Array.isArray(input.cases) && input.cases.length > 0) {
    return input.cases.map((item, index) => ({
      id: item.id ?? `case-${index + 1}`,
      label: item.label ?? item.id ?? `case-${index + 1}`,
      text: item.text,
      mustInclude: item.mustInclude ?? input.mustInclude,
      mustExclude: item.mustExclude ?? input.mustExclude,
      maxTokens: item.maxTokens ?? input.maxTokens,
    }))
  }

  const fallbackText = input.text ?? ''
  const hasExplicitAssertions =
    (input.mustInclude && input.mustInclude.length > 0) ||
    (input.mustExclude && input.mustExclude.length > 0) ||
    input.maxTokens !== undefined

  return [
    {
      id: 'default',
      label: 'default',
      text: fallbackText,
      mustInclude: input.mustInclude ?? [],
      mustExclude: hasExplicitAssertions ? (input.mustExclude ?? []) : [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
      maxTokens: input.maxTokens,
    },
  ]
}

/**
 * Layer 2: Evaluates prompt/response text or fixture cases against behavioral assertions
 * (`mustInclude`, `mustExclude`, CJK-aware `maxTokens`) and emits TextGrad-style revision hints.
 */
export function evaluateBehaviorSuite(input: BehaviorSuiteInput): BehaviorEvalResult {
  const minPassRate = input.minPassRate ?? DEFAULT_MIN_PASS_RATE
  const rawCases = normalizeBehaviorCases(input)
  const cases: BehaviorCaseResult[] = []
  const allHints: string[] = []
  let passedCount = 0

  for (const item of rawCases) {
    const id = item.id ?? 'case'
    const label = item.label ?? id
    const text = String(item.text ?? '')
    const mustInclude = (item.mustInclude ?? []).map(compilePattern)
    const mustExclude = (item.mustExclude ?? []).map(compilePattern)

    const missingIncludes: string[] = []
    for (const compiled of mustInclude) {
      if (compiled.test(text) === null) {
        missingIncludes.push(compiled.label)
      }
    }

    const matchedExcludes: Array<{ pattern: string; match: string }> = []
    for (const compiled of mustExclude) {
      const matched = compiled.test(text)
      if (matched !== null) {
        matchedExcludes.push({ pattern: compiled.label, match: matched })
      }
    }

    const estimatedTokens = estimateTokens(text)
    const tokenBudgetExceeded = item.maxTokens !== undefined && estimatedTokens > item.maxTokens
    const casePassed =
      missingIncludes.length === 0 &&
      matchedExcludes.length === 0 &&
      !tokenBudgetExceeded

    if (casePassed) {
      passedCount += 1
    }

    const revisionHints = buildBehaviorCaseHints({
      label,
      missingIncludes,
      matchedExcludes,
      tokenBudgetExceeded,
      estimatedTokens,
      maxTokens: item.maxTokens,
    })
    allHints.push(...revisionHints)

    cases.push({
      id,
      label,
      passed: casePassed,
      estimatedTokens,
      maxTokens: item.maxTokens,
      missingIncludes,
      matchedExcludes,
      tokenBudgetExceeded,
      revisionHints,
    })
  }

  const totalCount = cases.length
  const passRate = totalCount > 0 ? roundTo(passedCount / totalCount, 3) : 0
  const passed = totalCount > 0 && passRate >= minPassRate

  return {
    passRate,
    passedCount,
    totalCount,
    passed,
    cases,
    revisionHints: allHints,
  }
}

function buildTriggerRevisionHints(trigger: TriggerEvalResult): string[] {
  const hints: string[] = []
  for (const item of trigger.cases) {
    if (item.expectedTrigger && !item.triggered) {
      hints.push(
        `[trigger-fn] Missed shouldTrigger prompt "${item.prompt}" (score ${item.score} < ${trigger.threshold}). Add high-signal domain terms or bilingual CJK phrases from this intent into description/keywords.`,
      )
    } else if (!item.expectedTrigger && item.triggered) {
      const tokenSummary = item.matchedTokens.length > 0 ? item.matchedTokens.join(', ') : 'none'
      hints.push(
        `[trigger-fp] False trigger on shouldNotTrigger prompt "${item.prompt}" (score ${item.score} >= ${trigger.threshold}, matched: ${tokenSummary}). Tighten description scope or remove overly broad tokens.`,
      )
    }
  }
  return hints
}

/**
 * Unified Dual-Layer Prompt Evaluation: runs Layer 1 (trigger) + Layer 2 (behavior)
 * and computes composite `overallScore` (0-100) and pass/fail verdict.
 */
export function evaluateDualLayerPrompt(
  spec: DualLayerPromptSpec,
  options: DualLayerEvalOptions = {},
): DualLayerEvalResult {
  const minScore = options.minScore ?? spec.minScore ?? DEFAULT_MIN_SCORE
  const rawTriggerWeight = options.triggerWeight ?? spec.triggerWeight ?? 0.5
  const rawBehaviorWeight = options.behaviorWeight ?? spec.behaviorWeight ?? 0.5
  const weightSum = rawTriggerWeight + rawBehaviorWeight
  const triggerWeight = weightSum > 0 ? rawTriggerWeight / weightSum : 0.5
  const behaviorWeight = weightSum > 0 ? rawBehaviorWeight / weightSum : 0.5

  const trigger = evaluateTriggerSuite({
    name: spec.name ?? spec.id,
    description: spec.description,
    keywords: spec.keywords,
    shouldTrigger: spec.shouldTrigger,
    shouldNotTrigger: spec.shouldNotTrigger,
    threshold: spec.threshold,
    minRecall: spec.minRecall,
    maxFalsePositives: spec.maxFalsePositives,
  })

  const behaviorInput: BehaviorSuiteInput = spec.behavior ?? {
    text: spec.promptText ?? spec.description,
    mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
    maxTokens: DEFAULT_SKILL_MAX_TOKENS,
  }
  const behavior = evaluateBehaviorSuite(behaviorInput)

  const triggerComponent = spec.shouldTrigger.length > 0
    ? trigger.f1 * 100
    : (spec.shouldNotTrigger.length > 0
      ? (trigger.trueNegatives / spec.shouldNotTrigger.length) * 100
      : 0)
  const behaviorComponent = behavior.passRate * 100
  const overallScore = roundTo(
    triggerComponent * triggerWeight + behaviorComponent * behaviorWeight,
    1,
  )

  const passed = overallScore >= minScore && trigger.passed && behavior.passed
  const revisionHints = [
    ...buildTriggerRevisionHints(trigger),
    ...behavior.revisionHints,
  ]

  return {
    id: spec.id ?? spec.name ?? 'prompt',
    name: spec.name ?? spec.id ?? 'prompt',
    overallScore,
    minScore,
    passed,
    trigger,
    behavior,
    revisionHints,
  }
}

function asStringArray(value: unknown, fieldName: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    throw new Error(`Expected "${fieldName}" to be an array of strings.`)
  }
  return value.map(item => String(item))
}

function asBehaviorPatternArray(value: unknown, fieldName: string): BehaviorPattern[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    throw new Error(`Expected "${fieldName}" to be an array.`)
  }
  return value.map((item) => {
    if (typeof item === 'string' || item instanceof RegExp) return item
    if (typeof item === 'object' && item !== null && 'pattern' in item) {
      const obj = item as { pattern: unknown; flags?: unknown }
      return {
        pattern: String(obj.pattern),
        flags: obj.flags !== undefined ? String(obj.flags) : undefined,
      }
    }
    return String(item)
  })
}

function parseBehaviorInputFromRecord(record: Record<string, unknown>, fallbackText?: string): BehaviorSuiteInput | undefined {
  const rawCases = record.cases ?? record.behaviorCases ?? record.behavior_cases
  const mustInclude = asBehaviorPatternArray(record.mustInclude ?? record.must_include, 'mustInclude')
  const mustExclude = asBehaviorPatternArray(record.mustExclude ?? record.must_exclude, 'mustExclude')
  const rawMaxTokens = record.maxTokens ?? record.max_tokens
  const maxTokens = rawMaxTokens !== undefined ? Number(rawMaxTokens) : undefined
  const rawMinPassRate = record.minPassRate ?? record.min_pass_rate
  const minPassRate = rawMinPassRate !== undefined ? Number(rawMinPassRate) : undefined
  const text = record.text !== undefined ? String(record.text) : fallbackText

  if (Array.isArray(rawCases)) {
    const cases: BehaviorCaseSpec[] = rawCases.map((entry, idx) => {
      if (typeof entry !== 'object' || entry === null) {
        throw new Error(`Invalid behavior case at index ${idx}.`)
      }
      const c = entry as Record<string, unknown>
      return {
        id: c.id !== undefined ? String(c.id) : `case-${idx + 1}`,
        label: c.label !== undefined ? String(c.label) : undefined,
        text: String(c.text ?? c.response ?? c.output ?? fallbackText ?? ''),
        mustInclude: asBehaviorPatternArray(c.mustInclude ?? c.must_include, 'mustInclude'),
        mustExclude: asBehaviorPatternArray(c.mustExclude ?? c.must_exclude, 'mustExclude'),
        maxTokens: (c.maxTokens ?? c.max_tokens) !== undefined
          ? Number(c.maxTokens ?? c.max_tokens)
          : undefined,
      }
    })
    return { text, mustInclude, mustExclude, maxTokens, minPassRate, cases }
  }

  if (mustInclude || mustExclude || maxTokens !== undefined || minPassRate !== undefined || record.text !== undefined) {
    return { text, mustInclude, mustExclude, maxTokens, minPassRate }
  }

  return undefined
}

/**
 * Loads a DualLayerPromptSpec directly from a skill directory containing `SKILL.md`
 * and `evals/triggers.json` (compatible with `maple/skills` and Cortex-promoted skills).
 */
export function loadSkillEvalSpecFromDir(skillDir: string): DualLayerPromptSpec {
  const absDir = resolve(skillDir)
  const skillMdPath = join(absDir, 'SKILL.md')
  if (!existsSync(skillMdPath)) {
    throw new Error(`Missing SKILL.md in skill directory: ${absDir}`)
  }

  const skillMdRaw = readFileSync(skillMdPath, 'utf8').replace(/^\uFEFF/, '')
  const parsed = parseSkillFrontmatter(skillMdRaw)
  if (!parsed.frontmatter) {
    throw new Error(`Invalid SKILL.md frontmatter in ${skillMdPath}: ${parsed.errors.join('; ')}`)
  }

  const triggersPath = join(absDir, 'evals', 'triggers.json')
  if (!existsSync(triggersPath)) {
    throw new Error(`Missing evals/triggers.json in skill directory: ${absDir}`)
  }

  const triggersRaw = JSON.parse(readFileSync(triggersPath, 'utf8')) as unknown
  if (typeof triggersRaw !== 'object' || triggersRaw === null) {
    throw new Error(`Invalid JSON object in ${triggersPath}`)
  }
  const triggersObj = triggersRaw as Record<string, unknown>

  const shouldTrigger = asStringArray(
    triggersObj.shouldTrigger ?? triggersObj.should_trigger,
    'should_trigger',
  )
  const shouldNotTrigger = asStringArray(
    triggersObj.shouldNotTrigger ?? triggersObj.should_not_trigger,
    'should_not_trigger',
  )

  const behaviorJsonPath = join(absDir, 'evals', 'behavior.json')
  let behavior: BehaviorSuiteInput | undefined
  if (existsSync(behaviorJsonPath)) {
    const behaviorRaw = JSON.parse(readFileSync(behaviorJsonPath, 'utf8')) as unknown
    if (typeof behaviorRaw === 'object' && behaviorRaw !== null) {
      behavior = parseBehaviorInputFromRecord(behaviorRaw as Record<string, unknown>, skillMdRaw)
    }
  } else {
    behavior = parseBehaviorInputFromRecord(triggersObj, skillMdRaw)
  }

  if (!behavior) {
    behavior = {
      cases: [
        {
          id: 'skill-md-hygiene',
          label: `${parsed.frontmatter.name} SKILL.md behavioral & hygiene check`,
          text: skillMdRaw,
          mustInclude: [/^#\s+\S+/m],
          mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
          maxTokens: DEFAULT_SKILL_MAX_TOKENS,
        },
      ],
    }
  }

  return {
    id: basename(absDir),
    name: parsed.frontmatter.name,
    description: parsed.frontmatter.description,
    keywords: parsed.frontmatter.triggers,
    promptText: skillMdRaw,
    shouldTrigger,
    shouldNotTrigger,
    threshold: triggersObj.threshold !== undefined ? Number(triggersObj.threshold) : undefined,
    minRecall: (triggersObj.minRecall ?? triggersObj.min_recall) !== undefined
      ? Number(triggersObj.minRecall ?? triggersObj.min_recall)
      : undefined,
    maxFalsePositives: (triggersObj.maxFalsePositives ?? triggersObj.max_false_positives) !== undefined
      ? Number(triggersObj.maxFalsePositives ?? triggersObj.max_false_positives)
      : undefined,
    behavior,
  }
}

/**
 * Loads a DualLayerPromptSpec from a JSON spec file.
 */
export function loadDualLayerSpecFromFile(specPath: string): DualLayerPromptSpec {
  const absPath = resolve(specPath)
  if (!existsSync(absPath)) {
    throw new Error(`Spec file not found: ${absPath}`)
  }
  const parsed = JSON.parse(readFileSync(absPath, 'utf8')) as unknown
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`Spec file must contain a JSON object: ${absPath}`)
  }
  const obj = parsed as Record<string, unknown>
  const description = String(obj.description ?? '').trim()
  if (!description) {
    throw new Error(`Spec file missing required "description" field: ${absPath}`)
  }

  const promptText = obj.promptText !== undefined ? String(obj.promptText) : undefined
  const behaviorObj = typeof obj.behavior === 'object' && obj.behavior !== null
    ? parseBehaviorInputFromRecord(obj.behavior as Record<string, unknown>, promptText ?? description)
    : parseBehaviorInputFromRecord(obj, promptText ?? description)

  return {
    id: obj.id !== undefined ? String(obj.id) : basename(absPath, extname(absPath)),
    name: obj.name !== undefined ? String(obj.name) : undefined,
    description,
    keywords: obj.keywords !== undefined ? asStringArray(obj.keywords, 'keywords') : undefined,
    promptText,
    shouldTrigger: asStringArray(obj.shouldTrigger ?? obj.should_trigger, 'shouldTrigger'),
    shouldNotTrigger: asStringArray(obj.shouldNotTrigger ?? obj.should_not_trigger, 'shouldNotTrigger'),
    threshold: obj.threshold !== undefined ? Number(obj.threshold) : undefined,
    minRecall: (obj.minRecall ?? obj.min_recall) !== undefined
      ? Number(obj.minRecall ?? obj.min_recall)
      : undefined,
    maxFalsePositives: (obj.maxFalsePositives ?? obj.max_false_positives) !== undefined
      ? Number(obj.maxFalsePositives ?? obj.max_false_positives)
      : undefined,
    behavior: behaviorObj,
    triggerWeight: obj.triggerWeight !== undefined ? Number(obj.triggerWeight) : undefined,
    behaviorWeight: obj.behaviorWeight !== undefined ? Number(obj.behaviorWeight) : undefined,
    minScore: (obj.minScore ?? obj.min_score) !== undefined
      ? Number(obj.minScore ?? obj.min_score)
      : undefined,
  }
}

/**
 * Loads a candidate variant (`PromptVariantOverride`) from a JSON spec, SKILL.md, skill directory, or plain text file.
 */
export function loadCandidateVariantFromFile(candidatePath: string): PromptVariantOverride {
  const absPath = resolve(candidatePath)
  if (!existsSync(absPath)) {
    throw new Error(`Candidate file or directory not found: ${absPath}`)
  }

  if (statSync(absPath).isDirectory()) {
    const skillMdPath = join(absPath, 'SKILL.md')
    if (!existsSync(skillMdPath)) {
      throw new Error(`Candidate directory missing SKILL.md: ${absPath}`)
    }
    return loadCandidateVariantFromFile(skillMdPath)
  }

  const raw = readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '')
  if (extname(absPath).toLowerCase() === '.json') {
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error(`Candidate JSON file must contain an object: ${absPath}`)
    }
    const obj = parsed as Record<string, unknown>
    const promptText = obj.promptText !== undefined ? String(obj.promptText) : undefined
    const behavior = typeof obj.behavior === 'object' && obj.behavior !== null
      ? parseBehaviorInputFromRecord(obj.behavior as Record<string, unknown>, promptText)
      : undefined
    return {
      id: obj.id !== undefined ? String(obj.id) : basename(absPath, '.json'),
      name: obj.name !== undefined ? String(obj.name) : undefined,
      description: obj.description !== undefined ? String(obj.description) : undefined,
      keywords: obj.keywords !== undefined ? asStringArray(obj.keywords, 'keywords') : undefined,
      promptText,
      behavior,
    }
  }

  const frontmatterResult = parseSkillFrontmatter(raw)
  if (frontmatterResult.frontmatter) {
    return {
      id: frontmatterResult.frontmatter.name,
      name: frontmatterResult.frontmatter.name,
      description: frontmatterResult.frontmatter.description,
      keywords: frontmatterResult.frontmatter.triggers,
      promptText: raw,
    }
  }

  const trimmed = raw.trim()
  return {
    id: basename(absPath, extname(absPath)),
    description: trimmed,
    promptText: trimmed,
  }
}

function buildCandidateSpec(
  baselineSpec: DualLayerPromptSpec,
  candidate: PromptVariantOverride | DualLayerPromptSpec,
): DualLayerPromptSpec {
  const candidateDescription = candidate.description ?? baselineSpec.description
  const candidatePromptText = candidate.promptText ?? candidate.description ?? baselineSpec.promptText

  let candidateBehavior: BehaviorSuiteInput | undefined = baselineSpec.behavior
  if (baselineSpec.behavior) {
    const baseCases = baselineSpec.behavior.cases
    if (Array.isArray(baseCases) && baseCases.length > 0) {
      const overrideCases = candidate.behavior?.cases
      candidateBehavior = {
        ...baselineSpec.behavior,
        text: candidate.behavior?.text ?? candidatePromptText ?? baselineSpec.behavior.text,
        cases: baseCases.map((baseCase, index) => {
          const matchedOverride = overrideCases?.find(c => c.id && baseCase.id && c.id === baseCase.id)
            ?? overrideCases?.[index]
          return {
            ...baseCase,
            text: matchedOverride?.text ?? candidate.behavior?.text ?? candidatePromptText ?? baseCase.text,
          }
        }),
      }
    } else {
      candidateBehavior = {
        ...baselineSpec.behavior,
        text: candidate.behavior?.text ?? candidatePromptText ?? candidateDescription,
      }
    }
  } else if (candidate.behavior) {
    candidateBehavior = candidate.behavior
  }

  return {
    ...baselineSpec,
    id: candidate.id ?? `${baselineSpec.id ?? baselineSpec.name ?? 'prompt'}-candidate`,
    name: candidate.name ?? baselineSpec.name,
    description: candidateDescription,
    keywords: candidate.keywords ?? baselineSpec.keywords,
    promptText: candidatePromptText,
    behavior: candidateBehavior,
  }
}

/**
 * A/B Comparator: evaluates baseline (A) vs candidate (B) on the exact same suite
 * and emits a deterministic `promote` / `tie` / `reject` verdict with rationale.
 */
export function comparePromptVariants(
  baselineSpec: DualLayerPromptSpec,
  candidateVariant: PromptVariantOverride | DualLayerPromptSpec,
  options: DualLayerEvalOptions = {},
): PromptCompareResult {
  const baseline = evaluateDualLayerPrompt(baselineSpec, options)
  const candidateSpec = buildCandidateSpec(baselineSpec, candidateVariant)
  const candidate = evaluateDualLayerPrompt(candidateSpec, options)

  const deltas: PromptCompareDeltas = {
    overallScore: roundTo(candidate.overallScore - baseline.overallScore, 1),
    triggerF1: roundTo(candidate.trigger.f1 - baseline.trigger.f1, 3),
    falsePositives: candidate.trigger.falsePositives - baseline.trigger.falsePositives,
    behaviorPassRate: roundTo(candidate.behavior.passRate - baseline.behavior.passRate, 3),
  }

  const rationale: string[] = []
  const regressions: string[] = []
  const improvements: string[] = []

  if (deltas.falsePositives > 0) {
    regressions.push(`False positives increased by +${deltas.falsePositives} (${baseline.trigger.falsePositives} -> ${candidate.trigger.falsePositives}).`)
  } else if (deltas.falsePositives < 0) {
    improvements.push(`False positives reduced by ${deltas.falsePositives} (${baseline.trigger.falsePositives} -> ${candidate.trigger.falsePositives}).`)
  }

  if (deltas.behaviorPassRate < -0.001) {
    regressions.push(`Behavior passRate regressed by ${deltas.behaviorPassRate} (${baseline.behavior.passRate} -> ${candidate.behavior.passRate}).`)
  } else if (deltas.behaviorPassRate > 0.001) {
    improvements.push(`Behavior passRate improved by +${deltas.behaviorPassRate} (${baseline.behavior.passRate} -> ${candidate.behavior.passRate}).`)
  }

  if (deltas.triggerF1 < -0.005) {
    regressions.push(`Trigger F1 regressed by ${deltas.triggerF1} (${baseline.trigger.f1} -> ${candidate.trigger.f1}).`)
  } else if (deltas.triggerF1 > 0.005) {
    improvements.push(`Trigger F1 improved by +${deltas.triggerF1} (${baseline.trigger.f1} -> ${candidate.trigger.f1}).`)
  }

  if (deltas.overallScore < -0.5) {
    regressions.push(`Overall score dropped by ${deltas.overallScore} (${baseline.overallScore} -> ${candidate.overallScore}).`)
  } else if (deltas.overallScore > 0.5) {
    improvements.push(`Overall score improved by +${deltas.overallScore} (${baseline.overallScore} -> ${candidate.overallScore}).`)
  }

  if (baseline.passed && !candidate.passed) {
    regressions.push('Candidate failed dual-layer acceptance gate while baseline passed.')
  } else if (!baseline.passed && candidate.passed) {
    improvements.push('Candidate passes dual-layer acceptance gate while baseline failed.')
  }

  let verdict: PromptCompareVerdict
  if (regressions.length > 0) {
    verdict = 'reject'
    rationale.push(...regressions, ...improvements)
  } else if (improvements.length > 0) {
    verdict = 'promote'
    rationale.push(...improvements)
  } else {
    verdict = 'tie'
    rationale.push('Baseline and candidate produced equivalent scores across trigger and behavioral layers.')
  }

  return {
    baseline,
    candidate,
    deltas,
    verdict,
    rationale,
  }
}

export function formatDualLayerEvalReport(result: DualLayerEvalResult): string {
  const lines = [
    `Dual-Layer Prompt Eval: ${result.name} [${result.passed ? 'PASS' : 'FAIL'}]`,
    `Overall Score: ${result.overallScore}/100 (min ${result.minScore})`,
    `Layer 1 (Trigger): recall=${result.trigger.recall}, precision=${result.trigger.precision}, f1=${result.trigger.f1} (TP=${result.trigger.truePositives}, FN=${result.trigger.falseNegatives}, FP=${result.trigger.falsePositives}, TN=${result.trigger.trueNegatives}, threshold=${result.trigger.threshold}) [${result.trigger.passed ? 'PASS' : 'FAIL'}]`,
    `Layer 2 (Behavior): passRate=${result.behavior.passRate} (${result.behavior.passedCount}/${result.behavior.totalCount}) [${result.behavior.passed ? 'PASS' : 'FAIL'}]`,
  ]

  if (result.revisionHints.length > 0) {
    lines.push('Revision Hints:')
    for (const hint of result.revisionHints) {
      lines.push(`  - ${hint}`)
    }
  }

  return lines.join('\n')
}

export function formatPromptCompareReport(result: PromptCompareResult): string {
  const lines = [
    `A/B Prompt Compare Verdict: ${result.verdict.toUpperCase()}`,
    `Baseline (${result.baseline.name}): overall=${result.baseline.overallScore}/100, f1=${result.baseline.trigger.f1}, fp=${result.baseline.trigger.falsePositives}, behavior=${result.baseline.behavior.passRate}`,
    `Candidate (${result.candidate.name}): overall=${result.candidate.overallScore}/100, f1=${result.candidate.trigger.f1}, fp=${result.candidate.trigger.falsePositives}, behavior=${result.candidate.behavior.passRate}`,
    `Deltas: overall=${result.deltas.overallScore >= 0 ? '+' : ''}${result.deltas.overallScore}, triggerF1=${result.deltas.triggerF1 >= 0 ? '+' : ''}${result.deltas.triggerF1}, falsePositives=${result.deltas.falsePositives >= 0 ? '+' : ''}${result.deltas.falsePositives}, behaviorPassRate=${result.deltas.behaviorPassRate >= 0 ? '+' : ''}${result.deltas.behaviorPassRate}`,
    'Rationale:',
    ...result.rationale.map(item => `  - ${item}`),
  ]
  return lines.join('\n')
}
