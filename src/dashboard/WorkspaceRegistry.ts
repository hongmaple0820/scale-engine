// SCALE Engine — Registered Workspace Partition Registry
// 统一管理多项目工作区注册表（~/.scale/workspaces.json）、元数据配置与分区隔离路径解析。

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  isNonProjectSystemPath,
  isPluginInstallPath,
  readRecentWorkspaces,
  rememberWorkspaceDir,
} from '../standards/GovernanceSelfHeal.js'

/** 已注册的业务项目工作区元数据条目。 */
export interface RegisteredWorkspace {
  id: string
  name: string
  projectDir: string
  alias?: string
  memorySpace?: string
  defaultAgent?: string
  defaultChannelId?: string
  pinned?: boolean
  lastOpenedAt: string
  createdAt: string
}

/** 注册工作区时的输入参数。 */
export interface RegisterWorkspaceInput {
  projectDir: string
  name?: string
  alias?: string
  memorySpace?: string
  defaultAgent?: string
  defaultChannelId?: string
  pinned?: boolean
  activate?: boolean
  homeDir?: string
}

/** 更新工作区元数据时的局部补丁。 */
export interface WorkspaceMetadataPatch {
  name?: string
  alias?: string
  memorySpace?: string
  defaultAgent?: string
  defaultChannelId?: string
  pinned?: boolean
}

/** 单个项目工作区的严格隔离存储分区描述。 */
export interface WorkspacePartition {
  workspace: RegisteredWorkspace | null
  projectDir: string | null
  scaleDir: string
  scaleRoot: string | null
  memorySpace: string
  memoryDbPath: string | null
  contentDir: string | null
  reportsDir: string | null
  defaultAgent?: string
  defaultChannelId?: string
}

interface WorkspaceRegistryFile {
  version: 1
  activeWorkspaceId?: string
  workspaces: RegisteredWorkspace[]
}

function getWorkspacesFilePath(homeDir: string): string {
  return join(homeDir, '.scale', 'workspaces.json')
}

function getRecentWorkspacesFilePath(homeDir: string): string {
  return join(homeDir, '.scale', 'recent-workspaces.json')
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function normalizeDirKey(dirPath: string): string {
  const resolved = resolve(dirPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function buildWorkspaceId(projectDir: string): string {
  const slug = basename(resolve(projectDir))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'workspace'
  const hash = createHash('sha256').update(normalizeDirKey(projectDir)).digest('hex').slice(0, 8)
  return `${slug}-${hash}`
}

function cleanOptionalText(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function sortWorkspaces(items: RegisteredWorkspace[]): RegisteredWorkspace[] {
  return [...items].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1
    }
    return b.lastOpenedAt.localeCompare(a.lastOpenedAt)
  })
}

function sanitizeWorkspaceEntry(raw: unknown, homeDir: string): RegisteredWorkspace | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  if (typeof item.projectDir !== 'string' || !item.projectDir.trim()) return null
  const resolvedDir = resolve(item.projectDir)
  if (!isExistingDirectory(resolvedDir) || isNonProjectSystemPath(resolvedDir, homeDir)) return null
  const now = new Date().toISOString()
  return {
    id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : buildWorkspaceId(resolvedDir),
    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : basename(resolvedDir) || 'workspace',
    projectDir: resolvedDir,
    ...(cleanOptionalText(item.alias as string | undefined) ? { alias: cleanOptionalText(item.alias as string | undefined) } : {}),
    ...(cleanOptionalText(item.memorySpace as string | undefined) ? { memorySpace: cleanOptionalText(item.memorySpace as string | undefined) } : {}),
    ...(cleanOptionalText(item.defaultAgent as string | undefined) ? { defaultAgent: cleanOptionalText(item.defaultAgent as string | undefined) } : {}),
    ...(cleanOptionalText(item.defaultChannelId as string | undefined) ? { defaultChannelId: cleanOptionalText(item.defaultChannelId as string | undefined) } : {}),
    ...(typeof item.pinned === 'boolean' ? { pinned: item.pinned } : {}),
    lastOpenedAt: typeof item.lastOpenedAt === 'string' && item.lastOpenedAt ? item.lastOpenedAt : now,
    createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : now,
  }
}

