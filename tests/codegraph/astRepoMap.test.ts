import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  buildAstRepoMap,
  computeAstBlastRadius,
  queryAstRepoMap,
} from '../../src/codegraph/AstRepoMap.js'
import {
  buildAstRepoMap as reExportedBuildAstRepoMap,
  buildCodeGraphContext,
  detectChangesCRG,
  impactCodeGraph,
  inspectCodeIntelligence,
  queryAstRepoMap as reExportedQueryAstRepoMap,
  queryCodeGraph,
  queryExternalCRG,
  reviewContextCRG,
  setCodeIntelligenceExecFileSyncForTesting,
} from '../../src/codegraph/CodeIntelligence.js'
import { estimateTokens } from '../../src/context/ContextBudget.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    safeRmSync(dir)
  }
  setCodeIntelligenceExecFileSyncForTesting()
})

function createTempRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-ast-repomap-'))
  tempDirs.push(dir)
  return dir
}

function writeRepoFile(root: string, relPath: string, content: string): void {
  const fullPath = join(root, relPath)
  mkdirSync(join(fullPath, '..'), { recursive: true })
  writeFileSync(fullPath, content, 'utf-8')
}

function mockNoExternalClis(): void {
  setCodeIntelligenceExecFileSyncForTesting((() => {
    throw new Error('command not found')
  }) as typeof import('node:child_process').execFileSync)
}

