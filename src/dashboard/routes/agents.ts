import { streamSSE } from 'hono/streaming'
import type { DashboardRouteContext } from './types.js'

export function registerAgentRuntimeRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  app.get('/api/agents/runs/:sessionId/status', (c) => {
    const sessionId = c.req.param('sessionId')
    return c.json({
      ok: true,
      sessionId,
      ...ctx.getAgentControlPlane().getActiveRunStatus(sessionId),
    })
  })

  app.post('/api/agents/runs/:sessionId/cancel', (c) => {
    const sessionId = c.req.param('sessionId')
    const result = ctx.getAgentControlPlane().cancelRun(sessionId)
    ctx.invalidateCaches()
    return c.json({ ok: true, sessionId, ...result })
  })

  app.get('/api/agents/runs/:sessionId/stream', (c) => {
    const sessionId = c.req.param('sessionId')
    const plane = ctx.getAgentControlPlane()

    return streamSSE(c, async (stream) => {
      await stream.writeSSE({
        event: 'init',
        data: JSON.stringify({ sessionId, ...plane.getActiveRunStatus(sessionId) }),
      })

      let closed = false
      const unsubscribe = plane.subscribeRunStream(sessionId, (event) => {
        if (closed) return
        void stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        }).catch(() => {
          closed = true
        })
      })

      const heartbeat = setInterval(() => {
        if (closed) return
        void stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ sessionId, ts: Date.now(), ...plane.getActiveRunStatus(sessionId) }),
        }).catch(() => {
          closed = true
        })
      }, 15_000)

      stream.onAbort(() => {
        closed = true
        clearInterval(heartbeat)
        unsubscribe()
      })

      while (!closed) {
        await stream.sleep(1000)
      }
    })
  })

  app.get('/api/orchestrator/status', (c) => {
    const orch = ctx.getOrchestrator?.() ?? null
    return c.json({
      ok: true,
      active: Boolean(orch),
      dispatches: orch ? orch.getDispatchRecords() : [],
    })
  })

  app.post('/api/orchestrator/tick', async (c) => {
    const orch = ctx.getOrchestrator?.() ?? null
    if (!orch) return c.json({ ok: false, error: 'Orchestrator is not attached to this server instance.' }, 503)
    const result = await orch.tick()
    return c.json({ ok: true, result, dispatches: orch.getDispatchRecords() })
  })
}
