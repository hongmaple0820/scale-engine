// SCALE Engine — Zero-Dependency Affected Test Graph Resolver
// Builds an mtime/size-cached static import & script-reference dependency graph
// across src/, tests/, packages/, and scripts/ to compute the minimal safe set
// of Vitest test files affected by a change, with fail-closed global fallback.

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'

const CACHE_VERSION = 3
const SOURCE_ROOTS = ['src', 'tests', 'packages', 'scripts']
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
const IGNORED_DIRS = new Set([
  '.git',
  '.scale',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'tmp',
  '.worktrees',
  '.next',
  'target',
  'test-results',
  'playwright-report',
])

const PACKAGE_ALIASES = {
  '@hongmaple0820/scale-engine': 'src/index.ts',
}

const GLOBAL_INVALIDATION_PATTERNS = [
  /^package\.json$/,
  /^package-lock\.json$/,
  /^vitest\.config\.(?:ts|mts|js|mjs)$/,
  /^tsconfig(?:\.[^.]+)?\.json$/,
  /^tests\/testDeps\.ts$/,
  /^tests\/helpers\//,
  /^scripts\/workflow\/run-vitest\.mjs$/,
]

const DOC_ONLY_PATTERN = /^(?:docs\/.*\.md|README(?:\.[a-z-]+)?\.md|CHANGELOG\.md|ROADMAP\.md|AGENTS\.md|CLAUDE\.md|GEMINI\.md)$/i

export function normalizeRel(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '')
}

function stripComments(code) {
  // Replace comments with spaces while preserving string literals roughly enough for import scanning
  return code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\r\n]*/g, '$1 ')
}

/**
 * Extract static imports, re-exports, dynamic imports, vi.mock calls, and
 * script path references (for tests spawning scripts/workflow/*.mjs etc.).
 */
