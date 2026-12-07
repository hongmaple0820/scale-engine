// SCALE Engine — Integrations Domain Facade
// 统一管理 Agent 控制会话队列、消息收发、飞书路由配置、AgentOS Bridge 状态与一键通道连通自愈。

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import {
  CHANNEL_DESCRIPTORS,
  CHANNEL_KINDS,
  listChannelConfigs,
  listImOutboxReceipts,
  readImGovernancePolicy,
  type ChannelConfigEntry,
  type ChannelDescriptor,
  type ImGovernancePolicy,
  type ImOutboxReceipt,
} from '../communication/ChannelAdapter.js'
import { describeFeishuBridgeReadiness } from '../communication/FeishuBridge.js'
import type { FeishuAuthState } from '../communication/FeishuQrAuth.js'
import { externalCommandExists } from '../core/ExternalCommand.js'
import { EventBus } from '../core/eventBus.js'
import { AgentOsBridgeRegistry } from '../os/AgentOsBridgeRegistry.js'
import { AgentOsTaskStore } from '../os/AgentOsTaskStore.js'
import { diagnoseGovernanceHealth } from '../standards/GovernanceSelfHeal.js'
import { inspectAllGlobalAgents } from '../standards/GlobalLifecycleManager.js'
import { listCandidates } from '../standards/StandardsEvolution.js'
import { collectCommandCenterSnapshot } from './CommandCenterFacade.js'
import {
  AgentControlPlane,
  getAgentControlModelOptions,
  type AgentControlFeishuRoute,
  type AgentControlMessageRecord,
  type AgentControlPlatformTarget,
  type AgentControlProject,
  type AgentControlSessionSummary,
  type AgentControlSessionUpdateInput,
} from './AgentControlPlane.js'

/** 飞书路由摘要与可编辑视图项。 */
export interface FeishuRouteItem {
  routeId: string
  enabled: boolean
  configured: boolean
  agentPlatformId: string
  agentSessionId: string
  targetType: 'chat' | 'user'
  targetId: string
  targetLabel: string
  commandPrefix: string
}

/** 通道与桥接连通性检查项。 */
export interface IntegrationReadinessCheck {
  id: string
  title: string
  status: 'ok' | 'warn' | 'error'
  summary: string
  autoHealable: boolean
}

/** 6 大 IM 闭环协同场景开关配置（按项目工作区持久化）。 */
export interface ImScenarioConfig {
  remoteCodingControl: boolean
  approvalCards: boolean
  contentCreationTrigger: boolean
  chatMemoryCapture: boolean
  dailyGovernanceDigest: boolean
  projectRouteIsolation: boolean
}

/** 每日项目治理简报（供群聊推送与预览）。 */
export interface DailyGovernanceDigest {
  generatedAt: string
  projectDir: string
  projectName: string
  healthScore: number
  healthStatus: 'ok' | 'warn' | 'error'
  totalObservations: number
  recentRuleHits: Array<{ ruleId: string; count: number }>
  taskSummary: { total: number; running: number; completed: number; blocked: number }
  pendingCandidatesCount: number
  markdown: string
}

/** Multi-IM 协同中枢快照（飞书扫码态、通道配置、6 大场景开关、准入策略、Outbox 回执与每日简报）。 */
export interface ImHubSnapshot {
  feishuAuth: { cliAvailable: boolean; state: FeishuAuthState }
  descriptors: ChannelDescriptor[]
  channels: ChannelConfigEntry[]
  scenarios: ImScenarioConfig
  governance: ImGovernancePolicy
  outbox: ImOutboxReceipt[]
  dailyDigest: DailyGovernanceDigest | null
}

