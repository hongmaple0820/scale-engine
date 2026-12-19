// SCALE Engine — Learning Distillation Config & Token Budget Hard Gate
// 负责学习沉淀功能开关与额外 Token 消耗开关的持久化（全局 + 项目覆写）及每日预算硬门禁。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type {
  LearningDistillationConfig,
  LearningDistillationConfigPatch,
  PromptDistillationConfig,
  SkillDistillationConfig,
  TokenControlConfig,
  TokenGateDecision,
  TokenUsageDayRecord,
} from '../shared/learningDistillationTypes.js'

export interface LearningConfigScopeOptions {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}

interface TokenUsageLedgerFile {
  version: 1
  days: Record<string, TokenUsageDayRecord>
}

const TOKEN_BOOLEAN_KEYS = new Set<keyof TokenControlConfig>([
  'allowLlmSynthesis',
  'allowLlmSkillMergeSplit',
  'allowLlmPromptOptimization',
  'allowSessionContextInjection',
  'allowBackgroundReflexion',
  'preferLocalZeroCostModel',
])

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

function resolveScaleAbsDir(options: LearningConfigScopeOptions): string {
  const scaleDirName = options.scaleDir?.trim() || '.scale'
  if (isAbsolute(scaleDirName)) return scaleDirName
  if (options.projectDir?.trim()) return join(resolve(options.projectDir), scaleDirName)
  return join(resolveHome(options.homeDir), '.scale')
}

export function globalLearningConfigPath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'learning-distillation.json')
}

export function projectLearningConfigPath(projectDir: string, scaleDir?: string): string {
  const root = scaleDir && isAbsolute(scaleDir) ? scaleDir : join(resolve(projectDir), scaleDir?.trim() || '.scale')
  return join(root, 'learning-distillation.json')
}

export function tokenUsageLedgerPath(options: LearningConfigScopeOptions = {}): string {
  return join(resolveScaleAbsDir(options), 'learning', 'token-usage.json')
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(clampNumber(value, fallback, min, max))
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function todayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10)
}

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmpPath, filePath)
}

function readPartialConfig(filePath: string): LearningDistillationConfigPatch {
  if (!existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as LearningDistillationConfigPatch
  } catch {
    return {}
  }
}

/** 创建默认学习沉淀配置：所有自动沉淀与额外 Token 消耗开关默认关闭，严守零隐性成本。 */
export function createDefaultLearningDistillationConfig(): LearningDistillationConfig {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    skillDistillation: {
      enabled: false,
      autoGenerate: false,
      autoEvolve: false,
      autoOrganize: false,
      requireApproval: true,
      minConfidence: 0.75,
      minObservations: 2,
      similarityMergeThreshold: 0.62,
      maxLinesBeforeSplit: 220,
      outDir: '.scale/distilled-skills',
    },
    promptDistillation: {
      enabled: false,
      autoCapture: false,
      autoDeduplicate: false,
      autoOptimize: false,
      minUses: 2,
      minQualityScore: 70,
      minPassRate: 0.7,
      dedupeSimilarityThreshold: 0.72,
      maxCuratedPrompts: 50,
      targetScope: 'project',
    },
    tokenControls: {
      allowLlmSynthesis: false,
      allowLlmSkillMergeSplit: false,
      allowLlmPromptOptimization: false,
      allowSessionContextInjection: false,
      allowBackgroundReflexion: false,
      preferLocalZeroCostModel: true,
      maxTokensPerRun: 4000,
      dailyTokenBudget: 20000,
      requireConfirmAboveTokens: 2000,
    },
  }
}

function mergeSkillConfig(base: SkillDistillationConfig, patch?: Partial<SkillDistillationConfig>): SkillDistillationConfig {
  if (!patch) return { ...base }
  const outDir = typeof patch.outDir === 'string' && patch.outDir.trim()
    ? patch.outDir.trim().replace(/\\/g, '/')
    : base.outDir
  return {
    enabled: asBool(patch.enabled, base.enabled),
    autoGenerate: asBool(patch.autoGenerate, base.autoGenerate),
    autoEvolve: asBool(patch.autoEvolve, base.autoEvolve),
    autoOrganize: asBool(patch.autoOrganize, base.autoOrganize),
    requireApproval: asBool(patch.requireApproval, base.requireApproval),
    minConfidence: Number(clampNumber(patch.minConfidence, base.minConfidence, 0.3, 0.99).toFixed(2)),
    minObservations: clampInt(patch.minObservations, base.minObservations, 1, 100),
    similarityMergeThreshold: Number(clampNumber(patch.similarityMergeThreshold, base.similarityMergeThreshold, 0.3, 0.98).toFixed(2)),
    maxLinesBeforeSplit: clampInt(patch.maxLinesBeforeSplit, base.maxLinesBeforeSplit, 60, 2000),
    outDir: outDir.includes('..') ? base.outDir : outDir,
  }
}