export function extractModuleRefs(code, relFile) {
  const cleaned = stripComments(code)
  const specifiers = new Set()
  const typeOnlySpecifiers = new Set()
  const barrelImports = [] // { specifier, symbols: string[] | '*' }
  const barrelExports = [] // { specifier, symbols: string[] | '*' }

  // 1. Static import ... from '...' (distinguish `import type` from runtime imports)
  const importFromRe = /\bimport\s+(type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g
  for (const m of cleaned.matchAll(importFromRe)) {
    const isTypeImport = Boolean(m[1])
    const clause = (m[2] || '').trim()
    const spec = m[3]
    if (!spec) continue
    // Also detect `import { type Foo, type Bar } from '...'` where every specifier is type-only
    const allInlineType = !isTypeImport && isAllInlineTypeClause(clause)
    if (isTypeImport || allInlineType) {
      typeOnlySpecifiers.add(spec)
    } else {
      specifiers.add(spec)
      barrelImports.push({ specifier: spec, symbols: parseImportedSymbols(clause) })
    }
  }

  // 2. Side-effect import '...'
  const sideEffectRe = /\bimport\s+['"]([^'"]+)['"]/g
  for (const m of cleaned.matchAll(sideEffectRe)) {
    if (m[1]) specifiers.add(m[1])
  }

  // 3. Re-export: export { ... } from '...' / export * from '...' (distinguish `export type`)
  const reExportRe = /\bexport\s+(type\s+)?(\*|\{[\s\S]*?\})\s+from\s+['"]([^'"]+)['"]/g
  for (const m of cleaned.matchAll(reExportRe)) {
    const isTypeExport = Boolean(m[1])
    const clause = (m[2] || '').trim()
    const spec = m[3]
    if (!spec) continue
    const allInlineType = !isTypeExport && clause !== '*' && isAllInlineTypeClause(clause)
    if (isTypeExport || allInlineType) {
      typeOnlySpecifiers.add(spec)
    } else {
      specifiers.add(spec)
      if (relFile === 'src/index.ts') {
        barrelExports.push({
          specifier: spec,
          symbols: clause === '*' ? '*' : parseExportedSymbols(clause),
        })
      }
    }
  }

  // 4. Dynamic import('...'), require('...'), vi.mock('...'), vi.doMock('...'), vi.importActual('...')
  const dynamicRe = /\b(?:import|require|vi\.mock|vi\.doMock|vi\.importActual)\s*\(\s*['"]([^'"]+)['"]/g
  for (const m of cleaned.matchAll(dynamicRe)) {
    if (m[1]) specifiers.add(m[1])
  }

  // 5. Script path string references inside tests (e.g. 'scripts/workflow/docs-health.mjs')
  const scriptRefRe = /['"]((?:\.\.\/)*scripts\/[A-Za-z0-9_./-]+\.(?:mjs|js|cjs|sh|ps1))['"]/g
  if (relFile.startsWith('tests/')) {
    for (const m of cleaned.matchAll(scriptRefRe)) {
      if (m[1]) specifiers.add(m[1].replace(/^(?:\.\.\/)+/, ''))
    }
  }

  // If a file has both runtime and type-only imports to the same specifier, runtime wins
  for (const s of specifiers) typeOnlySpecifiers.delete(s)

  return {
    specifiers: Array.from(specifiers),
    typeOnlySpecifiers: Array.from(typeOnlySpecifiers),
    barrelImports,
    barrelExports,
  }
}

function isAllInlineTypeClause(clause) {
  if (!clause || clause.includes('*')) return false
  // Default import present (e.g. `Foo, { type Bar }`) -> has runtime binding
  if (!clause.startsWith('{')) return false
  const brace = clause.match(/^\{([\s\S]*?)\}$/)
  if (!brace) return false
  const items = brace[1].split(',').map(s => s.trim()).filter(Boolean)
  if (items.length === 0) return false
  return items.every(item => /^type\s+/.test(item))
}

function parseImportedSymbols(clause) {
  if (!clause) return '*'
  if (clause.includes('* as ')) return '*'
  const brace = clause.match(/\{([\s\S]*?)\}/)
  if (!brace) return '*'
  const syms = []
  for (const raw of brace[1].split(',')) {
    const cleaned = raw.replace(/\btype\s+/g, '').trim()
    if (!cleaned) continue
    const original = cleaned.split(/\s+as\s+/)[0]?.trim()
    if (original) syms.push(original)
  }
  return syms.length > 0 ? syms : '*'
}

function parseExportedSymbols(clause) {
  const brace = clause.match(/\{([\s\S]*?)\}/)
  if (!brace) return '*'
  const syms = []
  for (const raw of brace[1].split(',')) {
    const cleaned = raw.replace(/\btype\s+/g, '').trim()
    if (!cleaned) continue
    const parts = cleaned.split(/\s+as\s+/)
    const exportedName = (parts[1] ?? parts[0])?.trim()
    if (exportedName) syms.push(exportedName)
  }
  return syms.length > 0 ? syms : '*'
}

function resolveSpecifier(fromRel, specifier, knownFiles) {
  if (!specifier) return null

  if (Object.prototype.hasOwnProperty.call(PACKAGE_ALIASES, specifier)) {
    const aliased = PACKAGE_ALIASES[specifier]
    return knownFiles.has(aliased) ? aliased : null
  }

  // Direct repo-relative script reference (e.g. scripts/workflow/docs-health.mjs)
  if (specifier.startsWith('scripts/') || specifier.startsWith('src/') || specifier.startsWith('tests/')) {
    const norm = normalizeRel(specifier)
    if (knownFiles.has(norm)) return norm
  }

  if (!specifier.startsWith('.')) return null

  const baseDir = dirname(fromRel)
  const joined = normalizeRel(join(baseDir, specifier))
  if (knownFiles.has(joined)) return joined

  // ESM TypeScript convention: import './foo.js' -> resolves to './foo.ts'
  const ext = extname(joined)
  const stem = ext ? joined.slice(0, -ext.length) : joined
  const candidateExts =
    ext === '.js' || ext === '.mjs' || ext === '.cjs'
      ? ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']
      : ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs']

  for (const cExt of candidateExts) {
    const candidate = stem + cExt
    if (knownFiles.has(candidate)) return candidate
  }

  // Directory index resolution
  for (const idxExt of ['.ts', '.tsx', '.mts', '.js', '.mjs']) {
    const candidate = normalizeRel(`${joined}/index${idxExt}`)
    if (knownFiles.has(candidate)) return candidate
  }

  return null
}

function walkSourceFiles(root) {
  const results = []
  const walk = dir => {
    if (!existsSync(dir)) return
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (IGNORED_DIRS.has(entry.name)) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
      } else if (entry.isFile()) {
        const ext = extname(entry.name).toLowerCase()
        if (CODE_EXTENSIONS.has(ext) || (dir.includes('scripts') && (ext === '.sh' || ext === '.ps1'))) {
          results.push(normalizeRel(relative(root, full)))
        }
      }
    }
  }
  for (const sub of SOURCE_ROOTS) {
    walk(join(root, sub))
  }
  results.sort()
  return results
}

function loadDiskCache(cachePath) {
  if (!cachePath || !existsSync(cachePath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(cachePath, 'utf-8'))
    if (parsed && parsed.version === CACHE_VERSION && parsed.files && typeof parsed.files === 'object') {
      return parsed.files
    }
  } catch {
    // Ignore corrupted cache; rebuild cleanly
  }
  return {}
}

function saveDiskCache(cachePath, filesMap) {
  if (!cachePath) return
  try {
    mkdirSync(dirname(cachePath), { recursive: true })
    writeFileSync(
      cachePath,
      JSON.stringify({ version: CACHE_VERSION, updatedAt: new Date().toISOString(), files: filesMap }),
      'utf-8',
    )
  } catch {
    // Cache write failure is non-fatal
  }
}

export function buildDependencyGraph(options = {}) {
  const started = Date.now()
  const root = resolve(options.root ?? process.cwd())
  const useCache = options.useCache !== false
  const cachePath = options.cachePath ?? join(root, '.scale', 'cache', 'affected-test-graph.v1.json')

  const relFiles = walkSourceFiles(root)
  const knownFiles = new Set(relFiles)
  const prevCache = useCache ? loadDiskCache(cachePath) : {}
  const nextCache = {}

  let cacheHits = 0
  let cacheMisses = 0
  const rawRefsByFile = new Map()

  for (const rel of relFiles) {
    const full = join(root, rel)
    let st
    try {
      st = statSync(full)
    } catch {
      continue
    }
    const cached = prevCache[rel]
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      cacheHits += 1
      nextCache[rel] = cached
      rawRefsByFile.set(rel, cached)
      continue
    }

    cacheMisses += 1
    let code = ''
    try {
      code = readFileSync(full, 'utf-8')
    } catch {
      continue
    }
    const extracted = extractModuleRefs(code, rel)
    const entry = {
      mtimeMs: st.mtimeMs,
      size: st.size,
      specifiers: extracted.specifiers,
      typeOnlySpecifiers: extracted.typeOnlySpecifiers,
      barrelImports: extracted.barrelImports,
      barrelExports: extracted.barrelExports,
    }
    nextCache[rel] = entry
    rawRefsByFile.set(rel, entry)
  }

  if (useCache && cacheMisses > 0) {
    saveDiskCache(cachePath, nextCache)
  }

  // Resolve specifiers to repo-relative paths and build forward + reverse maps
  const deps = new Map()
  const reverseDeps = new Map()
  const reverseTypeDeps = new Map()
  const barrelExportMap = new Map() // re-exported file -> Set<symbol> | '*'
  const barrelConsumerSymbols = new Map() // consumer file -> Set<symbol> | '*'
  let edgesCount = 0
  let typeOnlyEdgesCount = 0

  for (const rel of relFiles) {
    const entry = rawRefsByFile.get(rel)
    if (!entry) continue
    const resolvedSet = new Set()
    for (const spec of entry.specifiers) {
      const target = resolveSpecifier(rel, spec, knownFiles)
      if (!target || target === rel) continue
      resolvedSet.add(target)
      edgesCount += 1
      const rev = reverseDeps.get(target)
      if (rev) rev.add(rel)
      else reverseDeps.set(target, new Set([rel]))
    }
    deps.set(rel, resolvedSet)

    for (const spec of entry.typeOnlySpecifiers || []) {
      const target = resolveSpecifier(rel, spec, knownFiles)
      if (!target || target === rel || resolvedSet.has(target)) continue
      typeOnlyEdgesCount += 1
      const revT = reverseTypeDeps.get(target)
      if (revT) revT.add(rel)
      else reverseTypeDeps.set(target, new Set([rel]))
    }

    // Record src/index.ts barrel re-exports for symbol-precision pruning
    if (rel === 'src/index.ts') {
      for (const exp of entry.barrelExports || []) {
        const target = resolveSpecifier(rel, exp.specifier, knownFiles)
        if (!target) continue
        if (exp.symbols === '*') {
          barrelExportMap.set(target, '*')
        } else {
          const prev = barrelExportMap.get(target)
          if (prev !== '*') {
            const set = prev ?? new Set()
            for (const sym of exp.symbols) set.add(sym)
            barrelExportMap.set(target, set)
          }
        }
      }
    }

    // Record which symbols ANY consumer (source, package, or test) imports from src/index.ts
    for (const imp of entry.barrelImports || []) {
      const target = resolveSpecifier(rel, imp.specifier, knownFiles)
      if (target !== 'src/index.ts') continue
      if (imp.symbols === '*') {
        barrelConsumerSymbols.set(rel, '*')
      } else {
        const prev = barrelConsumerSymbols.get(rel)
        if (prev !== '*') {
          const set = prev ?? new Set()
          for (const sym of imp.symbols) set.add(sym)
          barrelConsumerSymbols.set(rel, set)
        }
      }
    }
  }

  const allTestFiles = relFiles.filter(f => f.startsWith('tests/') && f.endsWith('.test.ts'))

  return {
    root,
    files: relFiles,
    allTestFiles,
    deps,
    reverseDeps,
    reverseTypeDeps,
    barrelExportMap,
    barrelConsumerSymbols,
    stats: {
      filesIndexed: relFiles.length,
      totalTestFiles: allTestFiles.length,
      edgesCount,
      typeOnlyEdgesCount,
      cacheHits,
      cacheMisses,
      buildMs: Date.now() - started,
    },
  }
}

