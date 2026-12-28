import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Instinct } from './InstinctExtractor.js'
import {
  evaluateSkillPromotionBacktest,
  loadSkillBacktestCases,
  type SkillEvalCase,
  type SkillEvalCheckJudgment,
  type SkillPromotionBacktestReport,
} from './SkillPromotionBacktest.js'
import { upsertSkillsLockEntry } from '../skills/SkillsAudit.js'

export interface SkillPromotionOptions {
  minConfidence?: number
  minObservations?: number
  force?: boolean
  author?: string
  homepage?: string
  license?: string
}

export interface SkillPromotionProposal {
  skillId: string
  instinctId: string
  domain: string
  confidence: number
  observations: number
  skillMd: string
  evidenceMd: string
  triggersJson: string
}

export interface WriteSkillBundleOptions {
  overwrite?: boolean
}

export interface WriteSkillBundleResult {
  dir: string
  files: string[]
  skipped: boolean
}

export interface PromoteSkillWithBacktestOptions {
  projectDir?: string
  scaleDir?: string
  memloomDir?: string
  evalsFile?: string
  cases?: SkillEvalCase[]
  judgmentsByCase?: Record<string, SkillEvalCheckJudgment[]>
  requireCases?: boolean
  minDelta?: number
  overwrite?: boolean
  dryRun?: boolean
  force?: boolean
  refreshLock?: boolean
  lockPath?: string
  homeDir?: string
}

export interface PromoteSkillWithBacktestResult {
  skillId: string
  instinctId: string
  domain: string
  confidence: number
  dir: string
  promoted: boolean
  blocked: boolean
  blockedReasons: string[]
  skipped: boolean
  dryRun: boolean
  files: string[]
  backtest: SkillPromotionBacktestReport
  lockUpdated: boolean
  lockPath?: string
  lockSha256?: string
  warnings: string[]
}

