// SCALE Engine — Shadow Replay CLI 命令（运行 / 校验 / 晋级 / 回滚 / 历史与只读查询）

import { defineCommand } from 'citty'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { WorkflowEvalStore } from '../eval/WorkflowEval.js'
import { PersistentRuleMaturityStore } from '../evolution/RuleMaturityStore.js'
import { createShadowReplayPlan } from '../evolution/ShadowReplayContract.js'
import { DockerShadowReplayAdapter } from '../evolution/ShadowReplayDockerAdapter.js'
import {
  compareShadowReplayBaseline,
  readVerifiedRegularFile,
  verifyShadowReplayEvidenceArtifact,
} from '../evolution/ShadowReplayEvaluator.js'
import { ShadowReplayLedger, type ShadowReplayLedgerRecord } from '../evolution/ShadowReplayLedger.js'
import {
  ingestShadowReplayEvidence,
  RulePromotionGate,
  ShadowReplayRollbackManager,
} from '../evolution/ShadowReplayPromotion.js'
import {
  LocalDryRunShadowReplayAdapter,
  ShadowReplayScheduler,
} from '../evolution/ShadowReplayScheduler.js'
import type { ShieldPolicyRule } from '../shield/PolicyCompiler.js'

function ledgerPath(value: unknown): string {
  return resolve(typeof value === 'string' && value.trim() ? value : '.scale/evolution/shadow-replays.sqlite')
}

