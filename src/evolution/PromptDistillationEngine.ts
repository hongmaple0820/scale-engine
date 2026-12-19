// SCALE Engine — Prompt Distillation, Deduplication & Optimization Engine
// 从使用信号、自定义提示词与遥测中筛选「不重复 · 优质 · 高频」提示词，默认 0-Token 本地确定性优化。

import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { sanitizeLocalPaths } from '../cortex/SkillPromoter.js'
import {
  buildUnifiedPromptLibrary,
  deleteCustomPrompt,
  listCustomPrompts,
  saveCustomPrompt,
  type CustomPromptEntry,
} from '../prompts/CustomPromptStore.js'
import { extractPromptVariables, type PromptDomain } from '../prompts/PhasePromptRegistry.js'
import { optimizeCodingPrompt } from '../prompts/PromptOptimizer.js'
import { readPromptTelemetryMap, type PromptTelemetrySummary } from '../prompts/PromptTelemetryStore.js'
import type {
  CapturedPromptSignal,
  CuratedPromptCandidate,
  PromptDistillationApplyResult,
  PromptDistillationPlan,
  PromptDuplicateCluster,
} from '../shared/learningDistillationTypes.js'
import {
  evaluateTokenGate,
  readDailyTokenUsage,
  readLearningDistillationConfig,
} from './LearningDistillationConfig.js'
import { computeTextSimilarity } from './SkillDistillationEngine.js'

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{16,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"]?[A-Za-z0-9_./+=-]{12,}['"]?/gi,
]

interface AggregatedPromptItem {
  id: string
  title: string
  text: string
  domain: PromptDomain
  tags: string[]
  uses: number
  verifiedPasses: number
  verifiedFails: number
  lastUsedAt: string
  sourceIds: string[]
  customIds: string[]
  qualityScore: number
  optimizedTemplate: string
  improvements: string[]
  variables: string[]
}

export interface CapturePromptSignalInput {
  text: string
  title?: string
  domain?: PromptDomain
  source?: string
  outcome?: 'pass' | 'fail' | 'unknown'
  tags?: string[]
  projectDir: string
  scaleDir?: string
  homeDir?: string
  force?: boolean
}

export interface PlanPromptDistillationOptions {
  homeDir?: string
  projectDir: string
  scaleDir?: string
  forcePreview?: boolean
}

export interface ApplyPromptDistillationOptions extends PlanPromptDistillationOptions {
  plan?: PromptDistillationPlan
  dryRun?: boolean
  selectedIds?: string[]
  pruneDuplicates?: boolean
  allowWhenDisabled?: boolean
}

function resolveScaleAbs(projectDir: string, scaleDir?: string): string {
  const dir = scaleDir?.trim() || '.scale'
  return isAbsolute(dir) ? dir : join(resolve(projectDir), dir)
}

function capturedSignalsPath(scaleAbs: string): string {
  return join(scaleAbs, 'prompts', 'captured-signals.jsonl')
}

function distillationReportPath(scaleAbs: string): string {
  return join(scaleAbs, 'prompts', 'distillation-report.json')
}

/** 脱敏提示词中的本机绝对路径与疑似凭据密钥，防止敏感信息沉淀入库。 */
export function sanitizePromptText(raw: string): string {
  let out = sanitizeLocalPaths(String(raw ?? ''))
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '<redacted>')
  }
  return out.trim()
}

function computePromptFingerprint(text: string): string {
  const normalized = sanitizePromptText(text)
    .toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, '{{var}}')
    .replace(/\s+/g, ' ')
    .trim()
  return createHash('sha256').update(normalized).digest('hex').slice(0, 12)
}