function mergePromptConfig(base: PromptDistillationConfig, patch?: Partial<PromptDistillationConfig>): PromptDistillationConfig {
  if (!patch) return { ...base }
  return {
    enabled: asBool(patch.enabled, base.enabled),
    autoCapture: asBool(patch.autoCapture, base.autoCapture),
    autoDeduplicate: asBool(patch.autoDeduplicate, base.autoDeduplicate),
    autoOptimize: asBool(patch.autoOptimize, base.autoOptimize),
    minUses: clampInt(patch.minUses, base.minUses, 1, 100),
    minQualityScore: clampInt(patch.minQualityScore, base.minQualityScore, 0, 100),
    minPassRate: Number(clampNumber(patch.minPassRate, base.minPassRate, 0, 1).toFixed(2)),
    dedupeSimilarityThreshold: Number(clampNumber(patch.dedupeSimilarityThreshold, base.dedupeSimilarityThreshold, 0.4, 0.98).toFixed(2)),
    maxCuratedPrompts: clampInt(patch.maxCuratedPrompts, base.maxCuratedPrompts, 1, 500),
    targetScope: patch.targetScope === 'global' || patch.targetScope === 'project' ? patch.targetScope : base.targetScope,
  }
}

function mergeTokenConfig(base: TokenControlConfig, patch?: Partial<TokenControlConfig>): TokenControlConfig {
  if (!patch) return { ...base }
  return {
    allowLlmSynthesis: asBool(patch.allowLlmSynthesis, base.allowLlmSynthesis),
    allowLlmSkillMergeSplit: asBool(patch.allowLlmSkillMergeSplit, base.allowLlmSkillMergeSplit),
    allowLlmPromptOptimization: asBool(patch.allowLlmPromptOptimization, base.allowLlmPromptOptimization),
    allowSessionContextInjection: asBool(patch.allowSessionContextInjection, base.allowSessionContextInjection),
    allowBackgroundReflexion: asBool(patch.allowBackgroundReflexion, base.allowBackgroundReflexion),
    preferLocalZeroCostModel: asBool(patch.preferLocalZeroCostModel, base.preferLocalZeroCostModel),
    maxTokensPerRun: clampInt(patch.maxTokensPerRun, base.maxTokensPerRun, 0, 200_000),
    dailyTokenBudget: clampInt(patch.dailyTokenBudget, base.dailyTokenBudget, 0, 2_000_000),
    requireConfirmAboveTokens: clampInt(patch.requireConfirmAboveTokens, base.requireConfirmAboveTokens, 0, 200_000),
  }
}

function mergeLearningConfig(base: LearningDistillationConfig, patch: LearningDistillationConfigPatch): LearningDistillationConfig {
  return {
    schemaVersion: 1,
    updatedAt: typeof (patch as { updatedAt?: unknown }).updatedAt === 'string'
      ? String((patch as { updatedAt: string }).updatedAt)
      : base.updatedAt,
    skillDistillation: mergeSkillConfig(base.skillDistillation, patch.skillDistillation),
    promptDistillation: mergePromptConfig(base.promptDistillation, patch.promptDistillation),
    tokenControls: mergeTokenConfig(base.tokenControls, patch.tokenControls),
  }
}

/** 读取合并后的学习沉淀配置（默认值 -> 全局配置 -> 项目级覆写）。 */
export function readLearningDistillationConfig(options: LearningConfigScopeOptions = {}): LearningDistillationConfig {
  let current = createDefaultLearningDistillationConfig()
  const globalPatch = readPartialConfig(globalLearningConfigPath(options.homeDir))
  current = mergeLearningConfig(current, globalPatch)
  if (options.projectDir?.trim()) {
    const projectPatch = readPartialConfig(projectLearningConfigPath(options.projectDir, options.scaleDir))
    current = mergeLearningConfig(current, projectPatch)
  }
  return current
}

/** 保存学习沉淀配置（默认写入项目级覆写；无 projectDir 或指定 global 时写入全局）。 */
export function saveLearningDistillationConfig(
  patch: LearningDistillationConfigPatch,
  options: LearningConfigScopeOptions & { scope?: 'global' | 'project' } = {},
): LearningDistillationConfig {
  const scope = options.scope ?? (options.projectDir?.trim() ? 'project' : 'global')
  if (scope === 'project' && !options.projectDir?.trim()) {
    throw new Error('保存项目级学习沉淀配置需要有效的 projectDir')
  }
  const targetPath = scope === 'project'
    ? projectLearningConfigPath(options.projectDir!, options.scaleDir)
    : globalLearningConfigPath(options.homeDir)
  const base = scope === 'project'
    ? readLearningDistillationConfig(options)
    : mergeLearningConfig(createDefaultLearningDistillationConfig(), readPartialConfig(targetPath))
  const next: LearningDistillationConfig = {
    ...mergeLearningConfig(base, patch),
    updatedAt: new Date().toISOString(),
  }
  atomicWriteJson(targetPath, next)
  return readLearningDistillationConfig(options)
}

function readTokenLedger(filePath: string): TokenUsageLedgerFile {
  if (!existsSync(filePath)) return { version: 1, days: {} }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<TokenUsageLedgerFile>
    if (!parsed || typeof parsed.days !== 'object' || !parsed.days) {
      return { version: 1, days: {} }
    }
    return { version: 1, days: parsed.days }
  } catch {
    return { version: 1, days: {} }
  }
}

