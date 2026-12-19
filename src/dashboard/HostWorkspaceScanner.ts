// SCALE Engine — Host-Isolated Workspace & Session Scanner
// 按宿主平台精确隔离扫描（Antigravity / DSH / Claude Code / Codex / VS Code / Cursor / Trae / Windsurf / Zed），
// 解析各宿主真实工作区与会话摘要，禁止打开 Windows .lock 锁定文件。

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import type {
  AgentHostId,
  AgentHostKind,
  DiscoveredHostWorkspace,
  HostDiscoverySnapshot,
  HostSessionSummary,
  HostWorkspaceGroup,
  HostWorkspaceSourceId,
} from '../shared/hostDiscoveryTypes.js'

export type {
  AgentHostId,
  AgentHostKind,
  DiscoveredHostWorkspace,
  HostDiscoverySnapshot,
  HostSessionSummary,
  HostWorkspaceGroup,
  HostWorkspaceSourceId,
}

/** 扫描本机宿主工作区时的可选参数。 */
export interface ScanHostWorkspacesOptions {
  homeDir?: string
  appDataDir?: string
  registeredDirs?: string[]
  currentProjectDir?: string
  limit?: number
  env?: NodeJS.ProcessEnv
  forceRefresh?: boolean
}

const HOST_DISCOVERY_CACHE_TTL_MS = 60_000

interface CachedHostRawItem {
  hostId: AgentHostId
  detected: boolean
  workspacePaths: string[]
  sessions: HostSessionSummary[]
}

interface HostDiscoveryCacheEntry {
  savedAt: number
  hosts: CachedHostRawItem[]
}

const hostDiscoveryMemCache = new Map<string, HostDiscoveryCacheEntry>()
let hostDiscoveryInvalidatedAt = 0
let lastHostDiscoverySource: 'memory-cache' | 'disk-cache' | 'live-scan' = 'live-scan'

/** 清空宿主工作区扫描缓存（强制下一次重新探测磁盘与 SQLite 状态）。 */
export function invalidateHostDiscoveryCache(): void {
  hostDiscoveryInvalidatedAt = Date.now()
  hostDiscoveryMemCache.clear()
}

export function getLastHostDiscoverySource(): 'memory-cache' | 'disk-cache' | 'live-scan' {
  return lastHostDiscoverySource
}

function hostDiscoveryDiskCachePath(homeDir: string): string {
  return join(homeDir, '.scale', 'cache', 'host-discovery.v1.json')
}

function readHostDiscoveryDiskCache(homeDir: string, cacheKey: string): HostDiscoveryCacheEntry | null {
  const filePath = hostDiscoveryDiskCachePath(homeDir)
  if (!existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as {
      version?: number
      entries?: Record<string, HostDiscoveryCacheEntry>
    }
    const entry = parsed.version === 1 ? parsed.entries?.[cacheKey] : undefined
    if (!entry || !Array.isArray(entry.hosts)) return null
    if (entry.savedAt <= hostDiscoveryInvalidatedAt) return null
    if (Date.now() - entry.savedAt > HOST_DISCOVERY_CACHE_TTL_MS) return null
    return entry
  } catch {
    return null
  }
}

function writeHostDiscoveryDiskCache(homeDir: string, cacheKey: string, entry: HostDiscoveryCacheEntry): void {
  const filePath = hostDiscoveryDiskCachePath(homeDir)
  try {
    let entries: Record<string, HostDiscoveryCacheEntry> = {}
    if (existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as {
          version?: number
          entries?: Record<string, HostDiscoveryCacheEntry>
        }
        if (parsed.version === 1 && parsed.entries) entries = { ...parsed.entries }
      } catch {
        // overwrite corrupted file
      }
    }
    entries[cacheKey] = entry
    mkdirSync(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
    writeFileSync(tmpPath, JSON.stringify({ version: 1, entries }), 'utf-8')
    renameSync(tmpPath, filePath)
  } catch {
    // non-fatal disk cache write failure
  }
}

interface HostMeta {
  hostId: AgentHostId
  displayName: string
  kind: AgentHostKind
}

const HOST_CATALOG: readonly HostMeta[] = [
  { hostId: 'antigravity', displayName: 'Antigravity', kind: 'agent-platform' },
  { hostId: 'dsh', displayName: 'DSH / Claude Desktop', kind: 'agent-platform' },
  { hostId: 'claude-code', displayName: 'Claude Code', kind: 'cli' },
  { hostId: 'codex', displayName: 'Codex CLI', kind: 'cli' },
  { hostId: 'vscode', displayName: 'VS Code', kind: 'ide' },
  { hostId: 'cursor', displayName: 'Cursor', kind: 'ide' },
  { hostId: 'trae', displayName: 'Trae', kind: 'ide' },
  { hostId: 'windsurf', displayName: 'Windsurf', kind: 'ide' },
  { hostId: 'zed', displayName: 'Zed', kind: 'ide' },
]

