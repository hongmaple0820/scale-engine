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
const DEFAULT_MAX_SKILLS_PER_ROOT = 150

interface SkillFileStatCacheEntry {
  mtimeMs: number
  size: number
  meta: ReturnType<typeof parseLenientSkillMeta>
  sha256: string
  lineCount: number
}

const skillFileMetaCache = new Map<string, SkillFileStatCacheEntry>()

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

const scanCache = new Map<string, CacheEntry>()

export function invalidateSkillHubCache(): void {
  scanCache.clear()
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
      const isSymlink = isSymbolicLinkEntry(skillDir)
      const cachedMeta = skillFileMetaCache.get(skillMdPath)
      let meta: ReturnType<typeof parseLenientSkillMeta>
      let sha256: string
      let lineCount: number
      if (cachedMeta && cachedMeta.mtimeMs === stat.mtimeMs && cachedMeta.size === stat.size) {
        meta = cachedMeta.meta
        sha256 = cachedMeta.sha256
        lineCount = cachedMeta.lineCount
      } else {
        const content = readFileSync(skillMdPath, 'utf-8')
        meta = parseLenientSkillMeta(content, entry.name)
        sha256 = sha256Hex(content)
        lineCount = content.split(/\r?\n/).length
        skillFileMetaCache.set(skillMdPath, { mtimeMs: stat.mtimeMs, size: stat.size, meta, sha256, lineCount })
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
        hasScripts: existsSync(join(skillDir, 'scripts')) && isDirectoryEntry(join(skillDir, 'scripts')),
        hasReferences: existsSync(join(skillDir, 'references')) && isDirectoryEntry(join(skillDir, 'references')),
        frontmatterValid: meta.frontmatterValid,
      })
    } catch {
      // skip unreadable skill entry
    }
  }

  return items
}

export function scanUnifiedSkills(options: ScanUnifiedSkillsOptions = {}): UnifiedSkillsScanResult {
  const home = resolveHome(options.homeDir)
  const projectKey = options.projectDir ? resolve(options.projectDir) : ''
  const scaleKey = options.scaleDir?.trim() || '.scale'
  const cacheKey = `${normalizeForCompare(home)}|${normalizeForCompare(projectKey)}|${scaleKey}`

  if (!options.forceRefresh) {
    const cached = scanCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.result
    }
  }

  const roots = collectSkillHubRoots({
    projectDir: options.projectDir,
    scaleDir: scaleKey,
    homeDir: home,
    maxSkillsPerRoot: options.maxSkillsPerRoot,
  })

  const skills: UnifiedInstalledSkill[] = []
  for (const root of roots) {
    if (!root.exists) continue
    skills.push(...scanDirectoryForSkills(root.rootDir, root, true))
    skills.push(...scanDirectoryForSkills(join(root.rootDir, '.disabled'), root, false))
  }

  // Group by lowercase slug to identify duplicates and content drift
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

  const result: UnifiedSkillsScanResult = {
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

  scanCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, result })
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
