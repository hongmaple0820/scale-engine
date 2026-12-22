#!/usr/bin/env node
/**
 * 把仓库里的真实 Markdown / LICENSE 预渲染成官网文档中心数据。
 * 为什么生成静态 JS 而不是运行时 fetch：本地 file:// 预览会被 CORS 拦，
 * GitHub Pages 也只发布 docs/ 目录；预渲染后文档与仓库原文同源，且发版校验能比对是否过期。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderMarkdown } from './render-markdown.mjs'

export const DOC_REPO = 'hongmaple0820/scale-engine'
export const DOC_BRANCH = 'master'

/** 站内文档清单：slug 稳定（用于 #doc/<slug> 深链），顺序即侧栏顺序。 */
export const DOC_SOURCES = [
  { slug: 'quickstart', file: 'docs/start/quickstart.md', group: 'start' },
  { slug: 'npx-install', file: 'docs/start/npx-interactive-install.md', group: 'start' },
  { slug: 'agent-workflow', file: 'docs/start/agent-full-workflow.md', group: 'start' },
  { slug: 'getting-started', file: 'docs/guides/GETTING_STARTED.md', group: 'guides' },
  { slug: 'learning-path', file: 'docs/guides/LEARNING_PATH.md', group: 'guides' },
  { slug: 'readme', file: 'README.md', group: 'project' },
  { slug: 'roadmap', file: 'ROADMAP.md', group: 'project' },
  { slug: 'changelog', file: 'CHANGELOG.md', group: 'project' },
  { slug: 'license', file: 'LICENSE', group: 'project' },
]

export function buildDocsSite(rootInput = process.cwd()) {
  const root = resolve(rootInput)
  const slugByPath = new Map(DOC_SOURCES.map(source => [source.file, source.slug]))
  const ctxBase = { repo: DOC_REPO, branch: DOC_BRANCH, slugByPath }
  const pages = {}
  const docs = []

  for (const source of DOC_SOURCES) {
    const absPath = join(root, source.file)
    if (!existsSync(absPath)) {
      throw new Error(`docs manifest source is missing: ${source.file}`)
    }
    const raw = readFileSync(absPath, 'utf8').replace(/^\uFEFF/, '')
    const { html, title } = renderMarkdown(raw, { ...ctxBase, docPath: source.file })
    const payload = { slug: source.slug, file: source.file, title, html }
    const content = `window.SCALE_DOCS = window.SCALE_DOCS || {};\nwindow.SCALE_DOCS[${JSON.stringify(source.slug)}] = ${JSON.stringify(payload)};\n`
    const hash = createHash('sha1').update(content).digest('hex').slice(0, 10)
    pages[source.slug] = {
      source,
      relPath: `docs/pages/${source.slug}.js`,
      content,
      hash,
      html,
      title,
    }
    docs.push({
      slug: source.slug,
      file: source.file,
      group: source.group,
      title,
      hash,
    })
  }

  const manifest = `window.SCALE_DOC_MANIFEST = ${JSON.stringify({
    repo: DOC_REPO,
    branch: DOC_BRANCH,
    docs,
  }, null, 2)};\n`

  return { pages, manifest, docs }
}

/** HTML 纯文本化：去代码块/标签、还原实体、压空白，供搜索索引使用。 */
function htmlToText(html) {
  return String(html)
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, ' ') // 代码块不入索引：噪音大且命中无法定位
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

/** 把一篇文档的 HTML 按标题切成可定位的搜索块；全文可搜但每块有上限，避免索引膨胀。 */
function buildDocChunks(html, title, slug, file, group) {
  const chunks = []
  const headingRe = /<h([1-4])\b[^>]*>([\s\S]*?)<\/h\1>/gi
  const marks = []
  let match
  while ((match = headingRe.exec(html)) !== null) {
    marks.push({ index: match.index, level: Number(match[1]), heading: htmlToText(match[2]) })
  }
  const push = (heading, body) => {
    const text = htmlToText(body)
    if (text.length < 12) return
    chunks.push({ slug, file, group, docTitle: title, heading: heading || title, text: text.slice(0, 700) })
  }
  if (!marks.length) {
    push(title, html)
    return chunks
  }
  if (marks[0].index > 0) push(title, html.slice(0, marks[0].index))
  marks.forEach((mark, i) => {
    const end = i + 1 < marks.length ? marks[i + 1].index : html.length
    push(mark.heading, html.slice(mark.index, end))
  })
  return chunks
}

