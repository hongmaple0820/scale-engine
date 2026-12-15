// SCALE Engine — Unified 10-Platform Plugin Lifecycle Manager
// Provides status inspection (with SHA-256 drift detection), dual-mode install
// (shared-kernel thin shell by default, optional portable offline fallback),
// incremental update, and surgical uninstall that always preserves user data.

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, parse as parsePath, resolve } from 'node:path'
import {
  mergeCodexMcpToml,
  mergeMcpJsonFile,
  mergeOpenCodeMcpConfig,
  scaffoldAntigravityPluginBundle,
  scaffoldClaudePluginBundle,
  scaffoldCodeBuddyPluginBundle,
  scaffoldCodexPluginBundle,
  scaffoldMagpieLibraryPluginBundle,
  scaffoldOpenCodeShieldPlugin,
  scaffoldOrcaPluginBundle,
  scaffoldZCodePluginBundle,
  type PluginBundleScaffoldOptions,
} from '../adapters/AgentPluginManifest.js'
import {
  loadStandardsBundle,
  renderAgentRuleContent,
  renderCustomRulesMarkdown,
  resolveScalePackageRoot,
} from '../standards/GlobalStandardsManager.js'
import { extractZipBuffer } from '../standards/OfflineArchive.js'
import {
  getPlatformPluginSpec,
  isPlatformDetected,
  PLATFORM_PLUGIN_SPECS,
  type PlatformPluginSpec,
  type PluginDistributionKind,
  type PluginPlatformId,
} from './PluginRegistry.js'
import {
  getSharedKernelPointerPath,
  inspectSharedKernelHealth,
  registerSharedKernel,
  type SharedKernelHealth,
} from './SharedKernel.js'

export type PluginRuntimeMode = 'shared' | 'portable'

export interface PluginInstallReceipt {
  schemaVersion: 1
  platform: PluginPlatformId
  version: string
  kernelVersion: string
  mode: PluginRuntimeMode
  installedAt: string
  source: 'scaffold' | 'prebuilt-dir' | 'offline-zip'
  fileHashes: Record<string, string>
}

export interface PlatformPluginStatus {
  id: PluginPlatformId
  displayName: string
  distributionKind: PluginDistributionKind
  npmPackageName?: string
  detected: boolean
  installed: boolean
  drifted: boolean
  driftReasons: string[]
  installedVersion: string | null
  availableVersion: string
  mode: PluginRuntimeMode | null
  installDir: string
  restartRequired: boolean
  connectHint: string
}

export interface PluginFleetStatus {
  checkedAt: string
  availableVersion: string
  kernel: SharedKernelHealth
  platforms: PlatformPluginStatus[]
  summary: {
    total: number
    detected: number
    installed: number
    drifted: number
  }
}

export interface PluginInstallOptions {
  homeDir?: string
  packageRoot?: string
  targetDir?: string
  mode?: PluginRuntimeMode
  connectHost?: boolean
  fromZip?: string
  offlineDir?: string
  apply?: boolean
  skipKernelRegister?: boolean
  scaleDir?: string
}

export interface PluginInstallResult {
  mode: 'dry-run' | 'apply'
  platform: PluginPlatformId
  runtimeMode: PluginRuntimeMode
  installed: boolean
  pluginDir: string
  version: string
  kernelVersion: string
  hostConnected: boolean
  restartRequired: boolean
  source: PluginInstallReceipt['source']
  message: string
}

export interface BatchPluginInstallOptions extends Omit<PluginInstallOptions, 'targetDir'> {
  all?: boolean
  platforms?: PluginPlatformId[]
}

export interface BatchPluginInstallResult {
  mode: 'dry-run' | 'apply'
  targets: PluginPlatformId[]
  kernelVersion: string
  results: PluginInstallResult[]
}

export interface PluginUpdateOptions {
  homeDir?: string
  packageRoot?: string
  platforms?: PluginPlatformId[]
  mode?: PluginRuntimeMode
  force?: boolean
  apply?: boolean
}

