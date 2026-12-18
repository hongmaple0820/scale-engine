import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'

const nodeRequire = createRequire(import.meta.url)
let playwrightPkg: {
  chromium?: {
    executablePath?: () => string
    launch: (opts: { headless: boolean; executablePath?: string; args?: string[]; timeout?: number }) => Promise<{
      newPage: (opts?: { viewport?: { width: number; height: number } }) => Promise<import('playwright').Page>
      close: () => Promise<void>
    }>
  }
} | null = null
let chromiumExecutablePath: string | undefined
let chromiumReady = false

function resolveStudioChromiumExecutable(chromium?: { executablePath?: () => string }): { ready: boolean; executablePath?: string } {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim()
  if (envPath && existsSync(envPath)) return { ready: true, executablePath: envPath }

  try {
    const bundled = chromium?.executablePath?.()
    if (bundled && existsSync(bundled)) return { ready: true }
  } catch {
    // ignore missing playwright executable
  }

  const candidates = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        join(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe'),
      ]
    : process.platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/usr/bin/microsoft-edge',
        ]

  const found = candidates.find(candidate => Boolean(candidate) && existsSync(candidate))
  return found ? { ready: true, executablePath: found } : { ready: false }
}

const HEADLESS_LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-gpu',
  '--disable-dev-shm-usage',
  '--no-first-run',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-sync',
  '--metrics-recording-only',
]

function buildLaunchArgs(executablePath?: string): string[] {
  return executablePath ? ['--headless=new', ...HEADLESS_LAUNCH_ARGS] : [...HEADLESS_LAUNCH_ARGS]
}

