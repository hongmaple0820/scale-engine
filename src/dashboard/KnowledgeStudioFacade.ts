// SCALE Engine — Knowledge, Docs, Prompts & Media Domain Facade
// 统一聚合 MemoryBrain 记忆、外部记忆源、项目 Markdown 文档、Prompt 优化工坊与 Media 工坊，供 MCP App 与 HTTP 共用。

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path'
import { createJob, listProjectJobs, listTemplates } from '../media/index.js'
import { listProviders } from '../media/providers/ProviderRegistry.js'
import type { MediaJob, Storyboard } from '../media/types.js'
import { isSqliteUnavailableError, MemoryBrain, SQLITE_STANDALONE_UNAVAILABLE_REASON, type MemoryNode } from '../memory/MemoryBrain.js'
import {
  bindProjectMemorySpace,
  inspectMemoryHub,
  inspectMemoryProviders,
  launchMemloomStudioAction,
  recallAcrossMemoryProviders,
  reorderMemoryHubProviders,
  toggleMemoryHubProvider,
  type MemoryHubRecallReport,
  type MemoryHubSnapshot,
  type MemoryProviderStatusReport,
} from '../memory/MemoryProviders.js'
import {
  buildUnifiedPromptLibrary,
  deleteCustomPrompt,
  forkBuiltinPrompt,
  saveCustomPrompt,
  togglePromptFavorite,
  type CustomPromptEntry,
  type CustomPromptScope,
  type SaveCustomPromptInput,
  type UnifiedPromptLibrarySnapshot,
} from '../prompts/CustomPromptStore.js'
import { alignPrompt, type PromptAlignInput, type PromptAlignResult } from '../prompts/PromptAlignmentEngine.js'
import { createArenaPlan, scoreArenaResults, type ArenaComparisonReport, type ArenaPlan, type ArenaRunResult } from '../prompts/ArenaWorkflow.js'
import { buildBroSummary, type BroSessionBrief, type BroSummary } from '../prompts/CrossSessionBrief.js'
import { reframePrompt, type DomainReframeInput, type DomainReframeResult } from '../prompts/DomainReframer.js'
import { extractPromptVariables, PhasePromptRegistry, type PromptDomain } from '../prompts/PhasePromptRegistry.js'
import { optimizeCodingPrompt, type PromptOptimizationLanguageInput, type PromptOptimizationResult } from '../prompts/PromptOptimizer.js'
import { sharpenPrompt, type PromptSharpenInput, type PromptSharpenResult } from '../prompts/PromptSharpener.js'
import { recordPromptTelemetry, type PromptTelemetryEvent, type PromptTelemetrySummary } from '../prompts/PromptTelemetryStore.js'
import { auditRepoRules, buildShieldPromotionSnippets, type RulesAuditReport, type ShieldPromotionSnippet } from '../prompts/RulesAuditor.js'
import { listVisualVibePacks, listVisualVibeTemplates } from '../prompts/VibeTemplateGallery.js'
import { isNonProjectSystemPath, isPluginInstallPath } from '../standards/GovernanceSelfHeal.js'

/** 记忆脑节点轻量视图项。 */
export interface KnowledgeMemoryItem {
  id: string
  type: string
  layer: string
  title: string
  summary: string
  status: string
  confidence: number
  updatedAt: string
}

/** 预览文件语义类型。 */
export type PreviewDocumentKind =
  | 'markdown'
  | 'json'
  | 'yaml'
  | 'csv'
  | 'html'
  | 'svg'
  | 'diff'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'code'
  | 'text'

/** 项目文档所属分区。 */
export type ProjectDocGroup = 'root' | 'docs' | 'assets' | 'reports' | 'content'

/** 项目文档清单项。 */
export interface ProjectDocItem {
  path: string
  name: string
  bytes: number
  group: ProjectDocGroup
  kind?: PreviewDocumentKind
}

/** 项目文档树节点（目录或 Markdown 文件）。 */
export interface ProjectDocTreeNode {
  id: string
  name: string
  path: string
  kind: 'dir' | 'file'
  group: ProjectDocGroup
  bytes?: number
  children?: ProjectDocTreeNode[]
}

/** 按区域隔离的项目文档树分组（root、docs、reports、content）。 */
export interface ProjectDocTreeGroup {
  id: ProjectDocGroup
  label: string
  rootPath: string
  count: number
  items: ProjectDocItem[]
  nodes: ProjectDocTreeNode[]
}

