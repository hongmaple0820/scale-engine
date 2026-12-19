// SCALE Engine — Deferred MCP Tool Loading & Slim Tool Profiles (Token Slim 2.0)
// Anthropic-style deferred tool loading:
// - 'full' profile (default): exposes every registered MCP tool unchanged.
// - 'slim' profile: exposes ONLY 8 compact schemas (6 pinned core tools +
//   scale_tool_search + scale_tool_dispatch), achieving >=65% schema token savings.

import type { MCPTool } from './mcp.js'
import { estimateTokens } from '../context/ContextBudget.js'

export type McpToolProfile = 'full' | 'slim'

export const PINNED_CORE_TOOL_NAMES = [
  'scale_context',
  'scale_stats',
  'task_status',
  'scale_open_dashboard',
  'scale_app_state',
  'scale_app_action',
] as const

export const DEFERRED_META_TOOL_NAMES = [
  'scale_tool_search',
  'scale_tool_dispatch',
] as const

export interface McpSchemaTokenMetrics {
  toolCount: number
  bytes: number
  chars: number
  estimatedTokens: number
  perTool: Array<{ name: string; bytes: number; estimatedTokens: number }>
}

export interface McpProfileComparison {
  full: McpSchemaTokenMetrics
  slim: McpSchemaTokenMetrics
  savedBytes: number
  savedTokens: number
  savedRatio: number
  savedPercent: number
}

export interface McpToolSearchMatch {
  name: string
  title?: string
  description: string
  score: number
  matchedTerms: string[]
  requiredParams: string[]
  inputSchema: Record<string, unknown>
}

export interface McpToolSearchResult {
  query: string
  totalRegistered: number
  returned: number
  matches: McpToolSearchMatch[]
}

export const SCALE_TOOL_SEARCH_SCHEMA: MCPTool = {
  name: 'scale_tool_search',
  description: 'Search all deferred SCALE and media MCP tools by English/Chinese keywords; returns matching descriptors and exact inputSchema on demand.',
  inputSchema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Keywords or intent (English or Chinese)' },
      limit: { type: 'number', description: 'Max matches (default 5, max 25)' },
    },
    required: ['query'],
  },
}

export const SCALE_TOOL_DISPATCH_SCHEMA: MCPTool = {
  name: 'scale_tool_dispatch',
  description: 'Invoke any registered SCALE or media MCP tool by name with its arguments.',
  inputSchema: {
    type: 'object',
    properties: {
      tool: { type: 'string', description: 'Exact registered tool name' },
      arguments: { type: 'object', description: 'Tool arguments object' },
    },
    required: ['tool'],
  },
}

export function resolveMcpToolProfile(
  explicit?: McpToolProfile,
  env: NodeJS.ProcessEnv = process.env,
): McpToolProfile {
  if (explicit === 'slim' || explicit === 'full') return explicit
  if (env.SCALE_MCP_PROFILE?.trim().toLowerCase() === 'slim') return 'slim'
  return 'full'
}

/**
 * Compact schema overrides for the 6 pinned core tools in 'slim' mode.
 * Keeps required fields, SEP-1865 UI metadata, and core execution contract intact
 * while dropping bloated parameter catalogs (available on-demand via scale_tool_search).
 */
