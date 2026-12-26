import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  formatNpmPublishFailureHint,
  isNpmPublishPermission404Error,
  isWebAuthSessionExpiredError,
  shouldSilenceTextLogs,
} from '../../scripts/release/local-release.mjs'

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
    expect(out).toContain('--skip-gitee')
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

    // --plan-only --json 必须静默所有 Phase/Info 文本日志，stdout 可直接 JSON.parse
    expect(out.trimStart().startsWith('{')).toBe(true)
    expect(out).not.toContain('=== Phase')
    expect(out).not.toContain('[local-release]')
    const plan = JSON.parse(out) as {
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
    expect(plan.steps.some(step => step.includes('Gitee 单版本 Release') || step.includes('GITEE_TOKEN'))).toBe(false)
  })

  it('keeps human-readable Phase text logs when --plan-only is used without --json', () => {
    expect(shouldSilenceTextLogs({ planOnly: true, json: true })).toBe(true)
    expect(shouldSilenceTextLogs({ planOnly: true, json: false })).toBe(false)
    expect(shouldSilenceTextLogs({ planOnly: false, json: true })).toBe(false)

    const out = execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--dry-run', '--plan-only', '--allow-dirty'],
      {
        cwd: tmpdir(),
        encoding: 'utf8',
      },
    )
    expect(out).toContain('=== Phase 0:')
    expect(out).toContain('[local-release] [plan]')
  })

  it('excludes Gitee local git sync from plan steps when --skip-gitee is passed', () => {
    const out = execFileSync(
      process.execPath,
      [SCRIPT_PATH, '--dry-run', '--plan-only', '--allow-dirty', '--skip-gitee', '--json'],
      {
        cwd: tmpdir(),
        encoding: 'utf8',
      },
    )
    const plan = JSON.parse(out) as { ok: boolean; steps: string[] }
    expect(plan.ok).toBe(true)
    expect(plan.steps.some(step => step.includes('跳过 Gitee 本地同步'))).toBe(true)
    expect(plan.steps.some(step => step.includes('从本地推送') && step.includes('gitee'))).toBe(false)
    expect(plan.steps.some(step => step.includes('Gitee 单版本 Release'))).toBe(false)
  })

  it('classifies npm web 2FA done-poll E404 and returns actionable --otp hint', () => {
    const sample = [
      'npm error code E404',
      'npm error 404 Not Found - GET https://registry.npmjs.org/-/v1/done?authId=***',
    ].join('\n')
    expect(isWebAuthSessionExpiredError(sample)).toBe(true)
    expect(isNpmPublishPermission404Error(sample)).toBe(false)
    const hint = formatNpmPublishFailureHint(sample, { registry: 'https://registry.npmjs.org' })
    expect(hint).toContain('--otp')
    expect(hint).toContain('npm login --registry=https://registry.npmjs.org')
  })

  it('classifies npm PUT E404 permission error and returns token/re-login hint', () => {
    const sample = [
      'npm error code E404',
      'npm error 404 Not Found - PUT https://registry.npmjs.org/@hongmaple0820%2fmaple-skills - Not found',
      "npm error 404  The requested resource '@hongmaple0820/maple-skills@1.2.1' could not be found or you do not have permission to access it.",
    ].join('\n')
    expect(isWebAuthSessionExpiredError(sample)).toBe(false)
    expect(isNpmPublishPermission404Error(sample)).toBe(true)
    const hint = formatNpmPublishFailureHint(sample, { registry: 'https://registry.npmjs.org' })
    expect(hint).toContain('Granular Access Token')
    expect(hint).toContain('NPM_TOKEN')
    expect(hint).toContain('npm logout --registry=https://registry.npmjs.org')
  })

  it('returns empty hint for unrelated publish errors', () => {
    const sample = 'npm error code E500\nnpm error 500 Internal Server Error'
    expect(isWebAuthSessionExpiredError(sample)).toBe(false)
    expect(isNpmPublishPermission404Error(sample)).toBe(false)
    expect(formatNpmPublishFailureHint(sample, { registry: 'https://registry.npmjs.org' })).toBe('')
  })
})
