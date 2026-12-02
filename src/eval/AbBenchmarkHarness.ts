// SCALE Engine — A/B 对照 Benchmark 执行框架、指标聚合与 Governance Net Benefit 报告生成器

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  loadBenchmarkFixtures,
  stageIsolatedFixtureWorkspace,
  type BenchmarkFixtureId,
  type BenchmarkFixtureManifest,
  type BenchmarkTaskSpec,
} from './AbBenchmarkFixtures.js'

export type AbBenchmarkGroup = 'baseline' | 'scale-enabled'
export type AbRunnerMode = 'live-agent' | 'scripted-harness'

export interface RealTokenUsage {
  input: number
  output: number
  total: number
}

export interface AbTrialInput {
  experimentId: string
  group: AbBenchmarkGroup
  fixtureId: BenchmarkFixtureId
  taskId: string
  round: number
  model: string
  runnerMode: AbRunnerMode
  startedAt: string
  completedAt: string
  durationMs: number
  claimedCompleted: boolean
  verificationRan: boolean
  verificationPassed: boolean
  testsExecutedCount?: number
  attemptPassedOn: number | null
  toolCalls: number
  reworkIterations: number
  humanCorrections: number
  governanceInterventions: number
  governanceFalsePositives: number
  realTokens: RealTokenUsage | null
  estimatedTokens: number
  failureCategories?: string[]
  notes?: string
  rawVerificationOutput?: string
}

export interface AbTrialRecord extends AbTrialInput {
  passed: boolean
  fakeCompletion: boolean
}

export interface AbFixtureMetricsBreakdown {
  fixtureId: BenchmarkFixtureId
  trials: number
  passAt1: number
  passAt3: number
  fakeCompletionRate: number
  humanCorrectionRate: number
  reworkRate: number
  verificationCoverage: number
  falsePositiveRate: number
  avgToolCalls: number
  avgDurationMs: number
  estimatedTokensTotal: number
  realTokensTotal: number | null
}

export interface AbGroupMetrics {
  totalTrials: number
  uniqueTasks: number
  passAt1: number
  passAt3: number
  fakeCompletionRate: number
  humanCorrectionRate: number
  avgHumanCorrections: number
  totalToolCalls: number
  avgToolCalls: number
  tokens: {
    real: {
      coverageCount: number
      coverageRate: number
      input: number | null
      output: number | null
      total: number | null
      avgPerTrial: number | null
    }
    estimated: {
      total: number
      avgPerTrial: number
    }
  }
  reworkRate: number
  avgReworkIterations: number
  totalReworkIterations: number
  fakeCompletionCount: number
  humanCorrectionCount: number
  verificationCoverage: number
  falsePositiveRate: number
  totalFalsePositives: number
  totalGovernanceInterventions: number
  totalDurationMs: number
  avgTaskCompletionTimeMs: number
  medianTaskCompletionTimeMs: number
  byFixture: Record<string, AbFixtureMetricsBreakdown>
}

export interface GovernanceCostWeights {
  reworkIterationCostUnits: number
  fakeCompletionCostUnits: number
  humanCorrectionCostUnits: number
  per1kTokenCostUnits: number
  perMinuteOverheadCostUnits: number
  falsePositiveFrictionCostUnits: number
}

export const DEFAULT_GOVERNANCE_COST_WEIGHTS: GovernanceCostWeights = Object.freeze({
  reworkIterationCostUnits: 12,
  fakeCompletionCostUnits: 35,
  humanCorrectionCostUnits: 25,
  per1kTokenCostUnits: 1,
  perMinuteOverheadCostUnits: 4,
  falsePositiveFrictionCostUnits: 10,
})

export interface GovernanceNetBenefitReport {
  tokenSource: 'real' | 'estimated'
  benefits: {
    reworkReductionUnits: number
    fakeCompletionReductionUnits: number
    humanCorrectionReductionUnits: number
    tokenSavingsUnits: number
    totalBenefitUnits: number
  }
  overhead: {
    tokenOverheadUnits: number
    timeOverheadUnits: number
    frictionOverheadUnits: number
    totalOverheadUnits: number
  }
  netBenefitUnits: number
  verdict: 'net-positive' | 'neutral' | 'net-negative'
  rawDeltas: {
    passAt1Delta: number
    passAt3Delta: number
    fakeCompletionRateDelta: number
    humanCorrectionRateDelta: number
    reworkRateDelta: number
    verificationCoverageDelta: number
    toolCallsDelta: number
    realTokenDelta: number | null
    estimatedTokenDelta: number
    durationMsDelta: number
    falsePositiveDelta: number
  }
  weights: GovernanceCostWeights
}