/** 知识与创作领域全量快照。 */
export interface KnowledgeStudioSnapshot {
  generatedAt: string
  memory: {
    available: boolean
    totalNodes: number
    nodes: KnowledgeMemoryItem[]
    providers: Array<{ id: string; available: boolean; summary: string }>
  }
  memoryHub: MemoryHubSnapshot
  documents: ProjectDocItem[]
  docTree: ProjectDocTreeGroup[]
  prompts: {
    templates: Array<{
      id: string
      phase: string
      name: string
      description: string
      domain?: PromptDomain
      template?: string
      variables?: string[]
      tags?: string[]
      suggestedSkills?: string[]
      estimatedTime?: string
    }>
    vibeTemplatesCount: number
    vibePacksCount: number
  }
  promptLibrary: UnifiedPromptLibrarySnapshot
  media: {
    jobsCount: number
    templatesCount: number
    providers: Array<{ id: string; enabled: boolean }>
    jobs: Array<{ id: string; type: string; status: string; taskId?: string; updatedAt?: string }>
  }
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(projectDir, scaleDir ?? '.scale')
}

const MAX_DOCS_PER_GROUP = 80
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024
const MAX_BINARY_PREVIEW_BYTES = 15 * 1024 * 1024
const MAX_INLINE_MD_IMAGE_BYTES = 2 * 1024 * 1024
const MAX_INLINE_MD_IMAGES = 12

