#!/usr/bin/env node
// 校验 dist/release-manifest.json 与 `scale version --json`、Git SHA 及伴生插件元数据一致性

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

function parseArgs(argv) {
  const opts = {
    manifest: 'dist/release-manifest.json',
    cli: 'dist/api/cli.js',
    expectedVersion: '',
    expectedSha: '',
    requireSha: false,
    json: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--manifest') opts.manifest = argv[++i] ?? opts.manifest
    else if (arg === '--cli') opts.cli = argv[++i] ?? opts.cli
    else if (arg === '--expected-version') opts.expectedVersion = argv[++i] ?? ''
    else if (arg === '--expected-sha') opts.expectedSha = argv[++i] ?? ''
    else if (arg === '--require-sha') opts.requireSha = true
    else if (arg === '--json') opts.json = true
  }
  return opts
}

function isFullSha(value) {
  return typeof value === 'string' && /^[0-9a-f]{40}$/i.test(value.trim())
}

const root = process.cwd()
const opts = parseArgs(process.argv.slice(2))
const manifestPath = resolve(root, opts.manifest)
const cliPath = resolve(root, opts.cli)
const packageJson = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const dshPackage = JSON.parse(readFileSync(resolve(root, 'packages/dsh-scale/package.json'), 'utf8'))
const opencodePackage = JSON.parse(readFileSync(resolve(root, 'packages/opencode-scale/package.json'), 'utf8'))
const magpiePackage = JSON.parse(readFileSync(resolve(root, 'packages/magpie-scale/package.json'), 'utf8'))

const expectedVersion = (opts.expectedVersion || String(packageJson.version ?? '')).trim()
const envSha = process.env.GITHUB_SHA?.trim() ?? ''
const expectedSha = (opts.expectedSha || (isFullSha(envSha) ? envSha : '')).trim()

if (!existsSync(manifestPath)) {
  throw new Error(`Release manifest not found: ${manifestPath}; run npm run build first`)
}
if (!existsSync(cliPath)) {
  throw new Error(`Built CLI entrypoint not found: ${cliPath}; run npm run build first`)
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))

if (manifest.schemaVersion !== 1) {
  throw new Error(`Unsupported release manifest schemaVersion: ${manifest.schemaVersion}`)
}
if (manifest.package?.name !== packageJson.name) {
  throw new Error(`Manifest package.name (${manifest.package?.name}) !== ${packageJson.name}`)
}
if (manifest.package?.version !== expectedVersion) {
  throw new Error(`Manifest package.version (${manifest.package?.version}) !== expected ${expectedVersion}`)
}
if (typeof manifest.package?.engines?.node !== 'string' || !manifest.package.engines.node.trim()) {
  throw new Error('Manifest package.engines.node must be a non-empty string')
}
if (!Number.isFinite(Date.parse(manifest.build?.timestamp ?? '')) || !manifest.build?.node) {
  throw new Error('Manifest build.timestamp and build.node must be valid')
}
if (manifest.plugins?.dshScale?.name !== dshPackage.name
  || manifest.plugins?.dshScale?.version !== dshPackage.version) {
  throw new Error('Manifest plugins.dshScale metadata does not match packages/dsh-scale/package.json')
}
if (manifest.plugins?.opencodeScale?.name !== opencodePackage.name
  || manifest.plugins?.opencodeScale?.version !== opencodePackage.version) {
  throw new Error('Manifest plugins.opencodeScale metadata does not match packages/opencode-scale/package.json')
}
if (manifest.plugins?.magpieScale?.name !== magpiePackage.name
  || manifest.plugins?.magpieScale?.version !== magpiePackage.version) {
  throw new Error('Manifest plugins.magpieScale metadata does not match packages/magpie-scale/package.json')
}

if (opts.requireSha || expectedSha) {
  const actualSha = manifest.source?.commit
  if (!isFullSha(actualSha)) {
    throw new Error(`Release manifest source.commit must be a 40-char Git SHA; got ${String(actualSha)}`)
  }
  if (expectedSha && actualSha.toLowerCase() !== expectedSha.toLowerCase()) {
    throw new Error(`Release manifest source.commit (${actualSha}) !== expected SHA (${expectedSha})`)
  }
  if (process.env.GITHUB_ACTIONS === 'true' && manifest.source?.dirty !== false) {
    throw new Error('CI release manifest must be built from a clean working tree (source.dirty === false)')
  }
}

const cliOutput = execFileSync(process.execPath, [cliPath, 'version', '--json'], {
  cwd: root,
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe'],
})
const cliManifest = JSON.parse(cliOutput)
if (!isDeepStrictEqual(cliManifest, manifest)) {
  throw new Error('`scale version --json` output does not match dist/release-manifest.json')
}

const summary = {
  ok: true,
  manifestPath,
  version: manifest.package.version,
  commit: manifest.source?.commit ?? null,
  dirty: manifest.source?.dirty ?? null,
  dshScaleVersion: manifest.plugins.dshScale.version,
  opencodeScaleVersion: manifest.plugins.opencodeScale.version,
  magpieScaleVersion: manifest.plugins.magpieScale.version,
}

if (opts.json) console.log(JSON.stringify(summary, null, 2))
else console.log(`[release-manifest] verified ${summary.version} (commit=${summary.commit ?? 'none'}, dsh-scale=${summary.dshScaleVersion}, opencode-scale=${summary.opencodeScaleVersion}, magpie-scale=${summary.magpieScaleVersion})`)
