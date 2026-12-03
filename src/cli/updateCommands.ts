// SCALE Engine — Update & Auto-Update CLI Commands
// 提供 scale update status | check | apply | auto

import { defineCommand } from 'citty'
import {
  applyScaleEngineUpdate,
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type ScaleCheckIntervalHours,
  type ScaleUpdateChannel,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import { resolveScalePackageRoot } from '../standards/GlobalStandardsManager.js'
import { SCALE_ENGINE_VERSION } from '../version.js'

function parseChannel(value: unknown): ScaleUpdateChannel | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'stable' || s === 'beta') return s
  return undefined
}

function parseSource(value: unknown): ScaleUpdateSource | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'npm' || s === 'github-release') return s
  return undefined
}

function parseApplySource(value: unknown): ScaleUpdateSource | 'archive' | undefined {
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'npm' || s === 'github-release' || s === 'archive') return s
  return undefined
}

function parseBoolToggle(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  const s = String(value ?? '').trim().toLowerCase()
  if (s === 'on' || s === 'true' || s === '1') return true
  if (s === 'off' || s === 'false' || s === '0') return false
  return undefined
}

function parseInterval(value: unknown): ScaleCheckIntervalHours | undefined {
  const n = Number(value)
  if (n === 6 || n === 24 || n === 168) return n
  return undefined
}

const statusSubCommand = defineCommand({
  meta: { name: 'status', description: 'Show current version, install mode, and auto-update policy' },
  args: {
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  run({ args }) {
    const packageRoot = resolveScalePackageRoot()
    const installMode = detectScaleInstallMode(packageRoot)
    const policy = readUpdatePolicy()
    const recentAudits = readLifecycleAuditLog().slice(0, 10)
    const payload = {
      currentVersion: SCALE_ENGINE_VERSION,
      installMode,
      policy,
      recentAudits,
    }
    if (args.json) {
      console.log(JSON.stringify(payload, null, 2))
      return
    }
    console.log(`SCALE Engine v${SCALE_ENGINE_VERSION} (${installMode})`)
    console.log(`  Auto-check: ${policy.autoCheck ? 'on' : 'off'} | Auto-apply: ${policy.autoApply ? 'on' : 'off'}`)
    console.log(`  Channel: ${policy.channel} | Interval: every ${policy.checkIntervalHours}h`)
    if (policy.latestVersion) console.log(`  Last known latest: v${policy.latestVersion} (${policy.lastCheckedAt ?? '-'})`)
  },
})

const checkSubCommand = defineCommand({
  meta: { name: 'check', description: 'Check npm registry or GitHub Releases for newer versions of SCALE Engine' },
  args: {
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release' },
    force: { type: 'boolean', default: false, description: 'Bypass interval cache and query registry now' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  async run({ args }) {
    const result = await checkScaleEngineUpdate({
      channel: parseChannel(args.channel),
      source: parseSource(args.source),
      force: Boolean(args.force),
    })
    if (args.json) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(`Current: v${result.currentVersion} (${result.installMode}, channel=${result.channel})`)
    if (result.offline) {
      console.log(`Offline: ${result.reason}`)
      return
    }
    console.log(`Latest: v${result.latestVersion ?? 'unknown'}${result.fromCache ? ' (cached)' : ''}`)
    console.log(result.updateAvailable ? 'Update available: run `scale update apply --confirm`' : 'Already up to date.')
  },
})

const applySubCommand = defineCommand({
  meta: { name: 'apply', description: 'Preview or apply a SCALE Engine update and re-sync connected agents' },
  args: {
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release | archive' },
    archive: { type: 'string', description: 'Local offline release archive path (.zip)' },
    sha256: { type: 'string', description: 'Expected SHA-256 hex digest for archive' },
    confirm: { type: 'boolean', default: false, description: 'Execute global update (dry-run by default)' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  async run({ args }) {
    const result = await applyScaleEngineUpdate({
      channel: parseChannel(args.channel),
      source: parseApplySource(args.source),
      archivePath: typeof args.archive === 'string' && args.archive.trim() ? args.archive.trim() : undefined,
      expectedSha256: typeof args.sha256 === 'string' && args.sha256.trim() ? args.sha256.trim() : undefined,
      dryRun: !args.confirm,
    })
    if (args.json) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    if (result.blockedByDevLink) {
      console.log(`[Protected] ${result.reason}`)
      return
    }
    if (result.dryRun) {
      console.log(`[Dry-run] ${result.reason}`)
      if (result.command) console.log(`Command: ${result.command}`)
      console.log('Re-run with --confirm to apply update and re-sync installed agents.')
      return
    }
    if (result.applied) {
      console.log(`Updated SCALE Engine: v${result.currentVersion} -> v${result.targetVersion}`)
      console.log(`Re-synced agents: ${result.syncReport?.syncedCount ?? 0}/${result.syncReport?.totalSelected ?? 0}`)
    } else {
      console.log(result.reason ?? 'No update applied.')
      if (!result.ok) process.exitCode = 1
    }
  },
})

const autoSubCommand = defineCommand({
  meta: { name: 'auto', description: 'Configure automatic update checking and background application policy' },
  args: {
    check: { type: 'string', description: 'Enable or disable automatic version check: on | off' },
    apply: { type: 'string', description: 'Enable or disable automatic upgrade (npm-global only): on | off' },
    channel: { type: 'string', description: 'Release channel: stable | beta' },
    source: { type: 'string', description: 'Update source: npm | github-release' },
    interval: { type: 'string', description: 'Check interval hours: 6 | 24 | 168' },
    json: { type: 'boolean', default: false, description: 'Print JSON output' },
  },
  run({ args }) {
    const patch: Record<string, unknown> = {}
    const check = parseBoolToggle(args.check)
    const apply = parseBoolToggle(args.apply)
    const channel = parseChannel(args.channel)
    const source = parseSource(args.source)
    const interval = parseInterval(args.interval)
    if (check !== undefined) patch.autoCheck = check
    if (apply !== undefined) patch.autoApply = apply
    if (channel !== undefined) patch.channel = channel
    if (source !== undefined) patch.source = source
    if (interval !== undefined) patch.checkIntervalHours = interval

    const policy = Object.keys(patch).length > 0 ? saveUpdatePolicy(patch) : readUpdatePolicy()
    if (args.json) {
      console.log(JSON.stringify(policy, null, 2))
      return
    }
    console.log('SCALE Auto-Update Policy:')
    console.log(`  Auto-check: ${policy.autoCheck ? 'on' : 'off'}`)
    console.log(`  Auto-apply: ${policy.autoApply ? 'on' : 'off'}`)
    console.log(`  Channel: ${policy.channel}`)
    console.log(`  Interval: ${policy.checkIntervalHours}h`)
  },
})

export const updateCommand = defineCommand({
  meta: { name: 'update', description: 'Check, apply, and configure automatic updates for SCALE Engine' },
  subCommands: {
    status: statusSubCommand,
    check: checkSubCommand,
    apply: applySubCommand,
    auto: autoSubCommand,
  },
})
