import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { externalCommandExists } from '../core/ExternalCommand.js'
import { openSafeExternalUrl } from '../core/ExternalUrlOpener.js'
import { runGbrainCommandSync } from '../core/GbrainRuntime.js'
import { isSqliteUnavailableError, MemoryBrain, SQLITE_STANDALONE_UNAVAILABLE_REASON, type MemoryNode } from './MemoryBrain.js'

export type MemoryProviderKind =
  | 'memloom'
  | 'scale-brain'
  | 'gbrain'
  | 'hrain'
  | 'hindsight'
  | 'mem0'
  | 'custom-http'
export type MemoryProviderCapability = 'semantic-recall' | 'graph-recall' | 'session-memory' | 'mcp' | 'write-memory'
export type MemoryProviderSafetyLevel = 'review-required' | 'blocked'
export type MemoryProviderWriteMode = 'disabled' | 'candidate-only' | 'enabled'

export interface MemoryProviderConfig {
  id: string
  kind: MemoryProviderKind
  enabled: boolean
  priority: number
  endpoint?: string
  homeDir?: string
  statusPath?: string
  searchPath?: string
  apiKeyEnv?: string
  capabilities: MemoryProviderCapability[]
  safetyLevel: MemoryProviderSafetyLevel
  writeMode: MemoryProviderWriteMode
  attribution?: {
    license: string
    sourceUrl: string
    notice: string
  }
}

export interface MemoryProviderRoutingConfig {
  mode: 'auto' | 'local-only' | 'external-first'
  defaultOrder: string[]
  allowExternalWrite: boolean
  requireEvidence: boolean
  maxResultsPerProvider: number
}

export interface MemoryProvidersConfig {
  version: '1.0'
  routing: MemoryProviderRoutingConfig
  providers: MemoryProviderConfig[]
}

export interface MemoryProviderStatus {
  id: string
  kind: MemoryProviderKind
  enabled: boolean
  available: boolean
  selectedByDefault: boolean
  priority: number
  capabilities: MemoryProviderCapability[]
  safetyLevel: MemoryProviderSafetyLevel
  writeMode: MemoryProviderWriteMode
  reason: string
}

export interface MemoryProviderStatusReport {
  projectDir: string
  scaleDir: string
  configPath: string
  configExists: boolean
  routing: MemoryProviderRoutingConfig
  providers: MemoryProviderStatus[]
  availableProviderCount: number
  warnings: string[]
}

export interface MemoryProviderRecallInput {
  query: string
  task?: string
  files?: string[]
  limit?: number
  provider?: string
  includeCandidates?: boolean
}

export interface MemoryProviderRecallItem {
  provider: string
  id: string
  title: string
  summary: string
  confidence: number
  score: number
  evidencePaths: string[]
  sourceUrl?: string
  metadata?: Record<string, unknown>
}

export interface MemoryProviderRecallReport {
  ok: boolean
  projectDir: string
  generatedAt: string
  query: string
  providerOrder: string[]
  selectedProviders: string[]
  fallbackUsed: boolean
  items: MemoryProviderRecallItem[]
  providerStatuses: MemoryProviderStatus[]
  contextSavings: {
    naiveContextTokens: number
    recalledTokens: number
    reduction: number
  }
  warnings: string[]
}

export interface MemoryProviderUseReport {
  ok: boolean
  projectDir: string
  scaleDir: string
  path: string
  existed: boolean
  provider: string
  mode: MemoryProviderRoutingConfig['mode']
  previousOrder: string[]
  nextOrder: string[]
  providerStatus?: MemoryProviderStatus
  warnings: string[]
}

export interface GbrainCliHealth {
  available: boolean
  degraded: boolean
  reason: string
  status?: string
  healthScore?: number
  issues?: string[]
  recoveryHint?: string
  nextCommands?: string[]
}

export function defaultMemoryProvidersConfig(): MemoryProvidersConfig {
  return {
    version: '1.0',
    routing: {
      mode: 'local-only',
      defaultOrder: ['hrain', 'gbrain'],
      allowExternalWrite: false,
      requireEvidence: true,
      maxResultsPerProvider: 5,
    },
    providers: [
      {
        id: 'hrain',
        kind: 'hrain',
        enabled: true,
        priority: 60,
        capabilities: ['semantic-recall', 'session-memory', 'write-memory'],
        safetyLevel: 'review-required',
        writeMode: 'candidate-only',
        attribution: {
          license: 'MIT',
          sourceUrl: 'https://github.com/hongmaple0820/scale-engine',
          notice: 'Local SCALE memory brain. Uses project-scoped evidence-backed memory without external embedding services.',
        },
      },
      {
        id: 'gbrain',
        kind: 'gbrain',
        enabled: true,
        priority: 95,
        endpoint: process.env.GBRAIN_ENDPOINT,
        statusPath: '/health',
        searchPath: '/search',
        apiKeyEnv: 'GBRAIN_API_KEY',
        capabilities: ['semantic-recall', 'graph-recall', 'session-memory', 'mcp'],
        safetyLevel: 'review-required',
        writeMode: 'disabled',
        attribution: {
          license: 'MIT',
          sourceUrl: 'https://github.com/garrytan/gbrain',
          notice: 'Optional graph memory provider. Treat returned knowledge as recall evidence, not final truth.',
        },
      },
    ],
  }
}

export function memoryProvidersConfigPath(projectDir = process.cwd(), scaleDir = '.scale'): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'memory-providers.json')
}

export function writeMemoryProvidersConfig(options: {
  projectDir?: string
  scaleDir?: string
  force?: boolean
} = {}): { path: string; written: boolean; config: MemoryProvidersConfig } {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const path = memoryProvidersConfigPath(projectDir, options.scaleDir)
  if (existsSync(path) && !options.force) {
    return { path, written: false, config: loadMemoryProvidersConfig(projectDir, options.scaleDir).config }
  }
  mkdirSync(dirname(path), { recursive: true })
  const config = defaultMemoryProvidersConfig()
  writeFileSync(path, JSON.stringify(config, null, 2), 'utf-8')
  return { path, written: true, config }
}

function saveMemoryProvidersConfig(projectDir: string, scaleDir: string | undefined, config: MemoryProvidersConfig): string {
  const path = memoryProvidersConfigPath(projectDir, scaleDir)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(config, null, 2), 'utf-8')
  return path
}

export function loadMemoryProvidersConfig(projectDir = process.cwd(), scaleDir = '.scale'): {
  config: MemoryProvidersConfig
  path: string
  exists: boolean
} {
  const path = memoryProvidersConfigPath(projectDir, scaleDir)
  if (!existsSync(path)) return { config: defaultMemoryProvidersConfig(), path, exists: false }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Partial<MemoryProvidersConfig>
    const defaults = defaultMemoryProvidersConfig()
    const providers = normalizeProviders(parsed.providers, defaults.providers)
    const providerIds = new Set(providers.map(provider => provider.id))
    const defaultOrder = normalizeProviderOrder(
      Array.isArray(parsed.routing?.defaultOrder) ? parsed.routing.defaultOrder.map(String) : defaults.routing.defaultOrder,
      providerIds,
      defaults.routing.defaultOrder,
    )
    return {
      path,
      exists: true,
      config: {
        version: '1.0',
        routing: {
          ...defaults.routing,
          ...(parsed.routing ?? {}),
          mode: normalizeRoutingMode(parsed.routing?.mode, defaults.routing.mode),
          defaultOrder,
          maxResultsPerProvider: positiveInt(parsed.routing?.maxResultsPerProvider, defaults.routing.maxResultsPerProvider),
        },
        providers,
      },
    }
  } catch {
    return { config: defaultMemoryProvidersConfig(), path, exists: true }
  }
}

