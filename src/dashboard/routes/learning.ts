// SCALE Engine — Dashboard REST Routes for Learning Distillation & Token Switch Controls

import { homedir } from 'node:os'
import {
  saveLearningDistillationConfig,
} from '../../evolution/LearningDistillationConfig.js'
import {
  applyPromptDistillation,
  capturePromptSignal,
  planPromptDistillation,
} from '../../evolution/PromptDistillationEngine.js'
import {
  applySkillDistillation,
  planSkillDistillation,
} from '../../evolution/SkillDistillationEngine.js'
import type { PromptDomain } from '../../prompts/PhasePromptRegistry.js'
import type { LearningDistillationConfigPatch } from '../../shared/learningDistillationTypes.js'
import { collectLearningDistillationSnapshot } from '../LearningDistillationFacade.js'
import type { DashboardRouteContext } from './types.js'

export function registerLearningRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx
  const homeDir = () => process.env.HOME || process.env.USERPROFILE || homedir()

  app.get('/api/learning/config', (c) => {
    const learningDistillation = collectLearningDistillationSnapshot({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
    })
    return c.json({ ok: true, ...learningDistillation })
  })

  app.post('/api/learning/config', async (c) => {
    const body = await c.req.json<LearningDistillationConfigPatch & { scope?: 'global' | 'project' }>()
      .catch(() => ({} as LearningDistillationConfigPatch & { scope?: 'global' | 'project' }))
    const scope = { homeDir: homeDir(), projectDir: ctx.getProjectDir(), scaleDir: ctx.getScaleDir() }
    saveLearningDistillationConfig(body, { ...scope, scope: body.scope === 'global' ? 'global' : 'project' })
    return c.json({ ok: true, learningDistillation: collectLearningDistillationSnapshot(scope) })
  })

  app.post('/api/learning/skills/preview', async (c) => {
    const body = await c.req.json<{ forcePreview?: boolean }>().catch(() => ({} as { forcePreview?: boolean }))
    const plan = planSkillDistillation({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      forcePreview: body.forcePreview !== false,
    })
    return c.json({ ok: true, plan })
  })

  app.post('/api/learning/skills/apply', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const result = applySkillDistillation({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      dryRun: Boolean(body.dryRun),
      includeGenerate: body.includeGenerate !== false,
      includeEvolve: body.includeEvolve !== false,
      includeMerge: body.includeMerge !== false,
      includeSplit: body.includeSplit !== false,
      includeClassify: body.includeClassify !== false,
      allowWhenDisabled: Boolean(body.allowWhenDisabled),
    })
    return c.json({ ...result }, result.ok ? 200 : 400)
  })

  app.post('/api/learning/prompts/capture', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const text = typeof body.text === 'string' ? body.text : ''
    if (!text.trim()) return c.json({ ok: false, error: 'text is required' }, 400)
    const domain: PromptDomain = body.domain === 'specialist' || body.domain === 'content' || body.domain === 'pstack'
      ? body.domain
      : 'engineering'
    const result = capturePromptSignal({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      text,
      title: typeof body.title === 'string' ? body.title : undefined,
      domain,
      source: typeof body.source === 'string' ? body.source : 'api',
      outcome: body.outcome === 'pass' || body.outcome === 'fail' ? body.outcome : 'unknown',
      tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      force: Boolean(body.force),
    })
    return c.json({ ok: result.captured, ...result }, result.captured ? 200 : 400)
  })

  app.post('/api/learning/prompts/preview', async (c) => {
    const body = await c.req.json<{ forcePreview?: boolean }>().catch(() => ({} as { forcePreview?: boolean }))
    const plan = planPromptDistillation({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      forcePreview: body.forcePreview !== false,
    })
    return c.json({ ok: true, plan })
  })

  app.post('/api/learning/prompts/apply', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const result = applyPromptDistillation({
      homeDir: homeDir(),
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
      dryRun: Boolean(body.dryRun),
      selectedIds: Array.isArray(body.selectedIds) ? body.selectedIds.map(String) : undefined,
      pruneDuplicates: Boolean(body.pruneDuplicates),
      allowWhenDisabled: Boolean(body.allowWhenDisabled),
    })
    return c.json({ ...result }, result.ok ? 200 : 400)
  })
}