/** 通道集成领域全量快照，同时供 MCP App 与 HTTP 控制面使用。 */
export interface IntegrationsSnapshot {
  generatedAt: string
  sessions: AgentControlSessionSummary[]
  recentMessages: AgentControlMessageRecord[]
  modelOptions: Array<{ id: string; label: string; provider: string; tier: string }>
  feishuRoutes: FeishuRouteItem[]
  feishuCliAvailable: boolean
  feishuReadiness: { ready: boolean; blockers: string[] }
  bridges: Array<{
    bridgeId: string
    name: string
    kind: string
    status: string
    endpoint?: string
    lastHeartbeatAt?: string
  }>
  checks: IntegrationReadinessCheck[]
  imHub: ImHubSnapshot
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(projectDir, scaleDir ?? '.scale')
}

function buildControlProject(projectDir: string, scaleDir?: string): AgentControlProject {
  const absDir = resolve(projectDir)
  const scaleRoot = resolveScaleRoot(absDir, scaleDir)
  const name = basename(absDir) || 'workspace'
  return {
    id: name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-') || 'workspace',
    name,
    projectDir: absDir,
    scaleDir: scaleRoot,
  }
}

function buildPlatformTargets(homeDir: string): AgentControlPlatformTarget[] {
  return inspectAllGlobalAgents({ homeDir }).map(a => ({
    id: a.id,
    name: a.displayName,
    status: a.installed ? 'ready' : a.detected ? 'partial' : 'missing',
    knowledgeDocPath: a.globalRulePath,
  }))
}

function getFeishuChannelConfigPath(scaleRoot: string): string {
  return join(scaleRoot, 'integrations', 'feishu-channel.json')
}

function defaultFeishuRoute(project: AgentControlProject): FeishuRouteItem {
  return {
    routeId: `feishu-${project.id}-codex`,
    enabled: false,
    configured: false,
    agentPlatformId: 'codex',
    agentSessionId: 'default',
    targetType: 'chat',
    targetId: '',
    targetLabel: '',
    commandPrefix: '/scale',
  }
}

function normalizeFeishuRouteItem(raw: unknown, project: AgentControlProject): FeishuRouteItem {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const fallback = defaultFeishuRoute(project)
  const targetId = typeof src.targetId === 'string' ? src.targetId.trim() : fallback.targetId
  const targetType = src.targetType === 'user' ? 'user' : 'chat'
  const enabled = typeof src.enabled === 'boolean' ? src.enabled : Boolean(targetId)
  return {
    routeId: typeof src.routeId === 'string' && src.routeId.trim() ? src.routeId.trim() : fallback.routeId,
    enabled,
    configured: Boolean(targetId),
    agentPlatformId: typeof src.agentPlatformId === 'string' && src.agentPlatformId.trim()
      ? src.agentPlatformId.trim()
      : fallback.agentPlatformId,
    agentSessionId: typeof src.agentSessionId === 'string' && src.agentSessionId.trim()
      ? src.agentSessionId.trim()
      : fallback.agentSessionId,
    targetType,
    targetId,
    targetLabel: typeof src.targetLabel === 'string' && src.targetLabel.trim() ? src.targetLabel.trim() : targetId,
    commandPrefix: typeof src.commandPrefix === 'string' && src.commandPrefix.trim()
      ? src.commandPrefix.trim()
      : fallback.commandPrefix,
  }
}

function readFeishuRoutes(scaleRoot: string, project: AgentControlProject): {
  routes: FeishuRouteItem[]
  corrupted: boolean
} {
  const path = getFeishuChannelConfigPath(scaleRoot)
  if (!existsSync(path)) {
    return { routes: [defaultFeishuRoute(project)], corrupted: false }
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')) as { routes?: unknown }
    const rawList = Array.isArray(parsed?.routes) ? parsed.routes : [parsed]
    const routes = rawList.map(item => normalizeFeishuRouteItem(item, project))
    return { routes: routes.length > 0 ? routes : [defaultFeishuRoute(project)], corrupted: false }
  } catch {
    return { routes: [defaultFeishuRoute(project)], corrupted: true }
  }
}