export interface PluginUpdateEntry {
  platform: PluginPlatformId
  action: 'updated' | 'up-to-date' | 'planned'
  previousVersion: string | null
  targetVersion: string
  drifted: boolean
}

export interface PluginUpdateResult {
  mode: 'dry-run' | 'apply'
  kernelRefreshed: boolean
  kernelVersion: string
  entries: PluginUpdateEntry[]
  updatedCount: number
}

export interface PluginUninstallOptions {
  homeDir?: string
  targetDir?: string
  keepConfig?: boolean
  purgeKernel?: boolean
  apply?: boolean
}

export interface PluginUninstallResult {
  mode: 'dry-run' | 'apply'
  platform: PluginPlatformId
  pluginDir: string
  wasInstalled: boolean
  removed: boolean
  hostDisconnected: boolean
  kernelPurged: boolean
  userDataPreserved: true
  preservedPaths: string[]
  message: string
}

const RECEIPT_FILENAME = '.scale-plugin-install.json'
const CODEX_MCP_BEGIN = '# SCALE-MCP:BEGIN'
const CODEX_MCP_END = '# SCALE-MCP:END'

function forwardSlash(p: string): string {
  return p.replace(/\\/g, '/')
}

function readPackageVersion(packageRoot: string, fallback = '0.59.0'): string {
  try {
    const raw = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf-8')) as { version?: unknown }
    if (typeof raw.version === 'string' && raw.version.trim()) return raw.version.trim()
  } catch {
    // ignore invalid package.json
  }
  return fallback
}

function safeFileSha256(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    return createHash('sha256').update(readFileSync(filePath)).digest('hex')
  } catch {
    return null
  }
}

function readJsonSafe<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T
  } catch {
    return null
  }
}

function copyDirRecursive(src: string, dest: string): void {
  if (!existsSync(src)) return
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name)
    const d = join(dest, entry.name)
    if (entry.isDirectory()) copyDirRecursive(s, d)
    else copyFileSync(s, d)
  }
}

export function assertSafePluginDir(targetDir: string, homeDir: string): string {
  const resolved = resolve(targetDir)
  const parsed = parsePath(resolved)
  const normResolved = forwardSlash(resolved).toLowerCase()
  const normHome = forwardSlash(resolve(homeDir)).toLowerCase()
  const normScaleRoot = forwardSlash(resolve(homeDir, '.scale')).toLowerCase()

  if (!resolved || resolved === parsed.root || normResolved === normHome || normResolved === normScaleRoot) {
    throw new Error(`Refusing unsafe plugin directory operation on "${resolved}"`)
  }
  return resolved
}

function findOfflineZipForSpec(offlineDir: string, assetPrefix: string): string | undefined {
  if (!existsSync(offlineDir)) return undefined
  const escaped = assetPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`^${escaped}(-v[\\d.a-zA-Z-]+)?\\.zip$`, 'i')
  const matches = readdirSync(offlineDir)
    .filter(name => pattern.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: 'base' }))
  return matches.length > 0 ? join(offlineDir, matches[0]) : undefined
}

