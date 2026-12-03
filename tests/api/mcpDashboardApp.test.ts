import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ScaleMCPServer } from '../../src/api/mcp.js'
import { SCALE_DASHBOARD_APP_MIME, SCALE_DASHBOARD_APP_URI } from '../../src/api/mcpAppDashboard.js'
import type { DashboardServiceStatus } from '../../src/dashboard/DashboardServiceSupervisor.js'

let tmpDir: string

function fakeDashboardStatus(projectDir: string, port = 3210): DashboardServiceStatus {
  const url = `http://127.0.0.1:${port}`
  return {
    status: 'running',
    projectDir,
    scaleDir: join(projectDir, '.scale'),
    host: '127.0.0.1',
    port,
    url,
    healthUrl: `${url}/api/health`,
    serviceDir: join(projectDir, '.scale', 'dashboard-service'),
    statusPath: join(projectDir, '.scale', 'dashboard-service', 'status.json'),
    logPath: join(projectDir, '.scale', 'dashboard-service', 'watchdog.log'),
    serverLogPath: join(projectDir, '.scale', 'dashboard-service', 'server.log'),
    launcherPath: join(projectDir, '.scale', 'dashboard-service', 'launcher.mjs'),
    supervisorAlive: true,
    serverAlive: true,
    restartCount: 0,
    installed: true,
  }
}