const HOST_LABEL_MAP: Record<HostWorkspaceSourceId, string> = {
  antigravity: 'Antigravity',
  dsh: 'DSH',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  vscode: 'VS Code',
  cursor: 'Cursor',
  trae: 'Trae',
  windsurf: 'Windsurf',
  agnes: 'Agnes',
  zed: 'Zed',
  cwd: '当前目录',
}

function normalizeKey(p: string): string {
  const norm = resolve(p).replace(/[\\/]+$/, '')
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

function resolveDefaultAppData(homeDir: string): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming')
  }
  if (process.platform === 'darwin') {
    return join(homeDir, 'Library', 'Application Support')
  }
  return join(homeDir, '.config')
}

function isFilteredInternalDir(dirPath: string, homeDir: string): boolean {
  const key = normalizeKey(dirPath)
  if (key === normalizeKey(homeDir)) return true
  if (/^[a-z]:$/i.test(key) || key === '/' || key === '\\') return true
  const unix = key.replace(/\\/g, '/')
  return (
    unix.includes('/.gemini/config/plugins')
    || unix.includes('/.gemini/antigravity/')
    || unix.includes('/.claude/plugins')
    || unix.includes('/.dsh/')
    || unix.includes('/.codex/')
    || unix.includes('/appdata/roaming/code/workspaces')
    || unix.endsWith('/node_modules')
  )
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function isExistingFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile()
  } catch {
    return false
  }
}

/** 解码 `file:///` URI（兼容 Windows 盘符编码与 POSIX 路径）。 */
export function decodeFileUriToPath(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!trimmed.startsWith('file://')) return trimmed
  try {
    let pathname = decodeURIComponent(new URL(trimmed).pathname)
    if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(pathname)) {
      pathname = pathname.slice(1).replace(/\//g, '\\')
    }
    return pathname
  } catch {
    return null
  }
}

function safeReadJson<T>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T
  } catch {
    return null
  }
}

function readHeadBytes(filePath: string, maxBytes = 8192): string {
  let fd: number | null = null
  try {
    fd = openSync(filePath, 'r')
    const buf = Buffer.allocUnsafe(maxBytes)
    const read = readSync(fd, buf, 0, maxBytes, 0)
    return buf.subarray(0, read).toString('utf-8')
  } catch {
    return ''
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd)
      } catch {
        // ignore close failure
      }
    }
  }
}

function expandWorkspaceEntryPaths(raw: string): string[] {
  const decoded = decodeFileUriToPath(raw)
  if (!decoded) return []
  const isWorkspaceFile = /\.(code-workspace)$/i.test(decoded) || /[\\/]workspace\.json$/i.test(decoded)
  if (isWorkspaceFile && isExistingFile(decoded)) {
    const parsed = safeReadJson<{
      folder?: string
      folders?: Array<{ path?: string; uri?: string }>
    }>(decoded)
    if (!parsed) return []
    const baseDir = dirname(decoded)
    const out: string[] = []
    if (parsed.folder) out.push(...expandWorkspaceEntryPaths(parsed.folder))
    for (const f of parsed.folders ?? []) {
      const target = f.path ?? (f.uri ? decodeFileUriToPath(f.uri) : null)
      if (!target) continue
      const resolved = resolve(baseDir, target)
      if (isExistingDirectory(resolved)) out.push(resolved)
    }
    return out
  }
  return isExistingDirectory(decoded) ? [resolve(decoded)] : []
}

function safeIsoFromEpochSec(secStr: string | undefined): string | undefined {
  if (!secStr) return undefined
  const sec = Number(secStr)
  return Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : undefined
}

function safeIsoFromMs(ms: unknown): string | undefined {
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) return new Date(ms).toISOString()
  if (typeof ms === 'string' && ms.trim()) {
    const parsed = Date.parse(ms)
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString()
  }
  return undefined
}

