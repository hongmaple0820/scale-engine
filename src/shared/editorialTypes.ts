// SCALE Engine — Shared Self-Media Editorial Pipeline & Identity Anchor Types
// Zero Node runtime dependencies: shared across backend and Studio frontend.

export type EditorialPlatformId =
  | 'wechat'
  | 'xiaohongshu'
  | 'zhihu'
  | 'juejin'
  | 'x'
  | 'video-script'

export type EditorialStage =
  | 'idea'
  | 'drafting'
  | 'review'
  | 'ready'
  | 'pushed'
  | 'publishing'
  | 'published'

export interface EditorialMetrics {
  views: number
  likes: number
  comments: number
  shares: number
  followersDelta: number
  updatedAt: string
}

export interface EditorialAdaptationEntry {
  text: string
  score: number
  pass: boolean
  updatedAt: string
}

export interface EditorialItem {
  id: string
  title: string
  digest: string
  platform: EditorialPlatformId
  stage: EditorialStage
  draftPath?: string
  coverRef?: string
  tags: string[]
  publishUrl?: string
  publishId?: string
  mediaId?: string
  coverMissing?: boolean
  gateScore?: number
  gatePass?: boolean
  notes?: string
  adaptations?: Partial<Record<EditorialPlatformId, EditorialAdaptationEntry>>
  metrics?: EditorialMetrics
  createdAt: string
  updatedAt: string
  publishedAt?: string
}

export interface IdentityAnchorItem {
  id: string
  name: string
  role: 'character' | 'product' | 'style'
  imageRef: string
  notes?: string
  pinned: boolean
  createdAt: string
}

export interface MetricSnapshotPoint {
  day: string
  totalViews: number
  totalLikes: number
  totalFollowersDelta: number
  publishedCount: number
  updatedAt: string
}

export interface EditorialKpis {
  total: number
  byStage: Record<EditorialStage, number>
  totalViews: number
  totalLikes: number
  totalFollowersDelta: number
  cadence14d: Array<{ day: string; count: number }>
  metricSnapshots?: MetricSnapshotPoint[]
}

export interface EditorialSnapshot {
  items: EditorialItem[]
  anchors: IdentityAnchorItem[]
  kpis: EditorialKpis
}

export const EDITORIAL_PLATFORM_LABELS: Record<EditorialPlatformId, string> = {
  wechat: '微信公众号',
  xiaohongshu: '小红书',
  zhihu: '知乎',
  juejin: '掘金 / CSDN',
  x: 'X (Twitter)',
  'video-script': '短视频脚本',
}

export const EDITORIAL_STAGE_LABELS: Record<EditorialStage, string> = {
  idea: '选题池',
  drafting: '写作中',
  review: '待质检',
  ready: '待发布',
  pushed: '已入草稿箱',
  publishing: '群发审核中',
  published: '已发布',
}

export const EDITORIAL_STAGE_ORDER: readonly EditorialStage[] = [
  'idea',
  'drafting',
  'review',
  'ready',
  'pushed',
  'publishing',
  'published',
]
