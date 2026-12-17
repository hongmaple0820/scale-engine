import type { Context } from 'hono'
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { basename, extname, isAbsolute, join, relative, resolve } from 'node:path'
import type { MemoryReviewAction } from '../memory/MemoryBrain.js'
import type { ExecutionEventType } from '../runtime/ExecutionLedger.js'
import type { RuntimeEvidenceStatus } from '../runtime/RuntimeEvidenceLedger.js'
import type { SkillTaskLevel } from '../skills/routing/index.js'
import { SUPPORTED_AGENTS } from '../adapters/index.js'
import type {
  AgentOsBridgeKind,
  AgentOsCompletionOutcome,
  AgentOsTaskLevel,
  AgentOsTaskStatus,
} from '../os/index.js'
import type {
  DashboardAgentConnectConfig,
  DashboardAgentConnectConfigSummary,
  DashboardAgentOsAcceptanceReport,
  DashboardAgentOsAcceptanceStep,
  DashboardBridgeSession,
  DashboardCapabilityReport,
  DashboardConnectorChannel,
  DashboardConnectorWorkflowReport,
  DashboardDataSourceSignal,
  DashboardDataSourceStatus,
  DashboardDocumentSummary,
  DashboardDocumentTreeNode,
  DashboardFeishuRouteConfig,
  DashboardIntegrationProviderReport,
  DashboardKnowledgeGraphEdge,
  DashboardKnowledgeGraphNode,
  DashboardKnowledgeProviderConfig,
  DashboardKnowledgeProviderSummary,
  DashboardProjectSummary,
  DashboardPromptSource,
} from './DashboardServer.js'

const MEMORY_REVIEW_ACTIONS = ['approve', 'reject', 'stale', 'restore'] as const

export function normalizeProjectSummary(input: Partial<DashboardProjectSummary> & {
  projectDir: string
  scaleDir: string
}): DashboardProjectSummary {
  const projectDir = resolve(input.projectDir)
  const scaleDir = resolve(input.scaleDir)
  const name = input.name?.trim() || basename(projectDir) || 'project'
  return {
    id: input.id?.trim() || safeProjectId(name),
    name,
    projectDir,
    scaleDir,
    url: input.url,
    current: input.current,
  }
}

export function normalizeProjectList(
  projects: DashboardProjectSummary[] | undefined,
  currentProject: DashboardProjectSummary,
): DashboardProjectSummary[] {
  const input = projects && projects.length > 0 ? projects : [currentProject]
  const seen = new Set<string>()
  const normalized: DashboardProjectSummary[] = []
  for (const project of input) {
    const item = normalizeProjectSummary({
      ...project,
      current: project.id === currentProject.id || project.projectDir === currentProject.projectDir,
    })
    let id = item.id
    let suffix = 2
    while (seen.has(id)) id = `${item.id}-${suffix++}`
    seen.add(id)
    normalized.push({ ...item, id })
  }
  if (!normalized.some(project => project.current)) {
    normalized.unshift(currentProject)
  }
  return normalized.map(project => ({ ...project, current: project.projectDir === currentProject.projectDir }))
}

export function stringifyCommandOutput(value: string | Buffer | null | undefined): string {
  if (!value) return ''
  return typeof value === 'string' ? value : value.toString('utf8')
}

