import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { AST_NODE_TYPES, parse, type TSESTree } from '@typescript-eslint/typescript-estree'
import { estimateTokens } from '../context/ContextBudget.js'
import type { CodeGraphHit } from './CodeIntelligence.js'

export type AstRepoMapLanguage = 'typescript' | 'javascript' | 'python' | 'go' | 'rust'

export type AstRepoMapSymbolKind =
  | 'function'
  | 'class'
  | 'method'
  | 'interface'
  | 'type'
  | 'enum'
  | 'const'
  | 'struct'
  | 'trait'

export interface AstRepoMapSymbol {
  file: string
  name: string
  kind: AstRepoMapSymbolKind
  line: number
  signature: string
  exported: boolean
  parent?: string
}

export interface AstRepoMapEdge {
  from: string
  to: string
  kind: 'import' | 're-export'
}

export interface AstRepoMapRankedFile {
  file: string
  rank: number
  inDegree: number
  outDegree: number
  symbolCount: number
  language: AstRepoMapLanguage
  symbols: AstRepoMapSymbol[]
  includedInMap: boolean
}

export interface AstRepoMapOptions {
  projectDir?: string
  maxTokens?: number
  focusFiles?: string[]
  query?: string
  maxFiles?: number
}

export interface AstRepoMapResult {
  projectDir: string
  files: string[]
  symbols: AstRepoMapSymbol[]
  edges: AstRepoMapEdge[]
  rankedFiles: AstRepoMapRankedFile[]
  markdown: string
  estimatedTokens: number
  truncated: boolean
}

export interface QueryAstRepoMapOptions {
  projectDir?: string
  query: string
  limit?: number
  maxFiles?: number
  includeImpact?: boolean
}

export interface AstBlastRadiusEntry {
  file: string
  impact: string
  confidence: number
  hop: number
}

interface RawImportRef {
  specifier: string
  kind: 'import' | 're-export'
}

interface ExtractedFileInfo {
  file: string
  language: AstRepoMapLanguage
  symbols: AstRepoMapSymbol[]
  imports: RawImportRef[]
}

const TS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts'])
const JS_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.cjs'])
const ALL_SUPPORTED_EXTENSIONS = new Set([
  ...TS_EXTENSIONS,
  ...JS_EXTENSIONS,
  '.py',
  '.go',
  '.rs',
])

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
  '.nuxt',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  'vendor',
])

const MAX_FILE_BYTES = 512 * 1024
const PAGERANK_DAMPING = 0.85
const PAGERANK_ITERATIONS = 20

export function buildAstRepoMap(options: AstRepoMapOptions = {}): AstRepoMapResult {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const maxTokens = Math.max(0, Math.floor(options.maxTokens ?? 4000))
  const maxFiles = Math.max(1, Math.floor(options.maxFiles ?? 400))

  if (!existsSync(projectDir)) {
    return {
      projectDir,
      files: [],
      symbols: [],
      edges: [],
      rankedFiles: [],
      markdown: '',
      estimatedTokens: 0,
      truncated: false,
    }
  }

  const discovered = discoverSupportedFiles(projectDir)
  const fileCapTruncated = discovered.length > maxFiles
  const files = discovered.slice(0, maxFiles)
  const fileSet = new Set(files)

  const fileInfos = new Map<string, ExtractedFileInfo>()
  const allSymbols: AstRepoMapSymbol[] = []

  for (const relPath of files) {
    const absPath = join(projectDir, relPath)
    const info = extractFileInfo(absPath, relPath)
    fileInfos.set(relPath, info)
    allSymbols.push(...info.symbols)
  }

  const edges = buildDependencyEdges(files, fileSet, fileInfos)
  const { ranks, inDegrees, outDegrees } = computeDeterministicPageRank(
    files,
    edges,
    fileInfos,
    options.focusFiles,
    options.query,
  )

  const rankedFiles: AstRepoMapRankedFile[] = files
    .map(file => {
      const info = fileInfos.get(file)!
      return {
        file,
        rank: ranks.get(file) ?? 0,
        inDegree: inDegrees.get(file) ?? 0,
        outDegree: outDegrees.get(file) ?? 0,
        symbolCount: info.symbols.length,
        language: info.language,
        symbols: info.symbols,
        includedInMap: false,
      }
    })
    .sort((a, b) => {
      if (Math.abs(b.rank - a.rank) > 1e-12) return b.rank - a.rank
      if (b.inDegree !== a.inDegree) return b.inDegree - a.inDegree
      return a.file.localeCompare(b.file)
    })

  const rendered = renderRepoMapMarkdown(rankedFiles, maxTokens, options.query)

  return {
    projectDir,
    files,
    symbols: allSymbols,
    edges,
    rankedFiles,
    markdown: rendered.markdown,
    estimatedTokens: rendered.estimatedTokens,
    truncated: fileCapTruncated || rendered.truncated,
  }
}

