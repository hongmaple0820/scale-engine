import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import type { Instinct } from './InstinctExtractor.js'
import { InstinctStore } from './InstinctStore.js'
import { normalizeInstinctTrigger, validateInstinct } from './InstinctValidation.js'
import {
  promoteSkillWithBacktest,
  proposeSkillPromotion,
  sanitizeLocalPaths,
} from './SkillPromoter.js'
import type { SkillPromotionBacktestReport } from './SkillPromotionBacktest.js'

export interface AnchorVerificationResult {
  anchors: string[]
  verified: string[]
  stale: string[]
}

export type MemloomRecordTier = 'L1' | 'L2'
export type MemloomRecordKind = 'guardrail' | 'decision' | 'pattern'

export interface MemloomCortexRecord {
  id: string
  tier: MemloomRecordTier
  kind: MemloomRecordKind
  title: string
  summary: string
  domain: string
  confidence: number
  observations: number
  anchors: string[]
  staleAnchors: string[]
  instinctId: string
  updatedAt: string
}

export interface MemloomExportOptions {
  projectDir?: string
  scaleDir?: string
  instinctsDir?: string
  memloomDir?: string
  minConfidence?: number
  minObservations?: number
  dryRun?: boolean
}

export interface MemloomExportResult {
  outputPath: string
  dryRun: boolean
  scanned: number
  eligible: number
  exported: number
  created: number
  updated: number
  totalStored: number
  staleAnchorsCount: number
  records: MemloomCortexRecord[]
}

export interface MemloomImportOptions {
  projectDir?: string
  scaleDir?: string
  instinctsDir?: string
  memloomDir?: string
  minConfidence?: number
  scope?: Instinct['scope']
  projectId?: string
  promoteSkills?: boolean
  skillOutDir?: string
  overwriteSkills?: boolean
  evalsFile?: string
  requireBacktest?: boolean
  minBacktestDelta?: number
  refreshLock?: boolean
  forceBacktest?: boolean
  dryRun?: boolean
}

export interface MemloomImportedEntry {
  instinctId: string
  sourceFile: string
  title: string
  domain: string
  confidence: number
  observations: number
  status: 'created' | 'merged' | 'replaced' | 'unchanged' | 'dry-run'
}

export interface MemloomPromotedSkillSummary {
  skillId: string
  instinctId: string
  domain: string
  confidence: number
  dir?: string
  files: string[]
  skipped: boolean
  dryRun: boolean
  blocked?: boolean
  blockedReasons?: string[]
  backtest?: SkillPromotionBacktestReport
  lockUpdated?: boolean
  lockPath?: string
  lockSha256?: string
}

export interface MemloomImportResult {
  memloomDir: string
  dryRun: boolean
  filesScanned: number
  recordsParsed: number
  selected: number
  imported: number
  created: number
  merged: number
  skipped: number
  entries: MemloomImportedEntry[]
  promotedSkills: MemloomPromotedSkillSummary[]
}

export type MemloomSyncDirection = 'export' | 'import' | 'both'

export interface MemloomCortexSyncOptions {
  projectDir?: string
  scaleDir?: string
  instinctsDir?: string
  memloomDir?: string
  direction?: MemloomSyncDirection
  minConfidence?: number
  minObservations?: number
  promoteSkills?: boolean
  skillOutDir?: string
  overwriteSkills?: boolean
  evalsFile?: string
  requireBacktest?: boolean
  minBacktestDelta?: number
  refreshLock?: boolean
  forceBacktest?: boolean
  dryRun?: boolean
}

export interface MemloomCortexSyncReport {
  ok: boolean
  direction: MemloomSyncDirection
  projectDir: string
  memloomDir: string
  minConfidence: number
  dryRun: boolean
  export?: MemloomExportResult
  import?: MemloomImportResult
  timestamp: string
}

interface ParsedMemloomCandidate {
  id?: string
  kind?: string
  title: string
  summary: string
  trigger?: string
  action?: string
  domain?: string
  confidence: number
  observations: number
  evidence: string[]
  tags: string[]
  sourceFile: string
  explicitKind: boolean
}