function toControlPlaneRoutes(routes: FeishuRouteItem[]): AgentControlFeishuRoute[] {
  return routes.map(r => ({
    enabled: r.enabled,
    configured: r.configured,
    routeId: r.routeId,
    agentPlatformId: r.agentPlatformId,
    agentSessionId: r.agentSessionId,
    targetType: r.targetType,
    targetId: r.targetId,
    targetLabel: r.targetLabel || r.targetId || '未配置目标',
    commandPrefix: r.commandPrefix,
  }))
}

function buildIntegrationChecks(options: {
  hasWorkspace: boolean
  configCorrupted: boolean
  feishuCliAvailable: boolean
  primaryRoute: FeishuRouteItem | undefined
  sessions: AgentControlSessionSummary[]
}): IntegrationReadinessCheck[] {
  const checks: IntegrationReadinessCheck[] = [
    {
      id: 'feishu-channel-config',
      title: '飞书路由配置结构完好',
      status: options.configCorrupted ? 'error' : options.hasWorkspace ? 'ok' : 'warn',
      summary: options.configCorrupted
        ? 'feishu-channel.json 损坏，可备份并重建默认结构'
        : options.hasWorkspace ? '路由配置解析正常' : '未绑定业务工作区',
      autoHealable: options.hasWorkspace && options.configCorrupted,
    },
    {
      id: 'feishu-cli-binary',
      title: 'lark-cli 可执行依赖检测',
      status: options.feishuCliAvailable ? 'ok' : 'warn',
      summary: options.feishuCliAvailable ? '已检出 lark-cli 可执行文件' : '未检出 lark-cli，可使用控制台队列模式',
      autoHealable: false,
    },
    {
      id: 'feishu-route-target',
      title: '飞书入站路由目标绑定',
      status: options.primaryRoute?.configured && options.primaryRoute.enabled ? 'ok' : 'warn',
      summary: options.primaryRoute?.configured
        ? `${options.primaryRoute.targetType}:${options.primaryRoute.targetId} (${options.primaryRoute.enabled ? '已启用' : '已暂停'})`
        : '尚未填写飞书群/用户 Target ID',
      autoHealable: false,
    },
    {
      id: 'agent-control-sessions',
      title: 'Agent 控制会话队列就绪',
      status: options.sessions.length > 0 ? 'ok' : 'warn',
      summary: `当前活跃会话配置 ${options.sessions.length} 个`,
      autoHealable: options.hasWorkspace && options.sessions.length === 0,
    },
  ]
  return checks
}

const DEFAULT_IM_SCENARIOS: ImScenarioConfig = {
  remoteCodingControl: true,
  approvalCards: true,
  contentCreationTrigger: true,
  chatMemoryCapture: true,
  dailyGovernanceDigest: false,
  projectRouteIsolation: true,
}

function getImScenariosPath(scaleRoot: string): string {
  return join(scaleRoot, 'integrations', 'im-scenarios.json')
}

/** 读取项目级 6 大 IM 闭环协同场景开关配置。 */
export function readImScenarios(options: { projectDir: string; scaleDir?: string }): ImScenarioConfig {
  const scaleRoot = resolveScaleRoot(resolve(options.projectDir), options.scaleDir)
  const filePath = getImScenariosPath(scaleRoot)
  if (!existsSync(filePath)) return { ...DEFAULT_IM_SCENARIOS }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<ImScenarioConfig>
    return {
      remoteCodingControl: typeof parsed.remoteCodingControl === 'boolean' ? parsed.remoteCodingControl : DEFAULT_IM_SCENARIOS.remoteCodingControl,
      approvalCards: typeof parsed.approvalCards === 'boolean' ? parsed.approvalCards : DEFAULT_IM_SCENARIOS.approvalCards,
      contentCreationTrigger: typeof parsed.contentCreationTrigger === 'boolean' ? parsed.contentCreationTrigger : DEFAULT_IM_SCENARIOS.contentCreationTrigger,
      chatMemoryCapture: typeof parsed.chatMemoryCapture === 'boolean' ? parsed.chatMemoryCapture : DEFAULT_IM_SCENARIOS.chatMemoryCapture,
      dailyGovernanceDigest: typeof parsed.dailyGovernanceDigest === 'boolean' ? parsed.dailyGovernanceDigest : DEFAULT_IM_SCENARIOS.dailyGovernanceDigest,
      projectRouteIsolation: typeof parsed.projectRouteIsolation === 'boolean' ? parsed.projectRouteIsolation : DEFAULT_IM_SCENARIOS.projectRouteIsolation,
    }
  } catch {
    return { ...DEFAULT_IM_SCENARIOS }
  }
}

