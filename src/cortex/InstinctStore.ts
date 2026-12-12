// SCALE Cortex — SQLite-Backed Instinct Store (with automatic YAML migration & decay scoring)

import Database from 'better-sqlite3'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { logger } from '../core/logger.js'
import { withFileLockSync } from '../core/FileLock.js'
import type { Instinct } from './InstinctExtractor.js'
import {
  deriveScopedInstinctId,
  normalizeInstinctTrigger,
  validateInstinct,
} from './InstinctValidation.js'

export type InstinctAuditOperation = 'save' | 'replace' | 'delete' | 'apply' | 'reject' | 'restore' | 'repair'

export interface InstinctAuditEntry {
  auditId: string
  ts: string
  op: InstinctAuditOperation
  id: string
  scope?: Instinct['scope']
  projectId?: string
  before?: Instinct
  after?: Instinct
  reason?: string
  reasons?: string[]
}

export interface InstinctStoreOptions {
  createDirs?: boolean
}

export interface InjectionInstinctOptions {
  minConfidence?: number
  allowModerateFallback?: boolean
  fallbackMinConfidence?: number
  fallbackMinObservations?: number
  fallbackLimit?: number
}

export interface InstinctRepairReport {
  scanned: number
  repaired: string[]
  skipped: Array<{ id: string; reasons: string[] }>
}

export interface ShieldPromotionProposal {
  id: string
  instinctId: string
  domain: string
  trigger: string
  action: string
  confidence: number
  yamlRule: Record<string, unknown>
}

const INSTINCT_SCHEMA = `
CREATE TABLE IF NOT EXISTS cortex_instincts (
  id            TEXT PRIMARY KEY,
  trigger       TEXT NOT NULL,
  confidence    REAL NOT NULL,
  domain        TEXT NOT NULL,
  source        TEXT NOT NULL,
  scope         TEXT NOT NULL,
  project_id    TEXT,
  action        TEXT NOT NULL,
  evidence      TEXT NOT NULL DEFAULT '[]',
  observations  INTEGER NOT NULL DEFAULT 0,
  applied_count INTEGER NOT NULL DEFAULT 0,
  hit_rate      REAL NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cortex_conf ON cortex_instincts(confidence DESC);
CREATE INDEX IF NOT EXISTS idx_cortex_domain ON cortex_instincts(domain);
CREATE INDEX IF NOT EXISTS idx_cortex_scope ON cortex_instincts(scope, project_id);
`

interface InstinctRow {
  id: string
  trigger: string
  confidence: number
  domain: string
  source: string
  scope: string
  project_id: string | null
  action: string
  evidence: string
  observations: number
  applied_count: number
  hit_rate: number
  created_at: string
  updated_at: string
}

export function effectiveConfidence(
  instinct: Instinct,
  halfLifeDays = 30,
  nowMs = Date.now(),
): number {
  const updatedMs = Date.parse(instinct.updatedAt || instinct.createdAt)
  if (!Number.isFinite(updatedMs) || halfLifeDays <= 0) return instinct.confidence
  const deltaDays = Math.max(0, (nowMs - updatedMs) / 86_400_000)
  const decayed = instinct.confidence * Math.exp((-Math.LN2 * deltaDays) / halfLifeDays)
  return Number(Math.max(0.05, decayed).toFixed(4))
}

export function proposeShieldPromotion(instinct: Instinct): ShieldPromotionProposal | null {
  if (instinct.confidence < 0.85) return null
  const pattern = instinct.trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 120)
  return {
    id: `cortex-${instinct.id}`,
    instinctId: instinct.id,
    domain: instinct.domain,
    trigger: instinct.trigger,
    action: instinct.action,
    confidence: instinct.confidence,
    yamlRule: {
      id: `cortex-${instinct.id}`,
      description: `Auto-promoted from Cortex instinct (${instinct.domain}, conf=${instinct.confidence})`,
      hookType: 'PreToolUse',
      matcher: 'Bash|Edit|Write',
      action: 'warn',
      conditions: [
        {
          type: 'regex',
          pattern,
          message: instinct.action.split('\n')[0] || instinct.trigger,
        },
      ],
    },
  }
}