const PREVIEW_META_BY_EXT: Record<string, { kind: PreviewDocumentKind; mimeType: string; binary?: boolean }> = {
  '.md': { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8' },
  '.mdx': { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8' },
  '.markdown': { kind: 'markdown', mimeType: 'text/markdown; charset=utf-8' },
  '.json': { kind: 'json', mimeType: 'application/json; charset=utf-8' },
  '.yaml': { kind: 'yaml', mimeType: 'application/yaml; charset=utf-8' },
  '.yml': { kind: 'yaml', mimeType: 'application/yaml; charset=utf-8' },
  '.csv': { kind: 'csv', mimeType: 'text/csv; charset=utf-8' },
  '.tsv': { kind: 'csv', mimeType: 'text/tab-separated-values; charset=utf-8' },
  '.html': { kind: 'html', mimeType: 'text/html; charset=utf-8' },
  '.htm': { kind: 'html', mimeType: 'text/html; charset=utf-8' },
  '.svg': { kind: 'svg', mimeType: 'image/svg+xml' },
  '.xml': { kind: 'code', mimeType: 'application/xml; charset=utf-8' },
  '.diff': { kind: 'diff', mimeType: 'text/x-diff; charset=utf-8' },
  '.patch': { kind: 'diff', mimeType: 'text/x-diff; charset=utf-8' },
  '.txt': { kind: 'text', mimeType: 'text/plain; charset=utf-8' },
  '.log': { kind: 'text', mimeType: 'text/plain; charset=utf-8' },
  '.toml': { kind: 'code', mimeType: 'text/plain; charset=utf-8' },
  '.ini': { kind: 'code', mimeType: 'text/plain; charset=utf-8' },
  '.ts': { kind: 'code', mimeType: 'text/typescript; charset=utf-8' },
  '.tsx': { kind: 'code', mimeType: 'text/tsx; charset=utf-8' },
  '.js': { kind: 'code', mimeType: 'text/javascript; charset=utf-8' },
  '.jsx': { kind: 'code', mimeType: 'text/javascript; charset=utf-8' },
  '.mjs': { kind: 'code', mimeType: 'text/javascript; charset=utf-8' },
  '.cjs': { kind: 'code', mimeType: 'text/javascript; charset=utf-8' },
  '.css': { kind: 'code', mimeType: 'text/css; charset=utf-8' },
  '.scss': { kind: 'code', mimeType: 'text/css; charset=utf-8' },
  '.less': { kind: 'code', mimeType: 'text/css; charset=utf-8' },
  '.sql': { kind: 'code', mimeType: 'application/sql; charset=utf-8' },
  '.py': { kind: 'code', mimeType: 'text/x-python; charset=utf-8' },
  '.go': { kind: 'code', mimeType: 'text/x-go; charset=utf-8' },
  '.rs': { kind: 'code', mimeType: 'text/x-rust; charset=utf-8' },
  '.java': { kind: 'code', mimeType: 'text/x-java-source; charset=utf-8' },
  '.vue': { kind: 'code', mimeType: 'text/plain; charset=utf-8' },
  '.svelte': { kind: 'code', mimeType: 'text/plain; charset=utf-8' },
  '.sh': { kind: 'code', mimeType: 'text/x-shellscript; charset=utf-8' },
  '.ps1': { kind: 'code', mimeType: 'text/plain; charset=utf-8' },
  '.png': { kind: 'image', mimeType: 'image/png', binary: true },
  '.jpg': { kind: 'image', mimeType: 'image/jpeg', binary: true },
  '.jpeg': { kind: 'image', mimeType: 'image/jpeg', binary: true },
  '.webp': { kind: 'image', mimeType: 'image/webp', binary: true },
  '.gif': { kind: 'image', mimeType: 'image/gif', binary: true },
  '.bmp': { kind: 'image', mimeType: 'image/bmp', binary: true },
  '.ico': { kind: 'image', mimeType: 'image/x-icon', binary: true },
  '.pdf': { kind: 'pdf', mimeType: 'application/pdf', binary: true },
  '.mp4': { kind: 'video', mimeType: 'video/mp4', binary: true },
  '.webm': { kind: 'video', mimeType: 'video/webm', binary: true },
  '.mp3': { kind: 'audio', mimeType: 'audio/mpeg', binary: true },
  '.wav': { kind: 'audio', mimeType: 'audio/wav', binary: true },
}

const EDITABLE_TEXT_EXTS = new Set(
  Object.entries(PREVIEW_META_BY_EXT)
    .filter(([, meta]) => !meta.binary)
    .map(([ext]) => ext),
)

const BLOCKED_SECRET_FILE_RE = /(?:^|\/)(?:\.env(?:\.[^/]+)?|id_rsa(?:\.pub)?|secrets\/|.*\.(?:pem|key|p12|pfx|crt))$/i

function isEditableProjectTextFile(relNorm: string): boolean {
  if (BLOCKED_SECRET_FILE_RE.test(relNorm)) return false
  const ext = extname(relNorm).toLowerCase()
  return EDITABLE_TEXT_EXTS.has(ext)
}

function getPreviewMeta(filePath: string): { kind: PreviewDocumentKind; mimeType: string; binary: boolean } {
  const ext = extname(filePath).toLowerCase()
  const found = PREVIEW_META_BY_EXT[ext]
  if (found) return { ...found, binary: Boolean(found.binary) }
  return { kind: 'text', mimeType: 'text/plain; charset=utf-8', binary: false }
}

function isValidProjectRoot(projectDir: string | null | undefined, homeDir?: string): projectDir is string {
  if (!projectDir || !projectDir.trim() || !existsSync(projectDir)) return false
  try {
    return statSync(projectDir).isDirectory() && !isNonProjectSystemPath(projectDir, homeDir)
  } catch {
    return false
  }
}

function walkProjectFiles(baseDir: string, rootDir: string, group: ProjectDocGroup, out: ProjectDocItem[], depth = 0): void {
  if (!existsSync(baseDir) || depth > 4 || out.length >= MAX_DOCS_PER_GROUP) return
  let entries
  try {
    entries = readdirSync(baseDir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (out.length >= MAX_DOCS_PER_GROUP) break
    if (entry.name.startsWith('.') && entry.name !== '.scale') continue
    const abs = join(baseDir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue
      walkProjectFiles(abs, rootDir, group, out, depth + 1)
      continue
    }
    const ext = extname(entry.name).toLowerCase()
    if (!entry.isFile() || !(ext in PREVIEW_META_BY_EXT)) continue
    try {
      const rel = relative(rootDir, abs).replace(/\\/g, '/')
      if (!rel || rel.startsWith('..') || isAbsolute(rel)) continue
      const lower = rel.toLowerCase()
      if (lower.startsWith('.env') || lower.includes('/.env') || lower.includes('secrets/')) continue
      out.push({ path: rel, name: entry.name, bytes: statSync(abs).size, group, kind: getPreviewMeta(rel).kind })
    } catch {
      // skip unreadable stat
    }
  }
}

function collectRootItems(absRoot: string): ProjectDocItem[] {
  const rootItems: ProjectDocItem[] = []
  const seen = new Set<string>()
  for (const name of [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    'DESIGN.md',
    'ROADMAP.md',
    'SCALE_POLICY.md',
    'CHANGELOG.md',
    'package.json',
    'tsconfig.json',
    'Makefile',
  ]) {
    const abs = join(absRoot, name)
    if (!existsSync(abs)) continue
    try {
      seen.add(name)
      rootItems.push({ path: name, name, bytes: statSync(abs).size, group: 'root', kind: getPreviewMeta(name).kind })
    } catch {
      // skip unreadable root doc
    }
  }
  try {
    for (const entry of readdirSync(absRoot, { withFileTypes: true })) {
      if (!entry.isFile() || entry.name.startsWith('.') || seen.has(entry.name)) continue
      const meta = getPreviewMeta(entry.name)
      if (!['image', 'svg', 'pdf', 'json', 'yaml', 'code'].includes(meta.kind)) continue
      if (BLOCKED_SECRET_FILE_RE.test(entry.name)) continue
      rootItems.push({ path: entry.name, name: entry.name, bytes: statSync(join(absRoot, entry.name)).size, group: 'root', kind: meta.kind })
    }
  } catch {
    // ignore unreadable root entries
  }
  return rootItems
}

function collectGroupItems(absRoot: string, scaleRoot: string): Record<ProjectDocGroup, ProjectDocItem[]> {
  const rootItems = collectRootItems(absRoot)
  const docsItems: ProjectDocItem[] = []
  const assetsItems: ProjectDocItem[] = []
  const reportItems: ProjectDocItem[] = []
  const contentItems: ProjectDocItem[] = []
  walkProjectFiles(join(absRoot, 'docs'), absRoot, 'docs', docsItems)
  walkProjectFiles(join(absRoot, 'standards'), absRoot, 'docs', docsItems)
  walkProjectFiles(join(absRoot, 'src'), absRoot, 'root', rootItems, 2)
  for (const dir of [join(absRoot, 'assets'), join(absRoot, 'public'), join(absRoot, 'images'), join(scaleRoot, 'media')]) {
    walkProjectFiles(dir, absRoot, 'assets', assetsItems)
  }
  walkProjectFiles(join(scaleRoot, 'reports', 'workflow'), absRoot, 'reports', reportItems)
  walkProjectFiles(join(scaleRoot, 'content'), absRoot, 'content', contentItems)
  return { root: rootItems, docs: docsItems, assets: assetsItems, reports: reportItems, content: contentItems }
}

function sortTreeNodes(nodes: ProjectDocTreeNode[]): ProjectDocTreeNode[] {
  nodes.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'dir' ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  for (const node of nodes) {
    if (node.children) sortTreeNodes(node.children)
  }
  return nodes
}

function buildGroupTreeNodes(group: ProjectDocGroup, rootPath: string, items: ProjectDocItem[]): ProjectDocTreeNode[] {
  const roots: ProjectDocTreeNode[] = []
  const dirMap = new Map<string, ProjectDocTreeNode>()
  const prefix = rootPath === '.' ? '' : `${rootPath.replace(/\/+$/, '')}/`

  for (const item of items) {
    const trimmed = prefix && item.path.startsWith(prefix) ? item.path.slice(prefix.length) : item.path
    const parts = trimmed.split('/').filter(Boolean)
    if (parts.length === 0) continue

    let currentChildren = roots
    let currentPath = rootPath === '.' ? '' : rootPath.replace(/\/+$/, '')

    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]
      currentPath = currentPath ? `${currentPath}/${seg}` : seg
      let dirNode = dirMap.get(currentPath)
      if (!dirNode) {
        dirNode = { id: `${group}:dir:${currentPath}`, name: seg, path: currentPath, kind: 'dir', group, children: [] }
        dirMap.set(currentPath, dirNode)
        currentChildren.push(dirNode)
      }
      currentChildren = dirNode.children!
    }

    currentChildren.push({
      id: `${group}:file:${item.path}`,
      name: item.name,
      path: item.path,
      kind: 'file',
      group,
      bytes: item.bytes,
    })
  }

  return sortTreeNodes(roots)
}

function collectProjectDocBundle(
  projectDir: string | null | undefined,
  scaleDir?: string,
  homeDir?: string,
): { documents: ProjectDocItem[]; docTree: ProjectDocTreeGroup[] } {
  const defs: Array<{ id: ProjectDocGroup; label: string; rootPath: string }> = [
    { id: 'root', label: '项目根目录', rootPath: '.' },
    { id: 'docs', label: '项目文档 (docs)', rootPath: 'docs' },
    { id: 'assets', label: '图片与媒体资产', rootPath: 'assets' },
    { id: 'reports', label: '工作流报告', rootPath: '.scale/reports/workflow' },
    { id: 'content', label: '内容创作 (.scale/content)', rootPath: '.scale/content' },
  ]
  if (!isValidProjectRoot(projectDir, homeDir)) {
    return {
      documents: [],
      docTree: defs.map(d => ({ ...d, count: 0, items: [], nodes: [] })),
    }
  }
  const absRoot = resolve(projectDir)
  const scaleRoot = resolveScaleRoot(absRoot, scaleDir)
  const grouped = collectGroupItems(absRoot, scaleRoot)
  const docTree: ProjectDocTreeGroup[] = defs.map((def) => {
    const items = grouped[def.id]
    return {
      ...def,
      count: items.length,
      items,
      nodes: buildGroupTreeNodes(def.id, def.rootPath, items),
    }
  })
  const documents = [...grouped.root, ...grouped.docs, ...grouped.assets, ...grouped.reports, ...grouped.content]
  return { documents, docTree }
}

function collectMemorySnapshot(
  projectDir: string | null | undefined,
  scaleDir?: string,
  legacyReport?: MemoryProviderStatusReport | null,
): KnowledgeStudioSnapshot['memory'] {
  let providers: Array<{ id: string; available: boolean; summary: string }> = []
  if (legacyReport !== undefined) {
    providers = (legacyReport?.providers ?? []).map(p => ({
      id: p.id,
      available: p.available,
      summary: p.reason,
    }))
  } else if (projectDir && existsSync(projectDir)) {
    try {
      const report = inspectMemoryProviders({ projectDir, scaleDir })
      providers = report.providers.map(p => ({
        id: p.id,
        available: p.available,
        summary: p.reason,
      }))
    } catch {
      providers = []
    }
  }

  if (!projectDir || !existsSync(projectDir)) {
    return { available: false, totalNodes: 0, nodes: [], providers }
  }
  const dbPath = join(resolveScaleRoot(resolve(projectDir), scaleDir), 'memory', 'brain.sqlite')
  if (!existsSync(dbPath)) {
    return { available: false, totalNodes: 0, nodes: [], providers }
  }

  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({ projectDir: resolve(projectDir), scaleDir, dbPath })
    const all = brain.list({})
    const nodes: KnowledgeMemoryItem[] = all.slice(0, 35).map(n => ({
      id: n.id,
      type: n.type,
      layer: n.layer,
      title: n.title,
      summary: n.summary,
      status: n.status,
      confidence: n.confidence,
      updatedAt: n.updatedAt,
    }))
    return { available: true, totalNodes: all.length, nodes, providers }
  } catch {
    return { available: false, totalNodes: 0, nodes: [], providers }
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

function collectMediaSnapshot(projectDir: string | null | undefined): KnowledgeStudioSnapshot['media'] {
  try {
    const providers = listProviders().map(p => ({ id: p.id, enabled: p.enabled }))
    const templatesCount = listTemplates().length
    const jobs = projectDir && existsSync(projectDir) ? listProjectJobs(resolve(projectDir)) : []
    return {
      jobsCount: jobs.length,
      templatesCount,
      providers,
      jobs: jobs.slice(0, 20).map(j => ({
        id: j.id,
        type: j.type,
        status: j.status,
        taskId: j.id,
        updatedAt: j.updatedAt,
      })),
    }
  } catch {
    return { jobsCount: 0, templatesCount: 0, providers: [], jobs: [] }
  }
}

/**
 * 采集知识与创作领域全量快照：MemoryBrain 节点、Markdown 文档、Prompt 模板库与 Media 工坊任务。
 */
export function collectKnowledgeStudioSnapshot(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  memorySpace?: string
} = {}): KnowledgeStudioSnapshot {
  let templates: KnowledgeStudioSnapshot['prompts']['templates'] = []
  let vibeTemplatesCount = 0
  let vibePacksCount = 0
  try {
    const registry = new PhasePromptRegistry(options.projectDir ?? '.')
    templates = registry.listPrompts().slice(0, 30).map(p => ({
      id: p.id,
      phase: p.phase,
      name: p.name,
      description: p.description,
      domain: p.domain ?? 'engineering',
      template: p.template,
      variables: p.variables ?? extractPromptVariables(p.template),
      tags: p.tags ?? [p.phase],
      suggestedSkills: p.suggestedSkills ?? [],
      estimatedTime: p.estimatedTime,
    }))
    vibeTemplatesCount = listVisualVibeTemplates().length
    vibePacksCount = listVisualVibePacks().length
  } catch {
    templates = []
  }

  const docBundle = collectProjectDocBundle(options.projectDir, options.scaleDir, options.homeDir)
  let legacyReport: MemoryProviderStatusReport | null = null
  if (options.projectDir && existsSync(options.projectDir)) {
    try {
      legacyReport = inspectMemoryProviders({ projectDir: options.projectDir, scaleDir: options.scaleDir, useHealthCache: true })
    } catch {
      legacyReport = null
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    memory: collectMemorySnapshot(options.projectDir, options.scaleDir, legacyReport),
    memoryHub: inspectMemoryHub({
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      homeDir: options.homeDir,
      memorySpace: options.memorySpace,
      legacyReport,
    }),
    documents: docBundle.documents,
    docTree: docBundle.docTree,
    prompts: { templates, vibeTemplatesCount, vibePacksCount },
    promptLibrary: buildUnifiedPromptLibrary({
      homeDir: options.homeDir,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
    }),
    media: collectMediaSnapshot(options.projectDir),
  }
}

function resolveSafeProjectDocPath(projectDir: string, relPath: string): { absPath: string; relNorm: string } {
  if (!projectDir || !projectDir.trim()) {
    throw new Error('projectDir is required')
  }
  const cleaned = relPath.trim().replace(/\\/g, '/')
  if (!cleaned || isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned) || cleaned.includes('\0') || cleaned.split('/').includes('..')) {
    throw new Error(`非法的文档相对路径: ${relPath}`)
  }
  const lower = cleaned.toLowerCase()
  if (lower.startsWith('.env') || lower.includes('/.env') || lower === 'secrets' || lower.startsWith('secrets/') || lower.includes('/secrets/')) {
    throw new Error('安全策略禁止读写敏感配置文件')
  }
  const absRoot = resolve(projectDir)
  if (isPluginInstallPath(absRoot)) {
    throw new Error('安全策略禁止读写插件安装目录')
  }
  const absTarget = resolve(absRoot, cleaned)
  const rootPrefix = absRoot.endsWith(sep) ? absRoot : `${absRoot}${sep}`
  if (!absTarget.startsWith(rootPrefix)) {
    throw new Error('文档路径超出当前工作区范围')
  }
  return { absPath: absTarget, relNorm: cleaned }
}

function resolveMarkdownInlineImages(projectDir: string, relDocPath: string, content: string): Record<string, string> {
  const inlineImages: Record<string, string> = {}
  const baseDir = posix.dirname(relDocPath.replace(/\\/g, '/'))
  const imgRegex = /!\[[^\]]*\]\(([^)\s]+)\)/g
  let match: RegExpExecArray | null
  while ((match = imgRegex.exec(content)) !== null) {
    if (Object.keys(inlineImages).length >= MAX_INLINE_MD_IMAGES) break
    const rawSrc = match[1]?.trim() ?? ''
    if (!rawSrc || /^(https?:\/\/|data:image\/|\/)/i.test(rawSrc) || inlineImages[rawSrc]) continue
    const cleanRef = rawSrc.replace(/\\/g, '/')
    const joined = baseDir && baseDir !== '.' ? posix.normalize(posix.join(baseDir, cleanRef)) : posix.normalize(cleanRef)
    for (const candidate of [joined, cleanRef.replace(/^\.\//, '')]) {
      try {
        const safe = resolveSafeProjectDocPath(projectDir, candidate)
        if (!existsSync(safe.absPath)) continue
        const st = statSync(safe.absPath)
        const meta = getPreviewMeta(safe.relNorm)
        if (!st.isFile() || st.size > MAX_INLINE_MD_IMAGE_BYTES) continue
        if (meta.kind !== 'image' && meta.kind !== 'svg') continue
        inlineImages[rawSrc] = `data:${meta.mimeType};base64,${readFileSync(safe.absPath).toString('base64')}`
        break
      } catch {
        // skip out-of-sandbox relative image refs
      }
    }
  }
  return inlineImages
}

/** 安全读取当前工作区内的原始二进制或文本文件字节流（供 HTTP 原生预览接口使用）。 */
export function readRawProjectFileBuffer(options: {
  projectDir: string
  relPath: string
}): { path: string; mimeType: string; bytes: number; buffer: Buffer } {
  const { absPath, relNorm } = resolveSafeProjectDocPath(options.projectDir, options.relPath)
  if (!existsSync(absPath)) throw new Error(`文档不存在: ${relNorm}`)
  const st = statSync(absPath)
  if (!st.isFile()) throw new Error(`目标不是有效文件: ${relNorm}`)
  if (st.size > MAX_BINARY_PREVIEW_BYTES) throw new Error(`文件超过预览上限 (${Math.round(st.size / (1024 * 1024))} MB)`)
  const meta = getPreviewMeta(relNorm)
  return { path: relNorm, mimeType: meta.mimeType, bytes: st.size, buffer: readFileSync(absPath) }
}

/** 安全读取当前工作区内的多格式文档与媒体预览内容（含 MIME、二进制 Data URI、Markdown 内联图与截断状态）。 */
export function readProjectDocumentAction(options: {
  projectDir: string
  relPath: string
}): {
  path: string
  content: string
  bytes: number
  kind: PreviewDocumentKind
  mimeType: string
  dataUri?: string
  inlineImages?: Record<string, string>
  truncated?: boolean
  editable: boolean
} {
  const { absPath, relNorm } = resolveSafeProjectDocPath(options.projectDir, options.relPath)
  if (!existsSync(absPath)) throw new Error(`文档不存在: ${relNorm}`)
  const st = statSync(absPath)
  const meta = getPreviewMeta(relNorm)
  const editable = isEditableProjectTextFile(relNorm)

  if (meta.binary) {
    if (st.size > MAX_BINARY_PREVIEW_BYTES) {
      return { path: relNorm, content: '', bytes: st.size, kind: meta.kind, mimeType: meta.mimeType, truncated: true, editable: false }
    }
    const base64 = readFileSync(absPath).toString('base64')
    return {
      path: relNorm,
      content: '',
      bytes: st.size,
      kind: meta.kind,
      mimeType: meta.mimeType,
      dataUri: `data:${meta.mimeType};base64,${base64}`,
      editable: false,
    }
  }

  const rawBuf = readFileSync(absPath)
  const truncated = rawBuf.length > MAX_TEXT_PREVIEW_BYTES
  const content = (truncated ? rawBuf.subarray(0, MAX_TEXT_PREVIEW_BYTES) : rawBuf).toString('utf-8')
  const inlineImages = meta.kind === 'markdown' ? resolveMarkdownInlineImages(options.projectDir, relNorm, content) : undefined
  return {
    path: relNorm,
    content,
    bytes: st.size,
    kind: meta.kind,
    mimeType: meta.mimeType,
    ...(inlineImages && Object.keys(inlineImages).length > 0 ? { inlineImages } : {}),
    ...(truncated ? { truncated: true } : {}),
    editable: editable && !truncated,
  }
}

/** 安全写入当前工作区内的多格式文本/代码/配置文档（白名单文本后缀，严禁二进制、密钥文件与路径穿越）。 */
export function saveProjectDocumentAction(options: {
  projectDir: string
  relPath: string
  content: string
}): { ok: boolean; path: string; bytes: number } {
  const { absPath, relNorm } = resolveSafeProjectDocPath(options.projectDir, options.relPath)
  if (!isEditableProjectTextFile(relNorm)) {
    throw new Error(`为保证工作区安全，在线编辑器不支持写入该文件类型: ${relNorm}`)
  }
  mkdirSync(dirname(absPath), { recursive: true })
  writeFileSync(absPath, options.content, 'utf-8')
  return { ok: true, path: relNorm, bytes: Buffer.byteLength(options.content, 'utf-8') }
}

/** 向当前工作区 MemoryBrain 添加一条记忆节点。 */
export function addMemoryNodeAction(options: {
  projectDir: string
  scaleDir?: string
  title: string
  summary: string
  type?: MemoryNode['type']
}): MemoryNode {
  const title = options.title.trim()
  const summary = options.summary.trim()
  if (!title || !summary) throw new Error('title and summary are required')
  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({ projectDir: resolve(options.projectDir), scaleDir: options.scaleDir })
    return brain.addNode({
      type: options.type ?? 'decision',
      title,
      summary,
      source: 'manual',
    })
  } catch (err) {
    if (isSqliteUnavailableError(err)) throw new Error(SQLITE_STANDALONE_UNAVAILABLE_REASON)
    throw err
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

/** 审核或更新 MemoryBrain 记忆节点状态（approve / reject / stale / restore）。 */
export function reviewMemoryNodeAction(options: {
  projectDir: string
  scaleDir?: string
  nodeId: string
  action: 'approve' | 'reject' | 'stale' | 'restore'
  reason?: string
}): unknown {
  const nodeId = options.nodeId.trim()
  if (!nodeId) throw new Error('nodeId is required')
  let brain: MemoryBrain | null = null
  try {
    brain = new MemoryBrain({ projectDir: resolve(options.projectDir), scaleDir: options.scaleDir })
    return brain.review(nodeId, options.action, {
      reason: options.reason?.trim() || 'Reviewed in SCALE Studio',
      actor: 'studio-operator',
    })
  } catch (err) {
    if (isSqliteUnavailableError(err)) throw new Error(SQLITE_STANDALONE_UNAVAILABLE_REASON)
    throw err
  } finally {
    try { brain?.close() } catch { /* ignore close error */ }
  }
}

/** 在 Studio Prompt 工坊内执行结构化 Coding Prompt 优化并返回质量评分与建议。 */
export function optimizeStudioPromptAction(options: {
  rawPrompt: string
  title?: string
  language?: PromptOptimizationLanguageInput
}): PromptOptimizationResult {
  return optimizeCodingPrompt({
    rawPrompt: options.rawPrompt,
    title: options.title,
    language: options.language ?? 'auto',
  })
}

/** 在 Studio Media 工坊内创建图像生成或分镜渲染任务，并持久化到项目工作区 `.scale/media`。 */
export function createStudioMediaJobAction(options: {
  projectDir: string
  mediaType?: 'generate_image' | 'render'
  prompt: string
  size?: string
  providerId?: string
}): { job: MediaJob; deduplicated: boolean } {
  const projectDir = options.projectDir.trim()
  if (!projectDir) throw new Error('projectDir is required')
  const prompt = options.prompt.trim()
  if (!prompt) throw new Error('prompt is required')

  const mediaType = options.mediaType === 'render' ? 'render' : 'generate_image'
  const root = resolve(projectDir)
  if (mediaType === 'render') {
    const storyboard: Storyboard = {
      schemaVersion: '0.1',
      title: prompt.slice(0, 60),
      canvas: { width: 1280, height: 720, fps: 24, background: '#111827' },
      scenes: [{
        id: 'scene-1',
        durationMs: 2000,
        elements: [{
          type: 'text',
          content: prompt,
          fontFamily: 'sans-serif',
          fontSize: 36,
          x: 'center',
          y: 320,
          color: '#f8fafc',
        }],
      }],
    }
    const res = createJob({ root, type: 'render', storyboard, requestedBy: 'studio-operator' })
    return { job: res.job, deduplicated: res.deduplicated }
  }

  const res = createJob({
    root,
    type: 'generate_image',
    imageRequest: {
      prompt,
      size: options.size?.trim() || '1024x1024',
      providerId: options.providerId?.trim() || 'mock',
    },
    requestedBy: 'studio-operator',
  })
  return { job: res.job, deduplicated: res.deduplicated }
}

/** 开关或更新指定全局 Memory Hub 记忆源配置。 */
export function toggleMemoryProviderAction(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  providerId: string
  enabled: boolean
  endpoint?: string
}): MemoryHubSnapshot {
  return toggleMemoryHubProvider(options)
}

/** 调整全局 Memory Hub 记忆源优先级顺序。 */
export function reorderMemoryProvidersAction(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  providerId?: string
  direction?: 'up' | 'down'
  order?: string[]
}): MemoryHubSnapshot {
  return reorderMemoryHubProviders(options)
}

