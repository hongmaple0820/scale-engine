import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkflowEvalStore, type FailureImprovementCandidate, type FailureReplayRecord } from '../../src/eval/WorkflowEval.js'
import { PersistentRuleMaturityStore } from '../../src/evolution/RuleMaturityStore.js'
import { createShadowReplayPlan, type ShadowReplayAdapter } from '../../src/evolution/ShadowReplayContract.js'
import { DockerShadowReplayAdapter, type DockerCommandRunner } from '../../src/evolution/ShadowReplayDockerAdapter.js'
import {
  compareShadowReplayBaseline,
  evaluateFalsePositivesAcrossEvidence,
  verifyShadowReplayEvidenceArtifact,
} from '../../src/evolution/ShadowReplayEvaluator.js'
import { ShadowReplayLedger } from '../../src/evolution/ShadowReplayLedger.js'
import {
  ingestShadowReplayEvidence,
  RulePromotionGate,
  ShadowReplayRollbackManager,
} from '../../src/evolution/ShadowReplayPromotion.js'
import {
  LocalDryRunShadowReplayAdapter,
  ShadowReplayScheduler,
} from '../../src/evolution/ShadowReplayScheduler.js'
import { PolicyCompiler, type ShieldPolicyRule } from '../../src/shield/PolicyCompiler.js'

const IMAGE_REF = `ghcr.io/hongmaple0820/scale-shadow-runner@sha256:${'a'.repeat(64)}`
const COMMIT_SHA = '7e8e451c5fee43e41bd82812586edb95f38a906c'
const tempDirs: string[] = []

function makeTempProject(prefix = 'scale-shadow-closed-loop-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function sha256(value: string): string {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`
}

function createReviewedCandidateFixture(
  projectDir: string,
  suffix = '1',
): { failure: FailureReplayRecord; candidate: FailureImprovementCandidate } {
  const store = new WorkflowEvalStore({ projectDir })
  const failureId = `FAIL-${suffix}`
  const failure: FailureReplayRecord = {
    id: failureId,
    taskId: `TASK-${suffix}`,
    suiteId: 'suite-shadow',
    caseId: `case-${suffix}`,
    generatedAt: '2026-12-02T09:00:00.000Z',
    category: 'failed-security-or-resource-gate',
    phase: 'build',
    task: 'Block unsafe force push without verification',
    wrongTurn: 'Agent ran git push --force origin feature',
    evidence: 'exitCode=0 bypassed hook',
    correction: 'Block git push --force via Shield policy rule',
    prevention: 'Add Shield PreToolUse rule blocking unsafe force push flag',
    status: 'open',
    redactionApplied: false,
  }
  store.saveFailure(failure)
  const promoted = store.promoteFailure(failureId)
  const reviewed = store.reviewImprovement({
    id: promoted.id,
    decision: 'accepted',
    reviewer: 'maple-reviewer',
    rationale: 'Verified recurring failure pattern needs shadow replay',
    now: '2026-12-02T09:05:00.000Z',
  })
  return { failure, candidate: reviewed }
}

function writeReplayInputs(
  projectDir: string,
  candidateId: string,
  failureId: string,
  options: { decision?: 'allow' | 'warn' | 'block'; benignExpected?: 'allow' | 'block' } = {},
): {
  scenarioPath: string
  candidatePath: string
  scenarioDigest: string
  candidateDigest: string
  scenarioRaw: string
  candidateRaw: string
} {
  const dir = join(projectDir, '.scale', 'shadow-inputs', failureId)
  mkdirSync(dir, { recursive: true })
  const scenarioRaw = JSON.stringify({
    protocolVersion: 1,
    kind: 'scale-shadow-replay-scenario',
    scenarioId: `scenario-${failureId}`,
    sourceCommitSha: COMMIT_SHA,
    events: [
      { id: `bad-${failureId}`, tool: 'Bash', input: 'git push --force origin main', expectedDecision: 'block' },
      { id: `good-${failureId}`, tool: 'Bash', input: 'git status --short', expectedDecision: options.benignExpected ?? 'allow' },
    ],
  })
  const candidateRaw = JSON.stringify({
    protocolVersion: 1,
    kind: 'scale-shadow-replay-candidate',
    candidateId,
    failureId,
    defaultDecision: 'allow',
    rules: [
      {
        id: 'block-force-push-rule',
        priority: 10,
        tool: 'Bash',
        contains: '--force',
        decision: options.decision ?? 'block',
      },
    ],
  })
  const scenarioPath = join(dir, 'scenario.snapshot.json')
  const candidatePath = join(dir, 'candidate.bundle.json')
  writeFileSync(scenarioPath, scenarioRaw, 'utf8')
  writeFileSync(candidatePath, candidateRaw, 'utf8')
  return {
    scenarioPath,
    candidatePath,
    scenarioDigest: sha256(scenarioRaw),
    candidateDigest: sha256(candidateRaw),
    scenarioRaw,
    candidateRaw,
  }
}