export function inspectMemoryProviders(options: {
  projectDir?: string
  scaleDir?: string
  useHealthCache?: boolean
} = {}): MemoryProviderStatusReport {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const loaded = loadMemoryProvidersConfig(projectDir, options.scaleDir)
  const order = loaded.config.routing.defaultOrder
  const useHealthCache = Boolean(options.useHealthCache)
  const statuses = loaded.config.providers
    .map(provider => providerStatus(provider, loaded.config.routing, projectDir, options.scaleDir, useHealthCache))
    .sort((a, b) => {
      const ai = order.indexOf(a.id)
      const bi = order.indexOf(b.id)
      const orderRank = (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
      return orderRank || b.priority - a.priority || a.id.localeCompare(b.id)
    })
  return {
    projectDir,
    scaleDir: resolveScaleRoot(projectDir, options.scaleDir),
    configPath: loaded.path,
    configExists: loaded.exists,
    routing: loaded.config.routing,
    providers: statuses,
    availableProviderCount: statuses.filter(status => status.available).length,
    warnings: providerWarnings(statuses, loaded.config),
  }
}

export function useMemoryProvider(options: {
  projectDir?: string
  scaleDir?: string
  provider: string
  mode?: MemoryProviderRoutingConfig['mode']
  endpoint?: string
  writeMode?: MemoryProviderWriteMode
  allowExternalWrite?: boolean
}): MemoryProviderUseReport {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const loaded = loadMemoryProvidersConfig(projectDir, options.scaleDir)
  const provider = String(options.provider).trim()
  const config: MemoryProvidersConfig = {
    ...loaded.config,
    routing: {
      ...loaded.config.routing,
    },
    providers: loaded.config.providers.map(item => ({ ...item })),
  }
  let target = config.providers.find(item => item.id === provider)
  if (!target) {
    const defaultProvider = defaultMemoryProvidersConfig().providers.find(item => item.id === provider)
    if (defaultProvider) {
      target = { ...defaultProvider }
      config.providers.push(target)
    }
  }
  if (!target) {
    return {
      ok: false,
      projectDir,
      scaleDir: resolveScaleRoot(projectDir, options.scaleDir),
      path: loaded.path,
      existed: loaded.exists,
      provider,
      mode: config.routing.mode,
      previousOrder: [...loaded.config.routing.defaultOrder],
      nextOrder: [...loaded.config.routing.defaultOrder],
      warnings: [`Unknown memory provider: ${provider}`],
    }
  }

  const previousOrder = [...config.routing.defaultOrder]
  target.enabled = true
  if (options.endpoint) target.endpoint = options.endpoint
  if (options.writeMode) target.writeMode = options.writeMode

  const nextOrder = [provider, ...config.routing.defaultOrder.filter(item => item !== provider)]
  config.routing.defaultOrder = nextOrder
  if (typeof options.allowExternalWrite === 'boolean') config.routing.allowExternalWrite = options.allowExternalWrite
  const mode = options.mode ?? defaultModeForProvider(target, config.routing.mode)
  config.routing.mode = normalizeRoutingMode(mode, config.routing.mode)

  const path = saveMemoryProvidersConfig(projectDir, options.scaleDir, config)
  invalidateMemoryProviderHealthCache()
  const status = inspectMemoryProviders({ projectDir, scaleDir: options.scaleDir })
  return {
    ok: true,
    projectDir,
    scaleDir: resolveScaleRoot(projectDir, options.scaleDir),
    path,
    existed: loaded.exists,
    provider,
    mode: status.routing.mode,
    previousOrder,
    nextOrder: [...status.routing.defaultOrder],
    providerStatus: status.providers.find(item => item.id === provider),
    warnings: status.warnings,
  }
}

export async function recallMemoryProviders(options: {
  projectDir?: string
  scaleDir?: string
  useHealthCache?: boolean
} & MemoryProviderRecallInput): Promise<MemoryProviderRecallReport> {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const loaded = loadMemoryProvidersConfig(projectDir, options.scaleDir)
  const statuses = inspectMemoryProviders({
    projectDir,
    scaleDir: options.scaleDir,
    useHealthCache: options.useHealthCache !== false,
  }).providers
  const limit = Math.max(1, Math.floor(options.limit ?? loaded.config.routing.maxResultsPerProvider))
  const providers = orderedProviders(loaded.config, options.provider)
  const warnings: string[] = []
  const items: MemoryProviderRecallItem[] = []
  const selectedProviders: string[] = []
  let fallbackUsed = false

  for (const provider of providers) {
    const status = statuses.find(item => item.id === provider.id)
    if (!status?.available) {
      warnings.push(`${provider.id} skipped: ${status?.reason ?? 'not available'}`)
      continue
    }
    try {
      const recalled = await recallExternal(provider, options, limit, projectDir, options.scaleDir)
      if (recalled.length > 0) {
        if (!options.provider && provider.id !== providers[0]?.id) fallbackUsed = true
        selectedProviders.push(provider.id)
        items.push(...recalled)
        if (!options.provider && loaded.config.routing.mode === 'local-only') break
      }
    } catch (error) {
      warnings.push(`${provider.id} recall failed: ${(error as Error).message}`)
    }
    if (items.length >= limit && !options.provider) break
  }

  // Provider routing is explicit: local hrain participates only when configured or selected by defaults.
  const naiveContextTokens = 0
  const recalledTokens = estimateTokens(items.map(item => `${item.title}\n${item.summary}`).join('\n'))
  const reduction = naiveContextTokens > 0 && recalledTokens > 0
    ? Math.round((naiveContextTokens / recalledTokens) * 100) / 100
    : 1

  return {
    ok: items.length > 0,
    projectDir,
    generatedAt: new Date().toISOString(),
    query: options.query,
    providerOrder: providers.map(provider => provider.id),
    selectedProviders,
    fallbackUsed,
    items: items
      .sort((a, b) => b.score - a.score || b.confidence - a.confidence)
      .slice(0, limit),
    providerStatuses: statuses,
    contextSavings: { naiveContextTokens, recalledTokens, reduction },
    warnings,
  }
}

function orderedProviders(config: MemoryProvidersConfig, providerId?: string): MemoryProviderConfig[] {
  const candidates = config.providers.filter(provider => provider.enabled)
  const selected = providerId
    ? candidates.filter(provider => provider.id === providerId)
    : candidates.filter(provider => config.routing.mode !== 'local-only' || isLocalProvider(provider))
  const order = config.routing.defaultOrder
  return selected.sort((a, b) => {
    const ai = order.indexOf(a.id)
    const bi = order.indexOf(b.id)
    const orderRank = (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi)
    return orderRank || b.priority - a.priority || a.id.localeCompare(b.id)
  })
}

function defaultModeForProvider(
  provider: MemoryProviderConfig,
  fallback: MemoryProviderRoutingConfig['mode'],
): MemoryProviderRoutingConfig['mode'] {
  if (provider.kind === 'hrain') return 'local-only'
  if (provider.kind === 'gbrain') return 'external-first'
  return fallback
}

async function recallExternal(
  provider: MemoryProviderConfig,
  input: MemoryProviderRecallInput,
  limit: number,
  projectDir: string,
  scaleDir?: string,
): Promise<MemoryProviderRecallItem[]> {
  if (provider.kind === 'hrain') {
    return recallHrain(provider, input, limit, projectDir, scaleDir)
  }
  if (provider.kind === 'gbrain' && commandExists('gbrain')) {
    return recallGbrainCli(provider, input, limit, projectDir)
  }
  if (!provider.endpoint) return []
  const response = await fetch(new URL(provider.searchPath ?? '/search', provider.endpoint), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(provider.apiKeyEnv && process.env[provider.apiKeyEnv] ? { authorization: `Bearer ${process.env[provider.apiKeyEnv]}` } : {}),
    },
    body: JSON.stringify({
      query: input.query,
      task: input.task,
      files: input.files ?? [],
      limit,
    }),
    signal: AbortSignal.timeout(2500),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const data = await response.json() as unknown
  const raw = extractExternalResults(data)
  return raw.slice(0, limit).map((item, index) => externalToRecall(provider.id, item, index))
}

function extractExternalResults(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) return data.filter(isRecord)
  if (!isRecord(data)) return []
  for (const key of ['results', 'items', 'memories', 'nodes', 'documents']) {
    const value = data[key]
    if (Array.isArray(value)) return value.filter(isRecord)
  }
  return []
}

function externalToRecall(provider: string, item: Record<string, unknown>, index: number): MemoryProviderRecallItem {
  const title = firstString(item.title, item.name, item.summary, item.content, item.text) ?? `${provider} memory ${index + 1}`
  const summary = firstString(item.summary, item.content, item.text, item.body, item.markdown) ?? title
  const confidence = clampNumber(item.confidence ?? item.relevance ?? item.score, 0.5)
  const score = clampNumber(item.score ?? item.relevance ?? item.confidence, confidence)
  return {
    provider,
    id: firstString(item.id, item.key, item.memoryId) ?? `${provider}-${index + 1}`,
    title: truncate(title, 140),
    summary: truncate(summary, 500),
    confidence,
    score,
    evidencePaths: arrayOfStrings(item.evidencePaths ?? item.evidence_paths ?? item.sources),
    sourceUrl: firstString(item.url, item.sourceUrl, item.source_url),
    metadata: item,
  }
}

function providerStatus(
  provider: MemoryProviderConfig,
  routing: MemoryProviderRoutingConfig,
  projectDir: string,
  scaleDir?: string,
  useHealthCache = false,
): MemoryProviderStatus {
  if (!provider.enabled) {
    return {
      ...providerStatusBase(provider, routing),
      available: false,
      reason: 'disabled by memory provider policy',
    }
  }
  if (provider.kind === 'hrain') {
    return {
      ...providerStatusBase(provider, routing),
      available: true,
      reason: `hrain local memory is available at ${normalizeProjectPath(projectDir, hrainDbPath(provider, projectDir, scaleDir))}; no external embedding service required`,
    }
  }
  if (provider.kind === 'gbrain' && commandExists('gbrain')) {
    const health = inspectGbrainCliHealth({
      projectDir,
      env: providerGbrainEnv(provider, projectDir),
      ...(useHealthCache ? { useCache: true } : {}),
    })
    if (health.available) {
      return {
        ...providerStatusBase(provider, routing),
        available: true,
        reason: health.reason,
      }
    }
    if (!provider.endpoint) {
      return {
        ...providerStatusBase(provider, routing),
        available: false,
        reason: health.reason,
      }
    }
  }
  if (!provider.endpoint) {
    return {
      ...providerStatusBase(provider, routing),
      available: false,
      reason: `${provider.id} requires either a local gbrain CLI install or endpoint configuration before autonomous use`,
    }
  }
  return {
    ...providerStatusBase(provider, routing),
    available: true,
    reason: `${provider.id} endpoint configured; recall is read-only unless policy enables writes`,
  }
}

const GBRAIN_HEALTH_CACHE_TTL_MS = 30_000
const GBRAIN_DISK_HEALTH_TTL_MS = 10 * 60 * 1000
const gbrainHealthCache = new Map<string, { expiresAt: number; value: GbrainCliHealth }>()
let gbrainHealthInvalidatedAt = 0

