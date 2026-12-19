// SCALE Engine — SkillHub App Actions for Unified Studio (SEP-1865 + HTTP)
// Dispatches all skill_hub_*, skill_market_*, skill_compose*, and skill_outcome_* actions.

import { saveStudioPlaybook } from './PlaybookRegistry.js'
import {
  addMarketSource,
  batchUpdateMarketSkills,
  buildPlaybookFromWorkflow,
  checkMarketSkillUpdates,
  collectSkillHubSnapshot,
  composeTaskSkills,
  dedupeSkills,
  installMarketSkill,
  listSkillTrash,
  logSkillOutcome,
  previewMarketSkill,
  queryInstalledSkills,
  readSkillContent,
  readSkillUpdatePolicy,
  removeMarketSource,
  restoreSkillTrash,
  saveSkillContent,
  saveSkillUpdatePolicy,
  searchSkillMarket,
  syncSkillToPlatforms,
  toggleMarketSource,
  toggleSkillEnabled,
  uninstallSkill,
} from './SkillHubFacade.js'
import { listRecentSkillInstallJobs } from '../skills/SkillInstallTracker.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import type {
  ComposedSkillWorkflow,
  SkillMarketItem,
  SkillMarketSourceKind,
  SkillRootScope,
  SkillUpdateCheckIntervalHours,
} from '../shared/skillHubTypes.js'

export interface SkillHubActionContext {
  homeDir: string
  projectDir?: string
  scaleDir?: string
}

function asTrimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map(item => String(item ?? '').trim()).filter(Boolean)
}

const VALID_SCOPES = new Set<SkillRootScope>(['project', 'universal', 'agent', 'plugin'])

function asScopePriority(value: unknown): SkillRootScope[] | undefined {
  const list = asStringArray(value).filter((s): s is SkillRootScope => VALID_SCOPES.has(s as SkillRootScope))
  return list.length > 0 ? list : undefined
}

function asCheckInterval(value: unknown): SkillUpdateCheckIntervalHours | undefined {
  const num = typeof value === 'number' ? value : Number(value)
  if (num === 6 || num === 24 || num === 168) return num
  return undefined
}

