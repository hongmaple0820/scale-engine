// SCALE Engine — Dual-Partition Custom Prompt Store & Unified 3-Domain Library
// 提供全局 (~/.scale/prompts/custom.json) 与项目级 (<projectDir>/.scale/prompts/custom.json) 自定义提示词 CRUD、收藏与派生。

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  extractPromptVariables,
  PhasePromptRegistry,
  type PromptDomain,
} from './PhasePromptRegistry.js'
import { getDefaultPromptCatalog } from './PromptCatalog.js'
import { readPromptTelemetryMap, type PromptTelemetrySummary } from './PromptTelemetryStore.js'
import { listVisualVibeTemplates } from './VibeTemplateGallery.js'

/** 自定义提示词存储作用域（全局或当前项目）。 */
export type CustomPromptScope = 'global' | 'project'

/** 提示词库统一条目的来源类型。 */
export type UnifiedPromptSource = 'builtin' | 'global' | 'project'

/** 持久化存储的自定义提示词条目。 */
export interface CustomPromptEntry {
  id: string
  title: string
  description: string
  domain: PromptDomain
  scope: CustomPromptScope
  template: string
  variables: string[]
  tags: string[]
  suggestedSkills: string[]
  estimatedTime?: string
  forkedFrom?: string
  favorite: boolean
  createdAt: string
  updatedAt: string
}

/** 新增或更新自定义提示词的输入参数。 */
export interface SaveCustomPromptInput {
  id?: string
  title: string
  description?: string
  domain?: PromptDomain
  scope?: CustomPromptScope
  template: string
  tags?: string[]
  suggestedSkills?: string[]
  estimatedTime?: string
  forkedFrom?: string
  favorite?: boolean
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}

/** 统一提示词库条目（聚合内置三域与全局/项目自定义模板）。 */
export interface UnifiedPromptItem {
  id: string
  title: string
  description: string
  domain: PromptDomain
  source: UnifiedPromptSource
  category: string
  template: string
  variables: string[]
  tags: string[]
  suggestedSkills: string[]
  estimatedTime: string
  favorite: boolean
  forkedFrom?: string
  updatedAt?: string
  telemetry?: PromptTelemetrySummary
}

/** 统一 4 域提示词库快照。 */
export interface UnifiedPromptLibrarySnapshot {
  generatedAt: string
  items: UnifiedPromptItem[]
  counts: {
    total: number
    engineering: number
    specialist: number
    content: number
    pstack: number
    globalCustom: number
    projectCustom: number
    favorites: number
  }
}

interface CustomPromptFile {
  version: 1
  prompts: Array<Omit<CustomPromptEntry, 'favorite' | 'scope'>>
}

interface FavoritesFile {
  version: 1
  favorites: string[]
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(projectDir, scaleDir ?? '.scale')
}

function globalCustomPromptsPath(homeDir: string): string {
  return join(homeDir, '.scale', 'prompts', 'custom.json')
}

function projectCustomPromptsPath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(resolve(projectDir), scaleDir), 'prompts', 'custom.json')
}

function favoritesFilePath(homeDir: string): string {
  return join(homeDir, '.scale', 'prompts', 'favorites.json')
}

function normalizeDomain(value: unknown, fallback: PromptDomain = 'engineering'): PromptDomain {
  return value === 'engineering' || value === 'specialist' || value === 'content' || value === 'pstack' ? value : fallback
}