function unescapeJsonFragment(raw: string): string {
  return raw.replace(/\\\\/g, '\\').replace(/\\n/g, '\n').replace(/\\"/g, '"').trim()
}

function extractAntigravityWorkspacesFromHead(head: string): string[] {
  if (!head) return []
  const cleaned = unescapeJsonFragment(head)
  const paths: string[] = []
  const wsMatch = /Workspace:\s*([^\r\n"<]+)/i.exec(cleaned)
  if (wsMatch?.[1]) paths.push(wsMatch[1].trim())
  const activeBlock = /Active Workspaces:\s*\n((?:\s*-\s*[^\r\n]+\n?)+)/i.exec(cleaned)
  if (activeBlock?.[1]) {
    for (const line of activeBlock[1].split(/\r?\n/)) {
      const m = /^\s*-\s*(.+)$/.exec(line)
      if (m?.[1]) paths.push(m[1].trim())
    }
  }
  return paths.filter(p => isExistingDirectory(p)).map(p => resolve(p))
}

interface HostScanCollector {
  detected: boolean
  workspacePaths: string[]
  sessions: HostSessionSummary[]
}

const hostRequire = createRequire(import.meta.url)

function queryReadOnlySqlite(dbPath: string, sql: string): Array<Record<string, unknown>> {
  if (!isExistingFile(dbPath)) return []
  try {
    const sqlite = hostRequire('node:sqlite') as {
      DatabaseSync: new (p: string, opts?: { readOnly?: boolean }) => { prepare: (s: string) => { all: () => Array<Record<string, unknown>> }; close: () => void }
    }
    const db = new sqlite.DatabaseSync(dbPath, { readOnly: true })
    try { return db.prepare(sql).all() } finally { db.close() }
  } catch {
    try {
      const Better = hostRequire('better-sqlite3') as new (p: string, opts?: { readonly?: boolean; fileMustExist?: boolean }) => {
        prepare: (s: string) => { all: () => Array<Record<string, unknown>> }
        close: () => void
      }
      const db = new Better(dbPath, { readonly: true, fileMustExist: true })
      try { return db.prepare(sql).all() } finally { db.close() }
    } catch {
      return []
    }
  }
}

function listFilesNewestFirst(dirPath: string, ext: string, limit: number): Array<{ name: string; fullPath: string; mtimeMs: number }> {
  if (!existsSync(dirPath)) return []
  const items: Array<{ name: string; fullPath: string; mtimeMs: number }> = []
  for (const name of readdirSync(dirPath)) {
    if (!name.endsWith(ext)) continue
    const fullPath = join(dirPath, name)
    try {
      const st = statSync(fullPath)
      if (st.isFile()) items.push({ name, fullPath, mtimeMs: st.mtimeMs })
    } catch {
      // ignore stat failure
    }
  }
  items.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return items.slice(0, limit)
}

function parseAntigravityWorkspaceUris(raw: unknown, homeDir: string): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) return []
    const dirs: string[] = []
    for (const item of arr) {
      if (typeof item !== 'string') continue
      for (const p of expandWorkspaceEntryPaths(item)) {
        if (!isFilteredInternalDir(p, homeDir)) dirs.push(p)
      }
    }
    return dirs
  } catch {
    return []
  }
}

function readAntigravitySqliteSessions(
  agyRoot: string,
  homeDir: string,
  presenceDir: string,
  wsMap: Map<string, string>,
): { sessions: HostSessionSummary[]; seenIds: Set<string> } {
  const rows = queryReadOnlySqlite(
    join(agyRoot, 'conversation_summaries.db'),
    "SELECT conversation_id, title, workspace_uris, status, last_modified_time FROM conversation_summaries WHERE COALESCE(killed, 0) = 0 AND COALESCE(nesting_depth, 0) = 0 AND (parent_conversation_id IS NULL OR parent_conversation_id = '') ORDER BY last_modified_time DESC LIMIT 80",
  )
  const sessions: HostSessionSummary[] = []
  const seenIds = new Set<string>()
  for (const row of rows) {
    const id = typeof row.conversation_id === 'string' ? row.conversation_id : ''
    if (!id || seenIds.has(id)) continue
    seenIds.add(id)
    const dirs = parseAntigravityWorkspaceUris(row.workspace_uris, homeDir)
    for (const d of dirs) wsMap.set(normalizeKey(d), d)
    const wsPath = dirs[0]
    const active = existsSync(join(presenceDir, `${id}.lock`)) || row.status === 'CASCADE_RUN_STATUS_RUNNING'
    const rawTitle = typeof row.title === 'string' ? row.title.trim() : ''
    sessions.push({
      id,
      hostId: 'antigravity',
      title: rawTitle || (wsPath ? basename(wsPath) : `会话 ${id.slice(0, 8)}`),
      ...(wsPath ? { workspacePath: wsPath, workspaceName: basename(wsPath) } : {}),
      active,
      updatedAt: safeIsoFromMs(row.last_modified_time),
    })
  }
  return { sessions, seenIds }
}

