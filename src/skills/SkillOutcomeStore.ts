// SCALE Engine — Skill Outcome Feedback Store
// Records empirical skill/workflow execution outcomes in <scaleDir>/skill-outcomes.jsonl
// and computes Bayesian-smoothed win-rate boosts & pairwise synergy metrics.

import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  SkillOutcomeRecord,
  SkillOutcomeStats,
  SkillSynergyStats,
} from '../shared/skillHubTypes.js'

export interface RecordSkillOutcomeInput {
  taskId?: string
  compositionId?: string
  domain: string
  skillIds: string[]
  success: boolean
  gatePassed: boolean
  durationMs?: number
  tokenCost?: number
  notes?: string
  timestamp?: string
}

export function skillOutcomesFilePath(scaleDir: string): string {
  return join(scaleDir, 'skill-outcomes.jsonl')
}

export function recordSkillOutcome(scaleDir: string, input: RecordSkillOutcomeInput): SkillOutcomeRecord {
  const uniqueSkills = Array.from(new Set(input.skillIds.map(s => s.trim()).filter(Boolean)))
  const record: SkillOutcomeRecord = {
    id: `out-${randomUUID().slice(0, 8)}`,
    timestamp: input.timestamp ?? new Date().toISOString(),
    taskId: input.taskId,
    compositionId: input.compositionId,
    domain: input.domain.trim() || 'general',
    skillIds: uniqueSkills,
    success: Boolean(input.success),
    gatePassed: Boolean(input.gatePassed),
    durationMs: typeof input.durationMs === 'number' && Number.isFinite(input.durationMs) ? Math.max(0, input.durationMs) : undefined,
    tokenCost: typeof input.tokenCost === 'number' && Number.isFinite(input.tokenCost) ? Math.max(0, input.tokenCost) : undefined,
    notes: input.notes?.trim() || undefined,
  }
  const filePath = skillOutcomesFilePath(scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  appendFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf-8')
  return record
}

export function readSkillOutcomes(
  scaleDir: string,
  options: { domain?: string; sinceDays?: number } = {},
): SkillOutcomeRecord[] {
  const filePath = skillOutcomesFilePath(scaleDir)
  if (!existsSync(filePath)) return []
  const cutoff = options.sinceDays && options.sinceDays > 0
    ? Date.now() - options.sinceDays * 86_400_000
    : 0
  const domainFilter = options.domain?.trim().toLowerCase()

  const records: SkillOutcomeRecord[] = []
  const raw = readFileSync(filePath, 'utf-8')
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed) as Partial<SkillOutcomeRecord>
      if (!parsed || !Array.isArray(parsed.skillIds) || typeof parsed.success !== 'boolean') continue
      if (cutoff > 0 && parsed.timestamp) {
        const ts = Date.parse(parsed.timestamp)
        if (!Number.isNaN(ts) && ts < cutoff) continue
      }
      if (domainFilter && (parsed.domain ?? '').toLowerCase() !== domainFilter) continue
      records.push({
        id: String(parsed.id ?? ''),
        timestamp: String(parsed.timestamp ?? ''),
        taskId: parsed.taskId,
        compositionId: parsed.compositionId,
        domain: String(parsed.domain ?? 'general'),
        skillIds: parsed.skillIds.map(String),
        success: parsed.success,
        gatePassed: Boolean(parsed.gatePassed),
        durationMs: parsed.durationMs,
        tokenCost: parsed.tokenCost,
        notes: parsed.notes,
      })
    } catch {
      // ignore malformed JSONL line
    }
  }
  return records
}

function mapBayesianToBoost(bayesianScore: number, runs: number): number {
  if (runs <= 0) return 0
  // Centered around neutral prior 0.5 -> maps [0, 1] into [-0.15, +0.25]
  const delta = bayesianScore - 0.5
  const raw = delta >= 0 ? delta * 0.5 : delta * 0.3
  return Number(Math.max(-0.15, Math.min(0.25, raw)).toFixed(4))
}

export function computeSkillOutcomeStats(
  scaleDir: string,
  options: { domain?: string; sinceDays?: number } = {},
): { skills: SkillOutcomeStats[]; bySkillId: Map<string, SkillOutcomeStats>; synergies: SkillSynergyStats[]; totalRecords: number } {
  const records = readSkillOutcomes(scaleDir, options)
  const skillBuckets = new Map<string, { runs: number; successes: number; gatePasses: number }>()
  const pairBuckets = new Map<string, { skills: [string, string]; runs: number; successes: number }>()

  for (const rec of records) {
    const unique = Array.from(new Set(rec.skillIds)).sort()
    const isEffectiveWin = rec.success && rec.gatePassed
    for (const skillId of unique) {
      const bucket = skillBuckets.get(skillId) ?? { runs: 0, successes: 0, gatePasses: 0 }
      bucket.runs += 1
      if (rec.success) bucket.successes += 1
      if (rec.gatePassed) bucket.gatePasses += 1
      skillBuckets.set(skillId, bucket)
    }
    for (let i = 0; i < unique.length; i += 1) {
      for (let j = i + 1; j < unique.length; j += 1) {
        const a = unique[i]!
        const b = unique[j]!
        const pairKey = `${a}+${b}`
        const pair = pairBuckets.get(pairKey) ?? { skills: [a, b], runs: 0, successes: 0 }
        pair.runs += 1
        if (isEffectiveWin) pair.successes += 1
        pairBuckets.set(pairKey, pair)
      }
    }
  }

  const skills: SkillOutcomeStats[] = []
  const bySkillId = new Map<string, SkillOutcomeStats>()
  for (const [skillId, bucket] of skillBuckets.entries()) {
    const wins = bucket.successes
    const winRate = Number((wins / Math.max(1, bucket.runs)).toFixed(4))
    const bayesianScore = Number(((wins + 1) / (bucket.runs + 2)).toFixed(4))
    const stats: SkillOutcomeStats = {
      skillId,
      runs: bucket.runs,
      successes: bucket.successes,
      gatePasses: bucket.gatePasses,
      winRate,
      bayesianScore,
      outcomeBoost: mapBayesianToBoost(bayesianScore, bucket.runs),
    }
    skills.push(stats)
    bySkillId.set(skillId, stats)
  }

  skills.sort((a, b) => b.outcomeBoost - a.outcomeBoost || b.runs - a.runs || a.skillId.localeCompare(b.skillId))

  const synergies: SkillSynergyStats[] = Array.from(pairBuckets.entries())
    .map(([pairKey, p]) => ({
      pairKey,
      skills: p.skills,
      runs: p.runs,
      successes: p.successes,
      winRate: Number((p.successes / Math.max(1, p.runs)).toFixed(4)),
    }))
    .sort((a, b) => b.winRate - a.winRate || b.runs - a.runs)

  return { skills, bySkillId, synergies, totalRecords: records.length }
}
