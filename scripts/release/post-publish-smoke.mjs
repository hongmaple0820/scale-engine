#!/usr/bin/env node
// 发布前 tarball 安装验证与发布后 npm Registry 实际拉取回测脚本

import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

function parseArgs(argv) {
  const opts = {
    mode: 'tarball',
    version: '',
    expectedSha: '',
    pluginVersion: '',
    registry: 'https://registry.npmjs.org',
    retries: 30,
    retryDelayMs: 10_000,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--mode') opts.mode = argv[++i] ?? opts.mode
    else if (arg === '--version') opts.version = argv[++i] ?? ''
    else if (arg === '--expected-sha') opts.expectedSha = argv[++i] ?? ''
    else if (arg === '--plugin-version') opts.pluginVersion = argv[++i] ?? ''
    else if (arg === '--registry') opts.registry = argv[++i] ?? opts.registry
    else if (arg === '--retries') opts.retries = Number.parseInt(argv[++i] ?? '30', 10)
    else if (arg === '--retry-delay-ms') opts.retryDelayMs = Number.parseInt(argv[++i] ?? '10000', 10)
  }
  return opts
}

const IS_WIN = process.platform === 'win32'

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
    rmSync(smokeScaleDir, { recursive: true, force: true })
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
    rmSync(workDir, { recursive: true, force: true })
  }
}

async function waitForRegistryVersion(pkgName, expectedVersion, registry, retries, retryDelayMs, cacheDir) {
  let lastDiag = ''
  const env = cacheDir ? { ...process.env, npm_config_cache: cacheDir } : process.env
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    const args = ['view', `${pkgName}@${expectedVersion}`, 'version', `--registry=${registry}`, '--prefer-online', '--fetch-retries=1']
    if (cacheDir) args.push('--cache', cacheDir)
    const res = spawnNpm(args, {
      encoding: 'utf8',
      timeout: 30_000,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if ((res.status ?? 1) === 0 && (res.stdout ?? '').trim() === expectedVersion) return
    lastDiag = (res.stderr || res.stdout || res.error?.message || '').trim().slice(0, 240)
    if (attempt < retries) {
      console.log(`[post-publish-smoke:registry] waiting for ${pkgName}@${expectedVersion} on ${registry} (attempt ${attempt}/${retries})...`)
      await new Promise(resolveDelay => setTimeout(resolveDelay, retryDelayMs))
    }
  }
  throw new Error(`Timed out waiting for ${pkgName}@${expectedVersion} on ${registry} after ${retries} attempts${lastDiag ? `: ${lastDiag}` : ''}`)
}

async function runRegistrySmoke(opts) {
  if (!opts.version) throw new Error('--version is required for --mode registry')
  const cacheDir = mkdtempSync(join(tmpdir(), 'scale-registry-cache-'))
  const installDir = mkdtempSync(join(tmpdir(), 'scale-registry-smoke-'))
  const cacheEnv = { ...process.env, npm_config_cache: cacheDir }
  try {
    await waitForRegistryVersion('@hongmaple0820/scale-engine', opts.version, opts.registry, opts.retries, opts.retryDelayMs, cacheDir)
    if (opts.pluginVersion) {
      await waitForRegistryVersion('@hongmaple0820/dsh-scale', opts.pluginVersion, opts.registry, opts.retries, opts.retryDelayMs, cacheDir)
    }

    writeFileSync(join(installDir, 'package.json'), JSON.stringify({ name: 'scale-registry-smoke', private: true }, null, 2))
    runNpm([
      'install',
      '--no-audit',
      '--no-fund',
      '--prefer-online',
      '--cache',
      cacheDir,
      `--registry=${opts.registry}`,
      `@hongmaple0820/scale-engine@${opts.version}`,
    ], installDir, 180_000, cacheEnv)

    const pkgRoot = join(installDir, 'node_modules', '@hongmaple0820', 'scale-engine')
    const manifest = verifyInstalledCli(pkgRoot, opts.version, opts.expectedSha, opts.pluginVersion)
    console.log(`[post-publish-smoke:registry] passed ${manifest.package.name}@${manifest.package.version} (commit=${manifest.source?.commit ?? 'none'})`)
  } finally {
    rmSync(installDir, { recursive: true, force: true })
    rmSync(cacheDir, { recursive: true, force: true })
  }
}

const opts = parseArgs(process.argv.slice(2))
const repoRoot = resolve(process.cwd())
if (opts.mode === 'tarball') runTarballSmoke(repoRoot, opts)
else if (opts.mode === 'registry') await runRegistrySmoke(opts)
else throw new Error(`Unsupported mode: ${opts.mode} (use tarball or registry)`)