export function detectChangedFiles(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const base = options.base || ''
  const includeWorkingTree = options.includeWorkingTree !== false

  const gitLines = args => {
    try {
      return execFileSync('git', args, { cwd: root, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split(/\r?\n/)
        .map(normalizeRel)
        .filter(Boolean)
    } catch {
      return []
    }
  }

  const changed = new Set()
  if (base) {
    for (const f of gitLines(['diff', '--name-only', `${base}...HEAD`])) changed.add(f)
    if (includeWorkingTree) {
      for (const f of gitLines(['diff', '--name-only', base])) changed.add(f)
    }
  } else {
    for (const f of gitLines(['diff', '--name-only', 'HEAD'])) changed.add(f)
    for (const f of gitLines(['diff', '--cached', '--name-only'])) changed.add(f)
  }

  if (includeWorkingTree) {
    for (const f of gitLines(['ls-files', '--others', '--exclude-standard'])) changed.add(f)
  }

  return Array.from(changed).sort()
}

function isGlobalInvalidator(relPath) {
  return GLOBAL_INVALIDATION_PATTERNS.some(rx => rx.test(relPath))
}

function isTestFile(relPath) {
  return relPath.startsWith('tests/') && relPath.endsWith('.test.ts')
}

function barrelConsumerAffectedBySource(consumerTest, changedSourceSet, graph) {
  const consumed = graph.barrelConsumerSymbols.get(consumerTest)
  if (!consumed || consumed === '*') return true
  for (const src of changedSourceSet) {
    const exported = graph.barrelExportMap.get(src)
    if (!exported) continue
    if (exported === '*') return true
    for (const sym of consumed) {
      if (exported.has(sym)) return true
    }
  }
  return false
}

export function resolveAffectedTests(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const graph = options.graph ?? buildDependencyGraph({ root, useCache: options.useCache, cachePath: options.cachePath })
  const maxHops = typeof options.maxHops === 'number' && options.maxHops > 0 ? options.maxHops : 12
  const forceFullOnGlobalConfig = options.forceFullOnGlobalConfig !== false
  const changedFiles = Array.from(new Set((options.changedFiles ?? []).map(normalizeRel).filter(Boolean))).sort()

  if (changedFiles.length === 0) {
    return {
      mode: 'empty',
      reason: 'No changed files detected.',
      changedFiles: [],
      affectedTests: [],
      totalTestFiles: graph.allTestFiles.length,
      reductionPct: 100,
      graphStats: graph.stats,
      trace: {},
      untestedSourceFiles: [],
    }
  }

  // 1. Fail-closed escalation on global config or test harness modifications
  if (forceFullOnGlobalConfig) {
    const globalTriggers = changedFiles.filter(isGlobalInvalidator)
    if (globalTriggers.length > 0) {
      return {
        mode: 'full-fallback',
        reason: `Global config or test harness changed: ${globalTriggers.join(', ')}`,
        changedFiles,
        affectedTests: [...graph.allTestFiles],
        totalTestFiles: graph.allTestFiles.length,
        reductionPct: 0,
        graphStats: graph.stats,
        trace: {},
        untestedSourceFiles: [],
      }
    }
  }

  const affected = new Map() // testFile -> { hop, via }
  const recordTest = (testFile, hop, via) => {
    const prev = affected.get(testFile)
    if (!prev || hop < prev.hop) {
      affected.set(testFile, { hop, via })
    }
  }

  const changedCodeSet = new Set(changedFiles.filter(f => f.startsWith('src/') || f.startsWith('packages/') || f.startsWith('scripts/')))
  const barrelDirectlyChanged = changedFiles.includes('src/index.ts')
  const untestedSourceFiles = []

  // 2. Direct test files + doc-only routing
  for (const file of changedFiles) {
    if (isTestFile(file)) {
      recordTest(file, 0, file)
      continue
    }
    if (DOC_ONLY_PATTERN.test(file)) {
      if (graph.allTestFiles.includes('tests/workflow/docsHealth.test.ts')) {
        recordTest('tests/workflow/docsHealth.test.ts', 1, `${file} (doc-health)`)
      }
      continue
    }

    let foundAnyTestForFile = false

    // 3a. Direct type-only test importers (hop=1) are included when the type-defining file itself changes,
    // without allowing runtime changes to bleed transitively across erased `import type` boundaries.
    const directTypeImporters = graph.reverseTypeDeps?.get(file)
    if (directTypeImporters) {
      for (const imp of directTypeImporters) {
        if (isTestFile(imp)) {
          recordTest(imp, 1, `${file} (direct-type-import)`)
          foundAnyTestForFile = true
        }
      }
    }

    // 3b. Reverse BFS across runtime import/script dependency graph
    const visited = new Set([file])
    const reachableSources = new Set([file])
    let frontier = [{ node: file, hop: 0, via: file }]

    while (frontier.length > 0) {
      const nextFrontier = []
      for (const cur of frontier) {
        if (cur.hop >= maxHops) continue
        const importers = graph.reverseDeps.get(cur.node)
        if (!importers) continue
        for (const imp of importers) {
          if (visited.has(imp)) continue

          // Symbol-aware barrel filter at src/index.ts (applies to both source & test consumers)
          if (cur.node === 'src/index.ts') {
            if (!barrelDirectlyChanged && !barrelConsumerAffectedBySource(imp, reachableSources, graph)) {
              continue
            }
          }

          visited.add(imp)
          const nextHop = cur.hop + 1
          const nextVia = cur.hop === 0 ? cur.node : `${cur.via} -> ${cur.node}`

          if (isTestFile(imp)) {
            recordTest(imp, nextHop, nextVia)
            foundAnyTestForFile = true
          } else {
            reachableSources.add(imp)
            // When traversing into src/index.ts from a leaf module, only propagate to barrel
            // consumers that import symbols exported by that leaf module.
            nextFrontier.push({ node: imp, hop: nextHop, via: nextVia })
          }
        }
      }
      frontier = nextFrontier
    }

    // If ONLY src/index.ts was modified, include all test consumers of the barrel directly
    // (non-test consumers are already walked transitively via reverseDeps BFS above).
    if (file === 'src/index.ts' && changedCodeSet.size === 1) {
      for (const consumer of graph.barrelConsumerSymbols.keys()) {
        if (isTestFile(consumer)) {
          recordTest(consumer, 1, 'src/index.ts (barrel direct edit)')
          foundAnyTestForFile = true
        }
      }
    }

    // 4. Basename heuristic fallback for newly created or loosely coupled src/ files
    if (!foundAnyTestForFile && file.startsWith('src/')) {
      const stem = basename(file, extname(file)).toLowerCase()
      const subdir = file.split('/')[1] || ''
      for (const tf of graph.allTestFiles) {
        const tfStem = basename(tf, '.test.ts').toLowerCase()
        if (tfStem === stem || (subdir && tf.startsWith(`tests/${subdir}/`) && tfStem.includes(stem))) {
          recordTest(tf, 1, `${file} (basename-match)`)
          foundAnyTestForFile = true
        }
      }
      if (!foundAnyTestForFile && file !== 'src/index.ts') {
        untestedSourceFiles.push(file)
      }
    }
  }

  const affectedTests = Array.from(affected.keys()).sort()
  const trace = Object.fromEntries(
    affectedTests.map(t => [t, affected.get(t)]),
  )
  const total = graph.allTestFiles.length
  const reductionPct = total > 0 ? Number((((total - affectedTests.length) / total) * 100).toFixed(1)) : 0

  return {
    mode: affectedTests.length === 0 ? 'empty' : 'affected',
    reason:
      affectedTests.length === 0
        ? 'No test files directly or transitively depend on the changed files.'
        : `Selected ${affectedTests.length}/${total} affected test file(s) (${reductionPct}% reduction).`,
    changedFiles,
    affectedTests,
    totalTestFiles: total,
    reductionPct,
    graphStats: graph.stats,
    trace,
    untestedSourceFiles,
  }
}