export class InstinctStore {
  private baseDir: string

  constructor(baseDir: string = join(process.cwd(), '.scale', 'instincts'), options: InstinctStoreOptions = {}) {
    this.baseDir = baseDir
    if (options.createDirs !== false && !existsSync(baseDir)) mkdirSync(baseDir, { recursive: true })
  }

  save(instinct: Instinct): string {
    const candidate = this.normalizeForSave(instinct)
    const validation = validateInstinct(candidate)
    if (!validation.ok) {
      logger.warn({ id: candidate.id, reasons: validation.reasons }, 'Rejected invalid instinct')
      this.appendAudit({
        op: 'reject',
        id: candidate.id || 'unknown',
        scope: candidate.scope,
        projectId: candidate.projectId,
        after: cloneInstinct(candidate),
        reason: 'validation-failed',
        reasons: validation.reasons,
      })
      return ''
    }

    candidate.id = deriveScopedInstinctId(candidate.trigger, candidate.scope, candidate.projectId)

    return withFileLockSync(
      `instinct:${candidate.trigger}:${candidate.scope}:${candidate.projectId ?? ''}`,
      this.lockRoot(),
      () => this.saveCritical(candidate),
    )
  }

  saveMany(instincts: Instinct[]): string[] {
    if (instincts.length === 0) return []
    if (instincts.length === 1) {
      const id = this.save(instincts[0]!)
      return id ? [id] : []
    }

    const rejectedAudits: Array<Omit<InstinctAuditEntry, 'auditId' | 'ts'>> = []
    const validCandidates: Instinct[] = []
    for (const item of instincts) {
      const candidate = this.normalizeForSave(item)
      const validation = validateInstinct(candidate)
      if (!validation.ok) {
        logger.warn({ id: candidate.id, reasons: validation.reasons }, 'Rejected invalid instinct')
        rejectedAudits.push({
          op: 'reject',
          id: candidate.id || 'unknown',
          scope: candidate.scope,
          projectId: candidate.projectId,
          after: cloneInstinct(candidate),
          reason: 'validation-failed',
          reasons: validation.reasons,
        })
        continue
      }
      candidate.id = deriveScopedInstinctId(candidate.trigger, candidate.scope, candidate.projectId)
      validCandidates.push(candidate)
    }

    const savedIds: string[] = []
    const batchAudits: Array<Omit<InstinctAuditEntry, 'auditId' | 'ts'>> = []

    if (validCandidates.length > 0) {
      withFileLockSync('instinct:batch', this.lockRoot(), () => {
        this.withDb(db => {
          this.importYamlIfPresent(db)
          const existingRows = db.prepare('SELECT * FROM cortex_instincts').all() as InstinctRow[]
          const byId = new Map<string, Instinct>()
          const byKey = new Map<string, Instinct>()
          for (const row of existingRows) {
            const inst = rowToInstinct(row)
            byId.set(inst.id, inst)
            byKey.set(`${inst.scope}:${inst.projectId ?? ''}:${normalizeInstinctTrigger(inst.trigger)}`, inst)
          }

          const stmtUpsert = this.prepareUpsert(db)
          const stmtDelete = db.prepare('DELETE FROM cortex_instincts WHERE id = ?')
          const nowIso = new Date().toISOString()

          const runBatch = db.transaction(() => {
            for (const candidate of validCandidates) {
              const key = `${candidate.scope}:${candidate.projectId ?? ''}:${candidate.trigger}`
              const existing = byId.get(candidate.id) ?? byKey.get(key)

              if (existing && existing.confidence >= candidate.confidence) {
                const before = cloneInstinct(existing)
                const after = this.normalizeForSave({
                  ...existing,
                  observations: existing.observations + candidate.observations,
                  updatedAt: nowIso,
                })
                this.runUpsert(stmtUpsert, after)
                byId.set(after.id, after)
                byKey.set(key, after)
                batchAudits.push({
                  op: 'save',
                  id: after.id,
                  scope: after.scope,
                  projectId: after.projectId,
                  before,
                  after: cloneInstinct(after),
                  reason: 'dedup-merge-lower-confidence',
                })
                savedIds.push(after.id)
                continue
              }

              if (existing) {
                const before = cloneInstinct(existing)
                stmtDelete.run(existing.id)
                byId.delete(existing.id)
                candidate.updatedAt = nowIso
                this.runUpsert(stmtUpsert, candidate)
                byId.set(candidate.id, candidate)
                byKey.set(key, candidate)
                batchAudits.push({
                  op: 'replace',
                  id: candidate.id,
                  scope: candidate.scope,
                  projectId: candidate.projectId,
                  before,
                  after: cloneInstinct(candidate),
                  reason: 'higher-confidence-replacement',
                })
                savedIds.push(candidate.id)
                continue
              }

              candidate.updatedAt = nowIso
              this.runUpsert(stmtUpsert, candidate)
              byId.set(candidate.id, candidate)
              byKey.set(key, candidate)
              batchAudits.push({
                op: 'save',
                id: candidate.id,
                scope: candidate.scope,
                projectId: candidate.projectId,
                after: cloneInstinct(candidate),
                reason: 'new-instinct',
              })
              savedIds.push(candidate.id)
            }
          })
          runBatch()
        })
      })
    }

    this.appendAuditBatch([...rejectedAudits, ...batchAudits])
    return savedIds
  }

