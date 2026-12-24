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
  'CHANGELOG.md',
]

const ROADMAP_PHASES = ['now', 'next', 'later']
const ROADMAP_STATUSES = new Set(['active', 'released', 'planned'])
const ROADMAP_FILTERS = ['all', 'active', 'released', 'planned']

const REQUIRED_ANCHORS = [
  'overview', 'install', 'capabilities', 'learn',
  'roadmap', 'changelog', 'faq', 'guestbook', 'community',
]

// 第一方多站点计数 HUD（stats.hongmaple.top Worker + KV，?site=scale-engine 独立账本）；
// 移除或改错 id 会让统计静默失效。
const REQUIRED_TELEMETRY_IDS = [
  'sitePulse',
  'hud-telemetry-pv',
  'hud-telemetry-uv',
  'hud-telemetry-online',
  'hud-telemetry-today',
]
const REQUIRED_STAR_IDS = ['starPulse', 'ghStars']

// 第一方计数 Worker 契约：读写分离、?site= 白名单、四项防污染、回包 site 校验、在线灯状态
const TELEMETRY_MARKERS = [
  "var TELEMETRY_API = 'https://stats.hongmaple.top'",
  "var TELEMETRY_SITE = 'scale-engine'",
  "'/api/hit'",
  "'/api/stats'",
  'encodeURIComponent(TELEMETRY_SITE)',
  'j.site !== TELEMETRY_SITE',
  'document.prerendering',
  'navigator.webdriver',
  'TELEMETRY_HIT_KEY',
  'data-online',
]

// 留言板多仓库数据源：GitHub（列表接口限流时回退 Search API）与 Gitee 端点、Gitee 新建 issue 入口
// 必须保留，任一被删都会让某个仓库的留言静默消失或无法提交。
const GUESTBOOK_ENDPOINTS = [
  'https://api.github.com/repos/hongmaple0820/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc',
  'https://api.github.com/search/issues?q=repo%3Ahongmaple0820%2Fscale-engine+is%3Aissue+in%3Atitle+%22%5BGuestbook%5D%22&per_page=100&sort=created&order=desc',
  'https://gitee.com/api/v5/repos/hongmaple/scale-engine/issues?state=all&per_page=100&sort=created&direction=desc',
  'https://gitee.com/hongmaple/scale-engine/issues/new',
]

// 路线图 GitHub Milestones 只读镜像：GET 公开 API + 仓库里程碑直达页，不带 token、不写回。
const MILESTONE_ENDPOINTS = [
  'https://api.github.com/repos/hongmaple0820/scale-engine/milestones?state=all&per_page=100&sort=due_on&direction=asc',
  'https://github.com/hongmaple0820/scale-engine/milestones',
]

const MILESTONE_I18N_KEYS = [
  'milestoneTitle', 'milestoneDesc', 'milestoneLink', 'milestoneRefresh',
  'milestoneLoading', 'milestoneSynced', 'milestoneEmpty', 'milestoneFailed',
  'milestoneOpen', 'milestoneClosed', 'milestoneDue', 'milestoneNoDue',
  'milestoneProgress', 'milestoneView', 'milestoneNote',
]

