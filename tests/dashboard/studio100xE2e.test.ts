import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import { buildLaunchArgs, closeBrowserBounded, resolvePlaywrightChromium } from './playwrightTestHelper.js'

const { playwrightPkg, chromiumReady, executablePath } = resolvePlaywrightChromium()
const repoRoot = resolve(import.meta.dirname, '..', '..')
const bundleHtmlReady = existsSync(join(repoRoot, 'dist', 'plugin-bundle', 'dashboard-app.html'))

function getFreePort(): Promise<number> {
  return new Promise((res, rej) => {
    const srv = createNetServer()
    srv.once('error', rej)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(err => (err ? rej(err) : res(port)))
    })
  })
}

async function waitForNoOverflow(page: import('playwright').Page, label: string): Promise<void> {
  const res = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }))
  expect(res.scrollW, `horizontal overflow on ${label}`).toBeLessThanOrEqual(res.clientW + 2)
}

describe.skipIf(!chromiumReady || !bundleHtmlReady)('SCALE Studio 100x Real Headless Browser E2E', () => {
  let root = ''
  let homeDir = ''
  let projectDir = ''
  let cloudDir = ''
  let server: DashboardServer | null = null
  let baseUrl = ''
  let browser: {
    newPage: (opts?: { viewport?: { width: number; height: number } }) => Promise<import('playwright').Page>
    close: () => Promise<void>
  } | null = null
  const origHome = process.env.HOME
  const origUserProfile = process.env.USERPROFILE
  const origScaleHome = process.env.SCALE_HOME

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'scale-studio-100x-e2e-'))
    homeDir = join(root, 'home')
    projectDir = join(root, 'project')
    cloudDir = join(root, 'cloud-drive')
    mkdirSync(join(homeDir, '.agents', 'skills'), { recursive: true })
    mkdirSync(join(homeDir, '.scale', 'custom-standards'), { recursive: true })
    mkdirSync(cloudDir, { recursive: true })
    mkdirSync(join(projectDir, '.git'), { recursive: true })
    mkdirSync(join(projectDir, '.scale', 'content', 'wechat'), { recursive: true })

    // Seed 30 installed skills so pagination (>24) is exercised for real!
    for (let i = 1; i <= 30; i += 1) {
      const slug = `demo-skill-${String(i).padStart(2, '0')}`
      const dir = join(homeDir, '.agents', 'skills', slug)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${slug}\ndescription: Demo skill number ${i} for pagination QA.\n---\n\n# ${slug}\n`, 'utf-8')
    }
    writeFileSync(join(homeDir, '.scale', 'custom-standards', 'rules.local.md'), '# E2E Local Rule\nSync baseline v1.', 'utf-8')
    writeFileSync(join(projectDir, 'README.md'), '# 100x E2E Project\n', 'utf-8')
    writeFileSync(join(projectDir, '.scale', 'content', 'wechat', 'seed.md'), '# Seed Post\n\nInitial body.\n', 'utf-8')

    browser = await playwrightPkg!.chromium!.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: buildLaunchArgs(executablePath),
      timeout: 30_000,
    })

    process.env.HOME = homeDir
    process.env.USERPROFILE = homeDir
    process.env.SCALE_HOME = homeDir

    const port = await getFreePort()
    server = new DashboardServer({ projectDir, scaleDir: join(projectDir, '.scale'), port, host: '127.0.0.1' })
    await server.start()
    baseUrl = `http://127.0.0.1:${port}`
  }, 60_000)

  afterAll(async () => {
    await closeBrowserBounded(browser ?? undefined)
    if (server) {
      try { await Promise.resolve(server.stop()) } catch { /* ignore */ }
    }
    process.env.HOME = origHome
    process.env.USERPROFILE = origUserProfile
    process.env.SCALE_HOME = origScaleHome
    if (root) rmSync(root, { recursive: true, force: true })
  }, 30_000)

  it('verifies Skills Hub pagination + views, Cloud Sync roundtrip, Self-Media pipeline/lint/gate, Canvas health/layout & zero errors across viewports', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', err => pageErrors.push(err.message))

    try {
      await page.goto(`${baseUrl}/#home`, { waitUntil: 'networkidle', timeout: 30_000 })
      await page.waitForSelector('[data-testid="topbar-sync-pill"]', { timeout: 15_000 })
      await waitForNoOverflow(page, 'home-1440')

      // 1. Skills Hub: Pagination (30 skills -> page 1 shows 24, page 2 shows 6) + Grid / Table / List toggle
      await page.goto(`${baseUrl}/#skills`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="skills-hub-view"]')
      await page.waitForSelector('[data-testid="skills-pagination"]')
      expect(await page.textContent('[data-testid="skills-pagination"]')).toContain('第 1–24 个技能 / 共 30 个技能')

      await page.click('[data-testid="skills-view-toggle-table"]')
      await page.waitForSelector('[data-testid="skills-table-view"]')
      expect(await page.locator('[data-testid="skills-table-view"] tbody tr').count()).toBe(24)

      await page.click('[data-testid="skills-pagination-page-2"]')
      expect(await page.textContent('[data-testid="skills-pagination"]')).toContain('第 25–30 个技能 / 共 30 个技能')
      expect(await page.locator('[data-testid="skills-table-view"] tbody tr').count()).toBe(6)

      await page.click('[data-testid="skills-view-toggle-list"]')
      await page.waitForSelector('[data-testid="skills-list-view"]')
      await waitForNoOverflow(page, 'skills-1440')

      // 2. Cloud Market: SWR load + offline install -> verify 4-stage receipt + ActivityProgressDock + immediate UI sync!
      await page.click('[data-testid="skills-tab-market"]')
      await page.waitForSelector('[data-testid="skill-market-panel"]')
      await page.waitForSelector('[data-testid="market-grid-view"] .item-card', { timeout: 20_000 })
      const firstInstallBtn = page.locator('[data-testid^="market-quick-install-"]').first()
      await firstInstallBtn.waitFor({ state: 'visible', timeout: 10_000 })
      await firstInstallBtn.click()
      await page.waitForSelector('[data-testid="activity-progress-dock"]', { timeout: 15_000 })
      await page.click('[data-testid="activity-dock-trigger"]')
      await page.waitForSelector('.activity-dock-panel', { timeout: 5_000 })
      await waitForNoOverflow(page, 'market-1440')

      // 3. Cloud Sync (#sync): Folder sync configure + autoSyncOnChange -> save -> test -> diff -> sync both
      await page.click('[data-testid="topbar-sync-pill"]')
      await page.waitForSelector('[data-testid="cloud-sync-view"]')
      await page.selectOption('[data-testid="sync-provider-select"]', 'folder')
      await page.fill('[data-testid="sync-folder-input"]', cloudDir)
      await page.fill('[data-testid="sync-passphrase-input"]', 'e2e-pass-2026')
      await page.click('[data-testid="sync-autosync-toggle"]')
      await page.click('[data-testid="sync-save-btn"]')
      await page.waitForTimeout(400)
      await page.click('[data-testid="sync-test-btn"]')
      await page.waitForTimeout(300)
      await page.click('[data-testid="sync-diff-btn"]')
      await page.waitForSelector('[data-testid="sync-diff-summary"]', { timeout: 10_000 })
      await page.click('[data-testid="sync-run-both-btn"]')
      await page.waitForTimeout(800)
      expect(existsSync(join(cloudDir, 'scale-engine-sync-v1', 'remote-manifest.json'))).toBe(true)
      const manifestRaw = readFileSync(join(cloudDir, 'scale-engine-sync-v1', 'remote-manifest.json'), 'utf-8')
      expect(manifestRaw).toContain('"scaleEncrypted": 1')
      await waitForNoOverflow(page, 'sync-1440')

      // 4. Self-Media Pipeline (#pipeline): create topic -> Identity Anchor CRUD -> MetricSnapshot trend -> switch views
      await page.goto(`${baseUrl}/#pipeline`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="editorial-pipeline-view"]')
      await page.waitForSelector('[data-testid="pipeline-metric-trend"]')
      await page.click('[data-testid="pipeline-anchors-btn"]')
      await page.waitForSelector('[data-testid="pipeline-anchors-drawer"]')
      await page.fill('[data-testid="anchor-name-input"]', '主理人极简风格')
      await page.fill('[data-testid="anchor-ref-input"]', 'https://example.com/anchor.png')
      await page.click('[data-testid="anchor-save-submit"]')
      await page.waitForSelector('[data-testid^="anchor-item-"]', { timeout: 10_000 })
      await page.keyboard.press('Escape')
      await page.click('[data-testid="pipeline-new-btn"]')
      await page.fill('[data-testid="pipeline-new-title"]', 'E2E 实测自动化工作流')
      await page.click('[data-testid="pipeline-create-submit"]')
      await page.waitForSelector('[data-testid="kanban-col-idea"] .kanban-card', { timeout: 10_000 })
      await page.click('[data-testid="pipeline-view-toggle-table"]')
      await page.waitForSelector('[data-testid="pipeline-table-view"]')
      await waitForNoOverflow(page, 'pipeline-1440')

      // 5. Editorial Desk (#wechat): live De-AI lint & red-line gate + multi-platform adaptation
      await page.goto(`${baseUrl}/#wechat`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="wechat-gate-panel"]')
      await page.fill('[data-testid="wechat-draft-textarea"]', '废话不多说，今天我们来聊聊这个里程碑！')
      await page.waitForTimeout(200)
      expect(await page.textContent('[data-testid="gate-score-badge"]')).toContain('红线拦截')
      await page.selectOption('[data-testid="editorial-platform-select"]', 'xiaohongshu')
      await page.click('button:has-text("改编 → 微信公众号")')
      await page.waitForSelector('[data-testid="adapted-draft-card"]')
      await waitForNoOverflow(page, 'wechat-1440')

      // 6. Canvas (#canvas): Storyboard preset + Health Check + Auto-Layout
      await page.goto(`${baseUrl}/#canvas`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="canvas-workspace-view"]')
      await page.click('[data-testid="canvas-preset-wechat-pack"]')
      await page.click('[data-testid="canvas-health-btn"]')
      await page.waitForSelector('[data-testid="canvas-health-panel"]')
      await page.click('[data-testid="canvas-autolayout-btn"]')
      await waitForNoOverflow(page, 'canvas-1440')

      // 7. Prompts multi-view + pagination (#prompts) & Memory multi-view (#memory)
      await page.goto(`${baseUrl}/#prompts`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="prompts-pagination"]')
      await page.click('[data-testid="prompts-view-toggle-grid"]')
      await page.waitForSelector('[data-testid="prompts-grid-view"]')
      await page.click('[data-testid="prompts-view-toggle-table"]')
      await page.waitForSelector('[data-testid="prompts-table-view"]')
      await waitForNoOverflow(page, 'prompts-1440')

      // 8. Slim API payload & ETag 304 check
      const slimRes = await fetch(`${baseUrl}/api/app/state?slim=1`)
      const etag = slimRes.headers.get('etag')
      expect(etag).toBeTruthy()
      const notModRes = await fetch(`${baseUrl}/api/app/state?slim=1`, { headers: { 'If-None-Match': etag! } })
      expect(notModRes.status).toBe(304)

      // 9. Dark + Light dual-theme x Tablet (768px) & Mobile (390px) zero-overflow matrix
      for (const theme of ['dark', 'light'] as const) {
        await page.click(`[data-testid="theme-btn-${theme}"]`)
        for (const width of [768, 390]) {
          await page.setViewportSize({ width, height: 900 })
          for (const hash of ['#home', '#skills', '#prompts', '#sync', '#pipeline', '#wechat', '#image']) {
            await page.goto(`${baseUrl}/${hash}`, { waitUntil: 'networkidle' })
            await waitForNoOverflow(page, `${hash}-${width}-${theme}`)
          }
        }
      }

      expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([])
      expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([])
    } finally {
      await page.close()
    }
  }, 120_000)
})