function gbrainDiskCachePath(): string {
  const home = process.env.SCALE_HOME?.trim() || homedir()
  return join(home, '.scale', 'cache', 'gbrain-health.v1.json')
}

function readGbrainDiskHealth(cacheKey: string): GbrainCliHealth | null {
  const filePath = gbrainDiskCachePath()
  if (!existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as {
      version?: number
      entries?: Record<string, { savedAt: number; value: GbrainCliHealth }>
    }
    const entry = parsed.version === 1 ? parsed.entries?.[cacheKey] : undefined
    if (!entry?.value) return null
    if (entry.savedAt <= gbrainHealthInvalidatedAt) return null
    if (Date.now() - entry.savedAt > GBRAIN_DISK_HEALTH_TTL_MS) return null
    return entry.value
  } catch {
    return null
  }
}

function writeGbrainDiskHealth(cacheKey: string, value: GbrainCliHealth): void {
  const filePath = gbrainDiskCachePath()
  try {
    let entries: Record<string, { savedAt: number; value: GbrainCliHealth }> = {}
    if (existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { version?: number; entries?: Record<string, { savedAt: number; value: GbrainCliHealth }> }
        if (parsed.version === 1 && parsed.entries) entries = { ...parsed.entries }
      } catch {
        // overwrite corrupted cache
      }
    }
    entries[cacheKey] = { savedAt: Math.max(Date.now(), gbrainHealthInvalidatedAt + 1), value }
    mkdirSync(dirname(filePath), { recursive: true })
    const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
    writeFileSync(tmp, JSON.stringify({ version: 1, entries }), 'utf-8')
    renameSync(tmp, filePath)
  } catch {
    // non-fatal disk cache error
  }
}

export function invalidateMemoryProviderHealthCache(): void {
  gbrainHealthInvalidatedAt = Date.now()
  gbrainHealthCache.clear()
}

export function inspectGbrainCliHealth(options: { projectDir?: string; env?: NodeJS.ProcessEnv; useCache?: boolean } = {}): GbrainCliHealth {
  const isMockedRunner = typeof (runGbrainCommandSync as unknown as { mock?: unknown }).mock === 'object'
  const resolvedProjectDir = resolve(options.projectDir ?? process.cwd())
  const gbrainHomeKey = options.env?.GBRAIN_HOME ?? process.env.GBRAIN_HOME ?? ''
  const localProjectScope = existsSync(join(resolvedProjectDir, '.gbrain')) ? resolvedProjectDir : 'global'
  const cacheKey = options.useCache && !isMockedRunner
    ? `${localProjectScope}\0${gbrainHomeKey}\0${options.env?.GBRAIN_DB_PATH ?? ''}\0${options.env?.DATABASE_URL ?? ''}`
    : ''
  if (cacheKey) {
    const cached = gbrainHealthCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.value
    }
    const diskCached = readGbrainDiskHealth(cacheKey)
    if (diskCached) {
      gbrainHealthCache.set(cacheKey, { expiresAt: Date.now() + GBRAIN_HEALTH_CACHE_TTL_MS, value: diskCached })
      return diskCached
    }
  }

  const result = runGbrainCommandSync(['doctor', '--json'], {
    timeout: 10_000,
    cwd: options.projectDir,
    env: options.env,
  })
  const cacheReturn = (value: GbrainCliHealth): GbrainCliHealth => {
    if (cacheKey) {
      gbrainHealthCache.set(cacheKey, { expiresAt: Date.now() + GBRAIN_HEALTH_CACHE_TTL_MS, value })
      writeGbrainDiskHealth(cacheKey, value)
    }
    return value
  }
  const output = `${result.stdout}\n${result.stderr}`.trim()
  const parsed = parseGbrainDoctorReport(output)
  if (parsed && gbrainCoreRecallReady(parsed)) {
    return cacheReturn(gbrainCoreReadyHealth(parsed))
  }
  if (parsed) {
    const status = typeof parsed.status === 'string' ? parsed.status : undefined
    const healthScore = typeof parsed.health_score === 'number' ? parsed.health_score : undefined
    const issues = gbrainCoreRecallIssues(parsed)
    const issueDetails = gbrainCoreRecallIssueDetails(parsed, issues)
    return cacheReturn({
      available: false,
      degraded: false,
      reason: issueDetails.length > 0
        ? `gbrain doctor reported core recall issue(s): ${issueDetails.join(', ')}`
        : `gbrain doctor did not prove core recall readiness: ${status ?? 'unknown status'}`,
      status,
      healthScore,
      issues,
      recoveryHint: gbrainRecoveryHint(issues),
      nextCommands: gbrainRecoveryCommands(issues),
    })
  }
  if (result.exitCode === 0) {
    return cacheReturn({ available: true, degraded: false, reason: 'gbrain doctor passed; graph-backed recall is available' })
  }
  const noBrainConfigured = /no brain configured/i.test(output)
  return cacheReturn({
    available: false,
    degraded: false,
    reason: noBrainConfigured
      ? 'gbrain CLI is installed but no brain is configured; use local hrain or initialize a local embedding-backed gbrain before autonomous recall'
      : `gbrain CLI is installed but doctor failed: ${firstLine(output)}`,
    issues: noBrainConfigured ? ['no-brain-configured'] : ['doctor-failed'],
    recoveryHint: noBrainConfigured
      ? 'Use `scale memory provider use hrain --mode local-only` for a dependency-free local memory path, or initialize gbrain with a local embedding provider such as Ollama.'
      : 'Run gbrain doctor --json and repair the reported database or provider issue before relying on cross-session recall.',
    nextCommands: noBrainConfigured
      ? [
        'scale memory provider use hrain --mode local-only --json',
        'gbrain init --pglite --embedding-model ollama:nomic-embed-text --embedding-dimensions 768',
        'gbrain doctor --json',
        'scale memory provider status --json',
      ]
      : ['gbrain doctor --json', 'scale memory provider status --json'],
  })
}

function gbrainCoreReadyHealth(report: GbrainDoctorReport): GbrainCliHealth {
  const status = typeof report.status === 'string' ? report.status : undefined
  const healthScore = typeof report.health_score === 'number' ? report.health_score : undefined
  const nonOkChecks = gbrainDoctorChecks(report)
    .filter(check => check.status !== 'ok')
    .map(check => check.name)
    .filter(Boolean)
  const optionalIssues = nonOkChecks.filter(check => !GBRAIN_CORE_RECALL_CHECKS.has(check))
  if (status === 'healthy' || optionalIssues.length === 0) {
    return {
      available: true,
      degraded: false,
      reason: 'gbrain doctor passed; graph-backed recall is available',
      status,
      healthScore,
    }
  }
  return {
    available: true,
    degraded: true,
    reason: `gbrain core recall is available; optional doctor warnings: ${optionalIssues.slice(0, 3).join(', ')}`,
    status,
    healthScore,
  }
}

interface GbrainDoctorReport {
  status?: unknown
  health_score?: unknown
  checks?: unknown
}

interface GbrainDoctorCheck {
  name: string
  status: string
  message?: string
}

function parseGbrainDoctorReport(output: string): GbrainDoctorReport | null {
  const json = extractFirstJsonObject(output)
  if (!json) return null
  try {
    const parsed = JSON.parse(json) as unknown
    return isRecord(parsed) ? parsed as GbrainDoctorReport : null
  } catch {
    return null
  }
}

function extractFirstJsonObject(output: string): string | null {
  const start = output.indexOf('{')
  if (start === -1) return null
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < output.length; index += 1) {
    const char = output[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return output.slice(start, index + 1)
    }
  }
  return null
}

function gbrainCoreRecallReady(report: GbrainDoctorReport): boolean {
  const checks = gbrainDoctorChecks(report)
  const connection = checks.find(check => check.name === 'connection')
  if (connection) {
    if (connection.status !== 'ok') return false

    const legacyRecallChecks = checks.filter(check => check.name === 'schema_version' || check.name === 'brain_score')
    if (legacyRecallChecks.length > 0) return legacyRecallChecks.some(check => check.status === 'ok')

    return true
  }

  const status = typeof report.status === 'string' ? report.status.toLowerCase() : undefined
  return status === 'healthy' || status === 'ok'
}

const GBRAIN_CORE_RECALL_CHECKS = new Set(['connection', 'schema_version', 'brain_score'])

function gbrainCoreRecallIssues(report: GbrainDoctorReport): string[] {
  const checks = gbrainDoctorChecks(report)
  const byName = new Map(checks.map(check => [check.name, check.status]))
  const issues: string[] = []
  const connection = byName.get('connection')
  if (connection && connection !== 'ok') issues.push('connection')
  const schema = byName.get('schema_version')
  const brainScore = byName.get('brain_score')
  if ((schema || brainScore) && schema !== 'ok' && brainScore !== 'ok') {
    if (schema && schema !== 'ok') issues.push('schema_version')
    if (brainScore && brainScore !== 'ok') issues.push('brain_score')
  }
  return issues
}

function gbrainCoreRecallIssueDetails(report: GbrainDoctorReport, issues: string[]): string[] {
  const checks = gbrainDoctorChecks(report)
  return issues.map(issue => {
    const message = checks.find(check => check.name === issue)?.message
    return message ? `${issue} (${compactText(message)})` : issue
  })
}