function deriveTitle(text: string, explicit?: string): string {
  if (explicit?.trim()) return sanitizePromptText(explicit).slice(0, 60)
  const firstLine = sanitizePromptText(text)
    .split(/\r?\n/)
    .map(l => l.replace(/^#+\s*/, '').trim())
    .find(Boolean) ?? 'Curated Prompt'
  return firstLine.length > 48 ? `${firstLine.slice(0, 45)}...` : firstLine
}

function readCapturedSignals(scaleAbs: string): CapturedPromptSignal[] {
  const path = capturedSignalsPath(scaleAbs)
  if (!existsSync(path)) return []
  try {
    const lines = readFileSync(path, 'utf-8').split(/\r?\n/).filter(Boolean)
    const items: CapturedPromptSignal[] = []
    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Partial<CapturedPromptSignal>
        if (parsed && typeof parsed.text === 'string' && parsed.text.trim()) {
          items.push({
            id: typeof parsed.id === 'string' ? parsed.id : randomUUID(),
            fingerprint: typeof parsed.fingerprint === 'string' ? parsed.fingerprint : computePromptFingerprint(parsed.text),
            ts: typeof parsed.ts === 'string' ? parsed.ts : new Date().toISOString(),
            title: typeof parsed.title === 'string' ? parsed.title : deriveTitle(parsed.text),
            text: parsed.text,
            domain: parsed.domain === 'specialist' || parsed.domain === 'content' || parsed.domain === 'pstack' ? parsed.domain : 'engineering',
            source: typeof parsed.source === 'string' ? parsed.source : 'manual',
            outcome: parsed.outcome === 'pass' || parsed.outcome === 'fail' ? parsed.outcome : 'unknown',
            tags: Array.isArray(parsed.tags) ? parsed.tags.map(String).filter(Boolean) : [],
          })
        }
      } catch {
        // 跳过损坏行，不阻断沉淀流程
      }
    }
    return items
  } catch {
    return []
  }
}

/** 统计已采集的提示词信号条数。 */
export function countCapturedPromptSignals(projectDir: string, scaleDir?: string): number {
  return readCapturedSignals(resolveScaleAbs(projectDir, scaleDir)).length
}

/** 采集一条提示词使用信号（默认受 enabled + autoCapture 门禁控制）。 */
export function capturePromptSignal(input: CapturePromptSignalInput): {
  captured: boolean
  reason?: string
  signal?: CapturedPromptSignal
} {
  const projectDir = resolve(input.projectDir)
  const scaleAbs = resolveScaleAbs(projectDir, input.scaleDir)
  const config = readLearningDistillationConfig({ homeDir: input.homeDir, projectDir, scaleDir: input.scaleDir })

  if (!input.force && (!config.promptDistillation.enabled || !config.promptDistillation.autoCapture)) {
    return { captured: false, reason: 'promptDistillation.enabled or autoCapture is false' }
  }

  const sanitized = sanitizePromptText(input.text)
  if (sanitized.length < 4) {
    return { captured: false, reason: 'Prompt text is too short to capture' }
  }

  const signal: CapturedPromptSignal = {
    id: `sig-${randomUUID().slice(0, 8)}`,
    fingerprint: computePromptFingerprint(sanitized),
    ts: new Date().toISOString(),
    title: deriveTitle(sanitized, input.title),
    text: sanitized,
    domain: input.domain ?? 'engineering',
    source: input.source ?? 'studio',
    outcome: input.outcome ?? 'unknown',
    tags: Array.from(new Set((input.tags ?? []).map(t => t.trim()).filter(Boolean))),
  }

  const filePath = capturedSignalsPath(scaleAbs)
  mkdirSync(join(scaleAbs, 'prompts'), { recursive: true })
  appendFileSync(filePath, `${JSON.stringify(signal)}\n`, 'utf-8')
  return { captured: true, signal }
}

function buildFrequencyScore(uses: number, lastUsedAt: string): number {
  const ageDays = Math.max(0, (Date.now() - Date.parse(lastUsedAt)) / 86_400_000)
  const decay = Number.isFinite(ageDays) ? Math.exp((-Math.LN2 * ageDays) / 30) : 1
  const raw = Math.log2(uses + 1) * 32 * (0.55 + 0.45 * decay)
  return Math.round(Math.min(100, Math.max(0, raw)))
}

function evaluatePromptItem(
  raw: {
    id: string
    title: string
    text: string
    domain: PromptDomain
    tags: string[]
    uses: number
    verifiedPasses: number
    verifiedFails: number
    lastUsedAt: string
    sourceIds: string[]
    customIds: string[]
  },
  projectDir: string,
  autoOptimize: boolean,
): AggregatedPromptItem {
  const opt = optimizeCodingPrompt({ rawPrompt: raw.text, title: raw.title, mode: 'compact', cwd: projectDir })
  const optimizedTemplate = autoOptimize ? opt.optimizedPrompt : sanitizePromptText(raw.text)
  const variables = extractPromptVariables(optimizedTemplate)
  return {
    ...raw,
    qualityScore: opt.quality.score,
    optimizedTemplate,
    improvements: opt.quality.improvements.slice(0, 4),
    variables,
  }
}