function readRegistryFile(homeDir: string): WorkspaceRegistryFile {
  const filePath = getWorkspacesFilePath(homeDir)
  if (!existsSync(filePath)) return { version: 1, workspaces: [] }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<WorkspaceRegistryFile>
    const rawList = Array.isArray(parsed.workspaces) ? parsed.workspaces : []
    const dedup = new Map<string, RegisteredWorkspace>()
    for (const raw of rawList) {
      const entry = sanitizeWorkspaceEntry(raw, homeDir)
      if (!entry) continue
      const key = normalizeDirKey(entry.projectDir)
      if (!dedup.has(key)) dedup.set(key, entry)
    }
    const workspaces = sortWorkspaces(Array.from(dedup.values()))
    const activeId = typeof parsed.activeWorkspaceId === 'string' ? parsed.activeWorkspaceId : undefined
    const validActive = activeId && workspaces.some(w => w.id === activeId) ? activeId : undefined
    return { version: 1, ...(validActive ? { activeWorkspaceId: validActive } : {}), workspaces }
  } catch {
    return { version: 1, workspaces: [] }
  }
}

function writeRegistryFile(homeDir: string, data: WorkspaceRegistryFile): void {
  const filePath = getWorkspacesFilePath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({
    version: 1,
    ...(data.activeWorkspaceId ? { activeWorkspaceId: data.activeWorkspaceId } : {}),
    workspaces: sortWorkspaces(data.workspaces),
  }, null, 2), 'utf-8')
}

function findWorkspaceIndex(list: RegisteredWorkspace[], idOrDir: string): number {
  const needle = idOrDir.trim()
  if (!needle) return -1
  const byId = list.findIndex(w => w.id === needle)
  if (byId >= 0) return byId
  const key = normalizeDirKey(needle)
  return list.findIndex(w => normalizeDirKey(w.projectDir) === key)
}

function removeFromRecentWorkspaces(projectDir: string, homeDir: string): void {
  const recentPath = getRecentWorkspacesFilePath(homeDir)
  if (!existsSync(recentPath)) return
  const key = normalizeDirKey(projectDir)
  const filtered = readRecentWorkspaces(homeDir).filter(dir => normalizeDirKey(dir) !== key)
  writeFileSync(recentPath, JSON.stringify({ version: 1, workspaces: filtered }, null, 2), 'utf-8')
}

/** 列出全部已注册且有效的业务项目工作区（置顶优先，按最近打开时间倒序）。 */
export function listRegisteredWorkspaces(options: { homeDir?: string } = {}): RegisteredWorkspace[] {
  const homeDir = options.homeDir ?? homedir()
  return readRegistryFile(homeDir).workspaces
}

/** 读取当前持久化的激活工作区；若无记录或已失效则返回 null。 */
export function getActiveRegisteredWorkspace(options: { homeDir?: string } = {}): RegisteredWorkspace | null {
  const homeDir = options.homeDir ?? homedir()
  const registry = readRegistryFile(homeDir)
  if (!registry.activeWorkspaceId) return null
  return registry.workspaces.find(w => w.id === registry.activeWorkspaceId) ?? null
}

/** 注册或更新业务项目工作区到 `~/.scale/workspaces.json`，自动过滤插件目录与非法路径。 */
export function registerWorkspace(input: RegisterWorkspaceInput): RegisteredWorkspace {
  const homeDir = input.homeDir ?? homedir()
  const rawDir = input.projectDir?.trim()
  if (!rawDir) throw new Error('projectDir is required')
  const resolvedDir = resolve(rawDir)
  if (!isExistingDirectory(resolvedDir)) {
    throw new Error(`工作区目录不存在: ${resolvedDir}`)
  }
  if (isPluginInstallPath(resolvedDir)) {
    throw new Error(`不可将插件安装目录设为工作区: ${resolvedDir}`)
  }
  if (isNonProjectSystemPath(resolvedDir, homeDir)) {
    throw new Error(`不可将用户家目录或系统根目录设为工作区: ${resolvedDir}`)
  }

  rememberWorkspaceDir(resolvedDir, homeDir)
  const registry = readRegistryFile(homeDir)
  const now = new Date().toISOString()
  const idx = findWorkspaceIndex(registry.workspaces, resolvedDir)
  const existing = idx >= 0 ? registry.workspaces[idx] : undefined
  const id = existing?.id ?? buildWorkspaceId(resolvedDir)

  const nextEntry: RegisteredWorkspace = {
    id,
    name: cleanOptionalText(input.name) ?? existing?.name ?? (basename(resolvedDir) || 'workspace'),
    projectDir: resolvedDir,
    ...(cleanOptionalText(input.alias) ?? existing?.alias ? { alias: cleanOptionalText(input.alias) ?? existing?.alias } : {}),
    ...(cleanOptionalText(input.memorySpace) ?? existing?.memorySpace ? { memorySpace: cleanOptionalText(input.memorySpace) ?? existing?.memorySpace } : {}),
    ...(cleanOptionalText(input.defaultAgent) ?? existing?.defaultAgent ? { defaultAgent: cleanOptionalText(input.defaultAgent) ?? existing?.defaultAgent } : {}),
    ...(cleanOptionalText(input.defaultChannelId) ?? existing?.defaultChannelId ? { defaultChannelId: cleanOptionalText(input.defaultChannelId) ?? existing?.defaultChannelId } : {}),
    ...(typeof input.pinned === 'boolean' ? { pinned: input.pinned } : existing?.pinned !== undefined ? { pinned: existing.pinned } : {}),
    lastOpenedAt: now,
    createdAt: existing?.createdAt ?? now,
  }

  const nextList = idx >= 0
    ? registry.workspaces.map((item, i) => (i === idx ? nextEntry : item))
    : [nextEntry, ...registry.workspaces]
  const shouldActivate = input.activate === true || (!registry.activeWorkspaceId && input.activate !== false)

  writeRegistryFile(homeDir, {
    version: 1,
    activeWorkspaceId: shouldActivate ? nextEntry.id : registry.activeWorkspaceId,
    workspaces: nextList,
  })
  return nextEntry
}