// README 顶部必须把作者官网与项目官网分开标注（样板：magpie-plugin-pack）。
const AUTHOR_SITE = 'https://scale-os.hongmaple.top/'
const PROJECT_SITE = 'https://hongmaple0820.github.io/scale-engine/'
const README_HEADER_RULES = [
  { file: 'README.md', authorLabel: '作者官网', projectLabel: '项目官网', upstreamLabel: '上游仓库' },
  { file: 'README.en.md', authorLabel: 'Author Website', projectLabel: 'Project Website', upstreamLabel: 'Upstream' },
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

/** 递归比较双语对象的键结构：zh 有嵌套键而 en 没有，同样算 key 不一致。 */
function keyTreeOf(value) {
  if (Array.isArray(value)) return `[${value.map(keyTreeOf).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${key}:${keyTreeOf(value[key])}`).join(',')}}`
  }
  return typeof value
}

function hasSameKeyTree(left, right) {
  return Boolean(left) && Boolean(right) && typeof left === 'object' && typeof right === 'object'
    && keyTreeOf(left) === keyTreeOf(right)
}

function nonEmptyText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function parseChangelogVersionSections(text) {
  const sections = []
  const pattern = /^##\s+\[?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\]?\s*(?:-\s*(\d{4}-\d{2}-\d{2}))?[ \t]*$/gm
  let match
  while ((match = pattern.exec(text))) {
    sections.push({ version: match[1], date: match[2] ?? '', index: match.index })
  }
  return sections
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

// 窄屏导航防隐藏（fe-design-discipline）：max-width 媒体查询里禁止对主导航 display:none，
// 必须保留横向滚动兜底，确保 1120/820/600/390px 下所有锚点仍可到达。
const PRIMARY_NAV_SELECTOR_RE = /(?:^|[\s>+~])\.(?:nav-links|site-nav|top-nav|header-nav|primary-nav|main-nav|nav)$/i

function checkNarrowNavDiscipline(siteCss) {
  const failures = []
  const cleaned = siteCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const mediaRe = /@media\s*\(([^)]*max-width[^)]*)\)\s*\{/gi
  let hasHorizontalScrollFallback = false
  let match
  while ((match = mediaRe.exec(cleaned)) !== null) {
    const start = mediaRe.lastIndex
    let depth = 1
    let i = start
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === '{') depth += 1
      else if (cleaned[i] === '}') depth -= 1
      i += 1
    }
    if (depth !== 0) break
    const body = cleaned.slice(start, i - 1)
    mediaRe.lastIndex = i
    const ruleRe = /([^{}]+)\{([^{}]+)\}/g
    let rule
    while ((rule = ruleRe.exec(body)) !== null) {
      const selectors = rule[1].split(',').map(part => part.trim()).filter(Boolean)
      const declaration = rule[2]
      const targetsNav = selectors.some(selector => PRIMARY_NAV_SELECTOR_RE.test(selector))
      if (!targetsNav) continue
      if (/display\s*:\s*none\b/i.test(declaration)) {
        failures.push(`docs/site.css hides the primary navigation at @media (${match[1].trim()}); keep it reachable via horizontal scroll or a real mobile menu`)
      }
      if (/overflow-x\s*:\s*auto\b/i.test(declaration)) {
        hasHorizontalScrollFallback = true
      }
    }
  }
  if (!hasHorizontalScrollFallback) {
    failures.push('docs/site.css must keep a narrow-viewport horizontal-scroll fallback for the primary navigation (.nav-links)')
  }
  return failures
}

// i18n 防溢出契约（fe-design-discipline）：英文导航自然宽约 670px、中文约 460px，
// 固定 px 断点会让英文在宽屏压到右侧按钮；必须按真实宽度测量折叠，并给会国际化的
// flex 子项留 min-width:0 / ellipsis / overflow-wrap 兜底，否则字面门禁不拦像素错误。
const I18N_LAYOUT_JS_MARKERS = [
  'NAV_COMPACT_BREAKPOINT',
  'inlineOverflows',
  'nav.scrollWidth > nav.clientWidth',
  'syncNavMode',
  "header.classList.toggle('nav-compact', compact)",
  'document.fonts.ready',
]
const I18N_LAYOUT_CSS_MARKERS = [
  ':where(.header-inner.nav-compact)',
  '.sponsor-strip-tag',
  '.sponsor-strip-name',
  '.sponsor-strip-pitch',
  'text-overflow: ellipsis',
  '.contact-value',
  'overflow-wrap: anywhere',
]

function checkI18nOverflowDiscipline(siteCss, siteJs) {
  const failures = []
  for (const marker of I18N_LAYOUT_JS_MARKERS) {
    if (!siteJs.includes(marker)) failures.push(`docs/site.js must keep i18n nav-fit marker "${marker}"`)
  }
  for (const marker of I18N_LAYOUT_CSS_MARKERS) {
    if (!siteCss.includes(marker)) failures.push(`docs/site.css must keep i18n overflow-defense marker "${marker}"`)
  }
  return failures
}

// 快速上到顶 / 快速下到底：固定悬浮按钮、双语标签、减动效兼容、边界弱化与打印隐藏。
function checkQuickJumpDiscipline(html, siteCss, siteJs) {
  const failures = []
  for (const id of ['quickJump', 'jumpTop', 'jumpBottom']) {
    if (!html.includes(`id="${id}"`)) {
      failures.push(`docs/index.html must provide the quick top/bottom jump control (#${id})`)
    }
  }
  for (const key of ['data-i18n="jumpTop"', 'data-i18n="jumpBottom"']) {
    if (!html.includes(key)) {
      failures.push(`docs/index.html must localize the quick jump buttons (${key})`)
    }
  }
  for (const token of ['jumpTopAria', 'jumpBottomAria']) {
    if (!siteJs.includes(token)) {
      failures.push(`docs/site.js must implement quick jump behavior (${token})`)
    }
  }
  const quickJumpBlock = /function bindQuickJump\(\)\s*\{[\s\S]*?\r?\n  \}/.exec(siteJs)?.[0] ?? ''
  for (const token of ['prefers-reduced-motion: reduce', 'window.scrollTo', "scrollToEdge('top')", "scrollToEdge('bottom')"]) {
    if (!quickJumpBlock.includes(token)) {
      failures.push(`docs/site.js must implement quick jump behavior (${token})`)
    }
  }
  for (const cls of ['.quick-jump', '.quick-jump-btn', '.quick-jump-btn.is-at-edge']) {
    if (!siteCss.includes(cls)) {
      failures.push(`docs/site.css must style the quick jump controls (${cls})`)
    }
  }
  if (!/@media\s+print\s*\{[\s\S]*?\.quick-jump\s*\{[^}]*display\s*:\s*none/i.test(siteCss)) {
    failures.push('docs/site.css must hide the quick jump controls when printing')
  }
  if (!/@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)/i.test(siteCss)) {
    failures.push('docs/site.css must respect prefers-reduced-motion for quick jump')
  }
  return failures
}