export function queryAstRepoMap(options: QueryAstRepoMapOptions): CodeGraphHit[] {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const query = options.query.trim()
  const limit = Math.max(1, Math.floor(options.limit ?? 15))
  const repoMap = buildAstRepoMap({
    projectDir,
    query: query || undefined,
    maxTokens: 4000,
    maxFiles: options.maxFiles,
  })

  if (repoMap.files.length === 0) return []

  const maxRank = repoMap.rankedFiles.reduce((acc, item) => Math.max(acc, item.rank), 0) || 1
  const rankByFile = new Map(repoMap.rankedFiles.map(item => [item.file, item.rank / maxRank]))

  if (!query) {
    return repoMap.rankedFiles.slice(0, limit).map(entry => {
      const topSymbol = entry.symbols.find(sym => sym.exported) ?? entry.symbols[0]
      const normalizedRank = rankByFile.get(entry.file) ?? 0
      return {
        provider: 'ast-repomap',
        file: entry.file,
        symbol: topSymbol?.name,
        line: topSymbol?.line,
        reason: `top PageRank module (rank=${entry.rank.toFixed(4)}, in=${entry.inDegree})`,
        confidence: roundConfidence(0.55 + normalizedRank * 0.3),
      }
    })
  }

  const lowerQuery = query.toLowerCase()
  const tokens = tokenizeQuery(query)
  const scoredHits: Array<{ score: number; hit: CodeGraphHit }> = []
  const matchedFiles = new Set<string>()

  for (const sym of repoMap.symbols) {
    const symLower = sym.name.toLowerCase()
    const baseNameLower = (sym.name.includes('.') ? sym.name.split('.').pop() ?? sym.name : sym.name).toLowerCase()
    const sigLower = sym.signature.toLowerCase()
    let matchScore = 0
    let matchReason = ''

    if (symLower === lowerQuery || baseNameLower === lowerQuery) {
      matchScore = 100
      matchReason = `exact AST ${sym.kind} match (${sym.name})`
    } else if (symLower.startsWith(lowerQuery) || baseNameLower.startsWith(lowerQuery)) {
      matchScore = 84
      matchReason = `prefix AST ${sym.kind} match (${sym.name})`
    } else if (symLower.includes(lowerQuery)) {
      matchScore = 76
      matchReason = `AST ${sym.kind} match (${sym.name})`
    } else if (tokens.length > 0) {
      const matchedTokens = tokens.filter(token => symLower.includes(token) || sigLower.includes(token))
      if (matchedTokens.length > 0) {
        const coverage = matchedTokens.length / tokens.length
        matchScore = 45 + Math.round(coverage * 30)
        matchReason = `AST ${sym.kind} keyword match (${matchedTokens.join(', ')})`
      }
    }

    if (matchScore > 0) {
      const exportBonus = sym.exported ? 6 : 0
      const pageRankBonus = (rankByFile.get(sym.file) ?? 0) * 12
      const totalScore = matchScore + exportBonus + pageRankBonus
      matchedFiles.add(sym.file)
      scoredHits.push({
        score: totalScore,
        hit: {
          provider: 'ast-repomap',
          file: sym.file,
          symbol: sym.name,
          line: sym.line,
          reason: matchReason,
          confidence: roundConfidence(Math.min(0.95, 0.5 + totalScore / 260)),
        },
      })
    }
  }

  for (const entry of repoMap.rankedFiles) {
    const pathLower = entry.file.toLowerCase()
    let pathScore = 0
    let pathReason = ''

    if (pathLower.includes(lowerQuery)) {
      pathScore = 66
      pathReason = 'file path matched in AST RepoMap'
    } else if (tokens.length > 0) {
      const matchedTokens = tokens.filter(token => pathLower.includes(token))
      if (matchedTokens.length > 0) {
        const coverage = matchedTokens.length / tokens.length
        pathScore = 36 + Math.round(coverage * 24)
        pathReason = `file path keyword match (${matchedTokens.join(', ')})`
      }
    }

    if (pathScore > 0) {
      matchedFiles.add(entry.file)
      const topSymbol = entry.symbols.find(sym => sym.exported) ?? entry.symbols[0]
      const totalScore = pathScore + (rankByFile.get(entry.file) ?? 0) * 10
      scoredHits.push({
        score: totalScore,
        hit: {
          provider: 'ast-repomap',
          file: entry.file,
          symbol: topSymbol?.name,
          line: topSymbol?.line,
          reason: pathReason,
          confidence: roundConfidence(Math.min(0.88, 0.45 + totalScore / 220)),
        },
      })
    }
  }

  if (options.includeImpact && matchedFiles.size > 0) {
    const blast = computeAstBlastRadius(repoMap, Array.from(matchedFiles))
    for (const item of blast) {
      if (matchedFiles.has(item.file)) continue
      const rankedEntry = repoMap.rankedFiles.find(entry => entry.file === item.file)
      const topSymbol = rankedEntry?.symbols.find(sym => sym.exported) ?? rankedEntry?.symbols[0]
      const impactScore = item.hop === 1 ? 58 : 42
      scoredHits.push({
        score: impactScore + (rankByFile.get(item.file) ?? 0) * 8,
        hit: {
          provider: 'ast-repomap',
          file: item.file,
          symbol: topSymbol?.name,
          line: topSymbol?.line,
          reason: item.impact,
          confidence: item.confidence,
        },
      })
    }
  }

  scoredHits.sort((a, b) => {
    if (Math.abs(b.score - a.score) > 1e-9) return b.score - a.score
    if (a.hit.file !== b.hit.file) return a.hit.file.localeCompare(b.hit.file)
    return (a.hit.line ?? 0) - (b.hit.line ?? 0)
  })

  const deduped: CodeGraphHit[] = []
  const seen = new Set<string>()
  for (const item of scoredHits) {
    const key = `${item.hit.file}:${item.hit.symbol ?? ''}:${item.hit.line ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    deduped.push(item.hit)
    if (deduped.length >= limit) break
  }

  return deduped
}

export function computeAstBlastRadius(
  repoMap: AstRepoMapResult,
  focusFiles: string[],
  maxHops = 2,
): AstBlastRadiusEntry[] {
  const normalizedFocus = new Set(focusFiles.map(normalizeRelPath).filter(Boolean))
  if (normalizedFocus.size === 0) return []

  const reverseDeps = new Map<string, string[]>()
  for (const edge of repoMap.edges) {
    const existing = reverseDeps.get(edge.to)
    if (existing) {
      if (!existing.includes(edge.from)) existing.push(edge.from)
    } else {
      reverseDeps.set(edge.to, [edge.from])
    }
  }

  const visited = new Set<string>(normalizedFocus)
  const results: AstBlastRadiusEntry[] = []
  let frontier: Array<{ file: string; source: string }> = Array.from(normalizedFocus).map(file => ({
    file,
    source: file,
  }))

  for (let hop = 1; hop <= maxHops && frontier.length > 0; hop += 1) {
    const nextFrontier: Array<{ file: string; source: string }> = []
    for (const current of frontier) {
      const importers = (reverseDeps.get(current.file) ?? []).slice().sort((a, b) => a.localeCompare(b))
      for (const importer of importers) {
        if (visited.has(importer)) continue
        visited.add(importer)
        results.push({
          file: importer,
          impact: hop === 1
            ? `direct importer of ${current.file} (AST RepoMap)`
            : `transitive importer of ${current.source} via ${current.file} (AST RepoMap)`,
          confidence: hop === 1 ? 0.82 : 0.64,
          hop,
        })
        nextFrontier.push({ file: importer, source: current.source })
      }
    }
    frontier = nextFrontier
  }

  return results
}

function discoverSupportedFiles(projectDir: string): string[] {
  const results: string[] = []
  walkDir(projectDir, projectDir, results)
  results.sort((a, b) => a.localeCompare(b))
  return results
}

function walkDir(currentDir: string, projectDir: string, out: string[]): void {
  let entries: Dirent[]
  try {
    entries = readdirSync(currentDir, { withFileTypes: true })
  } catch {
    return
  }

  for (const entry of entries) {
    const abs = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORED_DIRS.has(entry.name)) {
        walkDir(abs, projectDir, out)
      }
      continue
    }
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (!ALL_SUPPORTED_EXTENSIONS.has(ext)) continue
    try {
      const stats = statSync(abs)
      if (stats.size > MAX_FILE_BYTES) continue
    } catch {
      continue
    }
    out.push(normalizeRelPath(relative(projectDir, abs)))
  }
}

function extractFileInfo(absPath: string, relPath: string): ExtractedFileInfo {
  const ext = extname(relPath).toLowerCase()
  let content = ''
  try {
    content = readFileSync(absPath, 'utf-8')
  } catch {
    return {
      file: relPath,
      language: detectLanguage(ext),
      symbols: [],
      imports: [],
    }
  }

  if (TS_EXTENSIONS.has(ext) || JS_EXTENSIONS.has(ext)) {
    return extractTsJsFile(relPath, ext, content)
  }
  if (ext === '.py') {
    return extractPythonFile(relPath, content)
  }
  if (ext === '.go') {
    return extractGoFile(relPath, content)
  }
  return extractRustFile(relPath, content)
}

function detectLanguage(ext: string): AstRepoMapLanguage {
  if (TS_EXTENSIONS.has(ext)) return 'typescript'
  if (JS_EXTENSIONS.has(ext)) return 'javascript'
  if (ext === '.py') return 'python'
  if (ext === '.go') return 'go'
  return 'rust'
}

function extractTsJsFile(relPath: string, ext: string, content: string): ExtractedFileInfo {
  const language: AstRepoMapLanguage = TS_EXTENSIONS.has(ext) ? 'typescript' : 'javascript'
  try {
    const ast = parse(content, {
      loc: true,
      range: false,
      jsx: ext === '.tsx' || ext === '.jsx',
      errorOnUnknownASTType: false,
    })

    const localDecls = new Map<string, AstRepoMapSymbol[]>()
    const exportedSymbols: AstRepoMapSymbol[] = []
    const imports: RawImportRef[] = []

    for (const stmt of ast.body) {
      if (stmt.type === AST_NODE_TYPES.ImportDeclaration) {
        if (typeof stmt.source.value === 'string') {
          imports.push({ specifier: stmt.source.value, kind: 'import' })
        }
        continue
      }

      if (stmt.type === AST_NODE_TYPES.ExportAllDeclaration) {
        if (typeof stmt.source.value === 'string') {
          imports.push({ specifier: stmt.source.value, kind: 're-export' })
        }
        continue
      }

      if (stmt.type === AST_NODE_TYPES.ExportNamedDeclaration) {
        if (stmt.source && typeof stmt.source.value === 'string') {
          imports.push({ specifier: stmt.source.value, kind: 're-export' })
        }
        if (stmt.declaration) {
          exportedSymbols.push(...extractDeclarationSymbols(relPath, stmt.declaration, true))
        } else if (!stmt.source) {
          for (const spec of stmt.specifiers) {
            if (spec.type === AST_NODE_TYPES.ExportSpecifier && spec.local.type === AST_NODE_TYPES.Identifier) {
              const matched = localDecls.get(spec.local.name)
              if (matched) {
                for (const sym of matched) {
                  exportedSymbols.push({ ...sym, exported: true })
                }
              }
            }
          }
        }
        continue
      }

      if (stmt.type === AST_NODE_TYPES.ExportDefaultDeclaration) {
        exportedSymbols.push(...extractDefaultExportSymbols(relPath, stmt.declaration))
        continue
      }

      const localExtracted = extractDeclarationSymbols(relPath, stmt, false)
      for (const sym of localExtracted) {
        const key = sym.parent ?? sym.name
        const bucket = localDecls.get(key)
        if (bucket) bucket.push(sym)
        else localDecls.set(key, [sym])
      }
    }

    collectDynamicImports(ast, imports)

    const finalSymbols = exportedSymbols.length > 0
      ? dedupeSymbols(exportedSymbols)
      : dedupeSymbols(Array.from(localDecls.values()).flat())

    return {
      file: relPath,
      language,
      symbols: finalSymbols,
      imports: dedupeRawImports(imports),
    }
  } catch {
    return extractTsJsRegexFallback(relPath, language, content)
  }
}

function extractDeclarationSymbols(
  file: string,
  node: TSESTree.ProgramStatement | TSESTree.NamedExportDeclarations,
  exported: boolean,
): AstRepoMapSymbol[] {
  const line = node.loc?.start.line ?? 1
  const prefix = exported ? 'export ' : ''

  switch (node.type) {
    case AST_NODE_TYPES.FunctionDeclaration: {
      if (!node.id?.name) return []
      const asyncPrefix = node.async ? 'async ' : ''
      const params = formatParams(node.params)
      return [{
        file,
        name: node.id.name,
        kind: 'function',
        line,
        signature: `${prefix}${asyncPrefix}function ${node.id.name}(${params})`,
        exported,
      }]
    }

    case AST_NODE_TYPES.ClassDeclaration: {
      if (!node.id?.name) return []
      const className = node.id.name
      const symbols: AstRepoMapSymbol[] = [{
        file,
        name: className,
        kind: 'class',
        line,
        signature: `${prefix}class ${className}`,
        exported,
      }]
      symbols.push(...extractClassMembers(file, className, node.body.body, exported))
      return symbols
    }

    case AST_NODE_TYPES.TSInterfaceDeclaration: {
      return [{
        file,
        name: node.id.name,
        kind: 'interface',
        line,
        signature: `${prefix}interface ${node.id.name}`,
        exported,
      }]
    }

    case AST_NODE_TYPES.TSTypeAliasDeclaration: {
      return [{
        file,
        name: node.id.name,
        kind: 'type',
        line,
        signature: `${prefix}type ${node.id.name}`,
        exported,
      }]
    }

    case AST_NODE_TYPES.TSEnumDeclaration: {
      return [{
        file,
        name: node.id.name,
        kind: 'enum',
        line,
        signature: `${prefix}enum ${node.id.name}`,
        exported,
      }]
    }

    case AST_NODE_TYPES.VariableDeclaration: {
      const results: AstRepoMapSymbol[] = []
      for (const decl of node.declarations) {
        if (decl.id.type !== AST_NODE_TYPES.Identifier) continue
        const declLine = decl.loc?.start.line ?? line
        const name = decl.id.name
        if (
          decl.init &&
          (decl.init.type === AST_NODE_TYPES.ArrowFunctionExpression ||
            decl.init.type === AST_NODE_TYPES.FunctionExpression)
        ) {
          const asyncPrefix = decl.init.async ? 'async ' : ''
          const params = formatParams(decl.init.params)
          results.push({
            file,
            name,
            kind: 'function',
            line: declLine,
            signature: `${prefix}${node.kind} ${name} = ${asyncPrefix}(${params}) => ...`,
            exported,
          })
        } else if (exported) {
          results.push({
            file,
            name,
            kind: 'const',
            line: declLine,
            signature: `${prefix}${node.kind} ${name}`,
            exported,
          })
        }
      }
      return results
    }

    default:
      return []
  }
}

function extractDefaultExportSymbols(
  file: string,
  decl: TSESTree.DefaultExportDeclarations,
): AstRepoMapSymbol[] {
  const line = decl.loc?.start.line ?? 1
  if (decl.type === AST_NODE_TYPES.FunctionDeclaration) {
    const name = decl.id?.name ?? 'default'
    const asyncPrefix = decl.async ? 'async ' : ''
    const params = formatParams(decl.params)
    return [{
      file,
      name,
      kind: 'function',
      line,
      signature: `export default ${asyncPrefix}function ${name}(${params})`,
      exported: true,
    }]
  }
  if (decl.type === AST_NODE_TYPES.ClassDeclaration) {
    const className = decl.id?.name ?? 'default'
    const symbols: AstRepoMapSymbol[] = [{
      file,
      name: className,
      kind: 'class',
      line,
      signature: `export default class ${className}`,
      exported: true,
    }]
    symbols.push(...extractClassMembers(file, className, decl.body.body, true))
    return symbols
  }
  if (decl.type === AST_NODE_TYPES.TSInterfaceDeclaration) {
    return [{
      file,
      name: decl.id.name,
      kind: 'interface',
      line,
      signature: `export default interface ${decl.id.name}`,
      exported: true,
    }]
  }
  return []
}

function extractClassMembers(
  file: string,
  className: string,
  elements: TSESTree.ClassElement[],
  exported: boolean,
): AstRepoMapSymbol[] {
  const methods: AstRepoMapSymbol[] = []
  for (const element of elements) {
    if (element.type === AST_NODE_TYPES.MethodDefinition) {
      if (element.accessibility === 'private') continue
      if (element.key.type !== AST_NODE_TYPES.Identifier) continue
      const methodName = element.key.name
      if (methodName === 'constructor') continue
      const line = element.loc?.start.line ?? 1
      const staticPrefix = element.static ? 'static ' : ''
      const kindPrefix = element.kind === 'get' || element.kind === 'set' ? `${element.kind} ` : ''
      const params = element.value.type === AST_NODE_TYPES.FunctionExpression ||
        element.value.type === AST_NODE_TYPES.TSEmptyBodyFunctionExpression
        ? formatParams(element.value.params)
        : ''
      methods.push({
        file,
        name: `${className}.${methodName}`,
        kind: 'method',
        line,
        signature: `${staticPrefix}${kindPrefix}${className}.${methodName}(${params})`,
        exported,
        parent: className,
      })
      continue
    }

    if (
      element.type === AST_NODE_TYPES.PropertyDefinition &&
      element.accessibility !== 'private' &&
      element.key.type === AST_NODE_TYPES.Identifier &&
      element.value &&
      (element.value.type === AST_NODE_TYPES.ArrowFunctionExpression ||
        element.value.type === AST_NODE_TYPES.FunctionExpression)
    ) {
      const methodName = element.key.name
      const params = formatParams(element.value.params)
      methods.push({
        file,
        name: `${className}.${methodName}`,
        kind: 'method',
        line: element.loc?.start.line ?? 1,
        signature: `${className}.${methodName}(${params})`,
        exported,
        parent: className,
      })
    }
  }
  return methods
}

function formatParams(params: TSESTree.Parameter[]): string {
  return params
    .map(param => {
      switch (param.type) {
        case AST_NODE_TYPES.Identifier:
          return param.name
        case AST_NODE_TYPES.AssignmentPattern:
          return param.left.type === AST_NODE_TYPES.Identifier ? `${param.left.name}?` : '...'
        case AST_NODE_TYPES.RestElement:
          return param.argument.type === AST_NODE_TYPES.Identifier ? `...${param.argument.name}` : '...args'
        case AST_NODE_TYPES.ObjectPattern:
          return '{...}'
        case AST_NODE_TYPES.ArrayPattern:
          return '[...]'
        case AST_NODE_TYPES.TSParameterProperty:
          return param.parameter.type === AST_NODE_TYPES.Identifier
            ? param.parameter.name
            : param.parameter.left.type === AST_NODE_TYPES.Identifier
              ? `${param.parameter.left.name}?`
              : 'param'
        default:
          return 'param'
      }
    })
    .join(', ')
}

function collectDynamicImports(root: TSESTree.Program, out: RawImportRef[]): void {
  const stack: unknown[] = [root]
  const visited = new WeakSet<object>()

  while (stack.length > 0) {
    const current = stack.pop()
    if (!current || typeof current !== 'object') continue
    if (visited.has(current)) continue
    visited.add(current)

    if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i -= 1) {
        stack.push(current[i])
      }
      continue
    }

    const record = current as Record<string, unknown>
    const nodeType = record.type
    if (nodeType === AST_NODE_TYPES.ImportExpression) {
      const source = record.source as Record<string, unknown> | undefined
      if (source?.type === AST_NODE_TYPES.Literal && typeof source.value === 'string') {
        out.push({ specifier: source.value, kind: 'import' })
      }
    } else if (nodeType === AST_NODE_TYPES.CallExpression) {
      const callee = record.callee as Record<string, unknown> | undefined
      const args = record.arguments
      if (
        callee?.type === AST_NODE_TYPES.Identifier &&
        callee.name === 'require' &&
        Array.isArray(args) &&
        args.length > 0
      ) {
        const firstArg = args[0] as Record<string, unknown> | undefined
        if (firstArg?.type === AST_NODE_TYPES.Literal && typeof firstArg.value === 'string') {
          out.push({ specifier: firstArg.value, kind: 'import' })
        }
      }
    }

    for (const [key, value] of Object.entries(record)) {
      if (key === 'loc' || key === 'range' || key === 'parent' || key === 'tokens' || key === 'comments') continue
      if (value && typeof value === 'object') {
        stack.push(value)
      }
    }
  }
}

function extractTsJsRegexFallback(
  relPath: string,
  language: AstRepoMapLanguage,
  content: string,
): ExtractedFileInfo {
  const symbols: AstRepoMapSymbol[] = []
  const imports: RawImportRef[] = []
  const lines = content.split(/\r?\n/)

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNum = i + 1

    const importMatch = line.match(/^\s*import\s+.*?\bfrom\s+['"]([^'"]+)['"]/)
    if (importMatch) {
      imports.push({ specifier: importMatch[1], kind: 'import' })
      continue
    }
    const reExportMatch = line.match(/^\s*export\s+(?:\*|\{[^}]*\})\s+from\s+['"]([^'"]+)['"]/)
    if (reExportMatch) {
      imports.push({ specifier: reExportMatch[1], kind: 're-export' })
      continue
    }
    const fnMatch = line.match(/^\s*export\s+(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/)
    if (fnMatch) {
      symbols.push({
        file: relPath,
        name: fnMatch[1],
        kind: 'function',
        line: lineNum,
        signature: `export function ${fnMatch[1]}(${fnMatch[2].trim()})`,
        exported: true,
      })
      continue
    }
    const clsMatch = line.match(/^\s*export\s+(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/)
    if (clsMatch) {
      symbols.push({
        file: relPath,
        name: clsMatch[1],
        kind: 'class',
        line: lineNum,
        signature: `export class ${clsMatch[1]}`,
        exported: true,
      })
      continue
    }
    const ifaceMatch = line.match(/^\s*export\s+interface\s+([A-Za-z_$][\w$]*)/)
    if (ifaceMatch) {
      symbols.push({
        file: relPath,
        name: ifaceMatch[1],
        kind: 'interface',
        line: lineNum,
        signature: `export interface ${ifaceMatch[1]}`,
        exported: true,
      })
      continue
    }
    const typeMatch = line.match(/^\s*export\s+type\s+([A-Za-z_$][\w$]*)/)
    if (typeMatch) {
      symbols.push({
        file: relPath,
        name: typeMatch[1],
        kind: 'type',
        line: lineNum,
        signature: `export type ${typeMatch[1]}`,
        exported: true,
      })
    }
  }

  return { file: relPath, language, symbols, imports: dedupeRawImports(imports) }
}

function extractPythonFile(relPath: string, content: string): ExtractedFileInfo {
  const symbols: AstRepoMapSymbol[] = []
  const imports: RawImportRef[] = []
  const lines = content.split(/\r?\n/)
  let currentClass: { name: string; indent: number } | null = null

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNum = i + 1
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue

    const indent = line.length - line.trimStart().length
    if (currentClass && indent <= currentClass.indent) {
      currentClass = null
    }

    const fromMatch = line.match(/^\s*from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(.+)/)
    if (fromMatch) {
      const baseSpec = fromMatch[1].trim()
      imports.push({ specifier: baseSpec, kind: 'import' })
      const importedNames = fromMatch[2]
        .replace(/[()]/g, '')
        .split(',')
        .map(part => part.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
        .filter(name => /^[A-Za-z_]\w*$/.test(name))
      for (const name of importedNames) {
        const combined = baseSpec.endsWith('.') ? `${baseSpec}${name}` : `${baseSpec}.${name}`
        imports.push({ specifier: combined, kind: 'import' })
      }
      continue
    }

    const importMatch = line.match(/^\s*import\s+([A-Za-z_][A-Za-z0-9_.]*(?:\s+as\s+\w+)?(?:\s*,\s*[A-Za-z_][A-Za-z0-9_.]*(?:\s+as\s+\w+)?)*)/)
    if (importMatch) {
      const mods = importMatch[1]
        .split(',')
        .map(part => part.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
        .filter(Boolean)
      for (const mod of mods) {
        imports.push({ specifier: mod, kind: 'import' })
      }
      continue
    }

    const classMatch = line.match(/^(\s*)class\s+([A-Za-z_]\w*)(?:\(([^)]*)\))?\s*:/)
    if (classMatch) {
      const clsIndent = classMatch[1].length
      const clsName = classMatch[2]
      const bases = classMatch[3]?.trim()
      currentClass = { name: clsName, indent: clsIndent }
      symbols.push({
        file: relPath,
        name: clsName,
        kind: 'class',
        line: lineNum,
        signature: bases ? `class ${clsName}(${bases})` : `class ${clsName}`,
        exported: !clsName.startsWith('_'),
      })
      continue
    }

    const defMatch = line.match(/^(\s*)(async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)
    if (defMatch) {
      const fnIndent = defMatch[1].length
      const asyncPrefix = defMatch[2] ? 'async ' : ''
      const fnName = defMatch[3]
      const params = defMatch[4].trim()
      if (currentClass && fnIndent > currentClass.indent) {
        symbols.push({
          file: relPath,
          name: `${currentClass.name}.${fnName}`,
          kind: 'method',
          line: lineNum,
          signature: `${asyncPrefix}def ${currentClass.name}.${fnName}(${params})`,
          exported: !fnName.startsWith('_') || fnName === '__init__',
          parent: currentClass.name,
        })
      } else if (fnIndent === 0) {
        symbols.push({
          file: relPath,
          name: fnName,
          kind: 'function',
          line: lineNum,
          signature: `${asyncPrefix}def ${fnName}(${params})`,
          exported: !fnName.startsWith('_'),
        })
      }
    }
  }

  return { file: relPath, language: 'python', symbols, imports: dedupeRawImports(imports) }
}

function extractGoFile(relPath: string, content: string): ExtractedFileInfo {
  const symbols: AstRepoMapSymbol[] = []
  const imports: RawImportRef[] = []
  const lines = content.split(/\r?\n/)
  let inImportBlock = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNum = i + 1
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('//')) continue

    if (inImportBlock) {
      if (trimmed.startsWith(')')) {
        inImportBlock = false
        continue
      }
      const blockImport = trimmed.match(/^(?:[A-Za-z_.]\w*\s+)?"([^"]+)"/)
      if (blockImport) {
        imports.push({ specifier: blockImport[1], kind: 'import' })
      }
      continue
    }

    if (/^import\s*\($/.test(trimmed)) {
      inImportBlock = true
      continue
    }

    const singleImport = trimmed.match(/^import\s+(?:[A-Za-z_.]\w*\s+)?"([^"]+)"/)
    if (singleImport) {
      imports.push({ specifier: singleImport[1], kind: 'import' })
      continue
    }

    const methodMatch = line.match(/^func\s+\(\s*\w+\s+\*?([A-Za-z_]\w*)\s*\)\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/)
    if (methodMatch) {
      const recv = methodMatch[1]
      const methodName = methodMatch[2]
      const params = methodMatch[3].trim()
      symbols.push({
        file: relPath,
        name: `${recv}.${methodName}`,
        kind: 'method',
        line: lineNum,
        signature: `func (${recv}) ${methodName}(${params})`,
        exported: /^[A-Z]/.test(methodName),
        parent: recv,
      })
      continue
    }

    const funcMatch = line.match(/^func\s+([A-Za-z_]\w*)\s*(?:\[[^\]]*\])?\s*\(([^)]*)\)/)
    if (funcMatch) {
      const fnName = funcMatch[1]
      const params = funcMatch[2].trim()
      symbols.push({
        file: relPath,
        name: fnName,
        kind: 'function',
        line: lineNum,
        signature: `func ${fnName}(${params})`,
        exported: /^[A-Z]/.test(fnName),
      })
      continue
    }

    const structMatch = line.match(/^type\s+([A-Za-z_]\w*)\s+struct\b/)
    if (structMatch) {
      symbols.push({
        file: relPath,
        name: structMatch[1],
        kind: 'struct',
        line: lineNum,
        signature: `type ${structMatch[1]} struct`,
        exported: /^[A-Z]/.test(structMatch[1]),
      })
      continue
    }

    const ifaceMatch = line.match(/^type\s+([A-Za-z_]\w*)\s+interface\b/)
    if (ifaceMatch) {
      symbols.push({
        file: relPath,
        name: ifaceMatch[1],
        kind: 'interface',
        line: lineNum,
        signature: `type ${ifaceMatch[1]} interface`,
        exported: /^[A-Z]/.test(ifaceMatch[1]),
      })
      continue
    }

    const typeMatch = line.match(/^type\s+([A-Za-z_]\w*)\s+/)
    if (typeMatch) {
      symbols.push({
        file: relPath,
        name: typeMatch[1],
        kind: 'type',
        line: lineNum,
        signature: `type ${typeMatch[1]}`,
        exported: /^[A-Z]/.test(typeMatch[1]),
      })
    }
  }

  return { file: relPath, language: 'go', symbols, imports: dedupeRawImports(imports) }
}

function extractRustFile(relPath: string, content: string): ExtractedFileInfo {
  const symbols: AstRepoMapSymbol[] = []
  const imports: RawImportRef[] = []
  const lines = content.split(/\r?\n/)
  let implType: string | null = null
  let braceDepth = 0
  let implStartDepth = -1

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const lineNum = i + 1
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('//')) continue

    const modMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)\s*;/)
    if (modMatch) {
      imports.push({ specifier: `mod:${modMatch[1]}`, kind: 'import' })
    }

    const useMatch = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?use\s+(crate|super|self)::([A-Za-z0-9_:{}*,\s]+);/)
    if (useMatch) {
      imports.push({ specifier: `${useMatch[1]}::${useMatch[2].trim()}`, kind: 'import' })
    }

    const implMatch = trimmed.match(/^impl(?:<[^>]*>)?\s+(?:[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*(?:<[^>]*>)?\s+for\s+)?([A-Za-z_]\w*)/)
    if (implMatch && trimmed.includes('{')) {
      implType = implMatch[1]
      implStartDepth = braceDepth
    }

    const fnMatch = trimmed.match(/^(pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(([^)]*)\)/)
    if (fnMatch) {
      const exported = Boolean(fnMatch[1])
      const fnName = fnMatch[2]
      const params = fnMatch[3].trim()
      if (implType && braceDepth > implStartDepth) {
        symbols.push({
          file: relPath,
          name: `${implType}.${fnName}`,
          kind: 'method',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}fn ${implType}::${fnName}(${params})`,
          exported,
          parent: implType,
        })
      } else {
        symbols.push({
          file: relPath,
          name: fnName,
          kind: 'function',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}fn ${fnName}(${params})`,
          exported,
        })
      }
    } else {
      const structMatch = trimmed.match(/^(pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/)
      if (structMatch) {
        const exported = Boolean(structMatch[1])
        symbols.push({
          file: relPath,
          name: structMatch[2],
          kind: 'struct',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}struct ${structMatch[2]}`,
          exported,
        })
      }

      const enumMatch = trimmed.match(/^(pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/)
      if (enumMatch) {
        const exported = Boolean(enumMatch[1])
        symbols.push({
          file: relPath,
          name: enumMatch[2],
          kind: 'enum',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}enum ${enumMatch[2]}`,
          exported,
        })
      }

      const traitMatch = trimmed.match(/^(pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/)
      if (traitMatch) {
        const exported = Boolean(traitMatch[1])
        symbols.push({
          file: relPath,
          name: traitMatch[2],
          kind: 'trait',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}trait ${traitMatch[2]}`,
          exported,
        })
      }

      const typeMatch = trimmed.match(/^(pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)/)
      if (typeMatch) {
        const exported = Boolean(typeMatch[1])
        symbols.push({
          file: relPath,
          name: typeMatch[2],
          kind: 'type',
          line: lineNum,
          signature: `${exported ? 'pub ' : ''}type ${typeMatch[2]}`,
          exported,
        })
      }
    }

    const opens = (trimmed.match(/\{/g) ?? []).length
    const closes = (trimmed.match(/\}/g) ?? []).length
    braceDepth = Math.max(0, braceDepth + opens - closes)
    if (implType && braceDepth <= implStartDepth) {
      implType = null
      implStartDepth = -1
    }
  }

  return { file: relPath, language: 'rust', symbols, imports: dedupeRawImports(imports) }
}

