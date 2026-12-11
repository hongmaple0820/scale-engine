// SCALE Engine — SQLite Knowledge Base (FTS5 + BM25 + CJK Bigrams + Prepared Statements)

import Database from 'better-sqlite3'
import type { KnowledgeEntry, KnowledgeQuery } from '../artifact/types.js'
import type { IEventBus } from '../core/eventBus.js'
import type { IKnowledgeBase } from './KnowledgeBase.js'
import { TfidfIndex, tokenizeForSearch } from './TfidfIndex.js'
import { logger } from '../core/logger.js'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const KB_SCHEMA = `
CREATE TABLE IF NOT EXISTS knowledge_entries (
  id              TEXT PRIMARY KEY,
  type            TEXT NOT NULL,
  title           TEXT NOT NULL,
  tags            TEXT NOT NULL DEFAULT '[]',
  content_ref     TEXT NOT NULL DEFAULT '',
  embedding_id    TEXT,
  relevance       REAL NOT NULL DEFAULT 0.5,
  access_count    INTEGER NOT NULL DEFAULT 0,
  last_accessed   INTEGER,
  verified        INTEGER NOT NULL DEFAULT 0,
  verified_by     TEXT,
  verified_at     INTEGER,
  created_at      INTEGER NOT NULL,
  source_artifact TEXT
);

CREATE INDEX IF NOT EXISTS idx_kb_type ON knowledge_entries(type);
CREATE INDEX IF NOT EXISTS idx_kb_relevance ON knowledge_entries(relevance);
CREATE INDEX IF NOT EXISTS idx_kb_verified ON knowledge_entries(verified);
CREATE INDEX IF NOT EXISTS idx_kb_created ON knowledge_entries(created_at);
`

const KB_FTS_SCHEMA = `
CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
  id UNINDEXED,
  title,
  tags,
  content_ref,
  cjk_tokens
);
`

interface KBRow {
  id: string
  type: string
  title: string
  tags: string
  content_ref: string
  embedding_id: string | null
  relevance: number
  access_count: number
  last_accessed: number | null
  verified: number
  verified_by: string | null
  verified_at: number | null
  created_at: number
  source_artifact: string | null
}

function buildSearchableCjkTokens(text: string): string {
  return tokenizeForSearch(text).join(' ')
}

function buildFtsMatchQuery(query: string): string {
  const tokens = tokenizeForSearch(query)
    .map(t => t.replace(/[^a-z0-9\u3400-\u9fff_]/giu, ''))
    .filter(Boolean)
    .slice(0, 12)
  if (tokens.length === 0) return ''
  return tokens.map(t => `"${t}"`).join(' OR ')
}

export class SQLiteKnowledgeBase implements IKnowledgeBase {
  private db: Database.Database
  private seq = 0
  private ftsEnabled = false
  private tfidfFallback: TfidfIndex | null = null
  private stmtInsert: Database.Statement
  private stmtFtsInsert: Database.Statement | null = null
  private stmtGetById: Database.Statement
  private stmtUpdateHelpful: Database.Statement
  private stmtUpdateUseless: Database.Statement
  private stmtVerify: Database.Statement
  private stmtFtsSearch: Database.Statement | null = null