/** 保存项目级 6 大 IM 闭环协同场景开关配置到 `.scale/integrations/im-scenarios.json`。 */
export function saveImScenariosAction(options: {
  projectDir: string
  scaleDir?: string
  scenarios: Partial<ImScenarioConfig>
}): ImScenarioConfig {
  const project = buildControlProject(options.projectDir, options.scaleDir)
  const current = readImScenarios({ projectDir: project.projectDir, scaleDir: options.scaleDir })
  const next: ImScenarioConfig = {
    remoteCodingControl: options.scenarios.remoteCodingControl ?? current.remoteCodingControl,
    approvalCards: options.scenarios.approvalCards ?? current.approvalCards,
    contentCreationTrigger: options.scenarios.contentCreationTrigger ?? current.contentCreationTrigger,
    chatMemoryCapture: options.scenarios.chatMemoryCapture ?? current.chatMemoryCapture,
    dailyGovernanceDigest: options.scenarios.dailyGovernanceDigest ?? current.dailyGovernanceDigest,
    projectRouteIsolation: options.scenarios.projectRouteIsolation ?? current.projectRouteIsolation,
  }
  const filePath = getImScenariosPath(project.scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, ...next, updatedAt: new Date().toISOString() }, null, 2), 'utf-8')
  return next
}

/** 生成当前项目的每日治理简报（健康分、Shield 命中、任务进度与进化待审项）。 */
export function buildDailyGovernanceDigest(
  projectDir: string,
  homeDir: string = homedir(),
  scaleDir?: string,
): DailyGovernanceDigest {
  const absDir = resolve(projectDir)
  const projectName = basename(absDir) || 'workspace'
  const health = diagnoseGovernanceHealth({ homeDir, projectDir: absDir, scanWorkspaceDiff: false, autoHealL1: false })
  const cmd = collectCommandCenterSnapshot({ homeDir, projectDir: absDir, scaleDir })
  const dirKey = process.platform === 'win32' ? absDir.toLowerCase() : absDir
  const scopedObs = cmd.observations.filter(
    o => !o.projectDir || (process.platform === 'win32' ? resolve(o.projectDir).toLowerCase() : resolve(o.projectDir)) === dirKey,
  )
  let tasks: Array<{ status: string }> = []
  try {
    if (existsSync(resolveScaleRoot(absDir, scaleDir))) {
      tasks = new AgentOsTaskStore({ projectDir: absDir, scaleDir, createDirs: false }).list({ limit: 50 })
    }
  } catch {
    tasks = []
  }
  const taskSummary = {
    total: tasks.length,
    running: tasks.filter(t => t.status === 'running' || t.status === 'verifying').length,
    completed: tasks.filter(t => t.status === 'completed').length,
    blocked: tasks.filter(t => t.status === 'blocked' || t.status === 'waiting_for_approval').length,
  }
  const pendingCandidatesCount = listCandidates({ homeDir }).filter(c => c.status === 'pending-review').length
  const recentRuleHits = cmd.ruleHitSummary.slice(0, 5).map(r => ({ ruleId: r.ruleId, count: r.count }))
  const markdown = [
    `### ${projectName} 每日治理简报`,
    `- 健康评分: **${health.score}/100** (${health.status})`,
    `- 任务进度: 总计 ${taskSummary.total} · 进行中 ${taskSummary.running} · 已完成 ${taskSummary.completed} · 阻塞 ${taskSummary.blocked}`,
    `- 规范观测: ${scopedObs.length} 条 · 待审进化规则: ${pendingCandidatesCount} 条`,
    ...(recentRuleHits.length ? [`- 高频防线: ${recentRuleHits.map(r => `${r.ruleId}(${r.count})`).join('、')}`] : []),
  ].join('\n')

  return {
    generatedAt: new Date().toISOString(),
    projectDir: absDir,
    projectName,
    healthScore: health.score,
    healthStatus: health.status,
    totalObservations: scopedObs.length,
    recentRuleHits,
    taskSummary,
    pendingCandidatesCount,
    markdown,
  }
}