function buildDependencyEdges(
  files: string[],
  fileSet: Set<string>,
  fileInfos: Map<string, ExtractedFileInfo>,
): AstRepoMapEdge[] {
  const edges: AstRepoMapEdge[] = []
  const seen = new Set<string>()
  const goFilesByDir = new Map<string, string[]>()

  for (const file of files) {
    if (extname(file).toLowerCase() === '.go') {
      const dir = normalizeRelPath(dirname(file))
      const bucket = goFilesByDir.get(dir)
      if (bucket) bucket.push(file)
      else goFilesByDir.set(dir, [file])
    }
  }

  for (const file of files) {
    const info = fileInfos.get(file)
    if (!info) continue
    for (const imp of info.imports) {
      const targets = resolveImportTargets(file, info.language, imp.specifier, fileSet, goFilesByDir)
      for (const target of targets) {
        if (target === file) continue
        const key = `${file}->${target}:${imp.kind}`
        if (seen.has(key)) continue
        seen.add(key)
        edges.push({ from: file, to: target, kind: imp.kind })
      }
    }
  }

  edges.sort((a, b) => {
    if (a.from !== b.from) return a.from.localeCompare(b.from)
    if (a.to !== b.to) return a.to.localeCompare(b.to)
    return a.kind.localeCompare(b.kind)
  })

  return edges
}

