// SCALE Engine — Learning Distillation Shared Types
// 单一事实源：供学习沉淀配置、Skills 自进化整理、优质高频提示词沉淀优化、CLI、REST API、MCP App 与前端 Studio 共用。

import type { PromptDomain } from '../prompts/PhasePromptRegistry.js'

/** 额外消耗 Token 的功能独立开关与预算护栏（默认全部关闭，零 Token 本地运行）。 */
export interface TokenControlConfig {
  /** 允许调用 LLM 做 Skill 语义提炼或重写。 */
  allowLlmSynthesis: boolean
  /** 允许调用 LLM 辅助 Skill 合并与划分。 */
  allowLlmSkillMergeSplit: boolean
  /** 允许调用 LLM 深度润色提示词。 */
  allowLlmPromptOptimization: boolean
  /** 允许向会话上下文自动注入沉淀摘要（防止隐性增加输入 Token）。 */
  allowSessionContextInjection: boolean
  /** 允许后台 ReflexionEngine 调用模型反思。 */
  allowBackgroundReflexion: boolean
  /** 优先使用本机零 API 费用模型。 */
  preferLocalZeroCostModel: boolean
  /** 单次运行最大允许 Token（0 表示严格零 Token）。 */
  maxTokensPerRun: number
  /** 每日允许消耗的 Token 上限。 */
  dailyTokenBudget: number
  /** 超过该预估 Token 阈值时需要显式确认。 */
  requireConfirmAboveTokens: number
}

/** Skills 自动沉淀、自进化与归类合并划分开关与阈值配置。 */
export interface SkillDistillationConfig {
  /** Skills 学习沉淀总开关。 */
  enabled: boolean
  /** 自动从本能与学习日志生成候选 Skill。 */
  autoGenerate: boolean
  /** 自动对已有相似 Skill 发起版本自进化增补。 */
  autoEvolve: boolean
  /** 自动执行分类归档、相似合并与过大划分。 */
  autoOrganize: boolean
  /** 落盘前默认要求人工预览审批。 */
  requireApproval: boolean
  /** 触发生成/进化的最低置信度（0-1）。 */
  minConfidence: number
  /** 触发生成/进化的最低观测次数。 */
  minObservations: number
  /** 判定两个 Skill 高度相似可合并/进化的阈值（0-1）。 */
  similarityMergeThreshold: number
  /** 触发大 Skill 划分评估的最小行数阈值。 */
  maxLinesBeforeSplit: number
  /** 沉淀技能输出目录（相对项目根）。 */
  outDir: string
}

/** 优质高频提示词沉淀、去重与优化开关与阈值配置。 */
export interface PromptDistillationConfig {
  /** 优质高频提示词沉淀总开关。 */
  enabled: boolean
  /** 自动采集提示词使用信号。 */
  autoCapture: boolean
  /** 自动聚类去重合并相似提示词。 */
  autoDeduplicate: boolean
  /** 自动执行 0-Token 结构化与变量模板优化。 */
  autoOptimize: boolean
  /** 入选高频门槛（最小使用/出现次数）。 */
  minUses: number
  /** 入选优质门槛（结构化质量分 0-100）。 */
  minQualityScore: number
  /** 有实证遥测记录时的最小通过率门槛（0-1）。 */
  minPassRate: number
  /** 判定两条提示词重复可合并的相似度阈值（0-1）。 */
  dedupeSimilarityThreshold: number
  /** 最多保留的精选提示词上限。 */
  maxCuratedPrompts: number
  /** 沉淀写入目标作用域。 */
  targetScope: 'project' | 'global'
}

/** 学习沉淀完整配置（默认全部自动与 Token 消耗开关均为 false）。 */
export interface LearningDistillationConfig {
  schemaVersion: 1
  updatedAt: string
  skillDistillation: SkillDistillationConfig
  promptDistillation: PromptDistillationConfig
  tokenControls: TokenControlConfig
}

/** 递归局部更新类型（用于保存部分开关或阈值）。 */
export interface LearningDistillationConfigPatch {
  skillDistillation?: Partial<SkillDistillationConfig>
  promptDistillation?: Partial<PromptDistillationConfig>
  tokenControls?: Partial<TokenControlConfig>
}

/** 每日 Token 消耗账本记录。 */
export interface TokenUsageDayRecord {
  date: string
  usedTokens: number
  runs: number
  byAction: Record<string, number>
}

/** Token 预算门禁决策模式。 */
export type TokenGateMode =
  | 'zero-token-local'
  | 'llm-enabled'
  | 'blocked-disabled'
  | 'blocked-budget'
  | 'requires-confirmation'

/** Token 消耗开关门禁评估结果。 */
export interface TokenGateDecision {
  allowed: boolean
  mode: TokenGateMode
  actionKey: keyof TokenControlConfig
  reason: string
  estimatedTokens: number
  dailyUsed: number
  dailyRemaining: number
}

/** Skill 自动归类十大领域枚举。 */
export type SkillTaxonomyCategory =
  | 'architecture'
  | 'frontend-ui'
  | 'backend-api'
  | 'testing-qa'
  | 'security-governance'
  | 'devops-release'
  | 'prompt-workflow'
  | 'data-memory'
  | 'content-media'
  | 'general'

