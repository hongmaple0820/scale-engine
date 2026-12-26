#!/usr/bin/env node
// 发布前 tarball 安装验证与发布后 npm Registry 实际拉取回测脚本

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_REGISTRY = 'https://registry.npmjs.org'
const DEFAULT_RETRIES = 45
const DEFAULT_MAX_WAIT_MS = 600_000
const DEFAULT_INSTALL_RETRIES = 3
const DEFAULT_PROGRESSIVE_DELAYS_MS = [3_000, 5_000, 8_000, 10_000, 12_000, 15_000]

export function parseArgs(argv) {
  const opts = {
    mode: 'tarball',
    version: '',
    expectedSha: '',
    pluginVersion: '',
    registry: DEFAULT_REGISTRY,
    retries: DEFAULT_RETRIES,
    retryDelayMs: 10_000,
    retryDelayExplicit: false,
    maxWaitMs: DEFAULT_MAX_WAIT_MS,
    installRetries: DEFAULT_INSTALL_RETRIES,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--mode') opts.mode = argv[++i] ?? opts.mode
    else if (arg === '--version') opts.version = argv[++i] ?? ''
    else if (arg === '--expected-sha') opts.expectedSha = argv[++i] ?? ''
    else if (arg === '--plugin-version') opts.pluginVersion = argv[++i] ?? ''
    else if (arg === '--registry') opts.registry = argv[++i] ?? opts.registry
    else if (arg === '--retries') opts.retries = Math.max(1, Number.parseInt(argv[++i] ?? String(DEFAULT_RETRIES), 10) || DEFAULT_RETRIES)
    else if (arg === '--retry-delay-ms') {
      const parsed = Number.parseInt(argv[++i] ?? '10000', 10)
      opts.retryDelayMs = Number.isFinite(parsed) && parsed >= 0 ? parsed : 10_000
      opts.retryDelayExplicit = true
    } else if (arg === '--max-wait-ms') {
      const parsed = Number.parseInt(argv[++i] ?? String(DEFAULT_MAX_WAIT_MS), 10)
      opts.maxWaitMs = Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MAX_WAIT_MS
    } else if (arg === '--install-retries') {
      opts.installRetries = Math.max(1, Number.parseInt(argv[++i] ?? String(DEFAULT_INSTALL_RETRIES), 10) || DEFAULT_INSTALL_RETRIES)
    }
  }
  return opts
}

const IS_WIN = process.platform === 'win32'

export function safeRmSync(targetPath) {
  if (!targetPath) return
  try {
    rmSync(targetPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
  } catch (err) {
    const code = err && typeof err === 'object' ? err.code : ''
    if (IS_WIN && (code === 'EPERM' || code === 'EBUSY' || code === 'ENOTEMPTY')) return
    throw err
  }
}

export function computeRetryDelayMs(attempt, { retryDelayMs = 10_000, retryDelayExplicit = false } = {}) {
  if (retryDelayExplicit) return Math.max(0, retryDelayMs)
  const idx = Math.max(0, Math.min(attempt - 1, DEFAULT_PROGRESSIVE_DELAYS_MS.length - 1))
  return DEFAULT_PROGRESSIVE_DELAYS_MS[idx]
}

export function isTransientInstallError(errOrText) {
  const text = typeof errOrText === 'string'
    ? errOrText
    : [errOrText?.code, errOrText?.message, errOrText?.stderr, errOrText?.stdout].filter(Boolean).join('\n')
  if (!text) return false
  return /\bETARGET\b|\bE404\b|\bECONNRESET\b|\bETIMEDOUT\b|\bEAI_AGAIN\b|\bENOTFOUND\b|\bE502\b|\bE503\b|\bE504\b|No matching version found|socket hang up|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout/i.test(text)
}

function encodePackageForRegistry(pkgName) {
  return pkgName.startsWith('@')
    ? `@${encodeURIComponent(pkgName.slice(1))}`
    : encodeURIComponent(pkgName)
}

/**
 * Best-effort HTTP diagnostic check against the exact-version endpoint
 * (`/<pkg>/<version>?_cb=<ts>`) to distinguish CDN packument propagation lag
 * (origin already serves 200) from an unpublished version.
 */
export async function probeRegistryVersionHttp(pkgName, expectedVersion, registry, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return { status: 0, versionLive: false }
  const base = String(registry || DEFAULT_REGISTRY).replace(/\/+$/, '')
  const url = `${base}/${encodePackageForRegistry(pkgName)}/${encodeURIComponent(expectedVersion)}?_cb=${Date.now()}`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8_000)
  try {
    const res = await fetchImpl(url, {
      signal: ctrl.signal,
      headers: {
        accept: 'application/json',
        'cache-control': 'no-cache, no-store',
        pragma: 'no-cache',
      },
    })
    if (res.status === 200) {
      try {
        const data = await res.json()
        return {
          status: 200,
          versionLive: String(data?.version ?? '') === expectedVersion,
        }
      } catch {
        return { status: 200, versionLive: true }
      }
    }
    return { status: res.status, versionLive: false }
  } catch {
    return { status: 0, versionLive: false }
  } finally {
    clearTimeout(timer)
  }
}

