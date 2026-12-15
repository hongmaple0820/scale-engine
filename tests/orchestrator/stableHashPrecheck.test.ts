import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeVolatileOutput, runStableHashPrecheck } from '../../src/orchestrator/StableHashPrecheck.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('StableHashPrecheck (0-token cron/daemon gate)', () => {
  it('normalizes volatile timestamps, UUIDs, and durations into identical hashes', () => {
    const a = normalizeVolatileOutput('2026-12-15T10:00:01Z req=123e4567-e89b-12d3-a456-426614174000 ts=1765792801000 took 142ms: 2 open issues')
    const b = normalizeVolatileOutput('2026-12-15T10:05:09Z req=999e4567-e89b-12d3-a456-426614174999 ts=1765793109000 took 298ms: 2 open issues')
    expect(a).toBe(b)
  })

  it('returns exit 10 when unchanged, exit 0 when changed or reminder due, and applies error cooldown', async () => {
    const dir = makeTempDir('scale-precheck-')
    const stateFile = join(dir, 'state.json')
    let mockOutput = '2026-12-15T10:00:00Z open=2'
    let mockCode = 0

    const runner = async () => ({ exitCode: mockCode, stdout: mockOutput, stderr: '' })
    const t0 = 1_700_000_000_000

    // 1. First run records baseline and wakes agent (exit 0)
    const r1 = await runStableHashPrecheck({ command: 'check', stateFile, cwd: dir, nowMs: t0, runner })
    expect(r1.action).toBe('changed')
    expect(r1.exitCode).toBe(0)
    expect(r1.shouldWakeAgent).toBe(true)

    // 2. Second run with different timestamp but same payload -> unchanged (exit 10)
    mockOutput = '2026-12-15T10:05:00Z open=2'
    const r2 = await runStableHashPrecheck({ command: 'check', stateFile, cwd: dir, nowMs: t0 + 300_000, runner })
    expect(r2.action).toBe('unchanged')
    expect(r2.exitCode).toBe(10)
    expect(r2.shouldWakeAgent).toBe(false)
    expect(r2.consecutiveUnchanged).toBe(1)

    // 3. After 24h reminder interval -> remind (exit 0)
    const r3 = await runStableHashPrecheck({
      command: 'check',
      stateFile,
      cwd: dir,
      remindSec: 86400,
      nowMs: t0 + 86_400_000,
      runner,
    })
    expect(r3.action).toBe('remind')
    expect(r3.exitCode).toBe(0)
    expect(r3.shouldWakeAgent).toBe(true)

    // 4. Probe failure -> alert-error (exit 1), repeated within cooldown -> skip-error-cooldown (exit 10)
    mockCode = 1
    mockOutput = 'connection refused'
    const e1 = await runStableHashPrecheck({
      command: 'check',
      stateFile,
      cwd: dir,
      cooldownSec: 7200,
      nowMs: t0 + 86_500_000,
      runner,
    })
    expect(e1.action).toBe('alert-error')
    expect(e1.exitCode).toBe(1)
    expect(e1.shouldWakeAgent).toBe(true)

    const e2 = await runStableHashPrecheck({
      command: 'check',
      stateFile,
      cwd: dir,
      cooldownSec: 7200,
      nowMs: t0 + 86_600_000,
      runner,
    })
    expect(e2.action).toBe('skip-error-cooldown')
    expect(e2.exitCode).toBe(10)
    expect(e2.shouldWakeAgent).toBe(false)

    // 5. Real state change after recovery -> changed (exit 0)
    mockCode = 0
    mockOutput = '2026-12-15T12:00:00Z open=3'
    const r4 = await runStableHashPrecheck({
      command: 'check',
      stateFile,
      cwd: dir,
      nowMs: t0 + 90_000_000,
      runner,
    })
    expect(r4.action).toBe('changed')
    expect(r4.exitCode).toBe(0)
  })
})