describe('AstRepoMap — zero-CLI AST symbol extraction & PageRank', () => {
  it('extracts exported TS/TSX/JS functions, classes, methods, interfaces, types, and import/re-export edges', () => {
    const repo = createTempRepo()

    writeRepoFile(
      repo,
      'src/core/types.ts',
      [
        'export interface UserRecord {',
        '  id: string',
        '  email: string',
        '}',
        'export type UserRole = "admin" | "member"',
        'export enum UserStatus { Active = "active", Disabled = "disabled" }',
      ].join('\n'),
    )

    writeRepoFile(
      repo,
      'src/core/userService.ts',
      [
        'import type { UserRecord, UserRole } from "./types.js"',
        'export { UserStatus } from "./types.js"',
        'export class UserService {',
        '  private secret(): void {}',
        '  constructor(private readonly tag: string) {}',
        '  createUser(email: string, role: UserRole): UserRecord {',
        '    return { id: this.tag, email }',
        '  }',
        '  static defaultRole(): UserRole { return "member" }',
        '}',
        'export const formatUser = (user: UserRecord): string => user.email',
      ].join('\n'),
    )

    writeRepoFile(
      repo,
      'src/ui/UserCard.tsx',
      [
        'import { formatUser } from "../core/userService.js"',
        'export function UserCard(props: { email: string }) {',
        '  return <div>{formatUser({ id: "1", email: props.email })}</div>',
        '}',
      ].join('\n'),
    )

    const result = buildAstRepoMap({ projectDir: repo, maxTokens: 4000 })

    expect(result.files).toEqual([
      'src/core/types.ts',
      'src/core/userService.ts',
      'src/ui/UserCard.tsx',
    ])

    const symbolNames = result.symbols.map(s => s.name)
    expect(symbolNames).toEqual(expect.arrayContaining([
      'UserRecord',
      'UserRole',
      'UserStatus',
      'UserService',
      'UserService.createUser',
      'UserService.defaultRole',
      'formatUser',
      'UserCard',
    ]))
    expect(symbolNames).not.toContain('UserService.secret')
    expect(symbolNames).not.toContain('UserService.constructor')

    const createMethod = result.symbols.find(s => s.name === 'UserService.createUser')
    expect(createMethod).toMatchObject({
      file: 'src/core/userService.ts',
      kind: 'method',
      line: 6,
      exported: true,
      parent: 'UserService',
    })

    expect(result.edges).toEqual(expect.arrayContaining([
      { from: 'src/core/userService.ts', to: 'src/core/types.ts', kind: 'import' },
      { from: 'src/core/userService.ts', to: 'src/core/types.ts', kind: 're-export' },
      { from: 'src/ui/UserCard.tsx', to: 'src/core/userService.ts', kind: 'import' },
    ]))
    expect(result.truncated).toBe(false)
    expect(result.markdown).toContain('# AST RepoMap')
    expect(result.markdown).toContain('UserService.createUser')
  })

  it('ranks heavily imported core hubs highest via deterministic iterative PageRank', () => {
    const repo = createTempRepo()

    writeRepoFile(repo, 'src/hub.ts', 'export function coreKernel() { return 42 }\n')
    writeRepoFile(repo, 'src/a.ts', 'import { coreKernel } from "./hub.js"\nexport function featA() { return coreKernel() }\n')
    writeRepoFile(repo, 'src/b.ts', 'import { coreKernel } from "./hub.js"\nexport function featB() { return coreKernel() }\n')
    writeRepoFile(repo, 'src/c.ts', 'import { coreKernel } from "./hub.js"\nexport function featC() { return coreKernel() }\n')
    writeRepoFile(repo, 'src/isolated.ts', 'export function lonely() { return 0 }\n')

    const run1 = buildAstRepoMap({ projectDir: repo })
    const run2 = buildAstRepoMap({ projectDir: repo })

    expect(run1.rankedFiles[0].file).toBe('src/hub.ts')
    expect(run1.rankedFiles[0].inDegree).toBe(3)
    expect(run1.rankedFiles[0].rank).toBeGreaterThan(run1.rankedFiles[1].rank)

    // Determinism check across repeated runs
    expect(run1.rankedFiles.map(f => [f.file, f.rank])).toEqual(
      run2.rankedFiles.map(f => [f.file, f.rank]),
    )
  })

  it('applies query and focusFiles personalization boosts to PageRank ranking', () => {
    const repo = createTempRepo()

    writeRepoFile(repo, 'src/hub.ts', 'export function sharedHelper() { return 1 }\n')
    writeRepoFile(repo, 'src/consumer1.ts', 'import { sharedHelper } from "./hub.js"\nexport const c1 = sharedHelper()\n')
    writeRepoFile(repo, 'src/consumer2.ts', 'import { sharedHelper } from "./hub.js"\nexport const c2 = sharedHelper()\n')
    writeRepoFile(repo, 'src/billing/invoiceEngine.ts', 'export function reconcileLedgerInvoice(id: string) { return id }\n')

    const unpersonalized = buildAstRepoMap({ projectDir: repo })
    expect(unpersonalized.rankedFiles[0].file).toBe('src/hub.ts')

    const byQuery = buildAstRepoMap({ projectDir: repo, query: 'reconcileLedgerInvoice' })
    expect(byQuery.rankedFiles[0].file).toBe('src/billing/invoiceEngine.ts')

    const byFocus = buildAstRepoMap({ projectDir: repo, focusFiles: ['src/billing/invoiceEngine.ts'] })
    expect(byFocus.rankedFiles[0].file).toBe('src/billing/invoiceEngine.ts')
  })

  it('strictly enforces the exact maxTokens budget and marks truncated when exceeded', () => {
    const repo = createTempRepo()

    for (let i = 0; i < 20; i += 1) {
      writeRepoFile(
        repo,
        `src/module_${String(i).padStart(2, '0')}.ts`,
        [
          `export interface ConfigSpec${i} { enabled: boolean; retries: number }`,
          `export function executeWorkflowStep${i}(input: string, options: ConfigSpec${i}) { return input + options.retries }`,
          `export class PipelineRunner${i} { runBatchTask(batchId: string) { return batchId } }`,
        ].join('\n'),
      )
    }

    for (const budget of [50, 120, 250]) {
      const map = buildAstRepoMap({ projectDir: repo, maxTokens: budget })
      expect(map.estimatedTokens).toBeLessThanOrEqual(budget)
      expect(estimateTokens(map.markdown)).toBeLessThanOrEqual(budget)
      expect(map.truncated).toBe(true)
      expect(map.markdown.length).toBeGreaterThan(0)
    }

    const zeroBudget = buildAstRepoMap({ projectDir: repo, maxTokens: 0 })
    expect(zeroBudget.estimatedTokens).toBe(0)
    expect(zeroBudget.markdown).toBe('')
    expect(zeroBudget.truncated).toBe(true)
  })

  it('extracts symbols and import edges for Python (.py), Go (.go), and Rust (.rs)', () => {
    const repo = createTempRepo()

    // Python
    writeRepoFile(
      repo,
      'py/store.py',
      [
        'class MemoryStore:',
        '    def save_record(self, key: str, value: str) -> None:',
        '        pass',
        'def load_default_store() -> MemoryStore:',
        '    return MemoryStore()',
      ].join('\n'),
    )
    writeRepoFile(
      repo,
      'py/service.py',
      [
        'from .store import MemoryStore',
        'async def sync_records(store: MemoryStore):',
        '    return store',
      ].join('\n'),
    )

    // Go
    writeRepoFile(
      repo,
      'pkg/storage/db.go',
      [
        'package storage',
        'type Engine struct {}',
        'type Reader interface { Read() error }',
        'func (e *Engine) QueryRows(sql string) error { return nil }',
        'func OpenEngine(dsn string) *Engine { return &Engine{} }',
      ].join('\n'),
    )
    writeRepoFile(
      repo,
      'cmd/server/main.go',
      [
        'package main',
        'import (',
        '  "example.com/app/pkg/storage"',
        ')',
        'func StartServer() {}',
      ].join('\n'),
    )

    // Rust
    writeRepoFile(
      repo,
      'crates/engine/src/graph.rs',
      [
        'pub struct GraphIndex {}',
        'pub trait Ranker { fn score(&self) -> f64; }',
        'impl GraphIndex {',
        '    pub fn compute_rank(&self) -> f64 { 1.0 }',
        '}',
      ].join('\n'),
    )
    writeRepoFile(
      repo,
      'crates/engine/src/lib.rs',
      [
        'pub mod graph;',
        'pub fn build_index() {}',
      ].join('\n'),
    )

    const result = buildAstRepoMap({ projectDir: repo })
    const names = result.symbols.map(s => `${s.file}::${s.name}:${s.kind}`)

    expect(names).toEqual(expect.arrayContaining([
      'py/store.py::MemoryStore:class',
      'py/store.py::MemoryStore.save_record:method',
      'py/store.py::load_default_store:function',
      'py/service.py::sync_records:function',
      'pkg/storage/db.go::Engine:struct',
      'pkg/storage/db.go::Reader:interface',
      'pkg/storage/db.go::Engine.QueryRows:method',
      'pkg/storage/db.go::OpenEngine:function',
      'cmd/server/main.go::StartServer:function',
      'crates/engine/src/graph.rs::GraphIndex:struct',
      'crates/engine/src/graph.rs::Ranker:trait',
      'crates/engine/src/graph.rs::GraphIndex.compute_rank:method',
      'crates/engine/src/lib.rs::build_index:function',
    ]))

    expect(result.edges).toEqual(expect.arrayContaining([
      { from: 'py/service.py', to: 'py/store.py', kind: 'import' },
      { from: 'cmd/server/main.go', to: 'pkg/storage/db.go', kind: 'import' },
      { from: 'crates/engine/src/lib.rs', to: 'crates/engine/src/graph.rs', kind: 'import' },
    ]))
  })

  it('returns ranked CodeGraphHit[] via queryAstRepoMap and computes multi-hop blast radius', () => {
    const repo = createTempRepo()

    writeRepoFile(repo, 'src/token.ts', 'export function verifyAuthToken(raw: string) { return Boolean(raw) }\n')
    writeRepoFile(repo, 'src/middleware.ts', 'import { verifyAuthToken } from "./token.js"\nexport function authGuard(raw: string) { return verifyAuthToken(raw) }\n')
    writeRepoFile(repo, 'src/server.ts', 'import { authGuard } from "./middleware.js"\nexport function handleRequest() { return authGuard("t") }\n')

    const hits = queryAstRepoMap({ projectDir: repo, query: 'verifyAuthToken', includeImpact: true })
    expect(hits.length).toBeGreaterThanOrEqual(2)
    expect(hits[0]).toMatchObject({
      provider: 'ast-repomap',
      file: 'src/token.ts',
      symbol: 'verifyAuthToken',
      line: 1,
    })
    expect(hits[0].confidence).toBeGreaterThanOrEqual(0.8)
    expect(hits.map(h => h.file)).toEqual(expect.arrayContaining(['src/token.ts', 'src/middleware.ts', 'src/server.ts']))

    const map = buildAstRepoMap({ projectDir: repo })
    const blast = computeAstBlastRadius(map, ['src/token.ts'], 2)
    expect(blast).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: 'src/middleware.ts', hop: 1 }),
      expect.objectContaining({ file: 'src/server.ts', hop: 2 }),
    ]))
  })
})

