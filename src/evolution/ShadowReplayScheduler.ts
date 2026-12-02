// SCALE Engine — Shadow Replay 调度器、本地非晋级 Dry-Run 适配器与并发/重试控制

import { join, resolve } from 'node:path'
import type {
  ShadowReplayAdapter,
  ShadowReplayAdapterCapabilities,
  ShadowReplayAdapterResult,
  ShadowReplayInputs,
  ShadowReplayPlan,
} from './ShadowReplayContract.js'
import { writeShadowReplayArtifact, type ShadowReplayArtifactManifestV1 } from './ShadowReplayArtifact.js'
import type { ShadowReplayLedger, ShadowReplayLedgerRecord, ShadowReplayProvenance } from './ShadowReplayLedger.js'
import { runAndRecordShadowReplay } from './ShadowReplayOrchestrator.js'
import { evaluateShadowReplayProtocol } from './ShadowReplayRunnerProtocol.js'
import {
  compareShadowReplayBaseline,
  isDockerAttestedManifest,
  readVerifiedRegularFile,
  type ShadowReplayAttestationTier,
  type ShadowReplayComparison,
} from './ShadowReplayEvaluator.js'

const LOCAL_DRY_RUN_CAPABILITIES: ShadowReplayAdapterCapabilities = Object.freeze({
  sandboxKind: 'container',
  networkAccess: false,
  hostCredentials: false,
  sourceReadOnly: true,
  outputIsolated: true,
})

/**
 * 本地无容器环境的确定性 Dry-Run 适配器。
 * 显式使用 `local-dry-run` 标识：仅执行纯数据协议模拟，产出永远标记为
 * `dry-run-non-promotable`，不可用于晋级生产规则。
 */
export class LocalDryRunShadowReplayAdapter implements ShadowReplayAdapter {
  readonly id = 'local-dry-run'
  readonly version = '1.0.0'
  readonly capabilities = LOCAL_DRY_RUN_CAPABILITIES

  async execute(plan: ShadowReplayPlan, inputs: ShadowReplayInputs): Promise<ShadowReplayAdapterResult> {
    const startedAt = new Date().toISOString()
    const scenarioBytes = readVerifiedRegularFile(inputs.scenarioSnapshotPath, 'scenario snapshot')
    const candidateBytes = readVerifiedRegularFile(inputs.candidateBundlePath, 'candidate bundle')
    const scenarioRaw = new TextDecoder('utf-8', { fatal: true }).decode(scenarioBytes)
    const candidateRaw = new TextDecoder('utf-8', { fatal: true }).decode(candidateBytes)
    const evaluation = evaluateShadowReplayProtocol(plan, scenarioRaw, candidateRaw)
    const completedAt = new Date().toISOString()
    return {
      startedAt,
      completedAt,
      exitCode: evaluation.passed ? 0 : 10,
      timedOut: false,
      stdout: JSON.stringify(evaluation),
      stderr: '',
    }
  }
}

export interface ShadowReplayScheduledJob {
  plan: ShadowReplayPlan
  adapter: ShadowReplayAdapter
  inputs: ShadowReplayInputs
  provenance: ShadowReplayProvenance
  maxRetries?: number
}

export type ShadowReplayScheduledOutcome =
  | {
      status: 'completed'
      dedupeKey: string
      attempts: number
      runId: string
      artifactPath: string
      manifest: ShadowReplayArtifactManifestV1
      record: ShadowReplayLedgerRecord
      comparison: ShadowReplayComparison
      dockerAttested: boolean
      attestationTier: ShadowReplayAttestationTier
      promotionEligible: boolean
    }
  | {
      status: 'deduplicated'
      dedupeKey: string
      existingRunId: string
      failureId: string
      candidateId: string
    }
  | {
      status: 'failed'
      dedupeKey: string
      attempts: number
      error: string
      retryable: boolean
    }

export interface ShadowReplaySchedulerOptions {
  projectDir: string
  scaleDir?: string
  ledger: ShadowReplayLedger
  artifactsDir?: string
  maxConcurrency?: number
  maxRetries?: number
  retryDelayMs?: number
}

const DETERMINISTIC_ERROR_PATTERNS = [
  /symlink/i,
  /digest/i,
  /protocol/i,
  /identity/i,
  /capabilities/i,
  /exceeds the/i,
  /outside the project/i,
  /must be a regular/i,
  /does not match/i,
  /immutable sha256/i,
]

function isRetryableReplayError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return !DETERMINISTIC_ERROR_PATTERNS.some(pattern => pattern.test(message))
}

function buildDedupeKey(plan: ShadowReplayPlan): string {
  return `${plan.candidateId}:${plan.failureId}:${plan.scenarioSnapshotDigest}:${plan.candidateBundleDigest}`
}

/**
 * Shadow Replay 批量调度器：
 * 负责任务去重（防同一 `failureId` + 输入重复计数）、有界并发控制、瞬态错误重试与产物清单发布。
 */
export class ShadowReplayScheduler {
  readonly projectDir: string
  readonly artifactsDir: string
  readonly maxConcurrency: number
  readonly maxRetries: number
  readonly retryDelayMs: number
  private readonly ledger: ShadowReplayLedger
  private readonly inFlightOrDone = new Map<string, string>()

