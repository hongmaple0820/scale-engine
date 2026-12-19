// SCALE Engine — SkillHub Facade
// Aggregates SkillHubManager, SkillMarketClient, SkillComposer, and SkillOutcomeStore
// for Unified Studio, REST API routes, CLI, and MCP Server.

import { resolve } from 'node:path'
import {
  collectSkillHubRoots,
  invalidateSkillHubCache,
  listTrashSkills,
  planAndCleanDuplicates,
  readUnifiedSkill,
  restoreSkillFromTrash,
  saveUnifiedSkill,
  scanUnifiedSkills,
  syncSkillAcrossPlatforms,
  toggleUnifiedSkill,
  uninstallUnifiedSkill,
} from '../skills/SkillHubManager.js'
import {
  batchUpdateSkills,
  checkForUpdates,
  getSkillUpdatePolicy,
  readSkillLedger,
  updateSkillUpdatePolicy,
} from '../skills/SkillLedger.js'
import { SkillMarketClient } from '../skills/SkillMarketClient.js'
import {
  composeSkillWorkflow,
  toPlaybookDraft,
  type ComposeSkillWorkflowOptions,
} from '../skills/SkillComposer.js'
import {
  computeSkillOutcomeStats,
  recordSkillOutcome,
  type RecordSkillOutcomeInput,
} from '../skills/SkillOutcomeStore.js'
import type {
  ComposedSkillWorkflow,
  SkillBatchUpdateResult,
  SkillDedupeResult,
  SkillHubQueryResult,
  SkillHubSummarySnapshot,
  SkillMarketInstallResult,
  SkillMarketItem,
  SkillMarketPreview,
  SkillMarketSearchResult,
  SkillMarketSourceEntry,
  SkillMarketSourceKind,
  SkillOutcomeRecord,
  SkillOutcomeStats,
  SkillPlaybookDraft,
  SkillRootScope,
  SkillSaveResult,
  SkillSyncResult,
  SkillTrashItem,
  SkillTrashRestoreResult,
  SkillUninstallPreviewResult,
  SkillUpdateCheckIntervalHours,
  SkillUpdateCheckResult,
  SkillUpdatePolicy,
} from '../shared/skillHubTypes.js'

export interface SkillHubScopeOptions {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  forceRefresh?: boolean
  slimSkillLimit?: number
}

export function collectSkillHubSnapshot(options: SkillHubScopeOptions = {}): SkillHubSummarySnapshot {
  const scaleDirName = options.scaleDir ?? '.scale'
  const scan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: scaleDirName,
    homeDir: options.homeDir,
    forceRefresh: options.forceRefresh,
  })
  const market = new SkillMarketClient({ homeDir: options.homeDir })
  const marketSources = market.listSources()
  const scaleAbs = options.projectDir
    ? resolve(options.projectDir, scaleDirName)
    : undefined
  const outcomeTopSkills = scaleAbs
    ? computeSkillOutcomeStats(scaleAbs).skills.slice(0, 10)
    : []
  const trashCount = listTrashSkills(options.homeDir).length
  const ledger = readSkillLedger(options.homeDir)

  const slimLimit = options.slimSkillLimit
  const truncated = typeof slimLimit === 'number' && slimLimit > 0 && scan.skills.length > slimLimit
  const skills = truncated ? scan.skills.slice(0, slimLimit) : scan.skills

  return {
    ...scan,
    skills,
    ...(truncated ? { skillsTruncated: true } : {}),
    marketSources,
    outcomeTopSkills,
    trashCount,
    trackedSkillCount: Object.keys(ledger.entries).length,
    updatePolicy: ledger.updatePolicy,
  }
}

export function queryInstalledSkills(options: SkillHubScopeOptions & {
  query?: string
  platformId?: string
  status?: 'all' | 'enabled' | 'disabled' | 'duplicate'
  sortBy?: 'name' | 'platform' | 'lines' | 'status'
  page?: number
  pageSize?: number
} = {}): SkillHubQueryResult {
  const scan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir ?? '.scale',
    homeDir: options.homeDir,
    forceRefresh: options.forceRefresh,
  })
  const q = (options.query ?? '').trim().toLowerCase()
  const platform = options.platformId && options.platformId !== 'all' ? options.platformId : ''
  const status = options.status ?? 'all'
  const matched = scan.skills.filter(skill => {
    if (platform && skill.platformId !== platform) return false
    if (status === 'enabled' && !skill.enabled) return false
    if (status === 'disabled' && skill.enabled) return false
    if (status === 'duplicate' && !skill.duplicatePlatforms?.length) return false
    if (!q) return true
    return `${skill.slug} ${skill.name} ${skill.description} ${skill.tags.join(' ')} ${skill.platformLabel}`.toLowerCase().includes(q)
  })
  const sortBy = options.sortBy ?? 'name'
  const sorted = [...matched]
  if (sortBy === 'platform') {
    sorted.sort((a, b) => a.platformLabel.localeCompare(b.platformLabel) || a.name.localeCompare(b.name))
  } else if (sortBy === 'lines') {
    sorted.sort((a, b) => b.lineCount - a.lineCount || a.name.localeCompare(b.name))
  } else if (sortBy === 'status') {
    sorted.sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(Boolean(b.conflict)) - Number(Boolean(a.conflict)) || a.name.localeCompare(b.name))
  } else {
    sorted.sort((a, b) => a.name.localeCompare(b.name))
  }
  const pageSize = Math.max(1, Math.min(200, Math.floor(Number(options.pageSize) || 24)))
  const total = sorted.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.max(1, Math.min(totalPages, Math.floor(Number(options.page) || 1)))
  const start = (page - 1) * pageSize
  return {
    items: sorted.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  }
}

