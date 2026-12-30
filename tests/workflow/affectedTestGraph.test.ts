import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { safeRmSync } from '../helpers/fs.js'
import {
  buildDependencyGraph,
  extractModuleRefs,
  resolveAffectedTests,
} from '../../scripts/workflow/lib/affected-test-graph.mjs'

let dirs: string[] = []

afterEach(() => {
  for (const dir of dirs) safeRmSync(dir)
  dirs = []
})

function makeRepo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'scale-affected-graph-'))
  dirs.push(root)
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(root, ...rel.split('/'))
    mkdirSync(dirname(abs), { recursive: true })
    writeFileSync(abs, content, 'utf-8')
  }
  return root
}

describe('AffectedTestGraph — dependency extraction, caching & fail-closed resolution', () => {
  it('resolves direct, transitive, dynamic, and script-string references cleanly', () => {
    const root = makeRepo({
      'src/core/math.ts': 'export function add(a: number, b: number) { return a + b }\n',
      'src/workflow/calc.ts': 'import { add } from "../core/math.js"\nexport const sum = () => add(1, 2)\n',
      'src/workflow/unrelated.ts': 'export const noop = () => 0\n',
      'scripts/workflow/check-demo.mjs': 'console.log("ok")\n',
      'tests/workflow/calc.test.ts': 'import { sum } from "../../src/workflow/calc.js"\nconsole.log(sum())\n',
      'tests/workflow/dyn.test.ts': 'const m = () => import("../../src/core/math.js")\nconsole.log(m)\n',
      'tests/workflow/unrelated.test.ts': 'import { noop } from "../../src/workflow/unrelated.js"\nconsole.log(noop())\n',
      'tests/workflow/scriptRef.test.ts': 'const cmd = "scripts/workflow/check-demo.mjs"\nconsole.log(cmd)\n',
    })

    const cachePath = join(root, '.scale', 'cache', 'graph.json')
    const graph1 = buildDependencyGraph({ root, cachePath })
    expect(graph1.stats.cacheMisses).toBeGreaterThan(0)
    expect(existsSync(cachePath)).toBe(true)

    // Warm run should hit cache 100%
    const graph2 = buildDependencyGraph({ root, cachePath })
    expect(graph2.stats.cacheHits).toBe(graph2.stats.filesIndexed)
    expect(graph2.stats.cacheMisses).toBe(0)

    // Changing leaf core/math.ts triggers both direct dynamic importer and 2-hop transitive importer, NOT unrelated.test.ts
    const planMath = resolveAffectedTests({
      root,
      graph: graph2,
      changedFiles: ['src/core/math.ts'],
    })
    expect(planMath.mode).toBe('affected')
    expect(planMath.affectedTests).toEqual([
      'tests/workflow/calc.test.ts',
      'tests/workflow/dyn.test.ts',
    ])
    expect(planMath.trace['tests/workflow/dyn.test.ts']?.hop).toBe(1)
    expect(planMath.trace['tests/workflow/calc.test.ts']?.hop).toBe(2)

    // Changing scripts/workflow/check-demo.mjs hits scriptRef.test.ts via script-string reference
    const planScript = resolveAffectedTests({
      root,
      graph: graph2,
      changedFiles: ['scripts/workflow/check-demo.mjs'],
    })
    expect(planScript.affectedTests).toEqual(['tests/workflow/scriptRef.test.ts'])
  })

  it('uses symbol-aware barrel pruning on src/index.ts to avoid false fan-out while staying fail-closed on namespace imports', () => {
    const root = makeRepo({
      'src/a.ts': 'export const alpha = 1\n',
      'src/b.ts': 'export const beta = 2\n',
      'src/index.ts': 'export { alpha } from "./a.js"\nexport { beta } from "./b.js"\n',
      'tests/a.test.ts': 'import { alpha } from "../src/index.js"\nconsole.log(alpha)\n',
      'tests/b.test.ts': 'import { beta } from "@hongmaple0820/scale-engine"\nconsole.log(beta)\n',
      'tests/ns.test.ts': 'import * as scale from "../src/index.js"\nconsole.log(scale)\n',
    })

    const graph = buildDependencyGraph({ root, useCache: false })
    const planA = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['src/a.ts'],
    })

    // a.test.ts imports alpha (hit), ns.test.ts uses namespace * (fail-closed hit), b.test.ts only imports beta (pruned!)
    expect(planA.affectedTests).toEqual(['tests/a.test.ts', 'tests/ns.test.ts'])
  })

  it('never leaks non-test package consumers into affectedTests when src/index.ts is edited directly', () => {
    const root = makeRepo({
      'src/a.ts': 'export const alpha = 1\n',
      'src/index.ts': 'export { alpha } from "./a.js"\n',
      'packages/dsh-scale/src/plugin.ts': 'import { alpha } from "@hongmaple0820/scale-engine"\nexport const p = alpha\n',
      'tests/dsh/plugin.test.ts': 'import { p } from "../../packages/dsh-scale/src/plugin.js"\nconsole.log(p)\n',
      'tests/a.test.ts': 'import { alpha } from "../src/index.js"\nconsole.log(alpha)\n',
    })
    const graph = buildDependencyGraph({ root, useCache: false })
    const plan = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['src/index.ts'],
    })
    expect(plan.mode).toBe('affected')
    expect(plan.affectedTests).toEqual(['tests/a.test.ts', 'tests/dsh/plugin.test.ts'])
    expect(plan.affectedTests.every(f => f.startsWith('tests/') && f.endsWith('.test.ts'))).toBe(true)
  })

  it('fails closed to full-fallback when global config or test helper files change', () => {
    const root = makeRepo({
      'src/a.ts': 'export const a = 1\n',
      'tests/helpers/fs.ts': 'export const clean = () => {}\n',
      'tests/a.test.ts': 'import { a } from "../src/a.js"\nconsole.log(a)\n',
      'tests/b.test.ts': 'export const b = 2\n',
    })
    const graph = buildDependencyGraph({ root, useCache: false })

    const planConfig = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['vitest.config.ts'],
    })
    expect(planConfig.mode).toBe('full-fallback')
    expect(planConfig.affectedTests).toEqual(['tests/a.test.ts', 'tests/b.test.ts'])

    const planHelper = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['tests/helpers/fs.ts'],
    })
    expect(planHelper.mode).toBe('full-fallback')
  })

  it('ignores commented-out imports when extracting module refs', () => {
    const refs = extractModuleRefs(
      `// import { ghost } from './ghost.js'\n/* import { dead } from './dead.js' */\nimport { real } from './real.js'\n`,
      'src/sample.ts',
    )
    expect(refs.specifiers).toEqual(['./real.js'])
  })

  it('prevents phantom transitive fan-out across erased import-type boundaries while catching direct type consumers', () => {
    const root = makeRepo({
      'src/runtime/store.ts': 'export const record = () => 1\n',
      'src/runtime/engine.ts': 'import { record } from "./store.js"\nexport interface EnginePlan { ok: boolean }\nexport const run = () => record()\n',
      'src/workflow/router.ts': 'import type { EnginePlan } from "../runtime/engine.js"\nexport const route = (p: EnginePlan) => p.ok\n',
      'tests/runtime/engine.test.ts': 'import { run } from "../../src/runtime/engine.js"\nconsole.log(run())\n',
      'tests/workflow/router.test.ts': 'import { route } from "../../src/workflow/router.js"\nconsole.log(route({ ok: true }))\n',
      'tests/types/directType.test.ts': 'import type { EnginePlan } from "../../src/runtime/engine.js"\nexport const sample: EnginePlan = { ok: true }\n',
    })

    const graph = buildDependencyGraph({ root, useCache: false })
    expect(graph.stats.typeOnlyEdgesCount).toBeGreaterThanOrEqual(2)

    // Changing runtime/store.ts propagates to engine.test.ts, NOT across `import type` into router.test.ts
    const planStore = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['src/runtime/store.ts'],
    })
    expect(planStore.affectedTests).toEqual(['tests/runtime/engine.test.ts'])

    // Editing runtime/engine.ts directly DOES still catch directType.test.ts (hop=1)
    const planEngine = resolveAffectedTests({
      root,
      graph,
      changedFiles: ['src/runtime/engine.ts'],
    })
    expect(planEngine.affectedTests).toEqual([
      'tests/runtime/engine.test.ts',
      'tests/types/directType.test.ts',
    ])
  })

  it('selects tightly scoped tests on the real scale-engine repository for a focused module change', () => {
    const repoRoot = join(import.meta.dirname, '..', '..')
    const graph = buildDependencyGraph({ root: repoRoot, useCache: true })
    expect(graph.stats.totalTestFiles).toBeGreaterThanOrEqual(300)

    const plan = resolveAffectedTests({
      root: repoRoot,
      graph,
      changedFiles: ['src/workflow/WorkflowFacade.ts'],
    })
    expect(plan.mode).toBe('affected')
    expect(plan.affectedTests).toContain('tests/workflow/workflowFacade.test.ts')
    expect(plan.reductionPct).toBeGreaterThanOrEqual(90)
  })
})
