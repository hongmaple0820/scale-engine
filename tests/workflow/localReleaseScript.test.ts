import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = resolve(process.cwd())
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'release', 'local-release.mjs')

describe('local-release script', () => {
  it('prints usage flags when invoked with --help', () => {
    const out = execFileSync(process.execPath, [SCRIPT_PATH, '--help'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    expect(out).toContain('--dry-run')
    expect(out).toContain('--full-tests')
    expect(out).not.toContain('--skip-gitee')
    expect(out).toContain('--skip-post-smoke')
    expect(out).toContain('--registry')
    expect(out).toContain('--proxy')
  })

  it('produces an accurate dry-run execution plan from any working directory', () => {
    const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))
    const pluginPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'packages', 'dsh-scale', 'package.json'), 'utf8'))

    const out = execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--dry-run', '--plan-only', '--allow-dirty', '--json'],
      {
        cwd: tmpdir(),
        encoding: 'utf8',
      },
    )

    const jsonStart = out.indexOf('{')
    expect(jsonStart).toBeGreaterThanOrEqual(0)
    const plan = JSON.parse(out.slice(jsonStart)) as {
      ok: boolean
      dryRun: boolean
      planOnly: boolean
      repoRoot: string
      mainPackage: { name: string; version: string }
      pluginPackage: { name: string; version: string }
      tag: string
      steps: string[]
    }

    expect(plan.ok).toBe(true)
    expect(plan.dryRun).toBe(true)
    expect(plan.planOnly).toBe(true)
    expect(resolve(plan.repoRoot)).toBe(REPO_ROOT)
    expect(plan.mainPackage.name).toBe(rootPkg.name)
    expect(plan.mainPackage.version).toBe(rootPkg.version)
    expect(plan.pluginPackage.name).toBe(pluginPkg.name)
    expect(plan.pluginPackage.version).toBe(pluginPkg.version)
    expect(plan.tag).toBe(`v${rootPkg.version}`)
    expect(plan.steps.length).toBeGreaterThanOrEqual(5)
    expect(plan.steps.join('\n').toLowerCase()).not.toContain('gitee')
  })

  it('accepts deprecated --skip-gitee flag as a silent backwards-compatible no-op', () => {
    const out = execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--dry-run', '--plan-only', '--allow-dirty', '--skip-gitee', '--json'],
      {
        cwd: tmpdir(),
        encoding: 'utf8',
      },
    )
    const plan = JSON.parse(out.slice(out.indexOf('{'))) as { ok: boolean }
    expect(plan.ok).toBe(true)
  })
})
