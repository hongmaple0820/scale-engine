// SCALE Engine — Skill Provenance Ledger & Auto/Batch Update Engine
// Persists ~/.scale/skill-ledger.json with installed provenance and update policy.
// Performs 3-way update classification (up-to-date | update-available | modified-locally)
// to protect user-customized local skills from silent overwrites, and runs batch updates
// strictly through the SkillMarketClient safety audit gate.

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { scanUnifiedSkills } from './SkillHubManager.js'
import type { FetchLike } from './SkillMarketFetch.js'
import type {
  SkillBatchUpdateItemResult,
  SkillBatchUpdateResult,
  SkillLedgerDocument,
  SkillLedgerEntry,
  SkillMarketInstallResult,
  SkillMarketItem,
  SkillMarketSearchResult,
  SkillMarketSourceKind,
  SkillUpdateCheckIntervalHours,
  SkillUpdateCheckItem,
  SkillUpdateCheckResult,
  SkillUpdatePolicy,
  SkillUpdateStatus,
  UnifiedInstalledSkill,
} from '../shared/skillHubTypes.js'

const VALID_INTERVALS = new Set<number>([6, 24, 168])

export const DEFAULT_SKILL_UPDATE_POLICY: SkillUpdatePolicy = {
  autoCheck: true,
  checkIntervalHours: 24,
}

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

function normalizeInterval(value: unknown, fallback: SkillUpdateCheckIntervalHours = 24): SkillUpdateCheckIntervalHours {
  const num = typeof value === 'number' ? value : Number(value)
  if (VALID_INTERVALS.has(num)) return num as SkillUpdateCheckIntervalHours
  return fallback
}

function normalizePolicy(raw: unknown): SkillUpdatePolicy {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_SKILL_UPDATE_POLICY }
  }
  const obj = raw as Record<string, unknown>
  return {
    autoCheck: typeof obj.autoCheck === 'boolean' ? obj.autoCheck : DEFAULT_SKILL_UPDATE_POLICY.autoCheck,
    checkIntervalHours: normalizeInterval(obj.checkIntervalHours, DEFAULT_SKILL_UPDATE_POLICY.checkIntervalHours),
    ...(typeof obj.lastCheckedAt === 'string' && obj.lastCheckedAt.trim()
      ? { lastCheckedAt: obj.lastCheckedAt.trim() }
      : {}),
  }
}

function normalizeEntry(raw: unknown): SkillLedgerEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const slug = typeof obj.slug === 'string' ? obj.slug.trim().toLowerCase() : ''
  const sourceId = typeof obj.sourceId === 'string' ? obj.sourceId.trim() : ''
  const sourceKind = typeof obj.sourceKind === 'string' ? (obj.sourceKind.trim() as SkillMarketSourceKind) : 'curated'
  const repoOrUrl = typeof obj.repoOrUrl === 'string' ? obj.repoOrUrl.trim() : ''
  const installedSha256 = typeof obj.installedSha256 === 'string' ? obj.installedSha256.trim() : ''
  const installedAt = typeof obj.installedAt === 'string' && obj.installedAt.trim()
    ? obj.installedAt.trim()
    : new Date().toISOString()
  if (!slug || !sourceId || !installedSha256) return null
  const platforms = Array.isArray(obj.platforms)
    ? Array.from(new Set(obj.platforms.map(p => String(p ?? '').trim()).filter(Boolean)))
    : []
  return {
    slug,
    sourceId,
    sourceKind,
    repoOrUrl,
    ...(typeof obj.skillMdUrl === 'string' && obj.skillMdUrl.trim() ? { skillMdUrl: obj.skillMdUrl.trim() } : {}),
    ...(typeof obj.installedVersion === 'string' && obj.installedVersion.trim() ? { installedVersion: obj.installedVersion.trim() } : {}),
    installedSha256,
    installedAt,
    platforms,
  }
}

export function resolveSkillLedgerPath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'skill-ledger.json')
}