describe('CodeIntelligence integration with built-in ast-repomap provider', () => {
  it('re-exports buildAstRepoMap & queryAstRepoMap and lists ast-repomap in inspectCodeIntelligence', () => {
    expect(reExportedBuildAstRepoMap).toBe(buildAstRepoMap)
    expect(reExportedQueryAstRepoMap).toBe(queryAstRepoMap)

    const repo = createTempRepo()
    writeRepoFile(repo, 'src/app.ts', 'export function bootstrapApp() { return true }\n')
    mockNoExternalClis()

    const status = inspectCodeIntelligence({ projectDir: repo })
    const builtin = status.providers.find(p => p.id === 'ast-repomap')
    expect(builtin).toMatchObject({
      id: 'ast-repomap',
      type: 'builtin',
      enabled: true,
      available: true,
    })
    expect(status.availableProviderCount).toBeGreaterThanOrEqual(1)
  })

  it('automatically uses AstRepoMap in queryCodeGraph, impactCodeGraph, buildCodeGraphContext, and CRG helpers when external CLIs are absent', () => {
    const repo = createTempRepo()
    writeRepoFile(repo, 'src/orders.ts', 'export function createOrder(id: string) { return { id } }\n')
    writeRepoFile(repo, 'src/checkout.ts', 'import { createOrder } from "./orders.js"\nexport function checkout(id: string) { return createOrder(id) }\n')
    writeRepoFile(repo, 'tests/checkout.test.ts', 'import { checkout } from "../src/checkout.js"\nexport function testCheckout() { return checkout("1") }\n')
    mockNoExternalClis()

    const queryReport = queryCodeGraph({ projectDir: repo, query: 'createOrder' })
    expect(queryReport.hits.length).toBeGreaterThan(0)
    expect(queryReport.hits[0]).toMatchObject({
      provider: 'ast-repomap',
      file: 'src/orders.ts',
      symbol: 'createOrder',
    })

    const impactReport = impactCodeGraph({ projectDir: repo, symbol: 'createOrder' })
    expect(impactReport.files).toEqual(expect.arrayContaining(['src/orders.ts', 'src/checkout.ts']))
    expect(impactReport.hits.some(hit => hit.provider === 'ast-repomap')).toBe(true)

    const contextReport = buildCodeGraphContext({ projectDir: repo, symbol: 'createOrder', budget: 500 })
    expect(contextReport.files).toEqual(expect.arrayContaining(['src/orders.ts', 'src/checkout.ts']))
    expect(contextReport.totalEstimatedTokens).toBeLessThanOrEqual(500)

    const crgQuery = queryExternalCRG({ projectDir: repo, query: 'createOrder' })
    expect(crgQuery).not.toBeNull()
    expect(crgQuery!.hits.length).toBeGreaterThan(0)
    expect(crgQuery!.hits[0]).toMatchObject({
      provider: 'ast-repomap',
      file: 'src/orders.ts',
      symbol: 'createOrder',
    })

    const reviewCtx = reviewContextCRG({ projectDir: repo, files: ['src/orders.ts'] })
    expect(reviewCtx).not.toBeNull()
    expect(reviewCtx!.provider).toBe('ast-repomap')
    expect(reviewCtx!.files).toEqual(expect.arrayContaining(['src/orders.ts', 'src/checkout.ts', 'tests/checkout.test.ts']))
    expect(reviewCtx!.blastRadius.some(item => item.file === 'src/checkout.ts')).toBe(true)

    const detected = detectChangesCRG({ projectDir: repo })
    expect(detected).not.toBeNull()
    expect(detected!.provider).toBe('ast-repomap')
    expect(detected!.blastRadiusFiles.length).toBeGreaterThan(0)
    expect(detected!.affectedSymbols.length).toBeGreaterThan(0)
  })
})