  private lockRoot(): string {
    return join(this.baseDir, '.locks')
  }

  private dbPath(): string {
    return join(this.baseDir, 'instincts.db')
  }

  private withDb<T>(fn: (db: Database.Database) => T): T {
    if (!existsSync(this.baseDir)) mkdirSync(this.baseDir, { recursive: true })
    const db = new Database(this.dbPath())
    try {
      db.pragma('journal_mode = WAL')
      db.pragma('busy_timeout = 5000')
      db.exec(INSTINCT_SCHEMA)
      return fn(db)
    } finally {
      db.close()
    }
  }

  private importYamlIfPresent(db: Database.Database): void {
    if (!existsSync(this.baseDir)) return
    const files = this.listYamlFiles()
    if (files.length === 0) return

    const existsStmt = db.prepare('SELECT 1 FROM cortex_instincts WHERE id = ?')
    const upsertStmt = this.prepareUpsert(db)

    const run = db.transaction(() => {
      for (const file of files) {
        const parsed = this.parseInstinctFile(file)
        if (!parsed || !parsed.id) continue
        if (existsStmt.get(parsed.id)) continue
        const normalized = this.normalizeForSave(parsed)
        this.runUpsert(upsertStmt, normalized)
      }
    })
    run()
  }

  private prepareUpsert(db: Database.Database): Database.Statement {
    return db.prepare(`
      INSERT INTO cortex_instincts
        (id, trigger, confidence, domain, source, scope, project_id, action, evidence, observations, applied_count, hit_rate, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        trigger = excluded.trigger,
        confidence = excluded.confidence,
        domain = excluded.domain,
        source = excluded.source,
        scope = excluded.scope,
        project_id = excluded.project_id,
        action = excluded.action,
        evidence = excluded.evidence,
        observations = excluded.observations,
        applied_count = excluded.applied_count,
        hit_rate = excluded.hit_rate,
        updated_at = excluded.updated_at
    `)
  }

  private runUpsert(stmt: Database.Statement, instinct: Instinct): void {
    stmt.run(
      instinct.id,
      instinct.trigger,
      instinct.confidence,
      instinct.domain,
      instinct.source,
      instinct.scope,
      instinct.projectId ?? null,
      instinct.action,
      JSON.stringify(instinct.evidence ?? []),
      instinct.observations,
      instinct.appliedCount,
      instinct.hitRate,
      instinct.createdAt,
      instinct.updatedAt,
    )
  }

