import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  buildCleanRunEnv,
  checkEnvParity,
  detectRedactedOrValueEncoding,
  runCleanIsolatedCommand,
} from '../../src/env/EnvBridge.js'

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

describe('EnvBridge (clean-run isolation & contract parity)', () => {
  it('strips PG*/DATABASE_URL/KUBECONFIG/*_SECRET, preserves OS essentials, and sets GOWORK=off when go.work exists', () => {
    const dir = makeTempDir('scale-env-gowork-')
    writeFileSync(join(dir, 'go.work'), 'go 1.22\n')

    const res = buildCleanRunEnv(
      {
        PATH: '/usr/bin',
        PGHOST: 'prod-db.internal',
        DATABASE_URL: 'postgres://secret',
        KUBECONFIG: '/home/u/.kube/prod',
        STRIPE_API_KEY: 'sk_live_secret',
        KEEP_ME: 'ok',
      },
      { cwd: dir, allowVars: ['PGHOST'] },
    )

    expect(res.env.PATH).toBe('/usr/bin')
    expect(res.env.PGHOST).toBe('prod-db.internal')
    expect(res.env.KEEP_ME).toBe('ok')
    expect(res.env.DATABASE_URL).toBeUndefined()
    expect(res.env.KUBECONFIG).toBeUndefined()
    expect(res.env.STRIPE_API_KEY).toBeUndefined()
    expect(res.env.GOWORK).toBe('off')
    expect(res.strippedKeys).toEqual(['DATABASE_URL', 'KUBECONFIG', 'STRIPE_API_KEY'])
    expect(res.addedKeys).toEqual(['GOWORK'])
  })

  it('runCleanIsolatedCommand executes isolated child process without leaking stripped ambient vars', async () => {
    const prev = process.env.TEST_DUMMY_SECRET
    process.env.TEST_DUMMY_SECRET = 'must_not_pass'
    try {
      const res = await runCleanIsolatedCommand(
        'node -e "console.log(process.env.TEST_DUMMY_SECRET ?? \'STRIPPED\')"',
      )
      expect(res.exitCode).toBe(0)
      expect(res.stdout.trim()).toBe('STRIPPED')
      expect(res.strippedKeys).toContain('TEST_DUMMY_SECRET')
    } finally {
      if (prev === undefined) delete process.env.TEST_DUMMY_SECRET
      else process.env.TEST_DUMMY_SECRET = prev
    }
  })

  it('detects missing required vars, base64 vs double_base64 drift, undocumented reads, and never echoes secrets', () => {
    const dir = makeTempDir('scale-env-parity-')
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(
      join(dir, 'src', 'app.ts'),
      'export const cfg = { a: process.env.APP_MODE, b: process.env.UNDOCUMENTED_FLAG }\n',
    )

    const contractPath = join(dir, 'env.contract.json')
    writeFileSync(
      contractPath,
      JSON.stringify({
        required: [
          { name: 'APP_MODE', encoding: 'raw' },
          { name: 'MISSING_DSN', encoding: 'raw' },
          { name: 'SESSION_HMAC_KEY', encoding: 'base64' },
        ],
      }),
    )

    const rawSecret = 'super_secret_hmac_material_32bytes'
    const singleB64 = Buffer.from(rawSecret, 'utf8').toString('base64')
    const doubleB64 = Buffer.from(singleB64, 'utf8').toString('base64')

    expect(detectRedactedOrValueEncoding(rawSecret)).toBe('raw')
    expect(detectRedactedOrValueEncoding(singleB64)).toBe('base64')
    expect(detectRedactedOrValueEncoding(doubleB64)).toBe('double_base64')

    const runtimeEnvPath = join(dir, 'runtime.env')
    writeFileSync(
      runtimeEnvPath,
      [
        'APP_MODE=production',
        `SESSION_HMAC_KEY=${doubleB64}`,
      ].join('\n'),
    )

    const report = checkEnvParity({
      repoDir: dir,
      contractPath,
      runtimeEnvFile: runtimeEnvPath,
      scanSource: true,
      expectedMigration: '0042',
      runtimeMigration: '0041',
    })

    expect(report.ok).toBe(false)
    expect(report.status).toBe('gap')
    expect(report.missingRequired).toEqual(['MISSING_DSN'])
    expect(report.encodingMismatches).toHaveLength(1)
    expect(report.encodingMismatches[0]).toMatchObject({
      name: 'SESSION_HMAC_KEY',
      expected: 'base64',
      detected: 'double_base64',
    })
    expect(report.undocumentedReads.some(r => r.varName === 'UNDOCUMENTED_FLAG')).toBe(true)
    expect(report.metadataGaps).toEqual([
      { field: 'migrationHead', expected: '0042', actual: '0041' },
    ])

    // Strict zero-plaintext-secret guarantee in serialized report
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain(rawSecret)
    expect(serialized).not.toContain(singleB64)
    expect(serialized).not.toContain(doubleB64)
  })
})
