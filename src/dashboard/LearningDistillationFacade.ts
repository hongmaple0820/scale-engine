// SCALE Engine — Learning Distillation Facade
// 为 MCP App 与 Unified Studio 提供只读、零 Token 的学习沉淀与预算状态快照。

import {
  readDailyTokenUsage,
  readLearningDistillationConfig,
} from '../evolution/LearningDistillationConfig.js'
import {
  countCapturedPromptSignals,
  readPromptDistillationSummary,
} from '../evolution/PromptDistillationEngine.js'
import { readSkillTaxonomyIndexSummary } from '../evolution/SkillDistillationEngine.js'
import type { LearningDistillationSnapshot } from '../shared/learningDistillationTypes.js'

export interface LearningDistillationScope {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}

/** 收集学习沉淀开关配置、今日 Token 用量与最近沉淀摘要（纯只读、零 Token）。 */
export function collectLearningDistillationSnapshot(
  scope: LearningDistillationScope = {},
): LearningDistillationSnapshot {
  const config = readLearningDistillationConfig(scope)
  const tokenUsageToday = readDailyTokenUsage(scope)
  const projectDir = scope.projectDir?.trim()
  const capturedSignalsCount = projectDir ? countCapturedPromptSignals(projectDir, scope.scaleDir) : 0
  const taxonomySummary = projectDir ? readSkillTaxonomyIndexSummary(projectDir, scope.scaleDir) : undefined
  const promptSummary = projectDir ? readPromptDistillationSummary(projectDir, scope.scaleDir) : undefined

  return {
    config,
    tokenUsageToday,
    capturedSignalsCount,
    ...(taxonomySummary?.updatedAt
      ? {
          lastSkillPlanSummary: {
            generatedAt: taxonomySummary.updatedAt,
            generations: 0,
            evolutions: 0,
            merges: 0,
            splits: 0,
          },
        }
      : {}),
    ...(promptSummary?.generatedAt
      ? {
          lastPromptPlanSummary: {
            generatedAt: promptSummary.generatedAt,
            candidates: promptSummary.candidates,
            duplicateClusters: promptSummary.duplicateClusters,
            skippedBuiltinDuplicates: promptSummary.skippedBuiltinDuplicates,
          },
        }
      : {}),
  }
}
