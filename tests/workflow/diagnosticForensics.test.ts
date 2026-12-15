import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  huntTestFixtures,
  intersectStackWithDiff,
  parseStackTrace,
  runDiagnosticTriage,
  sieveLogs,
} from '../../src/workflow/DiagnosticForensics.js'

const tempDirs: string[] = []

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-forensics-'))
  tempDirs.push(dir)
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' })
  mkdirSync(join(dir, 'src', 'api'), { recursive: true })
  mkdirSync(join(dir, 'tests', 'fixtures'), { recursive: true })
  writeFileSync(
    join(dir, 'src', 'api', 'tokens.ts'),
    [
      'export function issueToken(userId: string) {',
      '  if (!userId) return null',
      '  return `tok_${userId}`',
      '}',
    ].join('\n') + '\n',
  )
  writeFileSync(
    join(dir, 'tests', 'fixtures', 'tokenSetup.fixture.ts'),
    [
      'import { mkdtempSync } from "node:fs"',
      'export function setupTokenFixture() {',
      '  return { tokenApi: true, dir: mkdtempSync("/tmp/x") }',
      '}',
    ].join('\n') + '\n',
  )
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('DiagnosticForensics', () => {
  it('parses multi-language stack traces and strips container prefixes', () => {
    const trace = [
      'Error: boom',
      '    at issueToken (/app/src/api/tokens.ts:3:11)',
      '  File "/workspace/worker/jobs.py", line 44, in run_job',
      '  --> /src/crates/core/src/lib.rs:91:5',
      'internal/api/keys.go:77 +0x1a',
      '    at com.acme.TokenSvc.verify(TokenSvc.java:108)',
    ].join('\n')

    const frames = parseStackTrace(trace)
    expect(frames.map(f => f.language)).toEqual(['ts_js', 'python', 'rust', 'go', 'java'])
    expect(frames[0].normalizedFile).toBe('src/api/tokens.ts')
    expect(frames[0].line).toBe(3)
    expect(frames[1].normalizedFile).toBe('worker/jobs.py')
    expect(frames[2].normalizedFile).toBe('crates/core/src/lib.rs')
  })

  it('intersects stack frame lines against recent git diff hunks (EXACT_DIFF_HUNK_HIT)', () => {
    const repo = makeTempRepo()

    // Modify line 2-3 of src/api/tokens.ts and commit
    writeFileSync(
      join(repo, 'src', 'api', 'tokens.ts'),
      [
        'export function issueToken(userId: string) {',
        '  const key = process.env.TOKEN_SIGNING_KEY',
        '  if (!key) throw new Error("503 missing key")',
        '  return `tok_${userId}`',
        '}',
      ].join('\n') + '\n',
    )
    execFileSync('git', ['add', 'src/api/tokens.ts'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'require TOKEN_SIGNING_KEY'], { cwd: repo, stdio: 'ignore' })

    const trace = 'Error: 503 missing key\n    at issueToken (/app/src/api/tokens.ts:3:13)'
    const diffHit = intersectStackWithDiff({ repoDir: repo, traceText: trace, commitsBack: 3 })

    expect(diffHit.hits.length).toBeGreaterThanOrEqual(1)
    expect(diffHit.hits[0].matchType).toBe('EXACT_DIFF_HUNK_HIT')
    expect(diffHit.hits[0].offendingSubject).toBe('require TOKEN_SIGNING_KEY')
  })

  it('sieves probe noise, clusters errors, flags fast-fails, and correlates focus window', () => {
    const logText = [
      '2026-12-15T10:00:00.000Z GET /healthz status=200 duration=1ms',
      '2026-12-15T10:00:01.000Z kube-probe/1.29 ok',
      '2026-12-15T10:00:09.000Z INFO startup complete',
      '2026-12-15T10:00:10.000Z POST /api/v1/tokens status=503 duration=8ms req_id=abc-1',
      '2026-12-15T10:00:11.000Z ERROR db connection refused in /api/v1/tokens',
      '2026-12-15T10:00:12.000Z POST /api/v1/tokens status=503 duration=11ms req_id=abc-2',
      '2026-12-15T10:05:00.000Z INFO unrelated background tick',
    ].join('\n')

    const res = sieveLogs({ logText, focus: '/api/v1/tokens', windowSec: 5 })
    expect(res.droppedProbeLines).toBe(2)
    expect(res.fastFailCount).toBe(2)
    expect(res.clusters[0].count).toBe(2)
    expect(res.clusters[0].statuses).toContain(503)
    expect(res.focusCorrelatedLines.some(l => l.includes('startup complete'))).toBe(true)
    expect(res.focusCorrelatedLines.some(l => l.includes('unrelated background tick'))).toBe(false)
  })

  it('hunts reusable test fixtures and produces complete triage report with env refs', () => {
    const repo = makeTempRepo()
    writeFileSync(
      join(repo, 'src', 'api', 'tokens.ts'),
      [
        'export function issueToken(userId: string) {',
        '  const key = process.env.TOKEN_SIGNING_KEY',
        '  if (!key) throw new Error("503 missing key")',
        '  return `tok_${userId}`',
        '}',
      ].join('\n') + '\n',
    )

    const fixtures = huntTestFixtures({ repoDir: repo, hint: 'token' })
    expect(fixtures.candidates[0]?.file).toBe('tests/fixtures/tokenSetup.fixture.ts')

    const triage = runDiagnosticTriage({
      repoDir: repo,
      symptom: '503 on token endpoint',
      hint: 'token',
      traceText: '    at issueToken (/app/src/api/tokens.ts:3:13)',
    })

    expect(triage.stackDiff?.hits[0].matchType).toBe('EXACT_DIFF_HUNK_HIT')
    expect(triage.envReferences.some(e => e.varName === 'TOKEN_SIGNING_KEY')).toBe(true)
    expect(triage.diagnosticLoop.hypotheses[0].statement).toContain('EXACT_DIFF_HUNK_HIT')
  })
})
