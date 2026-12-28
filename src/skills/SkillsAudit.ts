// Skills governance audit — REQUIRED references must resolve against the
// configured skill roots (and installed plugin containers), waivers must not
// be expired, lockfiles detect drift, and skill packages pass quality gates.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

export interface SkillsAuditOptions {
  /** include global roots (~/.agents/skills …) and plugin containers — false checks project-local roots only (CI-safe) */
  includeGlobalRoots?: boolean
  now?: Date
  /** Override plugin container directories (default: ~/.gemini/config/plugins when includeGlobalRoots !== false) */
  pluginContainers?: string[]
  /** Warn threshold for flat skill count inside a single root (default: 150) */
  maxSkillsPerRoot?: number
  /** Override home directory (primarily for deterministic testing) */
  homeDir?: string
}

export interface MissingRef {
  domain: string
  id: string
  required: boolean
}

export interface ExpiredWaiver {
  id: string
  expiresAt: string
}

export interface SkillRootStat {
  root: string
  skillCount: number
  overloaded: boolean
}

export interface SkillsAuditReport {
  ok: boolean
  roots: string[]
  totalReferenced: number
  present: number
  missing: MissingRef[]
  missingRequired: number
  expiredWaivers: ExpiredWaiver[]
  waiverCount: number
  rootStats: SkillRootStat[]
  overloadedRoots: string[]
}

export interface SkillsLockEntry {
  id: string
  name: string
  version: string
  sha256: string
  source: string
}

export interface SkillsLockFile {
  schemaVersion: string
  skills: SkillsLockEntry[]
}

export interface SkillsLockDriftItem {
  id: string
  reason: 'missing-dir' | 'missing-skill-md' | 'name-mismatch' | 'sha256-drift'
  expected?: string
  actual?: string
  source?: string
}

export interface SkillsLockVerifyReport {
  ok: boolean
  lockPath: string
  total: number
  present: number
  missing: string[]
  drifted: SkillsLockDriftItem[]
}

export interface SkillPackageIssue {
  skillId: string
  rule: 'frontmatter' | 'line-budget' | 'link-integrity' | 'local-path-leak' | 'discovery'
  detail: string
}

export interface SkillPackageAuditReport {
  ok: boolean
  packageDir: string
  skillCount: number
  skillsChecked: string[]
  issues: SkillPackageIssue[]
}

interface SkillsJsonShape {
  policy?: {
    waivedRecommendedSkills?: Array<{ id: string; expiresAt?: string }>
  }
  skillSources?: {
    primaryRoot?: string
    fallbackRoots?: string[]
    globalRoots?: string[]
  }
  domains?: Record<string, { requiredSkills?: string[]; recommendedSkills?: string[] }>
}

const LOCAL_OVERLAY_RE = /\.local\.[^./\\]+$/i
const LOCAL_DRIVE_LEAK_RE = /[A-Za-z]:[\\/](?:project|Users)\b/i
const KEBAB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const MAX_SKILL_LINES = 160
const MAX_DESCRIPTION_CHARS = 1024

function expandTilde(pathValue: string, home: string): string {
  return pathValue.startsWith('~') ? join(home, pathValue.slice(1)) : pathValue
}

function isSymlinkedDir(targetPath: string): boolean {
  try {
    return statSync(targetPath).isDirectory()
  } catch {
    return false
  }
}

function discoverPluginSkillRoots(containers: string[]): string[] {
  const discovered: string[] = []
  for (const container of containers) {
    if (!existsSync(container)) continue
    try {
      for (const entry of readdirSync(container, { withFileTypes: true })) {
        const pluginPath = join(container, entry.name)
        if (!entry.isDirectory() && !isSymlinkedDir(pluginPath)) continue
        const pluginSkillsDir = join(pluginPath, 'skills')
        if (existsSync(pluginSkillsDir) && isSymlinkedDir(pluginSkillsDir)) {
          discovered.push(pluginSkillsDir)
        }
      }
    } catch {
      // Unreadable container contributes nothing
    }
  }
  return discovered
}