  private saveCritical(candidate: Instinct): string {
    const existing = this.findByKey(candidate.trigger, candidate.scope, candidate.projectId)
    if (existing && existing.confidence >= candidate.confidence) {
      const before = cloneInstinct(existing)
      const after = this.normalizeForSave({
        ...existing,
        observations: existing.observations + candidate.observations,
        updatedAt: new Date().toISOString(),
      })
      this.persistInstinct(after)
      this.appendAudit({
        op: 'save',
        id: after.id,
        scope: after.scope,
        projectId: after.projectId,
        before,
        after: cloneInstinct(after),
        reason: 'dedup-merge-lower-confidence',
      })
      return after.id
    }

    if (existing) {
      const before = cloneInstinct(existing)
      this.removeInstinctRecord(existing.id)
      candidate.updatedAt = new Date().toISOString()
      this.persistInstinct(candidate)
      this.appendAudit({
        op: 'replace',
        id: candidate.id,
        scope: candidate.scope,
        projectId: candidate.projectId,
        before,
        after: cloneInstinct(candidate),
        reason: 'higher-confidence-replacement',
      })
      return candidate.id
    }

    candidate.updatedAt = new Date().toISOString()
    this.persistInstinct(candidate)
    this.appendAudit({
      op: 'save',
      id: candidate.id,
      scope: candidate.scope,
      projectId: candidate.projectId,
      after: cloneInstinct(candidate),
      reason: 'new-instinct',
    })
    return candidate.id
  }

  private persistInstinct(instinct: Instinct): void {
    this.withDb(db => {
      const stmt = this.prepareUpsert(db)
      this.runUpsert(stmt, instinct)
    })
  }

  exportYamlBackup(): number {
    const all = this.loadAll()
    for (const item of all) {
      this.writeInstinctFile(item)
    }
    return all.length
  }

  loadAll(): Instinct[] {
    if (!existsSync(this.baseDir)) return []
    return this.withDb(db => {
      this.importYamlIfPresent(db)
      const rows = db.prepare('SELECT * FROM cortex_instincts ORDER BY confidence DESC').all() as InstinctRow[]
      return rows.map(rowToInstinct)
    })
  }

  query(options: {
    minConfidence?: number
    domain?: string
    scope?: 'project' | 'global'
    projectId?: string
  }): Instinct[] {
    if (!existsSync(this.baseDir)) return []
    return this.withDb(db => {
      this.importYamlIfPresent(db)
      const conditions: string[] = ['1=1']
      const params: unknown[] = []
      if (options.minConfidence !== undefined) {
        conditions.push('confidence >= ?')
        params.push(options.minConfidence)
      }
      if (options.domain) {
        conditions.push('domain = ?')
        params.push(options.domain)
      }
      if (options.scope) {
        conditions.push('scope = ?')
        params.push(options.scope)
      }
      const rows = db
        .prepare(`SELECT * FROM cortex_instincts WHERE ${conditions.join(' AND ')} ORDER BY confidence DESC`)
        .all(...params) as InstinctRow[]
      let instincts = rows.map(rowToInstinct)
      if (options.projectId) {
        instincts = instincts.filter(i => !i.projectId || i.projectId === options.projectId)
      }
      return instincts
    })
  }

  queryWithDecay(options: {
    minEffectiveConfidence?: number
    halfLifeDays?: number
    nowMs?: number
    domain?: string
  } = {}): Array<Instinct & { effectiveConfidence: number }> {
    const halfLife = options.halfLifeDays ?? 30
    const nowMs = options.nowMs ?? Date.now()
    const threshold = options.minEffectiveConfidence ?? 0
    return this.query({ domain: options.domain })
      .map(item => ({ ...item, effectiveConfidence: effectiveConfidence(item, halfLife, nowMs) }))
      .filter(item => item.effectiveConfidence >= threshold)
      .sort((a, b) => b.effectiveConfidence - a.effectiveConfidence)
  }

