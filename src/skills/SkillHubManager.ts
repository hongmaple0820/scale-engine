// SCALE Engine — Unified Multi-Agent Skills Hub Manager
// Discovers, inspects, edits, toggles, syncs, and safely uninstalls SKILL.md
// packages across project, universal (~/.agents/skills), agent, and plugin roots.

import { createHash, randomUUID } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { lstat, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import yaml from 'js-yaml'
import { GLOBAL_AGENT_REGISTRY } from '../adapters/GlobalAgentRegistry.js'
import { parseSkillFrontmatter } from './SkillFrontmatter.js'
import type {
  SkillDedupeActionItem,
  SkillDedupeResult,
  SkillHubDuplicateGroup,
  SkillRootInventory,
  SkillRootScope,
  SkillSaveResult,
  SkillSyncResult,
  SkillTrashItem,
  SkillTrashRestoreResult,
  SkillUninstallPreviewResult,
  UnifiedInstalledSkill,
} from '../shared/skillHubTypes.js'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.trash', '.disabled', '__pycache__'])
const EDITABLE_PLUGIN_CONTAINERS = new Set(['maple-skills', 'scale-engine'])
const CACHE_TTL_MS = 60_000
const DISK_INDEX_TTL_MS = 24 * 60 * 60 * 1000
const DEFAULT_MAX_SKILLS_PER_ROOT = 150

interface SkillFileStatCacheEntry {
  mtimeMs: number
  size: number
  meta: ReturnType<typeof parseLenientSkillMeta>
  sha256: string
  lineCount: number
  isSymlink?: boolean
  hasScripts?: boolean
  hasReferences?: boolean
}

interface SkillHubDiskIndexEntry {
  savedAt: number
  result: UnifiedSkillsScanResult
}

interface SkillHubDiskIndexFile {
  version: 1
  entries: Record<string, SkillHubDiskIndexEntry>
}

export interface SkillHubReconcileSummary {
  changed: boolean
  totalSkills: number
  durationMs: number
  reReadCount: number
}

const skillFileMetaCache = new Map<string, SkillFileStatCacheEntry>()
const activeReconciles = new Map<string, Promise<SkillHubReconcileSummary>>()
const reconcileListeners = new Set<(summary: SkillHubReconcileSummary) => void>()
let diskIndexInvalidatedAt = 0
let lastScanSource: 'memory-cache' | 'disk-cache' | 'live-scan' = 'live-scan'

export function registerSkillHubReconcileListener(listener: (summary: SkillHubReconcileSummary) => void): () => void {
  reconcileListeners.add(listener)
  return () => { reconcileListeners.delete(listener) }
}

export function getLastSkillHubScanSource(): 'memory-cache' | 'disk-cache' | 'live-scan' {
  return lastScanSource
}

function buildScanCacheKey(home: string, projectDir?: string | null, scaleDir?: string): string {
  const projectKey = projectDir?.trim() ? resolve(projectDir) : ''
  const scaleRaw = scaleDir?.trim() || '.scale'
  const normalizedScale = projectKey
    ? normalizeForCompare(resolve(projectKey, scaleRaw))
    : scaleRaw.toLowerCase()
  return `${normalizeForCompare(home)}|${projectKey ? normalizeForCompare(projectKey) : ''}|${normalizedScale}`
}

function buildGlobalScanCacheKey(home: string): string {
  return `__global__|${normalizeForCompare(home)}`
}

function diskIndexPathForHome(home: string): string {
  return join(home, '.scale', 'cache', 'skill-hub-index.v1.json')
}

function hydrateSkillMetaFromResult(result: UnifiedSkillsScanResult): void {
  for (const s of result.skills) {
    const parsedMtime = Date.parse(s.updatedAt)
    if (!Number.isFinite(parsedMtime)) continue
    skillFileMetaCache.set(s.skillMdPath, {
      mtimeMs: parsedMtime,
      size: s.sizeBytes,
      meta: {
        name: s.name,
        description: s.description,
        domain: s.domain,
        tags: s.tags,
        version: s.version,
        author: s.author,
        license: s.license,
        frontmatterValid: s.frontmatterValid,
      },
      sha256: s.sha256,
      lineCount: s.lineCount,
      isSymlink: s.isSymlink,
      hasScripts: s.hasScripts,
      hasReferences: s.hasReferences,
    })
  }
}

function readDiskIndexEntry(home: string, cacheKey: string): SkillHubDiskIndexEntry | null {
  const indexPath = diskIndexPathForHome(home)
  if (!existsSync(indexPath)) return null
  try {
    const raw = JSON.parse(readFileSync(indexPath, 'utf-8')) as Partial<SkillHubDiskIndexFile>
    if (raw.version !== 1 || !raw.entries || typeof raw.entries !== 'object') return null
    const entry = raw.entries[cacheKey]
    if (!entry || !entry.result || !Array.isArray(entry.result.skills)) return null
    if (entry.savedAt <= diskIndexInvalidatedAt) return null
    if (Date.now() - entry.savedAt > DISK_INDEX_TTL_MS) return null
    return entry
  } catch {
    return null
  }
}

function writeDiskIndexEntry(home: string, cacheKey: string, result: UnifiedSkillsScanResult): void {
  const indexPath = diskIndexPathForHome(home)
  try {
    let existing: SkillHubDiskIndexFile = { version: 1, entries: {} }
    if (existsSync(indexPath)) {
      try {
        const parsed = JSON.parse(readFileSync(indexPath, 'utf-8')) as Partial<SkillHubDiskIndexFile>
        if (parsed.version === 1 && parsed.entries && typeof parsed.entries === 'object') {
          existing = { version: 1, entries: { ...parsed.entries } }
        }
      } catch {
        // overwrite corrupted cache file cleanly
      }
    }
    const nonGlobalKeys = Object.keys(existing.entries).filter(k => !k.startsWith('__global__|'))
    if (!cacheKey.startsWith('__global__|') && nonGlobalKeys.length >= 6 && !existing.entries[cacheKey]) {
      const oldest = nonGlobalKeys.sort((a, b) => (existing.entries[a]?.savedAt ?? 0) - (existing.entries[b]?.savedAt ?? 0))[0]
      if (oldest) delete existing.entries[oldest]
    }
    existing.entries[cacheKey] = {
      savedAt: Math.max(Date.now(), diskIndexInvalidatedAt + 1),
      result,
    }
    mkdirSync(dirname(indexPath), { recursive: true })
    const tmpPath = `${indexPath}.${randomUUID().slice(0, 8)}.tmp`
    writeFileSync(tmpPath, JSON.stringify(existing), 'utf-8')
    renameSync(tmpPath, indexPath)
  } catch {
    // non-fatal: disk cache is best-effort
  }
}

function fingerprintScanResult(result: UnifiedSkillsScanResult): string {
  const h = createHash('sha256')
  h.update(`${result.totalSkills}|${result.enabledCount}|${result.disabledCount}|${result.duplicateCount}|${result.conflictCount}|`)
  for (const s of result.skills) {
    h.update(`${s.id}:${s.sha256}:${s.enabled ? 1 : 0};`)
  }
  return h.digest('hex')
}

function isSameStat(cached: SkillFileStatCacheEntry, mtimeMs: number, size: number): boolean {
  return cached.size === size && Math.abs(cached.mtimeMs - mtimeMs) < 2
}

export interface CollectSkillHubRootsOptions {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  maxSkillsPerRoot?: number
}

export interface ScanUnifiedSkillsOptions extends CollectSkillHubRootsOptions {
  forceRefresh?: boolean
}

export interface UnifiedSkillsScanResult {
  generatedAt: string
  totalSkills: number
  uniqueSlugs: number
  enabledCount: number
  disabledCount: number
  overloadedRootCount: number
  duplicateCount: number
  conflictCount: number
  roots: SkillRootInventory[]
  skills: UnifiedInstalledSkill[]
  duplicates: SkillHubDuplicateGroup[]
}

interface CacheEntry {
  expiresAt: number
  result: UnifiedSkillsScanResult
}

interface GlobalSkillsCacheEntry {
  expiresAt: number
  roots: SkillRootInventory[]
  skills: UnifiedInstalledSkill[]
}

const scanCache = new Map<string, CacheEntry>()
const globalScanCache = new Map<string, GlobalSkillsCacheEntry>()

export function invalidateSkillHubCache(): void {
  diskIndexInvalidatedAt = Date.now()
  scanCache.clear()
  globalScanCache.clear()
}

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

function normalizeForCompare(pathValue: string): string {
  const abs = resolve(pathValue)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function isPathInsideRoot(targetPath: string, rootDir: string): boolean {
  const absTarget = normalizeForCompare(targetPath)
  const absRoot = normalizeForCompare(rootDir)
  const prefix = absRoot.endsWith(sep) ? absRoot : `${absRoot}${sep}`
  return absTarget === absRoot || absTarget.startsWith(prefix)
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf-8').digest('hex')
}

function isDirectoryEntry(fullPath: string): boolean {
  try {
    return statSync(fullPath).isDirectory()
  } catch {
    return false
  }
}

function isSymbolicLinkEntry(fullPath: string): boolean {
  try {
    return lstatSync(fullPath).isSymbolicLink()
  } catch {
    return false
  }
}

function countFilesRecursive(dirPath: string): number {
  if (!existsSync(dirPath)) return 0
  let count = 0
  const stack = [dirPath]
  while (stack.length > 0) {
    const current = stack.pop()!
    let entries
    try {
      entries = readdirSync(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === '__pycache__') continue
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else count += 1
    }
  }
  return count
}

function copyDirSafe(sourceDir: string, targetDir: string): void {
  mkdirSync(targetDir, { recursive: true })
  const entries = readdirSync(sourceDir, { withFileTypes: true })
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name) || /\.local\.[^./\\]+$/i.test(entry.name)) {
      continue
    }
    const src = join(sourceDir, entry.name)
    const dst = join(targetDir, entry.name)
    if (entry.isDirectory() || isDirectoryEntry(src)) {
      copyDirSafe(src, dst)
    } else if (entry.isFile()) {
      copyFileSync(src, dst)
    }
  }
}

function atomicWriteFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, content, 'utf-8')
  renameSync(tmpPath, filePath)
}

function isValidSlug(slug: string): boolean {
  return Boolean(slug) && !slug.includes('..') && !slug.includes('/') && !slug.includes('\\') && !IGNORED_DIRS.has(slug)
}

interface RawRootCandidate {
  id: string
  label: string
  platformId: string
  scope: SkillRootScope
  rootDir: string
  writable: boolean
}

export function collectSkillHubRoots(options: CollectSkillHubRootsOptions = {}): SkillRootInventory[] {
  const home = resolveHome(options.homeDir)
  const scaleDirName = options.scaleDir?.trim() || '.scale'
  const maxSkills = options.maxSkillsPerRoot ?? DEFAULT_MAX_SKILLS_PER_ROOT
  const candidates: RawRootCandidate[] = []

  if (options.projectDir && options.projectDir.trim()) {
    const projectRoot = resolve(options.projectDir, scaleDirName, 'skills')
    candidates.push({
      id: 'project',
      label: 'Project (.scale/skills)',
      platformId: 'project',
      scope: 'project',
      rootDir: projectRoot,
      writable: true,
    })
  }

  candidates.push({
    id: 'universal',
    label: 'Universal (.agents)',
    platformId: 'universal',
    scope: 'universal',
    rootDir: join(home, '.agents', 'skills'),
    writable: true,
  })

  candidates.push({
    id: 'antigravity-user',
    label: 'Antigravity (.gemini/config/skills)',
    platformId: 'antigravity',
    scope: 'agent',
    rootDir: join(home, '.gemini', 'config', 'skills'),
    writable: true,
  })

  for (const spec of GLOBAL_AGENT_REGISTRY) {
    if (!spec.globalSkillsDir) continue
    const rootDir = join(home, spec.globalSkillsDir)
    const isPluginScope = spec.globalSkillsDir.includes('/plugins/')
    candidates.push({
      id: spec.id,
      label: spec.displayName,
      platformId: spec.id,
      scope: isPluginScope ? 'plugin' : 'agent',
      rootDir,
      writable: !isPluginScope,
    })
  }

  const pluginsContainer = join(home, '.gemini', 'config', 'plugins')
  if (existsSync(pluginsContainer)) {
    try {
      for (const entry of readdirSync(pluginsContainer, { withFileTypes: true })) {
        const pluginDir = join(pluginsContainer, entry.name)
        if (!entry.isDirectory() && !isDirectoryEntry(pluginDir)) continue
        const pluginSkillsDir = join(pluginDir, 'skills')
        if (!existsSync(pluginSkillsDir) || !isDirectoryEntry(pluginSkillsDir)) continue
        const writable = EDITABLE_PLUGIN_CONTAINERS.has(entry.name.toLowerCase())
        candidates.push({
          id: `plugin-${entry.name}`,
          label: `Plugin: ${entry.name}`,
          platformId: `plugin:${entry.name}`,
          scope: 'plugin',
          rootDir: pluginSkillsDir,
          writable,
        })
      }
    } catch {
      // ignore unreadable plugin dir
    }
  }

  const seen = new Set<string>()
  const result: SkillRootInventory[] = []
  for (const candidate of candidates) {
    const key = normalizeForCompare(candidate.rootDir)
    if (seen.has(key)) continue
    seen.add(key)
    const exists = existsSync(candidate.rootDir) && isDirectoryEntry(candidate.rootDir)
    const skillCount = exists ? countSkillDirsInRoot(candidate.rootDir) : 0
    result.push({
      ...candidate,
      exists,
      skillCount,
      overloaded: skillCount > maxSkills,
    })
  }

  return result
}

function countSkillDirsInRoot(rootDir: string): number {
  let count = 0
  try {
    for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue
      const dir = join(rootDir, entry.name)
      if ((entry.isDirectory() || isDirectoryEntry(dir)) && existsSync(join(dir, 'SKILL.md'))) {
        count += 1
      }
    }
  } catch {
    return 0
  }
  return count
}

interface ParsedMeta {
  name: string
  description: string
  domain?: string
  tags: string[]
  version?: string
  author?: string
  license?: string
  frontmatterValid: boolean
}

function extractFirstMarkdownSummary(body: string): string {
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#') || line.startsWith('```') || line.startsWith('---')) continue
    const cleaned = line.replace(/^[-*]\s+/, '').trim()
    if (cleaned.length >= 6) return cleaned.slice(0, 240)
  }
  return ''
}

function parseLenientSkillMeta(rawContent: string, fallbackSlug: string): ParsedMeta {
  const strict = parseSkillFrontmatter(rawContent)
  const fallbackMeta: ParsedMeta = {
    name: fallbackSlug,
    description: '',
    tags: [],
    frontmatterValid: strict.frontmatter !== null,
  }

  const trimmed = rawContent.trim()
  if (trimmed.startsWith('---')) {
    const afterFirst = trimmed.slice(3)
    const endIndex = afterFirst.indexOf('\n---')
    if (endIndex !== -1) {
      const yamlText = afterFirst.slice(0, endIndex).trim()
      const body = afterFirst.slice(endIndex + 4).trim()
      try {
        const parsed = yaml.load(yamlText)
        if (parsed && typeof parsed === 'object') {
          const obj = parsed as Record<string, unknown>
          const metaObj = obj.metadata && typeof obj.metadata === 'object'
            ? (obj.metadata as Record<string, unknown>)
            : undefined
          const tagsRaw = Array.isArray(obj.tags)
            ? obj.tags
            : Array.isArray(obj.triggers)
              ? obj.triggers
              : []
          const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : fallbackSlug
          const description = typeof obj.description === 'string' && obj.description.trim()
            ? obj.description.trim().slice(0, 500)
            : extractFirstMarkdownSummary(body)
          const domain = typeof obj.domain === 'string' && obj.domain.trim() ? obj.domain.trim() : undefined
          const version = typeof obj.version === 'string'
            ? obj.version.trim()
            : typeof metaObj?.version === 'string'
              ? metaObj.version.trim()
              : undefined
          const author = typeof obj.author === 'string'
            ? obj.author.trim()
            : typeof metaObj?.author === 'string'
              ? metaObj.author.trim()
              : undefined
          const license = typeof obj.license === 'string' && obj.license.trim() ? obj.license.trim() : undefined
          return {
            name,
            description,
            domain,
            tags: tagsRaw.map(String).map(s => s.trim()).filter(Boolean).slice(0, 16),
            version,
            author,
            license,
            frontmatterValid: strict.frontmatter !== null || Boolean(name && description),
          }
        }
      } catch {
        // fall through to body extraction
      }
      fallbackMeta.description = extractFirstMarkdownSummary(body)
      return fallbackMeta
    }
  }

  fallbackMeta.description = extractFirstMarkdownSummary(trimmed)
  return fallbackMeta
}