function spawnNpm(args, options = {}) {
  if (IS_WIN) {
    return spawnSync('cmd.exe', ['/d', '/c', 'npm', ...args], { ...options, shell: false })
  }
  return spawnSync('npm', args, { ...options, shell: false })
}

function runNpm(args, cwd, timeoutMs = 120_000, env = process.env) {
  const res = spawnNpm(args, {
    cwd,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  if (res.error) throw new Error(`npm ${args.join(' ')} failed: ${res.error.message}`)
  if ((res.status ?? 1) !== 0) {
    throw new Error(`npm ${args.join(' ')} exited ${res.status}: ${(res.stderr || res.stdout || '').trim().slice(0, 800)}`)
  }
  return res.stdout
}

function verifyInstalledCli(pkgRoot, expectedVersion, expectedSha, expectedPluginVersion) {
  const cliPath = join(pkgRoot, 'dist', 'api', 'cli.js')
  const manifestPath = join(pkgRoot, 'dist', 'release-manifest.json')
  if (!existsSync(cliPath) || !existsSync(manifestPath)) {
    throw new Error(`Installed package missing dist/api/cli.js or dist/release-manifest.json under ${pkgRoot}`)
  }

  const versionOut = execFileSync(process.execPath, [cliPath, 'version', '--json'], {
    cwd: pkgRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const manifest = JSON.parse(versionOut)
  if (manifest.schemaVersion !== 1 || manifest.package?.version !== expectedVersion) {
    throw new Error(`Installed CLI version mismatch: expected ${expectedVersion}, got ${manifest.package?.version}`)
  }
  if (expectedSha && String(manifest.source?.commit ?? '').toLowerCase() !== expectedSha.toLowerCase()) {
    throw new Error(`Installed CLI commit mismatch: expected ${expectedSha}, got ${manifest.source?.commit}`)
  }
  if (expectedPluginVersion && manifest.plugins?.dshScale?.version !== expectedPluginVersion) {
    throw new Error(`Installed CLI dsh-scale version mismatch: expected ${expectedPluginVersion}, got ${manifest.plugins?.dshScale?.version}`)
  }

  const smokeScaleDir = mkdtempSync(join(tmpdir(), 'scale-installed-hook-'))
  try {
    execFileSync(process.execPath, [cliPath, 'gate', 'before-stop', '--session-id', 'post-publish-smoke', '--hook-safe'], {
      cwd: pkgRoot,
      env: { ...process.env, SCALE_DIR: smokeScaleDir, SCALE_PROJECT_DIR: pkgRoot, SCALE_LOG_LEVEL: '' },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } finally {
    safeRmSync(smokeScaleDir)
  }
  return manifest
}

function runTarballSmoke(repoRoot, opts) {
  const pkgJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'))
  const dshJson = JSON.parse(readFileSync(join(repoRoot, 'packages', 'dsh-scale', 'package.json'), 'utf8'))
  const expectedVersion = opts.version || pkgJson.version
  const expectedPluginVersion = opts.pluginVersion || dshJson.version

  const workDir = mkdtempSync(join(tmpdir(), 'scale-tarball-smoke-'))
  try {
    const packJson = JSON.parse(runNpm(['pack', '--pack-destination', workDir, '--json'], repoRoot))
    const tarballName = packJson?.[0]?.filename
    if (!tarballName) throw new Error('npm pack --json did not return a tarball filename')

    const unpackDir = join(workDir, 'unpacked')
    mkdirSync(unpackDir, { recursive: true })
    const tarRes = spawnSync('tar', ['-xzf', join(workDir, tarballName), '-C', unpackDir], {
      cwd: workDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (tarRes.error || (tarRes.status ?? 1) !== 0) {
      throw new Error(`Failed to extract tarball: ${tarRes.error?.message ?? tarRes.stderr}`)
    }

    const pkgRoot = join(unpackDir, 'package')
    const hostNodeModules = join(repoRoot, 'node_modules')
    if (existsSync(hostNodeModules)) {
      symlinkSync(hostNodeModules, join(pkgRoot, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    }
    const manifest = verifyInstalledCli(pkgRoot, expectedVersion, opts.expectedSha, expectedPluginVersion)
    console.log(`[post-publish-smoke:tarball] passed ${manifest.package.name}@${manifest.package.version} (commit=${manifest.source?.commit ?? 'none'})`)
  } finally {
    safeRmSync(workDir)
  }
}

export async function waitForRegistryVersion(
  pkgName,
  expectedVersion,
  registry,
  retries,
  retryDelayMs,
  cacheDir,
  deps = {},
) {
  const spawnNpmImpl = deps.spawnNpmImpl ?? spawnNpm
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const sleepImpl = deps.sleepImpl ?? (ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms)))
  const nowImpl = deps.nowImpl ?? (() => Date.now())
  const logImpl = deps.logImpl ?? (msg => console.log(msg))
  const retryDelayExplicit = deps.retryDelayExplicit ?? false
  const maxWaitMs = deps.maxWaitMs ?? DEFAULT_MAX_WAIT_MS
  const startedAt = nowImpl()

  let lastDiag = ''
  let originConfirmedLive = false

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    // Use an isolated per-attempt cache directory so stale packument/ETag entries
    // from an earlier 404 never stick across retries or leak into `npm install`.
    const attemptCacheDir = cacheDir ? join(cacheDir, `probe-${attempt}`) : ''
    if (attemptCacheDir) mkdirSync(attemptCacheDir, { recursive: true })
    const env = {
      ...process.env,
      npm_config_registry: registry,
      ...(attemptCacheDir ? { npm_config_cache: attemptCacheDir } : {}),
    }
    const args = ['view', `${pkgName}@${expectedVersion}`, 'version', `--registry=${registry}`, '--prefer-online', '--fetch-retries=1']
    if (attemptCacheDir) args.push('--cache', attemptCacheDir)

    let res
    try {
      res = spawnNpmImpl(args, {
        encoding: 'utf8',
        timeout: 30_000,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } finally {
      if (attemptCacheDir) safeRmSync(attemptCacheDir)
    }

    if ((res.status ?? 1) === 0 && (res.stdout ?? '').trim() === expectedVersion) {
      return { attempts: attempt, elapsedMs: Math.max(0, nowImpl() - startedAt), originConfirmedLive }
    }

    lastDiag = (res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 240)

    if (!originConfirmedLive && (attempt === 1 || attempt % 3 === 0)) {
      const probe = await probeRegistryVersionHttp(pkgName, expectedVersion, registry, fetchImpl)
      if (probe.versionLive) originConfirmedLive = true
    }

    const elapsedMs = Math.max(0, nowImpl() - startedAt)
    if (attempt >= retries || (maxWaitMs > 0 && elapsedMs >= maxWaitMs)) {
      break
    }

    const baseDelay = computeRetryDelayMs(attempt, { retryDelayMs, retryDelayExplicit })
    const remainingBudget = maxWaitMs > 0 ? Math.max(0, maxWaitMs - elapsedMs) : baseDelay
    const nextDelayMs = Math.min(baseDelay, remainingBudget)
    const cdnHint = originConfirmedLive
      ? ' [origin=200 version-live, waiting for CDN packument propagation]'
      : ''
    logImpl(
      `[post-publish-smoke:registry] waiting for ${pkgName}@${expectedVersion} on ${registry} `
      + `(attempt ${attempt}/${retries}, next in ${(nextDelayMs / 1000).toFixed(1)}s)${cdnHint}...`,
    )
    if (nextDelayMs > 0) await sleepImpl(nextDelayMs)
  }

  const elapsedSec = Math.round(Math.max(0, nowImpl() - startedAt) / 1000)
  const hint = originConfirmedLive
    ? ` (note: exact version endpoint already returned 200 on ${registry}; this is CDN packument propagation lag — re-run post-publish-smoke shortly)`
    : ''
  throw new Error(
    `Timed out waiting for ${pkgName}@${expectedVersion} on ${registry} after ${elapsedSec}s (max ${retries} attempts)${hint}${lastDiag ? `: ${lastDiag}` : ''}`,
  )
}

export async function installFromRegistryWithRetry({
  pkgName,
  version,
  registry,
  installDir,
  cacheRoot,
  installRetries = DEFAULT_INSTALL_RETRIES,
  retryDelayMs = 5_000,
  runNpmImpl = runNpm,
  sleepImpl = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms)),
  logImpl = msg => console.log(msg),
}) {
  let lastError
  for (let attempt = 1; attempt <= installRetries; attempt += 1) {
    const attemptCacheDir = join(cacheRoot, `install-${attempt}`)
    mkdirSync(attemptCacheDir, { recursive: true })
    if (attempt > 1) {
      safeRmSync(join(installDir, 'node_modules'))
      safeRmSync(join(installDir, 'package-lock.json'))
    }
    const cacheEnv = {
      ...process.env,
      npm_config_cache: attemptCacheDir,
      npm_config_registry: registry,
    }
    try {
      runNpmImpl([
        'install',
        '--no-audit',
        '--no-fund',
        '--prefer-online',
        '--cache',
        attemptCacheDir,
        `--registry=${registry}`,
        `${pkgName}@${version}`,
      ], installDir, 180_000, cacheEnv)
      return { attempts: attempt }
    } catch (err) {
      lastError = err
      if (!isTransientInstallError(err) || attempt >= installRetries) {
        throw err
      }
      const waitMs = retryDelayMs * attempt
      logImpl(
        `[post-publish-smoke:registry] npm install hit transient CDN/network error on attempt ${attempt}/${installRetries} `
        + `(retrying in ${(waitMs / 1000).toFixed(1)}s): ${err instanceof Error ? err.message.slice(0, 180) : String(err)}`,
      )
      await sleepImpl(waitMs)
    } finally {
      safeRmSync(attemptCacheDir)
    }
  }
  throw lastError
}

async function runRegistrySmoke(opts) {
  if (!opts.version) throw new Error('--version is required for --mode registry')
  const cacheDir = mkdtempSync(join(tmpdir(), 'scale-registry-cache-'))
  const installDir = mkdtempSync(join(tmpdir(), 'scale-registry-smoke-'))
  try {
    await waitForRegistryVersion(
      '@hongmaple0820/scale-engine',
      opts.version,
      opts.registry,
      opts.retries,
      opts.retryDelayMs,
      cacheDir,
      { retryDelayExplicit: opts.retryDelayExplicit, maxWaitMs: opts.maxWaitMs },
    )
    if (opts.pluginVersion) {
      await waitForRegistryVersion(
        '@hongmaple0820/dsh-scale',
        opts.pluginVersion,
        opts.registry,
        opts.retries,
        opts.retryDelayMs,
        cacheDir,
        { retryDelayExplicit: opts.retryDelayExplicit, maxWaitMs: opts.maxWaitMs },
      )
    }

    writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'scale-registry-smoke', private: true }, null, 2))
    await installFromRegistryWithRetry({
      pkgName: '@hongmaple0820/scale-engine',
      version: opts.version,
      registry: opts.registry,
      installDir,
      cacheRoot: cacheDir,
      installRetries: opts.installRetries,
    })

    const pkgRoot = join(installDir, 'node_modules', '@hongmaple0820', 'scale-engine')
    const manifest = verifyInstalledCli(pkgRoot, opts.version, opts.expectedSha, opts.pluginVersion)
    console.log(`[post-publish-smoke:registry] passed ${manifest.package.name}@${manifest.package.version} (commit=${manifest.source?.commit ?? 'none'})`)
  } finally {
    safeRmSync(installDir)
    safeRmSync(cacheDir)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2))
  const repoRoot = resolve(process.cwd())
  if (opts.mode === 'tarball') runTarballSmoke(repoRoot, opts)
  else if (opts.mode === 'registry') await runRegistrySmoke(opts)
  else throw new Error(`Unsupported mode: ${opts.mode} (use tarball or registry)`)
}
