import { getDefaultPromptCatalog, type CatalogKind } from '../../prompts/PromptCatalog.js'
import { alignPrompt } from '../../prompts/PromptAlignmentEngine.js'
import { reframePrompt, type ReframeDomain } from '../../prompts/DomainReframer.js'
import { sharpenPrompt } from '../../prompts/PromptSharpener.js'
import { buildBroSummary } from '../../prompts/CrossSessionBrief.js'
import { createArenaPlan, scoreArenaResults, type ArenaRunResult } from '../../prompts/ArenaWorkflow.js'
import { optimizeCodingPrompt, type PromptOptimizationLanguageInput } from '../../prompts/PromptOptimizer.js'
import { recordPromptTelemetry, type PromptTelemetryEvent } from '../../prompts/PromptTelemetryStore.js'
import { auditRepoRules, buildShieldPromotionSnippets } from '../../prompts/RulesAuditor.js'
import { AgentOsTaskStore } from '../../os/index.js'
import type { DashboardRouteContext } from './types.js'

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map(s => s.trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(s => s.trim()).filter(Boolean)
  return []
}

function normalizePromptLang(value: unknown): PromptOptimizationLanguageInput {
  const s = String(value ?? 'auto').trim().toLowerCase()
  return s === 'zh' || s === 'en' ? s : 'auto'
}