function resolveImportTargets(
  fromFile: string,
  language: AstRepoMapLanguage,
  specifier: string,
  fileSet: Set<string>,
  goFilesByDir: Map<string, string[]>,
): string[] {
  if (language === 'typescript' || language === 'javascript') {
    return resolveTsJsImport(fromFile, specifier, fileSet)
  }
  if (language === 'python') {
    return resolvePythonImport(fromFile, specifier, fileSet)
  }
  if (language === 'go') {
    return resolveGoImport(specifier, goFilesByDir)
  }
  return resolveRustImport(fromFile, specifier, fileSet)
}

function resolveTsJsImport(fromFile: string, specifier: string, fileSet: Set<string>): string[] {
  if (!specifier.startsWith('.')) return []
  const baseDir = dirname(fromFile)
  const rawJoined = normalizeRelPath(join(baseDir, specifier))
  const candidates: string[] = [rawJoined]

  const ext = extname(rawJoined).toLowerCase()
  const stem = ext ? rawJoined.slice(0, -ext.length) : rawJoined

  if (ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
    candidates.push(
      `${stem}.ts`,
      `${stem}.tsx`,
      `${stem}.mts`,
      `${stem}.cts`,
      `${stem}.js`,
      `${stem}.jsx`,
      `${stem}.mjs`,
      `${stem}.cjs`,
    )
  } else if (!ext) {
    candidates.push(
      `${rawJoined}.ts`,
      `${rawJoined}.tsx`,
      `${rawJoined}.mts`,
      `${rawJoined}.cts`,
      `${rawJoined}.js`,
      `${rawJoined}.jsx`,
      `${rawJoined}.mjs`,
      `${rawJoined}.cjs`,
      `${rawJoined}/index.ts`,
      `${rawJoined}/index.tsx`,
      `${rawJoined}/index.js`,
      `${rawJoined}/index.jsx`,
      `${rawJoined}/index.mjs`,
    )
  }

  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return [candidate]
  }
  return []
}