const WIN_LOCAL_PATH_RE = /[A-Za-z]:[\\/](?:Users|project|projects|workspace)[^\s'"`)\]]*/gi
const POSIX_HOME_PATH_RE = /(?:\/Users\/|\/home\/)[^\s'"`)\]]+/g
const KEBAB_SKILL_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function sanitizeLocalPaths(text: string): string {
  return String(text || '')
    .replace(WIN_LOCAL_PATH_RE, '<project-root>')
    .replace(POSIX_HOME_PATH_RE, '<project-root>')
}

function toKebabSlug(input: string, maxLen = 22): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (cleaned.length >= 2) {
    return cleaned.slice(0, maxLen).replace(/-+$/g, '') || 'rule'
  }
  const hash = createHash('sha256').update(input).digest('hex').slice(0, 6)
  return `rule-${hash}`
}

export function deriveSkillId(instinct: Instinct): string {
  const domainPart = toKebabSlug(instinct.domain || 'general', 12)
  const triggerPart = toKebabSlug(instinct.trigger || instinct.id || 'pattern', 20)
  const raw = `cortex-${domainPart}-${triggerPart}`
  const trimmed = raw.slice(0, 48).replace(/-+$/g, '')
  if (KEBAB_SKILL_RE.test(trimmed) && trimmed.length >= 3) {
    return trimmed
  }
  const fallbackHash = createHash('sha256').update(`${instinct.id}:${instinct.trigger}`).digest('hex').slice(0, 8)
  return `cortex-${fallbackHash}`
}

function singleLineSummary(text: string, maxLen = 140): string {
  const cleaned = sanitizeLocalPaths(text)
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned) return 'Apply verified engineering guardrail and verification checks.'
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 3)}...` : cleaned
}

export function proposeSkillPromotion(
  instinct: Instinct,
  options: SkillPromotionOptions = {},
): SkillPromotionProposal | null {
  const minConfidence = options.minConfidence ?? 0.8
  const minObservations = options.minObservations ?? 2
  if (!options.force && (instinct.confidence < minConfidence || instinct.observations < minObservations)) {
    return null
  }

  const skillId = deriveSkillId(instinct)
  const domain = toKebabSlug(instinct.domain || 'general', 20)
  const author = options.author ?? 'hongmaple0820'
  const homepage = options.homepage ?? 'https://scale-os.hongmaple.top/'
  const license = options.license ?? 'SEE LICENSE IN LICENSE'

  const triggerText = singleLineSummary(instinct.trigger, 120)
  const actionSummary = singleLineSummary(instinct.action, 140)
  const rawDescription = `Procedural skill promoted from verified Cortex instinct (${domain}). Use when handling "${triggerText}" or preventing recurring ${domain} gate failures. 适用于处理 ${domain} 领域高频问题与自动化校验。`
  const description = rawDescription.length > 1024 ? `${rawDescription.slice(0, 1021)}...` : rawDescription

  const sanitizedAction = sanitizeLocalPaths(instinct.action || 'Follow the verified remediation checklist.').trim()
  const sanitizedEvidence = (instinct.evidence || [])
    .map(item => sanitizeLocalPaths(item).trim())
    .filter(Boolean)

  const skillMd = [
    '---',
    `name: ${skillId}`,
    `description: ${JSON.stringify(description)}`,
    `license: ${license}`,
    'compatibility: Node.js 18+ / SCALE Engine Cortex',
    'metadata:',
    `  author: ${author}`,
    '  version: "0.1.0"',
    `  homepage: ${homepage}`,
    '  standard: agentskills.io/v1',
    `  instinctId: ${instinct.id}`,
    `  confidence: "${instinct.confidence.toFixed(2)}"`,
    '---',
    '',
    `# ${skillId}`,
    '',
    `由 SCALE Cortex 实证本能自动晋升的可复用程序化技能（领域：\`${domain}\`，置信度：\`${instinct.confidence.toFixed(2)}\`，观测次数：\`${instinct.observations}\`）。`,
    '',
    '## 1. 触发条件与边界',
    '',
    `- **触发模式**：\`${triggerText}\``,
    `- **核心动作**：${actionSummary}`,
    '',
    '## 2. 执行规程',
    '',
    sanitizedAction,
    '',
    '## 3. 证据与参考',
    '',
    '- 原始观测与命中记录：`references/evidence.md`',
    '- 交付前必须运行对应测试或门禁验证，禁止未经实证直接宣称通过。',
    '',
  ].join('\n')

  const evidenceMd = [
    `# ${skillId} — Cortex Evidence Log`,
    '',
    `- **Instinct ID**: \`${instinct.id}\``,
    `- **Domain**: \`${domain}\``,
    `- **Scope**: \`${instinct.scope}\``,
    `- **Confidence**: ${instinct.confidence.toFixed(4)}`,
    `- **Observations**: ${instinct.observations}`,
    `- **Applied Count / Hit Rate**: ${instinct.appliedCount} / ${instinct.hitRate.toFixed(2)}`,
    `- **Updated At**: ${instinct.updatedAt}`,
    '',
    '## Recorded Evidence',
    '',
    ...(sanitizedEvidence.length > 0
      ? sanitizedEvidence.map(line => `- ${line}`)
      : ['- (No inline evidence strings recorded; promoted from verified instinct store.)']),
    '',
  ].join('\n')

  const triggersPayload = {
    should_trigger: [
      `Handle ${domain} issue matching ${triggerText}`,
      `Prevent recurring ${domain} gate failure for ${triggerText}`,
      `Run ${domain} verification checklist for ${triggerText}`,
      `按 ${domain} 规范排查并修复 ${triggerText}`,
      `验证 ${domain} 改动并避免重复踩坑 ${triggerText}`,
    ],
    should_not_trigger: [
      'Unrelated CSS typography tweaks without workflow changes',
      'Record a 2K promo video with ffmpeg audio mastering',
      'Configure unrelated cloud DNS records',
    ],
  }

  return {
    skillId,
    instinctId: instinct.id,
    domain,
    confidence: instinct.confidence,
    observations: instinct.observations,
    skillMd,
    evidenceMd,
    triggersJson: `${JSON.stringify(triggersPayload, null, 2)}\n`,
  }
}

export function writeSkillPromotionBundle(
  proposal: SkillPromotionProposal,
  outRootDir: string,
  options: WriteSkillBundleOptions = {},
): WriteSkillBundleResult {
  const skillDir = resolve(outRootDir, proposal.skillId)
  if (existsSync(skillDir) && !options.overwrite) {
    return { dir: skillDir, files: [], skipped: true }
  }

  const refsDir = join(skillDir, 'references')
  const evalsDir = join(skillDir, 'evals')
  mkdirSync(refsDir, { recursive: true })
  mkdirSync(evalsDir, { recursive: true })

  const skillPath = join(skillDir, 'SKILL.md')
  const evidencePath = join(refsDir, 'evidence.md')
  const triggersPath = join(evalsDir, 'triggers.json')

  writeFileSync(skillPath, proposal.skillMd, 'utf8')
  writeFileSync(evidencePath, proposal.evidenceMd, 'utf8')
  writeFileSync(triggersPath, proposal.triggersJson, 'utf8')

  return {
    dir: skillDir,
    files: [skillPath, evidencePath, triggersPath],
    skipped: false,
  }
}

