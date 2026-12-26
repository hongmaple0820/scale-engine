import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeRetryDelayMs,
  installFromRegistryWithRetry,
  isTransientInstallError,
  parseArgs,
  probeRegistryVersionHttp,
  waitForRegistryVersion,
} from '../../scripts/release/post-publish-smoke.mjs'
import { safeRmSync } from '../helpers/fs.js'

const MOCK_REGISTRY = 'https://registry.example.test'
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

describe('post-publish-smoke CDN wait & retry hardening', () => {
  it('parses defaults and explicit override flags cleanly', () => {
    const defaults = parseArgs(['--mode', 'registry', '--version', '0.62.0'])
    expect(defaults.mode).toBe('registry')
    expect(defaults.version).toBe('0.62.0')
    expect(defaults.retries).toBe(45)
    expect(defaults.retryDelayExplicit).toBe(false)
    expect(defaults.maxWaitMs).toBe(600_000)
    expect(defaults.installRetries).toBe(3)

    const custom = parseArgs([
      '--mode', 'registry',
      '--version', '0.62.0',
      '--retries', '5',
      '--retry-delay-ms', '2500',
      '--max-wait-ms', '90000',
      '--install-retries', '4',
    ])
    expect(custom.retries).toBe(5)
    expect(custom.retryDelayMs).toBe(2500)
    expect(custom.retryDelayExplicit).toBe(true)
    expect(custom.maxWaitMs).toBe(90_000)
    expect(custom.installRetries).toBe(4)
  })

  it('uses progressive backoff by default and honors explicit --retry-delay-ms', () => {
    expect(computeRetryDelayMs(1)).toBe(3_000)
    expect(computeRetryDelayMs(2)).toBe(5_000)
    expect(computeRetryDelayMs(3)).toBe(8_000)
    expect(computeRetryDelayMs(6)).toBe(15_000)
    expect(computeRetryDelayMs(20)).toBe(15_000)

    expect(computeRetryDelayMs(1, { retryDelayMs: 2_000, retryDelayExplicit: true })).toBe(2_000)
    expect(computeRetryDelayMs(10, { retryDelayMs: 2_000, retryDelayExplicit: true })).toBe(2_000)
  })

  it('waits with per-attempt isolated probe cache and detects origin-live CDN lag', async () => {
    const cacheRoot = makeTempDir('scale-pps-probe-')
    const seenCaches: string[] = []
    const logs: string[] = []
    const sleeps: number[] = []
    let now = 1_000_000
    let attemptCount = 0

    const result = await waitForRegistryVersion(
      '@hongmaple0820/scale-engine',
      '0.62.0',
      MOCK_REGISTRY,
      5,
      10_000,
      cacheRoot,
      {
        retryDelayExplicit: false,
        maxWaitMs: 120_000,
        nowImpl: () => now,
        logImpl: (msg: string) => logs.push(msg),
        sleepImpl: async (ms: number) => {
          sleeps.push(ms)
          now += ms
        },
        fetchImpl: async () => ({
          status: 200,
          json: async () => ({ version: '0.62.0' }),
        }),
        spawnNpmImpl: (args: string[], options: { env?: Record<string, string> }) => {
          attemptCount += 1
          const cacheIdx = args.indexOf('--cache')
          if (cacheIdx >= 0) seenCaches.push(args[cacheIdx + 1])
          expect(options.env?.npm_config_registry).toBe(MOCK_REGISTRY)
          if (attemptCount < 3) {
            return { status: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 No match found for version 0.62.0' }
          }
          return { status: 0, stdout: '0.62.0\n', stderr: '' }
        },
      },
    )

    expect(result.attempts).toBe(3)
    expect(result.originConfirmedLive).toBe(true)
    expect(seenCaches).toHaveLength(3)
    expect(new Set(seenCaches).size).toBe(3)
    for (const c of seenCaches) {
      expect(existsSync(c)).toBe(false)
    }
    expect(sleeps).toEqual([3_000, 5_000])
    expect(logs.some(line => line.includes('origin=200 version-live, waiting for CDN packument propagation'))).toBe(true)
  })

  it('includes actionable CDN propagation diagnosis when waitForRegistryVersion times out', async () => {
    const cacheRoot = makeTempDir('scale-pps-timeout-')
    let now = 5_000_000

    await expect(
      waitForRegistryVersion(
        '@hongmaple0820/scale-engine',
        '0.62.0',
        MOCK_REGISTRY,
        2,
        1_000,
        cacheRoot,
        {
          retryDelayExplicit: true,
          maxWaitMs: 60_000,
          nowImpl: () => now,
          logImpl: () => {},
          sleepImpl: async (ms: number) => { now += ms },
          fetchImpl: async () => ({ status: 200, json: async () => ({ version: '0.62.0' }) }),
          spawnNpmImpl: () => ({ status: 1, stdout: '', stderr: 'npm error code E404' }),
        },
      ),
    ).rejects.toThrow(/CDN packument propagation lag/)
  })

  it('encodes scoped package names correctly in probeRegistryVersionHttp and never throws on network error', async () => {
    let requestedUrl = ''
    const ok = await probeRegistryVersionHttp(
      '@hongmaple0820/scale-engine',
      '0.62.0',
      `${MOCK_REGISTRY}/`,
      async (url: string) => {
        requestedUrl = url
        return { status: 200, json: async () => ({ version: '0.62.0' }) }
      },
    )
    expect(requestedUrl).toMatch(/^https:\/\/registry\.example\.test\/@hongmaple0820%2Fscale-engine\/0\.62\.0\?_cb=\d+$/i)
    expect(ok).toEqual({ status: 200, versionLive: true })

    const failed = await probeRegistryVersionHttp(
      '@hongmaple0820/scale-engine',
      '0.62.0',
      MOCK_REGISTRY,
      async () => { throw new Error('ECONNRESET') },
    )
    expect(failed).toEqual({ status: 0, versionLive: false })
  })

  it('retries npm install on transient CDN split-brain ETARGET/E404 and fails fast on non-transient errors', async () => {
    expect(isTransientInstallError('npm error code ETARGET\nnpm error notarget No matching version found')).toBe(true)
    expect(isTransientInstallError('npm error code ECONNRESET')).toBe(true)
    expect(isTransientInstallError('npm error code EACCES: permission denied')).toBe(false)

    const installDir = makeTempDir('scale-pps-inst-')
    const cacheRoot = makeTempDir('scale-pps-inst-cache-')
    writeFileSync(join(installDir, 'package.json'), '{}')
    const sleeps: number[] = []
    let calls = 0

    const res = await installFromRegistryWithRetry({
      pkgName: '@hongmaple0820/scale-engine',
      version: '0.62.0',
      registry: MOCK_REGISTRY,
      installDir,
      cacheRoot,
      installRetries: 3,
      retryDelayMs: 500,
      sleepImpl: async (ms: number) => { sleeps.push(ms) },
      logImpl: () => {},
      runNpmImpl: () => {
        calls += 1
        if (calls === 1) throw new Error('npm install exited 1: npm error code ETARGET No matching version found')
        return 'added 10 packages'
      },
    })

    expect(res.attempts).toBe(2)
    expect(sleeps).toEqual([500])

    let nonTransientCalls = 0
    await expect(
      installFromRegistryWithRetry({
        pkgName: '@hongmaple0820/scale-engine',
        version: '0.62.0',
        registry: MOCK_REGISTRY,
        installDir,
        cacheRoot,
        installRetries: 3,
        retryDelayMs: 500,
        sleepImpl: async () => {},
        logImpl: () => {},
        runNpmImpl: () => {
          nonTransientCalls += 1
          throw new Error('npm install exited 1: EACCES permission denied')
        },
      }),
    ).rejects.toThrow(/EACCES/)
    expect(nonTransientCalls).toBe(1)
  })
})