function collectRoots(
  projectDir: string,
  config: SkillsJsonShape,
  includeGlobal: boolean,
  home: string,
  pluginContainers?: string[],
): string[] {
  const rawRoots = [
    config.skillSources?.primaryRoot,
    ...(config.skillSources?.fallbackRoots ?? []),
    ...(includeGlobal ? config.skillSources?.globalRoots ?? [] : []),
  ].filter((r): r is string => typeof r === 'string' && r.length > 0)

  const resolved = rawRoots.map(r => (isAbsolute(r) || r.startsWith('~') ? expandTilde(r, home) : join(projectDir, r)))
  if (includeGlobal) {
    const containers = (pluginContainers ?? [join(home, '.gemini', 'config', 'plugins')])
      .map(c => (c.startsWith('~') ? expandTilde(c, home) : c))
    resolved.push(...discoverPluginSkillRoots(containers))
  }
  return Array.from(new Set(resolved))
}

function listDirEntriesInRoot(root: string): string[] {
  const names: string[] = []
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() || isSymlinkedDir(join(root, entry.name))) {
        names.push(entry.name)
      }
    }
  } catch {
    // root absent — contributes nothing
  }
  return names
}

function installedSkillLocationMap(
  roots: string[],
  maxSkillsPerRoot: number,
): { names: Set<string>; pathByKey: Map<string, string>; rootStats: SkillRootStat[]; overloadedRoots: string[] } {
  const names = new Set<string>()
  const pathByKey = new Map<string, string>()
  const rootStats: SkillRootStat[] = []
  const overloadedRoots: string[] = []

  for (const root of roots) {
    const entries = listDirEntriesInRoot(root)
    const overloaded = entries.length > maxSkillsPerRoot
    rootStats.push({ root, skillCount: entries.length, overloaded })
    if (overloaded) overloadedRoots.push(root)

    for (const entryName of entries) {
      const key = entryName.toLowerCase()
      names.add(key)
      if (!pathByKey.has(key)) {
        pathByKey.set(key, join(root, entryName))
      }
    }
  }

  return { names, pathByKey, rootStats, overloadedRoots }
}

