// SCALE Engine — Dashboard REST Routes for Skills Hub, Cloud Market & Composer

import { homedir } from 'node:os'
import {
  addMarketSource,
  batchUpdateMarketSkills,
  checkMarketSkillUpdates,
  collectSkillHubSnapshot,
  composeTaskSkills,
  dedupeSkills,
  installMarketSkill,
  listSkillOutcomes,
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
} from '../SkillHubFacade.js'
import { listRecentSkillInstallJobs } from '../../skills/SkillInstallTracker.js'
import type { DashboardRouteContext } from './types.js'
import type {
  SkillMarketItem,
  SkillMarketSourceKind,
  SkillRootScope,
  SkillUpdateCheckIntervalHours,
} from '../../shared/skillHubTypes.js'

const VALID_SCOPES = new Set<SkillRootScope>(['project', 'universal', 'agent', 'plugin'])

function parseScopePriorityParam(raw: unknown): SkillRootScope[] | undefined {
  const parts = Array.isArray(raw)
    ? raw.map(v => String(v ?? '').trim())
    : typeof raw === 'string'
      ? raw.split(',').map(s => s.trim())
      : []
  const valid = parts.filter((p): p is SkillRootScope => VALID_SCOPES.has(p as SkillRootScope))
  return valid.length > 0 ? valid : undefined
}

function parseIntervalParam(raw: unknown): SkillUpdateCheckIntervalHours | undefined {
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (num === 6 || num === 24 || num === 168) return num
  return undefined
}