/** 切换当前激活的工作区并刷新最近访问时间；传入 null 时清空激活状态。 */
export function setActiveRegisteredWorkspace(
  idOrProjectDir: string | null,
  options: { homeDir?: string } = {},
): RegisteredWorkspace | null {
  const homeDir = options.homeDir ?? homedir()
  const registry = readRegistryFile(homeDir)
  if (!idOrProjectDir || !idOrProjectDir.trim()) {
    writeRegistryFile(homeDir, { version: 1, workspaces: registry.workspaces })
    return null
  }

  const idx = findWorkspaceIndex(registry.workspaces, idOrProjectDir)
  if (idx < 0) {
    const candidate = resolve(idOrProjectDir)
    if (isExistingDirectory(candidate) && !isNonProjectSystemPath(candidate, homeDir)) {
      return registerWorkspace({ projectDir: candidate, activate: true, homeDir })
    }
    throw new Error(`未找到目标工作区: ${idOrProjectDir}`)
  }

  const target = registry.workspaces[idx]
  const updated: RegisteredWorkspace = { ...target, lastOpenedAt: new Date().toISOString() }
  const nextList = registry.workspaces.map((item, i) => (i === idx ? updated : item))
  rememberWorkspaceDir(updated.projectDir, homeDir)
  writeRegistryFile(homeDir, {
    version: 1,
    activeWorkspaceId: updated.id,
    workspaces: nextList,
  })
  return updated
}

/** 从注册表与最近工作区列表中移除指定项目；若移除的是当前激活项目则自动回落。 */
export function removeRegisteredWorkspace(
  idOrProjectDir: string,
  options: { homeDir?: string } = {},
): { removed: boolean; workspaces: RegisteredWorkspace[]; activeWorkspace: RegisteredWorkspace | null } {
  const homeDir = options.homeDir ?? homedir()
  const registry = readRegistryFile(homeDir)
  const idx = findWorkspaceIndex(registry.workspaces, idOrProjectDir)
  if (idx < 0) {
    return {
      removed: false,
      workspaces: registry.workspaces,
      activeWorkspace: getActiveRegisteredWorkspace({ homeDir }),
    }
  }

  const target = registry.workspaces[idx]
  const nextList = sortWorkspaces(registry.workspaces.filter((_, i) => i !== idx))
  const nextActiveId = registry.activeWorkspaceId === target.id
    ? nextList[0]?.id
    : registry.activeWorkspaceId

  removeFromRecentWorkspaces(target.projectDir, homeDir)
  writeRegistryFile(homeDir, {
    version: 1,
    ...(nextActiveId ? { activeWorkspaceId: nextActiveId } : {}),
    workspaces: nextList,
  })
  return {
    removed: true,
    workspaces: nextList,
    activeWorkspace: nextActiveId ? nextList.find(w => w.id === nextActiveId) ?? null : null,
  }
}

