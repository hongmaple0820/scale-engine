// SCALE Engine — SkillHub Facade
// Aggregates SkillHubManager, SkillMarketClient, SkillComposer, and SkillOutcomeStore
// for Unified Studio, REST API routes, CLI, and MCP Server.

import { resolve } from 'node:path'
import {
  collectSkillHubRoots,
  invalidateSkillHubCache,
  readUnifiedSkill,
  saveUnifiedSkill,
  scanUnifiedSkills,
  syncSkillAcrossPlatforms,
  toggleUnifiedSkill,
  uninstallUnifiedSkill,
} from '../skills/SkillHubManager.js'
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
  SkillSaveResult,
  SkillSyncResult,
  SkillUninstallPreviewResult,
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

  return {
    ...scan,
    marketSources,
    outcomeTopSkills,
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

export { invalidateSkillHubCache }