function scanAntigravityHost(homeDir: string): HostScanCollector {
  const agyRoot = join(homeDir, '.gemini', 'antigravity')
  if (!existsSync(agyRoot)) return { detected: false, workspacePaths: [], sessions: [] }

  const annDir = join(agyRoot, 'annotations')
  const brainDir = join(agyRoot, 'brain')
  const presenceDir = join(agyRoot, 'presence')
  const workspaceSet = new Map<string, string>()
  const sqlResult = readAntigravitySqliteSessions(agyRoot, homeDir, presenceDir, workspaceSet)
  const sessions = [...sqlResult.sessions]
  const pbFiles = listFilesNewestFirst(annDir, '.pbtxt', 60)

  for (const item of pbFiles) {
    const id = item.name.replace(/\.pbtxt$/, '')
    let rawPb = ''
    try { rawPb = readFileSync(item.fullPath, 'utf-8') } catch { continue }
    const titleMatch = /title:\s*"([^"]*)"/.exec(rawPb)
    const timeMatch = /last_user_view_time:\s*\{\s*seconds:\s*(\d+)/.exec(rawPb)
    const transcriptPath = join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl')
    const dirs = extractAntigravityWorkspacesFromHead(readHeadBytes(transcriptPath, 8192))
      .filter(d => !isFilteredInternalDir(d, homeDir))
    for (const dir of dirs) workspaceSet.set(normalizeKey(dir), dir)
    if (sqlResult.seenIds.has(id)) continue
    const wsPath = dirs[0]
    sessions.push({
      id,
      hostId: 'antigravity',
      title: titleMatch?.[1]?.trim() || (wsPath ? basename(wsPath) : `会话 ${id.slice(0, 8)}`),
      ...(wsPath ? { workspacePath: wsPath, workspaceName: basename(wsPath) } : {}),
      active: existsSync(join(presenceDir, `${id}.lock`)),
      updatedAt: safeIsoFromEpochSec(timeMatch?.[1]) ?? new Date(item.mtimeMs).toISOString(),
    })
  }

  sessions.sort((a, b) => Number(b.active) - Number(a.active) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { detected: true, workspacePaths: [...workspaceSet.values()], sessions: sessions.slice(0, 30) }
}

function resolveDshStorageWorkspaces(dshRoot: string, homeDir: string, wsMap: Map<string, string>): {
  archivedIds: Set<string>
  sessionToWsPath: Map<string, string>
} {
  const archivedIds = new Set<string>()
  const sessionToWsPath = new Map<string, string>()
  const storageJson = safeReadJson<{
    global?: { archivedSessionIds?: string[] }
    tables?: { workspaces?: Record<string, { path?: string; sessionIds?: string[] }> }
  }>(join(dshRoot, 'storages', 'workspace.json'))
  for (const id of storageJson?.global?.archivedSessionIds ?? []) archivedIds.add(id)
  for (const ws of Object.values(storageJson?.tables?.workspaces ?? {})) {
    if (!ws.path || !isExistingDirectory(ws.path) || isFilteredInternalDir(ws.path, homeDir)) continue
    const abs = resolve(ws.path)
    wsMap.set(normalizeKey(abs), abs)
    for (const sid of ws.sessionIds ?? []) sessionToWsPath.set(sid, abs)
  }
  return { archivedIds, sessionToWsPath }
}

function collectDshOverviewSessions(
  dshRoot: string,
  homeDir: string,
  archivedIds: Set<string>,
  sessionToWsPath: Map<string, string>,
): { sessions: HostSessionSummary[]; seenIds: Set<string>; workspacePaths: string[] } {
  const cacheDir = join(dshRoot, 'storages', 'dsh-context', 'overview-cache.v3')
  const sessions: HostSessionSummary[] = []
  const seenIds = new Set<string>()
  const workspaces = new Map<string, string>()
  if (!existsSync(cacheDir)) return { sessions, seenIds, workspacePaths: [] }

  const shards = readdirSync(cacheDir).filter(f => f.startsWith('shard-') && f.endsWith('.json'))
  for (const shard of shards) {
    const parsed = safeReadJson<{ sessions?: Array<Record<string, unknown>> }>(join(cacheDir, shard))
    for (const item of parsed?.sessions ?? []) {
      const mat = item.materialization as { facts?: Record<string, unknown>; values?: Record<string, unknown> } | undefined
      const facts = mat?.facts ?? {}
      if (facts.origin === 'subagent' || facts.parentSession) continue
      const id = typeof facts.id === 'string' ? facts.id : ''
      if (!id || seenIds.has(id) || archivedIds.has(id)) continue
      seenIds.add(id)
      const values = mat?.values ?? {}
      const timeline = values.contextTimeline as { model?: string; provider?: string; lastUser?: string } | undefined
      const listMeta = values.sessionListMetadata as { lastPromptAt?: number } | undefined
      const identity = item.identity as { mtimeMs?: number } | undefined
      const rawCwd = typeof facts.cwd === 'string' ? facts.cwd.trim() : ''
      const resolvedCwd = rawCwd && isExistingDirectory(rawCwd) && !isFilteredInternalDir(rawCwd, homeDir) ? resolve(rawCwd) : undefined
      const wsPath = resolvedCwd ?? sessionToWsPath.get(id)
      if (wsPath) workspaces.set(normalizeKey(wsPath), wsPath)
      const title = typeof values.title === 'string' && values.title.trim()
        ? values.title.trim()
        : (typeof timeline?.lastUser === 'string' ? timeline.lastUser.slice(0, 80) : `DSH 会话 ${id.slice(0, 8)}`)
      sessions.push({
        id,
        hostId: 'dsh',
        title,
        ...(wsPath ? { workspacePath: wsPath, workspaceName: basename(wsPath) } : {}),
        active: false,
        updatedAt: safeIsoFromMs(listMeta?.lastPromptAt ?? identity?.mtimeMs ?? facts.createdAt),
        ...(timeline?.model ? { model: timeline.model } : {}),
        ...(timeline?.provider ? { provider: timeline.provider } : {}),
      })
    }
  }
  return { sessions, seenIds, workspacePaths: [...workspaces.values()] }
}