function compactPinnedTool(tool: MCPTool): MCPTool {
  switch (tool.name) {
    case 'scale_context':
      return {
        name: tool.name,
        description: 'Build session context',
        inputSchema: {
          type: 'object',
          properties: {
            sessionId: { type: 'string' },
            artifactId: { type: 'string' },
            roleId: { type: 'string' },
          },
          required: ['sessionId'],
        },
      }
    case 'scale_stats':
      return {
        name: tool.name,
        description: 'Get engine stats',
        inputSchema: { type: 'object', properties: {} },
      }
    case 'task_status':
      return {
        name: tool.name,
        description: 'Read Agent OS task status',
        inputSchema: {
          type: 'object',
          properties: { taskId: { type: 'string' } },
          required: ['taskId'],
        },
      }
    case 'scale_open_dashboard':
      return {
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: 'Open local SCALE governance dashboard (SEP-1865 MCP App)',
        inputSchema: {
          type: 'object',
          properties: {
            page: { type: 'string' },
            port: { type: 'number' },
            mode: { type: 'string', enum: ['auto', 'embedded', 'browser'] },
            openBrowser: { type: 'boolean' },
          },
        },
        ...(tool._meta ? { _meta: tool._meta } : {}),
      }
    case 'scale_app_state':
      return {
        name: tool.name,
        description: 'Read live SCALE Dashboard MCP App state',
        inputSchema: {
          type: 'object',
          properties: { projectDir: { type: 'string' } },
        },
        ...(tool._meta ? { _meta: tool._meta } : {}),
      }
    case 'scale_app_action':
      return {
        name: tool.name,
        description: 'Run interactive SCALE Dashboard MCP App action (search full schema on demand)',
        inputSchema: {
          type: 'object',
          properties: {
            action: { type: 'string' },
            projectDir: { type: 'string' },
          },
          additionalProperties: true,
          required: ['action'],
        },
        ...(tool._meta ? { _meta: tool._meta } : {}),
      }
    default:
      return tool
  }
}

export function buildSlimMcpTools(allTools: readonly MCPTool[]): MCPTool[] {
  const byName = new Map<string, MCPTool>()
  for (const tool of allTools) {
    byName.set(tool.name, tool)
  }

  const pinned: MCPTool[] = []
  for (const name of PINNED_CORE_TOOL_NAMES) {
    const found = byName.get(name)
    if (found) {
      pinned.push(compactPinnedTool(found))
    }
  }

  return [...pinned, SCALE_TOOL_SEARCH_SCHEMA, SCALE_TOOL_DISPATCH_SCHEMA]
}

// ============================================================================
// Bilingual (EN + ZH) Synonym Expansion & Search
// ============================================================================