/** 绑定全局 Memory Space。 */
export function bindMemorySpaceAction(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  memorySpace: string
}): MemoryHubSnapshot {
  return bindProjectMemorySpace(options)
}

/** 执行跨记忆源统一实时召回测试。 */
export function testMemoryRecallAction(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  query: string
  memorySpace?: string
  providerId?: string
  limit?: number
}): Promise<MemoryHubRecallReport> {
  return recallAcrossMemoryProviders(options)
}

export { launchMemloomStudioAction }

/** 新增或更新自定义提示词（支持全局与当前项目双分区）。 */
export function saveCustomPromptAction(input: SaveCustomPromptInput): CustomPromptEntry {
  return saveCustomPrompt(input)
}

/** 删除指定自定义提示词。 */
export function deleteCustomPromptAction(options: {
  id: string
  scope?: CustomPromptScope
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}): { removed: boolean; id: string } {
  return deleteCustomPrompt(options)
}

/** 从内置模板派生一份可编辑的自定义提示词。 */
export function forkBuiltinPromptAction(options: {
  builtinId: string
  scope?: CustomPromptScope
  title?: string
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}): CustomPromptEntry {
  return forkBuiltinPrompt(options)
}

/** 切换指定提示词的收藏状态。 */
export function togglePromptFavoriteAction(options: {
  promptId: string
  favorite?: boolean
  homeDir?: string
}): { promptId: string; favorite: boolean; favorites: string[] } {
  return togglePromptFavorite(options)
}