function extractZipSafe(zipPath: string): string {
  const buf = readFileSync(zipPath)
  const entries = extractZipBuffer(buf)
  const stageDir = join(tmpdir(), `scale-plugin-zip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
  mkdirSync(stageDir, { recursive: true })
  const prefix = stageDir.endsWith('\\') || stageDir.endsWith('/') ? stageDir : `${stageDir}/`

  try {
    for (const entry of entries) {
      const dest = resolve(stageDir, entry.name)
      if (!forwardSlash(dest).startsWith(forwardSlash(prefix))) {
        throw new Error(`Unsafe archive entry escaping staging directory: ${entry.name}`)
      }
      mkdirSync(dirname(dest), { recursive: true })
      writeFileSync(dest, entry.data)
    }
    return stageDir
  } catch (err) {
    rmSync(stageDir, { recursive: true, force: true })
    throw err
  }
}

function scaffoldPlatformToDir(
  spec: PlatformPluginSpec,
  destDir: string,
  options: {
    packageRoot: string
    version: string
    runtimeMode: PluginRuntimeMode
    scaleDir: string
  },
): void {
  const skillsDir = join(options.packageRoot, 'standards', 'skills')
  const scaffoldOpts: PluginBundleScaffoldOptions = {
    packageRoot: options.packageRoot,
    version: options.version,
    scaleDir: options.scaleDir,
    skillsSourceDir: existsSync(skillsDir) ? skillsDir : undefined,
    portable: true,
    runtimeMode: options.runtimeMode,
  }

  mkdirSync(destDir, { recursive: true })

  switch (spec.id) {
    case 'antigravity': {
      let ruleContent: string | undefined
      let localRuleContent: string | undefined
      let modules: Array<{ fileName: string; content: string }> | undefined
      if (existsSync(join(options.packageRoot, 'standards', 'constitution.md'))) {
        const bundle = loadStandardsBundle({ packageRoot: options.packageRoot })
        ruleContent = renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: true })
        localRuleContent = renderCustomRulesMarkdown(bundle, true)
        modules = bundle.modules.map(m => ({ fileName: m.fileName, content: m.content }))
      }
      scaffoldAntigravityPluginBundle(destDir, {
        ...scaffoldOpts,
        ruleContent,
        localRuleContent,
        modules,
      })
      break
    }
    case 'zcode':
      scaffoldZCodePluginBundle(destDir, scaffoldOpts)
      break
    case 'orca':
      scaffoldOrcaPluginBundle(destDir, scaffoldOpts)
      break
    case 'claude-code':
      scaffoldClaudePluginBundle(destDir, { ...scaffoldOpts, includeMarketplace: true })
      break
    case 'codex':
      scaffoldCodexPluginBundle(destDir, scaffoldOpts)
      break
    case 'codebuddy':
    case 'workbuddy':
      scaffoldCodeBuddyPluginBundle(destDir, scaffoldOpts)
      break
    case 'magpie':
      scaffoldMagpieLibraryPluginBundle(destDir, { ...scaffoldOpts, includeMarketplace: true })
      break
    case 'opencode': {
      scaffoldOpenCodeShieldPlugin(destDir, options.packageRoot)
      writeFileSync(
        join(destDir, 'package.json'),
        JSON.stringify({
          name: '@hongmaple0820/opencode-scale',
          version: options.version,
          type: 'module',
          main: './scale-shield.mjs',
          exports: { '.': './scale-shield.mjs', './package.json': './package.json' },
        }, null, 2) + '\n',
        'utf-8',
      )
      writeFileSync(
        join(destDir, 'index.mjs'),
        "export * from './scale-shield.mjs'\nexport { default } from './scale-shield.mjs'\n",
        'utf-8',
      )
      break
    }
    case 'dsh': {
      const localDshDir = join(options.packageRoot, 'packages', 'dsh-scale')
      if (existsSync(localDshDir)) {
        for (const item of ['package.json', 'cordis.patch.yml', 'README.md']) {
          const src = join(localDshDir, item)
          if (existsSync(src)) copyFileSync(src, join(destDir, item))
        }
        if (existsSync(join(localDshDir, 'lib'))) {
          copyDirRecursive(join(localDshDir, 'lib'), join(destDir, 'lib'))
        }
      }
      if (!existsSync(join(destDir, 'package.json'))) {
        writeFileSync(
          join(destDir, 'package.json'),
          JSON.stringify({
            name: '@hongmaple0820/dsh-scale',
            version: options.version,
            type: 'module',
            main: './lib/index.js',
          }, null, 2) + '\n',
          'utf-8',
        )
      }
      if (!existsSync(join(destDir, 'cordis.patch.yml'))) {
        writeFileSync(join(destDir, 'cordis.patch.yml'), "- insert:\n    - id: scale\n      name: '@hongmaple0820/dsh-scale'\n", 'utf-8')
      }
      break
    }
  }
}

function connectHostConfiguration(
  spec: PlatformPluginSpec,
  homeDir: string,
  packageRoot: string,
  pluginDir: string,
  scaleDir: string,
): boolean {
  const mcpEntry = join(pluginDir, 'bin', 'scale-mcp.mjs')
  try {
    if (spec.id === 'codex') {
      const codexDir = join(homeDir, '.codex')
      mkdirSync(codexDir, { recursive: true })
      const tomlPath = join(codexDir, 'config.toml')
      const existing = existsSync(tomlPath) ? readFileSync(tomlPath, 'utf-8') : ''
      const next = mergeCodexMcpToml(existing, packageRoot, scaleDir, mcpEntry)
      writeFileSync(tomlPath, next, 'utf-8')
      return true
    }
    if (spec.id === 'opencode') {
      const openCodeDir = join(homeDir, '.config', 'opencode')
      const res = mergeOpenCodeMcpConfig(openCodeDir, packageRoot, scaleDir, mcpEntry)
      return res.updated
    }
    if (spec.id === 'claude-code' || spec.id === 'codebuddy' || spec.id === 'workbuddy' || spec.id === 'zcode') {
      const baseDir = join(homeDir, `.${spec.id === 'claude-code' ? 'claude' : spec.id}`)
      const mcpJsonPath = join(baseDir, '.mcp.json')
      return mergeMcpJsonFile(mcpJsonPath, packageRoot, scaleDir, mcpEntry)
    }
    return true
  } catch {
    return false
  }
}

function stripMarkedCodexBlock(tomlPath: string): boolean {
  if (!existsSync(tomlPath)) return false
  const raw = readFileSync(tomlPath, 'utf-8')
  const begin = raw.indexOf(CODEX_MCP_BEGIN)
  const end = raw.indexOf(CODEX_MCP_END)
  if (begin < 0 || end <= begin) return false
  const before = raw.slice(0, begin).trimEnd()
  const after = raw.slice(end + CODEX_MCP_END.length).trimStart()
  const merged = [before, after].filter(Boolean).join('\n\n')
  writeFileSync(tomlPath, merged ? `${merged}\n` : '', 'utf-8')
  return true
}

function stripScaleMcpFromJson(filePath: string, key: 'mcpServers' | 'mcp'): boolean {
  if (!existsSync(filePath)) return false
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    const container = parsed[key]
    if (!container || typeof container !== 'object' || Array.isArray(container)) return false
    const record = { ...(container as Record<string, unknown>) }
    if (!('scale' in record)) return false
    delete record.scale
    writeFileSync(filePath, JSON.stringify({ ...parsed, [key]: record }, null, 2), 'utf-8')
    return true
  } catch {
    return false
  }
}

function disconnectHostConfiguration(spec: PlatformPluginSpec, homeDir: string): boolean {
  if (spec.id === 'codex') {
    return stripMarkedCodexBlock(join(homeDir, '.codex', 'config.toml'))
  }
  if (spec.id === 'opencode') {
    const openCodeDir = join(homeDir, '.config', 'opencode')
    const jsonc = stripScaleMcpFromJson(join(openCodeDir, 'opencode.jsonc'), 'mcp')
    const json = stripScaleMcpFromJson(join(openCodeDir, 'opencode.json'), 'mcp')
    return jsonc || json
  }
  if (spec.id === 'claude-code' || spec.id === 'codebuddy' || spec.id === 'workbuddy' || spec.id === 'zcode') {
    const baseDir = join(homeDir, `.${spec.id === 'claude-code' ? 'claude' : spec.id}`)
    return stripScaleMcpFromJson(join(baseDir, '.mcp.json'), 'mcpServers')
  }
  return false
}

function computeFileHashes(pluginDir: string, files: string[]): Record<string, string> {
  const hashes: Record<string, string> = {}
  for (const rel of files) {
    const hash = safeFileSha256(join(pluginDir, rel))
    if (hash) hashes[rel] = hash
  }
  return hashes
}

export function inspectAllPlatformPlugins(options: {
  homeDir?: string
  packageRoot?: string
} = {}): PluginFleetStatus {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = resolve(options.packageRoot ?? resolveScalePackageRoot())
  const availableVersion = readPackageVersion(packageRoot)
  const kernel = inspectSharedKernelHealth(homeDir)

  const platforms: PlatformPluginStatus[] = PLATFORM_PLUGIN_SPECS.map(spec => {
    const installDir = spec.defaultInstallDir(homeDir)
    const manifestPath = join(installDir, spec.manifestRelPath)
    const receiptPath = join(installDir, RECEIPT_FILENAME)
    const installed = existsSync(manifestPath) || existsSync(receiptPath)
    const receipt = readJsonSafe<PluginInstallReceipt>(receiptPath)
    const manifest = readJsonSafe<{ version?: string }>(manifestPath)
    const installedVersion = installed ? (receipt?.version ?? manifest?.version ?? null) : null
    const mode = installed ? (receipt?.mode ?? null) : null

    const driftReasons: string[] = []
    if (installed) {
      if (installedVersion && installedVersion !== availableVersion) {
        driftReasons.push(`version-mismatch:${installedVersion}->${availableVersion}`)
      }
      if (receipt) {
        for (const [rel, expectedHash] of Object.entries(receipt.fileHashes ?? {})) {
          const actual = safeFileSha256(join(installDir, rel))
          if (!actual) {
            driftReasons.push(`missing-file:${rel}`)
          } else if (actual !== expectedHash) {
            driftReasons.push(`modified-file:${rel}`)
          }
        }
        if (receipt.mode === 'shared' && kernel.version && receipt.kernelVersion !== kernel.version) {
          driftReasons.push(`kernel-upgraded:${receipt.kernelVersion}->${kernel.version}`)
        }
      }
    }

    return {
      id: spec.id,
      displayName: spec.displayName,
      distributionKind: spec.distributionKind,
      ...(spec.npmPackageName ? { npmPackageName: spec.npmPackageName } : {}),
      detected: isPlatformDetected(spec, homeDir),
      installed,
      drifted: driftReasons.length > 0,
      driftReasons,
      installedVersion,
      availableVersion,
      mode,
      installDir: forwardSlash(installDir),
      restartRequired: spec.restartRequired,
      connectHint: spec.connectHint,
    }
  })

  return {
    checkedAt: new Date().toISOString(),
    availableVersion,
    kernel,
    platforms,
    summary: {
      total: platforms.length,
      detected: platforms.filter(p => p.detected).length,
      installed: platforms.filter(p => p.installed).length,
      drifted: platforms.filter(p => p.drifted).length,
    },
  }
}

export function installPlatformPlugin(
  platform: PluginPlatformId,
  options: PluginInstallOptions = {},
): PluginInstallResult {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = resolve(options.packageRoot ?? resolveScalePackageRoot())
  const spec = getPlatformPluginSpec(platform)
  const runtimeMode: PluginRuntimeMode = options.mode ?? 'shared'
  const version = readPackageVersion(packageRoot)
  const scaleDir = options.scaleDir ?? '.scale'
  const destDir = assertSafePluginDir(
    options.targetDir ? resolve(options.targetDir) : spec.defaultInstallDir(homeDir),
    homeDir,
  )

  let source: PluginInstallReceipt['source'] = 'scaffold'
  let zipPath: string | undefined
  if (options.fromZip) {
    zipPath = resolve(options.fromZip)
    if (!existsSync(zipPath)) {
      throw new Error(`Offline plugin ZIP not found: ${zipPath}`)
    }
    source = 'offline-zip'
  } else if (options.offlineDir) {
    const matched = findOfflineZipForSpec(resolve(options.offlineDir), spec.assetPrefix)
    if (!matched) {
      throw new Error(`No offline ZIP matching "${spec.assetPrefix}*.zip" in ${options.offlineDir}`)
    }
    zipPath = matched
    source = 'offline-zip'
  } else if (existsSync(join(packageRoot, 'dist', 'platform-plugins', spec.bundleDirName, spec.manifestRelPath))) {
    source = 'prebuilt-dir'
  }

  if (!options.apply) {
    return {
      mode: 'dry-run',
      platform,
      runtimeMode,
      installed: false,
      pluginDir: forwardSlash(destDir),
      version,
      kernelVersion: version,
      hostConnected: false,
      restartRequired: spec.restartRequired,
      source,
      message: `Dry-run: would install ${spec.displayName} plugin (${runtimeMode}, source=${source}) to ${forwardSlash(destDir)}. Pass --apply to execute.`,
    }
  }

  const kernelRecord = options.skipKernelRegister
    ? { version }
    : registerSharedKernel({ homeDir, packageRoot, version })

  let tempExtractDir: string | undefined
  try {
    if (zipPath) {
      tempExtractDir = extractZipSafe(zipPath)
      mkdirSync(destDir, { recursive: true })
      copyDirRecursive(tempExtractDir, destDir)
    } else if (source === 'prebuilt-dir' && runtimeMode === 'shared') {
      const prebuiltDir = join(packageRoot, 'dist', 'platform-plugins', spec.bundleDirName)
      mkdirSync(destDir, { recursive: true })
      copyDirRecursive(prebuiltDir, destDir)
    } else {
      scaffoldPlatformToDir(spec, destDir, {
        packageRoot,
        version,
        runtimeMode,
        scaleDir,
      })
    }
  } finally {
    if (tempExtractDir && existsSync(tempExtractDir)) {
      rmSync(tempExtractDir, { recursive: true, force: true })
    }
  }

  const hostConnected = options.connectHost === false
    ? false
    : connectHostConfiguration(spec, homeDir, packageRoot, destDir, scaleDir)

  const receipt: PluginInstallReceipt = {
    schemaVersion: 1,
    platform,
    version,
    kernelVersion: kernelRecord.version,
    mode: runtimeMode,
    installedAt: new Date().toISOString(),
    source,
    fileHashes: computeFileHashes(destDir, spec.driftCheckFiles),
  }
  writeFileSync(join(destDir, RECEIPT_FILENAME), JSON.stringify(receipt, null, 2) + '\n', 'utf-8')

  return {
    mode: 'apply',
    platform,
    runtimeMode,
    installed: true,
    pluginDir: forwardSlash(destDir),
    version,
    kernelVersion: kernelRecord.version,
    hostConnected,
    restartRequired: spec.restartRequired,
    source,
    message: `${spec.displayName} plugin v${version} (${runtimeMode}) installed at ${forwardSlash(destDir)}.`,
  }
}

export function installDetectedOrAllPlugins(
  options: BatchPluginInstallOptions = {},
): BatchPluginInstallResult {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = resolve(options.packageRoot ?? resolveScalePackageRoot())
  const version = readPackageVersion(packageRoot)

  let targets: PluginPlatformId[]
  if (options.platforms?.length) {
    targets = [...new Set(options.platforms)]
  } else if (options.all) {
    targets = PLATFORM_PLUGIN_SPECS.map(s => s.id)
  } else {
    const detected = PLATFORM_PLUGIN_SPECS.filter(s => isPlatformDetected(s, homeDir)).map(s => s.id)
    targets = detected.length > 0 ? detected : ['antigravity']
  }

  if (options.apply && !options.skipKernelRegister) {
    registerSharedKernel({ homeDir, packageRoot, version })
  }

  const results = targets.map(platform =>
    installPlatformPlugin(platform, {
      ...options,
      homeDir,
      packageRoot,
      skipKernelRegister: true,
    }),
  )

  return {
    mode: options.apply ? 'apply' : 'dry-run',
    targets,
    kernelVersion: version,
    results,
  }
}

export function updatePlatformPlugins(options: PluginUpdateOptions = {}): PluginUpdateResult {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = resolve(options.packageRoot ?? resolveScalePackageRoot())
  const fleet = inspectAllPlatformPlugins({ homeDir, packageRoot })
  const apply = options.apply === true

  let kernelRefreshed = false
  let kernelVersion = fleet.availableVersion
  if (apply) {
    const kernel = registerSharedKernel({ homeDir, packageRoot, version: fleet.availableVersion })
    kernelRefreshed = true
    kernelVersion = kernel.version
  }

  const targetFilter = options.platforms?.length ? new Set(options.platforms) : null
  const installedPlatforms = fleet.platforms.filter(p => p.installed && (!targetFilter || targetFilter.has(p.id)))
  const entries: PluginUpdateEntry[] = []
  let updatedCount = 0

  for (const status of installedPlatforms) {
    const needsUpdate = options.force === true || status.drifted || status.installedVersion !== fleet.availableVersion
    if (!needsUpdate) {
      entries.push({
        platform: status.id,
        action: 'up-to-date',
        previousVersion: status.installedVersion,
        targetVersion: fleet.availableVersion,
        drifted: false,
      })
      continue
    }

    if (!apply) {
      entries.push({
        platform: status.id,
        action: 'planned',
        previousVersion: status.installedVersion,
        targetVersion: fleet.availableVersion,
        drifted: status.drifted,
      })
      continue
    }

    installPlatformPlugin(status.id, {
      homeDir,
      packageRoot,
      mode: options.mode ?? status.mode ?? 'shared',
      apply: true,
      skipKernelRegister: true,
    })
    updatedCount += 1
    entries.push({
      platform: status.id,
      action: 'updated',
      previousVersion: status.installedVersion,
      targetVersion: fleet.availableVersion,
      drifted: status.drifted,
    })
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    kernelRefreshed,
    kernelVersion,
    entries,
    updatedCount,
  }
}

export function uninstallPlatformPlugin(
  platform: PluginPlatformId,
  options: PluginUninstallOptions = {},
): PluginUninstallResult {
  const homeDir = options.homeDir ?? homedir()
  const spec = getPlatformPluginSpec(platform)
  const destDir = assertSafePluginDir(
    options.targetDir ? resolve(options.targetDir) : spec.defaultInstallDir(homeDir),
    homeDir,
  )
  const wasInstalled = existsSync(destDir)
  const customStandardsDir = join(homeDir, '.scale', 'custom-standards')
  const preservedPaths = [customStandardsDir, '.scale/evidence', '.scale/specs']
    .map(p => forwardSlash(p))

  if (!options.apply) {
    return {
      mode: 'dry-run',
      platform,
      pluginDir: forwardSlash(destDir),
      wasInstalled,
      removed: false,
      hostDisconnected: false,
      kernelPurged: false,
      userDataPreserved: true,
      preservedPaths,
      message: wasInstalled
        ? `Dry-run: would remove ${spec.displayName} plugin at ${forwardSlash(destDir)} (user standards & evidence preserved). Pass --apply to execute.`
        : `Dry-run: ${spec.displayName} plugin is not installed at ${forwardSlash(destDir)}.`,
    }
  }

  let removed = false
  if (wasInstalled) {
    rmSync(destDir, { recursive: true, force: true })
    removed = true
  }

  const hostDisconnected = options.keepConfig === true
    ? false
    : disconnectHostConfiguration(spec, homeDir)

  let kernelPurged = false
  if (options.purgeKernel) {
    const kernelDir = join(homeDir, '.scale', 'kernel')
    if (existsSync(kernelDir)) {
      rmSync(kernelDir, { recursive: true, force: true })
      kernelPurged = true
    } else if (existsSync(getSharedKernelPointerPath(homeDir))) {
      rmSync(getSharedKernelPointerPath(homeDir), { force: true })
      kernelPurged = true
    }
  }

  return {
    mode: 'apply',
    platform,
    pluginDir: forwardSlash(destDir),
    wasInstalled,
    removed,
    hostDisconnected,
    kernelPurged,
    userDataPreserved: true,
    preservedPaths,
    message: wasInstalled
      ? `Uninstalled ${spec.displayName} plugin from ${forwardSlash(destDir)}; user standards and evidence preserved.`
      : `${spec.displayName} plugin was not installed; host config check completed.`,
  }
}
