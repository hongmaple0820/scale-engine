import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export type AuditHarness = 'claude-code' | 'codex' | 'scale-ledger'

export interface SessionTokenAuditRoots {
  claudeProjectsDir?: string
  codexSessionsDir?: string
  scaleUsageFile?: string
}

export interface SessionTokenAuditOptions {
  hours?: number
  contextWarnK?: number
  projectDir?: string
  scaleDir?: string
  nowMs?: number
  roots?: SessionTokenAuditRoots
}

export interface HarnessUsageBreakdown {
  harness: AuditHarness
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreateTokens: number
  totalTokens: number
  highContextCalls: number
}

export interface ModelAuditBreakdown {
  model: string
  calls: number
  totalTokens: number
  highContextCalls: number
}

export interface SessionTokenAuditReport {
  generatedAt: string
  lookbackHours: number
  contextWarnK: number
  scannedFiles: number
  totalCalls: number
  totalInputTokens: number
  totalOutputTokens: number
  totalCacheReadTokens: number
  totalCacheCreateTokens: number
  totalTokens: number
  cacheHitRatio: number
  highContextCalls: number
  highContextCallPct: number
  highContextInputSharePct: number
  byHarness: HarnessUsageBreakdown[]
  byModel: ModelAuditBreakdown[]
  recommendations: string[]
}

interface ParsedUsageSample {
  harness: AuditHarness
  model: string
  timestampMs: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreateTokens: number
}

function collectJsonlFiles(rootDir: string, out: string[], depth = 0): void {
  if (!rootDir || !existsSync(rootDir) || depth > 5 || out.length >= 2000) return
  let entries
  try {
    entries = readdirSync(rootDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = join(rootDir, entry.name)
    if (entry.isDirectory()) {
      collectJsonlFiles(full, out, depth + 1)
    } else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
      out.push(full)
    }
  }
}

function toNonNegInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return Math.floor(value)
  if (typeof value === 'string') {
    const n = Number.parseInt(value, 10)
    if (Number.isFinite(n) && n > 0) return n
  }
  return 0
}

function parseTimestampMs(value: unknown, fallbackMs: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallbackMs
}

function parseRecordUsage(
  raw: Record<string, unknown>,
  harness: AuditHarness,
  fileMtimeMs: number,
): ParsedUsageSample | null {
  const tsMs = parseTimestampMs(raw.timestamp ?? raw.createdAt ?? raw.ts, fileMtimeMs)
  if (harness === 'claude-code') {
    const message = (raw.message && typeof raw.message === 'object')
      ? raw.message as Record<string, unknown>
      : raw
    const usage = (message.usage && typeof message.usage === 'object')
      ? message.usage as Record<string, unknown>
      : (raw.usage && typeof raw.usage === 'object' ? raw.usage as Record<string, unknown> : null)
    if (!usage) return null
    const inputTokens = toNonNegInt(usage.input_tokens)
    const outputTokens = toNonNegInt(usage.output_tokens)
    const cacheReadTokens = toNonNegInt(usage.cache_read_input_tokens)
    const cacheCreateTokens = toNonNegInt(usage.cache_creation_input_tokens)
    if (inputTokens + outputTokens + cacheReadTokens + cacheCreateTokens === 0) return null
    const model = typeof message.model === 'string' && message.model ? message.model : 'claude-unknown'
    return { harness, model, timestampMs: tsMs, inputTokens, outputTokens, cacheReadTokens, cacheCreateTokens }
  }

  if (harness === 'codex') {
    const payload = (raw.payload && typeof raw.payload === 'object')
      ? raw.payload as Record<string, unknown>
      : raw
    const info = (payload.info && typeof payload.info === 'object')
      ? payload.info as Record<string, unknown>
      : payload
    const usage = (info.last_token_usage && typeof info.last_token_usage === 'object')
      ? info.last_token_usage as Record<string, unknown>
      : (info.usage && typeof info.usage === 'object'
        ? info.usage as Record<string, unknown>
        : (raw.usage && typeof raw.usage === 'object' ? raw.usage as Record<string, unknown> : null))
    if (!usage) return null
    const inputTokens = toNonNegInt(usage.input_tokens ?? usage.prompt_tokens)
    const outputTokens = toNonNegInt(usage.output_tokens ?? usage.completion_tokens)
    const cacheReadTokens = toNonNegInt(usage.cached_input_tokens ?? usage.cache_read_input_tokens)
    const cacheCreateTokens = toNonNegInt(usage.cache_creation_input_tokens)
    if (inputTokens + outputTokens + cacheReadTokens + cacheCreateTokens === 0) return null
    const model = typeof info.model === 'string'
      ? info.model
      : (typeof raw.model === 'string' ? raw.model : 'codex-unknown')
    return { harness, model, timestampMs: tsMs, inputTokens, outputTokens, cacheReadTokens, cacheCreateTokens }
  }

  // scale-ledger
  const inputTokens = toNonNegInt(raw.inputTokens)
  const outputTokens = toNonNegInt(raw.outputTokens)
  const cacheReadTokens = toNonNegInt(raw.cacheReadInputTokens ?? raw.cachedTokens)
  const cacheCreateTokens = toNonNegInt(raw.cacheCreationInputTokens)
  if (inputTokens + outputTokens + cacheReadTokens + cacheCreateTokens === 0) return null
  const model = typeof raw.model === 'string' && raw.model
    ? raw.model
    : (typeof raw.provider === 'string' && raw.provider ? raw.provider : 'scale-unknown')
  return { harness, model, timestampMs: tsMs, inputTokens, outputTokens, cacheReadTokens, cacheCreateTokens }
}