/** 自动归类结果。 */
export interface SkillCategoryAssignment {
  slug: string
  name: string
  dir: string
  skillMdPath: string
  category: SkillTaxonomyCategory
  confidence: number
  suggestedTags: string[]
  lineCount: number
  version: string
}

/** 待生成的新 Skill 候选。 */
export interface SkillGenerationCandidate {
  skillId: string
  sourceIds: string[]
  sourceKind: 'instinct' | 'learning' | 'mixed'
  domain: string
  category: SkillTaxonomyCategory
  confidence: number
  observations: number
  triggerSummary: string
  skillMd: string
  evidenceMd: string
  triggersJson: string
}

/** 已有 Skill 自进化增补提案。 */
export interface SkillEvolutionProposal {
  slug: string
  dir: string
  skillMdPath: string
  currentVersion: string
  nextVersion: string
  similarity: number
  reason: string
  sourceIds: string[]
  patchSection: string
  updatedSkillMd: string
  updatedEvidenceMd: string
  failureRate?: number
}

/** 相似 Skill 合并提案。 */
export interface SkillMergeProposal {
  targetSlug: string
  targetCategory: SkillTaxonomyCategory
  mergedFrom: string[]
  sourceDirs: string[]
  similarity: number
  reason: string
  mergedSkillMd: string
  mergedTags: string[]
}

/** 过大 Skill 拆分提案子项。 */
export interface SkillSplitPart {
  slug: string
  title: string
  lineCount: number
  skillMd: string
}

/** 过大 Skill 拆分提案。 */
export interface SkillSplitProposal {
  sourceSlug: string
  sourceDir: string
  lineCount: number
  reason: string
  indexSkillMd: string
  parts: SkillSplitPart[]
}

/** Skills 沉淀与整理预演方案。 */
export interface SkillDistillationPlan {
  generatedAt: string
  enabled: boolean
  skippedReason?: string
  tokenGate: TokenGateDecision
  scannedSkillsCount: number
  scannedInstinctsCount: number
  scannedLearningsCount: number
  categoryCounts: Record<string, number>
  assignments: SkillCategoryAssignment[]
  generations: SkillGenerationCandidate[]
  evolutions: SkillEvolutionProposal[]
  merges: SkillMergeProposal[]
  splits: SkillSplitProposal[]
}

/** Skills 沉淀与整理执行结果。 */
export interface SkillDistillationApplyResult {
  ok: boolean
  dryRun: boolean
  blockedReason?: string
  generated: string[]
  evolved: string[]
  merged: string[]
  split: string[]
  backedUpDirs: string[]
  taxonomyIndexPath?: string
  tokensUsed: number
}

/** 采集的原始提示词信号记录。 */
export interface CapturedPromptSignal {
  id: string
  fingerprint: string
  ts: string
  title: string
  text: string
  domain: PromptDomain
  source: string
  outcome: 'pass' | 'fail' | 'unknown'
  tags: string[]
}

/** 重复提示词聚簇结果。 */
export interface PromptDuplicateCluster {
  clusterId: string
  canonicalTitle: string
  memberCount: number
  totalUses: number
  memberIds: string[]
  similarity: number
  matchedBuiltinId?: string
}

/** 精选优质高频提示词候选。 */
export interface CuratedPromptCandidate {
  id: string
  title: string
  description: string
  domain: PromptDomain
  template: string
  variables: string[]
  tags: string[]
  uses: number
  verifiedPasses: number
  verifiedFails: number
  passRate: number | null
  qualityScore: number
  frequencyScore: number
  reliabilityScore: number
  compositeScore: number
  lastUsedAt: string
  sourceIds: string[]
  duplicateOfCount: number
  improvements: string[]
}

/** 提示词沉淀与优化预演方案。 */
export interface PromptDistillationPlan {
  generatedAt: string
  enabled: boolean
  skippedReason?: string
  tokenGate: TokenGateDecision
  scannedSignalsCount: number
  scannedCustomCount: number
  skippedBuiltinDuplicates: number
  duplicateClusters: PromptDuplicateCluster[]
  candidates: CuratedPromptCandidate[]
  redundantCustomIds: string[]
  filteredOutCount: number
}

/** 提示词沉淀执行结果。 */
export interface PromptDistillationApplyResult {
  ok: boolean
  dryRun: boolean
  blockedReason?: string
  savedIds: string[]
  prunedDuplicateIds: string[]
  reportPath?: string
  targetScope: 'project' | 'global'
  tokensUsed: number
}

/** Studio 状态快照中的学习沉淀摘要。 */
export interface LearningDistillationSnapshot {
  config: LearningDistillationConfig
  tokenUsageToday: TokenUsageDayRecord
  capturedSignalsCount: number
  lastSkillPlanSummary?: {
    generatedAt: string
    generations: number
    evolutions: number
    merges: number
    splits: number
  }
  lastPromptPlanSummary?: {
    generatedAt: string
    candidates: number
    duplicateClusters: number
    skippedBuiltinDuplicates: number
  }
}