async function closeBrowserBounded(
  browser: { close: () => Promise<void> } | undefined,
  timeoutMs = 5_000,
): Promise<void> {
  if (!browser) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      browser.close().catch(() => undefined),
      new Promise<void>((resolveTimeout) => {
        timer = setTimeout(resolveTimeout, timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

try {
  playwrightPkg = nodeRequire('playwright') as typeof playwrightPkg
  const resolved = resolveStudioChromiumExecutable(playwrightPkg?.chromium)
  chromiumReady = resolved.ready
  chromiumExecutablePath = resolved.executablePath
} catch {
  chromiumReady = false
}

const repoRoot = resolve(import.meta.dirname, '..', '..')
const bundleHtmlReady = existsSync(join(repoRoot, 'dist', 'plugin-bundle', 'dashboard-app.html'))
const mcpBundleReady = existsSync(join(repoRoot, 'dist', 'plugin-bundle', 'scale-mcp.mjs'))

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function getFreePort(): Promise<number> {
  return new Promise((resPromise, rejPromise) => {
    const srv = createNetServer()
    srv.once('error', rejPromise)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(err => (err ? rejPromise(err) : resPromise(port)))
    })
  })
}

function createFixtureWorkspace(prefix: string): { root: string; homeDir: string; projectDir: string } {
  const root = mkdtempSync(join(tmpdir(), prefix))
  const homeDir = join(root, 'home')
  const projectDir = join(root, 'project')
  mkdirSync(homeDir, { recursive: true })
  mkdirSync(join(projectDir, '.git'), { recursive: true })
  mkdirSync(join(projectDir, '.scale'), { recursive: true })
  mkdirSync(join(projectDir, 'docs'), { recursive: true })
  mkdirSync(join(projectDir, 'assets'), { recursive: true })
  writeFileSync(join(projectDir, 'README.md'), '# E2E Project\n\n![Logo](./assets/logo.png)\n\n| ColA | ColB |\n|---|---|\n| 1 | 2 |\n', 'utf-8')
  writeFileSync(join(projectDir, 'docs', 'spec.md'), '# Spec\n\n## Overview\nLive E2E spec.\n', 'utf-8')
  writeFileSync(join(projectDir, 'docs', 'metrics.csv'), 'name,score\nalpha,98\nbeta,87\n', 'utf-8')
  writeFileSync(join(projectDir, 'assets', 'logo.png'), PNG_1X1)
  writeFileSync(join(projectDir, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><circle cx="24" cy="24" r="20" fill="#14b8a6"/></svg>', 'utf-8')
  return { root, homeDir, projectDir }
}

async function assertCleanLayout(page: import('playwright').Page): Promise<void> {
  await page.waitForFunction(
    () => [...document.querySelectorAll('img')].every(img => img.complete),
    undefined,
    { timeout: 5000 },
  ).catch(() => {})
  const audit = await page.evaluate(() => {
    const brokenImgs = [...document.querySelectorAll('img')]
      .filter(img => !img.complete || img.naturalWidth === 0)
      .map(img => img.getAttribute('src') ?? '')
    const overflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth + 2
    const emptyText = document.body.innerText.trim().length < 20
    return { brokenImgs, overflowX, emptyText }
  })
  expect(audit.brokenImgs).toEqual([])
  expect(audit.overflowX).toBe(false)
  expect(audit.emptyText).toBe(false)
}

function isStudioActionResponse(res: import('playwright').Response, action: string): boolean {
  if (!res.url().includes('/api/app/action') || res.request().method() !== 'POST' || !res.ok()) {
    return false
  }
  try {
    const body = res.request().postDataJSON() as { action?: unknown } | null
    return body?.action === action
  } catch {
    return false
  }
}

async function waitForStudioActions(
  page: import('playwright').Page,
  actions: string[],
  trigger: () => Promise<void>,
): Promise<void> {
  await Promise.all([
    ...actions.map(action => page.waitForResponse(res => isStudioActionResponse(res, action), { timeout: 45_000 })),
    trigger(),
  ])
}

async function waitForStudioAction(
  page: import('playwright').Page,
  action: string,
  trigger: () => Promise<void>,
): Promise<void> {
  await waitForStudioActions(page, [action], trigger)
}

interface McpRpcResponse {
  id?: number
  result?: Record<string, unknown>
  error?: { code?: number; message?: string }
}

function startMcpProcess(projectDir: string, homeDir: string) {
  const proc = spawn(process.execPath, [join(repoRoot, 'dist', 'plugin-bundle', 'scale-mcp.mjs')], {
    cwd: projectDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: homeDir, USERPROFILE: homeDir, SCALE_PROJECT_DIR: projectDir },
  })
  let buf = Buffer.alloc(0)
  let seq = 1
  const pending = new Map<number, (msg: McpRpcResponse) => void>()

  proc.stdout.on('data', chunk => {
    buf = Buffer.concat([buf, chunk as Buffer])
    let idx: number
    while ((idx = buf.indexOf(0x0a)) >= 0) {
      const line = buf.subarray(0, idx).toString('utf8').trim()
      buf = buf.subarray(idx + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line) as McpRpcResponse
        if (msg.id !== undefined && pending.has(msg.id)) {
          const cb = pending.get(msg.id)!
          pending.delete(msg.id)
          cb(msg)
        }
      } catch {
        // ignore non-JSON stdout lines
      }
    }
  })

  const rpc = (method: string, params: Record<string, unknown> = {}): Promise<McpRpcResponse> => new Promise((resPromise, rejPromise) => {
    const id = seq++
    const timer = setTimeout(() => {
      pending.delete(id)
      rejPromise(new Error(`MCP RPC timeout: ${method}`))
    }, 30000)
    pending.set(id, msg => {
      clearTimeout(timer)
      resPromise(msg)
    })
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n')
  })

  const close = async (): Promise<void> => {
    await new Promise<void>(resPromise => {
      if (proc.exitCode !== null || proc.killed) {
        resPromise()
        return
      }
      proc.once('exit', () => resPromise())
      proc.kill()
      setTimeout(resPromise, 800)
    })
  }

  return { proc, rpc, close }
}

describe.runIf(chromiumReady && bundleHtmlReady && mcpBundleReady)('SCALE Studio Zero-Mock Full-Stack E2E', () => {
  let browser: Awaited<ReturnType<NonNullable<NonNullable<typeof playwrightPkg>['chromium']>['launch']>>
  const cleanupRoots: string[] = []

  beforeAll(async () => {
    browser = await playwrightPkg!.chromium!.launch({
      headless: true,
      args: buildLaunchArgs(chromiumExecutablePath),
      timeout: 30_000,
      ...(chromiumExecutablePath ? { executablePath: chromiumExecutablePath } : {}),
    })
  }, 30000)

  afterAll(async () => {
    await closeBrowserBounded(browser, 5_000)
    for (const root of cleanupRoots) {
      try {
        rmSync(root, { recursive: true, force: true })
      } catch {
        // best-effort temp cleanup on Windows
      }
    }
  }, 30000)

  it('exercises all 4 domains, persistence, popover dismissal, IM onboarding, and error-free navigation on real DashboardServer', async () => {
    const fixture = createFixtureWorkspace('scale-http-e2e-')
    cleanupRoots.push(fixture.root)
    const closedPort = await getFreePort()
    const server = new DashboardServer({
      projectDir: fixture.projectDir,
      homeDir: fixture.homeDir,
      scaleDir: join(fixture.projectDir, '.scale'),
      port: 0,
    })
    await server.start()
    const baseUrl = `http://127.0.0.1:${server.getPort()}`
    const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
    const httpErrors: Array<{ url: string; status: number }> = []
    const pageErrors: string[] = []
    const consoleErrors: string[] = []

    page.on('pageerror', e => pageErrors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
    page.on('response', res => {
      if (res.status() >= 400 && !res.url().includes('favicon')) {
        httpErrors.push({ url: res.url(), status: res.status() })
      }
    })

    try {
      // 1. Home diagnose & Alt+1..4 global domain shortcuts
      await page.goto(`${baseUrl}/#home`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('home-score-hero').waitFor({ state: 'visible', timeout: 45_000 })
      await page.getByRole('button', { name: '重新体检' }).click()
      await page.getByTestId('home-domain-shortcuts').waitFor({ state: 'visible' })
      await assertCleanLayout(page)

      await page.keyboard.press('Alt+2')
      await page.getByTestId('partitioned-doc-tree').waitFor({ state: 'visible' })
      await page.keyboard.press('Alt+3')
      await page.getByTestId('content-readiness-bar').waitFor({ state: 'visible' })
      await page.keyboard.press('Alt+4')
      await page.getByTestId('settings-providers-panel').waitFor({ state: 'visible' })
      await page.keyboard.press('Alt+1')
      await page.getByTestId('home-score-hero').waitFor({ state: 'visible' })

      // 2. WorkspaceSwitcher popover closes on outside click, Escape, and hashchange
      await page.getByTestId('workspace-switcher-btn').click()
      await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'visible' })
      await page.mouse.click(20, 400)
      await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'hidden' })

      await page.getByTestId('workspace-switcher-btn').click()
      await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'visible' })
      await page.keyboard.press('Escape')
      await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'hidden' })

      await page.getByTestId('workspace-switcher-btn').click()
      await page.getByTestId('open-session-picker-btn').click()
      await page.getByTestId('session-picker-modal').waitFor({ state: 'visible' })
      await page.locator('[data-testid="session-picker-modal"] button').first().click()
      await page.getByTestId('session-picker-modal').waitFor({ state: 'hidden' })

      // 3. Explorer: Markdown+image, CSV, real document save on disk, gallery -> dispatch to canvas
      await page.goto(`${baseUrl}/#documents`, { waitUntil: 'networkidle' })
      await page.locator('[data-testid="doc-tree-node"][data-doc-path="README.md"]').click()
      await page.getByTestId('doc-preview-pane').waitFor({ state: 'visible' })
      await assertCleanLayout(page)

      await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/metrics.csv"]').click()
      await page.locator('table.md-table').waitFor({ state: 'visible' })

      await page.getByTestId('doc-create-btn').click()
      await page.getByTestId('doc-new-path-input').fill('docs/e2e-created.md')
      await page.getByTestId('doc-editor-textarea').fill('# Created By E2E\n\nPersisted.')
      await waitForStudioAction(page, 'save_document', () => page.getByTestId('doc-save-btn').click())
      await page.getByTestId('doc-new-path-input').waitFor({ state: 'hidden' })
      await vi.waitFor(() => {
        expect(existsSync(join(fixture.projectDir, 'docs', 'e2e-created.md'))).toBe(true)
      }, { timeout: 5000 })

      await page.getByTestId('explorer-view-toggle').getByText('媒体资产画廊').click()
      await page.getByTestId('asset-gallery-grid').waitFor({ state: 'visible' })
      await assertCleanLayout(page)
      await page.getByRole('button', { name: '入画布' }).first().click()
      await page.getByTestId('canvas-workspace-view').waitFor({ state: 'visible' })

      // 4. All remaining Explorer subtabs
      for (const hash of ['#memory', '#prompts', '#agentos', '#workflow', '#topology', '#monitoring']) {
        await page.goto(`${baseUrl}/${hash}`, { waitUntil: 'domcontentloaded' })
        await page.waitForFunction(expected => window.location.hash === expected, hash)
        await page.locator('main.content').waitFor({ state: 'visible' })
        await assertCleanLayout(page)
      }

      // 5. Creative Center: Canvas create/rename/save/delete on real disk
      await page.goto(`${baseUrl}/#canvas`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('canvas-title-input').waitFor({ state: 'visible' })
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="canvas-new-btn"]') as HTMLButtonElement | null
        return Boolean(btn && !btn.disabled)
      })
      await waitForStudioAction(page, 'save_canvas', () => page.getByTestId('canvas-new-btn').click())
      await page.getByTestId('canvas-delete-btn').waitFor({ state: 'visible' })
      await page.waitForFunction(() => {
        const input = document.querySelector('[data-testid="canvas-title-input"]') as HTMLInputElement | null
        return Boolean(input?.value.includes('新创作画布'))
      })
      await page.getByTestId('canvas-title-input').fill('真实E2E画布')
      await page.waitForFunction(() => {
        const btn = document.querySelector('[data-testid="canvas-rename-btn"]') as HTMLButtonElement | null
        return Boolean(btn && !btn.disabled)
      })
      await waitForStudioAction(page, 'rename_canvas', () => page.getByTestId('canvas-rename-btn').click())
      await page.waitForFunction(() => {
        const sel = document.querySelector('[data-testid="canvas-selector"]') as HTMLSelectElement | null
        return Boolean(sel?.selectedOptions[0]?.textContent?.includes('真实E2E画布'))
      })
      await waitForStudioAction(page, 'save_canvas', () => page.getByTestId('canvas-save-btn').click())
      await vi.waitFor(() => {
        const canvasFiles = readdirSync(join(fixture.projectDir, '.scale', 'content', 'canvas')).filter(f => f.endsWith('.json'))
        expect(canvasFiles.length).toBeGreaterThanOrEqual(2)
      }, { timeout: 5000 })
      await waitForStudioActions(page, ['delete_canvas', 'load_canvas'], () => page.getByTestId('canvas-delete-btn').click())
      await page.getByTestId('canvas-delete-btn').waitFor({ state: 'hidden' })

      // 6. Creative Center: Pose preset save, PNG save, send to ComfyUI
      await page.goto(`${baseUrl}/#pose`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('pose-custom-name-input').waitFor({ state: 'visible' })
      await page.getByTestId('pose-custom-name-input').fill('E2E回眸')
      await waitForStudioAction(page, 'save_pose_preset', () => page.getByTestId('pose-save-custom-btn').click())
      await page.getByRole('button', { name: /E2E回眸/ }).waitFor({ state: 'visible' })
      await vi.waitFor(() => {
        expect(existsSync(join(fixture.projectDir, '.scale', 'content', 'poses', 'presets.json'))).toBe(true)
      }, { timeout: 5000 })
      await page.getByTestId('pose-send-comfy-btn').click()
      await page.getByTestId('comfyui-studio-view').waitFor({ state: 'visible' })
      const poseFiles = readdirSync(join(fixture.projectDir, '.scale', 'media', 'poses')).filter(f => f.endsWith('.png'))
      expect(poseFiles.length).toBeGreaterThanOrEqual(1)
      await assertCleanLayout(page)

      // 7. AI Image enhance, Video dual code-video, WeChat draft persistence, Audio
      await page.goto(`${baseUrl}/#image`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('image-prompt-input').waitFor({ state: 'visible' })
      await page.getByTestId('image-prompt-input').fill('极简科技工作室海报')
      await waitForStudioAction(page, 'enhance_content_prompt', () => page.getByTestId('image-enhance-btn').click())
      await page.getByText('已 AI 润色提示词').waitFor({ state: 'visible' })
      await assertCleanLayout(page)

      await page.goto(`${baseUrl}/#video`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('video-mode-code').waitFor({ state: 'visible' })
      await page.getByTestId('video-mode-code').click()
      await page.getByTestId('code-video-track-view').waitFor({ state: 'visible' })
      await page.getByTestId('codevideo-track-art').click()

      await page.goto(`${baseUrl}/#content`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('wechat-draft-path').waitFor({ state: 'visible' })
      await page.getByTestId('wechat-draft-path').fill('e2e-article.md')
      await page.getByTestId('wechat-draft-textarea').fill('# E2E 公众号测试\n\n正文内容')
      await waitForStudioAction(page, 'save_wechat_draft', () => page.getByTestId('wechat-save-draft-btn').click())
      await vi.waitFor(() => {
        expect(existsSync(join(fixture.projectDir, '.scale', 'content', 'wechat', 'e2e-article.md'))).toBe(true)
      }, { timeout: 5000 })

      await page.goto(`${baseUrl}/#audio`, { waitUntil: 'domcontentloaded' })
      await page.locator('main.content').waitFor({ state: 'visible' })
      await assertCleanLayout(page)

      // 8. Settings Center: Providers, ComfyUI/WeChat settings, IM all 5 modals + in-app live confirm cancel + Outbox retry
      await page.goto(`${baseUrl}/#settings`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('settings-save-channel-btn').waitFor({ state: 'visible' })
      await waitForStudioAction(page, 'save_content_channel', () => page.getByTestId('settings-save-channel-btn').click())
      await page.getByText(/已加密保存/).waitFor({ state: 'visible' })
      for (const hash of ['#comfyui-settings', '#wechat-settings', '#sessions', '#governance', '#evolution', '#agents', '#workspace']) {
        await page.goto(`${baseUrl}/${hash}`, { waitUntil: 'domcontentloaded' })
        await page.waitForFunction(expected => window.location.hash === expected, hash)
        await page.locator('main.content').waitFor({ state: 'visible' })
        await assertCleanLayout(page)
      }

      await page.goto(`${baseUrl}/#integrations`, { waitUntil: 'domcontentloaded' })
      await page.getByTestId('im-channel-guide-wecom').waitFor({ state: 'visible' })
      for (const kind of ['wecom', 'dingtalk', 'telegram', 'slack', 'discord']) {
        await page.getByTestId(`im-channel-guide-${kind}`).click()
        await page.getByTestId(`im-onboarding-modal-${kind}`).waitFor({ state: 'visible' })
        if (kind === 'wecom') {
          await page.getByTestId('im-modal-docs-btn-wecom').waitFor({ state: 'visible' })
          await page.getByTestId('im-qr-appid-wecom').fill('wwRealE2e')
          await page.getByTestId('quick-webhook-wecom').fill(`http://127.0.0.1:${closedPort}/wecom`)
          await page.getByTestId('quick-save-live-wecom').click()
          await page.getByTestId('quick-live-confirm-bar').waitFor({ state: 'visible' })
          await page.getByTestId('quick-cancel-live-wecom').click()
          await page.getByTestId('quick-save-dryrun-wecom').click()
          await page.getByTestId('im-modal-receipt').waitFor({ state: 'visible' })
        }
        await page.locator(`[data-testid="im-onboarding-modal-${kind}"] .drawer-head button`).click()
      }
      await page.getByTestId('im-outbox-row').first().waitFor({ state: 'visible' })
      await waitForStudioAction(page, 'retry_im_outbox', () => page.locator('[data-testid^="im-outbox-retry-"]').first().click())
      await page.getByText('Outbox 已完成预演重试').waitFor({ state: 'visible' })

      expect(httpErrors).toEqual([])
      expect(pageErrors).toEqual([])
      expect(consoleErrors).toEqual([])
    } finally {
      await page.close().catch(() => undefined)
      server.stop()
    }
  }, 180000)

  it('runs real dist/plugin-bundle/scale-mcp.mjs inside sandboxed MCP App iframe with working gallery images and zero confirm() errors', async () => {
    const fixture = createFixtureWorkspace('scale-mcp-e2e-')
    cleanupRoots.push(fixture.root)
    const closedPort = await getFreePort()
    const mcp = startMcpProcess(fixture.projectDir, fixture.homeDir)
    const page = await browser.newPage({ viewport: { width: 1366, height: 860 } })
    let hostServer: HttpServer | undefined
    const pageErrors: string[] = []
    const consoleErrors: string[] = []
    const toolCalls: Array<{ name: string; action?: unknown }> = []
    const toolErrors: unknown[] = []

    page.on('pageerror', e => pageErrors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })

    try {
      await mcp.rpc('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'e2e', version: '1.0' }, capabilities: {} })
      const listRes = await mcp.rpc('tools/list')
      const tools = (listRes.result?.tools as Array<{ name: string; inputSchema?: { additionalProperties?: boolean; properties?: { kind?: { enum?: string[] } } } }>) ?? []
      const actionTool = tools.find(t => t.name === 'scale_app_action')
      expect(actionTool?.inputSchema?.additionalProperties).toBe(true)
      expect(actionTool?.inputSchema?.properties?.kind?.enum).toContain('discord')

      const resRead = await mcp.rpc('resources/read', { uri: 'ui://scale/dashboard.html' })
      const contents = resRead.result?.contents as Array<{ text?: string }> | undefined
      const html = contents?.[0]?.text ?? ''
      expect(html.length).toBeGreaterThan(100000)

      await page.exposeFunction('hostRpc', async (method: string, params: Record<string, unknown>) => {
        if (method === 'ui/initialize') {
          return { hostCapabilities: { serverTools: true, openLinks: true }, hostContext: { theme: 'light' } }
        }
        if (method === 'tools/call') {
          const args = (params.arguments as Record<string, unknown> | undefined) ?? {}
          toolCalls.push({ name: String(params.name), action: args.action })
          const r = await mcp.rpc('tools/call', params)
          if (r.error || r.result?.isError) toolErrors.push({ params, error: r.error ?? r.result })
          return r.result
        }
        return {}
      })

      const hostHtml = `<!doctype html><html><body style="margin:0"><iframe id="app-frame" sandbox="allow-scripts" style="width:100vw;height:100vh;border:0"></iframe><script>
        const frame = document.getElementById('app-frame');
        window.addEventListener('message', async (ev) => {
          const m = ev.data;
          if (!m || !m.id || !m.method) return;
          try {
            const result = await window.hostRpc(m.method, m.params || {});
            frame.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, result }, '*');
          } catch (err) {
            frame.contentWindow.postMessage({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: String(err) } }, '*');
          }
        });
      </script></body></html>`
      hostServer = createHttpServer((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(hostHtml)
      })
      const hostPort = await new Promise<number>((resPromise, rejPromise) => {
        hostServer!.once('error', rejPromise)
        hostServer!.listen(0, '127.0.0.1', () => {
          const addr = hostServer!.address()
          resPromise(typeof addr === 'object' && addr ? addr.port : 0)
        })
      })
      await page.goto(`http://127.0.0.1:${hostPort}/`, { waitUntil: 'domcontentloaded' })
      await page.evaluate(h => {
        const frame = document.getElementById('app-frame') as HTMLIFrameElement | null
        if (frame) frame.srcdoc = h
      }, html)

      const frame = page.frameLocator('#app-frame')
      await frame.getByTestId('home-score-hero').waitFor({ state: 'visible', timeout: 15000 })

      // 1. Asset Gallery inside sandboxed MCP iframe resolves PNG dataUri via read_document (zero /api broken images)
      await frame.getByTestId('nav-domain-explorer').click()
      await frame.getByTestId('explorer-view-toggle').getByText('媒体资产画廊').click()
      await frame.getByTestId('asset-gallery-grid').waitFor({ state: 'visible', timeout: 10000 })
      await frame.locator('[data-testid="asset-gallery-grid"] img').first().waitFor({ state: 'visible', timeout: 10000 })
      const brokenGallery = await frame.locator('[data-testid="asset-gallery-grid"] img').evaluateAll(
        imgs => (imgs as HTMLImageElement[]).filter(i => !i.complete || i.naturalWidth === 0).map(i => i.getAttribute('src')),
      )
      expect(brokenGallery).toEqual([])

      // 2. Pose PNG -> Send to Canvas inside sandboxed iframe renders dataUri without broken img
      await frame.getByTestId('nav-domain-content').click()
      await frame.locator('.subtab', { hasText: '姿势图库' }).click()
      await frame.getByTestId('pose-send-canvas-btn').click()
      await frame.getByTestId('canvas-workspace-view').waitFor({ state: 'visible', timeout: 10000 })
      const brokenCanvasImgs = await frame.locator('img').evaluateAll(
        imgs => (imgs as HTMLImageElement[]).filter(i => !i.complete || i.naturalWidth === 0).map(i => i.getAttribute('src')),
      )
      expect(brokenCanvasImgs).toEqual([])

      // 3. In-app confirmation replaces blocked window.confirm inside sandboxed iframe
      await frame.getByTestId('nav-domain-settings').click()
      await frame.locator('.subtab', { hasText: 'IM 通道' }).click()
      await frame.getByTestId('im-channel-guide-wecom').click()
      await frame.getByTestId('im-onboarding-modal-wecom').waitFor({ state: 'visible', timeout: 10000 })
      await frame.getByTestId('quick-webhook-wecom').fill(`http://127.0.0.1:${closedPort}/mcp-wecom`)
      await frame.getByTestId('quick-save-live-wecom').click()
      await frame.getByTestId('quick-confirm-live-wecom').click()
      await frame.getByTestId('im-modal-receipt').waitFor({ state: 'visible', timeout: 10000 })

      expect(toolCalls.some(c => c.action === 'save_im_channel')).toBe(true)
      expect(toolCalls.some(c => c.action === 'test_im_channel')).toBe(true)
      expect(toolErrors).toEqual([])
      expect(pageErrors).toEqual([])
      expect(consoleErrors).toEqual([])
    } finally {
      await page.close().catch(() => undefined)
      if (hostServer) {
        (hostServer as HttpServer & { closeAllConnections?: () => void }).closeAllConnections?.()
        await new Promise<void>(resolveClose => hostServer!.close(() => resolveClose()))
      }
      await mcp.close()
    }
  }, 180000)
})
