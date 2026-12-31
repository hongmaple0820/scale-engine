import { describe, expect, it, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { EventBus } from '../../src/core/eventBus.js'
import { SQLiteKnowledgeBase } from '../../src/knowledge/SQLiteKnowledgeBase.js'
import { TfidfIndex } from '../../src/knowledge/TfidfIndex.js'
import { MemoryBrain } from '../../src/memory/MemoryBrain.js'
import { compileContext } from '../../src/context/ContextCompiler.js'
import { InstinctStore, effectiveConfidence, proposeShieldPromotion } from '../../src/cortex/InstinctStore.js'
import { reviewInstinctCandidates } from '../../src/cortex/InstinctCandidateReview.js'
import { PolicyCompiler } from '../../src/shield/PolicyCompiler.js'
import { TaskDependencyGraph } from '../../src/workflow/TaskDependencyGraph.js'
import { execFileSync } from 'node:child_process'

const tempDirs: string[] = []
const closeables: Array<{ close: () => void }> = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (closeables.length > 0) {
    try {
      closeables.pop()?.close()
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // ignore Windows handle timing on cleanup
    }
  }
})

describe('Wave 3 storage & core algorithms', () => {
  it('SQLiteKnowledgeBase uses FTS5/BM25 and CJK bigrams for accurate fast recall', async () => {
    const dir = makeTempDir('wave3-kb-')
    const kb = new SQLiteKnowledgeBase(new EventBus(), { dbPath: join(dir, 'kb.sqlite') })
    closeables.push(kb)

    await kb.add({
      type: 'pattern',
      title: 'SQLite WAL Checkpoint Optimization',
      tags: ['sqlite', 'performance'],
      contentRef: 'Enable WAL journal mode and prepared statements to prevent Windows EBUSY.',
    })
    await kb.add({
      type: 'lesson',
      title: '中文分词检索与双字切分索引',
      tags: ['搜索', '知识库'],
      contentRef: '使用 CJK bigram 与 SQLite FTS5 BM25 加速中文语义召回。',
    })
    for (let i = 0; i < 60; i++) {
      await kb.add({
        type: 'fact',
        title: `Background note ${i}`,
        tags: ['misc'],
        contentRef: `Unrelated telemetry record number ${i} about network latency`,
      })
    }

    const enHits = await kb.recallByVector('WAL prepared statements', 3)
    expect(enHits[0]?.title).toContain('SQLite WAL')

    const cjkHits = await kb.recallByVector('中文检索 知识库', 3)
    expect(cjkHits[0]?.title).toContain('中文分词检索')
  })

  it('TfidfIndex uses inverted postings with CJK bigrams and removes cleanly', () => {
    const idx = new TfidfIndex()
    idx.upsert('doc-1', '数据库事务并发控制与连接池优化')
    idx.upsert('doc-2', 'React rendering memoization and virtual scroll')
    idx.upsert('doc-3', 'Legacy XML soap serializer')

    expect(idx.search('连接池优化', 2)[0]?.id).toBe('doc-1')
    expect(idx.search('virtual scroll', 2)[0]?.id).toBe('doc-2')

    idx.remove('doc-1')
    expect(idx.search('连接池优化', 2).some(r => r.id === 'doc-1')).toBe(false)
  })

  it('MemoryBrain detects contradictions in O(N) via polarity bitmask + entity index and refines in buckets', () => {
    const dir = makeTempDir('wave3-brain-')
    const brain = new MemoryBrain({ projectDir: dir, dbPath: join(dir, 'brain.sqlite') })
    closeables.push(brain)

    brain.addNode({
      type: 'decision',
      layer: 'L2-policy',
      title: 'Always enable strict CSRF tokens on POST endpoints',
      summary: 'All API mutations require CSRF verification.',
      entities: ['csrf-token'],
      source: 'docs',
      evidencePaths: ['docs/security.md'],
      status: 'active',
      confidence: 0.9,
    })
    brain.addNode({
      type: 'decision',
      layer: 'L2-policy',
      title: 'Never require CSRF tokens on internal POST endpoints',
      summary: 'Disable CSRF checks for internal POST endpoints.',
      entities: ['csrf-token'],
      source: 'docs',
      evidencePaths: ['docs/api.md'],
      status: 'active',
      confidence: 0.85,
    })
    for (let i = 0; i < 4; i++) {
      brain.addNode({
        type: 'fact',
        layer: 'L1-trace',
        title: `Observed auth check ${i}`,
        summary: `Trace ${i}`,
        entities: ['auth-gate'],
        source: 'runtime-evidence',
        evidencePaths: [`evidence-${i}.json`],
        status: 'active',
        confidence: 0.78,
      })
    }

    const contra = brain.contradictions()
    expect(contra.count).toBeGreaterThanOrEqual(1)
    expect(contra.contradictions[0]?.entities).toContain('csrf-token')

    const refineReport = brain.refine({ minL1ForL2: 3 })
    expect(refineReport.extracted.L2Policies).toBeGreaterThanOrEqual(1)
  })

  it('ContextCompiler prioritizes high value-density items within tight token budgets', () => {
    const compiled = compileContext({
      task: 'Fix sqlite index lookup',
      level: 'M',
      files: ['src/knowledge/SQLiteKnowledgeBase.ts'],
      budget: 180,
      candidates: [
        {
          id: 'giant-doc',
          category: 'on-demand',
          estimatedTokens: 300,
          reason: 'Large handbook',
          paths: ['docs/handbook.md'],
        },
        {
          id: 'dense-target',
          category: 'evidence',
          estimatedTokens: 90,
          reason: 'sqlite index lookup target file',
          paths: ['src/knowledge/SQLiteKnowledgeBase.ts'],
        },
        {
          id: 'dense-helper',
          category: 'on-demand',
          estimatedTokens: 80,
          reason: 'sqlite helper',
          paths: ['src/knowledge/TfidfIndex.ts'],
        },
      ],
    })

    const includedIds = compiled.items.filter(i => i.included).map(i => i.id)
    expect(includedIds).toContain('dense-target')
    expect(includedIds).toContain('dense-helper')
    expect(includedIds).not.toContain('giant-doc')
  })

  it('InstinctStore supports SQLite persistence, confidence decay, queryWithDecay, and Shield promotions', () => {
    const dir = makeTempDir('wave3-cortex-')
    const store = new InstinctStore(dir)
    const oldDate = new Date(Date.now() - 60 * 86_400_000).toISOString()
    const freshDate = new Date().toISOString()

    store.saveMany([
      {
        id: 'old-instinct',
        trigger: 'old manual migration',
        confidence: 0.5,
        domain: 'workflow',
        source: 'reflexion',
        scope: 'project',
        action: 'Run migration helper before schema updates',
        evidence: ['log-1'],
        observations: 4,
        appliedCount: 2,
        hitRate: 0.5,
        createdAt: oldDate,
        updatedAt: oldDate,
      },
      {
        id: 'strong-instinct',
        trigger: 'rm -rf protected path',
        confidence: 0.9,
        domain: 'security',
        source: 'reflexion',
        scope: 'project',
        action: 'Ensure recursive deletion is blocked outside scratch dirs',
        evidence: ['shield-1'],
        observations: 6,
        appliedCount: 5,
        hitRate: 0.83,
        createdAt: freshDate,
        updatedAt: freshDate,
      },
    ])

    const all = store.loadAll()
    expect(all.length).toBe(2)

    const oldItem = all.find(i => i.trigger === 'old manual migration')!
    const strongItem = all.find(i => i.trigger === 'rm -rf protected path')!
    const decayedOld = effectiveConfidence({ ...oldItem, confidence: 0.9, updatedAt: oldDate }, 30)
    expect(decayedOld).toBeLessThan(0.3)

    const active = store.queryWithDecay({ minEffectiveConfidence: 0.7 })
    expect(active.map(a => a.id)).toEqual([strongItem.id])

    const proposal = proposeShieldPromotion(active[0]!)
    expect(proposal?.id).toBe(`cortex-${strongItem.id}`)
    expect(proposal?.yamlRule).toBeDefined()

    // Single-transaction saveMany handles lower-confidence dedup merge & invalid items cleanly
    const batch = Array.from({ length: 100 }, (_, i) => ({
      id: `batch-${i}`,
      trigger: `batch pattern ${i}`,
      confidence: ([0.3, 0.5, 0.7, 0.9] as const)[i % 4]!,
      domain: 'workflow',
      source: 'bench',
      scope: 'project' as const,
      action: `Ensure batch verification check ${i} passes cleanly`,
      evidence: ['batch-e1'],
      observations: 2,
      appliedCount: 1,
      hitRate: 0.5,
      createdAt: freshDate,
      updatedAt: freshDate,
    }))
    const batchIds = store.saveMany([
      ...batch,
      {
        ...strongItem,
        confidence: 0.5,
        observations: 2,
      },
    ])
    expect(batchIds.length).toBe(101)
    expect(new Set(batchIds).size).toBe(101)
    expect(store.loadAll().length).toBe(102)
    expect(store.findById(batchIds[0]!)?.trigger).toBe('batch pattern 0')
    expect(store.findById(batchIds[99]!)?.trigger).toBe('batch pattern 99')
    expect(batchIds[100]).toBe(strongItem.id)
    const mergedStrong = store.findById(strongItem.id)!
    expect(mergedStrong.confidence).toBe(0.9)
    expect(mergedStrong.observations).toBe(8)
  })

  it('InstinctCandidateReview preserves resolved failure lessons when preserveResolvedLessons=true', () => {
    const now = new Date()
    const oldFail = new Date(now.getTime() - 2 * 86_400_000).toISOString()
    const laterPass = new Date(now.getTime() - 86_400_000).toISOString()
    const pattern = 'missing null check in gateway handler'
    const instId = `instinct-${createHash('sha256').update(pattern).digest('hex').slice(0, 10)}`

    const failObs = {
      timestamp: oldFail,
      sessionId: 's1',
      gateName: 'vitest',
      gateStatus: 'FAIL' as const,
      filePaths: ['src/guardrails/Gateway.ts'],
      errorPattern: pattern,
      rootCause: 'unchecked header',
      resolution: 'add guard before dereference',
      tokensUsed: 100,
      modelUsed: 'test-model',
    }
    const passObs = {
      timestamp: laterPass,
      sessionId: 's1',
      gateName: 'vitest',
      gateStatus: 'PASS' as const,
      filePaths: ['src/guardrails/Gateway.ts'],
      tokensUsed: 80,
      modelUsed: 'test-model',
    }

    const reviews = reviewInstinctCandidates(
      [
        {
          id: instId,
          trigger: pattern,
          confidence: 0.9,
          domain: 'reliability',
          source: 'failure-lesson',
          scope: 'project',
          action: 'Add null guard before dereferencing headers',
          evidence: ['resolution verified'],
          observations: 2,
          appliedCount: 1,
          hitRate: 0.5,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
      ],
      [
        {
          pattern,
          count: 2,
          observations: [failObs],
          rootCauses: ['unchecked header'],
          resolutions: ['add guard before dereference'],
        },
      ],
      [failObs, passObs],
      { now, preserveResolvedLessons: true },
    )

    expect(reviews[0]?.status).toBe('accepted')
  })

  it('PolicyCompiler parses complex YAML quotes, colons, comments, and snake_case keys via js-yaml', () => {
    const compiler = new PolicyCompiler()
    const parsed = compiler.parseYamlPolicy(`
version: 2
settings:
  block_mode: warn
  notify_on_block: false
rules:
  - id: protect-env
    description: "Block edits: secrets & tokens"
    hook_type: PreToolUse
    matcher: "Edit|Write"
    action: block
    conditions:
      - type: protected_path
        pattern: "**/.env*"
        message: "Do not modify: .env files"
        value: 100
`)
    expect(parsed.version).toBe(2)
    expect(parsed.settings?.blockMode).toBe('warn')
    expect(parsed.settings?.notifyOnBlock).toBe(false)
    expect(parsed.rules).toHaveLength(1)
    expect(parsed.rules[0]?.description).toBe('Block edits: secrets & tokens')
    expect(parsed.rules[0]?.conditions[0]?.message).toBe('Do not modify: .env files')
    expect(parsed.rules[0]?.conditions[0]?.value).toBe(100)
  })

  it('TaskDependencyGraph computes Kahn levels, longest path, and detects cycles with adjacency maps', () => {
    const graph = new TaskDependencyGraph()
    for (const id of ['A', 'B', 'C', 'D']) {
      graph.addTask({ taskId: id, title: id, status: 'planned', createdAt: new Date().toISOString() })
    }
    expect(graph.addDependency({ from: 'A', to: 'B', type: 'blocks', reason: 'step 1' }).ok).toBe(true)
    expect(graph.addDependency({ from: 'A', to: 'C', type: 'blocks', reason: 'step 1' }).ok).toBe(true)
    expect(graph.addDependency({ from: 'B', to: 'D', type: 'blocks', reason: 'step 2' }).ok).toBe(true)
    expect(graph.addDependency({ from: 'C', to: 'D', type: 'blocks', reason: 'step 2' }).ok).toBe(true)

    const topo = graph.topologicalSort()
    expect(topo.hasCycle).toBe(false)
    expect(topo.levels[0]).toEqual(['A'])
    expect(new Set(topo.levels[1])).toEqual(new Set(['B', 'C']))
    expect(topo.levels[2]).toEqual(['D'])
    expect(graph.summarize().longestPath).toBe(2)

    const cycleRes = graph.addDependency({ from: 'D', to: 'A', type: 'blocks', reason: 'cycle' })
    expect(cycleRes.ok).toBe(false)
    expect(cycleRes.error).toContain('cycle')
  })

  it('dist CLI scale ai-os plan --json --compact emits under 3 KB compact payload', () => {
    const out = execFileSync(
      'node',
      ['dist/api/cli.js', 'ai-os', 'plan', '--task', 'wave3 compact test', '--json', '--compact'],
      { encoding: 'utf-8', timeout: 30000 },
    )
    expect(out.length).toBeLessThan(3000)
    const parsed = JSON.parse(out)
    expect(parsed.task.task).toBe('wave3 compact test')
    expect(parsed.governance.effectiveMode).toBeTruthy()
  })
})
