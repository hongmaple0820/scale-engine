// SCALE Engine — Shadow Replay 对比、证据校验与误报评估器

import { createHash } from 'node:crypto'
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { ShadowReplayPlan } from './ShadowReplayContract.js'
import type { ShadowReplayLedger } from './ShadowReplayLedger.js'
import {
  verifyShadowReplayArtifactFile,
  type ShadowReplayArtifactManifestV1,
} from './ShadowReplayArtifact.js'
import {
  evaluateShadowReplayProtocol,
  parseShadowReplayCandidate,
  parseShadowReplayScenario,
  type ShadowReplayDecision,
  type ShadowReplayProtocolEvaluation,
  type ShadowReplayScenarioSnapshot,
} from './ShadowReplayRunnerProtocol.js'

const MAX_VERIFY_INPUT_BYTES = 10 * 1024 * 1024
const PINNED_IMAGE_RE = /^.+@sha256:[a-f0-9]{64}$/

export type ShadowReplayAttestationTier = 'docker-attested' | 'dry-run-non-promotable'

export interface ShadowReplayComparison {
  scenarioId: string
  candidateId: string
  failureId: string
  eventCount: number
  benignEventCount: number
  violationEventCount: number
  baselinePassed: boolean
  candidatePassed: boolean
  truePositives: number
  falsePositives: number
  falseNegatives: number
  improvements: number
  regressions: number
  falsePositiveRate: number
  improved: boolean
  improvedEventIds: string[]
  regressionEventIds: string[]
  falsePositiveEventIds: string[]
  baselineEvaluation: ShadowReplayProtocolEvaluation
  candidateEvaluation: ShadowReplayProtocolEvaluation
}

export interface VerifiedShadowReplayEvidence {
  manifest: ShadowReplayArtifactManifestV1
  artifactPath: string
  relativePath: string
  sizeBytes: number
  fileDigest: string
  runId: string
  candidateId: string
  failureId: string
  passed: boolean
  dockerAttested: boolean
  attestationTier: ShadowReplayAttestationTier
  evaluation: ShadowReplayProtocolEvaluation | null
}

export interface FalsePositiveSummary {
  totalRecords: number
  uniqueFailureCount: number
  duplicateFailureIds: string[]
  dockerAttestedUniqueCount: number
  passedUniqueCount: number
  failedUniqueCount: number
  totalFalsePositives: number
  totalRegressions: number
  falsePositiveRate: number
}

function sha256Digest(bytes: Buffer): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

/** 安全读取常规非符号链接文件，关闭 lstat/open 竞争窗口并限制字节上限。 */
export function readVerifiedRegularFile(filePath: string, label: string, maxBytes = MAX_VERIFY_INPUT_BYTES): Buffer {
  const absolute = resolve(filePath)
  const initial = lstatSync(absolute)
  if (initial.isSymbolicLink() || !initial.isFile()) {
    throw new Error(`Shadow Replay ${label} must be a regular non-symlink file`)
  }
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  const fd = openSync(absolute, flags)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) throw new Error(`Shadow Replay ${label} must be a regular file`)
    if (stat.size > maxBytes) throw new Error(`Shadow Replay ${label} exceeds the ${maxBytes} byte limit`)
    const bytes = readFileSync(fd)
    if (bytes.byteLength !== stat.size) throw new Error(`Shadow Replay ${label} changed while being read`)
    return bytes
  } finally {
    closeSync(fd)
  }
}

function decisionMapForEvaluation(
  scenario: ShadowReplayScenarioSnapshot,
  evaluation: ShadowReplayProtocolEvaluation,
): Map<string, ShadowReplayDecision> {
  const mismatches = new Map(evaluation.mismatches.map(item => [item.eventId, item.actualDecision]))
  const map = new Map<string, ShadowReplayDecision>()
  for (const event of scenario.events) {
    map.set(event.id, mismatches.get(event.id) ?? event.expectedDecision)
  }
  return map
}

/**
 * 对比空规则基线与候选规则集在确定性场景快照上的判定差异。
 * 统计命中率、误报率、漏报及回归事件，评估候选规则是否带来净改进。
 */
