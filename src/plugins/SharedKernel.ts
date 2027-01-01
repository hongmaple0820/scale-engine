// SCALE Engine — Shared Core Kernel Pointer & Thin-Shell Bridge
// Allows all 10 agent platform plugins to share a single SCALE Engine kernel
// (~/.scale/kernel/runtime.json) while automatically falling back to bundled
// offline binaries when running in air-gapped or standalone environments.

import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { resolveScalePackageRoot } from '../standards/GlobalStandardsManager.js'

export interface SharedKernelEntries {
  cli: string
  mcpStdio: string
  antigravityGate: string
  shieldCore: string
  studioHtml: string
}

export interface SharedKernelRuntimeRecord {
  schemaVersion: 1
  version: string
  packageRoot: string
  nodeExecPath: string
  updatedAt: string
  entries: SharedKernelEntries
}

export interface SharedKernelHealth {
  registered: boolean
  healthy: boolean
  pointerPath: string
  version: string | null
  packageRoot: string | null
  missingEntries: Array<keyof SharedKernelEntries>
  record: SharedKernelRuntimeRecord | null
}

function forwardSlash(p: string): string {
  return p.replace(/\\/g, '/')
}

function readPackageVersion(packageRoot: string, fallback = '0.60.0'): string {
  try {
    const raw = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf-8')) as { version?: unknown }
    if (typeof raw.version === 'string' && raw.version.trim()) return raw.version.trim()
  } catch {
    // ignore missing/invalid package.json
  }
  return fallback
}

export function getSharedKernelPointerPath(homeDir: string = homedir()): string {
  return join(homeDir, '.scale', 'kernel', 'runtime.json')
}

export function buildSharedKernelEntries(packageRoot: string): SharedKernelEntries {
  const root = resolve(packageRoot)
  const distStudio = resolve(root, 'dist', 'plugin-bundle', 'dashboard-app.html')
  const spaStudio = resolve(root, 'dist', 'dashboard', 'spa', 'index.html')
  const studioHtml = existsSync(distStudio) ? distStudio : spaStudio

  const bundledShield = resolve(root, 'dist', 'plugin-bundle', 'scale-shield.mjs')
  const distShield = resolve(root, 'dist', 'shield', 'ProtectedPaths.js')
  const shieldCore = existsSync(distShield) ? distShield : bundledShield

  return {
    cli: forwardSlash(resolve(root, 'dist', 'api', 'cli.js')),
    mcpStdio: forwardSlash(resolve(root, 'dist', 'api', 'mcpStdio.js')),
    antigravityGate: forwardSlash(resolve(root, 'dist', 'hooks', 'antigravity-gate.js')),
    shieldCore: forwardSlash(shieldCore),
    studioHtml: forwardSlash(studioHtml),
  }
}

export function registerSharedKernel(options: {
  homeDir?: string
  packageRoot?: string
  version?: string
  nodeExecPath?: string
} = {}): SharedKernelRuntimeRecord {
  const home = options.homeDir ?? homedir()
  const packageRoot = resolve(options.packageRoot ?? resolveScalePackageRoot())
  const version = options.version?.trim() || readPackageVersion(packageRoot)
  const record: SharedKernelRuntimeRecord = {
    schemaVersion: 1,
    version,
    packageRoot: forwardSlash(packageRoot),
    nodeExecPath: forwardSlash(options.nodeExecPath ?? process.execPath),
    updatedAt: new Date().toISOString(),
    entries: buildSharedKernelEntries(packageRoot),
  }

  const pointerPath = getSharedKernelPointerPath(home)
  mkdirSync(dirname(pointerPath), { recursive: true })
  const tmpPath = `${pointerPath}.${process.pid}.tmp`
  writeFileSync(tmpPath, JSON.stringify(record, null, 2) + '\n', 'utf-8')
  try {
    renameSync(tmpPath, pointerPath)
  } catch {
    writeFileSync(pointerPath, JSON.stringify(record, null, 2) + '\n', 'utf-8')
    if (existsSync(tmpPath)) {
      try { unlinkSync(tmpPath) } catch { /* ignore */ }
    }
  }

  return record
}

export function readSharedKernel(homeDir: string = homedir()): SharedKernelRuntimeRecord | null {
  const pointerPath = getSharedKernelPointerPath(homeDir)
  if (!existsSync(pointerPath)) return null
  try {
    const parsed = JSON.parse(readFileSync(pointerPath, 'utf-8')) as Partial<SharedKernelRuntimeRecord>
    if (
      !parsed ||
      parsed.schemaVersion !== 1 ||
      typeof parsed.version !== 'string' ||
      typeof parsed.packageRoot !== 'string' ||
      !parsed.entries ||
      typeof parsed.entries !== 'object'
    ) {
      return null
    }
    return parsed as SharedKernelRuntimeRecord
  } catch {
    return null
  }
}

