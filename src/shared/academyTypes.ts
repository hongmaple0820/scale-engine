// SCALE Engine — Shared Human+AI Co-Learning Academy Contract Types
// 融合 SM-2 间隔重复记忆曲线 + 费曼学习法 + 苏格拉底 AI 追问 + 人机知识双向闭环。

export type AcademyDomainTag =
  | 'ai-engineering'
  | 'architecture'
  | 'frontend-craft'
  | 'security-ops'
  | 'product-thinking'
  | 'general'

export const ACADEMY_DOMAIN_LABELS: Record<AcademyDomainTag, string> = {
  'ai-engineering': 'AI 与 Agent 工程',
  architecture: '系统架构与底层',
  'frontend-craft': '前端与视觉审美',
  'security-ops': '安全与云运维',
  'product-thinking': '产品与商业思维',
  general: '通识与方法论',
}

export type AcademyReviewRating = 1 | 2 | 3 | 4 // 1=忘记 2=困难 3=良好 4=精通

export type MilestoneStatus = 'todo' | 'learning' | 'mastered'

export interface AcademyMilestone {
  id: string
  title: string
  goal: string
  status: MilestoneStatus
  practiceTask?: string
  note?: string
  updatedAt: string
}

export interface AcademyLearningPath {
  id: string
  title: string
  domain: AcademyDomainTag
  level: 'beginner' | 'intermediate' | 'advanced'
  summary: string
  milestones: AcademyMilestone[]
  createdAt: string
  updatedAt: string
}

export interface AcademyStudyCard {
  id: string
  pathId?: string
  domain: AcademyDomainTag
  title: string
  /** 主动回忆问题（正面） */
  question: string
  /** 核心原理解析与边界（背面） */
  answer: string
  /** 人类用自己的话写下的费曼复述 */
  feynmanNote?: string
  /** 关联来源（如 memory:<id> / URL / 论文名） */
  sourceRef?: string
  tags: string[]
  // SM-2 Spaced Repetition state
  easeFactor: number
  intervalDays: number
  repetitions: number
  dueAt: string
  lastReviewedAt?: string
  masteryScore: number // 0 - 100
  createdAt: string
  updatedAt: string
}

export interface AcademySnapshot {
  storePath: string
  paths: AcademyLearningPath[]
  cards: AcademyStudyCard[]
  dueCount: number
  masteredCount: number
  reviewedToday: number
  streakDays: number
  avgMastery: number
}

export interface AcademyCoachPromptResult {
  mode: 'feynman' | 'research' | 'practice'
  title: string
  prompt: string
}
