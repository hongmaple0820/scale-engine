import { streamSSE } from 'hono/streaming'
import type {
  AgentControlConversationSummary,
  AgentControlMessageRecord,
  AgentControlSessionSummary,
  AgentControlTranscriptReport,
  AgentControlTranscriptSearchReport,
} from '../AgentControlPlane.js'
import type { DashboardRouteContext } from './types.js'

export function registerAgentRuntimeRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  app.get('/api/agent-control/transcripts', (c) => c.json(
    ctx.getAgentControlPlane().searchTranscripts({
      query: c.req.query('query'),
      sessionId: c.req.query('sessionId'),
      status: c.req.query('status'),
      limit: c.req.query('limit'),
    }) satisfies AgentControlTranscriptSearchReport,
  ))

  app.put('/api/agent-control/sessions/:sessionId', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    try {
      const session = ctx.getAgentControlPlane().saveSession(c.req.param('sessionId'), body)
      ctx.invalidateCaches()
      return c.json({ ok: true, session } satisfies { ok: true; session: AgentControlSessionSummary })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/agent-control/sessions/:sessionId/transcript', (c) => c.json(
    ctx.getAgentControlPlane().getTranscript(c.req.param('sessionId'), {
      query: c.req.query('query'),
      status: c.req.query('status'),
      limit: c.req.query('limit'),
    }) satisfies AgentControlTranscriptReport,
  ))

  app.post('/api/agent-control/sessions/:sessionId/summary', (c) => {
    try {
      return c.json({
        ok: true,
        summary: ctx.getAgentControlPlane().createSessionSummary(c.req.param('sessionId')),
      } satisfies { ok: true; summary: AgentControlConversationSummary })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/agent-control/sessions/:sessionId/messages', async (c) => {
    const sessionId = c.req.param('sessionId')
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    try {
      const plane = ctx.getAgentControlPlane()
      const message = plane.sendMessage(sessionId, body)
      const willExecute = plane.isLocalExecutorEnabled(sessionId) && !message.dryRun && message.status === 'queued'
      const executed = willExecute ? await plane.executeLocallyIfEnabled(sessionId, message.id) : null
      ctx.invalidateCaches()
      return c.json({
        ok: true,
        message: executed ?? message,
        willExecute,
      } satisfies { ok: true; message: AgentControlMessageRecord; willExecute: boolean })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/agent-control/sessions/:sessionId/messages/:messageId/claim', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    try {
      const message = ctx.getAgentControlPlane().claimMessage(c.req.param('sessionId'), c.req.param('messageId'), body)
      ctx.invalidateCaches()
      return c.json({ ok: true, message } satisfies { ok: true; message: AgentControlMessageRecord })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/agent-control/sessions/:sessionId/messages/:messageId/complete', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    try {
      const result = ctx.getAgentControlPlane().completeMessage(c.req.param('sessionId'), c.req.param('messageId'), body)
      ctx.invalidateCaches()
      return c.json({ ok: true, ...result })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/agent-control/sessions/:sessionId/inbox', (c) => c.json({
    sessionId: c.req.param('sessionId'),
    messages: ctx.getAgentControlPlane().getInbox(c.req.param('sessionId'), {
      includeClaimed: c.req.query('includeClaimed') === 'true' || c.req.query('includeClaimed') === '1',
    }),
  }))

  app.post('/api/agent-control/sessions/:sessionId/replies', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    try {
      const message = ctx.getAgentControlPlane().postReply(c.req.param('sessionId'), body)
      ctx.invalidateCaches()
      return c.json({ ok: true, message } satisfies { ok: true; message: AgentControlMessageRecord })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/agent-control/sessions/:sessionId/enable-local-executor', (c) => {
    try {
      const session = ctx.getAgentControlPlane().enableLocalExecution(c.req.param('sessionId'))
      ctx.invalidateCaches()
      return c.json({ ok: true, session })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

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
      let wakeSleep: (() => void) | null = null
      let sleepTimer: ReturnType<typeof setTimeout> | null = null

      const unsubscribe = plane.subscribeRunStream(sessionId, (event) => {
        if (closed) return
        void stream.writeSSE({
          event: event.type,
          data: JSON.stringify(event),
        }).catch(() => {
          cleanup()
        })
      })

      const heartbeat = setInterval(() => {
        if (closed) return
        void stream.writeSSE({
          event: 'heartbeat',
          data: JSON.stringify({ sessionId, ts: Date.now(), ...plane.getActiveRunStatus(sessionId) }),
        }).catch(() => {
          cleanup()
        })
      }, 15_000)
      heartbeat.unref?.()

      let unregisterCleanup: (() => void) | undefined
      const cleanup = () => {
        if (closed) return
        closed = true
        clearInterval(heartbeat)
        if (sleepTimer) {
          clearTimeout(sleepTimer)
          sleepTimer = null
        }
        unsubscribe()
        unregisterCleanup?.()
        unregisterCleanup = undefined
        const wake = wakeSleep
        wakeSleep = null
        wake?.()
      }

      unregisterCleanup = ctx.registerCleanup?.(cleanup)
      stream.onAbort(cleanup)

      try {
        while (!closed) {
          await new Promise<void>(resolveSleep => {
            wakeSleep = resolveSleep
            sleepTimer = setTimeout(() => {
              sleepTimer = null
              wakeSleep = null
              resolveSleep()
            }, 1000)
            sleepTimer.unref?.()
          })
        }
      } finally {
        cleanup()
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