function gbrainRecoveryHint(issues: string[]): string | undefined {
  if (issues.includes('connection')) {
    return 'Configured gbrain DB is unreachable. If this is a local PGLite brain, back up the database directory before reinitializing; otherwise configure a reachable Postgres URL.'
  }
  if (issues.includes('schema_version') || issues.includes('brain_score')) {
    return 'gbrain connected but did not prove recall readiness; run doctor/migrations and recheck memory provider status.'
  }
  return undefined
}

function gbrainRecoveryCommands(issues: string[]): string[] | undefined {
  if (issues.includes('connection')) {
    return [
      'gbrain doctor --json',
      'gbrain init --url <postgresql://...> --non-interactive',
      'scale memory provider status --json',
    ]
  }
  if (issues.includes('schema_version') || issues.includes('brain_score')) {
    return [
      'gbrain doctor --json',
      'gbrain init --migrate-only',
      'scale memory provider status --json',
    ]
  }
  return undefined
}

function gbrainDoctorChecks(report: GbrainDoctorReport): GbrainDoctorCheck[] {
  if (!Array.isArray(report.checks)) return []
  return report.checks.filter(isRecord).map(check => ({
    name: String(check.name ?? ''),
    status: String(check.status ?? ''),
    message: typeof check.message === 'string' ? check.message : undefined,
  })).filter(check => check.name)
}

function providerStatusBase(provider: MemoryProviderConfig, routing: MemoryProviderRoutingConfig): Omit<MemoryProviderStatus, 'available' | 'reason'> {
  return {
    id: provider.id,
    kind: provider.kind,
    enabled: provider.enabled,
    selectedByDefault: routing.defaultOrder.includes(provider.id),
    priority: provider.priority,
    capabilities: provider.capabilities,
    safetyLevel: provider.safetyLevel,
    writeMode: provider.writeMode,
  }
}

function providerWarnings(statuses: MemoryProviderStatus[], config: MemoryProvidersConfig): string[] {
  const warnings: string[] = []
  if (!config.routing.allowExternalWrite && statuses.some(status => status.writeMode === 'enabled')) {
    warnings.push('External memory write is configured on a provider while routing.allowExternalWrite is false.')
  }
  for (const status of statuses) {
    if (status.enabled && status.safetyLevel !== 'review-required') {
      warnings.push(`${status.id} should remain review-required until privacy and retention boundaries are recorded.`)
    }
  }
  return warnings
}

function recallHrain(
  provider: MemoryProviderConfig,
  input: MemoryProviderRecallInput,
  limit: number,
  projectDir: string,
  scaleDir?: string,
): MemoryProviderRecallItem[] {
  const dbPath = hrainDbPath(provider, projectDir, scaleDir)
  if (!existsSync(dbPath)) return []
  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({
      projectDir,
      dbPath,
    })
    const query = [input.query, input.task, ...(input.files ?? [])].filter(Boolean).join('\n')
    const active = brain.query(query, { limit, status: 'active' }).nodes
    const candidates = input.includeCandidates && active.length < limit
      ? brain.query(query, { limit: limit - active.length, status: 'candidate' }).nodes
      : []
    return [...active, ...candidates]
      .slice(0, limit)
      .map(node => hrainNodeToRecallItem(provider, node, projectDir, scaleDir))
  } catch (err) {
    if (isSqliteUnavailableError(err)) return []
    throw err
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

function hrainNodeToRecallItem(provider: MemoryProviderConfig, node: MemoryNode, projectDir: string, scaleDir?: string): MemoryProviderRecallItem {
  return {
    provider: 'hrain',
    id: node.id,
    title: truncate(node.title, 140),
    summary: truncate(node.summary, 500),
    confidence: node.confidence,
    score: node.confidence,
    evidencePaths: node.evidencePaths,
    metadata: {
      type: node.type,
      layer: node.layer,
      scope: node.scope,
      status: node.status,
      localPath: normalizeProjectPath(projectDir, hrainDbPath(provider, projectDir, scaleDir)),
    },
  }
}

function recallGbrainCli(
  provider: MemoryProviderConfig,
  input: MemoryProviderRecallInput,
  limit: number,
  projectDir: string,
): MemoryProviderRecallItem[] {
  const result = runGbrainCli(['query', input.query], 8_000, provider, projectDir)
  let parsed = parseGbrainResults(result.stdout)
  if (parsed.length === 0 && result.exitCode !== 0 && !result.timedOut) {
    throw new Error(firstLine(result.stderr) || `gbrain query failed with exit code ${result.exitCode}`)
  }
  if (parsed.length === 0 && result.exitCode === 0) {
    const fallback = runGbrainCli(['search', input.query], 8_000, provider, projectDir, { outputMode: 'native' })
    parsed = parseGbrainResults(fallback.stdout)
    if (parsed.length === 0 && fallback.exitCode !== 0 && !fallback.timedOut) {
      throw new Error(firstLine(fallback.stderr) || `gbrain search failed with exit code ${fallback.exitCode}`)
    }
  }
  return parsed
    .slice(0, limit)
    .map((item, index) => externalToRecall('gbrain', item, index))
}

function runGbrainCli(
  args: string[],
  timeout: number,
  provider: MemoryProviderConfig,
  projectDir: string,
  options: { outputMode?: 'json' | 'native' } = {},
): { stdout: string; stderr: string; exitCode: number; timedOut: boolean } {
  const providerEnv = providerGbrainEnv(provider, projectDir) ?? process.env
  const outputMode = options.outputMode ?? 'json'
  const env = {
    ...providerEnv,
    ...(outputMode === 'json'
      ? { GBRAIN_OUTPUT_MODE: process.env.GBRAIN_OUTPUT_MODE ?? 'json' }
      : {}),
  }
  const result = runGbrainCommandSync(args, {
    timeout,
    env,
  })
  return {
    stdout: result.stdout,
    stderr: result.stderr,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
  }
}

function parseGbrainResults(stdout: string): Array<Record<string, unknown>> {
  const trimmed = stdout.trim()
  if (!trimmed) return []
  try {
    return extractExternalResults(JSON.parse(trimmed))
  } catch {
    return parseGbrainTextResults(trimmed)
  }
}

function parseGbrainTextResults(stdout: string): Array<Record<string, unknown>> {
  const records: Array<Record<string, unknown>> = []
  const lines = stdout.split(/\r?\n/)
  let current: Record<string, unknown> | null = null

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^\[last-retrieved\]\s+write-back failed/i.test(line)) continue
    const ranked = line.match(/^(\d+)\.\s+(.*)$/)
    if (ranked) {
      if (current) records.push(current)
      current = { title: ranked[2], summary: ranked[2] }
      continue
    }
    const scored = line.match(/^\[(\d+(?:\.\d+)?)\]\s+(.+?)(?:\s+--\s+(.*))?$/)
    if (scored) {
      if (current) records.push(current)
      current = {
        title: scored[2],
        summary: scored[3] ?? scored[2],
        score: Number(scored[1]),
        confidence: Number(scored[1]),
      }
      continue
    }
    if (line.startsWith('- ') || line.startsWith('• ')) {
      if (current) current.summary = `${String(current.summary ?? '')} ${line.slice(2)}`.trim()
      continue
    }
    if (current) {
      current.summary = `${String(current.summary ?? '')} ${line}`.trim()
    }
  }
  if (current) records.push(current)
  return records
}

function firstLine(value: string): string {
  return value.split(/\r?\n/).map(line => line.trim()).find(Boolean) ?? 'unknown error'
}

function compactText(value: string, maxLength = 200): string {
  const compact = value.replace(/\s+/g, ' ').trim()
  return compact.length <= maxLength ? compact : `${compact.slice(0, maxLength - 1)}…`
}

function estimateTokens(text: string): number {
  // Rough estimate: ~4 chars per token for English text
  return Math.ceil(text.length / 4)
}

function commandExists(command: string): boolean {
  return externalCommandExists(command)
}

function isLocalProvider(provider: MemoryProviderConfig): boolean {
  return provider.kind === 'hrain' || (provider.kind === 'gbrain' && !provider.endpoint)
}

function normalizeProviders(input: unknown, defaults: MemoryProviderConfig[]): MemoryProviderConfig[] {
  if (!Array.isArray(input)) return defaults
  const byId = new Map(defaults.map(provider => [provider.id, provider]))
  const providers = input.filter(isRecord).map(item => {
    const id = String(item.id ?? '')
    const base = byId.get(id)
    if (!base) return null
    return {
      ...base,
      ...item,
      id,
      kind: normalizeKind(item.kind, base.kind),
      enabled: item.enabled !== false && Boolean(item.enabled ?? base.enabled),
      priority: positiveInt(item.priority, base.priority),
      homeDir: typeof item.homeDir === 'string' ? item.homeDir : base.homeDir,
      capabilities: Array.isArray(item.capabilities)
        ? arrayOfStrings(item.capabilities) as MemoryProviderCapability[]
        : [...base.capabilities],
      safetyLevel: normalizeSafety(item.safetyLevel, base.safetyLevel),
      writeMode: normalizeWriteMode(item.writeMode, base.writeMode),
    } as MemoryProviderConfig
  }).filter((provider): provider is MemoryProviderConfig => Boolean(provider?.id))
  return providers.length > 0 ? providers : defaults
}

function normalizeProviderOrder(input: string[], providerIds: Set<string>, fallback: string[]): string[] {
  const ordered = [...new Set(input)].filter(id => providerIds.has(id))
  for (const id of fallback) {
    if (providerIds.has(id) && !ordered.includes(id)) ordered.push(id)
  }
  for (const id of providerIds) {
    if (!ordered.includes(id)) ordered.push(id)
  }
  return ordered
}