const URL_RE = /https?:\/\/[^\s'"`)\]]+/gi
const EXTRA_DRIVE_PATH_RE = /[A-Za-z]:[\\/][^\s'"`)\]]*/g
const ANCHOR_RE =
  /(?<![A-Za-z0-9_:/\\.-])(?:\.[\\/])?([A-Za-z0-9_.-]+(?:[/\\][A-Za-z0-9_.-]+)+\.[A-Za-z][A-Za-z0-9]{0,9}(?:#[A-Za-z_$][A-Za-z0-9_$-]*(?:\.[A-Za-z_$][A-Za-z0-9_$-]*)*)?)/g

const ACTION_VERB_RE =
  /\b(add|audit|avoid|build|check|collect|compare|document|ensure|escalate|fix|keep|lint|prefer|record|remove|review|run|scan|split|test|update|use|validate|verify)\b/i
const CJK_RE = /[\u4e00-\u9fff]/

const ACCEPTED_IMPORT_KINDS = new Set([
  'guardrail',
  'pitfall',
  'pattern',
  'anti-pattern',
  'antipattern',
  'rule',
  'decision',
  'policy',
  'lesson',
  'constraint',
])

const REJECTED_IMPORT_KINDS = new Set([
  'chat',
  'transcript',
  'log',
  'raw',
  'session',
  'scratch',
  'ephemeral',
  'note',
  'diary',
])

const GUARDRAIL_SIGNAL_RE =
  /\b(guardrail|pitfall|pattern|anti-pattern|antipattern|rule|policy|decision|constraint|lesson|must|never|always|avoid|ensure|verify|trap|gotcha)\b/i

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`
}

function isInsideProject(rootDir: string, candidatePath: string): boolean {
  const rel = relative(rootDir, candidatePath)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function extractAndVerifyAnchors(text: string, projectDir?: string): AnchorVerificationResult {
  const sanitized = sanitizeLocalPaths(String(text || ''))
    .replace(URL_RE, ' ')
    .replace(EXTRA_DRIVE_PATH_RE, '<project-root>')

  const anchors: string[] = []
  const seen = new Set<string>()
  for (const match of sanitized.matchAll(ANCHOR_RE)) {
    const raw = match[1]
    if (!raw) continue
    const normalized = raw.replace(/\\/g, '/')
    if (seen.has(normalized)) continue
    seen.add(normalized)
    anchors.push(normalized)
  }

  if (!projectDir || !projectDir.trim()) {
    return { anchors, verified: [], stale: [] }
  }

  const root = resolve(projectDir)
  const verified: string[] = []
  const stale: string[] = []

  for (const anchor of anchors) {
    const hashIdx = anchor.indexOf('#')
    const relPath = hashIdx >= 0 ? anchor.slice(0, hashIdx) : anchor
    const symbol = hashIdx >= 0 ? anchor.slice(hashIdx + 1) : ''
    const absPath = resolve(root, relPath)

    if (!isInsideProject(root, absPath) || !existsSync(absPath)) {
      stale.push(anchor)
      continue
    }

    try {
      const stats = statSync(absPath)
      if (!stats.isFile()) {
        stale.push(anchor)
        continue
      }
      if (symbol) {
        const content = readFileSync(absPath, 'utf-8')
        if (!content.includes(symbol)) {
          stale.push(anchor)
          continue
        }
      }
      verified.push(anchor)
    } catch {
      stale.push(anchor)
    }
  }

  return { anchors, verified, stale }
}

function classifyRecordKind(instinct: Instinct): MemloomRecordKind {
  const combined = `${instinct.domain} ${instinct.trigger} ${instinct.action}`.toLowerCase()
  if (/(security|guardrail|governance|shield|forbidden|never|avoid|prevent|block|gate|lint|typecheck|secret)/.test(combined)) {
    return 'guardrail'
  }
  if (/(decision|architecture|adr|schema|migration|contract|config|routing|api)/.test(combined)) {
    return 'decision'
  }
  return 'pattern'
}

function classifyRecordTier(instinct: Instinct): MemloomRecordTier {
  return instinct.confidence >= 0.8 ? 'L1' : 'L2'
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readExistingMemloomExport(filePath: string): MemloomCortexRecord[] {
  if (!existsSync(filePath)) return []
  try {
    const parsed: unknown = JSON.parse(readFileSync(filePath, 'utf-8'))
    const rawList = Array.isArray(parsed)
      ? parsed
      : isPlainRecord(parsed) && Array.isArray(parsed.records)
        ? parsed.records
        : []

    const records: MemloomCortexRecord[] = []
    for (const item of rawList) {
      if (!isPlainRecord(item)) continue
      const instinctId = typeof item.instinctId === 'string' ? item.instinctId.trim() : ''
      const title = typeof item.title === 'string' ? item.title.trim() : ''
      const summary = typeof item.summary === 'string' ? item.summary.trim() : ''
      if (!instinctId || !title) continue

      const tier: MemloomRecordTier = item.tier === 'L1' ? 'L1' : 'L2'
      const kind: MemloomRecordKind =
        item.kind === 'guardrail' || item.kind === 'decision' || item.kind === 'pattern'
          ? item.kind
          : 'pattern'

      records.push({
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `cortex:${instinctId}`,
        tier,
        kind,
        title: sanitizeLocalPaths(title),
        summary: sanitizeLocalPaths(summary || title),
        domain: typeof item.domain === 'string' && item.domain.trim() ? item.domain.trim() : 'general',
        confidence: typeof item.confidence === 'number' && Number.isFinite(item.confidence) ? item.confidence : 0.7,
        observations: typeof item.observations === 'number' && Number.isFinite(item.observations) ? item.observations : 1,
        anchors: Array.isArray(item.anchors) ? item.anchors.filter((a): a is string => typeof a === 'string') : [],
        staleAnchors: Array.isArray(item.staleAnchors)
          ? item.staleAnchors.filter((a): a is string => typeof a === 'string')
          : [],
        instinctId,
        updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.trim()
          ? item.updatedAt.trim()
          : new Date().toISOString(),
      })
    }
    return records
  } catch {
    return []
  }
}

function mergeMemloomRecord(
  existing: MemloomCortexRecord | undefined,
  incoming: MemloomCortexRecord,
): MemloomCortexRecord {
  if (!existing) return incoming
  const keepHigherConf = existing.confidence > incoming.confidence && existing.updatedAt > incoming.updatedAt
  return {
    ...incoming,
    id: incoming.id || existing.id,
    tier: incoming.confidence >= existing.confidence ? incoming.tier : existing.tier,
    title: keepHigherConf ? existing.title : incoming.title,
    summary: keepHigherConf ? existing.summary : incoming.summary,
    confidence: Math.max(existing.confidence, incoming.confidence),
    observations: Math.max(existing.observations, incoming.observations),
    updatedAt: incoming.updatedAt >= existing.updatedAt ? incoming.updatedAt : existing.updatedAt,
  }
}

export function exportInstinctsToMemloom(options: MemloomExportOptions = {}): MemloomExportResult {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDir = options.scaleDir ? resolve(options.scaleDir) : join(projectDir, '.scale')
  const instinctsDir = options.instinctsDir ? resolve(options.instinctsDir) : join(scaleDir, 'instincts')
  const memloomDir = options.memloomDir ? resolve(options.memloomDir) : join(projectDir, '.mnemon')
  const outputPath = join(memloomDir, 'cortex-instincts.json')
  const minConfidence = Number.isFinite(options.minConfidence) ? (options.minConfidence as number) : 0.7
  const minObservations = Number.isFinite(options.minObservations) ? (options.minObservations as number) : 1
  const dryRun = options.dryRun === true

  const store = new InstinctStore(instinctsDir, { createDirs: false })
  const allInstincts = store.loadAll()
  const eligible = allInstincts.filter(
    inst => inst.confidence >= minConfidence && inst.observations >= minObservations,
  )

  const existingRecords = readExistingMemloomExport(outputPath)
  const mergedMap = new Map<string, MemloomCortexRecord>()
  for (const existing of existingRecords) {
    const prev = mergedMap.get(existing.instinctId)
    mergedMap.set(existing.instinctId, mergeMemloomRecord(prev, existing))
  }

  let created = 0
  let updated = 0
  let staleAnchorsCount = 0
  const exportedRecords: MemloomCortexRecord[] = []

  for (const inst of eligible) {
    const rawAnchorSource = [inst.trigger, inst.action, ...(inst.evidence ?? [])].join('\n')
    const anchorCheck = extractAndVerifyAnchors(rawAnchorSource, projectDir)
    const sanitizedTitle = truncateText(sanitizeLocalPaths(normalizeInstinctTrigger(inst.trigger)), 160)
    const sanitizedSummary = truncateText(sanitizeLocalPaths(inst.action), 1000) || sanitizedTitle
    const sanitizedDomain = sanitizeLocalPaths(inst.domain || 'general').trim() || 'general'

    const record: MemloomCortexRecord = {
      id: `cortex:${inst.id}`,
      tier: classifyRecordTier(inst),
      kind: classifyRecordKind(inst),
      title: sanitizedTitle,
      summary: sanitizedSummary,
      domain: sanitizedDomain,
      confidence: inst.confidence,
      observations: inst.observations,
      anchors: anchorCheck.verified,
      staleAnchors: anchorCheck.stale,
      instinctId: inst.id,
      updatedAt: inst.updatedAt || inst.createdAt || new Date().toISOString(),
    }

    staleAnchorsCount += record.staleAnchors.length
    const prev = mergedMap.get(record.instinctId)
    if (prev) {
      updated += 1
    } else {
      created += 1
    }
    const merged = mergeMemloomRecord(prev, record)
    mergedMap.set(record.instinctId, merged)
    exportedRecords.push(merged)
  }

  const storedRecords = Array.from(mergedMap.values()).sort(
    (a, b) => b.confidence - a.confidence || b.observations - a.observations || a.instinctId.localeCompare(b.instinctId),
  )

  if (!dryRun) {
    mkdirSync(memloomDir, { recursive: true })
    const payload = {
      version: '1.0',
      source: 'scale-cortex',
      updatedAt: new Date().toISOString(),
      records: storedRecords,
    }
    writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
  }

  return {
    outputPath,
    dryRun,
    scanned: allInstincts.length,
    eligible: eligible.length,
    exported: exportedRecords.length,
    created,
    updated,
    totalStored: storedRecords.length,
    staleAnchorsCount,
    records: exportedRecords,
  }
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim()
    }
  }
  return undefined
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = parseFloat(value.trim())
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function toStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .filter((entry): entry is string => typeof entry === 'string')
      .map(entry => entry.trim())
      .filter(Boolean)
  }
  if (typeof value === 'string' && value.trim()) {
    return value
      .split(',')
      .map(part => part.trim())
      .filter(Boolean)
  }
  return []
}

function parseJsonRecordList(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) {
    return raw.filter(isPlainRecord)
  }
  if (!isPlainRecord(raw)) return []
  for (const key of ['records', 'items', 'memories', 'entries', 'results']) {
    const candidate = raw[key]
    if (Array.isArray(candidate)) {
      return candidate.filter(isPlainRecord)
    }
  }
  if (
    firstNonEmptyString(raw.title, raw.name, raw.summary, raw.content, raw.text, raw.rule, raw.fact, raw.action)
  ) {
    return [raw]
  }
  return []
}

function jsonRecordToCandidate(item: Record<string, unknown>, sourceFile: string, idx: number): ParsedMemloomCandidate | null {
  const kind = firstNonEmptyString(item.kind, item.type, item.category, item.recordType)
  const title = firstNonEmptyString(item.title, item.name, item.trigger, item.key, item.topic, item.summary, item.content)
  const summary = firstNonEmptyString(item.action, item.summary, item.content, item.text, item.fact, item.description, item.rule, title)
  if (!title && !summary) return null

  const tags = [
    ...toStringList(item.tags),
    ...toStringList(item.labels),
  ]
  const evidence = toStringList(item.evidence)
  const anchors = toStringList(item.anchors)
  for (const anchor of anchors) {
    evidence.push(`anchor: ${anchor}`)
  }

  return {
    id: firstNonEmptyString(item.id, item.uuid, item.instinctId),
    kind,
    title: title ?? truncateText(summary ?? `Memloom item #${idx + 1}`, 120),
    summary: summary ?? title ?? '',
    trigger: firstNonEmptyString(item.trigger),
    action: firstNonEmptyString(item.action),
    domain: firstNonEmptyString(item.domain, item.space, item.memorySpace, item.namespace),
    confidence: Math.max(0, Math.min(1, toFiniteNumber(item.confidence ?? item.score ?? item.weight, 0.8))),
    observations: Math.max(1, Math.floor(toFiniteNumber(item.observations ?? item.count ?? item.hits, 1))),
    evidence,
    tags,
    sourceFile,
    explicitKind: Boolean(kind),
  }
}

function parseSimpleFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const normalized = raw.replace(/\r\n/g, '\n')
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/)
  if (!match) {
    return { meta: {}, body: normalized }
  }

  const meta: Record<string, string> = {}
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.+?)\s*$/)
    if (!kv) continue
    const key = kv[1].toLowerCase()
    const val = kv[2].replace(/^['"]|['"]$/g, '').trim()
    meta[key] = val
  }
  return { meta, body: match[2] ?? '' }
}