  getInjectionInstincts(projectId?: string, options: InjectionInstinctOptions = {}): Instinct[] {
    const minConfidence = options.minConfidence ?? 0.7
    const scopedProject = projectId?.trim()
    const inScope = (instinct: Instinct) =>
      instinct.scope === 'global'
      || !instinct.projectId
      || Boolean(scopedProject && instinct.projectId === scopedProject)

    const strong = this.query({ minConfidence }).filter(inScope)
    if (strong.length > 0 || !options.allowModerateFallback) return strong

    const fallbackMinConfidence = options.fallbackMinConfidence ?? 0.5
    const fallbackMinObservations = options.fallbackMinObservations ?? 3
    const fallbackLimit = options.fallbackLimit ?? 3
    return this.query({ minConfidence: fallbackMinConfidence })
      .filter(inScope)
      .filter(instinct =>
        instinct.confidence < minConfidence
        && instinct.observations >= fallbackMinObservations,
      )
      .slice(0, fallbackLimit)
  }

  findByTrigger(trigger: string): Instinct | null {
    return this.findByKey(trigger)
  }

  findByKey(trigger: string, scope?: Instinct['scope'], projectId?: string): Instinct | null {
    const normalizedTrigger = normalizeInstinctTrigger(trigger)
    const normalizedProjectId = projectId?.trim() || undefined
    if (!normalizedTrigger) return null

    if (scope) {
      const scoped = this.findById(deriveScopedInstinctId(normalizedTrigger, scope, normalizedProjectId))
      if (scoped) return scoped
    }

    return this.loadAll().find(instinct => {
      if (normalizeInstinctTrigger(instinct.trigger) !== normalizedTrigger) return false
      if (scope && instinct.scope !== scope) return false
      if (normalizedProjectId !== undefined) return (instinct.projectId ?? '') === normalizedProjectId
      if (scope === 'project') return !instinct.projectId
      return true
    }) ?? null
  }

  findById(id: string): Instinct | null {
    if (!existsSync(this.baseDir)) return null
    return this.withDb(db => {
      this.importYamlIfPresent(db)
      const row = db.prepare('SELECT * FROM cortex_instincts WHERE id = ?').get(id) as InstinctRow | undefined
      return row ? rowToInstinct(row) : null
    })
  }

  delete(id: string): boolean {
    const instinct = this.findById(id)
    if (!instinct) return false

    const before = cloneInstinct(instinct)
    try {
      const removed = this.removeInstinctRecord(id)
      if (!removed) return false
      this.appendAudit({
        op: 'delete',
        id,
        scope: before.scope,
        projectId: before.projectId,
        before,
        reason: 'delete',
      })
      return true
    } catch (err) {
      logger.warn({ err, id }, 'Failed to delete instinct')
      return false
    }
  }

  recordApplication(id: string, success: boolean): void {
    const instinct = this.findById(id)
    if (!instinct) return

    const before = cloneInstinct(instinct)
    if (success) {
      instinct.appliedCount++
    }
    instinct.hitRate = computeHitRate(instinct.appliedCount, instinct.observations)
    instinct.updatedAt = new Date().toISOString()

    const after = this.normalizeForSave(instinct)
    this.persistInstinct(after)
    this.appendAudit({
      op: 'apply',
      id,
      scope: after.scope,
      projectId: after.projectId,
      before,
      after: cloneInstinct(after),
      reason: success ? 'application-succeeded' : 'application-failed',
    })
  }

