import { afterEach, describe, expect, it } from 'vitest'
import { execa } from 'execa'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { safeRmSync } from '../helpers/fs.js'

let dirs: string[] = []
const CLI_ENTRY = join(process.cwd(), 'src/api/cli.ts')
const TSX_LOADER = pathToFileURL(join(process.cwd(), 'node_modules/tsx/dist/loader.mjs')).href

afterEach(() => {
  for (const dir of dirs) safeRmSync(dir)
  dirs = []
})

function makeDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

async function runScale(args: string[], scaleDir: string, projectDir: string) {
  return runScaleWithEnv(args, scaleDir, projectDir)
}

async function runScaleWithEnv(args: string[], scaleDir: string, projectDir: string, extraEnv: NodeJS.ProcessEnv = {}) {
  let lastResult: Awaited<ReturnType<typeof execa>>
  for (let attempt = 0; attempt < 2; attempt += 1) {
    lastResult = await execa('node', ['--import', TSX_LOADER, CLI_ENTRY, ...args], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SCALE_DIR: scaleDir,
        SCALE_PROJECT_DIR: projectDir,
        SCALE_LOG_LEVEL: undefined,
        ...extraEnv,
      },
      reject: false,
      windowsHide: true,
    })
    if (!args.includes('--json') || String(lastResult.stdout ?? '').trim()) return lastResult
  }
  return lastResult!
}

function parseJson<T>(stdout: string, stderr = ''): T {
  const trimmed = stdout.trim()
  if (!trimmed) {
    throw new Error(`Expected JSON stdout but got empty output.${stderr ? ` stderr: ${stderr}` : ''}`)
  }
  return JSON.parse(trimmed) as T
}

function writeFailingSuite(scaleDir: string) {
  const suitesDir = join(scaleDir, 'evals', 'suites')
  mkdirSync(suitesDir, { recursive: true })
  writeFileSync(join(suitesDir, 'failing.json'), JSON.stringify({
    version: '1.0',
    id: 'failing',
    name: 'Failing replay suite',
    cases: [
      {
        id: 'missing-proof',
        type: 'bugfix',
        title: 'Missing verification evidence is preserved',
        task: 'Simulate an agent claim without a passing command.',
        phase: 'verify',
        successCriteria: ['command exits 0'],
        expectedFailureCategory: 'missing-verification-evidence',
        attempts: [
          {
            id: 'attempt-1',
            command: 'node -e "console.error(\'no verification evidence\'); process.exit(1)"',
            expectedExitCode: 0,
          },
        ],
      },
    ],
  }, null, 2), 'utf-8')
}

function writePassingSuite(scaleDir: string) {
  const suitesDir = join(scaleDir, 'evals', 'suites')
  mkdirSync(suitesDir, { recursive: true })
  writeFileSync(join(suitesDir, 'failing.json'), JSON.stringify({
    version: '1.0',
    id: 'failing',
    name: 'Failing replay suite',
    cases: [
      {
        id: 'missing-proof',
        type: 'bugfix',
        title: 'Missing verification evidence is preserved',
        task: 'Simulate an agent claim with runtime evidence.',
        phase: 'verify',
        successCriteria: ['command exits 0'],
        expectedFailureCategory: 'missing-verification-evidence',
        attempts: [
          {
            id: 'attempt-1',
            command: 'node -e "console.log(\'proof-ok\')"',
            expectedExitCode: 0,
            outputEquals: 'proof-ok',
          },
        ],
      },
    ],
  }, null, 2), 'utf-8')
}

function writeSuite(path: string, id = 'project-suite') {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({
    version: '1.0',
    id,
    name: 'Project local suite',
    cases: [
      {
        id: 'project-local-path',
        type: 'bugfix',
        title: 'Project local suite can run from an explicit JSON path',
        task: 'Use a suite JSON stored under the project directory.',
        phase: 'verify',
        successCriteria: ['command exits 0'],
        attempts: [
          {
            id: 'attempt-1',
            command: 'node -e "console.log(\'project-local-suite-ok\')"',
            expectedExitCode: 0,
            outputEquals: 'project-local-suite-ok',
          },
        ],
      },
    ],
  }, null, 2), 'utf-8')
}

