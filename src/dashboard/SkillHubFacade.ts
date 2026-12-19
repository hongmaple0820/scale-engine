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

  return {
    ...scan,
    marketSources,
    outcomeTopSkills,
    trashCount,
    trackedSkillCount: Object.keys(ledger.entries).length,
    updatePolicy: ledger.updatePolicy,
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