export function readSkillLedger(homeDir?: string): SkillLedgerDocument {
  const filePath = resolveSkillLedgerPath(homeDir)
  if (!existsSync(filePath)) {
    return {
      version: 1,
      entries: {},
      updatePolicy: { ...DEFAULT_SKILL_UPDATE_POLICY },
    }
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Record<string, unknown>
    const entriesRaw = parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object'
      ? (parsed.entries as Record<string, unknown>)
      : {}
    const entries: Record<string, SkillLedgerEntry> = {}
    for (const [key, val] of Object.entries(entriesRaw)) {
      const normalized = normalizeEntry(val)
      if (normalized) {
        entries[normalized.slug || key.toLowerCase()] = normalized
      }
    }
    return {
      version: 1,
      entries,
      updatePolicy: normalizePolicy(parsed?.updatePolicy),
    }
  } catch {
    return {
      version: 1,
      entries: {},
      updatePolicy: { ...DEFAULT_SKILL_UPDATE_POLICY },
    }
  }
}

export function writeSkillLedger(ledger: SkillLedgerDocument, homeDir?: string): void {
  const normalized: SkillLedgerDocument = {
    version: 1,
    entries: ledger.entries,
    updatePolicy: normalizePolicy(ledger.updatePolicy),
  }
  atomicWriteJson(resolveSkillLedgerPath(homeDir), normalized)
}

export interface RecordSkillInstallInput {
  slug: string
  sourceId: string
  sourceKind: SkillMarketSourceKind
  repoOrUrl: string
  skillMdUrl?: string
  installedVersion?: string
  installedSha256: string
  platforms: string[]
  installedAt?: string
  homeDir?: string
}

export function recordSkillInstall(input: RecordSkillInstallInput): SkillLedgerEntry {
  const slug = input.slug.trim().toLowerCase()
  if (!slug) {
    throw new Error('Cannot record skill install without a valid slug.')
  }
  const ledger = readSkillLedger(input.homeDir)
  const existing = ledger.entries[slug]
  const incomingPlatforms = Array.from(new Set(input.platforms.map(p => p.trim()).filter(Boolean)))
  const mergedPlatforms = existing && existing.installedSha256 === input.installedSha256
    ? Array.from(new Set([...existing.platforms, ...incomingPlatforms]))
    : incomingPlatforms

  const entry: SkillLedgerEntry = {
    slug,
    sourceId: input.sourceId.trim(),
    sourceKind: input.sourceKind,
    repoOrUrl: input.repoOrUrl.trim(),
    ...(input.skillMdUrl?.trim() ? { skillMdUrl: input.skillMdUrl.trim() } : {}),
    ...(input.installedVersion?.trim() ? { installedVersion: input.installedVersion.trim() } : {}),
    installedSha256: input.installedSha256.trim(),
    installedAt: input.installedAt?.trim() || new Date().toISOString(),
    platforms: mergedPlatforms,
  }

  ledger.entries[slug] = entry
  writeSkillLedger(ledger, input.homeDir)
  return entry
}

export function removeSkillLedgerEntry(slug: string, homeDir?: string): boolean {
  const key = slug.trim().toLowerCase()
  const ledger = readSkillLedger(homeDir)
  if (!ledger.entries[key]) return false
  delete ledger.entries[key]
  writeSkillLedger(ledger, homeDir)
  return true
}

export function getSkillUpdatePolicy(homeDir?: string): SkillUpdatePolicy {
  return readSkillLedger(homeDir).updatePolicy
}

export function updateSkillUpdatePolicy(
  patch: Partial<SkillUpdatePolicy>,
  homeDir?: string,
): SkillUpdatePolicy {
  const ledger = readSkillLedger(homeDir)
  const next: SkillUpdatePolicy = {
    autoCheck: typeof patch.autoCheck === 'boolean' ? patch.autoCheck : ledger.updatePolicy.autoCheck,
    checkIntervalHours: patch.checkIntervalHours !== undefined
      ? normalizeInterval(patch.checkIntervalHours, ledger.updatePolicy.checkIntervalHours)
      : ledger.updatePolicy.checkIntervalHours,
    ...(patch.lastCheckedAt !== undefined
      ? (patch.lastCheckedAt.trim() ? { lastCheckedAt: patch.lastCheckedAt.trim() } : {})
      : (ledger.updatePolicy.lastCheckedAt ? { lastCheckedAt: ledger.updatePolicy.lastCheckedAt } : {})),
  }
  ledger.updatePolicy = next
  writeSkillLedger(ledger, homeDir)
  return next
}