export function checkSiteSync(rootInput = process.cwd()) {
  const root = resolve(rootInput)
  const failures = []
  const detail = { files: 0, anchors: 0, assets: 0, i18nKeys: 0, domIds: 0, roadmapItems: 0, changelogEntries: 0, docPages: 0 }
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
  const siteCss = read('docs/site.css')
  const siteJs = read('docs/site.js')
  const releasesText = read('docs/releases.js')
  const roadmapMd = existsSync(join(root, 'ROADMAP.md')) ? read('ROADMAP.md') : ''
  const changelogMd = existsSync(join(root, 'CHANGELOG.md')) ? read('CHANGELOG.md') : ''

  for (const message of checkNarrowNavDiscipline(siteCss)) {
    fail(message, 'docs/site.css')
  }
  for (const message of checkI18nOverflowDiscipline(siteCss, siteJs)) {
    fail(message, 'docs/site.css')
  }
  for (const message of checkQuickJumpDiscipline(html, siteCss, siteJs)) {
    fail(message, 'docs/index.html')
  }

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
    const roadmapIds = new Set()
    for (const phase of ROADMAP_PHASES) {
      if (!Array.isArray(roadmap[phase])) {
        fail(`docs/releases.js roadmap.${phase} must be an array`, 'docs/releases.js')
        continue
      }
      for (const [index, item] of roadmap[phase].entries()) {
        detail.roadmapItems += 1
        const label = nonEmptyText(item?.id) ? item.id : `${phase}[${index}]`
        if (!nonEmptyText(item?.id)) {
          fail(`roadmap item ${label} needs a non-empty id`, 'docs/releases.js')
        } else if (roadmapIds.has(item.id)) {
          fail(`roadmap item id ${item.id} is duplicated`, 'docs/releases.js')
        } else {
          roadmapIds.add(item.id)
        }
        if (!ROADMAP_STATUSES.has(item?.status)) {
          fail(`roadmap item ${label} has invalid status "${String(item?.status ?? '')}" (expected active, released or planned)`, 'docs/releases.js')
        }
        if (!hasSameKeyTree(item?.zh, item?.en)) {
          fail(`roadmap item ${label} has mismatched zh/en keys`, 'docs/releases.js')
        }
        for (const lang of ['zh', 'en']) {
          const copy = item?.[lang]
          if (!nonEmptyText(copy?.title) || !nonEmptyText(copy?.desc)) {
            fail(`roadmap item ${label} ${lang} needs non-empty title and desc`, 'docs/releases.js')
          } else if (roadmapMd && !roadmapMd.includes(copy.title)) {
            fail(`ROADMAP.md is missing the ${lang} title for roadmap item ${label}: ${copy.title}`, 'ROADMAP.md')
          }
        }
      }
    }
    const entries = Array.isArray(releases.changelog) ? releases.changelog : []
    detail.changelogEntries = entries.length
    const currentEntry = entries.find(entry => entry.version === version)
    if (!currentEntry) {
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

    // 版本三方一致：package.json version === docs/releases.js current === CHANGELOG.md 最新版本段。
    const changelogSections = parseChangelogVersionSections(changelogMd)
    const latestSection = changelogSections[0]
    if (latestSection && latestSection.version !== version) {
      fail(`CHANGELOG.md latest version section is ${latestSection.version}, expected package.json version ${version}`, 'CHANGELOG.md')
    }
    const currentSection = changelogSections.find(section => section.version === version)
    if (!currentSection) {
      fail(`CHANGELOG.md has no version section for package.json version ${version}`, 'CHANGELOG.md')
    } else {
      if (!currentSection.date) {
        fail(`CHANGELOG.md section for ${version} must use "## ${version} - YYYY-MM-DD"`, 'CHANGELOG.md')
      } else if (currentEntry && currentEntry.date !== currentSection.date) {
        fail(`CHANGELOG.md date for ${version} (${currentSection.date}) does not match docs/releases.js (${currentEntry.date})`, 'CHANGELOG.md')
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
  for (const id of [...REQUIRED_TELEMETRY_IDS, ...REQUIRED_STAR_IDS]) {
    if (!htmlIds.has(id)) fail(`overview social-proof id #${id} is missing`, 'docs/index.html')
  }
  const overviewBlock = /<section[^>]*id="overview"[\s\S]*?<\/section>/.exec(html)
  if (!overviewBlock || !overviewBlock[0].includes('id="sitePulse"')) {
    fail('traffic counter must be a static card inside #overview', 'docs/index.html')
  }
  if (overviewBlock && !overviewBlock[0].includes('id="starPulse"')) {
    fail('GitHub star card must be a static card inside #overview', 'docs/index.html')
  }
  const footerBlock = /<footer\b[^>]*>[\s\S]*?<\/footer>/.exec(html)
  if (footerBlock && footerBlock[0].includes('id="sitePulse"')) {
    fail('traffic counter must not be inside the footer', 'docs/index.html')
  }
  if (/site-pulse\.site-hud\s*\{/.test(siteCss)) {
    fail('floating telemetry HUD styles must be removed', 'docs/site.css')
  }
  if (!siteJs.includes('img.shields.io/github/stars/')) {
    fail('docs/site.js must read GitHub star count primarily from shields.io server-cached JSON (GitHub anonymous API is rate-limited)', 'docs/site.js')
  }
  if (!siteJs.includes('api.github.com/repos/')) {
    fail('docs/site.js must fall back to the public GitHub API for star count', 'docs/site.js')
  }
  for (const id of ['roadmapFilters', 'roadmapFilterStatus']) {
    if (!htmlIds.has(id)) fail(`roadmap filter element #${id} is missing`, 'docs/index.html')
  }
  const roadmapFilterControls = collectQuotedStrings(html, /\bdata-rm-filter\s*=\s*["']([^"']+)["']/g)
  for (const filter of ROADMAP_FILTERS) {
    if (!roadmapFilterControls.includes(filter)) {
      fail(`docs/index.html must provide a roadmap filter control for "${filter}"`, 'docs/index.html')
    }
  }
  for (const marker of TELEMETRY_MARKERS) {
    if (!siteJs.includes(marker)) fail(`docs/site.js must include first-party telemetry marker ${marker}`, 'docs/site.js')
  }
  if (/vercount_value_|events\.vercount\.one|cn\.vercount\.one/.test(siteJs + html)) {
    fail('third-party Vercount counter must be fully removed (first-party Worker only)', 'docs/site.js / docs/index.html')
  }
  for (const endpoint of GUESTBOOK_ENDPOINTS) {
    if (!siteJs.includes(endpoint)) fail(`docs/site.js must query guestbook source ${endpoint}`, 'docs/site.js')
  }
  for (const endpoint of MILESTONE_ENDPOINTS) {
    if (!siteJs.includes(endpoint)) fail(`docs/site.js must sync GitHub Milestones read-only from ${endpoint}`, 'docs/site.js')
  }
  for (const marker of ['function renderMilestones(', 'function loadMilestones(', 'bindMilestones()', 'loadMilestones()']) {
    if (!siteJs.includes(marker)) fail(`docs/site.js is missing the read-only milestones mirror (${marker})`, 'docs/site.js')
  }
  if (!htmlIds.has('milestoneSync')) {
    fail('docs/index.html must include the GitHub Milestones read-only mirror (#milestoneSync)', 'docs/index.html')
  }
  for (const id of ['milestoneStatus', 'milestoneList', 'milestoneRefresh', 'milestoneLink']) {
    if (!htmlIds.has(id)) fail(`milestone mirror element #${id} is missing`, 'docs/index.html')
  }
  if (!/<[a-z][^>]*\bid="milestoneStatus"[^>]*\baria-live="polite"/i.test(html)) {
    fail('milestone sync status #milestoneStatus must announce updates via aria-live="polite"', 'docs/index.html')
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

  // README 头部信息块：作者官网 / 项目官网 / 上游仓库必须各自标注并按统一常量写对 URL。
  for (const rule of README_HEADER_RULES) {
    let header = ''
    try {
      header = read(rule.file).split(/\r?\n/).slice(0, 30).join('\n')
    } catch {
      fail(`readme header cannot be read: ${rule.file}`, rule.file)
      continue
    }
    if (!header.includes(rule.authorLabel) || !header.includes(AUTHOR_SITE)) {
      fail(`${rule.file} header must label ${rule.authorLabel} with ${AUTHOR_SITE}`, rule.file)
    }
    if (!header.includes(rule.projectLabel) || !header.includes(PROJECT_SITE)) {
      fail(`${rule.file} header must label ${rule.projectLabel} with ${PROJECT_SITE}`, rule.file)
    }
    if (!header.includes(rule.upstreamLabel)) {
      fail(`${rule.file} header must list the upstream repository (${rule.upstreamLabel})`, rule.file)
    }
    if (/huangmaple|黄枫/i.test(header)) {
      fail(`${rule.file} header must not use the wrong author name huangmaple`, rule.file)
    }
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
      for (const key of MILESTONE_I18N_KEYS) {
        for (const side of ['en', 'zh']) {
          if (!(key in (i18n[side] ?? {}))) {
            fail(`docs/site.js I18N.${side} is missing milestone mirror key: ${key}`, 'docs/site.js')
          }
        }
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