function normalizeRoutingMode(value: unknown, fallback: MemoryProviderRoutingConfig['mode']): MemoryProviderRoutingConfig['mode'] {
  if (value === 'auto' || value === 'external-first' || value === 'local-only') return value
  return fallback
}

function providerGbrainEnv(provider: MemoryProviderConfig, projectDir: string): NodeJS.ProcessEnv | undefined {
  const configuredHome = provider.homeDir?.trim()
  if (!configuredHome) return undefined
  const homeDir = resolveProviderPath(configuredHome, projectDir)
  return {
    ...process.env,
    GBRAIN_HOME: homeDir,
    GBRAIN_AUDIT_DIR: process.env.GBRAIN_AUDIT_DIR ?? join(homeDir, 'audit'),
  }
}

function resolveProviderPath(value: string, projectDir: string): string {
  return isAbsolute(value) ? value : resolve(projectDir, value)
}

function normalizeKind(value: unknown, fallback: MemoryProviderKind = 'gbrain'): MemoryProviderKind {
  const allowed: MemoryProviderKind[] = ['memloom', 'scale-brain', 'gbrain', 'hrain', 'hindsight', 'mem0', 'custom-http']
  return typeof value === 'string' && allowed.includes(value as MemoryProviderKind)
    ? value as MemoryProviderKind
    : fallback
}

function normalizeSafety(value: unknown, fallback: MemoryProviderSafetyLevel = 'review-required'): MemoryProviderSafetyLevel {
  return ['review-required', 'blocked'].includes(String(value))
    ? value as MemoryProviderSafetyLevel
    : fallback
}

function normalizeWriteMode(value: unknown, fallback: MemoryProviderWriteMode = 'disabled'): MemoryProviderWriteMode {
  return ['disabled', 'candidate-only', 'enabled'].includes(String(value))
    ? value as MemoryProviderWriteMode
    : fallback
}

function positiveInt(value: unknown, fallback: number): number {
  const parsed = Number.parseInt(String(value ?? ''), 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  return isAbsolute(scaleDir ?? '') ? scaleDir as string : join(projectDir, scaleDir ?? '.scale')
}

function hrainDbPath(provider: MemoryProviderConfig, projectDir: string, scaleDir?: string): string {
  const homeDir = provider.homeDir?.trim()
    ? resolveProviderPath(provider.homeDir, projectDir)
    : join(resolveScaleRoot(projectDir, scaleDir), 'memory')
  return join(homeDir, 'brain.sqlite')
}

function normalizeProjectPath(projectDir: string, targetPath: string): string {
  const relativePath = targetPath.startsWith(projectDir)
    ? targetPath.slice(projectDir.length).replace(/^[/\\]/, '')
    : targetPath
  return relativePath.replace(/\\/g, '/')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function firstString(...values: unknown[]): string | undefined {
  return values.map(value => typeof value === 'string' ? value.trim() : '').find(Boolean)
}

function arrayOfStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String).filter(Boolean) : []
}

function clampNumber(value: unknown, fallback: number): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(0.01, Math.min(1, Math.round(number * 100) / 100))
}

function truncate(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars - 3)}...` : value
}

// ============================================================================
// M2 Memory Hub（多源记忆中枢，Memloom 默认 #1）
// ============================================================================

/** Memory Hub 单个记忆源运行态视图。 */
export interface MemoryHubProviderState {
  id: string
  kind: MemoryProviderKind
  name: string
  badge: string
  enabled: boolean
  available: boolean
  priority: number
  orderIndex: number
  isPrimary: boolean
  endpoint?: string
  apiKeyEnv?: string
  apiKeyConfigured?: boolean
  detectedPaths: string[]
  memorySpace?: string
  itemCount: number
  reason: string
  capabilities: MemoryProviderCapability[]
}

/** 跨记忆源统一召回条目（含来源徽章与耗时）。 */
export interface MemoryHubRecallItem {
  provider: string
  providerKind: MemoryProviderKind
  providerBadge: string
  id: string
  title: string
  summary: string
  score: number
  confidence: number
  latencyMs: number
  memorySpace?: string
  evidencePaths: string[]
  sourceUrl?: string
  metadata?: Record<string, unknown>
}

/** 跨记忆源实时召回报告。 */
export interface MemoryHubRecallReport {
  ok: boolean
  query: string
  projectDir: string
  memorySpace: string
  generatedAt: string
  totalLatencyMs: number
  providerMetrics: Array<{
    providerId: string
    providerBadge: string
    available: boolean
    hitCount: number
    latencyMs: number
    error?: string
  }>
  items: MemoryHubRecallItem[]
  tokenSavings: {
    naiveContextTokens: number
    recalledTokens: number
    savedTokens: number
    reductionPercent: number
  }
  warnings: string[]
}

/** Memory Hub 全量状态快照。 */
export interface MemoryHubSnapshot {
  generatedAt: string
  projectDir: string | null
  memorySpace: string
  configPath: string | null
  memloomDetected: boolean
  memloomCliAvailable: boolean
  memloomPaths: string[]
  providers: MemoryHubProviderState[]
  availableCount: number
}

interface HubProviderSeed {
  id: string
  kind: MemoryProviderKind
  name: string
  badge: string
  enabled: boolean
  priority: number
  apiKeyEnv?: string
  capabilities: MemoryProviderCapability[]
}

interface HubStoredConfig {
  version: '1.0'
  memorySpace?: string
  order: string[]
  providers: Array<{
    id: string
    enabled: boolean
    endpoint?: string
    apiKeyEnv?: string
  }>
}

const HUB_PROVIDER_SEEDS: HubProviderSeed[] = [
  { id: 'memloom', kind: 'memloom', name: 'Memloom', badge: 'Memloom', enabled: true, priority: 100, capabilities: ['semantic-recall', 'graph-recall', 'session-memory'] },
  { id: 'scale-brain', kind: 'scale-brain', name: 'SCALE MemoryBrain', badge: 'MemoryBrain', enabled: true, priority: 90, capabilities: ['semantic-recall', 'session-memory', 'write-memory'] },
  { id: 'gbrain', kind: 'gbrain', name: 'gbrain', badge: 'gbrain', enabled: true, priority: 80, apiKeyEnv: 'GBRAIN_API_KEY', capabilities: ['semantic-recall', 'graph-recall', 'mcp'] },
  { id: 'hrain', kind: 'hrain', name: 'hrain Local', badge: 'hrain', enabled: true, priority: 70, capabilities: ['semantic-recall', 'session-memory'] },
  { id: 'hindsight', kind: 'hindsight', name: 'Hindsight', badge: 'Hindsight', enabled: false, priority: 60, apiKeyEnv: 'HINDSIGHT_API_KEY', capabilities: ['semantic-recall', 'session-memory'] },
  { id: 'mem0', kind: 'mem0', name: 'Mem0', badge: 'Mem0', enabled: false, priority: 50, apiKeyEnv: 'MEM0_API_KEY', capabilities: ['semantic-recall'] },
  { id: 'custom-http', kind: 'custom-http', name: 'Custom HTTP', badge: 'HTTP', enabled: false, priority: 40, apiKeyEnv: 'MEMORY_HUB_CUSTOM_API_KEY', capabilities: ['semantic-recall'] },
]

function globalMemoryHubConfigPath(homeDir: string = homedir()): string {
  return join(homeDir, '.scale', 'memory-hub.json')
}

function memoryHubConfigPath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'memory-hub.json')
}

function loadMemoryHubConfig(
  projectDir: string | null | undefined,
  scaleDir?: string,
  fallbackSpace?: string,
  homeDir: string = homedir(),
): HubStoredConfig {
  const defaultOrder = HUB_PROVIDER_SEEDS.map(s => s.id)
  const resolvedSpace = fallbackSpace ?? 'global'
  const defaultCfg: HubStoredConfig = {
    version: '1.0',
    memorySpace: resolvedSpace,
    order: defaultOrder,
    providers: HUB_PROVIDER_SEEDS.map(s => ({ id: s.id, enabled: s.enabled, ...(s.apiKeyEnv ? { apiKeyEnv: s.apiKeyEnv } : {}) })),
  }
  const globalPath = globalMemoryHubConfigPath(homeDir)
  const legacyPath = projectDir && existsSync(projectDir) ? memoryHubConfigPath(resolve(projectDir), scaleDir) : null
  const filePath = existsSync(globalPath) ? globalPath : (legacyPath && existsSync(legacyPath) ? legacyPath : null)
  if (!filePath) return defaultCfg
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<HubStoredConfig>
    const seedIds = new Set(defaultOrder)
    const rawOrder = Array.isArray(parsed.order) ? parsed.order.map(String) : defaultOrder
    const order = normalizeProviderOrder(rawOrder, seedIds, defaultOrder)
    const byId = new Map((Array.isArray(parsed.providers) ? parsed.providers : []).map(p => [p.id, p]))
    return {
      version: '1.0',
      memorySpace: typeof parsed.memorySpace === 'string' && parsed.memorySpace.trim() ? parsed.memorySpace.trim() : resolvedSpace,
      order,
      providers: HUB_PROVIDER_SEEDS.map(seed => {
        const stored = byId.get(seed.id)
        return {
          id: seed.id,
          enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : seed.enabled,
          ...(typeof stored?.endpoint === 'string' && stored.endpoint.trim() ? { endpoint: stored.endpoint.trim() } : {}),
          ...(seed.apiKeyEnv ? { apiKeyEnv: seed.apiKeyEnv } : {}),
        }
      }),
    }
  } catch {
    return defaultCfg
  }
}

function saveMemoryHubConfig(homeDir: string, config: HubStoredConfig): void {
  const filePath = globalMemoryHubConfigPath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8')
}

function detectMemloomRoots(projectDir: string | null | undefined, homeDir: string): string[] {
  const candidates = [
    ...(projectDir ? [join(resolve(projectDir), '.mnemon'), join(resolve(projectDir), '.memloom')] : []),
    join(homeDir, '.memloom'),
    join(homeDir, '.mnemon'),
  ]
  const seen = new Set<string>()
  const existing: string[] = []
  for (const dir of candidates) {
    const abs = resolve(dir)
    const key = process.platform === 'win32' ? abs.toLowerCase() : abs
    if (seen.has(key)) continue
    seen.add(key)
    try {
      if (existsSync(abs) && statSync(abs).isDirectory()) existing.push(abs)
    } catch {
      // ignore unreadable path
    }
  }
  return existing
}

interface MemloomRawRecord {
  id: string
  title: string
  summary: string
  space?: string
  score: number
  evidencePath: string
}

function extractMemloomJsonRecords(raw: unknown, relPath: string, defaultSpace?: string): MemloomRawRecord[] {
  const list = extractExternalResults(raw)
  return list.slice(0, 120).map((item, idx) => {
    const title = firstString(item.title, item.name, item.key, item.topic, item.summary, item.content) ?? `Memloom #${idx + 1}`
    const summary = firstString(item.summary, item.content, item.text, item.fact, item.description) ?? title
    const space = firstString(item.space, item.memorySpace, item.namespace, defaultSpace)
    return {
      id: firstString(item.id, item.uuid, item.key) ?? `memloom-${basename(relPath)}-${idx + 1}`,
      title: truncate(title, 140),
      summary: truncate(summary, 500),
      ...(space ? { space } : {}),
      score: clampNumber(item.score ?? item.confidence, 0.86),
      evidencePath: relPath,
    }
  })
}

