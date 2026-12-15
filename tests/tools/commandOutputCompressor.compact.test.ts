import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compressCommandOutput, runAndCompactCommand } from '../../src/tools/CommandOutputCompressor.js'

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

describe('CommandOutputCompressor compact & multi-stack upgrade', () => {
  it('compresses verbose go test output to <= 25 lines while preserving failure details', () => {
    const passing = Array.from({ length: 120 }, (_, i) => `=== RUN   TestPass${i}\n--- PASS: TestPass${i} (0.00s)`).join('\n')
    const stdout = [
      passing,
      '=== RUN   TestBrokenAuth',
      '    auth_test.go:42: expected 401, got 503',
      '--- FAIL: TestBrokenAuth (0.01s)',
      'FAIL\tgithub.com/acme/api/internal/auth\t0.123s',
    ].join('\n')

    const res = compressCommandOutput({
      command: 'go test -v ./...',
      stdout,
      exitCode: 1,
      preset: 'compact',
    })

    expect(res.strategy).toBe('go-test')
    expect(res.compressedOutput.split('\n').length).toBeLessThanOrEqual(25)
    expect(res.compressedOutput).toContain('TestBrokenAuth')
    expect(res.compressedOutput).toContain('auth_test.go:42')
    expect(res.savedEstimatedTokens).toBeGreaterThan(0)
  })

  it('compresses pytest, cargo test, and maven output with stack-specific strategies', () => {
    const pytestOut = [
      ...Array.from({ length: 80 }, (_, i) => `tests/test_ok.py::test_case_${i} PASSED`),
      'FAILED tests/test_billing.py::test_charge - AssertionError: expected 200',
      '=========================== short test summary info ============================',
      'FAILED tests/test_billing.py::test_charge',
      '1 failed, 80 passed in 2.34s',
    ].join('\n')
    const pyRes = compressCommandOutput({ command: 'pytest -v', stdout: pytestOut, exitCode: 1, preset: 'compact' })
    expect(pyRes.strategy).toBe('pytest')
    expect(pyRes.compressedOutput).toContain('FAILED tests/test_billing.py::test_charge')

    const cargoOut = [
      ...Array.from({ length: 60 }, (_, i) => `test mod::ok_${i} ... ok`),
      'test auth::rejects_expired ... FAILED',
      'failures:',
      "thread 'auth::rejects_expired' panicked at src/auth.rs:88:9:",
      'test result: FAILED. 60 passed; 1 failed; 0 ignored;',
    ].join('\n')
    const cargoRes = compressCommandOutput({ command: 'cargo test', stdout: cargoOut, exitCode: 1, preset: 'compact' })
    expect(cargoRes.strategy).toBe('cargo-test')
    expect(cargoRes.compressedOutput).toContain('auth::rejects_expired')
    expect(cargoRes.compressedOutput).toContain('panicked at src/auth.rs:88')

    const mvnOut = [
      ...Array.from({ length: 60 }, (_, i) => `[INFO] Running com.acme.OkTest${i}`),
      '[ERROR] Failures: ',
      '[ERROR]   TokenServiceTest.rejectsExpired:51 expected:<401> but was:<500>',
      '[ERROR] Tests run: 61, Failures: 1, Errors: 0, Skipped: 0',
    ].join('\n')
    const mvnRes = compressCommandOutput({ command: 'mvn test', stdout: mvnOut, exitCode: 1, preset: 'compact' })
    expect(mvnRes.strategy).toBe('jvm-test')
    expect(mvnRes.compressedOutput).toContain('TokenServiceTest.rejectsExpired')
  })

  it('persists full uncompressed raw log when persistRawLogDir is provided', () => {
    const dir = makeTempDir('scale-compact-log-')
    const lines = Array.from({ length: 60 }, (_, i) => `line-${i}: ok`).join('\n')
    const res = compressCommandOutput({
      command: 'vitest run',
      stdout: `${lines}\nFAIL tests/x.test.ts > broken\nError: boom`,
      exitCode: 1,
      preset: 'compact',
      persistRawLogDir: dir,
      logSlug: 'vitest-run',
    })

    expect(res.rawLogPath).toBeTruthy()
    expect(existsSync(res.rawLogPath!)).toBe(true)
    const saved = readFileSync(res.rawLogPath!, 'utf-8')
    expect(saved).toContain('line-0: ok')
    expect(saved).toContain('line-59: ok')
    expect(saved).toContain('Error: boom')
  })

  it('runAndCompactCommand executes a command, archives raw log, and returns <=25-line summary', async () => {
    const dir = makeTempDir('scale-run-compact-')
    const result = await runAndCompactCommand(
      'node -e "for (let i = 0; i < 60; i++) console.log(\'PASS step-\' + i); console.error(\'Error: fatal boom\'); process.exit(2)"',
      {
        cwd: process.cwd(),
        preset: 'compact',
        persistRawLogDir: dir,
      },
    )

    expect(result.exitCode).toBe(2)
    expect(result.compression.compressedOutput.split('\n').length).toBeLessThanOrEqual(25)
    expect(result.compression.compressedOutput).toContain('Error: fatal boom')
    expect(result.compression.rawLogPath).toBeTruthy()
    expect(existsSync(result.compression.rawLogPath!)).toBe(true)
  })
})
