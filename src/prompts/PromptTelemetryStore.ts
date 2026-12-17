import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export type PromptTelemetryEvent = 'copy' | 'dispatch' | 'verify_pass' | 'verify_fail' | 'workbench'

export interface PromptTelemetryRecord {
  uses: number
  copies: number
  dispatches: number
  verifiedPasses: number
  verifiedFails: number
  lastUsedAt?: string
}

export interface PromptTelemetrySummary extends PromptTelemetryRecord {
  passRate: number | null
}

interface TelemetryFile {
  version: 1
  records: Record<string, PromptTelemetryRecord>
}

export interface PromptTelemetryStoreOptions {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}

function resolveTelemetryPath(options: PromptTelemetryStoreOptions): string {
  const projectDir = options.projectDir?.trim()
  if (projectDir && existsSync(projectDir)) {
    const scaleRoot = options.scaleDir && isAbsolute(options.scaleDir)
      ? options.scaleDir
      : join(resolve(projectDir), options.scaleDir ?? '.scale')
    return join(scaleRoot, 'prompts', 'telemetry.json')
  }
  const home = options.homeDir ?? homedir()
  return join(home, '.scale', 'prompts', 'telemetry.json')
}

function readRawTelemetry(filePath: string): Record<string, PromptTelemetryRecord> {
  if (!existsSync(filePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<TelemetryFile>
    if (!parsed || typeof parsed.records !== 'object' || !parsed.records) return {}
    const out: Record<string, PromptTelemetryRecord> = {}
    for (const [id, rec] of Object.entries(parsed.records)) {
      if (!rec || typeof rec !== 'object') continue
      out[id] = {
        uses: Number(rec.uses) || 0,
        copies: Number(rec.copies) || 0,
        dispatches: Number(rec.dispatches) || 0,
        verifiedPasses: Number(rec.verifiedPasses) || 0,
        verifiedFails: Number(rec.verifiedFails) || 0,
        ...(typeof rec.lastUsedAt === 'string' && rec.lastUsedAt ? { lastUsedAt: rec.lastUsedAt } : {}),
      }
    }
    return out
  } catch {
    return {}
  }
}

export function computePromptPassRate(record: Pick<PromptTelemetryRecord, 'verifiedPasses' | 'verifiedFails'>): number | null {
  const total = record.verifiedPasses + record.verifiedFails
  if (total <= 0) return null
  return Math.round((record.verifiedPasses / total) * 100)
}

export function readPromptTelemetryMap(options: PromptTelemetryStoreOptions = {}): Record<string, PromptTelemetrySummary> {
  const filePath = resolveTelemetryPath(options)
  const raw = readRawTelemetry(filePath)
  const out: Record<string, PromptTelemetrySummary> = {}
  for (const [id, rec] of Object.entries(raw)) {
    out[id] = {
      ...rec,
      passRate: computePromptPassRate(rec),
    }
  }
  return out
}

export function recordPromptTelemetry(
  input: PromptTelemetryStoreOptions & {
    promptId: string
    event: PromptTelemetryEvent
  },
): PromptTelemetrySummary {
  const promptId = input.promptId.trim()
  if (!promptId) throw new Error('promptId is required for telemetry')

  const filePath = resolveTelemetryPath(input)
  const records = readRawTelemetry(filePath)
  const current: PromptTelemetryRecord = records[promptId] ?? {
    uses: 0,
    copies: 0,
    dispatches: 0,
    verifiedPasses: 0,
    verifiedFails: 0,
  }

  const next: PromptTelemetryRecord = {
    uses: current.uses + 1,
    copies: current.copies + (input.event === 'copy' ? 1 : 0),
    dispatches: current.dispatches + (input.event === 'dispatch' ? 1 : 0),
    verifiedPasses: current.verifiedPasses + (input.event === 'verify_pass' ? 1 : 0),
    verifiedFails: current.verifiedFails + (input.event === 'verify_fail' ? 1 : 0),
    lastUsedAt: new Date().toISOString(),
  }

  records[promptId] = next
  mkdirSync(dirname(filePath), { recursive: true })
  const payload: TelemetryFile = { version: 1, records }
  writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf-8')

  return {
    ...next,
    passRate: computePromptPassRate(next),
  }
}
