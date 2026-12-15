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
  return built
}

const currentFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === currentFile) {
  const built = writeDocsSite(process.cwd())
  console.log(`[docs-pages] wrote ${built.docs.length} pages + docs/docs-manifest.js`)
  for (const doc of built.docs) {
    console.log(`[docs-pages] ${doc.slug.padEnd(16)} ${doc.file} (${doc.hash})`)
  }
}