function scanDshHost(homeDir: string): HostScanCollector {
  const dshRoot = join(homeDir, '.dsh')
  if (!existsSync(dshRoot)) return { detected: false, workspacePaths: [], sessions: [] }

  const wsMap = new Map<string, string>()
  const projJson = safeReadJson<{ projects?: Array<{ workspacePath?: string }> }>(join(dshRoot, 'ai-team', 'desktop', 'projects.json'))
  for (const p of projJson?.projects ?? []) {
    if (p.workspacePath && isExistingDirectory(p.workspacePath) && !isFilteredInternalDir(p.workspacePath, homeDir)) {
      const abs = resolve(p.workspacePath)
      wsMap.set(normalizeKey(abs), abs)
    }
  }
  const storage = resolveDshStorageWorkspaces(dshRoot, homeDir, wsMap)
  const overview = collectDshOverviewSessions(dshRoot, homeDir, storage.archivedIds, storage.sessionToWsPath)
  for (const ws of overview.workspacePaths) wsMap.set(normalizeKey(ws), ws)
  const sessions = [...overview.sessions]

  const projCacheFiles = listFilesNewestFirst(join(dshRoot, 'storages', 'session_projcache', 'sessions'), '.json', 40)
  for (const item of projCacheFiles) {
    const id = item.name.replace(/\.json$/, '')
    if (overview.seenIds.has(id) || storage.archivedIds.has(id)) continue
    const parsed = safeReadJson<{
      record?: { identity?: { cwd?: string; createdAt?: number }; rows?: { turnOutline?: { val?: { turns?: Array<{ prompt?: string }> } } } }
    }>(item.fullPath)
    const cwd = parsed?.record?.identity?.cwd?.trim()
    const resolvedCwd = cwd && isExistingDirectory(cwd) && !isFilteredInternalDir(cwd, homeDir) ? resolve(cwd) : undefined
    const wsPath = resolvedCwd ?? storage.sessionToWsPath.get(id)
    if (wsPath) wsMap.set(normalizeKey(wsPath), wsPath)
    const firstPrompt = parsed?.record?.rows?.turnOutline?.val?.turns?.[0]?.prompt?.trim()
    sessions.push({
      id,
      hostId: 'dsh',
      title: firstPrompt ? firstPrompt.slice(0, 80) : (wsPath ? basename(wsPath) : `DSH 会话 ${id.slice(0, 8)}`),
      ...(wsPath ? { workspacePath: wsPath, workspaceName: basename(wsPath) } : {}),
      active: false,
      updatedAt: safeIsoFromMs(parsed?.record?.identity?.createdAt ?? item.mtimeMs),
    })
  }

  sessions.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { detected: true, workspacePaths: [...wsMap.values()], sessions: sessions.slice(0, 30) }
}

function parseClaudeJsonlMeta(filePath: string, homeDir: string): { cwd?: string; title?: string } {
  const head = readHeadBytes(filePath, 6144)
  if (!head) return {}
  let cwd: string | undefined
  let title: string | undefined
  for (const line of head.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const obj = JSON.parse(line) as { cwd?: string; type?: string; message?: { content?: unknown } }
      if (!cwd && typeof obj.cwd === 'string' && isExistingDirectory(obj.cwd) && !isFilteredInternalDir(obj.cwd, homeDir)) {
        cwd = resolve(obj.cwd)
      }
      if (!title && obj.type === 'user' && obj.message?.content) {
        const raw = typeof obj.message.content === 'string' ? obj.message.content : ''
        if (raw.trim()) title = raw.trim().slice(0, 72)
      }
      if (cwd && title) break
    } catch {
      // ignore truncated jsonl line
    }
  }
  return { cwd, title }
}