function scanDirectoryForSkills(
  parentDir: string,
  root: SkillRootInventory,
  enabled: boolean,
): UnifiedInstalledSkill[] {
  if (!existsSync(parentDir) || !isDirectoryEntry(parentDir)) return []
  const items: UnifiedInstalledSkill[] = []
  let entries
  try {
    entries = readdirSync(parentDir, { withFileTypes: true })
  } catch {
    return []
  }

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue
    const skillDir = join(parentDir, entry.name)
    if (!entry.isDirectory() && !isDirectoryEntry(skillDir)) continue
    const skillMdPath = join(skillDir, 'SKILL.md')
    if (!existsSync(skillMdPath)) continue

    try {
      const stat = statSync(skillMdPath)
      const cachedMeta = skillFileMetaCache.get(skillMdPath)
      let meta: ReturnType<typeof parseLenientSkillMeta>
      let sha256: string
      let lineCount: number
      let isSymlink: boolean
      let hasScripts: boolean
      let hasReferences: boolean
      if (cachedMeta && isSameStat(cachedMeta, stat.mtimeMs, stat.size)) {
        meta = cachedMeta.meta
        sha256 = cachedMeta.sha256
        lineCount = cachedMeta.lineCount
        isSymlink = cachedMeta.isSymlink ?? isSymbolicLinkEntry(skillDir)
        hasScripts = cachedMeta.hasScripts ?? (existsSync(join(skillDir, 'scripts')) && isDirectoryEntry(join(skillDir, 'scripts')))
        hasReferences = cachedMeta.hasReferences ?? (existsSync(join(skillDir, 'references')) && isDirectoryEntry(join(skillDir, 'references')))
      } else {
        const content = readFileSync(skillMdPath, 'utf-8')
        meta = parseLenientSkillMeta(content, entry.name)
        sha256 = sha256Hex(content)
        lineCount = content.split(/\r?\n/).length
        isSymlink = isSymbolicLinkEntry(skillDir)
        hasScripts = existsSync(join(skillDir, 'scripts')) && isDirectoryEntry(join(skillDir, 'scripts'))
        hasReferences = existsSync(join(skillDir, 'references')) && isDirectoryEntry(join(skillDir, 'references'))
        skillFileMetaCache.set(skillMdPath, { mtimeMs: stat.mtimeMs, size: stat.size, meta, sha256, lineCount, isSymlink, hasScripts, hasReferences })
      }
      items.push({
        id: `${root.id}:${enabled ? 'on' : 'off'}:${entry.name}`,
        slug: entry.name,
        name: meta.name,
        description: meta.description,
        domain: meta.domain,
        tags: meta.tags,
        version: meta.version,
        author: meta.author,
        license: meta.license,
        platformId: root.platformId,
        platformLabel: root.label,
        scope: root.scope,
        rootDir: root.rootDir,
        skillDir,
        skillMdPath,
        sha256,
        enabled,
        isSymlink,
        editable: root.writable && !isSymlink,
        sizeBytes: stat.size,
        lineCount,
        updatedAt: stat.mtime.toISOString(),
        hasScripts,
        hasReferences,
        frontmatterValid: meta.frontmatterValid,
      })
    } catch {
      // skip unreadable skill entry
    }
  }

  return items
}

function finalizeUnifiedSkillsResult(
  roots: SkillRootInventory[],
  skills: UnifiedInstalledSkill[],
): UnifiedSkillsScanResult {
  const bySlug = new Map<string, UnifiedInstalledSkill[]>()
  for (const item of skills) {
    const key = item.slug.toLowerCase()
    const bucket = bySlug.get(key)
    if (bucket) bucket.push(item)
    else bySlug.set(key, [item])
  }

  const duplicates: SkillHubDuplicateGroup[] = []
  for (const bucket of bySlug.values()) {
    const distinctRoots = new Set(bucket.map(s => normalizeForCompare(s.rootDir)))
    if (distinctRoots.size < 2) continue
    const platforms = Array.from(new Set(bucket.map(s => s.platformLabel)))
    const sha256Set = Array.from(new Set(bucket.map(s => s.sha256)))
    const hasContentDrift = sha256Set.length > 1
    duplicates.push({
      slug: bucket[0]!.slug,
      platforms,
      hasContentDrift,
      sha256Set,
    })
    for (const item of bucket) {
      item.duplicatePlatforms = platforms
      item.conflict = hasContentDrift
    }
  }

  skills.sort((a, b) => {
    const scopeRank = (s: SkillRootScope): number =>
      s === 'project' ? 0 : s === 'universal' ? 1 : s === 'agent' ? 2 : 3
    return scopeRank(a.scope) - scopeRank(b.scope) || a.slug.localeCompare(b.slug)
  })

  return {
    generatedAt: new Date().toISOString(),
    totalSkills: skills.length,
    uniqueSlugs: bySlug.size,
    enabledCount: skills.filter(s => s.enabled).length,
    disabledCount: skills.filter(s => !s.enabled).length,
    overloadedRootCount: roots.filter(r => r.overloaded).length,
    duplicateCount: duplicates.length,
    conflictCount: duplicates.filter(d => d.hasContentDrift).length,
    roots,
    skills,
    duplicates,
  }
}

async function isDirAsync(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isDirectory()
  } catch {
    return false
  }
}

async function isSymlinkAsync(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isSymbolicLink()
  } catch {
    return false
  }
}

async function scanDirectoryForSkillsAsync(
  parentDir: string,
  root: SkillRootInventory,
  enabled: boolean,
  counters: { reReadCount: number },
): Promise<UnifiedInstalledSkill[]> {
  if (!(await isDirAsync(parentDir))) return []
  let entries
  try {
    entries = await readdir(parentDir, { withFileTypes: true })
  } catch {
    return []
  }

  const items: UnifiedInstalledSkill[] = []
  let processed = 0
  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue
    processed += 1
    if (processed % 40 === 0) {
      await new Promise<void>(r => setImmediate(r))
    }
    const skillDir = join(parentDir, entry.name)
    if (!entry.isDirectory() && !(await isDirAsync(skillDir))) continue
    const skillMdPath = join(skillDir, 'SKILL.md')
    let fileStat
    try {
      fileStat = await stat(skillMdPath)
    } catch {
      continue
    }
    try {
      const cachedMeta = skillFileMetaCache.get(skillMdPath)
      let meta: ReturnType<typeof parseLenientSkillMeta>
      let sha256: string
      let lineCount: number
      let isSymlink: boolean
      let hasScripts: boolean
      let hasReferences: boolean
      if (cachedMeta && isSameStat(cachedMeta, fileStat.mtimeMs, fileStat.size)) {
        meta = cachedMeta.meta
        sha256 = cachedMeta.sha256
        lineCount = cachedMeta.lineCount
        isSymlink = cachedMeta.isSymlink ?? (await isSymlinkAsync(skillDir))
        hasScripts = cachedMeta.hasScripts ?? (await isDirAsync(join(skillDir, 'scripts')))
        hasReferences = cachedMeta.hasReferences ?? (await isDirAsync(join(skillDir, 'references')))
      } else {
        counters.reReadCount += 1
        const content = await readFile(skillMdPath, 'utf-8')
        meta = parseLenientSkillMeta(content, entry.name)
        sha256 = sha256Hex(content)
        lineCount = content.split(/\r?\n/).length
        isSymlink = await isSymlinkAsync(skillDir)
        hasScripts = await isDirAsync(join(skillDir, 'scripts'))
        hasReferences = await isDirAsync(join(skillDir, 'references'))
        skillFileMetaCache.set(skillMdPath, {
          mtimeMs: fileStat.mtimeMs,
          size: fileStat.size,
          meta,
          sha256,
          lineCount,
          isSymlink,
          hasScripts,
          hasReferences,
        })
      }
      items.push({
        id: `${root.id}:${enabled ? 'on' : 'off'}:${entry.name}`,
        slug: entry.name,
        name: meta.name,
        description: meta.description,
        domain: meta.domain,
        tags: meta.tags,
        version: meta.version,
        author: meta.author,
        license: meta.license,
        platformId: root.platformId,
        platformLabel: root.label,
        scope: root.scope,
        rootDir: root.rootDir,
        skillDir,
        skillMdPath,
        sha256,
        enabled,
        isSymlink,
        editable: root.writable && !isSymlink,
        sizeBytes: fileStat.size,
        lineCount,
        updatedAt: fileStat.mtime.toISOString(),
        hasScripts,
        hasReferences,
        frontmatterValid: meta.frontmatterValid,
      })
    } catch {
      // skip unreadable skill entry
    }
  }
  return items
}

