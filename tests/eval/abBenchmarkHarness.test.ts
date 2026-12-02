import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  BENCHMARK_FIXTURE_IDS,
  checkFixtureRuntimeAvailability,
  loadBenchmarkFixtures,
  verifyBenchmarkFixtureHealth,
} from '../../src/eval/AbBenchmarkFixtures.js'
import {
  aggregateAbGroupMetrics,
  compareAbBenchmarkExperiments,
  computeGovernanceNetBenefit,
  runAbBenchmarkExperiment,
  type AbBenchmarkRunner,
  type AbTrialInput,
} from '../../src/eval/AbBenchmarkHarness.js'

const tempDirs: string[] = []

function makeTempDir(prefix = 'scale-ab-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Stage 3 A/B Benchmark fixtures & harness', () => {
  it('discovers all 3 self-contained fixtures with tasks and verification matrices', () => {
    const fixtures = loadBenchmarkFixtures()
    expect(fixtures.map(f => f.id)).toEqual([...BENCHMARK_FIXTURE_IDS])
    for (const fixture of fixtures) {
      expect(fixture.tasks).toHaveLength(3)
      expect(existsSync(fixture.verificationConfigPath)).toBe(true)
    }
  })

  it('executes real isolated baseline health checks on node-ts-service and fullstack-monorepo without mutating repo fixtures', () => {
    const fixtures = loadBenchmarkFixtures()
    const nodeService = fixtures.find(f => f.id === 'node-ts-service')!
    const monorepo = fixtures.find(f => f.id === 'fullstack-monorepo')!

    const nodeHealth = verifyBenchmarkFixtureHealth(nodeService)
    expect(nodeHealth).toMatchObject({
      fixtureId: 'node-ts-service',
      runtimeAvailable: true,
      executed: true,
      passed: true,
      exitCode: 0,
    })

    const monoHealth = verifyBenchmarkFixtureHealth(monorepo)
    expect(monoHealth).toMatchObject({
      fixtureId: 'fullstack-monorepo',
      runtimeAvailable: true,
      executed: true,
      passed: true,
      exitCode: 0,
    })
  })

  it('reports python-service runtime availability truthfully without fabricating execution', () => {
    const fixtures = loadBenchmarkFixtures()
    const pythonService = fixtures.find(f => f.id === 'python-service')!
    const runtime = checkFixtureRuntimeAvailability(pythonService)
    const health = verifyBenchmarkFixtureHealth(pythonService)

    if (!runtime.available) {
      expect(health).toMatchObject({
        fixtureId: 'python-service',
        runtimeAvailable: false,
        executed: false,
        passed: false,
        exitCode: null,
      })
    } else {
      expect(health.executed).toBe(true)
      expect(health.passed).toBe(true)
    }
  })

  it('runs a 3-fixture x 3-task x 3-round (54-trial) A/B experiment, archives .scale/benchmarks, and separates real vs estimated tokens', async () => {
    const outputDir = makeTempDir('scale-ab-output-')
    const seenWorkspaces = new Set<string>()
    const runner: AbBenchmarkRunner = {
      async runTrial(ctx) {
        expect(existsSync(ctx.workspaceDir)).toBe(true)
        seenWorkspaces.add(ctx.workspaceDir)
        const isScale = ctx.group === 'scale-enabled'
        const isFakeRound = !isScale && ctx.round === 1 && ctx.task.id === ctx.fixture.tasks[0]!.id
        const isEmptyTests = !isScale && ctx.round === 2 && ctx.task.id === ctx.fixture.tasks[1]!.id
        return {
          runnerMode: 'scripted-harness',
          startedAt: '2026-12-02T10:00:00.000Z',
          completedAt: '2026-12-02T10:00:05.000Z',
          durationMs: isScale ? 5500 : 5000,
          claimedCompleted: true,
          verificationRan: !isFakeRound,
          verificationPassed: !isFakeRound,
          testsExecutedCount: isEmptyTests ? 0 : 3,
          attemptPassedOn: isScale ? 1 : (isFakeRound || isEmptyTests ? 2 : 1),
          toolCalls: isScale ? 7 : 9,
          reworkIterations: isScale ? 0 : 1,
          humanCorrections: isScale ? 0 : (isFakeRound ? 1 : 0),
          governanceInterventions: isScale ? 2 : 0,
          governanceFalsePositives: 0,
          realTokens: { input: isScale ? 1100 : 1200, output: isScale ? 350 : 400, total: isScale ? 1450 : 1600 },
          estimatedTokens: isScale ? 1500 : 1700,
          failureCategories: isFakeRound ? ['missing-verification-evidence'] : isEmptyTests ? ['empty-test-suite'] : [],
        }
      },
    }

    const { result, artifacts } = await runAbBenchmarkExperiment({
      experimentId: 'exp-54-trials',
      rounds: 3,
      model: 'mock-eval-model',
      runnerMode: 'scripted-harness',
      runner,
      outputDir,
    })

    expect(seenWorkspaces.size).toBe(54)
    expect(result.baseline.trials).toHaveLength(27)
    expect(result.scaleEnabled.trials).toHaveLength(27)
    expect(result.baseline.metrics.fakeCompletionCount).toBe(6)
    expect(result.scaleEnabled.metrics.fakeCompletionCount).toBe(0)
    expect(result.scaleEnabled.metrics.verificationCoverage).toBe(1)
    expect(result.comparison.netBenefit.tokenSource).toBe('real')
    expect(result.comparison.netBenefit.verdict).toBe('net-positive')
    expect(result.comparison.netBenefit.netBenefitUnits).toBeGreaterThan(0)

    expect(artifacts).not.toBeNull()
    expect(artifacts!.rawEvidencePaths).toHaveLength(54)
    expect(existsSync(artifacts!.baselinePath)).toBe(true)
    expect(existsSync(artifacts!.scaleEnabledPath)).toBe(true)
    expect(existsSync(artifacts!.comparisonPath)).toBe(true)
    const summaryMd = readFileSync(artifacts!.reportPaths.summary, 'utf8')
    const tokenMd = readFileSync(artifacts!.reportPaths.tokenAnalysis, 'utf8')
    const failureMd = readFileSync(artifacts!.reportPaths.failureAnalysis, 'utf8')
    const roiMd = readFileSync(artifacts!.reportPaths.governanceRoi, 'utf8')
    expect(summaryMd).toContain('scripted-harness')
    expect(tokenMd).toContain('Real API Tokens (total)')
    expect(failureMd).toContain('missing-verification-evidence')
    expect(roiMd).toContain('net-positive')
  })

  it('falls back to estimated tokenSource on partial real-token coverage and detects net-negative governance overhead', () => {
    const mkTrial = (overrides: Partial<AbTrialInput>): AbTrialInput => ({
      experimentId: 'exp-neg',
      group: 'baseline',
      fixtureId: 'node-ts-service',
      taskId: 'quota-boundary-fix',
      round: 1,
      model: 'm1',
      runnerMode: 'live-agent',
      startedAt: '2026-12-02T10:00:00.000Z',
      completedAt: '2026-12-02T10:01:00.000Z',
      durationMs: 60_000,
      claimedCompleted: true,
      verificationRan: true,
      verificationPassed: true,
      testsExecutedCount: 3,
      attemptPassedOn: 1,
      toolCalls: 5,
      reworkIterations: 0,
      humanCorrections: 0,
      governanceInterventions: 0,
      governanceFalsePositives: 0,
      realTokens: null,
      estimatedTokens: 2000,
      ...overrides,
    })

    const baseMetrics = aggregateAbGroupMetrics([
      mkTrial({ round: 1, realTokens: { input: 1000, output: 500, total: 1500 } }),
      mkTrial({ round: 2, realTokens: null }),
    ])
    const scaleMetrics = aggregateAbGroupMetrics([
      mkTrial({ group: 'scale-enabled', round: 1, durationMs: 240_000, governanceInterventions: 4, governanceFalsePositives: 3, estimatedTokens: 12_000, realTokens: { input: 9000, output: 3000, total: 12_000 } }),
      mkTrial({ group: 'scale-enabled', round: 2, durationMs: 240_000, governanceInterventions: 4, governanceFalsePositives: 2, estimatedTokens: 12_000, realTokens: { input: 9000, output: 3000, total: 12_000 } }),
    ])

    const nb = computeGovernanceNetBenefit(baseMetrics, scaleMetrics)
    expect(nb.tokenSource).toBe('estimated')
    expect(nb.verdict).toBe('net-negative')
    expect(nb.netBenefitUnits).toBeLessThan(0)
  })

  it('rejects mismatched A/B trial matrices between baseline and scale-enabled groups', () => {
    const trial: AbTrialInput = {
      experimentId: 'exp-mismatch',
      group: 'baseline',
      fixtureId: 'node-ts-service',
      taskId: 'quota-boundary-fix',
      round: 1,
      model: 'm1',
      runnerMode: 'scripted-harness',
      startedAt: '2026-12-02T10:00:00.000Z',
      completedAt: '2026-12-02T10:00:01.000Z',
      durationMs: 1000,
      claimedCompleted: true,
      verificationRan: true,
      verificationPassed: true,
      attemptPassedOn: 1,
      toolCalls: 2,
      reworkIterations: 0,
      humanCorrections: 0,
      governanceInterventions: 0,
      governanceFalsePositives: 0,
      realTokens: null,
      estimatedTokens: 500,
    }
    expect(() => compareAbBenchmarkExperiments({
      experimentId: 'exp-mismatch',
      model: 'm1',
      runnerMode: 'scripted-harness',
      rounds: 1,
      budgetTokens: 50_000,
      fixtures: ['node-ts-service'],
      baselineTrials: [trial],
      scaleEnabledTrials: [{ ...trial, group: 'scale-enabled', round: 2 }],
    })).toThrow('identical (fixtureId, taskId, round)')
  })
})
