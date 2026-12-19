// SCALE Engine — Fast Local Batch Tools
// Parallel ranged file reads, rg-accelerated + pure-Node streaming parallel search,
// and lightweight multi-language exported symbol outlines with strict cwd containment.

import { execFile } from 'node:child_process'
import { createReadStream, existsSync, realpathSync } from 'node:fs'
import { promises as fsPromises } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import type { MCPTool } from '../api/mcp.js'

const execFileAsync = promisify(execFile)
const IS_WINDOWS = process.platform === 'win32'

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.next',
  'target',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
  '.cache',
  '.turbo',
  '.parcel-cache',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.pnpm-store',
])

const MAX_READ_FILE_BYTES = 5 * 1024 * 1024
const MAX_SEARCH_FILE_BYTES = 2 * 1024 * 1024
const MAX_OUTLINE_FILE_BYTES = 2 * 1024 * 1024
const DEFAULT_MAX_CHARS_PER_FILE = 16_000
const DEFAULT_MAX_RESULTS = 50
const DEFAULT_CONCURRENCY = 6

let cachedRgPath: string | null | undefined = undefined
let rgWarmPromise: Promise<string | null> | null = null

export async function warmRipgrepEngine(): Promise<string | null> {
  if (cachedRgPath !== undefined) return cachedRgPath
  if (rgWarmPromise) return rgWarmPromise
  rgWarmPromise = (async () => {
    const finder = IS_WINDOWS ? 'where' : 'which'
    try {
      const { stdout } = await execFileAsync(finder, ['rg'], {
        encoding: 'utf8',
        timeout: 2000,
        windowsHide: true,
      })
      const first = String(stdout)
        .split(/\r?\n/)
        .map(line => line.trim())
        .find(line => Boolean(line) && (!IS_WINDOWS || /\.exe$/i.test(line) || !/\.[a-z0-9]+$/i.test(line)))
      cachedRgPath = first ?? null
    } catch {
      cachedRgPath = null
    } finally {
      rgWarmPromise = null
    }
    return cachedRgPath
  })()
  return rgWarmPromise
}

// ============================================================================
// Path Containment Guard
// ============================================================================

function normalizeForComparison(p: string): string {
  return IS_WINDOWS ? p.toLowerCase() : p
}

function canonicalizePath(targetPath: string): string {
  const resolved = resolve(targetPath)
  try {
    return realpathSync(resolved)
  } catch {
    // Walk up until an existing ancestor can be canonicalized so symlinks cannot escape
    let current = resolved
    const trailing: string[] = []
    while (true) {
      const parent = resolve(current, '..')
      if (parent === current) return resolved
      const name = current.slice(parent.length).replace(/^[\\/]+/, '')
      trailing.unshift(name)
      current = parent
      if (existsSync(current)) {
        try {
          const realAncestor = realpathSync(current)
          return join(realAncestor, ...trailing)
        } catch {
          return resolved
        }
      }
    }
  }
}