function resolvePythonImport(fromFile: string, specifier: string, fileSet: Set<string>): string[] {
  const candidates: string[] = []
  if (specifier.startsWith('.')) {
    const dotMatch = specifier.match(/^(\.+)(.*)$/)
    if (!dotMatch) return []
    const dotCount = dotMatch[1].length
    const remainder = dotMatch[2].replace(/\./g, '/')
    let baseDir = normalizeRelPath(dirname(fromFile))
    if (baseDir === '.') baseDir = ''
    for (let i = 1; i < dotCount; i += 1) {
      baseDir = baseDir.includes('/') ? baseDir.slice(0, baseDir.lastIndexOf('/')) : ''
    }
    const targetBase = [baseDir, remainder].filter(Boolean).join('/')
    if (targetBase) {
      candidates.push(`${targetBase}.py`, `${targetBase}/__init__.py`)
    }
  } else {
    const asPath = specifier.replace(/\./g, '/')
    candidates.push(`${asPath}.py`, `${asPath}/__init__.py`, `src/${asPath}.py`, `src/${asPath}/__init__.py`)
  }

  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return [candidate]
  }
  return []
}

function resolveGoImport(specifier: string, goFilesByDir: Map<string, string[]>): string[] {
  const normalized = specifier.replace(/^\/+|\/+$/g, '')
  if (!normalized) return []
  const matches: string[] = []
  for (const [dir, dirFiles] of goFilesByDir.entries()) {
    if (dir === '.' || !dir) continue
    if (normalized === dir || normalized.endsWith(`/${dir}`)) {
      matches.push(...dirFiles)
    }
  }
  return matches
}