function buildImHubSnapshot(options: {
  projectDir: string | null
  scaleDir?: string
  homeDir: string
  feishuCliAvailable: boolean
  primaryRouteConfigured: boolean
}): ImHubSnapshot {
  const descriptors = CHANNEL_KINDS.map(kind => CHANNEL_DESCRIPTORS[kind])
  const feishuState: FeishuAuthState = !options.feishuCliAvailable
    ? 'cli-missing'
    : options.primaryRouteConfigured
      ? 'authorized'
      : 'pending'
  if (!options.projectDir || !existsSync(options.projectDir)) {
    return {
      feishuAuth: { cliAvailable: options.feishuCliAvailable, state: feishuState },
      descriptors,
      channels: [],
      scenarios: { ...DEFAULT_IM_SCENARIOS },
      governance: { acceptMode: 'observe', groupTrigger: 'mention-only', allowedSenders: [], updatedAt: '' },
      outbox: [],
      dailyDigest: null,
    }
  }
  return {
    feishuAuth: { cliAvailable: options.feishuCliAvailable, state: feishuState },
    descriptors,
    channels: listChannelConfigs({ projectDir: options.projectDir, scaleDir: options.scaleDir }),
    scenarios: readImScenarios({ projectDir: options.projectDir, scaleDir: options.scaleDir }),
    governance: readImGovernancePolicy({ projectDir: options.projectDir, scaleDir: options.scaleDir }),
    outbox: listImOutboxReceipts({ projectDir: options.projectDir, scaleDir: options.scaleDir }),
    dailyDigest: buildDailyGovernanceDigest(options.projectDir, options.homeDir, options.scaleDir),
  }
}

function buildEmptyIntegrationsSnapshot(
  homeDir: string,
  feishuCliAvailable: boolean,
  modelOptions: IntegrationsSnapshot['modelOptions'],
): IntegrationsSnapshot {
  return {
    generatedAt: new Date().toISOString(),
    sessions: [],
    recentMessages: [],
    modelOptions,
    feishuRoutes: [],
    feishuCliAvailable,
    feishuReadiness: describeFeishuBridgeReadiness({
      bridgeRunning: false,
      sessionMode: 'dry-run',
      localExecutor: false,
      commandAvailable: feishuCliAvailable,
      routeConfigured: false,
    }),
    bridges: [],
    checks: buildIntegrationChecks({
      hasWorkspace: false,
      configCorrupted: false,
      feishuCliAvailable,
      primaryRoute: undefined,
      sessions: [],
    }),
    imHub: buildImHubSnapshot({ projectDir: null, homeDir, feishuCliAvailable, primaryRouteConfigured: false }),
  }
}

/**
 * 采集通道集成领域快照（仅读，不对未初始化工作区产生副作用文件写入）。
 */