  history(id?: string): InstinctAuditEntry[] {
    const auditPath = this.auditPath()
    if (!existsSync(auditPath)) return []
    try {
      return readFileSync(auditPath, 'utf-8')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean)
        .map(line => {
          try { return JSON.parse(line) as InstinctAuditEntry } catch { return null }
        })
        .filter((entry): entry is InstinctAuditEntry => Boolean(entry))
        .filter(entry => !id || entry.id === id)
    } catch (err) {
      logger.warn({ err }, 'Failed to read instinct audit history')
      return []
    }
  }

  restore(auditId: string): boolean {
    const entry = this.history().find(item => item.auditId === auditId)
    if (!entry) return false

    const current = entry.id ? this.findById(entry.id) : null
    if (entry.before) {
      this.persistInstinct(entry.before)
      this.appendAudit({
        op: 'restore',
        id: entry.before.id,
        scope: entry.before.scope,
        projectId: entry.before.projectId,
        before: current ? cloneInstinct(current) : undefined,
        after: cloneInstinct(entry.before),
        reason: `restore:${entry.auditId}`,
      })
      return true
    }

    if (entry.after) {
      const before = this.findById(entry.after.id)
      const removed = this.removeInstinctRecord(entry.after.id)
      this.appendAudit({
        op: 'restore',
        id: entry.after.id,
        scope: entry.after.scope,
        projectId: entry.after.projectId,
        before: before ? cloneInstinct(before) : undefined,
        reason: `restore:${entry.auditId}`,
      })
      return removed
    }

    return false
  }

  stats(): { total: number; byDomain: Record<string, number>; byConfidence: Record<string, number> } {
    const all = this.loadAll()
    const byDomain: Record<string, number> = {}
    const byConfidence: Record<string, number> = {
      'near-certain (0.9)': 0,
      'strong (0.7)': 0,
      'moderate (0.5)': 0,
      'tentative (0.3)': 0,
    }

    for (const i of all) {
      byDomain[i.domain] = (byDomain[i.domain] ?? 0) + 1
      if (i.confidence >= 0.9) byConfidence['near-certain (0.9)']++
      else if (i.confidence >= 0.7) byConfidence['strong (0.7)']++
      else if (i.confidence >= 0.5) byConfidence['moderate (0.5)']++
      else byConfidence['tentative (0.3)']++
    }

    return { total: all.length, byDomain, byConfidence }
  }

  repairIntegrity(): InstinctRepairReport {
    const report: InstinctRepairReport = { scanned: 0, repaired: [], skipped: [] }
    // Check raw YAML files if any exist (preserves un-normalized hitRate detection), then DB rows
    const seenIds = new Set<string>()
    const candidates: Instinct[] = []
    for (const yamlPath of this.listYamlFiles()) {
      const parsed = this.parseInstinctFile(yamlPath)
      if (parsed) {
        seenIds.add(parsed.id)
        candidates.push(parsed)
      }
    }
    for (const item of this.loadAll()) {
      if (!seenIds.has(item.id)) candidates.push(item)
    }

    for (const instinct of candidates) {
      report.scanned++
      const before = cloneInstinct(instinct)
      const after = this.normalizeForSave(instinct)
      const validation = validateInstinct(after)
      if (!validation.ok) {
        report.skipped.push({ id: instinct.id || 'unknown', reasons: validation.reasons })
        continue
      }
      if (!instinctChanged(before, after)) continue

      this.persistInstinct(after)
      if (this.locateInstinctFile(after.id)) {
        this.writeInstinctFile(after)
      }
      this.appendAudit({
        op: 'repair',
        id: after.id,
        scope: after.scope,
        projectId: after.projectId,
        before,
        after: cloneInstinct(after),
        reason: 'integrity-normalize',
      })
      report.repaired.push(after.id)
    }
    return report
  }

  private normalizeForSave(instinct: Instinct): Instinct {
    const observations = normalizeCount(instinct.observations)
    const appliedCount = normalizeCount(instinct.appliedCount)
    return {
      ...instinct,
      trigger: normalizeInstinctTrigger(instinct.trigger ?? ''),
      action: (instinct.action ?? '').trim(),
      projectId: instinct.projectId?.trim() || undefined,
      scope: instinct.scope ?? 'project',
      observations,
      appliedCount,
      hitRate: computeHitRate(appliedCount, observations),
    }
  }

  private listYamlFiles(): string[] {
    if (!existsSync(this.baseDir)) return []
    const files: string[] = []
    try {
      for (const entry of readdirSync(this.baseDir)) {
        const full = join(this.baseDir, entry)
        if (!entry.endsWith('.yaml') && existsSync(full) && !entry.startsWith('.')) {
          try {
            for (const f of readdirSync(full)) {
              if (f.endsWith('.yaml')) files.push(join(full, f))
            }
          } catch {
            // skip non-dir
          }
        } else if (entry.endsWith('.yaml')) {
          files.push(full)
        }
      }
    } catch {
      // ignore
    }
    return files
  }

  private writeInstinctFile(instinct: Instinct): void {
    const domainDir = join(this.baseDir, instinct.domain)
    if (!existsSync(domainDir)) mkdirSync(domainDir, { recursive: true })

    const filePath = join(domainDir, `${instinct.id}.yaml`)
    const yaml = this.serializeInstinct(instinct)
    writeFileSync(filePath, yaml, 'utf-8')
  }

  private locateInstinctFile(id: string): string | null {
    if (!existsSync(this.baseDir)) return null

    try {
      for (const entry of readdirSync(this.baseDir)) {
        const full = join(this.baseDir, entry)
        if (existsSync(full) && !entry.startsWith('.') && !entry.endsWith('.yaml')) {
          const filePath = join(full, `${id}.yaml`)
          if (existsSync(filePath)) return filePath
        }
      }
    } catch (err) {
      logger.warn({ err, id }, 'Failed to locate instinct file')
    }

    const flatPath = join(this.baseDir, `${id}.yaml`)
    return existsSync(flatPath) ? flatPath : null
  }

  private removeInstinctRecord(id: string): boolean {
    let removedDb = false
    if (existsSync(this.baseDir)) {
      removedDb = this.withDb(db => {
        const res = db.prepare('DELETE FROM cortex_instincts WHERE id = ?').run(id)
        return res.changes > 0
      })
    }
    const filePath = this.locateInstinctFile(id)
    if (filePath) {
      unlinkSync(filePath)
      return true
    }
    return removedDb
  }

  private auditPath(): string {
    return join(this.baseDir, '.audit.jsonl')
  }

  private appendAudit(input: Omit<InstinctAuditEntry, 'auditId' | 'ts'>): InstinctAuditEntry {
    const [entry] = this.appendAuditBatch([input])
    return entry!
  }

  private appendAuditBatch(inputs: Array<Omit<InstinctAuditEntry, 'auditId' | 'ts'>>): InstinctAuditEntry[] {
    if (inputs.length === 0) return []
    if (!existsSync(this.baseDir)) mkdirSync(this.baseDir, { recursive: true })
    const nowIso = new Date().toISOString()
    const entries: InstinctAuditEntry[] = inputs.map(input => ({
      auditId: `audit-${Date.now()}-${randomUUID().slice(0, 8)}`,
      ts: nowIso,
      ...input,
    }))
    const payload = entries.map(entry => JSON.stringify(entry)).join('\n') + '\n'
    writeFileSync(this.auditPath(), payload, { encoding: 'utf-8', flag: 'a' })
    return entries
  }

  private serializeInstinct(instinct: Instinct): string {
    const frontmatter = [
      `id: ${instinct.id}`,
      `trigger: "${instinct.trigger.replace(/"/g, '\\"')}"`,
      `confidence: ${instinct.confidence}`,
      `domain: ${instinct.domain}`,
      `source: "${instinct.source}"`,
      `scope: ${instinct.scope}`,
      `project_id: ${instinct.projectId ?? ''}`,
      `observations: ${instinct.observations}`,
      `applied_count: ${instinct.appliedCount}`,
      `hit_rate: ${instinct.hitRate.toFixed(2)}`,
      `created_at: ${instinct.createdAt}`,
      `updated_at: ${instinct.updatedAt}`,
    ].join('\n')

    const evidence = instinct.evidence.map(e => `  - "${e}"`).join('\n')

    return [
      '---',
      frontmatter,
      '---',
      '',
      instinct.action,
      '',
      '## Evidence',
      evidence,
      '',
    ].join('\n')
  }

  private parseInstinctFile(filePath: string): Instinct | null {
    try {
      const raw = readFileSync(filePath, 'utf-8')
      const fmMatch = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
      if (!fmMatch) return null

      const frontmatter = fmMatch[1]
      const body = fmMatch[2] ?? ''
      const parsedBody = parseInstinctBody(body)

      const getYamlVal = (key: string): string => {
        const m = frontmatter.match(new RegExp(`^${key}:[^\\S\\r\\n]*([^\\r\\n]*)$`, 'm'))
        return m ? m[1].trim().replace(/^"(.*)"$/, '$1') : ''
      }

      return {
        id: getYamlVal('id'),
        trigger: getYamlVal('trigger'),
        confidence: parseFloat(getYamlVal('confidence')) || 0.3,
        domain: getYamlVal('domain') || 'general',
        source: getYamlVal('source'),
        scope: (getYamlVal('scope') as 'project' | 'global') || 'project',
        projectId: getYamlVal('project_id') || undefined,
        action: parsedBody.action,
        evidence: parsedBody.evidence,
        observations: parseInt(getYamlVal('observations'), 10) || 0,
        createdAt: getYamlVal('created_at') || new Date().toISOString(),
        updatedAt: getYamlVal('updated_at') || new Date().toISOString(),
        appliedCount: parseInt(getYamlVal('applied_count'), 10) || 0,
        hitRate: parseFloat(getYamlVal('hit_rate')) || 0,
      }
    } catch (err) {
      logger.warn({ err, path: filePath }, 'Failed to parse instinct file')
      return null
    }
  }
}

