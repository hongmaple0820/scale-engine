import { defineCommand } from 'citty'
import { isTruthyFlag } from './engineBootstrap.js'
import {
  inspectAllPlatformPlugins,
  installDetectedOrAllPlugins,
  installPlatformPlugin,
  uninstallPlatformPlugin,
  updatePlatformPlugins,
  type PluginRuntimeMode,
} from '../plugins/PluginLifecycleManager.js'
import {
  normalizePluginPlatform,
  PLATFORM_PLUGIN_SPECS,
  type PluginPlatformId,
} from '../plugins/PluginRegistry.js'

function parseRuntimeMode(value: unknown): PluginRuntimeMode {
  const clean = String(value ?? 'shared').trim().toLowerCase()
  if (clean === 'shared' || clean === 'portable') return clean
  throw new Error(`Invalid --mode "${String(value)}"; expected shared or portable.`)
}

function renderStatusTable(json: boolean): void {
  const status = inspectAllPlatformPlugins()
  if (json) {
    console.log(JSON.stringify(status, null, 2))
    return
  }

  console.log(`\nSCALE Shared Kernel: v${status.kernel.version ?? 'unregistered'} (${status.kernel.healthy ? 'healthy' : 'needs-register'})`)
  console.log(`  Pointer: ${status.kernel.pointerPath}`)
  if (status.kernel.missingEntries.length > 0) {
    console.log(`  Missing: ${status.kernel.missingEntries.join(', ')}`)
  }

  console.log(`\nPlatform Plugins (${status.summary.installed}/${status.summary.total} installed, ${status.summary.detected} hosts detected, ${status.summary.drifted} drifted):\n`)
  for (const p of status.platforms) {
    const badge = p.installed ? (p.drifted ? 'DRIFT' : 'OK   ') : (p.detected ? 'AVAIL' : 'NONE ')
    const ver = p.installedVersion ? `v${p.installedVersion}` : '-'
    const mode = p.mode ?? '-'
    const dist = p.npmPackageName ? ` [${p.npmPackageName}]` : ''
    console.log(`  [${badge}] ${p.id.padEnd(12)} ${ver.padEnd(8)} ${mode.padEnd(9)} ${p.displayName}${dist}`)
    if (p.drifted && p.driftReasons.length > 0) {
      console.log(`          drift: ${p.driftReasons.join(', ')}`)
    }
  }
  console.log('')
}

export const pluginStatusCommand = defineCommand({
  meta: {
    name: 'status',
    description: 'Inspect shared core kernel health and all 10 platform plugins (version, mode, SHA-256 drift)',
  },
  args: {
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    renderStatusTable(isTruthyFlag(args.json))
  },
})

export const pluginListCommand = defineCommand({
  meta: {
    name: 'list',
    description: 'Alias for `scale plugin status`',
  },
  args: {
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    renderStatusTable(isTruthyFlag(args.json))
  },
})

