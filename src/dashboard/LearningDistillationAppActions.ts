// SCALE Engine — Learning Distillation App Actions for Unified Studio (SEP-1865 + HTTP)
// 处理所有 learning_distill_* 动作：配置化开关保存、Token 账本重置、Skills/Prompts 预演与落盘。

import {
  resetDailyTokenUsage,
  saveLearningDistillationConfig,
} from '../evolution/LearningDistillationConfig.js'
import {
  applyPromptDistillation,
  capturePromptSignal,
  planPromptDistillation,
} from '../evolution/PromptDistillationEngine.js'
import {
  applySkillDistillation,
  planSkillDistillation,
} from '../evolution/SkillDistillationEngine.js'
import type { PromptDomain } from '../prompts/PhasePromptRegistry.js'
import type { LearningDistillationConfigPatch } from '../shared/learningDistillationTypes.js'
import { resolveActiveWorkspaceDir } from '../standards/GovernanceSelfHeal.js'
import { collectLearningDistillationSnapshot } from './LearningDistillationFacade.js'
import { collectKnowledgeStudioSnapshot } from './KnowledgeStudioFacade.js'
import { collectSkillHubSnapshot } from './SkillHubFacade.js'

export interface LearningDistillationActionContext {
  homeDir: string
  projectDir?: string
  scaleDir?: string
}

function asPromptDomain(value: unknown): PromptDomain {
  return value === 'specialist' || value === 'content' || value === 'pstack' ? value : 'engineering'
}

export async function handleLearningDistillationAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: LearningDistillationActionContext,
): Promise<Record<string, unknown> | null> {
  if (!action.startsWith('learning_distill_')) return null

  const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
  const scaleDir = ctx.scaleDir ?? '.scale'
  const scope = { homeDir: ctx.homeDir, projectDir: activeDir, scaleDir }

  if (action === 'learning_distill_status') {
    return { ok: true, action, learningDistillation: collectLearningDistillationSnapshot(scope) }
  }

  if (action === 'learning_distill_save_config') {
    const patch = (args.config && typeof args.config === 'object'
      ? args.config
      : args) as LearningDistillationConfigPatch
    const saveScope = args.scope === 'global' ? 'global' : (activeDir ? 'project' : 'global')
    saveLearningDistillationConfig(patch, { ...scope, scope: saveScope })
    return { ok: true, action, learningDistillation: collectLearningDistillationSnapshot(scope) }
  }

  if (action === 'learning_distill_reset_token_usage') {
    resetDailyTokenUsage(scope)
    return { ok: true, action, learningDistillation: collectLearningDistillationSnapshot(scope) }
  }

  if (!activeDir) {
    return { ok: false, action, error: '需要激活的工作区项目目录才能执行学习沉淀操作' }
  }

  if (action === 'learning_distill_preview_skills') {
    const skillPlan = planSkillDistillation({
      ...scope,
      projectDir: activeDir,
      forcePreview: args.forcePreview !== false,
    })
    return {
      ok: true,
      action,
      skillPlan,
      learningDistillation: collectLearningDistillationSnapshot(scope),
    }
  }

  if (action === 'learning_distill_apply_skills') {
    const skillApplyResult = applySkillDistillation({
      ...scope,
      projectDir: activeDir,
      dryRun: Boolean(args.dryRun),
      includeGenerate: args.includeGenerate !== false,
      includeEvolve: args.includeEvolve !== false,
      includeMerge: args.includeMerge !== false,
      includeSplit: args.includeSplit !== false,
      includeClassify: args.includeClassify !== false,
      allowWhenDisabled: Boolean(args.allowWhenDisabled),
    })
    return {
      ok: skillApplyResult.ok,
      action,
      skillApplyResult,
      ...(skillApplyResult.blockedReason ? { error: skillApplyResult.blockedReason } : {}),
      learningDistillation: collectLearningDistillationSnapshot(scope),
      ...(skillApplyResult.ok ? { skillHub: collectSkillHubSnapshot({ ...scope, forceRefresh: true }) } : {}),
    }
  }

  if (action === 'learning_distill_capture_prompt') {
    const text = typeof args.text === 'string' ? args.text : ''
    const capture = capturePromptSignal({
      ...scope,
      projectDir: activeDir,
      text,
      title: typeof args.title === 'string' ? args.title : undefined,
      domain: asPromptDomain(args.domain),
      source: typeof args.source === 'string' ? args.source : 'studio',
      outcome: args.outcome === 'pass' || args.outcome === 'fail' ? args.outcome : 'unknown',
      tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
      force: Boolean(args.force),
    })
    return {
      ok: capture.captured,
      action,
      capture,
      ...(capture.reason ? { error: capture.reason } : {}),
      learningDistillation: collectLearningDistillationSnapshot(scope),
    }
  }

  if (action === 'learning_distill_preview_prompts') {
    const promptPlan = planPromptDistillation({
      ...scope,
      projectDir: activeDir,
      forcePreview: args.forcePreview !== false,
    })
    return {
      ok: true,
      action,
      promptPlan,
      learningDistillation: collectLearningDistillationSnapshot(scope),
    }
  }

  if (action === 'learning_distill_apply_prompts') {
    const promptApplyResult = applyPromptDistillation({
      ...scope,
      projectDir: activeDir,
      dryRun: Boolean(args.dryRun),
      selectedIds: Array.isArray(args.selectedIds) ? args.selectedIds.map(String) : undefined,
      pruneDuplicates: Boolean(args.pruneDuplicates),
      allowWhenDisabled: Boolean(args.allowWhenDisabled),
    })
    return {
      ok: promptApplyResult.ok,
      action,
      promptApplyResult,
      ...(promptApplyResult.blockedReason ? { error: promptApplyResult.blockedReason } : {}),
      learningDistillation: collectLearningDistillationSnapshot(scope),
      ...(promptApplyResult.ok ? { knowledge: collectKnowledgeStudioSnapshot({ ...scope }) } : {}),
    }
  }

  return null
}