async function collectSkillHubRootsAsync(options: CollectSkillHubRootsOptions = {}): Promise<SkillRootInventory[]> {
  const home = resolveHome(options.homeDir)
  const scaleDirName = options.scaleDir?.trim() || '.scale'
  const maxSkills = options.maxSkillsPerRoot ?? DEFAULT_MAX_SKILLS_PER_ROOT
  const candidates: RawRootCandidate[] = []

  if (options.projectDir && options.projectDir.trim()) {
    const projectRoot = resolve(options.projectDir, scaleDirName, 'skills')
    candidates.push({
      id: 'project',
      label: 'Project (.scale/skills)',
      platformId: 'project',
      scope: 'project',
      rootDir: projectRoot,
      writable: true,
    })
  }

  candidates.push({
    id: 'universal',
    label: 'Universal (.agents)',
    platformId: 'universal',
    scope: 'universal',
    rootDir: join(home, '.agents', 'skills'),
    writable: true,
  })

  candidates.push({
    id: 'antigravity-user',
    label: 'Antigravity (.gemini/config/skills)',
    platformId: 'antigravity',
    scope: 'agent',
    rootDir: join(home, '.gemini', 'config', 'skills'),
    writable: true,
  })

  for (const spec of GLOBAL_AGENT_REGISTRY) {
    if (!spec.globalSkillsDir) continue
    const rootDir = join(home, spec.globalSkillsDir)
    const isPluginScope = spec.globalSkillsDir.includes('/plugins/')
    candidates.push({
      id: spec.id,
      label: spec.displayName,
      platformId: spec.id,
      scope: isPluginScope ? 'plugin' : 'agent',
      rootDir,
      writable: !isPluginScope,
    })
  }

  const pluginsContainer = join(home, '.gemini', 'config', 'plugins')
  if (await isDirAsync(pluginsContainer)) {
    try {
      const entries = await readdir(pluginsContainer, { withFileTypes: true })
      for (const entry of entries) {
        const pluginDir = join(pluginsContainer, entry.name)
        if (!entry.isDirectory() && !(await isDirAsync(pluginDir))) continue
        const pluginSkillsDir = join(pluginDir, 'skills')
        if (!(await isDirAsync(pluginSkillsDir))) continue
        const writable = EDITABLE_PLUGIN_CONTAINERS.has(entry.name.toLowerCase())
        candidates.push({
          id: `plugin-${entry.name}`,
          label: `Plugin: ${entry.name}`,
          platformId: `plugin:${entry.name}`,
          scope: 'plugin',
          rootDir: pluginSkillsDir,
          writable,
        })
      }
    } catch {
      // ignore unreadable plugin dir
    }
  }

  const seen = new Set<string>()
  const result: SkillRootInventory[] = []
  for (const candidate of candidates) {
    const key = normalizeForCompare(candidate.rootDir)
    if (seen.has(key)) continue
    seen.add(key)
    const exists = await isDirAsync(candidate.rootDir)
    result.push({
      ...candidate,
      exists,
      skillCount: 0,
      overloaded: false,
    })
  }

  void maxSkills
  return result
}

/** 非阻塞异步增量校对技能目录：仅重读 mtime/size 发生变化的 SKILL.md，每 40 项让出事件循环，变更时刷新内存与磁盘索引。 */
export function reconcileSkillHubAsync(options: ScanUnifiedSkillsOptions = {}): Promise<SkillHubReconcileSummary> {
  const home = resolveHome(options.homeDir)
  const scaleKey = options.scaleDir?.trim() || '.scale'
  const cacheKey = buildScanCacheKey(home, options.projectDir, scaleKey)

  const existing = activeReconciles.get(cacheKey)
  if (existing) return existing

  const task = (async (): Promise<SkillHubReconcileSummary> => {
    const t0 = Date.now()
    const counters = { reReadCount: 0 }
    try {
      const previous = scanCache.get(cacheKey)?.result
      const prevFp = previous ? fingerprintScanResult(previous) : ''
      const maxSkills = options.maxSkillsPerRoot ?? DEFAULT_MAX_SKILLS_PER_ROOT
      const rawRoots = await collectSkillHubRootsAsync({
        projectDir: options.projectDir,
        scaleDir: scaleKey,
        homeDir: home,
        maxSkillsPerRoot: maxSkills,
      })
      const skills: UnifiedInstalledSkill[] = []
      const updatedRoots: SkillRootInventory[] = []
      for (const root of rawRoots) {
        if (!root.exists) {
          updatedRoots.push(root)
          continue
        }
        const enabledItems = await scanDirectoryForSkillsAsync(root.rootDir, root, true, counters)
        const disabledItems = await scanDirectoryForSkillsAsync(join(root.rootDir, '.disabled'), root, false, counters)
        skills.push(...enabledItems, ...disabledItems)
        updatedRoots.push({
          ...root,
          skillCount: enabledItems.length,
          overloaded: enabledItems.length > maxSkills,
        })
      }
      const fresh = finalizeUnifiedSkillsResult(updatedRoots, skills)
      const freshFp = fingerprintScanResult(fresh)
      const changed = freshFp !== prevFp
      const expiresAt = Date.now() + CACHE_TTL_MS
      scanCache.set(cacheKey, { expiresAt, result: fresh })
      const globalKey = buildGlobalScanCacheKey(home)
      const globalRoots = updatedRoots.filter(r => r.scope !== 'project')
      const globalSkills = skills.filter(s => s.scope !== 'project')
      globalScanCache.set(globalKey, { expiresAt, roots: globalRoots, skills: globalSkills })
      writeDiskIndexEntry(
        home,
        globalKey,
        finalizeUnifiedSkillsResult(
          cloneRootsForMax(globalRoots, maxSkills),
          cloneSkillsResetDup(globalSkills),
        ),
      )
      if (!options.projectDir?.trim() || updatedRoots.some(r => r.scope === 'project' && r.exists)) {
        writeDiskIndexEntry(home, cacheKey, fresh)
      }
      const summary: SkillHubReconcileSummary = {
        changed,
        totalSkills: fresh.totalSkills,
        durationMs: Date.now() - t0,
        reReadCount: counters.reReadCount,
      }
      if (changed) {
        for (const listener of reconcileListeners) {
          try { listener(summary) } catch { /* ignore listener errors */ }
        }
      }
      return summary
    } finally {
      activeReconciles.delete(cacheKey)
    }
  })()

  activeReconciles.set(cacheKey, task)
  return task
}

export function scheduleAsyncSkillHubReconcile(options: ScanUnifiedSkillsOptions = {}, delayMs = 80): void {
  const timer = setTimeout(() => {
    void reconcileSkillHubAsync(options).catch(() => {})
  }, delayMs)
  timer.unref?.()
}

function cloneRootsForMax(roots: SkillRootInventory[], maxSkills: number): SkillRootInventory[] {
  return roots.map(root => ({
    ...root,
    overloaded: root.skillCount > maxSkills,
  }))
}