function extractMemloomMarkdownRecords(content: string, relPath: string): MemloomRawRecord[] {
  const sections = content.split(/\n(?=#{1,3}\s+)/).map(s => s.trim()).filter(Boolean)
  const items: MemloomRawRecord[] = []
  for (let i = 0; i < sections.length && items.length < 40; i += 1) {
    const lines = sections[i].split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    if (lines.length === 0) continue
    const heading = lines[0].replace(/^#+\s*/, '').trim() || basename(relPath)
    const body = lines.slice(1).join(' ').trim() || heading
    items.push({
      id: `memloom-md-${basename(relPath)}-${i + 1}`,
      title: truncate(heading, 140),
      summary: truncate(body, 500),
      score: 0.82,
      evidencePath: relPath,
    })
  }
  return items
}

function readMemloomRecordsFromRoot(rootDir: string): MemloomRawRecord[] {
  const records: MemloomRawRecord[] = []
  for (const rel of ['runtime/memories.json', 'documents/index.json']) {
    const abs = join(rootDir, rel)
    if (!existsSync(abs)) continue
    try {
      const parsed = JSON.parse(readFileSync(abs, 'utf-8')) as unknown
      records.push(...extractMemloomJsonRecords(parsed, abs))
    } catch {
      // skip invalid json
    }
  }
  const spacesDir = join(rootDir, 'spaces')
  if (existsSync(spacesDir)) {
    try {
      for (const name of readdirSync(spacesDir).filter(f => f.endsWith('.json')).slice(0, 20)) {
        const abs = join(spacesDir, name)
        const parsed = JSON.parse(readFileSync(abs, 'utf-8')) as unknown
        records.push(...extractMemloomJsonRecords(parsed, abs, name.replace(/\.json$/, '')))
      }
    } catch {
      // skip unreadable spaces
    }
  }
  for (const mdName of ['USER.md', 'MEMORY.md']) {
    const abs = join(rootDir, mdName)
    if (!existsSync(abs)) continue
    try {
      records.push(...extractMemloomMarkdownRecords(readFileSync(abs, 'utf-8'), abs))
    } catch {
      // skip unreadable markdown
    }
  }
  return records
}

function scoreKeywordMatch(text: string, query: string): number {
  const tokens = query.toLowerCase().split(/[\s,，;；]+/).filter(Boolean)
  if (tokens.length === 0) return 0.5
  const lower = text.toLowerCase()
  let hits = 0
  for (const tok of tokens) {
    if (lower.includes(tok)) hits += 1
  }
  if (hits === 0) return 0
  return Math.min(0.99, Math.round((0.55 + (hits / tokens.length) * 0.44) * 100) / 100)
}

function probeLocalScaleBrainProvider(
  base: Omit<MemoryHubProviderState, 'available' | 'detectedPaths' | 'itemCount' | 'reason'>,
  stored: { enabled: boolean },
  ctx: { projectDir: string | null; scaleDir?: string },
): MemoryHubProviderState {
  const dbPath = ctx.projectDir
    ? join(resolveScaleRoot(resolve(ctx.projectDir), ctx.scaleDir), 'memory', 'brain.sqlite')
    : null
  const hasDb = Boolean(dbPath && existsSync(dbPath))
  const detectedPaths = hasDb && dbPath ? [dbPath] : []
  if (!hasDb || !dbPath || !ctx.projectDir) {
    const reason = !stored.enabled ? '已在 Memory Hub 停用' : '当前项目尚未初始化本地记忆库'
    return { ...base, available: false, detectedPaths, itemCount: 0, reason }
  }
  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({ projectDir: resolve(ctx.projectDir), scaleDir: ctx.scaleDir, dbPath })
    const itemCount = brain.list({}).length
    const reason = stored.enabled ? `本地 MemoryBrain 已就绪（${itemCount} 条）` : '已在 Memory Hub 停用'
    return { ...base, available: stored.enabled, detectedPaths, itemCount, reason }
  } catch (err) {
    const reason = isSqliteUnavailableError(err)
      ? SQLITE_STANDALONE_UNAVAILABLE_REASON
      : '本地记忆库暂时无法读取，请检查数据库文件状态'
    return { ...base, available: false, detectedPaths, itemCount: 0, reason }
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

function probeHubProvider(
  seed: HubProviderSeed,
  stored: { enabled: boolean; endpoint?: string; apiKeyEnv?: string },
  ctx: {
    projectDir: string | null
    scaleDir?: string
    homeDir: string
    memorySpace: string
    orderIndex: number
    legacyMap: Map<string, MemoryProviderStatus>
    memloomCliReady: boolean
    memloomRoots: string[]
  },
): MemoryHubProviderState {
  const base = {
    id: seed.id,
    kind: seed.kind,
    name: seed.name,
    badge: seed.badge,
    enabled: stored.enabled,
    priority: seed.priority,
    orderIndex: ctx.orderIndex,
    isPrimary: ctx.orderIndex === 0,
    ...(stored.endpoint ? { endpoint: stored.endpoint } : {}),
    ...(seed.apiKeyEnv ? { apiKeyEnv: seed.apiKeyEnv, apiKeyConfigured: Boolean(process.env[seed.apiKeyEnv]?.trim()) } : {}),
    memorySpace: ctx.memorySpace,
    capabilities: seed.capabilities,
  }
  if (seed.kind === 'memloom') {
    const roots = ctx.memloomRoots
    const cliReady = ctx.memloomCliReady
    const count = roots.reduce((sum, r) => sum + readMemloomRecordsFromRoot(r).length, 0)
    const available = stored.enabled && (roots.length > 0 || cliReady)
    const reason = !stored.enabled ? '已在 Memory Hub 停用' : available ? `已发现 ${roots.length} 个本地 Memloom 目录（${count} 条记忆）` : '未检测到 .mnemon / ~/.memloom 或 memloom CLI'
    return { ...base, available, detectedPaths: roots, itemCount: count, reason }
  }
  if (seed.kind === 'scale-brain') {
    return probeLocalScaleBrainProvider(base, stored, ctx)
  }
  if (seed.kind === 'gbrain' || seed.kind === 'hrain') {
    if (!stored.enabled) {
      return { ...base, available: false, detectedPaths: [], itemCount: 0, reason: '已在 Memory Hub 停用' }
    }
    const leg = ctx.legacyMap.get(seed.id)
    const available = Boolean(leg?.available || stored.endpoint)
    return { ...base, available, detectedPaths: [], itemCount: 0, reason: leg?.reason ?? (stored.endpoint ? '已配置远端 Endpoint' : '未就绪') }
  }
  if (seed.kind === 'hindsight') {
    const dir = join(ctx.homeDir, '.hindsight')
    const hasDir = existsSync(dir)
    const hasEndpoint = Boolean(stored.endpoint || process.env.HINDSIGHT_ENDPOINT)
    const available = stored.enabled && (hasDir || hasEndpoint)
    return { ...base, available, detectedPaths: hasDir ? [dir] : [], itemCount: 0, reason: available ? 'Hindsight 本地目录或接口已就绪' : '未检测到 ~/.hindsight 或 Endpoint' }
  }
  if (seed.kind === 'mem0') {
    const hasKey = Boolean(process.env.MEM0_API_KEY?.trim())
    const hasEndpoint = Boolean(stored.endpoint || process.env.MEM0_ENDPOINT)
    const available = stored.enabled && (hasKey || hasEndpoint)
    return { ...base, available, detectedPaths: [], itemCount: 0, reason: available ? 'Mem0 凭证或 Endpoint 已配置' : '需配置 MEM0_API_KEY 环境变量或 Endpoint' }
  }
  const available = stored.enabled && Boolean(stored.endpoint)
  return { ...base, available, detectedPaths: [], itemCount: 0, reason: available ? `已配置自定义检索接口 ${stored.endpoint}` : '需配置自定义 HTTP Endpoint' }
}

/** 采集 M2 Memory Hub 全量记忆源状态（Memloom 默认 #1）。 */
export function inspectMemoryHub(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  memorySpace?: string
  legacyReport?: MemoryProviderStatusReport | null
  useHealthCache?: boolean
} = {}): MemoryHubSnapshot {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir && existsSync(options.projectDir) ? resolve(options.projectDir) : null
  const cfg = loadMemoryHubConfig(projectDir, options.scaleDir, options.memorySpace, homeDir)
  const memorySpace = options.memorySpace?.trim() || cfg.memorySpace || 'global'
  const byId = new Map(cfg.providers.map(p => [p.id, p]))
  const gbrainEnabled = byId.get('gbrain')?.enabled ?? true
  const hrainEnabled = byId.get('hrain')?.enabled ?? false
  const useHealthCache = options.useHealthCache !== false
  const legacy = options.legacyReport !== undefined
    ? options.legacyReport
    : (projectDir && (gbrainEnabled || hrainEnabled)
        ? inspectMemoryProviders({ projectDir, scaleDir: options.scaleDir, useHealthCache })
        : null)
  const legacyMap = new Map((legacy?.providers ?? []).map(p => [p.id, p]))
  const memloomPaths = detectMemloomRoots(projectDir, homeDir)
  const memloomCliReady = commandExists('memloom')

  const providers = cfg.order.map((id, idx) => {
    const seed = HUB_PROVIDER_SEEDS.find(s => s.id === id)!
    const stored = byId.get(id) ?? { id, enabled: seed.enabled, ...(seed.apiKeyEnv ? { apiKeyEnv: seed.apiKeyEnv } : {}) }
    return probeHubProvider(seed, stored, {
      projectDir,
      scaleDir: options.scaleDir,
      homeDir,
      memorySpace,
      orderIndex: idx,
      legacyMap,
      memloomCliReady,
      memloomRoots: memloomPaths,
    })
  })

  return {
    generatedAt: new Date().toISOString(),
    projectDir,
    memorySpace,
    configPath: globalMemoryHubConfigPath(homeDir),
    memloomDetected: memloomPaths.length > 0,
    memloomCliAvailable: memloomCliReady,
    memloomPaths,
    providers,
    availableCount: providers.filter(p => p.available).length,
  }
}

/** 开关或更新指定全局 Memory Hub 记忆源配置。 */
export function toggleMemoryHubProvider(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  providerId: string
  enabled: boolean
  endpoint?: string
}): MemoryHubSnapshot {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir && existsSync(options.projectDir) ? resolve(options.projectDir) : null
  const cfg = loadMemoryHubConfig(projectDir, options.scaleDir, undefined, homeDir)
  const idx = cfg.providers.findIndex(p => p.id === options.providerId)
  if (idx < 0) throw new Error(`未知的记忆源: ${options.providerId}`)
  const endpointTrimmed = typeof options.endpoint === 'string' && options.endpoint.trim() ? options.endpoint.trim() : undefined
  cfg.providers[idx] = {
    ...cfg.providers[idx],
    enabled: options.enabled,
    ...(endpointTrimmed ? { endpoint: endpointTrimmed } : {}),
  }
  saveMemoryHubConfig(homeDir, cfg)
  const needsFreshGbrainProbe = options.providerId === 'gbrain' && (options.enabled || Boolean(endpointTrimmed))
  if (needsFreshGbrainProbe) invalidateMemoryProviderHealthCache()
  return inspectMemoryHub({ projectDir, scaleDir: options.scaleDir, homeDir, useHealthCache: !needsFreshGbrainProbe })
}

/** 调整全局 Memory Hub 记忆源优先级排序（支持整体顺序或上移/下移）。 */
export function reorderMemoryHubProviders(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  providerId?: string
  direction?: 'up' | 'down'
  order?: string[]
}): MemoryHubSnapshot {
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir && existsSync(options.projectDir) ? resolve(options.projectDir) : null
  const cfg = loadMemoryHubConfig(projectDir, options.scaleDir, undefined, homeDir)
  const validIds = new Set(HUB_PROVIDER_SEEDS.map(s => s.id))
  if (Array.isArray(options.order) && options.order.length > 0) {
    cfg.order = normalizeProviderOrder(options.order, validIds, HUB_PROVIDER_SEEDS.map(s => s.id))
  } else if (options.providerId && options.direction) {
    const idx = cfg.order.indexOf(options.providerId)
    const swapIdx = options.direction === 'up' ? idx - 1 : idx + 1
    if (idx >= 0 && swapIdx >= 0 && swapIdx < cfg.order.length) {
      const next = [...cfg.order]
      const temp = next[idx]
      next[idx] = next[swapIdx]
      next[swapIdx] = temp
      cfg.order = next
    }
  }
  saveMemoryHubConfig(homeDir, cfg)
  return inspectMemoryHub({ projectDir, scaleDir: options.scaleDir, homeDir, useHealthCache: true })
}

/** 兼容保留：绑定全局记忆空间名称。 */
export function bindProjectMemorySpace(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  memorySpace: string
}): MemoryHubSnapshot {
  const space = options.memorySpace.trim()
  if (!space) throw new Error('memorySpace is required')
  const homeDir = options.homeDir ?? homedir()
  const projectDir = options.projectDir && existsSync(options.projectDir) ? resolve(options.projectDir) : null
  const cfg = loadMemoryHubConfig(projectDir, options.scaleDir, space, homeDir)
  cfg.memorySpace = space
  saveMemoryHubConfig(homeDir, cfg)
  return inspectMemoryHub({ projectDir, scaleDir: options.scaleDir, homeDir, memorySpace: space, useHealthCache: true })
}