export const pluginInstallCommand = defineCommand({
  meta: {
    name: 'install',
    description: 'Install a platform plugin (shared thin-shell kernel by default, or portable offline fallback)',
  },
  args: {
    platform: {
      type: 'positional',
      required: false,
      description: 'Platform id (antigravity|zcode|orca|claude-code|codex|codebuddy|workbuddy|dsh|opencode|magpie|detected|all)',
    },
    mode: { type: 'string', default: 'shared', description: 'Runtime mode: shared (thin shell) | portable (with offline fallback)' },
    all: { type: 'boolean', default: false, description: 'Install for all 10 supported platforms' },
    detected: { type: 'boolean', default: false, description: 'Install for all locally detected host platforms' },
    target: { type: 'string', description: 'Override install target directory (single platform only)' },
    'from-zip': { type: 'string', description: 'Install from a specific offline plugin .zip archive' },
    'offline-dir': { type: 'string', description: 'Directory containing offline plugin .zip archives' },
    'no-connect': { type: 'boolean', default: false, description: 'Do not modify host MCP/config files' },
    apply: { type: 'boolean', default: false, description: 'Execute changes (dry-run by default)' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const mode = parseRuntimeMode(args.mode)
    const apply = isTruthyFlag(args.apply)
    const connectHost = !isTruthyFlag(args['no-connect'])
    const rawPlatform = typeof args.platform === 'string' ? args.platform.trim().toLowerCase() : ''

    if (isTruthyFlag(args.all) || rawPlatform === 'all') {
      const batch = installDetectedOrAllPlugins({
        all: true,
        mode,
        connectHost,
        offlineDir: args['offline-dir'] ? String(args['offline-dir']) : undefined,
        apply,
      })
      if (isTruthyFlag(args.json)) {
        console.log(JSON.stringify(batch, null, 2))
        return
      }
      console.log(`\nSCALE Plugin Batch Install (${batch.mode}) — targets=${batch.targets.join(', ')}`)
      for (const item of batch.results) console.log(`  - ${item.message}`)
      return
    }

    if (isTruthyFlag(args.detected) || rawPlatform === 'detected' || !rawPlatform) {
      const batch = installDetectedOrAllPlugins({
        all: false,
        mode,
        connectHost,
        offlineDir: args['offline-dir'] ? String(args['offline-dir']) : undefined,
        apply,
      })
      if (isTruthyFlag(args.json)) {
        console.log(JSON.stringify(batch, null, 2))
        return
      }
      console.log(`\nSCALE Plugin Detected Install (${batch.mode}) — targets=${batch.targets.join(', ')}`)
      for (const item of batch.results) console.log(`  - ${item.message}`)
      return
    }

    const platform = normalizePluginPlatform(rawPlatform)
    const result = installPlatformPlugin(platform, {
      targetDir: args.target ? String(args.target) : undefined,
      mode,
      connectHost,
      fromZip: args['from-zip'] ? String(args['from-zip']) : undefined,
      offlineDir: args['offline-dir'] ? String(args['offline-dir']) : undefined,
      apply,
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(`\n${result.message}\n`)
  },
})

export const pluginUpdateCommand = defineCommand({
  meta: {
    name: 'update',
    description: 'Refresh shared kernel pointer and incrementally update drifted/outdated platform plugins',
  },
  args: {
    platform: { type: 'positional', required: false, description: 'Optional platform id (default: all installed plugins)' },
    mode: { type: 'string', description: 'Optional mode override: shared | portable' },
    force: { type: 'boolean', default: false, description: 'Reinstall even when no drift is detected' },
    apply: { type: 'boolean', default: false, description: 'Execute update (dry-run by default)' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const rawPlatform = typeof args.platform === 'string' ? args.platform.trim().toLowerCase() : ''
    const platforms: PluginPlatformId[] | undefined = rawPlatform && rawPlatform !== 'all'
      ? [normalizePluginPlatform(rawPlatform)]
      : undefined
    const mode = args.mode ? parseRuntimeMode(args.mode) : undefined

    const res = updatePlatformPlugins({
      platforms,
      mode,
      force: isTruthyFlag(args.force),
      apply: isTruthyFlag(args.apply),
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(res, null, 2))
      return
    }
    console.log(`\nSCALE Plugin Update (${res.mode}) — kernel=v${res.kernelVersion} (refreshed=${res.kernelRefreshed})`)
    for (const entry of res.entries) {
      console.log(`  - ${entry.platform}: ${entry.action} (${entry.previousVersion ?? '-'} -> ${entry.targetVersion}, drifted=${entry.drifted})`)
    }
    console.log('')
  },
})

export const pluginUninstallCommand = defineCommand({
  meta: {
    name: 'uninstall',
    description: 'Safely uninstall a platform plugin (or all) while preserving user standards and evidence',
  },
  args: {
    platform: {
      type: 'positional',
      required: true,
      description: 'Platform id or `all`',
    },
    target: { type: 'string', description: 'Override plugin directory path' },
    'keep-config': { type: 'boolean', default: false, description: 'Do not strip MCP entries from host config files' },
    'purge-kernel': { type: 'boolean', default: false, description: 'Also remove ~/.scale/kernel/runtime.json' },
    apply: { type: 'boolean', default: false, description: 'Execute removal (dry-run by default)' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const rawPlatform = String(args.platform).trim().toLowerCase()
    const apply = isTruthyFlag(args.apply)
    const keepConfig = isTruthyFlag(args['keep-config'])
    const purgeKernel = isTruthyFlag(args['purge-kernel'])

    if (rawPlatform === 'all') {
      const results = PLATFORM_PLUGIN_SPECS.map((spec, idx) =>
        uninstallPlatformPlugin(spec.id, {
          keepConfig,
          purgeKernel: purgeKernel && idx === PLATFORM_PLUGIN_SPECS.length - 1,
          apply,
        }),
      )
      if (isTruthyFlag(args.json)) {
        console.log(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', results }, null, 2))
        return
      }
      for (const r of results) console.log(`  - ${r.message}`)
      return
    }

    const platform = normalizePluginPlatform(rawPlatform)
    const result = uninstallPlatformPlugin(platform, {
      targetDir: args.target ? String(args.target) : undefined,
      keepConfig,
      purgeKernel,
      apply,
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(result, null, 2))
      return
    }
    console.log(`\n${result.message}`)
    console.log(`  Preserved: ${result.preservedPaths.join(', ')}\n`)
  },
})

export const pluginCommand = defineCommand({
  meta: {
    name: 'plugin',
    description: 'Manage shared-kernel multi-agent plugins (status, install, update, uninstall)',
  },
  subCommands: {
    status: pluginStatusCommand,
    list: pluginListCommand,
    install: pluginInstallCommand,
    update: pluginUpdateCommand,
    uninstall: pluginUninstallCommand,
  },
})