export function collectIntegrationsSnapshot(options: {
  homeDir?: string
  projectDir?: string | null
  scaleDir?: string
} = {}): IntegrationsSnapshot {
  const homeDir = options.homeDir ?? homedir()
  const modelOptions = getAgentControlModelOptions().slice(0, 12).map(m => ({
    id: m.id,
    label: m.label,
    provider: m.provider,
    tier: m.tier,
  }))
  const feishuCliAvailable = externalCommandExists('lark-cli')
  if (!options.projectDir || !existsSync(options.projectDir)) {
    return buildEmptyIntegrationsSnapshot(homeDir, feishuCliAvailable, modelOptions)
  }

  const project = buildControlProject(options.projectDir, options.scaleDir)
  const { routes, corrupted } = readFeishuRoutes(project.scaleDir, project)
  const report = new AgentControlPlane(project, buildPlatformTargets(homeDir), toControlPlaneRoutes(routes)).getReport()
  const bridges = readProjectBridges(project.scaleDir, project.projectDir, options.scaleDir)
  const primarySession = report.sessions[0]
  const primaryRoute = routes.find(r => r.enabled && r.configured) ?? routes[0]
  const feishuReadiness = describeFeishuBridgeReadiness({
    bridgeRunning: bridges.some(b => b.kind === 'im' && b.status === 'online'),
    sessionMode: primarySession?.mode ?? 'dry-run',
    localExecutor: Boolean(primarySession?.localExecutor),
    commandAvailable: feishuCliAvailable,
    routeConfigured: Boolean(primaryRoute?.configured && primaryRoute.enabled),
  })

  return {
    generatedAt: new Date().toISOString(),
    sessions: report.sessions,
    recentMessages: report.messages.slice(0, 30),
    modelOptions,
    feishuRoutes: routes,
    feishuCliAvailable,
    feishuReadiness,
    bridges,
    checks: buildIntegrationChecks({
      hasWorkspace: true,
      configCorrupted: corrupted,
      feishuCliAvailable,
      primaryRoute,
      sessions: report.sessions,
    }),
    imHub: buildImHubSnapshot({
      projectDir: project.projectDir,
      scaleDir: options.scaleDir,
      homeDir,
      feishuCliAvailable,
      primaryRouteConfigured: Boolean(primaryRoute?.configured),
    }),
  }
}

function readProjectBridges(scaleDir: string, projectDir: string, relScaleDir?: string): IntegrationsSnapshot['bridges'] {
  if (!existsSync(join(scaleDir, 'bridges.json'))) return []
  try {
    return new AgentOsBridgeRegistry({ projectDir, scaleDir: relScaleDir })
      .list()
      .map(b => ({
        bridgeId: b.bridgeId,
        name: b.name,
        kind: b.kind,
        status: b.status,
        endpoint: b.endpoint,
        lastHeartbeatAt: b.lastHeartbeatAt,
      }))
  } catch {
    return []
  }
}

function createPlaneWithBus(homeDir: string, projectDir: string, scaleDir?: string): AgentControlPlane {
  const project = buildControlProject(projectDir, scaleDir)
  const targets = buildPlatformTargets(homeDir)
  const { routes } = readFeishuRoutes(project.scaleDir, project)
  const bus = new EventBus({ eventsDir: join(project.scaleDir, 'events', 'agent-control') })
  return new AgentControlPlane(project, targets, toControlPlaneRoutes(routes), bus)
}

/** 更新或创建指定 Agent 控制会话配置。 */
export function saveAgentControlSessionAction(options: {
  homeDir?: string
  projectDir: string
  scaleDir?: string
  sessionId: string
  patch: AgentControlSessionUpdateInput
}): AgentControlSessionSummary {
  const plane = createPlaneWithBus(options.homeDir ?? homedir(), options.projectDir, options.scaleDir)
  return plane.saveSession(options.sessionId.trim() || 'default', options.patch)
}

