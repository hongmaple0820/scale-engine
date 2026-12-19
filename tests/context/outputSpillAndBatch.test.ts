import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ScaleMCPServer } from '../../src/api/mcp.js'
import { compressToolOutput } from '../../src/context/OutputSpillCompressor.js'
import {
  batchReadFileRanges,
  fastParallelSearch,
  quickCodeOutline,
} from '../../src/tools/FastLocalBatchTools.js'

describe('OutputSpillCompressor', () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = join(tmpdir(), `scale-spill-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    mkdirSync(tmpDir, { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
    }
  })

  it('returns short output unchanged when length <= maxChars without writing a spill file', () => {
    const raw = 'ok: all 12 tests passed in 140ms\n'
    const spillDir = join(tmpDir, 'spills')
    const res = compressToolOutput(raw, { maxChars: 4000, spillDir, label: 'vitest' })

    expect(res.compressed).toBe(false)
    expect(res.output).toBe(raw)
    expect(res.originalChars).toBe(raw.length)
    expect(res.compressedChars).toBe(raw.length)
    expect(res.savedRatio).toBe(0)
    expect(res.spillPath).toBeUndefined()
    expect(existsSync(spillDir)).toBe(false)
  })

  it('spills oversized raw output to disk and preserves high-signal failure lines, stack frames, and summary', () => {
    const noiseLines = Array.from({ length: 300 }, (_, idx) => `[info] compiling chunk #${idx + 1} with verbose telemetry payload abcdefghijklmnopqrstuvwxyz`)
    const rawLines = [
      'RUN v3.2.0 E:/project/scale-engine',
      ...noiseLines.slice(0, 120),
      'FAIL tests/api/demo.test.ts > DemoSuite > rejects malformed payload',
      'AssertionError: expected 200 to strictly equal 400',
      '    at Object.handler (src/api/demo.ts:42:13)',
      '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
      ...noiseLines.slice(120),
      'Test Files  1 failed | 14 passed (15)',
      '     Tests  1 failed | 98 passed (99)',
      '  Duration  1.84s',
    ]
    const raw = rawLines.join('\n')
    const spillDir = join(tmpDir, 'spills')

    const res = compressToolOutput(raw, {
      maxChars: 1800,
      spillDir,
      label: 'vitest run',
      exitCode: 1,
    })

    expect(res.compressed).toBe(true)
    expect(res.originalChars).toBe(raw.length)
    expect(res.compressedChars).toBeLessThanOrEqual(1800)
    expect(res.output.length).toBeLessThanOrEqual(1800)
    expect(res.savedRatio).toBeGreaterThan(0.85)
    expect(res.signalLineCount).toBeGreaterThanOrEqual(5)

    // Spill file verification
    expect(res.spillPath).toBeDefined()
    expect(existsSync(res.spillPath!)).toBe(true)
    expect(basename(res.spillPath!)).toMatch(/^spill-.*-vitest-run\.log$/)
    expect(readFileSync(res.spillPath!, 'utf8')).toBe(raw)

    // High-signal content preserved
    expect(res.output).toContain('exitCode=1')
    expect(res.output).toContain('FAIL tests/api/demo.test.ts')
    expect(res.output).toContain('AssertionError: expected 200 to strictly equal 400')
    expect(res.output).toContain('src/api/demo.ts:42:13')
    expect(res.output).toContain('Test Files  1 failed | 14 passed (15)')
  })

  it('compresses deterministically without spillDir when disk spill is omitted', () => {
    const raw = Array.from({ length: 200 }, (_, i) => `line-${i}: regular log message content 0123456789`).join('\n')
    const res = compressToolOutput(raw, { maxChars: 600 })

    expect(res.compressed).toBe(true)
    expect(res.spillPath).toBeUndefined()
    expect(res.compressedChars).toBeLessThanOrEqual(600)
    expect(res.output).toContain('line-0:')
    expect(res.output).toContain('line-199:')
  })
})