function scanJsonlFile(
  filePath: string,
  harness: AuditHarness,
  cutoffMs: number,
  out: ParsedUsageSample[],
): boolean {
  let st
  try {
    st = statSync(filePath)
  } catch {
    return false
  }
  if (st.mtimeMs < cutoffMs) return false

  let rawText = ''
  try {
    rawText = readFileSync(filePath, 'utf-8')
  } catch {
    return false
  }

  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue
    const sample = parseRecordUsage(parsed as Record<string, unknown>, harness, st.mtimeMs)
    if (!sample) continue
    if (sample.timestampMs >= cutoffMs) {
      out.push(sample)
    }
  }
  return true
}

export function auditSessionTokens(options: SessionTokenAuditOptions = {}): SessionTokenAuditReport {
  const hours = Math.max(1, options.hours ?? 48)
  const contextWarnK = Math.max(10, options.contextWarnK ?? 200)
  const nowMs = options.nowMs ?? Date.now()
  const cutoffMs = nowMs - hours * 3_600_000
  const contextThreshold = contextWarnK * 1000

  const home = homedir()
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleRoot = options.scaleDir
    ? resolve(projectDir, options.scaleDir)
    : join(projectDir, process.env.SCALE_DIR ?? '.scale')

  const claudeDir = options.roots?.claudeProjectsDir ?? join(home, '.claude', 'projects')
  const codexDir = options.roots?.codexSessionsDir ?? join(home, '.codex', 'sessions')
  const scaleLedgerFile = options.roots?.scaleUsageFile ?? join(scaleRoot, 'model-usage', 'usage.jsonl')

  const targets: Array<{ file: string; harness: AuditHarness }> = []
  const claudeFiles: string[] = []
  const codexFiles: string[] = []
  collectJsonlFiles(claudeDir, claudeFiles)
  collectJsonlFiles(codexDir, codexFiles)

  for (const file of claudeFiles) targets.push({ file, harness: 'claude-code' })
  for (const file of codexFiles) targets.push({ file, harness: 'codex' })
  if (scaleLedgerFile && existsSync(scaleLedgerFile)) {
    targets.push({ file: scaleLedgerFile, harness: 'scale-ledger' })
  }

  const samples: ParsedUsageSample[] = []
  let scannedFiles = 0
  for (const target of targets) {
    if (scanJsonlFile(target.file, target.harness, cutoffMs, samples)) {
      scannedFiles += 1
    }
  }

  const harnessMap = new Map<AuditHarness, HarnessUsageBreakdown>()
  const modelMap = new Map<string, ModelAuditBreakdown>()

  let totalInputTokens = 0
  let totalOutputTokens = 0
  let totalCacheReadTokens = 0
  let totalCacheCreateTokens = 0
  let highContextCalls = 0
  let highContextInputTokens = 0

  for (const s of samples) {
    const callTotal = s.inputTokens + s.outputTokens + s.cacheReadTokens + s.cacheCreateTokens
    const effectiveContext = s.inputTokens + s.cacheReadTokens + s.cacheCreateTokens
    const isHighContext = effectiveContext >= contextThreshold

    totalInputTokens += s.inputTokens
    totalOutputTokens += s.outputTokens
    totalCacheReadTokens += s.cacheReadTokens
    totalCacheCreateTokens += s.cacheCreateTokens
    if (isHighContext) {
      highContextCalls += 1
      highContextInputTokens += s.inputTokens + s.cacheReadTokens + s.cacheCreateTokens
    }

    const h = harnessMap.get(s.harness) ?? {
      harness: s.harness,
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreateTokens: 0,
      totalTokens: 0,
      highContextCalls: 0,
    }
    h.calls += 1
    h.inputTokens += s.inputTokens
    h.outputTokens += s.outputTokens
    h.cacheReadTokens += s.cacheReadTokens
    h.cacheCreateTokens += s.cacheCreateTokens
    h.totalTokens += callTotal
    if (isHighContext) h.highContextCalls += 1
    harnessMap.set(s.harness, h)

    const m = modelMap.get(s.model) ?? {
      model: s.model,
      calls: 0,
      totalTokens: 0,
      highContextCalls: 0,
    }
    m.calls += 1
    m.totalTokens += callTotal
    if (isHighContext) m.highContextCalls += 1
    modelMap.set(s.model, m)
  }

  const totalTokens = totalInputTokens + totalOutputTokens + totalCacheReadTokens + totalCacheCreateTokens
  const totalInputSide = totalInputTokens + totalCacheReadTokens + totalCacheCreateTokens
  const cacheHitRatio = totalInputSide > 0
    ? Number((totalCacheReadTokens / totalInputSide).toFixed(3))
    : 0
  const highContextCallPct = samples.length > 0
    ? Number(((highContextCalls / samples.length) * 100).toFixed(1))
    : 0
  const highContextInputSharePct = totalInputSide > 0
    ? Number(((highContextInputTokens / totalInputSide) * 100).toFixed(1))
    : 0

  const recommendations: string[] = []
  if (highContextCallPct >= 20) {
    recommendations.push(
      `${highContextCallPct}% of calls ran >= ${contextWarnK}k context (eating ${highContextInputSharePct}% of input/cache tokens). Checkpoint state and start a fresh chat or run \`scale review-delta\` on R2+ reviews.`,
    )
  }
  if (samples.length > 0 && cacheHitRatio < 0.35 && totalInputSide > 50_000) {
    recommendations.push(
      `Prompt cache hit ratio is ${(cacheHitRatio * 100).toFixed(1)}%. Keep AGENTS.md / system prefixes stable and avoid mid-session model switching.`,
    )
  }
  if (samples.length === 0) {
    recommendations.push(
      `No session usage records found in the last ${hours}h. Local Claude/Codex logs or \`scale token record\` will populate this audit automatically.`,
    )
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    lookbackHours: hours,
    contextWarnK,
    scannedFiles,
    totalCalls: samples.length,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadTokens,
    totalCacheCreateTokens,
    totalTokens,
    cacheHitRatio,
    highContextCalls,
    highContextCallPct,
    highContextInputSharePct,
    byHarness: [...harnessMap.values()].sort((a, b) => b.totalTokens - a.totalTokens),
    byModel: [...modelMap.values()].sort((a, b) => b.totalTokens - a.totalTokens),
    recommendations,
  }
}

