import { timingSafeEqual } from 'node:crypto'
import { auditRepoRules } from '../../prompts/RulesAuditor.js'
import type { DashboardRouteContext } from './types.js'

export const DASHBOARD_AUTH_COOKIE = 'scale_dashboard_token'

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8')
  const bb = Buffer.from(b, 'utf8')
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

export function registerSystemRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  app.post('/api/auth/login', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const token = String(body.token ?? '').trim()
    if (!ctx.authToken) {
      return c.json({ ok: true, authRequired: false })
    }
    if (!token || !safeEqual(token, ctx.authToken)) {
      return c.json({ ok: false, error: 'Invalid dashboard token.' }, 401)
    }
    return new Response(JSON.stringify({ ok: true, authRequired: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': `${DASHBOARD_AUTH_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict`,
      },
    })
  })

  app.post('/api/auth/logout', () => {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Set-Cookie': `${DASHBOARD_AUTH_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
      },
    })
  })

  app.get('/api/rules/audit', (c) => {
    const budget = Number.parseInt(c.req.query('budget') ?? '1500', 10) || 1500
    const report = auditRepoRules(ctx.getProjectDir(), { tokenBudget: budget })
    return c.json({ ok: true, report })
  })
}
