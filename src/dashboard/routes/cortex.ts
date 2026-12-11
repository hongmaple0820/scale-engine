import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'
import { InstinctStore } from '../../cortex/InstinctStore.js'
import { GovernanceMetricsCalculator } from '../../cortex/GovernanceMetrics.js'
import { InstinctExtractor } from '../../cortex/InstinctExtractor.js'
import { SessionInjector } from '../../cortex/SessionInjector.js'
import type { DashboardRouteContext } from './types.js'

export function registerCortexRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  const openStore = () => new InstinctStore(join(ctx.getScaleDir(), 'instincts'))

  app.get('/api/cortex/instincts', (c) => {
    const store = openStore()
    const minConfidence = c.req.query('minConfidence') ? Number(c.req.query('minConfidence')) : undefined
    const domain = c.req.query('domain') || undefined
    const list = store.query({ minConfidence, domain })
    return c.json({
      ok: true,
      project: ctx.getCurrentProject(),
      total: list.length,
      instincts: list,
    })
  })

  app.get('/api/cortex/metrics', (c) => {
    const days = Number.parseInt(c.req.query('days') ?? '30', 10) || 30
    const store = openStore()
    const instincts = store.loadAll()
    const calculator = new GovernanceMetricsCalculator(ctx.getScaleDir())
    const metrics = calculator.compute(instincts, days)
    return c.json({
      ok: true,
      project: ctx.getCurrentProject(),
      days,
      metrics,
    })
  })

  app.get('/api/cortex/inject-preview', (c) => {
    const store = openStore()
    const injector = new SessionInjector(store)
    const preview = injector.build(ctx.getCurrentProject().id)
    return c.json({
      ok: true,
      instinctCount: preview.instinctCount,
      content: preview.content,
      metadata: preview.metadata,
    })
  })

  app.post('/api/cortex/evolve', (c) => {
    const scaleDir = ctx.getScaleDir()
    const extractor = new InstinctExtractor(scaleDir)
    const store = openStore()
    const observations = extractor.loadObservations()
    const patterns = extractor.detectPatterns(observations)
    const extracted = extractor.extract(patterns)
    let saved = 0
    for (const item of extracted) {
      if (store.save(item)) saved += 1
    }
    return c.json({
      ok: true,
      observationsCount: observations.length,
      extractedCount: extracted.length,
      savedCount: saved,
    })
  })

  app.post('/api/cortex/instincts/:id/approve', (c) => {
    const store = openStore()
    const id = c.req.param('id')
    const found = store.findById(id)
    if (!found) return c.json({ error: `Instinct not found: ${id}` }, 404)
    const boosted = {
      ...found,
      confidence: Math.min(0.95, Number((Math.max(found.confidence, 0.7) + 0.1).toFixed(2))),
      updatedAt: new Date().toISOString(),
    }
    store.save(boosted)
    return c.json({ ok: true, instinct: store.findById(id) ?? boosted })
  })

  app.post('/api/cortex/instincts/:id/reject', (c) => {
    const store = openStore()
    const id = c.req.param('id')
    const deleted = store.delete(id)
    if (!deleted) return c.json({ error: `Instinct not found: ${id}` }, 404)
    return c.json({ ok: true, id })
  })

  app.post('/api/cortex/instincts/:id/promote', async (c) => {
    const store = openStore()
    const id = c.req.param('id')
    const found = store.findById(id)
    if (!found) return c.json({ error: `Instinct not found: ${id}` }, 404)
    if (found.confidence < 0.7) {
      return c.json({ error: `Instinct confidence (${found.confidence}) must be >= 0.7 before Shield promotion.` }, 400)
    }

    const scaleDir = ctx.getScaleDir()
    mkdirSync(scaleDir, { recursive: true })
    const policyPath = join(scaleDir, 'policy.yaml')
    const existingRaw = existsSync(policyPath) ? readFileSync(policyPath, 'utf-8') : ''
    const parsed = (existingRaw ? yaml.load(existingRaw) : {}) as Record<string, unknown> | null
    const doc = parsed && typeof parsed === 'object' ? parsed : {}
    const rules = Array.isArray(doc.promoted_rules) ? (doc.promoted_rules as Array<Record<string, unknown>>) : []

    const ruleEntry = {
      id: `cortex-${found.id}`,
      domain: found.domain,
      trigger: found.trigger,
      action: found.action,
      confidence: found.confidence,
      promotedAt: new Date().toISOString(),
    }
    const nextRules = rules.filter(r => r.id !== ruleEntry.id)
    nextRules.push(ruleEntry)
    doc.promoted_rules = nextRules
    writeFileSync(policyPath, yaml.dump(doc), 'utf-8')

    return c.json({
      ok: true,
      promotedRule: ruleEntry,
      policyPath,
    })
  })
}