describe('ScaleMCPServer SEP-1865 Dashboard App & scale_open_dashboard', () => {
  let server: ScaleMCPServer
  let openedUrls: string[]

  beforeEach(() => {
    tmpDir = join(tmpdir(), `scale-mcp-app-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    mkdirSync(tmpDir, { recursive: true })
    openedUrls = []
    server = new ScaleMCPServer(join(tmpDir, '.scale'), {
      projectDir: tmpDir,
      openDashboardDeps: {
        ensureService: (opts) => fakeDashboardStatus(opts.projectDir ?? tmpDir, opts.port ?? 3210),
        waitForService: (opts) => fakeDashboardStatus(opts.projectDir ?? tmpDir, opts.port ?? 3210),
        openBrowser: (url) => {
          openedUrls.push(url)
          return { ok: true, command: 'mock-browser' }
        },
      },
    })
  })

  afterEach(() => {
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
  })

  it('initialize advertises resources alongside tools', async () => {
    const res = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    const result = res.result as { capabilities: Record<string, unknown> }
    expect(result.capabilities.tools).toEqual({})
    expect(result.capabilities.resources).toEqual({})
  })

  it('tools/list includes scale_open_dashboard with global+aux_pane entrypoints and app-only interactive tools', async () => {
    const res = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (res.result as { tools: Array<{ name: string; _meta?: Record<string, unknown> }> }).tools
    const openTool = tools.find(t => t.name === 'scale_open_dashboard')
    expect(openTool).toBeDefined()
    expect((openTool?._meta?.ui as { resourceUri?: string })?.resourceUri).toBe(SCALE_DASHBOARD_APP_URI)
    const agyUi = openTool?._meta?.['com.google.antigravity/ui'] as {
      entrypoints?: Array<{ type: string; title: string }>
    }
    expect(agyUi?.entrypoints?.map(e => e.type)).toEqual(expect.arrayContaining(['aux_pane', 'global']))

    const stateTool = tools.find(t => t.name === 'scale_app_state')
    const actionTool = tools.find(t => t.name === 'scale_app_action')
    expect((stateTool?._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app'])
    expect((actionTool?._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app'])
  })

  it('sidebar empty-arg launch of scale_open_dashboard skips browser popup while explicit args open browser', async () => {
    const sidebarRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 30,
      method: 'tools/call',
      params: { name: 'scale_open_dashboard', arguments: {} },
    })
    const sidebarContent = (sidebarRes.result as { structuredContent?: Record<string, unknown> }).structuredContent
    expect(sidebarContent?.openedInBrowser).toBe(false)
    expect(openedUrls).toEqual([])

    const res = await server.handleRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'scale_open_dashboard',
        arguments: { page: 'integrations', port: 3299 },
      },
    })
    const result = res.result as {
      content: Array<{ type: string; text: string }>
      structuredContent?: Record<string, unknown>
    }
    expect(openedUrls).toEqual(['http://127.0.0.1:3299/#integrations'])
    expect(result.structuredContent?.ok).toBe(true)
    expect(result.structuredContent?.url).toBe('http://127.0.0.1:3299/#integrations')
    expect(result.structuredContent?.openedInBrowser).toBe(true)
    expect(String(result.structuredContent?.browserHint)).toContain('http://127.0.0.1:3299/#integrations')
    const parsed = JSON.parse(result.content[0].text) as Record<string, unknown>
    expect(parsed.url).toBe('http://127.0.0.1:3299/#integrations')
  })

  it('resources/list and resources/read serve self-contained SEP-1865 MCP App HTML', async () => {
    const listRes = await server.handleRequest({ jsonrpc: '2.0', id: 4, method: 'resources/list' })
    const resources = (listRes.result as { resources: Array<{ uri: string; mimeType: string }> }).resources
    expect(resources).toEqual([
      expect.objectContaining({ uri: SCALE_DASHBOARD_APP_URI, mimeType: SCALE_DASHBOARD_APP_MIME }),
    ])

    const readRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'resources/read',
      params: { uri: SCALE_DASHBOARD_APP_URI },
    })
    const contents = (readRes.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents
    expect(contents).toHaveLength(1)
    expect(contents[0].mimeType).toBe(SCALE_DASHBOARD_APP_MIME)
    expect(contents[0].text).toContain('SCALE Governance Dashboard')
    expect(contents[0].text).toContain('ui/initialize')
    expect(contents[0].text).toContain('ui/notifications/initialized')
    expect(contents[0].text).toContain('ui/notifications/tool-result')
    expect(contents[0].text).toContain("'tools/call'")
    expect(contents[0].text).toContain('scale_stats')
    expect(contents[0].text).toContain('scale_app_state')
    expect(contents[0].text).toContain('data-page="shadow-replay"')
    expect(contents[0].text).not.toMatch(/<script[^>]+src=["']https?:\/\//i)

    const appStateRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'scale_app_state', arguments: {} },
    })
    const appState = (appStateRes.result as { structuredContent?: { version?: string; agents?: unknown[] } }).structuredContent
    expect(appState?.version).toBeTruthy()
    expect(Array.isArray(appState?.agents)).toBe(true)
  })

  it('works standalone without openDashboardDeps and degrades gracefully when worker is unavailable', async () => {
    const standalone = new ScaleMCPServer(join(tmpDir, '.scale'), { projectDir: tmpDir })
    const res = await standalone.handleRequest({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'scale_open_dashboard', arguments: {} },
    })
    expect(res.error).toBeUndefined()
    const payload = (res.result as {
      structuredContent?: { ok?: boolean; openedInBrowser?: boolean; serviceStatus?: string; state?: { agents?: unknown[] } }
    }).structuredContent
    expect(payload?.ok).toBe(true)
    expect(payload?.openedInBrowser).toBe(false)
    expect(payload?.serviceStatus).toBe('embedded-ready')
    expect(Array.isArray(payload?.state?.agents)).toBe(true)

    const brokenWorker = new ScaleMCPServer(join(tmpDir, '.scale'), {
      projectDir: tmpDir,
      openDashboardDeps: {
        ensureService: () => {
          throw new Error('Dashboard service worker not found. Run npm run build first.')
        },
        openBrowser: () => ({ ok: false, error: 'headless' }),
      },
    })
    const fallbackRes = await brokenWorker.handleRequest({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'scale_open_dashboard', arguments: { page: 'standards', openBrowser: true } },
    })
    expect(fallbackRes.error).toBeUndefined()
    const fallback = (fallbackRes.result as {
      structuredContent?: { ok?: boolean; serviceStatus?: string; warnings?: string[] }
    }).structuredContent
    expect(fallback?.ok).toBe(true)
    expect(fallback?.serviceStatus).toBe('standalone-mcp')
    expect(fallback?.warnings?.[0]).toContain('Dashboard service worker not found')
  })
})
