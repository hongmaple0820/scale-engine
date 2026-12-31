// SCALE Engine — Dashboard REST Routes for #security Center (Phase S4)
// 暴露安全守护中心全部 HTTP 接口：快照体检、策略切换、机密边界编辑、实时 DLP 演练、
// L1–L3 自愈预览与执行、检疫区管理与脱敏合规报告导出。

import { homedir } from 'node:os'
import type { DataGuardDirection, SecurityPolicyTier } from '../../security/DataGuard.js'
import {
  applySecurityHealAction,
  collectSecurityCenterSnapshot,
  exportSecurityAuditReportAction,
  manageQuarantineAction,
  previewDlpRedactionAction,
  previewSecurityHealAction,
  saveConfidentialIgnoreAction,
  updateSecurityPolicyAction,
} from '../SecurityFacade.js'
import type { DashboardRouteContext } from './types.js'

function parseTier(raw: unknown): SecurityPolicyTier | undefined {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'standard' || s === 'strict' || s === 'air-gapped') return s
  return undefined
}

export function registerSecurityRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx
  const getScope = () => ({
    homeDir: process.env.HOME || process.env.USERPROFILE || homedir(),
    projectDir: ctx.getProjectDir(),
    scaleDir: ctx.getScaleDir(),
  })

  app.get('/api/security/snapshot', (c) => {
    const snapshot = collectSecurityCenterSnapshot(getScope())
    return c.json({ ok: true, securityCenter: snapshot })
  })

  app.post('/api/security/policy', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const tier = parseTier(body.tier)
    if (body.tier !== undefined && !tier) {
      return c.json({ ok: false, error: 'Invalid tier: expected standard | strict | air-gapped' }, 400)
    }
    const securityCenter = updateSecurityPolicyAction(
      {
        ...(tier ? { tier } : {}),
        ...(typeof body.antiTelemetry === 'boolean' ? { antiTelemetry: body.antiTelemetry } : {}),
        ...(typeof body.autoHealL1 === 'boolean' ? { autoHealL1: body.autoHealL1 } : {}),
        ...(typeof body.quarantineRetentionDays === 'number'
          ? { quarantineRetentionDays: body.quarantineRetentionDays }
          : {}),
      },
      getScope(),
    )
    ctx.invalidateCaches()
    return c.json({ ok: true, securityCenter })
  })

  app.post('/api/security/confidential-ignore', async (c) => {
    const body = await c.req.json<{ content?: unknown }>().catch(() => ({} as { content?: unknown }))
    if (typeof body.content !== 'string') {
      return c.json({ ok: false, error: 'content string is required' }, 400)
    }
    const securityCenter = saveConfidentialIgnoreAction(body.content, getScope())
    ctx.invalidateCaches()
    return c.json({ ok: true, securityCenter })
  })

  app.post('/api/security/dlp/preview', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const text = typeof body.text === 'string' ? body.text : ''
    const rawDir = String(body.direction ?? 'outbound-mcp')
    const direction: DataGuardDirection =
      rawDir === 'outbound-model' || rawDir === 'storage-log' || rawDir === 'memory-sync'
        ? rawDir
        : 'outbound-mcp'
    const dlpPreview = previewDlpRedactionAction(
      {
        text,
        direction,
        policyTier: parseTier(body.policyTier),
        filePath: typeof body.filePath === 'string' && body.filePath.trim() ? body.filePath.trim() : undefined,
      },
      getScope(),
    )
    return c.json({ ok: true, dlpPreview })
  })

  app.post('/api/security/heal/preview', async (c) => {
    const body = await c.req.json<{ checkIds?: unknown }>().catch(() => ({} as { checkIds?: unknown }))
    const checkIds = Array.isArray(body.checkIds) ? body.checkIds.map(String).filter(Boolean) : undefined
    const preview = previewSecurityHealAction({ checkIds }, getScope())
    return c.json({ ok: true, preview })
  })

  app.post('/api/security/heal/apply', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const checkIds = Array.isArray(body.checkIds) ? body.checkIds.map(String).filter(Boolean) : undefined
    const res = applySecurityHealAction(
      { checkIds, allowL3Quarantine: Boolean(body.allowL3Quarantine) },
      getScope(),
    )
    ctx.invalidateCaches()
    return c.json({ ok: res.heal.ok, heal: res.heal, securityCenter: res.securityCenter })
  })

  app.post('/api/security/quarantine/:action', async (c) => {
    const action = String(c.req.param('action') ?? '').trim().toLowerCase()
    if (action !== 'release' && action !== 'purge' && action !== 'prune') {
      return c.json({ ok: false, error: 'Unsupported quarantine action (expected release | purge | prune)' }, 400)
    }
    const body = await c.req.json<Record<string, unknown>>().catch(() => ({} as Record<string, unknown>))
    const res = manageQuarantineAction(
      {
        operation: action,
        quarantineId: typeof body.quarantineId === 'string' ? body.quarantineId : undefined,
        targetDir: typeof body.targetDir === 'string' ? body.targetDir : undefined,
        overwrite: Boolean(body.overwrite),
        maxAgeDays: typeof body.maxAgeDays === 'number' ? body.maxAgeDays : undefined,
      },
      getScope(),
    )
    ctx.invalidateCaches()
    return c.json({ ok: res.ok, message: res.message, securityCenter: res.securityCenter }, res.ok ? 200 : 400)
  })

  app.get('/api/security/audit/export', (c) => {
    const rawFormat = String(c.req.query('format') ?? 'md').trim().toLowerCase()
    const format = rawFormat === 'json' ? 'json' : 'md'
    const exported = exportSecurityAuditReportAction(format, getScope())
    return c.json({ ok: true, export: exported })
  })
}
