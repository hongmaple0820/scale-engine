// SCALE Engine — Shared Studio Overview, Context Diet & Playbooks Contract Types
// 单一数据源：供后端 ContextDietAnalyzer / PlaybookRegistry 与前端 Three-Questions HomeView 共用。

/** 静态上下文上下文饮食健康评级。 */
export type ContextDietGrade = 'lean' | 'moderate' | 'bloated'

/** 单项静态上下文占用条目（仅元数据，不含任何密钥或明文环境变量值）。 */
export interface ContextDietItem {
  id: string
  label: string
  category: 'project-rules' | 'global-rules' | 'skills' | 'mcp'
  path: string
  bytes: number
  estimatedTokens: number
  status: 'ok' | 'warn' | 'bloated'
  tip: string
}

/** Context Diet 瘦身优化建议。 */
export interface ContextDietRecommendation {
  id: string
  title: string
  savingEstimateTokens: number
  actionPrompt: string
}

/** 工作区静态 Token 上下文体检报告。 */
export interface ContextDietReport {
  generatedAt: string
  grade: ContextDietGrade
  estimatedStaticTokens: number
  savedTokens7d: number
  cacheSavedTokens7d: number
  totalFilesScanned: number
  items: ContextDietItem[]
  recommendations: ContextDietRecommendation[]
}

/** 场景化工作流剧本条目（内置 + 用户自定义）。 */
export interface StudioPlaybookItem {
  id: string
  title: string
  summary: string
  icon: 'layers' | 'book' | 'sparkles' | 'palette' | 'sliders' | 'zap'
  domain: 'home' | 'explorer' | 'delivery' | 'memory-prompts' | 'content' | 'channels-governance'
  subTab: string
  steps: string[]
  promptTemplate: string
  builtin: boolean
  updatedAt?: string
}