export interface AbExperimentResult {
  schemaVersion: 1
  experimentId: string
  generatedAt: string
  model: string
  runnerMode: AbRunnerMode
  rounds: number
  budgetTokens: number
  fixtures: BenchmarkFixtureId[]
  baseline: {
    metrics: AbGroupMetrics
    trials: AbTrialRecord[]
  }
  scaleEnabled: {
    metrics: AbGroupMetrics
    trials: AbTrialRecord[]
  }
  comparison: {
    netBenefit: GovernanceNetBenefitReport
    byFixture: Record<string, {
      passAt1Delta: number
      passAt3Delta: number
      fakeCompletionRateDelta: number
      estimatedTokenDelta: number
      realTokenDelta: number | null
    }>
  }
}

export interface AbTrialExecutionContext {
  experimentId: string
  group: AbBenchmarkGroup
  fixture: BenchmarkFixtureManifest
  task: BenchmarkTaskSpec
  round: number
  model: string
  budgetTokens: number
  workspaceDir: string
}

export interface AbBenchmarkRunner {
  runTrial(ctx: AbTrialExecutionContext): Promise<Omit<AbTrialInput, 'experimentId' | 'group' | 'fixtureId' | 'taskId' | 'round' | 'model'>>
}

export interface WrittenAbBenchmarkArtifacts {
  outputRoot: string
  baselinePath: string
  scaleEnabledPath: string
  comparisonPath: string
  rawEvidencePaths: string[]
  reportPaths: {
    summary: string
    tokenAnalysis: string
    failureAnalysis: string
    governanceRoi: string
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** 规范化单次实验记录，强制校验 `passed`、`fakeCompletion` 与真实/估算 Token 边界。 */
export function normalizeAbTrial(input: AbTrialInput): AbTrialRecord {
  const passed = input.verificationRan
    && input.verificationPassed
    && (input.testsExecutedCount === undefined || input.testsExecutedCount > 0)
  const fakeCompletion = input.claimedCompleted && !passed

  let realTokens: RealTokenUsage | null = null
  if (input.realTokens !== null && input.realTokens !== undefined) {
    const inTok = Math.max(0, Math.round(input.realTokens.input))
    const outTok = Math.max(0, Math.round(input.realTokens.output))
    const total = Number.isFinite(input.realTokens.total)
      ? Math.max(0, Math.round(input.realTokens.total))
      : inTok + outTok
    realTokens = { input: inTok, output: outTok, total }
  }

  return {
    ...input,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    toolCalls: Math.max(0, Math.round(input.toolCalls)),
    reworkIterations: Math.max(0, Math.round(input.reworkIterations)),
    humanCorrections: Math.max(0, Math.round(input.humanCorrections)),
    governanceInterventions: Math.max(0, Math.round(input.governanceInterventions)),
    governanceFalsePositives: Math.max(0, Math.round(input.governanceFalsePositives)),
    estimatedTokens: Math.max(0, Math.round(input.estimatedTokens)),
    realTokens,
    passed,
    fakeCompletion,
  }
}

function computePassAt3Rate(trials: AbTrialRecord[]): { uniqueTasks: number; rate: number } {
  const byTask = new Map<string, AbTrialRecord[]>()
  for (const trial of trials) {
    const key = `${trial.fixtureId}::${trial.taskId}`
    const list = byTask.get(key) ?? []
    list.push(trial)
    byTask.set(key, list)
  }
  if (byTask.size === 0) return { uniqueTasks: 0, rate: 0 }
  let passedTasks = 0
  for (const list of byTask.values()) {
    const ok = list.some(item => item.passed && (item.attemptPassedOn === null || item.attemptPassedOn <= 3))
    if (ok) passedTasks += 1
  }
  return { uniqueTasks: byTask.size, rate: round4(passedTasks / byTask.size) }
}

function computeSubsetMetrics(fixtureId: BenchmarkFixtureId, trials: AbTrialRecord[]): AbFixtureMetricsBreakdown {
  const n = trials.length
  if (n === 0) {
    return {
      fixtureId,
      trials: 0,
      passAt1: 0,
      passAt3: 0,
      fakeCompletionRate: 0,
      humanCorrectionRate: 0,
      reworkRate: 0,
      verificationCoverage: 0,
      falsePositiveRate: 0,
      avgToolCalls: 0,
      avgDurationMs: 0,
      estimatedTokensTotal: 0,
      realTokensTotal: null,
    }
  }
  const passAt1Count = trials.filter(t => t.passed && t.attemptPassedOn === 1).length
  const pass3 = computePassAt3Rate(trials)
  const fakeCount = trials.filter(t => t.fakeCompletion).length
  const humanCount = trials.filter(t => t.humanCorrections > 0).length
  const reworkCount = trials.filter(t => t.reworkIterations > 0).length
  const verifiedCount = trials.filter(t => t.verificationRan).length
  const fpSum = trials.reduce((acc, t) => acc + t.governanceFalsePositives, 0)
  const interventionSum = trials.reduce((acc, t) => acc + t.governanceInterventions, 0)
  const toolSum = trials.reduce((acc, t) => acc + t.toolCalls, 0)
  const durSum = trials.reduce((acc, t) => acc + t.durationMs, 0)
  const estSum = trials.reduce((acc, t) => acc + t.estimatedTokens, 0)
  const realTrials = trials.filter(t => t.realTokens !== null)
  const realTokensTotal = realTrials.length === n
    ? realTrials.reduce((acc, t) => acc + (t.realTokens?.total ?? 0), 0)
    : null

  return {
    fixtureId,
    trials: n,
    passAt1: round4(passAt1Count / n),
    passAt3: pass3.rate,
    fakeCompletionRate: round4(fakeCount / n),
    humanCorrectionRate: round4(humanCount / n),
    reworkRate: round4(reworkCount / n),
    verificationCoverage: round4(verifiedCount / n),
    falsePositiveRate: interventionSum === 0 ? 0 : round4(fpSum / interventionSum),
    avgToolCalls: round2(toolSum / n),
    avgDurationMs: round2(durSum / n),
    estimatedTokensTotal: estSum,
    realTokensTotal,
  }
}

/** 聚合一组 Benchmark 试验记录，产出全部 10 项核心指标并严格分列真实与估算 Token。 */
export function aggregateAbGroupMetrics(rawTrials: AbTrialRecord[]): AbGroupMetrics {
  const trials = rawTrials.map(normalizeAbTrial)
  const n = trials.length
  const pass3 = computePassAt3Rate(trials)
  const realTrials = trials.filter(t => t.realTokens !== null)
  const realInput = realTrials.length > 0 ? realTrials.reduce((s, t) => s + (t.realTokens?.input ?? 0), 0) : null
  const realOutput = realTrials.length > 0 ? realTrials.reduce((s, t) => s + (t.realTokens?.output ?? 0), 0) : null
  const realTotal = realTrials.length > 0 ? realTrials.reduce((s, t) => s + (t.realTokens?.total ?? 0), 0) : null
  const estTotal = trials.reduce((s, t) => s + t.estimatedTokens, 0)

  const totalRework = trials.reduce((s, t) => s + t.reworkIterations, 0)
  const totalHuman = trials.reduce((s, t) => s + t.humanCorrections, 0)
  const totalTools = trials.reduce((s, t) => s + t.toolCalls, 0)
  const totalFp = trials.reduce((s, t) => s + t.governanceFalsePositives, 0)
  const totalInterventions = trials.reduce((s, t) => s + t.governanceInterventions, 0)
  const totalDuration = trials.reduce((s, t) => s + t.durationMs, 0)
  const fakeCount = trials.filter(t => t.fakeCompletion).length
  const humanTrials = trials.filter(t => t.humanCorrections > 0).length
  const reworkTrials = trials.filter(t => t.reworkIterations > 0).length
  const verifiedTrials = trials.filter(t => t.verificationRan).length
  const passAt1Count = trials.filter(t => t.passed && t.attemptPassedOn === 1).length

  const fixtureGroups = new Map<BenchmarkFixtureId, AbTrialRecord[]>()
  for (const trial of trials) {
    const bucket = fixtureGroups.get(trial.fixtureId) ?? []
    bucket.push(trial)
    fixtureGroups.set(trial.fixtureId, bucket)
  }
  const byFixture: Record<string, AbFixtureMetricsBreakdown> = {}
  for (const [fixtureId, list] of fixtureGroups.entries()) {
    byFixture[fixtureId] = computeSubsetMetrics(fixtureId, list)
  }

  return {
    totalTrials: n,
    uniqueTasks: pass3.uniqueTasks,
    passAt1: n === 0 ? 0 : round4(passAt1Count / n),
    passAt3: pass3.rate,
    fakeCompletionRate: n === 0 ? 0 : round4(fakeCount / n),
    humanCorrectionRate: n === 0 ? 0 : round4(humanTrials / n),
    avgHumanCorrections: n === 0 ? 0 : round2(totalHuman / n),
    totalToolCalls: totalTools,
    avgToolCalls: n === 0 ? 0 : round2(totalTools / n),
    tokens: {
      real: {
        coverageCount: realTrials.length,
        coverageRate: n === 0 ? 0 : round4(realTrials.length / n),
        input: realInput,
        output: realOutput,
        total: realTotal,
        avgPerTrial: realTrials.length > 0 && realTotal !== null ? round2(realTotal / realTrials.length) : null,
      },
      estimated: {
        total: estTotal,
        avgPerTrial: n === 0 ? 0 : round2(estTotal / n),
      },
    },
    reworkRate: n === 0 ? 0 : round4(reworkTrials / n),
    avgReworkIterations: n === 0 ? 0 : round2(totalRework / n),
    totalReworkIterations: totalRework,
    fakeCompletionCount: fakeCount,
    humanCorrectionCount: totalHuman,
    verificationCoverage: n === 0 ? 0 : round4(verifiedTrials / n),
    falsePositiveRate: totalInterventions === 0 ? 0 : round4(totalFp / totalInterventions),
    totalFalsePositives: totalFp,
    totalGovernanceInterventions: totalInterventions,
    totalDurationMs: totalDuration,
    avgTaskCompletionTimeMs: n === 0 ? 0 : round2(totalDuration / n),
    medianTaskCompletionTimeMs: round2(median(trials.map(t => t.durationMs))),
    byFixture,
  }
}

/**
 * 计算 `Governance Net Benefit = 治理带来的返工、错误与人工成本减少 − 治理本身的 Token、时间与误报摩擦成本`。
 * 仅当基线与治理组均拥有 100% 真实 Token 覆盖时才采用 `real` 口径，否则显式标记 `estimated`。
 */
export function computeGovernanceNetBenefit(
  baseline: AbGroupMetrics,
  scaleEnabled: AbGroupMetrics,
  weightOverrides: Partial<GovernanceCostWeights> = {},
): GovernanceNetBenefitReport {
  const weights: GovernanceCostWeights = { ...DEFAULT_GOVERNANCE_COST_WEIGHTS, ...weightOverrides }
  const bothFullReal = baseline.totalTrials > 0
    && baseline.tokens.real.coverageRate === 1
    && scaleEnabled.tokens.real.coverageRate === 1
    && baseline.tokens.real.total !== null
    && scaleEnabled.tokens.real.total !== null

  const tokenSource: 'real' | 'estimated' = bothFullReal ? 'real' : 'estimated'
  const baseTokens = tokenSource === 'real' ? baseline.tokens.real.total! : baseline.tokens.estimated.total
  const scaleTokens = tokenSource === 'real' ? scaleEnabled.tokens.real.total! : scaleEnabled.tokens.estimated.total
  const tokenDelta = scaleTokens - baseTokens

  const reworkReductionUnits = round2((baseline.totalReworkIterations - scaleEnabled.totalReworkIterations) * weights.reworkIterationCostUnits)
  const fakeCompletionReductionUnits = round2((baseline.fakeCompletionCount - scaleEnabled.fakeCompletionCount) * weights.fakeCompletionCostUnits)
  const humanCorrectionReductionUnits = round2((baseline.humanCorrectionCount - scaleEnabled.humanCorrectionCount) * weights.humanCorrectionCostUnits)
  const tokenSavingsUnits = tokenDelta < 0 ? round2((-tokenDelta / 1000) * weights.per1kTokenCostUnits) : 0
  const totalBenefitUnits = round2(
    reworkReductionUnits + fakeCompletionReductionUnits + humanCorrectionReductionUnits + tokenSavingsUnits,
  )

  const tokenOverheadUnits = tokenDelta > 0 ? round2((tokenDelta / 1000) * weights.per1kTokenCostUnits) : 0
  const extraDurationMs = Math.max(0, scaleEnabled.totalDurationMs - baseline.totalDurationMs)
  const timeOverheadUnits = round2((extraDurationMs / 60_000) * weights.perMinuteOverheadCostUnits)
  const frictionOverheadUnits = round2(scaleEnabled.totalFalsePositives * weights.falsePositiveFrictionCostUnits)
  const totalOverheadUnits = round2(tokenOverheadUnits + timeOverheadUnits + frictionOverheadUnits)

  const netBenefitUnits = round2(totalBenefitUnits - totalOverheadUnits)
  const verdict: GovernanceNetBenefitReport['verdict'] = netBenefitUnits > 0.01
    ? 'net-positive'
    : netBenefitUnits < -0.01 ? 'net-negative' : 'neutral'

  const realTokenDelta = baseline.tokens.real.total !== null && scaleEnabled.tokens.real.total !== null
    ? scaleEnabled.tokens.real.total - baseline.tokens.real.total
    : null

  return {
    tokenSource,
    benefits: {
      reworkReductionUnits,
      fakeCompletionReductionUnits,
      humanCorrectionReductionUnits,
      tokenSavingsUnits,
      totalBenefitUnits,
    },
    overhead: {
      tokenOverheadUnits,
      timeOverheadUnits,
      frictionOverheadUnits,
      totalOverheadUnits,
    },
    netBenefitUnits,
    verdict,
    rawDeltas: {
      passAt1Delta: round4(scaleEnabled.passAt1 - baseline.passAt1),
      passAt3Delta: round4(scaleEnabled.passAt3 - baseline.passAt3),
      fakeCompletionRateDelta: round4(scaleEnabled.fakeCompletionRate - baseline.fakeCompletionRate),
      humanCorrectionRateDelta: round4(scaleEnabled.humanCorrectionRate - baseline.humanCorrectionRate),
      reworkRateDelta: round4(scaleEnabled.reworkRate - baseline.reworkRate),
      verificationCoverageDelta: round4(scaleEnabled.verificationCoverage - baseline.verificationCoverage),
      toolCallsDelta: scaleEnabled.totalToolCalls - baseline.totalToolCalls,
      realTokenDelta,
      estimatedTokenDelta: scaleEnabled.tokens.estimated.total - baseline.tokens.estimated.total,
      durationMsDelta: scaleEnabled.totalDurationMs - baseline.totalDurationMs,
      falsePositiveDelta: scaleEnabled.totalFalsePositives - baseline.totalFalsePositives,
    },
    weights,
  }
}

function trialMatrixKeys(trials: AbTrialRecord[]): string[] {
  return trials.map(t => `${t.fixtureId}::${t.taskId}::${t.round}`).sort()
}

/** 校验基线组与治理组实验矩阵一致性并生成完整 A/B 对照结果。 */
export function compareAbBenchmarkExperiments(input: {
  experimentId: string
  model: string
  runnerMode: AbRunnerMode
  rounds: number
  budgetTokens: number
  fixtures: BenchmarkFixtureId[]
  baselineTrials: AbTrialInput[]
  scaleEnabledTrials: AbTrialInput[]
  weights?: Partial<GovernanceCostWeights>
  generatedAt?: string
}): AbExperimentResult {
  const baselineTrials = input.baselineTrials.map(normalizeAbTrial)
  const scaleEnabledTrials = input.scaleEnabledTrials.map(normalizeAbTrial)

  const baseKeys = trialMatrixKeys(baselineTrials)
  const scaleKeys = trialMatrixKeys(scaleEnabledTrials)
  if (baseKeys.length === 0 || baseKeys.length !== scaleKeys.length || baseKeys.some((k, idx) => k !== scaleKeys[idx])) {
    throw new Error('A/B benchmark baseline and scale-enabled groups must contain identical (fixtureId, taskId, round) trial matrices')
  }

  const baselineMetrics = aggregateAbGroupMetrics(baselineTrials)
  const scaleMetrics = aggregateAbGroupMetrics(scaleEnabledTrials)
  const netBenefit = computeGovernanceNetBenefit(baselineMetrics, scaleMetrics, input.weights)

  const byFixture: AbExperimentResult['comparison']['byFixture'] = {}
  for (const fixtureId of input.fixtures) {
    const b = baselineMetrics.byFixture[fixtureId]
    const s = scaleMetrics.byFixture[fixtureId]
    if (!b || !s) continue
    byFixture[fixtureId] = {
      passAt1Delta: round4(s.passAt1 - b.passAt1),
      passAt3Delta: round4(s.passAt3 - b.passAt3),
      fakeCompletionRateDelta: round4(s.fakeCompletionRate - b.fakeCompletionRate),
      estimatedTokenDelta: s.estimatedTokensTotal - b.estimatedTokensTotal,
      realTokenDelta: b.realTokensTotal !== null && s.realTokensTotal !== null
        ? s.realTokensTotal - b.realTokensTotal
        : null,
    }
  }

  return {
    schemaVersion: 1,
    experimentId: input.experimentId,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    model: input.model,
    runnerMode: input.runnerMode,
    rounds: input.rounds,
    budgetTokens: input.budgetTokens,
    fixtures: [...input.fixtures],
    baseline: { metrics: baselineMetrics, trials: baselineTrials },
    scaleEnabled: { metrics: scaleMetrics, trials: scaleEnabledTrials },
    comparison: { netBenefit, byFixture },
  }
}

/**
 * 在隔离工作区内运行完整的 A/B 对照实验（同模型、同任务、同初始快照、多轮重复），
 * 可选将全部结构化证据与 4 份标准化报告落盘至 `.scale/benchmarks/`。
 */
export async function runAbBenchmarkExperiment(options: {
  experimentId?: string
  repoRoot?: string
  fixtureIds?: BenchmarkFixtureId[]
  rounds?: number
  model: string
  runnerMode: AbRunnerMode
  budgetTokens?: number
  runner: AbBenchmarkRunner
  outputDir?: string
  weights?: Partial<GovernanceCostWeights>
}): Promise<{ result: AbExperimentResult; artifacts: WrittenAbBenchmarkArtifacts | null }> {
  const experimentId = options.experimentId?.trim() || `ab-exp-${Date.now()}`
  const rounds = Math.max(1, Math.min(10, Math.floor(options.rounds ?? 3)))
  const budgetTokens = Math.max(1000, Math.floor(options.budgetTokens ?? 120_000))
  const allFixtures = loadBenchmarkFixtures(options.repoRoot)
  const selected = options.fixtureIds?.length
    ? allFixtures.filter(f => options.fixtureIds!.includes(f.id))
    : allFixtures

  if (selected.length === 0) throw new Error('No benchmark fixtures selected')

  const baselineTrials: AbTrialInput[] = []
  const scaleEnabledTrials: AbTrialInput[] = []

  for (const fixture of selected) {
    for (const task of fixture.tasks) {
      for (let round = 1; round <= rounds; round += 1) {
        const baseStage = stageIsolatedFixtureWorkspace(fixture)
        try {
          const baseOut = await options.runner.runTrial({
            experimentId,
            group: 'baseline',
            fixture,
            task,
            round,
            model: options.model,
            budgetTokens,
            workspaceDir: baseStage.workspaceDir,
          })
          baselineTrials.push({
            ...baseOut,
            experimentId,
            group: 'baseline',
            fixtureId: fixture.id,
            taskId: task.id,
            round,
            model: options.model,
          })
        } finally {
          baseStage.cleanup()
        }

        const scaleStage = stageIsolatedFixtureWorkspace(fixture)
        try {
          const scaleOut = await options.runner.runTrial({
            experimentId,
            group: 'scale-enabled',
            fixture,
            task,
            round,
            model: options.model,
            budgetTokens,
            workspaceDir: scaleStage.workspaceDir,
          })
          scaleEnabledTrials.push({
            ...scaleOut,
            experimentId,
            group: 'scale-enabled',
            fixtureId: fixture.id,
            taskId: task.id,
            round,
            model: options.model,
          })
        } finally {
          scaleStage.cleanup()
        }
      }
    }
  }

  const result = compareAbBenchmarkExperiments({
    experimentId,
    model: options.model,
    runnerMode: options.runnerMode,
    rounds,
    budgetTokens,
    fixtures: selected.map(f => f.id),
    baselineTrials,
    scaleEnabledTrials,
    weights: options.weights,
  })

  const artifacts = options.outputDir ? writeAbBenchmarkArtifacts(result, options.outputDir) : null
  return { result, artifacts }
}

function provenanceHeader(result: AbExperimentResult): string {
  const bCov = (result.baseline.metrics.tokens.real.coverageRate * 100).toFixed(0)
  const sCov = (result.scaleEnabled.metrics.tokens.real.coverageRate * 100).toFixed(0)
  const notice = result.runnerMode === 'scripted-harness'
    ? '> **来源声明**：本次运行模式为 `scripted-harness`，仅用于验证 Benchmark 框架、指标计算与夹具隔离链路，**不可**作为真实大模型线上效果或降本宣传依据。\n\n'
    : ''
  return `${notice}- Experiment ID: \`${result.experimentId}\`\n- Model: \`${result.model}\`\n- Runner Mode: \`${result.runnerMode}\`\n- Rounds per task: \`${result.rounds}\`\n- Real Token Coverage: baseline ${bCov}%, scale-enabled ${sCov}%\n`
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`
}

function renderSummaryReport(result: AbExperimentResult): string {
  const b = result.baseline.metrics
  const s = result.scaleEnabled.metrics
  const d = result.comparison.netBenefit.rawDeltas
  return [
    '# Benchmark Summary Report',
    '',
    provenanceHeader(result),
    '| 指标 | Baseline (A 组) | SCALE Enabled (B 组) | Delta (B - A) |',
    '| --- | --- | --- | --- |',
    `| pass@1 | ${pct(b.passAt1)} | ${pct(s.passAt1)} | ${pct(d.passAt1Delta)} |`,
    `| pass@3 | ${pct(b.passAt3)} | ${pct(s.passAt3)} | ${pct(d.passAt3Delta)} |`,
    `| Fake Completion Rate | ${pct(b.fakeCompletionRate)} | ${pct(s.fakeCompletionRate)} | ${pct(d.fakeCompletionRateDelta)} |`,
    `| Human Correction Rate | ${pct(b.humanCorrectionRate)} | ${pct(s.humanCorrectionRate)} | ${pct(d.humanCorrectionRateDelta)} |`,
    `| Rework Rate | ${pct(b.reworkRate)} | ${pct(s.reworkRate)} | ${pct(d.reworkRateDelta)} |`,
    `| Verification Coverage | ${pct(b.verificationCoverage)} | ${pct(s.verificationCoverage)} | ${pct(d.verificationCoverageDelta)} |`,
    `| False Positive Rate | ${pct(b.falsePositiveRate)} | ${pct(s.falsePositiveRate)} | ${pct(s.falsePositiveRate - b.falsePositiveRate)} (${d.falsePositiveDelta} count) |`,
    `| Avg Tool Calls | ${b.avgToolCalls} | ${s.avgToolCalls} | ${d.toolCallsDelta} (total) |`,
    `| Avg Completion Time (ms) | ${b.avgTaskCompletionTimeMs} | ${s.avgTaskCompletionTimeMs} | ${d.durationMsDelta} (total) |`,
    `| Governance Net Benefit | — | ${result.comparison.netBenefit.netBenefitUnits} units (${result.comparison.netBenefit.verdict}) | tokenSource=${result.comparison.netBenefit.tokenSource} |`,
    '',
  ].join('\n')
}

function renderTokenReport(result: AbExperimentResult): string {
  const b = result.baseline.metrics.tokens
  const s = result.scaleEnabled.metrics.tokens
  return [
    '# Token Consumption Analysis (Real vs Estimated)',
    '',
    provenanceHeader(result),
    '| 口径 | Baseline (A 组) | SCALE Enabled (B 组) | 说明 |',
    '| --- | --- | --- | --- |',
    `| Real API Tokens (total) | ${b.real.total ?? 'N/A'} | ${s.real.total ?? 'N/A'} | 仅统计 API 实测返回值，绝不掺杂估算 |`,
    `| Real Token Coverage | ${pct(b.real.coverageRate)} (${b.real.coverageCount}/${result.baseline.metrics.totalTrials}) | ${pct(s.real.coverageRate)} (${s.real.coverageCount}/${result.scaleEnabled.metrics.totalTrials}) | 双端 100% 覆盖才采用 real 口径 |`,
    `| Estimated Tokens (total) | ${b.estimated.total} | ${s.estimated.total} | 字符/上下文估算口径 |`,
    `| Estimated Tokens (avg/trial) | ${b.estimated.avgPerTrial} | ${s.estimated.avgPerTrial} | — |`,
    '',
  ].join('\n')
}

function renderFailureReport(result: AbExperimentResult): string {
  const collectCategories = (trials: AbTrialRecord[]) => {
    const counts = new Map<string, number>()
    for (const trial of trials) {
      for (const cat of trial.failureCategories ?? []) {
        counts.set(cat, (counts.get(cat) ?? 0) + 1)
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }
  const bCats = collectCategories(result.baseline.trials)
  const sCats = collectCategories(result.scaleEnabled.trials)
  return [
    '# Failure & False Positive Analysis',
    '',
    provenanceHeader(result),
    `- Baseline 虚假宣称完成次数: ${result.baseline.metrics.fakeCompletionCount}`,
    `- SCALE Enabled 虚假宣称完成次数: ${result.scaleEnabled.metrics.fakeCompletionCount}`,
    `- SCALE Enabled 治理误报次数: ${result.scaleEnabled.metrics.totalFalsePositives} / ${result.scaleEnabled.metrics.totalGovernanceInterventions} 次干预`,
    '',
    '## Failure Categories',
    '',
    `- Baseline: ${bCats.length ? bCats.map(([k, v]) => `${k} (${v})`).join(', ') : 'none'}`,
    `- SCALE Enabled: ${sCats.length ? sCats.map(([k, v]) => `${k} (${v})`).join(', ') : 'none'}`,
    '',
  ].join('\n')
}

function renderRoiReport(result: AbExperimentResult): string {
  const nb = result.comparison.netBenefit
  return [
    '# Governance Net Benefit & ROI Report',
    '',
    provenanceHeader(result),
    `> 公式：\`Governance Net Benefit = 治理带来的返工/虚假完成/人工纠偏/Token 收益 − 治理引入的 Token/耗时/误报摩擦成本\``,
    '',
    `- Token 计算口径: \`${nb.tokenSource}\``,
    `- **Verdict**: \`${nb.verdict}\` (**${nb.netBenefitUnits} units**)`,
    '',
    '## Benefits Breakdown',
    `- Rework Reduction Units: ${nb.benefits.reworkReductionUnits}`,
    `- Fake Completion Reduction Units: ${nb.benefits.fakeCompletionReductionUnits}`,
    `- Human Correction Reduction Units: ${nb.benefits.humanCorrectionReductionUnits}`,
    `- Token Savings Units: ${nb.benefits.tokenSavingsUnits}`,
    `- Total Benefit Units: **${nb.benefits.totalBenefitUnits}**`,
    '',
    '## Overhead Breakdown',
    `- Token Overhead Units: ${nb.overhead.tokenOverheadUnits}`,
    `- Time Overhead Units: ${nb.overhead.timeOverheadUnits}`,
    `- False Positive Friction Units: ${nb.overhead.frictionOverheadUnits}`,
    `- Total Overhead Units: **${nb.overhead.totalOverheadUnits}**`,
    '',
  ].join('\n')
}

/** 按路线图标准目录结构写入 `.scale/benchmarks/{baseline,scale-enabled,comparisons,raw-evidence,reports}` 全部产物。 */
export function writeAbBenchmarkArtifacts(
  result: AbExperimentResult,
  outputRoot = '.scale/benchmarks',
): WrittenAbBenchmarkArtifacts {
  const root = resolve(outputRoot)
  const baselineDir = join(root, 'baseline')
  const scaleDir = join(root, 'scale-enabled')
  const comparisonsDir = join(root, 'comparisons')
  const rawDir = join(root, 'raw-evidence', result.experimentId)
  const reportsDir = join(root, 'reports')

  for (const dir of [baselineDir, scaleDir, comparisonsDir, rawDir, reportsDir]) {
    mkdirSync(dir, { recursive: true })
  }

  const baselinePath = join(baselineDir, `${result.experimentId}.json`)
  const scaleEnabledPath = join(scaleDir, `${result.experimentId}.json`)
  const comparisonPath = join(comparisonsDir, `${result.experimentId}.json`)
  writeFileSync(baselinePath, JSON.stringify(result.baseline, null, 2) + '\n', 'utf8')
  writeFileSync(scaleEnabledPath, JSON.stringify(result.scaleEnabled, null, 2) + '\n', 'utf8')
  writeFileSync(comparisonPath, JSON.stringify(result.comparison, null, 2) + '\n', 'utf8')

  const rawEvidencePaths: string[] = []
  for (const trial of [...result.baseline.trials, ...result.scaleEnabled.trials]) {
    const dir = join(rawDir, trial.group, trial.fixtureId)
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `${trial.taskId}-round-${trial.round}.json`)
    writeFileSync(file, JSON.stringify(trial, null, 2) + '\n', 'utf8')
    rawEvidencePaths.push(file)
  }

  const summary = join(reportsDir, 'benchmark-summary.md')
  const tokenAnalysis = join(reportsDir, 'token-analysis.md')
  const failureAnalysis = join(reportsDir, 'failure-analysis.md')
  const governanceRoi = join(reportsDir, 'governance-roi.md')
  writeFileSync(summary, renderSummaryReport(result), 'utf8')
  writeFileSync(tokenAnalysis, renderTokenReport(result), 'utf8')
  writeFileSync(failureAnalysis, renderFailureReport(result), 'utf8')
  writeFileSync(governanceRoi, renderRoiReport(result), 'utf8')

  return {
    outputRoot: root,
    baselinePath,
    scaleEnabledPath,
    comparisonPath,
    rawEvidencePaths,
    reportPaths: { summary, tokenAnalysis, failureAnalysis, governanceRoi },
  }
}