/**
 * Closed-loop skill promotion:
 * 1. Loads existing `SKILL.md` (if any) as Baseline and discovers Memloom/SCALE `EvalCase` records.
 * 2. Runs deterministic Baseline vs Candidate non-regression backtest (`mustRegressed === false` and `delta >= minDelta`).
 * 3. Blocks write and preserves existing `SKILL.md` & `.scale/skills.lock.json` on regression (unless `force: true`).
 * 4. On pass, writes `SKILL.md` bundle + sanitized `evals/backtest-report.json` and refreshes `.scale/skills.lock.json`.
 */
export function promoteSkillWithBacktest(
  proposal: SkillPromotionProposal,
  outRootDir: string,
  options: PromoteSkillWithBacktestOptions = {},
): PromoteSkillWithBacktestResult {
  const skillDir = resolve(outRootDir, proposal.skillId)
  const existingSkillMdPath = join(skillDir, 'SKILL.md')
  const baselineMarkdown = existsSync(existingSkillMdPath)
    ? readFileSync(existingSkillMdPath, 'utf8')
    : ''

  const loaded = options.cases
    ? { cases: options.cases, sources: ['inline'], warnings: [] as string[] }
    : loadSkillBacktestCases({
        skillId: proposal.skillId,
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        memloomDir: options.memloomDir,
        evalsFile: options.evalsFile,
        skillDir,
      })

  const backtest = evaluateSkillPromotionBacktest({
    skillId: proposal.skillId,
    baselineMarkdown,
    candidateMarkdown: proposal.skillMd,
    cases: loaded.cases,
    sources: loaded.sources.map(src => sanitizeLocalPaths(src)),
    judgmentsByCase: options.judgmentsByCase,
    requireCases: options.requireCases === true,
    minDelta: options.minDelta,
  })

  if (!backtest.passedGate && !options.force) {
    return {
      skillId: proposal.skillId,
      instinctId: proposal.instinctId,
      domain: proposal.domain,
      confidence: proposal.confidence,
      dir: skillDir,
      promoted: false,
      blocked: true,
      blockedReasons: backtest.blockedReasons,
      skipped: false,
      dryRun: Boolean(options.dryRun),
      files: [],
      backtest,
      lockUpdated: false,
      warnings: loaded.warnings,
    }
  }

  if (options.dryRun) {
    return {
      skillId: proposal.skillId,
      instinctId: proposal.instinctId,
      domain: proposal.domain,
      confidence: proposal.confidence,
      dir: skillDir,
      promoted: false,
      blocked: false,
      blockedReasons: [],
      skipped: existsSync(skillDir) && !options.overwrite,
      dryRun: true,
      files: [],
      backtest,
      lockUpdated: false,
      warnings: loaded.warnings,
    }
  }

  const written = writeSkillPromotionBundle(proposal, outRootDir, { overwrite: options.overwrite })
  if (written.skipped) {
    return {
      skillId: proposal.skillId,
      instinctId: proposal.instinctId,
      domain: proposal.domain,
      confidence: proposal.confidence,
      dir: written.dir,
      promoted: false,
      blocked: false,
      blockedReasons: [],
      skipped: true,
      dryRun: false,
      files: [],
      backtest,
      lockUpdated: false,
      warnings: loaded.warnings,
    }
  }

  const reportPath = join(written.dir, 'evals', 'backtest-report.json')
  writeFileSync(reportPath, `${JSON.stringify(backtest, null, 2)}\n`, 'utf8')
  const files = [...written.files, reportPath]

  let lockUpdated = false
  let lockPath: string | undefined
  let lockSha256: string | undefined
  if (options.refreshLock !== false && options.projectDir) {
    const resolvedLockPath = options.lockPath
      ?? (options.scaleDir ? join(resolve(options.scaleDir), 'skills.lock.json') : undefined)
    const lockRes = upsertSkillsLockEntry(options.projectDir, {
      skillId: proposal.skillId,
      skillDir: written.dir,
      lockPath: resolvedLockPath,
      homeDir: options.homeDir,
      createIfMissing: true,
    })
    lockUpdated = true
    lockPath = lockRes.lockPath
    lockSha256 = lockRes.entry.sha256
  }

  return {
    skillId: proposal.skillId,
    instinctId: proposal.instinctId,
    domain: proposal.domain,
    confidence: proposal.confidence,
    dir: written.dir,
    promoted: true,
    blocked: false,
    blockedReasons: [],
    skipped: false,
    dryRun: false,
    files,
    backtest,
    lockUpdated,
    ...(lockPath ? { lockPath } : {}),
    ...(lockSha256 ? { lockSha256 } : {}),
    warnings: loaded.warnings,
  }
}
