// SCALE Engine — Self-Media Editorial Pipeline & Identity Anchor Store
// Strict anti-bypass state machine: WeChat draft-box push -> 'pushed' (never 'published').

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  EDITORIAL_STAGE_ORDER,
  type EditorialAdaptationEntry,
  type EditorialItem,
  type EditorialKpis,
  type EditorialMetrics,
  type EditorialPlatformId,
  type EditorialSnapshot,
  type EditorialStage,
  type IdentityAnchorItem,
  type MetricSnapshotPoint,
} from '../../shared/editorialTypes.js'

function scaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(resolve(projectDir), scaleDir ?? '.scale')
}

function boardPath(projectDir: string, scaleDir?: string): string {
  return join(scaleRoot(projectDir, scaleDir), 'content', 'editorial-board.json')
}

function anchorsPath(projectDir: string, scaleDir?: string): string {
  return join(scaleRoot(projectDir, scaleDir), 'content', 'anchors.json')
}

function metricSnapshotsPath(projectDir: string, scaleDir?: string): string {
  return join(scaleRoot(projectDir, scaleDir), 'content', 'metric-snapshots.json')
}

/** Verify whether a cover reference actually exists on disk (blocks ghost covers). */
export function isCoverRefReadable(coverRef: string | undefined, projectDir: string): boolean {
  const ref = coverRef?.trim()
  if (!ref) return false
  if (/^(https?:\/\/|data:image\/|\/api\/)/i.test(ref)) return true
  const resolved = isAbsolute(ref) ? ref : resolve(projectDir, ref)
  return existsSync(resolved)
}

export function listMetricSnapshots(projectDir: string, scaleDir?: string): MetricSnapshotPoint[] {
  const raw = readJson<MetricSnapshotPoint[]>(metricSnapshotsPath(projectDir, scaleDir), [])
  return Array.isArray(raw) ? raw.sort((a, b) => a.day.localeCompare(b.day)).slice(-30) : []
}

export function upsertDailyMetricSnapshot(projectDir: string, items: EditorialItem[], scaleDir?: string): MetricSnapshotPoint[] {
  const kpis = computeEditorialKpis(items)
  const today = dayKey(new Date().toISOString())
  const point: MetricSnapshotPoint = {
    day: today,
    totalViews: kpis.totalViews,
    totalLikes: kpis.totalLikes,
    totalFollowersDelta: kpis.totalFollowersDelta,
    publishedCount: kpis.byStage.published,
    updatedAt: new Date().toISOString(),
  }
  const existing = listMetricSnapshots(projectDir, scaleDir)
  const next = [...existing.filter(p => p.day !== today), point].sort((a, b) => a.day.localeCompare(b.day)).slice(-30)
  writeJsonAtomic(metricSnapshotsPath(projectDir, scaleDir), next)
  return next
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) return fallback
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T
  } catch {
    return fallback
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmp, filePath)
}