export async function handleSkillHubAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: SkillHubActionContext,
): Promise<Record<string, unknown> | null> {
  if (
    !action.startsWith('skill_hub_')
    && !action.startsWith('skill_market_')
    && !action.startsWith('skill_compose')
    && !action.startsWith('skill_outcome_')
  ) {
    return null
  }

  const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir) ?? undefined
  const scope = {
    homeDir: ctx.homeDir,
    projectDir: activeDir,
    scaleDir: ctx.scaleDir ?? '.scale',
  }
  const slimOpt = args.slim === false ? {} : { slimSkillLimit: 60 }

  if (action === 'skill_hub_refresh') {
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: true, action, skillHub }
  }

  if (action === 'skill_hub_query') {
    const skillHubQuery = queryInstalledSkills({
      ...scope,
      query: asTrimmed(args.query),
      platformId: asTrimmed(args.platformId),
      status: asTrimmed(args.status) as 'all' | 'enabled' | 'disabled' | 'duplicate' | undefined,
      sortBy: asTrimmed(args.sortBy) as 'name' | 'platform' | 'lines' | 'status' | undefined,
      page: typeof args.page === 'number' ? args.page : Number(args.page) || 1,
      pageSize: typeof args.pageSize === 'number' ? args.pageSize : Number(args.pageSize) || 24,
      forceRefresh: Boolean(args.forceRefresh),
    })
    return { ok: true, action, skillHubQuery }
  }

  if (action === 'skill_hub_read') {
    const skillMdPath = asTrimmed(args.skillMdPath)
    if (!skillMdPath) throw new Error('skillMdPath is required')
    const detail = readSkillContent({ ...scope, skillMdPath })
    return { ok: true, action, skillDetail: detail }
  }

  if (action === 'skill_hub_save') {
    const skillMdPath = asTrimmed(args.skillMdPath)
    const content = typeof args.content === 'string' ? args.content : undefined
    if (!skillMdPath || content === undefined) throw new Error('skillMdPath and content are required')
    const result = saveSkillContent({ ...scope, skillMdPath, content })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: result.ok, action, saveResult: result, skillHub }
  }

  if (action === 'skill_hub_toggle') {
    const rootDir = asTrimmed(args.rootDir)
    const slug = asTrimmed(args.slug)
    const enabled = Boolean(args.enabled)
    if (!rootDir || !slug) throw new Error('rootDir and slug are required')
    const toggleResult = toggleSkillEnabled({ ...scope, rootDir, slug, enabled })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: toggleResult.ok, action, toggleResult, skillHub, error: toggleResult.error }
  }

  if (action === 'skill_hub_sync') {
    const sourceSkillDir = asTrimmed(args.sourceSkillDir)
    const slug = asTrimmed(args.slug)
    const targetPlatformIds = asStringArray(args.targetPlatformIds)
    if (!sourceSkillDir || !slug || targetPlatformIds.length === 0) {
      throw new Error('sourceSkillDir, slug, and targetPlatformIds are required')
    }
    const syncResult = syncSkillToPlatforms({
      ...scope,
      sourceSkillDir,
      slug,
      targetPlatformIds,
      overwrite: Boolean(args.overwrite),
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: syncResult.ok, action, syncResult, skillHub }
  }

  if (action === 'skill_hub_uninstall_preview') {
    const rootDir = asTrimmed(args.rootDir)
    const slug = asTrimmed(args.slug)
    if (!rootDir || !slug) throw new Error('rootDir and slug are required')
    const uninstallPreview = uninstallSkill({
      ...scope,
      rootDir,
      slug,
      dryRun: true,
      permanent: Boolean(args.permanent),
    })
    return { ok: uninstallPreview.ok, action, uninstallPreview, error: uninstallPreview.error }
  }

  if (action === 'skill_hub_uninstall_apply') {
    const rootDir = asTrimmed(args.rootDir)
    const slug = asTrimmed(args.slug)
    if (!rootDir || !slug) throw new Error('rootDir and slug are required')
    const uninstallPreview = uninstallSkill({
      ...scope,
      rootDir,
      slug,
      dryRun: false,
      permanent: Boolean(args.permanent),
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: uninstallPreview.ok, action, uninstallPreview, skillHub, error: uninstallPreview.error }
  }

  if (action === 'skill_hub_trash_list') {
    const trashItems = listSkillTrash({ homeDir: ctx.homeDir })
    return { ok: true, action, trashItems }
  }

  if (action === 'skill_hub_trash_restore') {
    const trashName = asTrimmed(args.trashName)
    const targetPlatformId = asTrimmed(args.targetPlatformId)
    if (!trashName || !targetPlatformId) {
      throw new Error('trashName and targetPlatformId are required')
    }
    const trashRestore = restoreSkillTrash({
      ...scope,
      trashName,
      targetPlatformId,
      overwrite: Boolean(args.overwrite),
    })
    const trashItems = listSkillTrash({ homeDir: ctx.homeDir })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return {
      ok: trashRestore.ok,
      action,
      trashRestore,
      trashItems,
      skillHub,
      error: trashRestore.error,
    }
  }

  if (action === 'skill_hub_dedupe_preview') {
    const slugs = asStringArray(args.slugs)
    const dedupeResult = dedupeSkills({
      ...scope,
      dryRun: true,
      keepScopePriority: asScopePriority(args.keepScopePriority),
      keepPlatform: asTrimmed(args.keepPlatform),
      slugs: slugs.length > 0 ? slugs : undefined,
      maxSkillsPerRoot: typeof args.maxSkillsPerRoot === 'number' ? args.maxSkillsPerRoot : undefined,
    })
    return { ok: dedupeResult.ok, action, dedupeResult }
  }

  if (action === 'skill_hub_dedupe_apply') {
    const slugs = asStringArray(args.slugs)
    const dedupeResult = dedupeSkills({
      ...scope,
      dryRun: false,
      keepScopePriority: asScopePriority(args.keepScopePriority),
      keepPlatform: asTrimmed(args.keepPlatform),
      slugs: slugs.length > 0 ? slugs : undefined,
      maxSkillsPerRoot: typeof args.maxSkillsPerRoot === 'number' ? args.maxSkillsPerRoot : undefined,
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: dedupeResult.ok, action, dedupeResult, skillHub }
  }

  if (action === 'skill_market_search') {
    const marketSearch = await searchSkillMarket({
      ...scope,
      query: asTrimmed(args.query),
      category: asTrimmed(args.category),
      sourceId: asTrimmed(args.sourceId),
      offlineOnly: Boolean(args.offlineOnly),
      forceRefresh: Boolean(args.forceRefresh),
      limit: typeof args.limit === 'number' ? args.limit : undefined,
    })
    return { ok: true, action, marketSearch }
  }

  if (action === 'skill_market_preview') {
    const item = args.item as SkillMarketItem | undefined
    if (!item || typeof item !== 'object' || !item.slug) throw new Error('item is required')
    const marketPreview = await previewMarketSkill({
      ...scope,
      item,
      offlineOnly: Boolean(args.offlineOnly),
    })
    return { ok: true, action, marketPreview }
  }

  if (action === 'skill_market_install_jobs') {
    const limit = typeof args.limit === 'number' ? args.limit : 20
    return { ok: true, action, installJobs: listRecentSkillInstallJobs(limit) }
  }

  if (action === 'skill_market_install') {
    const item = args.item as SkillMarketItem | undefined
    const targetPlatformIds = asStringArray(args.targetPlatformIds)
    if (!item || typeof item !== 'object' || !item.slug || targetPlatformIds.length === 0) {
      throw new Error('item and targetPlatformIds are required')
    }
    const marketInstall = await installMarketSkill({
      ...scope,
      item,
      targetPlatformIds,
      overwrite: Boolean(args.overwrite),
      updateLock: args.updateLock !== false,
      offlineOnly: Boolean(args.offlineOnly),
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return {
      ok: marketInstall.ok,
      action,
      marketInstall,
      skillHub,
      error: marketInstall.error,
    }
  }

  if (action === 'skill_market_source_add') {
    const kind = asTrimmed(args.kind) as SkillMarketSourceKind | undefined
    const label = asTrimmed(args.label)
    const location = asTrimmed(args.location)
    if (!kind || !label || !location) throw new Error('kind, label, and location are required')
    const source = addMarketSource({ homeDir: ctx.homeDir, kind, label, location, id: asTrimmed(args.id) })
    const skillHub = collectSkillHubSnapshot({ ...scope, ...slimOpt })
    return { ok: true, action, source, skillHub }
  }

  if (action === 'skill_market_source_toggle') {
    const id = asTrimmed(args.id)
    if (!id) throw new Error('id is required')
    const sources = toggleMarketSource({ homeDir: ctx.homeDir, id, enabled: Boolean(args.enabled) })
    const skillHub = collectSkillHubSnapshot({ ...scope, ...slimOpt })
    return { ok: true, action, sources, skillHub }
  }

  if (action === 'skill_market_source_remove') {
    const id = asTrimmed(args.id)
    if (!id) throw new Error('id is required')
    const sources = removeMarketSource({ homeDir: ctx.homeDir, id })
    const skillHub = collectSkillHubSnapshot({ ...scope, ...slimOpt })
    return { ok: true, action, sources, skillHub }
  }

  if (action === 'skill_market_check_updates') {
    const updateCheck = await checkMarketSkillUpdates({
      ...scope,
      offlineOnly: Boolean(args.offlineOnly),
      forceRefresh: Boolean(args.forceRefresh),
      sourceId: asTrimmed(args.sourceId),
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, ...slimOpt })
    return { ok: updateCheck.ok, action, updateCheck, skillHub }
  }

  if (action === 'skill_market_batch_update') {
    const slugs = asStringArray(args.slugs)
    const targetPlatformIds = asStringArray(args.targetPlatformIds)
    const batchUpdate = await batchUpdateMarketSkills({
      ...scope,
      slugs: slugs.length > 0 ? slugs : undefined,
      force: Boolean(args.force),
      targetPlatformIds: targetPlatformIds.length > 0 ? targetPlatformIds : undefined,
      offlineOnly: Boolean(args.offlineOnly),
      forceRefresh: Boolean(args.forceRefresh),
      updateLock: args.updateLock !== false,
    })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true, ...slimOpt })
    return { ok: batchUpdate.ok, action, batchUpdate, skillHub }
  }

  if (action === 'skill_market_update_policy') {
    const hasAutoCheck = typeof args.autoCheck === 'boolean'
    const interval = asCheckInterval(args.checkIntervalHours)
    const updatePolicy = hasAutoCheck || interval !== undefined
      ? saveSkillUpdatePolicy({
          homeDir: ctx.homeDir,
          autoCheck: hasAutoCheck ? (args.autoCheck as boolean) : undefined,
          checkIntervalHours: interval,
        })
      : readSkillUpdatePolicy({ homeDir: ctx.homeDir })
    const skillHub = collectSkillHubSnapshot({ ...scope, ...slimOpt })
    return { ok: true, action, updatePolicy, skillHub }
  }

  if (action === 'skill_compose') {
    const task = asTrimmed(args.task)
    if (!task) throw new Error('task is required')
    const levelRaw = (asTrimmed(args.level) ?? 'M').toUpperCase()
    const level = levelRaw === 'S' || levelRaw === 'M' || levelRaw === 'L' || levelRaw === 'CRITICAL' ? levelRaw : 'M'
    const composedWorkflow = composeTaskSkills({
      task,
      level,
      files: asStringArray(args.files),
      services: asStringArray(args.services),
      phase: asTrimmed(args.phase),
      maxSkills: typeof args.maxSkills === 'number' ? args.maxSkills : undefined,
      projectDir: activeDir,
      scaleDir: scope.scaleDir,
      homeDir: ctx.homeDir,
      includeMarketSuggestions: args.includeMarketSuggestions !== false,
    })
    return { ok: true, action, composedWorkflow }
  }

  if (action === 'skill_compose_save_playbook') {
    const workflow = args.workflow as ComposedSkillWorkflow | undefined
    if (!workflow || typeof workflow !== 'object' || !workflow.task) {
      throw new Error('workflow is required')
    }
    const draft = buildPlaybookFromWorkflow(workflow)
    const saved = saveStudioPlaybook({
      homeDir: ctx.homeDir,
      title: draft.title,
      summary: draft.summary,
      icon: 'sparkles',
      domain: draft.domain,
      subTab: draft.subTab,
      steps: draft.steps,
      promptTemplate: draft.promptTemplate,
    })
    return { ok: true, action, playbook: saved.playbook, playbooks: saved.playbooks }
  }

  if (action === 'skill_outcome_record') {
    if (!activeDir) throw new Error('Active project workspace is required to record skill outcomes')
    const skillIds = asStringArray(args.skillIds)
    if (skillIds.length === 0) throw new Error('skillIds are required')
    const record = logSkillOutcome(activeDir, scope.scaleDir, {
      taskId: asTrimmed(args.taskId),
      compositionId: asTrimmed(args.compositionId),
      domain: asTrimmed(args.domain) ?? 'general',
      skillIds,
      success: Boolean(args.success),
      gatePassed: args.gatePassed !== false,
      notes: asTrimmed(args.notes),
    })
    const skillHub = collectSkillHubSnapshot({ ...scope })
    return { ok: true, action, outcomeRecord: record, skillHub }
  }

  return null
}