describe('FastLocalBatchTools', () => {
  let rootDir: string
  let outsideFile: string

  beforeEach(() => {
    const base = join(tmpdir(), `scale-fast-batch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    rootDir = join(base, 'workspace')
    outsideFile = join(base, 'secret-outside.txt')
    mkdirSync(join(rootDir, 'src'), { recursive: true })
    mkdirSync(join(rootDir, 'node_modules', 'dep'), { recursive: true })
    mkdirSync(join(rootDir, '.git'), { recursive: true })
    mkdirSync(join(rootDir, 'dist'), { recursive: true })

    writeFileSync(outsideFile, 'TOP_SECRET_OUTSIDE_WORKSPACE\n', 'utf8')
    writeFileSync(
      join(rootDir, 'src', 'alpha.ts'),
      [
        'const internalHelper = () => 1',
        'export interface AlphaConfig {',
        '  retries: number',
        '}',
        'export type AlphaId = string',
        'export class AlphaService {',
        '  run(): void {}',
        '}',
        'export async function createAlpha(cfg: AlphaConfig): Promise<AlphaId> {',
        '  return String(cfg.retries)',
        '}',
        'export const buildAlpha = (n: number): number => n * 2',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(rootDir, 'src', 'beta.js'),
      [
        'function privateUtil() { return 0 }',
        'export function runBeta(x) { return x + 1 }',
        'export class BetaRunner {}',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(rootDir, 'src', 'gamma.py'),
      [
        'def _internal():',
        '    return 0',
        'class GammaEngine:',
        '    pass',
        'async def run_gamma(value: int) -> int:',
        '    return value',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(rootDir, 'src', 'delta.go'),
      [
        'package delta',
        'func helper() {}',
        'type DeltaClient struct {}',
        'type DeltaStore interface {}',
        'func NewDeltaClient() *DeltaClient { return &DeltaClient{} }',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(rootDir, 'src', 'epsilon.rs'),
      [
        'fn private_fn() {}',
        'pub struct EpsilonNode {}',
        'pub trait EpsilonRunner {}',
        'pub enum EpsilonState { Ready }',
        'pub async fn start_epsilon() {}',
      ].join('\n'),
      'utf8',
    )

    // Ignored directories with the same searchable token
    writeFileSync(join(rootDir, 'node_modules', 'dep', 'ignored.ts'), 'export const SEARCH_NEEDLE = "node_modules"\n', 'utf8')
    writeFileSync(join(rootDir, '.git', 'HEAD'), 'SEARCH_NEEDLE_GIT\n', 'utf8')
    writeFileSync(join(rootDir, 'dist', 'bundle.js'), 'const x = "SEARCH_NEEDLE_DIST"\n', 'utf8')
    writeFileSync(join(rootDir, 'src', 'notes.txt'), 'SEARCH_NEEDLE_SRC line 1\nregex_token_4242 line 2\n', 'utf8')
  })

  afterEach(() => {
    const parent = join(rootDir, '..')
    if (existsSync(parent)) {
      rmSync(parent, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
    }
  })

  it('batchReadFileRanges reads parallel line ranges, enforces maxCharsPerFile, and blocks path traversal outside cwd', async () => {
    const res = await batchReadFileRanges({
      cwd: rootDir,
      maxCharsPerFile: 120,
      requests: [
        { path: 'src/alpha.ts', startLine: 2, endLine: 5 },
        { path: 'src/alpha.ts', startLine: 1, endLine: 12 },
        { path: '../secret-outside.txt' },
        { path: outsideFile },
        { path: 'src/missing.ts' },
      ],
    })

    expect(res.totalRequests).toBe(5)
    expect(res.succeeded).toBe(2)
    expect(res.failed).toBe(3)
    expect(res.ok).toBe(false)

    // Exact range slice
    expect(res.results[0].ok).toBe(true)
    expect(res.results[0].startLine).toBe(2)
    expect(res.results[0].endLine).toBe(5)
    expect(res.results[0].content).toContain('export interface AlphaConfig')
    expect(res.results[0].content).toContain('export type AlphaId = string')
    expect(res.results[0].content).not.toContain('internalHelper')

    // Truncation cap enforced
    expect(res.results[1].ok).toBe(true)
    expect(res.results[1].truncated).toBe(true)
    expect(res.results[1].content!.length).toBeLessThanOrEqual(120)

    // Path containment guard rejects relative traversal & absolute outside path
    expect(res.results[2].ok).toBe(false)
    expect(res.results[2].error).toMatch(/escapes workspace root/i)
    expect(res.results[3].ok).toBe(false)
    expect(res.results[3].error).toMatch(/escapes workspace root/i)

    // Missing file reports error cleanly
    expect(res.results[4].ok).toBe(false)
    expect(res.results[4].error).toMatch(/not found/i)
  })

  it('fastParallelSearch finds literal + regex matches, respects globs, skips .git/node_modules/dist, and works in both rg and native streaming modes', async () => {
    for (const forceNative of [false, true]) {
      const res = await fastParallelSearch({
        cwd: rootDir,
        forceNative,
        concurrency: 4,
        queries: [
          { pattern: 'SEARCH_NEEDLE', maxResults: 20 },
          { pattern: 'regex_token_\\d{4}', regex: true, glob: '*.txt', maxResults: 10 },
          { pattern: 'createAlpha', glob: '*.ts', maxResults: 10 },
        ],
      })

      expect(res.ok).toBe(true)
      expect(res.totalQueries).toBe(3)
      if (forceNative) {
        expect(res.engine).toBe('native')
      }

      // Skips .git, node_modules, dist — only src/notes.txt matches SEARCH_NEEDLE
      const needleRes = res.results[0]
      expect(needleRes.ok).toBe(true)
      expect(needleRes.matches.map(m => m.file)).toEqual(['src/notes.txt'])

      // Regex + glob match
      const regexRes = res.results[1]
      expect(regexRes.ok).toBe(true)
      expect(regexRes.matches).toHaveLength(1)
      expect(regexRes.matches[0].file).toBe('src/notes.txt')
      expect(regexRes.matches[0].line).toBe(2)

      // TS glob match
      const tsRes = res.results[2]
      expect(tsRes.ok).toBe(true)
      expect(tsRes.matches).toHaveLength(1)
      expect(tsRes.matches[0].file).toBe('src/alpha.ts')
      expect(tsRes.matches[0].line).toBe(9)
    }

    // Invalid regex handled gracefully
    const invalid = await fastParallelSearch({
      cwd: rootDir,
      queries: [{ pattern: '[unclosed', regex: true }],
    })
    expect(invalid.ok).toBe(false)
    expect(invalid.results[0].error).toMatch(/Invalid regex/i)
  })

  it('quickCodeOutline extracts exported symbols with line numbers across TS, JS, Python, Go, and Rust while enforcing containment', async () => {
    const res = await quickCodeOutline({
      cwd: rootDir,
      paths: [
        'src/alpha.ts',
        'src/beta.js',
        'src/gamma.py',
        'src/delta.go',
        'src/epsilon.rs',
      ],
    })

    expect(res.ok).toBe(true)
    expect(res.totalFiles).toBe(5)

    const byPath = new Map(res.files.map(f => [f.path, f]))

    expect(byPath.get('src/alpha.ts')?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'interface:AlphaConfig@2',
      'type:AlphaId@5',
      'class:AlphaService@6',
      'function:createAlpha@9',
      'function:buildAlpha@12',
    ])

    expect(byPath.get('src/beta.js')?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'function:runBeta@2',
      'class:BetaRunner@3',
    ])

    expect(byPath.get('src/gamma.py')?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'class:GammaEngine@3',
      'function:run_gamma@5',
    ])

    expect(byPath.get('src/delta.go')?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'struct:DeltaClient@3',
      'interface:DeltaStore@4',
      'function:NewDeltaClient@5',
    ])

    expect(byPath.get('src/epsilon.rs')?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'struct:EpsilonNode@2',
      'trait:EpsilonRunner@3',
      'enum:EpsilonState@4',
      'function:start_epsilon@5',
    ])

    // Containment check
    const escaped = await quickCodeOutline({
      cwd: rootDir,
      paths: ['../secret-outside.txt'],
    })
    expect(escaped.ok).toBe(false)
    expect(escaped.files[0].error).toMatch(/escapes workspace root/i)
  })

  it('exposes scale_fast_batch through ScaleMCPServer for read_ranges, search, and outline', async () => {
    const server = new ScaleMCPServer(join(rootDir, '.scale'), { projectDir: rootDir })

    const readRes = await server.handleToolCall('scale_fast_batch', {
      operation: 'read_ranges',
      requests: [{ path: 'src/alpha.ts', startLine: 2, endLine: 4 }],
    }) as { ok: boolean; results: Array<{ content?: string }> }
    expect(readRes.ok).toBe(true)
    expect(readRes.results[0].content).toContain('AlphaConfig')

    const searchRes = await server.handleToolCall('scale_fast_batch', {
      operation: 'search',
      queries: [{ pattern: 'createAlpha', glob: '*.ts' }],
    }) as { ok: boolean; results: Array<{ matches: Array<{ file: string; line: number }> }> }
    expect(searchRes.ok).toBe(true)
    expect(searchRes.results[0].matches[0]).toMatchObject({ file: 'src/alpha.ts', line: 9 })

    const outlineRes = await server.handleToolCall('scale_fast_batch', {
      operation: 'outline',
      paths: ['src/delta.go'],
    }) as { ok: boolean; files: Array<{ symbols?: Array<{ name: string }> }> }
    expect(outlineRes.ok).toBe(true)
    expect(outlineRes.files[0].symbols?.map(s => s.name)).toContain('NewDeltaClient')
  })
})