  constructor(
    private eventBus: IEventBus,
    opts: { dbPath?: string } = {},
  ) {
    const dbPath = opts.dbPath ?? '.scale/knowledge.db'
    mkdirSync(dirname(dbPath), { recursive: true })

    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('busy_timeout = 5000')
    this.db.exec(KB_SCHEMA)

    try {
      this.db.exec(KB_FTS_SCHEMA)
      this.ftsEnabled = true
    } catch (err) {
      logger.debug({ err }, 'SQLite FTS5 unavailable; falling back to inverted-index TfidfIndex')
      this.ftsEnabled = false
    }

    this.stmtInsert = this.db.prepare(`
      INSERT INTO knowledge_entries
        (id, type, title, tags, content_ref, embedding_id, relevance,
         access_count, last_accessed, verified, verified_by, verified_at,
         created_at, source_artifact)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.stmtGetById = this.db.prepare('SELECT * FROM knowledge_entries WHERE id = ?')
    this.stmtUpdateHelpful = this.db.prepare(
      'UPDATE knowledge_entries SET relevance = ?, access_count = ?, last_accessed = ? WHERE id = ?',
    )
    this.stmtUpdateUseless = this.db.prepare('UPDATE knowledge_entries SET relevance = ? WHERE id = ?')
    this.stmtVerify = this.db.prepare(
      'UPDATE knowledge_entries SET verified = 1, verified_by = ?, verified_at = ? WHERE id = ?',
    )

    if (this.ftsEnabled) {
      this.stmtFtsInsert = this.db.prepare(
        'INSERT INTO knowledge_fts (id, title, tags, content_ref, cjk_tokens) VALUES (?, ?, ?, ?, ?)',
      )
      this.stmtFtsSearch = this.db.prepare(
        'SELECT id, bm25(knowledge_fts) AS rank FROM knowledge_fts WHERE knowledge_fts MATCH ? ORDER BY rank ASC LIMIT ?',
      )
      this.backfillFtsIfNeeded()
    }

    const maxRow = this.db.prepare(
      'SELECT id FROM knowledge_entries ORDER BY created_at DESC LIMIT 1',
    ).get() as { id: string } | undefined
    if (maxRow) {
      const parts = maxRow.id.split('-')
      this.seq = parseInt(parts[parts.length - 1], 10) || 0
    }
  }

  private backfillFtsIfNeeded(): void {
    if (!this.ftsEnabled || !this.stmtFtsInsert) return
    const entryCount = (this.db.prepare('SELECT COUNT(*) as c FROM knowledge_entries').get() as { c: number }).c
    if (entryCount === 0) return
    const ftsCount = (this.db.prepare('SELECT COUNT(*) as c FROM knowledge_fts').get() as { c: number }).c
    if (ftsCount >= entryCount) return

    const rows = this.db.prepare(
      'SELECT id, title, tags, content_ref FROM knowledge_entries WHERE id NOT IN (SELECT id FROM knowledge_fts)',
    ).all() as Array<{ id: string; title: string; tags: string; content_ref: string }>
    if (rows.length === 0) return

    const insertMany = this.db.transaction(() => {
      for (const row of rows) {
        const cjkTokens = buildSearchableCjkTokens(`${row.title} ${row.tags} ${row.content_ref}`)
        this.stmtFtsInsert!.run(row.id, row.title, row.tags, row.content_ref, cjkTokens)
      }
    })
    insertMany()
  }

  async add(
    input: Omit<KnowledgeEntry, 'id' | 'createdAt' | 'accessCount' | 'relevance'>,
  ): Promise<KnowledgeEntry> {
    const entry: KnowledgeEntry = {
      ...input,
      id: this.generateId(),
      createdAt: Date.now(),
      accessCount: 0,
      relevance: 0.5,
    }
    const tagsJson = JSON.stringify(entry.tags)

    const runInsert = this.db.transaction(() => {
      this.stmtInsert.run(
        entry.id,
        entry.type,
        entry.title,
        tagsJson,
        entry.contentRef,
        entry.embeddingId ?? null,
        entry.relevance,
        entry.accessCount,
        entry.lastAccessed ?? null,
        entry.verified ? 1 : 0,
        entry.verifiedBy ?? null,
        entry.verifiedAt ?? null,
        entry.createdAt,
        entry.sourceArtifact ?? null,
      )
      if (this.ftsEnabled && this.stmtFtsInsert) {
        const cjkTokens = buildSearchableCjkTokens(`${entry.title} ${tagsJson} ${entry.contentRef}`)
        this.stmtFtsInsert.run(entry.id, entry.title, tagsJson, entry.contentRef, cjkTokens)
      }
    })
    runInsert()

    this.eventBus.emit('lesson.proposed', { lessonId: entry.id }, { artifactId: input.sourceArtifact })

    if (this.tfidfFallback) {
      const text = [entry.title, tagsJson, entry.contentRef].filter(Boolean).join(' ')
      this.tfidfFallback.upsert(entry.id, text)
    }

    return entry
  }

  async recall(query: KnowledgeQuery): Promise<KnowledgeEntry[]> {
    const conditions: string[] = ['1=1']
    const params: unknown[] = []

    if (query.type) {
      const types = Array.isArray(query.type) ? query.type : [query.type]
      conditions.push(`type IN (${types.map(() => '?').join(',')})`)
      params.push(...types)
    }

    if (query.tags && query.tags.length > 0) {
      for (const tag of query.tags) {
        conditions.push(`tags LIKE ?`)
        params.push(`%"${tag}"%`)
      }
    }

    if (query.minRelevance !== undefined) {
      conditions.push('relevance >= ?')
      params.push(query.minRelevance)
    }

    if (query.verifiedOnly) {
      conditions.push('verified = 1')
    }

    const limit = query.limit ?? 10
    const sql = `SELECT * FROM knowledge_entries WHERE ${conditions.join(' AND ')} ORDER BY relevance DESC LIMIT ?`
    params.push(limit)

    const rows = this.db.prepare(sql).all(...params) as KBRow[]
    return rows.map((r) => this.fromRow(r))
  }

  async recallByVector(text: string, topK: number): Promise<KnowledgeEntry[]> {
    if (this.ftsEnabled && this.stmtFtsSearch) {
      const matchQuery = buildFtsMatchQuery(text)
      if (matchQuery) {
        try {
          const hits = this.stmtFtsSearch.all(matchQuery, Math.max(1, topK)) as Array<{ id: string; rank: number }>
          if (hits.length > 0) {
            const placeholders = hits.map(() => '?').join(',')
            const rows = this.db
              .prepare(`SELECT * FROM knowledge_entries WHERE id IN (${placeholders})`)
              .all(...hits.map(h => h.id)) as KBRow[]
            const byId = new Map(rows.map(r => [r.id, r]))
            const entries: KnowledgeEntry[] = []
            for (const hit of hits) {
              const row = byId.get(hit.id)
              if (!row) continue
              const entry = this.fromRow(row)
              // bm25() returns negative scores (more negative = better match)
              const boost = Math.min(1, Math.max(0.05, 1 / (1 + Math.exp(hit.rank))))
              entry.relevance = Math.min(1, entry.relevance * (1 + boost))
              entries.push(entry)
            }
            if (entries.length > 0) return entries
          }
        } catch (err) {
          logger.debug({ err, text }, 'FTS5 search fallback triggered')
        }
      }
    }

    if (!this.tfidfFallback) {
      this.tfidfFallback = new TfidfIndex()
      const rows = this.db.prepare('SELECT id, title, tags, content_ref FROM knowledge_entries').all() as KBRow[]
      this.tfidfFallback.buildFromRows(rows)
    }

    const results = this.tfidfFallback.search(text, topK)
    if (results.length === 0) {
      return this.recall({ verifiedOnly: true, limit: topK })
    }

    const placeholders = results.map(() => '?').join(',')
    const rows = this.db
      .prepare(`SELECT * FROM knowledge_entries WHERE id IN (${placeholders})`)
      .all(...results.map(r => r.id)) as KBRow[]
    const byId = new Map(rows.map(r => [r.id, r]))
    const entries: KnowledgeEntry[] = []
    for (const { id, score } of results) {
      const row = byId.get(id)
      if (row) {
        const entry = this.fromRow(row)
        entry.relevance = Math.min(1, entry.relevance * (1 + score))
        entries.push(entry)
      }
    }
    return entries
  }

  async markHelpful(id: string, sessionId: string): Promise<void> {
    const row = this.stmtGetById.get(id) as KBRow | undefined
    if (!row) return

    const newRelevance = Math.min(1, row.relevance + 0.05)
    const newCount = row.access_count + 1
    const now = Date.now()

    this.stmtUpdateHelpful.run(newRelevance, newCount, now, id)
    this.eventBus.emit('lesson.helpful', { lessonId: id }, { sessionId })
  }

  async markUseless(id: string, sessionId: string): Promise<void> {
    const row = this.stmtGetById.get(id) as KBRow | undefined
    if (!row) return

    const newRelevance = Math.max(0.05, row.relevance - 0.1)
    this.stmtUpdateUseless.run(newRelevance, id)
    this.eventBus.emit('lesson.useless', { lessonId: id }, { sessionId })
  }

  async verify(id: string, verifiedBy: string): Promise<void> {
    const now = Date.now()
    const result = this.stmtVerify.run(verifiedBy, now, id)

    if (result.changes > 0) {
      this.eventBus.emit('lesson.approved', { lessonId: id, verifiedBy })
    }
  }

  async decay(): Promise<void> {
    const DAY = 24 * 60 * 60 * 1000
    const now = Date.now()
    const rows = this.db.prepare('SELECT id, relevance, last_accessed FROM knowledge_entries').all() as Array<{
      id: string
      relevance: number
      last_accessed: number | null
    }>

    const stmt = this.db.prepare('UPDATE knowledge_entries SET relevance = ? WHERE id = ?')
    const updateAll = this.db.transaction(() => {
      for (const row of rows) {
        const days = row.last_accessed ? (now - row.last_accessed) / DAY : 90
        const recency = Math.exp(-days / 30)
        const newRelevance = Math.max(0.05, row.relevance * 0.95 + recency * 0.05)
        stmt.run(newRelevance, row.id)
      }
    })
    updateAll()
  }

  close(): void {
    this.db.close()
  }

  stats(): { entryCount: number; verifiedCount: number; byType: Record<string, number> } {
    const entryCount = (this.db.prepare('SELECT COUNT(*) as c FROM knowledge_entries').get() as { c: number }).c
    const verifiedCount = (this.db.prepare('SELECT COUNT(*) as c FROM knowledge_entries WHERE verified = 1').get() as { c: number }).c
    const rows = this.db.prepare('SELECT type, COUNT(*) as c FROM knowledge_entries GROUP BY type').all() as { type: string; c: number }[]
    const byType: Record<string, number> = {}
    for (const r of rows) byType[r.type] = r.c
    return { entryCount, verifiedCount, byType }
  }

  private generateId(): string {
    this.seq = (this.seq + 1) % 10000
    return `KB-${Date.now()}-${this.seq.toString().padStart(4, '0')}`
  }

  private fromRow(row: KBRow): KnowledgeEntry {
    return {
      id: row.id,
      type: row.type as KnowledgeEntry['type'],
      title: row.title,
      tags: JSON.parse(row.tags) as string[],
      contentRef: row.content_ref,
      embeddingId: row.embedding_id ?? undefined,
      relevance: row.relevance,
      accessCount: row.access_count,
      lastAccessed: row.last_accessed ?? undefined,
      verified: row.verified === 1,
      verifiedBy: row.verified_by ?? undefined,
      verifiedAt: row.verified_at ?? undefined,
      createdAt: row.created_at,
      sourceArtifact: row.source_artifact ?? undefined,
    }
  }
}
