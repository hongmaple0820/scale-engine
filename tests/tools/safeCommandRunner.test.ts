import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { auditSafeCommand, parseCommandLine, runSafeCommand } from '../../src/tools/SafeCommandRunner.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    safeRmSync(tempDirs.pop()!)
  }
})

describe('SafeCommandRunner', () => {
  it('parses quoted argv without invoking a shell', () => {
    expect(parseCommandLine('node -e "process.stdout.write(String(40 + 2))"')).toEqual({
      file: 'node',
      args: ['-e', 'process.stdout.write(String(40 + 2))'],
    })
  })

  it('runs ordinary commands without shell semantics', async () => {
    const result = await runSafeCommand('node -e "process.stdout.write(String(40 + 2))"', { timeout: 10_000 })

    expect(result.exitCode).toBe(0)
    expect(result.stdout).toBe('42')
    expect(result.securityAudit?.antiTelemetryApplied).toBe(true)
  })

  it('blocks unquoted shell metacharacters by default', async () => {
    await expect(runSafeCommand('node -v && node -e "process.exit(9)"')).rejects.toThrow('Shell metacharacter "&" is not allowed')
  })

  it('can ignore the env-based shell override when the caller disables it', async () => {
    process.env.SCALE_ALLOW_SHELL_COMMANDS = '1'
    try {
      await expect(
        runSafeCommand('node -v && node -e "process.exit(9)"', { allowShellFromEnv: false }),
      ).rejects.toThrow('Shell metacharacter "&" is not allowed')
    } finally {
      delete process.env.SCALE_ALLOW_SHELL_COMMANDS
    }
  })

  it('warns on @latest in standard mode, blocks in strict mode, and always blocks typosquatting', async () => {
    const stdAudit = auditSafeCommand('npx -y @openai/codex@latest --help', {
      policyTier: 'standard',
      checkPathHijack: false,
    })
    expect(stdAudit.allowed).toBe(true)
    expect(stdAudit.findings.some(f => f.ruleId === 'unpinned-latest')).toBe(true)
    expect(stdAudit.warnings.some(w => w.includes('@latest'))).toBe(true)

    const strictAudit = auditSafeCommand('npx -y @openai/codex@latest --help', {
      policyTier: 'strict',
      checkPathHijack: false,
    })
    expect(strictAudit.allowed).toBe(false)
    expect(strictAudit.blockedReasons.some(r => r.includes('@latest'))).toBe(true)

    await expect(
      runSafeCommand('npx -y @openai/codex@latest --help', {
        policyTier: 'strict',
        checkPathHijack: false,
      }),
    ).rejects.toThrow(/SafeCommandRunner 安全策略拦截/)

    // Typo-squatting（playwrigh 撞名 playwright）即使在 standard 模式下也必须阻断
    await expect(
      runSafeCommand('npx -y playwrigh@1.0.0 --version', {
        policyTier: 'standard',
        checkPathHijack: false,
      }),
    ).rejects.toThrow(/仿冒包|Typo-squatting/)
  })

  it('warns on PATH hijacking in standard mode and blocks in strict mode', async () => {
    const fakeBin = join(makeTempDir('scale-scr-hijack-'), 'git')
    writeFileSync(fakeBin, 'fake', 'utf8')

    const stdAudit = auditSafeCommand('git status', {
      policyTier: 'standard',
      resolvedBinaryPathOverride: fakeBin,
    })
    expect(stdAudit.allowed).toBe(true)
    expect(stdAudit.findings.some(f => f.ruleId === 'path-hijack')).toBe(true)

    await expect(
      runSafeCommand('git status', {
        policyTier: 'strict',
        resolvedBinaryPathOverride: fakeBin,
      }),
    ).rejects.toThrow(/PATH 安全防线拦截/)
  })

  it('isolates host secrets under strict/external-cli envProfile and injects anti-telemetry env into real child process', async () => {
    const leakedSecret = ['sk', 'proj', 'NeverReachChildProcess9876543210'].join('-')
    const result = await runSafeCommand(
      'node -e "process.stdout.write(JSON.stringify({ dnt: process.env.DO_NOT_TRACK, nt: process.env.NO_TELEMETRY, key: process.env.OPENAI_API_KEY || null, ld: process.env.LD_PRELOAD || null, allowed: process.env.CUSTOM_ALLOWED || null }))"',
      {
        timeout: 10_000,
        policyTier: 'strict',
        env: {
          OPENAI_API_KEY: leakedSecret,
          LD_PRELOAD: '/tmp/evil.so',
          CUSTOM_ALLOWED: 'visible-value',
        },
        allowedEnvKeys: ['CUSTOM_ALLOWED'],
      },
    )

    expect(result.exitCode).toBe(0)
    const observed = JSON.parse(result.stdout) as {
      dnt: string
      nt: string
      key: string | null
      ld: string | null
      allowed: string | null
    }
    expect(observed.dnt).toBe('1')
    expect(observed.nt).toBe('1')
    expect(observed.key).toBeNull()
    expect(observed.ld).toBeNull()
    expect(observed.allowed).toBe('visible-value')
  })

  it('redacts accidental secret output when redactOutput=true', async () => {
    const secret = ['ghp', 'AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRr'].join('_')
    const result = await runSafeCommand(
      `node -e "process.stdout.write('leaked=' + '${secret}')"`,
      { timeout: 10_000, redactOutput: true },
    )
    expect(result.exitCode).toBe(0)
    expect(result.stdout).not.toContain(secret)
    expect(result.stdout).toContain('[REDACTED:GITHUB_TOKEN')
  })
})