const BILINGUAL_SYNONYMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  // Artifacts & FSM
  ['产物', ['artifact', 'scale', 'create', 'spec', 'plan', 'list', 'show']],
  ['制品', ['artifact', 'scale', 'create', 'list', 'show']],
  ['规范', ['spec', 'artifact', 'scale_create']],
  ['缺陷', ['defect', 'artifact', 'scale_create']],
  ['创建', ['create', 'new', 'task_create', 'scale_create', 'media_create_task']],
  ['新建', ['create', 'new', 'scale_create', 'task_create']],
  ['流转', ['transition', 'fsm', 'action', 'scale_transition']],
  ['状态', ['status', 'state', 'task_status', 'scale_app_state', 'scale_transition']],
  ['列表', ['list', 'scale_list', 'media_list_tasks', 'skill_hub_list', 'capability_list']],
  ['详情', ['show', 'get', 'scale_show', 'media_get_task']],
  ['可用动作', ['available', 'actions', 'fsm', 'scale_available_actions']],

  // Tasks & Agent OS
  ['任务', ['task', 'task_create', 'task_start', 'task_status', 'task_checkpoint', 'task_resume', 'complete_task']],
  ['检查点', ['checkpoint', 'task_checkpoint', 'resume']],
  ['断点', ['checkpoint', 'resume', 'task_checkpoint', 'task_resume']],
  ['恢复', ['resume', 'recover', 'task_resume', 'media_recover_tasks']],
  ['续跑', ['resume', 'checkpoint', 'task_resume']],
  ['完成', ['complete', 'complete_task', 'done']],

  // Media
  ['媒体', ['media', 'image', 'video', 'speech', 'storyboard', 'render', 'export']],
  ['图片', ['image', 'media_generate_image', 'media_create_task', 'media']],
  ['图像', ['image', 'media_generate_image', 'media']],
  ['生图', ['image', 'generate', 'media_generate_image']],
  ['画图', ['image', 'generate', 'media_generate_image']],
  ['视频', ['video', 'storyboard', 'render', 'media_create_task', 'media']],
  ['语音', ['speech', 'voice', 'audio', 'media_create_task', 'media']],
  ['音频', ['speech', 'audio', 'media_create_task', 'media']],
  ['配音', ['speech', 'voice', 'media']],
  ['分镜', ['storyboard', 'media_validate_storyboard', 'media_render_storyboard', 'media']],
  ['渲染', ['render', 'storyboard', 'media_render_storyboard', 'media']],
  ['导出', ['export', 'media_create_task', 'media']],
  ['成本', ['cost', 'estimate', 'media_estimate_cost']],
  ['费用', ['cost', 'estimate', 'media_estimate_cost']],
  ['估价', ['cost', 'estimate', 'media_estimate_cost']],
  ['供应商', ['provider', 'providers', 'media_list_providers']],
  ['审批', ['approval', 'approvals', 'approve', 'media_list_approvals', 'cortex_promotion_approve']],
  ['证据', ['evidence', 'media_get_evidence', 'complete_task']],
  ['重试', ['retry', 'media_retry_task']],
  ['取消', ['cancel', 'media_cancel_task']],

  // Fast Local Batch Tools
  ['批量', ['batch', 'scale_fast_batch', 'read_ranges', 'search', 'outline']],
  ['读取', ['read', 'read_ranges', 'batch', 'scale_fast_batch']],
  ['文件', ['file', 'files', 'read_ranges', 'batch', 'scale_fast_batch', 'outline']],
  ['搜索', ['search', 'grep', 'query', 'scale_fast_batch', 'skill_market_search']],
  ['查找', ['search', 'grep', 'find', 'scale_fast_batch']],
  ['检索', ['search', 'query', 'scale_fast_batch']],
  ['大纲', ['outline', 'symbol', 'symbols', 'scale_fast_batch']],
  ['符号', ['outline', 'symbol', 'symbols', 'scale_fast_batch', 'scale_detect_changes']],
  ['代码', ['code', 'outline', 'review', 'intelligence', 'scale_fast_batch']],

  // Code Intelligence & Review
  ['变更', ['change', 'changes', 'diff', 'detect', 'scale_detect_changes']],
  ['改动', ['change', 'changes', 'diff', 'scale_detect_changes']],
  ['影响面', ['blast', 'radius', 'changes', 'review', 'scale_detect_changes', 'scale_review_context']],
  ['审查', ['review', 'audit', 'scale_review_context', 'delegation_review']],
  ['评审', ['review', 'scale_review_context', 'delegation_review']],
  ['代码图谱', ['graph', 'intelligence', 'code', 'scale_code_intelligence_status', 'scale_review_context']],

  // Shell
  ['命令', ['shell', 'command', 'shell_run', 'shell_plan']],
  ['终端', ['shell', 'command', 'shell_run', 'shell_plan']],
  ['执行', ['run', 'exec', 'shell_run', 'action']],

  // Skills & Capabilities
  ['技能', ['skill', 'skills', 'skill_hub_list', 'skill_market_search', 'skill_compose_workflow']],
  ['市场', ['market', 'skill_market_search']],
  ['工作流', ['workflow', 'compose', 'dag', 'skill_compose_workflow']],
  ['编排', ['compose', 'workflow', 'delegate', 'delegation_delegate', 'skill_compose_workflow']],
  ['能力', ['capability', 'capabilities', 'capability_list', 'capability_map']],

  // Prompt Workbench
  ['提示词', ['prompt', 'workbench', 'align', 'reframe', 'sharpen', 'scale_prompt_workbench']],
  ['对齐', ['align', 'prompt', 'scale_prompt_workbench']],
  ['升维', ['reframe', 'prompt', 'scale_prompt_workbench']],
  ['打磨', ['sharpen', 'prompt', 'scale_prompt_workbench']],
  ['审计', ['audit', 'rules', 'rules_audit', 'scale_prompt_workbench']],
  ['模板', ['template', 'catalog', 'prompt', 'scale_prompt_workbench']],

  // Delegation / Cortex / Bridge / Dashboard
  ['委派', ['delegate', 'delegation', 'delegation_delegate', 'delegation_review']],
  ['多智能体', ['multi', 'agent', 'delegation', 'delegation_delegate']],
  ['进化', ['cortex', 'promotion', 'evolve', 'cortex_promotion_propose', 'cortex_promotion_approve']],
  ['晋升', ['promotion', 'cortex', 'cortex_promotion_propose', 'cortex_promotion_approve']],
  ['影子', ['shadow', 'cortex', 'cortex_promotion_hit', 'cortex_promotion_propose']],
  ['规则', ['rule', 'rules', 'cortex', 'audit', 'scale_prompt_workbench']],
  ['桥接', ['bridge', 'connector', 'bridge_register', 'bridge_heartbeat']],
  ['心跳', ['heartbeat', 'bridge', 'bridge_heartbeat']],
  ['面板', ['dashboard', 'app', 'ui', 'scale_open_dashboard', 'scale_app_state']],
  ['仪表盘', ['dashboard', 'scale_open_dashboard', 'scale_app_state']],
  ['统计', ['stats', 'statistics', 'scale_stats']],
  ['上下文', ['context', 'scale_context', 'scale_review_context']],

  // Common English synonyms
  ['grep', ['search', 'scale_fast_batch']],
  ['rg', ['search', 'scale_fast_batch']],
  ['ripgrep', ['search', 'scale_fast_batch']],
  ['diff', ['changes', 'detect', 'scale_detect_changes']],
  ['picture', ['image', 'media_generate_image']],
  ['photo', ['image', 'media_generate_image']],
  ['audio', ['speech', 'media_create_task']],
  ['tts', ['speech', 'media_create_task']],
  ['cmd', ['shell', 'command', 'shell_run', 'shell_plan']],
  ['bash', ['shell', 'command', 'shell_run']],
  ['ast', ['outline', 'symbol', 'scale_fast_batch']],
]