function parseSimpleFrontmatter(raw: string): Record<string, string> | null {
  const clean = raw.replace(/^\uFEFF/, '')
  const match = clean.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return null
  const out: Record<string, string> = {}
  let section = ''
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const nested = line.match(/^\s{2,}([a-zA-Z0-9_-]+):\s*(.*)$/)
    if (nested && section) {
      out[`${section}.${nested[1]}`] = nested[2].trim().replace(/^["']|["']$/g, '')
      continue
    }
    const top = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/)
    if (top) {
      const val = top[2].trim()
      if (!val) {
        section = top[1]
      } else {
        section = ''
        out[top[1]] = val.replace(/^["']|["']$/g, '')
      }
    }
  }
  return out
}

function sha256Normalized(content: string): string {
  return createHash('sha256').update(content.replace(/\r\n/g, '\n'), 'utf8').digest('hex')
}

function toLogicalSkillPath(absPath: string, projectDir: string, home: string): string {
  const normAbs = resolve(absPath)
  const normProj = resolve(projectDir)
  const relProj = relative(normProj, normAbs)
  if (relProj && !relProj.startsWith('..') && !isAbsolute(relProj)) {
    return relProj.replace(/\\/g, '/')
  }
  const normHome = resolve(home)
  const relHome = relative(normHome, normAbs)
  if (relHome && !relHome.startsWith('..') && !isAbsolute(relHome)) {
    return `~/${relHome.replace(/\\/g, '/')}`
  }
  return '<external-skill-root>'
}

function loadSkillsConfig(projectDir: string): SkillsJsonShape | null {
  const configPath = join(projectDir, '.scale', 'skills.json')
  try {
    return JSON.parse(readFileSync(configPath, 'utf-8')) as SkillsJsonShape
  } catch {
    return null
  }
}

export function auditSkills(projectDir: string, options: SkillsAuditOptions = {}): SkillsAuditReport {
  const now = options.now ?? new Date()
  const home = options.homeDir ?? homedir()
  const maxSkillsPerRoot = options.maxSkillsPerRoot ?? 150
  const config = loadSkillsConfig(projectDir)

  if (!config) {
    return {
      ok: false,
      roots: [],
      totalReferenced: 0,
      present: 0,
      missing: [{ domain: '(config)', id: '.scale/skills.json unreadable or missing', required: true }],
      missingRequired: 1,
      expiredWaivers: [],
      waiverCount: 0,
      rootStats: [],
      overloadedRoots: [],
    }
  }

  const includeGlobal = options.includeGlobalRoots !== false
  const roots = collectRoots(projectDir, config, includeGlobal, home, options.pluginContainers)
  const { names: installed, rootStats, overloadedRoots } = installedSkillLocationMap(roots, maxSkillsPerRoot)

  const missing: MissingRef[] = []
  let total = 0
  let present = 0
  for (const [domain, cfg] of Object.entries(config.domains ?? {})) {
    const required = cfg.requiredSkills ?? []
    const recommended = cfg.recommendedSkills ?? []
    const waived = new Set((config.policy?.waivedRecommendedSkills ?? []).map(w => w.id))
    for (const id of [...required, ...recommended]) {
      const isRequired = required.includes(id)
      if (waived.has(id) && !isRequired) continue
      total += 1
      const key = id.toLowerCase()
      const hit = [...installed].some(n => n === key || n.startsWith(`${key}-`) || n.includes(key))
      if (hit) present += 1
      else missing.push({ domain, id, required: isRequired })
    }
  }

  const expiredWaivers: ExpiredWaiver[] = []
  const waivers = config.policy?.waivedRecommendedSkills ?? []
  for (const waiver of waivers) {
    if (!waiver.expiresAt) continue
    const expiry = Date.parse(waiver.expiresAt)
    if (Number.isFinite(expiry) && expiry < now.getTime()) {
      expiredWaivers.push({ id: waiver.id, expiresAt: waiver.expiresAt })
    }
  }

  const missingRequired = missing.filter(m => m.required).length
  return {
    ok: missingRequired === 0 && expiredWaivers.length === 0,
    roots,
    totalReferenced: total,
    present,
    missing,
    missingRequired,
    expiredWaivers,
    waiverCount: waivers.length,
    rootStats,
    overloadedRoots,
  }
}

/** CI self-check view: project-local roots only (global roots are machine-specific). */
export function auditSkillsForCI(projectDir: string): SkillsAuditReport {
  return auditSkills(projectDir, { includeGlobalRoots: false })
}

export interface BuildSkillsLockOptions extends SkillsAuditOptions {
  skillIds?: string[]
  write?: boolean
  lockPath?: string
}

export function buildSkillsLock(projectDir: string, options: BuildSkillsLockOptions = {}): SkillsLockFile {
  const home = options.homeDir ?? homedir()
  const config = loadSkillsConfig(projectDir) ?? {}
  const includeGlobal = options.includeGlobalRoots !== false
  const roots = collectRoots(projectDir, config, includeGlobal, home, options.pluginContainers)
  const { pathByKey } = installedSkillLocationMap(roots, options.maxSkillsPerRoot ?? 150)

  const requestedIds = new Set<string>(options.skillIds ?? [])
  if (requestedIds.size === 0) {
    for (const cfg of Object.values(config.domains ?? {})) {
      for (const id of cfg.requiredSkills ?? []) requestedIds.add(id)
    }
  }

  const entries: SkillsLockEntry[] = []
  for (const id of [...requestedIds].sort()) {
    const key = id.toLowerCase()
    let matchedDir = pathByKey.get(key)
    if (!matchedDir) {
      for (const [k, dirPath] of pathByKey.entries()) {
        if (k.startsWith(`${key}-`) || k.includes(key)) {
          matchedDir = dirPath
          break
        }
      }
    }
    if (!matchedDir) continue
    const mdPath = join(matchedDir, 'SKILL.md')
    if (!existsSync(mdPath)) continue

    const raw = readFileSync(mdPath, 'utf8')
    const fm = parseSimpleFrontmatter(raw)
    entries.push({
      id,
      name: fm?.name || id,
      version: fm?.['metadata.version'] || fm?.version || '0.0.0',
      sha256: sha256Normalized(raw),
      source: toLogicalSkillPath(matchedDir, projectDir, home),
    })
  }

  const lock: SkillsLockFile = {
    schemaVersion: '1.0.0',
    skills: entries,
  }

  if (options.write) {
    const lockPath = options.lockPath ?? join(projectDir, '.scale', 'skills.lock.json')
    mkdirSync(join(lockPath, '..'), { recursive: true })
    writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8')
  }

  return lock
}

export interface UpsertSkillsLockEntryOptions {
  skillId: string
  skillDir: string
  lockPath?: string
  homeDir?: string
  createIfMissing?: boolean
}

export interface UpsertSkillsLockEntryResult {
  lockPath: string
  entry: SkillsLockEntry
  created: boolean
  updated: boolean
  lock: SkillsLockFile
}

/**
 * Upserts a single promoted/updated skill into `.scale/skills.lock.json` while preserving
 * all other locked entries, ensuring `verifySkillsLock()` stays green after skill promotion.
 */
export function upsertSkillsLockEntry(
  projectDir: string,
  options: UpsertSkillsLockEntryOptions,
): UpsertSkillsLockEntryResult {
  const resolvedProjectDir = resolve(projectDir)
  const resolvedSkillDir = resolve(options.skillDir)
  const mdPath = join(resolvedSkillDir, 'SKILL.md')
  if (!existsSync(mdPath)) {
    throw new Error(`Cannot update skills.lock.json: missing SKILL.md at ${mdPath}`)
  }

  const home = options.homeDir ?? homedir()
  const lockPath = options.lockPath ?? join(resolvedProjectDir, '.scale', 'skills.lock.json')
  let existingSkills: SkillsLockEntry[] = []
  let schemaVersion = '1.0.0'

  if (existsSync(lockPath)) {
    let parsed: Partial<SkillsLockFile>
    try {
      parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<SkillsLockFile>
    } catch (error) {
      throw new Error(`Invalid JSON in ${lockPath}: ${(error as Error).message}`)
    }
    if (typeof parsed.schemaVersion === 'string' && parsed.schemaVersion.trim()) {
      schemaVersion = parsed.schemaVersion.trim()
    }
    if (Array.isArray(parsed.skills)) {
      existingSkills = parsed.skills.filter(
        item => Boolean(item) && typeof item.id === 'string' && item.id.trim().length > 0,
      )
    }
  } else if (options.createIfMissing === false) {
    throw new Error(`Skills lockfile does not exist at ${lockPath}`)
  }

  const raw = readFileSync(mdPath, 'utf8')
  const fm = parseSimpleFrontmatter(raw)
  const entry: SkillsLockEntry = {
    id: options.skillId,
    name: fm?.name || options.skillId,
    version: fm?.['metadata.version'] || fm?.version || '0.0.0',
    sha256: sha256Normalized(raw),
    source: toLogicalSkillPath(resolvedSkillDir, resolvedProjectDir, home),
  }

  const prevIndex = existingSkills.findIndex(item => item.id.toLowerCase() === options.skillId.toLowerCase())
  const created = prevIndex === -1
  let updated = created

  if (prevIndex >= 0) {
    const prev = existingSkills[prevIndex]
    updated =
      prev.name !== entry.name ||
      prev.version !== entry.version ||
      prev.sha256 !== entry.sha256 ||
      prev.source !== entry.source
    existingSkills[prevIndex] = entry
  } else {
    existingSkills.push(entry)
  }

  existingSkills.sort((a, b) => a.id.localeCompare(b.id))
  const lock: SkillsLockFile = {
    schemaVersion,
    skills: existingSkills,
  }

  mkdirSync(join(lockPath, '..'), { recursive: true })
  writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8')

  return {
    lockPath,
    entry,
    created,
    updated,
    lock,
  }
}

export interface VerifySkillsLockOptions extends SkillsAuditOptions {
  lockPath?: string
}

export function verifySkillsLock(projectDir: string, options: VerifySkillsLockOptions = {}): SkillsLockVerifyReport {
  const home = options.homeDir ?? homedir()
  const lockPath = options.lockPath ?? join(projectDir, '.scale', 'skills.lock.json')
  if (!existsSync(lockPath)) {
    return {
      ok: false,
      lockPath,
      total: 0,
      present: 0,
      missing: ['(lockfile missing)'],
      drifted: [],
    }
  }

  let lock: SkillsLockFile
  try {
    lock = JSON.parse(readFileSync(lockPath, 'utf8')) as SkillsLockFile
  } catch {
    return {
      ok: false,
      lockPath,
      total: 0,
      present: 0,
      missing: ['(lockfile unreadable JSON)'],
      drifted: [],
    }
  }

  const config = loadSkillsConfig(projectDir) ?? {}
  const includeGlobal = options.includeGlobalRoots !== false
  const roots = collectRoots(projectDir, config, includeGlobal, home, options.pluginContainers)
  const { pathByKey } = installedSkillLocationMap(roots, options.maxSkillsPerRoot ?? 150)

  const entries = Array.isArray(lock.skills) ? lock.skills : []
  const missing: string[] = []
  const drifted: SkillsLockDriftItem[] = []
  let present = 0

  for (const entry of entries) {
    const isGlobalSource = Boolean(
      entry.source && (entry.source.startsWith('~/') || entry.source === '<external-skill-root>'),
    )
    let targetDir = ''
    if (entry.source && entry.source !== '<external-skill-root>') {
      if (!entry.source.startsWith('~/')) {
        const candidate = join(projectDir, entry.source)
        if (existsSync(candidate)) targetDir = candidate
      } else if (includeGlobal) {
        const candidate = expandTilde(entry.source, home)
        if (existsSync(candidate)) targetDir = candidate
      }
    }
    if (!targetDir) {
      targetDir = pathByKey.get(entry.id.toLowerCase()) ?? ''
    }

    if (!targetDir || !existsSync(targetDir)) {
      // CI-safe mode checks project-local roots only; machine-local global lock entries are skipped
      if (!includeGlobal && isGlobalSource) {
        continue
      }
      missing.push(entry.id)
      drifted.push({ id: entry.id, reason: 'missing-dir', source: entry.source })
      continue
    }

    const mdPath = join(targetDir, 'SKILL.md')
    if (!existsSync(mdPath)) {
      missing.push(entry.id)
      drifted.push({ id: entry.id, reason: 'missing-skill-md', source: entry.source })
      continue
    }

    const raw = readFileSync(mdPath, 'utf8')
    const fm = parseSimpleFrontmatter(raw)
    if (fm?.name && fm.name !== entry.name) {
      drifted.push({
        id: entry.id,
        reason: 'name-mismatch',
        expected: entry.name,
        actual: fm.name,
        source: entry.source,
      })
      continue
    }

    const actualSha = sha256Normalized(raw)
    if (actualSha !== entry.sha256) {
      drifted.push({
        id: entry.id,
        reason: 'sha256-drift',
        expected: entry.sha256,
        actual: actualSha,
        source: entry.source,
      })
      continue
    }

    present += 1
  }

  return {
    ok: missing.length === 0 && drifted.length === 0,
    lockPath,
    total: entries.length,
    present,
    missing,
    drifted,
  }
}

function listSubdirFiles(baseDir: string, subDir: string): string[] {
  const full = join(baseDir, subDir)
  if (!existsSync(full) || !isSymlinkedDir(full)) return []
  return readdirSync(full, { withFileTypes: true })
    .filter(e => e.isFile() && !LOCAL_OVERLAY_RE.test(e.name))
    .map(e => `${subDir}/${e.name}`)
    .sort()
}

function walkSkillTextFiles(dir: string, relPrefix = '', out: Array<{ rel: string; full: string }> = []): Array<{ rel: string; full: string }> {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkSkillTextFiles(full, rel, out)
    } else if (entry.isFile() && /\.(?:md|mjs|js|json|ya?ml|txt)$/i.test(entry.name)) {
      out.push({ rel, full })
    }
  }
  return out
}

