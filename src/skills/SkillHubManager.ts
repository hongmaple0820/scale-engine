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
  SkillHubDuplicateGroup,
  SkillRootInventory,
  SkillRootScope,
  SkillSaveResult,
  SkillSyncResult,
  SkillUninstallPreviewResult,
  UnifiedInstalledSkill,
} from '../shared/skillHubTypes.js'

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.trash', '.disabled', '__pycache__'])
const EDITABLE_PLUGIN_CONTAINERS = new Set(['maple-skills', 'scale-engine'])
const CACHE_TTL_MS = 15_000
const DEFAULT_MAX_SKILLS_PER_ROOT = 150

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
      const content = readFileSync(skillMdPath, 'utf-8')
      const stat = statSync(skillMdPath)
      const isSymlink = isSymbolicLinkEntry(skillDir)
      const meta = parseLenientSkillMeta(content, entry.name)
      const sha256 = sha256Hex(content)
      const lineCount = content.split(/\r?\n/).length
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
  const trashPath = join(home, '.scale', 'skills-trash', `${stamp}-${slug}`)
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