function extractInlineMeta(lines: string[]): { meta: Record<string, string>; bodyLines: string[] } {
  const meta: Record<string, string> = {}
  const bodyLines: string[] = []
  for (const line of lines) {
    const kv = line.match(/^(?:[-*]\s*)?(?:\*\*)?(kind|type|category|domain|confidence|score|observations|trigger|tags)(?:\*\*)?:\s*(.+?)\s*$/i)
    if (kv) {
      meta[kv[1].toLowerCase()] = kv[2].replace(/^`|`$/g, '').trim()
    } else {
      bodyLines.push(line)
    }
  }
  return { meta, bodyLines }
}

function parseMarkdownCandidates(content: string, sourceFile: string): ParsedMemloomCandidate[] {
  const { meta: fm, body } = parseSimpleFrontmatter(content)
  const sections = body
    .split(/\n(?=#{1,3}\s+)/)
    .map(section => section.trim())
    .filter(Boolean)

  const defaultTitle = firstNonEmptyString(fm.title, basename(sourceFile, '.md')) ?? 'Memloom Guardrail'
  const rawSections = sections.length > 0 ? sections : (body.trim() ? [body.trim()] : [])
  const candidates: ParsedMemloomCandidate[] = []

  for (let i = 0; i < rawSections.length; i += 1) {
    const lines = rawSections[i].split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    if (lines.length === 0) continue

    const hasHeading = /^#{1,3}\s+/.test(lines[0])
    const heading = hasHeading ? lines[0].replace(/^#+\s*/, '').trim() : defaultTitle
    const rest = hasHeading ? lines.slice(1) : lines
    const { meta: inlineMeta, bodyLines } = extractInlineMeta(rest)
    const mergedMeta = { ...fm, ...inlineMeta }

    const bracketKindMatch = heading.match(/^\[([A-Za-z-]+)\]\s*(.+)$/)
    const cleanHeading = bracketKindMatch ? bracketKindMatch[2].trim() : heading
    const kind = firstNonEmptyString(mergedMeta.kind, mergedMeta.type, mergedMeta.category, bracketKindMatch?.[1])
    const summaryText = bodyLines.join(' ').trim() || cleanHeading

    candidates.push({
      id: firstNonEmptyString(mergedMeta.id),
      kind,
      title: cleanHeading,
      summary: summaryText,
      trigger: firstNonEmptyString(mergedMeta.trigger),
      action: firstNonEmptyString(mergedMeta.action),
      domain: firstNonEmptyString(mergedMeta.domain, mergedMeta.space),
      confidence: Math.max(0, Math.min(1, toFiniteNumber(mergedMeta.confidence ?? mergedMeta.score, 0.82))),
      observations: Math.max(1, Math.floor(toFiniteNumber(mergedMeta.observations ?? mergedMeta.count, 1))),
      evidence: [],
      tags: toStringList(mergedMeta.tags),
      sourceFile,
      explicitKind: Boolean(kind),
    })
  }

  return candidates
}

function collectMemloomFiles(memloomDir: string): string[] {
  if (!existsSync(memloomDir)) return []
  const files: string[] = []
  const walk = (dir: string, depth: number): void => {
    if (depth > 4) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir).sort()
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.startsWith('.') || entry === 'node_modules') continue
      const full = join(dir, entry)
      try {
        const stats = statSync(full)
        if (stats.isDirectory()) {
          walk(full, depth + 1)
        } else if (stats.isFile()) {
          const lower = entry.toLowerCase()
          if (lower === 'cortex-instincts.json') continue
          if (lower.endsWith('.json') || lower.endsWith('.jsonl') || lower.endsWith('.md')) {
            files.push(full)
          }
        }
      } catch (error) {
        // skip unreadable entry
        void error
      }
    }
  }
  walk(memloomDir, 0)
  return files
}