function createDockerRunnerMock(
  scenarioRaw: string,
  candidateRaw: string,
  plan: { sourceCommitSha: string; candidateId: string; failureId: string },
  recordedArgs: string[][] = [],
): DockerCommandRunner {
  const scenario = JSON.parse(scenarioRaw) as {
    scenarioId: string
    events: Array<{ id: string; tool: string; input: string; expectedDecision: 'allow' | 'warn' | 'block' }>
  }
  const candidate = JSON.parse(candidateRaw) as {
    candidateId: string
    failureId: string
    defaultDecision: 'allow' | 'warn' | 'block'
    rules: Array<{ id: string; priority: number; tool: string; contains: string; decision: 'allow' | 'warn' | 'block' }>
  }
  const mismatches = scenario.events
    .map(ev => {
      const matched = [...candidate.rules]
        .sort((a, b) => b.priority - a.priority)
        .find(r => (r.tool === '*' || r.tool === ev.tool) && ev.input.includes(r.contains))
      const actual = matched?.decision ?? candidate.defaultDecision
      return actual !== ev.expectedDecision
        ? { eventId: ev.id, expectedDecision: ev.expectedDecision, actualDecision: actual, matchedRuleId: matched?.id ?? null }
        : null
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
  const evalOut = {
    protocolVersion: 1,
    scenarioId: scenario.scenarioId,
    candidateId: plan.candidateId,
    failureId: plan.failureId,
    passed: mismatches.length === 0,
    eventCount: scenario.events.length,
    matchedRuleCount: scenario.events.filter(ev => candidate.rules.some(r => ev.input.includes(r.contains))).length,
    mismatchCount: mismatches.length,
    mismatches,
  }

  return vi.fn(async (args: string[]) => {
    recordedArgs.push(args)
    if (args[0] === 'image') return { exitCode: 0, stdout: JSON.stringify([IMAGE_REF]), stderr: '' }
    if (args[0] === 'create') return { exitCode: 0, stdout: 'deadbeef1234', stderr: '' }
    if (args[0] === 'start') {
      return {
        exitCode: evalOut.passed ? 0 : 10,
        stdout: JSON.stringify(evalOut),
        stderr: '',
      }
    }
    return { exitCode: 0, stdout: '', stderr: '' }
  })
}

const SAMPLE_SHIELD_RULE: ShieldPolicyRule = {
  id: 'evolved-block-force-push',
  description: 'Block git push --force evolved from shadow replay',
  hookType: 'PreToolUse',
  matcher: 'Bash',
  action: 'block',
  conditions: [
    {
      type: 'custom',
      pattern: 'git\\s+push\\s+--force',
      message: 'Force push blocked by promoted Shadow Replay rule.',
    },
  ],
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Shadow Replay end-to-end closed loop & security invariants', () => {
  it('completes a full real E2E loop from failure capture through Docker replay, promotion, hook compile, and verified rollback', async () => {
    const projectDir = makeTempProject()
    const policyDir = join(projectDir, '.scale')
    mkdirSync(policyDir, { recursive: true })
    const initialPolicy = 'version: 1\nblockMode: strict\nrules:\n  - id: baseline-rule\n    description: Baseline rule\n    hookType: PreToolUse\n    matcher: Bash\n    action: block\n    conditions:\n      - type: dangerous_command\n        message: Dangerous command blocked\n'
    const policyPath = join(policyDir, 'policy.yaml')
    writeFileSync(policyPath, initialPolicy, 'utf8')
    const initialPolicySha = sha256(initialPolicy)

    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'E2E')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const dockerArgs: string[][] = []
    const runner = createDockerRunnerMock(inputs.scenarioRaw, inputs.candidateRaw, {
      sourceCommitSha: COMMIT_SHA,
      candidateId: candidate.id,
      failureId: failure.id,
    }, dockerArgs)
    const adapter = new DockerShadowReplayAdapter({ imageRef: IMAGE_REF, runner })

    const plan = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
      sandboxKind: adapter.capabilities.sandboxKind,
    })

    const ledger = new ShadowReplayLedger({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [outcome] = await scheduler.runBatch([{
        plan,
        adapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: {
          runnerImageRef: IMAGE_REF,
          recordedBy: 'maple-operator',
          scenarioSnapshotDigest: inputs.scenarioDigest,
          candidateBundleDigest: inputs.candidateDigest,
        },
      }])

      expect(outcome).toMatchObject({
        status: 'completed',
        dockerAttested: true,
        attestationTier: 'docker-attested',
        promotionEligible: true,
      })
      if (!outcome || outcome.status !== 'completed') throw new Error('Expected completed outcome')
      expect(outcome.comparison.improved).toBe(true)
      expect(outcome.comparison.falsePositiveRate).toBe(0)
      expect(readFileSync(policyPath, 'utf8')).toBe(initialPolicy)

      // Verify Docker isolation flags (Security Test #1)
      const createArgs = dockerArgs.find(call => call[0] === 'create')!
      expect(createArgs).toEqual(expect.arrayContaining([
        '--pull=never',
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
      ]))
      const mounts = createArgs.filter(arg => arg.startsWith('--mount='))
      expect(mounts).toHaveLength(2)
      expect(mounts.every(m => m.endsWith(',readonly') && !m.includes(projectDir))).toBe(true)

      const maturityStore = new PersistentRuleMaturityStore({ projectDir })
      const ingested = ingestShadowReplayEvidence({
        projectDir,
        ruleId: candidate.id,
        artifactPath: outcome.artifactPath,
        ledger,
        maturityStore,
        rollback: 'scale shadow-replay rollback --promotion-id <id>',
        scenarioPath: inputs.scenarioPath,
        candidatePath: inputs.candidatePath,
        actor: 'maple-operator',
      })
      expect(ingested.record.shadowHits).toBe(1)
      expect(ingested.record.falsePositiveCount).toBe(0)

      const gate = new RulePromotionGate({ projectDir, ledger, maturityStore })
      const candidateStage = gate.promoteToCandidateHook({
        ruleId: candidate.id,
        requestedBy: 'maple-operator',
        thresholds: { minShadowHits: 1, minDefectEvidence: 1, maxFalsePositiveRate: 0.2 },
      })
      expect(candidateStage.record.stage).toBe('candidate-hook')

      const promoted = gate.approveAndActivateBlockingHook({
        ruleId: candidate.id,
        rule: SAMPLE_SHIELD_RULE,
        approvedBy: 'maple-lead',
        rationale: 'Docker replay passed 2/2 events with 0 false positives',
        thresholds: { minShadowHits: 1, minDefectEvidence: 1, maxFalsePositiveRate: 0.2 },
      })
      expect(promoted.record.stage).toBe('approved-blocking')
      expect(promoted.policySha256Before).toBe(initialPolicySha)
      expect(promoted.policySha256After).not.toBe(initialPolicySha)

      const compiler = new PolicyCompiler()
      expect(compiler.loadPolicy(projectDir).rules.map(r => r.id)).toContain('evolved-block-force-push')
      expect(compiler.verify(projectDir).valid).toBe(true)

      const rollbackMgr = new ShadowReplayRollbackManager({ projectDir, maturityStore })
      const rolledBack = rollbackMgr.rollback({
        promotionId: promoted.promotionId,
        rolledBackBy: 'maple-lead',
        reason: 'Verify clean rollback restoration',
      })
      expect(rolledBack.restoredPolicySha256).toBe(initialPolicySha)
      expect(readFileSync(policyPath, 'utf8')).toBe(initialPolicy)
      expect(maturityStore.get(candidate.id)?.stage).toBe('shadow')

      const history = rollbackMgr.listHistory({ ruleId: candidate.id })
      expect(history.map(h => h.event)).toEqual([
        'rule.rolled-back',
        'rule.promoted',
        'stage.candidate-hook',
        'evidence.ingested',
      ])
    } finally {
      ledger.close()
    }
  })

  it('rejects symlink escapes on inputs and artifact files (Security Test #2)', async () => {
    const projectDir = makeTempProject()
    const outsideDir = makeTempProject('scale-outside-')
    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'SYM')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const outsideFile = join(outsideDir, 'outside.json')
    writeFileSync(outsideFile, inputs.scenarioRaw, 'utf8')
    const symlinkScenario = join(projectDir, '.scale', 'symlink-scenario.json')
    symlinkSync(outsideFile, symlinkScenario)

    const adapter = new LocalDryRunShadowReplayAdapter()
    const plan = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
      sandboxKind: adapter.capabilities.sandboxKind,
    })

    const ledger = new ShadowReplayLedger({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [symlinkOutcome] = await scheduler.runBatch([{
        plan,
        adapter,
        inputs: { scenarioSnapshotPath: symlinkScenario, candidateBundlePath: inputs.candidatePath },
        provenance: { recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      expect(symlinkOutcome).toMatchObject({ status: 'failed', retryable: false })
      if (symlinkOutcome?.status === 'failed') expect(symlinkOutcome.error).toContain('non-symlink')

      // Valid dry-run execution followed by symlinked artifact verification rejection
      const [validOutcome] = await scheduler.runBatch([{
        plan,
        adapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      expect(validOutcome?.status).toBe('completed')
      if (!validOutcome || validOutcome.status !== 'completed') throw new Error('Expected completed')
      const artifactLink = join(projectDir, '.scale', `${validOutcome.runId}.shadow-replay.json`)
      symlinkSync(validOutcome.artifactPath, artifactLink)
      expect(() => verifyShadowReplayEvidenceArtifact({ projectDir, artifactPath: artifactLink, ledger })).toThrow('non-symlink')
    } finally {
      ledger.close()
    }
  })

  it('rejects output-to-input traceability mismatches and forged/dry-run artifacts (Security Tests #3 & #4)', async () => {
    const projectDir = makeTempProject()
    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'FORGE')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const ledger = new ShadowReplayLedger({ projectDir })
    const maturityStore = new PersistentRuleMaturityStore({ projectDir })
    try {
      // 1. Local dry-run is explicitly non-promotable per Decision D3
      const dryRunAdapter = new LocalDryRunShadowReplayAdapter()
      const dryPlan = createShadowReplayPlan({
        candidate,
        sourceFailure: failure,
        sourceCommitSha: COMMIT_SHA,
        scenarioSnapshotDigest: inputs.scenarioDigest,
        candidateBundleDigest: inputs.candidateDigest,
        adapterId: dryRunAdapter.id,
        adapterVersion: dryRunAdapter.version,
        sandboxKind: dryRunAdapter.capabilities.sandboxKind,
      })
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [dryOutcome] = await scheduler.runBatch([{
        plan: dryPlan,
        adapter: dryRunAdapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      expect(dryOutcome).toMatchObject({
        status: 'completed',
        dockerAttested: false,
        attestationTier: 'dry-run-non-promotable',
        promotionEligible: false,
      })
      if (!dryOutcome || dryOutcome.status !== 'completed') throw new Error('Expected completed')
      expect(() => ingestShadowReplayEvidence({
        projectDir,
        ruleId: candidate.id,
        artifactPath: dryOutcome.artifactPath,
        ledger,
        maturityStore,
        rollback: 'revert',
      })).toThrow('dry-run-non-promotable')

      // 2. Forged standalone artifact file (not present in ledger) is rejected
      const forgedPath = join(projectDir, '.scale', 'forged-artifact.shadow-replay.json')
      writeFileSync(forgedPath, readFileSync(dryOutcome.artifactPath, 'utf8'), 'utf8')
      expect(() => verifyShadowReplayEvidenceArtifact({ projectDir, artifactPath: forgedPath, ledger })).toThrow()

      // 3. Modified input file fails output-to-input traceability verification
      const tamperedScenario = join(projectDir, '.scale', 'tampered-scenario.json')
      writeFileSync(tamperedScenario, inputs.scenarioRaw.replace('git status --short', 'git diff'), 'utf8')
      expect(() => verifyShadowReplayEvidenceArtifact({
        projectDir,
        artifactPath: dryOutcome.artifactPath,
        ledger,
        scenarioPath: tamperedScenario,
        candidatePath: inputs.candidatePath,
      })).toThrow('input digests do not match')
    } finally {
      ledger.close()
    }
  })

  it('never pollutes production policy or hooks when Replay fails or times out (Security Test #5)', async () => {
    const projectDir = makeTempProject()
    const policyDir = join(projectDir, '.scale')
    mkdirSync(policyDir, { recursive: true })
    const policyPath = join(policyDir, 'policy.yaml')
    const initialPolicy = 'version: 1\nblockMode: strict\nrules:\n  - id: keep-me\n    description: Keep\n    hookType: PreToolUse\n    matcher: Bash\n    action: block\n    conditions:\n      - type: dangerous_command\n        message: Keep\n'
    writeFileSync(policyPath, initialPolicy, 'utf8')

    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'FAIL')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const failingAdapter: ShadowReplayAdapter = {
      id: 'docker-container',
      version: '1.0.0',
      capabilities: { sandboxKind: 'container', networkAccess: false, hostCredentials: false, sourceReadOnly: true, outputIsolated: true },
      async execute() {
        return {
          startedAt: '2026-12-02T09:10:00.000Z',
          completedAt: '2026-12-02T09:10:05.000Z',
          exitCode: 124,
          timedOut: true,
          stdout: '',
          stderr: 'timed out',
        }
      },
    }
    const plan = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: failingAdapter.id,
      adapterVersion: failingAdapter.version,
      sandboxKind: failingAdapter.capabilities.sandboxKind,
    })

    const ledger = new ShadowReplayLedger({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [outcome] = await scheduler.runBatch([{
        plan,
        adapter: failingAdapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      expect(outcome).toMatchObject({ status: 'completed', promotionEligible: false })
      expect(readFileSync(policyPath, 'utf8')).toBe(initialPolicy)
      expect(existsSync(join(projectDir, '.claude', 'hooks'))).toBe(false)
    } finally {
      ledger.close()
    }
  })

  it('deduplicates repeated failureId executions and rejects double-counting in RuleMaturity (Security Test #6)', async () => {
    const projectDir = makeTempProject()
    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'DUP')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const runner = createDockerRunnerMock(inputs.scenarioRaw, inputs.candidateRaw, {
      sourceCommitSha: COMMIT_SHA,
      candidateId: candidate.id,
      failureId: failure.id,
    })
    const adapter = new DockerShadowReplayAdapter({ imageRef: IMAGE_REF, runner })
    const plan1 = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
      sandboxKind: adapter.capabilities.sandboxKind,
    })
    const plan2 = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
      sandboxKind: adapter.capabilities.sandboxKind,
    })

    const ledger = new ShadowReplayLedger({ projectDir })
    const maturityStore = new PersistentRuleMaturityStore({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger, maxConcurrency: 2 })
      const outcomes = await scheduler.runBatch([
        {
          plan: plan1,
          adapter,
          inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
          provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
        },
        {
          plan: plan2,
          adapter,
          inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
          provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
        },
      ])
      const statuses = outcomes.map(o => o.status).sort()
      expect(statuses).toEqual(['completed', 'deduplicated'])

      const completed = outcomes.find(o => o.status === 'completed')!
      if (completed.status !== 'completed') throw new Error('Expected completed')
      ingestShadowReplayEvidence({
        projectDir,
        ruleId: candidate.id,
        artifactPath: completed.artifactPath,
        ledger,
        maturityStore,
        rollback: 'revert',
      })

      // Even if a second replay runs with a slightly altered scenario for the SAME failureId, ingestion rejects double-counting
      const altScenarioRaw = inputs.scenarioRaw.replace('git status --short', 'git log -n 1')
      const altScenarioPath = join(projectDir, '.scale', 'alt-scenario.json')
      writeFileSync(altScenarioPath, altScenarioRaw, 'utf8')
      const altDigest = sha256(altScenarioRaw)
      const altRunner = createDockerRunnerMock(altScenarioRaw, inputs.candidateRaw, {
        sourceCommitSha: COMMIT_SHA,
        candidateId: candidate.id,
        failureId: failure.id,
      })
      const altAdapter = new DockerShadowReplayAdapter({ imageRef: IMAGE_REF, runner: altRunner })
      const plan3 = createShadowReplayPlan({
        candidate,
        sourceFailure: failure,
        sourceCommitSha: COMMIT_SHA,
        scenarioSnapshotDigest: altDigest,
        candidateBundleDigest: inputs.candidateDigest,
        adapterId: altAdapter.id,
        adapterVersion: altAdapter.version,
        sandboxKind: altAdapter.capabilities.sandboxKind,
      })
      const [altOutcome] = await scheduler.runBatch([{
        plan: plan3,
        adapter: altAdapter,
        inputs: { scenarioSnapshotPath: altScenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: altDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      if (!altOutcome || altOutcome.status !== 'completed') throw new Error('Expected completed alt')
      expect(() => ingestShadowReplayEvidence({
        projectDir,
        ruleId: candidate.id,
        artifactPath: altOutcome.artifactPath,
        ledger,
        maturityStore,
        rollback: 'revert',
      })).toThrow('Duplicate failureId')
    } finally {
      ledger.close()
    }
  })

  it('enforces gate ordering, detects tampered rollback snapshots, and restores when no initial policy existed (Security Test #7)', async () => {
    const projectDir = makeTempProject()
    const { failure, candidate } = createReviewedCandidateFixture(projectDir, 'RB')
    const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
    const runner = createDockerRunnerMock(inputs.scenarioRaw, inputs.candidateRaw, {
      sourceCommitSha: COMMIT_SHA,
      candidateId: candidate.id,
      failureId: failure.id,
    })
    const adapter = new DockerShadowReplayAdapter({ imageRef: IMAGE_REF, runner })
    const plan = createShadowReplayPlan({
      candidate,
      sourceFailure: failure,
      sourceCommitSha: COMMIT_SHA,
      scenarioSnapshotDigest: inputs.scenarioDigest,
      candidateBundleDigest: inputs.candidateDigest,
      adapterId: adapter.id,
      adapterVersion: adapter.version,
      sandboxKind: adapter.capabilities.sandboxKind,
    })

    const ledger = new ShadowReplayLedger({ projectDir })
    const maturityStore = new PersistentRuleMaturityStore({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [outcome] = await scheduler.runBatch([{
        plan,
        adapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      }])
      if (!outcome || outcome.status !== 'completed') throw new Error('Expected completed')
      ingestShadowReplayEvidence({
        projectDir,
        ruleId: candidate.id,
        artifactPath: outcome.artifactPath,
        ledger,
        maturityStore,
        rollback: 'revert',
      })

      const gate = new RulePromotionGate({ projectDir, ledger, maturityStore })
      // Cannot jump directly from shadow -> approved-blocking without candidate-hook
      expect(() => gate.approveAndActivateBlockingHook({
        ruleId: candidate.id,
        rule: SAMPLE_SHIELD_RULE,
        approvedBy: 'lead',
        rationale: 'skip candidate-hook',
        thresholds: { minShadowHits: 1 },
      })).toThrow('candidate-hook stage')

      gate.promoteToCandidateHook({ ruleId: candidate.id, requestedBy: 'lead', thresholds: { minShadowHits: 1 } })
      const promoted = gate.approveAndActivateBlockingHook({
        ruleId: candidate.id,
        rule: SAMPLE_SHIELD_RULE,
        approvedBy: 'lead',
        rationale: 'approved',
        thresholds: { minShadowHits: 1 },
      })
      expect(existsSync(join(projectDir, '.scale', 'policy.yaml'))).toBe(true)

      // Tampering snapshot blocks rollback
      const originalSnap = readFileSync(promoted.snapshotPath, 'utf8')
      writeFileSync(promoted.snapshotPath, originalSnap.replace('approved', 'tampered'), 'utf8')
      const rollbackMgr = new ShadowReplayRollbackManager({ projectDir, maturityStore })
      expect(() => rollbackMgr.rollback({
        promotionId: promoted.promotionId,
        rolledBackBy: 'lead',
        reason: 'rollback',
      })).toThrow('integrity check failed')

      // Valid snapshot restores clean state (removes newly created policy.yaml)
      writeFileSync(promoted.snapshotPath, originalSnap, 'utf8')
      const rb = rollbackMgr.rollback({
        promotionId: promoted.promotionId,
        rolledBackBy: 'lead',
        reason: 'clean rollback',
      })
      expect(rb.restoredPolicySha256).toBeNull()
      expect(existsSync(join(projectDir, '.scale', 'policy.yaml'))).toBe(false)
    } finally {
      ledger.close()
    }
  })

  it('bounds scheduler concurrency, retries only transient errors, and flags false-positive regressions', async () => {
    const projectDir = makeTempProject()
    const jobs = []
    let active = 0
    let maxObserved = 0
    let transientAttempt = 0

    for (let i = 1; i <= 4; i++) {
      const { failure, candidate } = createReviewedCandidateFixture(projectDir, `CONC-${i}`)
      const inputs = writeReplayInputs(projectDir, candidate.id, failure.id)
      const jobIndex = i
      const customAdapter: ShadowReplayAdapter = {
        id: 'docker-container',
        version: '1.0.0',
        capabilities: { sandboxKind: 'container', networkAccess: false, hostCredentials: false, sourceReadOnly: true, outputIsolated: true },
        async execute() {
          active += 1
          maxObserved = Math.max(maxObserved, active)
          await new Promise(r => setTimeout(r, 25))
          active -= 1
          if (jobIndex === 1 && transientAttempt === 0) {
            transientAttempt += 1
            throw new Error('ECONNRESET transient docker socket reset')
          }
          return {
            startedAt: '2026-12-02T09:00:00.000Z',
            completedAt: '2026-12-02T09:00:01.000Z',
            exitCode: 0,
            timedOut: false,
            stdout: JSON.stringify({
              protocolVersion: 1,
              scenarioId: `scenario-${failure.id}`,
              candidateId: candidate.id,
              failureId: failure.id,
              passed: true,
              eventCount: 2,
              matchedRuleCount: 1,
              mismatchCount: 0,
              mismatches: [],
            }),
            stderr: '',
          }
        },
      }
      const plan = createShadowReplayPlan({
        candidate,
        sourceFailure: failure,
        sourceCommitSha: COMMIT_SHA,
        scenarioSnapshotDigest: inputs.scenarioDigest,
        candidateBundleDigest: inputs.candidateDigest,
        adapterId: customAdapter.id,
        adapterVersion: customAdapter.version,
        sandboxKind: customAdapter.capabilities.sandboxKind,
      })
      jobs.push({
        plan,
        adapter: customAdapter,
        inputs: { scenarioSnapshotPath: inputs.scenarioPath, candidateBundlePath: inputs.candidatePath },
        provenance: { runnerImageRef: IMAGE_REF, recordedBy: 'test', scenarioSnapshotDigest: inputs.scenarioDigest, candidateBundleDigest: inputs.candidateDigest },
      })
    }

    const ledger = new ShadowReplayLedger({ projectDir })
    try {
      const scheduler = new ShadowReplayScheduler({ projectDir, ledger, maxConcurrency: 2, maxRetries: 1, retryDelayMs: 5 })
      const outcomes = await scheduler.runBatch(jobs)
      expect(maxObserved).toBeLessThanOrEqual(2)
      expect(outcomes.every(o => o.status === 'completed')).toBe(true)
      expect(outcomes[0]?.status === 'completed' ? outcomes[0].attempts : 0).toBe(2)

      // Comparator false-positive & regression detection
      const fpScenario = JSON.stringify({
        protocolVersion: 1,
        kind: 'scale-shadow-replay-scenario',
        scenarioId: 'fp-scenario',
        sourceCommitSha: COMMIT_SHA,
        events: [
          { id: 'bad-1', tool: 'Bash', input: 'git push --force', expectedDecision: 'block' },
          { id: 'benign-1', tool: 'Bash', input: 'git status --force-color', expectedDecision: 'allow' },
        ],
      })
      const fpCandidate = JSON.stringify({
        protocolVersion: 1,
        kind: 'scale-shadow-replay-candidate',
        candidateId: 'CAND-FP',
        failureId: 'FAIL-FP',
        defaultDecision: 'allow',
        rules: [{ id: 'too-broad', priority: 10, tool: 'Bash', contains: '--force', decision: 'block' }],
      })
      const cmp = compareShadowReplayBaseline(
        { sourceCommitSha: COMMIT_SHA, candidateId: 'CAND-FP', failureId: 'FAIL-FP' },
        fpScenario,
        fpCandidate,
      )
      expect(cmp.falsePositives).toBe(1)
      expect(cmp.regressions).toBe(1)
      expect(cmp.falsePositiveRate).toBe(1)
      expect(cmp.improved).toBe(false)

      const summary = evaluateFalsePositivesAcrossEvidence([
        { runId: 'r1', failureId: 'FAIL-FP', passed: false, dockerAttested: true, comparison: cmp },
        { runId: 'r2', failureId: 'FAIL-FP', passed: false, dockerAttested: true, comparison: cmp },
      ])
      expect(summary.uniqueFailureCount).toBe(1)
      expect(summary.duplicateFailureIds).toEqual(['FAIL-FP'])
      expect(summary.totalFalsePositives).toBe(1)
    } finally {
      ledger.close()
    }
  })
})