/** 更新已注册工作区的名称、别名、记忆空间、默认 Agent、默认通道或置顶状态。 */
export function updateWorkspaceMetadata(
  idOrProjectDir: string,
  patch: WorkspaceMetadataPatch,
  options: { homeDir?: string } = {},
): RegisteredWorkspace {
  const homeDir = options.homeDir ?? homedir()
  const registry = readRegistryFile(homeDir)
  const idx = findWorkspaceIndex(registry.workspaces, idOrProjectDir)
  if (idx < 0) throw new Error(`未找到目标工作区: ${idOrProjectDir}`)

  const current = registry.workspaces[idx]
  const next: RegisteredWorkspace = {
    ...current,
    ...(patch.name !== undefined && patch.name.trim() ? { name: patch.name.trim() } : {}),
    ...(typeof patch.pinned === 'boolean' ? { pinned: patch.pinned } : {}),
  }

  applyOptionalMetadataField(next, 'alias', patch.alias)
  applyOptionalMetadataField(next, 'memorySpace', patch.memorySpace)
  applyOptionalMetadataField(next, 'defaultAgent', patch.defaultAgent)
  applyOptionalMetadataField(next, 'defaultChannelId', patch.defaultChannelId)

  const nextList = registry.workspaces.map((item, i) => (i === idx ? next : item))
  writeRegistryFile(homeDir, {
    version: 1,
    ...(registry.activeWorkspaceId ? { activeWorkspaceId: registry.activeWorkspaceId } : {}),
    workspaces: nextList,
  })
  return next
}

function applyOptionalMetadataField(
  target: RegisteredWorkspace,
  key: 'alias' | 'memorySpace' | 'defaultAgent' | 'defaultChannelId',
  value: string | undefined,
): void {
  if (value === undefined) return
  const cleaned = cleanOptionalText(value)
  if (cleaned) target[key] = cleaned
  else delete target[key]
}

/** 解析工作区对应的严格隔离目录分区（记忆库、文档、内容创作与工作流报告路径）。 */
export function resolveWorkspacePartition(
  workspaceOrDir?: RegisteredWorkspace | string | null,
  options: { homeDir?: string; scaleDir?: string } = {},
): WorkspacePartition {
  const homeDir = options.homeDir ?? homedir()
  const scaleDir = options.scaleDir ?? '.scale'
  const resolved = resolvePartitionTarget(workspaceOrDir, homeDir)

  if (!resolved.projectDir) {
    return {
      workspace: null,
      projectDir: null,
      scaleDir,
      scaleRoot: null,
      memorySpace: 'default',
      memoryDbPath: null,
      contentDir: null,
      reportsDir: null,
    }
  }

  const scaleRoot = isAbsolute(scaleDir) ? scaleDir : join(resolved.projectDir, scaleDir)
  const ws = resolved.workspace
  return {
    workspace: ws,
    projectDir: resolved.projectDir,
    scaleDir,
    scaleRoot,
    memorySpace: ws?.memorySpace ?? ws?.id ?? buildWorkspaceId(resolved.projectDir),
    memoryDbPath: join(scaleRoot, 'memory', 'brain.sqlite'),
    contentDir: join(scaleRoot, 'content'),
    reportsDir: join(scaleRoot, 'reports', 'workflow'),
    ...(ws?.defaultAgent ? { defaultAgent: ws.defaultAgent } : {}),
    ...(ws?.defaultChannelId ? { defaultChannelId: ws.defaultChannelId } : {}),
  }
}

function resolvePartitionTarget(
  workspaceOrDir: RegisteredWorkspace | string | null | undefined,
  homeDir: string,
): { workspace: RegisteredWorkspace | null; projectDir: string | null } {
  if (workspaceOrDir && typeof workspaceOrDir === 'object') {
    const dir = resolve(workspaceOrDir.projectDir)
    if (!isExistingDirectory(dir) || isNonProjectSystemPath(dir, homeDir)) return { workspace: null, projectDir: null }
    return { workspace: workspaceOrDir, projectDir: dir }
  }
  if (typeof workspaceOrDir === 'string' && workspaceOrDir.trim()) {
    const list = listRegisteredWorkspaces({ homeDir })
    const idx = findWorkspaceIndex(list, workspaceOrDir)
    if (idx >= 0) return { workspace: list[idx], projectDir: list[idx].projectDir }
    const dir = resolve(workspaceOrDir)
    if (isExistingDirectory(dir) && !isNonProjectSystemPath(dir, homeDir)) return { workspace: null, projectDir: dir }
    return { workspace: null, projectDir: null }
  }
  const active = getActiveRegisteredWorkspace({ homeDir })
  return active ? { workspace: active, projectDir: active.projectDir } : { workspace: null, projectDir: null }
}