function cloneSkillsResetDup(skills: UnifiedInstalledSkill[]): UnifiedInstalledSkill[] {
  return skills.map(skill => ({
    ...skill,
    duplicatePlatforms: undefined,
    conflict: undefined,
  }))
}

function scanGlobalSkillLayer(
  home: string,
  maxSkills: number,
  forceRefresh: boolean,
): { roots: SkillRootInventory[]; skills: UnifiedInstalledSkill[]; source: 'memory-cache' | 'disk-cache' | 'live-scan' } {
  const globalKey = buildGlobalScanCacheKey(home)

  if (!forceRefresh) {
    const cached = globalScanCache.get(globalKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { roots: cached.roots, skills: cached.skills, source: 'memory-cache' }
    }
    const diskEntry = readDiskIndexEntry(home, globalKey)
    if (diskEntry) {
      hydrateSkillMetaFromResult(diskEntry.result)
      const roots = diskEntry.result.roots.filter(r => r.scope !== 'project')
      const skills = diskEntry.result.skills.filter(s => s.scope !== 'project')
      globalScanCache.set(globalKey, { expiresAt: Date.now() + CACHE_TTL_MS, roots, skills })
      if (Date.now() - diskEntry.savedAt >= CACHE_TTL_MS) {
        scheduleAsyncSkillHubReconcile({ homeDir: home, maxSkillsPerRoot: maxSkills }, 80)
      }
      return { roots, skills, source: 'disk-cache' }
    }
  }

  const roots = collectSkillHubRoots({
    homeDir: home,
    maxSkillsPerRoot: maxSkills,
  })
  const skills: UnifiedInstalledSkill[] = []
  for (const root of roots) {
    if (!root.exists) continue
    skills.push(...scanDirectoryForSkills(root.rootDir, root, true))
    skills.push(...scanDirectoryForSkills(join(root.rootDir, '.disabled'), root, false))
  }

  globalScanCache.set(globalKey, { expiresAt: Date.now() + CACHE_TTL_MS, roots, skills })
  writeDiskIndexEntry(
    home,
    globalKey,
    finalizeUnifiedSkillsResult(cloneRootsForMax(roots, maxSkills), cloneSkillsResetDup(skills)),
  )
  return { roots, skills, source: 'live-scan' }
}

function scanProjectSkillLayer(
  projectDir: string | null | undefined,
  scaleKey: string,
  maxSkills: number,
): { roots: SkillRootInventory[]; skills: UnifiedInstalledSkill[] } {
  if (!projectDir || !projectDir.trim()) {
    return { roots: [], skills: [] }
  }
  const projectRoot = resolve(projectDir, scaleKey, 'skills')
  const exists = existsSync(projectRoot) && isDirectoryEntry(projectRoot)
  const root: SkillRootInventory = {
    id: 'project',
    label: 'Project (.scale/skills)',
    platformId: 'project',
    scope: 'project',
    rootDir: projectRoot,
    writable: true,
    exists,
    skillCount: 0,
    overloaded: false,
  }
  if (!exists) {
    return { roots: [root], skills: [] }
  }
  const enabled = scanDirectoryForSkills(projectRoot, root, true)
  const disabled = scanDirectoryForSkills(join(projectRoot, '.disabled'), root, false)
  root.skillCount = enabled.length
  root.overloaded = enabled.length > maxSkills
  return { roots: [root], skills: [...enabled, ...disabled] }
}

function mergeSkillLayers(
  projectLayer: { roots: SkillRootInventory[]; skills: UnifiedInstalledSkill[] },
  globalLayer: { roots: SkillRootInventory[]; skills: UnifiedInstalledSkill[] },
  maxSkills: number,
): UnifiedSkillsScanResult {
  const seenRootPaths = new Set<string>()
  const mergedRoots: SkillRootInventory[] = []

  for (const r of projectLayer.roots) {
    const key = normalizeForCompare(r.rootDir)
    if (seenRootPaths.has(key)) continue
    seenRootPaths.add(key)
    mergedRoots.push({ ...r, overloaded: r.skillCount > maxSkills })
  }

  const keptGlobalRootPaths = new Set<string>()
  for (const r of globalLayer.roots) {
    const key = normalizeForCompare(r.rootDir)
    if (seenRootPaths.has(key)) continue
    seenRootPaths.add(key)
    keptGlobalRootPaths.add(key)
    mergedRoots.push({ ...r, overloaded: r.skillCount > maxSkills })
  }

  const mergedSkills: UnifiedInstalledSkill[] = [
    ...cloneSkillsResetDup(projectLayer.skills),
    ...cloneSkillsResetDup(
      globalLayer.skills.filter(s => keptGlobalRootPaths.has(normalizeForCompare(s.rootDir))),
    ),
  ]

  return finalizeUnifiedSkillsResult(mergedRoots, mergedSkills)
}

export function scanUnifiedSkills(options: ScanUnifiedSkillsOptions = {}): UnifiedSkillsScanResult {
  const home = resolveHome(options.homeDir)
  const scaleKey = options.scaleDir?.trim() || '.scale'
  const maxSkills = options.maxSkillsPerRoot ?? DEFAULT_MAX_SKILLS_PER_ROOT
  const cacheKey = buildScanCacheKey(home, options.projectDir, scaleKey)

  if (!options.forceRefresh) {
    const cached = scanCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      lastScanSource = 'memory-cache'
      return cached.result
    }
    const diskEntry = readDiskIndexEntry(home, cacheKey)
    if (diskEntry) {
      hydrateSkillMetaFromResult(diskEntry.result)
      const expiresAt = Date.now() + CACHE_TTL_MS
      scanCache.set(cacheKey, { expiresAt, result: diskEntry.result })
      const globalKey = buildGlobalScanCacheKey(home)
      if (!globalScanCache.has(globalKey)) {
        globalScanCache.set(globalKey, {
          expiresAt,
          roots: diskEntry.result.roots.filter(r => r.scope !== 'project'),
          skills: diskEntry.result.skills.filter(s => s.scope !== 'project'),
        })
      }
      lastScanSource = 'disk-cache'
      if (Date.now() - diskEntry.savedAt >= CACHE_TTL_MS) {
        scheduleAsyncSkillHubReconcile(options, 80)
      }
      return diskEntry.result
    }
  }

  const globalLayer = scanGlobalSkillLayer(home, maxSkills, Boolean(options.forceRefresh))
  const projectLayer = scanProjectSkillLayer(options.projectDir, scaleKey, maxSkills)
  const result = mergeSkillLayers(projectLayer, globalLayer, maxSkills)

  lastScanSource = options.forceRefresh || globalLayer.source === 'live-scan' ? 'live-scan' : globalLayer.source
  scanCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result })
  if (!options.projectDir?.trim() || projectLayer.roots.some(r => r.exists)) {
    writeDiskIndexEntry(home, cacheKey, result)
  }
  return result
}

function assertPathInAllowedRoots(targetPath: string, roots: SkillRootInventory[]): SkillRootInventory {
  const matched = roots.find(root => isPathInsideRoot(targetPath, root.rootDir))
  if (!matched) {
    throw new Error(`Path is outside allowed skill roots: ${targetPath}`)
  }
  return matched
}

export function readUnifiedSkill(
  skillMdPath: string,
  roots: SkillRootInventory[],
): { skill: { skillMdPath: string; sha256: string; lineCount: number; editable: boolean; platformLabel: string }; content: string } {
  const absPath = resolve(skillMdPath)
  const root = assertPathInAllowedRoots(absPath, roots)
  if (basename(absPath) !== 'SKILL.md') {
    throw new Error('Only SKILL.md files may be read through SkillHubManager.')
  }
  if (!existsSync(absPath)) {
    throw new Error(`Skill file not found: ${absPath}`)
  }
  const content = readFileSync(absPath, 'utf-8')
  const skillDir = dirname(absPath)
  return {
    skill: {
      skillMdPath: absPath,
      sha256: sha256Hex(content),
      lineCount: content.split(/\r?\n/).length,
      editable: root.writable && !isSymbolicLinkEntry(skillDir),
      platformLabel: root.label,
    },
    content,
  }
}

