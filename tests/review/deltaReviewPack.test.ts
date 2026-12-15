import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildDeltaReviewPack,
  renderDeltaReviewPackMarkdown,
  toFreshVerifyInput,
} from '../../src/review/DeltaReviewPack.js'
import { FreshContextVerifier } from '../../src/review/FreshContextVerifier.js'

const tempDirs: string[] = []

function makeTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-delta-review-'))
  tempDirs.push(dir)
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: dir, stdio: 'ignore' })
  mkdirSync(join(dir, 'src', 'auth'), { recursive: true })
  writeFileSync(join(dir, 'src', 'auth', 'guard.ts'), 'export function check(ok: boolean) {\n  return ok\n}\n')
  writeFileSync(join(dir, 'README.md'), '# Demo\n')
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

describe('DeltaReviewPack (R1..R2 incremental review)', () => {
  it('builds a bounded R1..R2 delta pack with T2 classification, R1 checklist, and FreshContextVerifier integration', async () => {
    const repo = makeTempRepo()
    const r1Sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf-8' }).trim()

    // R2 fix commit: fixes auth guard and introduces an empty catch to trigger left-shift gate
    writeFileSync(
      join(repo, 'src', 'auth', 'guard.ts'),
      'export function check(ok: boolean) {\n  try { return ok } catch {}\n}\n',
    )
    const r1NotesPath = join(repo, 'r1-findings.md')
    writeFileSync(r1NotesPath, '- [HIGH] Enforce token expiry check in auth guard\n- Add regression assertion\n')
    execFileSync('git', ['add', 'src/auth/guard.ts'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'r2 fix'], { cwd: repo, stdio: 'ignore' })

    const pack = buildDeltaReviewPack({
      repoDir: repo,
      baseRef: r1Sha,
      headRef: 'HEAD',
      r1FindingsPath: r1NotesPath,
    })

    expect(pack.risk.tier).toBe('T2')
    expect(pack.files.some(f => f.path === 'src/auth/guard.ts' && f.included)).toBe(true)
    expect(pack.r1Checklist).toHaveLength(2)
    expect(pack.leftShiftFindings.some(f => (f.evidence ?? '').includes('ts-empty-catch'))).toBe(true)

    const md = renderDeltaReviewPackMarkdown(pack)
    expect(md).toContain('# R2 Delta Review Pack')
    expect(md).toContain('R1 Findings Verification Checklist')
    expect(md).toContain('0-Token Left-Shift Preflight')

    const verifier = new FreshContextVerifier()
    const freshInput = toFreshVerifyInput(pack, {
      verificationSurface: ['src/auth/guard.ts'],
      gateSummary: 'tests=passed',
    })
    const verdict = await verifier.verify(freshInput)
    expect(verdict.decision).toBe('verified')
  })

  it('caps oversized diffs cleanly without crashing', () => {
    const repo = makeTempRepo()
    const r1Sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf-8' }).trim()

    const bigBody = Array.from({ length: 400 }, (_, i) => `export const line${i} = ${i}`).join('\n')
    writeFileSync(join(repo, 'src', 'big.ts'), bigBody + '\n')
    execFileSync('git', ['add', 'src/big.ts'], { cwd: repo, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'big change'], { cwd: repo, stdio: 'ignore' })

    const pack = buildDeltaReviewPack({
      repoDir: repo,
      baseRef: r1Sha,
      maxDiffChars: 1200,
      maxHunkLines: 40,
    })

    expect(pack.truncated).toBe(true)
    expect(pack.deltaDiff.length).toBeLessThanOrEqual(1400)
  })
})