/** 向指定 Agent 控制会话入队一条指令消息（默认 dryRun 安全预览，live-guarded 且关闭 dryRun 时真实派发）。 */
export function sendAgentControlMessageAction(options: {
  homeDir?: string
  projectDir: string
  scaleDir?: string
  sessionId: string
  text: string
  dryRun?: boolean
}): AgentControlMessageRecord {
  const plane = createPlaneWithBus(options.homeDir ?? homedir(), options.projectDir, options.scaleDir)
  return plane.sendMessage(options.sessionId.trim() || 'default', {
    text: options.text,
    dryRun: options.dryRun,
    from: 'studio-operator',
  })
}

/** 保存或更新项目级飞书消息路由配置并原子写回 `.scale/integrations/feishu-channel.json`。 */
export function saveFeishuRouteAction(options: {
  projectDir: string
  scaleDir?: string
  route: Partial<FeishuRouteItem>
}): FeishuRouteItem[] {
  const project = buildControlProject(options.projectDir, options.scaleDir)
  const nextRoute = normalizeFeishuRouteItem(options.route, project)
  if (nextRoute.enabled && !nextRoute.targetId) {
    throw new Error('启用飞书路由时必须填写目标群组或用户 ID (targetId)')
  }
  const { routes } = readFeishuRoutes(project.scaleDir, project)
  const merged = [
    nextRoute,
    ...routes.filter(r => r.agentPlatformId !== nextRoute.agentPlatformId),
  ]
  const path = getFeishuChannelConfigPath(project.scaleDir)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({
    version: 1,
    provider: 'feishu',
    projectId: project.id,
    projectDir: project.projectDir,
    routes: merged,
    updatedAt: Date.now(),
  }, null, 2)}\n`, 'utf-8')
  return merged
}

/**
 * 通道集成安全自愈：补齐 `.scale/integrations/` 目录、备份并重建损坏的 `feishu-channel.json`，并确保默认控制会话存在。
 */
export function healIntegrationsReadiness(options: {
  homeDir?: string
  projectDir: string
  scaleDir?: string
}): { ok: boolean; healed: string[]; snapshot: IntegrationsSnapshot } {
  const homeDir = options.homeDir ?? homedir()
  const project = buildControlProject(options.projectDir, options.scaleDir)
  const configPath = getFeishuChannelConfigPath(project.scaleDir)
  const healed: string[] = []

  if (!existsSync(dirname(configPath))) {
    mkdirSync(dirname(configPath), { recursive: true })
    healed.push('integrations-dir-created')
  }

  const { corrupted } = readFeishuRoutes(project.scaleDir, project)
  if (corrupted && existsSync(configPath)) {
    copyFileSync(configPath, `${configPath}.bak`)
    writeFileSync(configPath, `${JSON.stringify({
      version: 1,
      provider: 'feishu',
      projectId: project.id,
      projectDir: project.projectDir,
      routes: [defaultFeishuRoute(project)],
      updatedAt: Date.now(),
    }, null, 2)}\n`, 'utf-8')
    healed.push('feishu-channel-rebuilt')
  } else if (!existsSync(configPath)) {
    writeFileSync(configPath, `${JSON.stringify({
      version: 1,
      provider: 'feishu',
      projectId: project.id,
      projectDir: project.projectDir,
      routes: [defaultFeishuRoute(project)],
      updatedAt: Date.now(),
    }, null, 2)}\n`, 'utf-8')
    healed.push('feishu-channel-initialized')
  }

  const sessionConfigPath = join(project.scaleDir, 'agent-control', 'sessions.json')
  if (!existsSync(sessionConfigPath)) {
    const plane = createPlaneWithBus(homeDir, project.projectDir, options.scaleDir)
    plane.saveSession('default', { name: `${project.name} 默认会话`, mode: 'dry-run' })
    healed.push('default-control-session-initialized')
  }

  return {
    ok: true,
    healed,
    snapshot: collectIntegrationsSnapshot({ homeDir, projectDir: project.projectDir, scaleDir: options.scaleDir }),
  }
}
