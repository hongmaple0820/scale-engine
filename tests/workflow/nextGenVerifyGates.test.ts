import { afterEach, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execa } from 'execa'
import {
  evaluateNextGenVerifyGates,
  formatNextGenVerifyGateSummary,
} from '../../src/workflow/NextGenVerifyGates.js'
import { resolveVerificationPolicy } from '../../src/workflow/VerificationProfile.js'
import { phaseVerify } from '../../src/cli/phaseCommands.js'

let tempDirs: string[] = []

function makeTempDir(prefix = 'scale-nextgen-gates-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeCleanRepo(options: { includeSkillsLock?: boolean } = {}): string {
  const dir = makeTempDir('scale-ng-clean-')
  mkdirSync(join(dir, '.scale'), { recursive: true })
  mkdirSync(join(dir, 'tests'), { recursive: true })

  writeFileSync(
    join(dir, 'AGENTS.md'),
    [
      '# AGENTS.md',
      '',
      'Run `npm test` before finishing.',
      'Redline: never push directly or skip verification.',
      'Require independent verifier review before ship.',
    ].join('\n'),
    'utf-8',
  )

  writeFileSync(
    join(dir, 'tests', 'sample.e2e.test.ts'),
    [
      "import { expect, test } from '@playwright/test'",
      "test('clean e2e', async ({ page }) => {",
      "  page.on('pageerror', () => {})",
      '  await page.setViewportSize({ width: 1280, height: 720 })',
      "  await page.getByRole('button', { name: 'Save' }).click()",
      "  await expect(page.getByText('Saved')).toBeVisible()",
      '})',
    ].join('\n'),
    'utf-8',
  )

  if (options.includeSkillsLock) {
    const skillDir = join(dir, '.scale', 'skills', 'sample-skill')
    mkdirSync(skillDir, { recursive: true })
    const skillMd = [
      '---',
      'name: sample-skill',
      'description: Sample governed skill for lockfile verification',
      '---',
      '',
      '# Sample Skill',
    ].join('\n')
    writeFileSync(join(skillDir, 'SKILL.md'), skillMd, 'utf-8')

    const sha256 = createHash('sha256')
      .update(skillMd.replace(/\r\n/g, '\n'), 'utf8')
      .digest('hex')

    writeFileSync(
      join(dir, '.scale', 'skills.lock.json'),
      JSON.stringify(
        {
          schemaVersion: '1.0.0',
          skills: [
            {
              id: 'sample-skill',
              name: 'sample-skill',
              version: '1.0.0',
              sha256,
              source: '.scale/skills/sample-skill',
            },
          ],
        },
        null,
        2,
      ),
      'utf-8',
    )
  }

  return dir
}

afterEach(() => {
  for (const dir of tempDirs) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
  tempDirs = []
})