function dayKey(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function listEditorialItems(projectDir: string, scaleDir?: string): EditorialItem[] {
  const raw = readJson<EditorialItem[]>(boardPath(projectDir, scaleDir), [])
  return Array.isArray(raw) ? raw.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : []
}

export function saveEditorialItems(projectDir: string, items: EditorialItem[], scaleDir?: string): void {
  writeJsonAtomic(boardPath(projectDir, scaleDir), items)
}

function slugifyDraftName(title: string, idSuffix: string): string {
  const cleaned = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  return `${cleaned || 'post'}-${idSuffix}.md`
}

export function createEditorialItem(options: {
  projectDir: string
  scaleDir?: string
  title: string
  platform?: EditorialPlatformId
  digest?: string
  draftPath?: string
  tags?: string[]
  notes?: string
}): EditorialItem {
  const title = options.title.trim()
  if (!title) throw new Error('选题标题不能为空')
  const now = new Date().toISOString()
  const shortId = randomUUID().slice(0, 8)
  const draftPath = options.draftPath?.trim() || slugifyDraftName(title, shortId)

  // Materialize a real Markdown draft file on disk so opening in Desk works immediately
  const wechatDir = join(scaleRoot(options.projectDir, options.scaleDir), 'content', 'wechat')
  const safeName = draftPath.replace(/\\/g, '/').split('/').pop() || slugifyDraftName(title, shortId)
  const diskDraftPath = join(wechatDir, safeName.endsWith('.md') ? safeName : `${safeName}.md`)
  if (!existsSync(diskDraftPath)) {
    mkdirSync(wechatDir, { recursive: true })
    const notesBlock = options.notes?.trim() ? `\n> 选题角度：${options.notes.trim()}\n` : ''
    const starter = `# ${title}\n${notesBlock}\n在这里开始写正文……\n`
    writeFileSync(diskDraftPath, starter, 'utf-8')
  }

  const item: EditorialItem = {
    id: `ed_${shortId}`,
    title,
    digest: options.digest?.trim() ?? '',
    platform: options.platform ?? 'wechat',
    stage: 'idea',
    draftPath: safeName.endsWith('.md') ? safeName : `${safeName}.md`,
    tags: (options.tags ?? []).map(t => t.trim()).filter(Boolean),
    notes: options.notes?.trim() || undefined,
    createdAt: now,
    updatedAt: now,
  }
  const items = listEditorialItems(options.projectDir, options.scaleDir)
  saveEditorialItems(options.projectDir, [item, ...items], options.scaleDir)
  return item
}

export function updateEditorialItem(options: {
  projectDir: string
  scaleDir?: string
  id: string
  patch: Partial<Pick<EditorialItem, 'title' | 'digest' | 'platform' | 'stage' | 'draftPath' | 'coverRef' | 'tags' | 'notes' | 'gateScore' | 'gatePass' | 'mediaId' | 'publishUrl' | 'adaptations'>>
}): EditorialItem {
  const items = listEditorialItems(options.projectDir, options.scaleDir)
  const idx = items.findIndex(i => i.id === options.id)
  if (idx < 0) throw new Error(`未找到稿件记录: ${options.id}`)
  const current = items[idx]!
  const next: EditorialItem = {
    ...current,
    ...options.patch,
    title: options.patch.title !== undefined ? options.patch.title.trim() || current.title : current.title,
    ...(options.patch.adaptations ? { adaptations: { ...(current.adaptations ?? {}), ...options.patch.adaptations } } : {}),
    updatedAt: new Date().toISOString(),
  }
  items[idx] = next
  saveEditorialItems(options.projectDir, items, options.scaleDir)
  return next
}

export function saveEditorialAdaptation(options: {
  projectDir: string
  scaleDir?: string
  id: string
  targetPlatform: EditorialPlatformId
  entry: EditorialAdaptationEntry
}): EditorialItem {
  return updateEditorialItem({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    id: options.id,
    patch: { adaptations: { [options.targetPlatform]: options.entry } },
  })
}

/**
 * Transitions an editorial item with strict anti-bypass semantics:
 * - Pushing to draft box sets `pushed` (NOT `published`).
 * - Transitioning to `published` requires `publishUrl` or explicit manual receipt.
 */
export function transitionEditorialItem(options: {
  projectDir: string
  scaleDir?: string
  id: string
  stage: EditorialStage
  publishUrl?: string
  mediaId?: string
  confirmManualPublish?: boolean
}): EditorialItem {
  if (!EDITORIAL_STAGE_ORDER.includes(options.stage)) {
    throw new Error(`非法状态: ${options.stage}`)
  }
  const items = listEditorialItems(options.projectDir, options.scaleDir)
  const idx = items.findIndex(i => i.id === options.id)
  if (idx < 0) throw new Error(`未找到稿件记录: ${options.id}`)
  const current = items[idx]!
  if (options.stage === 'published' && !options.publishUrl?.trim() && !current.publishUrl && !options.confirmManualPublish) {
    throw new Error('标记「已发布」必须提供线上链接 (publishUrl) 或确认手动交付；仅推送草稿箱应标为「已入草稿箱」。')
  }
  const now = new Date().toISOString()
  const updated: EditorialItem = {
    ...current,
    stage: options.stage,
    ...(options.publishUrl?.trim() ? { publishUrl: options.publishUrl.trim() } : {}),
    ...(options.mediaId?.trim() ? { mediaId: options.mediaId.trim() } : {}),
    ...(options.stage === 'published' ? { publishedAt: current.publishedAt ?? now } : {}),
    updatedAt: now,
  }
  items[idx] = updated
  saveEditorialItems(options.projectDir, items, options.scaleDir)
  if (options.stage === 'published') {
    upsertDailyMetricSnapshot(options.projectDir, items, options.scaleDir)
  }
  return updated
}

export function deleteEditorialItem(projectDir: string, id: string, scaleDir?: string): boolean {
  const items = listEditorialItems(projectDir, scaleDir)
  const next = items.filter(i => i.id !== id)
  if (next.length === items.length) return false
  saveEditorialItems(projectDir, next, scaleDir)
  return true
}

export function updateEditorialMetrics(options: {
  projectDir: string
  scaleDir?: string
  id: string
  metrics: Partial<Omit<EditorialMetrics, 'updatedAt'>>
}): EditorialItem {
  const items = listEditorialItems(options.projectDir, options.scaleDir)
  const idx = items.findIndex(i => i.id === options.id)
  if (idx < 0) throw new Error(`未找到稿件记录: ${options.id}`)
  const current = items[idx]!
  const prev = current.metrics ?? { views: 0, likes: 0, comments: 0, shares: 0, followersDelta: 0, updatedAt: '' }
  const next: EditorialItem = {
    ...current,
    metrics: {
      views: Math.max(0, Number(options.metrics.views ?? prev.views) || 0),
      likes: Math.max(0, Number(options.metrics.likes ?? prev.likes) || 0),
      comments: Math.max(0, Number(options.metrics.comments ?? prev.comments) || 0),
      shares: Math.max(0, Number(options.metrics.shares ?? prev.shares) || 0),
      followersDelta: Number(options.metrics.followersDelta ?? prev.followersDelta) || 0,
      updatedAt: new Date().toISOString(),
    },
    updatedAt: new Date().toISOString(),
  }
  items[idx] = next
  saveEditorialItems(options.projectDir, items, options.scaleDir)
  upsertDailyMetricSnapshot(options.projectDir, items, options.scaleDir)
  return next
}

export function computeEditorialKpis(items: EditorialItem[]): EditorialKpis {
  const byStage: Record<EditorialStage, number> = {
    idea: 0, drafting: 0, review: 0, ready: 0, pushed: 0, publishing: 0, published: 0,
  }
  let totalViews = 0
  let totalLikes = 0
  let totalFollowersDelta = 0
  const bucket = new Map<string, number>()

  for (const item of items) {
    byStage[item.stage] = (byStage[item.stage] ?? 0) + 1
    if (item.metrics) {
      totalViews += item.metrics.views
      totalLikes += item.metrics.likes
      totalFollowersDelta += item.metrics.followersDelta
    }
    if (item.stage === 'published' && item.publishedAt) {
      const k = dayKey(item.publishedAt)
      bucket.set(k, (bucket.get(k) ?? 0) + 1)
    }
  }

  const cadence14d: Array<{ day: string; count: number }> = []
  const now = new Date()
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(now)
    d.setDate(now.getDate() - i)
    const k = dayKey(d.toISOString())
    cadence14d.push({ day: k, count: bucket.get(k) ?? 0 })
  }

  return { total: items.length, byStage, totalViews, totalLikes, totalFollowersDelta, cadence14d }
}

