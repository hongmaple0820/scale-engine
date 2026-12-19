import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { InstinctStore } from '../../src/cortex/InstinctStore.js'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import { createLearningStore } from '../../src/evolution/SessionLearnings.js'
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

async function assertNoHorizontalOverflow(page: import('playwright').Page, label: string): Promise<void> {
  const res = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }))
  expect(res.scrollW, `horizontal overflow on ${label}`).toBeLessThanOrEqual(res.clientW + 2)
}

describe.skipIf(!chromiumReady || !bundleHtmlReady)('Learning Distillation Visual Panel Real E2E', () => {
  let root = ''
  let homeDir = ''
  let projectDir = ''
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
    root = mkdtempSync(join(tmpdir(), 'scale-ld-e2e-'))
    homeDir = join(root, 'home')
    projectDir = join(root, 'project')
    const scaleDir = join(projectDir, '.scale')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(join(projectDir, '.git'), { recursive: true })
    mkdirSync(join(scaleDir, 'skills', 'api-auth-one'), { recursive: true })
    mkdirSync(join(scaleDir, 'skills', 'api-auth-two'), { recursive: true })

    writeFileSync(join(projectDir, 'README.md'), '# Learning Distillation E2E\n', 'utf-8')
    writeFileSync(join(scaleDir, 'skills', 'api-auth-one', 'SKILL.md'), [
      '---',
      'name: api-auth-one',
      'description: Enforce HTTP API bearer token authentication and role permissions',
      'metadata:',
      '  version: "0.1.0"',
      '---',
      '',
      '## Checklist',
      '- Verify bearer token signature before handler execution',
    ].join('\n'), 'utf-8')
    writeFileSync(join(scaleDir, 'skills', 'api-auth-two', 'SKILL.md'), [
      '---',
      'name: api-auth-two',
      'description: Enforce HTTP API bearer token authentication and role permissions',
      'metadata:',
      '  version: "0.1.0"',
      '---',
      '',
      '## Checklist',
      '- Verify bearer token signature before handler execution',
    ].join('\n'), 'utf-8')

    const instStore = new InstinctStore(join(scaleDir, 'instincts'))
    instStore.save({
      id: 'inst-e2e-1',
      trigger: 'vitest snapshot drift',
      confidence: 0.9,
      domain: 'testing',
      source: 'e2e',
      scope: 'project',
      action: 'Run vitest and verify explicit assertions instead of brittle snapshots.',
      evidence: ['Repeated snapshot mismatch during CI'],
      observations: 3,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      appliedCount: 0,
      hitRate: 0,
    })

    const learningStore = createLearningStore({ storePath: join(scaleDir, 'learnings') })
    for (let i = 0; i < 2; i += 1) {
      learningStore.append({
        id: `lr-${i}`,
        ts: new Date().toISOString(),
        projectSlug: 'e2e',
        category: 'failure',
        title: 'Docker build cache miss',
        detail: 'Pin image digest to reuse cache layers.',
        evidenceIds: [],
        tags: ['docker', 'build'],
      })
    }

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
    server = new DashboardServer({ projectDir, scaleDir, port, host: '127.0.0.1' })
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

  it('completes switches, skills preview/drawer, prompt capture/apply, cross-view links, dark theme & mobile overflow check', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', err => pageErrors.push(err.message))

    try {
      await page.goto(`${baseUrl}/#learning`, { waitUntil: 'networkidle', timeout: 30_000 })
      await page.waitForSelector('[data-testid="learning-hero-banner"]', { timeout: 15_000 })
      expect(await page.textContent('[data-testid="learning-token-mode-pill"]')).toContain('严格零 Token 本地')
      await assertNoHorizontalOverflow(page, 'learning-switches-1440')

      // Enable both distillation switches & save (zero LLM switches enabled)
      await page.click('[data-testid="switch-skill-distill-enabled"]')
      await page.click('[data-testid="switch-prompt-distill-enabled"]')
      await page.click('[data-testid="learning-save-feature-btn"]')
      await page.waitForFunction(() => document.body.innerText.includes('Skills 沉淀已开'))

      // Skills workbench: preview -> open drawer -> close
      await page.click('[data-testid="learning-tab-skills"]')
      await page.waitForSelector('[data-testid="learning-preview-skills-btn"]')
      await page.click('[data-testid="learning-preview-skills-btn"]')
      await page.waitForSelector('[data-testid="learning-skill-category-bars"]')
      await page.click('[data-testid="learning-skill-sub-merge"]')
      const mergeText = await page.textContent('[data-testid="learning-skill-workbench-card"]')
      expect(mergeText).toContain('api-auth-one')
      await page.click('[data-testid="learning-skill-sub-gen"]')
      const previewBtn = page.locator('[data-testid^="preview-gen-"]').first()
      await previewBtn.click()
      await page.waitForSelector('[data-testid="learning-drawer-preview"]')
      await page.click('.drawer-head button')

      // Prompt workbench: capture 2 similar high-quality prompts -> preview -> apply
      await page.click('[data-testid="learning-tab-prompts"]')
      await page.waitForSelector('[data-testid="learning-capture-text"]')
      const sample = '请审查后端接口鉴权与权限边界，输出风险等级、文件行号证据与根因修复方案并运行回归测试验证。'
      await page.fill('[data-testid="learning-capture-title"]', '接口鉴权审查')
      await page.fill('[data-testid="learning-capture-text"]', sample)
      await page.click('[data-testid="learning-capture-submit-btn"]')
      await page.waitForFunction(() => (document.querySelector('[data-testid="learning-captured-count"]')?.textContent ?? '0').trim() === '1')
      await page.fill('[data-testid="learning-capture-title"]', '接口鉴权审查')
      await page.fill('[data-testid="learning-capture-text"]', sample)
      await page.click('[data-testid="learning-capture-submit-btn"]')
      await page.waitForFunction(() => (document.querySelector('[data-testid="learning-captured-count"]')?.textContent ?? '0').trim() === '2')
      await page.click('[data-testid="learning-preview-prompts-btn"]')
      await page.waitForSelector('[data-testid="learning-apply-prompts-btn"]')
      await page.click('[data-testid="learning-apply-prompts-btn"]')
      await page.waitForSelector('[data-testid="learning-prompt-apply-receipt"]')

      // Cross-view links: Skills Hub -> Learning Skills, Prompt Library -> Learning Prompts
      await page.goto(`${baseUrl}/#skills`, { waitUntil: 'networkidle' })
      await page.click('[data-testid="skills-open-learning-btn"]')
      await page.waitForSelector('[data-testid="learning-skill-workbench-card"]')
      await page.goto(`${baseUrl}/#prompts`, { waitUntil: 'networkidle' })
      await page.click('[data-testid="prompts-open-learning-btn"]')
      await page.waitForSelector('[data-testid="learning-prompt-workbench-card"]')

      // Dark theme + 390px mobile overflow check
      await page.click('[data-testid="theme-btn-dark"]')
      await page.setViewportSize({ width: 390, height: 844 })
      await assertNoHorizontalOverflow(page, 'learning-prompts-dark-390')
      await page.click('[data-testid="learning-tab-switches"]')
      await assertNoHorizontalOverflow(page, 'learning-switches-dark-390')

      expect(consoleErrors).toEqual([])
      expect(pageErrors).toEqual([])
    } finally {
      await page.close()
    }
  }, 60_000)
})