describe('NextGenVerifyGates', () => {
  it('defaults policy fields to warn and resolves overrides in VerificationProfile', () => {
    const defaults = resolveVerificationPolicy(null)
    expect(defaults).toMatchObject({
      orchContractGate: 'warn',
      e2eAciGate: 'warn',
      skillsLockGate: 'warn',
    })

    const configured = resolveVerificationPolicy({
      profiles: {},
      policy: {
        orchContractGate: 'block',
        e2eAciGate: 'off',
        skillsLockGate: 'block',
      },
    })
    expect(configured).toMatchObject({
      orchContractGate: 'block',
      e2eAciGate: 'off',
      skillsLockGate: 'block',
    })

    const invalidFallback = resolveVerificationPolicy({
      profiles: {},
      policy: {
        orchContractGate: 'bogus',
        e2eAciGate: 'bogus',
        skillsLockGate: 'bogus',
      } as never,
    })
    expect(invalidFallback).toMatchObject({
      orchContractGate: 'warn',
      e2eAciGate: 'warn',
      skillsLockGate: 'warn',
    })
  })

  it('skips all gates when mode is off', () => {
    const badDir = makeTempDir('scale-ng-off-')

    const report = evaluateNextGenVerifyGates({
      projectDir: badDir,
      cliModes: {
        orchContract: 'off',
        e2eAci: 'off',
        skillsLock: 'off',
      },
    })

    expect(report.blocked).toBe(false)
    expect(report.blockers).toEqual([])
    expect(report.warnings).toEqual([])
    expect(report.gates.orchContract).toMatchObject({ mode: 'off', checked: false, skipped: true, passed: true, blocked: false })
    expect(report.gates.e2eAci).toMatchObject({ mode: 'off', checked: false, skipped: true, passed: true, blocked: false })
    expect(report.gates.skillsLock).toMatchObject({ mode: 'off', checked: false, skipped: true, passed: true, blocked: false })
    expect(formatNextGenVerifyGateSummary(report)).toContain('PASS (orchContract=off, e2eAci=off, skillsLock=off)')
  })

  it('emits warnings without blocking in warn mode and lets CLI override policy', () => {
    const badDir = makeTempDir('scale-ng-warn-')
    mkdirSync(join(badDir, 'tests'), { recursive: true })
    writeFileSync(
      join(badDir, 'tests', 'bad.e2e.test.ts'),
      "await page.waitForTimeout(500)\nawait page.click('#go')\n",
      'utf-8',
    )

    const report = evaluateNextGenVerifyGates({
      projectDir: badDir,
      policy: {
        orchContractGate: 'block',
        e2eAciGate: 'block',
        skillsLockGate: 'warn',
      },
      cliModes: {
        orchContract: 'warn',
        e2eAci: 'warn',
      },
    })

    expect(report.blocked).toBe(false)
    expect(report.blockers).toEqual([])
    expect(report.gates.orchContract).toMatchObject({ mode: 'warn', passed: false, blocked: false })
    expect(report.gates.e2eAci).toMatchObject({ mode: 'warn', passed: false, blocked: false })
    expect(report.gates.skillsLock).toMatchObject({ mode: 'warn', skipped: true, passed: true, blocked: false })
    expect(report.warnings.some(w => w.includes('[orchContract]'))).toBe(true)
    expect(report.warnings.some(w => w.includes('[e2eAci]'))).toBe(true)
    expect(formatNextGenVerifyGateSummary(report)).toContain('Next-gen gates: WARN')
  })

  it('passes cleanly on a governed temp repo with valid E2E script and matching skills lockfile in block mode', () => {
    const cleanDir = makeCleanRepo({ includeSkillsLock: true })

    const report = evaluateNextGenVerifyGates({
      projectDir: cleanDir,
      cliModes: {
        orchContract: 'block',
        e2eAci: 'block',
        skillsLock: 'block',
      },
      requireLockFile: true,
      skillsIncludeGlobalRoots: false,
    })

    expect(report.blocked).toBe(false)
    expect(report.blockers).toEqual([])
    expect(report.gates.orchContract).toMatchObject({ mode: 'block', checked: true, passed: true, blocked: false })
    expect(report.gates.e2eAci).toMatchObject({ mode: 'block', checked: true, passed: true, blocked: false, scannedFiles: 1 })
    expect(report.gates.skillsLock).toMatchObject({ mode: 'block', checked: true, skipped: false, passed: true, blocked: false, total: 1, present: 1 })
  })

  it('passes orchContract and skillsLock on the real scale-engine repo and does not block under default warn mode', () => {
    const repoRoot = resolve(process.cwd())
    const report = evaluateNextGenVerifyGates({
      projectDir: repoRoot,
      skillsIncludeGlobalRoots: false,
    })

    expect(report.blocked).toBe(false)
    expect(report.gates.orchContract).toMatchObject({ passed: true, blocked: false, errors: 0 })
    expect(report.gates.skillsLock).toMatchObject({ lockExists: true, passed: true, blocked: false })

    const strictRepoAndSkills = evaluateNextGenVerifyGates({
      projectDir: repoRoot,
      cliModes: {
        orchContract: 'block',
        e2eAci: 'off',
        skillsLock: 'block',
      },
      skillsIncludeGlobalRoots: false,
    })
    expect(strictRepoAndSkills.blocked).toBe(false)
    expect(strictRepoAndSkills.blockers).toEqual([])
  })

  it('blocks in block mode when temp repo fails governance contract', () => {
    const badDir = makeTempDir('scale-ng-bad-orch-')

    const report = evaluateNextGenVerifyGates({
      projectDir: badDir,
      cliModes: {
        orchContract: 'block',
        e2eAci: 'off',
        skillsLock: 'off',
      },
    })

    expect(report.blocked).toBe(true)
    expect(report.gates.orchContract).toMatchObject({ mode: 'block', checked: true, passed: false, blocked: true })
    expect(report.blockers.some(b => b.includes('[orchContract]') && b.includes('always-on-present'))).toBe(true)
    expect(formatNextGenVerifyGateSummary(report)).toContain('BLOCKED')
  })

  it('blocks in block mode when temp E2E script violates E2E/ACI hygiene rules', () => {
    const dir = makeCleanRepo()
    writeFileSync(
      join(dir, 'tests', 'flaky.e2e.test.ts'),
      [
        "test('flaky sleep', async ({ page }) => {",
        '  await page.waitForTimeout(250)',
        "  await page.click('#submit')",
        '})',
      ].join('\n'),
      'utf-8',
    )

    const report = evaluateNextGenVerifyGates({
      projectDir: dir,
      cliModes: {
        orchContract: 'block',
        e2eAci: 'block',
        skillsLock: 'off',
      },
    })

    expect(report.blocked).toBe(true)
    expect(report.gates.orchContract.passed).toBe(true)
    expect(report.gates.e2eAci).toMatchObject({ mode: 'block', checked: true, passed: false, blocked: true })
    expect(report.blockers.some(b => b.includes('[e2eAci]') && b.includes('no-hard-sleep'))).toBe(true)
  })

  it('handles missing and drifted skills.lock.json accurately', () => {
    const dirWithoutLock = makeCleanRepo({ includeSkillsLock: false })

    const skippedReport = evaluateNextGenVerifyGates({
      projectDir: dirWithoutLock,
      cliModes: {
        orchContract: 'off',
        e2eAci: 'off',
        skillsLock: 'block',
      },
      requireLockFile: false,
    })
    expect(skippedReport.blocked).toBe(false)
    expect(skippedReport.gates.skillsLock).toMatchObject({
      lockExists: false,
      skipped: true,
      passed: true,
      blocked: false,
    })

    const requiredMissingReport = evaluateNextGenVerifyGates({
      projectDir: dirWithoutLock,
      cliModes: {
        orchContract: 'off',
        e2eAci: 'off',
        skillsLock: 'block',
      },
      requireLockFile: true,
    })
    expect(requiredMissingReport.blocked).toBe(true)
    expect(requiredMissingReport.gates.skillsLock).toMatchObject({
      lockExists: false,
      skipped: false,
      passed: false,
      blocked: true,
    })
    expect(requiredMissingReport.blockers[0]).toContain('Missing required skills lockfile')

    const driftedDir = makeCleanRepo({ includeSkillsLock: true })
    writeFileSync(
      join(driftedDir, '.scale', 'skills', 'sample-skill', 'SKILL.md'),
      [
        '---',
        'name: sample-skill',
        'description: Modified after lockfile generation',
        '---',
        '',
        '# Drifted Skill',
      ].join('\n'),
      'utf-8',
    )

    const driftedReport = evaluateNextGenVerifyGates({
      projectDir: driftedDir,
      cliModes: {
        orchContract: 'off',
        e2eAci: 'off',
        skillsLock: 'block',
      },
      skillsIncludeGlobalRoots: false,
    })
    expect(driftedReport.blocked).toBe(true)
    expect(driftedReport.gates.skillsLock).toMatchObject({
      lockExists: true,
      skipped: false,
      passed: false,
      blocked: true,
    })
    expect(driftedReport.gates.skillsLock.drifted.map(item => item.reason)).toContain('sha256-drift')
    expect(driftedReport.blockers[0]).toContain('sha256-drift')
  })

  it('throws on invalid CLI gate override values', () => {
    const dir = makeCleanRepo()
    expect(() =>
      evaluateNextGenVerifyGates({
        projectDir: dir,
        cliModes: { orchContract: 'invalid-mode' },
      }),
    ).toThrow(/Invalid orch-gate mode/)
  })

  it('exposes CLI gate override flags on phaseVerify and enforces them in scale verify --json', async () => {
    expect(phaseVerify.args).toHaveProperty('orch-gate')
    expect(phaseVerify.args).toHaveProperty('e2e-gate')
    expect(phaseVerify.args).toHaveProperty('skills-lock-gate')

    const scaleDir = makeTempDir('scale-ng-cli-state-')
    const projectDir = makeTempDir('scale-ng-cli-proj-')
    mkdirSync(join(projectDir, '.scale'), { recursive: true })
    writeFileSync(
      join(projectDir, '.scale', 'verification.json'),
      JSON.stringify({
        version: 1,
        defaultProfile: 'default',
        profiles: { default: { commands: {} } },
        policy: {
          artifactGate: 'off',
          engineeringStandardsGate: 'off',
        },
      }),
      'utf-8',
    )

    const runCli = (cliArgs: string[]) =>
      execa('node', ['--import', 'tsx', 'src/api/cli.ts', ...cliArgs], {
        env: {
          ...process.env,
          SCALE_DIR: scaleDir,
          SCALE_PROJECT_DIR: projectDir,
          SCALE_LOG_LEVEL: undefined,
        },
        reject: false,
      })

    const defineRes = await runCli([
      'define',
      'NextGen Gate CLI Wiring',
      '--description',
      'Implement and verify composable Next-Gen verification gates in scale verify CLI command. Use TypeScript CLI flags (--orch-gate, --e2e-gate, --skills-lock-gate) with rollback constraints, lint typecheck, and JSON output verification evidence.',
      '--success-criteria',
      'nextGenGates JSON field populated,orch-gate block stops completion,verification evidence is persisted',
      '--json',
    ])
    expect(defineRes.exitCode).toBe(0)
    const specId = (JSON.parse(defineRes.stdout) as { spec: { id: string } }).spec.id

    const planRes = await runCli(['plan', specId, '--rollback', 'Revert gate config', '--json'])
    expect(planRes.exitCode).toBe(0)
    const planId = (JSON.parse(planRes.stdout) as { plan: { id: string } }).plan.id

    const buildRes = await runCli(['build', planId, '--description', 'Wire verify gates', '--level', 'M', '--json'])
    expect(buildRes.exitCode).toBe(0)
    const taskId = (JSON.parse(buildRes.stdout) as { task: { id: string } }).task.id

    const text = 'All files | 100.00 | 100.00 | 100.00 | 100.00 | 100.00'
    const codes = Array.from(text).map(char => char.charCodeAt(0)).join(',')
    const covCmd = `node -e "process.stdout.write(String.fromCharCode(${codes}))"`

    const verifyRes = await runCli([
      'verify',
      taskId,
      '--build-cmd',
      'node -v',
      '--lint-cmd',
      'node -v',
      '--test-cmd',
      'node -v',
      '--coverage-cmd',
      covCmd,
      '--orch-gate',
      'block',
      '--e2e-gate',
      'off',
      '--skills-lock-gate',
      'off',
      '--json',
    ])
    expect(verifyRes.exitCode).toBe(0)
    const parsed = JSON.parse(verifyRes.stdout) as {
      passed: boolean
      metric?: { finalGateStatus?: string }
      nextGenGates: {
        blocked: boolean
        blockers: string[]
        gates: {
          orchContract: { mode: string; blocked: boolean; passed: boolean }
          e2eAci: { mode: string; skipped: boolean }
          skillsLock: { mode: string; skipped: boolean }
        }
      }
    }
    expect(parsed.passed).toBe(false)
    expect(parsed.metric?.finalGateStatus).toBe('blocked')
    expect(parsed.nextGenGates.blocked).toBe(true)
    expect(parsed.nextGenGates.gates.orchContract).toMatchObject({ mode: 'block', blocked: true, passed: false })
    expect(parsed.nextGenGates.gates.e2eAci).toMatchObject({ mode: 'off', skipped: true })
    expect(parsed.nextGenGates.gates.skillsLock).toMatchObject({ mode: 'off', skipped: true })
  }, 120_000)
})
