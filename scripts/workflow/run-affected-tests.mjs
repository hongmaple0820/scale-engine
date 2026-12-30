#!/usr/bin/env node
// SCALE Engine — Affected Test Graph Incremental Runner
// Computes the minimal safe set of Vitest test files impacted by local/branch changes
// and executes them via scripts/workflow/run-vitest.mjs (falling back to full suite on
// global config or test-harness edits).
//
// Usage:
//   node scripts/workflow/run-affected-tests.mjs
//   node scripts/workflow/run-affected-tests.mjs --plan-only --json
//   node scripts/workflow/run-affected-tests.mjs --files src/workflow/WorkflowFacade.ts
//   node scripts/workflow/run-affected-tests.mjs --base origin/master

import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import {
  buildDependencyGraph,
  detectChangedFiles,
  resolveAffectedTests,
} from './lib/affected-test-graph.mjs'

function parseArgs(argv) {
  const opts = {
    root: process.cwd(),
    base: '',
    files: [],
    planOnly: false,
    json: false,
    noCache: false,
    timeoutMs: 300_000,
    testTimeoutMs: 120_000,
    extraVitestArgs: [],
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--plan-only' || arg === '--dry-run') opts.planOnly = true
    else if (arg === '--json') opts.json = true
    else if (arg === '--no-cache') opts.noCache = true
    else if (arg === '--root' && argv[i + 1]) opts.root = resolve(argv[++i])
    else if (arg.startsWith('--root=')) opts.root = resolve(arg.slice('--root='.length))
    else if (arg === '--base' && argv[i + 1]) opts.base = argv[++i]
    else if (arg.startsWith('--base=')) opts.base = arg.slice('--base='.length)
    else if (arg === '--files' && argv[i + 1]) {
      opts.files.push(...argv[++i].split(',').map(s => s.trim()).filter(Boolean))
    } else if (arg.startsWith('--files=')) {
      opts.files.push(...arg.slice('--files='.length).split(',').map(s => s.trim()).filter(Boolean))
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      opts.timeoutMs = Number.parseInt(argv[++i], 10) || opts.timeoutMs
    } else if (arg.startsWith('--timeout-ms=')) {
      opts.timeoutMs = Number.parseInt(arg.slice('--timeout-ms='.length), 10) || opts.timeoutMs
    } else if (arg === '--testTimeout' && argv[i + 1]) {
      opts.testTimeoutMs = Number.parseInt(argv[++i], 10) || opts.testTimeoutMs
    } else if (arg.startsWith('--testTimeout=')) {
      opts.testTimeoutMs = Number.parseInt(arg.slice('--testTimeout='.length), 10) || opts.testTimeoutMs
    } else {
      opts.extraVitestArgs.push(arg)
    }
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  const totalStart = Date.now()
  const changedFiles = opts.files.length > 0
    ? opts.files
    : detectChangedFiles({ root: opts.root, base: opts.base })

  const graph = buildDependencyGraph({
    root: opts.root,
    useCache: !opts.noCache,
  })
  const plan = resolveAffectedTests({
    root: opts.root,
    changedFiles,
    graph,
  })

  if (opts.planOnly) {
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`)
    } else {
      console.log(`[affected-tests] mode=${plan.mode} | ${plan.reason}`)
      console.log(
        `[affected-tests] graph=${plan.graphStats.filesIndexed} files, ${plan.graphStats.edgesCount} edges (${plan.graphStats.buildMs}ms, cache ${plan.graphStats.cacheHits}/${plan.graphStats.filesIndexed})`,
      )
      for (const tf of plan.affectedTests) {
        const info = plan.trace[tf]
        console.log(`  - ${tf}${info ? ` (hop=${info.hop}, via=${info.via})` : ''}`)
      }
      if (plan.untestedSourceFiles.length > 0) {
        console.log(`[affected-tests] WARNING untested source files: ${plan.untestedSourceFiles.join(', ')}`)
      }
    }
    return
  }

  if (plan.mode === 'empty') {
    const payload = { ...plan, executed: false, exitCode: 0, runDurationMs: 0, totalDurationMs: Date.now() - totalStart }
    if (opts.json) process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
    else console.log(`[affected-tests] ${plan.reason} Skipping Vitest (0ms).`)
    return
  }

  const runVitestPath = join(opts.root, 'scripts', 'workflow', 'run-vitest.mjs')
  const runnerArgs = [
    runVitestPath,
    '--timeout-ms',
    String(plan.mode === 'full-fallback' ? Math.max(opts.timeoutMs, 1_200_000) : opts.timeoutMs),
    ...(plan.mode === 'affected' ? plan.affectedTests : []),
    `--testTimeout=${opts.testTimeoutMs}`,
    ...opts.extraVitestArgs,
  ]

  if (!opts.json) {
    console.log(`[affected-tests] mode=${plan.mode} | ${plan.reason}`)
    console.log(
      `[affected-tests] graph=${plan.graphStats.filesIndexed} files, ${plan.graphStats.edgesCount} edges (${plan.graphStats.buildMs}ms, cacheHits=${plan.graphStats.cacheHits})`,
    )
    if (plan.untestedSourceFiles.length > 0) {
      console.log(`[affected-tests] WARNING untested source files: ${plan.untestedSourceFiles.join(', ')}`)
    }
  }

  const runStart = Date.now()
  const res = spawnSync(process.execPath, runnerArgs, {
    cwd: opts.root,
    env: process.env,
    stdio: opts.json ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf-8',
  })
  const runDurationMs = Date.now() - runStart
  const totalDurationMs = Date.now() - totalStart
  const exitCode = typeof res.status === 'number' ? res.status : 1

  if (opts.json) {
    process.stdout.write(
      `${JSON.stringify({
        ...plan,
        executed: true,
        exitCode,
        runDurationMs,
        totalDurationMs,
      }, null, 2)}\n`,
    )
  } else {
    console.log(
      `[affected-tests] finished exit=${exitCode} | vitest=${runDurationMs}ms | total=${totalDurationMs}ms (${plan.affectedTests.length}/${plan.totalTestFiles} files)`,
    )
  }

  process.exitCode = exitCode
}

main()