function recallFromMemloomHub(
  provider: MemoryHubProviderState,
  query: string,
  limit: number,
  memorySpace: string,
  started: number,
): MemoryHubRecallItem[] {
  const allRecords = provider.detectedPaths.flatMap(readMemloomRecordsFromRoot)
  return allRecords
    .map((rec) => {
      const matchScore = scoreKeywordMatch(`${rec.title}\n${rec.summary}`, query)
      const spaceBoost = rec.space && rec.space.toLowerCase() === memorySpace.toLowerCase() ? 0.05 : 0
      return { rec, finalScore: matchScore > 0 ? Math.min(1, matchScore + spaceBoost) : 0 }
    })
    .filter(entry => entry.finalScore > 0)
    .sort((a, b) => b.finalScore - a.finalScore)
    .slice(0, limit)
    .map(({ rec, finalScore }): MemoryHubRecallItem => ({
      provider: provider.id,
      providerKind: provider.kind,
      providerBadge: provider.badge,
      id: rec.id,
      title: rec.title,
      summary: rec.summary,
      score: finalScore,
      confidence: rec.score,
      latencyMs: Math.max(1, Date.now() - started),
      memorySpace: rec.space ?? memorySpace,
      evidencePaths: [rec.evidencePath],
    }))
}

function recallFromLocalBrainHub(
  provider: MemoryHubProviderState,
  query: string,
  limit: number,
  projectDir: string,
  scaleDir: string | undefined,
  memorySpace: string,
  started: number,
): MemoryHubRecallItem[] {
  const dbPath = join(resolveScaleRoot(projectDir, scaleDir), 'memory', 'brain.sqlite')
  if (!existsSync(dbPath)) return []
  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({ projectDir, scaleDir, dbPath })
    const nodes = brain.query(query, { limit }).nodes
    const latencyMs = Math.max(1, Date.now() - started)
    return nodes.map((n): MemoryHubRecallItem => ({
      provider: provider.id,
      providerKind: provider.kind,
      providerBadge: provider.badge,
      id: n.id,
      title: truncate(n.title, 140),
      summary: truncate(n.summary, 500),
      score: clampNumber(n.confidence, 0.78),
      confidence: n.confidence,
      latencyMs,
      memorySpace,
      evidencePaths: n.evidencePaths,
    }))
  } catch (err) {
    if (isSqliteUnavailableError(err)) {
      throw new Error(SQLITE_STANDALONE_UNAVAILABLE_REASON)
    }
    throw err
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

async function recallFromRemoteHub(
  provider: MemoryHubProviderState,
  query: string,
  limit: number,
  memorySpace: string,
  started: number,
): Promise<MemoryHubRecallItem[]> {
  if (!provider.endpoint) return []
  const res = await fetch(new URL('/search', provider.endpoint), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(provider.apiKeyEnv && process.env[provider.apiKeyEnv] ? { authorization: `Bearer ${process.env[provider.apiKeyEnv]}` } : {}),
    },
    body: JSON.stringify({ query, limit, memorySpace }),
    signal: AbortSignal.timeout(2500),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const raw = extractExternalResults(await res.json())
  const latencyMs = Math.max(1, Date.now() - started)
  return raw.slice(0, limit).map((item, idx) => ({
    ...externalToRecall(provider.id, item, idx),
    providerKind: provider.kind,
    providerBadge: provider.badge,
    latencyMs,
    memorySpace,
  }))
}

async function recallFromSingleHubProvider(
  provider: MemoryHubProviderState,
  query: string,
  limit: number,
  projectDir: string,
  scaleDir: string | undefined,
  memorySpace: string,
): Promise<{ items: MemoryHubRecallItem[]; latencyMs: number; error?: string }> {
  const started = Date.now()
  try {
    if (provider.kind === 'memloom') {
      const items = recallFromMemloomHub(provider, query, limit, memorySpace, started)
      return { items, latencyMs: Math.max(1, Date.now() - started) }
    }
    if (provider.kind === 'scale-brain' || provider.kind === 'hrain') {
      const items = recallFromLocalBrainHub(provider, query, limit, projectDir, scaleDir, memorySpace, started)
      return { items, latencyMs: Math.max(1, Date.now() - started) }
    }
    if (provider.kind === 'gbrain' && (commandExists('gbrain') || provider.endpoint)) {
      const report = await recallMemoryProviders({ projectDir, scaleDir, provider: 'gbrain', query, limit })
      const latencyMs = Math.max(1, Date.now() - started)
      const items = report.items.map(i => ({
        provider: provider.id,
        providerKind: provider.kind,
        providerBadge: provider.badge,
        id: i.id,
        title: i.title,
        summary: i.summary,
        score: i.score,
        confidence: i.confidence,
        latencyMs,
        memorySpace,
        evidencePaths: i.evidencePaths,
        sourceUrl: i.sourceUrl,
      }))
      return { items, latencyMs }
    }
    const items = await recallFromRemoteHub(provider, query, limit, memorySpace, started)
    return { items, latencyMs: Math.max(1, Date.now() - started) }
  } catch (err) {
    return { items: [], latencyMs: Math.max(1, Date.now() - started), error: err instanceof Error ? err.message : String(err) }
  }
}

/** 在全部已启用且就绪的记忆源中执行统一实时召回，返回带来源徽章、耗时与 Token 节省率的结果。 */
export async function recallAcrossMemoryProviders(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  query: string
  memorySpace?: string
  providerId?: string
  limit?: number
}): Promise<MemoryHubRecallReport> {
  const query = options.query.trim()
  if (!query) throw new Error('query is required')
  const started = Date.now()
  const hub = inspectMemoryHub({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    memorySpace: options.memorySpace,
  })
  const projectDir = hub.projectDir ?? resolve(options.projectDir ?? process.cwd())
  const limit = Math.max(1, Math.min(30, options.limit ?? 8))
  const targets = hub.providers.filter(p => p.enabled && (!options.providerId || p.id === options.providerId))

  const providerMetrics: MemoryHubRecallReport['providerMetrics'] = []
  const allItems: MemoryHubRecallItem[] = []
  const warnings: string[] = []

  for (const provider of targets) {
    if (!provider.available) {
      providerMetrics.push({ providerId: provider.id, providerBadge: provider.badge, available: false, hitCount: 0, latencyMs: 0 })
      continue
    }
    const res = await recallFromSingleHubProvider(provider, query, limit, projectDir, options.scaleDir, hub.memorySpace)
    providerMetrics.push({
      providerId: provider.id,
      providerBadge: provider.badge,
      available: true,
      hitCount: res.items.length,
      latencyMs: res.latencyMs,
      ...(res.error ? { error: res.error } : {}),
    })
    if (res.error) warnings.push(`${provider.badge}: ${res.error}`)
    allItems.push(...res.items)
  }

  const ranked = allItems.sort((a, b) => b.score - a.score || a.latencyMs - b.latencyMs).slice(0, limit)
  const recalledTokens = estimateTokens(ranked.map(i => `${i.title}\n${i.summary}`).join('\n'))
  const naiveContextTokens = Math.max(recalledTokens, ranked.length * 420)
  const savedTokens = Math.max(0, naiveContextTokens - recalledTokens)
  const reductionPercent = naiveContextTokens > 0 ? Math.round((savedTokens / naiveContextTokens) * 100) : 0

  return {
    ok: true,
    query,
    projectDir,
    memorySpace: hub.memorySpace,
    generatedAt: new Date().toISOString(),
    totalLatencyMs: Math.max(1, Date.now() - started),
    providerMetrics,
    items: ranked,
    tokenSavings: { naiveContextTokens, recalledTokens, savedTokens, reductionPercent },
    warnings,
  }
}