  constructor(options: ShadowReplaySchedulerOptions) {
    this.projectDir = resolve(options.projectDir)
    const scaleDir = resolve(options.scaleDir ?? join(this.projectDir, '.scale'))
    this.artifactsDir = resolve(options.artifactsDir ?? join(scaleDir, 'evolution', 'shadow-replay-artifacts'))
    this.ledger = options.ledger
    this.maxConcurrency = Math.min(8, Math.max(1, Math.floor(options.maxConcurrency ?? 2)))
    this.maxRetries = Math.min(3, Math.max(0, Math.floor(options.maxRetries ?? 0)))
    this.retryDelayMs = Math.max(0, Math.floor(options.retryDelayMs ?? 10))
  }

  async runBatch(jobs: ShadowReplayScheduledJob[]): Promise<ShadowReplayScheduledOutcome[]> {
    if (jobs.length === 0) return []
    const outcomes = new Array<ShadowReplayScheduledOutcome>(jobs.length)
    let cursor = 0

    const worker = async () => {
      while (true) {
        const index = cursor
        cursor += 1
        if (index >= jobs.length) return
        outcomes[index] = await this.runSingle(jobs[index]!)
      }
    }

    const workers = Array.from({ length: Math.min(this.maxConcurrency, jobs.length) }, () => worker())
    await Promise.all(workers)
    return outcomes
  }

  private findExistingRunId(job: ShadowReplayScheduledJob, dedupeKey: string): string | null {
    const memoryHit = this.inFlightOrDone.get(dedupeKey)
    if (memoryHit) return memoryHit
    const existing = this.ledger.list({
      candidateId: job.plan.candidateId,
      failureId: job.plan.failureId,
      limit: 500,
    }).find(record =>
      record.plan.scenarioSnapshotDigest === job.plan.scenarioSnapshotDigest
      && record.plan.candidateBundleDigest === job.plan.candidateBundleDigest,
    )
    if (existing) {
      this.inFlightOrDone.set(dedupeKey, existing.runId)
      return existing.runId
    }
    return null
  }

  private async runSingle(job: ShadowReplayScheduledJob): Promise<ShadowReplayScheduledOutcome> {
    const dedupeKey = buildDedupeKey(job.plan)
    const existingRunId = this.findExistingRunId(job, dedupeKey)
    if (existingRunId) {
      return {
        status: 'deduplicated',
        dedupeKey,
        existingRunId,
        failureId: job.plan.failureId,
        candidateId: job.plan.candidateId,
      }
    }
    // 并发队列下先占槽位，避免同批次重复任务同时起跑
    this.inFlightOrDone.set(dedupeKey, job.plan.runId)

    const maxAttempts = 1 + Math.min(3, Math.max(0, Math.floor(job.maxRetries ?? this.maxRetries)))
    let attempts = 0
    while (attempts < maxAttempts) {
      attempts += 1
      try {
        const scenarioBytes = readVerifiedRegularFile(job.inputs.scenarioSnapshotPath, 'scenario snapshot')
        const candidateBytes = readVerifiedRegularFile(job.inputs.candidateBundlePath, 'candidate bundle')
        const scenarioRaw = new TextDecoder('utf-8', { fatal: true }).decode(scenarioBytes)
        const candidateRaw = new TextDecoder('utf-8', { fatal: true }).decode(candidateBytes)
        const comparison = compareShadowReplayBaseline(job.plan, scenarioRaw, candidateRaw)

        const executed = await runAndRecordShadowReplay({
          plan: job.plan,
          adapter: job.adapter,
          inputs: job.inputs,
          ledger: this.ledger,
          provenance: job.provenance,
        })
        const artifact = writeShadowReplayArtifact({
          directory: this.artifactsDir,
          record: executed.record,
        })
        const dockerAttested = isDockerAttestedManifest(artifact.manifest)
        const runPassed = executed.record.result.status === 'passed'
        return {
          status: 'completed',
          dedupeKey,
          attempts,
          runId: executed.record.runId,
          artifactPath: artifact.path,
          manifest: artifact.manifest,
          record: executed.record,
          comparison,
          dockerAttested,
          attestationTier: dockerAttested ? 'docker-attested' : 'dry-run-non-promotable',
          promotionEligible: dockerAttested && runPassed && comparison.improved,
        }
      } catch (error) {
        const retryable = isRetryableReplayError(error)
        if (!retryable || attempts >= maxAttempts) {
          this.inFlightOrDone.delete(dedupeKey)
          return {
            status: 'failed',
            dedupeKey,
            attempts,
            error: error instanceof Error ? error.message : String(error),
            retryable,
          }
        }
        if (this.retryDelayMs > 0) {
          await new Promise(resolveDelay => setTimeout(resolveDelay, this.retryDelayMs))
        }
      }
    }

    this.inFlightOrDone.delete(dedupeKey)
    return {
      status: 'failed',
      dedupeKey,
      attempts,
      error: 'Shadow Replay exhausted retry attempts',
      retryable: false,
    }
  }
}