function scanClaudeCodeHost(homeDir: string): HostScanCollector {
  const cfgPath = join(homeDir, '.claude.json')
  const projectsDir = join(homeDir, '.claude', 'projects')
  const sessionsDir = join(homeDir, '.claude', 'sessions')
  if (!existsSync(cfgPath) && !existsSync(projectsDir) && !existsSync(sessionsDir)) {
    return { detected: false, workspacePaths: [], sessions: [] }
  }

  const wsMap = new Map<string, string>()
  const cfg = safeReadJson<{ projects?: Record<string, unknown> }>(cfgPath)
  for (const key of Object.keys(cfg?.projects ?? {})) {
    if (isExistingDirectory(key) && !isFilteredInternalDir(key, homeDir)) {
      const abs = resolve(key)
      wsMap.set(normalizeKey(abs), abs)
    }
  }
  const sessions: HostSessionSummary[] = []
  for (const sFile of listFilesNewestFirst(sessionsDir, '.json', 15)) {
    const info = safeReadJson<{ sessionId?: string; cwd?: string; startedAt?: number; name?: string }>(sFile.fullPath)
    if (!info?.sessionId) continue
    const wsPath = info.cwd && isExistingDirectory(info.cwd) && !isFilteredInternalDir(info.cwd, homeDir) ? resolve(info.cwd) : undefined
    if (wsPath) wsMap.set(normalizeKey(wsPath), wsPath)
    sessions.push({
      id: info.sessionId,
      hostId: 'claude-code',
      title: info.name?.trim() || (wsPath ? basename(wsPath) : `Claude 会话 ${info.sessionId.slice(0, 8)}`),
      ...(wsPath ? { workspacePath: wsPath, workspaceName: basename(wsPath) } : {}),
      active: true,
      updatedAt: safeIsoFromMs(info.startedAt ?? sFile.mtimeMs),
    })
  }
  if (existsSync(projectsDir)) {
    for (const entry of readdirSync(projectsDir, { withFileTypes: true }).slice(0, 25)) {
      if (!entry.isDirectory()) continue
      for (const jf of listFilesNewestFirst(join(projectsDir, entry.name), '.jsonl', 6)) {
        const meta = parseClaudeJsonlMeta(jf.fullPath, homeDir)
        if (meta.cwd) wsMap.set(normalizeKey(meta.cwd), meta.cwd)
        sessions.push({
          id: jf.name.replace(/\.jsonl$/, ''),
          hostId: 'claude-code',
          title: meta.title || (meta.cwd ? basename(meta.cwd) : `Claude 会话 (${entry.name})`),
          ...(meta.cwd ? { workspacePath: meta.cwd, workspaceName: basename(meta.cwd) } : {}),
          active: false,
          updatedAt: new Date(jf.mtimeMs).toISOString(),
        })
      }
    }
  }
  sessions.sort((a, b) => Number(b.active) - Number(a.active) || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
  return { detected: true, workspacePaths: [...wsMap.values()], sessions: sessions.slice(0, 25) }
}

function collectCodexSessionFiles(dir: string, depth: number, out: Array<{ name: string; fullPath: string; mtimeMs: number }>): void {
  if (depth > 3 || !existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) collectCodexSessionFiles(full, depth + 1, out)
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      try { out.push({ name: entry.name, fullPath: full, mtimeMs: statSync(full).mtimeMs }) } catch { /* ignore */ }
    }
  }
}

function parseCodexSessionMeta(filePath: string, homeDir: string): { id?: string; cwd?: string; timestamp?: string } {
  const head = readHeadBytes(filePath, 4096)
  for (const line of head.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const obj = JSON.parse(line) as { type?: string; payload?: { id?: string; cwd?: string; timestamp?: string } }
      if (obj.type === 'session_meta' && obj.payload) {
        const raw = obj.payload.cwd
        const cwd = raw && isExistingDirectory(raw) && !isFilteredInternalDir(raw, homeDir) ? resolve(raw) : undefined
        return { id: obj.payload.id, cwd, timestamp: obj.payload.timestamp }
      }
    } catch {
      // ignore invalid jsonl line
    }
  }
  return {}
}

function scanCodexHost(homeDir: string): HostScanCollector {
  const codexRoot = join(homeDir, '.codex')
  if (!existsSync(codexRoot)) return { detected: false, workspacePaths: [], sessions: [] }

  const wsMap = new Map<string, string>()
  const cfgPath = join(codexRoot, 'config.toml')
  if (existsSync(cfgPath)) {
    try {
      const toml = readFileSync(cfgPath, 'utf-8')
      for (const m of toml.matchAll(/^\[projects\.["']([^"']+)["']\]/gm)) {
        const raw = m[1].replace(/\\\\/g, '\\')
        if (isExistingDirectory(raw) && !isFilteredInternalDir(raw, homeDir)) {
          const abs = resolve(raw)
          wsMap.set(normalizeKey(abs), abs)
        }
      }
    } catch { /* ignore unreadable codex config */ }
  }
  const files: Array<{ name: string; fullPath: string; mtimeMs: number }> = []
  collectCodexSessionFiles(join(codexRoot, 'sessions'), 0, files)
  files.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const sessions: HostSessionSummary[] = []
  for (const sf of files.slice(0, 20)) {
    const meta = parseCodexSessionMeta(sf.fullPath, homeDir)
    if (meta.cwd) wsMap.set(normalizeKey(meta.cwd), meta.cwd)
    const sid = meta.id ?? sf.name.replace(/\.jsonl$/, '')
    sessions.push({
      id: sid,
      hostId: 'codex',
      title: meta.cwd ? `Codex · ${basename(meta.cwd)}` : `Codex 会话 ${sid.slice(0, 8)}`,
      ...(meta.cwd ? { workspacePath: meta.cwd, workspaceName: basename(meta.cwd) } : {}),
      active: false,
      updatedAt: safeIsoFromMs(meta.timestamp) ?? new Date(sf.mtimeMs).toISOString(),
    })
  }
  return { detected: true, workspacePaths: [...wsMap.values()], sessions }
}