/** 读取当日 Token 消耗账本记录。 */
export function readDailyTokenUsage(
  options: LearningConfigScopeOptions = {},
  date: string = todayKey(),
): TokenUsageDayRecord {
  const ledger = readTokenLedger(tokenUsageLedgerPath(options))
  const found = ledger.days[date]
  if (!found) return { date, usedTokens: 0, runs: 0, byAction: {} }
  return {
    date,
    usedTokens: Math.max(0, Math.round(Number(found.usedTokens) || 0)),
    runs: Math.max(0, Math.round(Number(found.runs) || 0)),
    byAction: found.byAction && typeof found.byAction === 'object' ? { ...found.byAction } : {},
  }
}

/** 追加当日 Token 消耗记录（只保留最近 30 天，避免文件无限膨胀）。 */
export function recordTokenUsage(
  options: LearningConfigScopeOptions,
  actionKey: string,
  tokens: number,
  date: string = todayKey(),
): TokenUsageDayRecord {
  const delta = Math.max(0, Math.round(tokens))
  const filePath = tokenUsageLedgerPath(options)
  const ledger = readTokenLedger(filePath)
  const current = ledger.days[date] ?? { date, usedTokens: 0, runs: 0, byAction: {} }
  const next: TokenUsageDayRecord = {
    date,
    usedTokens: (Number(current.usedTokens) || 0) + delta,
    runs: (Number(current.runs) || 0) + 1,
    byAction: {
      ...(current.byAction ?? {}),
      [actionKey]: (Number(current.byAction?.[actionKey]) || 0) + delta,
    },
  }
  ledger.days[date] = next
  const keys = Object.keys(ledger.days).sort()
  if (keys.length > 30) {
    for (const stale of keys.slice(0, keys.length - 30)) {
      delete ledger.days[stale]
    }
  }
  atomicWriteJson(filePath, ledger)
  return next
}

/** 重置指定日期（默认今日）的 Token 消耗统计。 */
export function resetDailyTokenUsage(
  options: LearningConfigScopeOptions = {},
  date: string = todayKey(),
): TokenUsageDayRecord {
  const filePath = tokenUsageLedgerPath(options)
  const ledger = readTokenLedger(filePath)
  const empty: TokenUsageDayRecord = { date, usedTokens: 0, runs: 0, byAction: {} }
  ledger.days[date] = empty
  atomicWriteJson(filePath, ledger)
  return empty
}

/** 评估某项可能额外消耗 Token 的动作是否允许调用 LLM。 */
export function evaluateTokenGate(
  config: LearningDistillationConfig,
  actionKey: keyof TokenControlConfig,
  estimatedTokens: number,
  dailyUsed: number,
  options: { confirmed?: boolean } = {},
): TokenGateDecision {
  const tc = config.tokenControls
  const est = Math.max(0, Math.round(estimatedTokens))
  const used = Math.max(0, Math.round(dailyUsed))
  const remaining = Math.max(0, tc.dailyTokenBudget - used)

  const switchOn = TOKEN_BOOLEAN_KEYS.has(actionKey) ? Boolean(tc[actionKey]) : false
  if (!switchOn) {
    return {
      allowed: false,
      mode: 'zero-token-local',
      actionKey,
      reason: `开关 tokenControls.${actionKey} 未开启，保持零 Token 本地确定性执行`,
      estimatedTokens: est,
      dailyUsed: used,
      dailyRemaining: remaining,
    }
  }
  if (tc.maxTokensPerRun === 0 || est > tc.maxTokensPerRun) {
    return {
      allowed: false,
      mode: 'blocked-budget',
      actionKey,
      reason: `预估 Token (${est}) 超过单次上限 maxTokensPerRun (${tc.maxTokensPerRun})`,
      estimatedTokens: est,
      dailyUsed: used,
      dailyRemaining: remaining,
    }
  }
  if (used + est > tc.dailyTokenBudget) {
    return {
      allowed: false,
      mode: 'blocked-budget',
      actionKey,
      reason: `今日累计 Token (${used} + ${est}) 将超过每日预算 dailyTokenBudget (${tc.dailyTokenBudget})`,
      estimatedTokens: est,
      dailyUsed: used,
      dailyRemaining: remaining,
    }
  }
  if (est > tc.requireConfirmAboveTokens && !options.confirmed) {
    return {
      allowed: false,
      mode: 'requires-confirmation',
      actionKey,
      reason: `预估 Token (${est}) 超过确认阈值 requireConfirmAboveTokens (${tc.requireConfirmAboveTokens})，需要显式确认`,
      estimatedTokens: est,
      dailyUsed: used,
      dailyRemaining: remaining,
    }
  }
  return {
    allowed: true,
    mode: 'llm-enabled',
    actionKey,
    reason: '已授权并处于 Token 预算范围内',
    estimatedTokens: est,
    dailyUsed: used,
    dailyRemaining: remaining,
  }
}
