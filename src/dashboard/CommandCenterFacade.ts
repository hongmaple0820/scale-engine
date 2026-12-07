// SCALE Engine — Command Center Domain Facade
// 统一聚合 Shield 拦截观察流、7 日趋势、成本与门禁指标，以及观察记录一键转化为进化候选规范。

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { RuleSeverity } from '../standards/GlobalStandardsManager.js'
import {
  proposeStandardCandidate,
  readObservations,
  type EvolutionCandidate,
  type StandardObservation,
} from '../standards/StandardsEvolution.js'
import { aggregateGovernanceMetrics, type AggregatedGovernanceMetrics } from './MetricsAggregator.js'

/** 按规则聚合后的 Shield 命中统计。 */
export interface ShieldRuleHitSummary {
  ruleId: string
  category: string
  count: number
  lastSeenAt: string
  latestSummary: string
}

/** 每日 Shield 观察/拦截计数桶。 */
export interface ObservationTrendPoint {
  date: string
  count: number
}

/** 指挥台全量快照，同时供 MCP App、HTTP 控制面与 CLI 使用。 */
export interface CommandCenterSnapshot {
  generatedAt: string
  observations: StandardObservation[]
  totalObservations: number
  ruleHitSummary: ShieldRuleHitSummary[]
  observationTrend: ObservationTrendPoint[]
  metrics: AggregatedGovernanceMetrics
}

function createEmptyMetrics(sinceDays: number): AggregatedGovernanceMetrics {
  return {
    sinceDays,
    taskMetrics: {
      total: 0,
      firstPassRate: 0,
      averageFixIterations: 0,
      artifactCompletenessRate: 0,
      residualRiskClarityRate: 0,
      recentTasks: 0,
      recentFirstPassRate: 0,
    },
    gateFailures: { total: 0, failed: 0, byGate: {} },
    commandRuns: {
      total: 0,
      passed: 0,
      failed: 0,
      rawEstimatedTokens: 0,
      compressedEstimatedTokens: 0,
      savedEstimatedTokens: 0,
    },
    modelUsage: {
      totalRecords: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalTokens: 0,
      cacheEligibleTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      cachedTokens: 0,
      cacheSavingsTokens: 0,
      estimatedCostUsd: 0,
      byProvider: {},
    },
  }
}

function summarizeRuleHits(observations: StandardObservation[]): ShieldRuleHitSummary[] {
  const map = new Map<string, ShieldRuleHitSummary>()
  for (const obs of observations) {
    const existing = map.get(obs.ruleId)
    if (!existing) {
      map.set(obs.ruleId, {
        ruleId: obs.ruleId,
        category: obs.category || 'craftsmanship',
        count: 1,
        lastSeenAt: obs.timestamp,
        latestSummary: obs.summary,
      })
      continue
    }
    existing.count += 1
    if (obs.timestamp > existing.lastSeenAt) {
      existing.lastSeenAt = obs.timestamp
      existing.latestSummary = obs.summary
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.count - a.count || b.lastSeenAt.localeCompare(a.lastSeenAt))
    .slice(0, 10)
}

function buildObservationTrend(
  observations: StandardObservation[],
  sinceDays: number,
  now: Date,
): ObservationTrendPoint[] {
  const buckets = new Map<string, number>()
  for (let i = sinceDays - 1; i >= 0; i -= 1) {
    const day = new Date(now.getTime() - i * 86_400_000).toISOString().slice(0, 10)
    buckets.set(day, 0)
  }
  for (const obs of observations) {
    const day = obs.timestamp.slice(0, 10)
    if (buckets.has(day)) {
      buckets.set(day, (buckets.get(day) ?? 0) + 1)
    }
  }
  return Array.from(buckets.entries()).map(([date, count]) => ({ date, count }))
}

/**
 * 采集指挥台领域的 Shield 拦截观察流、7 日命中趋势以及任务/命令/模型成本指标。
 */
export function collectCommandCenterSnapshot(options: {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
  sinceDays?: number
  limit?: number
  now?: () => Date
} = {}): CommandCenterSnapshot {
  const homeDir = options.homeDir ?? homedir()
  const sinceDays = options.sinceDays ?? 7
  const limit = options.limit ?? 40
  const now = options.now ? options.now() : new Date()

  const allObservations = readObservations(homeDir).sort((a, b) => b.timestamp.localeCompare(a.timestamp))
  const scaleRoot = options.projectDir
    ? join(options.projectDir, options.scaleDir ?? '.scale')
    : null
  const metrics = options.projectDir && scaleRoot && existsSync(scaleRoot)
    ? aggregateGovernanceMetrics({
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        sinceDays,
        now: options.now,
      })
    : createEmptyMetrics(sinceDays)

  return {
    generatedAt: now.toISOString(),
    observations: allObservations.slice(0, limit),
    totalObservations: allObservations.length,
    ruleHitSummary: summarizeRuleHits(allObservations),
    observationTrend: buildObservationTrend(allObservations, sinceDays, now),
    metrics,
  }
}

/**
 * 将单条 Shield 拦截/观察事件提炼为待人工审核的进化候选规范，打通拦截到固化的闭环。
 */
export function promoteObservationToCandidate(input: {
  homeDir?: string
  ruleId: string
  message: string
  category?: string
  severity?: RuleSeverity
  file?: string
  evidenceRef?: string
}): EvolutionCandidate {
  const ruleId = input.ruleId.trim()
  const message = input.message.trim()
  if (!ruleId || !message) {
    throw new Error('ruleId and message are required to promote an observation')
  }
  const evidence = [
    message,
    ...(input.file?.trim() ? [`file: ${input.file.trim()}`] : []),
    ...(input.evidenceRef?.trim() ? [`ref: ${input.evidenceRef.trim()}`] : []),
  ]
  return proposeStandardCandidate({
    title: `固化防线规则: ${ruleId}`,
    category: input.category?.trim() || 'craftsmanship',
    severity: input.severity ?? 'block',
    targetLayer: 'custom-markdown',
    proposedRuleText: `针对高频/关键拦截 [${ruleId}] 的约束加固：${message}`,
    source: 'gate-frequency',
    evidence,
    hitCount: 1,
  }, { homeDir: input.homeDir })
}