export function readSkillContent(options: SkillHubScopeOptions & { skillMdPath: string }) {
  const roots = collectSkillHubRoots(options)
  return readUnifiedSkill(options.skillMdPath, roots)
}

export function saveSkillContent(options: SkillHubScopeOptions & { skillMdPath: string; content: string }): SkillSaveResult {
  const roots = collectSkillHubRoots(options)
  return saveUnifiedSkill(options.skillMdPath, options.content, roots)
}

export function toggleSkillEnabled(options: SkillHubScopeOptions & { rootDir: string; slug: string; enabled: boolean }) {
  const roots = collectSkillHubRoots(options)
  return toggleUnifiedSkill({
    rootDir: options.rootDir,
    slug: options.slug,
    enabled: options.enabled,
    roots,
  })
}

export function syncSkillToPlatforms(
  options: SkillHubScopeOptions & {
    sourceSkillDir: string
    slug: string
    targetPlatformIds: string[]
    overwrite?: boolean
  },
): SkillSyncResult {
  const roots = collectSkillHubRoots(options)
  return syncSkillAcrossPlatforms({
    sourceSkillDir: options.sourceSkillDir,
    slug: options.slug,
    targetPlatformIds: options.targetPlatformIds,
    overwrite: options.overwrite,
    roots,
  })
}

export function uninstallSkill(
  options: SkillHubScopeOptions & {
    rootDir: string
    slug: string
    dryRun?: boolean
    permanent?: boolean
  },
): SkillUninstallPreviewResult {
  const roots = collectSkillHubRoots(options)
  return uninstallUnifiedSkill({
    rootDir: options.rootDir,
    slug: options.slug,
    dryRun: options.dryRun,
    permanent: options.permanent,
    homeDir: options.homeDir,
    roots,
  })
}

export async function searchSkillMarket(
  options: SkillHubScopeOptions & {
    query?: string
    category?: string
    sourceId?: string
    offlineOnly?: boolean
    forceRefresh?: boolean
    limit?: number
  },
): Promise<SkillMarketSearchResult> {
  const scan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
  })
  const market = new SkillMarketClient({ homeDir: options.homeDir })
  return market.search({
    query: options.query,
    category: options.category,
    sourceId: options.sourceId,
    offlineOnly: options.offlineOnly,
    forceRefresh: options.forceRefresh,
    installedSkills: scan.skills,
    limit: options.limit,
  })
}

export async function previewMarketSkill(
  options: SkillHubScopeOptions & { item: SkillMarketItem; offlineOnly?: boolean },
): Promise<SkillMarketPreview> {
  const scan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
  })
  const market = new SkillMarketClient({ homeDir: options.homeDir })
  return market.previewSkill(options.item, {
    installedSkills: scan.skills,
    offlineOnly: options.offlineOnly,
  })
}

export async function installMarketSkill(
  options: SkillHubScopeOptions & {
    item: SkillMarketItem
    targetPlatformIds: string[]
    overwrite?: boolean
    updateLock?: boolean
    offlineOnly?: boolean
  },
): Promise<SkillMarketInstallResult> {
  const market = new SkillMarketClient({ homeDir: options.homeDir })
  return market.installFromMarket({
    item: options.item,
    targetPlatformIds: options.targetPlatformIds,
    projectDir: options.projectDir ?? undefined,
    scaleDir: options.scaleDir,
    overwrite: options.overwrite,
    updateLock: options.updateLock,
    offlineOnly: options.offlineOnly,
  })
}

export function addMarketSource(options: {
  homeDir?: string
  kind: SkillMarketSourceKind
  label: string
  location: string
  id?: string
}): SkillMarketSourceEntry {
  return new SkillMarketClient({ homeDir: options.homeDir }).addSource(options)
}

export function toggleMarketSource(options: { homeDir?: string; id: string; enabled: boolean }): SkillMarketSourceEntry[] {
  return new SkillMarketClient({ homeDir: options.homeDir }).toggleSource(options.id, options.enabled)
}