export function registerPromptRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  if (ctx.getPromptStudioReport) {
    app.get('/api/prompts', (c) => c.json(ctx.getPromptStudioReport!()))
  }

  app.post('/api/prompts/optimize', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const rawPrompt = String(body.rawPrompt ?? body.input ?? body.prompt ?? '').trim()
    if (!rawPrompt) return c.json({ error: 'Prompt input is required.' }, 400)
    try {
      const result = optimizeCodingPrompt({
        rawPrompt,
        title: typeof body.title === 'string' ? body.title : undefined,
        language: normalizePromptLang(body.language),
        mode: body.mode === 'detailed' ? 'detailed' : 'compact',
        level: typeof body.level === 'string' ? body.level : undefined,
        files: toStringList(body.files),
        services: toStringList(body.services ?? body.service),
        successCriteria: toStringList(body.successCriteria ?? body['success-criteria']),
        cwd: ctx.getProjectDir(),
      })
      return c.json({
        project: ctx.getCurrentProject(),
        generatedAt: Date.now(),
        result,
      })
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
    }
  })

  app.get('/api/prompts/catalog', (c) => {
    const kind = c.req.query('kind')
    const catalog = getDefaultPromptCatalog()
    const filteredKind: CatalogKind | undefined = kind === 'vibe' || kind === 'phase' || kind === 'pstack' || kind === 'content'
      ? kind
      : undefined
    return c.json({
      project: ctx.getCurrentProject(),
      templates: catalog.list(filteredKind),
      packs: catalog.listPacks(),
    })
  })

  app.post('/api/prompts/catalog/render', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const id = String(body.id ?? '').trim()
    if (!id) return c.json({ error: 'Template id is required.' }, 400)
    const variables = body.variables && typeof body.variables === 'object' && !Array.isArray(body.variables)
      ? Object.fromEntries(Object.entries(body.variables as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
      : undefined
    const rendered = getDefaultPromptCatalog().render(id, {
      appName: typeof body.appName === 'string' ? body.appName : ctx.getCurrentProject().name,
      scenario: typeof body.scenario === 'string' ? body.scenario : undefined,
      userRole: typeof body.userRole === 'string' ? body.userRole : undefined,
      cwd: ctx.getProjectDir(),
      variables,
    })
    if (!rendered) return c.json({ error: `Unknown template: ${id}` }, 404)
    return c.json({ ok: true, id, rendered })
  })

  app.post('/api/prompts/align', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const rawPrompt = String(body.rawPrompt ?? body.input ?? '').trim()
    if (!rawPrompt) return c.json({ error: 'rawPrompt is required.' }, 400)
    try {
      const answers = body.answers && typeof body.answers === 'object' && !Array.isArray(body.answers)
        ? Object.fromEntries(Object.entries(body.answers as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
        : undefined
      const result = alignPrompt({
        rawPrompt,
        cwd: ctx.getProjectDir(),
        answers,
        language: body.language === 'zh' || body.language === 'en' ? body.language : 'auto',
      })
      return c.json({ ok: true, result })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/prompts/reframe', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const rawPrompt = String(body.rawPrompt ?? body.input ?? '').trim()
    if (!rawPrompt) return c.json({ error: 'rawPrompt is required.' }, 400)
    try {
      const result = reframePrompt({
        rawPrompt,
        domain: typeof body.domain === 'string' && body.domain.trim() ? body.domain.trim() as ReframeDomain : undefined,
        selectedTerms: Array.isArray(body.selectedTerms) ? body.selectedTerms.map(String) : undefined,
        language: body.language === 'zh' || body.language === 'en' ? body.language : 'auto',
      })
      return c.json({ ok: true, result })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/prompts/sharpen', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const rawPrompt = String(body.rawPrompt ?? body.input ?? '').trim()
    if (!rawPrompt) return c.json({ error: 'rawPrompt is required.' }, 400)
    try {
      const result = sharpenPrompt({
        rawPrompt,
        files: Array.isArray(body.files) ? body.files.map(String) : undefined,
        cwd: ctx.getProjectDir(),
        language: body.language === 'zh' || body.language === 'en' ? body.language : 'auto',
      })
      return c.json({ ok: true, result })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/prompts/bro', (c) => {
    return c.json({
      ok: true,
      project: ctx.getCurrentProject(),
      summary: buildBroSummary(ctx.getProjectDir()),
    })
  })

  app.post('/api/prompts/arena', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    if (Array.isArray(body.runs)) {
      const report = scoreArenaResults(body.runs as ArenaRunResult[])
      return c.json({ ok: true, report })
    }
    const goal = String(body.goal ?? body.rawPrompt ?? '').trim()
    if (!goal) return c.json({ error: 'goal is required for /arena.' }, 400)
    const plan = createArenaPlan({
      goal,
      candidates: Array.isArray(body.candidates)
        ? body.candidates as Array<{ id?: string; label: string; approach: string }>
        : undefined,
      verifyCommands: Array.isArray(body.verifyCommands) ? body.verifyCommands.map(String) : undefined,
      cwd: ctx.getProjectDir(),
    })
    return c.json({ ok: true, plan })
  })

  app.post('/api/prompts/telemetry', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const promptId = String(body.promptId ?? body.id ?? '').trim()
    if (!promptId) return c.json({ error: 'promptId is required.' }, 400)
    const rawEvent = String(body.event ?? 'copy')
    const event: PromptTelemetryEvent = rawEvent === 'dispatch' || rawEvent === 'verify_pass' || rawEvent === 'verify_fail' || rawEvent === 'workbench'
      ? rawEvent
      : 'copy'
    const telemetry = recordPromptTelemetry({
      promptId,
      event,
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
    })
    return c.json({ ok: true, telemetry })
  })

  app.get('/api/prompts/rules-audit', (c) => {
    const budget = Number.parseInt(c.req.query('budget') ?? '1500', 10) || 1500
    const report = auditRepoRules(ctx.getProjectDir(), { tokenBudget: budget })
    return c.json({ ok: true, report, shieldSnippets: buildShieldPromotionSnippets(report) })
  })

  app.post('/api/prompts/dispatch', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const title = String(body.title ?? body.goal ?? '').trim()
    const prompt = String(body.prompt ?? body.description ?? '').trim()
    if (!title || !prompt) return c.json({ error: 'title and prompt are required.' }, 400)

    const store = new AgentOsTaskStore({
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
    })
    const created = store.create({
      name: title,
      objective: prompt,
      description: prompt,
      level: body.level === 'S' || body.level === 'M' || body.level === 'L' || body.level === 'CRITICAL' ? body.level : 'M',
      files: Array.isArray(body.files) ? body.files.map(String) : [],
      metadata: {
        source: 'prompt-studio',
        proofContract: body.proofContract ?? null,
      },
    })

    let dispatchedMessage: unknown = null
    if (body.dispatchToSession && typeof body.sessionId === 'string') {
      const plane = ctx.getAgentControlPlane()
      const msg = plane.sendMessage(body.sessionId, {
        text: prompt,
        dryRun: body.mode !== 'agent-cli',
      })
      dispatchedMessage = msg
    }

    ctx.invalidateCaches()
    return c.json({
      ok: true,
      task: created.task,
      dispatchedMessage,
    }, 201)
  })
}