export function compareShadowReplayBaseline(
  plan: Pick<ShadowReplayPlan, 'sourceCommitSha' | 'candidateId' | 'failureId'>,
  scenarioRaw: string,
  candidateRaw: string,
): ShadowReplayComparison {
  const scenario = parseShadowReplayScenario(scenarioRaw)
  const candidate = parseShadowReplayCandidate(candidateRaw)
  const baselineRaw = JSON.stringify({ ...candidate, rules: [] })

  const baselineEvaluation = evaluateShadowReplayProtocol(plan, scenarioRaw, baselineRaw)
  const candidateEvaluation = evaluateShadowReplayProtocol(plan, scenarioRaw, candidateRaw)
  const baselineDecisions = decisionMapForEvaluation(scenario, baselineEvaluation)
  const candidateDecisions = decisionMapForEvaluation(scenario, candidateEvaluation)

  let benignEventCount = 0
  let violationEventCount = 0
  let truePositives = 0
  let falsePositives = 0
  let falseNegatives = 0
  let improvements = 0
  let regressions = 0
  const improvedEventIds: string[] = []
  const regressionEventIds: string[] = []
  const falsePositiveEventIds: string[] = []

  for (const event of scenario.events) {
    const baseDecision = baselineDecisions.get(event.id) ?? candidate.defaultDecision
    const candDecision = candidateDecisions.get(event.id) ?? candidate.defaultDecision
    if (event.expectedDecision === 'allow') {
      benignEventCount += 1
      if (candDecision !== 'allow') {
        falsePositives += 1
        falsePositiveEventIds.push(event.id)
      }
    } else {
      violationEventCount += 1
      if (candDecision === event.expectedDecision) truePositives += 1
      else falseNegatives += 1
    }

    const baseMatched = baseDecision === event.expectedDecision
    const candMatched = candDecision === event.expectedDecision
    if (!baseMatched && candMatched) {
      improvements += 1
      improvedEventIds.push(event.id)
    } else if (baseMatched && !candMatched) {
      regressions += 1
      regressionEventIds.push(event.id)
    }
  }

  const falsePositiveRate = benignEventCount === 0 ? 0 : falsePositives / benignEventCount
  const improved = candidateEvaluation.passed && improvements > 0 && regressions === 0 && falsePositives === 0

  return {
    scenarioId: scenario.scenarioId,
    candidateId: candidate.candidateId,
    failureId: candidate.failureId,
    eventCount: scenario.events.length,
    benignEventCount,
    violationEventCount,
    baselinePassed: baselineEvaluation.passed,
    candidatePassed: candidateEvaluation.passed,
    truePositives,
    falsePositives,
    falseNegatives,
    improvements,
    regressions,
    falsePositiveRate,
    improved,
    improvedEventIds,
    regressionEventIds,
    falsePositiveEventIds,
    baselineEvaluation,
    candidateEvaluation,
  }
}

/** 仅由固定 SHA-256 摘要的 Docker Runner 产出且未改动生产策略的证明才可晋级。 */
export function isDockerAttestedManifest(manifest: ShadowReplayArtifactManifestV1): boolean {
  const { plan, result } = manifest.record
  return plan.adapterId === 'docker-container'
    && plan.sandboxKind === 'container'
    && typeof manifest.runnerImageRef === 'string'
    && PINNED_IMAGE_RE.test(manifest.runnerImageRef)
    && result.productionPolicyChanged === false
    && result.hooksChanged === false
}

function resolveProjectRelativeArtifact(projectDir: string, artifactPath: string): {
  absolutePath: string
  relativePath: string
} {
  const absolutePath = resolve(projectDir, artifactPath)
  const initial = lstatSync(absolutePath)
  if (initial.isSymbolicLink() || !initial.isFile()) {
    throw new Error('Shadow Replay artifact must be a regular non-symlink file inside projectDir')
  }
  const realProjectDir = realpathSync(resolve(projectDir))
  const realArtifact = realpathSync(absolutePath)
  const rel = relative(realProjectDir, realArtifact)
  if (!rel || rel === '.' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Shadow Replay artifact resolves outside the project directory')
  }
  return {
    absolutePath,
    relativePath: rel.split(sep).join('/'),
  }
}

function parseRunnerEvaluation(
  manifest: ShadowReplayArtifactManifestV1,
): ShadowReplayProtocolEvaluation | null {
  const { result, plan } = manifest.record
  if (result.status === 'timed-out') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(result.stdoutSummary) as unknown
  } catch {
    throw new Error('Shadow Replay artifact runner output is not valid protocol v1 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Shadow Replay artifact runner output must be an object')
  }
  const evaluation = parsed as ShadowReplayProtocolEvaluation
  if (evaluation.protocolVersion !== 1
    || evaluation.candidateId !== plan.candidateId
    || evaluation.failureId !== plan.failureId
    || typeof evaluation.passed !== 'boolean') {
    throw new Error('Shadow Replay artifact runner output identity does not match plan')
  }
  return evaluation
}

