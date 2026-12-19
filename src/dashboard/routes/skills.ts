// SCALE Engine — Dashboard REST Routes for Skills Hub, Cloud Market & Composer

import { homedir } from 'node:os'
import {
  addMarketSource,
  collectSkillHubSnapshot,
  composeTaskSkills,
  installMarketSkill,
  listSkillOutcomes,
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
} from '../SkillHubFacade.js'
import type { DashboardRouteContext } from './types.js'
import type { SkillMarketItem, SkillMarketSourceKind } from '../../shared/skillHubTypes.js'

export function registerSkillRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  const scope = (forceRefresh = false) => ({
    projectDir: ctx.getProjectDir(),
    scaleDir: ctx.getScaleDir(),
    homeDir: homedir(),
    forceRefresh,
  })

  app.get('/api/skills/hub', (c) => {
    const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true'
    const platform = c.req.query('platform')?.trim().toLowerCase()
    const snapshot = collectSkillHubSnapshot(scope(refresh))
    if (platform) {
      return c.json({
        ...snapshot,
        skills: snapshot.skills.filter(s => s.platformId.toLowerCase() === platform),
      })
    }
    return c.json(snapshot)
  })

  app.get('/api/skills/hub/read', (c) => {
    const skillMdPath = c.req.query('path')?.trim()
    if (!skillMdPath) return c.json({ error: 'path query parameter is required' }, 400)
    try {
      return c.json({ ok: true, ...readSkillContent({ ...scope(), skillMdPath }) })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/skills/hub/save', async (c) => {
    const body = await c.req.json<{ skillMdPath?: string; content?: string }>().catch(() => ({} as { skillMdPath?: string; content?: string }))
    if (!body.skillMdPath || typeof body.content !== 'string') {
      return c.json({ error: 'skillMdPath and content are required' }, 400)
    }
    try {
      const result = saveSkillContent({ ...scope(), skillMdPath: body.skillMdPath, content: body.content })
      return c.json(result)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/skills/hub/toggle', async (c) => {
    const body = await c.req.json<{ rootDir?: string; slug?: string; enabled?: boolean }>().catch(() => ({} as { rootDir?: string; slug?: string; enabled?: boolean }))
    if (!body.rootDir || !body.slug || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'rootDir, slug, and enabled are required' }, 400)
    }
    const result = toggleSkillEnabled({ ...scope(), rootDir: body.rootDir, slug: body.slug, enabled: body.enabled })
    return c.json(result, result.ok ? 200 : 400)
  })

  app.post('/api/skills/hub/sync', async (c) => {
    const body = await c.req.json<{ sourceSkillDir?: string; slug?: string; targetPlatformIds?: string[]; overwrite?: boolean }>().catch(() => ({} as { sourceSkillDir?: string; slug?: string; targetPlatformIds?: string[]; overwrite?: boolean }))
    if (!body.sourceSkillDir || !body.slug || !Array.isArray(body.targetPlatformIds)) {
      return c.json({ error: 'sourceSkillDir, slug, and targetPlatformIds are required' }, 400)
    }
    try {
      const result = syncSkillToPlatforms({
        ...scope(),
        sourceSkillDir: body.sourceSkillDir,
        slug: body.slug,
        targetPlatformIds: body.targetPlatformIds,
        overwrite: body.overwrite,
      })
      return c.json(result, result.ok ? 200 : 400)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/skills/hub/uninstall', async (c) => {
    const body = await c.req.json<{ rootDir?: string; slug?: string; dryRun?: boolean; permanent?: boolean }>().catch(() => ({} as { rootDir?: string; slug?: string; dryRun?: boolean; permanent?: boolean }))
    if (!body.rootDir || !body.slug) {
      return c.json({ error: 'rootDir and slug are required' }, 400)
    }
    const result = uninstallSkill({
      ...scope(),
      rootDir: body.rootDir,
      slug: body.slug,
      dryRun: body.dryRun ?? true,
      permanent: body.permanent,
    })
    return c.json(result, result.ok ? 200 : 400)
  })

  app.get('/api/skills/market/sources', (c) => {
    return c.json({ ok: true, sources: collectSkillHubSnapshot(scope()).marketSources })
  })

  app.post('/api/skills/market/sources', async (c) => {
    const body = await c.req.json<{ action?: string; id?: string; kind?: SkillMarketSourceKind; label?: string; location?: string; enabled?: boolean }>().catch(() => ({} as { action?: string; id?: string; kind?: SkillMarketSourceKind; label?: string; location?: string; enabled?: boolean }))
    try {
      if (body.action === 'remove' && body.id) {
        return c.json({ ok: true, sources: removeMarketSource({ homeDir: homedir(), id: body.id }) })
      }
      if (body.action === 'toggle' && body.id && typeof body.enabled === 'boolean') {
        return c.json({ ok: true, sources: toggleMarketSource({ homeDir: homedir(), id: body.id, enabled: body.enabled }) })
      }
      if (!body.kind || !body.label || !body.location) {
        return c.json({ error: 'kind, label, and location are required' }, 400)
      }
      const source = addMarketSource({ homeDir: homedir(), kind: body.kind, label: body.label, location: body.location, id: body.id })
      return c.json({ ok: true, source })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.get('/api/skills/market/search', async (c) => {
    const result = await searchSkillMarket({
      ...scope(),
      query: c.req.query('q') ?? c.req.query('query') ?? undefined,
      category: c.req.query('category') ?? undefined,
      sourceId: c.req.query('sourceId') ?? undefined,
      offlineOnly: c.req.query('offline') === '1' || c.req.query('offline') === 'true',
      forceRefresh: c.req.query('refresh') === '1' || c.req.query('refresh') === 'true',
    })
    return c.json(result)
  })

  app.post('/api/skills/market/preview', async (c) => {
    const body = await c.req.json<{ item?: SkillMarketItem; offlineOnly?: boolean }>().catch(() => ({} as { item?: SkillMarketItem; offlineOnly?: boolean }))
    if (!body.item?.slug) return c.json({ error: 'item is required' }, 400)
    try {
      const preview = await previewMarketSkill({ ...scope(), item: body.item, offlineOnly: body.offlineOnly })
      return c.json({ ok: true, preview })
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/skills/market/install', async (c) => {
    const body = await c.req.json<{ item?: SkillMarketItem; targetPlatformIds?: string[]; overwrite?: boolean; updateLock?: boolean; offlineOnly?: boolean }>().catch(() => ({} as { item?: SkillMarketItem; targetPlatformIds?: string[]; overwrite?: boolean; updateLock?: boolean; offlineOnly?: boolean }))
    if (!body.item?.slug || !Array.isArray(body.targetPlatformIds)) {
      return c.json({ error: 'item and targetPlatformIds are required' }, 400)
    }
    try {
      const result = await installMarketSkill({
        ...scope(),
        item: body.item,
        targetPlatformIds: body.targetPlatformIds,
        overwrite: body.overwrite,
        updateLock: body.updateLock,
        offlineOnly: body.offlineOnly,
      })
      return c.json(result, result.ok ? 200 : 400)
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/skills/compose', async (c) => {
    const body = await c.req.json<{ task?: string; level?: 'S' | 'M' | 'L' | 'CRITICAL'; files?: string[]; services?: string[]; phase?: string; maxSkills?: number; includeMarketSuggestions?: boolean }>().catch(() => ({} as { task?: string; level?: 'S' | 'M' | 'L' | 'CRITICAL'; files?: string[]; services?: string[]; phase?: string; maxSkills?: number; includeMarketSuggestions?: boolean }))
    if (!body.task?.trim()) return c.json({ error: 'task is required' }, 400)
    const workflow = composeTaskSkills({
      task: body.task.trim(),
      level: body.level ?? 'M',
      files: body.files ?? [],
      services: body.services ?? [],
      phase: body.phase,
      maxSkills: body.maxSkills,
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      homeDir: homedir(),
      includeMarketSuggestions: body.includeMarketSuggestions,
    })
    return c.json({ ok: true, workflow })
  })

  app.get('/api/skills/outcomes', (c) => {
    const domain = c.req.query('domain') ?? undefined
    const sinceDays = c.req.query('days') ? Number.parseInt(c.req.query('days')!, 10) : undefined
    return c.json({ ok: true, ...listSkillOutcomes(ctx.getProjectDir(), ctx.getScaleDir(), { domain, sinceDays }) })
  })

  app.post('/api/skills/outcomes', async (c) => {
    const body = await c.req.json<{ taskId?: string; compositionId?: string; domain?: string; skillIds?: string[]; success?: boolean; gatePassed?: boolean; notes?: string }>().catch(() => ({} as { taskId?: string; compositionId?: string; domain?: string; skillIds?: string[]; success?: boolean; gatePassed?: boolean; notes?: string }))
    if (!Array.isArray(body.skillIds) || body.skillIds.length === 0 || typeof body.success !== 'boolean') {
      return c.json({ error: 'skillIds and success are required' }, 400)
    }
    const record = logSkillOutcome(ctx.getProjectDir(), ctx.getScaleDir(), {
      taskId: body.taskId,
      compositionId: body.compositionId,
      domain: body.domain ?? 'general',
      skillIds: body.skillIds,
      success: body.success,
      gatePassed: body.gatePassed ?? body.success,
      notes: body.notes,
    })
    return c.json({ ok: true, record })
  })
}