export function removeMarketSource(options: { homeDir?: string; id: string }): SkillMarketSourceEntry[] {
  return new SkillMarketClient({ homeDir: options.homeDir }).removeSource(options.id)
}

export function composeTaskSkills(options: ComposeSkillWorkflowOptions): ComposedSkillWorkflow {
  return composeSkillWorkflow(options)
}

export function buildPlaybookFromWorkflow(workflow: ComposedSkillWorkflow): SkillPlaybookDraft {
  return toPlaybookDraft(workflow)
}

export function logSkillOutcome(
  projectDir: string,
  scaleDir: string | undefined,
  input: RecordSkillOutcomeInput,
): SkillOutcomeRecord {
  const scaleAbs = resolve(projectDir, scaleDir ?? '.scale')
  return recordSkillOutcome(scaleAbs, input)
}

export function listSkillOutcomes(
  projectDir: string,
  scaleDir?: string,
  options?: { domain?: string; sinceDays?: number },
): { skills: SkillOutcomeStats[]; totalRecords: number } {
  const scaleAbs = resolve(projectDir, scaleDir ?? '.scale')
  const stats = computeSkillOutcomeStats(scaleAbs, options)
  return { skills: stats.skills, totalRecords: stats.totalRecords }
}

export function listSkillTrash(options: { homeDir?: string } = {}): SkillTrashItem[] {
  return listTrashSkills(options.homeDir)
}

export function restoreSkillTrash(
  options: SkillHubScopeOptions & {
    trashName: string
    targetPlatformId: string
    overwrite?: boolean
  },
): SkillTrashRestoreResult {
  const roots = collectSkillHubRoots(options)
  return restoreSkillFromTrash({
    trashName: options.trashName,
    targetPlatformId: options.targetPlatformId,
    overwrite: options.overwrite,
    roots,
    homeDir: options.homeDir,
  })
}

export function dedupeSkills(
  options: SkillHubScopeOptions & {
    dryRun?: boolean
    keepScopePriority?: SkillRootScope[]
    keepPlatform?: string
    slugs?: string[]
    maxSkillsPerRoot?: number
  } = {},
): SkillDedupeResult {
  return planAndCleanDuplicates({
    dryRun: options.dryRun ?? true,
    keepScopePriority: options.keepScopePriority,
    keepPlatform: options.keepPlatform,
    slugs: options.slugs,
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    maxSkillsPerRoot: options.maxSkillsPerRoot,
  })
}

export async function checkMarketSkillUpdates(
  options: SkillHubScopeOptions & {
    offlineOnly?: boolean
    forceRefresh?: boolean
    sourceId?: string
    marketItems?: SkillMarketItem[]
  } = {},
): Promise<SkillUpdateCheckResult> {
  const scan = scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    forceRefresh: true,
  })
  let marketItems = options.marketItems
  if (!marketItems) {
    const market = new SkillMarketClient({ homeDir: options.homeDir })
    const res = await market.search({
      sourceId: options.sourceId,
      offlineOnly: Boolean(options.offlineOnly),
      forceRefresh: Boolean(options.forceRefresh),
      installedSkills: scan.skills,
      limit: 200,
    })
    marketItems = res.items
  }
  return checkForUpdates({
    marketItems,
    installedSkills: scan.skills,
    homeDir: options.homeDir,
    recordCheckTimestamp: true,
  })
}

export async function batchUpdateMarketSkills(
  options: SkillHubScopeOptions & {
    slugs?: string[]
    force?: boolean
    targetPlatformIds?: string[]
    offlineOnly?: boolean
    forceRefresh?: boolean
    updateLock?: boolean
    marketItems?: SkillMarketItem[]
  } = {},
): Promise<SkillBatchUpdateResult> {
  return batchUpdateSkills({
    slugs: options.slugs,
    force: options.force,
    targetPlatformIds: options.targetPlatformIds,
    projectDir: options.projectDir ?? undefined,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
    offlineOnly: options.offlineOnly,
    forceRefresh: options.forceRefresh,
    updateLock: options.updateLock,
    marketItems: options.marketItems,
  })
}

export function readSkillUpdatePolicy(options: { homeDir?: string } = {}): SkillUpdatePolicy {
  return getSkillUpdatePolicy(options.homeDir)
}

export function saveSkillUpdatePolicy(options: {
  homeDir?: string
  autoCheck?: boolean
  checkIntervalHours?: SkillUpdateCheckIntervalHours
}): SkillUpdatePolicy {
  return updateSkillUpdatePolicy(
    {
      ...(typeof options.autoCheck === 'boolean' ? { autoCheck: options.autoCheck } : {}),
      ...(options.checkIntervalHours !== undefined ? { checkIntervalHours: options.checkIntervalHours } : {}),
    },
    options.homeDir,
  )
}

export { invalidateSkillHubCache }