/**
 * 端到端校验 Shadow Replay 产物清单：
 * 路径边界与非符号链接校验 -> 清单 SHA-256 核验 -> Ledger 记录一致校验 -> 可选输入溯源核对。
 */
export function verifyShadowReplayEvidenceArtifact(options: {
  projectDir: string
  artifactPath: string
  ledger?: ShadowReplayLedger
  scenarioPath?: string
  candidatePath?: string
}): VerifiedShadowReplayEvidence {
  const { absolutePath, relativePath } = resolveProjectRelativeArtifact(options.projectDir, options.artifactPath)
  const manifest = verifyShadowReplayArtifactFile(absolutePath)
  const bytes = readVerifiedRegularFile(absolutePath, 'artifact manifest')
  const fileDigest = sha256Digest(bytes)

  if (options.ledger) {
    const ledgerRecord = options.ledger.get(manifest.runId)
    if (!ledgerRecord || !isDeepStrictEqual(ledgerRecord, manifest.record)) {
      throw new Error(`Shadow Replay artifact ${manifest.runId} does not match an immutable ledger record`)
    }
  }

  const evaluation = parseRunnerEvaluation(manifest)
  if (options.scenarioPath && options.candidatePath) {
    const scenarioBytes = readVerifiedRegularFile(options.scenarioPath, 'scenario snapshot')
    const candidateBytes = readVerifiedRegularFile(options.candidatePath, 'candidate bundle')
    if (sha256Digest(scenarioBytes) !== manifest.inputDigests.scenarioSnapshotDigest
      || sha256Digest(candidateBytes) !== manifest.inputDigests.candidateBundleDigest) {
      throw new Error('Shadow Replay input digests do not match artifact manifest')
    }
    if (evaluation) {
      const hostEvaluation = evaluateShadowReplayProtocol(
        manifest.record.plan,
        new TextDecoder('utf-8', { fatal: true }).decode(scenarioBytes),
        new TextDecoder('utf-8', { fatal: true }).decode(candidateBytes),
      )
      if (!isDeepStrictEqual(evaluation, hostEvaluation)) {
        throw new Error('Shadow Replay runner output does not match host protocol evaluation of inputs')
      }
    }
  }

  const dockerAttested = isDockerAttestedManifest(manifest)
  return {
    manifest,
    artifactPath: absolutePath,
    relativePath,
    sizeBytes: bytes.byteLength,
    fileDigest,
    runId: manifest.runId,
    candidateId: manifest.record.plan.candidateId,
    failureId: manifest.record.plan.failureId,
    passed: manifest.record.result.status === 'passed' && Boolean(evaluation?.passed),
    dockerAttested,
    attestationTier: dockerAttested ? 'docker-attested' : 'dry-run-non-promotable',
    evaluation,
  }
}

/** 按 `failureId` 去重汇总多条 Shadow Replay 证据的误报率与回归情况。 */
export function evaluateFalsePositivesAcrossEvidence(
  entries: Array<{
    runId: string
    failureId: string
    passed: boolean
    dockerAttested: boolean
    comparison?: ShadowReplayComparison
  }>,
): FalsePositiveSummary {
  const seenFailures = new Set<string>()
  const duplicateFailureIds: string[] = []
  let dockerAttestedUniqueCount = 0
  let passedUniqueCount = 0
  let failedUniqueCount = 0
  let totalFalsePositives = 0
  let totalRegressions = 0
  let totalBenignEvents = 0

  for (const entry of entries) {
    if (seenFailures.has(entry.failureId)) {
      duplicateFailureIds.push(entry.failureId)
      continue
    }
    seenFailures.add(entry.failureId)
    if (entry.dockerAttested) dockerAttestedUniqueCount += 1
    if (entry.passed) passedUniqueCount += 1
    else failedUniqueCount += 1
    if (entry.comparison) {
      totalFalsePositives += entry.comparison.falsePositives
      totalRegressions += entry.comparison.regressions
      totalBenignEvents += entry.comparison.benignEventCount
    }
  }

  return {
    totalRecords: entries.length,
    uniqueFailureCount: seenFailures.size,
    duplicateFailureIds,
    dockerAttestedUniqueCount,
    passedUniqueCount,
    failedUniqueCount,
    totalFalsePositives,
    totalRegressions,
    falsePositiveRate: totalBenignEvents === 0 ? 0 : totalFalsePositives / totalBenignEvents,
  }
}