function writeShellOverrideSuite(scaleDir: string) {
  const suitesDir = join(scaleDir, 'evals', 'suites')
  mkdirSync(suitesDir, { recursive: true })
  writeFileSync(join(suitesDir, 'shell-override.json'), JSON.stringify({
    version: '1.0',
    id: 'shell-override',
    name: 'Shell override must stay disabled in workflow eval',
    cases: [
      {
        id: 'disallow-shell-env-override',
        type: 'security',
        title: 'Workflow eval ignores env-based shell override',
        task: 'Ensure SCALE_ALLOW_SHELL_COMMANDS does not re-enable shell execution for eval attempts.',
        phase: 'verify',
        successCriteria: ['metacharacters stay blocked even when the env override is set'],
        attempts: [
          {
            id: 'attempt-1',
            command: 'node -e "process.stdout.write(\'shell-safe\')" && node -e "process.stdout.write(\'shell-unsafe\')"',
            expectedExitCode: 0,
          },
        ],
      },
    ],
  }, null, 2), 'utf-8')
}

describe('workflow eval CLI', () => {
  it('initializes and runs the default workflow baseline suite', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')

    const init = await runScale(['eval', 'init', '--json'], scaleDir, projectDir)
    expect(init.exitCode).toBe(0)
    const initReport = parseJson<{
      written: boolean
      path: string
      suite: { id: string; cases: Array<{ id: string; attempts?: Array<{ command: string; outputEquals?: string }> }> }
    }>(init.stdout, init.stderr)
    expect(initReport.written).toBe(true)
    expect(initReport.path.replace(/\\/g, '/')).toContain('/evals/suites/workflow-baseline.json')
    expect(initReport.suite.cases).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'governance-command-smoke' }),
      expect.objectContaining({ id: 'bugfix-regex-escape' }),
      expect.objectContaining({ id: 'bugfix-concurrent-write' }),
      expect.objectContaining({ id: 'bugfix-encoding-utf8' }),
      expect.objectContaining({ id: 'feature-diff-view' }),
    ]))
    expect(initReport.suite.cases.length).toBeGreaterThan(10)
    const endpointCase = initReport.suite.cases.find(item => item.id === 'feature-api-endpoint')
    expect(endpointCase?.attempts?.[0].command).not.toContain('\\d')
    expect(endpointCase?.attempts?.[0].outputEquals).toBe('valid-id')

    const run = await runScale(['eval', 'run', '--json'], scaleDir, projectDir)
    expect(run.exitCode).toBe(0)
    const runReport = parseJson<{
      run: {
        ok: boolean
        id: string
        suiteId: string
        cases: Array<{ id: string; attempts: Array<{ outputSummary: string }> }>
        metrics: { total: number; passed: number; passAt1Rate: number; failureReplayCount: number }
      }
      runPath: string
    }>(run.stdout, run.stderr)
    expect(runReport.run.ok).toBe(true)
    expect(runReport.run.suiteId).toBe('workflow-baseline')
    expect(runReport.run.metrics.total).toBe(initReport.suite.cases.length)
    expect(runReport.run.metrics.passed).toBe(runReport.run.metrics.total)
    expect(runReport.run.metrics.passAt1Rate).toBe(1)
    expect(runReport.run.metrics.failureReplayCount).toBe(0)
    expect(runReport.run.cases.find(item => item.id === 'feature-api-endpoint')?.attempts[0].outputSummary).toBe('valid-id')
    expect(existsSync(runReport.runPath)).toBe(true)
  }, 120_000)

  it('preserves failure replay records and promotes an improvement candidate', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    writeFailingSuite(scaleDir)

    const run = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(run.exitCode).toBe(1)
    const runReport = parseJson<{
      run: {
        ok: boolean
        metrics: { failed: number; failureReplayCount: number }
        failureReplayIds: string[]
      }
      failurePaths: string[]
    }>(run.stdout, run.stderr)
    expect(runReport.run.ok).toBe(false)
    expect(runReport.run.metrics.failed).toBe(1)
    expect(runReport.run.metrics.failureReplayCount).toBe(1)
    expect(runReport.failurePaths.length).toBe(1)
    expect(existsSync(runReport.failurePaths[0])).toBe(true)

    const failures = await runScale(['eval', 'failures', '--task-id', 'missing-proof', '--json'], scaleDir, projectDir)
    expect(failures.exitCode).toBe(0)
    const failuresReport = parseJson<{
      count: number
      failures: Array<{ id: string; status: string; category: string; redactionApplied: boolean }>
    }>(failures.stdout, failures.stderr)
    expect(failuresReport.count).toBe(1)
    expect(failuresReport.failures[0]).toMatchObject({
      status: 'open',
      category: 'missing-verification-evidence',
    })

    const replay = await runScale(['eval', 'replay', failuresReport.failures[0].id, '--json'], scaleDir, projectDir)
    expect(replay.exitCode).toBe(0)
    const replayReport = parseJson<{ count: number; failures: Array<{ replayCommand: string; prevention: string }> }>(replay.stdout, replay.stderr)
    expect(replayReport.count).toBe(1)
    expect(replayReport.failures[0].replayCommand).toContain('process.exit(1)')
    expect(replayReport.failures[0].prevention).toContain('runtime evidence')

    const promote = await runScale(['eval', 'promote-failure', failuresReport.failures[0].id, '--json'], scaleDir, projectDir)
    expect(promote.exitCode).toBe(0)
    const candidate = parseJson<{ failureId: string; status: string; evidencePath: string }>(promote.stdout, promote.stderr)
    expect(candidate.failureId).toBe(failuresReport.failures[0].id)
    expect(candidate.status).toBe('candidate')
    expect(existsSync(candidate.evidencePath)).toBe(true)

    const repeatedPromotion = await runScale(['eval', 'promote-failure', failuresReport.failures[0].id, '--json'], scaleDir, projectDir)
    expect(repeatedPromotion.exitCode).toBe(0)
    expect(parseJson<{ id: string }>(repeatedPromotion.stdout, repeatedPromotion.stderr).id).toBe(candidate.id)

    const reviewLock = join(scaleDir, 'evals', 'improvements', `${candidate.id}.json.review.lock`)
    writeFileSync(reviewLock, 'held by another reviewer', 'utf-8')
    const lockedReview = await runScale([
      'eval', 'review-improvement', candidate.id,
      '--decision', 'accept', '--reviewer', 'qa-owner', '--rationale', 'Concurrent review attempt',
      '--json',
    ], scaleDir, projectDir)
    expect(lockedReview.exitCode).toBe(1)
    expect(`${lockedReview.stdout}\\n${lockedReview.stderr}`).toContain('State transition is already in progress')
    rmSync(reviewLock, { force: true })

    const policyFixture = join(projectDir, '.scale', 'policies', 'production.yaml')
    mkdirSync(dirname(policyFixture), { recursive: true })
    writeFileSync(policyFixture, 'rules:\n  deny-dangerous-shell: true\n', 'utf-8')
    const policyBefore = readFileSync(policyFixture, 'utf-8')

    const missingReviewer = await runScale([
      'eval', 'review-improvement', candidate.id,
      '--decision', 'accept', '--reviewer', ' ', '--rationale', 'must not accept without identity',
      '--json',
    ], scaleDir, projectDir)
    expect(missingReviewer.exitCode).toBe(1)
    expect(`${missingReviewer.stdout}\n${missingReviewer.stderr}`).toContain('reviewer identity is required')

    const reviewed = await runScale([
      'eval', 'review-improvement', candidate.id,
      '--decision', 'accept',
      '--reviewer', 'qa-owner',
      '--rationale', 'Failure evidence is reproducible; validate the proposal in shadow mode.',
      '--json',
    ], scaleDir, projectDir)
    expect(reviewed.exitCode).toBe(0)
    const accepted = parseJson<{
      status: string
      shadowStatus?: string
      reviews: Array<{ decision: string; reviewer: string; rationale: string; reviewedAt: string }>
    }>(reviewed.stdout, reviewed.stderr)
    expect(accepted).toMatchObject({
      status: 'accepted',
      shadowStatus: 'pending',
      reviews: [expect.objectContaining({
        decision: 'accepted',
        reviewer: 'qa-owner',
        rationale: expect.stringContaining('shadow mode'),
      })],
    })
    expect(Number.isNaN(Date.parse(accepted.reviews[0].reviewedAt))).toBe(false)

    const duplicateReview = await runScale([
      'eval', 'review-improvement', candidate.id,
      '--decision', 'reject', '--reviewer', 'qa-owner', '--rationale', 'Duplicate decision',
      '--json',
    ], scaleDir, projectDir)
    expect(duplicateReview.exitCode).toBe(1)
    expect(`${duplicateReview.stdout}\n${duplicateReview.stderr}`).toContain('review is immutable')

    const listed = await runScale(['eval', 'improvements', '--json'], scaleDir, projectDir)
    expect(listed.exitCode).toBe(0)
    expect(parseJson<{ improvements: Array<{ id: string; status: string }> }>(listed.stdout, listed.stderr).improvements)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: candidate.id, status: 'accepted' })]))
    const sourceFailureEvidence = readFileSync(candidate.evidencePath, 'utf-8')
    rmSync(candidate.evidencePath)
    const missingSourceEvidenceInit = await runScale([
      'eval', 'shadow-init', candidate.id,
      '--rollback', 'Remove the shadow maturity record; no hook is installed.',
      '--json',
    ], scaleDir, projectDir)
    expect(missingSourceEvidenceInit.exitCode).toBe(1)
    expect(`${missingSourceEvidenceInit.stdout}\n${missingSourceEvidenceInit.stderr}`)
      .toContain('Source failure evidence is missing or invalid')
    writeFileSync(candidate.evidencePath, sourceFailureEvidence, 'utf-8')

    const shadowInit = await runScale([
      'eval', 'shadow-init', candidate.id,
      '--rollback', 'Remove the shadow maturity record; no hook is installed.',
      '--json',
    ], scaleDir, projectDir)
    expect(shadowInit.exitCode).toBe(0)
    expect(parseJson<{ record: { stage: string; ruleId: string } }>(shadowInit.stdout, shadowInit.stderr).record)
      .toMatchObject({ stage: 'shadow', ruleId: candidate.id })

    const shadowEvidencePath = join(projectDir, 'shadow-evidence', 'observation.json')
    mkdirSync(dirname(shadowEvidencePath), { recursive: true })
    writeFileSync(shadowEvidencePath, JSON.stringify({ observation: 'independent-shadow-check', passed: true }), 'utf-8')

    const escapedShadowEvidence = await runScale([
      'eval', 'shadow-hit', candidate.id,
      '--evidence-file', '../outside-evidence.json',
      '--json',
    ], scaleDir, projectDir)
    expect(escapedShadowEvidence.exitCode).toBe(1)
    expect(`${escapedShadowEvidence.stdout}\n${escapedShadowEvidence.stderr}`)
      .toContain('path escapes allowed directories')

    const shadowHit = await runScale([
      'eval', 'shadow-hit', candidate.id,
      '--evidence-file', shadowEvidencePath,
      '--json',
    ], scaleDir, projectDir)
    expect(shadowHit.exitCode).toBe(0)
    const shadowHitResult = parseJson<{
      record: { shadowHits: number; evidenceIds: string[] }
      evidenceArtifact: { path: string; sha256: string }
    }>(shadowHit.stdout, shadowHit.stderr)
    expect(shadowHitResult.record).toMatchObject({
      shadowHits: 1,
      evidenceIds: [`sha256:${shadowHitResult.evidenceArtifact.sha256}`],
    })
    expect(shadowHitResult.evidenceArtifact).toMatchObject({
      path: 'shadow-evidence/observation.json',
    })
    expect(shadowHitResult.evidenceArtifact.sha256).toMatch(/^[a-f0-9]{64}$/)

    const duplicateShadowHit = await runScale([
      'eval', 'shadow-hit', candidate.id,
      '--evidence-file', shadowEvidencePath,
      '--json',
    ], scaleDir, projectDir)
    expect(duplicateShadowHit.exitCode).toBe(1)
    expect(`${duplicateShadowHit.stdout}\n${duplicateShadowHit.stderr}`).toContain('already recorded')

    const shadowEvaluation = await runScale([
      'eval', 'shadow-evaluate', candidate.id, '--json',
    ], scaleDir, projectDir)
    expect(shadowEvaluation.exitCode).toBe(0)
    expect(parseJson<{ eligible: boolean; nextStage: string }>(shadowEvaluation.stdout, shadowEvaluation.stderr))
      .toMatchObject({ eligible: false, nextStage: 'shadow' })

    const shadowStatus = await runScale([
      'eval', 'shadow-status', candidate.id, '--json',
    ], scaleDir, projectDir)
    expect(shadowStatus.exitCode).toBe(0)
    expect(parseJson<{ stage: string; shadowHits: number }>(shadowStatus.stdout, shadowStatus.stderr))
      .toMatchObject({ stage: 'shadow', shadowHits: 1 })
    expect(readFileSync(policyFixture, 'utf-8')).toBe(policyBefore)
  // This lifecycle test intentionally launches many isolated CLI processes; allow slower macOS CI hosts enough time.
  }, 240_000)

  it('closes open failure replay records after a passing rerun of the same case', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    writeFailingSuite(scaleDir)

    const failed = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(failed.exitCode).toBe(1)
    const failedReport = parseJson<{
      run: { failureReplayIds: string[] }
    }>(failed.stdout, failed.stderr)
    const failureId = failedReport.run.failureReplayIds[0]
    expect(failureId).toBeTruthy()

    writePassingSuite(scaleDir)
    const passed = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(passed.exitCode).toBe(0)
    const passedReport = parseJson<{
      run: { id: string; ok: boolean; metrics: { failureReplayCount: number } }
      closedFailureIds: string[]
    }>(passed.stdout, passed.stderr)
    expect(passedReport.run.ok).toBe(true)
    expect(passedReport.run.metrics.failureReplayCount).toBe(0)
    expect(passedReport.closedFailureIds).toContain(failureId)

    const failures = await runScale(['eval', 'failures', '--task-id', 'missing-proof', '--json'], scaleDir, projectDir)
    expect(failures.exitCode).toBe(0)
    const failuresReport = parseJson<{
      failures: Array<{ id: string; status: string; closedByEvalRunId?: string }>
    }>(failures.stdout, failures.stderr)
    expect(failuresReport.failures.filter(item => item.status === 'open')).toHaveLength(0)
    expect(failuresReport.failures.find(item => item.id === failureId)).toMatchObject({
      status: 'closed',
      closedByEvalRunId: passedReport.run.id,
    })
  }, 120_000)

  it('serializes failure closure with promotion using the shared state lock', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    writeFailingSuite(scaleDir)

    const failed = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(failed.exitCode).toBe(1)
    const failedReport = parseJson<{ failurePaths: string[] }>(failed.stdout, failed.stderr)
    const failurePath = failedReport.failurePaths[0]
    const failure = JSON.parse(readFileSync(failurePath, 'utf-8')) as { status: string }
    expect(failure.status).toBe('open')

    writePassingSuite(scaleDir)
    const stateLock = `${failurePath}.state.lock`
    writeFileSync(stateLock, 'held by another state transition', 'utf-8')
    const blockedClose = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(blockedClose.exitCode).toBe(1)
    expect(`${blockedClose.stdout}\\n${blockedClose.stderr}`).toContain('State transition is already in progress')
    expect((JSON.parse(readFileSync(failurePath, 'utf-8')) as { status: string }).status).toBe('open')

    rmSync(stateLock, { force: true })
    const closed = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(closed.exitCode).toBe(0)
    expect((JSON.parse(readFileSync(failurePath, 'utf-8')) as { status: string }).status).toBe('closed')
  }, 120_000)

  it('accepts UTF-8 BOM suite files generated by Windows tooling', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    writeFailingSuite(scaleDir)
    const suitePath = join(scaleDir, 'evals', 'suites', 'failing.json')
    writeFileSync(suitePath, `\uFEFF${readFileSync(suitePath, 'utf-8')}`, 'utf-8')

    const run = await runScale(['eval', 'run', '--suite', 'failing', '--json'], scaleDir, projectDir)
    expect(run.exitCode).toBe(1)
    const runReport = parseJson<{
      run: { ok: boolean; failureReplayIds: string[] }
    }>(run.stdout, run.stderr)
    expect(runReport.run.ok).toBe(false)
    expect(runReport.run.failureReplayIds.length).toBe(1)
  }, 120_000)

  it('allows explicit suite and run JSON paths inside the project or eval roots', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    const suitePath = join(projectDir, 'fixtures', 'project-suite.json')
    writeSuite(suitePath)

    const run = await runScale(['eval', 'run', '--suite', suitePath, '--json'], scaleDir, projectDir)
    expect(run.exitCode).toBe(0)
    const runReport = parseJson<{
      run: { id: string; suiteId: string; ok: boolean }
      runPath: string
    }>(run.stdout, run.stderr)
    expect(runReport.run.ok).toBe(true)
    expect(runReport.run.suiteId).toBe('project-suite')

    const compare = await runScale([
      'eval',
      'compare',
      '--baseline',
      runReport.runPath,
      '--candidate',
      runReport.runPath,
      '--json',
    ], scaleDir, projectDir)
    expect(compare.exitCode).toBe(0)

    const report = await runScale(['eval', 'report', '--run', runReport.runPath, '--json'], scaleDir, projectDir)
    expect(report.exitCode).toBe(0)
  }, 120_000)

  it('rejects suite and run JSON paths that escape allowed directories', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    const outsideDir = makeDir('scale-eval-cli-outside-')
    const outsidePath = join(outsideDir, 'outside.json')
    writeSuite(outsidePath, 'outside-suite')

    const suiteRun = await runScale(['eval', 'run', '--suite', outsidePath, '--json'], scaleDir, projectDir)
    expect(suiteRun.exitCode).toBe(1)
    expect(`${suiteRun.stdout}\n${suiteRun.stderr}`).toContain('Eval suite path escapes allowed directories')

    const compare = await runScale([
      'eval',
      'compare',
      '--baseline',
      outsidePath,
      '--candidate',
      outsidePath,
      '--json',
    ], scaleDir, projectDir)
    expect(compare.exitCode).toBe(1)
    expect(`${compare.stdout}\n${compare.stderr}`).toContain('Eval run path escapes allowed directories')

    const report = await runScale(['eval', 'report', '--run', outsidePath, '--json'], scaleDir, projectDir)
    expect(report.exitCode).toBe(1)
    expect(`${report.stdout}\n${report.stderr}`).toContain('Eval run path escapes allowed directories')
  }, 120_000)

  it('ignores SCALE_ALLOW_SHELL_COMMANDS for workflow eval attempts', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')
    writeShellOverrideSuite(scaleDir)

    const run = await runScaleWithEnv(
      ['eval', 'run', '--suite', 'shell-override', '--json'],
      scaleDir,
      projectDir,
      { SCALE_ALLOW_SHELL_COMMANDS: '1' },
    )

    expect(run.exitCode).toBe(1)
    const report = parseJson<{
      run: {
        ok: boolean
        cases: Array<{
          attempts: Array<{ passed: boolean; outputSummary: string }>
        }>
      }
    }>(run.stdout, run.stderr)
    expect(report.run.ok).toBe(false)
    expect(report.run.cases[0].attempts[0].passed).toBe(false)
    expect(report.run.cases[0].attempts[0].outputSummary).toContain('Shell metacharacter "&" is not allowed')
  }, 120_000)

  it('compares runs and renders a Markdown eval report', async () => {
    const scaleDir = makeDir('scale-eval-cli-scale-')
    const projectDir = makeDir('scale-eval-cli-project-')

    const first = await runScale(['eval', 'run', '--json'], scaleDir, projectDir)
    const second = await runScale(['eval', 'run', '--json'], scaleDir, projectDir)
    expect(first.exitCode).toBe(0)
    expect(second.exitCode).toBe(0)
    const firstRun = parseJson<{ run: { id: string }; runPath: string }>(first.stdout, first.stderr)
    const secondRun = parseJson<{ run: { id: string }; runPath: string }>(second.stdout, second.stderr)

    const compare = await runScale([
      'eval',
      'compare',
      '--baseline',
      firstRun.runPath,
      '--candidate',
      secondRun.runPath,
      '--json',
    ], scaleDir, projectDir)
    expect(compare.exitCode).toBe(0)
    const comparison = parseJson<{ recommendation: string; delta: { passAt1Rate: number } }>(compare.stdout, compare.stderr)
    expect(comparison.recommendation).toBe('same')
    expect(comparison.delta.passAt1Rate).toBe(0)

    const output = join(projectDir, 'reports', 'eval.md')
    const report = await runScale(['eval', 'report', '--run', secondRun.runPath, '--output', output, '--json'], scaleDir, projectDir)
    expect(report.exitCode).toBe(0)
    const reportJson = parseJson<{ outputPath: string; markdown: string }>(report.stdout, report.stderr)
    expect(reportJson.outputPath).toBe(output)
    expect(reportJson.markdown).toContain('# Workflow Eval Report')
    expect(readFileSync(output, 'utf-8')).toContain('Pass@1')
  }, 120_000)
})