export function saveUnifiedSkill(
  skillMdPath: string,
  content: string,
  roots: SkillRootInventory[],
): SkillSaveResult {
  const absPath = resolve(skillMdPath)
  const root = assertPathInAllowedRoots(absPath, roots)
  if (basename(absPath) !== 'SKILL.md') {
    throw new Error('Only SKILL.md files may be saved through SkillHubManager.')
  }
  if (!root.writable) {
    throw new Error(`Skill root is read-only (${root.label}): ${root.rootDir}`)
  }
  const skillDir = dirname(absPath)
  if (existsSync(skillDir) && isSymbolicLinkEntry(skillDir)) {
    throw new Error('Refusing to overwrite symlinked skill directory.')
  }
  atomicWriteFile(absPath, content)
  invalidateSkillHubCache()
  const parsed = parseSkillFrontmatter(content)
  return {
    ok: true,
    skillMdPath: absPath,
    sha256: sha256Hex(content),
    lineCount: content.split(/\r?\n/).length,
    frontmatterValid: parsed.frontmatter !== null,
    errors: parsed.errors,
  }
}

export function toggleUnifiedSkill(options: {
  rootDir: string
  slug: string
  enabled: boolean
  roots: SkillRootInventory[]
}): { ok: boolean; slug: string; enabled: boolean; skillDir: string; error?: string } {
  const { rootDir, slug, enabled, roots } = options
  if (!isValidSlug(slug)) {
    return { ok: false, slug, enabled, skillDir: '', error: `Invalid skill slug: ${slug}` }
  }
  const matchedRoot = roots.find(r => normalizeForCompare(r.rootDir) === normalizeForCompare(rootDir))
  if (!matchedRoot) {
    return { ok: false, slug, enabled, skillDir: '', error: `Root not registered: ${rootDir}` }
  }
  if (!matchedRoot.writable) {
    return { ok: false, slug, enabled, skillDir: '', error: `Skill root is read-only: ${matchedRoot.label}` }
  }

  const activeDir = join(matchedRoot.rootDir, slug)
  const disabledParent = join(matchedRoot.rootDir, '.disabled')
  const disabledDir = join(disabledParent, slug)
  const fromDir = enabled ? disabledDir : activeDir
  const toDir = enabled ? activeDir : disabledDir

  if (!existsSync(fromDir)) {
    if (existsSync(toDir)) {
      return { ok: true, slug, enabled, skillDir: toDir }
    }
    return { ok: false, slug, enabled, skillDir: '', error: `Skill directory not found: ${fromDir}` }
  }
  if (isSymbolicLinkEntry(fromDir)) {
    return { ok: false, slug, enabled, skillDir: fromDir, error: 'Cannot toggle symlinked skill directory.' }
  }
  if (existsSync(toDir)) {
    return { ok: false, slug, enabled, skillDir: toDir, error: `Target directory already exists: ${toDir}` }
  }

  mkdirSync(dirname(toDir), { recursive: true })
  renameSync(fromDir, toDir)
  invalidateSkillHubCache()
  return { ok: true, slug, enabled, skillDir: toDir }
}

export function resolveWritableRootForPlatform(
  platformId: string,
  roots: SkillRootInventory[],
): SkillRootInventory | undefined {
  const normalized = platformId.trim().toLowerCase()
  const exact = roots.find(r => r.writable && (r.platformId.toLowerCase() === normalized || r.id.toLowerCase() === normalized))
  if (exact) return exact
  return undefined
}

export function syncSkillAcrossPlatforms(options: {
  sourceSkillDir: string
  slug: string
  targetPlatformIds: string[]
  overwrite?: boolean
  roots: SkillRootInventory[]
}): SkillSyncResult {
  const { sourceSkillDir, slug, targetPlatformIds, overwrite = false, roots } = options
  if (!isValidSlug(slug)) {
    return { ok: false, slug, sourceSkillDir, synced: [], skipped: [{ platformId: '*', reason: `Invalid slug: ${slug}` }] }
  }
  const absSource = resolve(sourceSkillDir)
  assertPathInAllowedRoots(absSource, roots)
  const sourceSkillMd = join(absSource, 'SKILL.md')
  if (!existsSync(sourceSkillMd)) {
    throw new Error(`Source SKILL.md missing: ${sourceSkillMd}`)
  }
  const sourceSha = sha256Hex(readFileSync(sourceSkillMd, 'utf-8'))

  const synced: SkillSyncResult['synced'] = []
  const skipped: SkillSyncResult['skipped'] = []

  for (const platformId of targetPlatformIds) {
    const targetRoot = resolveWritableRootForPlatform(platformId, roots)
    if (!targetRoot) {
      skipped.push({ platformId, reason: 'Platform root not found or read-only' })
      continue
    }
    const targetDir = join(targetRoot.rootDir, slug)
    if (normalizeForCompare(targetDir) === normalizeForCompare(absSource)) {
      skipped.push({ platformId, reason: 'Source and target are identical' })
      continue
    }
    if (existsSync(targetDir) && !overwrite) {
      skipped.push({ platformId, reason: 'Target already exists (pass overwrite=true to replace)' })
      continue
    }
    if (existsSync(targetDir) && overwrite) {
      rmSync(targetDir, { recursive: true, force: true })
    }
    copyDirSafe(absSource, targetDir)
    const copiedSkillMd = join(targetDir, 'SKILL.md')
    const copiedSha = sha256Hex(readFileSync(copiedSkillMd, 'utf-8'))
    if (copiedSha !== sourceSha) {
      throw new Error(`SHA-256 verification failed after syncing ${slug} to ${platformId}`)
    }
    synced.push({ platformId: targetRoot.platformId, rootDir: targetRoot.rootDir, targetDir, sha256: copiedSha })
  }

  if (synced.length > 0) invalidateSkillHubCache()
  return { ok: synced.length > 0 || skipped.length === 0, slug, sourceSkillDir: absSource, synced, skipped }
}