function collectIdeStorageCandidates(userDir: string): string[] {
  const out: string[] = []
  const storageJson = safeReadJson<{
    profileAssociations?: { workspaces?: Record<string, unknown> }
    openedPathsList?: { workspaces3?: string[] }
    backupWorkspaces?: { folders?: Array<{ folderUri?: string }> }
  }>(join(userDir, 'globalStorage', 'storage.json'))
  if (storageJson) {
    for (const uri of Object.keys(storageJson.profileAssociations?.workspaces ?? {})) out.push(uri)
    for (const uri of storageJson.openedPathsList?.workspaces3 ?? []) out.push(uri)
    for (const f of storageJson.backupWorkspaces?.folders ?? []) {
      if (f.folderUri) out.push(f.folderUri)
    }
  }
  const wsStorageDir = join(userDir, 'workspaceStorage')
  if (existsSync(wsStorageDir)) {
    for (const entry of readdirSync(wsStorageDir, { withFileTypes: true }).slice(0, 80)) {
      if (!entry.isDirectory()) continue
      const ws = safeReadJson<{ folder?: string; workspace?: string }>(join(wsStorageDir, entry.name, 'workspace.json'))
      if (ws?.folder) out.push(ws.folder)
      if (ws?.workspace) out.push(ws.workspace)
    }
  }
  return out
}

function scanDesktopIdeHost(appDataDir: string, homeDir: string, folderNames: string[]): HostScanCollector {
  let detected = false
  const wsMap = new Map<string, string>()
  for (const name of folderNames) {
    const userDir = join(appDataDir, name, 'User')
    if (!existsSync(userDir)) continue
    detected = true
    for (const raw of collectIdeStorageCandidates(userDir)) {
      for (const expanded of expandWorkspaceEntryPaths(raw)) {
        if (!isFilteredInternalDir(expanded, homeDir)) wsMap.set(normalizeKey(expanded), expanded)
      }
    }
  }
  return { detected, workspacePaths: [...wsMap.values()], sessions: [] }
}

function scanSingleHost(hostId: AgentHostId, homeDir: string, appDataDir: string): HostScanCollector {
  if (hostId === 'antigravity') return scanAntigravityHost(homeDir)
  if (hostId === 'dsh') return scanDshHost(homeDir)
  if (hostId === 'claude-code') return scanClaudeCodeHost(homeDir)
  if (hostId === 'codex') return scanCodexHost(homeDir)
  if (hostId === 'vscode') return scanDesktopIdeHost(appDataDir, homeDir, ['Code', 'Code - Insiders'])
  if (hostId === 'cursor') return scanDesktopIdeHost(appDataDir, homeDir, ['Cursor'])
  if (hostId === 'trae') return scanDesktopIdeHost(appDataDir, homeDir, ['Trae', 'Trae CN'])
  if (hostId === 'windsurf') return scanDesktopIdeHost(appDataDir, homeDir, ['Windsurf'])
  return { detected: false, workspacePaths: [], sessions: [] }
}

/** 识别当前工具会话运行所在的宿主平台（基于进程环境变量，不猜臆）。 */
export function detectCurrentAgentHost(env: NodeJS.ProcessEnv = process.env): AgentHostId | 'unknown' {
  if (env.ANTIGRAVITY_LS_ADDRESS || env.ANTIGRAVITY_CSRF_TOKEN || env.ANTIGRAVITY_HOME || env.GEMINI_CLI) {
    return 'antigravity'
  }
  if (env.DSH_HOME || env.DSH_SESSION_ID || env.DSH_AI_TEAM_SESSION) return 'dsh'
  if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT || env.CLAUDE_PROJECT_DIR) return 'claude-code'
  if (env.CODEX_HOME || env.CODEX_SANDBOX || env.CODEX_CI) return 'codex'
  if (env.TERM_PROGRAM === 'vscode' || env.VSCODE_IPC_HOOK) return 'vscode'
  return 'unknown'
}

function buildWorkspaceEntry(
  projectDir: string,
  sources: HostWorkspaceSourceId[],
  registeredKeys: Set<string>,
  currentKey: string | null,
  sessions: HostSessionSummary[],
): DiscoveredHostWorkspace {
  const key = normalizeKey(projectDir)
  const matching = sessions.filter(s => s.workspacePath && normalizeKey(s.workspacePath) === key)
  const lastActiveAt = matching.map(s => s.updatedAt).filter(Boolean).sort().pop()
  return {
    projectDir,
    name: basename(projectDir) || projectDir,
    sources,
    sourceLabels: sources.map(s => HOST_LABEL_MAP[s] ?? s),
    hasGit: existsSync(join(projectDir, '.git')),
    hasScale: existsSync(join(projectDir, '.scale')),
    registered: registeredKeys.has(key),
    isCurrent: currentKey === key,
    ...(matching.length > 0 ? {
      sessionCount: matching.length,
      activeSessionCount: matching.filter(s => s.active).length,
    } : {}),
    ...(lastActiveAt ? { lastActiveAt } : {}),
  }
}

