import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ScaleMCPServer } from '../../src/api/mcp.js'
import { SCALE_DASHBOARD_APP_MIME, SCALE_DASHBOARD_APP_URI } from '../../src/api/mcpAppDashboard.js'
import { registerStandardsApi } from '../../src/dashboard/StandardsControlPlane.js'
import type { DashboardServiceStatus } from '../../src/dashboard/DashboardServiceSupervisor.js'
import { isSqliteUnavailableError } from '../../src/memory/MemoryBrain.js'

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
    if (existsSync(tmpDir)) {
      try {
        rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
      } catch {
        // Ignore transient Windows SQLite/dir handle lock
      }
    }
  })

  it('initialize negotiates supported MCP protocol versions and advertises resources alongside tools', async () => {
    const res = await server.handleRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    })
    const result = res.result as { protocolVersion: string; capabilities: Record<string, unknown> }
    expect(result.protocolVersion).toBe('2025-06-18')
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
    expect(contents[0].text).toMatch(/SCALE (Studio|Governance Dashboard)/)
    expect(contents[0].text).toContain('ui/initialize')
    expect(contents[0].text).toContain('ui/notifications/initialized')
    expect(contents[0].text).toContain('ui/notifications/tool-result')
    expect(contents[0].text).toContain('tools/call')
    expect(contents[0].text).toContain('scale_stats')
    expect(contents[0].text).toContain('scale_app_state')
    expect(contents[0].text).toContain('shadow-replay')
    expect(contents[0].text).not.toMatch(/<script[^>]+src=["']https?:\/\//i)

    const appStateRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'scale_app_state', arguments: {} },
    })
    const appState = (appStateRes.result as {
      structuredContent?: {
        version?: string
        agents?: unknown[]
        health?: { score: number; checks: Array<{ tier?: string }> }
        standards?: { builtinGates: unknown[] }
        evolution?: { candidates: unknown[] }
        commandCenter?: { observationTrend: unknown[] }
        workflow?: { taskCounts: { total: number }; topology: { source: string } }
        integrations?: { sessions: unknown[]; checks: unknown[] }
        knowledge?: { prompts: { templates: unknown[] }; media: { providers: unknown[] } }
      }
    }).structuredContent
    expect(appState?.version).toBeTruthy()
    expect(Array.isArray(appState?.agents)).toBe(true)
    expect(typeof appState?.health?.score).toBe('number')
    expect(appState?.health?.checks?.every(c => c.tier === 'L1' || c.tier === 'L2' || c.tier === 'L3')).toBe(true)
    expect(Array.isArray(appState?.standards?.builtinGates)).toBe(true)
    expect(Array.isArray(appState?.evolution?.candidates)).toBe(true)
    expect(Array.isArray(appState?.commandCenter?.observationTrend)).toBe(true)
    expect(typeof appState?.workflow?.taskCounts?.total).toBe('number')
    expect(Array.isArray(appState?.integrations?.sessions)).toBe(true)
    expect(Array.isArray(appState?.knowledge?.prompts?.templates)).toBe(true)
    expect(Array.isArray(appState?.knowledge?.media?.providers)).toBe(true)
  })

  it('supports closed-loop scale_app_action mutations across standards, evolution, and self-heal', async () => {
    const tmpHome = join(tmpDir, 'studio-home')
    const fakeProj = join(tmpDir, 'studio-proj')
    mkdirSync(join(tmpHome, '.claude'), { recursive: true })
    mkdirSync(join(fakeProj, '.git'), { recursive: true })

    const { executeScaleAppAction } = await import('../../src/api/mcpAppDashboard.js')
    const setWs = await executeScaleAppAction(
      { action: 'set_workspace', projectDir: fakeProj },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(setWs.ok).toBe(true)

    const saved = await executeScaleAppAction(
      {
        action: 'save_custom_rule',
        ruleId: 'custom-no-any',
        title: '禁止新增 any',
        category: 'coding',
        severity: 'block',
        guidance: '使用明确类型替代 any',
      },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(saved.ok).toBe(true)

    const proposed = await executeScaleAppAction(
      {
        action: 'propose_candidate',
        title: '统一错误码',
        category: 'api',
        guidance: '接口失败统一返回业务错误码',
      },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    const candidateId = (proposed.candidate as { id: string }).id
    expect(candidateId).toBeTruthy()

    const reviewed = await executeScaleAppAction(
      { action: 'review_candidate', candidateId, decision: 'approve' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(reviewed.ok).toBe(true)
    const auditId = ((reviewed.result as { audit: { auditId: string } }).audit).auditId

    const rolled = await executeScaleAppAction(
      { action: 'rollback_evolution', auditId },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(rolled.ok).toBe(true)

    const preview = await executeScaleAppAction(
      { action: 'preview_self_heal', projectDir: fakeProj },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(preview.ok).toBe(true)
    expect((preview.preview as { beforeScore: number }).beforeScore).toBeGreaterThanOrEqual(0)

    const promoted = await executeScaleAppAction(
      {
        action: 'promote_observation',
        ruleId: 'ui-unsolicited-hint',
        observationMessage: '禁止额外小字提示',
        category: 'ui-ux',
      },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(promoted.ok).toBe(true)
    expect((promoted.candidate as { status: string }).status).toBe('pending-review')

    const heal = await executeScaleAppAction(
      { action: 'run_self_heal', projectDir: fakeProj },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(heal.ok).toBe(true)
    expect((heal.healResult as { afterScore: number }).afterScore).toBeGreaterThanOrEqual(80)

    const taskCreated = await executeScaleAppAction(
      { action: 'create_agentos_task', projectDir: fakeProj, taskName: 'Phase 2 E2E Task', taskLevel: 'M' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(taskCreated.ok).toBe(true)
    const taskId = ((taskCreated.taskResult as { task: { taskId: string } }).task).taskId

    const taskStarted = await executeScaleAppAction(
      { action: 'mutate_agentos_task', projectDir: fakeProj, taskId, operation: 'start' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(taskStarted.ok).toBe(true)

    const igHealed = await executeScaleAppAction(
      { action: 'heal_integrations', projectDir: fakeProj },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(igHealed.ok).toBe(true)

    const routeSaved = await executeScaleAppAction(
      {
        action: 'save_feishu_route',
        projectDir: fakeProj,
        enabled: true,
        targetType: 'chat',
        targetId: 'oc_studio_test',
      },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(routeSaved.ok).toBe(true)

    const sentMsg = await executeScaleAppAction(
      { action: 'send_control_message', projectDir: fakeProj, sessionId: 'default', text: 'ping', dryRun: true },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(sentMsg.ok).toBe(true)

    const savedDoc = await executeScaleAppAction(
      { action: 'save_document', projectDir: fakeProj, docPath: 'docs/phase3.md', content: '# Phase 3\n' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(savedDoc.ok).toBe(true)

    const readDoc = await executeScaleAppAction(
      { action: 'read_document', projectDir: fakeProj, docPath: 'docs/phase3.md' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect((readDoc.document as { content: string }).content).toContain('# Phase 3')

    const optPrompt = await executeScaleAppAction(
      { action: 'optimize_prompt', rawPrompt: '修复文档路径穿越风险并补充单测' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(optPrompt.ok).toBe(true)
    expect((optPrompt.optimization as { quality: { score: number } }).quality.score).toBeGreaterThan(0)

    // M3.1 Content Studio actions
    const savedWechat = await executeScaleAppAction(
      { action: 'save_wechat_draft', projectDir: fakeProj, draftPath: 'launch.md', content: '# Launch Draft\n' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(savedWechat.ok).toBe(true)

    const readWechat = await executeScaleAppAction(
      { action: 'read_wechat_draft', projectDir: fakeProj, draftPath: 'launch.md' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect((readWechat.draft as { content: string }).content).toContain('# Launch Draft')

    const wechatPrompt = await executeScaleAppAction(
      { action: 'build_wechat_prompt', stage: 'topic', topic: 'SCALE Studio v2 发布' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect((wechatPrompt.promptResult as { skill: string }).skill).toBe('wewrite-topic')

    const est = await executeScaleAppAction(
      { action: 'estimate_content_cost', track: 'image', prompt: 'Studio banner', providerId: 'mock' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(est.ok).toBe(true)

    const jobRes = await executeScaleAppAction(
      { action: 'create_content_job', projectDir: fakeProj, track: 'music', prompt: 'Upbeat electronic synth' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(jobRes.ok).toBe(true)

    // M4.1 IM Hub actions & REST routes
    const savedChan = await executeScaleAppAction(
      { action: 'save_im_channel', projectDir: fakeProj, id: 'wecom-1', kind: 'wecom', secretRef: '$WECOM_WEBHOOK_URL' },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(savedChan.ok).toBe(true)

    const testChan = await executeScaleAppAction(
      { action: 'test_im_channel', projectDir: fakeProj, channelId: 'wecom-1', text: 'Ping', dryRun: true },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect(testChan.ok).toBe(true)

    const savedScenarios = await executeScaleAppAction(
      { action: 'save_im_scenarios', projectDir: fakeProj, scenarios: { dailyGovernanceDigest: true } },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect((savedScenarios.scenarios as { dailyGovernanceDigest: boolean }).dailyGovernanceDigest).toBe(true)

    const digestRes = await executeScaleAppAction(
      { action: 'preview_daily_digest', projectDir: fakeProj },
      { homeDir: tmpHome, projectDir: fakeProj },
    )
    expect((digestRes.digest as { markdown: string }).markdown).toContain('每日治理简报')

    const app = new Hono()
    registerStandardsApi(app, { projectDir: fakeProj, homeDir: tmpHome })
    const contentHttp = await app.request('/api/studio/content/snapshot')
    expect(contentHttp.status).toBe(200)
    const digestHttp = await app.request('/api/studio/im/digest')
    expect(digestHttp.status).toBe(200)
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

  it('detects standalone SQLite shim errors and degrades scale_open_dashboard / scale_app_state cleanly when brain.sqlite cannot open', async () => {
    expect(isSqliteUnavailableError(new Error('Optional dependency better-sqlite3 is unavailable in standalone plugin runtime.'))).toBe(true)
    expect(isSqliteUnavailableError(new Error('The module was compiled against NODE_MODULE_VERSION 115'))).toBe(true)
    expect(isSqliteUnavailableError(new Error('Something else failed'))).toBe(false)

    const memDir = join(tmpDir, '.scale', 'memory')
    mkdirSync(memDir, { recursive: true })
    writeFileSync(join(memDir, 'brain.sqlite'), 'not-a-valid-sqlite-database', 'utf-8')

    const degradedServer = new ScaleMCPServer(join(tmpDir, '.scale'), { projectDir: tmpDir })
    const openRes = await degradedServer.handleRequest({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'scale_open_dashboard', arguments: {} },
    })
    expect(openRes.error).toBeUndefined()
    const openPayload = (openRes.result as {
      structuredContent?: {
        ok?: boolean
        serviceStatus?: string
        state?: { knowledge?: { memoryHub?: { providers?: Array<{ id: string; available: boolean }> } } }
      }
    }).structuredContent
    expect(openPayload?.ok).toBe(true)
    expect(openPayload?.serviceStatus).toBe('embedded-ready')
    const providers = openPayload?.state?.knowledge?.memoryHub?.providers ?? []
    expect(providers.some(p => p.id === 'memloom')).toBe(true)
    expect(providers.find(p => p.id === 'scale-brain')?.available).toBe(false)

    const stateRes = await degradedServer.handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'scale_app_state', arguments: {} },
    })
    expect(stateRes.error).toBeUndefined()
    const statePayload = (stateRes.result as {
      structuredContent?: { knowledge?: { memoryHub?: { providers?: Array<{ id: string; available: boolean }> } } }
    }).structuredContent
    expect(statePayload?.knowledge?.memoryHub?.providers?.some(p => p.id === 'memloom')).toBe(true)
    expect(statePayload?.knowledge?.memoryHub?.providers?.find(p => p.id === 'scale-brain')?.available).toBe(false)
  })

  it('exposes 10-platform pluginFleet state and executes plugin lifecycle actions cleanly', async () => {
    const tmpHome = join(tmpDir, 'plugin-studio-home')
    mkdirSync(join(tmpHome, '.orca'), { recursive: true })
    const { collectScaleAppState, executeScaleAppAction } = await import('../../src/api/mcpAppDashboard.js')

    const initialState = collectScaleAppState({ homeDir: tmpHome, projectDir: tmpDir })
    expect(initialState.pluginFleet.platforms).toHaveLength(10)
    expect(initialState.pluginFleet.platforms.find(p => p.id === 'orca')?.detected).toBe(true)

    const installed = await executeScaleAppAction(
      { action: 'plugin_install', platform: 'orca', mode: 'shared', connectHost: false },
      { homeDir: tmpHome, projectDir: tmpDir },
    )
    expect(installed.ok).toBe(true)
    expect(existsSync(join(tmpHome, '.orca', 'plugins', 'scale-engine', 'orca-plugin.json'))).toBe(true)

    const updated = await executeScaleAppAction(
      { action: 'plugin_update', platforms: ['orca'], mode: 'shared' },
      { homeDir: tmpHome, projectDir: tmpDir },
    )
    expect(updated.ok).toBe(true)

    const preview = await executeScaleAppAction(
      { action: 'plugin_uninstall_preview', platform: 'orca' },
      { homeDir: tmpHome, projectDir: tmpDir },
    )
    expect(preview.ok).toBe(true)
    expect((preview.pluginUninstall as { mode: string }).mode).toBe('dry-run')

    const removed = await executeScaleAppAction(
      { action: 'plugin_uninstall_apply', platform: 'orca' },
      { homeDir: tmpHome, projectDir: tmpDir },
    )
    expect(removed.ok).toBe(true)
    expect((removed.pluginUninstall as { removed: boolean }).removed).toBe(true)
    expect(existsSync(join(tmpHome, '.orca', 'plugins', 'scale-engine'))).toBe(false)
  })

  it('executes pstack 2.0 Studio actions and scale_prompt_workbench MCP tool', async () => {
    const tmpHome = join(tmpDir, 'pstack-home')
    mkdirSync(tmpHome, { recursive: true })
    const { executeScaleAppAction } = await import('../../src/api/mcpAppDashboard.js')

    const aligned = await executeScaleAppAction(
      { action: 'pstack_align', rawPrompt: '把表格搜索做得更快一点', projectDir: process.cwd() },
      { homeDir: tmpHome, projectDir: process.cwd() },
    )
    expect(aligned.ok).toBe(true)
    expect((aligned.alignResult as { nextQuestion: unknown }).nextQuestion).not.toBeNull()

    const reframed = await executeScaleAppAction(
      { action: 'pstack_reframe', rawPrompt: '动画卡顿不流畅，想要 60fps 丝滑动效', projectDir: process.cwd() },
      { homeDir: tmpHome, projectDir: process.cwd() },
    )
    expect(reframed.ok).toBe(true)
    expect((reframed.reframeResult as { detectedDomain: string }).detectedDomain).toBe('frontend-motion')

    const sharpened = await executeScaleAppAction(
      { action: 'pstack_sharpen', rawPrompt: '用最小补丁改一下接口', projectDir: process.cwd() },
      { homeDir: tmpHome, projectDir: process.cwd() },
    )
    expect(sharpened.ok).toBe(true)
    expect(((sharpened.sharpenResult as { antiPatchWarnings: string[] }).antiPatchWarnings).length).toBeGreaterThan(0)

    const bro = await executeScaleAppAction(
      { action: 'pstack_bro', projectDir: process.cwd() },
      { homeDir: tmpHome, projectDir: process.cwd() },
    )
    expect(bro.ok).toBe(true)
    expect((bro.broSummary as { headline: string }).headline).toBeTruthy()

    const audited = await executeScaleAppAction(
      { action: 'pstack_rules_audit', budget: 1500, projectDir: process.cwd() },
      { homeDir: tmpHome, projectDir: process.cwd() },
    )
    expect(audited.ok).toBe(true)
    expect((audited.rulesAudit as { withinBudget: boolean }).withinBudget).toBe(true)

    const mcpRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 99,
      method: 'tools/call',
      params: { name: 'scale_prompt_workbench', arguments: { mode: 'catalog', kind: 'pstack' } },
    })
    expect(mcpRes.error).toBeUndefined()
    const payload = (mcpRes.result as { structuredContent?: { templates?: Array<{ id: string }> } }).structuredContent
    expect(payload?.templates?.length).toBeGreaterThanOrEqual(7)
  })
})
