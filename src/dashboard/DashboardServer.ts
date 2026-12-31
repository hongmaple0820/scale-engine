/**
 * Dashboard Server 2.0 — Unified Hono server with Node.js adapter
 * SPA architecture, SSE real-time, ECharts visualization
 */
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { readFileSync, existsSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, join, dirname, extname, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import yaml from 'js-yaml'
import Database from 'better-sqlite3'
import type { ServerType } from '@hono/node-server'
import { EventBus } from '../core/eventBus.js'
import type { Gate, Event as BusEvent } from '../artifact/types.js'
import type { IArtifactStore } from '../artifact/store.js'
import type { IFSM } from '../artifact/fsm.js'
import type { IEvolutionEvaluator, EvolutionMetrics } from '../evolution/EvolutionEvaluator.js'
import type { DetectorStatisticsTracker } from '../guardrails/DetectorEnhanced.js'
import { MemoryBrain, type MemoryNode, type MemoryReviewAction } from '../memory/MemoryBrain.js'
import {
  inspectMemoryProviders,
  recallMemoryProviders,
  type MemoryProviderRecallReport,
  type MemoryProviderStatusReport,
} from '../memory/MemoryProviders.js'
import { dumpCodeGraphData, type TopologyGraph } from '../codegraph/CodeIntelligence.js'
import { classifyLayers } from '../topology/LayerClassifier.js'
import { mapDomains } from '../topology/DomainMapper.js'
import { generateTour } from '../topology/TourGenerator.js'
import { aggregateGovernanceMetrics } from './MetricsAggregator.js'
import { logger } from '../core/logger.js'
import { ExecutionLedger } from '../runtime/ExecutionLedger.js'
import { RuntimeEvidenceLedger, type RuntimeEvidenceRecord } from '../runtime/RuntimeEvidenceLedger.js'
import type { PromptOptimizationResult } from '../prompts/PromptOptimizer.js'
import { PhasePromptRegistry, type PromptTemplate } from '../prompts/PhasePromptRegistry.js'
import { listVisualVibePacks, listVisualVibeTemplates, type VisualVibeTemplate } from '../prompts/VibeTemplateGallery.js'
import { createAiOsPlan, type AiOsRuntimePlan } from '../runtime/AiOsRuntime.js'
import { externalCommandExists, resolveExternalCommandPath, runExternalCommandSync, buildSpawnInvocation } from '../core/ExternalCommand.js'
import { resolveCapabilityTier } from './CapabilityOverview.js'
import { PolicyCompiler } from '../shield/PolicyCompiler.js'
import { FeishuBridge, describeFeishuBridgeReadiness } from '../communication/FeishuBridge.js'
import { SUPPORTED_AGENTS } from '../adapters/index.js'
import {
  buildFeishuEventConsumeCommand,
  buildFeishuSendMessageCommand,
  type FeishuCommandPlan,
} from '../communication/FeishuChannelProvider.js'
import {
  AgentControlPlane,
  type AgentControlReport,
} from './AgentControlPlane.js'
import { registerMediaApi } from './MediaControlPlane.js'
import { registerStandardsApi } from './StandardsControlPlane.js'
import { registerPromptRoutes } from './routes/prompts.js'
import { registerCortexRoutes } from './routes/cortex.js'
import { registerSkillRoutes } from './routes/skills.js'
import { registerSyncRoutes } from './routes/sync.js'
import { registerLearningRoutes } from './routes/learning.js'
import { registerSecurityRoutes } from './routes/security.js'
import { registerAgentRuntimeRoutes } from './routes/agents.js'
import { registerEvidenceRoutes } from './routes/evidence.js'
import { registerTaskReviewRoutes } from './routes/tasks.js'
import { registerSystemRoutes, DASHBOARD_AUTH_COOKIE } from './routes/system.js'
import type { ReconciliationLoop } from '../orchestrator/ReconciliationLoop.js'
import {
  appendDashboardAuditEvent,
  assertDashboardSecurityConfig,
  assertDashboardScopedTokens,
  DASHBOARD_CONFIRMATION_ENDPOINT,
  DASHBOARD_CONFIRMATION_HEADER,
  DashboardConfirmationStore,
  dashboardAuthorizationAllows,
  DashboardRateLimiter,
  isDashboardCriticalMutation,
  isDashboardHighRiskOperation,
  isDashboardLoopbackHost,
  isDashboardOriginAllowed,
  isDashboardHostAllowed,
  normalizeDashboardAllowedHosts,
  normalizeDashboardAllowedOrigins,
  parseDashboardScopedTokens,
  requiredDashboardScope,
  resolveDashboardAuthorization,
  resolveDashboardPrincipal,
  type DashboardAuditEvent,
  type DashboardScopedToken,
} from './DashboardSecurity.js'
import {
  ensureDashboardService,
  readDashboardServiceStatus,
  restartDashboardService,
  startDashboardService,
  type DashboardServiceStatus,
} from './DashboardServiceSupervisor.js'
import { AgentOsBridgeRegistry, AgentOsTaskStore, AgentOsWorkbench, buildAgentOsCapabilityReport, type AgentOsCompletionOutcome } from '../os/index.js'
import { evaluateSkillRadar } from '../skills/SkillRadar.js'
import {
  type KnowledgeEntryRow,
  normalizeProjectSummary,
  normalizeProjectList,
  stringifyCommandOutput,
  summarizeCommandOutputForReport,
  agentPlatformName,
  agentPlatformPaths,
  CONNECTOR_PROVIDER_PRESETS,
  CONNECTOR_SKILL_PRESETS,
  defaultAgentConnectConfig,
  normalizeAgentConnectConfig,
  normalizeBridgeSession,
  normalizeBridgeScope,
  normalizeBridgeMessageText,
  sanitizeBridgePayload,
  buildAgentConnectConfigSummary,
  buildConnectorChannelCatalog,
  buildConnectorAutomationLoops,
  defaultFeishuRouteConfig,
  dedupeFeishuRoutes,
  normalizeFeishuRouteConfig,
  normalizeSingleLine,
  normalizeOptionalSingleLine,
  normalizeBoolean,
  defaultTencentImaKnowledgeProviderConfig,
  normalizeTencentImaKnowledgeProviderConfig,
  buildTencentImaKnowledgeProviderSummary,
  maskSecret,
  generateAgentConnectSecret,
  uniqueStrings,
  normalizeAgentOsAcceptanceReport,
  acceptanceNextActions,
  isDashboardRuntimeDocumentNoise,
  isPlaceholderFeishuTarget,
  isRecordValue,
  safeProjectId,
  parsePositiveInt,
  parsePositiveIntFromUnknown,
  parseNonNegativeIntFromUnknown,
  classifyPromptSource,
  toStringArray,
  normalizeDashboardTaskLevel,
  normalizeAgentOsTaskLevel,
  normalizeAgentOsTaskLevels,
  normalizeAgentOsTaskStatuses,
  normalizeAgentOsCompletionOutcome,
  normalizeAgentOsBridgeKind,
  normalizeExecutionEventType,
  requireAgentOsLocalToken,
  bridgeTokenFromRequest,
  runtimeEvidenceStatusForAgentOsOutcome,
  statusForAgentOsError,
  escapeJsonForHtml,
  normalizeMemoryReviewAction,
  normalizeDashboardDocumentPath,
  validateEditableDocumentContent,
  sanitizeKnowledgeImportName,
  contentDispositionAttachment,
  isPathInside,
  dedupeDocuments,
  buildDocumentTree,
  isKnowledgeDocument,
  parseStringList,
  extractGraphNodes,
  extractGraphEdges,
  normalizeGraphNode,
  normalizeGraphEdge,
  asRecord,
  parseJsonObject,
  firstString,
  countBy,
  sum,
  summarizeDataSources,
  countMatchingFiles,
  inspectAiOsAgentCollaborationReports,
  latestMtime,
  latestMtimeForDocuments,
} from './dashboardServerHelpers.js'


const __dirname = dirname(fileURLToPath(import.meta.url))
const MEMORY_REVIEW_ACTIONS = ['approve', 'reject', 'stale', 'restore'] as const
const DASHBOARD_SERVICE_STATUS_CACHE_TTL_MS = 750
const DASHBOARD_REPORT_CACHE_TTL_MS = 1500
const DASHBOARD_CAPABILITY_REPORT_CACHE_TTL_MS = 60000

// ── Types ────────────────────────────────────────────────────────────────

export interface DashboardState {
  artifacts: ArtifactTreeNode[]
  evolutionMetrics: EvolutionMetrics | null
  detectorStats: DetectorStatSummary[]
  autoDefectStats: AutoDefectSummary | null
  recentEvents: RecentEvent[]
  timestamp: number
}

interface DashboardCacheEntry<T> {
  expiresAt: number
  value: T
}

export interface AutoDefectSummary {
  totalDefects: number
  autoCreatedCount: number
  byRootCause: Record<string, number>
  bySeverity: Record<string, number>
  recentDefects: RecentDefect[]
}

export interface RecentDefect {
  id: string
  title: string
  rootCause: string
  severity: string
  detector: string
  createdAt: number
}

export interface ArtifactTreeNode {
  id: string
  type: string
  title: string
  status: string
  version: number
  children: ArtifactTreeNode[]
  gates?: GateSummary[]
}

export interface GateSummary {
  name: string
  required: boolean
  passed: boolean
}

export interface DetectorStatSummary {
  name: string
  totalTriggers: number
  bySeverity: Record<string, number>
  lastTrigger?: number
}

export interface RecentEvent {
  type: string
  timestamp: number
  artifactId?: string
  data?: Record<string, unknown>
}

export interface DashboardProjectSummary {
  id: string
  name: string
  projectDir: string
  scaleDir: string
  url?: string
  current?: boolean
}

export interface DashboardKnowledgeReport {
  project: DashboardProjectSummary
  local: {
    available: boolean
    total: number
    byStatus: Record<string, number>
    nodes: MemoryNode[]
  }
  providers?: MemoryProviderStatusReport
  recall?: MemoryProviderRecallReport
  warnings: string[]
}

export interface DashboardDocumentSummary {
  name: string
  path: string
  type: string
  size: number
  updatedAt?: number
}

export interface DashboardDocumentTreeNode {
  name: string
  path: string
  type: 'folder' | 'document'
  size?: number
  docType?: string
  children?: DashboardDocumentTreeNode[]
}

export interface DashboardKnowledgeEntrySummary {
  id: string
  title: string
  content: string
  type: string
  tags: string[]
  score: number
  createdAt: number
  updatedAt: number
  source?: string
}

export interface DashboardKnowledgeGraphNode {
  id: string
  label: string
  kind: string
  group: string
  source: string
  path?: string
}

export interface DashboardKnowledgeGraphEdge {
  source: string
  target: string
  label?: string
}

export interface DashboardKnowledgeGraphReport {
  status: DashboardDataSourceStatus
  source: string
  reportPath?: string
  nodeCount: number
  edgeCount: number
  nodes: DashboardKnowledgeGraphNode[]
  edges: DashboardKnowledgeGraphEdge[]
  emptyReason?: string
}

export interface DashboardKnowledgeBaseReport {
  project: DashboardProjectSummary
  generatedAt: number
  summary: {
    documents: number
    entries: number
    graphNodes: number
    graphEdges: number
    memoryNodes: number
    memoryEdges: number
  }
  documents: DashboardDocumentSummary[]
  documentTree: DashboardDocumentTreeNode[]
  entries: DashboardKnowledgeEntrySummary[]
  graph: DashboardKnowledgeGraphReport
  memoryGraph: DashboardKnowledgeGraphReport
  exports: {
    report: string
    documents: string
    graph: string
    memoryGraph: string
  }
  warnings: string[]
}

export type DashboardPromptSource = 'builtin' | 'project' | 'global'

export interface DashboardPromptTemplateSummary extends PromptTemplate {
  source: DashboardPromptSource
  command?: string
}

export interface DashboardPromptPackSummary {
  id: string
  name: string
  description: string
  phases: string[]
  templateIds: string[]
  command: string
  source?: 'phase' | 'vibe'
}

export interface DashboardVisualVibeTemplateSummary extends VisualVibeTemplate {
  command: string
}

export interface DashboardPromptStudioReport {
  project: DashboardProjectSummary
  generatedAt: number
  summary: {
    vibeTemplates: number
    phasePrompts: number
    packs: number
    customPrompts: number
  }
  commands: {
    vibeIndex: string
    vibeTemplate: string
    vibePack: string
    promptOptimize: string
  }
  vibeTemplates: DashboardVisualVibeTemplateSummary[]
  phasePrompts: DashboardPromptTemplateSummary[]
  packs: DashboardPromptPackSummary[]
  warnings: string[]
}

export interface DashboardPromptOptimizationReport {
  project: DashboardProjectSummary
  generatedAt: number
  result: PromptOptimizationResult
}

export interface DashboardIntegrationProviderReport {
  id: string
  name: string
  category: 'message-channel' | 'knowledge-provider'
  description: string
  status: DashboardDataSourceStatus
  command: string
  commandAvailable: boolean
  commandPath?: string
  configBoundary: string
  authModes: DashboardIntegrationAuthMode[]
  setupCommands: string[]
  verifyCommands: string[]
  dryRunSendPlan?: FeishuCommandPlan
  eventConsumePlan?: FeishuCommandPlan
  routeConfig?: DashboardFeishuRouteSummary
  routeConfigs?: DashboardFeishuRouteSummary[]
  knowledgeConfig?: DashboardKnowledgeProviderSummary
  scope: {
    level: 'machine' | 'project' | 'workspace'
    projectScoped: boolean
    projectId: string
    projectDir: string
    description: string
  }
  platformTargets: Array<{
    id: string
    name: string
    status: DashboardDataSourceStatus
    settingsPath?: string
    knowledgeDocPath?: string
  }>
  actions: Array<{
    id: string
    label: string
    kind: 'probe' | 'dry-run' | 'read'
    plan: FeishuCommandPlan
  }>
  safetyRules: string[]
  nextAction?: string
  warnings: string[]
}

export interface DashboardIntegrationAuthMode {
  id: 'cli-profile' | 'app-secret' | 'api-key' | 'qr'
  label: string
  description: string
  status: DashboardDataSourceStatus
  configured: boolean
  sensitive: boolean
  fields: string[]
  setupCommand?: string
  authUrl?: string
}

export type DashboardFeishuRouteTargetType = 'chat' | 'user'

export interface DashboardFeishuRouteConfig {
  version: 1
  enabled: boolean
  routeId: string
  routeName: string
  projectId: string
  projectDir: string
  agentPlatformId: string
  agentSessionId: string
  targetType: DashboardFeishuRouteTargetType
  targetId: string
  eventKey: string
  commandPrefix: string
  allowWriteCommands: boolean
  importKnowledge: boolean
  notes?: string
  updatedAt: number
}

export interface DashboardFeishuRouteConfigFile {
  version: 1
  provider: 'feishu'
  projectId: string
  projectDir: string
  routes: DashboardFeishuRouteConfig[]
  updatedAt: number
}

export interface DashboardFeishuRouteSummary extends DashboardFeishuRouteConfig {
  configPath: string
  configured: boolean
  platformStatus: DashboardDataSourceStatus
  targetLabel: string
  dryRunSendPlan?: FeishuCommandPlan
  eventConsumePlan: FeishuCommandPlan
  warnings: string[]
}

export interface DashboardIntegrationRouteUpdateResult {
  provider: 'feishu'
  ok: boolean
  saved: boolean
  route: DashboardFeishuRouteSummary
  routes?: DashboardFeishuRouteSummary[]
  error?: string
}

export type DashboardKnowledgeProviderAuthMode = 'api-key' | 'qr'

export interface DashboardKnowledgeProviderConfig {
  version: 1
  provider: 'tencent-ima'
  enabled: boolean
  authMode: DashboardKnowledgeProviderAuthMode
  clientId: string
  knowledgeBaseId: string
  hasApiKey: boolean
  apiKeyMasked?: string
  qrAuthorized: boolean
  notes?: string
  updatedAt: number
}

export interface DashboardKnowledgeProviderSummary extends DashboardKnowledgeProviderConfig {
  configPath: string
  configured: boolean
  consoleUrl: string
  authLabel: string
  warnings: string[]
}

export interface DashboardKnowledgeProviderUpdateResult {
  provider: 'tencent-ima'
  ok: boolean
  saved: boolean
  config: DashboardKnowledgeProviderSummary
  error?: string
}

export interface DashboardIntegrationActionResult {
  provider: string
  action: string
  ok: boolean
  status: 'passed' | 'failed' | 'blocked'
  startedAt: number
  finishedAt: number
  durationMs: number
  plan?: FeishuCommandPlan
  stdout?: string
  stderr?: string
  error?: string
}

/** T2-P5：面板内 scale setup 异步运行状态（POST 启动，GET 轮询） */
export interface IntegrationSetupRunState {
  status: 'running' | 'completed' | 'failed'
  command: string
  startedAt: number
  finishedAt?: number
  exitCode?: number | null
  stdout: string
  stderr: string
}

/** 面板内 lark-cli 交互式命令（config init / auth login）的后台运行状态 */
export interface FeishuCliJobState {
  kind: 'config-init' | 'auth-complete'
  status: 'running' | 'completed' | 'failed'
  command: string
  startedAt: number
  finishedAt?: number
  exitCode?: number | null
  stdout: string
  stderr: string
  /** 从输出中提取的授权链接，供面板渲染为可点击按钮 */
  verificationUrl?: string
  error?: string
}

/** 从命令输出里抓第一个 http(s) 链接（lark-cli 会把授权地址打在输出里） */
function extractFirstUrl(text: string): string | undefined {
  const match = text.match(/https?:\/\/[^\s"'<>）)]+/)
  return match ? match[0] : undefined
}

/** T3-配置管理：治理配置读取/保存的状态结构 */
export interface GovernanceConfigReport {
  policy: { path: string; exists: boolean; yaml: string; ruleCount: number }
  thresholds: { path: string; exists: boolean; data: Record<string, unknown> | null }
  memoryProviders: { path: string; exists: boolean; data: Record<string, unknown> | null }
}

export interface GovernanceSaveResult {
  ok: boolean
  error?: string
  ruleCount?: number
  thresholds?: Record<string, unknown>
  memoryProviders?: Record<string, unknown>
  shield?: { recompiled: boolean; registered: string[] }
}

export interface DashboardAgentOsAcceptanceStep {
  id: string
  label: string
  status: 'passed' | 'failed' | 'blocked'
  startedAt: number
  finishedAt: number
  durationMs: number
  command?: string
  args?: string[]
  stdout?: string
  stderr?: string
  error?: string
}

export interface DashboardAgentOsAcceptanceReport {
  ok: boolean
  status: 'passed' | 'failed' | 'blocked' | 'missing'
  score: number
  generatedAt: number
  path: string
  steps: DashboardAgentOsAcceptanceStep[]
  warnings: string[]
  nextActions: string[]
}

export interface DashboardFeishuAuthStartResult {
  provider: 'feishu'
  ok: boolean
  status: 'started' | 'blocked' | 'failed'
  startedAt: number
  finishedAt: number
  durationMs: number
  command: string
  args: string[]
  verificationUrl?: string
  userCode?: string
  deviceCode?: string
  expiresIn?: number
  setupCommand?: string
  stdout?: string
  stderr?: string
  error?: string
}

export type DashboardConnectorConfigScope = 'machine' | 'workspace' | 'project' | 'agent-platform' | 'session'
export type DashboardConnectorPublicUrlRequirement = 'no' | 'optional' | 'yes'

export interface DashboardConnectorAuthMode {
  id: string
  label: string
  description: string
  fields: string[]
  sensitive: boolean
  setupCommand?: string
}

export interface DashboardConnectorChannel {
  id: string
  name: string
  status: DashboardDataSourceStatus
  transport: string[]
  publicUrlRequired: DashboardConnectorPublicUrlRequirement
  configScope: DashboardConnectorConfigScope
  sessionScope: 'user' | 'chat' | 'thread' | 'project'
  capabilities: string[]
  authModes: DashboardConnectorAuthMode[]
  defaultSetup: string[]
  notes: string[]
  recommended: boolean
  warnings: string[]
}

export interface DashboardAgentConnectConfig {
  version: 1
  enabled: boolean
  managementApi: {
    enabled: boolean
    host: string
    port: number
    hasToken: boolean
    tokenMasked?: string
    corsOrigins: string[]
  }
  bridge: {
    enabled: boolean
    host: string
    port: number
    path: string
    hasToken: boolean
    tokenMasked?: string
    allowPlatforms: string[]
    defaultProjectId: string
    protocolVersion: 1
  }
  webhook: {
    enabled: boolean
    path: string
    hasToken: boolean
    tokenMasked?: string
  }
  automation: {
    cronEnabled: boolean
    heartbeatEnabled: boolean
    heartbeatIntervalMins: number
    maxTurnTimeMins: number
    resetOnIdleMins: number
    longTaskNotifications: boolean
  }
  updatedAt: number
}

export interface DashboardAgentConnectConfigSummary extends DashboardAgentConnectConfig {
  configPath: string
  configured: boolean
  endpoints: {
    managementApi: string
    bridgeWebSocket: string
    webhook: string
  }
  commands: string[]
  warnings: string[]
}

export interface DashboardAgentConnectUpdateResult {
  ok: boolean
  saved: boolean
  config: DashboardAgentConnectConfigSummary
  error?: string
}

export interface DashboardAgentOsBootstrapResult extends DashboardAgentConnectUpdateResult {
  agentOs: DashboardAgentOsReadinessReport
  secrets: {
    path: string
    rawStored: boolean
    tokens: {
      managementApi: string
      bridge: string
      webhook: string
    }
  }
  actions: string[]
  warnings: string[]
}

export interface DashboardBridgeSession {
  id: string
  projectId: string
  projectName: string
  platform: string
  agentPlatformId: string
  agentSessionId: string
  scope: 'user' | 'chat' | 'thread' | 'project'
  user: string
  title: string
  active: boolean
  capabilities: string[]
  createdAt: number
  updatedAt: number
  lastSeenAt?: number
}

export interface DashboardBridgeSessionStore {
  version: 1
  activeSessionId?: string
  sessions: DashboardBridgeSession[]
}

export interface DashboardBridgeEventRecord {
  id: string
  sessionId: string
  agentSessionId: string
  platform: string
  type: string
  direction: 'inbound' | 'outbound'
  payload: Record<string, unknown>
  createdAt: number
}

export interface DashboardConnectorWorkflowReport {
  summary: {
    channels: number
    readyChannels: number
    partialChannels: number
    agentPlatforms: number
    providerPresets: number
    skillPresets: number
    automationLoops: number
  }
  config: DashboardAgentConnectConfigSummary
  channels: DashboardConnectorChannel[]
  bridge: {
    protocolVersion: 1
    enabled: boolean
    websocketEndpoint: string
    tokenRequired: boolean
    sessionKeyFormat: string
    adapterRegistration: string[]
    inboundTypes: string[]
    outboundTypes: string[]
    restEndpoints: string[]
    capabilities: string[]
  }
  managementApi: {
    enabled: boolean
    baseUrl: string
    auth: string
    endpoints: string[]
  }
  providerPresets: Array<{
    id: string
    name: string
    tier: number
    agents: string[]
    models: string[]
    features: string[]
    authFields: string[]
    source: string
  }>
  skillPresets: Array<{
    id: string
    name: string
    required: boolean
    defaultInstall: boolean
    category: string
    reason: string
  }>
  automationLoops: Array<{
    id: string
    name: string
    enabled: boolean
    trigger: string
    action: string
    guardrail: string
  }>
  daemon: {
    status: DashboardServiceStatus['status']
    serviceDir: string
    healthUrl: string
    installed: boolean
    supervisorAlive: boolean
    commands: string[]
    hooks: string[]
  }
  configModel: Array<{
    scope: DashboardConnectorConfigScope
    owner: string
    storage: string
    examples: string[]
  }>
  commands: {
    configure: string[]
    verify: string[]
    agentRuntime: string[]
  }
  warnings: string[]
}

export interface DashboardAgentOsReadinessStage {
  id: string
  title: string
  description: string
  status: DashboardDataSourceStatus
  score: number
  tab: 'overview' | 'messages' | 'agent-connect' | 'knowledge' | 'automation' | 'diagnostics'
  primaryAction: string
  evidence: string[]
  blockers: string[]
  commands: string[]
}

export interface DashboardAgentOsReadinessReport {
  score: number
  status: DashboardDataSourceStatus
  primaryAction: string
  summary: {
    ready: number
    partial: number
    missing: number
    error: number
    remoteControlReady: boolean
    mobileControlReady: boolean
    knowledgeReady: boolean
    daemonReady: boolean
  }
  stages: DashboardAgentOsReadinessStage[]
}

export interface DashboardIntegrationsReport {
  project: DashboardProjectSummary
  generatedAt: number
  summary: {
    providers: number
    ready: number
    partial: number
    missing: number
  }
  providers: DashboardIntegrationProviderReport[]
  connectorWorkflow: DashboardConnectorWorkflowReport
  agentOs: DashboardAgentOsReadinessReport
  acceptance: DashboardAgentOsAcceptanceReport
  warnings: string[]
}

export interface DashboardAgentPlanReport {
  project: DashboardProjectSummary
  generatedAt: number
  task: AiOsRuntimePlan['task']
  governance: {
    effectiveMode: AiOsRuntimePlan['governance']['effectiveMode']
    workflowProfile: AiOsRuntimePlan['adaptiveWorkflow']['profile']
    evaluatorRisk: AiOsRuntimePlan['evaluator']['riskLevel']
  }
  toolStrategy: AiOsRuntimePlan['toolStrategy']['summary']
  agentCollaboration: AiOsRuntimePlan['agentCollaboration']
  recommendations: string[]
}

export interface DashboardProjectsSummaryReport {
  generatedAt: number
  sinceDays: number
  currentProjectId: string
  totals: {
    projects: number
    readyProjects: number
    warningProjects: number
    missingProjects: number
    documents: number
    localMemoryNodes: number
    activeMemoryNodes: number
    commandRuns: number
    failedCommandRuns: number
    gateFailures: number
  }
  projects: DashboardProjectOverview[]
  warnings: string[]
}

export type DashboardDataSourceStatus = 'ready' | 'partial' | 'missing' | 'error'
export type DashboardRefreshMode = 'sse' | 'polling' | 'manual' | 'snapshot'

export interface DashboardDataSourceSignal {
  id: string
  title: string
  description: string
  status: DashboardDataSourceStatus
  refreshMode: DashboardRefreshMode
  source: string
  count?: number
  lastUpdated?: number
  emptyReason?: string
  action?: string
}

export interface DashboardCapabilityReport {
  project: DashboardProjectSummary
  generatedAt: number
  /** P2-A 能力阶梯：Level 1 core / 2 full / 3 extreme（首屏能力阶梯视图的数据）。 */
  tier?: {
    level: 1 | 2 | 3
    label: string
    summary: string
    upgradeCommand: string
  }
  summary: {
    total: number
    ready: number
    partial: number
    missing: number
    error: number
  }
  realtime: {
    status: DashboardDataSourceStatus
    mode: 'event-bus' | 'heartbeat-only'
    busAvailable: boolean
    heartbeatOnly: boolean
    refreshIntervalMs: number
  }
  writeOps: {
    artifactTransitions: boolean
    memoryReview: boolean
    promptOptimization: boolean
    documentEditing: boolean
    knowledgeImport: boolean
  }
  dataSources: DashboardDataSourceSignal[]
  warnings: string[]
}

export interface DashboardProjectOverview {
  project: DashboardProjectSummary
  health: 'ready' | 'warning' | 'missing'
  scaleDirExists: boolean
  documents: {
    total: number
    byType: Record<string, number>
  }
  knowledge: {
    available: boolean
    total: number
    active: number
  }
  metrics: {
    available: boolean
    commandRuns: number
    failedCommandRuns: number
    commandPassRate: number
    gateFailures: number
    recentTasks: number
    recentFirstPassRate: number
  }
  warnings: string[]
}

export interface DashboardOptions {
  port?: number
  host?: string
  store?: IArtifactStore
  fsm?: IFSM
  evaluator?: IEvolutionEvaluator
  detectorTracker?: DetectorStatisticsTracker
  bus?: EventBus
  projectDir?: string
  scaleDir?: string
  projectName?: string
  projectUrl?: string
  currentProjectId?: string
  projects?: DashboardProjectSummary[]
  authToken?: string
  scopedTokens?: DashboardScopedToken[]
  allowedOrigins?: string[]
  allowedHosts?: string[]
  auditPath?: string
  requireHighRiskConfirmation?: boolean
  confirmationTtlMs?: number
  homeDir?: string
  orchestrator?: ReconciliationLoop
}

// ── Dashboard Server ─────────────────────────────────────────────────────

export class DashboardServer {
  private app: Hono
  private bus: EventBus | null
  private agentControlBus: EventBus
  private store: IArtifactStore | null
  private fsm: IFSM | null
  private evaluator: IEvolutionEvaluator | null
  private detectorTracker: DetectorStatisticsTracker | null
  private port: number
  private host: string
  private authToken: string | undefined
  private scopedTokens: DashboardScopedToken[]
  private allowedOrigins: string[]
  private allowedHosts: string[]
  private auditPath: string
  private requireHighRiskConfirmation: boolean | undefined
  private confirmationStore: DashboardConfirmationStore
  private rateLimiter = new DashboardRateLimiter()
  private projectDir: string
  private scaleDir: string
  private homeDir?: string
  private currentProject: DashboardProjectSummary
  private projects: DashboardProjectSummary[]
  private server: ServerType | null = null
  private activeStreamCleanups = new Set<() => void>()
  private agentControlPlane: AgentControlPlane | null = null
  private orchestrator: ReconciliationLoop | null = null
  private dashboardServiceStatusCache: DashboardCacheEntry<DashboardServiceStatus> | null = null
  private agentControlReportCache: DashboardCacheEntry<AgentControlReport> | null = null
  private integrationsReportCache: DashboardCacheEntry<DashboardIntegrationsReport> | null = null
  private dashboardCapabilityReportCache: DashboardCacheEntry<DashboardCapabilityReport> | null = null

  constructor(options: DashboardOptions = {}) {
    this.app = new Hono()
    this.bus = options.bus ?? null
    this.store = options.store ?? null
    this.fsm = options.fsm ?? null
    this.evaluator = options.evaluator ?? null
    this.detectorTracker = options.detectorTracker ?? null
    this.port = options.port ?? 3210
    this.host = options.host ?? '127.0.0.1'
    this.authToken = (options.authToken ?? process.env.SCALE_DASHBOARD_TOKEN)?.trim() || undefined
    this.scopedTokens = options.scopedTokens ?? parseDashboardScopedTokens(process.env.SCALE_DASHBOARD_SCOPED_TOKENS)
    assertDashboardScopedTokens(this.authToken, this.scopedTokens)
    this.allowedHosts = normalizeDashboardAllowedHosts(options.allowedHosts ?? process.env.SCALE_DASHBOARD_ALLOWED_HOSTS)
    assertDashboardSecurityConfig(this.host, this.authToken, this.allowedHosts, this.scopedTokens.length > 0)
    this.allowedOrigins = normalizeDashboardAllowedOrigins(options.allowedOrigins ?? process.env.SCALE_DASHBOARD_ALLOWED_ORIGINS)
    this.projectDir = resolve(options.projectDir ?? process.cwd())
    this.homeDir = options.homeDir
    this.orchestrator = options.orchestrator ?? null
    this.auditPath = resolve(options.auditPath ?? join(options.scaleDir ?? join(this.projectDir, '.scale'), 'audit', 'dashboard-security.jsonl'))
    this.requireHighRiskConfirmation = options.requireHighRiskConfirmation
      ?? (process.env.SCALE_DASHBOARD_REQUIRE_CONFIRMATION === '1' ? true : undefined)
    this.confirmationStore = new DashboardConfirmationStore({ defaultTtlMs: options.confirmationTtlMs })
    this.scaleDir = resolve(options.scaleDir ?? join(this.projectDir, '.scale'))
    this.agentControlBus = new EventBus({ eventsDir: join(this.scaleDir, 'events', 'agent-control') })
    this.currentProject = normalizeProjectSummary({
      id: options.currentProjectId,
      name: options.projectName,
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      url: options.projectUrl,
      current: true,
    })
    this.projects = normalizeProjectList(options.projects, this.currentProject)

    this.setupMiddleware()
    this.setupSPA()
    this.setupAPI()
    this.setupSSE()
    this.setupWriteOps()
  }

  // ── Middleware ────────────────────────────────────────────────────────

  private requiresConfirmationForRequest(method: string, path: string, requiresAuth: boolean): boolean {
    if (this.requireHighRiskConfirmation === false) return false
    if (this.requireHighRiskConfirmation === true || requiresAuth) {
      return isDashboardHighRiskOperation(method, path)
    }
    return isDashboardCriticalMutation(method, path)
  }

  private recordAuditBestEffort(event: DashboardAuditEvent): void {
    try {
      appendDashboardAuditEvent(this.auditPath, event)
    } catch (error) {
      logger.error({ error, path: event.path, requestId: event.requestId }, 'Dashboard security audit write failed')
    }
  }

  private setupMiddleware(): void {
    this.app.use('*', async (c, next) => {
      const requestId = randomBytes(8).toString('hex')
      c.header('X-Scale-Request-Id', requestId)
      c.header('X-Content-Type-Options', 'nosniff')
      c.header('Referrer-Policy', 'no-referrer')
      c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
      const method = c.req.method.toUpperCase()
      const origin = c.req.header('Origin')
      const hostHeader = c.req.header('Host') ?? new URL(c.req.url).host
      if (!isDashboardHostAllowed(hostHeader, this.host, this.allowedHosts)) {
        this.recordAuditBestEffort({
          event: 'request.denied', requestId, timestamp: Date.now(), method,
          path: c.req.path, origin: origin ?? null, actor: 'unauthenticated', status: 403, reason: 'host_not_allowed',
        })
        return c.json({ error: 'Dashboard request host is not allowed.' }, 403)
      }
      if (origin && !isDashboardOriginAllowed(origin, c.req.url, this.allowedOrigins)) {
        this.recordAuditBestEffort({
          event: 'request.denied', requestId, timestamp: Date.now(), method,
          path: c.req.path, origin, actor: 'unauthenticated', status: 403, reason: 'origin_not_allowed',
        })
        return c.json({ error: 'Dashboard request origin is not allowed.' }, 403)
      }

      const isPublicShellRoute = method === 'GET' && (
        c.req.path === '/'
        || c.req.path === '/favicon.ico'
        || c.req.path === '/spa'
        || c.req.path.startsWith('/spa/')
        || c.req.path === '/vue'
        || c.req.path.startsWith('/vue/')
        || c.req.path.startsWith('/assets/')
      )
      const isAuthEndpoint = method === 'POST' && (c.req.path === '/api/auth/login' || c.req.path === '/api/auth/logout')
      const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
      const requiresAuth = Boolean(this.authToken) || this.scopedTokens.length > 0 || !isDashboardLoopbackHost(this.host) || this.allowedHosts.some(host => !isDashboardLoopbackHost(host))
      let authorization = c.req.header('Authorization')
      if (!authorization) {
        const cookieHeader = c.req.header('Cookie') ?? ''
        const cookieMatch = cookieHeader.match(new RegExp(`(?:^|;\\s*)${DASHBOARD_AUTH_COOKIE}=([^;]+)`))
        if (cookieMatch?.[1]) {
          authorization = `Bearer ${decodeURIComponent(cookieMatch[1])}`
        }
      }
      const dashboardAuthorization = resolveDashboardAuthorization(authorization, this.authToken, this.scopedTokens)
      const tokenValid = dashboardAuthorization !== null
      const principal = resolveDashboardPrincipal(dashboardAuthorization, hostHeader, origin)
      const actor = dashboardAuthorization?.kind === 'scoped' ? 'scoped-token' as const
        : dashboardAuthorization ? 'bearer-token' as const
          : requiresAuth ? 'unauthenticated' as const : 'loopback' as const

      if (method !== 'OPTIONS' && !isPublicShellRoute && !isAuthEndpoint) {
        const authFailure = requiresAuth && !tokenValid
        const limit = authFailure ? 10 : isMutation ? 60 : 300
        const rateWindowMs = 60_000
        const rateLimit = this.rateLimiter.consume(`${authFailure ? 'auth-failure' : isMutation ? 'mutation' : 'read'}:${principal}:${authFailure ? '*' : c.req.path}`, limit, rateWindowMs)
        if (!rateLimit.allowed) {
          this.recordAuditBestEffort({
            event: 'request.denied', requestId, timestamp: Date.now(), method,
            path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization?.principal,
            status: 429, reason: 'rate_limit_exceeded',
          })
          return c.json(
            { error: 'Dashboard request rate limit exceeded.', retryAfterSeconds: rateLimit.retryAfterSeconds },
            429,
            { 'Retry-After': String(rateLimit.retryAfterSeconds) },
          )
        }
      }

      if (requiresAuth && method !== 'OPTIONS' && !isPublicShellRoute && !isAuthEndpoint && !tokenValid) {
        this.recordAuditBestEffort({
          event: 'request.denied', requestId, timestamp: Date.now(), method,
          path: c.req.path, origin: origin ?? null, actor: 'unauthenticated', status: 401, reason: 'authentication_required',
        })
        return c.json({ error: 'Dashboard authentication is required.' }, 401)
      }
      if (requiresAuth && method !== 'OPTIONS' && !isPublicShellRoute && !isAuthEndpoint && dashboardAuthorization
        && c.req.path !== DASHBOARD_CONFIRMATION_ENDPOINT
        && !dashboardAuthorizationAllows(dashboardAuthorization, requiredDashboardScope(method, c.req.path))) {
        this.recordAuditBestEffort({
          event: 'request.denied', requestId, timestamp: Date.now(), method,
          path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization.principal,
          status: 403, reason: 'insufficient_scope',
        })
        return c.json({ error: 'Dashboard token does not have the required scope.' }, 403)
      }

      if (this.requiresConfirmationForRequest(method, c.req.path, requiresAuth)) {
        const rawBody = await c.req.raw.clone().text()
        const confirmToken = c.req.header(DASHBOARD_CONFIRMATION_HEADER)
        const verdict = this.confirmationStore.verifyAndConsume({
          token: confirmToken,
          principal,
          method,
          path: c.req.path,
          body: rawBody,
        })
        if (!verdict.ok) {
          const status = verdict.reason === 'missing' ? 428
            : verdict.reason === 'expired' ? 410
              : verdict.reason === 'replayed' ? 409 : 403
          try {
            appendDashboardAuditEvent(this.auditPath, {
              event: 'confirmation.rejected', requestId, timestamp: Date.now(), method,
              path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization?.principal ?? principal,
              status, reason: verdict.reason, confirmationId: verdict.confirmationId, actionFingerprint: verdict.actionFingerprint,
            })
          } catch (error) {
            logger.error({ error, path: c.req.path }, 'Dashboard security audit write failed')
            return c.json({ error: 'Dashboard audit is unavailable; request was not executed.' }, 503)
          }
          return c.json({
            ok: false,
            code: verdict.reason === 'missing' ? 'confirmation_required' : `confirmation_${verdict.reason}`,
            error: `High-risk operation confirmation failed (${verdict.reason}).`,
            header: DASHBOARD_CONFIRMATION_HEADER,
            challengeEndpoint: DASHBOARD_CONFIRMATION_ENDPOINT,
            method,
            path: c.req.path,
          }, status)
        }
        try {
          appendDashboardAuditEvent(this.auditPath, {
            event: 'confirmation.verified', requestId, timestamp: Date.now(), method,
            path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization?.principal ?? principal,
            confirmationId: verdict.confirmationId, actionFingerprint: verdict.actionFingerprint,
          })
        } catch (error) {
          logger.error({ error, path: c.req.path }, 'Dashboard security audit write failed')
          return c.json({ error: 'Dashboard audit is unavailable; request was not executed.' }, 503)
        }
      }

      const isSensitiveRead = method === 'GET' && [
        '/api/agent-control',
        '/api/integrations',
        '/api/v1/tasks',
        '/api/v1/bridges',
        '/api/v1/events',
        '/api/v1/governance',
        '/bridge/',
      ].some(prefix => c.req.path.startsWith(prefix))
      const isAuditedRequest = isMutation || isSensitiveRead
      if (isAuditedRequest) {
        try {
          appendDashboardAuditEvent(this.auditPath, {
            event: 'request.started', requestId, timestamp: Date.now(), method,
            path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization?.principal,
          })
        } catch (error) {
          logger.error({ error, path: c.req.path }, 'Dashboard security audit write failed')
          return c.json({ error: 'Dashboard audit is unavailable; request was not executed.' }, 503)
        }
      }

      try {
        await next()
        const ct = c.res.headers.get('content-type') ?? ''
        if (ct.includes('text/html') && !c.res.headers.has('content-security-policy')) {
          c.res.headers.set(
            'Content-Security-Policy',
            "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https: http:; connect-src 'self' http: https: ws: wss:; object-src 'none'; base-uri 'self'",
          )
        }
      } finally {
        if (isAuditedRequest) {
          try {
            appendDashboardAuditEvent(this.auditPath, {
              event: 'request.completed', requestId, timestamp: Date.now(), method,
              path: c.req.path, origin: origin ?? null, actor, principal: dashboardAuthorization?.principal, status: c.res.status,
            })
          } catch (error) {
            logger.error({ error, path: c.req.path, requestId }, 'Dashboard security audit completion write failed')
          }
        }
      }
    })

    this.app.use('*', cors({
      origin: (origin, c) => isDashboardOriginAllowed(origin, c.req.url, this.allowedOrigins) ? origin : '',
      allowMethods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', DASHBOARD_CONFIRMATION_HEADER],
      maxAge: 600,
    }))
  }

  // ── SPA Serves ───────────────────────────────────────────────────────

  private setupSPA(): void {
    // Unified Preact Studio is the canonical UI served from both MCP App and browser root.
    const packagedStudioSpa = join(__dirname, 'spa')
    const projectStudioSpa = join(__dirname, '..', '..', 'dist', 'dashboard', 'spa')
    const hasStudioDashboard = (dir: string) => existsSync(join(dir, 'index.html'))
    const studioSpaDir = hasStudioDashboard(projectStudioSpa)
      ? projectStudioSpa
      : hasStudioDashboard(packagedStudioSpa)
        ? packagedStudioSpa
        : ''
    const mimeTypes: Record<string, string> = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
    }

    const serveStatic = (c: Context, prefix: string, dir: string, fallbackToIndex = false) => {
      const stripped = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : c.req.path
      const relPath = (stripped || 'index.html').replace(/^\/+/, '')
      if (relPath.includes('\0') || relPath.includes('\\')) {
        return c.json({ error: 'Invalid static asset path.' }, 400)
      }
      const resolvedDir = resolve(dir)
      const filePath = resolve(resolvedDir, relPath)
      const rel = relative(resolvedDir, filePath)
      if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
        return c.json({ error: 'Invalid static asset path.' }, 400)
      }
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        if (!fallbackToIndex) return c.notFound()
        const indexPath = join(resolvedDir, 'index.html')
        if (!existsSync(indexPath)) return c.notFound()
        return new Response(readFileSync(indexPath), {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
        })
      }
      const ext = extname(filePath)
      const contentType = mimeTypes[ext] ?? 'application/octet-stream'
      const content = readFileSync(filePath)
      const isHashedAsset = (prefix.startsWith('/assets') || c.req.path.startsWith('/assets/')) && ext !== '.html'
      return new Response(content, {
        headers: {
          'Content-Type': contentType,
          'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
        },
      })
    }

    const serveStudioSpa = async (c: Context) => {
      if (existsSync(studioSpaDir)) {
        const requiresAuth = Boolean(this.authToken) || this.scopedTokens.length > 0 || !isDashboardLoopbackHost(this.host) || this.allowedHosts.some(host => !isDashboardLoopbackHost(host))
        const cookieHeader = c.req.header('Cookie') ?? ''
        const cookieMatch = cookieHeader.match(new RegExp(`(?:^|;\\s*)${DASHBOARD_AUTH_COOKIE}=([^;]+)`))
        const authHeader = c.req.header('Authorization') ?? (cookieMatch?.[1] ? `Bearer ${decodeURIComponent(cookieMatch[1])}` : undefined)
        const authorized = !requiresAuth || resolveDashboardAuthorization(authHeader, this.authToken, this.scopedTokens) !== null
        return this.serveStudioSpaIndex(studioSpaDir, requiresAuth && !authorized)
      }
      return c.html('<!doctype html><html><head><title>SCALE Engine Dashboard</title></head><body><main id="app">Run npm run build to generate the Unified Studio dashboard.</main></body></html>', 503)
    }

    this.app.get('/assets/*', (c) => serveStatic(c, '/assets/', join(studioSpaDir, 'assets')))

    // Backward-compatible preview URLs from the migration period.
    this.app.get('/spa', (c) => c.redirect('/'))
    this.app.get('/spa/*', (c) => c.redirect('/'))
    this.app.get('/vue', (c) => c.redirect('/'))
    this.app.get('/vue/*', (c) => c.redirect('/'))

    // Root Unified Studio dashboard.
    this.app.get('/', serveStudioSpa)

    this.app.get('/favicon.ico', () => new Response(null, {
      status: 204,
      headers: { 'Cache-Control': 'public, max-age=86400' },
    }))

    // Health check
    this.app.get('/health', (c) => c.json({ status: 'ok', timestamp: Date.now(), version: '2.0.0' }))
  }

  // ── API Routes ───────────────────────────────────────────────────────

  private async serveStudioSpaIndex(studioSpaDir: string, authLocked = false): Promise<Response> {
    const indexPath = join(studioSpaDir, 'index.html')
    if (!existsSync(indexPath)) return new Response(null, { status: 404 })
    const html = readFileSync(indexPath, 'utf-8')
    const bootstrap = authLocked
      ? { generatedAt: Date.now(), authRequired: true, endpoints: {}, failures: {} }
      : await this.getDashboardBootstrapSnapshot()
    const script = `<script>window.__SCALE_DASHBOARD_BOOTSTRAP__=${escapeJsonForHtml(bootstrap)};</script>`
    const content = html.includes('</body>')
      ? html.replace('</body>', `    ${script}\n  </body>`)
      : `${html}\n${script}`
    return new Response(content, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' },
    })
  }

  private async getDashboardBootstrapSnapshot(): Promise<Record<string, unknown>> {
    const failures: Record<string, string> = {}
    const read = async <T>(key: string, producer: () => T | Promise<T>, fallback: T): Promise<T> => {
      try {
        return await producer()
      } catch (error) {
        failures[key] = error instanceof Error ? error.message : String(error)
        return fallback
      }
    }

    // Light parallel shell bootstrap (heavy topology/knowledge/documents load on demand per view)
    const [capabilities, dashboardService, integrations, agentControl] = await Promise.all([
      read('capabilities', () => this.getDashboardCapabilityReport(), null),
      read('dashboardService', () => this.getDashboardServiceStatus(), null),
      read('integrations', () => this.getIntegrationsReport(), null),
      read('agentControl', () => this.getAgentControlReport(), null),
    ])

    return {
      generatedAt: Date.now(),
      authRequired: false,
      endpoints: {
        '/api/projects': this.projects,
        '/api/dashboard/service': dashboardService,
        '/api/integrations': integrations,
        '/api/agent-control': agentControl,
        '/api/dashboard/capabilities': capabilities,
        '/api/capabilities': capabilities,
      },
      failures,
    }
  }

  private async createDashboardAgentPlanReport(body: Record<string, unknown>): Promise<DashboardAgentPlanReport> {
    const task = String(body.task ?? body.scenario ?? '').trim()
    const plan = await createAiOsPlan({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      taskId: typeof body.taskId === 'string' && body.taskId.trim() ? body.taskId.trim() : undefined,
      task,
      level: normalizeDashboardTaskLevel(body.level),
      files: toStringArray(body.files),
      services: toStringArray(body.services ?? body.service),
      budget: parsePositiveIntFromUnknown(body.budget, 3600),
    })
    return {
      project: this.currentProject,
      generatedAt: Date.now(),
      task: plan.task,
      governance: {
        effectiveMode: plan.governance.effectiveMode,
        workflowProfile: plan.adaptiveWorkflow.profile,
        evaluatorRisk: plan.evaluator.riskLevel,
      },
      toolStrategy: plan.toolStrategy.summary,
      agentCollaboration: plan.agentCollaboration,
      recommendations: plan.agentCollaboration.recommendations,
    } satisfies DashboardAgentPlanReport
  }

  private agentOsTaskStore(): AgentOsTaskStore {
    return new AgentOsTaskStore({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    })
  }

  private agentOsBridgeRegistry(): AgentOsBridgeRegistry {
    return new AgentOsBridgeRegistry({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    })
  }

  private agentOsWorkbench(): AgentOsWorkbench {
    return new AgentOsWorkbench({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      projectName: this.currentProject.name,
    })
  }

  private agentOsExecutionLedger(): ExecutionLedger {
    return new ExecutionLedger({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    })
  }

  private recordAgentOsCompletionEvidence(input: {
    taskId: string
    runId?: string
    outcome: AgentOsCompletionOutcome
    summary: string
    changedFiles: string[]
    validation: string[]
    residualRisk?: string
  }): RuntimeEvidenceRecord {
    return new RuntimeEvidenceLedger({ projectDir: this.projectDir, scaleDir: this.scaleDir }).record({
      taskId: input.taskId,
      sessionId: input.runId,
      kind: 'final-report',
      title: 'Agent OS completion signal',
      status: runtimeEvidenceStatusForAgentOsOutcome(input.outcome),
      summary: input.summary,
      artifacts: input.changedFiles,
      metadata: {
        outcome: input.outcome,
        residualRisk: input.residualRisk,
        validation: input.validation,
        source: 'dashboard-api',
      },
    })
  }

  private setupAPI(): void {
    this.app.post(DASHBOARD_CONFIRMATION_ENDPOINT, async (c) => {
      const payload = await c.req.json().catch(() => null) as { method?: unknown; path?: unknown; body?: unknown } | null
      const targetMethod = typeof payload?.method === 'string' ? payload.method.trim().toUpperCase() : ''
      const targetPath = typeof payload?.path === 'string' ? payload.path.trim() : ''
      if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(targetMethod)
        || (!targetPath.startsWith('/api/') && !targetPath.startsWith('/bridge/'))
        || !isDashboardHighRiskOperation(targetMethod, targetPath)) {
        return c.json({ ok: false, error: 'Target must be a valid high-risk Dashboard mutation path.' }, 400)
      }

      const hostHeader = c.req.header('Host') ?? new URL(c.req.url).host
      const origin = c.req.header('Origin')
      const requiresAuth = Boolean(this.authToken) || this.scopedTokens.length > 0 || !isDashboardLoopbackHost(this.host) || this.allowedHosts.some(host => !isDashboardLoopbackHost(host))
      const dashboardAuthorization = resolveDashboardAuthorization(c.req.header('Authorization'), this.authToken, this.scopedTokens)
      const principal = resolveDashboardPrincipal(dashboardAuthorization, hostHeader, origin)
      const actor = dashboardAuthorization?.kind === 'scoped' ? 'scoped-token' as const
        : dashboardAuthorization ? 'bearer-token' as const
          : requiresAuth ? 'unauthenticated' as const : 'loopback' as const
      const requestId = randomBytes(8).toString('hex')

      if (requiresAuth && (!dashboardAuthorization || !dashboardAuthorizationAllows(dashboardAuthorization, requiredDashboardScope(targetMethod, targetPath)))) {
        this.recordAuditBestEffort({
          event: 'request.denied', requestId, timestamp: Date.now(), method: 'POST',
          path: DASHBOARD_CONFIRMATION_ENDPOINT, origin: origin ?? null, actor,
          principal: dashboardAuthorization?.principal, status: 403, reason: 'insufficient_target_scope',
        })
        return c.json({ ok: false, error: 'Dashboard token does not have the required scope for target operation.' }, 403)
      }

      const targetBody = typeof payload?.body === 'string'
        ? payload.body
        : payload?.body === undefined ? '' : JSON.stringify(payload.body)
      const challenge = this.confirmationStore.issue({
        principal,
        method: targetMethod,
        path: targetPath,
        body: targetBody,
      })

      try {
        appendDashboardAuditEvent(this.auditPath, {
          event: 'confirmation.issued', requestId, timestamp: Date.now(), method: targetMethod,
          path: targetPath, origin: origin ?? null, actor,
          principal: dashboardAuthorization?.principal ?? principal,
          confirmationId: challenge.confirmationId, actionFingerprint: challenge.actionFingerprint,
        })
      } catch (error) {
        logger.error({ error, path: targetPath }, 'Dashboard security audit write failed')
        return c.json({ ok: false, error: 'Dashboard audit is unavailable; confirmation was not issued.' }, 503)
      }

      return c.json({
        ok: true,
        ...challenge,
        header: DASHBOARD_CONFIRMATION_HEADER,
      }, 201)
    })

    this.app.get('/api/health', (c) => c.json({
      status: 'ok',
      timestamp: Date.now(),
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      pid: process.pid,
    }))
    // Project metadata for multi-project dashboard launchers
    this.app.get('/api/project', (c) => c.json(this.currentProject))
    this.app.get('/api/projects', (c) => c.json(this.projects))
    this.app.get('/api/projects/summary', (c) => {
      const sinceDays = parsePositiveInt(c.req.query('days'), 7)
      const limit = parsePositiveInt(c.req.query('limit'), 100)
      return c.json(this.getProjectsSummary(sinceDays, limit))
    })
    this.app.get('/api/dashboard/capabilities', (c) => c.json(this.getDashboardCapabilityReport()))
    this.app.get('/api/capabilities', (c) => c.json(this.getDashboardCapabilityReport()))
    this.app.get('/api/dashboard/service', (c) => c.json(this.getDashboardServiceStatus()))
    this.app.post('/api/dashboard/service/actions/:action', (c) => {
      try {
        return c.json(this.runDashboardServiceAction(c.req.param('action')))
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })

    this.app.get('/api/v1/tasks', (c) => {
      try {
        const tasks = this.agentOsTaskStore().list({
          status: normalizeAgentOsTaskStatuses(c.req.query('status')),
          level: normalizeAgentOsTaskLevels(c.req.query('level')),
          agent: c.req.query('agent'),
          surface: c.req.query('surface'),
          service: c.req.query('service'),
          file: c.req.query('file'),
          updatedSince: c.req.query('updatedSince') ?? c.req.query('updated-since'),
          limit: parsePositiveInt(c.req.query('limit'), 0) || undefined,
        })
        return c.json({
          project: this.currentProject,
          total: tasks.length,
          tasks,
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    this.app.post('/api/v1/tasks', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const name = String(body.name ?? body.title ?? '').trim()
      if (!name) return c.json({ error: 'Task name is required.' }, 400)
      try {
        const result = this.agentOsTaskStore().create({
          taskId: typeof body.taskId === 'string' && body.taskId.trim() ? body.taskId.trim() : undefined,
          name,
          objective: typeof body.objective === 'string' ? body.objective : undefined,
          description: typeof body.description === 'string' ? body.description : undefined,
          level: normalizeAgentOsTaskLevel(body.level),
          files: toStringArray(body.files),
          services: toStringArray(body.services ?? body.service),
          surfaces: toStringArray(body.surfaces ?? body.surface),
          metadata: asRecord(body.metadata),
        })
        return c.json({ project: this.currentProject, task: result.task }, 201)
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
      }
    })

    this.app.get('/api/v1/workbench', (c) => {
      try {
        return c.json(this.agentOsWorkbench().snapshot({
          taskId: c.req.query('taskId'),
          limit: parsePositiveInt(c.req.query('limit'), 25),
        }))
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.get('/api/v1/tasks/:taskId', (c) => {
      try {
        return c.json({
          project: this.currentProject,
          ...this.agentOsTaskStore().snapshot(c.req.param('taskId')),
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.get('/api/v1/tasks/:taskId/workbench', (c) => {
      try {
        return c.json(this.agentOsWorkbench().snapshot({
          taskId: c.req.param('taskId'),
          limit: parsePositiveInt(c.req.query('limit'), 25),
        }))
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.post('/api/v1/tasks/:taskId/start', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        const result = this.agentOsTaskStore().start({
          taskId: c.req.param('taskId'),
          runId: typeof body.runId === 'string' && body.runId.trim() ? body.runId.trim() : undefined,
          agent: typeof body.agent === 'string' ? body.agent : undefined,
          provider: typeof body.provider === 'string' ? body.provider : undefined,
          model: typeof body.model === 'string' ? body.model : undefined,
          contextPackId: typeof body.contextPackId === 'string' ? body.contextPackId : undefined,
          metadata: asRecord(body.metadata),
        })
        return c.json({ project: this.currentProject, run: result.record, task: result.task })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.post('/api/v1/tasks/:taskId/checkpoints', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const summary = String(body.summary ?? '').trim()
      if (!summary) return c.json({ error: 'Checkpoint summary is required.' }, 400)
      try {
        const result = this.agentOsTaskStore().checkpoint({
          taskId: c.req.param('taskId'),
          runId: typeof body.runId === 'string' && body.runId.trim() ? body.runId.trim() : undefined,
          summary,
          completedSteps: toStringArray(body.completedSteps ?? body.completed),
          remainingSteps: toStringArray(body.remainingSteps ?? body.remaining),
          openApprovals: toStringArray(body.openApprovals ?? body.approvals),
          evidenceIds: toStringArray(body.evidenceIds ?? body.evidence),
          contextPackId: typeof body.contextPackId === 'string' ? body.contextPackId : undefined,
          resumePrompt: typeof body.resumePrompt === 'string' ? body.resumePrompt : undefined,
          metadata: asRecord(body.metadata),
        })
        return c.json({ project: this.currentProject, checkpoint: result.record, task: result.task }, 201)
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.post('/api/v1/tasks/:taskId/resume', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        const result = this.agentOsTaskStore().resume({
          taskId: c.req.param('taskId'),
          checkpointId: typeof body.checkpointId === 'string' && body.checkpointId.trim() ? body.checkpointId.trim() : undefined,
        })
        return c.json({
          project: this.currentProject,
          checkpoint: result.record,
          task: result.task,
          resumePrompt: result.record.resumePrompt,
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.post('/api/v1/tasks/:taskId/complete', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const taskId = c.req.param('taskId')
      let outcome: AgentOsCompletionOutcome
      try {
        outcome = normalizeAgentOsCompletionOutcome(body.outcome)
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
      }
      const summary = String(body.summary ?? '').trim()
      if (!summary) return c.json({ error: 'Completion summary is required.' }, 400)
      const changedFiles = toStringArray(body.changedFiles ?? body.changed)
      const validation = toStringArray(body.validation)
      const runId = typeof body.runId === 'string' && body.runId.trim() ? body.runId.trim() : undefined
      const residualRisk = typeof body.residualRisk === 'string' ? body.residualRisk : undefined
      try {
        const evidence = this.recordAgentOsCompletionEvidence({
          taskId,
          runId,
          outcome,
          summary,
          changedFiles,
          validation,
          residualRisk,
        })
        const result = this.agentOsTaskStore().complete({
          taskId,
          runId,
          outcome,
          summary,
          evidenceIds: [...toStringArray(body.evidenceIds ?? body.evidence), evidence.id],
          changedFiles,
          validation,
          residualRisk,
          nextActions: toStringArray(body.nextActions),
          metadata: asRecord(body.metadata),
        })
        return c.json({
          project: this.currentProject,
          ok: outcome === 'complete' || outcome === 'partial',
          completion: result.record,
          task: result.task,
          evidence,
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.get('/api/v1/capabilities', (c) => {
      try {
        const report = buildAgentOsCapabilityReport({
          projectDir: this.projectDir,
          scaleDir: this.scaleDir,
          capabilityIds: toStringArray(c.req.query('capabilities') ?? c.req.query('ids')),
        })
        return c.json({ project: this.currentProject, doctor: c.req.query('doctor') === 'true', ...report })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    this.app.get('/api/v1/events', (c) => {
      try {
        const events = this.agentOsExecutionLedger().query({
          taskId: c.req.query('taskId'),
          type: normalizeExecutionEventType(c.req.query('type')),
          since: c.req.query('since'),
          limit: parsePositiveInt(c.req.query('limit'), 100),
        })
        return c.json({ project: this.currentProject, total: events.length, events })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    this.app.get('/api/v1/events/stream', (c) => {
      return streamSSE(c, async (stream) => {
        const events = this.agentOsExecutionLedger().query({
          taskId: c.req.query('taskId'),
          since: c.req.query('since'),
          limit: parsePositiveInt(c.req.query('limit'), 100),
        })
        await stream.writeSSE({
          data: JSON.stringify({ project: this.currentProject, total: events.length }),
          event: 'snapshot',
        })
        for (const event of events) {
          await stream.writeSSE({
            id: event.id,
            event: event.type,
            data: JSON.stringify(event),
          })
        }
      })
    })

    this.app.get('/api/v1/bridges', (c) => {
      try {
        return c.json({
          project: this.currentProject,
          bridges: this.agentOsBridgeRegistry().list(),
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    this.app.post('/api/v1/bridges/register', async (c) => {
      const unauthorized = requireAgentOsLocalToken(c)
      if (unauthorized) return unauthorized
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const name = String(body.name ?? '').trim()
      if (!name) return c.json({ error: 'Bridge name is required.' }, 400)
      try {
        const result = this.agentOsBridgeRegistry().register({
          bridgeId: typeof body.bridgeId === 'string' && body.bridgeId.trim() ? body.bridgeId.trim() : undefined,
          name,
          kind: normalizeAgentOsBridgeKind(body.kind),
          endpoint: typeof body.endpoint === 'string' ? body.endpoint : undefined,
          token: typeof body.token === 'string' ? body.token : undefined,
          scopes: toStringArray(body.scopes),
          capabilityIds: toStringArray(body.capabilityIds ?? body.capabilities),
          metadata: asRecord(body.metadata),
        })
        return c.json({ project: this.currentProject, bridge: result.bridge, token: result.token, event: result.event }, 201)
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
      }
    })

    this.app.post('/api/v1/bridges/:bridgeId/heartbeat', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const token = bridgeTokenFromRequest(c, body)
      try {
        const result = this.agentOsBridgeRegistry().heartbeat(c.req.param('bridgeId'), token)
        return c.json({ project: this.currentProject, bridge: result.bridge, event: result.event })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, statusForAgentOsError(e))
      }
    })

    this.app.post('/api/v1/capabilities/map', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const task = String(body.task ?? body.scenario ?? '').trim()
      if (!task) return c.json({ error: 'Task is required.' }, 400)
      try {
        const radar = evaluateSkillRadar({
          projectDir: this.projectDir,
          scaleDir: this.scaleDir,
          task,
          phase: typeof body.phase === 'string' ? body.phase : undefined,
          level: String(body.level ?? 'M'),
          files: toStringArray(body.files),
          services: toStringArray(body.services ?? body.service),
        })
        const ids = radar.recommendations.map(item => item.id)
        const capabilities = buildAgentOsCapabilityReport({
          projectDir: this.projectDir,
          scaleDir: this.scaleDir,
          capabilityIds: ids.length > 0 ? ids : undefined,
        })
        return c.json({
          project: this.currentProject,
          task,
          ok: radar.ok && capabilities.ok,
          detectedDomains: radar.detectedDomains,
          recommendations: radar.recommendations,
          capabilities,
          fallbacks: radar.fallbacks,
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
      }
    })

    // Full dashboard state
    this.app.get('/api/state', async (c) => c.json(await this.getDashboardState()))

    // Artifact tree
    this.app.get('/api/artifacts', async (c) => c.json(await this.getArtifactTree()))

    // Evolution metrics
    this.app.get('/api/evolution', async (c) => c.json(await this.getEvolutionMetrics()))

    // Detector stats
    this.app.get('/api/detectors', (c) => c.json(this.getDetectorStats()))

    // Recent events
    this.app.get('/api/events', async (c) => {
      const limit = parseInt(c.req.query('limit') ?? '50')
      return c.json(await this.getRecentEvents(limit))
    })

    // Auto-defect stats
    this.app.get('/api/auto-defects', async (c) => c.json(await this.getAutoDefectStats()))

    // Governance metrics (aggregated from MetricsAggregator)
    this.app.get('/api/metrics', (c) => {
      try {
        const metrics = aggregateGovernanceMetrics({
          projectDir: this.projectDir,
          scaleDir: this.scaleDir,
          sinceDays: parseInt(c.req.query('days') ?? '7'),
        })
        return c.json(metrics)
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    // Topology graph
    this.app.get('/api/topology', (c) => c.json(this.getTopology()))

    // Guided tour
    this.app.get('/api/topology/tour', (c) => c.json(generateTour(this.getTopology())))

    // Domain mapping
    this.app.get('/api/topology/domains', (c) => {
      const graph = this.getTopology()
      return c.json(mapDomains(graph))
    })

    // Available documents in .scale/
    this.app.get('/api/documents', (c) => {
      return c.json(this.listDocuments())
    })

    // Serve a document by path
    this.app.get('/api/documents/*', (c) => {
      const docPath = c.req.path.replace('/api/documents/', '')
      return this.serveDocument(docPath, c)
    })

    // Memory/knowledge view. Provider recall is explicit to keep page load cheap.
    this.app.get('/api/knowledge', async (c) => {
      const query = (c.req.query('query') ?? '').trim()
      const limit = parsePositiveInt(c.req.query('limit'), 20)
      const includeProviders = c.req.query('providers') !== 'false'
      const runRecall = c.req.query('recall') === '1' || c.req.query('recall') === 'true'
      const provider = c.req.query('provider')?.trim() || undefined
      return c.json(await this.getKnowledgeReport({ query, limit, includeProviders, runRecall, provider }))
    })

    // Repo-native knowledge base: docs, SQLite knowledge, Graphify graph, and gbrain visualization.
    this.app.get('/api/knowledge-base', (c) => c.json(this.getKnowledgeBaseReport()))

    this.app.get('/api/integrations', (c) => c.json(this.getIntegrationsReport()))
    this.app.get('/api/integrations/agent-connect', (c) => c.json(this.getAgentConnectConfig()))
    this.app.put('/api/integrations/agent-connect', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.saveAgentConnectConfig(body)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.post('/api/integrations/agent-os/bootstrap-local', (c) => {
      const result = this.bootstrapLocalAgentOs()
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.post('/api/integrations/agent-os/acceptance', (c) => {
      const result = this.runAgentOsAcceptance()
      return c.json(result)
    })
    this.app.get('/api/v1/status', (c) => c.json(this.getManagementApiStatus()))
    this.app.post('/api/v1/reload', (c) => c.json({
      ok: true,
      reloadedAt: Date.now(),
      config: this.getAgentConnectConfig(),
      status: this.getManagementApiStatus(),
    }))
    this.app.post('/api/v1/restart', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      if (body.execute === true) {
        const result = restartDashboardService({ projectDir: this.projectDir, scaleDir: this.scaleDir, port: this.port, host: this.host })
        return c.json({ ok: true, executed: true, result })
      }
      return c.json({
        ok: true,
        executed: false,
        action: 'restart-dashboard-service',
        command: `scale dashboard daemon restart --dir "${this.projectDir}" --port ${this.port} --json`,
      })
    })
    this.app.get('/api/v1/config', (c) => c.json(this.getAgentConnectConfig()))
    this.app.get('/api/v1/projects', (c) => c.json({ projects: this.projects, currentProject: this.currentProject }))
    this.app.get('/api/v1/projects/:projectName/sessions', (c) => {
      const project = this.findManagementProject(c.req.param('projectName'))
      if (!project) return c.json({ ok: false, error: 'Project not found.' }, 404)
      return c.json({ ok: true, project, sessions: this.getAgentControlReport().sessions })
    })
    this.app.post('/api/v1/projects/:projectName/send', async (c) => {
      const project = this.findManagementProject(c.req.param('projectName'))
      if (!project) return c.json({ ok: false, error: 'Project not found.' }, 404)
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        const sessionId = normalizeSingleLine(body.sessionId, this.getAgentControlReport().sessions[0]?.sessionId ?? 'default')
        const message = this.getAgentControlPlane().sendMessage(sessionId, {
          text: body.text,
          dryRun: body.dryRun,
          from: normalizeSingleLine(body.from, 'management-api'),
        })
        this.invalidateDashboardReportCaches()
        return c.json({
          ok: true,
          project,
          message,
        })
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.get('/api/v1/projects/:projectName/providers', (c) => {
      const project = this.findManagementProject(c.req.param('projectName'))
      if (!project) return c.json({ ok: false, error: 'Project not found.' }, 404)
      const integrations = this.getIntegrationsReport()
      const agentControl = this.getAgentControlReport()
      return c.json({
        ok: true,
        project,
        providers: integrations.providers,
        channels: integrations.connectorWorkflow.channels,
        platformTargets: agentControl.platformTargets,
        modelOptions: agentControl.modelOptions,
      })
    })
    this.app.post('/api/v1/projects/:projectName/model', async (c) => {
      const project = this.findManagementProject(c.req.param('projectName'))
      if (!project) return c.json({ ok: false, error: 'Project not found.' }, 404)
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        const report = this.getAgentControlReport()
        const sessionId = normalizeSingleLine(body.sessionId, report.sessions[0]?.sessionId ?? 'default')
        const existing = report.sessions.find(session => session.sessionId === sessionId)
        const session = this.getAgentControlPlane().saveSession(sessionId, {
          name: body.name ?? existing?.name,
          platformId: body.platformId ?? existing?.platformId,
          modelId: body.modelId ?? existing?.modelId,
          channelProvider: body.channelProvider ?? existing?.channelProvider,
          commandPrefix: body.commandPrefix ?? existing?.commandPrefix,
          mode: body.mode ?? existing?.mode,
          autoImportKnowledge: typeof body.autoImportKnowledge === 'boolean' ? body.autoImportKnowledge : existing?.autoImportKnowledge,
          localExecutor: typeof body.localExecutor === 'boolean' ? body.localExecutor : existing?.localExecutor,
          executor: body.executor ?? existing?.executor,
          agentCommand: typeof body.agentCommand === 'string' ? body.agentCommand : existing?.agentCommand,
        })
        this.invalidateDashboardReportCaches()
        return c.json({
          ok: true,
          project,
          session,
        })
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.get('/api/v1/cron', (c) => c.json({
      ok: true,
      loops: this.getIntegrationsReport().connectorWorkflow.automationLoops,
    }))
    this.app.post('/api/v1/cron/:id/exec', (c) => {
      const loop = this.getIntegrationsReport().connectorWorkflow.automationLoops.find(item => item.id === c.req.param('id'))
      if (!loop) return c.json({ ok: false, error: 'Cron loop not found.' }, 404)
      return c.json({
        ok: true,
        executedAt: Date.now(),
        loop,
        result: loop.enabled ? 'trigger-recorded' : 'loop-disabled',
        dashboardService: this.getDashboardServiceStatus(),
      })
    })
    this.app.get('/api/v1/bridge/adapters', (c) => c.json(this.getBridgeAdaptersReport()))
    this.app.get('/bridge/sessions', (c) => c.json(this.getBridgeSessionsReport()))
    this.app.post('/bridge/sessions', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        return c.json({ ok: true, session: this.createBridgeSession(body), ...this.getBridgeSessionsReport() })
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.post('/bridge/events', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        return c.json(this.ingestBridgeEvent(body))
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.get('/bridge/sessions/:id', (c) => {
      const session = this.getBridgeSession(c.req.param('id'))
      return session ? c.json({ ok: true, session }) : c.json({ ok: false, error: 'Bridge session not found.' }, 404)
    })
    this.app.get('/bridge/sessions/:id/events', (c) => {
      try {
        return c.json(this.getBridgeSessionEvents(c.req.param('id'), {
          cursor: c.req.query('cursor'),
          limit: c.req.query('limit'),
        }))
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.delete('/bridge/sessions/:id', (c) => {
      const deleted = this.deleteBridgeSession(c.req.param('id'))
      return deleted ? c.json({ ok: true, deleted }) : c.json({ ok: false, error: 'Bridge session not found.' }, 404)
    })
    this.app.post('/bridge/sessions/switch', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        return c.json({ ok: true, session: this.switchBridgeSession(body), ...this.getBridgeSessionsReport() })
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.post('/agent-connect/webhook', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      try {
        return c.json(this.ingestAgentConnectWebhook(body))
      } catch (error) {
        return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
      }
    })
    this.app.get('/api/integrations/feishu/route', (c) => c.json(this.getFeishuRouteSummary()))
    this.app.get('/api/integrations/feishu/routes', (c) => c.json(this.getFeishuRouteSummaries()))
    this.app.put('/api/integrations/feishu/route', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.saveFeishuRouteConfig(body)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.get('/api/integrations/knowledge/tencent-ima', (c) => c.json(this.getTencentImaKnowledgeProviderConfig()))
    this.app.put('/api/integrations/knowledge/tencent-ima', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.saveTencentImaKnowledgeProviderConfig(body)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.post('/api/integrations/feishu/actions/:action', (c) => {
      return c.json(this.runFeishuIntegrationAction(c.req.param('action')))
    })
    this.app.post('/api/integrations/feishu/auth/start', (c) => {
      return c.json(this.startFeishuAuthLogin())
    })
    this.app.post('/api/integrations/feishu/config/start', (c) => {
      return c.json(this.startFeishuConfigInit())
    })
    this.app.post('/api/integrations/feishu/auth/complete', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.completeFeishuAuthLogin(typeof body.deviceCode === 'string' ? body.deviceCode : undefined)
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.get('/api/integrations/feishu/cli-job', (c) => c.json({ ok: true, job: this.getFeishuCliJobReport() }))

    this.app.post('/api/integrations/setup/run', (c) => {
      const result = this.startIntegrationSetupRun()
      return c.json(result, result.ok ? 200 : 409)
    })
    this.app.get('/api/integrations/setup/run', (c) => c.json({ ok: true, run: this.integrationSetupRun }))

    this.app.get('/api/integrations/feishu/bridge', (c) => c.json({ ok: true, ...this.getFeishuBridgeReport() }))
    this.app.post('/api/integrations/feishu/bridge/start', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.startFeishuBridge(typeof body.sessionId === 'string' ? body.sessionId : undefined)
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.post('/api/integrations/feishu/bridge/stop', (c) => {
      this.feishuBridge?.stop()
      this.invalidateDashboardReportCaches()
      return c.json({ ok: true, ...this.getFeishuBridgeReport() })
    })

    this.app.get('/api/v1/governance/config', (c) => c.json(this.getGovernanceConfig()))
    this.app.put('/api/v1/governance/config/policy', async (c) => {
      const body = await c.req.json<{ yaml?: string }>().catch((): { yaml?: string } => ({}))
      const result = this.saveGovernancePolicy(body.yaml)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.put('/api/v1/governance/config/thresholds', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.saveGovernanceThresholds(body)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })
    this.app.put('/api/v1/governance/config/memory-providers', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const result = this.saveGovernanceMemoryProviders(body)
      if (result.ok) this.invalidateDashboardReportCaches()
      return c.json(result, result.ok ? 200 : 400)
    })

    this.app.get('/api/agent-control', (c) => c.json(this.getAgentControlReport()))
    registerMediaApi(this.app, { projectDir: this.projectDir })
    registerStandardsApi(this.app, {
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      homeDir: this.homeDir,
      store: this.store ?? undefined,
      fsm: this.fsm ?? undefined,
    })
    const routeCtx = {
      app: this.app,
      getProjectDir: () => this.projectDir,
      getScaleDir: () => this.scaleDir,
      getCurrentProject: () => this.currentProject,
      getAgentControlPlane: () => this.getAgentControlPlane(),
      getOrchestrator: () => this.orchestrator,
      getPromptStudioReport: () => this.getPromptStudioReport(),
      invalidateCaches: () => this.invalidateDashboardReportCaches(),
      registerCleanup: (cleanup: () => void) => {
        this.activeStreamCleanups.add(cleanup)
        return () => { this.activeStreamCleanups.delete(cleanup) }
      },
      authToken: this.authToken,
    }
    registerPromptRoutes(routeCtx)
    registerCortexRoutes(routeCtx)
    registerSkillRoutes(routeCtx)
    registerSyncRoutes(routeCtx)
    registerLearningRoutes(routeCtx)
    registerSecurityRoutes(routeCtx)
    registerAgentRuntimeRoutes(routeCtx)
    registerEvidenceRoutes(routeCtx)
    registerTaskReviewRoutes(routeCtx)
    registerSystemRoutes(routeCtx)

    const serveAgentPlan = async (c: Context, body: Record<string, unknown>) => {
      const task = String(body.task ?? body.scenario ?? '').trim()
      if (!task) return c.json({ error: 'Task is required.' }, 400)
      try {
        return c.json(await this.createDashboardAgentPlanReport({ ...body, task }))
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 400)
      }
    }

    this.app.get('/api/agent/plan', async (c) => serveAgentPlan(c, {
      task: c.req.query('task') ?? c.req.query('scenario') ?? '',
      taskId: c.req.query('taskId'),
      level: c.req.query('level'),
      files: c.req.query('files'),
      services: c.req.query('services') ?? c.req.query('service'),
      budget: c.req.query('budget'),
    }))

    this.app.post('/api/agent/plan', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      return serveAgentPlan(c, body)
    })

    // Available FSM actions for artifact
    this.app.get('/api/artifacts/:id/actions', async (c) => {
      if (!this.fsm) return c.json({ error: 'FSM not available' }, 503)
      try {
        const actions = await this.fsm.availableActions(c.req.param('id'))
        return c.json({ id: c.req.param('id'), actions })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })
  }

  // ── SSE (Server-Sent Events) ─────────────────────────────────────────

  private setupSSE(): void {
    this.app.get('/api/stream', (c) => {
      return streamSSE(c, async (stream) => {
        // Send initial state
        const state = await this.getDashboardState()
        await stream.writeSSE({ data: JSON.stringify({ type: 'init', state }), event: 'init' })

        // Subscribe to EventBus for real-time updates
        let alive = true
        let wakeSleep: (() => void) | null = null
        let sleepTimer: ReturnType<typeof setTimeout> | null = null

        const heartbeat = setInterval(async () => {
          if (!alive) return
          try {
            await stream.writeSSE({ data: '{}', event: 'heartbeat' })
          } catch {
            cleanup()
          }
        }, 30000)
        heartbeat.unref?.()

        // Listen for events (runtime bus + internal agent-control bus)
        const forward = async (event: BusEvent): Promise<void> => {
          if (!alive) return
          try {
            await stream.writeSSE({
              data: JSON.stringify({
                type: 'event',
                event: {
                  type: event.type,
                  timestamp: event.timestamp,
                  artifactId: event.artifactId,
                  payload: event.payload,
                },
              }),
              event: 'event',
            })
          } catch {
            cleanup()
          }
        }
        const unsubRuntime = this.bus?.on('*', forward)
        const unsubAgent = this.agentControlBus.on('*', forward)

        const cleanup = () => {
          if (!alive) return
          alive = false
          clearInterval(heartbeat)
          if (sleepTimer) {
            clearTimeout(sleepTimer)
            sleepTimer = null
          }
          unsubRuntime?.unsubscribe()
          unsubAgent.unsubscribe()
          this.activeStreamCleanups.delete(cleanup)
          const wake = wakeSleep
          wakeSleep = null
          wake?.()
        }

        this.activeStreamCleanups.add(cleanup)
        stream.onAbort(cleanup)

        // Keep alive until client disconnects or DashboardServer.stop() runs
        try {
          while (alive) {
            await new Promise<void>(resolveSleep => {
              wakeSleep = resolveSleep
              sleepTimer = setTimeout(() => {
                sleepTimer = null
                wakeSleep = null
                resolveSleep()
              }, 1000)
              sleepTimer.unref?.()
            })
          }
        } finally {
          cleanup()
        }
      })
    })
  }

  // ── Write Operations ─────────────────────────────────────────────────

  private setupWriteOps(): void {
    this.app.put('/api/documents/*', async (c) => {
      const docPath = c.req.path.replace('/api/documents/', '')
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      if (typeof body.content !== 'string') return c.json({ error: 'Missing required field: content' }, 400)

      const result = this.writeDashboardDocument(docPath, body.content)
      if (!result.ok) return c.json({ error: result.error }, result.status)
      const evidence = this.recordDashboardDocumentEvidence('edit', result.document)
      return c.json({ success: true, document: result.document, evidence })
    })

    this.app.post('/api/knowledge-base/documents/import', async (c) => {
      const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
      const name = typeof body.name === 'string' ? body.name : ''
      const content = typeof body.content === 'string' ? body.content : ''
      const type = typeof body.type === 'string' ? body.type : undefined
      if (!content.trim()) return c.json({ error: 'Missing required field: content' }, 400)

      const result = this.importKnowledgeDocument({ name, content, type })
      if (!result.ok) return c.json({ error: result.error }, result.status)
      const evidence = this.recordDashboardDocumentEvidence('knowledge-import', result.document)
      return c.json({ success: true, document: result.document, evidence })
    })

    // Artifact transition
    this.app.post('/api/artifacts/:id/transition', async (c) => {
      if (!this.fsm || !this.store) return c.json({ error: 'FSM or store not available' }, 503)
      const id = c.req.param('id')
      const body = await c.req.json<{ action: string; reason?: string }>()
      if (!body.action) return c.json({ error: 'Missing required field: action' }, 400)

      try {
        const artifact = await this.store.get(id)
        if (!artifact) return c.json({ error: `Artifact not found: ${id}` }, 404)

        const available = await this.fsm.availableActions(id)
        if (!available.includes(body.action)) {
          return c.json({
            error: `Action "${body.action}" not available for ${artifact.type} in state "${artifact.status}"`,
            availableActions: available,
          }, 400)
        }

        const result = await this.fsm.transition(id, body.action, {
          actor: { kind: 'system', component: 'dashboard' },
          reason: body.reason ?? `Dashboard transition: ${body.action}`,
        })

        if (!result.success) return c.json({ error: 'Transition blocked', blockedBy: result.blockedBy }, 422)
        return c.json({ success: true, artifact: result.artifact, effectsExecuted: result.effectsExecuted })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    // Lesson approve
    this.app.post('/api/lessons/:id/approve', async (c) => {
      if (!this.fsm || !this.store) return c.json({ error: 'FSM or store not available' }, 503)
      const id = c.req.param('id')
      try {
        const artifact = await this.store.get(id)
        if (!artifact || artifact.type !== 'Lesson') return c.json({ error: `Lesson not found: ${id}` }, 404)
        if (artifact.status !== 'PROPOSED') return c.json({ error: `Lesson is "${artifact.status}", can only approve from PROPOSED` }, 400)
        const body: { reason?: string } = await c.req.json<{ reason?: string }>().catch(() => ({}))
        const result = await this.fsm.transition(id, 'review', {
          actor: { kind: 'system', component: 'dashboard' },
          reason: body.reason ?? 'Approved via dashboard',
        })
        if (!result.success) return c.json({ error: 'Transition blocked', blockedBy: result.blockedBy }, 422)
        return c.json({ success: true, artifact: result.artifact })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    // Lesson reject
    this.app.post('/api/lessons/:id/reject', async (c) => {
      if (!this.fsm || !this.store) return c.json({ error: 'FSM or store not available' }, 503)
      const id = c.req.param('id')
      try {
        const artifact = await this.store.get(id)
        if (!artifact || artifact.type !== 'Lesson') return c.json({ error: `Lesson not found: ${id}` }, 404)
        if (artifact.status !== 'PROPOSED') return c.json({ error: `Lesson is "${artifact.status}", can only reject from PROPOSED` }, 400)
        const body: { reason?: string } = await c.req.json<{ reason?: string }>().catch(() => ({}))
        const result = await this.fsm.transition(id, 'reject', {
          actor: { kind: 'system', component: 'dashboard' },
          reason: body.reason ?? 'Rejected via dashboard',
        })
        if (!result.success) return c.json({ error: 'Transition blocked', blockedBy: result.blockedBy }, 422)
        return c.json({ success: true, artifact: result.artifact })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      }
    })

    this.app.post('/api/knowledge/local/:id/review', async (c) => {
      const id = c.req.param('id')
      const body: { action?: string; reason?: string } = await c.req.json<{ action?: string; reason?: string }>().catch(() => ({}))
      const action = normalizeMemoryReviewAction(body.action)
      if (!action) {
        return c.json({
          error: 'Invalid memory review action',
          allowedActions: MEMORY_REVIEW_ACTIONS,
        }, 400)
      }

      let brain: MemoryBrain | null = null
      try {
        brain = new MemoryBrain({ projectDir: this.projectDir, scaleDir: this.scaleDir })
        const report = brain.review(id, action, {
          reason: body.reason ?? `Dashboard memory review: ${action}`,
          actor: 'dashboard',
        })
        if (!report.ok || !report.node) {
          return c.json({
            error: report.warnings[0] ?? 'Memory review transition blocked',
            warnings: report.warnings,
            action,
            previousStatus: report.previousStatus,
            node: report.node,
          }, report.node ? 422 : 404)
        }

        const evidence = this.recordMemoryReviewEvidence({
          action,
          node: report.node,
          previousStatus: report.previousStatus,
          reason: body.reason,
        })
        return c.json({
          success: true,
          action,
          previousStatus: report.previousStatus,
          node: report.node,
          warnings: report.warnings,
          evidence,
        })
      } catch (e) {
        return c.json({ error: e instanceof Error ? e.message : String(e) }, 500)
      } finally {
        brain?.close()
      }
    })
  }

  // ── Data Collection ──────────────────────────────────────────────────

  private recordMemoryReviewEvidence(input: {
    action: MemoryReviewAction
    node: MemoryNode
    previousStatus?: string
    reason?: string
  }): RuntimeEvidenceRecord {
    const ledger = new RuntimeEvidenceLedger({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    })
    return ledger.record({
      taskId: 'dashboard-memory-review',
      kind: 'manual',
      status: 'passed',
      title: `Dashboard memory review: ${input.action} ${input.node.id}`,
      summary: `Memory node ${input.node.id} transitioned from ${input.previousStatus ?? 'unknown'} to ${input.node.status}.`,
      artifacts: ['.scale/memory/brain.sqlite', ...input.node.evidencePaths],
      metadata: {
        action: input.action,
        nodeId: input.node.id,
        previousStatus: input.previousStatus,
        nextStatus: input.node.status,
        reason: input.reason,
        source: 'dashboard',
        resolutionKey: `memory-review:${input.node.id}`,
      },
    })
  }

  private recordDashboardDocumentEvidence(
    action: 'edit' | 'knowledge-import',
    document: DashboardDocumentSummary,
  ): RuntimeEvidenceRecord {
    const ledger = new RuntimeEvidenceLedger({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    })
    return ledger.record({
      taskId: 'dashboard-document-maintenance',
      kind: 'manual',
      status: 'passed',
      title: `Dashboard ${action}: ${document.path}`,
      summary: `Dashboard ${action} wrote ${document.path}.`,
      artifacts: [document.path],
      metadata: {
        action,
        path: document.path,
        source: 'dashboard',
        resolutionKey: `dashboard-document:${document.path}`,
      },
    })
  }

  async getDashboardState(): Promise<DashboardState> {
    const [artifacts, evolutionMetrics, detectorStats, autoDefectStats, recentEvents] = await Promise.all([
      this.getArtifactTree(),
      this.getEvolutionMetrics(),
      Promise.resolve(this.getDetectorStats()),
      this.getAutoDefectStats(),
      this.getRecentEvents(20),
    ])
    return { artifacts, evolutionMetrics, detectorStats, autoDefectStats, recentEvents, timestamp: Date.now() }
  }

  async getArtifactTree(): Promise<ArtifactTreeNode[]> {
    if (!this.store) return []
    const artifacts = await this.store.query({})
    const byId = new Map<string, ArtifactTreeNode>()

    for (const a of artifacts) {
      byId.set(a.id, {
        id: a.id, type: a.type, title: a.title, status: a.status, version: a.version, children: [],
        gates: a.gates?.map((g: Gate) => ({ name: g.name, required: g.required, passed: g.passed })),
      })
    }

    for (const a of artifacts) {
      if (a.parents?.length) {
        for (const pid of a.parents) {
          const parent = byId.get(pid)
          const child = byId.get(a.id)
          if (parent && child) parent.children.push(child)
        }
      }
    }

    return artifacts
      .filter(a => !a.parents?.length)
      .map(a => byId.get(a.id)!)
      .filter(Boolean)
  }

  async getEvolutionMetrics(): Promise<EvolutionMetrics | null> {
    return this.evaluator?.evaluate() ?? null
  }

  getDetectorStats(): DetectorStatSummary[] {
    if (!this.detectorTracker) return []
    return this.detectorTracker.getAllStats().map(s => ({
      name: s.detectorName,
      totalTriggers: s.totalTriggers,
      bySeverity: s.bySeverity,
      lastTrigger: s.recentTriggers.length > 0 ? s.recentTriggers[s.recentTriggers.length - 1]?.triggeredAt : undefined,
    }))
  }

  async getAutoDefectStats(): Promise<AutoDefectSummary | null> {
    if (!this.store) return null
    const defects = await this.store.query({ type: 'Defect' })
    const autoCreated = defects.filter(d => (d.payload as Record<string, unknown>)?.autoCreated === true)

    const byRootCause: Record<string, number> = {}
    const bySeverity: Record<string, number> = {}
    for (const d of autoCreated) {
      const p = d.payload as Record<string, unknown>
      byRootCause[(p.rootCauseCategory as string) ?? 'unknown'] = (byRootCause[(p.rootCauseCategory as string) ?? 'unknown'] ?? 0) + 1
      bySeverity[(p.severity as string) ?? 'unknown'] = (bySeverity[(p.severity as string) ?? 'unknown'] ?? 0) + 1
    }

    const recentDefects: RecentDefect[] = autoCreated.slice(-10).reverse().map(d => {
      const p = d.payload as Record<string, unknown>
      return {
        id: d.id, title: d.title,
        rootCause: (p.rootCauseCategory as string) ?? 'unknown',
        severity: (p.severity as string) ?? 'unknown',
        detector: (p.detector as string) ?? 'unknown',
        createdAt: d.createdAt ?? (p.timestamp as number ?? 0),
      }
    })

    return { totalDefects: defects.length, autoCreatedCount: autoCreated.length, byRootCause, bySeverity, recentDefects }
  }

  async getRecentEvents(limit: number): Promise<RecentEvent[]> {
    if (!this.bus) return []
    const events = await this.bus.query({ limit })
    return events.map(e => ({
      type: e.type, timestamp: e.timestamp, artifactId: e.artifactId,
      data: e.payload as Record<string, unknown>,
    }))
  }

  getTopology(): TopologyGraph {
    const raw = dumpCodeGraphData({ projectDir: this.projectDir })
    return classifyLayers(raw)
  }

  private getProjectsSummary(sinceDays: number, limit: number): DashboardProjectsSummaryReport {
    const projects = this.projects.slice(0, limit).map(project => this.getProjectOverview(project, sinceDays))
    const warnings = projects.flatMap(project => project.warnings.map(warning => `${project.project.name}: ${warning}`))
    return {
      generatedAt: Date.now(),
      sinceDays,
      currentProjectId: this.currentProject.id,
      totals: {
        projects: projects.length,
        readyProjects: projects.filter(project => project.health === 'ready').length,
        warningProjects: projects.filter(project => project.health === 'warning').length,
        missingProjects: projects.filter(project => project.health === 'missing').length,
        documents: sum(projects, project => project.documents.total),
        localMemoryNodes: sum(projects, project => project.knowledge.total),
        activeMemoryNodes: sum(projects, project => project.knowledge.active),
        commandRuns: sum(projects, project => project.metrics.commandRuns),
        failedCommandRuns: sum(projects, project => project.metrics.failedCommandRuns),
        gateFailures: sum(projects, project => project.metrics.gateFailures),
      },
      projects,
      warnings,
    }
  }

  private getProjectOverview(project: DashboardProjectSummary, sinceDays: number): DashboardProjectOverview {
    const warnings: string[] = []
    const scaleDirExists = existsSync(project.scaleDir)
    if (!scaleDirExists) warnings.push('.scale directory is missing')
    const documents = this.listDocumentsFor(project.projectDir, project.scaleDir)
    const knowledge = this.getLocalKnowledgeSummary(project, warnings)
    const metrics = this.getGovernanceMetricSummary(project, sinceDays, warnings)
    const health: DashboardProjectOverview['health'] = !scaleDirExists
      ? 'missing'
      : warnings.length > 0
        ? 'warning'
        : 'ready'

    return {
      project,
      health,
      scaleDirExists,
      documents: {
        total: documents.length,
        byType: countBy(documents, document => document.type),
      },
      knowledge,
      metrics,
      warnings,
    }
  }

  private getDashboardServiceStatus() {
    const now = Date.now()
    if (this.dashboardServiceStatusCache && this.dashboardServiceStatusCache.expiresAt > now) {
      return this.dashboardServiceStatusCache.value
    }
    const value = readDashboardServiceStatus({
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      host: '127.0.0.1',
      port: this.port,
    })
    this.dashboardServiceStatusCache = {
      expiresAt: now + DASHBOARD_SERVICE_STATUS_CACHE_TTL_MS,
      value,
    }
    return value
  }

  private invalidateDashboardReportCaches(): void {
    this.dashboardServiceStatusCache = null
    this.agentControlReportCache = null
    this.integrationsReportCache = null
    this.dashboardCapabilityReportCache = null
  }

  private runDashboardServiceAction(action: string) {
    const options = {
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
      host: '127.0.0.1',
      port: this.port,
    }
    if (action === 'ensure') {
      return { ok: true, action, service: ensureDashboardService(options) }
    }
    if (action === 'start') {
      return { ok: true, action, service: startDashboardService(options) }
    }
    if (action === 'restart') {
      return { ok: true, action, service: restartDashboardService(options) }
    }
    throw new Error(`Unsupported dashboard service action: ${action}`)
  }

  private getDashboardCapabilityReport(): DashboardCapabilityReport {
    const now = Date.now()
    if (this.dashboardCapabilityReportCache && this.dashboardCapabilityReportCache.expiresAt > now) {
      return this.dashboardCapabilityReportCache.value
    }
    const warnings: string[] = []
    let metrics: ReturnType<typeof aggregateGovernanceMetrics> | null = null
    try {
      metrics = aggregateGovernanceMetrics({
        projectDir: this.projectDir,
        scaleDir: this.scaleDir,
        sinceDays: 7,
      })
    } catch (error) {
      warnings.push(`metrics aggregation failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    const scaleDirExists = existsSync(this.scaleDir)
    const documents = this.listDocuments()
    const memoryDb = join(this.scaleDir, 'memory', 'brain.sqlite')
    const modelUsageFile = join(this.scaleDir, 'model-usage', 'usage.jsonl')
    const runtimeEvidenceDir = join(this.scaleDir, 'evidence', 'runtime')
    const commandRunsDir = join(this.scaleDir, 'evidence', 'command-runs')
    const aiOsRunsDir = join(this.scaleDir, 'ai-os', 'runs')
    const promptReport = this.getPromptStudioReport()
    const knowledgeBaseSummary = this.getKnowledgeBaseCapabilitySummary(documents)
    const integrationsReport = this.getIntegrationsReport()
    const agentControlReport = this.getAgentControlReport()
    const dashboardService = this.getDashboardServiceStatus()
    const feishuProvider = integrationsReport.providers.find(provider => provider.id === 'feishu')
    const connectorWorkflow = integrationsReport.connectorWorkflow
    const runtimeEvidenceCount = countMatchingFiles(runtimeEvidenceDir, file => file.endsWith('.json'))
    const commandRunCount = metrics?.commandRuns.total ?? countMatchingFiles(commandRunsDir, file => file.endsWith('.json'))
    const agentCollaborationRuns = inspectAiOsAgentCollaborationReports(aiOsRunsDir)
    const modelUsageCount = metrics?.modelUsage.totalRecords ?? 0
    const memoryCount = this.getLocalKnowledgeSummary(this.currentProject, warnings).total
    const busAvailable = Boolean(this.bus)
    const artifactTransitions = Boolean(this.fsm && this.store)
    const dataSources: DashboardDataSourceSignal[] = [
      {
        id: 'project-scale-dir',
        title: 'Project .scale state',
        description: 'Workspace governance state and local evidence root.',
        status: scaleDirExists ? 'ready' : 'missing',
        refreshMode: 'snapshot',
        source: this.scaleDir,
        count: scaleDirExists ? 1 : 0,
        lastUpdated: latestMtime(this.scaleDir),
        emptyReason: scaleDirExists ? undefined : 'The project has no .scale directory yet.',
        action: scaleDirExists ? undefined : 'Run scale bootstrap or initialize the workflow in this project.',
      },
      {
        id: 'dashboard-service',
        title: 'Dashboard service watchdog',
        description: 'Resident dashboard supervisor, health checks, PID files, restart count, and logs.',
        status: dashboardService.supervisorAlive ? 'ready' : dashboardService.serverAlive ? 'partial' : 'missing',
        refreshMode: 'polling',
        source: dashboardService.serviceDir,
        count: dashboardService.restartCount,
        lastUpdated: dashboardService.lastHeartbeatAt,
        emptyReason: dashboardService.supervisorAlive
          ? undefined
          : dashboardService.serverAlive
            ? 'Dashboard server is running without the resident watchdog.'
            : 'Dashboard resident service is not running.',
        action: dashboardService.supervisorAlive ? undefined : 'Run scale dashboard daemon ensure --dir .',
      },
      {
        id: 'runtime-evidence',
        title: 'Runtime evidence ledger',
        description: 'Pass/fail/resolved records produced by governed workflow runs.',
        status: runtimeEvidenceCount > 0 ? 'ready' : 'missing',
        refreshMode: 'polling',
        source: runtimeEvidenceDir,
        count: runtimeEvidenceCount,
        lastUpdated: latestMtime(runtimeEvidenceDir),
        emptyReason: runtimeEvidenceCount > 0 ? undefined : 'No runtime evidence JSON files were found.',
        action: runtimeEvidenceCount > 0 ? undefined : 'Run a governed verify/preflight command that records runtime evidence.',
      },
      {
        id: 'command-runs',
        title: 'Command run evidence',
        description: 'Recorded shell/tool executions, pass rate, and output compression savings.',
        status: commandRunCount > 0 ? 'ready' : 'missing',
        refreshMode: 'polling',
        source: commandRunsDir,
        count: commandRunCount,
        lastUpdated: latestMtime(commandRunsDir),
        emptyReason: commandRunCount > 0 ? undefined : 'No command-run evidence files were found.',
        action: commandRunCount > 0 ? undefined : 'Run commands through the governed runtime or preflight pipeline.',
      },
      {
        id: 'model-usage',
        title: 'Model usage ledger',
        description: 'Actual model token usage and cache savings from scale token record/report.',
        status: modelUsageCount > 0 ? 'ready' : 'missing',
        refreshMode: 'polling',
        source: modelUsageFile,
        count: modelUsageCount,
        lastUpdated: latestMtime(modelUsageFile),
        emptyReason: modelUsageCount > 0 ? undefined : 'No model usage ledger is present, so token/cost charts are empty.',
        action: modelUsageCount > 0 ? undefined : 'Record provider usage with scale token record, then refresh the dashboard.',
      },
      {
        id: 'memory-brain',
        title: 'gbrain memory',
        description: 'Local gbrain memory nodes used by the knowledge page.',
        status: existsSync(memoryDb) ? (memoryCount > 0 ? 'ready' : 'partial') : 'missing',
        refreshMode: 'polling',
        source: memoryDb,
        count: memoryCount,
        lastUpdated: latestMtime(memoryDb),
        emptyReason: existsSync(memoryDb) ? (memoryCount > 0 ? undefined : 'The memory database exists but has no nodes.') : 'No local gbrain database exists.',
        action: memoryCount > 0 ? undefined : 'Capture or approve project memory through the memory workflow.',
      },
      {
        id: 'knowledge-base',
        title: 'Knowledge base',
        description: 'Repo-native knowledge documents, SQLite knowledge entries, Karpathy guidance, and Graphify knowledge graph.',
        status: knowledgeBaseSummary.documents + knowledgeBaseSummary.entries + knowledgeBaseSummary.graphNodes > 0 ? 'ready' : 'missing',
        refreshMode: 'polling',
        source: `${join(this.scaleDir, 'knowledge.db')} + ${join(this.projectDir, 'graphify-out')} + knowledge docs`,
        count: knowledgeBaseSummary.documents + knowledgeBaseSummary.entries,
        lastUpdated: knowledgeBaseSummary.lastUpdated
          ?? latestMtime(join(this.scaleDir, 'knowledge.db'))
          ?? latestMtime(join(this.projectDir, 'graphify-out')),
        emptyReason: knowledgeBaseSummary.documents + knowledgeBaseSummary.entries + knowledgeBaseSummary.graphNodes > 0
          ? undefined
          : 'No knowledge docs, knowledge.db entries, or Graphify graph were found.',
        action: knowledgeBaseSummary.documents + knowledgeBaseSummary.entries + knowledgeBaseSummary.graphNodes > 0
          ? undefined
          : 'Add knowledge docs, run the knowledge ingestion flow, or generate graphify-out/graph.json.',
      },
      {
        id: 'documents',
        title: 'Documents and prototypes',
        description: 'Markdown, JSON, and HTML artifacts available for preview, copy, and download.',
        status: documents.length > 0 ? 'ready' : 'missing',
        refreshMode: 'polling',
        source: `${this.projectDir}/docs + ${this.scaleDir}/docs + ${this.scaleDir}/artifacts + knowledge graph entry docs`,
        count: documents.length,
        lastUpdated: latestMtimeForDocuments(documents, this.projectDir, this.scaleDir),
        emptyReason: documents.length > 0 ? undefined : 'No previewable docs or HTML prototypes were found.',
        action: documents.length > 0 ? undefined : 'Generate or add docs/artifacts under docs, .scale/docs, or .scale/artifacts.',
      },
      {
        id: 'prompt-studio',
        title: 'Prompt Studio',
        description: 'Built-in vibe coding templates, prompt packs, and optimizer API.',
        status: promptReport.summary.vibeTemplates + promptReport.summary.phasePrompts > 0 ? 'ready' : 'missing',
        refreshMode: 'snapshot',
        source: 'src/prompts + .scale/prompts',
        count: promptReport.summary.vibeTemplates + promptReport.summary.phasePrompts + promptReport.summary.packs,
        emptyReason: promptReport.summary.vibeTemplates + promptReport.summary.phasePrompts > 0 ? undefined : 'No prompt templates were discovered.',
        action: promptReport.summary.vibeTemplates + promptReport.summary.phasePrompts > 0 ? undefined : 'Add project prompts under .scale/prompts or use built-in templates.',
      },
      {
        id: 'agent-collaboration',
        title: 'Agent collaboration plans',
        description: 'Machine-readable AI OS agent role plans, DAG handoffs, review gates, token budgets, and separate execution evidence when an Agent Executor is connected.',
        status: agentCollaborationRuns.settledAgentExecution > 0 ? 'ready' : agentCollaborationRuns.withAgentCollaboration > 0 ? 'partial' : agentCollaborationRuns.totalReports > 0 ? 'partial' : 'missing',
        refreshMode: 'polling',
        source: aiOsRunsDir,
        count: agentCollaborationRuns.withAgentCollaboration,
        lastUpdated: agentCollaborationRuns.lastUpdated,
        emptyReason: agentCollaborationRuns.settledAgentExecution > 0
          ? undefined
          : agentCollaborationRuns.withAgentCollaboration > 0
            ? `${agentCollaborationRuns.withAgentCollaboration} AI OS run report(s) include agentCollaboration, but none have settled agentExecution evidence yet.`
            : agentCollaborationRuns.totalReports > 0
            ? 'AI OS run reports exist, but none include agentCollaboration yet. Re-run scale ai-os plan/run with the current runtime.'
            : 'No AI OS run reports with agent collaboration plans were found.',
        action: agentCollaborationRuns.settledAgentExecution > 0
          ? undefined
          : agentCollaborationRuns.withAgentCollaboration > 0
            ? 'Run scale ai-os run --mode guarded --verify "<command>" --task "<task>" --json to settle agent execution evidence.'
            : 'Run scale agent plan --task "<task>" --json or scale ai-os run --dry-run --task "<task>" --json.',
      },
      {
        id: 'agent-control-plane',
        title: 'Agent control plane',
        description: 'Dashboard-managed agent sessions, model selection, channel routing, message queue, and agent reply inbox.',
        status: agentControlReport.summary.ready > 0 ? 'ready' : agentControlReport.summary.sessions > 0 ? 'partial' : 'missing',
        refreshMode: 'polling',
        source: `${join(this.scaleDir, 'agents', 'control-plane.json')} + ${join(this.scaleDir, 'agents', 'messages')}`,
        count: agentControlReport.summary.sessions,
        lastUpdated: latestMtime(join(this.scaleDir, 'agents')),
        emptyReason: agentControlReport.summary.ready > 0 ? undefined : agentControlReport.warnings[0] ?? 'No ready agent control session is configured.',
        action: agentControlReport.summary.ready > 0 ? undefined : 'Open Agent Control and configure platform, model, and message route.',
      },
      {
        id: 'agent-connect-workflow',
        title: 'Agent connector workflow',
        description: 'cc-connect style channel catalog, Bridge protocol, management API, webhook, cron, heartbeat, and resident dashboard controls.',
        status: connectorWorkflow.config.configured ? 'ready' : connectorWorkflow.config.enabled ? 'partial' : 'missing',
        refreshMode: 'polling',
        source: connectorWorkflow.config.configPath,
        count: connectorWorkflow.summary.channels,
        lastUpdated: latestMtime(connectorWorkflow.config.configPath),
        emptyReason: connectorWorkflow.config.configured ? undefined : connectorWorkflow.warnings[0] ?? 'Agent connector workflow is not configured.',
        action: connectorWorkflow.config.configured ? undefined : 'Open Integrations and save the Agent Connect Bridge/Management configuration.',
      },
      {
        id: 'feishu-channel',
        title: 'Feishu/Lark message channel',
        description: 'lark-cli based mobile notifications, command intake, event streams, and online knowledge-channel setup.',
        status: feishuProvider?.status ?? 'missing',
        refreshMode: 'snapshot',
        source: feishuProvider?.commandPath ?? 'lark-cli + docs/guides/FEISHU_INTEGRATION.md',
        count: feishuProvider?.commandAvailable ? 1 : 0,
        lastUpdated: latestMtime(join(this.projectDir, 'docs', 'guides', 'FEISHU_INTEGRATION.md')),
        emptyReason: feishuProvider?.warnings[0],
        action: feishuProvider?.nextAction,
      },
      {
        id: 'event-stream',
        title: 'Realtime event stream',
        description: 'Server-sent events used to refresh live runtime changes.',
        status: busAvailable ? 'ready' : 'partial',
        refreshMode: busAvailable ? 'sse' : 'polling',
        source: '/api/stream',
        count: busAvailable ? 1 : 0,
        emptyReason: busAvailable ? undefined : 'The dashboard server is running heartbeat-only SSE because no runtime EventBus was injected.',
        action: busAvailable ? undefined : 'Start the dashboard from an embedded runtime or wire an EventBus into serve.',
      },
      {
        id: 'artifact-fsm',
        title: 'Workflow artifact transitions',
        description: 'Dashboard write path for artifact actions and lesson review transitions.',
        status: artifactTransitions ? 'ready' : 'partial',
        refreshMode: 'manual',
        source: '/api/artifacts/:id/actions + /api/artifacts/:id/transition',
        count: artifactTransitions ? 1 : 0,
        emptyReason: artifactTransitions ? undefined : 'The HTTP dashboard was started without artifact store/FSM injection.',
        action: artifactTransitions ? undefined : 'Wire the serve entrypoint to an artifact store and FSM before enabling dashboard transitions.',
      },
    ]
    const summary = summarizeDataSources(dataSources)
    const report: DashboardCapabilityReport = {
      project: this.currentProject,
      generatedAt: Date.now(),
      tier: resolveCapabilityTier({ commandExists: (command: string) => Boolean(resolveExternalCommandPath(command)) }),
      summary,
      realtime: {
        status: busAvailable ? 'ready' : 'partial',
        mode: busAvailable ? 'event-bus' : 'heartbeat-only',
        busAvailable,
        heartbeatOnly: !busAvailable,
        refreshIntervalMs: 30000,
      },
      writeOps: {
        artifactTransitions,
        memoryReview: existsSync(memoryDb),
        promptOptimization: true,
        documentEditing: true,
        knowledgeImport: true,
      },
      dataSources,
      warnings: [...warnings, ...knowledgeBaseSummary.warnings, ...promptReport.warnings, ...integrationsReport.warnings, ...agentControlReport.warnings],
    }
    this.dashboardCapabilityReportCache = {
      expiresAt: now + DASHBOARD_CAPABILITY_REPORT_CACHE_TTL_MS,
      value: report,
    }
    return report
  }

  private getIntegrationsReport(): DashboardIntegrationsReport {
    const now = Date.now()
    if (this.integrationsReportCache && this.integrationsReportCache.expiresAt > now) {
      return this.integrationsReportCache.value
    }
    const providers = [
      this.getFeishuIntegrationProvider(),
      this.getTencentImaKnowledgeProvider(),
    ]
    const connectorWorkflow = this.getConnectorWorkflowReport(providers)
    const agentOs = this.getAgentOsReadinessReport(providers, connectorWorkflow)
    const acceptance = this.getAgentOsAcceptanceReport()
    const warnings = [
      ...providers.flatMap(provider => provider.warnings.map(warning => `${provider.name}: ${warning}`)),
      ...connectorWorkflow.warnings.map(warning => `Agent Connect: ${warning}`),
      ...agentOs.stages.flatMap(stage => stage.blockers.map(blocker => `Agent OS ${stage.title}: ${blocker}`)),
      ...acceptance.warnings.map(warning => `Agent OS acceptance: ${warning}`),
    ]
    const report: DashboardIntegrationsReport = {
      project: this.currentProject,
      generatedAt: Date.now(),
      summary: {
        providers: providers.length,
        ready: providers.filter(provider => provider.status === 'ready').length,
        partial: providers.filter(provider => provider.status === 'partial').length,
        missing: providers.filter(provider => provider.status === 'missing').length,
      },
      providers,
      connectorWorkflow,
      agentOs,
      acceptance,
      warnings,
    }
    this.integrationsReportCache = {
      expiresAt: now + DASHBOARD_REPORT_CACHE_TTL_MS,
      value: report,
    }
    return report
  }

  private getAgentOsReadinessReport(
    providers: DashboardIntegrationProviderReport[],
    connectorWorkflow: DashboardConnectorWorkflowReport,
  ): DashboardAgentOsReadinessReport {
    const feishuProvider = providers.find(provider => provider.id === 'feishu')
    const imaProvider = providers.find(provider => provider.id === 'tencent-ima')
    const agentControl = this.getAgentControlReport()
    const dashboardService = this.getDashboardServiceStatus()
    const routeConfigs = feishuProvider?.routeConfigs ?? []
    const configuredRoutes = routeConfigs.filter(route => route.configured).length
    const requiredSkills = connectorWorkflow.skillPresets.filter(skill => skill.required)
    const defaultRequiredSkills = requiredSkills.filter(skill => skill.defaultInstall).length
    const enabledLoops = connectorWorkflow.automationLoops.filter(loop => loop.enabled).length
    const bridgeReady = connectorWorkflow.config.bridge.enabled && connectorWorkflow.config.bridge.hasToken
    const webhookReady = connectorWorkflow.config.webhook.enabled && connectorWorkflow.config.webhook.hasToken
    const managementReady = connectorWorkflow.config.managementApi.enabled && connectorWorkflow.config.managementApi.hasToken
    const readyAgentSession = agentControl.summary.ready > 0
    const hasAgentSession = agentControl.summary.sessions > 0
    const mobileControlReady = Boolean(feishuProvider?.status === 'ready' && configuredRoutes > 0)
    const remoteControlReady = Boolean(connectorWorkflow.config.configured && readyAgentSession && (bridgeReady || webhookReady || mobileControlReady))
    const knowledgeReady = Boolean(imaProvider?.knowledgeConfig?.configured)
    const daemonReady = dashboardService.supervisorAlive && dashboardService.serverAlive

    const stages: DashboardAgentOsReadinessStage[] = [
      {
        id: 'remote-control',
        title: 'Remote control plane',
        description: 'Management API, Bridge/Webhook, and at least one controllable agent session are ready.',
        status: remoteControlReady
          ? 'ready'
          : connectorWorkflow.config.enabled || hasAgentSession ? 'partial' : 'missing',
        score: remoteControlReady ? 100 : connectorWorkflow.config.enabled || hasAgentSession ? 45 : 0,
        tab: 'agent-connect',
        primaryAction: remoteControlReady ? 'Open Agent Control and send a guarded command.' : 'Enable Agent Connect and save management/bridge/webhook tokens.',
        evidence: [
          `management=${managementReady ? 'ready' : 'pending'}`,
          `bridge=${bridgeReady ? 'ready' : 'pending'}`,
          `webhook=${webhookReady ? 'ready' : 'pending'}`,
          `agentSessions=${agentControl.summary.sessions}`,
        ],
        blockers: [
          ...(!managementReady ? ['Management API token is missing or disabled.'] : []),
          ...(!bridgeReady && !webhookReady ? ['Bridge or webhook is not ready for remote message intake.'] : []),
          ...(!readyAgentSession ? ['No ready agent session is available for remote control.'] : []),
        ],
        commands: connectorWorkflow.commands.agentRuntime,
      },
      {
        id: 'mobile-message-channel',
        title: 'Mobile message channel',
        description: 'Feishu/Lark CLI and one project route bind mobile chat/user messages to an agent session.',
        status: mobileControlReady
          ? 'ready'
          : feishuProvider?.commandAvailable || configuredRoutes > 0 ? 'partial' : 'missing',
        score: mobileControlReady ? 100 : feishuProvider?.commandAvailable || configuredRoutes > 0 ? 45 : 0,
        tab: 'messages',
        primaryAction: mobileControlReady ? 'Run dry-run send and consume one event.' : 'Save a Feishu chat/user target for one agent platform.',
        evidence: [
          `larkCli=${feishuProvider?.commandAvailable ? 'visible' : 'missing'}`,
          `routes=${configuredRoutes}/${Math.max(routeConfigs.length, 1)}`,
          `command=${feishuProvider?.commandPath ?? feishuProvider?.command ?? 'lark-cli'}`,
        ],
        blockers: [
          ...(!feishuProvider?.commandAvailable ? ['lark-cli is not visible on PATH.'] : []),
          ...(configuredRoutes === 0 ? ['No Feishu chat/user route is configured.'] : []),
        ],
        commands: feishuProvider?.verifyCommands ?? ['lark-cli doctor'],
      },
      {
        id: 'agent-control-session',
        title: 'Agent session control',
        description: 'Dashboard chat, model routing, message queue, and transcript storage are available for at least one agent session.',
        status: readyAgentSession ? 'ready' : hasAgentSession ? 'partial' : 'missing',
        score: readyAgentSession ? 100 : hasAgentSession ? 45 : 0,
        tab: 'overview',
        primaryAction: readyAgentSession ? 'Open the Agent Control page and send a dashboard message.' : 'Configure one installed agent platform and model.',
        evidence: [
          `sessions=${agentControl.summary.sessions}`,
          `ready=${agentControl.summary.ready}`,
          `queued=${agentControl.summary.queuedMessages}`,
          `failed=${agentControl.summary.failedMessages}`,
          `cancelled=${agentControl.summary.cancelledMessages}`,
          `successRate=${agentControl.summary.successRate === null ? 'n/a' : `${(agentControl.summary.successRate * 100).toFixed(1)}%`}`,
        ],
        blockers: [
          ...(!hasAgentSession ? ['No agent-control sessions exist.'] : []),
          ...(hasAgentSession && !readyAgentSession ? ['Existing agent sessions are partial or missing runtime dependencies.'] : []),
        ],
        commands: ['GET /api/agent-control', 'POST /api/agent-control/messages'],
      },
      {
        id: 'knowledge-memory',
        title: 'Memory and knowledge',
        description: 'Default memory skills are declared, and an online knowledge provider can be bound per project.',
        status: knowledgeReady ? 'ready' : defaultRequiredSkills > 0 ? 'partial' : 'missing',
        score: knowledgeReady ? 100 : defaultRequiredSkills > 0 ? 45 : 0,
        tab: 'knowledge',
        primaryAction: knowledgeReady ? 'Run provider recall verification before automatic import.' : 'Configure Tencent ima or keep local-first hrain memory as the default.',
        evidence: [
          `requiredSkills=${defaultRequiredSkills}/${Math.max(requiredSkills.length, 1)}`,
          `ima=${knowledgeReady ? 'configured' : 'pending'}`,
          `provider=${imaProvider?.id ?? 'tencent-ima'}`,
        ],
        blockers: knowledgeReady ? [] : ['Online knowledge provider is not configured; local memory can still work after setup verify.'],
        commands: ['scale setup --verify --pack full --json', 'scale memory provider status --json'],
      },
      {
        id: 'loop-automation',
        title: 'Loop automation',
        description: 'Hooks, heartbeat, long-task notifications, and the dashboard watchdog keep remote work from stalling.',
        status: daemonReady && enabledLoops >= 2 ? 'ready' : dashboardService.supervisorAlive || enabledLoops > 0 ? 'partial' : 'missing',
        score: daemonReady && enabledLoops >= 2 ? 100 : dashboardService.supervisorAlive || enabledLoops > 0 ? 45 : 0,
        tab: 'automation',
        primaryAction: daemonReady && enabledLoops >= 2 ? 'Review recent hook events and notification routes.' : 'Ensure dashboard daemon and enable heartbeat/notification loops.',
        evidence: [
          `daemon=${dashboardService.status}`,
          `supervisor=${dashboardService.supervisorAlive ? 'alive' : 'down'}`,
          `server=${dashboardService.serverAlive ? 'alive' : 'down'}`,
          `enabledLoops=${enabledLoops}/${connectorWorkflow.automationLoops.length}`,
        ],
        blockers: [
          ...(!dashboardService.supervisorAlive ? ['Dashboard daemon supervisor is not alive.'] : []),
          ...(!dashboardService.serverAlive ? ['Dashboard server is not alive.'] : []),
          ...(enabledLoops < 2 ? ['Heartbeat and notification loops are not fully enabled.'] : []),
        ],
        commands: connectorWorkflow.daemon.commands,
      },
      {
        id: 'diagnostic-acceptance',
        title: 'Diagnostic acceptance',
        description: 'Install, doctor, dry-run, event consume, and setup verify commands are available before claiming readiness.',
        status: feishuProvider?.commandAvailable && connectorWorkflow.commands.verify.length > 0 ? 'partial' : 'missing',
        score: feishuProvider?.commandAvailable && connectorWorkflow.commands.verify.length > 0 ? 45 : 0,
        tab: 'diagnostics',
        primaryAction: 'Run setup verify, lark-cli doctor, one dry-run send, and one event consume.',
        evidence: [
          `verifyCommands=${connectorWorkflow.commands.verify.length}`,
          `larkCli=${feishuProvider?.commandAvailable ? 'visible' : 'missing'}`,
        ],
        blockers: ['Acceptance commands must be run in the target operator machine before live remote control is enabled.'],
        commands: connectorWorkflow.commands.verify,
      },
    ]

    const points = stages.reduce((total, stage) => total + stage.score, 0)
    const score = Math.round(points / Math.max(stages.length, 1))
    const status: DashboardDataSourceStatus = score >= 80 ? 'ready' : score >= 35 ? 'partial' : 'missing'
    const primaryStage = stages.find(stage => stage.status !== 'ready') ?? stages[0]
    return {
      score,
      status,
      primaryAction: primaryStage?.primaryAction ?? 'Review Agent OS readiness.',
      summary: {
        ready: stages.filter(stage => stage.status === 'ready').length,
        partial: stages.filter(stage => stage.status === 'partial').length,
        missing: stages.filter(stage => stage.status === 'missing').length,
        error: stages.filter(stage => stage.status === 'error').length,
        remoteControlReady,
        mobileControlReady,
        knowledgeReady,
        daemonReady,
      },
      stages,
    }
  }

  private getAgentControlPlane(): AgentControlPlane {
    const routes = this.getFeishuRouteSummaries().map(route => ({
      enabled: route.enabled,
      configured: route.configured,
      routeId: route.routeId,
      agentPlatformId: route.agentPlatformId,
      agentSessionId: route.agentSessionId,
      targetType: route.targetType,
      targetId: route.targetId,
      targetLabel: route.targetLabel,
      commandPrefix: route.commandPrefix,
    }))
    const projectContext = {
      id: this.currentProject.id,
      name: this.currentProject.name,
      projectDir: this.projectDir,
      scaleDir: this.scaleDir,
    }
    const platformTargets = this.getAgentPlatformTargets()
    if (!this.agentControlPlane) {
      this.agentControlPlane = new AgentControlPlane(
        projectContext,
        platformTargets,
        routes,
        this.agentControlBus,
      )
    } else {
      this.agentControlPlane.updateContext(projectContext, platformTargets, routes)
    }
    return this.agentControlPlane
  }

  private getAgentControlReport(): AgentControlReport {
    const now = Date.now()
    if (this.agentControlReportCache && this.agentControlReportCache.expiresAt > now) {
      return this.agentControlReportCache.value
    }
    const report = this.getAgentControlPlane().getReport()
    this.agentControlReportCache = {
      expiresAt: now + DASHBOARD_REPORT_CACHE_TTL_MS,
      value: report,
    }
    return report
  }

  private getFeishuRouteConfigPath(): string {
    return join(this.scaleDir, 'integrations', 'feishu-channel.json')
  }

  private getTencentImaKnowledgeProviderConfigPath(): string {
    return join(this.scaleDir, 'integrations', 'tencent-ima-knowledge.json')
  }

  private getAgentConnectConfigPath(): string {
    return join(this.scaleDir, 'integrations', 'agent-connect.json')
  }

  private getAgentConnectConfig(): DashboardAgentConnectConfigSummary {
    const warnings: string[] = []
    const configPath = this.getAgentConnectConfigPath()
    let config = defaultAgentConnectConfig(this.currentProject, this.port)
    if (existsSync(configPath)) {
      try {
        config = normalizeAgentConnectConfig(
          JSON.parse(readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, '')),
          this.currentProject,
          config,
        )
      } catch (error) {
        warnings.push(`Agent Connect config is unreadable: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return buildAgentConnectConfigSummary(config, configPath, warnings)
  }

  private saveAgentConnectConfig(input: Record<string, unknown>): DashboardAgentConnectUpdateResult {
    try {
      const previous = this.getAgentConnectConfig()
      const config = normalizeAgentConnectConfig(input, this.currentProject, previous)
      const configPath = this.getAgentConnectConfigPath()
      mkdirSync(dirname(configPath), { recursive: true })
      writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8')
      this.invalidateDashboardReportCaches()
      return {
        ok: true,
        saved: true,
        config: this.getAgentConnectConfig(),
      }
    } catch (error) {
      return {
        ok: false,
        saved: false,
        config: this.getAgentConnectConfig(),
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private bootstrapLocalAgentOs(): DashboardAgentOsBootstrapResult {
    const previous = this.getAgentConnectConfig()
    const tokens = {
      managementApi: generateAgentConnectSecret('mgmt'),
      bridge: generateAgentConnectSecret('bridge'),
      webhook: generateAgentConnectSecret('webhook'),
    }
    const dashboardOrigin = `http://127.0.0.1:${this.port}`
    const codexConfigPath = this.ensureLocalAgentPlatformConfig('codex')
    const payload: Record<string, unknown> = {
      ...previous,
      enabled: true,
      managementApi: {
        ...previous.managementApi,
        enabled: true,
        host: previous.managementApi.host || '127.0.0.1',
        port: previous.managementApi.port || 9820,
        token: tokens.managementApi,
        corsOrigins: uniqueStrings([...(previous.managementApi.corsOrigins || []), dashboardOrigin]),
      },
      bridge: {
        ...previous.bridge,
        enabled: true,
        host: previous.bridge.host || '127.0.0.1',
        port: previous.bridge.port || 9810,
        path: previous.bridge.path || '/bridge/ws',
        token: tokens.bridge,
        allowPlatforms: uniqueStrings([...(previous.bridge.allowPlatforms || []), 'feishu', 'bridge-custom', 'matrix']),
        defaultProjectId: previous.bridge.defaultProjectId || this.currentProject.id,
      },
      webhook: {
        ...previous.webhook,
        enabled: true,
        path: previous.webhook.path || '/agent-connect/webhook',
        token: tokens.webhook,
      },
      automation: {
        ...previous.automation,
        cronEnabled: true,
        heartbeatEnabled: true,
        heartbeatIntervalMins: previous.automation.heartbeatEnabled ? previous.automation.heartbeatIntervalMins : 15,
        maxTurnTimeMins: previous.automation.maxTurnTimeMins > 0 ? previous.automation.maxTurnTimeMins : 90,
        resetOnIdleMins: previous.automation.heartbeatEnabled ? previous.automation.resetOnIdleMins : 20,
        longTaskNotifications: true,
      },
    }
    const saved = this.saveAgentConnectConfig(payload)
    const session = this.getAgentControlPlane().saveSession('default', {
      name: `${this.currentProject.name} Codex local control`,
      platformId: 'codex',
      modelId: 'balanced',
      channelProvider: 'dashboard',
      channelRouteId: 'dashboard-local',
      commandPrefix: '/scale',
      mode: 'dry-run',
      autoImportKnowledge: true,
    })
    const secretPath = this.writeAgentConnectLocalSecrets(tokens, saved.config)
    this.invalidateDashboardReportCaches()
    const report = this.getIntegrationsReport()
    const warnings = [
      ...saved.config.warnings,
      'External Feishu route target and Tencent ima authorization still require operator credentials.',
    ]
    return {
      ...saved,
      agentOs: report.agentOs,
      secrets: {
        path: secretPath,
        rawStored: true,
        tokens: {
          managementApi: maskSecret(tokens.managementApi),
          bridge: maskSecret(tokens.bridge),
          webhook: maskSecret(tokens.webhook),
        },
      },
      actions: [
        `Agent Connect config saved to ${saved.config.configPath}`,
        `Codex project control config ensured at ${codexConfigPath}`,
        `Default Agent Control session "${session.sessionId}" is bound to Codex via dashboard-local.`,
        `Raw local secrets stored outside git at ${secretPath}`,
        'Management API, Bridge, Webhook, Cron, Heartbeat, long-task notifications, and daemon watchdog are enabled.',
      ],
      warnings,
    }
  }

  private ensureLocalAgentPlatformConfig(platformId: string): string {
    const settings = agentPlatformPaths(this.projectDir, platformId).find(candidate => candidate.kind === 'settings')
    if (!settings) return ''
    if (!existsSync(settings.path)) {
      mkdirSync(dirname(settings.path), { recursive: true })
      writeFileSync(settings.path, `${JSON.stringify({
        version: 1,
        generatedBy: 'scale-agent-os-bootstrap',
        platform: platformId,
        dashboard: {
          url: `http://127.0.0.1:${this.port}`,
          sessionId: 'default',
        },
        hooks: {
          SessionStart: [
            {
              command: 'scale dashboard daemon ensure --dir . --port 3210 --json',
              nonBlocking: true,
            },
          ],
        },
        updatedAt: Date.now(),
      }, null, 2)}\n`, 'utf-8')
    }
    return settings.path
  }

  private writeAgentConnectLocalSecrets(
    tokens: { managementApi: string; bridge: string; webhook: string },
    config: DashboardAgentConnectConfigSummary,
  ): string {
    const secretDir = join(this.scaleDir, 'secrets')
    const secretPath = join(secretDir, 'agent-connect.local.json')
    mkdirSync(secretDir, { recursive: true })
    writeFileSync(secretPath, `${JSON.stringify({
      version: 1,
      provider: 'agent-connect',
      projectId: this.currentProject.id,
      projectDir: this.projectDir,
      configPath: config.configPath,
      generatedAt: Date.now(),
      note: 'Local-only secrets. Keep this file out of Git. Project config stores masked markers only.',
      tokens,
    }, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 })
    return secretPath
  }

  private getAgentOsAcceptancePath(): string {
    return join(this.scaleDir, 'integrations', 'agent-os-acceptance.json')
  }

  private getAgentOsAcceptanceReport(): DashboardAgentOsAcceptanceReport {
    const path = this.getAgentOsAcceptancePath()
    if (!existsSync(path)) {
      return {
        ok: false,
        status: 'missing',
        score: 0,
        generatedAt: 0,
        path,
        steps: [],
        warnings: ['Agent OS acceptance has not been run yet.'],
        nextActions: ['Run the dashboard Agent OS acceptance check.'],
      }
    }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')) as DashboardAgentOsAcceptanceReport
      return normalizeAgentOsAcceptanceReport(parsed, path)
    } catch (error) {
      return {
        ok: false,
        status: 'failed',
        score: 0,
        generatedAt: 0,
        path,
        steps: [],
        warnings: [`Agent OS acceptance report is unreadable: ${error instanceof Error ? error.message : String(error)}`],
        nextActions: ['Run the dashboard Agent OS acceptance check again.'],
      }
    }
  }

  private runAgentOsAcceptance(): DashboardAgentOsAcceptanceReport {
    const steps: DashboardAgentOsAcceptanceStep[] = []
    const addCheck = (id: string, label: string, passed: boolean, error: string, blocked = false) => {
      const startedAt = Date.now()
      const finishedAt = Date.now()
      steps.push({
        id,
        label,
        status: passed ? 'passed' : blocked ? 'blocked' : 'failed',
        startedAt,
        finishedAt,
        durationMs: finishedAt - startedAt,
        error: passed ? undefined : error,
      })
    }
    const runCommandStep = (id: string, label: string, command: string, args: string[], timeout = 15000) => {
      const startedAt = Date.now()
      try {
        const output = runExternalCommandSync(command, args, {
          cwd: this.projectDir,
          encoding: 'utf8',
          maxBuffer: 1024 * 1024,
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout,
          windowsHide: true,
        })
        const finishedAt = Date.now()
        steps.push({
          id,
          label,
          status: 'passed',
          startedAt,
          finishedAt,
          durationMs: finishedAt - startedAt,
          command,
          args,
          stdout: summarizeCommandOutputForReport(output),
        })
      } catch (error) {
        const finishedAt = Date.now()
        const typed = error as Error & { stdout?: string | Buffer | null; stderr?: string | Buffer | null }
        steps.push({
          id,
          label,
          status: 'failed',
          startedAt,
          finishedAt,
          durationMs: finishedAt - startedAt,
          command,
          args,
          stdout: summarizeCommandOutputForReport(typed.stdout),
          stderr: summarizeCommandOutputForReport(typed.stderr),
          error: typed.message,
        })
      }
    }

    const integrations = this.getIntegrationsReportWithoutAcceptance()
    const agentControl = this.getAgentControlReport()
    const dashboardService = this.getDashboardServiceStatus()
    const feishuProvider = integrations.providers.find(provider => provider.id === 'feishu')
    const imaProvider = integrations.providers.find(provider => provider.id === 'tencent-ima')

    addCheck('integrations-api', 'Integrations API returns Agent OS readiness', integrations.agentOs.score > 0, 'Integrations readiness report is empty.')
    addCheck('agent-control-ready', 'At least one Agent Control session is ready', agentControl.summary.ready > 0, 'No ready Agent Control session is available.', true)
    addCheck('dashboard-daemon', 'Dashboard daemon is resident and serving', dashboardService.supervisorAlive && dashboardService.serverAlive, 'Dashboard daemon supervisor or server is not alive.', true)
    runCommandStep('lark-cli-version', 'lark-cli is installed', 'lark-cli', ['--version'], 10000)
    runCommandStep('lark-cli-skills', 'lark-cli skills are discoverable', 'lark-cli', ['skills', 'list', '--json'], 15000)
    runCommandStep('lark-cli-doctor', 'lark-cli configuration doctor passes', 'lark-cli', ['doctor'], 15000)
    addCheck(
      'feishu-route-target',
      'Feishu route has a real chat/user target',
      Boolean(feishuProvider?.routeConfig?.configured),
      'No Feishu chat/user target is configured for the selected agent platform.',
      true,
    )
    addCheck(
      'tencent-ima-provider',
      'Tencent ima online knowledge provider is configured',
      Boolean(imaProvider?.knowledgeConfig?.configured),
      'Tencent ima Client ID, knowledge-base ID, API Key, or QR authorization is incomplete.',
      true,
    )

    const failed = steps.filter(step => step.status === 'failed')
    const blocked = steps.filter(step => step.status === 'blocked')
    const passed = steps.filter(step => step.status === 'passed')
    const status: DashboardAgentOsAcceptanceReport['status'] = failed.length > 0 ? 'failed' : blocked.length > 0 ? 'blocked' : 'passed'
    const warnings = [
      ...failed.map(step => `${step.label}: ${step.error ?? 'failed'}`),
      ...blocked.map(step => `${step.label}: ${step.error ?? 'blocked'}`),
    ]
    const report: DashboardAgentOsAcceptanceReport = {
      ok: status === 'passed',
      status,
      score: steps.length > 0 ? Math.round((passed.length / steps.length) * 100) : 0,
      generatedAt: Date.now(),
      path: this.getAgentOsAcceptancePath(),
      steps,
      warnings,
      nextActions: acceptanceNextActions(steps),
    }
    mkdirSync(dirname(report.path), { recursive: true })
    writeFileSync(report.path, `${JSON.stringify(report, null, 2)}\n`, 'utf-8')
    this.invalidateDashboardReportCaches()
    return report
  }

  private getIntegrationsReportWithoutAcceptance(): DashboardIntegrationsReport {
    const providers = [
      this.getFeishuIntegrationProvider(),
      this.getTencentImaKnowledgeProvider(),
    ]
    const connectorWorkflow = this.getConnectorWorkflowReport(providers)
    const agentOs = this.getAgentOsReadinessReport(providers, connectorWorkflow)
    return {
      project: this.currentProject,
      generatedAt: Date.now(),
      summary: {
        providers: providers.length,
        ready: providers.filter(provider => provider.status === 'ready').length,
        partial: providers.filter(provider => provider.status === 'partial').length,
        missing: providers.filter(provider => provider.status === 'missing').length,
      },
      providers,
      connectorWorkflow,
      agentOs,
      acceptance: {
        ok: false,
        status: 'missing',
        score: 0,
        generatedAt: 0,
        path: this.getAgentOsAcceptancePath(),
        steps: [],
        warnings: [],
        nextActions: [],
      },
      warnings: [],
    }
  }

  private getManagementApiStatus(): Record<string, unknown> {
    const integrations = this.getIntegrationsReport()
    const agentControl = this.getAgentControlReport()
    const service = this.getDashboardServiceStatus()
    return {
      ok: true,
      generatedAt: Date.now(),
      project: this.currentProject,
      service: {
        status: service.status,
        url: service.url,
        supervisorAlive: service.supervisorAlive,
        serverAlive: service.serverAlive,
        supervisorPid: service.supervisorPid,
        serverPid: service.serverPid,
        lastHeartbeatAt: service.lastHeartbeatAt,
      },
      agentControl: agentControl.summary,
      connectorWorkflow: integrations.connectorWorkflow.summary,
      bridge: {
        sessions: this.readBridgeSessionStore().sessions.length,
        activeSessionId: this.readBridgeSessionStore().activeSessionId,
      },
      security: {
        managementTokenConfigured: integrations.connectorWorkflow.config.managementApi.hasToken,
        bridgeTokenConfigured: integrations.connectorWorkflow.config.bridge.hasToken,
        plaintextTokensStored: false,
      },
    }
  }

  private findManagementProject(projectName: string): DashboardProjectSummary | null {
    const normalized = safeProjectId(decodeURIComponent(projectName || ''))
    return this.projects.find(project => {
      return project.id === projectName
        || project.name === projectName
        || safeProjectId(project.name) === normalized
        || safeProjectId(project.id) === normalized
    }) ?? null
  }

  private getBridgeSessionsPath(): string {
    return join(this.scaleDir, 'agents', 'bridge-sessions.json')
  }

  private getBridgeEventsPath(): string {
    return join(this.scaleDir, 'agents', 'bridge-events.jsonl')
  }

  private readBridgeSessionStore(): DashboardBridgeSessionStore {
    const path = this.getBridgeSessionsPath()
    if (!existsSync(path)) return { version: 1, sessions: [] }
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf-8').replace(/^\uFEFF/, '')) as { activeSessionId?: unknown; sessions?: unknown[] }
      const sessions = Array.isArray(parsed.sessions)
        ? parsed.sessions.map(item => normalizeBridgeSession(item, this.currentProject)).filter((session): session is DashboardBridgeSession => Boolean(session))
        : []
      return {
        version: 1,
        activeSessionId: normalizeOptionalSingleLine(parsed.activeSessionId),
        sessions,
      }
    } catch {
      return { version: 1, sessions: [] }
    }
  }

  private writeBridgeSessionStore(store: DashboardBridgeSessionStore): void {
    const path = this.getBridgeSessionsPath()
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify({ version: 1, activeSessionId: store.activeSessionId, sessions: store.sessions }, null, 2)}\n`, 'utf-8')
  }

  private appendBridgeEvent(event: DashboardBridgeEventRecord): void {
    const path = this.getBridgeEventsPath()
    mkdirSync(dirname(path), { recursive: true })
    const previous = existsSync(path) ? readFileSync(path, 'utf-8').trim() : ''
    writeFileSync(path, `${previous ? `${previous}\n` : ''}${JSON.stringify(event)}\n`, 'utf-8')
  }

  private getBridgeSessionsReport(): Record<string, unknown> {
    const store = this.readBridgeSessionStore()
    return {
      project: this.currentProject,
      activeSessionId: store.activeSessionId,
      sessions: store.sessions,
      agentControlSessions: this.getAgentControlReport().sessions,
      storagePath: this.getBridgeSessionsPath(),
    }
  }

  private createBridgeSession(input: Record<string, unknown>): DashboardBridgeSession {
    const config = this.getAgentConnectConfig()
    if (!config.bridge.enabled) throw new Error('Bridge is not enabled in Agent Connect config.')
    const platform = normalizeSingleLine(input.platform, config.bridge.allowPlatforms[0] ?? 'bridge-custom')
    if (!config.bridge.allowPlatforms.includes(platform)) {
      throw new Error(`Bridge platform is not allowed: ${platform}`)
    }
    const agentPlatformId = normalizeSingleLine(input.agentPlatformId, normalizeSingleLine(input.platformId, 'codex'))
    const agentSessionId = safeProjectId(normalizeSingleLine(input.agentSessionId ?? input.sessionId, `${platform}-${agentPlatformId}`))
    const now = Date.now()
    const store = this.readBridgeSessionStore()
    const existing = store.sessions.find(session => session.agentSessionId === agentSessionId || session.id === normalizeOptionalSingleLine(input.id))
    const session: DashboardBridgeSession = {
      id: existing?.id ?? `bridge-${now}-${Math.random().toString(36).slice(2, 8)}`,
      projectId: this.currentProject.id,
      projectName: this.currentProject.name,
      platform,
      agentPlatformId,
      agentSessionId,
      scope: normalizeBridgeScope(input.scope),
      user: normalizeSingleLine(input.user, normalizeSingleLine(input.userId, 'remote-user')),
      title: normalizeSingleLine(input.title, `${platform} ${agentSessionId}`),
      active: normalizeBoolean(input.active, store.sessions.length === 0),
      capabilities: toStringArray(input.capabilities),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastSeenAt: now,
    }
    const sessions = store.sessions.filter(item => item.id !== session.id && item.agentSessionId !== session.agentSessionId)
      .map(item => session.active ? { ...item, active: false } : item)
    sessions.unshift(session)
    this.writeBridgeSessionStore({
      version: 1,
      activeSessionId: session.active ? session.id : store.activeSessionId,
      sessions,
    })
    this.getAgentControlPlane().saveSession(agentSessionId, {
      name: session.title,
      platformId: agentPlatformId,
      channelProvider: 'dashboard',
      mode: 'interactive',
      commandPrefix: '/scale',
      autoImportKnowledge: true,
    })
    return session
  }

  private ingestBridgeEvent(input: Record<string, unknown>): Record<string, unknown> {
    const type = normalizeSingleLine(input.type, 'message')
    const session = this.resolveBridgeSessionForEvent(input)
    const event = this.recordBridgeEvent(session, type, 'inbound', input)

    if (type === 'register') {
      return {
        ok: true,
        event,
        session,
        outbound: [{
          type: 'register_ack',
          sessionId: session.id,
          agentSessionId: session.agentSessionId,
          projectId: session.projectId,
          createdAt: Date.now(),
        }],
      }
    }
    if (type === 'ping') {
      return {
        ok: true,
        event,
        session,
        outbound: [{ type: 'pong', sessionId: session.id, createdAt: Date.now() }],
      }
    }
    if (type === 'message') {
      const text = normalizeBridgeMessageText(input)
      if (!text) throw new Error('Bridge message text is required.')
      const message = this.getAgentControlPlane().sendMessage(session.agentSessionId, {
        text,
        dryRun: input.dryRun,
        from: `bridge:${session.platform}:${session.user}`,
      })
      return {
        ok: true,
        event,
        session,
        agentMessage: message,
        outbound: [{
          type: 'preview_start',
          sessionId: session.id,
          agentSessionId: session.agentSessionId,
          messageId: message.id,
          status: message.status,
          createdAt: message.createdAt,
        }],
      }
    }
    return {
      ok: true,
      event,
      session,
      outbound: [{
        type: `${type}_ack`,
        sessionId: session.id,
        createdAt: Date.now(),
      }],
    }
  }

  private ingestAgentConnectWebhook(input: Record<string, unknown>): Record<string, unknown> {
    const config = this.getAgentConnectConfig()
    if (!config.webhook.enabled) throw new Error('Agent Connect webhook is not enabled.')
    const platform = normalizeSingleLine(input.platform, normalizeSingleLine(input.channel, 'feishu'))
    const agentPlatformId = normalizeSingleLine(input.agentPlatformId, normalizeSingleLine(input.platformId, platform === 'feishu' ? 'codex' : platform))
    const agentSessionId = safeProjectId(normalizeSingleLine(input.agentSessionId ?? input.sessionId, `${platform}-${agentPlatformId}`))
    const session = this.createBridgeSession({
      platform: config.bridge.allowPlatforms.includes(platform) ? platform : 'bridge-custom',
      agentPlatformId,
      agentSessionId,
      user: input.user ?? input.userId ?? input.senderId ?? input.openId ?? 'webhook-user',
      title: input.title ?? `${platform} webhook ${agentSessionId}`,
      active: true,
      capabilities: ['text', 'webhook'],
    })
    const text = normalizeBridgeMessageText(input)
    if (!text) throw new Error('Webhook message text is required.')
    const event = this.recordBridgeEvent(session, 'webhook', 'inbound', input)
    const message = this.getAgentControlPlane().sendMessage(agentSessionId, {
      text,
      dryRun: input.dryRun,
      from: `webhook:${platform}:${session.user}`,
    })
    return {
      ok: true,
      event,
      session,
      agentMessage: message,
    }
  }

  private resolveBridgeSessionForEvent(input: Record<string, unknown>): DashboardBridgeSession {
    const existingId = normalizeOptionalSingleLine(input.sessionId ?? input.id)
    const agentSessionId = normalizeOptionalSingleLine(input.agentSessionId)
    const existing = existingId ? this.getBridgeSession(existingId) : agentSessionId ? this.getBridgeSession(agentSessionId) : null
    if (existing) {
      const now = Date.now()
      const store = this.readBridgeSessionStore()
      const sessions = store.sessions.map(item => item.id === existing.id ? { ...item, updatedAt: now, lastSeenAt: now } : item)
      this.writeBridgeSessionStore({ ...store, sessions })
      return sessions.find(item => item.id === existing.id) ?? existing
    }
    return this.createBridgeSession(input)
  }

  private recordBridgeEvent(
    session: DashboardBridgeSession,
    type: string,
    direction: DashboardBridgeEventRecord['direction'],
    payload: Record<string, unknown>,
  ): DashboardBridgeEventRecord {
    const event: DashboardBridgeEventRecord = {
      id: `BEV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sessionId: session.id,
      agentSessionId: session.agentSessionId,
      platform: session.platform,
      type,
      direction,
      payload: sanitizeBridgePayload(payload),
      createdAt: Date.now(),
    }
    this.appendBridgeEvent(event)
    return event
  }

  private getBridgeSessionEvents(
    id: string,
    input: { cursor?: unknown; limit?: unknown } = {},
  ): Record<string, unknown> {
    const session = this.getBridgeSession(id)
    if (!session) throw new Error('Bridge session not found.')
    const cursor = parseNonNegativeIntFromUnknown(input.cursor, 0)
    const limit = Math.min(parsePositiveIntFromUnknown(input.limit, 50), 200)
    const transcript = this.getAgentControlPlane().getTranscript(session.agentSessionId, { limit: 1000 })
    const messages = transcript.messages
      .filter(message => message.createdAt > cursor)
      .sort((left, right) => left.createdAt - right.createdAt)
      .slice(0, limit)
    const events = messages.map(message => ({
      id: `agent-${message.id}`,
      type: message.direction === 'agent-to-operator' ? 'reply' : 'preview_start',
      sessionId: session.id,
      agentSessionId: session.agentSessionId,
      messageId: message.id,
      status: message.status,
      text: message.text,
      from: message.from,
      to: message.to,
      evidencePath: message.evidencePath,
      createdAt: message.createdAt,
    }))
    const nextCursor = messages.reduce((max, message) => Math.max(max, message.createdAt), cursor)
    return {
      ok: true,
      session,
      cursor,
      nextCursor,
      events,
    }
  }

  private getBridgeSession(id: string): DashboardBridgeSession | null {
    const normalized = normalizeSingleLine(id, '')
    return this.readBridgeSessionStore().sessions.find(session => session.id === normalized || session.agentSessionId === normalized) ?? null
  }

  private deleteBridgeSession(id: string): DashboardBridgeSession | null {
    const store = this.readBridgeSessionStore()
    const session = this.getBridgeSession(id)
    if (!session) return null
    const sessions = store.sessions.filter(item => item.id !== session.id)
    this.writeBridgeSessionStore({
      version: 1,
      activeSessionId: store.activeSessionId === session.id ? sessions[0]?.id : store.activeSessionId,
      sessions: sessions.map((item, index) => ({ ...item, active: store.activeSessionId === session.id ? index === 0 : item.active })),
    })
    return session
  }

  private switchBridgeSession(input: Record<string, unknown>): DashboardBridgeSession {
    const id = normalizeSingleLine(input.id ?? input.sessionId ?? input.agentSessionId, '')
    const store = this.readBridgeSessionStore()
    const session = store.sessions.find(item => item.id === id || item.agentSessionId === id)
    if (!session) throw new Error('Bridge session not found.')
    const now = Date.now()
    const next = {
      version: 1 as const,
      activeSessionId: session.id,
      sessions: store.sessions.map(item => item.id === session.id
        ? { ...item, active: true, updatedAt: now, lastSeenAt: now }
        : { ...item, active: false }),
    }
    this.writeBridgeSessionStore(next)
    return next.sessions.find(item => item.id === session.id) ?? session
  }

  private getBridgeAdaptersReport(): Record<string, unknown> {
    const integrations = this.getIntegrationsReport()
    const config = integrations.connectorWorkflow.config
    return {
      ok: true,
      enabled: config.bridge.enabled,
      tokenConfigured: config.bridge.hasToken,
      allowPlatforms: config.bridge.allowPlatforms,
      websocketEndpoint: config.endpoints.bridgeWebSocket,
      adapters: integrations.connectorWorkflow.channels
        .filter(channel => channel.id === 'bridge-custom' || config.bridge.allowPlatforms.includes(channel.id))
        .map(channel => ({
          id: channel.id,
          name: channel.name,
          status: channel.status,
          transport: channel.transport,
          capabilities: channel.capabilities,
          warnings: channel.warnings,
        })),
    }
  }

  private getConnectorWorkflowReport(providers: DashboardIntegrationProviderReport[]): DashboardConnectorWorkflowReport {
    const config = this.getAgentConnectConfig()
    const feishuProvider = providers.find(provider => provider.id === 'feishu')
    const channels = buildConnectorChannelCatalog(config, feishuProvider)
    const dashboardService = this.getDashboardServiceStatus()
    const warnings = [
      ...config.warnings,
      ...channels.flatMap(channel => channel.warnings.map(warning => `${channel.name}: ${warning}`)),
    ]
    const automationLoops = buildConnectorAutomationLoops(config)
    return {
      summary: {
        channels: channels.length,
        readyChannels: channels.filter(channel => channel.status === 'ready').length,
        partialChannels: channels.filter(channel => channel.status === 'partial').length,
        agentPlatforms: this.getAgentPlatformTargets().length,
        providerPresets: CONNECTOR_PROVIDER_PRESETS.length,
        skillPresets: CONNECTOR_SKILL_PRESETS.length,
        automationLoops: automationLoops.length,
      },
      config,
      channels,
      bridge: {
        protocolVersion: 1,
        enabled: config.bridge.enabled,
        websocketEndpoint: config.endpoints.bridgeWebSocket,
        tokenRequired: true,
        sessionKeyFormat: '{platform}:{scope}:{user}',
        adapterRegistration: [
          'register declares platform, display name, project binding, and capabilities.',
          'Adapter remains stateless; SCALE stores project/session state under .scale.',
          'Adapter should reconnect and re-register after network interruption.',
        ],
        inboundTypes: ['register', 'message', 'card_action', 'preview_ack', 'ping'],
        outboundTypes: ['register_ack', 'reply', 'reply_stream', 'preview_start', 'update_message', 'delete_message', 'card', 'buttons', 'typing_start', 'typing_stop', 'audio', 'image', 'file', 'pong', 'error'],
        restEndpoints: [
          'GET /bridge/sessions',
          'POST /bridge/sessions',
          'POST /bridge/events',
          'GET /bridge/sessions/{id}',
          'GET /bridge/sessions/{id}/events',
          'DELETE /bridge/sessions/{id}',
          'POST /bridge/sessions/switch',
          'POST /agent-connect/webhook',
        ],
        capabilities: ['text', 'image', 'file', 'audio', 'card', 'buttons', 'typing', 'update_message', 'preview', 'delete_message', 'reconstruct_reply'],
      },
      managementApi: {
        enabled: config.managementApi.enabled,
        baseUrl: config.endpoints.managementApi,
        auth: 'Bearer token or token query parameter; token is required when enabled.',
        endpoints: [
          'GET /api/v1/status',
          'POST /api/v1/reload',
          'POST /api/v1/restart',
          'GET /api/v1/config',
          'GET /api/v1/projects',
          'GET /api/v1/projects/{name}/sessions',
          'POST /api/v1/projects/{name}/send',
          'GET /api/v1/projects/{name}/providers',
          'POST /api/v1/projects/{name}/model',
          'GET /api/v1/cron',
          'POST /api/v1/cron/{id}/exec',
          'GET /api/v1/bridge/adapters',
        ],
      },
      providerPresets: CONNECTOR_PROVIDER_PRESETS,
      skillPresets: CONNECTOR_SKILL_PRESETS,
      automationLoops,
      daemon: {
        status: dashboardService.status,
        serviceDir: dashboardService.serviceDir,
        healthUrl: dashboardService.healthUrl,
        installed: dashboardService.installed,
        supervisorAlive: dashboardService.supervisorAlive,
        commands: [
          'scale dashboard daemon ensure --dir .',
          'scale dashboard daemon status --dir .',
          'scale dashboard daemon restart --dir .',
        ],
        hooks: [
          'SessionStart: ensure dashboard daemon before remote-control sessions.',
          'PermissionRequest: send Feishu/Bark/local notification and keep task unblocked.',
          'Stop/Submit: summarize context and push completion status to the configured route.',
          'Health watchdog: restart dashboard server when health probe fails.',
        ],
      },
      configModel: [
        {
          scope: 'machine',
          owner: 'Operator machine profile',
          storage: 'CLI/keychain/env only',
          examples: ['lark-cli profile', 'provider API keys', 'OS service credentials'],
        },
        {
          scope: 'project',
          owner: 'Current SCALE workspace',
          storage: '.scale/integrations/*.json',
          examples: ['agent-connect.json', 'feishu-channel.json', 'tencent-ima-knowledge.json'],
        },
        {
          scope: 'agent-platform',
          owner: 'Agent runtime adapter',
          storage: '.scale/integrations/feishu-channel.json routes[]',
          examples: ['codex route', 'openclaw route', 'hermes route'],
        },
        {
          scope: 'session',
          owner: 'Agent Control Plane',
          storage: '.scale/agents/control-plane.json + .scale/agents/messages/',
          examples: ['model selection', 'channel route', 'message queue', 'reply records'],
        },
      ],
      commands: {
        configure: [
          'scale setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes',
          'lark-cli config init --new --lang zh',
          'lark-cli auth login --recommend --no-wait',
          'Open Dashboard > Integrations > Agent Connect and save Bridge/Management settings.',
        ],
        verify: [
          'scale setup --verify --pack full --json',
          'lark-cli doctor',
          'GET /api/integrations',
          'GET /api/agent-control',
          'GET /api/dashboard/service',
        ],
        agentRuntime: [
          'scale agent-control inbox --session <session-id> --claim-first --agent-id <agent-id> --json',
          'scale agent-control reply --session <session-id> --message <message-id> --text "<result>" --agent-id <agent-id> --json',
        ],
      },
      warnings,
    }
  }

  private getFeishuRouteSummary(platformId?: string): DashboardFeishuRouteSummary {
    const platformTargets = this.getAgentPlatformTargets()
    return this.buildFeishuRouteSummary(this.selectFeishuRouteConfig(this.readFeishuRouteConfigs(), platformId), platformTargets)
  }

  private getFeishuRouteSummaries(): DashboardFeishuRouteSummary[] {
    const platformTargets = this.getAgentPlatformTargets()
    const configuredRoutes = this.readFeishuRouteConfigs()
    const routeByPlatform = new Map(configuredRoutes.map(route => [route.agentPlatformId, route]))
    for (const target of platformTargets) {
      if (!routeByPlatform.has(target.id)) {
        routeByPlatform.set(target.id, defaultFeishuRouteConfig(this.currentProject, target.id))
      }
    }
    return [...routeByPlatform.values()]
      .sort((left, right) => left.agentPlatformId.localeCompare(right.agentPlatformId))
      .map(route => this.buildFeishuRouteSummary(route, platformTargets))
  }

  private readFeishuRouteConfigs(warnings: string[] = []): DashboardFeishuRouteConfig[] {
    const configPath = this.getFeishuRouteConfigPath()
    if (!existsSync(configPath)) return [defaultFeishuRouteConfig(this.currentProject)]
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, '')) as unknown
      const routes = isRecordValue(parsed) && Array.isArray(parsed.routes)
        ? parsed.routes.map(route => normalizeFeishuRouteConfig(route, this.currentProject))
        : [normalizeFeishuRouteConfig(parsed, this.currentProject)]
      return dedupeFeishuRoutes(routes)
    } catch (error) {
      warnings.push(`Project Feishu route config is unreadable: ${error instanceof Error ? error.message : String(error)}`)
      return [defaultFeishuRouteConfig(this.currentProject)]
    }
  }

  private selectFeishuRouteConfig(routes: DashboardFeishuRouteConfig[], platformId?: string): DashboardFeishuRouteConfig {
    const fallback = defaultFeishuRouteConfig(this.currentProject, platformId)
    return routes.find(route => platformId && route.agentPlatformId === platformId)
      ?? routes.find(route => route.enabled && route.targetId.trim())
      ?? routes[0]
      ?? fallback
  }

  private saveFeishuRouteConfig(input: Record<string, unknown>): DashboardIntegrationRouteUpdateResult {
    try {
      const route = normalizeFeishuRouteConfig(input, this.currentProject, { strict: true })
      const configPath = this.getFeishuRouteConfigPath()
      mkdirSync(dirname(configPath), { recursive: true })
      const routes = dedupeFeishuRoutes([
        route,
        ...this.readFeishuRouteConfigs().filter(existing => existing.agentPlatformId !== route.agentPlatformId),
      ])
      const payload: DashboardFeishuRouteConfigFile = {
        version: 1,
        provider: 'feishu',
        projectId: this.currentProject.id,
        projectDir: this.currentProject.projectDir,
        routes,
        updatedAt: Date.now(),
      }
      writeFileSync(configPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf-8')
      const summaries = this.getFeishuRouteSummaries()
      return {
        provider: 'feishu',
        ok: true,
        saved: true,
        route: summaries.find(summary => summary.agentPlatformId === route.agentPlatformId)
          ?? this.buildFeishuRouteSummary(route, this.getAgentPlatformTargets()),
        routes: summaries,
      }
    } catch (error) {
      const route = this.getFeishuRouteSummary()
      return {
        provider: 'feishu',
        ok: false,
        saved: false,
        route,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private buildFeishuRouteSummary(
    route: DashboardFeishuRouteConfig,
    platformTargets: DashboardIntegrationProviderReport['platformTargets'],
  ): DashboardFeishuRouteSummary {
    const warnings: string[] = []
    const targetId = route.targetId.trim()
    const configured = route.enabled && Boolean(targetId) && !isPlaceholderFeishuTarget(targetId)
    const platformStatus = platformTargets.find(target => target.id === route.agentPlatformId)?.status ?? 'missing'
    if (!route.enabled) warnings.push('Project Feishu route is disabled.')
    if (!targetId || isPlaceholderFeishuTarget(targetId)) warnings.push('Project Feishu route target is not configured.')
    if (platformStatus !== 'ready') warnings.push(`Agent platform "${route.agentPlatformId}" is not installed in this project.`)

    const eventConsumePlan = buildFeishuEventConsumeCommand({
      eventKey: route.eventKey,
      as: 'bot',
      timeout: '30s',
      maxEvents: 1,
      quiet: true,
    })
    const dryRunSendPlan = configured
      ? buildFeishuSendMessageCommand({
        ...(route.targetType === 'user' ? { userId: targetId } : { chatId: targetId }),
        text: `SCALE dashboard route probe: ${this.currentProject.name}/${route.agentPlatformId}/${route.agentSessionId}`,
        mode: 'text',
        as: 'bot',
        dryRun: true,
        idempotencyKey: `scale-dashboard-${route.routeId}`,
      })
      : undefined

    return {
      ...route,
      configPath: this.getFeishuRouteConfigPath(),
      configured,
      platformStatus,
      targetLabel: `${route.targetType}:${targetId || '<unset>'}`,
      dryRunSendPlan,
      eventConsumePlan,
      warnings,
    }
  }

  private getFeishuIntegrationProvider(): DashboardIntegrationProviderReport {
    const commandPath = resolveExternalCommandPath('lark-cli') ?? undefined
    const commandAvailable = Boolean(commandPath) || externalCommandExists('lark-cli')
    const providerWarnings: string[] = []
    const platformTargets = this.getAgentPlatformTargets()
    const routes = this.readFeishuRouteConfigs(providerWarnings)
    const routeConfigs = this.getFeishuRouteSummaries()
    const routeConfig = this.buildFeishuRouteSummary(this.selectFeishuRouteConfig(routes), platformTargets)
    const setupCommands = [
      'scale setup --pack full --memory-provider hrain --memory-mode local-only --apply --yes',
      'lark-cli config init --new --lang zh',
      'lark-cli auth login --recommend --no-wait',
    ]
    const verifyCommands = [
      'lark-cli --version',
      'lark-cli skills list --json',
      'lark-cli doctor',
      'scale setup --verify --pack full --json',
      'scale memory provider status --json',
    ]
    const dryRunSendPlan = routeConfig.dryRunSendPlan ?? buildFeishuSendMessageCommand({
      chatId: '<oc_xxx>',
      text: 'SCALE dashboard Feishu dry-run probe. Confirm target chat/user before live delivery.',
      mode: 'text',
      as: 'bot',
      dryRun: true,
    })
    const eventConsumePlan = routeConfig.eventConsumePlan
    const doctorPlan: FeishuCommandPlan = {
      command: 'lark-cli',
      args: ['doctor'],
      risk: 'read',
      requiresConfirmation: false,
      description: 'Run lark-cli doctor against the active machine profile.',
    }
    const warnings = commandAvailable
      ? ['lark-cli is visible on PATH; run lark-cli doctor before claiming remote-control readiness.']
      : ['lark-cli is not visible on PATH; Feishu remote notification and command intake are not configured.']
    const status = commandAvailable ? (routeConfig.configured ? 'ready' : 'partial') : 'missing'
    return {
      id: 'feishu',
      name: 'Feishu/Lark message channel',
      category: 'message-channel',
      description: 'Per-agent-platform mobile notifications, command intake, event consume, and guarded remote-control routes through lark-cli.',
      status,
      command: 'lark-cli',
      commandAvailable,
      commandPath,
      configBoundary: 'lark-cli profile/keychain; never commit app credentials to the repository.',
      authModes: [
        {
          id: 'cli-profile',
          label: 'lark-cli profile',
          description: 'Recommended. Credentials are kept in the machine lark-cli profile/keychain.',
          status: commandAvailable ? 'partial' : 'missing',
          configured: commandAvailable,
          sensitive: true,
          fields: ['profile'],
          setupCommand: 'lark-cli auth login --recommend --no-wait',
        },
        {
          id: 'app-secret',
          label: 'App ID / App Secret',
          description: 'Use when the operator provisions a custom Feishu app. The secret should be written to the local CLI profile, not the project repo.',
          status: commandAvailable ? 'partial' : 'missing',
          configured: commandAvailable,
          sensitive: true,
          fields: ['appId', 'appSecret'],
          setupCommand: 'lark-cli config init --new --lang zh',
        },
        {
          id: 'qr',
          label: 'QR login',
          description: 'Use browser or mobile QR authorization when the CLI supports interactive login.',
          status: commandAvailable ? 'partial' : 'missing',
          configured: commandAvailable,
          sensitive: true,
          fields: ['loginSession'],
          setupCommand: 'lark-cli auth login --recommend --no-wait',
        },
      ],
      setupCommands,
      verifyCommands,
      dryRunSendPlan,
      eventConsumePlan,
      routeConfig,
      routeConfigs,
      scope: {
        level: 'machine',
        projectScoped: false,
        projectId: this.currentProject.id,
        projectDir: this.projectDir,
        description: 'lark-cli credentials live in the user/machine profile; project routes live in .scale/integrations/feishu-channel.json and bind Feishu messages to one project, agent platform, and session.',
      },
      platformTargets,
      actions: [
        { id: 'doctor', label: 'Run lark-cli doctor', kind: 'probe', plan: doctorPlan },
        { id: 'dry-run-send', label: 'Send dry-run message', kind: 'dry-run', plan: dryRunSendPlan },
        { id: 'consume-once', label: 'Consume one message event', kind: 'read', plan: eventConsumePlan },
      ],
      safetyRules: [
        'Outbound messages stay dry-run until a chat/user target is confirmed.',
        'Write-capable /scale commands require explicit approval before live execution.',
        'Long logs remain in SCALE evidence; Feishu receives short status and artifact links.',
        'Reviewed Feishu summaries can be imported into .scale/knowledge/imports/ or gbrain after privacy review.',
      ],
      nextAction: commandAvailable
        ? routeConfig.configured
          ? '运行 lark-cli doctor 并消费一条事件，再启用实时命令路由。'
          : '在面板保存项目飞书路由目标，然后运行 lark-cli doctor。'
        : '先执行 scale setup --pack full --apply --yes，再点面板的「启动飞书初始化」。',
      warnings: [...warnings, ...providerWarnings, ...routeConfig.warnings],
    }
  }

  private getTencentImaKnowledgeProvider(): DashboardIntegrationProviderReport {
    const config = this.getTencentImaKnowledgeProviderConfig()
    const status: DashboardDataSourceStatus = config.configured ? 'ready' : config.enabled ? 'partial' : 'missing'
    return {
      id: 'tencent-ima',
      name: 'Tencent ima knowledge provider',
      category: 'knowledge-provider',
      description: 'External online knowledge-base provider for agent retrieval and remote coding context. Configure Client ID plus API Key or QR authorization.',
      status,
      command: 'browser',
      commandAvailable: true,
      configBoundary: 'Project-level provider metadata is stored in .scale/integrations/tencent-ima-knowledge.json; raw API keys are not written to the repository.',
      authModes: [
        {
          id: 'api-key',
          label: 'Client ID / API Key',
          description: 'Use the ima agent interface credentials. The dashboard stores only a masked key marker.',
          status: config.hasApiKey ? 'partial' : 'missing',
          configured: config.hasApiKey,
          sensitive: true,
          fields: ['clientId', 'apiKey', 'knowledgeBaseId'],
          authUrl: config.consoleUrl,
        },
        {
          id: 'qr',
          label: 'QR authorization',
          description: 'Use when the operator wants mobile/browser authorization instead of pasting an API key.',
          status: config.qrAuthorized ? 'partial' : 'missing',
          configured: config.qrAuthorized,
          sensitive: true,
          fields: ['clientId', 'qrAuthorized', 'knowledgeBaseId'],
          authUrl: config.consoleUrl,
        },
      ],
      setupCommands: [
        'open https://ima.qq.com/agent-interface',
        'Create or open an ima agent interface, then copy Client ID and API Key into the dashboard provider form.',
        'Use QR authorization when the operator should approve access from mobile instead of pasting a token.',
      ],
      verifyCommands: [
        'Confirm Client ID exists in .scale/integrations/tencent-ima-knowledge.json',
        'Confirm API Key is stored only as a masked marker or use QR authorization.',
        'Run scale setup --verify --pack full --json after enabling external memory providers.',
      ],
      knowledgeConfig: config,
      scope: {
        level: 'project',
        projectScoped: true,
        projectId: this.currentProject.id,
        projectDir: this.projectDir,
        description: 'Tencent ima is configured per project so each Agent OS workspace can bind a different online knowledge base.',
      },
      platformTargets: this.getAgentPlatformTargets(),
      actions: [],
      safetyRules: [
        'Do not commit raw API keys or OAuth artifacts.',
        'Use project-scoped knowledge-base IDs so one workspace cannot leak another workspace context.',
        'Import external knowledge into gbrain only after privacy review.',
      ],
      nextAction: config.configured
        ? 'Run a provider recall verification before enabling automatic knowledge import.'
        : 'Open ima agent interface, configure Client ID and API Key or QR authorization, then save the provider.',
      warnings: config.warnings,
    }
  }

  private getTencentImaKnowledgeProviderConfig(): DashboardKnowledgeProviderSummary {
    const warnings: string[] = []
    const configPath = this.getTencentImaKnowledgeProviderConfigPath()
    let config = defaultTencentImaKnowledgeProviderConfig()
    if (existsSync(configPath)) {
      try {
        config = normalizeTencentImaKnowledgeProviderConfig(JSON.parse(readFileSync(configPath, 'utf-8').replace(/^\uFEFF/, '')))
      } catch (error) {
        warnings.push(`Tencent ima provider config is unreadable: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return buildTencentImaKnowledgeProviderSummary(config, configPath, warnings)
  }

  private saveTencentImaKnowledgeProviderConfig(input: Record<string, unknown>): DashboardKnowledgeProviderUpdateResult {
    try {
      const previous = this.getTencentImaKnowledgeProviderConfig()
      const config = normalizeTencentImaKnowledgeProviderConfig({
        ...previous,
        ...input,
        hasApiKey: typeof input.apiKey === 'string' && input.apiKey.trim()
          ? true
          : typeof input.hasApiKey === 'boolean'
            ? input.hasApiKey
            : previous.hasApiKey,
        apiKeyMasked: typeof input.apiKey === 'string' && input.apiKey.trim()
          ? maskSecret(input.apiKey.trim())
          : typeof input.apiKeyMasked === 'string'
            ? input.apiKeyMasked
            : previous.apiKeyMasked,
      })
      const configPath = this.getTencentImaKnowledgeProviderConfigPath()
      mkdirSync(dirname(configPath), { recursive: true })
      writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8')
      return {
        provider: 'tencent-ima',
        ok: true,
        saved: true,
        config: this.getTencentImaKnowledgeProviderConfig(),
      }
    } catch (error) {
      return {
        provider: 'tencent-ima',
        ok: false,
        saved: false,
        config: this.getTencentImaKnowledgeProviderConfig(),
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private feishuBridge: FeishuBridge | null = null

  private getFeishuBridgeReport(): { status: ReturnType<FeishuBridge['status']> | null; readiness: { ready: boolean; blockers: string[] } } {
    const provider = this.getFeishuIntegrationProvider()
    const sessionId = this.feishuBridgeSessionId ?? this.getAgentControlReport().sessions[0]?.sessionId ?? 'default'
    const session = this.getAgentControlReport().sessions.find(candidate => candidate.sessionId === sessionId)
    const readiness = describeFeishuBridgeReadiness({
      bridgeRunning: this.feishuBridge?.status().running ?? false,
      sessionMode: session?.mode ?? 'dry-run',
      localExecutor: Boolean(session?.localExecutor),
      commandAvailable: provider.commandAvailable,
      routeConfigured: Boolean(provider.routeConfig?.configured),
    })
    return { status: this.feishuBridge?.status() ?? null, readiness }
  }

  private feishuBridgeSessionId?: string

  private startFeishuBridge(sessionIdInput?: string): { ok: boolean; error?: string; status?: ReturnType<FeishuBridge['status']> } {
    const provider = this.getFeishuIntegrationProvider()
    if (!provider.commandAvailable) {
      return { ok: false, error: 'lark-cli is not available on PATH.' }
    }
    const sessionId = sessionIdInput?.trim() || this.getAgentControlReport().sessions[0]?.sessionId || 'default'
    if (this.feishuBridge?.status().running) {
      if (this.feishuBridgeSessionId === sessionId) return { ok: true, status: this.feishuBridge.status() }
      this.feishuBridge.stop()
    }
    this.feishuBridgeSessionId = sessionId
    this.feishuBridge = new FeishuBridge({
      projectDir: this.projectDir,
      sessionId,
      plane: () => this.getAgentControlPlane(),
      bus: this.agentControlBus,
    })
    const status = this.feishuBridge.start()
    this.invalidateDashboardReportCaches()
    return { ok: true, status }
  }

  private feishuCliJob: FeishuCliJobState | null = null

  /**
   * 后台运行 lark-cli 的交互式命令（config init / auth login 会阻塞等待用户在浏览器完成操作）。
   * lark-cli 官方指引：这类命令应后台运行，并从其输出中取出 verification URL 交给用户。
   * 旧实现只把命令文本丢给用户去终端复制，在设置了 HERMES_HOME 的环境里 config init 会被直接拒绝，
   * 形成永远走不通的死循环。
   */
  private startFeishuCliJob(kind: FeishuCliJobState['kind'], args: string[]): FeishuCliJobState {
    if (this.feishuCliJob?.status === 'running') return this.feishuCliJob
    const job: FeishuCliJobState = {
      kind,
      status: 'running',
      command: `lark-cli ${args.join(' ')}`,
      startedAt: Date.now(),
      stdout: '',
      stderr: '',
    }
    this.feishuCliJob = job
    if (!externalCommandExists('lark-cli')) {
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.error = 'lark-cli is not available on PATH.'
      return job
    }
    // Windows 上 npm 全局 CLI 是 .cmd 垫片，必须走 cmd.exe 包装，否则 spawn ENOENT
    const invocation = buildSpawnInvocation('lark-cli', args)
    const child = spawn(invocation.executable, invocation.args, { cwd: this.projectDir, windowsHide: true })
    const append = (channel: 'stdout' | 'stderr', chunk: Buffer | string) => {
      if (job[channel].length > 16000) return
      job[channel] += chunk.toString('utf8')
      const url = extractFirstUrl(job.stdout) ?? extractFirstUrl(job.stderr)
      if (url) job.verificationUrl = url
    }
    child.stdout?.on('data', chunk => append('stdout', chunk))
    child.stderr?.on('data', chunk => append('stderr', chunk))
    child.on('error', error => {
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.error = error.message
    })
    child.on('close', code => {
      job.status = code === 0 ? 'completed' : 'failed'
      job.finishedAt = Date.now()
      job.exitCode = code
      if (code !== 0 && !job.error) {
        job.error = job.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 300) || `lark-cli exited with code ${code}`
      }
    })
    return job
  }

  private runFeishuAuthLogin(): DashboardFeishuAuthStartResult {
    const startedAt = Date.now()
    const args = ['auth', 'login', '--recommend', '--no-wait', '--json']
    const base = {
      provider: 'feishu' as const,
      command: 'lark-cli',
      args,
      startedAt,
    }
    if (!externalCommandExists('lark-cli')) {
      return {
        ...base,
        ok: false,
        status: 'blocked',
        finishedAt: startedAt,
        durationMs: 0,
        error: 'lark-cli is not available on PATH.',
      }
    }
    try {
      const output = String(runExternalCommandSync('lark-cli', args, {
        cwd: this.projectDir,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 30000,
        windowsHide: true,
      }))
      const parsed = parseJsonObject(output)
      const verificationUrl = firstString(
        parsed.verification_uri_complete,
        parsed.verificationUriComplete,
        parsed.verification_url,
        parsed.verificationUrl,
        parsed.verification_uri,
        parsed.verificationUri,
        parsed.url,
      ) ?? extractFirstUrl(output)
      const finishedAt = Date.now()
      return {
        ...base,
        ok: Boolean(verificationUrl),
        status: verificationUrl ? 'started' : 'failed',
        finishedAt,
        durationMs: finishedAt - startedAt,
        verificationUrl,
        userCode: firstString(parsed.user_code, parsed.userCode),
        deviceCode: firstString(parsed.device_code, parsed.deviceCode),
        expiresIn: parseNonNegativeIntFromUnknown(parsed.expires_in ?? parsed.expiresIn, 0) || undefined,
        stdout: output.slice(0, 4000),
        error: verificationUrl ? undefined : 'lark-cli did not return a verification URL; verify the installed version supports --no-wait --json.',
      }
    } catch (error) {
      const finishedAt = Date.now()
      const typed = error as Error & { stdout?: string | Buffer | null; stderr?: string | Buffer | null }
      return {
        ...base,
        ok: false,
        status: 'failed',
        finishedAt,
        durationMs: finishedAt - startedAt,
        stdout: String(typed.stdout ?? '').slice(0, 2000),
        stderr: String(typed.stderr ?? '').slice(0, 2000),
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  private startFeishuConfigInit(): DashboardFeishuAuthStartResult {
    const startedAt = Date.now()
    // --force-init：环境里设置了 HERMES_HOME/OPENCLAW_HOME 时，lark-cli 默认拒绝 config init
    const args = ['config', 'init', '--new', '--force-init', '--lang', 'zh']
    if (!externalCommandExists('lark-cli')) {
      return {
        provider: 'feishu',
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        command: 'lark-cli',
        args,
        error: 'lark-cli is not available on PATH.',
      }
    }
    // 该命令会阻塞等待用户在浏览器完成应用创建，因此后台运行并轮询输出里的授权 URL
    const job = this.startFeishuCliJob('config-init', args)
    return {
      provider: 'feishu',
      ok: true,
      status: 'started',
      startedAt,
      finishedAt: Date.now(),
      durationMs: Date.now() - startedAt,
      command: 'lark-cli',
      args,
      verificationUrl: job.verificationUrl,
      stdout: job.stdout.slice(0, 4000),
    }
  }

  private getFeishuCliJobReport(): FeishuCliJobState | null {
    return this.feishuCliJob
  }

  private integrationSetupRun: IntegrationSetupRunState | null = null

  /**
   * T2-P5：面板内一键执行 `scale setup --pack full --apply --yes`。
   * 异步 spawn + 状态轮询（GET /api/integrations/setup/run），不阻塞请求线程——
   * runExternalCommandSync 是 spawnSync，跑 setup 会卡死整个面板，故不可复用。
   */
  private startIntegrationSetupRun(): { ok: boolean; run?: IntegrationSetupRunState; error?: string } {
    if (this.integrationSetupRun?.status === 'running') {
      return { ok: false, error: 'A setup run is already in progress.' }
    }
    const args = ['setup', '--pack', 'full', '--memory-provider', 'hrain', '--memory-mode', 'local-only', '--apply', '--yes']
    const run: IntegrationSetupRunState = {
      status: 'running',
      command: `scale ${args.join(' ')}`,
      startedAt: Date.now(),
      stdout: '',
      stderr: '',
    }
    this.integrationSetupRun = run
    const invocation = buildSpawnInvocation('scale', args)
    const child = spawn(invocation.executable, invocation.args, { cwd: this.projectDir, windowsHide: true })
    const append = (channel: 'stdout' | 'stderr', chunk: Buffer | string) => {
      if (run[channel].length < 24000) run[channel] += chunk.toString('utf8')
    }
    child.stdout?.on('data', (chunk) => append('stdout', chunk))
    child.stderr?.on('data', (chunk) => append('stderr', chunk))
    child.on('error', (error) => {
      run.status = 'failed'
      run.finishedAt = Date.now()
      run.stderr += `\n${error.message}`
    })
    child.on('close', (code) => {
      run.status = code === 0 ? 'completed' : 'failed'
      run.finishedAt = Date.now()
      run.exitCode = code
    })
    return { ok: true, run }
  }

  private governanceFilePath(name: string): string {
    return join(this.projectDir, '.scale', name)
  }

  private getGovernanceConfig(): GovernanceConfigReport {
    const policyPath = this.governanceFilePath('policy.yaml')
    const thresholdsPath = this.governanceFilePath('thresholds.json')
    const memoryPath = this.governanceFilePath('memory-providers.json')
    const readJson = (path: string): Record<string, unknown> | null => {
      if (!existsSync(path)) return null
      try {
        return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>
      } catch {
        return null
      }
    }
    let policyYaml = ''
    let ruleCount = 0
    if (existsSync(policyPath)) {
      policyYaml = readFileSync(policyPath, 'utf-8')
      try {
        const parsed = yaml.load(policyYaml) as { rules?: unknown[] } | null
        ruleCount = Array.isArray(parsed?.rules) ? parsed.rules.length : 0
      } catch {
        ruleCount = 0
      }
    }
    return {
      policy: { path: policyPath, exists: existsSync(policyPath), yaml: policyYaml, ruleCount },
      thresholds: { path: thresholdsPath, exists: existsSync(thresholdsPath), data: readJson(thresholdsPath) },
      memoryProviders: { path: memoryPath, exists: existsSync(memoryPath), data: readJson(memoryPath) },
    }
  }

  private saveGovernancePolicy(input: unknown): GovernanceSaveResult {
    const text = typeof input === 'string' ? input : ''
    if (!text.trim()) return { ok: false, error: 'Policy YAML content is required.' }
    let parsed: unknown
    try {
      parsed = yaml.load(text)
    } catch (error) {
      return { ok: false, error: `Invalid YAML: ${error instanceof Error ? error.message : String(error)}` }
    }
    if (!parsed || typeof parsed !== 'object') return { ok: false, error: 'Policy must be a YAML object.' }
    const ruleCount = Array.isArray((parsed as { rules?: unknown[] }).rules) ? (parsed as { rules?: unknown[] }).rules!.length : 0
    writeFileSync(this.governanceFilePath('policy.yaml'), text, 'utf-8')
    let shield: GovernanceSaveResult['shield']
    try {
      const compiler = new PolicyCompiler()
      const output = compiler.compile(this.projectDir)
      compiler.writeSettingsPatches(output)
      shield = {
        recompiled: true,
        registered: [output.settingsPatches.claude, output.settingsPatches.codex, output.settingsPatches.cursor, output.settingsPatches.zcode]
          .filter(path => existsSync(path)),
      }
    } catch (error) {
      // 策略已保存；重编译失败只告警，用户可修正后再次保存
      return { ok: true, ruleCount, shield: { recompiled: false, registered: [] }, error: `Policy saved but Shield recompile failed: ${error instanceof Error ? error.message : String(error)}` }
    }
    return { ok: true, ruleCount, shield }
  }

  private saveGovernanceThresholds(body: Record<string, unknown>): GovernanceSaveResult {
    const thresholdsPath = this.governanceFilePath('thresholds.json')
    let data: Record<string, unknown> = {}
    if (existsSync(thresholdsPath)) {
      try {
        data = JSON.parse(readFileSync(thresholdsPath, 'utf-8')) as Record<string, unknown>
      } catch {
        data = {}
      }
    }
    if (body.coverage !== undefined) {
      const value = Number(body.coverage)
      if (!Number.isFinite(value) || value < 0 || value > 100) return { ok: false, error: 'coverage must be a number between 0 and 100.' }
      const coverageEntry = (data.coverage && typeof data.coverage === 'object' ? data.coverage : {}) as Record<string, unknown>
      data.coverage = { ...coverageEntry, minimum: value, unit: 'percent' }
      const gates = (data.gates && typeof data.gates === 'object' ? data.gates : {}) as Record<string, unknown>
      const g6 = (gates.G6_coverage && typeof gates.G6_coverage === 'object' ? gates.G6_coverage : {}) as Record<string, unknown>
      gates.G6_coverage = { ...g6, minimum: value }
      data.gates = gates
    }
    if (body.retry !== undefined) {
      const value = Number(body.retry)
      if (!Number.isInteger(value) || value < 1 || value > 20) return { ok: false, error: 'retry must be an integer between 1 and 20.' }
      const retryEntry = (data.retry && typeof data.retry === 'object' ? data.retry : {}) as Record<string, unknown>
      data.retry = { ...retryEntry, bruteMaximum: value, unit: 'count' }
    }
    if (body.severity !== undefined) {
      const value = String(body.severity).toUpperCase()
      if (!['CRITICAL', 'HIGH', 'MEDIUM'].includes(value)) return { ok: false, error: 'severity must be CRITICAL, HIGH, or MEDIUM.' }
      const severityEntry = (data.severity && typeof data.severity === 'object' ? data.severity : {}) as Record<string, unknown>
      data.severity = { ...severityEntry, blockLevel: value }
    }
    if (!existsSync(thresholdsPath) && Object.keys(data).length === 0) {
      return { ok: false, error: 'No threshold fields provided.' }
    }
    writeFileSync(thresholdsPath, JSON.stringify(data, null, 2), 'utf-8')
    return { ok: true, thresholds: data }
  }

  private saveGovernanceMemoryProviders(body: Record<string, unknown>): GovernanceSaveResult {
    const memoryPath = this.governanceFilePath('memory-providers.json')
    if (!existsSync(memoryPath)) {
      return { ok: false, error: 'memory-providers.json not found; run scale setup first.' }
    }
    let data: Record<string, unknown>
    try {
      data = JSON.parse(readFileSync(memoryPath, 'utf-8')) as Record<string, unknown>
    } catch (error) {
      return { ok: false, error: `memory-providers.json is invalid JSON: ${error instanceof Error ? error.message : String(error)}` }
    }
    const routing = (data.routing && typeof data.routing === 'object' ? data.routing : {}) as Record<string, unknown>
    if (body.mode !== undefined) {
      const value = String(body.mode)
      if (!['auto', 'local-only', 'external-first'].includes(value)) {
        return { ok: false, error: 'mode must be auto, local-only, or external-first.' }
      }
      routing.mode = value
    }
    if (body.defaultOrder !== undefined) {
      const order = Array.isArray(body.defaultOrder)
        ? body.defaultOrder.map(item => String(item))
        : String(body.defaultOrder).split(',').map(item => item.trim()).filter(Boolean)
      if (order.length === 0) return { ok: false, error: 'defaultOrder must contain at least one provider id.' }
      routing.defaultOrder = order
    }
    if (body.allowExternalWrite !== undefined) routing.allowExternalWrite = Boolean(body.allowExternalWrite)
    if (body.requireEvidence !== undefined) routing.requireEvidence = Boolean(body.requireEvidence)
    if (body.maxResultsPerProvider !== undefined) {
      const value = Number(body.maxResultsPerProvider)
      if (!Number.isInteger(value) || value < 1 || value > 50) return { ok: false, error: 'maxResultsPerProvider must be an integer between 1 and 50.' }
      routing.maxResultsPerProvider = value
    }
    data.routing = routing
    writeFileSync(memoryPath, JSON.stringify(data, null, 2), 'utf-8')
    return { ok: true, memoryProviders: data }
  }

  private runFeishuIntegrationAction(action: string): DashboardIntegrationActionResult {
    const provider = this.getFeishuIntegrationProvider()
    const selected = provider.actions.find(candidate => candidate.id === action)
    const startedAt = Date.now()
    if (!selected) {
      return {
        provider: 'feishu',
        action,
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        error: `Unsupported Feishu integration action: ${action}`,
      }
    }
    if (selected.plan.requiresConfirmation || (selected.plan.risk === 'write' && !selected.plan.args.includes('--dry-run'))) {
      return {
        provider: 'feishu',
        action,
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        plan: selected.plan,
        error: 'Live write-capable Feishu actions are blocked from the dashboard unless they are dry-run.',
      }
    }
    if (action === 'dry-run-send' && !provider.routeConfig?.configured) {
      return {
        provider: 'feishu',
        action,
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        plan: selected.plan,
        error: 'Project Feishu route target is not configured. Save chat/user target before running message dry-run.',
      }
    }
    if (!provider.commandAvailable) {
      return {
        provider: 'feishu',
        action,
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        plan: selected.plan,
        error: 'lark-cli is not available on PATH.',
      }
    }
    try {
      const output = runExternalCommandSync(selected.plan.command, selected.plan.args, {
        cwd: this.projectDir,
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: action === 'consume-once' ? 35000 : 15000,
        windowsHide: true,
      })
      const finishedAt = Date.now()
      return {
        provider: 'feishu',
        action,
        ok: true,
        status: 'passed',
        startedAt,
        finishedAt,
        durationMs: finishedAt - startedAt,
        plan: selected.plan,
        stdout: String(output).slice(0, 12000),
      }
    } catch (error) {
      const finishedAt = Date.now()
      const typed = error as Error & { stdout?: string | Buffer | null; stderr?: string | Buffer | null }
      return {
        provider: 'feishu',
        action,
        ok: false,
        status: 'failed',
        startedAt,
        finishedAt,
        durationMs: finishedAt - startedAt,
        plan: selected.plan,
        stdout: stringifyCommandOutput(typed.stdout).slice(0, 12000),
        stderr: stringifyCommandOutput(typed.stderr).slice(0, 12000),
        error: typed.message,
      }
    }
  }

  private startFeishuAuthLogin(): DashboardFeishuAuthStartResult {
    if (!externalCommandExists('lark-cli')) {
      const startedAt = Date.now()
      return {
        provider: 'feishu',
        ok: false,
        status: 'blocked',
        startedAt,
        finishedAt: startedAt,
        durationMs: 0,
        command: 'lark-cli',
        args: ['auth', 'login', '--recommend', '--no-wait', '--json'],
        error: 'lark-cli is not available on PATH.',
      }
    }
    // 真正启动设备码授权并返回可点击的 verification URL（旧实现只返回"先去跑 config init"的提示）
    return this.runFeishuAuthLogin()
  }

  /** 设备码授权第二步：用户在浏览器完成确认后，用 device_code 换取登录态 */
  private completeFeishuAuthLogin(deviceCodeInput?: string): { ok: boolean; job: FeishuCliJobState | null; error?: string } {
    const deviceCode = deviceCodeInput?.trim()
    if (!deviceCode) return { ok: false, job: this.feishuCliJob, error: 'deviceCode is required to complete Feishu authorization.' }
    if (!externalCommandExists('lark-cli')) return { ok: false, job: this.feishuCliJob, error: 'lark-cli is not available on PATH.' }
    const job = this.startFeishuCliJob('auth-complete', ['auth', 'login', '--device-code', deviceCode, '--json'])
    return { ok: true, job }
  }
  private latestAcceptanceHasMissingLarkConfig(): boolean {
    const report = this.getAgentOsAcceptanceReport()
    const doctor = report.steps.find(step => step.id === 'lark-cli-doctor')
    const text = `${doctor?.stdout ?? ''}\n${doctor?.stderr ?? ''}\n${doctor?.error ?? ''}`.toLowerCase()
    return doctor?.status === 'failed'
      && (text.includes('config_file:fail') || text.includes('not configured') || text.includes('config init'))
  }

  private getAgentPlatformTargets(): DashboardIntegrationProviderReport['platformTargets'] {
    return SUPPORTED_AGENTS.map(id => {
      const paths = agentPlatformPaths(this.projectDir, id)
      const installed = paths.some(candidate => existsSync(candidate.path))
      return {
        id,
        name: agentPlatformName(id),
        status: installed ? 'ready' : 'missing',
        settingsPath: paths.find(candidate => candidate.kind === 'settings')?.relative,
        knowledgeDocPath: paths.find(candidate => candidate.kind === 'knowledge')?.relative,
      }
    })
  }

  private getGovernanceMetricSummary(
    project: DashboardProjectSummary,
    sinceDays: number,
    warnings: string[],
  ): DashboardProjectOverview['metrics'] {
    try {
      const metrics = aggregateGovernanceMetrics({
        projectDir: project.projectDir,
        scaleDir: project.scaleDir,
        sinceDays,
      })
      const commandRuns = metrics.commandRuns.total
      return {
        available: true,
        commandRuns,
        failedCommandRuns: metrics.commandRuns.failed,
        commandPassRate: commandRuns > 0 ? metrics.commandRuns.passed / commandRuns : 0,
        gateFailures: metrics.gateFailures.failed,
        recentTasks: metrics.taskMetrics.recentTasks,
        recentFirstPassRate: metrics.taskMetrics.recentFirstPassRate,
      }
    } catch (error) {
      warnings.push(`governance metrics failed: ${error instanceof Error ? error.message : String(error)}`)
      return {
        available: false,
        commandRuns: 0,
        failedCommandRuns: 0,
        commandPassRate: 0,
        gateFailures: 0,
        recentTasks: 0,
        recentFirstPassRate: 0,
      }
    }
  }

  private getLocalKnowledgeSummary(
    project: DashboardProjectSummary,
    warnings: string[],
  ): DashboardProjectOverview['knowledge'] {
    const dbPath = join(project.scaleDir, 'memory', 'brain.sqlite')
    if (!existsSync(dbPath)) return { available: false, total: 0, active: 0 }
    let brain: MemoryBrain | null = null
    try {
      brain = new MemoryBrain({ projectDir: project.projectDir, scaleDir: project.scaleDir })
      const nodes = brain.list()
      return {
        available: true,
        total: nodes.length,
        active: nodes.filter(node => node.status === 'active').length,
      }
    } catch (error) {
      warnings.push(`local memory brain failed: ${error instanceof Error ? error.message : String(error)}`)
      return { available: false, total: 0, active: 0 }
    } finally {
      brain?.close()
    }
  }

  private listDocuments(): DashboardDocumentSummary[] {
    return this.listDocumentsFor(this.projectDir, this.scaleDir)
  }

  private listDocumentsFor(projectDir: string, scaleDir: string): DashboardDocumentSummary[] {
    const docs: DashboardDocumentSummary[] = []
    const addFile = (path: string) => {
      const fullPath = join(projectDir, path)
      if (!existsSync(fullPath) || !statSync(fullPath).isFile()) return
      const stat = statSync(fullPath)
      docs.push({ name: basename(path), path, type: extname(path).slice(1), size: stat.size, updatedAt: stat.mtimeMs })
    }
    const scanDir = (dir: string, prefix: string) => {
      if (!existsSync(dir)) return
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name)
        const relPath = prefix ? `${prefix}/${entry.name}` : entry.name
        if (isDashboardRuntimeDocumentNoise(relPath)) continue
        if (entry.isDirectory()) {
          scanDir(fullPath, relPath)
        } else if (entry.isFile() && /\.(html|md|json)$/.test(entry.name)) {
          const stat = statSync(fullPath)
          docs.push({ name: entry.name, path: relPath, type: extname(entry.name).slice(1), size: stat.size, updatedAt: stat.mtimeMs })
        }
      }
    }
    // Scan common doc locations
    scanDir(join(scaleDir, 'docs'), '.scale/docs')
    scanDir(join(scaleDir, 'artifacts'), '.scale/artifacts')
    scanDir(join(scaleDir, 'knowledge'), '.scale/knowledge')
    scanDir(join(scaleDir, 'graphify-knowledge', 'entries'), '.scale/graphify-knowledge/entries')
    scanDir(join(projectDir, 'docs'), 'docs')
    addFile('graphify-out/GRAPH_REPORT.md')
    addFile('graphify-out/graph.json')
    addFile('graphify-out/manifest.json')
    return dedupeDocuments(docs)
  }

  private serveDocument(docPath: string, c: Context): Response {
    const resolved = this.resolveExistingDocument(docPath)
    if (resolved) {
      const ext = extname(resolved.fullPath)
      const contentType = ext === '.html' ? 'text/html; charset=utf-8' : ext === '.json' ? 'application/json' : 'text/plain; charset=utf-8'
      const headers: Record<string, string> = { 'Content-Type': contentType, 'Cache-Control': 'no-cache' }
      if (c.req.query('download') === '1' || c.req.query('download') === 'true') {
        headers['Content-Disposition'] = contentDispositionAttachment(basename(resolved.documentPath))
      }
      return new Response(readFileSync(resolved.fullPath), { headers })
    }
    return c.json({ error: 'Document not found' }, 404)
  }

  private writeDashboardDocument(
    rawDocPath: string,
    content: string,
  ): { ok: true; document: DashboardDocumentSummary } | { ok: false; status: 400 | 404 | 413; error: string } {
    if (content.length > 2_000_000) return { ok: false, status: 413, error: 'Document content exceeds 2MB.' }
    const documentPath = normalizeDashboardDocumentPath(rawDocPath)
    if (!documentPath) return { ok: false, status: 400, error: 'Invalid document path.' }
    if (!this.isEditableDocumentPath(documentPath)) {
      return { ok: false, status: 400, error: 'Document is not editable from the dashboard.' }
    }
    const resolved = this.resolveExistingDocument(documentPath)
    if (!resolved) return { ok: false, status: 404, error: 'Document not found.' }
    const validation = validateEditableDocumentContent(documentPath, content)
    if (validation) return { ok: false, status: 400, error: validation }

    writeFileSync(resolved.fullPath, content, 'utf-8')
    return { ok: true, document: this.createDocumentSummary(documentPath, resolved.fullPath) }
  }

  private importKnowledgeDocument(input: {
    name: string
    content: string
    type?: string
  }): { ok: true; document: DashboardDocumentSummary } | { ok: false; status: 400 | 413; error: string } {
    if (input.content.length > 2_000_000) return { ok: false, status: 413, error: 'Knowledge document content exceeds 2MB.' }
    const fileName = sanitizeKnowledgeImportName(input.name, input.type)
    const documentPath = this.nextKnowledgeImportPath(fileName)
    const validation = validateEditableDocumentContent(documentPath, input.content)
    if (validation) return { ok: false, status: 400, error: validation }
    const resolved = this.resolveWritableDocument(documentPath)
    if (!resolved) return { ok: false, status: 400, error: 'Invalid knowledge import path.' }

    mkdirSync(dirname(resolved.fullPath), { recursive: true })
    writeFileSync(resolved.fullPath, input.content, 'utf-8')
    return { ok: true, document: this.createDocumentSummary(documentPath, resolved.fullPath) }
  }

  private nextKnowledgeImportPath(fileName: string): string {
    const ext = extname(fileName)
    const base = fileName.slice(0, fileName.length - ext.length)
    for (let index = 0; index < 1000; index += 1) {
      const suffix = index === 0 ? '' : `-${index + 1}`
      const candidate = `.scale/knowledge/imports/${base}${suffix}${ext}`
      if (!this.resolveExistingDocument(candidate)) return candidate
    }
    return `.scale/knowledge/imports/${base}-${Date.now()}${ext}`
  }

  private resolveExistingDocument(rawDocPath: string): { documentPath: string; fullPath: string } | null {
    const documentPath = normalizeDashboardDocumentPath(rawDocPath)
    if (!documentPath) return null
    for (const candidate of this.documentPathCandidates(documentPath)) {
      if (existsSync(candidate.fullPath) && statSync(candidate.fullPath).isFile()) return candidate
    }
    return null
  }

  private resolveWritableDocument(rawDocPath: string): { documentPath: string; fullPath: string } | null {
    const documentPath = normalizeDashboardDocumentPath(rawDocPath)
    if (!documentPath) return null
    return this.documentPathCandidates(documentPath)[0] ?? null
  }

  private documentPathCandidates(documentPath: string): Array<{ documentPath: string; fullPath: string }> {
    const candidates: Array<{ root: string; relativePath: string }> = []
    if (documentPath.startsWith('.scale/')) {
      candidates.push({ root: this.scaleDir, relativePath: documentPath.slice('.scale/'.length) })
    }
    candidates.push({ root: this.projectDir, relativePath: documentPath })
    return candidates
      .map(candidate => ({
        documentPath,
        fullPath: resolve(candidate.root, candidate.relativePath),
        root: resolve(candidate.root),
      }))
      .filter(candidate => isPathInside(candidate.fullPath, candidate.root))
      .map(({ documentPath: path, fullPath }) => ({ documentPath: path, fullPath }))
  }

  private isEditableDocumentPath(documentPath: string): boolean {
    const ext = extname(documentPath).toLowerCase()
    if (!['.md', '.json', '.html'].includes(ext)) return false
    if (documentPath.startsWith('.scale/knowledge/imports/')) return true
    const editable = new Set([
      ...this.listDocuments().map(document => document.path),
      ...this.listKnowledgeDocuments().map(document => document.path),
    ])
    return editable.has(documentPath)
  }

  private createDocumentSummary(documentPath: string, fullPath: string): DashboardDocumentSummary {
    const stat = statSync(fullPath)
    return {
      name: basename(documentPath),
      path: documentPath,
      type: extname(documentPath).slice(1),
      size: stat.size,
      updatedAt: stat.mtimeMs,
    }
  }

  private async getKnowledgeReport(options: {
    query: string
    limit: number
    includeProviders: boolean
    runRecall: boolean
    provider?: string
  }): Promise<DashboardKnowledgeReport> {
    const warnings: string[] = []
    const local = this.getLocalKnowledge(options.query, options.limit, warnings)
    let providers: MemoryProviderStatusReport | undefined
    let recall: MemoryProviderRecallReport | undefined

    if (options.includeProviders) {
      try {
        providers = inspectMemoryProviders({ projectDir: this.projectDir, scaleDir: this.scaleDir })
      } catch (error) {
        warnings.push(`memory provider status failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (options.runRecall && options.query.length > 0) {
      try {
        recall = await recallMemoryProviders({
          projectDir: this.projectDir,
          scaleDir: this.scaleDir,
          query: options.query,
          limit: options.limit,
          includeCandidates: true,
          provider: options.provider,
        })
      } catch (error) {
        warnings.push(`memory provider recall failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    return { project: this.currentProject, local, providers, recall, warnings }
  }

  private getLocalKnowledge(
    query: string,
    limit: number,
    warnings: string[],
  ): DashboardKnowledgeReport['local'] {
    const dbPath = join(this.scaleDir, 'memory', 'brain.sqlite')
    if (!existsSync(dbPath)) return { available: false, total: 0, byStatus: {}, nodes: [] }
    let brain: MemoryBrain | null = null
    try {
      brain = new MemoryBrain({ projectDir: this.projectDir, scaleDir: this.scaleDir })
      const allNodes = brain.list()
      const nodes = query
        ? brain.query(query, { limit }).nodes
        : allNodes.slice(0, limit)
      return {
        available: true,
        total: allNodes.length,
        byStatus: countBy(allNodes, node => node.status),
        nodes,
      }
    } catch (error) {
      warnings.push(`local memory brain failed: ${error instanceof Error ? error.message : String(error)}`)
      return { available: false, total: 0, byStatus: {}, nodes: [] }
    } finally {
      brain?.close()
    }
  }

  private getKnowledgeBaseCapabilitySummary(
    documents: DashboardDocumentSummary[],
  ): {
    documents: number
    entries: number
    graphNodes: number
    lastUpdated?: number
    warnings: string[]
  } {
    const graphPath = join(this.projectDir, 'graphify-out', 'graph.json')
    const manifestPath = join(this.scaleDir, 'graph', 'manifest.json')
    const graphStatPath = existsSync(manifestPath) ? manifestPath : existsSync(graphPath) ? graphPath : undefined
    const graphNodes = graphStatPath ? 1 : 0
    const summaryWarnings: string[] = []
    let entries = 0
    try {
      entries = this.countKnowledgeEntries()
    } catch (error) {
      summaryWarnings.push(`knowledge.db count failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    const knowledgeDocs = documents.filter(document => isKnowledgeDocument(document.path))
    const lastUpdated = latestMtimeForDocuments(knowledgeDocs, this.projectDir, this.scaleDir)
      ?? (graphStatPath ? latestMtime(graphStatPath) : undefined)
      ?? latestMtime(join(this.scaleDir, 'knowledge.db'))
    return {
      documents: knowledgeDocs.length,
      entries,
      graphNodes,
      lastUpdated,
      warnings: summaryWarnings,
    }
  }

  private countKnowledgeEntries(): number {
    const dbPath = join(this.scaleDir, 'knowledge.db')
    if (!existsSync(dbPath)) return 0
    let db: Database.Database | null = null
    try {
      db = new Database(dbPath, { readonly: true, fileMustExist: true })
      const row = db.prepare('SELECT COUNT(1) AS total FROM knowledge_entries').get() as { total?: number } | undefined
      return Number(row?.total ?? 0)
    } finally {
      db?.close()
    }
  }

  private getKnowledgeBaseReport(): DashboardKnowledgeBaseReport {
    const warnings: string[] = []
    const documents = this.listKnowledgeDocuments()
    const entries = this.listKnowledgeEntries(warnings)
    const graph = this.getGraphifyKnowledgeGraph()
    const memoryGraph = this.getGbrainMemoryGraph(warnings)

    if (graph.status === 'error' && graph.emptyReason) warnings.push(graph.emptyReason)
    if (memoryGraph.status === 'error' && memoryGraph.emptyReason) warnings.push(memoryGraph.emptyReason)

    return {
      project: this.currentProject,
      generatedAt: Date.now(),
      summary: {
        documents: documents.length,
        entries: entries.length,
        graphNodes: graph.nodeCount,
        graphEdges: graph.edgeCount,
        memoryNodes: memoryGraph.nodeCount,
        memoryEdges: memoryGraph.edgeCount,
      },
      documents,
      documentTree: buildDocumentTree(documents),
      entries,
      graph,
      memoryGraph,
      exports: {
        report: '/api/knowledge-base',
        documents: '/api/documents',
        graph: graph.source,
        memoryGraph: '/api/knowledge',
      },
      warnings,
    }
  }

  private listKnowledgeDocuments(): DashboardDocumentSummary[] {
    const docs = this.listDocuments()
    const specialPaths = [
      'src/skills/karpathy-guidelines/SKILL.md',
      'docs/CODE_INTELLIGENCE.md',
      'docs/MEMORY_FABRIC.md',
      'docs/MEMORY_BRAIN.md',
      'docs/THIRD_PARTY_SKILLS.md',
      'docs/EXTERNAL_REFERENCES.md',
      '.scale/code-intelligence.json',
      '.scale/graph/manifest.json',
      'graphify-out/GRAPH_REPORT.md',
      'graphify-out/graph.json',
    ]

    for (const path of specialPaths) {
      const fullPath = join(this.projectDir, path)
      if (!existsSync(fullPath) || !statSync(fullPath).isFile()) continue
      const stat = statSync(fullPath)
      docs.push({
        name: basename(path),
        path,
        type: extname(path).slice(1),
        size: stat.size,
        updatedAt: stat.mtimeMs,
      })
    }

    return dedupeDocuments(docs).filter(document => isKnowledgeDocument(document.path))
  }

  private listKnowledgeEntries(warnings: string[]): DashboardKnowledgeEntrySummary[] {
    const dbPath = join(this.scaleDir, 'knowledge.db')
    if (!existsSync(dbPath)) return []

    let db: Database.Database | null = null
    try {
      db = new Database(dbPath, { readonly: true, fileMustExist: true })
      const rows = db.prepare(`
        SELECT id, title, content, type, tags, score, createdAt, updatedAt, source
        FROM knowledge_entries
        ORDER BY updatedAt DESC
        LIMIT 200
      `).all() as KnowledgeEntryRow[]

      return rows.map(row => ({
        id: String(row.id),
        title: String(row.title || row.id),
        content: String(row.content || ''),
        type: String(row.type || 'unknown'),
        tags: parseStringList(row.tags),
        score: Number(row.score || 0),
        createdAt: Number(row.createdAt || 0),
        updatedAt: Number(row.updatedAt || 0),
        source: typeof row.source === 'string' ? row.source : undefined,
      }))
    } catch (error) {
      warnings.push(`knowledge.db read failed: ${error instanceof Error ? error.message : String(error)}`)
      return []
    } finally {
      db?.close()
    }
  }

  private getGraphifyKnowledgeGraph(): DashboardKnowledgeGraphReport {
    const graphPath = join(this.projectDir, 'graphify-out', 'graph.json')
    const reportPath = join(this.projectDir, 'graphify-out', 'GRAPH_REPORT.md')
    const manifestPath = join(this.scaleDir, 'graph', 'manifest.json')
    const source = existsSync(graphPath) ? 'graphify-out/graph.json' : existsSync(manifestPath) ? '.scale/graph/manifest.json' : 'graphify-out/graph.json'

    if (!existsSync(graphPath) && !existsSync(manifestPath)) {
      return {
        status: 'missing',
        source,
        reportPath: existsSync(reportPath) ? 'graphify-out/GRAPH_REPORT.md' : undefined,
        nodeCount: 0,
        edgeCount: 0,
        nodes: [],
        edges: [],
        emptyReason: 'Graphify graph was not found.',
      }
    }

    try {
      const raw = JSON.parse(readFileSync(existsSync(graphPath) ? graphPath : manifestPath, 'utf-8')) as unknown
      const rawNodes = extractGraphNodes(raw)
      const rawEdges = extractGraphEdges(raw)
      const nodes = rawNodes.slice(0, 160).map((node, index) => normalizeGraphNode(node, index, 'graphify'))
      const nodeIds = new Set(nodes.map(node => node.id))
      const edges = rawEdges
        .map(edge => normalizeGraphEdge(edge))
        .filter(edge => edge && nodeIds.has(edge.source) && nodeIds.has(edge.target))
        .slice(0, 260) as DashboardKnowledgeGraphEdge[]

      return {
        status: rawNodes.length > 0 ? 'ready' : 'partial',
        source,
        reportPath: existsSync(reportPath) ? 'graphify-out/GRAPH_REPORT.md' : undefined,
        nodeCount: rawNodes.length,
        edgeCount: rawEdges.length,
        nodes,
        edges,
        emptyReason: rawNodes.length > 0 ? undefined : 'Graphify graph exists but has no readable nodes.',
      }
    } catch (error) {
      return {
        status: 'error',
        source,
        reportPath: existsSync(reportPath) ? 'graphify-out/GRAPH_REPORT.md' : undefined,
        nodeCount: 0,
        edgeCount: 0,
        nodes: [],
        edges: [],
        emptyReason: `Graphify graph read failed: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  }

  private getGbrainMemoryGraph(warnings: string[]): DashboardKnowledgeGraphReport {
    const dbPath = join(this.scaleDir, 'memory', 'brain.sqlite')
    if (!existsSync(dbPath)) {
      return {
        status: 'missing',
        source: '.scale/memory/brain.sqlite',
        nodeCount: 0,
        edgeCount: 0,
        nodes: [],
        edges: [],
        emptyReason: 'No local gbrain database exists.',
      }
    }

    let brain: MemoryBrain | null = null
    try {
      brain = new MemoryBrain({ projectDir: this.projectDir, scaleDir: this.scaleDir })
      const memories = brain.list()
      const nodes: DashboardKnowledgeGraphNode[] = []
      const edges: DashboardKnowledgeGraphEdge[] = []

      for (const memory of memories.slice(0, 120)) {
        const memoryId = `memory:${memory.id}`
        nodes.push({
          id: memoryId,
          label: memory.title || memory.id,
          kind: memory.type || 'memory',
          group: memory.layer || memory.status || 'memory',
          source: 'gbrain',
        })

        const layer = memory.layer || 'unknown-layer'
        const layerId = `layer:${layer}`
        if (!nodes.some(node => node.id === layerId)) {
          nodes.push({
            id: layerId,
            label: layer,
            kind: 'layer',
            group: 'memory-layer',
            source: 'gbrain',
          })
        }
        edges.push({ source: memoryId, target: layerId, label: 'layer' })

        for (const evidencePath of (memory.evidencePaths || []).slice(0, 4)) {
          const evidenceId = `evidence:${evidencePath}`
          if (!nodes.some(node => node.id === evidenceId)) {
            nodes.push({
              id: evidenceId,
              label: basename(evidencePath),
              kind: 'evidence',
              group: 'evidence',
              source: 'gbrain',
              path: evidencePath,
            })
          }
          edges.push({ source: memoryId, target: evidenceId, label: 'evidence' })
        }
      }

      return {
        status: memories.length > 0 ? 'ready' : 'partial',
        source: '.scale/memory/brain.sqlite',
        nodeCount: nodes.length,
        edgeCount: edges.length,
        nodes,
        edges: edges.slice(0, 240),
        emptyReason: memories.length > 0 ? undefined : 'The gbrain database exists but has no memory nodes.',
      }
    } catch (error) {
      warnings.push(`gbrain graph failed: ${error instanceof Error ? error.message : String(error)}`)
      return {
        status: 'error',
        source: '.scale/memory/brain.sqlite',
        nodeCount: 0,
        edgeCount: 0,
        nodes: [],
        edges: [],
        emptyReason: `gbrain graph failed: ${error instanceof Error ? error.message : String(error)}`,
      }
    } finally {
      brain?.close()
    }
  }

  // ── Lifecycle ────────────────────────────────────────────────────────

  private getPromptStudioReport(): DashboardPromptStudioReport {
    const warnings: string[] = []
    let phasePrompts: DashboardPromptTemplateSummary[] = []
    let packs: DashboardPromptPackSummary[] = []

    try {
      const registry = new PhasePromptRegistry(this.projectDir)
      phasePrompts = registry.listPrompts().map(prompt => ({
        ...prompt,
        source: classifyPromptSource(prompt.id),
        command: prompt.id.includes(':') ? undefined : `scale vibe --phase ${prompt.phase}`,
      }))
      packs = registry.listPacks().map(pack => ({
        id: pack.id,
        name: pack.name,
        description: pack.description,
        phases: pack.phases,
        templateIds: pack.templates.map(template => template.id),
        command: `scale vibe --pack ${pack.id}`,
        source: 'phase' as const,
      }))
    } catch (error) {
      warnings.push(`phase prompt registry failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    const vibeTemplates = listVisualVibeTemplates().map(template => ({
      ...template,
      command: `scale vibe --template ${template.id}`,
    }))
    const existingPackIds = new Set(packs.map(pack => pack.id))
    for (const pack of listVisualVibePacks()) {
      if (existingPackIds.has(pack.id)) continue
      packs.push({
        id: pack.id,
        name: pack.name,
        description: pack.description,
        phases: [],
        templateIds: pack.templateIds,
        command: `scale vibe --pack ${pack.id}`,
        source: 'vibe',
      })
    }

    return {
      project: this.currentProject,
      generatedAt: Date.now(),
      summary: {
        vibeTemplates: vibeTemplates.length,
        phasePrompts: phasePrompts.length,
        packs: packs.length,
        customPrompts: phasePrompts.filter(prompt => prompt.source !== 'builtin').length,
      },
      commands: {
        vibeIndex: 'scale vibe-index',
        vibeTemplate: 'scale vibe --template <template-id> --app "<project>"',
        vibePack: 'scale vibe --pack <pack-id> --app "<project>"',
        promptOptimize: 'scale prompt optimize --input "<raw prompt>" --json',
      },
      vibeTemplates,
      phasePrompts,
      packs,
      warnings,
    }
  }

  async start(): Promise<void> {
    let createAdaptorServer: ((typeof import('@hono/node-server'))['createAdaptorServer']) | undefined
    try {
      ({ createAdaptorServer } = await import('@hono/node-server'))
    } catch {
      // Fallback: Bun runtime
      // @ts-expect-error Bun runtime API
      if (typeof Bun !== 'undefined') {
        // @ts-expect-error Bun runtime API
        const bunServer = Bun.serve({ port: this.port, fetch: this.app.fetch }) as { port?: number }
        if (typeof bunServer?.port === 'number' && bunServer.port > 0) this.port = bunServer.port
        logger.info({ port: this.port }, 'Dashboard 2.0 started (Bun)')
        return
      }
      throw new Error('No compatible runtime found. Install @hono/node-server for Node.js.')
    }

    const server = createAdaptorServer({
      fetch: this.app.fetch,
      hostname: this.host,
    })

    await new Promise<void>((resolveListen, rejectListen) => {
      const onError = (err: Error) => {
        server.off('listening', onListening)
        rejectListen(err)
      }
      const onListening = () => {
        server.off('error', onError)
        const addr = server.address()
        if (addr && typeof addr === 'object' && typeof addr.port === 'number' && addr.port > 0) {
          this.port = addr.port
        }
        resolveListen()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(this.port, this.host)
    })

    this.server = server
    logger.info({ port: this.port, host: this.host }, 'Dashboard 2.0 started')
  }

  stop(): void {
    for (const cleanup of Array.from(this.activeStreamCleanups)) {
      try { cleanup() } catch { /* ignore stream cleanup error */ }
    }
    this.activeStreamCleanups.clear()
    try { this.feishuBridge?.stop() } catch { /* ignore bridge stop error */ }
    this.agentControlPlane?.dispose()
    this.agentControlPlane = null
    const server = this.server as { close: () => void; closeAllConnections?: () => void } | null
    server?.closeAllConnections?.()
    server?.close()
    this.server = null
    logger.info('Dashboard 2.0 stopped')
  }

  /** Get the bound listening port (resolves actual port when started with port: 0) */
  getPort(): number {
    return this.port
  }

  /** Get the underlying Hono app (for testing or embedding) */
  getApp(): Hono {
    return this.app
  }
}