function resolveRustImport(fromFile: string, specifier: string, fileSet: Set<string>): string[] {
  const baseDir = normalizeRelPath(dirname(fromFile))
  const candidates: string[] = []

  if (specifier.startsWith('mod:')) {
    const modName = specifier.slice(4)
    const prefix = baseDir === '.' ? '' : `${baseDir}/`
    candidates.push(`${prefix}${modName}.rs`, `${prefix}${modName}/mod.rs`)
  } else {
    const parts = specifier.split('::').filter(Boolean)
    if (parts.length >= 2) {
      const root = parts[0]
      const seg = parts[1].replace(/[^A-Za-z0-9_]/g, '')
      if (seg) {
        if (root === 'crate') {
          candidates.push(`src/${seg}.rs`, `src/${seg}/mod.rs`, `${seg}.rs`, `${seg}/mod.rs`)
        } else if (root === 'self') {
          const prefix = baseDir === '.' ? '' : `${baseDir}/`
          candidates.push(`${prefix}${seg}.rs`, `${prefix}${seg}/mod.rs`)
        } else if (root === 'super') {
          const parentDir = baseDir.includes('/') ? baseDir.slice(0, baseDir.lastIndexOf('/')) : ''
          const prefix = parentDir ? `${parentDir}/` : ''
          candidates.push(`${prefix}${seg}.rs`, `${prefix}${seg}/mod.rs`)
        }
      }
    }
  }

  for (const candidate of candidates) {
    if (fileSet.has(candidate)) return [candidate]
  }
  return []
}