export function isUpdateCheckDue(policy: SkillUpdatePolicy, nowMs: number = Date.now()): boolean {
  if (!policy.autoCheck) return false
  if (!policy.lastCheckedAt) return true
  const lastMs = Date.parse(policy.lastCheckedAt)
  if (!Number.isFinite(lastMs)) return true
  return nowMs - lastMs >= policy.checkIntervalHours * 3_600_000
}

export interface CheckForUpdatesOptions {
  marketItems: SkillMarketItem[]
  installedSkills: UnifiedInstalledSkill[]
  homeDir?: string
  recordCheckTimestamp?: boolean
}

export function checkForUpdates(options: CheckForUpdatesOptions): SkillUpdateCheckResult {
  const ledger = readSkillLedger(options.homeDir)
  const checkedAt = new Date().toISOString()

  const installedBySlug = new Map<string, UnifiedInstalledSkill[]>()
  for (const skill of options.installedSkills) {
    const key = skill.slug.toLowerCase()
    const bucket = installedBySlug.get(key)
    if (bucket) bucket.push(skill)
    else installedBySlug.set(key, [skill])
  }

  const marketBySlug = new Map<string, SkillMarketItem[]>()
  for (const item of options.marketItems) {
    const key = item.slug.toLowerCase()
    const bucket = marketBySlug.get(key)
    if (bucket) bucket.push(item)
    else marketBySlug.set(key, [item])
  }

  const items: SkillUpdateCheckItem[] = []
  let upToDateCount = 0
  let updateAvailableCount = 0
  let modifiedLocallyCount = 0

  const entries = Object.values(ledger.entries).sort((a, b) => a.slug.localeCompare(b.slug))
  for (const entry of entries) {
    const slugKey = entry.slug.toLowerCase()
    const allInstalled = installedBySlug.get(slugKey) ?? []
    const trackedPlatformSet = new Set(entry.platforms.map(p => p.toLowerCase()))
    const trackedInstalled = trackedPlatformSet.size > 0
      ? allInstalled.filter(s => trackedPlatformSet.has(s.platformId.toLowerCase()))
      : allInstalled
    const effectiveInstalled = trackedInstalled.length > 0 ? trackedInstalled : allInstalled

    const localModified = effectiveInstalled.filter(s => s.sha256 !== entry.installedSha256)
    const localModifiedPlatforms = Array.from(new Set(localModified.map(s => s.platformId)))
    const localSha256 = localModified[0]?.sha256 ?? effectiveInstalled[0]?.sha256

    const marketCandidates = marketBySlug.get(slugKey) ?? []
    const marketItem = marketCandidates.find(m => m.sourceId === entry.sourceId) ?? marketCandidates[0]
    const remoteSha256 = marketItem?.sha256
    const latestVersion = marketItem?.version

    const shaChanged = Boolean(remoteSha256 && remoteSha256 !== entry.installedSha256)
    const versionChanged = Boolean(latestVersion && entry.installedVersion && latestVersion !== entry.installedVersion)
    const hasRemoteUpdate = shaChanged || versionChanged

    let status: SkillUpdateStatus
    let reason: string
    if (localModifiedPlatforms.length > 0) {
      status = 'modified-locally'
      modifiedLocallyCount += 1
      reason = hasRemoteUpdate
        ? `本地已在 ${localModifiedPlatforms.join(', ')} 定制修改（且云端存在新版本），默认受保护不被静默覆盖；需显式 force=true 才可覆盖。`
        : `本地已在 ${localModifiedPlatforms.join(', ')} 定制修改（当前 SHA-256 与安装账本不一致），默认受保护不被静默覆盖。`
    } else if (hasRemoteUpdate) {
      status = 'update-available'
      updateAvailableCount += 1
      reason = versionChanged
        ? `云端已有新版本 (${entry.installedVersion} → ${latestVersion})，可安全更新。`
        : '云端 SKILL.md 内容指纹 (SHA-256) 已更新，可安全更新。'
    } else {
      status = 'up-to-date'
      upToDateCount += 1
      reason = effectiveInstalled.length === 0
        ? '账本已记录，但当前扫描目录未发现副本。'
        : '已是最新安装版本。'
    }

    items.push({
      slug: entry.slug,
      status,
      sourceId: entry.sourceId,
      sourceKind: entry.sourceKind,
      repoOrUrl: entry.repoOrUrl,
      skillMdUrl: marketItem?.skillMdUrl ?? entry.skillMdUrl,
      installedVersion: entry.installedVersion,
      latestVersion,
      installedSha256: entry.installedSha256,
      localSha256,
      remoteSha256,
      platforms: entry.platforms,
      localModifiedPlatforms,
      marketItem,
      reason,
    })
  }

  let policy = ledger.updatePolicy
  if (options.recordCheckTimestamp !== false) {
    policy = { ...ledger.updatePolicy, lastCheckedAt: checkedAt }
    ledger.updatePolicy = policy
    writeSkillLedger(ledger, options.homeDir)
  }

  return {
    ok: true,
    checkedAt,
    totalTracked: items.length,
    upToDateCount,
    updateAvailableCount,
    modifiedLocallyCount,
    items,
    policy,
  }
}