function splitIdentifierTokens(raw: string): string[] {
  const expanded = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./:]+/g, ' ')
    .toLowerCase()
  return expanded
    .split(/[^a-z0-9\u4e00-\u9fff]+/u)
    .map(t => t.trim())
    .filter(Boolean)
}

function extractSchemaParamText(inputSchema: Record<string, unknown>): {
  paramNames: string[]
  paramDescriptions: string[]
  requiredParams: string[]
} {
  const properties =
    inputSchema.properties && typeof inputSchema.properties === 'object' && !Array.isArray(inputSchema.properties)
      ? (inputSchema.properties as Record<string, unknown>)
      : {}
  const paramNames: string[] = []
  const paramDescriptions: string[] = []
  for (const [key, value] of Object.entries(properties)) {
    paramNames.push(key)
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const propObj = value as Record<string, unknown>
      if (typeof propObj.description === 'string') {
        paramDescriptions.push(propObj.description)
      }
      if (Array.isArray(propObj.enum)) {
        for (const item of propObj.enum) {
          if (typeof item === 'string') paramDescriptions.push(item)
        }
      }
    }
  }
  const requiredParams = Array.isArray(inputSchema.required)
    ? inputSchema.required.filter((item): item is string => typeof item === 'string')
    : []
  return { paramNames, paramDescriptions, requiredParams }
}

function expandQueryTerms(rawQuery: string): {
  rawLower: string
  baseTerms: string[]
  expandedTerms: string[]
} {
  const rawLower = rawQuery.trim().toLowerCase()
  const baseTerms = splitIdentifierTokens(rawLower)
  const expandedSet = new Set<string>(baseTerms)

  for (const [key, synonyms] of BILINGUAL_SYNONYMS) {
    if (rawLower.includes(key) || baseTerms.includes(key)) {
      for (const syn of synonyms) {
        expandedSet.add(syn.toLowerCase())
        for (const part of splitIdentifierTokens(syn)) {
          expandedSet.add(part)
        }
      }
    }
  }

  return {
    rawLower,
    baseTerms,
    expandedTerms: Array.from(expandedSet),
  }
}