export function summarizeCommandOutputForReport(value: string | Buffer | null | undefined, limit = 2000): string | undefined {
  const normalized = stringifyCommandOutput(value)
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
  if (!normalized) return undefined
  const parsed = parseJsonObject(normalized)
  if (parsed) {
    const parts: string[] = []
    if (typeof parsed.ok === 'boolean') parts.push(`ok=${parsed.ok}`)
    if (Array.isArray(parsed.skills)) {
      const names = parsed.skills
        .map(item => isRecordValue(item) ? normalizeSingleLine(item.name, '') : '')
        .filter(Boolean)
      parts.push(`skills=${names.length}`)
      if (names.length > 0) parts.push(`sample=${names.slice(0, 8).join(', ')}`)
    }
    if (Array.isArray(parsed.checks)) {
      const checks = parsed.checks
        .map(item => {
          if (!isRecordValue(item)) return ''
          const name = normalizeSingleLine(item.name, '')
          const status = normalizeSingleLine(item.status, '')
          return name && status ? `${name}:${status}` : ''
        })
        .filter(Boolean)
      if (checks.length > 0) parts.push(`checks=${checks.join(', ')}`)
    }
    if (isRecordValue(parsed._notice)) parts.push('notice=true')
    if (parts.length > 0) return parts.join('; ')
  }
  const safe = normalized
    .replace(/["\\]/g, "'")
    .replace(/[^\t\n\r\x20-\x7E\u0080-\uFFFF]/g, '')
  if (safe.length <= limit) return safe
  return `[truncated to last ${limit} chars]\n${safe.slice(-limit)}`
}

export function argsToCommand(command: string, args: string[]): string {
  return [command, ...args].map(part => /^[a-z0-9_./:@=-]+$/i.test(part) ? part : `"${part.replace(/"/g, '\\"')}"`).join(' ')
}

export function agentPlatformName(id: string): string {
  const names: Record<string, string> = {
    'claude-code': 'Claude Code',
    codex: 'OpenAI Codex',
    opencode: 'OpenCode',
    cursor: 'Cursor',
    gemini: 'Gemini CLI',
    openclaw: 'OpenClaw',
    hermes: 'Hermes',
    trae: 'Trae',
    workbuddy: 'WorkBuddy',
    zcode: 'ZCode',
    vsc: 'VS Code/VSC',
    qcoder: 'QCoder',
    'deepseek-tui': 'DeepSeek TUI',
    aider: 'Aider',
    windsurf: 'Windsurf',
    kimi: 'Kimi',
    doubao: 'Doubao',
    kiro: 'Kiro',
    qoder: 'Qoder',
    jcode: 'JCode',
    cline: 'Cline',
    kilocode: 'Kilo Code',
    antigravity: 'Antigravity',
  }
  return names[id] ?? id
}

export function agentPlatformPaths(projectDir: string, id: string): Array<{ kind: 'settings' | 'knowledge'; path: string; relative: string }> {
  const pair = (settings: string, knowledge: string) => [
    { kind: 'settings' as const, relative: settings, path: join(projectDir, settings) },
    { kind: 'knowledge' as const, relative: knowledge, path: join(projectDir, knowledge) },
  ]
  const genericSettings = `.${id}/settings.json`
  const genericKnowledge = 'AGENTS.md'
  const mapping: Record<string, Array<{ kind: 'settings' | 'knowledge'; path: string; relative: string }>> = {
    'claude-code': pair('.claude/settings.json', 'CLAUDE.md'),
    codex: pair('.codex/hooks.json', 'AGENTS.md'),
    opencode: pair('.opencode/hooks.json', 'AGENTS.md'),
    cursor: pair('.cursor/settings.json', '.cursorrules'),
    gemini: pair('.gemini/settings.json', 'GEMINI.md'),
    openclaw: pair('.openclaw/settings.json', 'AGENTS.md'),
    hermes: pair('.hermes/settings.json', '.hermes.md'),
    trae: pair('.trae/settings.json', 'TRAE.md'),
    workbuddy: pair('.workbuddy/settings.json', 'WORKBUDDY.md'),
    zcode: pair('.zcode/config.json', 'AGENTS.md'),
    vsc: pair('.vscode/scale.json', 'VSC.md'),
    qcoder: pair('.qwen/settings.json', 'QWEN.md'),
    'deepseek-tui': pair('.deepseek/config.toml', '.deepseek/instructions.md'),
    aider: pair('.aider.conf.yml', 'AIDER.md'),
    windsurf: pair('.windsurf/settings.json', '.windsurf/rules.md'),
    kimi: pair('.kimi/settings.json', '.kimi/rules.md'),
    doubao: pair('.doubao/settings.json', '.doubao/rules.md'),
    kiro: pair('.kiro/settings.json', '.kiro/rules/SCALE.md'),
    qoder: pair('.qoder/settings.json', '.qoder/rules/SCALE.md'),
    jcode: pair('.jcode/settings.json', 'JCODE.md'),
    cline: pair('.cline/settings.json', '.clinerules/SCALE.md'),
    kilocode: pair('.kilocode/settings.json', 'AGENTS.md'),
    antigravity: pair('.agents/hooks.json', '.agents/rules/SCALE.md'),
  }
  return mapping[id] ?? pair(genericSettings, genericKnowledge)
}

export const CONNECTOR_PROVIDER_PRESETS: DashboardConnectorWorkflowReport['providerPresets'] = [
  {
    id: 'minimax',
    name: 'MiniMax',
    tier: 1,
    agents: ['claude-code', 'codex', 'opencode'],
    models: ['MiniMax-M3', 'MiniMax-M3-highspeed', 'MiniMax-M2.7'],
    features: ['1M context', 'OpenAI-compatible', 'Anthropic-compatible', 'multimodal'],
    authFields: ['baseUrl', 'apiKey', 'model'],
    source: 'cc-connect provider preset model',
  },
  {
    id: 'aigocode',
    name: 'AIGoCode',
    tier: 2,
    agents: ['claude-code', 'codex', 'gemini', 'opencode'],
    models: ['claude-sonnet', 'gpt-codex', 'gemini-pro'],
    features: ['Claude Code', 'Codex', 'Gemini', 'relay API'],
    authFields: ['baseUrl', 'apiKey', 'model'],
    source: 'cc-connect provider preset model',
  },
  {
    id: 'aihubmix',
    name: 'AIHubMix',
    tier: 2,
    agents: ['claude-code', 'codex', 'gemini', 'opencode'],
    models: ['claude', 'gpt', 'gemini', 'qwen', 'deepseek'],
    features: ['multi-format API', 'high concurrency', 'global model catalog'],
    authFields: ['baseUrl', 'apiKey', 'model'],
    source: 'cc-connect provider preset model',
  },
  {
    id: 'dmxapi',
    name: 'DMXAPI',
    tier: 2,
    agents: ['claude-code', 'codex', 'opencode'],
    models: ['claude', 'gpt', 'gemini'],
    features: ['model relay', 'enterprise billing', 'OpenAI-compatible'],
    authFields: ['baseUrl', 'apiKey', 'model'],
    source: 'cc-connect provider preset model',
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow',
    tier: 2,
    agents: ['codex', 'opencode', 'gemini'],
    models: ['qwen', 'deepseek', 'multimodal'],
    features: ['China-friendly API', 'multimodal', 'pay as you go'],
    authFields: ['baseUrl', 'apiKey', 'model'],
    source: 'cc-connect provider preset model',
  },
]

export const CONNECTOR_SKILL_PRESETS: DashboardConnectorWorkflowReport['skillPresets'] = [
  {
    id: 'gbrain-memory',
    name: 'gbrain local memory',
    required: true,
    defaultInstall: true,
    category: 'memory',
    reason: 'Persistent local memory is mandatory for full remote-agent workflow recall and summaries.',
  },
  {
    id: 'find-skills',
    name: 'Find Skills',
    required: true,
    defaultInstall: true,
    category: 'skill-discovery',
    reason: 'Agents must be able to discover missing third-party capabilities instead of leaving setup incomplete.',
  },
  {
    id: 'feishu-card',
    name: 'Feishu card rendering',
    required: false,
    defaultInstall: true,
    category: 'message-channel',
    reason: 'Rich mobile cards make approvals, task completion, and summaries easier to review from Feishu.',
  },
  {
    id: 'feishu-doc-reader',
    name: 'Feishu document reader',
    required: false,
    defaultInstall: true,
    category: 'knowledge-provider',
    reason: 'Remote coding needs external docs and Feishu wiki/doc context as first-class retrieval inputs.',
  },
  {
    id: 'hookify-rules',
    name: 'Hook rules',
    required: true,
    defaultInstall: true,
    category: 'loop-engineering',
    reason: 'Hooks drive permission notices, long-task completion pushes, context summary cards, and daemon health loops.',
  },
  {
    id: 'configure-notifications',
    name: 'Notification setup',
    required: true,
    defaultInstall: true,
    category: 'message-channel',
    reason: 'Agent tasks must push permission, failure, completion, and review events to mobile channels.',
  },
]

export function defaultAgentConnectConfig(project: DashboardProjectSummary, dashboardPort = 3210): DashboardAgentConnectConfig {
  return {
    version: 1,
    enabled: false,
    managementApi: {
      enabled: false,
      host: '127.0.0.1',
      port: 9820,
      hasToken: false,
      corsOrigins: [`http://127.0.0.1:${dashboardPort}`],
    },
    bridge: {
      enabled: false,
      host: '127.0.0.1',
      port: 9810,
      path: '/bridge/ws',
      hasToken: false,
      allowPlatforms: ['feishu', 'bridge-custom'],
      defaultProjectId: project.id,
      protocolVersion: 1,
    },
    webhook: {
      enabled: false,
      path: '/agent-connect/webhook',
      hasToken: false,
    },
    automation: {
      cronEnabled: false,
      heartbeatEnabled: false,
      heartbeatIntervalMins: 30,
      maxTurnTimeMins: 0,
      resetOnIdleMins: 30,
      longTaskNotifications: true,
    },
    updatedAt: Date.now(),
  }
}

export function normalizeAgentConnectConfig(
  input: unknown,
  project: DashboardProjectSummary,
  previous?: DashboardAgentConnectConfig,
): DashboardAgentConnectConfig {
  const source = isRecordValue(input) ? input : {}
  const fallback = previous ?? defaultAgentConnectConfig(project)
  const managementSource = isRecordValue(source.managementApi) ? source.managementApi : {}
  const bridgeSource = isRecordValue(source.bridge) ? source.bridge : {}
  const webhookSource = isRecordValue(source.webhook) ? source.webhook : {}
  const automationSource = isRecordValue(source.automation) ? source.automation : {}
  const managementToken = normalizeOptionalSingleLine(managementSource.token)
  const bridgeToken = normalizeOptionalSingleLine(bridgeSource.token)
  const webhookToken = normalizeOptionalSingleLine(webhookSource.token)
  const allowPlatforms = toStringArray(bridgeSource.allowPlatforms).length > 0
    ? toStringArray(bridgeSource.allowPlatforms)
    : fallback.bridge.allowPlatforms
  const corsOrigins = toStringArray(managementSource.corsOrigins).length > 0
    ? toStringArray(managementSource.corsOrigins)
    : fallback.managementApi.corsOrigins
  return {
    version: 1,
    enabled: normalizeBoolean(source.enabled, fallback.enabled),
    managementApi: {
      enabled: normalizeBoolean(managementSource.enabled, fallback.managementApi.enabled),
      host: normalizeHost(managementSource.host, fallback.managementApi.host),
      port: normalizePort(managementSource.port, fallback.managementApi.port),
      hasToken: Boolean(managementToken) || normalizeBoolean(managementSource.hasToken, fallback.managementApi.hasToken),
      tokenMasked: managementToken ? maskSecret(managementToken) : normalizeOptionalSingleLine(managementSource.tokenMasked) ?? fallback.managementApi.tokenMasked,
      corsOrigins,
    },
    bridge: {
      enabled: normalizeBoolean(bridgeSource.enabled, fallback.bridge.enabled),
      host: normalizeHost(bridgeSource.host, fallback.bridge.host),
      port: normalizePort(bridgeSource.port, fallback.bridge.port),
      path: normalizeUrlPath(bridgeSource.path, fallback.bridge.path),
      hasToken: Boolean(bridgeToken) || normalizeBoolean(bridgeSource.hasToken, fallback.bridge.hasToken),
      tokenMasked: bridgeToken ? maskSecret(bridgeToken) : normalizeOptionalSingleLine(bridgeSource.tokenMasked) ?? fallback.bridge.tokenMasked,
      allowPlatforms,
      defaultProjectId: normalizeSingleLine(bridgeSource.defaultProjectId, project.id),
      protocolVersion: 1,
    },
    webhook: {
      enabled: normalizeBoolean(webhookSource.enabled, fallback.webhook.enabled),
      path: normalizeUrlPath(webhookSource.path, fallback.webhook.path),
      hasToken: Boolean(webhookToken) || normalizeBoolean(webhookSource.hasToken, fallback.webhook.hasToken),
      tokenMasked: webhookToken ? maskSecret(webhookToken) : normalizeOptionalSingleLine(webhookSource.tokenMasked) ?? fallback.webhook.tokenMasked,
    },
    automation: {
      cronEnabled: normalizeBoolean(automationSource.cronEnabled, fallback.automation.cronEnabled),
      heartbeatEnabled: normalizeBoolean(automationSource.heartbeatEnabled, fallback.automation.heartbeatEnabled),
      heartbeatIntervalMins: parsePositiveIntFromUnknown(automationSource.heartbeatIntervalMins, fallback.automation.heartbeatIntervalMins),
      maxTurnTimeMins: parseNonNegativeIntFromUnknown(automationSource.maxTurnTimeMins, fallback.automation.maxTurnTimeMins),
      resetOnIdleMins: parseNonNegativeIntFromUnknown(automationSource.resetOnIdleMins, fallback.automation.resetOnIdleMins),
      longTaskNotifications: normalizeBoolean(automationSource.longTaskNotifications, fallback.automation.longTaskNotifications),
    },
    updatedAt: Date.now(),
  }
}

export function normalizeBridgeSession(input: unknown, project: DashboardProjectSummary): DashboardBridgeSession | null {
  if (!isRecordValue(input)) return null
  const id = normalizeOptionalSingleLine(input.id)
  const agentSessionId = normalizeOptionalSingleLine(input.agentSessionId)
  if (!id || !agentSessionId) return null
  return {
    id,
    projectId: normalizeSingleLine(input.projectId, project.id),
    projectName: normalizeSingleLine(input.projectName, project.name),
    platform: normalizeSingleLine(input.platform, 'bridge-custom'),
    agentPlatformId: normalizeSingleLine(input.agentPlatformId, normalizeSingleLine(input.platformId, 'codex')),
    agentSessionId,
    scope: normalizeBridgeScope(input.scope),
    user: normalizeSingleLine(input.user, 'remote-user'),
    title: normalizeSingleLine(input.title, agentSessionId),
    active: normalizeBoolean(input.active, false),
    capabilities: toStringArray(input.capabilities),
    createdAt: parseNonNegativeIntFromUnknown(input.createdAt, Date.now()),
    updatedAt: parseNonNegativeIntFromUnknown(input.updatedAt, Date.now()),
    lastSeenAt: parseNonNegativeIntFromUnknown(input.lastSeenAt, 0) || undefined,
  }
}

export function normalizeBridgeScope(value: unknown): DashboardBridgeSession['scope'] {
  const normalized = String(value ?? 'user').trim().toLowerCase()
  return normalized === 'chat' || normalized === 'thread' || normalized === 'project' || normalized === 'user'
    ? normalized
    : 'user'
}

export function normalizeBridgeMessageText(input: Record<string, unknown>): string {
  const direct = firstString(input.text, input.message)
  if (direct) return direct
  const content = isRecordValue(input.content) ? input.content : {}
  const contentText = firstString(content.text, content.message)
  if (contentText) return contentText
  const event = isRecordValue(input.event) ? input.event : {}
  const eventText = firstString(event.text, event.message)
  if (eventText) return eventText
  return ''
}

export function sanitizeBridgePayload(payload: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {}
  const secretKeys = new Set(['token', 'secret', 'authorization', 'password', 'webhooksecret'])
  for (const [key, value] of Object.entries(payload)) {
    if (secretKeys.has(key.toLowerCase())) {
      sanitized[key] = '***'
      continue
    }
    sanitized[key] = value
  }
  return sanitized
}

export function buildAgentConnectConfigSummary(
  config: DashboardAgentConnectConfig,
  configPath: string,
  warnings: string[] = [],
): DashboardAgentConnectConfigSummary {
  const missing: string[] = []
  if (!config.enabled) missing.push('Agent Connect workflow is disabled.')
  if (config.managementApi.enabled && !config.managementApi.hasToken) missing.push('Management API requires a token before remote control is allowed.')
  if (config.bridge.enabled && !config.bridge.hasToken) missing.push('Bridge requires a token before adapters can connect.')
  if (config.bridge.enabled && config.bridge.allowPlatforms.length === 0) missing.push('Bridge has no allowed adapter platforms.')
  if (config.webhook.enabled && !config.webhook.hasToken) missing.push('Webhook endpoint requires a token before external triggers are accepted.')
  const endpoints = {
    managementApi: `http://${config.managementApi.host}:${config.managementApi.port}/api/v1`,
    bridgeWebSocket: `ws://${config.bridge.host}:${config.bridge.port}${config.bridge.path}`,
    webhook: `http://${config.managementApi.host}:${config.managementApi.port}${config.webhook.path}`,
  }
  const configured = config.enabled
    && (!config.managementApi.enabled || config.managementApi.hasToken)
    && (!config.bridge.enabled || (config.bridge.hasToken && config.bridge.allowPlatforms.length > 0))
    && (!config.webhook.enabled || config.webhook.hasToken)
  return {
    ...config,
    configPath,
    configured,
    endpoints,
    commands: [
      'scale dashboard daemon ensure --dir .',
      'GET /api/integrations/agent-connect',
      'PUT /api/integrations/agent-connect',
      'GET /api/agent-control',
    ],
    warnings: [...warnings, ...missing],
  }
}

export function buildConnectorChannelCatalog(
  config: DashboardAgentConnectConfigSummary,
  feishuProvider?: DashboardIntegrationProviderReport,
): DashboardConnectorChannel[] {
  const feishuWarnings = feishuProvider?.warnings ?? []
  const feishuConfiguredRoutes = feishuProvider?.routeConfigs?.filter(route => route.configured).length ?? 0
  const bridgeStatus: DashboardDataSourceStatus = config.bridge.enabled
    ? config.bridge.hasToken && config.bridge.allowPlatforms.length > 0 ? 'ready' : 'partial'
    : 'missing'
  const channel = (
    item: Omit<DashboardConnectorChannel, 'status' | 'warnings'> & {
      status?: DashboardDataSourceStatus
      warnings?: string[]
    },
  ): DashboardConnectorChannel => ({
    ...item,
    status: item.status ?? 'missing',
    warnings: item.warnings ?? [],
  })
  return [
    channel({
      id: 'dashboard-local',
      name: 'Dashboard local chat',
      status: 'ready',
      transport: ['REST', 'local queue'],
      publicUrlRequired: 'no',
      configScope: 'session',
      sessionScope: 'project',
      capabilities: ['text', 'model-switch', 'mode-switch', 'inbox', 'reply'],
      authModes: [{ id: 'local', label: 'Local dashboard', description: 'Uses the local dashboard session and Agent Control queue.', fields: ['sessionId'], sensitive: false }],
      defaultSetup: ['Open Dashboard > Agents and create a session.'],
      notes: ['Use this when no external message platform is configured.'],
      recommended: true,
    }),
    channel({
      id: 'feishu',
      name: 'Feishu/Lark',
      status: feishuProvider?.status ?? 'missing',
      transport: ['WebSocket', 'event consume', 'REST send'],
      publicUrlRequired: 'no',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'image', 'file', 'card', 'buttons', 'mentions', 'mobile-notification', 'command-intake'],
      authModes: [
        { id: 'cli-profile', label: 'lark-cli profile', description: 'Recommended machine profile login.', fields: ['profile'], sensitive: true, setupCommand: 'lark-cli auth login --recommend --no-wait' },
        { id: 'app-secret', label: 'App ID / Secret', description: 'Custom app credentials stored outside git.', fields: ['appId', 'appSecret'], sensitive: true, setupCommand: 'lark-cli config init --new --lang zh' },
        { id: 'qr', label: 'QR authorization', description: 'Interactive mobile/browser login.', fields: ['loginSession'], sensitive: true },
      ],
      defaultSetup: ['lark-cli config init --new --lang zh', 'lark-cli auth login --recommend --no-wait', 'Save one route per agent platform in Dashboard > Integrations.'],
      notes: [`Configured routes: ${feishuConfiguredRoutes}`],
      recommended: true,
      warnings: feishuWarnings,
    }),
    channel({
      id: 'wecom',
      name: 'WeCom',
      transport: ['WebSocket', 'Webhook'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'image', 'voice', 'file', 'mentions'],
      authModes: [{ id: 'app-secret', label: 'Corp/App secret', description: 'Corp ID, agent ID, secret, and callback token.', fields: ['corpId', 'agentId', 'secret', 'token', 'aesKey'], sensitive: true }],
      defaultSetup: ['Create a WeCom app, then map it to an agent platform route.'],
      notes: ['Webhook mode needs public URL; WebSocket mode can avoid public ingress.'],
      recommended: false,
    }),
    channel({
      id: 'dingtalk',
      name: 'DingTalk',
      transport: ['stream', 'Webhook'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'image', 'file', 'richText', 'mentions'],
      authModes: [{ id: 'app-secret', label: 'Client ID / Secret', description: 'DingTalk app credentials.', fields: ['clientId', 'clientSecret'], sensitive: true }],
      defaultSetup: ['Create a DingTalk app and bind callback/stream credentials.'],
      notes: ['Good fallback for China enterprise teams.'],
      recommended: false,
    }),
    channel({
      id: 'slack',
      name: 'Slack',
      transport: ['Socket Mode', 'Events API'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'thread',
      capabilities: ['text', 'file', 'thread', 'assistant-api', 'buttons'],
      authModes: [{ id: 'token', label: 'Bot/App tokens', description: 'Slack bot token and app token.', fields: ['botToken', 'appToken', 'signingSecret'], sensitive: true }],
      defaultSetup: ['Create Slack app, enable Socket Mode or Events API, then bind project route.'],
      notes: ['Thread session scope maps well to parallel agent tasks.'],
      recommended: false,
    }),
    channel({
      id: 'telegram',
      name: 'Telegram',
      transport: ['long-poll', 'Webhook'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'user',
      capabilities: ['text', 'image', 'file', 'audio', 'buttons'],
      authModes: [{ id: 'token', label: 'Bot token', description: 'BotFather token.', fields: ['token'], sensitive: true }],
      defaultSetup: ['Create Telegram bot and paste token into machine profile or secret store.'],
      notes: ['Webhook mode needs public URL; long-poll is simpler for local use.'],
      recommended: false,
    }),
    channel({
      id: 'discord',
      name: 'Discord',
      transport: ['Gateway', 'Interactions'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'thread',
      capabilities: ['text', 'file', 'thread', 'buttons', 'typing'],
      authModes: [{ id: 'token', label: 'Bot token', description: 'Discord bot token and intents.', fields: ['token', 'intents'], sensitive: true }],
      defaultSetup: ['Create Discord application, enable bot intents, and bind project route.'],
      notes: ['Thread isolation is useful for multi-agent project rooms.'],
      recommended: false,
    }),
    channel({
      id: 'matrix',
      name: 'Matrix',
      transport: ['sync API'],
      publicUrlRequired: 'no',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'encrypted-room', 'file', 'auto-join'],
      authModes: [{ id: 'token', label: 'Access token', description: 'Matrix homeserver access token.', fields: ['homeserver', 'accessToken', 'userId'], sensitive: true }],
      defaultSetup: ['Create Matrix account and generate a dedicated access token.'],
      notes: ['Works well for self-hosted collaboration rooms.'],
      recommended: false,
    }),
    channel({
      id: 'qq',
      name: 'QQ OneBot',
      transport: ['OneBot'],
      publicUrlRequired: 'no',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'image', 'file'],
      authModes: [{ id: 'token', label: 'OneBot token', description: 'NapCat/OneBot connection token.', fields: ['baseUrl', 'accessToken'], sensitive: true }],
      defaultSetup: ['Run a OneBot-compatible gateway and bind the base URL.'],
      notes: ['Unofficial bridge quality depends on the local gateway.'],
      recommended: false,
    }),
    channel({
      id: 'qqbot',
      name: 'QQ official bot',
      transport: ['Gateway', 'Interactions'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'inline-keyboard', 'mentions'],
      authModes: [{ id: 'app-secret', label: 'App ID / Secret', description: 'QQ bot app credentials.', fields: ['appId', 'appSecret', 'token'], sensitive: true }],
      defaultSetup: ['Create QQ bot, enable interaction intent, then bind route.'],
      notes: ['Use official bots when compliance matters.'],
      recommended: false,
    }),
    channel({
      id: 'weixin-ilink',
      name: 'Weixin ilink',
      transport: ['ilink API', 'QR setup'],
      publicUrlRequired: 'no',
      configScope: 'machine',
      sessionScope: 'user',
      capabilities: ['text', 'image', 'file', 'mobile-notification'],
      authModes: [{ id: 'qr', label: 'QR/token bind', description: 'Scan QR or bind an existing bearer token.', fields: ['token', 'accountId'], sensitive: true }],
      defaultSetup: ['Run setup, scan QR, and store token outside git.'],
      notes: ['Use only where personal-account bridge policy is acceptable.'],
      recommended: false,
    }),
    channel({
      id: 'wps-xiezuo',
      name: 'WPS collaboration',
      transport: ['OpenAPI'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'document-context', 'collaboration'],
      authModes: [{ id: 'app-secret', label: 'App ID / Secret', description: 'WPS collaboration app credentials.', fields: ['appId', 'appSecret', 'baseUrl'], sensitive: true }],
      defaultSetup: ['Create WPS collaboration app and bind route.'],
      notes: ['Useful for document-heavy Chinese enterprise workflows.'],
      recommended: false,
    }),
    channel({
      id: 'max-webhook',
      name: 'MAX webhook',
      transport: ['long-poll', 'Webhook'],
      publicUrlRequired: 'optional',
      configScope: 'agent-platform',
      sessionScope: 'chat',
      capabilities: ['text', 'webhook-delivery'],
      authModes: [{ id: 'token', label: 'Bot token / webhook secret', description: 'MAX bot token and webhook secret.', fields: ['token', 'webhookUrl', 'webhookSecret'], sensitive: true }],
      defaultSetup: ['Use long-poll for local testing and webhook for high traffic.'],
      notes: ['Webhook mode should sit behind a reverse proxy in production.'],
      recommended: false,
    }),
    channel({
      id: 'bridge-custom',
      name: 'Custom Bridge adapter',
      status: bridgeStatus,
      transport: ['WebSocket', 'REST sessions'],
      publicUrlRequired: 'no',
      configScope: 'project',
      sessionScope: 'project',
      capabilities: ['text', 'image', 'file', 'audio', 'card', 'buttons', 'stream-preview'],
      authModes: [{ id: 'token', label: 'Bridge token', description: 'Required shared token for external adapters.', fields: ['token', 'allowPlatforms'], sensitive: true }],
      defaultSetup: ['Enable Bridge in Dashboard > Integrations > Agent Connect.', 'Connect adapter to ws://host:port/bridge/ws?token=*** and send register.'],
      notes: ['Best path for platforms not built into SCALE yet.'],
      recommended: true,
      warnings: bridgeStatus === 'ready' ? [] : ['Bridge is not fully configured.'],
    }),
  ]
}

export function buildConnectorAutomationLoops(config: DashboardAgentConnectConfigSummary): DashboardConnectorWorkflowReport['automationLoops'] {
  return [
    {
      id: 'permission-request',
      name: 'Permission request push',
      enabled: config.enabled && config.automation.longTaskNotifications,
      trigger: 'Agent requests approval or a write-capable command is blocked.',
      action: 'Push a short approval card to the configured message channel.',
      guardrail: 'Never auto-approve destructive actions.',
    },
    {
      id: 'long-task-complete',
      name: 'Long task completion push',
      enabled: config.enabled && config.automation.longTaskNotifications,
      trigger: 'Agent turn completes, fails, or times out.',
      action: 'Send mobile completion/failure notification with evidence link.',
      guardrail: 'Send summary only; keep full logs in local evidence.',
    },
    {
      id: 'context-summary',
      name: 'Context summary card',
      enabled: config.enabled,
      trigger: 'Context approaches compression or the session ends.',
      action: 'Persist summary card to project knowledge and optionally push to message channel.',
      guardrail: 'Review before importing external/private content into memory.',
    },
    {
      id: 'cron',
      name: 'Cron prompt/command loop',
      enabled: config.automation.cronEnabled,
      trigger: 'Scheduled time or delayed timer.',
      action: 'Run prompt or guarded shell command against a target session.',
      guardrail: 'Use explicit session_key and dry-run for writes until verified.',
    },
    {
      id: 'heartbeat',
      name: 'Heartbeat awareness loop',
      enabled: config.automation.heartbeatEnabled,
      trigger: `Every ${config.automation.heartbeatIntervalMins} minute(s) while idle.`,
      action: 'Ask agent to check inbox/tasks with full session context.',
      guardrail: 'Skip when the session is busy.',
    },
    {
      id: 'daemon-watchdog',
      name: 'Dashboard daemon watchdog',
      enabled: config.enabled,
      trigger: 'Dashboard health probe fails or service process exits.',
      action: 'Restart resident dashboard service and keep local panel reachable.',
      guardrail: 'Record restart count and last error under .scale/artifacts/dashboard-service.',
    },
  ]
}

export function defaultFeishuRouteConfig(project: DashboardProjectSummary, platformId = 'codex'): DashboardFeishuRouteConfig {
  const safePlatformId = (SUPPORTED_AGENTS as readonly string[]).includes(platformId) ? platformId : 'codex'
  return {
    version: 1,
    enabled: true,
    routeId: `feishu-${safeProjectId(project.id || project.name)}-${safeProjectId(safePlatformId)}`,
    routeName: `${project.name} ${agentPlatformName(safePlatformId)} Feishu route`,
    projectId: project.id,
    projectDir: project.projectDir,
    agentPlatformId: safePlatformId,
    agentSessionId: 'default',
    targetType: 'chat',
    targetId: '',
    eventKey: 'im.message.receive_v1',
    commandPrefix: '/scale',
    allowWriteCommands: false,
    importKnowledge: true,
    updatedAt: Date.now(),
  }
}

export function dedupeFeishuRoutes(routes: DashboardFeishuRouteConfig[]): DashboardFeishuRouteConfig[] {
  const byPlatform = new Map<string, DashboardFeishuRouteConfig>()
  for (const route of routes) {
    if (!route.agentPlatformId) continue
    byPlatform.set(route.agentPlatformId, route)
  }
  return [...byPlatform.values()].sort((left, right) => left.agentPlatformId.localeCompare(right.agentPlatformId))
}

export function normalizeFeishuRouteConfig(
  input: unknown,
  project: DashboardProjectSummary,
  options: { strict?: boolean } = {},
): DashboardFeishuRouteConfig {
  const source = isRecordValue(input) ? input : {}
  const fallback = defaultFeishuRouteConfig(project)
  const explicitTargetType = typeof source.targetType === 'string' ? source.targetType.trim().toLowerCase() : ''
  if (options.strict && explicitTargetType && explicitTargetType !== 'chat' && explicitTargetType !== 'user') {
    throw new Error('Feishu route targetType must be "chat" or "user".')
  }
  const agentPlatformId = normalizeSingleLine(source.agentPlatformId, fallback.agentPlatformId)
  const supportedAgentIds = SUPPORTED_AGENTS as readonly string[]
  if (options.strict && agentPlatformId && !supportedAgentIds.includes(agentPlatformId)) {
    throw new Error(`Unsupported agent platform for Feishu route: ${agentPlatformId}`)
  }
  const commandPrefix = normalizeCommandPrefix(source.commandPrefix, fallback.commandPrefix)
  return {
    version: 1,
    enabled: normalizeBoolean(source.enabled, fallback.enabled),
    routeId: normalizeSingleLine(source.routeId, fallback.routeId),
    routeName: normalizeSingleLine(source.routeName, fallback.routeName),
    projectId: project.id,
    projectDir: project.projectDir,
    agentPlatformId: supportedAgentIds.includes(agentPlatformId) ? agentPlatformId : fallback.agentPlatformId,
    agentSessionId: normalizeSingleLine(source.agentSessionId, fallback.agentSessionId),
    targetType: explicitTargetType === 'user' ? 'user' : 'chat',
    targetId: normalizeSingleLine(source.targetId, fallback.targetId),
    eventKey: normalizeSingleLine(source.eventKey, fallback.eventKey),
    commandPrefix,
    allowWriteCommands: normalizeBoolean(source.allowWriteCommands, fallback.allowWriteCommands),
    importKnowledge: normalizeBoolean(source.importKnowledge, fallback.importKnowledge),
    notes: normalizeOptionalSingleLine(source.notes),
    updatedAt: Date.now(),
  }
}

export function normalizeSingleLine(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const normalized = value.replace(/[\r\n\t]+/g, ' ').trim()
  return normalized || fallback
}

export function normalizeOptionalSingleLine(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.replace(/[\r\n\t]+/g, ' ').trim()
  return normalized || undefined
}

export function normalizeOptionalLongText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.replace(/\u0000/g, '').trim()
  if (!normalized) return undefined
  return normalized.length > 4000 ? `[truncated to last 4000 chars]\n${normalized.slice(-4000)}` : normalized
}

export function normalizeCommandPrefix(value: unknown, fallback: string): string {
  const normalized = normalizeSingleLine(value, fallback)
  return normalized.startsWith('/') ? normalized : `/${normalized}`
}

export function normalizeHost(value: unknown, fallback: string): string {
  const normalized = normalizeSingleLine(value, fallback)
  return /^[a-z0-9.-]+$/i.test(normalized) ? normalized : fallback
}

export function normalizeUrlPath(value: unknown, fallback: string): string {
  const normalized = normalizeSingleLine(value, fallback)
  const path = normalized.startsWith('/') ? normalized : `/${normalized}`
  return /^\/[a-z0-9/_-]+$/i.test(path) ? path : fallback
}

export function normalizePort(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : fallback
}

export function normalizeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

export function defaultTencentImaKnowledgeProviderConfig(): DashboardKnowledgeProviderConfig {
  return {
    version: 1,
    provider: 'tencent-ima',
    enabled: false,
    authMode: 'api-key',
    clientId: '',
    knowledgeBaseId: '',
    hasApiKey: false,
    qrAuthorized: false,
    updatedAt: Date.now(),
  }
}

export function normalizeTencentImaKnowledgeProviderConfig(input: unknown): DashboardKnowledgeProviderConfig {
  const source = isRecordValue(input) ? input : {}
  const fallback = defaultTencentImaKnowledgeProviderConfig()
  const authMode = source.authMode === 'qr' ? 'qr' : 'api-key'
  return {
    version: 1,
    provider: 'tencent-ima',
    enabled: normalizeBoolean(source.enabled, fallback.enabled),
    authMode,
    clientId: normalizeSingleLine(source.clientId, fallback.clientId),
    knowledgeBaseId: normalizeSingleLine(source.knowledgeBaseId, fallback.knowledgeBaseId),
    hasApiKey: normalizeBoolean(source.hasApiKey, fallback.hasApiKey),
    apiKeyMasked: normalizeOptionalSingleLine(source.apiKeyMasked),
    qrAuthorized: normalizeBoolean(source.qrAuthorized, fallback.qrAuthorized),
    notes: normalizeOptionalSingleLine(source.notes),
    updatedAt: Date.now(),
  }
}

export function buildTencentImaKnowledgeProviderSummary(
  config: DashboardKnowledgeProviderConfig,
  configPath: string,
  warnings: string[] = [],
): DashboardKnowledgeProviderSummary {
  const missing: string[] = []
  if (!config.enabled) missing.push('Tencent ima provider is disabled.')
  if (!config.clientId) missing.push('Tencent ima Client ID is not configured.')
  if (!config.knowledgeBaseId) missing.push('Tencent ima knowledge-base ID is not configured.')
  if (config.authMode === 'api-key' && !config.hasApiKey) missing.push('Tencent ima API Key has not been marked as configured.')
  if (config.authMode === 'qr' && !config.qrAuthorized) missing.push('Tencent ima QR authorization has not been completed.')
  return {
    ...config,
    configPath,
    configured: missing.length === 0,
    consoleUrl: 'https://ima.qq.com/agent-interface',
    authLabel: config.authMode === 'qr' ? 'QR authorization' : 'Client ID / API Key',
    warnings: [...warnings, ...missing],
  }
}

export function maskSecret(secret: string): string {
  const normalized = secret.trim()
  if (normalized.length <= 8) return '***'
  return `${normalized.slice(0, 4)}...${normalized.slice(-4)}`
}

export function generateAgentConnectSecret(prefix: string): string {
  return `${prefix}_${randomBytes(24).toString('hex')}`
}

export function uniqueStrings(values: string[]): string[] {
  return Array.from(new Set(values.map(value => value.trim()).filter(Boolean)))
}

export function normalizeAgentOsAcceptanceReport(input: unknown, path: string): DashboardAgentOsAcceptanceReport {
  const source = isRecordValue(input) ? input : {}
  const steps = Array.isArray(source.steps)
    ? source.steps.flatMap((item): DashboardAgentOsAcceptanceStep[] => {
        if (!isRecordValue(item)) return []
        const id = normalizeSingleLine(item.id, '')
        const label = normalizeSingleLine(item.label, id)
        if (!id || !label) return []
        const statusText = normalizeSingleLine(item.status, 'failed')
        const status: DashboardAgentOsAcceptanceStep['status'] = statusText === 'passed' || statusText === 'blocked' ? statusText : 'failed'
        const command = normalizeOptionalSingleLine(item.command)
        return [{
          id,
          label,
          status,
          startedAt: parseNonNegativeIntFromUnknown(item.startedAt, 0),
          finishedAt: parseNonNegativeIntFromUnknown(item.finishedAt, 0),
          durationMs: parseNonNegativeIntFromUnknown(item.durationMs, 0),
          command,
          args: toStringArray(item.args),
          stdout: normalizeOptionalLongText(item.stdout),
          stderr: normalizeOptionalLongText(item.stderr),
          error: normalizeOptionalLongText(item.error),
        }]
      })
    : []
  const statusText = normalizeSingleLine(source.status, 'missing')
  const status: DashboardAgentOsAcceptanceReport['status'] = statusText === 'passed' || statusText === 'failed' || statusText === 'blocked'
    ? statusText
    : 'missing'
  return {
    ok: normalizeBoolean(source.ok, status === 'passed'),
    status,
    score: Math.max(0, Math.min(100, parseNonNegativeIntFromUnknown(source.score, 0))),
    generatedAt: parseNonNegativeIntFromUnknown(source.generatedAt, 0),
    path,
    steps,
    warnings: toStringArray(source.warnings),
    nextActions: toStringArray(source.nextActions),
  }
}

export function acceptanceNextActions(steps: DashboardAgentOsAcceptanceStep[]): string[] {
  const actions: string[] = []
  const byId = new Map(steps.map(step => [step.id, step]))
  if (byId.get('lark-cli-doctor')?.status !== 'passed') {
    actions.push('Run lark-cli config init --new --lang zh, then complete browser/mobile authorization and rerun acceptance.')
  }
  if (byId.get('feishu-route-target')?.status !== 'passed') {
    actions.push('Save a real Feishu chat_id or open_id route target for the active agent platform.')
  }
  if (byId.get('tencent-ima-provider')?.status !== 'passed') {
    actions.push('Configure Tencent ima Client ID, knowledge-base ID, and API Key or QR authorization.')
  }
  if (byId.get('dashboard-daemon')?.status !== 'passed') {
    actions.push('Run scale dashboard daemon ensure --dir . --port 3210 --json.')
  }
  return uniqueStrings(actions)
}

export function isDashboardRuntimeDocumentNoise(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase()
  return normalized.startsWith('.scale/artifacts/dashboard-service/')
    || /\/dashboard-service-[^/]+\.(json|md|html)$/.test(normalized)
}

export function isPlaceholderFeishuTarget(value: string): boolean {
  const normalized = value.trim().toLowerCase()
  return !normalized
    || normalized.includes('<')
    || normalized.includes('>')
    || normalized.includes('xxx')
    || normalized.includes('example')
}

export function isRecordValue(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function safeProjectId(name: string): string {
  const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return id || 'project'
}

export function parsePositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function parsePositiveIntFromUnknown(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function parseNonNegativeIntFromUnknown(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback
}

export function classifyPromptSource(id: string): DashboardPromptSource {
  if (id.startsWith('project:')) return 'project'
  if (id.startsWith('global:')) return 'global'
  return 'builtin'
}


export function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value === 'string') return value.split(',').map(item => item.trim()).filter(Boolean)
  return []
}

export function normalizeDashboardTaskLevel(value: unknown): SkillTaskLevel {
  const normalized = String(value ?? 'M').trim().toUpperCase()
  if (normalized === 'S' || normalized === 'M' || normalized === 'L' || normalized === 'CRITICAL') return normalized
  return 'M'
}

export function normalizeAgentOsTaskLevel(value: unknown): AgentOsTaskLevel {
  const normalized = String(value ?? 'M').trim().toUpperCase()
  if (normalized === 'S' || normalized === 'M' || normalized === 'L' || normalized === 'CRITICAL') return normalized
  return 'M'
}

export function normalizeAgentOsTaskLevels(value: unknown): AgentOsTaskLevel[] {
  return toStringArray(value).map(normalizeAgentOsTaskLevel)
}

export function normalizeAgentOsTaskStatus(value: unknown): AgentOsTaskStatus | null {
  const normalized = String(value ?? '').trim()
  const statuses: AgentOsTaskStatus[] = ['created', 'planned', 'running', 'waiting_for_approval', 'waiting_for_external_input', 'verifying', 'completed', 'partially_completed', 'blocked', 'cancelled']
  return statuses.includes(normalized as AgentOsTaskStatus) ? normalized as AgentOsTaskStatus : null
}

export function normalizeAgentOsTaskStatuses(value: unknown): AgentOsTaskStatus[] {
  return toStringArray(value).map(normalizeAgentOsTaskStatus).filter((status): status is AgentOsTaskStatus => Boolean(status))
}

export function normalizeAgentOsCompletionOutcome(value: unknown): AgentOsCompletionOutcome {
  const normalized = String(value ?? 'complete').trim()
  if (normalized === 'complete' || normalized === 'partial' || normalized === 'blocked' || normalized === 'cancelled') return normalized
  throw new Error(`Invalid completion outcome "${String(value)}"; expected complete, partial, blocked, or cancelled.`)
}

export function normalizeAgentOsBridgeKind(value: unknown): AgentOsBridgeKind {
  const normalized = String(value ?? 'connector')
  const kinds: AgentOsBridgeKind[] = ['dashboard', 'tui', 'desktop', 'im', 'remote-agent', 'connector']
  return kinds.includes(normalized as AgentOsBridgeKind) ? normalized as AgentOsBridgeKind : 'connector'
}

export function normalizeExecutionEventType(value: string | undefined): ExecutionEventType | undefined {
  if (!value) return undefined
  const types: ExecutionEventType[] = [
    'agent.started',
    'agent.ended',
    'task.created',
    'task.started',
    'task.checkpointed',
    'task.resumed',
    'task.completed',
    'task.blocked',
    'task.cancelled',
    'approval.requested',
    'approval.resolved',
    'bridge.registered',
    'bridge.heartbeat',
    'shell.planned',
    'shell.executed',
    'agent.delegated',
    'agent.reviewed',
    'cortex.promotion',
    'tool.invoked',
    'gate.checked',
    'evidence.recorded',
    'policy.violation',
    'mcp.health-check',
  ]
  return types.includes(value as ExecutionEventType) ? value as ExecutionEventType : undefined
}

export function requireAgentOsLocalToken(c: Context): Response | null {
  const expected = process.env.SCALE_AGENT_OS_API_TOKEN?.trim()
  if (!expected) return null
  const provided = localTokenFromRequest(c)
  if (provided === expected) return null
  return c.json({ error: 'Agent OS local API token is required.' }, 401)
}

export function localTokenFromRequest(c: Context): string | undefined {
  const explicit = c.req.header('x-scale-token')?.trim()
  if (explicit) return explicit
  const authorization = c.req.header('authorization')?.trim()
  if (!authorization) return undefined
  const match = /^Bearer\s+(.+)$/i.exec(authorization)
  return match?.[1]?.trim()
}

export function bridgeTokenFromRequest(c: Context, body: Record<string, unknown>): string | undefined {
  return typeof body.token === 'string' && body.token.trim()
    ? body.token.trim()
    : localTokenFromRequest(c)
}

export function runtimeEvidenceStatusForAgentOsOutcome(outcome: AgentOsCompletionOutcome): RuntimeEvidenceStatus {
  if (outcome === 'complete' || outcome === 'partial') return 'passed'
  if (outcome === 'blocked') return 'failed'
  return 'skipped'
}

export function statusForAgentOsError(error: unknown): 400 | 404 | 409 | 500 {
  const message = error instanceof Error ? error.message : String(error)
  if (/not found/i.test(message)) return 404
  if (/already exists|already completed|cannot/i.test(message)) return 409
  if (/required|invalid/i.test(message)) return 400
  return 500
}

export function escapeJsonForHtml(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

export function normalizeMemoryReviewAction(value: string | undefined): MemoryReviewAction | null {
  if (!value) return null
  return (MEMORY_REVIEW_ACTIONS as readonly string[]).includes(value) ? value as MemoryReviewAction : null
}

export function normalizeDashboardDocumentPath(rawPath: string): string | null {
  try {
    const decoded = rawPath
      .split('/')
      .map(segment => decodeURIComponent(segment))
      .join('/')
      .replace(/\\/g, '/')
      .replace(/^\/+/, '')
    if (!decoded || decoded.includes('\0')) return null
    if (decoded.startsWith('../') || decoded.includes('/../') || decoded === '..') return null
    if (/^[a-zA-Z]:\//.test(decoded)) return null
    return decoded
  } catch {
    return null
  }
}

export function validateEditableDocumentContent(documentPath: string, content: string): string | null {
  if (extname(documentPath).toLowerCase() !== '.json') return null
  try {
    JSON.parse(content)
    return null
  } catch (error) {
    return `Invalid JSON: ${error instanceof Error ? error.message : String(error)}`
  }
}

export function sanitizeKnowledgeImportName(name: string, type?: string): string {
  const requestedExt = extname(name).toLowerCase()
  const typeExt = typeof type === 'string' ? `.${type.replace(/^\./, '').toLowerCase()}` : ''
  const ext = ['.md', '.json', '.html'].includes(requestedExt)
    ? requestedExt
    : ['.md', '.json', '.html'].includes(typeExt)
      ? typeExt
      : '.md'
  const withoutExt = requestedExt ? name.slice(0, name.length - requestedExt.length) : name
  const safeBase = withoutExt
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^\.+/, '')
    .replace(/-+/g, '-')
    .slice(0, 80)
  return `${safeBase || 'knowledge-note'}${ext}`
}

export function contentDispositionAttachment(fileName: string): string {
  const asciiName = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`
}

export function isPathInside(fullPath: string, root: string): boolean {
  const normalizedFullPath = resolve(fullPath)
  const normalizedRoot = resolve(root)
  const rel = relative(normalizedRoot, normalizedFullPath)
  return rel === '' || (!!rel && !rel.startsWith('..') && !isAbsolute(rel))
}

export interface KnowledgeEntryRow {
  id: unknown
  title: unknown
  content: unknown
  type: unknown
  tags: unknown
  score: unknown
  createdAt: unknown
  updatedAt: unknown
  source?: unknown
}

export function dedupeDocuments(documents: DashboardDocumentSummary[]): DashboardDocumentSummary[] {
  const seen = new Map<string, DashboardDocumentSummary>()
  for (const document of documents) {
    if (!seen.has(document.path)) seen.set(document.path, document)
  }
  return [...seen.values()].sort((left, right) => left.path.localeCompare(right.path))
}

export function buildDocumentTree(documents: DashboardDocumentSummary[]): DashboardDocumentTreeNode[] {
  const roots: DashboardDocumentTreeNode[] = []
  const folderByPath = new Map<string, DashboardDocumentTreeNode>()

  const ensureFolder = (parts: string[], depth: number): DashboardDocumentTreeNode[] => {
    if (depth >= parts.length) return roots
    const path = parts.slice(0, depth + 1).join('/')
    const parentChildren = depth === 0 ? roots : ensureFolder(parts, depth - 1)
    let folder = folderByPath.get(path)
    if (!folder) {
      folder = { name: parts[depth] || path, path, type: 'folder', children: [] }
      folderByPath.set(path, folder)
      parentChildren.push(folder)
    }
    return folder.children ?? []
  }

  for (const document of documents) {
    const parts = document.path.split('/').filter(Boolean)
    const folderParts = parts.slice(0, -1)
    const children = folderParts.length > 0 ? ensureFolder(folderParts, folderParts.length - 1) : roots
    children.push({
      name: document.name,
      path: document.path,
      type: 'document',
      size: document.size,
      docType: document.type,
    })
  }

  const sortTree = (nodes: DashboardDocumentTreeNode[]) => {
    nodes.sort((left, right) => {
      if (left.type !== right.type) return left.type === 'folder' ? -1 : 1
      return left.name.localeCompare(right.name)
    })
    for (const node of nodes) sortTree(node.children ?? [])
  }
  sortTree(roots)
  return roots
}

export function isKnowledgeDocument(path: string): boolean {
  const normalized = path.toLowerCase()
  const keywords = [
    'knowledge',
    'memory',
    'graph',
    'code-intelligence',
    'code_intelligence',
    'karpathy',
    'llm',
    'context',
    'skill',
    'workflow',
    'governance',
  ]
  return normalized.startsWith('.scale/knowledge/')
    || normalized.startsWith('.scale/graphify-knowledge/')
    || normalized.startsWith('graphify-out/')
    || keywords.some(keyword => normalized.includes(keyword))
}

export function parseStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(item => String(item).trim()).filter(Boolean)
  if (typeof value !== 'string') return []
  const trimmed = value.trim()
  if (!trimmed) return []
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (Array.isArray(parsed)) return parsed.map(item => String(item).trim()).filter(Boolean)
  } catch {
    // Fall back to comma-separated tags.
  }
  return trimmed.split(',').map(item => item.trim()).filter(Boolean)
}

export function extractGraphNodes(raw: unknown): Record<string, unknown>[] {
  const record = asRecord(raw)
  const candidates = [
    record.nodes,
    asRecord(record.graph).nodes,
    asRecord(record.elements).nodes,
    asRecord(record.data).nodes,
  ]
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue
    return candidate
      .map(item => asRecord(asRecord(item).data ?? item))
      .filter(item => Object.keys(item).length > 0)
  }
  return []
}

export function extractGraphEdges(raw: unknown): Record<string, unknown>[] {
  const record = asRecord(raw)
  const candidates = [
    record.edges,
    record.links,
    asRecord(record.graph).edges,
    asRecord(record.graph).links,
    asRecord(record.elements).edges,
    asRecord(record.data).edges,
  ]
  for (const candidate of candidates) {
    if (!Array.isArray(candidate)) continue
    return candidate
      .map(item => asRecord(asRecord(item).data ?? item))
      .filter(item => Object.keys(item).length > 0)
  }
  return []
}

export function normalizeGraphNode(
  node: Record<string, unknown>,
  index: number,
  source: string,
): DashboardKnowledgeGraphNode {
  const id = firstString(node.id, node.key, node.name, node.path, node.label) || `${source}:node:${index}`
  const label = firstString(node.label, node.name, node.title, node.path, node.id) || id
  const kind = firstString(node.kind, node.type, node.category, node.nodeType) || 'node'
  const group = firstString(node.group, node.layer, node.domain, node.package, node.kind, node.type) || kind
  return {
    id,
    label,
    kind,
    group,
    source,
    path: firstString(node.path, node.file, node.filePath),
  }
}

export function normalizeGraphEdge(edge: Record<string, unknown>): DashboardKnowledgeGraphEdge | null {
  const source = firstString(edge.source, edge.from, edge.src, edge.start, edge.sourceId)
  const target = firstString(edge.target, edge.to, edge.dst, edge.end, edge.targetId)
  if (!source || !target) return null
  return {
    source,
    target,
    label: firstString(edge.label, edge.type, edge.kind, edge.relation),
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text.trim()) as unknown
    return isRecordValue(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return undefined
}

export function countBy<T>(items: T[], selector: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const item of items) {
    const key = selector(item)
    counts[key] = (counts[key] ?? 0) + 1
  }
  return counts
}

export function sum<T>(items: T[], selector: (item: T) => number): number {
  return items.reduce((total, item) => total + selector(item), 0)
}

export function summarizeDataSources(dataSources: DashboardDataSourceSignal[]): DashboardCapabilityReport['summary'] {
  return {
    total: dataSources.length,
    ready: dataSources.filter(source => source.status === 'ready').length,
    partial: dataSources.filter(source => source.status === 'partial').length,
    missing: dataSources.filter(source => source.status === 'missing').length,
    error: dataSources.filter(source => source.status === 'error').length,
  }
}

export function countMatchingFiles(dir: string, predicate: (file: string) => boolean): number {
  if (!existsSync(dir)) return 0
  let count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = join(dir, entry.name)
    if (entry.isDirectory()) {
      count += countMatchingFiles(absolute, predicate)
      continue
    }
    if (entry.isFile() && predicate(entry.name)) count += 1
  }
  return count
}

export function inspectAiOsAgentCollaborationReports(dir: string): {
  totalReports: number
  withAgentCollaboration: number
  settledAgentExecution: number
  lastUpdated?: number
} {
  if (!existsSync(dir)) return { totalReports: 0, withAgentCollaboration: 0, settledAgentExecution: 0 }
  let totalReports = 0
  let withAgentCollaboration = 0
  let settledAgentExecution = 0
  let lastUpdated: number | undefined
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const absolute = join(dir, entry.name)
    if (entry.isDirectory()) {
      const nested = inspectAiOsAgentCollaborationReports(absolute)
      totalReports += nested.totalReports
      withAgentCollaboration += nested.withAgentCollaboration
      settledAgentExecution += nested.settledAgentExecution
      if (nested.lastUpdated && (!lastUpdated || nested.lastUpdated > lastUpdated)) lastUpdated = nested.lastUpdated
      continue
    }
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    totalReports += 1
    const modified = statSync(absolute).mtimeMs
    if (!lastUpdated || modified > lastUpdated) lastUpdated = modified
    try {
      const parsed = JSON.parse(readFileSync(absolute, 'utf-8')) as {
        plan?: { agentCollaboration?: unknown }
        agentExecution?: { status?: unknown }
      }
      if (parsed.plan?.agentCollaboration && typeof parsed.plan.agentCollaboration === 'object') {
        withAgentCollaboration += 1
      }
      if (parsed.agentExecution?.status === 'settled') {
        settledAgentExecution += 1
      }
    } catch {
      // Invalid historical reports should not break dashboard capability discovery.
    }
  }
  return { totalReports, withAgentCollaboration, settledAgentExecution, lastUpdated }
}

export function latestMtime(path: string, options: { maxEntries?: number; maxDepth?: number } = {}): number | undefined {
  if (!existsSync(path)) return undefined
  const stat = statSync(path)
  if (stat.isFile()) return stat.mtimeMs
  const maxEntries = options.maxEntries ?? 1200
  const maxDepth = options.maxDepth ?? 8
  let latest = stat.mtimeMs
  let scanned = 0
  const stack: Array<{ path: string; depth: number }> = [{ path, depth: 0 }]
  while (stack.length > 0 && scanned < maxEntries) {
    const current = stack.pop()
    if (!current) break
    let entries: Dirent<string>[]
    try {
      entries = readdirSync(current.path, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (scanned >= maxEntries) break
      scanned += 1
      const childPath = join(current.path, entry.name)
      let childStat
      try {
        childStat = statSync(childPath)
      } catch {
        continue
      }
      if (childStat.mtimeMs > latest) latest = childStat.mtimeMs
      if (entry.isDirectory() && current.depth < maxDepth) {
        stack.push({ path: childPath, depth: current.depth + 1 })
      }
    }
  }
  return latest
}

export function latestMtimeForDocuments(
  documents: Array<{ path: string }>,
  projectDir: string,
  scaleDir: string,
): number | undefined {
  let latest: number | undefined
  for (const document of documents) {
    const candidates = [join(projectDir, document.path), join(scaleDir, document.path)]
    for (const candidate of candidates) {
      const value = latestMtime(candidate)
      if (value && (!latest || value > latest)) latest = value
    }
  }
  return latest
}

