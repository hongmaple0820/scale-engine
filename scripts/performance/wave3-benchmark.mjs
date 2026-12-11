import { performance } from 'node:perf_hooks'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { EventBus } from '../../dist/core/eventBus.js'
import { SQLiteKnowledgeBase } from '../../dist/knowledge/SQLiteKnowledgeBase.js'
import { MemoryBrain } from '../../dist/memory/MemoryBrain.js'
import { TaskDependencyGraph } from '../../dist/workflow/TaskDependencyGraph.js'
import { PolicyCompiler } from '../../dist/shield/PolicyCompiler.js'
import { InstinctStore } from '../../dist/cortex/InstinctStore.js'

function msSince(t0) {
  return Number((performance.now() - t0).toFixed(2))
}

async function run() {
  const workDir = mkdtempSync(join(tmpdir(), 'wave3-bench-'))
  try {
    // 1. 1,000-node SQLiteKnowledgeBase FTS5/BM25 search (English + CJK)
    const kb = new SQLiteKnowledgeBase(new EventBus(), { dbPath: join(workDir, 'kb.sqlite') })
    const tKbInsert = performance.now()
    for (let i = 0; i < 1000; i++) {
      await kb.add({
        type: i % 2 === 0 ? 'pattern' : 'lesson',
        title: i === 777
          ? 'Distributed WAL Checkpoint Coordinator 中文双字索引'
          : `Architecture pattern ${i} service mesh telemetry`,
        tags: i === 777 ? ['sqlite', 'wal', '知识库'] : ['service', `tag-${i % 20}`],
        contentRef: i === 777
          ? 'Use SQLite FTS5 with CJK bigrams for sub-10ms knowledge recall.'
          : `Standard operational procedure entry #${i} covering retry and backoff budgets.`,
      })
    }
    const kbInsertMs = msSince(tKbInsert)

    const tKbEn = performance.now()
    const enHits = await kb.recallByVector('WAL checkpoint coordinator', 5)
    const kbSearchEnMs = msSince(tKbEn)

    const tKbCjk = performance.now()
    const cjkHits = await kb.recallByVector('中文双字索引 知识库', 5)
    const kbSearchCjkMs = msSince(tKbCjk)
    kb.close()

    // 2. 1,000-node MemoryBrain contradictions() + refine()
    const brain = new MemoryBrain({ projectDir: workDir, dbPath: join(workDir, 'brain.sqlite') })
    for (let i = 0; i < 1000; i++) {
      const entity = `svc-${i % 100}`
      brain.addNode({
        type: i % 3 === 0 ? 'decision' : 'fact',
        layer: i < 800 ? 'L1-trace' : 'L2-policy',
        title: i % 2 === 0 ? `Always enforce policy for ${entity}` : `Never enforce policy for ${entity}`,
        summary: `Benchmark observation ${i} on ${entity}`,
        entities: [entity],
        source: 'docs',
        evidencePaths: [`docs/svc-${i}.md`],
        status: 'active',
        confidence: 0.78,
      })
    }
    const tContra = performance.now()
    const contraReport = brain.contradictions()
    const brainContradictionsMs = msSince(tContra)

    const tRefine = performance.now()
    const refineReport = brain.refine({ minL1ForL2: 3, minL2ForL3: 3, limit: 20 })
    const brainRefineMs = msSince(tRefine)
    brain.close()

    // 3. 500-node TaskDependencyGraph DAG topological sort + summarize
    const dag = new TaskDependencyGraph({ maxTasks: 600 })
    const nowIso = new Date().toISOString()
    for (let i = 0; i < 500; i++) {
      dag.addTask({ taskId: `T-${i}`, title: `Task ${i}`, status: i < 50 ? 'done' : 'planned', createdAt: nowIso })
    }
    const tDagBuild = performance.now()
    for (let i = 1; i < 500; i++) {
      dag.addDependency({ from: `T-${Math.floor((i - 1) / 2)}`, to: `T-${i}`, type: 'blocks', reason: 'tree' })
    }
    const topo = dag.topologicalSort()
    const summary = dag.summarize()
    const dag500Ms = msSince(tDagBuild)

    // 4. PolicyCompiler YAML parse x 100
    const compiler = new PolicyCompiler()
    const sampleYaml = `
version: 2
settings:
  block_mode: strict
rules:
  - id: r1
    description: "Guard env: secrets"
    hook_type: PreToolUse
    matcher: "Edit|Write"
    action: block
    conditions:
      - type: protected_path
        pattern: "**/.env*"
        message: "Forbidden edit"
`
    const tYaml = performance.now()
    for (let i = 0; i < 100; i++) compiler.parseYamlPolicy(sampleYaml)
    const yamlParse100Ms = msSince(tYaml)

    // 5. InstinctStore SQLite saveMany(200) + queryWithDecay()
    const cortex = new InstinctStore(join(workDir, 'instincts'))
    const levels = [0.3, 0.5, 0.7, 0.9]
    const batch = Array.from({ length: 200 }, (_, i) => ({
      id: `inst-${i}`,
      trigger: `trigger pattern ${i}`,
      confidence: levels[i % 4],
      domain: i % 2 === 0 ? 'workflow' : 'testing',
      source: 'bench',
      scope: 'project',
      action: `Ensure verification check ${i} passes before commit`,
      evidence: ['e1'],
      observations: 3 + (i % 5),
      appliedCount: 1,
      hitRate: 0.25,
      createdAt: nowIso,
      updatedAt: nowIso,
    }))
    const tCortex = performance.now()
    cortex.saveMany(batch)
    const decayed = cortex.queryWithDecay({ minEffectiveConfidence: 0.75 })
    const cortexBatchMs = msSince(tCortex)

    console.log(JSON.stringify({
      benchmark: 'wave3-algorithms',
      kb1000InsertMs: kbInsertMs,
      kb1000FtsSearchEnMs: kbSearchEnMs,
      kb1000FtsSearchCjkMs: kbSearchCjkMs,
      kbTopEnTitle: enHits[0]?.title ?? null,
      kbTopCjkTitle: cjkHits[0]?.title ?? null,
      memoryBrain1000ContradictionsMs: brainContradictionsMs,
      contradictionsFound: contraReport.count,
      memoryBrain1000RefineMs: brainRefineMs,
      promotedToL2: refineReport.extracted.L2Policies,
      dag500BuildAndTopoMs: dag500Ms,
      dagLongestPath: summary.longestPath,
      dagHasCycle: topo.hasCycle,
      policyYaml100xParseMs: yamlParse100Ms,
      cortex200SaveAndDecayMs: cortexBatchMs,
      cortexActiveCount: decayed.length,
    }, null, 2))
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

run().catch(err => {
  console.error(err)
  process.exit(1)
})