export function auditSkillPackageDir(packageDir: string): SkillPackageAuditReport {
  const resolvedRoot = resolve(packageDir)
  const issues: SkillPackageIssue[] = []
  const skillDirs: Array<{ id: string; dir: string }> = []

  if (existsSync(join(resolvedRoot, 'SKILL.md'))) {
    const id = resolvedRoot.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || 'skill'
    skillDirs.push({ id, dir: resolvedRoot })
  } else {
    const container = existsSync(join(resolvedRoot, 'skills')) && isSymlinkedDir(join(resolvedRoot, 'skills'))
      ? join(resolvedRoot, 'skills')
      : resolvedRoot
    if (existsSync(container)) {
      for (const entry of readdirSync(container, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue
        const candidate = join(container, entry.name)
        if (existsSync(join(candidate, 'SKILL.md'))) {
          skillDirs.push({ id: entry.name, dir: candidate })
        }
      }
    }
  }

  if (skillDirs.length === 0) {
    issues.push({
      skillId: '(package)',
      rule: 'discovery',
      detail: `No SKILL.md bundles found under ${resolvedRoot}`,
    })
    return {
      ok: false,
      packageDir: resolvedRoot,
      skillCount: 0,
      skillsChecked: [],
      issues,
    }
  }

  for (const { id, dir } of skillDirs.sort((a, b) => a.id.localeCompare(b.id))) {
    const mdPath = join(dir, 'SKILL.md')
    const raw = readFileSync(mdPath, 'utf8')
    const fm = parseSimpleFrontmatter(raw)

    if (!fm) {
      issues.push({ skillId: id, rule: 'frontmatter', detail: 'Missing valid YAML frontmatter' })
    } else {
      if (fm.name !== id) {
        issues.push({ skillId: id, rule: 'frontmatter', detail: `frontmatter.name (${fm.name || 'empty'}) !== dir (${id})` })
      }
      if (!KEBAB_NAME_RE.test(fm.name || '')) {
        issues.push({ skillId: id, rule: 'frontmatter', detail: `frontmatter.name (${fm.name || ''}) is not lowercase kebab-case` })
      }
      if (!fm.description) {
        issues.push({ skillId: id, rule: 'frontmatter', detail: 'frontmatter.description is empty' })
      } else if (fm.description.length > MAX_DESCRIPTION_CHARS) {
        issues.push({ skillId: id, rule: 'frontmatter', detail: `frontmatter.description exceeds ${MAX_DESCRIPTION_CHARS} chars (${fm.description.length})` })
      }
    }

    const lineCount = raw.split(/\r?\n/).length
    if (lineCount > MAX_SKILL_LINES) {
      issues.push({ skillId: id, rule: 'line-budget', detail: `SKILL.md has ${lineCount} lines (max ${MAX_SKILL_LINES})` })
    }

    const citedPaths = new Set<string>()
    for (const match of raw.matchAll(/(?:`|\s|\()((?:references|scripts|templates)\/[A-Za-z0-9._/-]+\.[A-Za-z0-9]+)(?:`|\s|\)|$)/g)) {
      citedPaths.add(match[1])
    }
    for (const rel of citedPaths) {
      if (LOCAL_OVERLAY_RE.test(rel)) continue
      if (!existsSync(join(dir, rel))) {
        issues.push({ skillId: id, rule: 'link-integrity', detail: `Broken link in SKILL.md: ${rel}` })
      }
    }

    const actualBundled = [
      ...listSubdirFiles(dir, 'references'),
      ...listSubdirFiles(dir, 'scripts'),
      ...listSubdirFiles(dir, 'templates'),
    ]
    for (const rel of actualBundled) {
      if (!citedPaths.has(rel)) {
        issues.push({ skillId: id, rule: 'link-integrity', detail: `Orphan bundled file not cited in SKILL.md: ${rel}` })
      }
    }

    for (const fileItem of walkSkillTextFiles(dir)) {
      if (LOCAL_OVERLAY_RE.test(fileItem.rel)) continue
      if (/^evals\/fixtures\//.test(fileItem.rel)) continue
      const text = readFileSync(fileItem.full, 'utf8')
      if (LOCAL_DRIVE_LEAK_RE.test(text)) {
        issues.push({ skillId: id, rule: 'local-path-leak', detail: `Local drive path found in ${fileItem.rel}` })
      }
    }
  }

  return {
    ok: issues.length === 0,
    packageDir: resolvedRoot,
    skillCount: skillDirs.length,
    skillsChecked: skillDirs.map(s => s.id),
    issues,
  }
}