export function registerSkillRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  const resolveRouteHome = () => process.env.SCALE_HOME?.trim() || homedir()

  const scope = (forceRefresh = false) => ({
    projectDir: ctx.getProjectDir(),
    scaleDir: ctx.getScaleDir(),
    homeDir: resolveRouteHome(),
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

  app.get('/api/skills/hub/query', (c) => {
    const refresh = c.req.query('refresh') === '1' || c.req.query('refresh') === 'true'
    const result = queryInstalledSkills({
      ...scope(refresh),
      query: c.req.query('q')?.trim() || undefined,
      platformId: c.req.query('platform')?.trim() || undefined,
      status: (c.req.query('status')?.trim() || 'all') as 'all' | 'enabled' | 'disabled' | 'duplicate',
      sortBy: (c.req.query('sort')?.trim() || 'name') as 'name' | 'platform' | 'lines' | 'status',
      page: Number(c.req.query('page')) || 1,
      pageSize: Number(c.req.query('pageSize')) || 24,
    })
    return c.json({ ok: true, ...result })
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

  app.get('/api/skills/hub/trash', (c) => {
    const items = listSkillTrash({ homeDir: resolveRouteHome() })
    return c.json({ ok: true, total: items.length, items })
  })

  const restoreTrashBody = (body: { trashName?: string; targetPlatformId?: string; overwrite?: boolean }) => {
    if (!body.trashName || !body.targetPlatformId) {
      return { status: 400 as const, payload: { error: 'trashName and targetPlatformId are required' } }
    }
    const result = restoreSkillTrash({
      ...scope(),
      trashName: body.trashName,
      targetPlatformId: body.targetPlatformId,
      overwrite: Boolean(body.overwrite),
    })
    return { status: result.ok ? (200 as const) : (400 as const), payload: result }
  }

  app.post('/api/skills/hub/trash', async (c) => {
    const body = await c.req.json<{ trashName?: string; targetPlatformId?: string; overwrite?: boolean }>().catch(() => ({} as { trashName?: string; targetPlatformId?: string; overwrite?: boolean }))
    const out = restoreTrashBody(body)
    return c.json(out.payload, out.status)
  })

  app.post('/api/skills/hub/trash/restore', async (c) => {
    const body = await c.req.json<{ trashName?: string; targetPlatformId?: string; overwrite?: boolean }>().catch(() => ({} as { trashName?: string; targetPlatformId?: string; overwrite?: boolean }))
    const out = restoreTrashBody(body)
    return c.json(out.payload, out.status)
  })

  app.get('/api/skills/hub/dedupe', (c) => {
    const keepPlatform = c.req.query('keepPlatform')?.trim() || undefined
    const keepScopePriority = parseScopePriorityParam(c.req.query('keepScopePriority'))
    const slugsRaw = c.req.query('slugs')
    const slugs = slugsRaw ? slugsRaw.split(',').map(s => s.trim()).filter(Boolean) : undefined
    const result = dedupeSkills({
      ...scope(),
      dryRun: true,
      keepPlatform,
      keepScopePriority,
      slugs,
    })
    return c.json(result)
  })

  app.post('/api/skills/hub/dedupe', async (c) => {
    const body = await c.req.json<{
      dryRun?: boolean
      keepScopePriority?: SkillRootScope[]
      keepPlatform?: string
      slugs?: string[]
      maxSkillsPerRoot?: number
    }>().catch(() => ({} as {
      dryRun?: boolean
      keepScopePriority?: SkillRootScope[]
      keepPlatform?: string
      slugs?: string[]
      maxSkillsPerRoot?: number
    }))
    const result = dedupeSkills({
      ...scope(),
      dryRun: body.dryRun ?? true,
      keepScopePriority: parseScopePriorityParam(body.keepScopePriority),
      keepPlatform: body.keepPlatform?.trim() || undefined,
      slugs: Array.isArray(body.slugs) ? body.slugs : undefined,
      maxSkillsPerRoot: typeof body.maxSkillsPerRoot === 'number' ? body.maxSkillsPerRoot : undefined,
    })
    return c.json(result)
  })

  app.get('/api/skills/market/sources', (c) => {
    return c.json({ ok: true, sources: collectSkillHubSnapshot(scope()).marketSources })
  })

  app.post('/api/skills/market/sources', async (c) => {
    const body = await c.req.json<{ action?: string; id?: string; kind?: SkillMarketSourceKind; label?: string; location?: string; enabled?: boolean }>().catch(() => ({} as { action?: string; id?: string; kind?: SkillMarketSourceKind; label?: string; location?: string; enabled?: boolean }))
    try {
      if (body.action === 'remove' && body.id) {
        return c.json({ ok: true, sources: removeMarketSource({ homeDir: resolveRouteHome(), id: body.id }) })
      }
      if (body.action === 'toggle' && body.id && typeof body.enabled === 'boolean') {
        return c.json({ ok: true, sources: toggleMarketSource({ homeDir: resolveRouteHome(), id: body.id, enabled: body.enabled }) })
      }
      if (!body.kind || !body.label || !body.location) {
        return c.json({ error: 'kind, label, and location are required' }, 400)
      }
      const source = addMarketSource({ homeDir: resolveRouteHome(), kind: body.kind, label: body.label, location: body.location, id: body.id })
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

  app.get('/api/skills/market/install-jobs', (c) => {
    const limit = Number(c.req.query('limit') ?? 20)
    return c.json({ ok: true, jobs: listRecentSkillInstallJobs(Number.isFinite(limit) ? limit : 20) })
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

  app.get('/api/skills/market/updates', async (c) => {
    const result = await checkMarketSkillUpdates({
      ...scope(),
      offlineOnly: c.req.query('offline') === '1' || c.req.query('offline') === 'true',
      forceRefresh: c.req.query('refresh') === '1' || c.req.query('refresh') === 'true',
      sourceId: c.req.query('sourceId') ?? undefined,
    })
    return c.json(result)
  })

  app.get('/api/skills/market/updates/policy', (c) => {
    return c.json({ ok: true, policy: readSkillUpdatePolicy({ homeDir: resolveRouteHome() }) })
  })

  app.post('/api/skills/market/updates/policy', async (c) => {
    const body = await c.req.json<{ autoCheck?: boolean; checkIntervalHours?: number }>().catch(() => ({} as { autoCheck?: boolean; checkIntervalHours?: number }))
    const policy = saveSkillUpdatePolicy({
      homeDir: resolveRouteHome(),
      autoCheck: typeof body.autoCheck === 'boolean' ? body.autoCheck : undefined,
      checkIntervalHours: parseIntervalParam(body.checkIntervalHours),
    })
    return c.json({ ok: true, policy })
  })

  app.post('/api/skills/market/updates', async (c) => {
    const body = await c.req.json<{
      action?: string
      autoCheck?: boolean
      checkIntervalHours?: number
      slugs?: string[]
      force?: boolean
      targetPlatformIds?: string[]
      offlineOnly?: boolean
      forceRefresh?: boolean
      updateLock?: boolean
    }>().catch(() => ({} as {
      action?: string
      autoCheck?: boolean
      checkIntervalHours?: number
      slugs?: string[]
      force?: boolean
      targetPlatformIds?: string[]
      offlineOnly?: boolean
      forceRefresh?: boolean
      updateLock?: boolean
    }))
    if (body.action === 'policy') {
      const policy = saveSkillUpdatePolicy({
        homeDir: resolveRouteHome(),
        autoCheck: typeof body.autoCheck === 'boolean' ? body.autoCheck : undefined,
        checkIntervalHours: parseIntervalParam(body.checkIntervalHours),
      })
      return c.json({ ok: true, policy })
    }
    try {
      const result = await batchUpdateMarketSkills({
        ...scope(),
        slugs: Array.isArray(body.slugs) ? body.slugs : undefined,
        force: Boolean(body.force),
        targetPlatformIds: Array.isArray(body.targetPlatformIds) ? body.targetPlatformIds : undefined,
        offlineOnly: Boolean(body.offlineOnly),
        forceRefresh: Boolean(body.forceRefresh),
        updateLock: body.updateLock !== false,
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
      homeDir: resolveRouteHome(),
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