function rowToInstinct(row: InstinctRow): Instinct {
  let evidence: string[] = []
  try {
    evidence = JSON.parse(row.evidence) as string[]
  } catch {
    evidence = []
  }
  return {
    id: row.id,
    trigger: row.trigger,
    confidence: row.confidence,
    domain: row.domain,
    source: row.source,
    scope: (row.scope === 'global' ? 'global' : 'project'),
    projectId: row.project_id || undefined,
    action: row.action,
    evidence,
    observations: row.observations,
    appliedCount: row.applied_count,
    hitRate: row.hit_rate,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function cloneInstinct(instinct: Instinct): Instinct {
  return {
    ...instinct,
    evidence: [...instinct.evidence],
  }
}

function normalizeCount(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0
}

function computeHitRate(appliedCount: number, observations: number): number {
  if (!Number.isFinite(appliedCount) || !Number.isFinite(observations) || observations <= 0) return 0
  return Math.max(0, Math.min(1, appliedCount / observations))
}

function parseInstinctBody(body: string): { action: string; evidence: string[] } {
  const normalized = body.replace(/\r\n/g, '\n')
  const evidenceMatch = normalized.match(/^## Evidence\s*$/m)
  if (!evidenceMatch || evidenceMatch.index === undefined) {
    return { action: normalized.trim(), evidence: [] }
  }

  const action = normalized.slice(0, evidenceMatch.index).trim()
  const evidenceBlock = normalized.slice(evidenceMatch.index + evidenceMatch[0].length)
  const evidence = evidenceBlock
    .split('\n')
    .map(line => line.trim())
    .map(line => line.match(/^-\s*"?(.+?)"?$/)?.[1]?.trim() ?? '')
    .filter(Boolean)

  return { action, evidence }
}

function instinctChanged(before: Instinct, after: Instinct): boolean {
  return JSON.stringify({
    trigger: before.trigger,
    action: before.action,
    projectId: before.projectId,
    scope: before.scope,
    observations: before.observations,
    appliedCount: before.appliedCount,
    hitRate: before.hitRate,
    evidence: before.evidence,
  }) !== JSON.stringify({
    trigger: after.trigger,
    action: after.action,
    projectId: after.projectId,
    scope: after.scope,
    observations: after.observations,
    appliedCount: after.appliedCount,
    hitRate: after.hitRate,
    evidence: after.evidence,
  })
}
