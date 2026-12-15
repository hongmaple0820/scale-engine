#!/usr/bin/env node
/**
 * 官网与发版一致性硬校验。
 * docs:health（发版前门禁）与 generate-release-manifest（构建期）共用这套判据，
 * 避免只在单点校验、另一处被绕过时官网版本与文档悄悄漂移。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { buildDocsSite } from '../docs/build-pages.mjs'

const SITE_FILES = [
  'docs/index.html',
  'docs/site.css',
  'docs/site.js',
  'docs/releases.js',
  'ROADMAP.md',
]

const REQUIRED_ANCHORS = [
  'overview', 'install', 'capabilities', 'learn',
  'roadmap', 'changelog', 'faq', 'guestbook', 'community',
]

// 浏览量条与 Vercount 兼容 span；移除或改错 id 会让第三方计数静默失效。
const REQUIRED_VERCOUNT_IDS = [
  'sitePulse',
  'vercount_value_page_pv',
  'vercount_value_site_pv',
  'vercount_value_site_uv',
]

const VERCCOUNT_ENDPOINTS = [
  'https://events.vercount.one/js',
  'https://cn.vercount.one/js',
]

// 留言板多仓库数据源：GitHub（列表接口限流时回退 Search API）与 Gitee 端点、Gitee 新建 issue 入口
// 必须保留，任一被删都会让某个仓库的留言静默消失或无法提交。
const GUESTBOOK_ENDPOINTS = [
  'https://api.github.com/repos/hongmaple0820/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc',
  'https://api.github.com/search/issues?q=repo%3Ahongmaple0820%2Fscale-engine+is%3Aissue+in%3Atitle+%22%5BGuestbook%5D%22&per_page=100&sort=created&order=desc',
  'https://gitee.com/api/v5/repos/hongmaple/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc',
  'https://gitee.com/hongmaple/scale-engine/issues/new',
]

function readText(root, relPath) {
  return readFileSync(join(root, relPath), 'utf8').replace(/^\uFEFF/, '')
}

/** 从 marker 之后第一对配对括号取出完整的对象/数组字面量文本。 */
function extractBalanced(text, marker, openChar, closeChar) {
  const at = text.indexOf(marker)
  if (at < 0) return null
  const open = text.indexOf(openChar, at + marker.length)
  if (open < 0) return null
  let depth = 0
  let quote = null
  let escaped = false
  for (let i = open; i < text.length; i += 1) {
    const char = text[i]
    if (quote) {
      if (escaped) { escaped = false; continue }
      if (char === '\\') { escaped = true; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue }
    if (char === openChar) depth += 1
    else if (char === closeChar) {
      depth -= 1
      if (depth === 0) return text.slice(open, i + 1)
    }
  }
  return null
}

function evaluateLiteral(literal) {
  return runInNewContext(`(${literal})`, {}, { timeout: 5000 })
}

function keysOf(value) {
  return value && typeof value === 'object' ? Object.keys(value).sort().join(',') : ''
}

function hasSameKeys(left, right) {
  return Boolean(left) && Boolean(right) && keysOf(left) === keysOf(right)
}

function collectHtmlIds(html) {
  const ids = new Set()
  const pattern = /\sid\s*=\s*["']([^"']+)["']/g
  let match
  while ((match = pattern.exec(html))) ids.add(match[1])
  return ids
}

function collectHashLinks(html) {
  const links = new Set()
  const pattern = /href\s*=\s*["']#([^"']+)["']/g
  let match
  while ((match = pattern.exec(html))) links.add(match[1])
  return links
}

function collectQuotedStrings(text, pattern) {
  const result = []
  const regex = new RegExp(pattern, 'g')
  let match
  while ((match = regex.exec(text))) result.push(match[1])
  return result
}

export function checkSiteSync(rootInput = process.cwd()) {
  const root = resolve(rootInput)
  const failures = []
  const detail = { files: 0, anchors: 0, assets: 0, i18nKeys: 0, domIds: 0, changelogEntries: 0, docPages: 0 }
  const read = relPath => readText(root, relPath)
  const fail = (message, file) => failures.push({ id: 'site-release-sync', ...(file ? { file } : {}), message })

  let packageJson = null
  let version = ''
  try {
    packageJson = JSON.parse(read('package.json'))
    version = String(packageJson.version ?? '')
  } catch (error) {
    fail(`cannot parse package.json: ${error.message}`, 'package.json')
  }

  for (const relPath of SITE_FILES) {
    if (!existsSync(join(root, relPath))) {
      fail(`required site file is missing: ${relPath}`, relPath)
    } else {
      detail.files += 1
    }
  }
  if (failures.length || !version) return { id: 'site-release-sync', failures, detail }

  const html = read('docs/index.html')
  const siteJs = read('docs/site.js')
  const releasesText = read('docs/releases.js')

  let releases = null
  try {
    const sandbox = { window: {} }
    runInNewContext(releasesText, sandbox, { timeout: 5000 })
    releases = sandbox.window.SCALE_RELEASES
    if (!releases || typeof releases !== 'object') throw new Error('window.SCALE_RELEASES is not an object')
  } catch (error) {
    fail(`docs/releases.js cannot be evaluated: ${error.message}`, 'docs/releases.js')
  }

  if (releases) {
    if (releases.current !== version) {
      fail(`docs/releases.js current (${releases.current}) does not match package.json version (${version})`, 'docs/releases.js')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(releases.lastUpdated ?? ''))) {
      fail('docs/releases.js lastUpdated must be YYYY-MM-DD', 'docs/releases.js')
    }
    const roadmap = releases.roadmap && typeof releases.roadmap === 'object' ? releases.roadmap : {}
    for (const phase of ['now', 'next', 'later']) {
      if (!Array.isArray(roadmap[phase])) {
        fail(`docs/releases.js roadmap.${phase} must be an array`, 'docs/releases.js')
        continue
      }
      for (const item of roadmap[phase]) {
        if (!hasSameKeys(item.zh, item.en)) {
          fail(`roadmap item ${item.id || '(unnamed)'} has mismatched zh/en keys`, 'docs/releases.js')
        }
        if (!item.zh?.title || !item.zh?.desc || !item.en?.title || !item.en?.desc) {
          fail(`roadmap item ${item.id || '(unnamed)'} has empty zh/en title or desc`, 'docs/releases.js')
        }
      }
    }
    const entries = Array.isArray(releases.changelog) ? releases.changelog : []
    detail.changelogEntries = entries.length
    if (!entries.some(entry => entry.version === version)) {
      fail(`docs/releases.js changelog has no entry for package.json version ${version}`, 'docs/releases.js')
    }
    for (const entry of entries) {
      if (!entry.version || !/^\d{4}-\d{2}-\d{2}$/.test(String(entry.date ?? ''))) {
        fail(`changelog entry ${entry.version || '(unnamed)'} needs version and YYYY-MM-DD date`, 'docs/releases.js')
      }
      if (!hasSameKeys(entry.zh, entry.en)) {
        fail(`changelog entry ${entry.version || '(unnamed)'} has mismatched zh/en keys`, 'docs/releases.js')
      }
      const sections = ['added', 'changed', 'fixed']
      if (!sections.some(key => (entry.zh?.[key]?.length || 0) > 0)) {
        fail(`changelog entry ${entry.version || '(unnamed)'} has no zh content`, 'docs/releases.js')
      }
    }
  }

  // 站内文档中心：docs/docs-manifest.js 与 docs/pages/*.js 必须与仓库真实 md / LICENSE 同源，
  // 任何文档改了却没重新生成（npm run docs:pages）都在这里失败，避免官网展示旧内容。
  const docsSlugs = new Set()
  let docsReady = false
  let builtDocs = null
  try {
    builtDocs = buildDocsSite(root)
    docsReady = true
  } catch (error) {
    fail(`docs site data cannot be built: ${error.message}`, 'docs/pages')
  }
  if (builtDocs) {
    detail.docPages = builtDocs.docs.length
    for (const doc of builtDocs.docs) {
      docsSlugs.add(doc.slug)
      if (!doc.title) fail(`doc page ${doc.slug} (${doc.file}) has an empty title`, doc.file)
    }
    const manifestPath = 'docs/docs-manifest.js'
    if (!existsSync(join(root, manifestPath))) {
      fail('docs/docs-manifest.js is missing (run npm run docs:pages)', manifestPath)
    } else if (read(manifestPath) !== builtDocs.manifest) {
      fail('docs/docs-manifest.js is stale relative to repo docs (run npm run docs:pages)', manifestPath)
    }
    for (const page of Object.values(builtDocs.pages)) {
      if (!existsSync(join(root, page.relPath))) {
        fail(`doc page is missing: ${page.relPath} (run npm run docs:pages)`, page.relPath)
        continue
      }
      if (read(page.relPath) !== page.content) {
        fail(`doc page is stale: ${page.relPath} (run npm run docs:pages)`, page.relPath)
      }
    }
    const pagesDir = join(root, 'docs', 'pages')
    if (existsSync(pagesDir)) {
      for (const name of readdirSync(pagesDir)) {
        if (!name.endsWith('.js')) continue
        if (!builtDocs.pages[name.replace(/\.js$/, '')]) {
          fail(`stale doc page not in manifest: docs/pages/${name}`, `docs/pages/${name}`)
        }
      }
    }
  } else if (existsSync(join(root, 'docs', 'docs-manifest.js'))) {
    try {
      const sandbox = { window: {} }
      runInNewContext(read('docs/docs-manifest.js'), sandbox, { timeout: 5000 })
      for (const doc of sandbox.window.SCALE_DOC_MANIFEST?.docs ?? []) docsSlugs.add(doc.slug)
    } catch (error) {
      fail(`docs/docs-manifest.js cannot be evaluated: ${error.message}`, 'docs/docs-manifest.js')
    }
  }

  // HTML 锚点：导航里的每个 #hash 都必须有对应 id，核心章节一个都不能少。
  // #doc/<slug> 是站内文档深链，改校验它对应的 slug 在文档清单里存在。
  const htmlIds = collectHtmlIds(html)
  const hashLinks = collectHashLinks(html)
  for (const hash of hashLinks) {
    if (hash.startsWith('doc/')) {
      const slug = hash.slice('doc/'.length)
      if (docsReady && !docsSlugs.has(slug)) {
        fail(`in-site doc link #${hash} is not in docs/docs-manifest.js`, 'docs/index.html')
      }
      continue
    }
    if (!htmlIds.has(hash)) fail(`navigation target #${hash} has no matching id`, 'docs/index.html')
  }
  detail.anchors = hashLinks.size
  for (const anchor of REQUIRED_ANCHORS) {
    if (!htmlIds.has(anchor)) fail(`required section id #${anchor} is missing`, 'docs/index.html')
    if (!hashLinks.has(anchor)) fail(`required section #${anchor} is missing from navigation`, 'docs/index.html')
  }
  for (const id of REQUIRED_VERCOUNT_IDS) {
    if (!htmlIds.has(id)) fail(`traffic counter id #${id} is missing`, 'docs/index.html')
  }
  for (const endpoint of VERCCOUNT_ENDPOINTS) {
    if (!siteJs.includes(endpoint)) fail(`docs/site.js must load Vercount endpoint ${endpoint}`, 'docs/site.js')
  }
  for (const endpoint of GUESTBOOK_ENDPOINTS) {
    if (!siteJs.includes(endpoint)) fail(`docs/site.js must query guestbook source ${endpoint}`, 'docs/site.js')
  }
  if (!html.includes('name="gbTarget"')) {
    fail('docs/index.html must offer a guestbook repository selector (name="gbTarget")', 'docs/index.html')
  }
  for (const slug of collectQuotedStrings(html, /\bdata-open-doc\s*=\s*["']([^"']+)["']/g)) {
    if (docsReady && !docsSlugs.has(slug)) {
      fail(`docs/index.html data-open-doc="${slug}" is not in docs/docs-manifest.js`, 'docs/index.html')
    }
  }
  if (!html.includes('id="docViewer"')) fail('docs/index.html must include the in-site doc viewer (#docViewer)', 'docs/index.html')
  if (!html.includes('id="guestbook"')) fail('docs/index.html must include the guestbook section (#guestbook)', 'docs/index.html')
  if (!html.includes('data-version')) {
    fail('docs/index.html must bind the version via [data-version]', 'docs/index.html')
  }
  // 官网 logo 必须使用 assets/brand 的官方品牌图标，不能退回占位横线或旧版本。
  const brandIcon = 'assets/brand/scale-engine-icon.svg'
  const siteBrandIcon = 'docs/assets/scale-engine-icon.svg'
  if (!existsSync(join(root, siteBrandIcon))) {
    fail(`official brand icon is missing from the site: ${siteBrandIcon}`, siteBrandIcon)
  } else if (existsSync(join(root, brandIcon)) && read(siteBrandIcon) !== read(brandIcon)) {
    fail(`website brand icon is stale relative to ${brandIcon}`, siteBrandIcon)
  }
  if (!html.includes('./assets/scale-engine-icon.svg')) {
    fail('docs/index.html must use the official brand icon (./assets/scale-engine-icon.svg) for its logo and favicon', 'docs/index.html')
  }
  for (const src of collectQuotedStrings(html, /<img[^>]+src\s*=\s*["'](\.\/assets\/[^"']+)["']/g)) {
    detail.assets += 1
    if (!existsSync(join(root, 'docs', src.replace(/^\.\//, '')))) {
      fail(`site image asset is missing: ${src}`, 'docs/index.html')
    }
  }

  // site.js 依赖的 DOM id 与 i18n key 必须真实存在，否则页面静默渲染空白。
  const referencedIds = collectQuotedStrings(siteJs, /getElementById\(['"]([^'"]+)['"]\)/g)
  detail.domIds = referencedIds.length
  for (const id of referencedIds) {
    if (!htmlIds.has(id)) fail(`docs/site.js references missing DOM id #${id}`, 'docs/site.js')
  }

  const i18nLiteral = extractBalanced(siteJs, 'var I18N =', '{', '}')
  if (!i18nLiteral) {
    fail('docs/site.js I18N literal not found', 'docs/site.js')
  } else {
    try {
      const i18n = evaluateLiteral(i18nLiteral)
      detail.i18nKeys = Object.keys(i18n.en ?? {}).length
      if (!hasSameKeys(i18n.en, i18n.zh)) {
        fail('docs/site.js I18N en/zh key sets must be equal', 'docs/site.js')
      }
      const referencedKeys = new Set(collectQuotedStrings(siteJs, /\bt\(['"]([^'"]+)['"]\)/g))
      for (const key of referencedKeys) {
        if (!(key in (i18n.en ?? {}))) fail(`docs/site.js uses undefined i18n key: ${key}`, 'docs/site.js')
      }
      const htmlI18nKeys = collectQuotedStrings(html, /\bdata-i18n(?:-[a-z-]+)?\s*=\s*["']([^"']+)["']/g)
      for (const key of htmlI18nKeys) {
        if (!(key in (i18n.en ?? {}))) fail(`docs/index.html uses undefined i18n key: ${key}`, 'docs/index.html')
      }
      for (const marker of ['var CAPS =', 'var LEARN_DOCS =']) {
        const literal = extractBalanced(siteJs, marker, '[', ']')
        if (!literal) {
          fail(`docs/site.js ${marker.trim()} array literal not found`, 'docs/site.js')
          continue
        }
        const items = evaluateLiteral(literal)
        for (const item of items) {
          for (const key of ['key', 'desc', 'title']) {
            if (typeof item[key] === 'string' && !(item[key] in (i18n.en ?? {}))) {
              fail(`docs/site.js ${marker.trim()} references undefined i18n key: ${item[key]}`, 'docs/site.js')
            }
          }
          if (marker === 'var LEARN_DOCS =') {
            if (!item.slug || (docsReady && !docsSlugs.has(item.slug))) {
              fail(`docs/site.js LEARN_DOCS slug "${item.slug || ''}" is not in docs/docs-manifest.js`, 'docs/site.js')
            }
          }
        }
      }
    } catch (error) {
      fail(`docs/site.js I18N cannot be evaluated: ${error.message}`, 'docs/site.js')
    }
  }

  return { id: 'site-release-sync', failures, detail }
}

export function assertSiteSync(root = process.cwd()) {
  const report = checkSiteSync(root)
  if (report.failures.length) {
    const lines = report.failures.map(item => `  - ${item.file ? `${item.file}: ` : ''}${item.message}`)
    throw new Error(`Site/release sync failed:\n${lines.join('\n')}`)
  }
  return report
}

const currentFile = new URL(import.meta.url).pathname
if (process.argv[1] && process.argv[1].endsWith('check-site-sync.mjs') && currentFile.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const report = checkSiteSync(process.cwd())
  console.log(JSON.stringify(report, null, 2))
  if (report.failures.length) process.exit(1)
}