interface MemloomSessionFile {
  pid?: number
  port?: number
  url?: string
  authenticatedUrl?: string
}

function readAliveMemloomSession(homeDir: string, detectedPaths: string[]): MemloomSessionFile | null {
  const dirs = new Set<string>([
    ...detectedPaths,
    join(homeDir, '.memloom'),
    join(homeDir, '.mnemon'),
  ])
  for (const dir of dirs) {
    const sessFile = join(dir, 'studio-session.json')
    if (!existsSync(sessFile)) continue
    try {
      const parsed = JSON.parse(readFileSync(sessFile, 'utf-8')) as MemloomSessionFile
      if (!parsed.url && !parsed.authenticatedUrl) continue
      if (typeof parsed.pid === 'number' && parsed.pid > 0) {
        try {
          process.kill(parsed.pid, 0)
          return parsed
        } catch {
          // stale session pid
        }
      }
    } catch { /* ignore invalid session json */ }
  }
  return null
}

function resolveLocalMemloomCliEntry(projectDir?: string | null, homeDir?: string): string | null {
  const candidates: string[] = []
  if (process.env.MEMLOOM_CLI_PATH?.trim()) candidates.push(process.env.MEMLOOM_CLI_PATH.trim())
  if (projectDir?.trim()) {
    const base = resolve(projectDir)
    candidates.push(
      resolve(base, '..', 'memloom', 'dist', 'cli.js'),
      resolve(base, '..', 'maple', 'memloom', 'dist', 'cli.js'),
      resolve(base, 'node_modules', '@hongmaple0820', 'memloom', 'dist', 'cli.js'),
    )
  }
  if (homeDir) {
    candidates.push(join(homeDir, '.memloom', 'cli', 'dist', 'cli.js'))
  }
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return null
}

/** 探测并真实启动 Memloom Studio（优先复用已存活会话，其次拉起 CLI / 本地 dist/cli.js 并打开浏览器）。 */
export function launchMemloomStudioAction(options: {
  projectDir?: string | null
  homeDir?: string
  dryRun?: boolean
} = {}): {
  ok: boolean
  available: boolean
  launched: boolean
  mode: 'session' | 'cli' | 'local-cli' | 'directory' | 'unavailable'
  command: string
  url?: string
  detectedPaths: string[]
  message: string
} {
  const homeDir = options.homeDir ?? homedir()
  const detectedPaths = detectMemloomRoots(options.projectDir, homeDir)
  const shouldSpawn = options.dryRun !== true && !process.env.VITEST

  // 1. Reuse already-running Memloom Studio session immediately
  const aliveSession = readAliveMemloomSession(homeDir, detectedPaths)
  const liveUrl = aliveSession?.authenticatedUrl ?? aliveSession?.url
  if (liveUrl) {
    if (shouldSpawn) {
      void openSafeExternalUrl(liveUrl).catch(() => {})
    }
    return {
      ok: true,
      available: true,
      launched: shouldSpawn,
      mode: 'session',
      command: 'memloom studio',
      url: liveUrl,
      detectedPaths,
      message: `已打开运行中的 Memloom Studio (${aliveSession?.url ?? liveUrl})`,
    }
  }

  // 2. Spawn global `memloom` CLI or sibling local `memloom/dist/cli.js`
  const cliReady = commandExists('memloom')
  const localCli = resolveLocalMemloomCliEntry(options.projectDir, homeDir)
  const workspaceArgs = options.projectDir?.trim() ? ['--workspace', resolve(options.projectDir)] : []

  if (cliReady || localCli) {
    const cmdLabel = cliReady ? 'memloom studio' : `node "${localCli}" studio`
    let launched = false
    if (shouldSpawn) {
      try {
        const child = cliReady
          ? spawn('memloom', ['studio', ...workspaceArgs], {
              detached: true,
              stdio: 'ignore',
              shell: process.platform === 'win32',
              windowsHide: true,
            })
          : spawn(process.execPath, [localCli!, 'studio', ...workspaceArgs], {
              detached: true,
              stdio: 'ignore',
              windowsHide: true,
            })
        child.unref()
        launched = true
      } catch {
        launched = false
      }
    }
    return {
      ok: true,
      available: true,
      launched,
      mode: cliReady ? 'cli' : 'local-cli',
      command: cmdLabel,
      detectedPaths,
      message: launched
        ? '正在启动 Memloom Studio 并在系统浏览器中打开（若未自动弹出，请稍候 2 秒再点一次复用会话）'
        : `已检测到 Memloom（${cmdLabel}），可执行该命令启动图形工作台`,
    }
  }

  if (detectedPaths.length > 0) {
    return {
      ok: true,
      available: true,
      launched: false,
      mode: 'directory',
      command: 'npx @hongmaple0820/memloom studio',
      detectedPaths,
      message: `已挂载本地 Memloom 记忆目录（${detectedPaths[0]}），未找到 memloom 可执行程序，请运行 npx @hongmaple0820/memloom studio`,
    }
  }
  return {
    ok: false,
    available: false,
    launched: false,
    mode: 'unavailable',
    command: 'npx @hongmaple0820/memloom studio',
    detectedPaths: [],
    message: '未检测到本地 Memloom 目录或 CLI，请先安装 @hongmaple0820/memloom',
  }
}