export function listIdentityAnchors(projectDir: string, scaleDir?: string): IdentityAnchorItem[] {
  const raw = readJson<IdentityAnchorItem[]>(anchorsPath(projectDir, scaleDir), [])
  return Array.isArray(raw) ? raw : []
}

export function saveIdentityAnchor(options: {
  projectDir: string
  scaleDir?: string
  name: string
  role: IdentityAnchorItem['role']
  imageRef: string
  notes?: string
  pinned?: boolean
}): IdentityAnchorItem[] {
  const name = options.name.trim()
  const imageRef = options.imageRef.trim()
  if (!name || !imageRef) throw new Error('锚点名称与参考图引用不能为空')
  const anchors = listIdentityAnchors(options.projectDir, options.scaleDir)
  const item: IdentityAnchorItem = {
    id: `anc_${randomUUID().slice(0, 8)}`,
    name,
    role: options.role,
    imageRef,
    notes: options.notes?.trim() || undefined,
    pinned: options.pinned !== false,
    createdAt: new Date().toISOString(),
  }
  const next = [item, ...anchors.filter(a => a.name !== name)]
  writeJsonAtomic(anchorsPath(options.projectDir, options.scaleDir), next)
  return next
}

export function toggleIdentityAnchor(projectDir: string, id: string, pinned: boolean, scaleDir?: string): IdentityAnchorItem[] {
  const next = listIdentityAnchors(projectDir, scaleDir).map(a => a.id === id ? { ...a, pinned } : a)
  writeJsonAtomic(anchorsPath(projectDir, scaleDir), next)
  return next
}

export function deleteIdentityAnchor(projectDir: string, id: string, scaleDir?: string): IdentityAnchorItem[] {
  const next = listIdentityAnchors(projectDir, scaleDir).filter(a => a.id !== id)
  writeJsonAtomic(anchorsPath(projectDir, scaleDir), next)
  return next
}

export function collectEditorialSnapshot(projectDir: string, scaleDir?: string): EditorialSnapshot {
  const rawItems = listEditorialItems(projectDir, scaleDir)
  const items = rawItems.map(item => (
    item.coverRef
      ? { ...item, coverMissing: !isCoverRefReadable(item.coverRef, projectDir) }
      : item
  ))
  const anchors = listIdentityAnchors(projectDir, scaleDir)
  const snapshots = listMetricSnapshots(projectDir, scaleDir)
  const kpis = { ...computeEditorialKpis(items), metricSnapshots: snapshots }
  return { items, anchors, kpis }
}
