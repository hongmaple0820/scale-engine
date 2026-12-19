// SCALE Engine — Cloud Sync App Actions for Unified Studio (SEP-1865 + HTTP)

import { CloudSyncEngine, type SaveCloudSyncConfigInput } from '../sync/CloudSyncEngine.js'
import { detectLocalCloudTargets } from '../sync/drivers.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import type { CloudSyncPortablePack } from '../shared/cloudSyncTypes.js'

export interface CloudSyncActionContext {
  homeDir: string
  projectDir?: string
  scaleDir?: string
}

export async function handleCloudSyncAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: CloudSyncActionContext,
): Promise<Record<string, unknown> | null> {
  if (!action.startsWith('cloud_sync_')) return null

  const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
  const scaleDir = ctx.scaleDir ?? '.scale'
  const engine = new CloudSyncEngine(ctx.homeDir)

  if (action === 'cloud_sync_status') {
    return { ok: true, action, cloudSync: engine.getStatusSnapshot(activeDir, scaleDir) }
  }

  if (action === 'cloud_sync_save_config') {
    const input = (args.config && typeof args.config === 'object' ? args.config : args) as SaveCloudSyncConfigInput
    const config = engine.saveConfig(input)
    return { ok: true, action, config, cloudSync: engine.getStatusSnapshot(activeDir, scaleDir) }
  }

  if (action === 'cloud_sync_quick_setup') {
    const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : ''
    const detected = detectLocalCloudTargets(ctx.homeDir).find(t => t.id === targetId)
    if (!detected) {
      return { ok: false, action, error: '未找到对应的自动检测同步目标' }
    }
    engine.saveConfig({
      provider: detected.provider,
      enabled: true,
      folderPath: detected.folderPath,
      endpoint: detected.endpoint,
      bucket: detected.bucket,
      remoteUrl: detected.remoteUrl,
      branch: detected.branch,
    })
    const testResult = await engine.testConnection()
    return {
      ok: testResult.ok,
      action,
      testResult,
      ...(testResult.ok ? {} : { error: testResult.detail }),
      cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
    }
  }

  if (action === 'cloud_sync_test') {
    const testResult = await engine.testConnection()
    return {
      ok: testResult.ok,
      action,
      testResult,
      ...(testResult.ok ? {} : { error: testResult.detail }),
      cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
    }
  }

  if (action === 'cloud_sync_check_diff') {
    const diffPreview = await engine.checkRemoteDiff({ projectDir: activeDir, scaleDir })
    return {
      ok: diffPreview.ok,
      action,
      diffPreview,
      ...(diffPreview.ok ? {} : { error: diffPreview.error }),
      cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
    }
  }

  if (action === 'cloud_sync_run') {
    const rawDir = args.direction
    const direction = rawDir === 'push' || rawDir === 'pull' ? rawDir : 'both'
    try {
      const syncReport = await engine.syncNow({ direction, projectDir: activeDir, scaleDir })
      return { ok: syncReport.ok, action, syncReport, cloudSync: engine.getStatusSnapshot(activeDir, scaleDir) }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      return { ok: false, action, error: message, cloudSync: engine.getStatusSnapshot(activeDir, scaleDir) }
    }
  }

  if (action === 'cloud_sync_resolve_conflict') {
    const conflictId = typeof args.conflictId === 'string' ? args.conflictId.trim() : ''
    const resolution = args.resolution === 'use-remote' || args.resolution === 'keep-both' ? args.resolution : 'keep-local'
    const res = engine.resolveConflict(conflictId, resolution, { projectDir: activeDir, scaleDir })
    return {
      ok: res.ok,
      action,
      resolved: res,
      ...(res.ok ? {} : { error: res.error }),
      cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
    }
  }

  if (action === 'cloud_sync_restore_snapshot') {
    const snapshotId = typeof args.snapshotId === 'string' ? args.snapshotId.trim() : ''
    const res = engine.restoreSnapshot(snapshotId, activeDir, scaleDir)
    return {
      ok: res.ok,
      action,
      restoreResult: res,
      ...(res.ok ? {} : { error: res.error }),
      cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
    }
  }

  if (action === 'cloud_sync_export_pack') {
    const passphrase = typeof args.passphrase === 'string' ? args.passphrase : undefined
    const pack = engine.exportPortablePack({ projectDir: activeDir, scaleDir, passphrase })
    return { ok: true, action, pack }
  }

  if (action === 'cloud_sync_import_pack') {
    const pack = args.pack as CloudSyncPortablePack | undefined
    const passphrase = typeof args.passphrase === 'string' ? args.passphrase : undefined
    if (!pack) return { ok: false, action, error: 'pack is required' }
    try {
      const importResult = engine.importPortablePack(pack, { projectDir: activeDir, scaleDir, passphrase })
      return {
        ok: importResult.ok,
        action,
        importResult,
        ...(importResult.ok ? {} : { error: importResult.error }),
        cloudSync: engine.getStatusSnapshot(activeDir, scaleDir),
      }
    } catch (err) {
      return { ok: false, action, error: err instanceof Error ? err.message : String(err) }
    }
  }

  return null
}