export interface BatchUpdateMarketClientLike {
  search(options?: {
    query?: string
    category?: string
    sourceId?: string
    offlineOnly?: boolean
    forceRefresh?: boolean
    installedSkills?: UnifiedInstalledSkill[]
    limit?: number
  }): Promise<SkillMarketSearchResult>
  installFromMarket(options: {
    item: SkillMarketItem
    targetPlatformIds: string[]
    projectDir?: string
    scaleDir?: string
    overwrite?: boolean
    updateLock?: boolean
    skillMarkdownOverride?: string
    offlineOnly?: boolean
  }): Promise<SkillMarketInstallResult>
}

export interface BatchUpdateSkillsOptions {
  slugs?: string[]
  force?: boolean
  targetPlatformIds?: string[]
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  offlineOnly?: boolean
  forceRefresh?: boolean
  updateLock?: boolean
  marketItems?: SkillMarketItem[]
  installedSkills?: UnifiedInstalledSkill[]
  skillMarkdownOverrides?: Record<string, string>
  marketClient?: BatchUpdateMarketClientLike
  fetchImpl?: FetchLike
  allowLocal?: boolean
  timeoutMs?: number
}

function buildFallbackMarketItem(checkItem: SkillUpdateCheckItem): SkillMarketItem | null {
  if (checkItem.marketItem) return checkItem.marketItem
  if (!checkItem.repoOrUrl && !checkItem.skillMdUrl) return null
  return {
    slug: checkItem.slug,
    title: checkItem.slug,
    description: `Tracked skill from ${checkItem.sourceId}`,
    version: checkItem.latestVersion ?? checkItem.installedVersion,
    sourceId: checkItem.sourceId,
    sourceKind: checkItem.sourceKind,
    repoOrUrl: checkItem.repoOrUrl,
    skillMdUrl: checkItem.skillMdUrl,
    sha256: checkItem.remoteSha256,
    trust: checkItem.sourceKind === 'maple-official' ? 'official' : 'community',
    tags: [checkItem.sourceKind],
  }
}