/**
 * 按 Agent 平台与 IDE 宿主隔离扫描全部本机工作区与原生会话，返回分组后的 `HostDiscoverySnapshot`。
 */
export function scanHostDiscovery(options: ScanHostWorkspacesOptions = {}): HostDiscoverySnapshot {
  const homeDir = resolve(options.homeDir ?? homedir())
  const appDataDir = resolve(options.appDataDir ?? resolveDefaultAppData(homeDir))
  const registeredKeys = new Set((options.registeredDirs ?? []).filter(Boolean).map(normalizeKey))
  const currentKey = options.currentProjectDir ? normalizeKey(options.currentProjectDir) : null
  const currentHostId = detectCurrentAgentHost(options.env)
  const cacheKey = `${normalizeKey(homeDir)}|${normalizeKey(appDataDir)}`

  let rawHosts: CachedHostRawItem[] | null = null
  if (!options.forceRefresh) {
    const mem = hostDiscoveryMemCache.get(cacheKey)
    if (mem && Date.now() - mem.savedAt <= HOST_DISCOVERY_CACHE_TTL_MS) {
      rawHosts = mem.hosts
      lastHostDiscoverySource = 'memory-cache'
    } else {
      const disk = readHostDiscoveryDiskCache(homeDir, cacheKey)
      if (disk) {
        hostDiscoveryMemCache.set(cacheKey, disk)
        rawHosts = disk.hosts
        lastHostDiscoverySource = 'disk-cache'
      }
    }
  }

  if (!rawHosts) {
    rawHosts = HOST_CATALOG.map(meta => {
      const res = scanSingleHost(meta.hostId, homeDir, appDataDir)
      return {
        hostId: meta.hostId,
        detected: res.detected,
        workspacePaths: res.workspacePaths,
        sessions: res.sessions,
      }
    })
    const entry: HostDiscoveryCacheEntry = {
      savedAt: Math.max(Date.now(), hostDiscoveryInvalidatedAt + 1),
      hosts: rawHosts,
    }
    hostDiscoveryMemCache.set(cacheKey, entry)
    writeHostDiscoveryDiskCache(homeDir, cacheKey, entry)
    lastHostDiscoverySource = 'live-scan'
  }

  const rawById = new Map(rawHosts.map(h => [h.hostId, h]))
  const mergedDirs = new Map<string, { projectDir: string; sources: Set<HostWorkspaceSourceId>; sessions: HostSessionSummary[] }>()
  const hosts: HostWorkspaceGroup[] = []

  for (const meta of HOST_CATALOG) {
    const res = rawById.get(meta.hostId) ?? { hostId: meta.hostId, detected: false, workspacePaths: [], sessions: [] }
    const hostWorkspaces = res.workspacePaths.map(dir => {
      const key = normalizeKey(dir)
      const prev = mergedDirs.get(key) ?? { projectDir: dir, sources: new Set<HostWorkspaceSourceId>(), sessions: [] }
      prev.sources.add(meta.hostId)
      prev.sessions.push(...res.sessions.filter(s => s.workspacePath && normalizeKey(s.workspacePath) === key))
      mergedDirs.set(key, prev)
      return buildWorkspaceEntry(dir, [meta.hostId], registeredKeys, currentKey, res.sessions)
    })
    hosts.push({
      hostId: meta.hostId,
      displayName: meta.displayName,
      kind: meta.kind,
      detected: res.detected,
      isCurrentHost: currentHostId === meta.hostId,
      workspaceCount: hostWorkspaces.length,
      sessionCount: res.sessions.length,
      activeSessionCount: res.sessions.filter(s => s.active).length,
      workspaces: hostWorkspaces,
      sessions: res.sessions,
    })
  }

  const allWorkspaces = [...mergedDirs.values()]
    .map(item => buildWorkspaceEntry(item.projectDir, [...item.sources], registeredKeys, currentKey, item.sessions))
    .sort((a, b) => (b.activeSessionCount ?? 0) - (a.activeSessionCount ?? 0)
      || Number(b.isCurrent ?? false) - Number(a.isCurrent ?? false)
      || Number(b.hasScale) - Number(a.hasScale)
      || b.sources.length - a.sources.length)

  return {
    currentHostId,
    scannedAt: new Date().toISOString(),
    hosts,
    allWorkspaces: options.limit ? allWorkspaces.slice(0, options.limit) : allWorkspaces,
    totalSessions: hosts.reduce((acc, h) => acc + h.sessionCount, 0),
    activeSessions: hosts.reduce((acc, h) => acc + h.activeSessionCount, 0),
  }
}

/** 扫描本机主流 IDE 与 Agent 工作区目录列表（兼容既有调用方）。 */
export function scanHostWorkspaces(options: ScanHostWorkspacesOptions = {}): DiscoveredHostWorkspace[] {
  return scanHostDiscovery(options).allWorkspaces
}