function sha256FileDigest(path: string, label: string): string {
  const bytes = readVerifiedRegularFile(path, label)
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`
}

function printRecord(record: ShadowReplayLedgerRecord): void {
  console.log(`Run: ${record.runId}`)
  console.log(`Status: ${record.result.status}`)
  console.log(`Candidate: ${record.plan.candidateId}`)
  console.log(`Failure: ${record.plan.failureId}`)
  console.log(`Adapter: ${record.plan.adapterId}@${record.plan.adapterVersion}`)
  console.log(`Sandbox: ${record.plan.sandboxKind}`)
  console.log(`Source commit: ${record.plan.sourceCommitSha}`)
  console.log(`Recorded: ${record.recordedAt}`)
  console.log(`Runner image: ${record.provenance.runnerImageRef ?? '(not recorded)'}`)
  console.log(`Production policy changed: ${record.result.productionPolicyChanged}`)
  console.log(`Hooks changed: ${record.result.hooksChanged}`)
  if (record.result.stdoutSummary) console.log(`stdout:\n${record.result.stdoutSummary}`)
  if (record.result.stderrSummary) console.log(`stderr:\n${record.result.stderrSummary}`)
}

const list = defineCommand({
  meta: { name: 'list', description: 'List persisted Shadow Replay records (read-only)' },
  args: {
    'candidate-id': { type: 'string', description: 'Filter by candidate ID' },
    'failure-id': { type: 'string', description: 'Filter by failure ID' },
    limit: { type: 'string', default: '100', description: 'Maximum records to return (1-10000)' },
    db: { type: 'string', description: 'Ledger SQLite path' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const path = ledgerPath(args.db)
    if (!existsSync(path)) {
      if (args.json) console.log(JSON.stringify({ records: [], ledgerPath: path }))
      else console.log(`No Shadow Replay ledger found at ${path}`)
      return
    }
    const limit = Number(args.limit)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10_000) {
      console.error('--limit must be an integer between 1 and 10000')
      process.exitCode = 1
      return
    }
    const ledger = new ShadowReplayLedger({ dbPath: path, readonly: true })
    try {
      const records = ledger.list({ candidateId: args['candidate-id'] as string | undefined, failureId: args['failure-id'] as string | undefined, limit })
      if (args.json) console.log(JSON.stringify({ records, ledgerPath: path }, null, 2))
      else if (!records.length) console.log('No Shadow Replay records found.')
      else for (const record of records) printRecord(record)
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    } finally { ledger.close() }
  },
})

const show = defineCommand({
  meta: { name: 'show', description: 'Show one Shadow Replay record (read-only)' },
  args: {
    'run-id': { type: 'positional', required: true, description: 'Shadow Replay run ID' },
    db: { type: 'string', description: 'Ledger SQLite path' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const path = ledgerPath(args.db)
    if (!existsSync(path)) {
      console.error(`Shadow Replay ledger not found: ${path}`)
      process.exitCode = 1
      return
    }
    const ledger = new ShadowReplayLedger({ dbPath: path, readonly: true })
    try {
      const record = ledger.get(args['run-id'] as string)
      if (!record) {
        console.error(`Shadow Replay run not found: ${args['run-id']}`)
        process.exitCode = 1
        return
      }
      if (args.json) console.log(JSON.stringify(record, null, 2))
      else printRecord(record)
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    } finally { ledger.close() }
  },
})

const runCmd = defineCommand({
  meta: { name: 'run', description: 'Execute an isolated Shadow Replay for an accepted improvement candidate' },
  args: {
    'candidate-id': { type: 'string', required: true, description: 'Accepted FailureImprovementCandidate ID' },
    scenario: { type: 'string', required: true, description: 'Path to scenario snapshot JSON' },
    'candidate-bundle': { type: 'string', required: true, description: 'Path to candidate bundle JSON' },
    'source-commit': { type: 'string', required: true, description: '40-64 hex Git commit SHA' },
    'runner-image': { type: 'string', description: 'Digest-pinned Docker image ref (image@sha256:...)' },
    'dry-run': { type: 'boolean', default: false, description: 'Run locally without Docker (explicitly non-promotable)' },
    'recorded-by': { type: 'string', default: 'scale-cli', description: 'Operator identity for provenance' },
    dir: { type: 'string', default: '.', description: 'Project root directory' },
    db: { type: 'string', description: 'Ledger SQLite path' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir || '.'))
    const runnerImage = typeof args['runner-image'] === 'string' ? args['runner-image'].trim() : ''
    const dryRun = Boolean(args['dry-run'])
    if (!runnerImage && !dryRun) {
      console.error('Provide either --runner-image <image@sha256:...> for promotable Docker replay or --dry-run for local non-promotable replay.')
      process.exitCode = 1
      return
    }
    const ledger = new ShadowReplayLedger({ projectDir, dbPath: args.db ? ledgerPath(args.db) : undefined })
    try {
      const evalStore = new WorkflowEvalStore({ projectDir })
      const candidate = evalStore.getImprovement(String(args['candidate-id']))
      if (!candidate) throw new Error(`Improvement candidate not found: ${args['candidate-id']}`)
      const failure = evalStore.getFailure(candidate.failureId)
      if (!failure) throw new Error(`Source failure record not found: ${candidate.failureId}`)

      const scenarioPath = resolve(projectDir, String(args.scenario))
      const bundlePath = resolve(projectDir, String(args['candidate-bundle']))
      const scenarioDigest = sha256FileDigest(scenarioPath, 'scenario snapshot')
      const bundleDigest = sha256FileDigest(bundlePath, 'candidate bundle')
      const adapter = dryRun
        ? new LocalDryRunShadowReplayAdapter()
        : new DockerShadowReplayAdapter({ imageRef: runnerImage })

      if (dryRun && !args.json) {
        console.error('[WARN] Running Shadow Replay in local --dry-run mode; output is explicitly non-promotable.')
      }

      const plan = createShadowReplayPlan({
        candidate,
        sourceFailure: failure,
        sourceCommitSha: String(args['source-commit']),
        scenarioSnapshotDigest: scenarioDigest,
        candidateBundleDigest: bundleDigest,
        adapterId: adapter.id,
        adapterVersion: adapter.version,
        sandboxKind: adapter.capabilities.sandboxKind,
      })

      const scheduler = new ShadowReplayScheduler({ projectDir, ledger })
      const [outcome] = await scheduler.runBatch([{
        plan,
        adapter,
        inputs: { scenarioSnapshotPath: scenarioPath, candidateBundlePath: bundlePath },
        provenance: {
          ...(runnerImage ? { runnerImageRef: runnerImage } : {}),
          recordedBy: String(args['recorded-by'] || 'scale-cli'),
          scenarioSnapshotDigest: scenarioDigest,
          candidateBundleDigest: bundleDigest,
        },
      }])
      if (args.json) console.log(JSON.stringify(outcome, null, 2))
      else console.log(`Shadow Replay ${outcome?.status}: ${JSON.stringify(outcome)}`)
      if (outcome?.status === 'failed') process.exitCode = 1
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    } finally { ledger.close() }
  },
})

const evaluateCmd = defineCommand({
  meta: { name: 'evaluate', description: 'Verify Shadow Replay artifact provenance and optionally ingest into RuleMaturityStore' },
  args: {
    artifact: { type: 'string', required: true, description: 'Path to .shadow-replay.json artifact' },
    scenario: { type: 'string', description: 'Optional scenario snapshot path for baseline comparison' },
    'candidate-bundle': { type: 'string', description: 'Optional candidate bundle path for baseline comparison' },
    ingest: { type: 'boolean', default: false, description: 'Ingest Docker-attested artifact into PersistentRuleMaturityStore' },
    'rule-id': { type: 'string', description: 'Target rule ID when --ingest is set' },
    rollback: { type: 'string', description: 'Rollback instruction when --ingest creates a new maturity record' },
    dir: { type: 'string', default: '.', description: 'Project root directory' },
    db: { type: 'string', description: 'Ledger SQLite path' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir || '.'))
    const path = ledgerPath(args.db)
    const ledger = new ShadowReplayLedger({ projectDir, dbPath: path, readonly: true })
    try {
      const scenarioPath = args.scenario ? resolve(projectDir, String(args.scenario)) : undefined
      const candidatePath = args['candidate-bundle'] ? resolve(projectDir, String(args['candidate-bundle'])) : undefined
      const verified = verifyShadowReplayEvidenceArtifact({
        projectDir,
        artifactPath: String(args.artifact),
        ledger,
        scenarioPath,
        candidatePath,
      })
      const comparison = scenarioPath && candidatePath
        ? compareShadowReplayBaseline(
            verified.manifest.record.plan,
            readVerifiedRegularFile(scenarioPath, 'scenario snapshot').toString('utf8'),
            readVerifiedRegularFile(candidatePath, 'candidate bundle').toString('utf8'),
          )
        : null
      const ingested = args.ingest
        ? ingestShadowReplayEvidence({
            projectDir,
            ruleId: String(args['rule-id'] || verified.candidateId),
            artifactPath: String(args.artifact),
            ledger,
            maturityStore: new PersistentRuleMaturityStore({ projectDir }),
            rollback: String(args.rollback || 'scale shadow-replay rollback --promotion-id <id>'),
            scenarioPath,
            candidatePath,
          })
        : null
      const payload = { verified, comparison, ingested }
      if (args.json) console.log(JSON.stringify(payload, null, 2))
      else console.log(`Artifact ${verified.runId}: tier=${verified.attestationTier}, passed=${verified.passed}`)
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    } finally { ledger.close() }
  },
})

const promoteCmd = defineCommand({
  meta: { name: 'promote', description: 'Promote verified Shadow Replay rule maturity or activate approved-blocking hook' },
  args: {
    'rule-id': { type: 'string', required: true, description: 'Rule maturity ID' },
    stage: { type: 'string', required: true, description: 'Target stage: candidate-hook | approved-blocking' },
    by: { type: 'string', required: true, description: 'Human reviewer/approver identity' },
    rationale: { type: 'string', default: '', description: 'Approval rationale (required for approved-blocking)' },
    'rule-file': { type: 'string', description: 'Path to JSON ShieldPolicyRule definition (required for approved-blocking)' },
    'min-hits': { type: 'string', description: 'Optional override for minShadowHits threshold' },
    dir: { type: 'string', default: '.', description: 'Project root directory' },
    db: { type: 'string', description: 'Ledger SQLite path' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir || '.'))
    const ledger = new ShadowReplayLedger({ projectDir, dbPath: args.db ? ledgerPath(args.db) : undefined, readonly: true })
    try {
      const gate = new RulePromotionGate({
        projectDir,
        ledger,
        maturityStore: new PersistentRuleMaturityStore({ projectDir }),
      })
      const thresholds = args['min-hits'] ? { minShadowHits: Number(args['min-hits']) } : undefined
      const stage = String(args.stage)
      if (stage === 'candidate-hook') {
        const result = gate.promoteToCandidateHook({
          ruleId: String(args['rule-id']),
          requestedBy: String(args.by),
          thresholds,
        })
        if (args.json) console.log(JSON.stringify(result, null, 2))
        else console.log(`Promoted ${result.record.ruleId} to candidate-hook`)
        return
      }
      if (stage === 'approved-blocking') {
        if (!args['rule-file']) throw new Error('--rule-file is required when promoting to approved-blocking')
        const rule = JSON.parse(readFileSync(resolve(projectDir, String(args['rule-file'])), 'utf8')) as ShieldPolicyRule
        const result = gate.approveAndActivateBlockingHook({
          ruleId: String(args['rule-id']),
          rule,
          approvedBy: String(args.by),
          rationale: String(args.rationale),
          thresholds,
        })
        if (args.json) console.log(JSON.stringify(result, null, 2))
        else console.log(`Activated ${result.record.ruleId} (promotionId: ${result.promotionId})`)
        return
      }
      throw new Error(`Unsupported target stage: ${stage}`)
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    } finally { ledger.close() }
  },
})

const rollbackCmd = defineCommand({
  meta: { name: 'rollback', description: 'Roll back a promoted blocking hook to its pre-promotion snapshot' },
  args: {
    'promotion-id': { type: 'string', required: true, description: 'Promotion ID returned by promote' },
    by: { type: 'string', required: true, description: 'Operator performing rollback' },
    reason: { type: 'string', required: true, description: 'Rollback rationale' },
    dir: { type: 'string', default: '.', description: 'Project root directory' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir || '.'))
    try {
      const manager = new ShadowReplayRollbackManager({
        projectDir,
        maturityStore: new PersistentRuleMaturityStore({ projectDir }),
      })
      const result = manager.rollback({
        promotionId: String(args['promotion-id']),
        rolledBackBy: String(args.by),
        reason: String(args.reason),
      })
      if (args.json) console.log(JSON.stringify(result, null, 2))
      else console.log(`Rolled back ${result.promotionId} (rule: ${result.ruleId})`)
    } catch (error) {
      console.error((error as Error).message)
      process.exitCode = 1
    }
  },
})

const historyCmd = defineCommand({
  meta: { name: 'history', description: 'List Shadow Replay promotion & rollback audit events' },
  args: {
    'rule-id': { type: 'string', description: 'Filter by rule ID' },
    'promotion-id': { type: 'string', description: 'Filter by promotion ID' },
    limit: { type: 'string', default: '100', description: 'Max events' },
    dir: { type: 'string', default: '.', description: 'Project root directory' },
    json: { type: 'boolean', default: false, description: 'Output JSON' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir || '.'))
    const manager = new ShadowReplayRollbackManager({
      projectDir,
      maturityStore: new PersistentRuleMaturityStore({ projectDir }),
    })
    const events = manager.listHistory({
      ruleId: args['rule-id'] as string | undefined,
      promotionId: args['promotion-id'] as string | undefined,
      limit: Number(args.limit || 100),
    })
    if (args.json) console.log(JSON.stringify({ events }, null, 2))
    else for (const item of events) console.log(`${item.timestamp} | ${item.event} | ${item.ruleId} | ${item.actor}`)
  },
})

export const shadowReplayCommand = defineCommand({
  meta: { name: 'shadow-replay', description: 'Run, verify, promote, rollback, and inspect isolated Shadow Replay evidence' },
  subCommands: {
    run: runCmd,
    evaluate: evaluateCmd,
    promote: promoteCmd,
    rollback: rollbackCmd,
    history: historyCmd,
    list,
    show,
  },
})