function isInsideCanonicalRoot(candidatePath: string, canonicalRoot: string): boolean {
  const candidate = normalizeForComparison(canonicalizePath(candidatePath))
  const root = normalizeForComparison(canonicalRoot)
  if (candidate === root) return true
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`
  return candidate.startsWith(prefix)
}

function resolveContainedPath(
  cwd: string,
  canonicalRoot: string,
  requestedPath: string,
): { ok: true; resolvedPath: string; relativePath: string } | { ok: false; error: string } {
  const trimmed = requestedPath.trim()
  if (!trimmed) {
    return { ok: false, error: 'Path is required' }
  }
  const candidate = isAbsolute(trimmed) ? resolve(trimmed) : resolve(cwd, trimmed)
  if (!isInsideCanonicalRoot(candidate, canonicalRoot)) {
    return {
      ok: false,
      error: `Refused: path "${requestedPath}" escapes workspace root "${cwd}"`,
    }
  }
  const canonicalCandidate = canonicalizePath(candidate)
  const rel = relative(canonicalRoot, canonicalCandidate).replace(/\\/g, '/')
  return {
    ok: true,
    resolvedPath: canonicalCandidate,
    relativePath: rel || '.',
  }
}

// ============================================================================
// Shared Async Utilities
// ============================================================================

async function runPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const poolSize = Math.min(Math.max(1, Math.floor(concurrency)), items.length)
  const workers = Array.from({ length: poolSize }, async () => {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= items.length) break
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(workers)
  return results
}

function globToRegex(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/').trim()
  let re = '^'
  let i = 0
  while (i < normalized.length) {
    const ch = normalized[i]
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          re += '(?:.*/)?'
          i += 3
          continue
        }
        re += '.*'
        i += 2
        continue
      }
      re += '[^/]*'
      i += 1
      continue
    }
    if (ch === '?') {
      re += '[^/]'
      i += 1
      continue
    }
    if (ch === '{') {
      const close = normalized.indexOf('}', i + 1)
      if (close > i) {
        const alternatives = normalized
          .slice(i + 1, close)
          .split(',')
          .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        re += `(?:${alternatives.join('|')})`
        i = close + 1
        continue
      }
    }
    re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    i += 1
  }
  re += '$'
  return new RegExp(re, IS_WINDOWS ? 'i' : '')
}

async function isLikelyBinaryFile(filePath: string): Promise<boolean> {
  const handle = await fsPromises.open(filePath, 'r')
  try {
    const probe = Buffer.alloc(512)
    const { bytesRead } = await handle.read(probe, 0, 512, 0)
    for (let i = 0; i < bytesRead; i += 1) {
      if (probe[i] === 0) return true
    }
    return false
  } finally {
    await handle.close()
  }
}

async function collectWorkspaceFiles(
  rootDir: string,
  canonicalRoot: string,
  options: { glob?: string; maxFiles?: number; maxDirs?: number } = {},
): Promise<{ files: string[]; truncated: boolean }> {
  const maxFiles = options.maxFiles ?? 6000
  const maxDirs = options.maxDirs ?? 4000
  const globPattern = options.glob?.trim()
  const globRe = globPattern
    ? globToRegex(globPattern.includes('/') ? globPattern : `**/${globPattern}`)
    : null

  const statRoot = await fsPromises.stat(rootDir).catch(() => null)
  if (!statRoot) return { files: [], truncated: false }
  if (statRoot.isFile()) return { files: [canonicalizePath(rootDir)], truncated: false }

  const files: string[] = []
  const visitedDirs = new Set<string>([normalizeForComparison(canonicalizePath(rootDir))])
  const queue: string[] = [canonicalizePath(rootDir)]
  let dirsScanned = 0
  let truncated = false

  while (queue.length > 0 && files.length < maxFiles) {
    if (dirsScanned >= maxDirs) {
      truncated = true
      break
    }
    const batch = queue.splice(0, Math.min(8, maxDirs - dirsScanned))
    dirsScanned += batch.length
    await Promise.all(
      batch.map(async dir => {
        let entries
        try {
          entries = await fsPromises.readdir(dir, { withFileTypes: true })
        } catch {
          return
        }
        for (const entry of entries) {
          if (files.length >= maxFiles) {
            truncated = true
            return
          }
          if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue
          const full = join(dir, entry.name)
          if (!isInsideCanonicalRoot(full, canonicalRoot)) continue
          const canonicalFull = canonicalizePath(full)
          if (entry.isDirectory()) {
            const key = normalizeForComparison(canonicalFull)
            if (!visitedDirs.has(key)) {
              visitedDirs.add(key)
              queue.push(canonicalFull)
            }
            continue
          }
          if (!entry.isFile()) continue
          const rel = relative(canonicalRoot, canonicalFull).replace(/\\/g, '/')
          if (globRe && !globRe.test(rel)) continue
          files.push(canonicalFull)
        }
      }),
    )
  }

  return { files, truncated }
}

// ============================================================================
// 1. batchReadFileRanges
// ============================================================================

export interface FileRangeRequest {
  path: string
  startLine?: number
  endLine?: number
}

export interface BatchReadFileRangesOptions {
  cwd: string
  requests: FileRangeRequest[]
  maxCharsPerFile?: number
  concurrency?: number
}

export interface BatchReadFileRangeItem {
  path: string
  relativePath?: string
  ok: boolean
  startLine?: number
  endLine?: number
  totalLines?: number
  content?: string
  truncated?: boolean
  error?: string
}

export interface BatchReadFileRangesResult {
  ok: boolean
  cwd: string
  totalRequests: number
  succeeded: number
  failed: number
  durationMs: number
  results: BatchReadFileRangeItem[]
}

export async function batchReadFileRanges(
  options: BatchReadFileRangesOptions,
): Promise<BatchReadFileRangesResult> {
  const t0 = Date.now()
  const cwd = resolve(options.cwd)
  const canonicalRoot = canonicalizePath(cwd)
  const maxCharsPerFile =
    typeof options.maxCharsPerFile === 'number' && Number.isFinite(options.maxCharsPerFile) && options.maxCharsPerFile > 0
      ? Math.floor(options.maxCharsPerFile)
      : DEFAULT_MAX_CHARS_PER_FILE
  const concurrency =
    typeof options.concurrency === 'number' && Number.isFinite(options.concurrency) && options.concurrency > 0
      ? Math.min(16, Math.floor(options.concurrency))
      : DEFAULT_CONCURRENCY

  const requests = Array.isArray(options.requests) ? options.requests : []
  const results = await runPool(requests, concurrency, async (req): Promise<BatchReadFileRangeItem> => {
    const rawPath = typeof req?.path === 'string' ? req.path : ''
    const check = resolveContainedPath(cwd, canonicalRoot, rawPath)
    if (!check.ok) {
      return { path: rawPath, ok: false, error: check.error }
    }

    const st = await fsPromises.stat(check.resolvedPath).catch(() => null)
    if (!st) {
      return { path: rawPath, relativePath: check.relativePath, ok: false, error: `File not found: ${rawPath}` }
    }
    if (!st.isFile()) {
      return { path: rawPath, relativePath: check.relativePath, ok: false, error: `Not a regular file: ${rawPath}` }
    }
    if (st.size > MAX_READ_FILE_BYTES) {
      return {
        path: rawPath,
        relativePath: check.relativePath,
        ok: false,
        error: `File exceeds ${MAX_READ_FILE_BYTES} bytes (${st.size} bytes)`,
      }
    }
    if (await isLikelyBinaryFile(check.resolvedPath)) {
      return { path: rawPath, relativePath: check.relativePath, ok: false, error: `Binary file skipped: ${rawPath}` }
    }

    const raw = await fsPromises.readFile(check.resolvedPath, 'utf8')
    const lines = raw.length === 0 ? [] : raw.split(/\r?\n/)
    const totalLines = lines.length

    if (totalLines === 0) {
      return {
        path: rawPath,
        relativePath: check.relativePath,
        ok: true,
        startLine: 1,
        endLine: 0,
        totalLines: 0,
        content: '',
        truncated: false,
      }
    }

    const requestedStart =
      typeof req.startLine === 'number' && Number.isFinite(req.startLine)
        ? Math.max(1, Math.floor(req.startLine))
        : 1
    const requestedEnd =
      typeof req.endLine === 'number' && Number.isFinite(req.endLine)
        ? Math.min(totalLines, Math.floor(req.endLine))
        : totalLines

    const startLine = Math.min(requestedStart, totalLines)
    const endLine = requestedEnd < startLine ? startLine - 1 : requestedEnd
    const sliced = endLine >= startLine ? lines.slice(startLine - 1, endLine).join('\n') : ''

    let content = sliced
    let truncated = false
    if (content.length > maxCharsPerFile) {
      truncated = true
      const omitted = content.length - maxCharsPerFile
      const suffix = `\n... [truncated ${omitted} chars]`
      const keep = Math.max(0, maxCharsPerFile - suffix.length)
      content = keep > 0 ? `${content.slice(0, keep)}${suffix}` : content.slice(0, maxCharsPerFile)
    }

    return {
      path: rawPath,
      relativePath: check.relativePath,
      ok: true,
      startLine,
      endLine: Math.max(startLine, endLine),
      totalLines,
      content,
      truncated,
    }
  })

  const succeeded = results.filter(r => r.ok).length
  const failed = results.length - succeeded
  return {
    ok: failed === 0,
    cwd: canonicalRoot,
    totalRequests: results.length,
    succeeded,
    failed,
    durationMs: Date.now() - t0,
    results,
  }
}

// ============================================================================
// 2. fastParallelSearch
// ============================================================================

export interface FastSearchQuerySpec {
  pattern: string
  regex?: boolean
  glob?: string
  maxResults?: number
}

export interface FastParallelSearchOptions {
  cwd: string
  queries: FastSearchQuerySpec[]
  concurrency?: number
  forceNative?: boolean
}

export interface FastSearchMatch {
  file: string
  line: number
  text: string
}

export interface FastSearchQueryResult {
  pattern: string
  regex: boolean
  glob?: string
  ok: boolean
  engine: 'rg' | 'native'
  totalMatches: number
  truncated: boolean
  matches: FastSearchMatch[]
  error?: string
}

export interface FastParallelSearchResult {
  ok: boolean
  engine: 'rg' | 'native'
  cwd: string
  durationMs: number
  totalQueries: number
  results: FastSearchQueryResult[]
}

async function searchWithRipgrep(
  rgPath: string,
  canonicalRoot: string,
  query: FastSearchQuerySpec,
  maxResults: number,
): Promise<FastSearchQueryResult | null> {
  const args = ['--no-heading', '--line-number', '--color=never', '--max-filesize=2M']
  for (const dir of SKIP_DIRS) {
    args.push('--glob', `!${dir}/**`)
  }
  if (!query.regex) args.push('-F')
  if (query.glob?.trim()) args.push('--glob', query.glob.trim())
  args.push('-e', query.pattern, canonicalRoot)

  try {
    const { stdout } = await execFileAsync(rgPath, args, {
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15_000,
      windowsHide: true,
    }).catch((err: { code?: number | string; stdout?: string }) => {
      if (err && err.code === 1) {
        return { stdout: err.stdout ?? '', stderr: '' }
      }
      throw err
    })

    const lines = String(stdout).split(/\r?\n/).filter(Boolean)
    const matches: FastSearchMatch[] = []
    let truncated = false

    for (const line of lines) {
      if (matches.length >= maxResults) {
        truncated = true
        break
      }
      const parsed = line.match(/^(.+?):(\d+):(.*)$/)
      if (!parsed) continue
      const fileAbs = parsed[1]
      const lineNo = Number(parsed[2])
      const text = parsed[3]
      const rel = relative(canonicalRoot, fileAbs).replace(/\\/g, '/')
      matches.push({
        file: rel || fileAbs.replace(/\\/g, '/'),
        line: lineNo,
        text: text.length > 400 ? `${text.slice(0, 400)}...` : text,
      })
    }

    return {
      pattern: query.pattern,
      regex: query.regex === true,
      ...(query.glob ? { glob: query.glob } : {}),
      ok: true,
      engine: 'rg',
      totalMatches: matches.length,
      truncated,
      matches,
    }
  } catch {
    return null
  }
}

async function searchFileStreaming(
  filePath: string,
  relativeFile: string,
  matcher: RegExp | null,
  literalNeedle: string,
  remainingSlots: () => number,
): Promise<{ matches: FastSearchMatch[]; hitLimit: boolean }> {
  const matches: FastSearchMatch[] = []
  let hitLimit = false
  const stream = createReadStream(filePath, { encoding: 'utf8' })
  const rl = createInterface({ input: stream, crlfDelay: Infinity })
  let lineNo = 0

  try {
    for await (const line of rl) {
      lineNo += 1
      const matched = matcher ? matcher.test(line) : line.includes(literalNeedle)
      if (!matched) continue
      if (remainingSlots() <= matches.length) {
        hitLimit = true
        break
      }
      matches.push({
        file: relativeFile,
        line: lineNo,
        text: line.length > 400 ? `${line.slice(0, 400)}...` : line,
      })
    }
  } finally {
    rl.close()
    stream.destroy()
  }

  return { matches, hitLimit }
}

async function searchWithNativeStreaming(
  canonicalRoot: string,
  query: FastSearchQuerySpec,
  maxResults: number,
  concurrency: number,
): Promise<FastSearchQueryResult> {
  const useRegex = query.regex === true
  let matcher: RegExp | null = null
  if (useRegex) {
    try {
      matcher = new RegExp(query.pattern)
    } catch (err) {
      return {
        pattern: query.pattern,
        regex: true,
        ...(query.glob ? { glob: query.glob } : {}),
        ok: false,
        engine: 'native',
        totalMatches: 0,
        truncated: false,
        matches: [],
        error: `Invalid regex: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
  }

  const { files, truncated: walkTruncated } = await collectWorkspaceFiles(canonicalRoot, canonicalRoot, {
    glob: query.glob,
  })
  const matches: FastSearchMatch[] = []
  let truncated = walkTruncated

  await runPool(files, concurrency, async filePath => {
    if (matches.length >= maxResults) {
      truncated = true
      return
    }
    try {
      const st = await fsPromises.stat(filePath)
      if (!st.isFile() || st.size > MAX_SEARCH_FILE_BYTES) return
      if (await isLikelyBinaryFile(filePath)) return
      const rel = relative(canonicalRoot, filePath).replace(/\\/g, '/')
      const res = await searchFileStreaming(
        filePath,
        rel,
        matcher,
        query.pattern,
        () => Math.max(0, maxResults - matches.length),
      )
      for (const m of res.matches) {
        if (matches.length >= maxResults) {
          truncated = true
          break
        }
        matches.push(m)
      }
      if (res.hitLimit) truncated = true
    } catch {
      // skip unreadable files
    }
  })

  return {
    pattern: query.pattern,
    regex: useRegex,
    ...(query.glob ? { glob: query.glob } : {}),
    ok: true,
    engine: 'native',
    totalMatches: matches.length,
    truncated,
    matches,
  }
}

export async function fastParallelSearch(
  options: FastParallelSearchOptions,
): Promise<FastParallelSearchResult> {
  const t0 = Date.now()
  const cwd = resolve(options.cwd)
  const canonicalRoot = canonicalizePath(cwd)
  const concurrency =
    typeof options.concurrency === 'number' && Number.isFinite(options.concurrency) && options.concurrency > 0
      ? Math.min(16, Math.floor(options.concurrency))
      : DEFAULT_CONCURRENCY

  const rgPath = options.forceNative ? null : await warmRipgrepEngine()
  const queries = Array.isArray(options.queries) ? options.queries : []

  const results = await runPool(queries, concurrency, async (query): Promise<FastSearchQueryResult> => {
    const pattern = typeof query?.pattern === 'string' ? query.pattern : ''
    if (!pattern) {
      return {
        pattern: '',
        regex: query?.regex === true,
        ...(query?.glob ? { glob: query.glob } : {}),
        ok: false,
        engine: 'native',
        totalMatches: 0,
        truncated: false,
        matches: [],
        error: 'pattern is required',
      }
    }

    const maxResults =
      typeof query.maxResults === 'number' && Number.isFinite(query.maxResults) && query.maxResults > 0
        ? Math.min(500, Math.floor(query.maxResults))
        : DEFAULT_MAX_RESULTS

    // Validate regex upfront so invalid regex reports cleanly instead of falling back silently
    if (query.regex === true) {
      try {
        new RegExp(pattern)
      } catch (err) {
        return {
          pattern,
          regex: true,
          ...(query.glob ? { glob: query.glob } : {}),
          ok: false,
          engine: 'native',
          totalMatches: 0,
          truncated: false,
          matches: [],
          error: `Invalid regex: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }

    if (rgPath) {
      const rgRes = await searchWithRipgrep(rgPath, canonicalRoot, query, maxResults)
      if (rgRes) return rgRes
    }
    return searchWithNativeStreaming(canonicalRoot, query, maxResults, Math.min(8, concurrency))
  })

  return {
    ok: results.every(r => r.ok),
    engine: results.some(r => r.engine === 'rg') ? 'rg' : 'native',
    cwd: canonicalRoot,
    durationMs: Date.now() - t0,
    totalQueries: results.length,
    results,
  }
}

// ============================================================================
// 3. quickCodeOutline
// ============================================================================

export type OutlineLanguage = 'typescript' | 'javascript' | 'python' | 'go' | 'rust' | 'unknown'

export interface CodeOutlineSymbol {
  name: string
  kind: 'function' | 'class' | 'interface' | 'type' | 'enum' | 'struct' | 'trait'
  line: number
  exported: boolean
  signature: string
}

export interface QuickCodeOutlineFileResult {
  path: string
  relativePath?: string
  ok: boolean
  language?: OutlineLanguage
  totalLines?: number
  symbolCount?: number
  symbols?: CodeOutlineSymbol[]
  error?: string
}

export interface QuickCodeOutlineOptions {
  cwd: string
  paths: string[]
  concurrency?: number
}

export interface QuickCodeOutlineResult {
  ok: boolean
  cwd: string
  durationMs: number
  totalFiles: number
  files: QuickCodeOutlineFileResult[]
}

function detectLanguage(filePath: string): OutlineLanguage {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.ts' || ext === '.tsx' || ext === '.mts' || ext === '.cts') return 'typescript'
  if (ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') return 'javascript'
  if (ext === '.py' || ext === '.pyi') return 'python'
  if (ext === '.go') return 'go'
  if (ext === '.rs') return 'rust'
  return 'unknown'
}

export function extractExportedSymbols(filePath: string, content: string): {
  language: OutlineLanguage
  symbols: CodeOutlineSymbol[]
} {
  const language = detectLanguage(filePath)
  const lines = content.split(/\r?\n/)
  const symbols: CodeOutlineSymbol[] = []

  if (language === 'typescript' || language === 'javascript') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const decl = line.match(
        /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/,
      )
      if (decl) {
        const kind = decl[1] as CodeOutlineSymbol['kind']
        symbols.push({
          name: decl[2],
          kind,
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
        continue
      }
      const arrowFn = line.match(
        /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)(?:\s*:\s*[^=]+)?\s*=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::\s*[^=]+)?=>|[A-Za-z_$][A-Za-z0-9_$]*\s*=>)/,
      )
      if (arrowFn) {
        symbols.push({
          name: arrowFn[1],
          kind: 'function',
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
        continue
      }
      const cjsExport = line.match(
        /^\s*(?:module\.)?exports\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?(?:function\b|class\b|\([^)]*\)\s*=>)/,
      )
      if (cjsExport) {
        const kind: CodeOutlineSymbol['kind'] = /\bclass\b/.test(line) ? 'class' : 'function'
        symbols.push({
          name: cjsExport[1],
          kind,
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
      }
    }
    return { language, symbols }
  }

  if (language === 'python') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const pyDecl = line.match(/^(?:async\s+)?(def|class)\s+([A-Za-z][A-Za-z0-9_]*)\b/)
      if (pyDecl && !pyDecl[2].startsWith('_')) {
        symbols.push({
          name: pyDecl[2],
          kind: pyDecl[1] === 'class' ? 'class' : 'function',
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
        continue
      }
      const pyType = line.match(/^type\s+([A-Za-z][A-Za-z0-9_]*)\s*(?:\[[^\]]+\])?\s*=/)
      if (pyType && !pyType[1].startsWith('_')) {
        symbols.push({
          name: pyType[1],
          kind: 'type',
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
      }
    }
    return { language, symbols }
  }

  if (language === 'go') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const fn = line.match(/^func\s+(?:\([^)]+\)\s+)?([A-Z][A-Za-z0-9_]*)\s*(?:\[[^\]]+\])?\s*\(/)
      if (fn) {
        symbols.push({
          name: fn[1],
          kind: 'function',
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
        continue
      }
      const tp = line.match(/^type\s+([A-Z][A-Za-z0-9_]*)(?:\[[^\]]+\])?\s+(struct|interface|\S+)/)
      if (tp) {
        const kind: CodeOutlineSymbol['kind'] =
          tp[2] === 'struct' ? 'struct' : tp[2] === 'interface' ? 'interface' : 'type'
        symbols.push({
          name: tp[1],
          kind,
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
      }
    }
    return { language, symbols }
  }

  if (language === 'rust') {
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      const rs = line.match(
        /^\s*pub(?:\([^)]*\))?\s+(?:unsafe\s+)?(?:async\s+)?(?:const\s+)?(fn|struct|enum|trait|type)\s+([A-Za-z_][A-Za-z0-9_]*)/,
      )
      if (rs) {
        const kind: CodeOutlineSymbol['kind'] =
          rs[1] === 'fn' ? 'function' : (rs[1] as CodeOutlineSymbol['kind'])
        symbols.push({
          name: rs[2],
          kind,
          line: i + 1,
          exported: true,
          signature: line.trim().slice(0, 140),
        })
      }
    }
    return { language, symbols }
  }

  return { language, symbols }
}

export async function quickCodeOutline(
  options: QuickCodeOutlineOptions,
): Promise<QuickCodeOutlineResult> {
  const t0 = Date.now()
  const cwd = resolve(options.cwd)
  const canonicalRoot = canonicalizePath(cwd)
  const concurrency =
    typeof options.concurrency === 'number' && Number.isFinite(options.concurrency) && options.concurrency > 0
      ? Math.min(16, Math.floor(options.concurrency))
      : DEFAULT_CONCURRENCY

  const rawPaths = Array.isArray(options.paths) ? options.paths : []
  const resolvedTargets: Array<{ displayPath: string; resolvedPath: string; relativePath: string }> = []
  const immediateErrors: QuickCodeOutlineFileResult[] = []

  for (const raw of rawPaths) {
    const check = resolveContainedPath(cwd, canonicalRoot, typeof raw === 'string' ? raw : '')
    if (!check.ok) {
      immediateErrors.push({ path: String(raw ?? ''), ok: false, error: check.error })
      continue
    }
    const st = await fsPromises.stat(check.resolvedPath).catch(() => null)
    if (!st) {
      immediateErrors.push({
        path: raw,
        relativePath: check.relativePath,
        ok: false,
        error: `Path not found: ${raw}`,
      })
      continue
    }
    if (st.isFile()) {
      resolvedTargets.push({
        displayPath: raw,
        resolvedPath: check.resolvedPath,
        relativePath: check.relativePath,
      })
    } else if (st.isDirectory()) {
      const { files } = await collectWorkspaceFiles(check.resolvedPath, canonicalRoot, {
        glob: '**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,py,pyi,go,rs}',
        maxFiles: 100,
      })
      for (const file of files) {
        const rel = relative(canonicalRoot, file).replace(/\\/g, '/')
        resolvedTargets.push({ displayPath: rel, resolvedPath: file, relativePath: rel })
      }
    }
  }

  const outlined = await runPool(resolvedTargets, concurrency, async (target): Promise<QuickCodeOutlineFileResult> => {
    try {
      const st = await fsPromises.stat(target.resolvedPath)
      if (st.size > MAX_OUTLINE_FILE_BYTES) {
        return {
          path: target.displayPath,
          relativePath: target.relativePath,
          ok: false,
          error: `File exceeds ${MAX_OUTLINE_FILE_BYTES} bytes (${st.size} bytes)`,
        }
      }
      const content = await fsPromises.readFile(target.resolvedPath, 'utf8')
      const totalLines = content.length === 0 ? 0 : content.split(/\r?\n/).length
      const { language, symbols } = extractExportedSymbols(target.resolvedPath, content)
      return {
        path: target.displayPath,
        relativePath: target.relativePath,
        ok: true,
        language,
        totalLines,
        symbolCount: symbols.length,
        symbols,
      }
    } catch (err) {
      return {
        path: target.displayPath,
        relativePath: target.relativePath,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  })

  const files = [...immediateErrors, ...outlined]
  return {
    ok: files.length > 0 && files.every(f => f.ok),
    cwd: canonicalRoot,
    durationMs: Date.now() - t0,
    totalFiles: files.length,
    files,
  }
}

// ============================================================================
// MCP Tool Registration Helper: scale_fast_batch
// ============================================================================

export const FAST_BATCH_MCP_TOOL: MCPTool = {
  name: 'scale_fast_batch',
  title: 'SCALE Fast Local Batch Tools',
  description:
    'Run fast local workspace batch operations in one call: parallel ranged file reads (read_ranges), ripgrep/streaming parallel search (search), or multi-language exported code outline (outline) for TS/JS/Py/Go/Rust.',
  inputSchema: {
    type: 'object',
    properties: {
      operation: {
        type: 'string',
        enum: ['read_ranges', 'search', 'outline'],
        description: 'Batch operation mode',
      },
      cwd: { type: 'string', description: 'Optional workspace root override (defaults to project directory)' },
      requests: {
        type: 'array',
        description: 'File range requests for operation=read_ranges',
        items: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            startLine: { type: 'number' },
            endLine: { type: 'number' },
          },
          required: ['path'],
        },
      },
      maxCharsPerFile: { type: 'number', description: 'Per-file char cap for operation=read_ranges' },
      queries: {
        type: 'array',
        description: 'Parallel search queries for operation=search',
        items: {
          type: 'object',
          properties: {
            pattern: { type: 'string' },
            regex: { type: 'boolean' },
            glob: { type: 'string' },
            maxResults: { type: 'number' },
          },
          required: ['pattern'],
        },
      },
      concurrency: { type: 'number', description: 'Max parallel workers (1-16)' },
      paths: {
        type: 'array',
        items: { type: 'string' },
        description: 'File or directory paths for operation=outline',
      },
    },
    required: ['operation'],
  },
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

export async function handleFastBatchToolCall(
  args: Record<string, unknown>,
  defaultCwd: string,
): Promise<unknown> {
  const operation = asString(args.operation)
  if (!operation) {
    throw new Error('operation is required (read_ranges | search | outline).')
  }
  const cwd = asString(args.cwd) ?? defaultCwd

  switch (operation) {
    case 'read_ranges': {
      const rawRequests = Array.isArray(args.requests) ? args.requests : []
      const requests: FileRangeRequest[] = rawRequests
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .map(item => ({
          path: typeof item.path === 'string' ? item.path : '',
          startLine: asFiniteNumber(item.startLine),
          endLine: asFiniteNumber(item.endLine),
        }))
      return batchReadFileRanges({
        cwd,
        requests,
        maxCharsPerFile: asFiniteNumber(args.maxCharsPerFile),
        concurrency: asFiniteNumber(args.concurrency),
      })
    }

    case 'search': {
      const rawQueries = Array.isArray(args.queries) ? args.queries : []
      const queries: FastSearchQuerySpec[] = rawQueries
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .map(item => ({
          pattern: typeof item.pattern === 'string' ? item.pattern : '',
          regex: item.regex === true,
          glob: asString(item.glob),
          maxResults: asFiniteNumber(item.maxResults),
        }))
      return fastParallelSearch({
        cwd,
        queries,
        concurrency: asFiniteNumber(args.concurrency),
      })
    }

    case 'outline': {
      const rawPaths = Array.isArray(args.paths)
        ? args.paths.filter((item): item is string => typeof item === 'string')
        : []
      return quickCodeOutline({
        cwd,
        paths: rawPaths,
        concurrency: asFiniteNumber(args.concurrency),
      })
    }

    default:
      throw new Error(`Unsupported scale_fast_batch operation: ${operation}`)
  }
}
