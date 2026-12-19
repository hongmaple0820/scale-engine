// SCALE Engine — Dashboard REST Routes for Multi-Device Cloud Sync

import { homedir } from 'node:os'
import { CloudSyncEngine, type SaveCloudSyncConfigInput } from '../../sync/CloudSyncEngine.js'
import type { CloudSyncPortablePack } from '../../shared/cloudSyncTypes.js'
import type { DashboardRouteContext } from './types.js'

export function registerSyncRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx
  const home = () => process.env.HOME || process.env.USERPROFILE || homedir()

  app.get('/api/sync/status', (c) => {
    const engine = new CloudSyncEngine(home())
    return c.json({ ok: true, ...engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) })
  })

  app.post('/api/sync/config', async (c) => {
    const body = await c.req.json<SaveCloudSyncConfigInput>().catch(() => ({} as SaveCloudSyncConfigInput))
    const engine = new CloudSyncEngine(home())
    engine.saveConfig(body)
    return c.json({ ok: true, cloudSync: engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) })
  })

  app.post('/api/sync/test', async (c) => {
    const engine = new CloudSyncEngine(home())
    const result = await engine.testConnection()
    return c.json(result, result.ok ? 200 : 400)
  })

  app.post('/api/sync/diff', async (c) => {
    const engine = new CloudSyncEngine(home())
    const preview = await engine.checkRemoteDiff({ projectDir: ctx.getProjectDir(), scaleDir: ctx.getScaleDir() })
    return c.json(preview, preview.ok ? 200 : 400)
  })

  app.post('/api/sync/run', async (c) => {
    const body = await c.req.json<{ direction?: 'both' | 'push' | 'pull' }>().catch(() => ({} as { direction?: 'both' | 'push' | 'pull' }))
    const engine = new CloudSyncEngine(home())
    try {
      const report = await engine.syncNow({
        direction: body.direction ?? 'both',
        projectDir: ctx.getProjectDir(),
        scaleDir: ctx.getScaleDir(),
      })
      return c.json({ ...report, cloudSync: engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) })
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })

  app.post('/api/sync/conflicts/resolve', async (c) => {
    const body = await c.req.json<{ conflictId?: string; resolution?: 'keep-local' | 'use-remote' | 'keep-both' }>().catch(() => ({} as { conflictId?: string; resolution?: 'keep-local' | 'use-remote' | 'keep-both' }))
    const engine = new CloudSyncEngine(home())
    const res = engine.resolveConflict(body.conflictId ?? '', body.resolution ?? 'keep-local', {
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
    })
    return c.json({ ...res, cloudSync: engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) }, res.ok ? 200 : 400)
  })

  app.post('/api/sync/snapshots/restore', async (c) => {
    const body = await c.req.json<{ snapshotId?: string }>().catch(() => ({} as { snapshotId?: string }))
    const engine = new CloudSyncEngine(home())
    const res = engine.restoreSnapshot(body.snapshotId ?? '', ctx.getProjectDir(), ctx.getScaleDir())
    return c.json({ ...res, cloudSync: engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) }, res.ok ? 200 : 400)
  })

  app.get('/api/sync/export-pack', (c) => {
    const engine = new CloudSyncEngine(home())
    return c.json({ ok: true, pack: engine.exportPortablePack({ projectDir: ctx.getProjectDir(), scaleDir: ctx.getScaleDir() }) })
  })

  app.post('/api/sync/import-pack', async (c) => {
    const body = await c.req.json<{ pack?: CloudSyncPortablePack; passphrase?: string }>().catch(() => ({} as { pack?: CloudSyncPortablePack; passphrase?: string }))
    if (!body.pack) return c.json({ ok: false, error: 'pack is required' }, 400)
    const engine = new CloudSyncEngine(home())
    try {
      const res = engine.importPortablePack(body.pack, {
        projectDir: ctx.getProjectDir(),
        scaleDir: ctx.getScaleDir(),
        passphrase: body.passphrase,
      })
      return c.json({ ...res, cloudSync: engine.getStatusSnapshot(ctx.getProjectDir(), ctx.getScaleDir()) }, res.ok ? 200 : 400)
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 400)
    }
  })
}