export function searchMcpTools(
  allTools: readonly MCPTool[],
  options: { query?: string; limit?: number } = {},
): McpToolSearchResult {
  const query = typeof options.query === 'string' ? options.query.trim() : ''
  const limit =
    typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0
      ? Math.min(25, Math.floor(options.limit))
      : 5

  if (!query || query === '*') {
    const sliced = allTools.slice(0, limit).map(tool => {
      const { requiredParams } = extractSchemaParamText(tool.inputSchema)
      return {
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        score: 1,
        matchedTerms: [],
        requiredParams,
        inputSchema: tool.inputSchema,
      }
    })
    return {
      query,
      totalRegistered: allTools.length,
      returned: sliced.length,
      matches: sliced,
    }
  }

  const { rawLower, baseTerms, expandedTerms } = expandQueryTerms(query)
  const scored: McpToolSearchMatch[] = []

  for (const tool of allTools) {
    const nameLower = tool.name.toLowerCase()
    const nameTokens = new Set(splitIdentifierTokens(tool.name))
    const titleLower = (tool.title ?? '').toLowerCase()
    const descLower = tool.description.toLowerCase()
    const { paramNames, paramDescriptions, requiredParams } = extractSchemaParamText(tool.inputSchema)
    const paramNameTokens = new Set(paramNames.flatMap(splitIdentifierTokens))
    const paramTextLower = `${paramNames.join(' ')} ${paramDescriptions.join(' ')}`.toLowerCase()

    let score = 0
    const matched = new Set<string>()

    if (nameLower === rawLower) {
      score += 100
      matched.add(tool.name)
    } else if (nameLower.includes(rawLower) && rawLower.length >= 2) {
      score += 45
      matched.add(rawLower)
    }

    for (const term of expandedTerms) {
      if (term.length < 2) continue
      const isDirect = baseTerms.includes(term)
      const weightBoost = isDirect ? 1.25 : 1

      if (nameLower === term) {
        score += 50 * weightBoost
        matched.add(term)
      } else if (nameTokens.has(term)) {
        score += 18 * weightBoost
        matched.add(term)
      } else if (nameLower.includes(term)) {
        score += 12 * weightBoost
        matched.add(term)
      }

      if (titleLower && titleLower.includes(term)) {
        score += 10 * weightBoost
        matched.add(term)
      }

      if (descLower.includes(term)) {
        score += 8 * weightBoost
        matched.add(term)
      }

      if (paramNameTokens.has(term)) {
        score += 7 * weightBoost
        matched.add(term)
      } else if (paramTextLower.includes(term)) {
        score += 4 * weightBoost
        matched.add(term)
      }
    }

    if (score > 0) {
      scored.push({
        name: tool.name,
        ...(tool.title ? { title: tool.title } : {}),
        description: tool.description,
        score: Number(score.toFixed(2)),
        matchedTerms: Array.from(matched),
        requiredParams,
        inputSchema: tool.inputSchema,
      })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  const top = scored.slice(0, limit)

  return {
    query,
    totalRegistered: allTools.length,
    returned: top.length,
    matches: top,
  }
}

// ============================================================================
// Schema Token Measurement
// ============================================================================

export function measureMcpSchemaTokens(tools: readonly MCPTool[]): McpSchemaTokenMetrics {
  const serialized = JSON.stringify(tools)
  const bytes = Buffer.byteLength(serialized, 'utf8')
  const chars = serialized.length
  const estimatedTokens = estimateTokens(serialized)
  const perTool = tools.map(tool => {
    const raw = JSON.stringify(tool)
    return {
      name: tool.name,
      bytes: Buffer.byteLength(raw, 'utf8'),
      estimatedTokens: estimateTokens(raw),
    }
  })

  return {
    toolCount: tools.length,
    bytes,
    chars,
    estimatedTokens,
    perTool,
  }
}

export function compareMcpSchemaProfiles(
  fullTools: readonly MCPTool[],
  slimTools: readonly MCPTool[],
): McpProfileComparison {
  const full = measureMcpSchemaTokens(fullTools)
  const slim = measureMcpSchemaTokens(slimTools)
  const savedBytes = Math.max(0, full.bytes - slim.bytes)
  const savedTokens = Math.max(0, full.estimatedTokens - slim.estimatedTokens)
  const savedRatio = full.estimatedTokens > 0
    ? Number((savedTokens / full.estimatedTokens).toFixed(4))
    : 0
  const savedPercent = Number((savedRatio * 100).toFixed(2))

  return {
    full,
    slim,
    savedBytes,
    savedTokens,
    savedRatio,
    savedPercent,
  }
}