function isQualifyingMemloomCandidate(candidate: ParsedMemloomCandidate): boolean {
  const normalizedKind = candidate.kind?.toLowerCase().trim()
  if (normalizedKind) {
    if (ACCEPTED_IMPORT_KINDS.has(normalizedKind)) return true
    if (REJECTED_IMPORT_KINDS.has(normalizedKind)) return false
  }

  const normalizedTags = candidate.tags.map(t => t.toLowerCase())
  if (normalizedTags.some(tag => ACCEPTED_IMPORT_KINDS.has(tag))) {
    return true
  }
  if (normalizedTags.some(tag => REJECTED_IMPORT_KINDS.has(tag))) {
    return false
  }

  const fileLower = basename(candidate.sourceFile).toLowerCase()
  if (/(guardrail|pitfall|pattern|rules|memory)/.test(fileLower)) {
    return true
  }

  const combinedText = `${candidate.title} ${candidate.summary}`
  return GUARDRAIL_SIGNAL_RE.test(combinedText)
}

function quantizeConfidence(rawConfidence: number): 0.3 | 0.5 | 0.7 | 0.9 {
  if (rawConfidence >= 0.8) return 0.9
  if (rawConfidence >= 0.6) return 0.7
  if (rawConfidence >= 0.4) return 0.5
  return 0.3
}