function buildPromptId(title: string, scope: CustomPromptScope): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28) || 'prompt'
  const hash = createHash('sha256').update(`${scope}:${title}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 6)
  return `custom-${scope}-${slug}-${hash}`
}

function readPromptFile(filePath: string, scope: CustomPromptScope, favSet: Set<string>): CustomPromptEntry[] {
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<CustomPromptFile>
    if (!Array.isArray(parsed.prompts)) return []
    const now = new Date().toISOString()
    return parsed.prompts
      .filter(p => p && typeof p.id === 'string' && typeof p.title === 'string' && typeof p.template === 'string')
      .map(p => ({
        id: p.id,
        title: p.title,
        description: typeof p.description === 'string' ? p.description : '',
        domain: normalizeDomain(p.domain),
        scope,
        template: p.template,
        variables: Array.isArray(p.variables) ? p.variables.map(String) : extractPromptVariables(p.template),
        tags: Array.isArray(p.tags) ? p.tags.map(String).filter(Boolean) : [],
        suggestedSkills: Array.isArray(p.suggestedSkills) ? p.suggestedSkills.map(String).filter(Boolean) : [],
        ...(typeof p.estimatedTime === 'string' && p.estimatedTime ? { estimatedTime: p.estimatedTime } : {}),
        ...(typeof p.forkedFrom === 'string' && p.forkedFrom ? { forkedFrom: p.forkedFrom } : {}),
        favorite: favSet.has(p.id),
        createdAt: typeof p.createdAt === 'string' && p.createdAt ? p.createdAt : now,
        updatedAt: typeof p.updatedAt === 'string' && p.updatedAt ? p.updatedAt : now,
      }))
  } catch {
    return []
  }
}

function writePromptFile(filePath: string, entries: CustomPromptEntry[]): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const payload: CustomPromptFile = {
    version: 1,
    prompts: entries.map(({ favorite: _fav, scope: _scope, ...rest }) => rest),
  }
  writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8')
}

/** 读取用户收藏的提示词 ID 列表。 */
export function listPromptFavorites(options: { homeDir?: string } = {}): string[] {
  const filePath = favoritesFilePath(options.homeDir ?? homedir())
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<FavoritesFile>
    return Array.isArray(parsed.favorites) ? Array.from(new Set(parsed.favorites.map(String).filter(Boolean))) : []
  } catch {
    return []
  }
}

function writePromptFavorites(homeDir: string, favorites: string[]): string[] {
  const unique = Array.from(new Set(favorites.filter(Boolean)))
  const filePath = favoritesFilePath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, favorites: unique }, null, 2), 'utf-8')
  return unique
}

/** 列出全局与当前项目的自定义提示词列表（支持按 scope 过滤）。 */
export function listCustomPrompts(options: {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
  scope?: CustomPromptScope
} = {}): CustomPromptEntry[] {
  const homeDir = options.homeDir ?? homedir()
  const favSet = new Set(listPromptFavorites({ homeDir }))
  const items: CustomPromptEntry[] = []

  if (!options.scope || options.scope === 'global') {
    items.push(...readPromptFile(globalCustomPromptsPath(homeDir), 'global', favSet))
  }
  if ((!options.scope || options.scope === 'project') && options.projectDir && existsSync(options.projectDir)) {
    items.push(...readPromptFile(projectCustomPromptsPath(options.projectDir, options.scaleDir), 'project', favSet))
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function resolveTargetPromptFile(
  scope: CustomPromptScope,
  homeDir: string,
  projectDir: string | null | undefined,
  scaleDir?: string,
): string {
  if (scope === 'project') {
    if (!projectDir || !projectDir.trim() || !existsSync(projectDir)) {
      throw new Error('保存项目级提示词需要有效的 projectDir')
    }
    return projectCustomPromptsPath(projectDir, scaleDir)
  }
  return globalCustomPromptsPath(homeDir)
}

/** 新增或更新自定义提示词（支持全局 ~/.scale/prompts/custom.json 与项目 .scale/prompts/custom.json 双分区）。 */
export function saveCustomPrompt(input: SaveCustomPromptInput): CustomPromptEntry {
  const title = input.title.trim()
  const template = input.template.trim()
  if (!title || !template) throw new Error('title and template are required')

  const homeDir = input.homeDir ?? homedir()
  const scope: CustomPromptScope = input.scope === 'project' ? 'project' : 'global'
  const filePath = resolveTargetPromptFile(scope, homeDir, input.projectDir, input.scaleDir)
  const favSet = new Set(listPromptFavorites({ homeDir }))
  const current = readPromptFile(filePath, scope, favSet)
  const id = input.id?.trim() || buildPromptId(title, scope)
  const existing = current.find(p => p.id === id)
  const now = new Date().toISOString()

  if (typeof input.favorite === 'boolean') {
    togglePromptFavorite({ promptId: id, favorite: input.favorite, homeDir })
  }
  const latestFav = typeof input.favorite === 'boolean' ? input.favorite : favSet.has(id)

  const entry: CustomPromptEntry = {
    id,
    title,
    description: input.description?.trim() || existing?.description || '自定义提示词模板',
    domain: normalizeDomain(input.domain, existing?.domain ?? 'engineering'),
    scope,
    template,
    variables: extractPromptVariables(template),
    tags: Array.isArray(input.tags) ? input.tags.map(t => t.trim()).filter(Boolean) : (existing?.tags ?? []),
    suggestedSkills: Array.isArray(input.suggestedSkills)
      ? input.suggestedSkills.map(s => s.trim()).filter(Boolean)
      : (existing?.suggestedSkills ?? []),
    ...(input.estimatedTime?.trim() ?? existing?.estimatedTime
      ? { estimatedTime: input.estimatedTime?.trim() ?? existing?.estimatedTime }
      : {}),
    ...(input.forkedFrom?.trim() ?? existing?.forkedFrom
      ? { forkedFrom: input.forkedFrom?.trim() ?? existing?.forkedFrom }
      : {}),
    favorite: latestFav,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }

  const next = existing ? current.map(p => (p.id === id ? entry : p)) : [entry, ...current]
  writePromptFile(filePath, next)
  return entry
}

/** 删除指定 ID 的自定义提示词（可指定 scope 或自动按项目/全局定位）。 */
export function deleteCustomPrompt(options: {
  id: string
  scope?: CustomPromptScope
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}): { removed: boolean; id: string } {
  const id = options.id.trim()
  if (!id) throw new Error('prompt id is required')
  const homeDir = options.homeDir ?? homedir()
  const favSet = new Set(listPromptFavorites({ homeDir }))
  const targets: Array<{ scope: CustomPromptScope; path: string }> = []

  if (!options.scope || options.scope === 'project') {
    if (options.projectDir && existsSync(options.projectDir)) {
      targets.push({ scope: 'project', path: projectCustomPromptsPath(options.projectDir, options.scaleDir) })
    }
  }
  if (!options.scope || options.scope === 'global') {
    targets.push({ scope: 'global', path: globalCustomPromptsPath(homeDir) })
  }

  for (const target of targets) {
    const current = readPromptFile(target.path, target.scope, favSet)
    const next = current.filter(p => p.id !== id)
    if (next.length !== current.length) {
      writePromptFile(target.path, next)
      return { removed: true, id }
    }
  }
  return { removed: false, id }
}

/** 切换任意内置或自定义提示词的收藏状态。 */
export function togglePromptFavorite(options: {
  promptId: string
  favorite?: boolean
  homeDir?: string
}): { promptId: string; favorite: boolean; favorites: string[] } {
  const promptId = options.promptId.trim()
  if (!promptId) throw new Error('promptId is required')
  const homeDir = options.homeDir ?? homedir()
  const current = listPromptFavorites({ homeDir })
  const exists = current.includes(promptId)
  const nextState = typeof options.favorite === 'boolean' ? options.favorite : !exists
  const nextList = nextState ? [...current, promptId] : current.filter(id => id !== promptId)
  const favorites = writePromptFavorites(homeDir, nextList)
  return { promptId, favorite: nextState, favorites }
}

/** 将内置工程或专家/内容提示词模板派生为可编辑的自定义模板。 */
export function forkBuiltinPrompt(options: {
  builtinId: string
  scope?: CustomPromptScope
  title?: string
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}): CustomPromptEntry {
  const builtinId = options.builtinId.trim()
  if (!builtinId) throw new Error('builtinId is required')
  const homeDir = options.homeDir ?? homedir()
  const registry = new PhasePromptRegistry(options.projectDir ?? '.')
  const phaseTpl = registry.getPrompt(builtinId)
  if (phaseTpl) {
    return saveCustomPrompt({
      title: options.title?.trim() || `${phaseTpl.name}（自定义副本）`,
      description: phaseTpl.description,
      domain: phaseTpl.domain ?? 'engineering',
      scope: options.scope ?? 'global',
      template: phaseTpl.template,
      tags: [...(phaseTpl.tags ?? []), 'forked'],
      suggestedSkills: phaseTpl.suggestedSkills ?? [],
      estimatedTime: phaseTpl.estimatedTime,
      forkedFrom: phaseTpl.id,
      homeDir,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
    })
  }
  const vibeTpl = listVisualVibeTemplates().find(t => t.id === builtinId)
  if (vibeTpl) {
    return saveCustomPrompt({
      title: options.title?.trim() || `${vibeTpl.title}（自定义副本）`,
      description: vibeTpl.scenario,
      domain: vibeTpl.domain ?? 'specialist',
      scope: options.scope ?? 'global',
      template: vibeTpl.copyPrompt,
      tags: [...(vibeTpl.tags ?? vibeTpl.bestFor), 'forked'],
      suggestedSkills: vibeTpl.suggestedSkills,
      estimatedTime: vibeTpl.estimatedTime,
      forkedFrom: vibeTpl.id,
      homeDir,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
    })
  }
  const catalogTpl = getDefaultPromptCatalog().get(builtinId)
  if (!catalogTpl) throw new Error(`未找到内置提示词模板: ${builtinId}`)
  return saveCustomPrompt({
    title: options.title?.trim() || `${catalogTpl.title}（自定义副本）`,
    description: catalogTpl.scenario,
    domain: catalogTpl.domain ?? (catalogTpl.kind === 'pstack' ? 'pstack' : catalogTpl.kind === 'content' ? 'content' : 'specialist'),
    scope: options.scope ?? 'global',
    template: catalogTpl.body,
    tags: [...(catalogTpl.tags ?? catalogTpl.bestFor), 'forked'],
    suggestedSkills: catalogTpl.suggestedSkills,
    estimatedTime: catalogTpl.estimatedTime,
    forkedFrom: catalogTpl.id,
    homeDir,
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
  })
}

/** 聚合内置 4 域提示词与全局/项目自定义提示词，构建 Studio 统一提示词库快照。 */
export function buildUnifiedPromptLibrary(options: {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
} = {}): UnifiedPromptLibrarySnapshot {
  const homeDir = options.homeDir ?? homedir()
  const favSet = new Set(listPromptFavorites({ homeDir }))
  const telemetryMap = readPromptTelemetryMap({
    homeDir,
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
  })
  const registry = new PhasePromptRegistry(options.projectDir ?? '.')
  const phaseItems: UnifiedPromptItem[] = registry.listPrompts()
    .filter(p => !p.id.startsWith('project:') && !p.id.startsWith('global:'))
    .map(p => ({
      id: p.id,
      title: p.name,
      description: p.description,
      domain: p.domain ?? 'engineering',
      source: 'builtin',
      category: `phase:${p.phase}`,
      template: p.template,
      variables: p.variables ?? extractPromptVariables(p.template),
      tags: p.tags ?? [p.phase],
      suggestedSkills: p.suggestedSkills ?? [],
      estimatedTime: p.estimatedTime,
      favorite: favSet.has(p.id),
      ...(telemetryMap[p.id] ? { telemetry: telemetryMap[p.id] } : {}),
    }))

  const vibeItems: UnifiedPromptItem[] = listVisualVibeTemplates().map(t => ({
    id: t.id,
    title: t.title,
    description: t.scenario,
    domain: t.domain ?? 'specialist',
    source: 'builtin',
    category: `${t.domain ?? 'specialist'}:${t.phase}`,
    template: t.copyPrompt,
    variables: extractPromptVariables(t.copyPrompt),
    tags: t.tags ?? t.bestFor,
    suggestedSkills: t.suggestedSkills,
    estimatedTime: t.estimatedTime ?? '15-20 min',
    favorite: favSet.has(t.id),
    ...(telemetryMap[t.id] ? { telemetry: telemetryMap[t.id] } : {}),
  }))

  const pstackItems: UnifiedPromptItem[] = getDefaultPromptCatalog().list('pstack').map(t => ({
    id: t.id,
    title: t.title,
    description: t.scenario,
    domain: 'pstack',
    source: 'builtin',
    category: `pstack:${t.phase}`,
    template: t.body,
    variables: extractPromptVariables(t.body),
    tags: Array.from(new Set(['pstack', ...(t.tags ?? []), ...t.bestFor])),
    suggestedSkills: t.suggestedSkills,
    estimatedTime: t.estimatedTime,
    favorite: favSet.has(t.id),
    ...(telemetryMap[t.id] ? { telemetry: telemetryMap[t.id] } : {}),
  }))

  const customItems: UnifiedPromptItem[] = listCustomPrompts({
    homeDir,
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
  }).map(c => ({
    id: c.id,
    title: c.title,
    description: c.description,
    domain: c.domain,
    source: c.scope,
    category: `custom:${c.scope}`,
    template: c.template,
    variables: c.variables,
    tags: c.tags,
    suggestedSkills: c.suggestedSkills,
    estimatedTime: c.estimatedTime ?? 'custom',
    favorite: c.favorite,
    ...(c.forkedFrom ? { forkedFrom: c.forkedFrom } : {}),
    updatedAt: c.updatedAt,
    ...(telemetryMap[c.id] ? { telemetry: telemetryMap[c.id] } : {}),
  }))

  const items = [...customItems, ...pstackItems, ...phaseItems, ...vibeItems]
  return {
    generatedAt: new Date().toISOString(),
    items,
    counts: {
      total: items.length,
      engineering: items.filter(i => i.domain === 'engineering').length,
      specialist: items.filter(i => i.domain === 'specialist').length,
      content: items.filter(i => i.domain === 'content').length,
      pstack: items.filter(i => i.domain === 'pstack').length,
      globalCustom: customItems.filter(i => i.source === 'global').length,
      projectCustom: customItems.filter(i => i.source === 'project').length,
      favorites: items.filter(i => i.favorite).length,
    },
  }
}