function aggregateInputs(
  signals: CapturedPromptSignal[],
  customPrompts: CustomPromptEntry[],
  telemetryMap: Record<string, PromptTelemetrySummary>,
  projectDir: string,
  autoOptimize: boolean,
): AggregatedPromptItem[] {
  const buckets = new Map<string, {
    id: string
    title: string
    text: string
    domain: PromptDomain
    tags: Set<string>
    uses: number
    verifiedPasses: number
    verifiedFails: number
    lastUsedAt: string
    sourceIds: string[]
    customIds: string[]
  }>()

  for (const sig of signals) {
    const existing = buckets.get(sig.fingerprint)
    if (existing) {
      existing.uses += 1
      if (sig.outcome === 'pass') existing.verifiedPasses += 1
      if (sig.outcome === 'fail') existing.verifiedFails += 1
      if (sig.ts > existing.lastUsedAt) existing.lastUsedAt = sig.ts
      existing.sourceIds.push(sig.id)
      for (const t of sig.tags) existing.tags.add(t)
    } else {
      buckets.set(sig.fingerprint, {
        id: `distilled-${sig.fingerprint.slice(0, 8)}`,
        title: sig.title,
        text: sig.text,
        domain: sig.domain,
        tags: new Set(sig.tags),
        uses: 1,
        verifiedPasses: sig.outcome === 'pass' ? 1 : 0,
        verifiedFails: sig.outcome === 'fail' ? 1 : 0,
        lastUsedAt: sig.ts,
        sourceIds: [sig.id],
        customIds: [],
      })
    }
  }

  for (const cp of customPrompts) {
    const fp = computePromptFingerprint(cp.template)
    const tm = telemetryMap[cp.id]
    const uses = tm?.uses ?? 1
    const existing = buckets.get(fp)
    if (existing) {
      existing.uses += uses
      existing.verifiedPasses += tm?.verifiedPasses ?? 0
      existing.verifiedFails += tm?.verifiedFails ?? 0
      if ((tm?.lastUsedAt ?? cp.updatedAt) > existing.lastUsedAt) {
        existing.lastUsedAt = tm?.lastUsedAt ?? cp.updatedAt
      }
      existing.sourceIds.push(cp.id)
      existing.customIds.push(cp.id)
      for (const t of cp.tags) existing.tags.add(t)
    } else {
      buckets.set(fp, {
        id: `distilled-${fp.slice(0, 8)}`,
        title: cp.title,
        text: sanitizePromptText(cp.template),
        domain: cp.domain,
        tags: new Set(cp.tags),
        uses,
        verifiedPasses: tm?.verifiedPasses ?? 0,
        verifiedFails: tm?.verifiedFails ?? 0,
        lastUsedAt: tm?.lastUsedAt ?? cp.updatedAt,
        sourceIds: [cp.id],
        customIds: [cp.id],
      })
    }
  }

  return Array.from(buckets.values()).map(b => evaluatePromptItem({
    ...b,
    tags: Array.from(b.tags).slice(0, 8),
  }, projectDir, autoOptimize))
}

function clusterSimilarItems(items: AggregatedPromptItem[], threshold: number): {
  clusters: Array<{ lead: AggregatedPromptItem; members: AggregatedPromptItem[]; similarity: number }>
  duplicateClusters: PromptDuplicateCluster[]
} {
  const clusters: Array<{ lead: AggregatedPromptItem; members: AggregatedPromptItem[]; similarity: number }> = []
  for (const item of items) {
    let bestIdx = -1
    let bestSim = 0
    for (let i = 0; i < clusters.length; i += 1) {
      const sim = computeTextSimilarity(item.text, clusters[i]!.lead.text)
      if (sim >= threshold && sim > bestSim) {
        bestSim = sim
        bestIdx = i
      }
    }
    if (bestIdx >= 0) {
      const target = clusters[bestIdx]!
      target.members.push(item)
      target.similarity = Math.max(target.similarity, bestSim)
      if (item.qualityScore > target.lead.qualityScore || (item.qualityScore === target.lead.qualityScore && item.uses > target.lead.uses)) {
        target.lead = item
      }
    } else {
      clusters.push({ lead: item, members: [item], similarity: 1 })
    }
  }

  const duplicateClusters: PromptDuplicateCluster[] = clusters
    .filter(c => c.members.length > 1)
    .map(c => ({
      clusterId: c.lead.id,
      canonicalTitle: c.lead.title,
      memberCount: c.members.length,
      totalUses: c.members.reduce((acc, m) => acc + m.uses, 0),
      memberIds: c.members.flatMap(m => m.sourceIds),
      similarity: Number(c.similarity.toFixed(2)),
    }))

  return { clusters, duplicateClusters }
}

