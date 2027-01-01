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

async function closeDrawerWithEscape(page: import('playwright').Page): Promise<void> {
  await page.keyboard.press('Escape')
  await page.waitForFunction(
    () => document.querySelectorAll('.drawer-backdrop').length === 0,
    { timeout: 5_000 },
  )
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

      // 2. Cloud Market: SWR load + install -> ActivityProgressDock auto-opens -> re-install/overwrite MUST succeed!
      await page.click('[data-testid="skills-tab-market"]')
      await page.waitForSelector('[data-testid="skill-market-panel"]')
      await page.waitForSelector('[data-testid="market-grid-view"] .item-card', { timeout: 20_000 })
      const firstInstallBtn = page.locator('[data-testid^="market-quick-install-"]').first()
      await firstInstallBtn.waitFor({ state: 'visible', timeout: 10_000 })
      const firstInstallTestId = (await firstInstallBtn.getAttribute('data-testid'))!
      await firstInstallBtn.click()
      await page.waitForSelector('.activity-dock-panel', { timeout: 15_000 })
      // Wait for first install to finish and flip button to "重装覆盖"
      await page.waitForFunction(
        (tid) => document.querySelector(`[data-testid="${tid}"]`)?.textContent?.includes('重装覆盖'),
        firstInstallTestId,
        { timeout: 15_000 },
      )
      // Re-click the same button (now "重装覆盖") -> must pass overwrite=true and succeed without opening error drawer!
      const reinstallResp = page.waitForResponse(
        (res) => {
          if (!res.url().includes('/api/app/action') || res.request().method() !== 'POST') return false
          const body = res.request().postData() ?? ''
          return body.includes('"skill_market_install"') && body.includes('"overwrite":true')
        },
        { timeout: 15_000 },
      )
      await page.click(`[data-testid="${firstInstallTestId}"]`)
      expect((await reinstallResp).ok()).toBe(true)
      await page.waitForFunction(
        (tid) => {
          const btn = document.querySelector(`[data-testid="${tid}"]`) as HTMLButtonElement | null
          return Boolean(btn && !btn.disabled && btn.textContent?.includes('重装覆盖'))
        },
        firstInstallTestId,
        { timeout: 15_000 },
      )
      expect(await page.locator('.drawer-panel').count()).toBe(0)
      await waitForNoOverflow(page, 'market-1440')

      // 3. Cloud Sync (#sync): Folder sync configure + autoSyncOnChange -> save -> test -> diff -> sync both
      await page.click('[data-testid="topbar-sync-pill"]')
      await page.waitForSelector('[data-testid="cloud-sync-view"]')
      const providerSelect = page.locator('[data-testid="sync-provider-select"]')
      await providerSelect.waitFor({ state: 'visible', timeout: 10_000 })
      await providerSelect.selectOption('folder')
      const folderInput = page.locator('[data-testid="sync-folder-input"]')
      await folderInput.waitFor({ state: 'visible', timeout: 10_000 })
      await folderInput.fill(cloudDir)
      await page.fill('[data-testid="sync-passphrase-input"]', 'e2e-pass-2026')
      await page.click('[data-testid="sync-autosync-toggle"]')
      await page.click('[data-testid="sync-save-btn"]')
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="sync-passphrase-input"]') as HTMLInputElement | null)?.value === ''
          && !(document.querySelector('[data-testid="sync-save-btn"]') as HTMLButtonElement | null)?.disabled,
        { timeout: 10_000 },
      )
      await Promise.all([
        page.waitForResponse(
          res => res.url().includes('/api/app/action') && res.request().method() === 'POST' && (res.request().postData() ?? '').includes('"cloud_sync_test"'),
          { timeout: 10_000 },
        ),
        page.click('[data-testid="sync-test-btn"]'),
      ])
      await page.waitForFunction(
        () => !(document.querySelector('[data-testid="sync-test-btn"]') as HTMLButtonElement | null)?.disabled,
        { timeout: 10_000 },
      )
      await page.click('[data-testid="sync-diff-btn"]')
      await page.waitForSelector('[data-testid="sync-diff-summary"]', { timeout: 10_000 })
      await Promise.all([
        page.waitForResponse(
          res => res.url().includes('/api/app/action') && res.request().method() === 'POST' && (res.request().postData() ?? '').includes('"cloud_sync_run"'),
          { timeout: 15_000 },
        ),
        page.click('[data-testid="sync-run-both-btn"]'),
      ])
      await page.locator('[data-testid="sync-diff-summary"]').waitFor({ state: 'detached', timeout: 10_000 })
      expect(existsSync(join(cloudDir, 'scale-engine-sync-v1', 'remote-manifest.json'))).toBe(true)
      const manifestRaw = readFileSync(join(cloudDir, 'scale-engine-sync-v1', 'remote-manifest.json'), 'utf-8')
      expect(manifestRaw).toContain('"scaleEncrypted": 1')
      await waitForNoOverflow(page, 'sync-1440')

      // 4. Real Closed-Loop Self-Media: Pipeline create -> materialized .md -> Desk edit & save -> Writeback to Pipeline + Publish Drawer prefill + Persisted Adaptation + ConfirmDialog!
      await page.goto(`${baseUrl}/#pipeline`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="editorial-pipeline-view"]')
      await page.waitForSelector('[data-testid="pipeline-metric-trend"]')
      // Verify grouped sidebar & concise subnav (<= 5 tabs, never 8-10 tab bloat)
      expect(await page.locator('.sidebar-grouped .nav-group-label').count()).toBe(4)
      expect(await page.locator('.subnav button').count()).toBeLessThanOrEqual(5)

      await page.click('[data-testid="pipeline-anchors-btn"]')
      await page.waitForSelector('[data-testid="pipeline-anchors-drawer"]')
      await page.fill('[data-testid="anchor-name-input"]', '主理人极简风格')
      await page.fill('[data-testid="anchor-ref-input"]', 'https://example.com/anchor.png')
      await page.click('[data-testid="anchor-save-submit"]')
      await page.waitForSelector('[data-testid^="anchor-item-"]', { timeout: 10_000 })
      await closeDrawerWithEscape(page)

      await page.click('[data-testid="pipeline-new-btn"]')
      await page.fill('[data-testid="pipeline-new-title"]', 'E2E闭环实测自动化工作流')
      await page.click('[data-testid="pipeline-create-submit"]')
      const createdCard = page.locator('[data-testid="kanban-col-idea"] .kanban-card').first()
      await createdCard.waitFor({ state: 'visible', timeout: 10_000 })

      // Click card to open directly in 3-column Desk -> must auto-load title & materialized .md content
      await createdCard.click()
      await page.waitForSelector('[data-testid="editorial-desk-view"]', { timeout: 10_000 })
      expect(await page.inputValue('[data-testid="wechat-title-input"]')).toBe('E2E闭环实测自动化工作流')
      await page.waitForFunction(
        () => ((document.querySelector('[data-testid="wechat-draft-textarea"]') as HTMLTextAreaElement | null)?.value ?? '').includes('E2E闭环实测自动化工作流'),
        { timeout: 10_000 },
      )
      expect(await page.inputValue('[data-testid="wechat-draft-textarea"]')).toContain('E2E闭环实测自动化工作流')

      // Test live De-AI red-line blocker + AI Co-Writing one-click De-AI rewrite + Title Suggestion + 14 wewrite themes
      await page.fill('[data-testid="wechat-draft-textarea"]', '废话不多说，今天我们来聊聊这个里程碑！')
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="gate-score-badge"]')?.textContent ?? '').includes('红线拦截'),
        { timeout: 5_000 },
      )
      expect(await page.textContent('[data-testid="gate-score-badge"]')).toContain('红线拦截')
      await page.click('[data-testid="desk-ai-deai-btn"]')
      await page.waitForFunction(
        () => !((document.querySelector('[data-testid="wechat-draft-textarea"]') as HTMLTextAreaElement | null)?.value ?? '').includes('废话不多说'),
        { timeout: 5_000 },
      )
      expect(await page.inputValue('[data-testid="wechat-draft-textarea"]')).not.toContain('废话不多说')
      expect(await page.locator('[data-testid="wechat-theme-select"] option').count()).toBeGreaterThanOrEqual(14)

      await page.fill('[data-testid="wechat-digest-input"]', '实测冷启动耗时从 4364ms 降到 389ms 的完整方法与代码改造复盘。')
      await page.fill(
        '[data-testid="wechat-draft-textarea"]',
        '# E2E闭环实测自动化工作流\n\n我上周实测了 2139 个本地技能目录，发现冷启动耗时高达 4364ms，其中单次 JSON 体积就有 2.4MB。\n\n我们把索引落盘并做异步增量校对后，首帧降到了 389ms，热缓存 7.9ms，304 协商只有 1.6ms。\n\n具体分三步落地：先按文件 mtime 做增量指纹，再把全量列表拆成分页接口，最后用 Playwright 实测 1440、768 和 390 三个视口。\n\n欢迎在评论区留言聊聊你的实战经验，点赞在看支持一下，点击关注不错过往期精选。',
      )
      await Promise.all([
        page.waitForResponse(
          res => res.url().includes('/api/app/action') && res.request().method() === 'POST' && (res.request().postData() ?? '').includes('"save_wechat_draft"'),
          { timeout: 10_000 },
        ),
        page.click('[data-testid="wechat-save-draft-btn"]'),
      ])
      await page.waitForFunction(
        () => {
          const btn = document.querySelector('[data-testid="wechat-save-draft-btn"]') as HTMLButtonElement | null
          return Boolean(btn) && !btn!.disabled && !(btn!.textContent ?? '').includes('*')
        },
        { timeout: 10_000 },
      )

      // Open WeChat Publish Drawer -> title & digest MUST be prefilled (Bug #5 fixed!)
      await page.click('[data-testid="wechat-push-open-btn"]')
      await page.waitForSelector('[data-testid="wechat-push-title"]', { timeout: 5_000 })
      expect(await page.inputValue('[data-testid="wechat-push-title"]')).toBe('E2E闭环实测自动化工作流')
      await closeDrawerWithEscape(page)

      // Persist multi-platform adaptation via Inspector -> Adapt tab
      await page.click('[data-testid="desk-insp-adapt"]')
      await page.click('[data-testid="adapt-btn-xiaohongshu"]')
      await page.waitForSelector('[data-testid="adapted-draft-card"]', { timeout: 8_000 })
      await page.waitForSelector('[data-testid="saved-adapt-xiaohongshu"]', { timeout: 8_000 })
      await waitForNoOverflow(page, 'wechat-1440')

      // Return to Pipeline -> verify gateScore was written back & stage advanced + ConfirmDialog protects delete
      await page.goto(`${baseUrl}/#pipeline`, { waitUntil: 'networkidle' })
      await page.click('[data-testid="pipeline-view-toggle-table"]')
      await page.waitForSelector('[data-testid="pipeline-table-view"]')
      const tableText = await page.textContent('[data-testid="pipeline-table-view"]')
      expect(tableText).toContain('E2E闭环实测自动化工作流')
      expect(tableText).toMatch(/\d+\s*分/)
      await page.locator('[data-testid^="editorial-delete-"]').first().click()
      await page.waitForSelector('[data-testid="editorial-confirm-delete"]', { timeout: 5_000 })
      await page.click('[data-testid="editorial-confirm-delete-cancel"]')
      await waitForNoOverflow(page, 'pipeline-1440')

      // 6a. Image Workbench ModelDropdown + Inline 17-joint Pose Picker + ComfyUI Agent Control Bridge
      await page.goto(`${baseUrl}/#image`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="image-model-dropdown"]')
      await page.click('[data-testid="image-pose-toggle-btn"]')
      await page.waitForSelector('[data-testid="image-pose-inject-btn"]')
      await page.click('[data-testid="image-pose-inject-btn"]')
      await waitForNoOverflow(page, 'image-1440')

      await page.goto(`${baseUrl}/#comfyui`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="comfyui-agent-copy-btn"]')
      await waitForNoOverflow(page, 'comfyui-1440')

      // 6b. Canvas (#canvas): Storyboard preset + Health Check + Auto-Layout + Inspector ModelDropdown
      await page.goto(`${baseUrl}/#canvas`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="canvas-workspace-view"]')
      await page.click('[data-testid="canvas-preset-wechat-pack"]')
      await page.click('[data-testid="canvas-health-btn"]')
      await page.waitForSelector('[data-testid="canvas-health-panel"]')
      await page.click('[data-testid="canvas-autolayout-btn"]')
      await waitForNoOverflow(page, 'canvas-1440')

      // 7. Prompts multi-view + pagination (#prompts) & Agents/Sessions multi-view + Pill Density Gate (<= 3 pills per card/row)
      await page.goto(`${baseUrl}/#prompts`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="prompts-pagination"]')
      await page.click('[data-testid="prompts-view-toggle-grid"]')
      await page.waitForSelector('[data-testid="prompts-grid-view"]')
      await page.click('[data-testid="prompts-view-toggle-table"]')
      await page.waitForSelector('[data-testid="prompts-table-view"]')
      await waitForNoOverflow(page, 'prompts-1440')

      await page.goto(`${baseUrl}/#agents`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="agents-pagination"]')
      await page.click('[data-testid="agents-view-toggle-table"]')
      await page.waitForSelector('[data-testid="agents-table-view"]')
      await page.click('[data-testid="agents-view-toggle-grid"]')
      await page.waitForSelector('[data-testid="agents-grid-view"]')
      await waitForNoOverflow(page, 'agents-1440')

      await page.goto(`${baseUrl}/#sessions`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="host-sessions-isolation-card"]')
      await page.click('[data-testid="host-sessions-view-toggle-table"]')
      await page.click('[data-testid="session-messages-view-toggle-table"]')
      await waitForNoOverflow(page, 'sessions-1440')

      // 7b. Sprint 2 AIDE Resource Governance (#documents): resizable splitters, multi-format edit, copy & download + Topology (#topology) + Dual-Layer Standards (#standards)
      await page.goto(`${baseUrl}/#documents`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="aide-sidebar-resizer"]')
      await page.waitForSelector('[data-testid="aide-height-resizer"]')
      await page.locator('[data-testid="doc-tree-node"]').first().click()
      await page.waitForSelector('[data-testid="doc-copy-btn"]', { timeout: 8_000 })
      await page.waitForSelector('[data-testid="doc-download-btn"]', { timeout: 8_000 })
      await page.waitForSelector('[data-testid="aide-split-resizer"]', { timeout: 8_000 })
      await page.click('[data-testid="docs-view-table-btn"]')
      await page.waitForSelector('[data-testid="docs-table-pagination"]')
      await waitForNoOverflow(page, 'documents-table-1440')

      await page.goto(`${baseUrl}/#topology`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="topology-subview"]')
      await waitForNoOverflow(page, 'topology-1440')

      await page.goto(`${baseUrl}/#standards`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="standards-gates-pagination"]')
      await page.click('[data-testid="standards-view-toggle-table"]')
      await page.waitForSelector('[data-testid="standards-gates-table"]')
      // Verify Global Personal Rules, Persona Addressing (Agent/User names) & Auto-Merge on Save
      await page.click('[data-testid="standards-tab-local"]')
      await page.waitForSelector('[data-testid="persona-addressing-bar"]')
      await page.fill('[data-testid="persona-agent-name-input"]', '小枫')
      await page.fill('[data-testid="persona-user-title-input"]', '枫哥')
      await page.click('[data-testid="persona-apply-addressing-btn"]')
      const localMdVal = await page.locator('[data-testid="standards-local-textarea"]').inputValue()
      expect(localMdVal).toContain('Agent 称呼：小枫')
      expect(localMdVal).toContain('用户称呼：枫哥')
      // Update addressing inputs and save directly without clicking apply -> auto-merges into rules.local.md
      await page.fill('[data-testid="persona-agent-name-input"]', '枫影主程')
      await page.fill('[data-testid="persona-user-title-input"]', '老板')
      await page.click('[data-testid="standards-save-local-btn"]')
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="standards-local-textarea"]') as HTMLTextAreaElement | null
        return Boolean(el && el.value.includes('Agent 称呼：枫影主程') && el.value.includes('用户称呼：老板'))
      }, { timeout: 8_000 })
      await page.waitForSelector('[data-testid="global-persona-template-select"]')
      // Verify Isolated Project Rules, 28-Template Search & Category Filter & Save to <project>/.scale/custom-standards.md
      await page.click('[data-testid="standards-tab-project"]')
      await page.waitForSelector('[data-testid="standards-project-local-panel"]')
      await page.fill('[data-testid="project-tpl-search-input"]', 'Rust')
      const rustSelected = await page.locator('[data-testid="project-rule-template-select"]').inputValue()
      expect(rustSelected).toBe('project-rust-systems')
      await page.fill('[data-testid="project-tpl-search-input"]', '')
      await page.click('[data-testid="project-tpl-group-business"]')
      await page.click('[data-testid="project-tpl-append-btn"]')
      const saveProjectResp = page.waitForResponse(
        res => res.url().includes('/api/app/action') && res.request().method() === 'POST',
        { timeout: 8_000 },
      )
      await page.click('[data-testid="standards-save-project-btn"]')
      const projRes = await saveProjectResp
      expect(projRes.ok()).toBe(true)
      expect(existsSync(join(projectDir, '.scale', 'custom-standards.md'))).toBe(true)
      await waitForNoOverflow(page, 'standards-1440')

      // 7c. Sprint 3 Full-Modality Provider Hub (#providers) & QQ Official Bot IM Matrix (#integrations)
      await page.goto(`${baseUrl}/#providers`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="provider-modality-filter"]')
      await page.waitForSelector('[data-testid="channel-modality-routing"]')
      await page.click('[data-testid="mapping-tab-llm"]')
      await page.waitForSelector('[data-testid="llm-mapping-table"]')
      await page.click('[data-testid="mapping-tab-audio"]')
      await page.waitForSelector('[data-testid="audio-mapping-table"]')
      await page.click('[data-testid="mapping-tab-embedding"]')
      await page.waitForSelector('[data-testid="embedding-mapping-table"]')
      await waitForNoOverflow(page, 'providers-1440')

      await page.goto(`${baseUrl}/#integrations`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="im-channel-card-qq"]')
      await page.click('[data-testid="im-channel-guide-qq"]')
      await page.waitForSelector('[data-testid="qq-onboard-section"]', { timeout: 8_000 })
      await page.keyboard.press('Escape')
      await page.locator('[data-testid="im-onboarding-modal-qq"]').waitFor({ state: 'detached', timeout: 5_000 })
      await waitForNoOverflow(page, 'integrations-1440')

      // 7d. Vault Hub (#vault) & Human+AI Learning Academy (#academy) end-to-end loops
      await page.goto(`${baseUrl}/#vault`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="vault-hub-view"]')
      await page.click('[data-testid="vault-add-btn"]')
      await page.fill('[data-testid="vault-form-title"]', 'E2E 生产跳板机 SSH')
      await page.fill('[data-testid="vault-form-host"]', '10.10.0.88')
      await page.fill('[data-testid="vault-form-username"]', 'ops')
      await page.click('[data-testid="vault-gen-secret-btn"]')
      await page.waitForFunction(
        () => ((document.querySelector('[data-testid="vault-form-secret"]') as HTMLInputElement | HTMLTextAreaElement | null)?.value ?? '').length >= 16,
        { timeout: 5_000 },
      )
      await page.click('[data-testid="vault-save-submit-btn"]')
      await page.waitForSelector('[data-testid^="vault-card-"]', { timeout: 8_000 })
      await page.waitForFunction(() => document.querySelectorAll('.drawer-backdrop').length === 0, { timeout: 5_000 })
      await page.locator('[data-testid^="vault-ai-btn-"]').first().click()
      await page.waitForSelector('[data-testid="vault-ai-prompt-text"]', { timeout: 5_000 })
      const aiPromptText = await page.textContent('[data-testid="vault-ai-prompt-text"]')
      expect(aiPromptText).toContain('10.10.0.88')
      expect(aiPromptText).toContain('vault:vault_item.')
      await closeDrawerWithEscape(page)
      await page.locator('[data-testid^="vault-reveal-btn-"]').first().click()
      await page.waitForSelector('[data-testid="vault-reveal-bar"]', { timeout: 5_000 })
      await waitForNoOverflow(page, 'vault-1440')

      await page.goto(`${baseUrl}/#academy`, { waitUntil: 'networkidle' })
      await page.waitForSelector('[data-testid="learning-academy-view"]')
      await page.click('[data-testid="academy-seed-tpl-ai-agent"]')
      await page.waitForSelector('[data-testid="academy-review-deck"]', { timeout: 8_000 })
      await page.fill('[data-testid="academy-feynman-input"]', '上下文过大导致首字变慢和规则稀释')
      await page.click('[data-testid="academy-feynman-coach-btn"]')
      await page.waitForSelector('[data-testid="academy-coach-prompt-text"]', { timeout: 5_000 })
      expect(await page.textContent('[data-testid="academy-coach-prompt-text"]')).toContain('苏格拉底')
      await closeDrawerWithEscape(page)
      await page.click('[data-testid="academy-reveal-answer-btn"]')
      await page.waitForSelector('[data-testid="academy-answer-box"]')
      await Promise.all([
        page.waitForResponse(
          res => res.url().includes('/api/app/action') && res.request().method() === 'POST' && (res.request().postData() ?? '').includes('"academy_review_card"'),
          { timeout: 10_000 },
        ),
        page.click('[data-testid="academy-rate-3"]'),
      ])
      await page.locator('[data-testid="academy-answer-box"]').waitFor({ state: 'detached', timeout: 10_000 })
      await waitForNoOverflow(page, 'academy-1440')

      for (const routeHash of ['#home', '#skills', '#agents', '#sessions', '#documents', '#providers', '#standards', '#workspace', '#memory', '#prompts', '#learning', '#integrations', '#topology', '#vault', '#academy']) {
        await page.goto(`${baseUrl}/${routeHash}`, { waitUntil: 'networkidle' })
        const audit = await page.evaluate(() => {
          const cards = Array.from(document.querySelectorAll('main.content .item-card, main.content .launch-card, main.content .row-card, main.content .provider-card, main.content .channel-card, main.content .ld-item-card'))
          const maxPills = cards.reduce((mx, el) => Math.max(mx, el.querySelectorAll('.pill').length), 0)
          const mainText = (document.querySelector('main.content') as HTMLElement | null)?.innerText ?? ''
          const emojis = mainText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B50}\u{2728}\u{26A0}\u{2705}\u{274C}]/gu) ?? []
          return { maxPills, emojiCount: emojis.length }
        })
        expect(audit.maxPills, `max pills per card/row on ${routeHash}`).toBeLessThanOrEqual(3)
        expect(audit.emojiCount, `zero emojis on ${routeHash}`).toBe(0)
      }

      // 8. Slim API payload & ETag 304 check
      const slimRes = await fetch(`${baseUrl}/api/app/state?slim=1`)
      const etag = slimRes.headers.get('etag')
      expect(etag).toBeTruthy()
      const notModRes = await fetch(`${baseUrl}/api/app/state?slim=1`, { headers: { 'If-None-Match': etag! } })
      expect(notModRes.status).toBe(304)

      // 9. Dark + Light dual-theme x Tablet (768px) & Mobile (390px) native responsive gate
      for (const theme of ['dark', 'light'] as const) {
        await page.click(`[data-testid="theme-btn-${theme}"]`)
        for (const width of [768, 390]) {
          await page.setViewportSize({ width, height: 844 })
          for (const hash of ['#home', '#skills', '#prompts', '#sync', '#pipeline', '#wechat', '#image', '#documents', '#providers', '#integrations', '#vault', '#academy']) {
            await page.goto(`${baseUrl}/${hash}`, { waitUntil: 'networkidle' })
            await waitForNoOverflow(page, `${hash}-${width}-${theme}`)
            if (width === 390) {
              const tinyActionBtns = await page.evaluate(() =>
                Array.from(document.querySelectorAll('main.content button:not([role="switch"]):not(.switch)')).filter(b => {
                  const rc = b.getBoundingClientRect()
                  return rc.width > 0 && rc.height > 0 && rc.height < 32
                }).length,
              )
              expect(tinyActionBtns, `zero <32px action buttons on ${hash} at 390px`).toBe(0)
            }
          }
          // Mobile shell geometry gate: single-row <= 60px topbar, hidden desktop sidebar, full-width main, bottom nav + slide-out drawer!
          const mobileGeom = await page.evaluate(() => {
            const topbar = document.querySelector('header.topbar') as HTMLElement | null
            const sidebar = document.querySelector('aside.sidebar') as HTMLElement | null
            const main = document.querySelector('main.content') as HTMLElement | null
            const bottomNav = document.querySelector('[data-testid="mobile-bottom-nav"]') as HTMLElement | null
            return {
              topbarH: topbar ? Math.round(topbar.getBoundingClientRect().height) : 0,
              sidebarW: sidebar ? Math.round(sidebar.getBoundingClientRect().width) : 0,
              mainW: main ? Math.round(main.getBoundingClientRect().width) : 0,
              bottomNavVisible: Boolean(bottomNav && bottomNav.getBoundingClientRect().height >= 44),
            }
          })
          expect(mobileGeom.topbarH, `mobile topbar height at ${width}px`).toBeLessThanOrEqual(60)
          expect(mobileGeom.sidebarW, `desktop sidebar hidden at ${width}px`).toBe(0)
          expect(mobileGeom.mainW, `full-width main at ${width}px`).toBeGreaterThanOrEqual(width - 2)
          expect(mobileGeom.bottomNavVisible, `bottom nav visible at ${width}px`).toBe(true)
        }
      }

      // 10. Interactive Mobile Drawer & Bottom Tab Navigation Check (390x844)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto(`${baseUrl}/#home`, { waitUntil: 'networkidle' })
      await page.click('[data-testid="mobile-menu-btn"]')
      await page.waitForSelector('[data-testid="mobile-nav-drawer"]', { timeout: 5_000 })
      await page.click('[data-testid="mobile-nav-providers"]')
      await page.waitForSelector('[data-testid="settings-providers-panel"]', { timeout: 8_000 })
      await page.locator('[data-testid="mobile-nav-drawer"]').waitFor({ state: 'detached', timeout: 5_000 })
      expect(await page.locator('[data-testid="mobile-nav-drawer"]').count()).toBe(0)
      await page.click('[data-testid="mobile-tab-skills"]')
      await page.waitForSelector('[data-testid="skills-hub-view"]', { timeout: 8_000 })
      await page.click('[data-testid="mobile-tab-docs"]')
      await page.waitForSelector('[data-testid="partitioned-doc-tree"]', { timeout: 8_000 })

      expect(consoleErrors, `console errors: ${consoleErrors.join(' | ')}`).toEqual([])
      expect(pageErrors, `page errors: ${pageErrors.join(' | ')}`).toEqual([])
    } finally {
      await page.close()
    }
  }, 120_000)

  it('uses 150ms adaptive instant launch by default and plays skippable replay splash via ?boot=1', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', err => pageErrors.push(err.message))

    try {
      // 1. Default route without ?boot=1: instant launch without a 5s artificial wait
      const bootTimeout = process.env.CI ? 30_000 : 15_000
      const skipTimeout = process.env.CI ? 10_000 : 5_000
      await page.goto(`${baseUrl}/#home`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await page.locator('[data-testid="topbar-sync-pill"]').waitFor({ state: 'visible', timeout: bootTimeout })
      await page.locator('[data-testid="boot-splash"]').waitFor({ state: 'detached', timeout: skipTimeout })

      // 2. Explicit replay via ?boot=1 shows adaptive-threshold metadata, plays crisp replay, and auto-detaches
      await page.goto(`${baseUrl}/?boot=1#home`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      const splash = page.locator('[data-testid="boot-splash"]')
      await splash.waitFor({ state: 'visible', timeout: bootTimeout })
      const splashMeta = await splash.evaluate(el => ({
        mode: el.getAttribute('data-mode'),
        thresholdMs: Number(el.getAttribute('data-threshold-ms')),
        durationMs: Number(el.getAttribute('data-duration-ms')),
      }))
      expect(splashMeta.mode).toBe('replay')
      expect(splashMeta.thresholdMs).toBe(150)
      expect(splashMeta.durationMs).toBe(1800)
      await waitForNoOverflow(page, 'boot-splash-light-1440')

      await page.locator('[data-testid="topbar-sync-pill"]').waitFor({ state: 'attached', timeout: 25_000 })
      await splash.waitFor({ state: 'detached', timeout: bootTimeout })
      await page.waitForSelector('[data-testid="topbar-sync-pill"]', { timeout: bootTimeout })

      // 3. Switch to dark mode -> navigate with extended ?bootDuration=20000 so slow CI runners cannot auto-exit before Skip click
      await page.click('[data-testid="theme-btn-dark"]')
      await page.goto(`${baseUrl}/?boot=1&bootDuration=20000#home`, { waitUntil: 'domcontentloaded', timeout: 30_000 })
      await splash.waitFor({ state: 'visible', timeout: bootTimeout })
      const darkState = await splash.evaluate(el => ({
        durationMs: Number(el.getAttribute('data-duration-ms')),
        darkBg: getComputedStyle(document.documentElement).getPropertyValue('--surface-0').trim(),
      }))
      expect(darkState.durationMs).toBe(20_000)
      expect(darkState.darkBg).toBe('#121316')
      await page.click('[data-testid="boot-skip-btn"]')
      await splash.waitFor({ state: 'detached', timeout: skipTimeout })
      await page.locator('[data-testid="topbar-sync-pill"]').waitFor({ state: 'visible', timeout: bootTimeout })

      // 4. Reload with ?boot=1&bootDuration=20000 -> verify Escape key skips immediately
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 })
      await splash.waitFor({ state: 'visible', timeout: bootTimeout })
      await page.keyboard.press('Escape')
      await splash.waitFor({ state: 'detached', timeout: skipTimeout })
      await page.locator('[data-testid="topbar-sync-pill"]').waitFor({ state: 'visible', timeout: bootTimeout })

      expect(consoleErrors).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 90_000)
})
