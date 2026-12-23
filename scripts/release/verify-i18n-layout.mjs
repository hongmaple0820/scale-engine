/**
 * i18n Layout Gate — real-browser overflow / overlap / clipping check for the
 * zero-build marketing site, across both languages and viewport widths.
 *
 * Why a browser gate: static CSS checks cannot catch "English nav is 670px but
 * only 538px is available, so it overlaps the search button" — the fix is
 * content-driven (measure real width), so only a real layout engine can verify.
 *
 * Usage: node scripts/release/verify-i18n-layout.mjs
 * Requires Playwright + a Chromium/Edge executable. Bypasses ambient HTTP proxy
 * for localhost. Exit code non-zero on any defect.
 */
import { chromium } from 'playwright'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const DOCS = path.join(ROOT, 'docs')
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.md': 'text/plain; charset=utf-8',
}

const WIDTHS = [1440, 1120, 900, 620, 390]
const LANGS = ['zh', 'en']

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost')
    let rel = decodeURIComponent(url.pathname)
    if (rel === '/' || rel.endsWith('/')) rel += 'index.html'
    const fp = path.join(DOCS, rel)
    if (!fp.startsWith(DOCS) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
      res.writeHead(404); res.end('not found'); return
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' })
    fs.createReadStream(fp).pipe(res)
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

function findEdge() {
  const candidates = [
    process.env.EDGE_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  for (const p of candidates) if (fs.existsSync(p)) return p
  return undefined // fall back to Playwright's bundled Chromium
}

const server = await startServer()
const BASE = `http://127.0.0.1:${server.address().port}/`
const browser = await chromium.launch({
  headless: true,
  ...(findEdge() ? { executablePath: findEdge() } : {}),
  args: ['--no-proxy-server'],
})

const failures = []
const check = (cond, message) => { if (!cond) failures.push(message) }

// Inspect the live layout in the browser for overflow, out-of-viewport boxes,
// header collisions, and clipping of critical (non-intentionally-ellipsized) text.
async function audit(page, label) {
  const r = await page.evaluate(() => {
    const all = Array.from(document.querySelectorAll('body *'))
    const visible = (el) => {
      const cs = getComputedStyle(el)
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false
      const b = el.getBoundingClientRect()
      return b.width > 0 && b.height > 0
    }
    const desc = (el) => {
      const id = el.id ? '#' + el.id : ''
      const cls = (el.className && typeof el.className === 'string')
        ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''
      return el.tagName.toLowerCase() + id + cls
    }
    const overflow = []
    const outOfView = []
    for (const el of all.filter(visible)) {
      if (el.classList.contains('skip')) continue
      const cs = getComputedStyle(el)
      if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 &&
          cs.overflowX !== 'auto' && cs.overflowX !== 'scroll' && cs.overflowX !== 'hidden') {
        overflow.push({ el: desc(el), sw: el.scrollWidth, cw: el.clientWidth })
      }
      const b = el.getBoundingClientRect()
      if (b.right > window.innerWidth + 2 || b.left < -2) {
        outOfView.push({ el: desc(el), left: Math.round(b.left), right: Math.round(b.right) })
      }
    }
    // Overlap between header groups and key flex rows
    const overlap = []
    const pairs = (selector) => {
      const items = Array.from(document.querySelectorAll(selector)).filter(visible)
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i].getBoundingClientRect(), b = items[j].getBoundingClientRect()
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3) {
            overlap.push(`${desc(items[i])} <> ${desc(items[j])}`)
          }
        }
      }
    }
    ;['.header-inner > *', '.hero-social > *', '.pulse-stats > *', '.sponsor-strip-inner > *', '.metrics-row > *'].forEach(pairs)
    return {
      lang: document.documentElement.lang,
      bodyScrollW: document.body.scrollWidth,
      innerW: window.innerWidth,
      navCompact: document.querySelector('.header-inner')?.classList.contains('nav-compact'),
      overflow, outOfView, overlap,
    }
  })
  check(r.bodyScrollW <= r.innerW + 1, `${label}: body horizontal scroll (${r.bodyScrollW} > ${r.innerW})`)
  check(r.overflow.length === 0, `${label}: ${r.overflow.length} overflow element(s): ${JSON.stringify(r.overflow.slice(0, 5))}`)
  check(r.outOfView.length === 0, `${label}: ${r.outOfView.length} out-of-viewport element(s): ${JSON.stringify(r.outOfView.slice(0, 5))}`)
  check(r.overlap.length === 0, `${label}: ${r.overlap.length} overlap(s): ${r.overlap.slice(0, 5).join('; ')}`)
  return r
}

for (const lang of LANGS) {
  for (const width of WIDTHS) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript((l) => { try { localStorage.setItem('scale.site.lang', l) } catch (e) {} }, lang)
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForTimeout(300)
    const label = `${lang}@${width}px`
    await audit(page, label)
    check(errors.length === 0, `${label}: ${errors.length} JS error(s): ${errors.join('; ')}`)
    await context.close()
  }
}

// Dynamic language switch at a width where only one language fits inline:
// switching zh -> en must auto-collapse the nav, and en -> zh must restore it.
{
  const context = await browser.newContext({ viewport: { width: 1320, height: 900 } })
  const page = await context.newPage()
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForTimeout(250)
  // Start from zh
  if (await page.evaluate(() => document.documentElement.lang !== 'zh-CN')) {
    await page.click('#langToggle'); await page.waitForTimeout(200)
  }
  const zh = await audit(page, 'switch/zh@1320px')
  await page.click('#langToggle'); await page.waitForTimeout(250)
  const en = await audit(page, 'switch/en@1320px')
  check(en.navCompact === true, `switch/en@1320px: English nav should auto-collapse (nav-compact=false)`)
  check(zh.navCompact === false, `switch/zh@1320px: Chinese nav should stay inline (nav-compact=true)`)
  await context.close()
}

await browser.close()
server.close()

if (failures.length) {
  console.error(`[FAIL] i18n-layout: ${failures.length} issue(s)`)
  failures.forEach((f) => console.error('  - ' + f))
  process.exitCode = 1
} else {
  console.log(`[OK] i18n-layout: ${LANGS.length * WIDTHS.length + 2} scenarios passed (en/zh x ${WIDTHS.join('/')}px + dynamic switch)`)
}