export async function batchUpdateSkills(options: BatchUpdateSkillsOptions = {}): Promise<SkillBatchUpdateResult> {
  const checkedAt = new Date().toISOString()
  const force = Boolean(options.force)
  const installedSkills = options.installedSkills ?? scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    forceRefresh: true,
  }).skills

  let client = options.marketClient
  if (!client) {
    const { SkillMarketClient } = await import('./SkillMarketClient.js')
    client = new SkillMarketClient({
      homeDir: options.homeDir,
      fetchImpl: options.fetchImpl,
      allowLocal: options.allowLocal,
      timeoutMs: options.timeoutMs,
    })
  }

  let marketItems = options.marketItems
  if (!marketItems) {
    const searchRes = await client.search({
      offlineOnly: Boolean(options.offlineOnly),
      forceRefresh: options.forceRefresh ?? !options.offlineOnly,
      installedSkills,
      limit: 200,
    })
    marketItems = searchRes.items
  }

  const checkResult = checkForUpdates({
    marketItems,
    installedSkills,
    homeDir: options.homeDir,
    recordCheckTimestamp: true,
  })

  const checkBySlug = new Map(checkResult.items.map(item => [item.slug.toLowerCase(), item]))
  const requestedSlugs = options.slugs && options.slugs.length > 0
    ? Array.from(new Set(options.slugs.map(s => s.trim().toLowerCase()).filter(Boolean)))
    : checkResult.items.map(item => item.slug.toLowerCase())

  const results: SkillBatchUpdateItemResult[] = []
  let updatedCount = 0
  let skippedCount = 0
  let blockedCount = 0
  let errorCount = 0

  for (const slug of requestedSlugs) {
    const checkItem = checkBySlug.get(slug)
    if (!checkItem) {
      errorCount += 1
      results.push({
        slug,
        status: 'not-found',
        installedTargets: [],
        skippedTargets: [],
        error: `Skill "${slug}" is not tracked in ~/.scale/skill-ledger.json`,
      })
      continue
    }

    if (checkItem.status === 'modified-locally' && !force) {
      skippedCount += 1
      results.push({
        slug: checkItem.slug,
        status: 'skipped-modified-locally',
        installedTargets: [],
        skippedTargets: checkItem.localModifiedPlatforms.map(platformId => ({
          platformId,
          reason: 'Modified locally; pass force=true to overwrite local customizations',
        })),
      })
      continue
    }

    if (checkItem.status === 'up-to-date' && !force) {
      skippedCount += 1
      results.push({
        slug: checkItem.slug,
        status: 'skipped-up-to-date',
        installedTargets: [],
        skippedTargets: [],
      })
      continue
    }

    const marketItem = buildFallbackMarketItem(checkItem)
    if (!marketItem) {
      errorCount += 1
      results.push({
        slug: checkItem.slug,
        status: 'not-found',
        installedTargets: [],
        skippedTargets: [],
        error: `No market source metadata found for "${checkItem.slug}"`,
      })
      continue
    }

    const platforms = options.targetPlatformIds && options.targetPlatformIds.length > 0
      ? options.targetPlatformIds
      : checkItem.platforms.length > 0
        ? checkItem.platforms
        : ['universal']

    try {
      const installRes = await client.installFromMarket({
        item: marketItem,
        targetPlatformIds: platforms,
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        overwrite: true,
        updateLock: options.updateLock,
        skillMarkdownOverride: options.skillMarkdownOverrides?.[checkItem.slug]
          ?? options.skillMarkdownOverrides?.[slug],
        offlineOnly: options.offlineOnly,
      })

      if (installRes.blocked) {
        blockedCount += 1
        results.push({
          slug: checkItem.slug,
          status: 'blocked',
          installedTargets: [],
          skippedTargets: installRes.skippedTargets,
          findings: installRes.findings,
          error: installRes.error ?? 'Blocked by skill safety audit gate',
        })
      } else if (installRes.ok) {
        updatedCount += 1
        results.push({
          slug: checkItem.slug,
          status: 'updated',
          installedTargets: installRes.installedTargets,
          skippedTargets: installRes.skippedTargets,
          findings: installRes.findings,
        })
      } else {
        errorCount += 1
        results.push({
          slug: checkItem.slug,
          status: 'error',
          installedTargets: installRes.installedTargets,
          skippedTargets: installRes.skippedTargets,
          findings: installRes.findings,
          error: installRes.error ?? `Failed to update skill "${checkItem.slug}"`,
        })
      }
    } catch (err) {
      errorCount += 1
      results.push({
        slug: checkItem.slug,
        status: 'error',
        installedTargets: [],
        skippedTargets: [],
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    ok: blockedCount === 0 && errorCount === 0,
    checkedAt,
    updatedCount,
    skippedCount,
    blockedCount,
    errorCount,
    results,
  }
}