function computeDeterministicPageRank(
  files: string[],
  edges: AstRepoMapEdge[],
  fileInfos: Map<string, ExtractedFileInfo>,
  focusFiles?: string[],
  query?: string,
): {
  ranks: Map<string, number>
  inDegrees: Map<string, number>
  outDegrees: Map<string, number>
} {
  const n = files.length
  const ranks = new Map<string, number>()
  const inDegrees = new Map<string, number>()
  const outDegrees = new Map<string, number>()

  if (n === 0) {
    return { ranks, inDegrees, outDegrees }
  }

  const incoming = new Map<string, string[]>()
  for (const file of files) {
    inDegrees.set(file, 0)
    outDegrees.set(file, 0)
    incoming.set(file, [])
  }

  // Collapse multi-kind edges between the same (from, to) pair for clean PageRank transition weights
  const uniquePairs = new Set<string>()
  for (const edge of edges) {
    const pairKey = `${edge.from}->${edge.to}`
    if (uniquePairs.has(pairKey)) continue
    uniquePairs.add(pairKey)
    outDegrees.set(edge.from, (outDegrees.get(edge.from) ?? 0) + 1)
    inDegrees.set(edge.to, (inDegrees.get(edge.to) ?? 0) + 1)
    incoming.get(edge.to)?.push(edge.from)
  }

  const personalization = buildPersonalizationVector(files, fileInfos, focusFiles, query)
  let current = new Map<string, number>(personalization)

  for (let iter = 0; iter < PAGERANK_ITERATIONS; iter += 1) {
    let danglingSum = 0
    for (const file of files) {
      if ((outDegrees.get(file) ?? 0) === 0) {
        danglingSum += current.get(file) ?? 0
      }
    }

    const next = new Map<string, number>()
    for (const file of files) {
      const p = personalization.get(file) ?? 1 / n
      let inboundSum = 0
      for (const source of incoming.get(file) ?? []) {
        const sourceOut = outDegrees.get(source) ?? 0
        if (sourceOut > 0) {
          inboundSum += (current.get(source) ?? 0) / sourceOut
        }
      }
      const rank = (1 - PAGERANK_DAMPING) * p + PAGERANK_DAMPING * (danglingSum * p + inboundSum)
      next.set(file, rank)
    }
    current = next
  }

  for (const file of files) {
    ranks.set(file, current.get(file) ?? 0)
  }

  return { ranks, inDegrees, outDegrees }
}