export function uninstallUnifiedSkill(options: {
  rootDir: string
  slug: string
  dryRun?: boolean
  permanent?: boolean
  homeDir?: string
  roots: SkillRootInventory[]
}): SkillUninstallPreviewResult {
  const { rootDir, slug, dryRun = true, permanent = false, roots } = options
  const home = resolveHome(options.homeDir)
  if (!isValidSlug(slug)) {
    return { ok: false, dryRun, skillDir: '', trashPath: '', fileCount: 0, preservedNotice: '', error: `Invalid slug: ${slug}` }
  }
  const matchedRoot = roots.find(r => normalizeForCompare(r.rootDir) === normalizeForCompare(rootDir))
  if (!matchedRoot) {
    return { ok: false, dryRun, skillDir: '', trashPath: '', fileCount: 0, preservedNotice: '', error: `Root not registered: ${rootDir}` }
  }
  if (!matchedRoot.writable) {
    return { ok: false, dryRun, skillDir: '', trashPath: '', fileCount: 0, preservedNotice: '', error: `Skill root is read-only: ${matchedRoot.label}` }
  }

  const activeDir = join(matchedRoot.rootDir, slug)
  const disabledDir = join(matchedRoot.rootDir, '.disabled', slug)
  const skillDir = existsSync(activeDir) ? activeDir : existsSync(disabledDir) ? disabledDir : activeDir
  if (!existsSync(skillDir)) {
    return { ok: false, dryRun, skillDir, trashPath: '', fileCount: 0, preservedNotice: '', error: `Skill directory not found: ${skillDir}` }
  }
  if (isSymbolicLinkEntry(skillDir)) {
    return { ok: false, dryRun, skillDir, trashPath: '', fileCount: 0, preservedNotice: '', error: 'Refusing to uninstall symlinked skill directory.' }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const trashRoot = join(home, '.scale', 'skills-trash')
  let trashPath = join(trashRoot, `${stamp}-${slug}`)
  if (existsSync(trashPath)) {
    trashPath = join(trashRoot, `${stamp}--${randomUUID().slice(0, 6)}-${slug}`)
  }
  const fileCount = countFilesRecursive(skillDir)
  const preservedNotice = permanent
    ? '永久删除后不可恢复，其它平台副本不受影响。'
    : `默认移入可恢复回收站 ${trashPath}，其它平台副本不受影响。`

  if (dryRun) {
    return { ok: true, dryRun: true, skillDir, trashPath, fileCount, preservedNotice, removed: false, permanent }
  }

  if (permanent) {
    rmSync(skillDir, { recursive: true, force: true })
  } else {
    mkdirSync(dirname(trashPath), { recursive: true })
    try {
      renameSync(skillDir, trashPath)
    } catch {
      // cross-device move fallback
      copyDirSafe(skillDir, trashPath)
      rmSync(skillDir, { recursive: true, force: true })
    }
  }
  invalidateSkillHubCache()
  return { ok: true, dryRun: false, skillDir, trashPath, fileCount, preservedNotice, removed: true, permanent }
}

export function sanitizeRelativeCompanionPath(relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string') return null
  const cleaned = relPath.replace(/\\/g, '/').trim()
  if (cleaned.startsWith('/') || /^[A-Za-z]:/.test(cleaned)) return null
  const parts = cleaned.split('/')
  if (parts.some(p => !p || p === '.' || p === '..' || p === '.git')) return null
  return parts.join('/')
}

export function relativeSkillDisplayPath(skillMdPath: string, baseDir: string): string {
  const rel = relative(baseDir, skillMdPath)
  return rel && !rel.startsWith('..') ? rel.replace(/\\/g, '/') : skillMdPath.replace(/\\/g, '/')
}

const TRASH_NAME_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z(?:--[a-z0-9]+)?-(.+)$/i

function parseTrashFolderName(trashName: string, fallbackIso: string): { slug: string; removedAt: string } {
  const match = trashName.match(TRASH_NAME_RE)
  if (match) {
    const [, datePart, hh, mm, ss, ms, slugPart] = match
    const removedAt = `${datePart}T${hh}:${mm}:${ss}${ms ? `.${ms}` : ''}Z`
    return { slug: slugPart!, removedAt }
  }
  return { slug: trashName, removedAt: fallbackIso }
}

export function listTrashSkills(homeDir?: string): SkillTrashItem[] {
  const home = resolveHome(homeDir)
  const trashRoot = join(home, '.scale', 'skills-trash')
  if (!existsSync(trashRoot) || !isDirectoryEntry(trashRoot)) {
    return []
  }

  let entries
  try {
    entries = readdirSync(trashRoot, { withFileTypes: true })
  } catch {
    return []
  }

  const items: SkillTrashItem[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const trashPath = join(trashRoot, entry.name)
    if (isSymbolicLinkEntry(trashPath)) continue
    if (!entry.isDirectory() && !isDirectoryEntry(trashPath)) continue

    try {
      const stat = statSync(trashPath)
      const parsed = parseTrashFolderName(entry.name, stat.mtime.toISOString())
      const skillMdPath = join(trashPath, 'SKILL.md')
      const hasSkillMd = existsSync(skillMdPath)
      let sha256: string | undefined
      let description: string | undefined
      if (hasSkillMd) {
        try {
          const content = readFileSync(skillMdPath, 'utf-8')
          sha256 = sha256Hex(content)
          const meta = parseLenientSkillMeta(content, parsed.slug)
          if (meta.description) description = meta.description
        } catch {
          // keep basic trash metadata if SKILL.md is unreadable
        }
      }
      items.push({
        trashName: entry.name,
        slug: parsed.slug,
        trashPath,
        removedAt: parsed.removedAt,
        fileCount: countFilesRecursive(trashPath),
        hasSkillMd,
        ...(sha256 ? { sha256 } : {}),
        ...(description ? { description } : {}),
      })
    } catch {
      // skip unreadable trash entry
    }
  }

  items.sort((a, b) => b.removedAt.localeCompare(a.removedAt) || a.trashName.localeCompare(b.trashName))
  return items
}

export interface RestoreSkillFromTrashOptions {
  trashName: string
  targetPlatformId: string
  overwrite?: boolean
  roots?: SkillRootInventory[]
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
}

export function restoreSkillFromTrash(options: RestoreSkillFromTrashOptions): SkillTrashRestoreResult {
  const trashName = options.trashName.trim()
  const targetPlatformId = options.targetPlatformId.trim()
  const home = resolveHome(options.homeDir)
  const trashRoot = join(home, '.scale', 'skills-trash')

  if (
    !trashName
    || trashName.includes('..')
    || trashName.includes('/')
    || trashName.includes('\\')
    || trashName.includes('\0')
  ) {
    return {
      ok: false,
      trashName,
      slug: '',
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: `Invalid trashName: ${options.trashName}`,
    }
  }

  const trashPath = resolve(trashRoot, trashName)
  if (!isPathInsideRoot(trashPath, trashRoot) || normalizeForCompare(trashPath) === normalizeForCompare(trashRoot)) {
    return {
      ok: false,
      trashName,
      slug: '',
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: `Trash path escapes trash directory: ${trashName}`,
    }
  }

  if (!existsSync(trashPath) || !isDirectoryEntry(trashPath)) {
    return {
      ok: false,
      trashName,
      slug: '',
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: `Trash entry not found: ${trashName}`,
    }
  }

  if (isSymbolicLinkEntry(trashPath)) {
    return {
      ok: false,
      trashName,
      slug: '',
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: 'Refusing to restore symlinked trash directory.',
    }
  }

  const parsed = parseTrashFolderName(trashName, new Date().toISOString())
  const slug = parsed.slug
  if (!isValidSlug(slug)) {
    return {
      ok: false,
      trashName,
      slug,
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: `Invalid skill slug in trash entry: ${slug}`,
    }
  }

  const roots = options.roots ?? collectSkillHubRoots({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: home,
  })
  const targetRoot = resolveWritableRootForPlatform(targetPlatformId, roots)
  if (!targetRoot) {
    return {
      ok: false,
      trashName,
      slug,
      targetPlatformId,
      restoredDir: '',
      skillMdPath: '',
      fileCount: 0,
      error: `Target platform root not found or read-only: ${targetPlatformId}`,
    }
  }

  const restoredDir = join(targetRoot.rootDir, slug)
  const skillMdPath = join(restoredDir, 'SKILL.md')
  if (existsSync(restoredDir)) {
    if (!options.overwrite) {
      return {
        ok: false,
        trashName,
        slug,
        targetPlatformId: targetRoot.platformId,
        restoredDir,
        skillMdPath,
        fileCount: 0,
        error: `Target skill already exists at ${restoredDir} (pass overwrite=true to replace)`,
      }
    }
    if (isSymbolicLinkEntry(restoredDir)) {
      return {
        ok: false,
        trashName,
        slug,
        targetPlatformId: targetRoot.platformId,
        restoredDir,
        skillMdPath,
        fileCount: 0,
        error: 'Refusing to overwrite symlinked target skill directory.',
      }
    }
    rmSync(restoredDir, { recursive: true, force: true })
  }

  const fileCount = countFilesRecursive(trashPath)
  mkdirSync(dirname(restoredDir), { recursive: true })
  try {
    renameSync(trashPath, restoredDir)
  } catch {
    copyDirSafe(trashPath, restoredDir)
    rmSync(trashPath, { recursive: true, force: true })
  }

  invalidateSkillHubCache()
  return {
    ok: true,
    trashName,
    slug,
    targetPlatformId: targetRoot.platformId,
    restoredDir,
    skillMdPath,
    fileCount,
  }
}

export interface PlanAndCleanDuplicatesOptions {
  dryRun?: boolean
  keepScopePriority?: SkillRootScope[]
  keepPlatform?: string
  slugs?: string[]
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  maxSkillsPerRoot?: number
}

const DEFAULT_KEEP_SCOPE_PRIORITY: readonly SkillRootScope[] = ['project', 'universal', 'agent', 'plugin']

export function planAndCleanDuplicates(options: PlanAndCleanDuplicatesOptions = {}): SkillDedupeResult {
  const dryRun = options.dryRun ?? true
  const maxSkills = options.maxSkillsPerRoot ?? DEFAULT_MAX_SKILLS_PER_ROOT
  const priorityList: readonly SkillRootScope[] =
    options.keepScopePriority && options.keepScopePriority.length > 0
      ? options.keepScopePriority
      : DEFAULT_KEEP_SCOPE_PRIORITY
  const explicitKeep = options.keepPlatform?.trim().toLowerCase()
  const slugFilter = options.slugs && options.slugs.length > 0
    ? new Set(options.slugs.map(s => s.trim().toLowerCase()).filter(Boolean))
    : null

  const beforeScan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    forceRefresh: true,
    maxSkillsPerRoot: maxSkills,
  })
  const overloadedRootsBefore = beforeScan.overloadedRootCount

  const rootByPath = new Map<string, SkillRootInventory>()
  for (const root of beforeScan.roots) {
    rootByPath.set(normalizeForCompare(root.rootDir), root)
  }

  const bySlug = new Map<string, UnifiedInstalledSkill[]>()
  for (const skill of beforeScan.skills) {
    const key = skill.slug.toLowerCase()
    if (slugFilter && !slugFilter.has(key)) continue
    const bucket = bySlug.get(key)
    if (bucket) bucket.push(skill)
    else bySlug.set(key, [skill])
  }

  const scopeRank = (scope: SkillRootScope): number => {
    const idx = priorityList.indexOf(scope)
    return idx === -1 ? priorityList.length : idx
  }

  const matchesExplicitKeep = (skill: UnifiedInstalledSkill): boolean => {
    if (!explicitKeep) return false
    const root = rootByPath.get(normalizeForCompare(skill.rootDir))
    return (
      skill.platformId.toLowerCase() === explicitKeep
      || skill.platformLabel.toLowerCase() === explicitKeep
      || (root?.id.toLowerCase() === explicitKeep)
    )
  }

  const actions: SkillDedupeActionItem[] = []
  let totalDuplicateGroups = 0
  let plannedRemovals = 0
  let removedCount = 0
  let skippedConflictCount = 0
  let skippedOtherCount = 0
  const plannedRemovalsPerRoot = new Map<string, number>()

  for (const group of bySlug.values()) {
    const distinctRoots = new Set(group.map(s => normalizeForCompare(s.rootDir)))
    if (distinctRoots.size < 2) continue
    totalDuplicateGroups += 1

    const shaSet = new Set(group.map(s => s.sha256))
    const hasContentDrift = shaSet.size > 1
    const explicitMatched = explicitKeep ? group.some(matchesExplicitKeep) : false

    const sorted = [...group].sort((a, b) => {
      if (explicitKeep) {
        const am = matchesExplicitKeep(a) ? 0 : 1
        const bm = matchesExplicitKeep(b) ? 0 : 1
        if (am !== bm) return am - bm
      }
      const sr = scopeRank(a.scope) - scopeRank(b.scope)
      if (sr !== 0) return sr
      const en = (a.enabled ? 0 : 1) - (b.enabled ? 0 : 1)
      if (en !== 0) return en
      const aOver = rootByPath.get(normalizeForCompare(a.rootDir))?.overloaded ? 1 : 0
      const bOver = rootByPath.get(normalizeForCompare(b.rootDir))?.overloaded ? 1 : 0
      if (aOver !== bOver) return aOver - bOver
      return a.platformId.localeCompare(b.platformId)
    })

    const keeper = sorted[0]!
    const keeperDirKey = normalizeForCompare(keeper.skillDir)

    for (const candidate of sorted.slice(1)) {
      if (normalizeForCompare(candidate.skillDir) === keeperDirKey) continue

      if (hasContentDrift && !explicitMatched) {
        skippedConflictCount += 1
        actions.push({
          slug: candidate.slug,
          keepPlatformId: keeper.platformId,
          keepPlatformLabel: keeper.platformLabel,
          keepRootDir: keeper.rootDir,
          removePlatformId: candidate.platformId,
          removePlatformLabel: candidate.platformLabel,
          removeRootDir: candidate.rootDir,
          removeSkillDir: candidate.skillDir,
          hasContentDrift: true,
          action: 'skip-conflict',
          reason: '检测到内容漂移/版本冲突，默认保护跳过；请显式指定 keepPlatform 确认保留版本后再清理。',
        })
        continue
      }

      if (candidate.isSymlink) {
        skippedOtherCount += 1
        actions.push({
          slug: candidate.slug,
          keepPlatformId: keeper.platformId,
          keepPlatformLabel: keeper.platformLabel,
          keepRootDir: keeper.rootDir,
          removePlatformId: candidate.platformId,
          removePlatformLabel: candidate.platformLabel,
          removeRootDir: candidate.rootDir,
          removeSkillDir: candidate.skillDir,
          hasContentDrift,
          action: 'skip-symlink',
          reason: '符号链接副本跳过清理。',
        })
        continue
      }

      if (!candidate.editable) {
        skippedOtherCount += 1
        actions.push({
          slug: candidate.slug,
          keepPlatformId: keeper.platformId,
          keepPlatformLabel: keeper.platformLabel,
          keepRootDir: keeper.rootDir,
          removePlatformId: candidate.platformId,
          removePlatformLabel: candidate.platformLabel,
          removeRootDir: candidate.rootDir,
          removeSkillDir: candidate.skillDir,
          hasContentDrift,
          action: 'skip-readonly',
          reason: `目标目录只读 (${candidate.platformLabel})，跳过清理。`,
        })
        continue
      }

      const uninstallRes = uninstallUnifiedSkill({
        rootDir: candidate.rootDir,
        slug: candidate.slug,
        dryRun,
        permanent: false,
        homeDir: options.homeDir,
        roots: beforeScan.roots,
      })

      if (!uninstallRes.ok) {
        skippedOtherCount += 1
        actions.push({
          slug: candidate.slug,
          keepPlatformId: keeper.platformId,
          keepPlatformLabel: keeper.platformLabel,
          keepRootDir: keeper.rootDir,
          removePlatformId: candidate.platformId,
          removePlatformLabel: candidate.platformLabel,
          removeRootDir: candidate.rootDir,
          removeSkillDir: candidate.skillDir,
          hasContentDrift,
          action: 'skip-readonly',
          reason: uninstallRes.error ?? '移入回收站失败。',
        })
        continue
      }

      plannedRemovals += 1
      const rootKey = normalizeForCompare(candidate.rootDir)
      if (candidate.enabled) {
        plannedRemovalsPerRoot.set(rootKey, (plannedRemovalsPerRoot.get(rootKey) ?? 0) + 1)
      }
      if (!dryRun && uninstallRes.removed) {
        removedCount += 1
      }
      actions.push({
        slug: candidate.slug,
        keepPlatformId: keeper.platformId,
        keepPlatformLabel: keeper.platformLabel,
        keepRootDir: keeper.rootDir,
        removePlatformId: candidate.platformId,
        removePlatformLabel: candidate.platformLabel,
        removeRootDir: candidate.rootDir,
        removeSkillDir: candidate.skillDir,
        hasContentDrift,
        action: 'trash',
        reason: hasContentDrift
          ? `按显式保留平台 ${keeper.platformLabel} 清理漂移副本并移入可恢复回收站`
          : `与 ${keeper.platformLabel} 内容完全一致，安全移入可恢复回收站`,
        trashPath: uninstallRes.trashPath,
      })
    }
  }

  let overloadedRootsAfter = overloadedRootsBefore
  if (dryRun) {
    overloadedRootsAfter = beforeScan.roots.filter(r => {
      const removedHere = plannedRemovalsPerRoot.get(normalizeForCompare(r.rootDir)) ?? 0
      return Math.max(0, r.skillCount - removedHere) > maxSkills
    }).length
  } else if (removedCount > 0) {
    const afterScan = scanUnifiedSkills({
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      homeDir: options.homeDir,
      forceRefresh: true,
      maxSkillsPerRoot: maxSkills,
    })
    overloadedRootsAfter = afterScan.overloadedRootCount
  }

  return {
    ok: true,
    dryRun,
    totalDuplicateGroups,
    plannedRemovals,
    removedCount,
    skippedConflictCount,
    skippedOtherCount,
    actions,
    overloadedRootsBefore,
    overloadedRootsAfter,
  }
}