/** 站点章节静态条目：id 对应 docs/index.html 的 section，搜索命中后滚动定位。 */
const SITE_SECTIONS = [
  { id: 'overview', zh: '概览：SCALE Engine 是什么、能做什么', en: 'Overview: what SCALE Engine is and does' },
  { id: 'install', zh: '安装：一条命令引导式安装、宿主检测', en: 'Install: one-command guided install and host detection' },
  { id: 'capabilities', zh: '核心能力：工作流门禁、Shield、编排、Cortex、记忆与工作台', en: 'Capabilities: workflow gates, Shield, orchestrator, Cortex, memory and Studio' },
  { id: 'learn', zh: '教程：快速开始、安装指南、满血工作流、学习路径', en: 'Tutorials: quickstart, install guide, full workflow and learning path' },
  { id: 'roadmap', zh: '更新路线图：当前、下一步、远期规划与 GitHub Milestones', en: 'Roadmap: now, next, later and GitHub Milestones' },
  { id: 'changelog', zh: '更新日志：按版本倒序的变更记录', en: 'Changelog: version-by-version change history' },
  { id: 'faq', zh: '常见问题：安装、协议、平台、离线、升级卸载', en: 'FAQ: install, license, platforms, offline, update and uninstall' },
  { id: 'guestbook', zh: '在线留言：GitHub 与 Gitee 的真实 Issues', en: 'Guestbook: real issues from GitHub and Gitee' },
  { id: 'sponsor', zh: '赞助商：OpenDesign Router 与赞助披露', en: 'Sponsors: OpenDesign Router and sponsorship disclosure' },
  { id: 'community', zh: '社区：开源协议、作者、知识库、赞赏与联系方式', en: 'Community: license, author, knowledge base, sponsorship and contacts' },
]

/** 历史流水账类文档块数上限：changelog/license 命中密度低、体积大，设上限避免索引膨胀。 */
const CHUNK_LIMITS = { changelog: 80, license: 30 }

/** 生成搜索引擎用轻量索引：只含纯文本块，不含 HTML / 代码，体积随文档变化自动刷新。 */
export function buildSearchIndex(built) {
  const docChunks = []
  for (const page of Object.values(built.pages)) {
    const chunks = buildDocChunks(page.html, page.title, page.source.slug, page.source.file, page.source.group)
    const limit = CHUNK_LIMITS[page.source.slug]
    docChunks.push(...(limit ? chunks.slice(0, limit) : chunks))
  }
  const sections = SITE_SECTIONS.map(item => ({ id: item.id, zh: item.zh, en: item.en }))
  return `window.SCALE_SEARCH_INDEX = ${JSON.stringify({ docChunks, sections })};\n`
}

export function writeDocsSite(rootInput = process.cwd()) {
  const root = resolve(rootInput)
  const built = buildDocsSite(root)
  const pagesDir = join(root, 'docs', 'pages')
  mkdirSync(pagesDir, { recursive: true })

  // 删除已不在清单里的旧页面，避免仓库里残留过期文档。
  const expected = new Set(Object.values(built.pages).map(page => `${page.source.slug}.js`))
  for (const entry of readdirSync(pagesDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.js') && !expected.has(entry.name)) {
      rmSync(join(pagesDir, entry.name), { force: true })
    }
  }
  for (const page of Object.values(built.pages)) {
    writeFileSync(join(root, page.relPath), page.content, 'utf8')
  }
  writeFileSync(join(root, 'docs', 'docs-manifest.js'), built.manifest, 'utf8')
  const searchIndex = buildSearchIndex(built)
  writeFileSync(join(root, 'docs', 'search-index.js'), searchIndex, 'utf8')
  return { ...built, searchIndexBytes: Buffer.byteLength(searchIndex, 'utf8') }
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const built = writeDocsSite(process.cwd())
  console.log(`[docs-pages] wrote ${built.docs.length} pages + docs/docs-manifest.js + docs/search-index.js (${(built.searchIndexBytes / 1024).toFixed(1)} KB)`)
  for (const doc of built.docs) {
    console.log(`[docs-pages] ${doc.slug.padEnd(16)} ${doc.file} (${doc.hash})`)
  }
}