/** 预演优质高频提示词去重、筛选与 0-Token 结构化优化方案。 */
export function planPromptDistillation(options: PlanPromptDistillationOptions): PromptDistillationPlan {
  const projectDir = resolve(options.projectDir)
  const scaleAbs = resolveScaleAbs(projectDir, options.scaleDir)
  const config = readLearningDistillationConfig({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const dailyUsage = readDailyTokenUsage({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const tokenGate = evaluateTokenGate(config, 'allowLlmPromptOptimization', 0, dailyUsage.usedTokens)

  if (!config.promptDistillation.enabled && !options.forcePreview) {
    return {
      generatedAt: new Date().toISOString(),
      enabled: false,
      skippedReason: 'promptDistillation.enabled is false',
      tokenGate,
      scannedSignalsCount: 0,
      scannedCustomCount: 0,
      skippedBuiltinDuplicates: 0,
      duplicateClusters: [],
      candidates: [],
      redundantCustomIds: [],
      filteredOutCount: 0,
    }
  }

  const pc = config.promptDistillation
  const signals = readCapturedSignals(scaleAbs)
  const customPrompts = listCustomPrompts({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const telemetryMap = readPromptTelemetryMap({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const builtinItems = buildUnifiedPromptLibrary({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir }).items.filter(i => i.source === 'builtin')

  const aggregated = aggregateInputs(signals, customPrompts, telemetryMap, projectDir, pc.autoOptimize)
  const threshold = pc.autoDeduplicate ? pc.dedupeSimilarityThreshold : 0.96
  const { clusters, duplicateClusters } = clusterSimilarItems(aggregated, threshold)

  let skippedBuiltinDuplicates = 0
  let filteredOutCount = 0
  const redundantCustomIds: string[] = []
  const candidates: CuratedPromptCandidate[] = []

  for (const cluster of clusters) {
    const uses = cluster.members.reduce((acc, m) => acc + m.uses, 0)
    const verifiedPasses = cluster.members.reduce((acc, m) => acc + m.verifiedPasses, 0)
    const verifiedFails = cluster.members.reduce((acc, m) => acc + m.verifiedFails, 0)
    const totalVerified = verifiedPasses + verifiedFails
    const passRate = totalVerified > 0 ? Math.round((verifiedPasses / totalVerified) * 100) : null
    const latestTs = cluster.members.reduce((best, m) => (m.lastUsedAt > best ? m.lastUsedAt : best), cluster.lead.lastUsedAt)
    const tags = Array.from(new Set(cluster.members.flatMap(m => m.tags))).slice(0, 8)
    const builtinMatch = builtinItems.find(bi => computeTextSimilarity(cluster.lead.text, bi.template) >= 0.85)

    for (const member of cluster.members) {
      if (member.id === cluster.lead.id) continue
      for (const cid of member.customIds) {
        if (!cid.startsWith('distilled-')) redundantCustomIds.push(cid)
      }
    }

    if (builtinMatch) {
      skippedBuiltinDuplicates += 1
      continue
    }

    const meetsUses = uses >= pc.minUses
    const meetsQuality = cluster.lead.qualityScore >= pc.minQualityScore
    const meetsPassRate = passRate === null || passRate >= pc.minPassRate * 100
    if (!meetsUses || !meetsQuality || !meetsPassRate) {
      filteredOutCount += 1
      continue
    }

    const frequencyScore = buildFrequencyScore(uses, latestTs)
    const reliabilityScore = passRate ?? 75
    const compositeScore = Math.round(cluster.lead.qualityScore * 0.45 + frequencyScore * 0.30 + reliabilityScore * 0.25)

    candidates.push({
      id: cluster.lead.id,
      title: cluster.lead.title,
      description: `高频沉淀（${uses} 次，质量 ${cluster.lead.qualityScore}${passRate !== null ? `，通过率 ${passRate}%` : ''}）`,
      domain: cluster.lead.domain,
      template: cluster.lead.optimizedTemplate,
      variables: cluster.lead.variables,
      tags: Array.from(new Set([...tags, 'distilled', 'high-frequency'])).slice(0, 8),
      uses,
      verifiedPasses,
      verifiedFails,
      passRate,
      qualityScore: cluster.lead.qualityScore,
      frequencyScore,
      reliabilityScore,
      compositeScore,
      lastUsedAt: latestTs,
      sourceIds: cluster.members.flatMap(m => m.sourceIds),
      duplicateOfCount: Math.max(0, cluster.members.length - 1),
      improvements: cluster.lead.improvements,
    })
  }

  candidates.sort((a, b) => b.compositeScore - a.compositeScore || b.uses - a.uses)

  return {
    generatedAt: new Date().toISOString(),
    enabled: config.promptDistillation.enabled,
    tokenGate,
    scannedSignalsCount: signals.length,
    scannedCustomCount: customPrompts.length,
    skippedBuiltinDuplicates,
    duplicateClusters,
    candidates: candidates.slice(0, pc.maxCuratedPrompts),
    redundantCustomIds: Array.from(new Set(redundantCustomIds)),
    filteredOutCount,
  }
}

/** 将精选不重复优质高频提示词幂等写入 CustomPromptStore。 */
export function applyPromptDistillation(options: ApplyPromptDistillationOptions): PromptDistillationApplyResult {
  const projectDir = resolve(options.projectDir)
  const scaleAbs = resolveScaleAbs(projectDir, options.scaleDir)
  const config = readLearningDistillationConfig({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const targetScope = config.promptDistillation.targetScope

  if (!config.promptDistillation.enabled && !options.allowWhenDisabled) {
    return {
      ok: false,
      dryRun: Boolean(options.dryRun),
      blockedReason: 'promptDistillation.enabled is false; enable it before applying changes.',
      savedIds: [],
      prunedDuplicateIds: [],
      targetScope,
      tokensUsed: 0,
    }
  }

  const plan = options.plan ?? planPromptDistillation({ ...options, forcePreview: true })
  const selectedSet = options.selectedIds?.length ? new Set(options.selectedIds) : null
  const toSave = selectedSet ? plan.candidates.filter(c => selectedSet.has(c.id)) : plan.candidates
  const dryRun = Boolean(options.dryRun)
  const savedIds: string[] = []
  const prunedDuplicateIds: string[] = []

  if (!dryRun) {
    for (const item of toSave) {
      const saved = saveCustomPrompt({
        id: item.id,
        title: item.title,
        description: item.description,
        domain: item.domain,
        scope: targetScope,
        template: item.template,
        tags: item.tags,
        homeDir: options.homeDir,
        projectDir,
        scaleDir: options.scaleDir,
      })
      savedIds.push(saved.id)
    }
    if (options.pruneDuplicates && plan.redundantCustomIds.length > 0) {
      for (const dupId of plan.redundantCustomIds) {
        if (deleteCustomPrompt({ id: dupId, scope: 'project', homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })) {
          prunedDuplicateIds.push(dupId)
        }
      }
    }
    const reportFile = distillationReportPath(scaleAbs)
    mkdirSync(join(scaleAbs, 'prompts'), { recursive: true })
    writeFileSync(reportFile, `${JSON.stringify({
      generatedAt: new Date().toISOString(),
      targetScope,
      savedIds,
      prunedDuplicateIds,
      duplicateClusters: plan.duplicateClusters.length,
      skippedBuiltinDuplicates: plan.skippedBuiltinDuplicates,
      filteredOutCount: plan.filteredOutCount,
    }, null, 2)}\n`, 'utf-8')
    return { ok: true, dryRun, savedIds, prunedDuplicateIds, reportPath: reportFile, targetScope, tokensUsed: 0 }
  }

  return {
    ok: true,
    dryRun,
    savedIds: toSave.map(i => i.id),
    prunedDuplicateIds: options.pruneDuplicates ? plan.redundantCustomIds : [],
    targetScope,
    tokensUsed: 0,
  }
}

/** 读取最近一次提示词沉淀摘要（供 Studio 快照快速读取）。 */
export function readPromptDistillationSummary(projectDir: string, scaleDir?: string): {
  generatedAt?: string
  candidates: number
  duplicateClusters: number
  skippedBuiltinDuplicates: number
} | undefined {
  const reportFile = distillationReportPath(resolveScaleAbs(projectDir, scaleDir))
  if (!existsSync(reportFile)) return undefined
  try {
    const parsed = JSON.parse(readFileSync(reportFile, 'utf-8')) as {
      generatedAt?: string
      savedIds?: unknown[]
      duplicateClusters?: number
      skippedBuiltinDuplicates?: number
    }
    return {
      generatedAt: parsed.generatedAt,
      candidates: Array.isArray(parsed.savedIds) ? parsed.savedIds.length : 0,
      duplicateClusters: Number(parsed.duplicateClusters) || 0,
      skippedBuiltinDuplicates: Number(parsed.skippedBuiltinDuplicates) || 0,
    }
  } catch {
    return undefined
  }
}
