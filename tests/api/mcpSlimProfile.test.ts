import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ScaleMCPServer, type MCPTool } from '../../src/api/mcp.js'
import { SCALE_DASHBOARD_APP_URI } from '../../src/api/mcpAppDashboard.js'
import {
  compareMcpSchemaProfiles,
  DEFERRED_META_TOOL_NAMES,
  measureMcpSchemaTokens,
  PINNED_CORE_TOOL_NAMES,
  type McpToolSearchResult,
} from '../../src/api/mcpToolProfiles.js'

function parseToolCallJson<T>(result: unknown): T {
  const payload = result as { content: Array<{ type: string; text: string }> }
  return JSON.parse(payload.content[0].text) as T
}

describe('ScaleMCPServer Token Slim 2.0 (Deferred MCP Tool Loading)', () => {
  let tmpDir: string
  let originalEnvProfile: string | undefined

  beforeEach(() => {
    originalEnvProfile = process.env.SCALE_MCP_PROFILE
    delete process.env.SCALE_MCP_PROFILE
    tmpDir = join(tmpdir(), `scale-mcp-slim-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`)
    mkdirSync(tmpDir, { recursive: true })
  })

  afterEach(() => {
    if (originalEnvProfile === undefined) {
      delete process.env.SCALE_MCP_PROFILE
    } else {
      process.env.SCALE_MCP_PROFILE = originalEnvProfile
    }
    if (existsSync(tmpDir)) {
      try {
        rmSync(tmpDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
      } catch {
        // Ignore transient Windows handle locks on cleanup
      }
    }
  })

  it('defaults to full profile so existing MCP clients see every registered tool including scale_fast_batch and media tools', async () => {
    const server = new ScaleMCPServer(join(tmpDir, '.scale'), { projectDir: tmpDir })
    expect(server.getToolProfile()).toBe('full')

    const res = await server.handleRequest({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const tools = (res.result as { tools: MCPTool[] }).tools
    const names = tools.map(t => t.name)

    expect(tools.length).toBeGreaterThanOrEqual(40)
    expect(names).toEqual(expect.arrayContaining([
      'scale_create',
      'scale_context',
      'scale_stats',
      'task_status',
      'scale_open_dashboard',
      'scale_app_state',
      'scale_app_action',
      'scale_fast_batch',
      'media_list_providers',
      'media_generate_image',
    ]))
    expect(names).not.toContain('scale_tool_search')
    expect(names).not.toContain('scale_tool_dispatch')
  })

  it('returns ONLY the 8 compact schemas in slim profile (6 pinned + 2 deferred meta-tools) while preserving SEP-1865 UI metadata', async () => {
    const server = new ScaleMCPServer(join(tmpDir, '.scale'), {
      projectDir: tmpDir,
      toolProfile: 'slim',
    })
    expect(server.getToolProfile()).toBe('slim')

    const res = await server.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const tools = (res.result as { tools: MCPTool[] }).tools
    const names = tools.map(t => t.name)

    expect(tools).toHaveLength(8)
    expect(names).toEqual([...PINNED_CORE_TOOL_NAMES, ...DEFERRED_META_TOOL_NAMES])

    const dashboardTool = tools.find(t => t.name === 'scale_open_dashboard')
    expect((dashboardTool?._meta?.ui as { resourceUri?: string })?.resourceUri).toBe(SCALE_DASHBOARD_APP_URI)
    const appStateTool = tools.find(t => t.name === 'scale_app_state')
    const appActionTool = tools.find(t => t.name === 'scale_app_action')
    expect((appStateTool?._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app'])
    expect((appActionTool?._meta?.ui as { visibility?: string[] })?.visibility).toEqual(['app'])
  })

  it('activates slim profile via SCALE_MCP_PROFILE=slim env var and allows explicit constructor override', () => {
    process.env.SCALE_MCP_PROFILE = 'slim'
    const envSlim = new ScaleMCPServer(join(tmpDir, '.scale-env'), { projectDir: tmpDir })
    expect(envSlim.getToolProfile()).toBe('slim')
    expect(envSlim.getTools()).toHaveLength(8)

    const explicitFull = new ScaleMCPServer(join(tmpDir, '.scale-full'), {
      projectDir: tmpDir,
      toolProfile: 'full',
    })
    expect(explicitFull.getToolProfile()).toBe('full')
    expect(explicitFull.getTools().length).toBeGreaterThanOrEqual(40)
  })

  it('achieves >=65% schema token savings in slim profile compared to full profile', () => {
    const fullServer = new ScaleMCPServer(join(tmpDir, '.scale-full'), {
      projectDir: tmpDir,
      toolProfile: 'full',
    })
    const slimServer = new ScaleMCPServer(join(tmpDir, '.scale-slim'), {
      projectDir: tmpDir,
      toolProfile: 'slim',
    })

    const fullMetrics = measureMcpSchemaTokens(fullServer.getTools())
    const slimMetrics = measureMcpSchemaTokens(slimServer.getTools())
    const comparison = compareMcpSchemaProfiles(fullServer.getTools(), slimServer.getTools())

    expect(fullMetrics.toolCount).toBeGreaterThanOrEqual(40)
    expect(slimMetrics.toolCount).toBe(8)
    expect(slimMetrics.bytes).toBeLessThan(fullMetrics.bytes)
    expect(slimMetrics.estimatedTokens).toBeLessThan(fullMetrics.estimatedTokens)
    expect(comparison.savedRatio).toBeGreaterThanOrEqual(0.65)
    expect(comparison.savedPercent).toBeGreaterThanOrEqual(65)
  })

  it('scale_tool_search discovers deferred core, fast batch, and media tools using English and Chinese queries with exact inputSchema', async () => {
    const server = new ScaleMCPServer(join(tmpDir, '.scale'), {
      projectDir: tmpDir,
      toolProfile: 'slim',
    })
    const fullToolsByName = new Map(server.getAllTools().map(tool => [tool.name, tool]))

    // English query for media storyboard
    const enMediaRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'scale_tool_search', arguments: { query: 'storyboard render', limit: 4 } },
    })
    const enMedia = parseToolCallJson<McpToolSearchResult>(enMediaRes.result)
    expect(enMedia.totalRegistered).toBe(fullToolsByName.size)
    expect(enMedia.matches.length).toBeGreaterThan(0)
    expect(enMedia.matches.length).toBeLessThanOrEqual(4)
    const storyboardMatch = enMedia.matches.find(m => m.name === 'media_render_storyboard' || m.name === 'media_validate_storyboard')
    expect(storyboardMatch).toBeDefined()
    expect(storyboardMatch?.inputSchema).toEqual(fullToolsByName.get(storyboardMatch!.name)?.inputSchema)

    // Chinese query for image generation (生图 / 图片)
    const zhImageRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'scale_tool_search', arguments: { query: '生图', limit: 3 } },
    })
    const zhImage = parseToolCallJson<McpToolSearchResult>(zhImageRes.result)
    expect(zhImage.matches.map(m => m.name)).toContain('media_generate_image')

    // Chinese query for fast local batch outline / search
    const zhBatchRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'scale_tool_search', arguments: { query: '批量 代码大纲', limit: 5 } },
    })
    const zhBatch = parseToolCallJson<McpToolSearchResult>(zhBatchRes.result)
    expect(zhBatch.matches[0]?.name).toBe('scale_fast_batch')
    expect(zhBatch.matches[0]?.inputSchema).toEqual(fullToolsByName.get('scale_fast_batch')?.inputSchema)

    // Chinese query for checkpoint resume
    const zhCheckpointRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: { name: 'scale_tool_search', arguments: { query: '任务 检查点', limit: 5 } },
    })
    const zhCheckpoint = parseToolCallJson<McpToolSearchResult>(zhCheckpointRes.result)
    expect(zhCheckpoint.matches.map(m => m.name)).toContain('task_checkpoint')
  })

  it('scale_tool_dispatch routes transparently to deferred core, media, and fast batch tools while preventing recursion', async () => {
    writeFileSync(
      join(tmpDir, 'sample.ts'),
      'export interface DemoItem { id: string }\nexport function greetDemo(name: string): string { return name }\n',
      'utf8',
    )

    const server = new ScaleMCPServer(join(tmpDir, '.scale'), {
      projectDir: tmpDir,
      toolProfile: 'slim',
    })

    // 1. Dispatch deferred core tool: scale_create -> scale_show
    const createRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: {
          tool: 'scale_create',
          arguments: { type: 'Spec', title: 'Slim Dispatch Spec' },
        },
      },
    })
    const created = parseToolCallJson<{ id: string; type: string; title: string; status: string }>(createRes.result)
    expect(created.id).toMatch(/^SPEC-/)
    expect(created.title).toBe('Slim Dispatch Spec')

    const showRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: { tool: 'scale_show', arguments: { artifactId: created.id } },
      },
    })
    const shown = parseToolCallJson<{ id: string; title: string }>(showRes.result)
    expect(shown.id).toBe(created.id)
    expect(shown.title).toBe('Slim Dispatch Spec')

    // 2. Dispatch media tool: media_list_providers
    const mediaRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: { tool: 'media_list_providers', arguments: {} },
      },
    })
    const providers = parseToolCallJson<{ providers: unknown[] }>(mediaRes.result)
    expect(Array.isArray(providers.providers)).toBe(true)

    // 3. Dispatch scale_fast_batch tool: outline
    const batchRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 23,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: {
          tool: 'scale_fast_batch',
          arguments: { operation: 'outline', paths: ['sample.ts'] },
        },
      },
    })
    const outline = parseToolCallJson<{
      ok: boolean
      files: Array<{ symbols?: Array<{ name: string; kind: string; line: number }> }>
    }>(batchRes.result)
    expect(outline.ok).toBe(true)
    expect(outline.files[0]?.symbols?.map(s => `${s.kind}:${s.name}@${s.line}`)).toEqual([
      'interface:DemoItem@1',
      'function:greetDemo@2',
    ])

    // 4. Block infinite recursion on scale_tool_dispatch itself
    const recursiveRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 24,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: {
          tool: 'scale_tool_dispatch',
          arguments: { tool: 'scale_stats', arguments: {} },
        },
      },
    })
    expect(recursiveRes.error).toBeDefined()
    expect(recursiveRes.error?.message).toMatch(/recursive/i)

    // 5. Reject unknown tools cleanly
    const unknownRes = await server.handleRequest({
      jsonrpc: '2.0',
      id: 25,
      method: 'tools/call',
      params: {
        name: 'scale_tool_dispatch',
        arguments: { tool: 'does_not_exist', arguments: {} },
      },
    })
    expect(unknownRes.error).toBeDefined()
    expect(unknownRes.error?.message).toContain('Unknown tool: does_not_exist')
  })
})