export function inspectSharedKernelHealth(homeDir: string = homedir()): SharedKernelHealth {
  const pointerPath = forwardSlash(getSharedKernelPointerPath(homeDir))
  const record = readSharedKernel(homeDir)
  if (!record) {
    return {
      registered: false,
      healthy: false,
      pointerPath,
      version: null,
      packageRoot: null,
      missingEntries: ['cli', 'mcpStdio', 'antigravityGate', 'shieldCore', 'studioHtml'],
      record: null,
    }
  }

  const keys: Array<keyof SharedKernelEntries> = ['cli', 'mcpStdio', 'antigravityGate', 'shieldCore', 'studioHtml']
  const missingEntries = keys.filter(key => {
    const target = record.entries[key]
    return !target || !existsSync(target)
  })

  return {
    registered: true,
    healthy: missingEntries.length === 0,
    pointerPath,
    version: record.version,
    packageRoot: record.packageRoot,
    missingEntries,
    record,
  }
}

export function buildThinKernelBridgeScript(
  entryKey: 'mcpStdio' | 'antigravityGate',
  options: {
    offlineFallbackRelPath: string
    hardcodedFallbackPath?: string
    isGate?: boolean
  },
): string {
  const offlineRel = JSON.stringify(forwardSlash(options.offlineFallbackRelPath))
  const hardcoded = options.hardcodedFallbackPath
    ? JSON.stringify(forwardSlash(options.hardcodedFallbackPath))
    : '""'
  const failOpenBlock = options.isGate
    ? `  const agyPre = process.argv.includes('PreToolUse') && !process.argv.includes('--claude')
  process.stdout.write(agyPre ? '{"decision":"allow"}\\n' : '{}\\n')
  process.exit(0)`
    : `  process.stderr.write('[scale-kernel] Shared SCALE kernel not found. Run \`scale plugin update\` or reinstall package.\\n')
  process.exit(1)`

  return `#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dir = dirname(fileURLToPath(import.meta.url))
const pointerFile = process.env.SCALE_KERNEL_POINTER || join(homedir(), '.scale', 'kernel', 'runtime.json')
const candidates = []

if (existsSync(pointerFile)) {
  try {
    const runtime = JSON.parse(readFileSync(pointerFile, 'utf-8'))
    const entry = runtime && runtime.entries && runtime.entries[${JSON.stringify(entryKey)}]
    if (typeof entry === 'string' && entry.trim()) candidates.push(entry.trim())
  } catch {
    // ignore malformed kernel pointer
  }
}

candidates.push(resolve(__dir, ${offlineRel}))
const hardcoded = ${hardcoded}
if (hardcoded) candidates.push(hardcoded)

const target = candidates.find((item) => item && existsSync(item))
if (!target) {
${failOpenBlock}
}

await import(pathToFileURL(target).href)
`
}

export function buildThinShieldModuleScript(options: {
  offlineFallbackRelPath: string
  hardcodedFallbackPath?: string
}): string {
  const offlineRel = JSON.stringify(forwardSlash(options.offlineFallbackRelPath))
  const hardcoded = options.hardcodedFallbackPath
    ? JSON.stringify(forwardSlash(options.hardcodedFallbackPath))
    : '""'

  return `// SCALE Engine — Thin Shared-Kernel Shield Loader (with automatic offline fallback)
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dir = dirname(fileURLToPath(import.meta.url))

export function resolveScaleShieldPath() {
  const pointerFile = process.env.SCALE_KERNEL_POINTER || join(homedir(), '.scale', 'kernel', 'runtime.json')
  const candidates = []
  if (existsSync(pointerFile)) {
    try {
      const runtime = JSON.parse(readFileSync(pointerFile, 'utf-8'))
      const entry = runtime && runtime.entries && runtime.entries.shieldCore
      if (typeof entry === 'string' && entry.trim()) candidates.push(entry.trim())
    } catch {
      // ignore malformed kernel pointer
    }
  }
  candidates.push(resolve(__dir, ${offlineRel}))
  const hardcoded = ${hardcoded}
  if (hardcoded) candidates.push(hardcoded)
  return candidates.find((item) => item && existsSync(item)) || null
}

export async function loadScaleShield() {
  const target = resolveScaleShieldPath()
  if (!target) return null
  return import(pathToFileURL(target).href)
}
`
}
