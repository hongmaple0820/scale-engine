// SCALE Engine — Self-Media Editorial & Identity Anchor App Actions

import {
  collectEditorialSnapshot,
  createEditorialItem,
  deleteEditorialItem,
  deleteIdentityAnchor,
  isCoverRefReadable,
  saveEditorialAdaptation,
  saveIdentityAnchor,
  toggleIdentityAnchor,
  transitionEditorialItem,
  updateEditorialItem,
  updateEditorialMetrics,
} from '../media/editorial/EditorialStore.js'
import { buildPlatformAdaptation, runPublishingGate } from '../shared/writingLintAndGate.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import type { EditorialPlatformId, EditorialStage, IdentityAnchorItem } from '../shared/editorialTypes.js'

export interface EditorialActionContext {
  homeDir: string
  projectDir?: string
  scaleDir?: string
}

function asStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

export function handleEditorialAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: EditorialActionContext,
): Record<string, unknown> | null {
  if (!action.startsWith('editorial_') && !action.startsWith('anchor_')) return null

  const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
  if (!activeDir) {
    return { ok: false, action, error: '请先绑定或选择一个活动项目工作区' }
  }
  const scaleDir = ctx.scaleDir ?? '.scale'

  try {
    if (action === 'editorial_list') {
      return { ok: true, action, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_create') {
      const item = createEditorialItem({
        projectDir: activeDir,
        scaleDir,
        title: asStr(args.title) ?? '',
        platform: (asStr(args.platform) as EditorialPlatformId) ?? 'wechat',
        digest: asStr(args.digest),
        draftPath: asStr(args.draftPath),
        tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
        notes: asStr(args.notes),
      })
      return { ok: true, action, editorialItem: item, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_update') {
      const id = asStr(args.id)
      if (!id) throw new Error('id is required')
      const patch = (args.patch && typeof args.patch === 'object' ? args.patch : args) as Record<string, unknown>
      const item = updateEditorialItem({
        projectDir: activeDir,
        scaleDir,
        id,
        patch: {
          ...(typeof patch.title === 'string' ? { title: patch.title } : {}),
          ...(typeof patch.digest === 'string' ? { digest: patch.digest } : {}),
          ...(typeof patch.platform === 'string' ? { platform: patch.platform as EditorialPlatformId } : {}),
          ...(typeof patch.draftPath === 'string' ? { draftPath: patch.draftPath } : {}),
          ...(typeof patch.coverRef === 'string' ? { coverRef: patch.coverRef } : {}),
          ...(Array.isArray(patch.tags) ? { tags: patch.tags.map(String) } : {}),
          ...(typeof patch.notes === 'string' ? { notes: patch.notes } : {}),
          ...(typeof patch.gateScore === 'number' ? { gateScore: patch.gateScore } : {}),
          ...(typeof patch.gatePass === 'boolean' ? { gatePass: patch.gatePass } : {}),
          ...(typeof patch.mediaId === 'string' ? { mediaId: patch.mediaId } : {}),
          ...(typeof patch.publishUrl === 'string' ? { publishUrl: patch.publishUrl } : {}),
        },
      })
      return { ok: true, action, editorialItem: item, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_transition') {
      const id = asStr(args.id)
      const stage = asStr(args.stage) as EditorialStage | undefined
      if (!id || !stage) throw new Error('id and stage are required')
      const item = transitionEditorialItem({
        projectDir: activeDir,
        scaleDir,
        id,
        stage,
        publishUrl: asStr(args.publishUrl),
        mediaId: asStr(args.mediaId),
        confirmManualPublish: Boolean(args.confirmManualPublish),
      })
      return { ok: true, action, editorialItem: item, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_delete') {
      const id = asStr(args.id)
      if (!id) throw new Error('id is required')
      const deleted = deleteEditorialItem(activeDir, id, scaleDir)
      return { ok: deleted, action, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_run_gate') {
      const coverRef = asStr(args.coverRef)
      const coverReadable = coverRef ? isCoverRefReadable(coverRef, activeDir) : Boolean(args.hasCover)
      const report = runPublishingGate({
        title: typeof args.title === 'string' ? args.title : '',
        digest: typeof args.digest === 'string' ? args.digest : '',
        body: typeof args.body === 'string' ? args.body : '',
        platform: (asStr(args.platform) as EditorialPlatformId) ?? 'wechat',
        hasCover: coverReadable,
      })
      if (coverRef && !coverReadable) {
        report.reds.push({ level: 'red', rule: '幽灵封面拦截', detail: `封面文件在磁盘上不存在或不可读 (${coverRef})，请重新绑定封面` })
        report.pass = false
      }
      const id = asStr(args.id)
      if (id) {
        updateEditorialItem({ projectDir: activeDir, scaleDir, id, patch: { gateScore: report.score, gatePass: report.pass } })
      }
      return { ok: true, action, gateReport: report, coverReadable, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_adapt_platform') {
      const targetPlatform = (asStr(args.targetPlatform) as EditorialPlatformId) ?? 'xiaohongshu'
      const adapted = buildPlatformAdaptation({
        title: typeof args.title === 'string' ? args.title : '',
        markdown: typeof args.markdown === 'string' ? args.markdown : '',
        targetPlatform,
        tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
      })
      const id = asStr(args.id)
      if (id && args.persist !== false) {
        saveEditorialAdaptation({
          projectDir: activeDir,
          scaleDir,
          id,
          targetPlatform,
          entry: {
            text: adapted.adaptedText,
            score: adapted.lint.score,
            pass: adapted.lint.score >= 70,
            updatedAt: new Date().toISOString(),
          },
        })
      }
      return { ok: true, action, adapted, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'editorial_update_metrics') {
      const id = asStr(args.id)
      if (!id) throw new Error('id is required')
      const m = (args.metrics && typeof args.metrics === 'object' ? args.metrics : args) as Record<string, unknown>
      const item = updateEditorialMetrics({
        projectDir: activeDir,
        scaleDir,
        id,
        metrics: {
          views: Number(m.views ?? 0),
          likes: Number(m.likes ?? 0),
          comments: Number(m.comments ?? 0),
          shares: Number(m.shares ?? 0),
          followersDelta: Number(m.followersDelta ?? 0),
        },
      })
      return { ok: true, action, editorialItem: item, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'anchor_save') {
      const anchors = saveIdentityAnchor({
        projectDir: activeDir,
        scaleDir,
        name: asStr(args.name) ?? '',
        role: (asStr(args.role) as IdentityAnchorItem['role']) ?? 'character',
        imageRef: asStr(args.imageRef) ?? '',
        notes: asStr(args.notes),
        pinned: args.pinned !== false,
      })
      return { ok: true, action, anchors, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'anchor_toggle') {
      const id = asStr(args.id)
      if (!id) throw new Error('id is required')
      const anchors = toggleIdentityAnchor(activeDir, id, Boolean(args.pinned), scaleDir)
      return { ok: true, action, anchors, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
    if (action === 'anchor_delete') {
      const id = asStr(args.id)
      if (!id) throw new Error('id is required')
      const anchors = deleteIdentityAnchor(activeDir, id, scaleDir)
      return { ok: true, action, anchors, editorial: collectEditorialSnapshot(activeDir, scaleDir) }
    }
  } catch (err) {
    return { ok: false, action, error: err instanceof Error ? err.message : String(err) }
  }
  return null
}