function inferDomain(candidate: ParsedMemloomCandidate): string {
  if (candidate.domain) {
    const cleaned = sanitizeLocalPaths(candidate.domain).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    if (cleaned) return cleaned
  }
  const text = `${candidate.kind ?? ''} ${candidate.title} ${candidate.summary}`.toLowerCase()
  if (/(security|auth|secret|token|xss|sql|injection)/.test(text)) return 'security'
  if (/(test|vitest|typecheck|tsc|lint|eslint|build)/.test(text)) return 'testing'
  if (/(architecture|schema|migration|api|contract)/.test(text)) return 'architecture'
  return 'governance'
}

function candidateToInstinct(
  candidate: ParsedMemloomCandidate,
  scope: Instinct['scope'],
  projectId: string | undefined,
  memloomDir: string,
): Instinct {
  const triggerRaw = sanitizeLocalPaths(candidate.trigger ?? candidate.title)
  const trigger = normalizeInstinctTrigger(truncateText(triggerRaw, 180)) || 'memloom guardrail'

  let actionBody = sanitizeLocalPaths(candidate.action ?? candidate.summary).trim()
  if (!actionBody) {
    actionBody = `Ensure and verify guardrail: ${trigger}`
  }
  if (!ACTION_VERB_RE.test(actionBody) && !CJK_RE.test(actionBody)) {
    actionBody = `Ensure and verify: ${actionBody}`
  }
  if (actionBody.replace(/[#*_`>\-\s]/g, '').length < 8) {
    actionBody = `Ensure and verify ${trigger}: ${actionBody}`
  }

  const relSource = relative(memloomDir, candidate.sourceFile).replace(/\\/g, '/') || basename(candidate.sourceFile)
  const confidence = quantizeConfidence(candidate.confidence)
  const nowIso = new Date().toISOString()
  const hash = createHash('sha256').update(`${scope}:${projectId ?? ''}:${trigger}`).digest('hex').slice(0, 10)
  const evidence = Array.from(new Set([
    `memloom:${relSource}`,
    ...candidate.evidence.map(item => sanitizeLocalPaths(item)),
  ])).slice(0, 12)

  return {
    id: `instinct-${hash}`,
    trigger,
    confidence,
    domain: inferDomain(candidate),
    source: `memloom:${relSource}`,
    scope,
    ...(projectId ? { projectId } : {}),
    action: actionBody,
    evidence,
    observations: Math.max(1, candidate.observations),
    createdAt: nowIso,
    updatedAt: nowIso,
    appliedCount: 0,
    hitRate: 0,
  }
}

export function importMemloomToCortex(options: MemloomImportOptions = {}): MemloomImportResult {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDir = options.scaleDir ? resolve(options.scaleDir) : join(projectDir, '.scale')
  const instinctsDir = options.instinctsDir ? resolve(options.instinctsDir) : join(scaleDir, 'instincts')
  const memloomDir = options.memloomDir ? resolve(options.memloomDir) : join(projectDir, '.mnemon')
  const minConfidence = Number.isFinite(options.minConfidence) ? (options.minConfidence as number) : 0.7
  const scope: Instinct['scope'] = options.scope ?? 'project'
  const projectId = options.projectId?.trim() || undefined
  const promoteSkills = options.promoteSkills === true
  const skillOutDir = options.skillOutDir ? resolve(options.skillOutDir) : undefined
  const dryRun = options.dryRun === true

  const files = collectMemloomFiles(memloomDir)
  const parsedCandidates: ParsedMemloomCandidate[] = []

  for (const filePath of files) {
    const lower = filePath.toLowerCase()
    try {
      const content = readFileSync(filePath, 'utf-8')
      if (lower.endsWith('.json')) {
        const parsed = JSON.parse(content) as unknown
        const items = parseJsonRecordList(parsed)
        for (let i = 0; i < items.length; i += 1) {
          const cand = jsonRecordToCandidate(items[i], filePath, i)
          if (cand) parsedCandidates.push(cand)
        }
      } else if (lower.endsWith('.jsonl')) {
        const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
        for (let i = 0; i < lines.length; i += 1) {
          try {
            const parsedLine = JSON.parse(lines[i]) as unknown
            if (!isPlainRecord(parsedLine)) continue
            const cand = jsonRecordToCandidate(parsedLine, filePath, i)
            if (cand) parsedCandidates.push(cand)
          } catch (error) {
            // skip malformed JSONL line
            void error
          }
        }
      } else if (lower.endsWith('.md')) {
        parsedCandidates.push(...parseMarkdownCandidates(content, filePath))
      }
    } catch (error) {
      // skip unreadable or malformed file
      void error
    }
  }

  const qualifying = parsedCandidates.filter(
    cand => isQualifyingMemloomCandidate(cand) && cand.confidence >= minConfidence,
  )

  const store = new InstinctStore(instinctsDir, { createDirs: false })
  const existingAll = store.loadAll()
  const existingByKey = new Map<string, Instinct>()
  for (const existing of existingAll) {
    const key = `${existing.scope}:${existing.projectId ?? ''}:${normalizeInstinctTrigger(existing.trigger)}`
    existingByKey.set(key, existing)
  }

  const entries: MemloomImportedEntry[] = []
  const effectiveInstincts = new Map<string, Instinct>()
  let created = 0
  let merged = 0
  let skipped = 0

  for (const cand of qualifying) {
    const converted = candidateToInstinct(cand, scope, projectId, memloomDir)
    const validation = validateInstinct(converted)
    if (!validation.ok) {
      skipped += 1
      continue
    }

    const key = `${converted.scope}:${converted.projectId ?? ''}:${normalizeInstinctTrigger(converted.trigger)}`
    const existing = existingByKey.get(key)

    if (!existing) {
      let savedId = converted.id
      if (!dryRun) {
        savedId = store.save(converted)
        if (!savedId) {
          skipped += 1
          continue
        }
      }
      const storedInstinct: Instinct = { ...converted, id: savedId }
      existingByKey.set(key, storedInstinct)
      effectiveInstincts.set(storedInstinct.id, storedInstinct)
      if (!dryRun) created += 1
      entries.push({
        instinctId: storedInstinct.id,
        sourceFile: cand.sourceFile,
        title: cand.title,
        domain: storedInstinct.domain,
        confidence: storedInstinct.confidence,
        observations: storedInstinct.observations,
        status: dryRun ? 'dry-run' : 'created',
      })
      continue
    }

    const targetConfidence = Math.max(existing.confidence, converted.confidence)
    const targetObservations = Math.max(existing.observations, converted.observations)
    const mergedEvidence = Array.from(new Set([...existing.evidence, ...converted.evidence])).slice(0, 20)

    if (converted.confidence > existing.confidence) {
      const replacement: Instinct = {
        ...existing,
        ...converted,
        id: existing.id,
        confidence: targetConfidence,
        observations: targetObservations,
        evidence: mergedEvidence,
      }
      let savedId = existing.id
      if (!dryRun) {
        savedId = store.save(replacement) || existing.id
      }
      const updatedInstinct = !dryRun ? (store.findById(savedId) ?? { ...replacement, id: savedId }) : replacement
      existingByKey.set(key, updatedInstinct)
      effectiveInstincts.set(updatedInstinct.id, updatedInstinct)
      if (!dryRun) merged += 1
      entries.push({
        instinctId: updatedInstinct.id,
        sourceFile: cand.sourceFile,
        title: cand.title,
        domain: updatedInstinct.domain,
        confidence: updatedInstinct.confidence,
        observations: updatedInstinct.observations,
        status: dryRun ? 'dry-run' : 'replaced',
      })
      continue
    }

    if (targetObservations > existing.observations) {
      const deltaObservations = targetObservations - existing.observations
      let savedId = existing.id
      if (!dryRun) {
        savedId = store.save({ ...converted, observations: deltaObservations }) || existing.id
      }
      const updatedInstinct: Instinct = !dryRun
        ? (store.findById(savedId) ?? { ...existing, observations: targetObservations })
        : { ...existing, observations: targetObservations }
      existingByKey.set(key, updatedInstinct)
      effectiveInstincts.set(updatedInstinct.id, updatedInstinct)
      if (!dryRun) merged += 1
      entries.push({
        instinctId: updatedInstinct.id,
        sourceFile: cand.sourceFile,
        title: cand.title,
        domain: updatedInstinct.domain,
        confidence: updatedInstinct.confidence,
        observations: updatedInstinct.observations,
        status: dryRun ? 'dry-run' : 'merged',
      })
      continue
    }

    effectiveInstincts.set(existing.id, existing)
    entries.push({
      instinctId: existing.id,
      sourceFile: cand.sourceFile,
      title: cand.title,
      domain: existing.domain,
      confidence: existing.confidence,
      observations: existing.observations,
      status: 'unchanged',
    })
  }

  const promotedSkills: MemloomPromotedSkillSummary[] = []
  if (promoteSkills) {
    const promotionOptions = minConfidence > 0.8 ? { minConfidence } : undefined
    const targetOutDir = skillOutDir ?? join(scaleDir, 'promoted-skills')
    for (const instinct of effectiveInstincts.values()) {
      const proposal = proposeSkillPromotion(instinct, promotionOptions)
      if (!proposal) continue

      const outcome = promoteSkillWithBacktest(proposal, targetOutDir, {
        projectDir,
        scaleDir,
        memloomDir,
        evalsFile: options.evalsFile,
        requireCases: options.requireBacktest === true,
        minDelta: options.minBacktestDelta,
        overwrite: options.overwriteSkills === true,
        dryRun: dryRun || !skillOutDir,
        force: options.forceBacktest === true,
        refreshLock: options.refreshLock !== false,
      })

      promotedSkills.push({
        skillId: outcome.skillId,
        instinctId: outcome.instinctId,
        domain: outcome.domain,
        confidence: outcome.confidence,
        ...(skillOutDir ? { dir: outcome.dir } : {}),
        files: outcome.files,
        skipped: outcome.skipped,
        dryRun: outcome.dryRun,
        blocked: outcome.blocked,
        ...(outcome.blockedReasons.length > 0 ? { blockedReasons: outcome.blockedReasons } : {}),
        backtest: outcome.backtest,
        lockUpdated: outcome.lockUpdated,
        ...(outcome.lockPath ? { lockPath: outcome.lockPath } : {}),
        ...(outcome.lockSha256 ? { lockSha256: outcome.lockSha256 } : {}),
      })
    }
  }

  return {
    memloomDir,
    dryRun,
    filesScanned: files.length,
    recordsParsed: parsedCandidates.length,
    selected: qualifying.length,
    imported: created + merged,
    created,
    merged,
    skipped,
    entries,
    promotedSkills,
  }
}

export function syncMemloomCortex(options: MemloomCortexSyncOptions = {}): MemloomCortexSyncReport {
  const direction: MemloomSyncDirection = options.direction ?? 'both'
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const memloomDir = options.memloomDir ? resolve(options.memloomDir) : join(projectDir, '.mnemon')
  const minConfidence = Number.isFinite(options.minConfidence) ? (options.minConfidence as number) : 0.7
  const dryRun = options.dryRun === true

  let exportResult: MemloomExportResult | undefined
  let importResult: MemloomImportResult | undefined

  if (direction === 'export' || direction === 'both') {
    exportResult = exportInstinctsToMemloom({
      projectDir,
      scaleDir: options.scaleDir,
      instinctsDir: options.instinctsDir,
      memloomDir,
      minConfidence,
      minObservations: options.minObservations,
      dryRun,
    })
  }

  if (direction === 'import' || direction === 'both') {
    importResult = importMemloomToCortex({
      projectDir,
      scaleDir: options.scaleDir,
      instinctsDir: options.instinctsDir,
      memloomDir,
      minConfidence,
      promoteSkills: options.promoteSkills,
      skillOutDir: options.skillOutDir,
      overwriteSkills: options.overwriteSkills,
      evalsFile: options.evalsFile,
      requireBacktest: options.requireBacktest,
      minBacktestDelta: options.minBacktestDelta,
      refreshLock: options.refreshLock,
      forceBacktest: options.forceBacktest,
      dryRun,
    })
  }

  const hasBlockedPromotion = Boolean(importResult?.promotedSkills.some(skill => skill.blocked))

  return {
    ok: !hasBlockedPromotion,
    direction,
    projectDir,
    memloomDir,
    minConfidence,
    dryRun,
    ...(exportResult ? { export: exportResult } : {}),
    ...(importResult ? { import: importResult } : {}),
    timestamp: new Date().toISOString(),
  }
}

export function formatMemloomSyncReport(report: MemloomCortexSyncReport): string {
  const lines: string[] = [
    '',
    'SCALE Cortex <-> Memloom Sync',
    '',
    `  Direction:      ${report.direction}${report.dryRun ? ' (dry-run)' : ''}`,
    `  Project dir:    ${report.projectDir}`,
    `  Memloom dir:    ${report.memloomDir}`,
    `  Min confidence: ${report.minConfidence}`,
  ]

  if (report.export) {
    lines.push(
      '',
      '  Export (Cortex -> Memloom):',
      `    Output:        ${report.export.outputPath}`,
      `    Instincts:     scanned=${report.export.scanned}, eligible=${report.export.eligible}, exported=${report.export.exported}`,
      `    Changes:       created=${report.export.created}, updated=${report.export.updated}, totalStored=${report.export.totalStored}`,
      `    Stale anchors: ${report.export.staleAnchorsCount}`,
    )
  }

  if (report.import) {
    lines.push(
      '',
      '  Import (Memloom -> Cortex):',
      `    Files scanned: ${report.import.filesScanned}`,
      `    Records:       parsed=${report.import.recordsParsed}, selected=${report.import.selected}`,
      `    Changes:       created=${report.import.created}, merged=${report.import.merged}, skipped=${report.import.skipped}`,
    )
    if (report.import.promotedSkills.length > 0) {
      lines.push(`    Promoted skills: ${report.import.promotedSkills.length}`)
      for (const skill of report.import.promotedSkills) {
        const tag = skill.blocked
          ? 'BLOCKED'
          : skill.dryRun
            ? 'DRY-RUN'
            : (skill.skipped ? 'SKIPPED' : 'WRITTEN')
        const backtestInfo = skill.backtest && skill.backtest.evaluatedCases > 0
          ? ` backtest=${skill.backtest.baselineScore}->${skill.backtest.candidateScore}`
          : ''
        const lockInfo = skill.lockUpdated ? ' [lock-updated]' : ''
        lines.push(`      [${tag}] ${skill.skillId} <- ${skill.instinctId} (conf=${skill.confidence.toFixed(2)})${backtestInfo}${lockInfo}`)
      }
    }
  }

  lines.push('')
  return lines.join('\n')
}