export function renderSessionTokenAudit(report: SessionTokenAuditReport): string {
  const lines: string[] = []
  lines.push(`SCALE Token Audit (last ${report.lookbackHours}h, warn >= ${report.contextWarnK}k context)`)
  lines.push(`  Files scanned: ${report.scannedFiles} | Calls: ${report.totalCalls} | Total tokens: ${report.totalTokens}`)
  lines.push(`  Breakdown:     input=${report.totalInputTokens}, output=${report.totalOutputTokens}, cache_read=${report.totalCacheReadTokens}, cache_create=${report.totalCacheCreateTokens}`)
  lines.push(`  Cache ratio:   ${(report.cacheHitRatio * 100).toFixed(1)}% | High-context calls: ${report.highContextCalls} (${report.highContextCallPct}%)`)

  if (report.byHarness.length > 0) {
    lines.push('  By harness:')
    for (const h of report.byHarness) {
      lines.push(`    - ${h.harness}: ${h.calls} calls, ${h.totalTokens} tokens, highCtx=${h.highContextCalls}`)
    }
  }
  if (report.byModel.length > 0) {
    lines.push('  By model:')
    for (const m of report.byModel.slice(0, 8)) {
      lines.push(`    - ${m.model}: ${m.calls} calls, ${m.totalTokens} tokens`)
    }
  }
  if (report.recommendations.length > 0) {
    lines.push('  Recommendations:')
    for (const rec of report.recommendations) {
      lines.push(`    * ${rec}`)
    }
  }
  return lines.join('\n')
}
