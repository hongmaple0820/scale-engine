// SCALE Engine — SkillHub App Actions for Unified Studio (SEP-1865 + HTTP)
// Dispatches all skill_hub_*, skill_market_*, skill_compose*, and skill_outcome_* actions.

import { saveStudioPlaybook } from './PlaybookRegistry.js'
import {
  addMarketSource,
  buildPlaybookFromWorkflow,
  collectSkillHubSnapshot,
  composeTaskSkills,
  installMarketSkill,
  logSkillOutcome,
  previewMarketSkill,
  readSkillContent,
  removeMarketSource,
  saveSkillContent,
  searchSkillMarket,
  syncSkillToPlatforms,
  toggleMarketSource,
  toggleSkillEnabled,
  uninstallSkill,
} from './SkillHubFacade.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import type {
  ComposedSkillWorkflow,
  SkillMarketItem,
  SkillMarketSourceKind,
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

  if (action === 'skill_hub_refresh') {
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
    return { ok: true, action, skillHub }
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
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
    return { ok: result.ok, action, saveResult: result, skillHub }
  }

  if (action === 'skill_hub_toggle') {
    const rootDir = asTrimmed(args.rootDir)
    const slug = asTrimmed(args.slug)
    const enabled = Boolean(args.enabled)
    if (!rootDir || !slug) throw new Error('rootDir and slug are required')
    const toggleResult = toggleSkillEnabled({ ...scope, rootDir, slug, enabled })
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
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
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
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
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
    return { ok: uninstallPreview.ok, action, uninstallPreview, skillHub, error: uninstallPreview.error }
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
    const skillHub = collectSkillHubSnapshot({ ...scope, forceRefresh: true })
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
    const skillHub = collectSkillHubSnapshot({ ...scope })
    return { ok: true, action, source, skillHub }
  }

  if (action === 'skill_market_source_toggle') {
    const id = asTrimmed(args.id)
    if (!id) throw new Error('id is required')
    const sources = toggleMarketSource({ homeDir: ctx.homeDir, id, enabled: Boolean(args.enabled) })
    const skillHub = collectSkillHubSnapshot({ ...scope })
    return { ok: true, action, sources, skillHub }
  }

  if (action === 'skill_market_source_remove') {
    const id = asTrimmed(args.id)
    if (!id) throw new Error('id is required')
    const sources = removeMarketSource({ homeDir: ctx.homeDir, id })
    const skillHub = collectSkillHubSnapshot({ ...scope })
    return { ok: true, action, sources, skillHub }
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