function buildPersonalizationVector(
  files: string[],
  fileInfos: Map<string, ExtractedFileInfo>,
  focusFiles?: string[],
  query?: string,
): Map<string, number> {
  const weights = new Map<string, number>()
  const normalizedFocus = (focusFiles ?? []).map(normalizeRelPath).filter(Boolean)
  const trimmedQuery = query?.trim() ?? ''
  const lowerQuery = trimmedQuery.toLowerCase()
  const queryTokens = trimmedQuery ? tokenizeQuery(trimmedQuery) : []

  let totalWeight = 0
  for (const file of files) {
    let weight = 1.0

    if (normalizedFocus.some(focus => file === focus || file.endsWith(`/${focus}`))) {
      weight += 10.0
    }

    if (trimmedQuery) {
      const lowerFile = file.toLowerCase()
      if (lowerFile.includes(lowerQuery)) {
        weight += 6.0
      } else {
        for (const token of queryTokens) {
          if (lowerFile.includes(token)) weight += 1.5
        }
      }

      const info = fileInfos.get(file)
      if (info) {
        let bestSymbolBoost = 0
        for (const sym of info.symbols) {
          const symLower = sym.name.toLowerCase()
          const leafLower = (sym.name.includes('.') ? sym.name.split('.').pop() ?? sym.name : sym.name).toLowerCase()
          if (symLower === lowerQuery || leafLower === lowerQuery) {
            bestSymbolBoost = Math.max(bestSymbolBoost, 14.0)
          } else if (symLower.includes(lowerQuery)) {
            bestSymbolBoost = Math.max(bestSymbolBoost, 7.0)
          } else if (queryTokens.length > 0) {
            const hits = queryTokens.filter(token => symLower.includes(token)).length
            if (hits > 0) {
              bestSymbolBoost = Math.max(bestSymbolBoost, 2.5 * hits)
            }
          }
        }
        weight += bestSymbolBoost
      }
    }

    weights.set(file, weight)
    totalWeight += weight
  }

  const normalized = new Map<string, number>()
  const divisor = totalWeight > 0 ? totalWeight : files.length
  for (const file of files) {
    normalized.set(file, (weights.get(file) ?? 1) / divisor)
  }
  return normalized
}

function renderRepoMapMarkdown(
  rankedFiles: AstRepoMapRankedFile[],
  maxTokens: number,
  query?: string,
): { markdown: string; estimatedTokens: number; truncated: boolean } {
  if (rankedFiles.length === 0 || maxTokens <= 0) {
    return {
      markdown: '',
      estimatedTokens: 0,
      truncated: rankedFiles.length > 0 && maxTokens <= 0,
    }
  }

  const headerLines = [
    '# AST RepoMap',
    query?.trim() ? `> Query focus: ${query.trim()}` : '',
  ].filter(Boolean)
  let markdown = headerLines.join('\n')

  if (estimateTokens(markdown) > maxTokens) {
    markdown = trimTextToTokenBudget(markdown, maxTokens)
    return {
      markdown,
      estimatedTokens: estimateTokens(markdown),
      truncated: true,
    }
  }

  let truncated = false
  for (const entry of rankedFiles) {
    const fileHeading = `## ${entry.file} (rank=${entry.rank.toFixed(4)}, in=${entry.inDegree})`
    const sortedSymbols = entry.symbols
      .slice()
      .sort((a, b) => Number(b.exported) - Number(a.exported) || a.line - b.line)
    const symbolLines = sortedSymbols.map(sym => `- L${sym.line}: ${sym.signature}`)
    const fullBlock = symbolLines.length > 0
      ? `${fileHeading}\n${symbolLines.join('\n')}`
      : fileHeading

    const candidate = `${markdown}\n\n${fullBlock}`
    if (estimateTokens(candidate) <= maxTokens) {
      markdown = candidate
      entry.includedInMap = true
      continue
    }

    // Try fitting heading + partial subset of symbols within remaining budget
    const headingCandidate = `${markdown}\n\n${fileHeading}`
    if (estimateTokens(headingCandidate) <= maxTokens) {
      let partial = headingCandidate
      let fittedAnySymbol = false
      for (const symLine of symbolLines) {
        const withSym = `${partial}\n${symLine}`
        if (estimateTokens(withSym) <= maxTokens) {
          partial = withSym
          fittedAnySymbol = true
        } else {
          break
        }
      }
      if (fittedAnySymbol || symbolLines.length === 0) {
        markdown = partial
        entry.includedInMap = true
      }
    }

    truncated = true
    break
  }

  if (estimateTokens(markdown) > maxTokens) {
    markdown = trimTextToTokenBudget(markdown, maxTokens)
    truncated = true
  }

  return {
    markdown,
    estimatedTokens: estimateTokens(markdown),
    truncated,
  }
}

function trimTextToTokenBudget(text: string, maxTokens: number): string {
  if (maxTokens <= 0) return ''
  if (estimateTokens(text) <= maxTokens) return text
  let low = 0
  let high = text.length
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (estimateTokens(text.slice(0, mid)) <= maxTokens) {
      low = mid
    } else {
      high = mid - 1
    }
  }
  return text.slice(0, low).trimEnd()
}

function tokenizeQuery(query: string): string[] {
  const expanded = query
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9_]+/g, ' ')
    .toLowerCase()
  const raw = expanded
    .split(/\s+/)
    .flatMap(part => part.split('_'))
    .map(part => part.trim())
    .filter(part => part.length >= 2)
  return Array.from(new Set(raw))
}

function dedupeSymbols(symbols: AstRepoMapSymbol[]): AstRepoMapSymbol[] {
  const seen = new Set<string>()
  return symbols.filter(sym => {
    const key = `${sym.file}:${sym.name}:${sym.kind}:${sym.line}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function dedupeRawImports(imports: RawImportRef[]): RawImportRef[] {
  const seen = new Set<string>()
  return imports.filter(imp => {
    const key = `${imp.kind}:${imp.specifier}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function normalizeRelPath(pathValue: string): string {
  return pathValue.replace(/\\/g, '/').replace(/^\.\//, '')
}

function roundConfidence(value: number): number {
  const clamped = Math.max(0.35, Math.min(0.95, value))
  return Math.round(clamped * 100) / 100
}
