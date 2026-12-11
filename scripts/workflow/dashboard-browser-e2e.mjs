#!/usr/bin/env node
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { chromium } from 'playwright'
import { DashboardServer } from '../../dist/dashboard/DashboardServer.js'

function resolveBrowserExecutable() {
  const fromEnv = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
  if (fromEnv && existsSync(fromEnv)) return { path: fromEnv, source: 'env' }

  try {
    const bundled = chromium.executablePath()
    if (bundled && existsSync(bundled)) return { path: bundled, source: 'playwright-bundled' }
  } catch {
    // Fallback to system browser detection below
  }

  const systemCandidates = [
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Chromium', 'Application', 'chrome.exe') : '',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/microsoft-edge',
  ].filter(Boolean)

  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) {
      return { path: candidate, source: candidate.toLowerCase().includes('msedge') ? 'system-edge' : 'system-chrome' }
    }
  }

  throw new Error(
    'No Chromium-based browser executable found. Set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH or install Chrome/Edge/Playwright.',
  )
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close((err) => {
        if (err) reject(err)
        else resolvePort(port)
      })
    })
  })
}

async function waitForServer(url, authToken, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs
  const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`, { headers })
      if (res.ok) return
    } catch {
      // Retry until ready
    }
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`Dashboard server did not become healthy within ${timeoutMs}ms at ${url}`)
}

function seedE2eProject(rootDir) {
  const projectDir = join(rootDir, 'project')
  const scaleDir = join(projectDir, '.scale')
  mkdirSync(scaleDir, { recursive: true })
  writeFileSync(join(projectDir, 'AGENTS.md'), '# E2E Test Project\n\n- Keep CI green.\n', 'utf-8')
  writeFileSync(join(scaleDir, 'workspace.json'), JSON.stringify({ name: 'e2e-project', version: 1 }, null, 2), 'utf-8')
  writeFileSync(join(scaleDir, 'policy.yaml'), 'version: 1\nrules: []\n', 'utf-8')

  try {
    execFileSync('git', ['init'], { cwd: projectDir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'e2e@example.com'], { cwd: projectDir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'E2E Bot'], { cwd: projectDir, stdio: 'ignore' })
    execFileSync('git', ['add', 'AGENTS.md'], { cwd: projectDir, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'chore: init e2e fixture'], { cwd: projectDir, stdio: 'ignore' })
  } catch {
    // Git init is best-effort; Dashboard handles non-git dirs gracefully too
  }

  return { projectDir, scaleDir }
}

async function run() {
  const distIndex = resolve('dist/dashboard/spa/index.html')
  if (!existsSync(distIndex)) {
    throw new Error(`Dashboard SPA not built at ${distIndex}. Run "npm run build" first.`)
  }

  const browserInfo = resolveBrowserExecutable()
  const tempRoot = mkdtempSync(join(tmpdir(), 'scale-dashboard-e2e-'))
  const { projectDir, scaleDir } = seedE2eProject(tempRoot)

  const portOpen = await getFreePort()
  const serverOpen = new DashboardServer({
    host: '127.0.0.1',
    port: portOpen,
    projectDir,
    scaleDir,
  })

  const portAuth = await getFreePort()
  const authToken = 'e2e-dashboard-secret-token-2026-verified'
  const serverAuth = new DashboardServer({
    host: '127.0.0.1',
    port: portAuth,
    projectDir,
    scaleDir,
    authToken,
  })

  let browser
  const results = []
  const tStart = performance.now()

  try {
    await serverOpen.start()
    const baseUrl = `http://127.0.0.1:${portOpen}`
    await waitForServer(baseUrl)

    browser = await chromium.launch({
      executablePath: browserInfo.path,
      headless: true,
      args: ['--no-sandbox', '--disable-gpu'],
    })

    // ------------------------------------------------------------------
    // Suite 1: Full Workspace & Interactive pstack Flow (Unauthenticated)
    // ------------------------------------------------------------------
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    const page = await context.newPage()

    const pageErrors = []
    const consoleErrors = []
    const serverErrors = []
    const requestedAssets = []

    page.on('pageerror', err => pageErrors.push(err.message))
    page.on('console', msg => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('response', res => {
      if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`)
      if (res.url().includes('/assets/')) requestedAssets.push(res.url())
    })

    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await page.getByText('指挥台 · /bro 30 秒拍板摘要').waitFor({ state: 'visible', timeout: 10000 })
    assert.equal(await page.getByText('SCALE Engine').isVisible(), true)
    assert.equal(await page.getByText('6 Workspaces').isVisible(), true)
    assert.equal(await page.getByText('当前分支').isVisible(), true)
    assert.equal(await page.getByText('常驻规则 Tokens').isVisible(), true)
    assert.equal(
      requestedAssets.some(u => u.includes('echarts')),
      false,
      'ECharts chunk must remain lazy and NOT load on Command Deck initial render',
    )
    results.push({ step: 'command-deck-initial-render', passed: true })

    // Theme toggle: dark -> light -> dark
    const initialTheme = await page.evaluate(() => document.documentElement.dataset.theme)
    assert.equal(initialTheme, 'dark')
    await page.getByRole('button', { name: '浅色主题' }).click()
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'light')
    const lightStored = await page.evaluate(() => localStorage.getItem('scale-dashboard-theme'))
    assert.equal(lightStored, 'light')
    await page.getByRole('button', { name: '深色主题' }).click()
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
    results.push({ step: 'theme-dark-light-toggle', passed: true })

    // Command Palette (Cmd/Ctrl + K) -> navigate to Prompt Studio
    await page.getByRole('button', { name: 'Cmd/Ctrl + K' }).click()
    await page.getByText('快速跳转 (Cmd/Ctrl + K)').waitFor({ state: 'visible' })
    await page.getByPlaceholder('输入工作区名称...').fill('Prompt')
    await page.locator('.n-modal').getByRole('button', { name: 'Prompt Studio' }).click()
    await page.getByText('Step 1 · 目标输入与模糊度检测 (Align)').waitFor({ state: 'visible', timeout: 10000 })
    results.push({ step: 'command-palette-navigation', passed: true })

    // Prompt Studio interactive pstack flow: Catalog -> Render -> Align -> Reframe & Sharpen
    await page.getByText(/PromptCatalog \(\d+\)/).waitFor({ state: 'visible' })
    await page.locator('.studio-grid button.decision-card').first().click()
    await page.getByText('模板预览（已自动注入项目事实）').waitFor({ state: 'visible', timeout: 10000 })

    await page.getByPlaceholder(/输入原始想法/).fill('把数据库检索变快并支持中文双字分词')
    await page.getByRole('button', { name: '1. 对齐目标 (Align)' }).click()
    await page.getByText('3 句目标复述 & 单问采访').waitFor({ state: 'visible', timeout: 10000 })

    const firstOptionBtn = page.locator('.decision-card button').first()
    if (await firstOptionBtn.count() > 0 && await firstOptionBtn.isVisible()) {
      await firstOptionBtn.click()
    }

    await page.getByRole('button', { name: '2. 术语升维 + 纵深打磨' }).click()
    await page.getByText('Step 3 · /reframe 专业术语锚点 & /sharpen 纵深聚焦').waitFor({ state: 'visible', timeout: 10000 })
    results.push({ step: 'prompt-studio-pstack-loop', passed: true })

    // Lazy workspace tabs: Agents -> Verify -> Cortex (ECharts lazy load) -> System
    await page.locator('.n-menu-item-content', { hasText: 'Agent & Orchestrator' }).click()
    await page.getByText('Agent 实时流式执行台').waitFor({ state: 'visible', timeout: 10000 })

    await page.locator('.n-menu-item-content', { hasText: '实证与 Ship' }).click()
    await page.getByText('实证与门禁实验室 (Verification & Ship)').waitFor({ state: 'visible', timeout: 10000 })

    await page.locator('.n-menu-item-content', { hasText: 'Cortex & 图谱' }).click()
    await page.getByText('Cortex 本能管理 & Shield 自动晋升').waitFor({ state: 'visible', timeout: 10000 })

    await page.locator('.n-menu-item-content', { hasText: '系统 / 规范 / Media' }).click()
    await page.getByText('全局规范与门禁').waitFor({ state: 'visible', timeout: 10000 })
    await page.getByText('常驻规则 Token 审计').click()
    await page.getByText('常驻规则 Token 审计').waitFor({ state: 'visible' })
    results.push({ step: 'all-6-lazy-workspaces-mount', passed: true })

    assert.deepEqual(pageErrors, [], `Unexpected pageerror(s): ${pageErrors.join(' | ')}`)
    assert.deepEqual(consoleErrors, [], `Unexpected console.error(s): ${consoleErrors.join(' | ')}`)
    assert.deepEqual(serverErrors, [], `Unexpected 5xx response(s): ${serverErrors.join(' | ')}`)
    await context.close()

    // ------------------------------------------------------------------
    // Suite 2: Auth Non-Deadlock & Login Modal E2E
    // ------------------------------------------------------------------
    serverOpen.stop()
    await serverAuth.start()
    const authUrl = `http://127.0.0.1:${portAuth}`
    await waitForServer(authUrl, authToken)

    const authCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const authPage = await authCtx.newPage()
    const authPageErrors = []
    const authServerErrors = []
    authPage.on('pageerror', err => authPageErrors.push(err.message))
    authPage.on('response', res => {
      if (res.status() >= 500) authServerErrors.push(`${res.status()} ${res.url()}`)
    })

    const indexRes = await authPage.goto(authUrl, { waitUntil: 'networkidle' })
    assert.equal(indexRes?.status(), 200, 'Authenticated Dashboard GET / must return 200 (non-deadlock)')
    await authPage.getByText('Dashboard 访问鉴权').waitFor({ state: 'visible', timeout: 10000 })

    // Invalid token stays locked and renders error alert
    await authPage.getByPlaceholder('输入 SCALE_DASHBOARD_TOKEN').fill('wrong-token')
    await authPage.getByRole('button', { name: '验证并解锁' }).click()
    await authPage.locator('.n-modal .n-alert').waitFor({ state: 'visible', timeout: 10000 })
    assert.equal(await authPage.getByText('Dashboard 访问鉴权').isVisible(), true)

    // Valid token unlocks modal and allows API refresh
    await authPage.getByPlaceholder('输入 SCALE_DASHBOARD_TOKEN').fill(authToken)
    await authPage.getByRole('button', { name: '验证并解锁' }).click()
    await authPage.getByText('Dashboard 访问鉴权').waitFor({ state: 'hidden', timeout: 10000 })
    await authPage.getByRole('button', { name: '刷新摘要' }).click()
    await authPage.waitForLoadState('networkidle')

    assert.deepEqual(authPageErrors, [], `Unexpected auth pageerror(s): ${authPageErrors.join(' | ')}`)
    assert.deepEqual(authServerErrors, [], `Unexpected auth 5xx response(s): ${authServerErrors.join(' | ')}`)
    results.push({ step: 'auth-non-deadlock-login-flow', passed: true })
    await authCtx.close()

    console.log(JSON.stringify({
      ok: true,
      suite: 'dashboard-browser-e2e',
      browser: browserInfo,
      durationMs: Math.round(performance.now() - tStart),
      checks: results,
    }, null, 2))
  } finally {
    await browser?.close().catch(() => {})
    serverOpen.stop()
    serverAuth.stop()
    try {
      rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      // ignore cleanup locks on Windows temp dirs
    }
  }
}

run().catch(err => {
  console.error(err)
  process.exit(1)
})