/** pstack 2.0：目标 3 句复述与单问反向采访对齐。 */
export function alignStudioPromptAction(input: PromptAlignInput): PromptAlignResult {
  return alignPrompt(input)
}

/** pstack 2.0：领域术语升维。 */
export function reframeStudioPromptAction(input: DomainReframeInput): DomainReframeResult {
  return reframePrompt(input)
}

/** pstack 2.0：纵深打磨与反凑合补丁检测。 */
export function sharpenStudioPromptAction(input: PromptSharpenInput): PromptSharpenResult {
  return sharpenPrompt(input)
}

/** pstack 2.0：跨会话 30 秒人话拍板摘要。 */
export function broStudioSummaryAction(
  cwd: string,
  options?: { sessions?: BroSessionBrief[] },
): BroSummary {
  return buildBroSummary(cwd, options)
}

/** pstack 2.0：生成或评分多原型隔离对比方案。 */
export function arenaStudioAction(input: {
  goal?: string
  candidates?: Array<{ id?: string; label: string; approach: string }>
  verifyCommands?: string[]
  runs?: ArenaRunResult[]
  cwd?: string
}): { plan?: ArenaPlan; report?: ArenaComparisonReport } {
  if (Array.isArray(input.runs) && input.runs.length > 0) {
    return { report: scoreArenaResults(input.runs) }
  }
  const goal = (input.goal ?? '').trim()
  if (!goal) throw new Error('goal or runs is required for /arena')
  return {
    plan: createArenaPlan({
      goal,
      candidates: input.candidates,
      verifyCommands: input.verifyCommands,
      cwd: input.cwd,
    }),
  }
}

/** pstack 2.0：执行常驻规则 Token 预算与纠错倒金字塔审计。 */
export function rulesAuditStudioAction(options: {
  cwd: string
  tokenBudget?: number
  prune?: boolean
}): { report: RulesAuditReport; shieldSnippets: ShieldPromotionSnippet[] } {
  const report = auditRepoRules(options.cwd, {
    tokenBudget: options.tokenBudget ?? 1500,
    prune: options.prune,
  })
  return {
    report,
    shieldSnippets: buildShieldPromotionSnippets(report),
  }
}

/** 记录模板复制、派发或验证结果遥测。 */
export function recordPromptTelemetryAction(input: {
  promptId: string
  event: PromptTelemetryEvent
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
}): PromptTelemetrySummary {
  return recordPromptTelemetry(input)
}
