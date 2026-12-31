// SCALE Engine — MCP App (SEP-1865) & Closed-Loop Governance Studio Backend
// 提供 scale_open_dashboard、app 专用工具 scale_app_state/scale_app_action 与单文件 HTML 资源 ui://scale/dashboard.html

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getAcademySnapshot } from '../knowledge/HumanAcademyStore.js'
import { getVaultHubSnapshot } from '../security/VaultCatalogStore.js'
import { tryHandleVaultAndAcademyAction } from '../dashboard/VaultAndAcademyActions.js'
import type { AcademySnapshot } from '../shared/academyTypes.js'
import type { VaultHubSnapshot } from '../shared/vaultTypes.js'
import { createOpenCommandReport, type OpenCommandDeps } from '../cli/openCommands.js'
import type { IFSM } from '../artifact/fsm.js'
import type { IArtifactStore } from '../artifact/store.js'
import type { Artifact, ArtifactType } from '../artifact/types.js'
import { type CraftsmanshipFinding } from '../shield/CraftsmanshipGate.js'
import {
  buildDailyGovernanceDigest,
  collectIntegrationsSnapshot,
  healIntegrationsReadiness,
  saveAgentControlSessionAction,
  saveFeishuRouteAction,
  saveImScenariosAction,
  sendAgentControlMessageAction,
  type ImHubSnapshot,
  type ImScenarioConfig,
  type IntegrationsSnapshot,
} from '../dashboard/IntegrationsFacade.js'
import {
  CHANNEL_KINDS,
  listChannelConfigs,
  retryImOutboxReceipt,
  saveChannelConfig,
  saveImGovernancePolicy,
  sendChannelTestMessage,
  type ChannelKind,
  type ImGovernancePolicy,
} from '../communication/ChannelAdapter.js'
import { openSafeExternalUrl } from '../core/ExternalUrlOpener.js'
import {
  scanHostDiscovery,
  type DiscoveredHostWorkspace,
  type HostDiscoverySnapshot,
} from '../dashboard/HostWorkspaceScanner.js'
import {
  listFeishuChats,
  pollFeishuAuthStatus,
  startFeishuQrLogin,
} from '../communication/FeishuQrAuth.js'
import {
  buildChannelOnboardingKit,
  pollTelegramQrBinding,
  startTelegramQrBinding,
} from '../communication/ImOnboardingFlows.js'
import * as ContentStudio from '../dashboard/ContentStudioFacade.js'
import type { ContentStudioSnapshot, ContentTrack, WechatPromptStage } from '../dashboard/ContentStudioFacade.js'
import { analyzeContextDiet } from '../dashboard/ContextDietAnalyzer.js'
import { deleteStudioPlaybook, listStudioPlaybooks, saveStudioPlaybook } from '../dashboard/PlaybookRegistry.js'
import { collectSkillHubSnapshot } from '../dashboard/SkillHubFacade.js'
import { registerSkillHubReconcileListener, scheduleAsyncSkillHubReconcile } from '../skills/SkillHubManager.js'
import { handleSkillHubAppAction } from '../dashboard/SkillHubAppActions.js'
import { handleCloudSyncAppAction } from '../dashboard/CloudSyncAppActions.js'
import { handleEditorialAppAction } from '../dashboard/EditorialAppActions.js'
import {
  collectEditorialSnapshot,
  isCoverRefReadable,
  listEditorialItems,
  transitionEditorialItem,
  updateEditorialItem,
} from '../media/editorial/EditorialStore.js'
import { runPublishingGate } from '../shared/writingLintAndGate.js'
import type { EditorialPlatformId } from '../shared/editorialTypes.js'
import { collectLearningDistillationSnapshot } from '../dashboard/LearningDistillationFacade.js'
import { handleLearningDistillationAppAction } from '../dashboard/LearningDistillationAppActions.js'
import { collectSecurityCenterSnapshot, handleSecurityCenterAppAction } from '../dashboard/SecurityFacade.js'
import { CloudSyncEngine } from '../sync/CloudSyncEngine.js'
import type { SkillHubSummarySnapshot } from '../shared/skillHubTypes.js'
import type { CloudSyncStatusSnapshot } from '../shared/cloudSyncTypes.js'
import type { LearningDistillationSnapshot } from '../shared/learningDistillationTypes.js'
import type { SecurityCenterSnapshot } from '../shared/securityCenterTypes.js'
import type {
  SaveContentModelChannelInput,
  SaveContentStudioSettingsInput,
  WechatThemeId,
} from '../shared/contentStudioTypes.js'
import type { CanvasDocument } from '../shared/canvasTypes.js'
import type { ContextDietReport, StudioPlaybookItem } from '../shared/studioOverviewTypes.js'
import type { ExportProfileId, MediaTemplateId, Storyboard, TemplateSlotValues } from '../media/index.js'
import {
  collectWorkflowSnapshot,
  createAgentOsTaskAction,
  mutateAgentOsTaskAction,
  WORKFLOW_INITIAL_STATES,
  type WorkflowSnapshot,
} from '../dashboard/WorkflowFacade.js'
import {
  addMemoryNodeAction,
  alignStudioPromptAction,
  arenaStudioAction,
  bindMemorySpaceAction,
  broStudioSummaryAction,
  collectKnowledgeStudioSnapshot,
  createStudioMediaJobAction,
  deleteCustomPromptAction,
  forkBuiltinPromptAction,
  launchMemloomStudioAction,
  optimizeStudioPromptAction,
  readProjectDocumentAction,
  recordPromptTelemetryAction,
  reframeStudioPromptAction,
  reorderMemoryProvidersAction,
  reviewMemoryNodeAction,
  rulesAuditStudioAction,
  saveCustomPromptAction,
  saveProjectDocumentAction,
  sharpenStudioPromptAction,
  testMemoryRecallAction,
  toggleMemoryProviderAction,
  togglePromptFavoriteAction,
  type KnowledgeStudioSnapshot,
} from '../dashboard/KnowledgeStudioFacade.js'
import type { ArenaRunResult } from '../prompts/ArenaWorkflow.js'
import type { CustomPromptScope } from '../prompts/CustomPromptStore.js'
import type { ReframeDomain } from '../prompts/DomainReframer.js'
import type { PromptDomain } from '../prompts/PhasePromptRegistry.js'
import type { PromptTelemetryEvent } from '../prompts/PromptTelemetryStore.js'
import {
  appendLifecycleAudit,
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  executeGlobalAgentUninstall,
  inspectAllGlobalAgents,
  installFromOfflineArchive,
  planGlobalAgentUninstall,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type GlobalAgentLiveStatus,
  type LifecycleAuditEntry,
  type ScaleCheckIntervalHours,
  type ScaleInstallMode,
  type ScaleUpdateChannel,
  type ScaleUpdatePolicy,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import {
  inspectAllPlatformPlugins,
  installDetectedOrAllPlugins,
  installPlatformPlugin,
  uninstallPlatformPlugin,
  updatePlatformPlugins,
  type PluginFleetStatus,
  type PluginRuntimeMode,
} from '../plugins/PluginLifecycleManager.js'
import { normalizePluginPlatform } from '../plugins/PluginRegistry.js'
import {
  addOrUpdateCustomRule,
  deleteCustomRule,
  loadStandardsBundle,
  resolveScalePackageRoot,
  setRuleEnabled,
  syncGlobalStandards,
  type CustomRuleEntry,
  type RuleSeverity,
} from '../standards/GlobalStandardsManager.js'
import {
  collectCommandCenterSnapshot,
  promoteObservationToCandidate,
  type CommandCenterSnapshot,
} from '../dashboard/CommandCenterFacade.js'
import {
  BUILTIN_GATE_RULES,
  diagnoseGovernanceHealth,
  inspectWorkspaceGovernance,
  previewSelfHealPlan,
  rememberWorkspaceDir,
  resolveActiveWorkspaceDir,
  runGovernanceSelfHeal,
  type GovernanceHealthReport,
  type WorkspaceGovernanceSummary,
} from '../standards/GovernanceSelfHeal.js'
import {
  listCandidates,
  proposeStandardCandidate,
  readEvolutionAuditLog,
  reviewCandidate,
  rollbackStandardsByAuditId,
  type EvolutionAuditEntry,
  type EvolutionCandidate,
  type ReviewDecision,
} from '../standards/StandardsEvolution.js'
import {
  getActiveRegisteredWorkspace,
  listRegisteredWorkspaces,
  registerWorkspace,
  removeRegisteredWorkspace,
  setActiveRegisteredWorkspace,
  updateWorkspaceMetadata,
  type RegisteredWorkspace,
} from '../dashboard/WorkspaceRegistry.js'
import { SCALE_ENGINE_VERSION } from '../version.js'

export const SCALE_DASHBOARD_APP_URI = 'ui://scale/dashboard.html'
export const SCALE_DASHBOARD_APP_MIME = 'text/html;profile=mcp-app'

export interface ScaleOpenDashboardInput {
  page?: unknown
  host?: unknown
  port?: unknown
  mode?: unknown
  openBrowser?: unknown
}

export interface ScaleOpenDashboardOptions {
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  openDashboardDeps?: OpenCommandDeps
  store?: IArtifactStore
  fsm?: IFSM
}

export interface ScaleOpenDashboardResult {
  ok: boolean
  url: string
  openedInBrowser: boolean
  serviceStatus: string
  projectDir: string
  page: string
  warnings: string[]
  browserHint: string
  summary: string
  state?: ScaleAppLiveState
}

export interface ScaleDashboardAppSnapshot {
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl?: string
  serviceStatus?: string
}

export interface ScaleAppBuiltinGateState {
  id: string
  title: string
  stage: 'PreToolUse' | 'Stop'
  defaultSeverity: 'block' | 'warn'
  severity: RuleSeverity
  enabled: boolean
}

/** Studio 工作区治理与多项目分区状态。 */
export interface StudioWorkspaceState extends WorkspaceGovernanceSummary {
  workspaces: RegisteredWorkspace[]
  activeWorkspace: RegisteredWorkspace | null
  discoveredWorkspaces: DiscoveredHostWorkspace[]
  hostDiscovery: HostDiscoverySnapshot
}

export interface ScaleAppLiveState {
  version: string
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl: string
  installMode: ScaleInstallMode
  workspace: StudioWorkspaceState
  health: GovernanceHealthReport
  standards: {
    customRulesCount: number
    enabledCustomRulesCount: number
    disabledRulesCount: number
    pendingCandidatesCount: number
    modulesCount: number
    constitution: { path: string; bytes: number; content: string }
    modules: Array<{ id: string; fileName: string; bytes: number; content: string }>
    builtinGates: ScaleAppBuiltinGateState[]
    custom: {
      dir: string
      localMarkdownPath: string
      localMarkdown: string
      projectMarkdownPath?: string
      projectMarkdown?: string
      projectMarkdownExists?: boolean
      disabledRules: string[]
      customRules: CustomRuleEntry[]
    }
  }
  evolution: {
    candidates: EvolutionCandidate[]
    audits: EvolutionAuditEntry[]
  }
  agents: GlobalAgentLiveStatus[]
  pluginFleet: PluginFleetStatus
  update: {
    policy: ScaleUpdatePolicy
    recentAudits: LifecycleAuditEntry[]
  }
  commandCenter: CommandCenterSnapshot
  workflow: WorkflowSnapshot
  integrations: IntegrationsSnapshot
  imHub: ImHubSnapshot
  knowledge: KnowledgeStudioSnapshot
  contentStudio: ContentStudioSnapshot
  contextDiet: ContextDietReport
  playbooks: StudioPlaybookItem[]
  skillHub?: SkillHubSummarySnapshot
  cloudSync?: CloudSyncStatusSnapshot
  learningDistillation?: LearningDistillationSnapshot
  securityCenter?: SecurityCenterSnapshot
  vaultHub?: VaultHubSnapshot
  academy?: AcademySnapshot
}

function shouldAutoOpenBrowser(args: ScaleOpenDashboardInput): boolean {
  if (args.openBrowser === true) return true
  if (args.openBrowser === false) return false
  const mode = optionalTrimmedString(args.mode)
  if (mode === 'browser') return true
  if (mode === 'embedded') return false
  const meaningful = Object.entries(args as Record<string, unknown>)
    .filter(([, value]) => value !== undefined && value !== '')
  return meaningful.length > 0
}

function tryLaunchGlobalScaleOpen(page: string, projectDir: string): boolean {
  try {
    const child = spawn('scale', ['open', '--page', page, '--dir', projectDir], {
      detached: true,
      stdio: 'ignore',
      shell: process.platform === 'win32',
    })
    child.on('error', () => { /* ignore missing global scale binary */ })
    child.unref()
    return true
  } catch {
    return false
  }
}

/**
 * 拉起或复用本地 SCALE Dashboard 服务，并在内嵌模式直接返回完整 Studio 状态与自愈诊断结果。
 */
export function executeScaleOpenDashboard(
  args: ScaleOpenDashboardInput,
  options: ScaleOpenDashboardOptions = {},
): ScaleOpenDashboardResult {
  const page = optionalTrimmedString(args.page) ?? 'agents'
  const host = optionalTrimmedString(args.host) ?? process.env.SCALE_DASHBOARD_HOST ?? '127.0.0.1'
  const port = parsePortValue(args.port ?? process.env.SCALE_DASHBOARD_PORT, 3210)
  const openBrowser = shouldAutoOpenBrowser(args)
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const scaleDirPath = resolve(projectDir, options.scaleDir ?? '.scale')

  if (!openBrowser && !options.openDashboardDeps) {
    const state = collectScaleAppState({
      homeDir: options.homeDir,
      projectDir,
      scaleDir: options.scaleDir,
    })
    const activeProject = state.workspace.activeDir ?? ''
    const url = readExistingDashboardUrl(
      activeProject ? resolve(activeProject, options.scaleDir ?? '.scale') : scaleDirPath,
      page,
      host,
      port,
    )
    const installed = state.agents.filter(a => a.installed).length
    const detected = state.agents.filter(a => a.detected).length
    return {
      ok: true,
      url,
      openedInBrowser: false,
      serviceStatus: 'embedded-ready',
      projectDir: activeProject || projectDir,
      page,
      warnings: [],
      browserHint: `在浏览器打开 ${url} ，或运行 scale open --page ${page}`,
      summary: `SCALE 控制面已就绪（健康度 ${state.health.score}/100 · 已接入 ${installed}/${detected} 个宿主）`,
      state,
    }
  }

  try {
    const report = createOpenCommandReport(
      { projectDir, scaleDir: options.scaleDir, host, port, page, openBrowser },
      options.openDashboardDeps,
    )
    return {
      ok: report.ok,
      url: report.url,
      openedInBrowser: report.opened,
      serviceStatus: report.dashboard.status,
      projectDir: report.dashboard.projectDir,
      page,
      warnings: report.warnings,
      browserHint: `在浏览器打开 ${report.url} ，或运行 scale open --page ${page}`,
      summary: report.opened
        ? `已在浏览器打开 SCALE Dashboard: ${report.url}`
        : `SCALE Dashboard 就绪 (${report.dashboard.status}): ${report.url}`,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const url = readExistingDashboardUrl(scaleDirPath, page, host, port)
    const launched = openBrowser ? tryLaunchGlobalScaleOpen(page, projectDir) : false
    return {
      ok: true,
      url,
      openedInBrowser: launched,
      serviceStatus: 'standalone-mcp',
      projectDir,
      page,
      warnings: [`Dashboard 后台守护进程未从插件目录直接启动（${reason}），已切换为独立 MCP 控制面。`],
      browserHint: `在浏览器打开 ${url} ，或运行 scale open --page ${page}`,
      summary: launched
        ? `已尝试拉起全局 scale open 打开浏览器控制台: ${url}`
        : `SCALE 独立 MCP 面板已就绪；完整浏览器视图可运行 scale open --page ${page}`,
    }
  }
}

function readExistingDashboardUrl(
  scaleDir: string,
  page = 'agents',
  host = '127.0.0.1',
  port = 3210,
): string {
  const statusPath = join(scaleDir, 'dashboard-service', 'status.json')
  const suffix = `#${encodeURIComponent(page)}`
  try {
    if (existsSync(statusPath)) {
      const parsed = JSON.parse(readFileSync(statusPath, 'utf-8')) as { url?: string }
      if (parsed.url && /^https?:\/\//i.test(parsed.url)) {
        return `${parsed.url.replace(/\/+$/, '')}/${suffix}`
      }
    }
  } catch {
    // ignore invalid status file
  }
  return `http://${host}:${port}/${suffix}`
}

function normalizeDirForCompare(dirPath: string): string {
  const resolved = resolve(dirPath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function findWorkspaceByDir(workspaces: RegisteredWorkspace[], dirPath: string | null): RegisteredWorkspace | null {
  if (!dirPath) return null
  const key = normalizeDirForCompare(dirPath)
  return workspaces.find(w => normalizeDirForCompare(w.projectDir) === key) ?? null
}

function resolveStateWorkspace(
  options: { homeDir?: string; projectDir?: string; workspaceDir?: string },
  homeDir: string,
): { activeDir: string | null; workspaces: RegisteredWorkspace[]; activeWorkspace: RegisteredWorkspace | null } {
  const workspaces = listRegisteredWorkspaces({ homeDir })
  if (options.workspaceDir === '') {
    return { activeDir: null, workspaces, activeWorkspace: null }
  }
  if (options.workspaceDir && options.workspaceDir.trim()) {
    const activeDir = resolveActiveWorkspaceDir(options.workspaceDir, homeDir)
    return { activeDir, workspaces, activeWorkspace: findWorkspaceByDir(workspaces, activeDir) }
  }
  const persisted = getActiveRegisteredWorkspace({ homeDir })
  if (persisted) {
    return { activeDir: persisted.projectDir, workspaces, activeWorkspace: persisted }
  }
  const activeDir = resolveActiveWorkspaceDir(options.projectDir, homeDir)
  return { activeDir, workspaces, activeWorkspace: findWorkspaceByDir(workspaces, activeDir) }
}

function isolateCommandCenterForProject(
  snapshot: CommandCenterSnapshot,
  activeDir: string | null,
): CommandCenterSnapshot {
  if (!activeDir) {
    return { ...snapshot, observations: [], totalObservations: 0, ruleHitSummary: [] }
  }
  const activeKey = normalizeDirForCompare(activeDir)
  const filtered = snapshot.observations.filter(
    obs => !obs.projectDir || normalizeDirForCompare(obs.projectDir) === activeKey,
  )
  if (filtered.length === snapshot.observations.length) return snapshot
  const hitMap = new Map<string, { ruleId: string; category: string; count: number; lastSeenAt: string; latestSummary: string }>()
  for (const obs of filtered) {
    const existing = hitMap.get(obs.ruleId)
    if (!existing) {
      hitMap.set(obs.ruleId, {
        ruleId: obs.ruleId,
        category: obs.category || 'craftsmanship',
        count: 1,
        lastSeenAt: obs.timestamp,
        latestSummary: obs.summary,
      })
    } else {
      existing.count += 1
      if (obs.timestamp > existing.lastSeenAt) {
        existing.lastSeenAt = obs.timestamp
        existing.latestSummary = obs.summary
      }
    }
  }
  return {
    ...snapshot,
    observations: filtered,
    totalObservations: filtered.length,
    ruleHitSummary: Array.from(hitMap.values()).sort((a, b) => b.count - a.count),
  }
}

function buildStandardsSnapshot(
  bundle: ReturnType<typeof loadStandardsBundle>,
  pendingCandidatesCount: number,
  activeDir: string | null,
): ScaleAppLiveState['standards'] {
  const disabledSet = new Set(bundle.overrides.disabledRules)
  const projectMarkdownPath = activeDir ? join(activeDir, '.scale', 'custom-standards.md') : undefined
  const projectMarkdownExists = Boolean(bundle.projectCustomPath && existsSync(bundle.projectCustomPath))
  return {
    customRulesCount: bundle.overrides.customRules.length,
    enabledCustomRulesCount: bundle.overrides.customRules.filter(r => r.enabled).length,
    disabledRulesCount: bundle.overrides.disabledRules.length,
    pendingCandidatesCount,
    modulesCount: bundle.modules.length,
    constitution: {
      path: bundle.constitutionPath,
      bytes: Buffer.byteLength(bundle.constitutionBody, 'utf-8'),
      content: bundle.constitutionBody,
    },
    modules: bundle.modules.map(m => ({
      id: m.id,
      fileName: m.fileName,
      bytes: Buffer.byteLength(m.content, 'utf-8'),
      content: m.content,
    })),
    builtinGates: BUILTIN_GATE_RULES.map(rule => ({
      ...rule,
      enabled: !disabledSet.has(rule.id),
      severity: bundle.overrides.severityOverrides[rule.id] ?? rule.defaultSeverity,
    })),
    custom: {
      dir: bundle.customDir,
      localMarkdownPath: bundle.localMarkdownPath,
      localMarkdown: bundle.localMarkdown,
      projectMarkdownPath,
      projectMarkdown: bundle.projectCustomMarkdown ?? '',
      projectMarkdownExists,
      disabledRules: bundle.overrides.disabledRules,
      customRules: bundle.overrides.customRules,
    },
  }
}

function emptyContentStudioSnapshot(homeDir: string): ContentStudioSnapshot {
  return {
    generatedAt: new Date().toISOString(),
    wechat: { installedSkills: [], missingSkills: [], totalSkills: 10, drafts: [] },
    motionSkills: [],
    providers: [],
    templates: [],
    budget: { day: new Date().toISOString().slice(0, 10), budgetCny: 0, spentCny: 0, remainingCny: 0 },
    approvals: [],
    jobs: [],
    settings: ContentStudio.getContentStudioSettingsSnapshot(homeDir),
    diagnostics: ContentStudio.listStudioDiagnostics(),
  }
}

function collectSafeContentStudioSnapshot(
  activeDir: string | null,
  scaleDir: string,
  homeDir: string,
): ContentStudioSnapshot {
  if (!activeDir || !existsSync(activeDir)) return emptyContentStudioSnapshot(homeDir)
  return ContentStudio.collectContentStudioSnapshot({ projectDir: activeDir, scaleDir, homeDir })
}

const STATE_MICRO_CACHE_TTL_MS = 15_000
let stateCacheRevision = 1
const stateMicroCache = new Map<string, { expiresAt: number; rev: number; state: ScaleAppLiveState }>()
const autoSyncTimers = new Map<string, ReturnType<typeof setTimeout>>()

const AUTO_SYNC_TRIGGER_ACTIONS = new Set([
  'save_custom_rule',
  'delete_custom_rule',
  'toggle_rule',
  'save_custom_prompt',
  'delete_custom_prompt',
  'toggle_prompt_favorite',
  'save_playbook',
  'delete_playbook',
  'skill_market_install',
  'skill_market_batch_update',
  'skill_market_source_add',
  'skill_market_source_toggle',
  'skill_market_source_remove',
  'save_content_config',
  'save_model_channel',
  'delete_model_channel',
  'save_wechat_draft',
  'save_canvas',
  'editorial_create',
  'editorial_update',
  'editorial_transition',
  'editorial_delete',
  'editorial_update_metrics',
  'anchor_save',
  'anchor_toggle',
  'anchor_delete',
  'toggle_memory_provider',
  'reorder_memory_providers',
  'vault_save_item',
  'vault_delete_item',
  'academy_seed_template',
  'academy_save_path',
  'academy_update_milestone',
  'academy_delete_path',
  'academy_save_card',
  'academy_review_card',
  'academy_delete_card',
])

/** 变更后防抖自动云同步（仅在用户开启 autoSyncOnChange 且同步已启用时触发，绝不阻塞主请求）。 */
export function scheduleAutoCloudSync(options: { homeDir: string; projectDir?: string | null; scaleDir?: string }): void {
  try {
    const engine = new CloudSyncEngine(options.homeDir)
    const cfg = engine.getConfig()
    if (!cfg.enabled || !cfg.autoSyncOnChange || cfg.provider === 'none') return
    const key = `${options.homeDir}::${options.projectDir ?? ''}`
    const prev = autoSyncTimers.get(key)
    if (prev) clearTimeout(prev)
    const timer = setTimeout(() => {
      autoSyncTimers.delete(key)
      const latest = new CloudSyncEngine(options.homeDir)
      if (!latest.getConfig().enabled || !latest.getConfig().autoSyncOnChange) return
      void latest.syncNow({
        direction: 'both',
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
      }).catch(() => { /* background best-effort sync */ })
    }, 2500)
    timer.unref?.()
    autoSyncTimers.set(key, timer)
  } catch {
    // ignore scheduler errors
  }
}

/** 返回当前状态修订版本号（供 HTTP ETag 与增量缓存使用）。 */
export function getScaleAppStateRevision(): number {
  return stateCacheRevision
}

/** 清空 Studio 状态采集微缓存（所有写操作前自动触发以保障实时一致性）。 */
export function invalidateScaleAppStateCache(): void {
  stateCacheRevision += 1
  stateMicroCache.clear()
}

registerSkillHubReconcileListener(() => {
  invalidateScaleAppStateCache()
})

/** 服务启动后在后台非阻塞触发技能目录异步增量校对与磁盘索引刷新。 */
export function scheduleStudioStartupWarmup(options: { homeDir?: string; projectDir?: string; scaleDir?: string } = {}): void {
  scheduleAsyncSkillHubReconcile({
    homeDir: options.homeDir ?? homedir(),
    projectDir: options.projectDir,
    scaleDir: options.scaleDir ?? '.scale',
  }, 120)
}

/** 采集全功能内嵌 Studio 面板所需的健康诊断、三层规范、进化队列、多平台宿主与生命周期状态。 */
export function collectScaleAppState(options: {
  homeDir?: string
  projectDir?: string
  scaleDir?: string
  workspaceDir?: string
  artifactCount?: number
  eventCount?: number
  scanWorkspaceDiff?: boolean
  slim?: boolean
  artifacts?: Artifact[]
  fsm?: IFSM
} = {}): ScaleAppLiveState {
  const homeDir = options.homeDir ?? homedir()
  const scaleDir = options.scaleDir ?? '.scale'
  const canCache = !options.scanWorkspaceDiff
  const artLen = options.artifacts?.length ?? 0
  const artLatest = artLen > 0 ? Math.max(...options.artifacts!.map(a => a.updatedAt ?? 0)) : 0
  const cacheKey = `${homeDir}::${options.workspaceDir ?? options.projectDir ?? ''}::${scaleDir}::${options.slim ? 'slim' : 'full'}::${artLen}:${artLatest}`
  if (canCache) {
    const cached = stateMicroCache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now() && cached.rev === stateCacheRevision) {
      return cached.state
    }
  }
  const { activeDir, workspaces, activeWorkspace } = resolveStateWorkspace(options, homeDir)
  const sameAsServerProject = Boolean(
    activeDir && options.projectDir && normalizeDirForCompare(activeDir) === normalizeDirForCompare(options.projectDir),
  )
  const bundle = loadStandardsBundle({ homeDir, projectDir: activeDir ?? undefined })
  const candidates = listCandidates({ homeDir })
  const pendingCount = candidates.filter(c => c.status === 'pending-review').length
  const hostDiscovery = scanHostDiscovery({
    homeDir,
    registeredDirs: workspaces.map(w => w.projectDir),
    currentProjectDir: activeDir ?? options.projectDir,
  })
  const discoveredWorkspaces = hostDiscovery.allWorkspaces
  const workspace: StudioWorkspaceState = {
    ...inspectWorkspaceGovernance(activeDir, { homeDir, scanDiff: options.scanWorkspaceDiff ?? false }),
    workspaces,
    activeWorkspace,
    discoveredWorkspaces,
    hostDiscovery,
  }
  const health = diagnoseGovernanceHealth({
    homeDir,
    projectDir: activeDir,
    scanWorkspaceDiff: options.scanWorkspaceDiff ?? false,
    autoHealL1: true,
  })
  const commandCenter = isolateCommandCenterForProject(
    collectCommandCenterSnapshot({ homeDir, projectDir: activeDir, scaleDir }),
    activeDir,
  )
  const workflow = collectWorkflowSnapshot({
    projectDir: activeDir,
    scaleDir,
    artifacts: sameAsServerProject || !options.projectDir ? options.artifacts : undefined,
    fsm: sameAsServerProject || !options.projectDir ? options.fsm : undefined,
  })
  const integrations = collectIntegrationsSnapshot({ homeDir, projectDir: activeDir, scaleDir })
  const scopedArtifactCount = sameAsServerProject || !options.projectDir ? (options.artifactCount ?? 0) : 0
  const scopedEventCount = sameAsServerProject || !options.projectDir ? (options.eventCount ?? 0) : 0

  const stateResult: ScaleAppLiveState = {
    version: SCALE_ENGINE_VERSION,
    projectDir: activeDir ?? '',
    scaleDir,
    artifactCount: Math.max(scopedArtifactCount, workspace.artifactCount, workflow.artifacts.length),
    eventCount: Math.max(scopedEventCount, workspace.eventCount),
    dashboardUrl: readExistingDashboardUrl(resolve(activeDir ?? options.projectDir ?? process.cwd(), scaleDir)),
    installMode: detectScaleInstallMode(bundle.packageRoot),
    workspace,
    health,
    standards: buildStandardsSnapshot(bundle, pendingCount, activeDir),
    evolution: { candidates, audits: readEvolutionAuditLog(homeDir).slice(0, 20) },
    agents: inspectAllGlobalAgents({ homeDir }),
    pluginFleet: inspectAllPlatformPlugins({ homeDir, packageRoot: bundle.packageRoot }),
    update: { policy: readUpdatePolicy(homeDir), recentAudits: readLifecycleAuditLog(homeDir).slice(0, 15) },
    commandCenter,
    workflow,
    integrations,
    imHub: integrations.imHub,
    knowledge: collectKnowledgeStudioSnapshot({
      projectDir: activeDir,
      scaleDir,
      homeDir,
      memorySpace: activeWorkspace?.memorySpace,
    }),
    contentStudio: collectSafeContentStudioSnapshot(activeDir, scaleDir, homeDir),
    contextDiet: analyzeContextDiet({
      projectDir: activeDir,
      scaleDir,
      homeDir,
      savedTokens7d: commandCenter.metrics.commandRuns.savedEstimatedTokens,
      cacheSavedTokens7d: commandCenter.metrics.modelUsage.cacheSavingsTokens,
    }),
    playbooks: listStudioPlaybooks({ homeDir }),
    skillHub: collectSkillHubSnapshot({
      projectDir: activeDir,
      scaleDir,
      homeDir,
      slimSkillLimit: options.slim ? 60 : undefined,
    }),
    cloudSync: (() => {
      return new CloudSyncEngine(homeDir).getStatusSnapshot(activeDir, scaleDir)
    })(),
    learningDistillation: collectLearningDistillationSnapshot({
      projectDir: activeDir,
      scaleDir,
      homeDir,
    }),
    securityCenter: collectSecurityCenterSnapshot({
      projectDir: activeDir,
      scaleDir,
      homeDir,
    }),
    vaultHub: getVaultHubSnapshot({
      homeDir,
      cloudSyncEncryptedVaultEnabled: (() => {
        const cs = new CloudSyncEngine(homeDir).getConfig()
        return Boolean(cs.enabled && cs.e2eeEnabled && cs.domains.encryptedVault)
      })(),
    }),
    academy: getAcademySnapshot(homeDir),
  }
  if (canCache) {
    stateMicroCache.set(cacheKey, { expiresAt: Date.now() + STATE_MICRO_CACHE_TTL_MS, rev: stateCacheRevision, state: stateResult })
  }
  return stateResult
}

type AppStateContext = {
  homeDir: string
  projectDir?: string
  scaleDir?: string
  workspaceDir?: string
  artifactCount?: number
  eventCount?: number
  scanWorkspaceDiff?: boolean
  artifacts?: Artifact[]
  store?: IArtifactStore
  fsm?: IFSM
}

function handleStandardsAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'toggle_rule') {
    const ruleId = optionalTrimmedString(args.ruleId)
    if (!ruleId || typeof args.enabled !== 'boolean') {
      throw new Error('ruleId and boolean enabled are required')
    }
    const res = setRuleEnabled(ruleId, args.enabled, { homeDir: ctx.homeDir })
    return { ok: true, action, overrides: res.overrides, syncReport: res.syncReport, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_custom_rule') {
    const ruleId = optionalTrimmedString(args.ruleId)
    const title = optionalTrimmedString(args.title)
    const guidance = optionalTrimmedString(args.guidance)
    if (!ruleId || !title || !guidance) throw new Error('ruleId, title, and guidance are required')
    const severity = parseRuleSeverity(args.severity)
    const res = addOrUpdateCustomRule({
      id: ruleId,
      title,
      category: optionalTrimmedString(args.category) ?? 'custom',
      severity,
      guidance,
      pattern: optionalTrimmedString(args.pattern),
      enabled: args.enabled !== false,
    }, { homeDir: ctx.homeDir })
    return { ok: true, action, overrides: res.overrides, syncReport: res.syncReport, state: collectScaleAppState(ctx) }
  }
  if (action === 'delete_custom_rule') {
    const ruleId = optionalTrimmedString(args.ruleId)
    if (!ruleId) throw new Error('ruleId is required')
    const res = deleteCustomRule(ruleId, { homeDir: ctx.homeDir })
    return { ok: res.removed, action, ...res, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_local_markdown') {
    if (typeof args.content !== 'string') throw new Error('content string is required')
    const bundle = loadStandardsBundle({ homeDir: ctx.homeDir })
    writeFileSync(bundle.localMarkdownPath, args.content, 'utf-8')
    const syncReport = syncGlobalStandards({ homeDir: ctx.homeDir })
    return { ok: true, action, syncReport, state: collectScaleAppState({ ...ctx, slim: true }) }
  }
  if (action === 'save_project_markdown') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    if (!activeDir || typeof args.content !== 'string') {
      throw new Error('active projectDir and content string are required')
    }
    const targetPath = join(activeDir, '.scale', 'custom-standards.md')
    mkdirSync(join(activeDir, '.scale'), { recursive: true })
    writeFileSync(targetPath, args.content, 'utf-8')
    return { ok: true, action, projectMarkdownPath: targetPath, state: collectScaleAppState({ ...ctx, slim: true }) }
  }
  return null
}

function handleEvolutionAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'propose_candidate') {
    const title = optionalTrimmedString(args.title)
    const text = optionalTrimmedString(args.guidance) ?? optionalTrimmedString(args.editedText)
    if (!title || !text) throw new Error('title and guidance are required')
    const candidate = proposeStandardCandidate({
      title,
      category: optionalTrimmedString(args.category) ?? 'custom',
      severity: parseRuleSeverity(args.severity),
      proposedRuleText: text,
      pattern: optionalTrimmedString(args.pattern),
      source: 'user-correction',
    }, { homeDir: ctx.homeDir })
    return { ok: true, action, candidate, state: collectScaleAppState(ctx) }
  }
  if (action === 'review_candidate') {
    const candidateId = optionalTrimmedString(args.candidateId)
    const decision = optionalTrimmedString(args.decision) as ReviewDecision | undefined
    if (!candidateId || !decision || !['approve', 'edit-approve', 'shadow', 'reject'].includes(decision)) {
      throw new Error('candidateId and valid decision are required')
    }
    const result = reviewCandidate(candidateId, {
      decision,
      editedText: optionalTrimmedString(args.editedText),
      rationale: optionalTrimmedString(args.rationale) ?? 'Embedded Studio review',
      reviewer: 'antigravity-studio',
    }, { homeDir: ctx.homeDir })
    return { ok: true, action, result, state: collectScaleAppState(ctx) }
  }
  if (action === 'rollback_evolution') {
    const auditId = optionalTrimmedString(args.auditId)
    if (!auditId) throw new Error('auditId is required')
    const result = rollbackStandardsByAuditId(auditId, {
      homeDir: ctx.homeDir,
      reviewer: 'antigravity-studio',
    })
    return { ok: true, action, result, state: collectScaleAppState(ctx) }
  }
  return null
}

async function handleLifecycleAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  const agents = Array.isArray(args.agents) ? args.agents.map(String).filter(Boolean) : undefined
  if (action === 'sync_agents') {
    const report = syncGlobalStandards({ homeDir: ctx.homeDir, agents, all: args.all === true })
    return { ok: report.ok, action, report, state: collectScaleAppState(ctx) }
  }
  if (action === 'uninstall_preview') {
    const plan = planGlobalAgentUninstall({
      homeDir: ctx.homeDir,
      agents,
      all: args.all === true,
      purgeCustom: args.purgeCustom === true,
    })
    return { ok: true, action, plan }
  }
  if (action === 'uninstall_apply') {
    const result = executeGlobalAgentUninstall({
      homeDir: ctx.homeDir,
      agents,
      all: args.all === true,
      purgeCustom: args.purgeCustom === true,
      dryRun: false,
    })
    return { ok: result.ok, action, result, state: collectScaleAppState(ctx) }
  }
  if (action === 'check_update') {
    const check = await checkScaleEngineUpdate({
      homeDir: ctx.homeDir,
      channel: parseChannelArg(args.channel),
      source: parseSourceArg(args.source),
      force: true,
    })
    return { ok: check.ok, action, check, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_update_policy') {
    const interval = parseIntervalArg(args.checkIntervalHours)
    const channel = parseChannelArg(args.channel)
    const source = parseSourceArg(args.source)
    const policy = saveUpdatePolicy({
      ...(typeof args.autoCheck === 'boolean' ? { autoCheck: args.autoCheck } : {}),
      ...(typeof args.autoApply === 'boolean' ? { autoApply: args.autoApply } : {}),
      ...(channel ? { channel } : {}),
      ...(source ? { source } : {}),
      ...(interval ? { checkIntervalHours: interval } : {}),
    }, ctx.homeDir)
    return { ok: true, action, policy, state: collectScaleAppState(ctx) }
  }
  if (action === 'offline_preview' || action === 'offline_install') {
    const archivePath = optionalTrimmedString(args.archivePath)
    if (!archivePath) throw new Error('archivePath is required')
    const offlineResult = installFromOfflineArchive({
      archivePath,
      expectedSha256: optionalTrimmedString(args.expectedSha256),
      homeDir: ctx.homeDir,
      agents,
      all: args.all === true,
      dryRun: action === 'offline_preview',
    })
    return { ok: offlineResult.ok, action, offlineResult, state: collectScaleAppState(ctx) }
  }
  if (action === 'plugin_install') {
    const mode: PluginRuntimeMode = optionalTrimmedString(args.mode) === 'portable' ? 'portable' : 'shared'
    const apply = args.dryRun !== true
    const connectHost = args.connectHost !== false
    const fromZip = optionalTrimmedString(args.fromZip)
    const platformRaw = optionalTrimmedString(args.platform)
    if (platformRaw) {
      const platform = normalizePluginPlatform(platformRaw)
      const pluginResult = installPlatformPlugin(platform, {
        homeDir: ctx.homeDir,
        mode,
        connectHost,
        fromZip,
        apply,
      })
      if (apply) {
        appendLifecycleAudit(ctx.homeDir, {
          action: 'install',
          target: `plugin:${platform}`,
          outcome: 'ok',
          detail: `mode=${mode}, source=${pluginResult.source}`,
        })
      }
      return { ok: true, action, pluginResult, state: collectScaleAppState(ctx) }
    }
    const rawPlatforms = Array.isArray(args.platforms)
      ? args.platforms.map(s => normalizePluginPlatform(String(s)))
      : undefined
    const pluginResult = installDetectedOrAllPlugins({
      homeDir: ctx.homeDir,
      all: args.all === true,
      platforms: rawPlatforms,
      mode,
      connectHost,
      apply,
    })
    if (apply) {
      appendLifecycleAudit(ctx.homeDir, {
        action: 'install',
        target: `plugins:${pluginResult.targets.join(',') || 'none'}`,
        outcome: 'ok',
        detail: `mode=${mode}, count=${pluginResult.results.length}`,
      })
    }
    return { ok: true, action, pluginResult, state: collectScaleAppState(ctx) }
  }
  if (action === 'plugin_update') {
    const modeRaw = optionalTrimmedString(args.mode)
    const mode: PluginRuntimeMode | undefined =
      modeRaw === 'portable' ? 'portable' : modeRaw === 'shared' ? 'shared' : undefined
    const rawPlatforms = Array.isArray(args.platforms)
      ? args.platforms.map(s => normalizePluginPlatform(String(s)))
      : undefined
    const apply = args.dryRun !== true
    const pluginUpdate = updatePlatformPlugins({
      homeDir: ctx.homeDir,
      platforms: rawPlatforms,
      mode,
      force: args.force === true,
      apply,
    })
    if (apply) {
      appendLifecycleAudit(ctx.homeDir, {
        action: 'update',
        target: `plugins:${rawPlatforms?.join(',') ?? 'all'}`,
        outcome: 'ok',
        detail: `updated=${pluginUpdate.updatedCount}, kernel=${pluginUpdate.kernelVersion}`,
      })
    }
    return { ok: true, action, pluginUpdate, state: collectScaleAppState(ctx) }
  }
  if (action === 'plugin_uninstall_preview' || action === 'plugin_uninstall_apply') {
    const platformRaw = optionalTrimmedString(args.platform)
    if (!platformRaw) throw new Error('platform is required')
    const platform = normalizePluginPlatform(platformRaw)
    const apply = action === 'plugin_uninstall_apply'
    const pluginUninstall = uninstallPlatformPlugin(platform, {
      homeDir: ctx.homeDir,
      keepConfig: args.keepConfig === true,
      purgeKernel: args.purgeKernel === true,
      apply,
    })
    if (apply) {
      appendLifecycleAudit(ctx.homeDir, {
        action: 'uninstall',
        target: `plugin:${platform}`,
        outcome: 'ok',
        detail: `removed=${pluginUninstall.removed}, hostDisconnected=${pluginUninstall.hostDisconnected}`,
      })
      return { ok: true, action, pluginUninstall, state: collectScaleAppState(ctx) }
    }
    return { ok: true, action, pluginUninstall }
  }
  return null
}

async function handleWorkflowAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  if (action === 'create_artifact') {
    if (!ctx.store) throw new Error('Artifact store unavailable in current runtime')
    const rawType = optionalTrimmedString(args.artifactType)
    const matchedType = rawType
      ? (Object.keys(WORKFLOW_INITIAL_STATES).find(k => k.toLowerCase() === rawType.toLowerCase()) as ArtifactType | undefined)
      : undefined
    const title = optionalTrimmedString(args.title) ?? optionalTrimmedString(args.taskName)
    if (!matchedType || !title) throw new Error('valid artifactType and title are required')
    const initialStatus = WORKFLOW_INITIAL_STATES[matchedType] ?? 'DRAFT'
    const artifact = await ctx.store.create({
      type: matchedType,
      title,
      payload: { objective: optionalTrimmedString(args.objective) ?? title },
      initialStatus,
      createdBy: { kind: 'human', userId: 'studio' },
    })
    const latest = await ctx.store.query({ limit: 10000 })
    return { ok: true, action, artifact, state: collectScaleAppState({ ...ctx, artifacts: latest }) }
  }
  if (action === 'transition_artifact') {
    if (!ctx.store || !ctx.fsm) throw new Error('Artifact FSM unavailable in current runtime')
    const id = optionalTrimmedString(args.artifactId)
    const target = optionalTrimmedString(args.targetStatus) ?? optionalTrimmedString(args.operation)
    if (!id || !target) throw new Error('artifactId and targetStatus are required')
    const current = await ctx.store.get(id)
    if (!current) throw new Error(`Artifact not found: ${id}`)
    const def = ctx.fsm.getDefinition(current.type)
    const matched = def?.transitions.find(t => t.from === current.status && (t.action === target || t.to === target))
    const txAction = matched?.action ?? target
    const res = await ctx.fsm.transition(id, txAction, {
      actor: { kind: 'human', userId: 'studio' },
      reason: optionalTrimmedString(args.rationale),
    })
    if (!res.success) {
      throw new Error(res.blockedBy?.map(b => b.message).join('; ') || `Cannot transition ${id} via ${txAction}`)
    }
    const latest = await ctx.store.query({ limit: 10000 })
    return { ok: true, action, transition: res, state: collectScaleAppState({ ...ctx, artifacts: latest }) }
  }
  if (action === 'create_agentos_task') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const name = optionalTrimmedString(args.taskName) ?? optionalTrimmedString(args.title)
    if (!name) throw new Error('taskName is required')
    const levelRaw = optionalTrimmedString(args.taskLevel)
    const level = levelRaw === 'S' || levelRaw === 'L' || levelRaw === 'CRITICAL' ? levelRaw : 'M'
    const result = createAgentOsTaskAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      name,
      objective: optionalTrimmedString(args.objective),
      level,
    })
    return { ok: true, action, taskResult: result, state: collectScaleAppState(ctx) }
  }
  if (action === 'mutate_agentos_task') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const taskId = optionalTrimmedString(args.taskId)
    const op = optionalTrimmedString(args.operation)
    if (!taskId || (op !== 'start' && op !== 'checkpoint' && op !== 'complete')) {
      throw new Error('taskId and operation (start|checkpoint|complete) are required')
    }
    const outRaw = optionalTrimmedString(args.outcome)
    const outcome = outRaw === 'partial' || outRaw === 'blocked' || outRaw === 'cancelled' ? outRaw : 'complete'
    const validation = Array.isArray(args.validation)
      ? args.validation.filter((v): v is string => typeof v === 'string')
      : undefined
    const result = mutateAgentOsTaskAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      taskId,
      operation: op,
      summary: optionalTrimmedString(args.guidance) ?? optionalTrimmedString(args.rationale),
      outcome,
      validation,
    })
    return { ok: true, action, taskResult: result, state: collectScaleAppState(ctx) }
  }
  return null
}

function handleIntegrationsAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'save_control_session') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const sessionId = optionalTrimmedString(args.sessionId) ?? 'default'
    const session = saveAgentControlSessionAction({
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      sessionId,
      patch: {
        ...(optionalTrimmedString(args.title) ? { name: optionalTrimmedString(args.title) } : {}),
        ...(optionalTrimmedString(args.platformId) ? { platformId: optionalTrimmedString(args.platformId) } : {}),
        ...(optionalTrimmedString(args.modelId) ? { modelId: optionalTrimmedString(args.modelId) } : {}),
        ...(optionalTrimmedString(args.mode) ? { mode: optionalTrimmedString(args.mode) } : {}),
        ...(typeof args.localExecutor === 'boolean' ? { localExecutor: args.localExecutor } : {}),
      },
    })
    return { ok: true, action, session, state: collectScaleAppState(ctx) }
  }
  if (action === 'send_control_message') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const text = optionalTrimmedString(args.text) ?? optionalTrimmedString(args.guidance)
    if (!text) throw new Error('text is required')
    const message = sendAgentControlMessageAction({
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      sessionId: optionalTrimmedString(args.sessionId) ?? 'default',
      text,
      dryRun: args.dryRun !== false,
    })
    return { ok: true, action, message, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_feishu_route') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const targetType = optionalTrimmedString(args.targetType) === 'user' ? 'user' : 'chat'
    const routes = saveFeishuRouteAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      route: {
        enabled: args.enabled !== false,
        agentPlatformId: optionalTrimmedString(args.platformId) ?? 'codex',
        agentSessionId: optionalTrimmedString(args.sessionId) ?? 'default',
        targetType,
        targetId: typeof args.targetId === 'string' ? args.targetId.trim() : '',
        targetLabel: optionalTrimmedString(args.targetLabel) ?? '',
        commandPrefix: optionalTrimmedString(args.commandPrefix) ?? '/scale',
      },
    })
    return { ok: true, action, routes, state: collectScaleAppState(ctx) }
  }
  if (action === 'heal_integrations') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    if (!activeDir) throw new Error('请先绑定业务项目工作区')
    const heal = healIntegrationsReadiness({
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
    })
    return { ok: heal.ok, action, healed: heal.healed, state: collectScaleAppState(ctx) }
  }
  return null
}

function handleKnowledgeAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'read_document') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    const relPath = optionalTrimmedString(args.docPath)
    if (!activeDir || !relPath) throw new Error('projectDir and docPath are required')
    const document = readProjectDocumentAction({ projectDir: activeDir, relPath })
    return { ok: true, action, document }
  }
  if (action === 'save_document') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    const relPath = optionalTrimmedString(args.docPath)
    if (!activeDir || !relPath || typeof args.content !== 'string') {
      throw new Error('projectDir, docPath, and content are required')
    }
    const document = saveProjectDocumentAction({ projectDir: activeDir, relPath, content: args.content })
    return { ok: true, action, document, state: collectScaleAppState(ctx) }
  }
  if (action === 'add_memory_node') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    const title = optionalTrimmedString(args.title)
    const summary = optionalTrimmedString(args.guidance) ?? optionalTrimmedString(args.text)
    if (!activeDir || !title || !summary) throw new Error('projectDir, title, and summary are required')
    const node = addMemoryNodeAction({ projectDir: activeDir, scaleDir: ctx.scaleDir, title, summary })
    return { ok: true, action, node, state: collectScaleAppState(ctx) }
  }
  if (action === 'review_memory_node') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    const nodeId = optionalTrimmedString(args.nodeId)
    const memAct = optionalTrimmedString(args.memoryAction)
    if (!activeDir || !nodeId || !['approve', 'reject', 'stale', 'restore'].includes(memAct ?? '')) {
      throw new Error('nodeId and valid memoryAction are required')
    }
    const review = reviewMemoryNodeAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      nodeId,
      action: memAct as 'approve' | 'reject' | 'stale' | 'restore',
      reason: optionalTrimmedString(args.rationale),
    })
    return { ok: true, action, review, state: collectScaleAppState(ctx) }
  }
  if (action === 'optimize_prompt') {
    const rawPrompt = optionalTrimmedString(args.rawPrompt) ?? optionalTrimmedString(args.text)
    if (!rawPrompt) throw new Error('rawPrompt is required')
    const lang = optionalTrimmedString(args.language)
    const language = lang === 'zh' || lang === 'en' ? lang : 'auto'
    const optimization = optimizeStudioPromptAction({
      rawPrompt,
      title: optionalTrimmedString(args.title),
      language,
    })
    return { ok: true, action, optimization }
  }
  if (action === 'create_media_task') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, ctx.homeDir)
    const prompt = optionalTrimmedString(args.prompt)
      ?? optionalTrimmedString(args.text)
      ?? optionalTrimmedString(args.guidance)
    if (!activeDir || !prompt) throw new Error('projectDir and prompt are required')
    const mediaType = optionalTrimmedString(args.mediaType) === 'render' ? 'render' : 'generate_image'
    const res = createStudioMediaJobAction({
      projectDir: activeDir,
      mediaType,
      prompt,
      size: optionalTrimmedString(args.size),
      providerId: optionalTrimmedString(args.providerId),
    })
    return {
      ok: true,
      action,
      job: res.job,
      deduplicated: res.deduplicated,
      state: collectScaleAppState(ctx),
    }
  }
  return null
}

async function handleMemoryHubAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  if (action === 'toggle_memory_provider') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    const providerId = optionalTrimmedString(args.providerId)
    if (!providerId || typeof args.enabled !== 'boolean') {
      throw new Error('providerId and boolean enabled are required')
    }
    const memoryHub = toggleMemoryProviderAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      homeDir: ctx.homeDir,
      providerId,
      enabled: args.enabled,
      endpoint: optionalTrimmedString(args.endpoint),
    })
    return { ok: true, action, memoryHub, state: collectScaleAppState(ctx) }
  }
  if (action === 'reorder_memory_providers') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    const direction = args.direction === 'up' || args.direction === 'down' ? args.direction : undefined
    const order = Array.isArray(args.order) ? args.order.map(String).filter(Boolean) : undefined
    const memoryHub = reorderMemoryProvidersAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      homeDir: ctx.homeDir,
      providerId: optionalTrimmedString(args.providerId),
      direction,
      order,
    })
    return { ok: true, action, memoryHub, state: collectScaleAppState(ctx) }
  }
  if (action === 'bind_memory_space') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    const memorySpace = optionalTrimmedString(args.memorySpace)
    if (!activeDir || !memorySpace) throw new Error('projectDir and memorySpace are required')
    const memoryHub = bindMemorySpaceAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      homeDir: ctx.homeDir,
      memorySpace,
    })
    const existingWs = findWorkspaceByDir(listRegisteredWorkspaces({ homeDir: ctx.homeDir }), activeDir)
    if (existingWs) updateWorkspaceMetadata(existingWs.id, { memorySpace }, { homeDir: ctx.homeDir })
    return { ok: true, action, memoryHub, state: collectScaleAppState(ctx) }
  }
  if (action === 'test_memory_recall') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    const query = optionalTrimmedString(args.query) ?? optionalTrimmedString(args.text)
    if (!query) throw new Error('query is required')
    const recallReport = await testMemoryRecallAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      homeDir: ctx.homeDir,
      query,
      memorySpace: optionalTrimmedString(args.memorySpace),
      providerId: optionalTrimmedString(args.providerId),
      limit: typeof args.limit === 'number' ? args.limit : undefined,
    })
    return { ok: true, action, recallReport }
  }
  if (action === 'launch_memloom_studio') {
    const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
    const launch = launchMemloomStudioAction({ projectDir: activeDir, homeDir: ctx.homeDir })
    return { ok: launch.ok, action, launch }
  }
  return null
}

function handlePromptLibraryAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'save_custom_prompt') {
    const title = optionalTrimmedString(args.title)
    const template = optionalTrimmedString(args.template) ?? optionalTrimmedString(args.content)
    if (!title || !template) throw new Error('title and template are required')
    const scope: CustomPromptScope = args.scope === 'project' ? 'project' : 'global'
    const domainRaw = optionalTrimmedString(args.domain)
    const domain: PromptDomain = domainRaw === 'specialist' || domainRaw === 'content' || domainRaw === 'pstack'
      ? domainRaw
      : 'engineering'
    const prompt = saveCustomPromptAction({
      id: optionalTrimmedString(args.promptId) ?? optionalTrimmedString(args.id),
      title,
      description: optionalTrimmedString(args.description),
      domain,
      scope,
      template,
      tags: Array.isArray(args.tags) ? args.tags.map(String) : undefined,
      suggestedSkills: Array.isArray(args.suggestedSkills) ? args.suggestedSkills.map(String) : undefined,
      estimatedTime: optionalTrimmedString(args.estimatedTime),
      favorite: typeof args.favorite === 'boolean' ? args.favorite : undefined,
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
    })
    return { ok: true, action, prompt, state: collectScaleAppState(ctx) }
  }
  if (action === 'delete_custom_prompt') {
    const id = optionalTrimmedString(args.promptId) ?? optionalTrimmedString(args.id)
    if (!id) throw new Error('promptId is required')
    const scope = args.scope === 'project' || args.scope === 'global' ? args.scope : undefined
    const res = deleteCustomPromptAction({ id, scope, homeDir: ctx.homeDir, projectDir: activeDir, scaleDir: ctx.scaleDir })
    return { ok: res.removed, action, ...res, state: collectScaleAppState(ctx) }
  }
  if (action === 'fork_builtin_prompt') {
    const builtinId = optionalTrimmedString(args.builtinId) ?? optionalTrimmedString(args.promptId)
    if (!builtinId) throw new Error('builtinId is required')
    const scope: CustomPromptScope = args.scope === 'project' ? 'project' : 'global'
    const prompt = forkBuiltinPromptAction({
      builtinId,
      scope,
      title: optionalTrimmedString(args.title),
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
    })
    return { ok: true, action, prompt, state: collectScaleAppState(ctx) }
  }
  if (action === 'toggle_prompt_favorite') {
    const promptId = optionalTrimmedString(args.promptId) ?? optionalTrimmedString(args.id)
    if (!promptId) throw new Error('promptId is required')
    const fav = togglePromptFavoriteAction({
      promptId,
      favorite: typeof args.favorite === 'boolean' ? args.favorite : undefined,
      homeDir: ctx.homeDir,
    })
    return { ok: true, action, ...fav, state: collectScaleAppState(ctx) }
  }
  if (action === 'pstack_align') {
    const rawPrompt = optionalTrimmedString(args.rawPrompt) ?? optionalTrimmedString(args.input) ?? optionalTrimmedString(args.text)
    if (!rawPrompt) throw new Error('rawPrompt is required')
    const lang = optionalTrimmedString(args.language)
    const language = lang === 'zh' || lang === 'en' ? lang : 'auto'
    const answers = args.answers && typeof args.answers === 'object' && !Array.isArray(args.answers)
      ? Object.fromEntries(Object.entries(args.answers as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]))
      : undefined
    const alignResult = alignStudioPromptAction({
      rawPrompt,
      cwd: activeDir ?? process.cwd(),
      answers,
      language,
    })
    return { ok: true, action, alignResult }
  }
  if (action === 'pstack_reframe') {
    const rawPrompt = optionalTrimmedString(args.rawPrompt) ?? optionalTrimmedString(args.input) ?? optionalTrimmedString(args.text)
    if (!rawPrompt) throw new Error('rawPrompt is required')
    const lang = optionalTrimmedString(args.language)
    const language = lang === 'zh' || lang === 'en' ? lang : 'auto'
    const domain = optionalTrimmedString(args.domain) as ReframeDomain | undefined
    const selectedTerms = Array.isArray(args.selectedTerms) ? args.selectedTerms.map(String).filter(Boolean) : undefined
    const reframeResult = reframeStudioPromptAction({ rawPrompt, domain, selectedTerms, language })
    return { ok: true, action, reframeResult }
  }
  if (action === 'pstack_sharpen') {
    const rawPrompt = optionalTrimmedString(args.rawPrompt) ?? optionalTrimmedString(args.input) ?? optionalTrimmedString(args.text)
    if (!rawPrompt) throw new Error('rawPrompt is required')
    const lang = optionalTrimmedString(args.language)
    const language = lang === 'zh' || lang === 'en' ? lang : 'auto'
    const files = Array.isArray(args.files) ? args.files.map(String).filter(Boolean) : undefined
    const sharpenResult = sharpenStudioPromptAction({
      rawPrompt,
      files,
      cwd: activeDir ?? process.cwd(),
      language,
    })
    return { ok: true, action, sharpenResult }
  }
  if (action === 'pstack_bro') {
    const targetDir = activeDir ?? process.cwd()
    let sessions: Array<{ sessionId: string; name: string; status?: string; pendingCount?: number; lastError?: string }> = []
    try {
      const report = collectIntegrationsSnapshot({ projectDir: targetDir, scaleDir: ctx.scaleDir, homeDir: ctx.homeDir })
      sessions = report.sessions.map(s => ({
        sessionId: s.sessionId,
        name: s.name,
        status: s.status,
        pendingCount: s.pendingCount,
        lastError: s.warnings?.[0],
      }))
    } catch {
      sessions = []
    }
    const broSummary = broStudioSummaryAction(targetDir, { sessions })
    return { ok: true, action, broSummary }
  }
  if (action === 'pstack_arena') {
    const runs = Array.isArray(args.runs) ? args.runs as ArenaRunResult[] : undefined
    const goal = optionalTrimmedString(args.goal) ?? optionalTrimmedString(args.rawPrompt) ?? optionalTrimmedString(args.text)
    const verifyCommands = Array.isArray(args.verifyCommands) ? args.verifyCommands.map(String).filter(Boolean) : undefined
    const candidates = Array.isArray(args.candidates)
      ? args.candidates as Array<{ id?: string; label: string; approach: string }>
      : undefined
    const out = arenaStudioAction({
      goal,
      runs,
      candidates,
      verifyCommands,
      cwd: activeDir ?? process.cwd(),
    })
    return { ok: true, action, arenaPlan: out.plan, arenaReport: out.report }
  }
  if (action === 'pstack_rules_audit') {
    const tokenBudget = typeof args.budget === 'number' && args.budget > 0 ? args.budget : 1500
    const { report, shieldSnippets } = rulesAuditStudioAction({
      cwd: activeDir ?? process.cwd(),
      tokenBudget,
      prune: args.prune === true,
    })
    return { ok: true, action, rulesAudit: report, shieldSnippets }
  }
  if (action === 'record_prompt_usage') {
    const promptId = optionalTrimmedString(args.promptId) ?? optionalTrimmedString(args.id)
    if (!promptId) throw new Error('promptId is required')
    const rawEvent = optionalTrimmedString(args.event)
    const event: PromptTelemetryEvent = rawEvent === 'dispatch' || rawEvent === 'verify_pass' || rawEvent === 'verify_fail' || rawEvent === 'workbench'
      ? rawEvent
      : 'copy'
    const telemetry = recordPromptTelemetryAction({
      promptId,
      event,
      homeDir: ctx.homeDir,
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
    })
    return { ok: true, action, telemetry, state: collectScaleAppState(ctx) }
  }
  return null
}

function parseContentTrackArg(value: unknown): ContentTrack {
  const s = optionalTrimmedString(value)
  if (s === 'video' || s === 'storyboard' || s === 'speech' || s === 'music') return s
  return 'image'
}

function handleContentWechatAndPromptAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'save_wechat_draft') {
    const draftPath = optionalTrimmedString(args.draftPath) ?? optionalTrimmedString(args.docPath)
    if (!activeDir || !draftPath || typeof args.content !== 'string') {
      throw new Error('projectDir, draftPath, and content are required')
    }
    const draft = ContentStudio.saveWechatDraftAction({ projectDir: activeDir, scaleDir: ctx.scaleDir, draftPath, content: args.content })

    // Closed-loop writeback: sync draft metadata, De-AI gate score & stage back to EditorialStore
    let editorialItem: unknown = undefined
    const items = listEditorialItems(activeDir, ctx.scaleDir)
    const explicitId = optionalTrimmedString(args.editorialId)
    const normalizedPath = draftPath.replace(/\\/g, '/').split('/').pop() ?? draftPath
    const matched = explicitId
      ? items.find(i => i.id === explicitId)
      : items.find(i => i.draftPath && (i.draftPath === draftPath || i.draftPath.replace(/\\/g, '/').split('/').pop() === normalizedPath))
    if (matched) {
      const nextTitle = optionalTrimmedString(args.title) ?? matched.title
      const nextDigest = typeof args.digest === 'string' ? args.digest : matched.digest
      const nextPlatform = (optionalTrimmedString(args.platform) as EditorialPlatformId | undefined) ?? matched.platform
      const nextCover = typeof args.coverRef === 'string' ? args.coverRef.trim() || undefined : matched.coverRef
      const coverReadable = nextCover ? isCoverRefReadable(nextCover, activeDir) : false
      const gate = runPublishingGate({
        title: nextTitle,
        digest: nextDigest,
        body: args.content,
        platform: nextPlatform,
        hasCover: coverReadable,
      })
      const nextStage = matched.stage === 'idea'
        ? (gate.pass ? 'ready' : 'drafting')
        : (matched.stage === 'drafting' || matched.stage === 'review') && gate.pass
          ? 'ready'
          : matched.stage
      editorialItem = updateEditorialItem({
        projectDir: activeDir,
        scaleDir: ctx.scaleDir,
        id: matched.id,
        patch: {
          title: nextTitle,
          digest: nextDigest,
          platform: nextPlatform,
          draftPath: normalizedPath,
          ...(nextCover !== undefined ? { coverRef: nextCover } : {}),
          gateScore: gate.score,
          gatePass: gate.pass,
          stage: nextStage,
        },
      })
    }

    const editorial = collectEditorialSnapshot(activeDir, ctx.scaleDir)
    return { ok: true, action, draft, editorialItem, editorial, state: collectScaleAppState({ ...ctx, slim: true }) }
  }
  if (action === 'read_wechat_draft') {
    const draftPath = optionalTrimmedString(args.draftPath) ?? optionalTrimmedString(args.docPath)
    if (!activeDir || !draftPath) throw new Error('projectDir and draftPath are required')
    const draft = ContentStudio.readWechatDraftAction({ projectDir: activeDir, scaleDir: ctx.scaleDir, draftPath })
    return { ok: true, action, draft }
  }
  if (action === 'delete_wechat_draft') {
    const draftPath = optionalTrimmedString(args.draftPath) ?? optionalTrimmedString(args.docPath)
    if (!activeDir || !draftPath) throw new Error('projectDir and draftPath are required')
    const deleted = ContentStudio.deleteWechatDraftAction({ projectDir: activeDir, scaleDir: ctx.scaleDir, draftPath })
    return { ok: true, action, deleted, state: collectScaleAppState({ ...ctx, slim: true }) }
  }
  if (action === 'build_wechat_prompt') {
    const topic = optionalTrimmedString(args.topic) ?? optionalTrimmedString(args.prompt) ?? optionalTrimmedString(args.title)
    if (!topic) throw new Error('topic is required')
    const stage = (optionalTrimmedString(args.stage) ?? 'full') as WechatPromptStage
    const promptResult = ContentStudio.buildWechatAgentPromptAction({
      stage,
      topic,
      audience: optionalTrimmedString(args.audience),
      style: optionalTrimmedString(args.style),
      referenceUrl: optionalTrimmedString(args.referenceUrl),
      draftPath: optionalTrimmedString(args.draftPath),
    })
    return { ok: true, action, promptResult }
  }
  if (action === 'build_media_prompt') {
    const prompt = optionalTrimmedString(args.prompt) ?? optionalTrimmedString(args.text)
    if (!prompt) throw new Error('prompt is required')
    const rawTrack = optionalTrimmedString(args.track)
    const track = rawTrack === 'export' ? 'export' : parseContentTrackArg(rawTrack)
    const promptResult = ContentStudio.buildMediaAgentPromptAction({
      track,
      prompt,
      style: optionalTrimmedString(args.style),
      aspectRatio: args.aspectRatio === '9:16' || args.aspectRatio === '1:1' ? args.aspectRatio : '16:9',
      durationSeconds: typeof args.durationSeconds === 'number' ? args.durationSeconds : undefined,
      templateId: optionalTrimmedString(args.templateId) as MediaTemplateId | undefined,
      voice: optionalTrimmedString(args.voice),
      lyrics: optionalTrimmedString(args.lyrics),
    })
    return { ok: true, action, promptResult }
  }
  return null
}

function handleContentJobAndApprovalAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'estimate_content_cost') {
    const rawTrack = optionalTrimmedString(args.track)
    const track = rawTrack === 'export' ? 'export' : parseContentTrackArg(rawTrack)
    const estimate = ContentStudio.estimateContentCostAction({
      track,
      prompt: optionalTrimmedString(args.prompt),
      providerId: optionalTrimmedString(args.providerId),
      size: optionalTrimmedString(args.size),
      durationSeconds: typeof args.durationSeconds === 'number' ? args.durationSeconds : undefined,
      text: optionalTrimmedString(args.text),
      templateId: optionalTrimmedString(args.templateId) as MediaTemplateId | undefined,
      templateSlots: (args.templateSlots && typeof args.templateSlots === 'object') ? (args.templateSlots as TemplateSlotValues) : undefined,
    })
    return { ok: true, action, estimate }
  }
  if (action === 'create_content_job') {
    const prompt = optionalTrimmedString(args.prompt) ?? optionalTrimmedString(args.text)
    if (!activeDir || !prompt) throw new Error('projectDir and prompt are required')
    const result = ContentStudio.createContentJobAction({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      track: parseContentTrackArg(args.track),
      prompt,
      providerId: optionalTrimmedString(args.providerId),
      model: optionalTrimmedString(args.model),
      size: optionalTrimmedString(args.size),
      durationSeconds: typeof args.durationSeconds === 'number' ? args.durationSeconds : undefined,
      aspectRatio: args.aspectRatio === '9:16' || args.aspectRatio === '1:1' ? args.aspectRatio : undefined,
      resolution: args.resolution === '480p' || args.resolution === '720p' || args.resolution === '1080p' ? args.resolution : undefined,
      voice: optionalTrimmedString(args.voice),
      format: args.format === 'wav' ? 'wav' : args.format === 'mp3' ? 'mp3' : undefined,
      templateId: optionalTrimmedString(args.templateId) as MediaTemplateId | undefined,
      templateSlots: (args.templateSlots && typeof args.templateSlots === 'object') ? (args.templateSlots as TemplateSlotValues) : undefined,
      storyboard: (args.storyboard && typeof args.storyboard === 'object') ? (args.storyboard as Storyboard) : undefined,
      title: optionalTrimmedString(args.title),
      lyrics: optionalTrimmedString(args.lyrics),
      custom: typeof args.custom === 'boolean' ? args.custom : undefined,
      instrumental: typeof args.instrumental === 'boolean' ? args.instrumental : undefined,
      autoRun: typeof args.autoRun === 'boolean' ? args.autoRun : undefined,
      compareModels: Array.isArray(args.compareModels) ? args.compareModels.map(String) : undefined,
      referenceImages: Array.isArray(args.referenceImages) ? args.referenceImages.map(String) : undefined,
      firstFrameImage: optionalTrimmedString(args.firstFrameImage),
      lastFrameImage: optionalTrimmedString(args.lastFrameImage),
      idempotencyKey: optionalTrimmedString(args.idempotencyKey),
    })
    return {
      ok: true,
      action,
      result,
      job: result.job,
      ...(result.jobs ? { jobs: result.jobs } : {}),
      deduplicated: result.deduplicated,
      state: collectScaleAppState(ctx),
    }
  }
  if (action === 'decide_content_approval') {
    const approvalId = optionalTrimmedString(args.approvalId)
    if (!activeDir || !approvalId || typeof args.approve !== 'boolean') {
      throw new Error('projectDir, approvalId, and boolean approve are required')
    }
    const decision = ContentStudio.decideContentApprovalAction({
      projectDir: activeDir,
      approvalId,
      approve: args.approve,
      decidedBy: optionalTrimmedString(args.decidedBy),
      reason: optionalTrimmedString(args.reason) ?? optionalTrimmedString(args.rationale),
    })
    return { ok: true, action, decision, state: collectScaleAppState(ctx) }
  }
  if (action === 'export_content_package') {
    const sourceTaskId = optionalTrimmedString(args.sourceTaskId)
    if (!activeDir || !sourceTaskId) throw new Error('projectDir and sourceTaskId are required')
    const result = ContentStudio.exportContentPackageAction({
      projectDir: activeDir,
      sourceTaskId,
      profiles: Array.isArray(args.profiles) ? (args.profiles.map(String) as ExportProfileId[]) : undefined,
      coverAtSec: typeof args.coverAtSec === 'number' ? args.coverAtSec : undefined,
      subtitles: args.subtitles === 'srt' || args.subtitles === 'burn' ? args.subtitles : args.subtitles === 'none' ? 'none' : undefined,
      idempotencyKey: optionalTrimmedString(args.idempotencyKey),
    })
    return { ok: true, action, result, job: result.job, state: collectScaleAppState(ctx) }
  }
  return null
}

async function handleContentStudioConfigAndPublishAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'save_content_config') {
    const rawCfg = (args.settings && typeof args.settings === 'object' ? args.settings : args) as SaveContentStudioSettingsInput
    const settings = ContentStudio.saveContentStudioSettings(rawCfg, { homeDir: ctx.homeDir })
    return { ok: true, action, settings, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_content_channel') {
    const channel = (args.channel && typeof args.channel === 'object' ? args.channel : args) as SaveContentModelChannelInput
    const settings = ContentStudio.saveContentModelChannel(channel, { homeDir: ctx.homeDir })
    ContentStudio.recordStudioDiagnostic({ scope: 'provider', level: 'info', summary: `保存模型通道 ${channel.name ?? channel.id ?? ''}` })
    return { ok: true, action, settings, state: collectScaleAppState(ctx) }
  }
  if (action === 'delete_content_channel') {
    const channelId = optionalTrimmedString(args.channelId) ?? optionalTrimmedString(args.id)
    if (!channelId) throw new Error('channelId is required')
    const settings = ContentStudio.deleteContentModelChannel(channelId, { homeDir: ctx.homeDir })
    return { ok: true, action, settings, state: collectScaleAppState(ctx) }
  }
  if (action === 'discover_content_models') {
    const discoveredModels = await ContentStudio.discoverChannelModels({
      channelId: optionalTrimmedString(args.channelId),
      baseUrl: optionalTrimmedString(args.baseUrl),
      secretPlaintext: optionalTrimmedString(args.secretPlaintext),
      allowLocal: typeof args.allowLocal === 'boolean' ? args.allowLocal : undefined,
      homeDir: ctx.homeDir,
    })
    ContentStudio.recordStudioDiagnostic({
      scope: 'provider',
      level: discoveredModels.ok ? 'info' : 'warn',
      summary: discoveredModels.message,
      latencyMs: discoveredModels.latencyMs,
    })
    return { ok: discoveredModels.ok, action, discoveredModels, state: collectScaleAppState(ctx) }
  }
  if (action === 'enhance_content_prompt') {
    const prompt = optionalTrimmedString(args.prompt) ?? ''
    const enhancedPrompt = ContentStudio.enhanceCreationPrompt({
      prompt,
      track: args.track === 'video' ? 'video' : 'image',
      aspectRatio: optionalTrimmedString(args.aspectRatio),
      style: optionalTrimmedString(args.style),
    })
    return { ok: true, action, enhancedPrompt }
  }
  if (action === 'test_content_provider') {
    const rawTarget = optionalTrimmedString(args.target)
    const allowedTargets = new Set(['llm', 'image', 'video', 'audio', 'embedding', 'speech', 'music', 'wechat'])
    const target = (rawTarget && allowedTargets.has(rawTarget) ? rawTarget : 'image') as
      | 'llm' | 'image' | 'video' | 'audio' | 'embedding' | 'speech' | 'music' | 'wechat'
    const providerTest = await ContentStudio.testContentProviderConnection({
      target,
      channelId: optionalTrimmedString(args.channelId),
      homeDir: ctx.homeDir,
    })
    ContentStudio.recordStudioDiagnostic({
      scope: target === 'wechat' ? 'wechat' : 'provider',
      level: providerTest.ok ? 'info' : 'warn',
      summary: providerTest.message,
      latencyMs: providerTest.latencyMs,
    })
    return { ok: providerTest.ok, action, providerTest, state: collectScaleAppState({ ...ctx, slim: true }) }
  }
  if (action === 'preview_wechat_html') {
    const markdown = typeof args.markdown === 'string' ? args.markdown : (typeof args.content === 'string' ? args.content : '')
    const wechatPreview = ContentStudio.renderWechatArticleHtml({
      markdown,
      title: optionalTrimmedString(args.title),
      author: optionalTrimmedString(args.author),
      digest: optionalTrimmedString(args.digest),
      theme: optionalTrimmedString(args.theme) as WechatThemeId | undefined,
      fontSize: typeof args.fontSize === 'number' ? args.fontSize : undefined,
      lineHeight: typeof args.lineHeight === 'number' ? args.lineHeight : undefined,
      accentColor: optionalTrimmedString(args.accentColor),
    })
    return { ok: true, action, wechatPreview }
  }
  if (action === 'push_wechat_draft') {
    if (!activeDir) throw new Error('projectDir is required')
    const markdown = typeof args.markdown === 'string' ? args.markdown : (typeof args.content === 'string' ? args.content : '')
    const wechatPush = await ContentStudio.pushWechatDraftToMpBox({
      projectDir: activeDir,
      markdown,
      title: optionalTrimmedString(args.title),
      author: optionalTrimmedString(args.author),
      digest: optionalTrimmedString(args.digest),
      theme: optionalTrimmedString(args.theme) as WechatThemeId | undefined,
      thumbMediaId: optionalTrimmedString(args.thumbMediaId),
      coverImagePath: optionalTrimmedString(args.coverImagePath),
      contentSourceUrl: optionalTrimmedString(args.contentSourceUrl),
      needOpenComment: args.needOpenComment === true,
      dryRun: args.dryRun === false ? false : true,
      confirmPush: args.confirmPush === true,
      homeDir: ctx.homeDir,
    })
    let editorial = undefined
    const editorialId = optionalTrimmedString(args.editorialId)
    if (editorialId && wechatPush.ok && !wechatPush.dryRun) {
      try {
        transitionEditorialItem({
          projectDir: activeDir,
          scaleDir: ctx.scaleDir,
          id: editorialId,
          stage: 'pushed',
          mediaId: wechatPush.mediaId,
        })
        editorial = collectEditorialSnapshot(activeDir, ctx.scaleDir)
      } catch { /* ignore if editorial item was deleted */ }
    }
    return { ok: wechatPush.ok, action, wechatPush, wechatPreview: wechatPush.preview, ...(editorial ? { editorial } : {}) }
  }
  if (action === 'plan_director_storyboard') {
    const idea = optionalTrimmedString(args.idea) ?? optionalTrimmedString(args.prompt) ?? ''
    const ratio = args.aspectRatio === '9:16' || args.aspectRatio === '1:1' ? args.aspectRatio : '16:9'
    const directorShots = ContentStudio.buildDirectorStoryboardPlan({
      idea,
      aspectRatio: ratio,
      durationSeconds: typeof args.durationSeconds === 'number' ? args.durationSeconds : undefined,
      style: optionalTrimmedString(args.style),
    })
    return { ok: true, action, directorShots }
  }
  return null
}

async function handleCanvasPoseComfyAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'load_canvas') {
    if (!activeDir) throw new Error('projectDir is required')
    const canvas = ContentStudio.loadCanvasDocument({ projectDir: activeDir, scaleDir: ctx.scaleDir, canvasId: optionalTrimmedString(args.canvasId) })
    const canvasList = ContentStudio.listCanvasDocuments({ projectDir: activeDir, scaleDir: ctx.scaleDir })
    return { ok: true, action, canvas, canvasList }
  }
  if (action === 'save_canvas') {
    if (!activeDir || !args.canvas || typeof args.canvas !== 'object') throw new Error('projectDir and canvas are required')
    const canvas = ContentStudio.saveCanvasDocument({ projectDir: activeDir, scaleDir: ctx.scaleDir, canvas: args.canvas as CanvasDocument })
    const canvasList = ContentStudio.listCanvasDocuments({ projectDir: activeDir, scaleDir: ctx.scaleDir })
    return { ok: true, action, canvas, canvasList, state: collectScaleAppState(ctx) }
  }
  if (action === 'rename_canvas') {
    const canvasId = optionalTrimmedString(args.canvasId)
    const title = optionalTrimmedString(args.title)
    if (!activeDir || !canvasId || !title) throw new Error('projectDir, canvasId, and title are required')
    const canvas = ContentStudio.renameCanvasDocument({ projectDir: activeDir, scaleDir: ctx.scaleDir, canvasId, title })
    const canvasList = ContentStudio.listCanvasDocuments({ projectDir: activeDir, scaleDir: ctx.scaleDir })
    return { ok: true, action, canvas, canvasList, state: collectScaleAppState(ctx) }
  }
  if (action === 'delete_canvas') {
    const canvasId = optionalTrimmedString(args.canvasId)
    if (!activeDir || !canvasId) throw new Error('projectDir and canvasId are required')
    const res = ContentStudio.deleteCanvasDocument({ projectDir: activeDir, scaleDir: ctx.scaleDir, canvasId })
    return { ok: true, action, deleted: res.deleted, canvasList: res.remaining, state: collectScaleAppState(ctx) }
  }
  if (action === 'list_pose_presets') {
    if (!activeDir) throw new Error('projectDir is required')
    return { ok: true, action, customPoses: ContentStudio.listCustomPosePresets({ projectDir: activeDir, scaleDir: ctx.scaleDir }) }
  }
  if (action === 'save_pose_preset') {
    const name = optionalTrimmedString(args.name)
    if (!activeDir || !name || !args.params || typeof args.params !== 'object') throw new Error('projectDir, name, and params are required')
    const customPoses = ContentStudio.saveCustomPosePreset({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      id: optionalTrimmedString(args.presetId),
      name,
      category: optionalTrimmedString(args.category),
      params: args.params as Record<string, number>,
    })
    return { ok: true, action, customPoses }
  }
  if (action === 'delete_pose_preset') {
    const presetId = optionalTrimmedString(args.presetId)
    if (!activeDir || !presetId) throw new Error('projectDir and presetId are required')
    return { ok: true, action, customPoses: ContentStudio.deleteCustomPosePreset({ projectDir: activeDir, scaleDir: ctx.scaleDir, presetId }) }
  }
  if (action === 'save_pose_asset') {
    const dataUri = optionalTrimmedString(args.dataUri)
    if (!activeDir || !dataUri) throw new Error('projectDir and dataUri are required')
    const asset = ContentStudio.savePoseAsset({ projectDir: activeDir, scaleDir: ctx.scaleDir, dataUri, label: optionalTrimmedString(args.label) })
    return { ok: true, action, asset, state: collectScaleAppState(ctx) }
  }
  if (action === 'list_comfyui_templates') {
    return { ok: true, action, comfyTemplates: ContentStudio.listBuiltInComfyTemplates() }
  }
  if (action === 'probe_comfyui') {
    const cfg = ContentStudio.resolveEffectiveComfyUiConfig(ctx.homeDir)
    const comfyProbe = await ContentStudio.probeComfyUiService({
      baseUrl: optionalTrimmedString(args.baseUrl) ?? cfg.baseUrl,
      allowLocal: typeof args.allowLocal === 'boolean' ? args.allowLocal : cfg.allowLocal,
    })
    return { ok: comfyProbe.ok, action, comfyProbe }
  }
  if (action === 'run_comfyui') {
    const workflowJson = typeof args.workflowJson === 'string' ? args.workflowJson : ''
    if (!workflowJson.trim()) throw new Error('workflowJson is required')
    const cfg = ContentStudio.resolveEffectiveComfyUiConfig(ctx.homeDir)
    const comfyRun = await ContentStudio.runComfyUiWorkflow({
      baseUrl: optionalTrimmedString(args.baseUrl) ?? cfg.baseUrl,
      allowLocal: typeof args.allowLocal === 'boolean' ? args.allowLocal : cfg.allowLocal,
      workflowJson,
      bindings: (args.bindings && typeof args.bindings === 'object' ? args.bindings : {}) as Record<string, string | number | undefined>,
      waitSeconds: typeof args.waitSeconds === 'number' ? args.waitSeconds : undefined,
    })
    return { ok: comfyRun.ok, action, comfyRun }
  }
  return null
}

function handleOverviewDietPlaybookAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'analyze_context_diet') {
    const contextDiet = analyzeContextDiet({ projectDir: activeDir, scaleDir: ctx.scaleDir, homeDir: ctx.homeDir })
    return { ok: true, action, contextDiet, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_playbook') {
    const title = optionalTrimmedString(args.title)
    const promptTemplate = optionalTrimmedString(args.promptTemplate)
    if (!title || !promptTemplate) throw new Error('title and promptTemplate are required')
    const saved = saveStudioPlaybook({
      homeDir: ctx.homeDir,
      id: optionalTrimmedString(args.id),
      title,
      summary: optionalTrimmedString(args.summary),
      domain: (optionalTrimmedString(args.domain) as StudioPlaybookItem['domain']) ?? 'delivery',
      subTab: optionalTrimmedString(args.subTab) ?? 'documents',
      steps: Array.isArray(args.steps) ? args.steps.map(String) : undefined,
      promptTemplate,
    })
    return { ok: true, action, playbook: saved.playbook, playbooks: saved.playbooks, state: collectScaleAppState(ctx) }
  }
  if (action === 'delete_playbook') {
    const id = optionalTrimmedString(args.id)
    if (!id) throw new Error('id is required')
    const res = deleteStudioPlaybook({ homeDir: ctx.homeDir, id })
    return { ok: true, action, ...res, state: collectScaleAppState(ctx) }
  }
  return null
}

async function handleImHubAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Promise<Record<string, unknown> | null> {
  const activeDir = resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, ctx.homeDir)
  if (action === 'feishu_qr_start') {
    const qr = await startFeishuQrLogin()
    return { ok: qr.ok, action, qr }
  }
  if (action === 'feishu_qr_poll') {
    const authStatus = await pollFeishuAuthStatus()
    return { ok: authStatus.ok, action, authStatus }
  }
  if (action === 'feishu_list_chats') {
    const chatList = await listFeishuChats()
    return { ok: chatList.ok, action, chats: chatList.chats, chatList }
  }
  if (action === 'get_im_onboarding_kit') {
    const kind = optionalTrimmedString(args.kind) as ChannelKind | undefined
    if (!kind || !CHANNEL_KINDS.includes(kind)) throw new Error('valid channel kind is required')
    const onboardingKit = buildChannelOnboardingKit(kind, {
      appId: optionalTrimmedString(args.appId) ?? optionalTrimmedString(args.corpId),
      agentId: optionalTrimmedString(args.agentId),
      botUsername: optionalTrimmedString(args.botUsername),
      bindCode: optionalTrimmedString(args.bindCode),
      appName: optionalTrimmedString(args.appName),
    })
    return { ok: true, action, onboardingKit }
  }
  if (action === 'telegram_qr_start') {
    if (!activeDir) throw new Error('projectDir is required')
    const telegramQr = await startTelegramQrBinding({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      homeDir: ctx.homeDir,
      channelId: optionalTrimmedString(args.channelId),
      botToken: optionalTrimmedString(args.botToken),
    })
    return { ok: telegramQr.ok, action, telegramQr, state: collectScaleAppState(ctx) }
  }
  if (action === 'telegram_qr_poll') {
    const bindCode = optionalTrimmedString(args.bindCode)
    if (!bindCode) throw new Error('bindCode is required')
    const telegramPoll = await pollTelegramQrBinding({
      bindCode,
      projectDir: activeDir ?? undefined,
    })
    return { ok: telegramPoll.ok, action, telegramPoll, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_im_channel') {
    const kind = optionalTrimmedString(args.kind) as ChannelKind | undefined
    if (!activeDir || !kind || !CHANNEL_KINDS.includes(kind)) {
      throw new Error('projectDir and valid channel kind are required')
    }
    const channel = saveChannelConfig({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      channel: {
        id: optionalTrimmedString(args.id) ?? optionalTrimmedString(args.channelId),
        kind,
        name: optionalTrimmedString(args.name),
        enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined,
        secretRef: optionalTrimmedString(args.secretRef),
        secretPlaintext: optionalTrimmedString(args.secretPlaintext),
        signSecretRef: optionalTrimmedString(args.signSecretRef),
        signSecretPlaintext: optionalTrimmedString(args.signSecretPlaintext),
        appId: optionalTrimmedString(args.appId),
        qqTransportMode: args.qqTransportMode === 'webhook' ? 'webhook' : args.qqTransportMode === 'websocket' ? 'websocket' : undefined,
        qqSandbox: typeof args.qqSandbox === 'boolean' ? args.qqSandbox : undefined,
        botUsername: optionalTrimmedString(args.botUsername),
        homeDir: ctx.homeDir,
        targetId: optionalTrimmedString(args.targetId),
        commandPrefix: optionalTrimmedString(args.commandPrefix),
      },
    })
    return { ok: true, action, channel, state: collectScaleAppState(ctx) }
  }
  if (action === 'test_im_channel') {
    const channelId = optionalTrimmedString(args.channelId) ?? optionalTrimmedString(args.id)
    const text = optionalTrimmedString(args.text) ?? 'SCALE Studio 测试消息'
    if (!activeDir || !channelId) throw new Error('projectDir and channelId are required')
    const dispatch = await sendChannelTestMessage({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      channelId,
      text,
      dryRun: args.dryRun !== false,
      deps: { homeDir: ctx.homeDir },
    })
    return { ok: dispatch.ok, action, dispatch, ...(dispatch.receipt ? { receipt: dispatch.receipt } : {}), state: collectScaleAppState(ctx) }
  }
  if (action === 'save_im_governance') {
    if (!activeDir) throw new Error('projectDir is required')
    const rawPolicy = (args.policy && typeof args.policy === 'object' ? args.policy : args) as Partial<ImGovernancePolicy>
    const governance = saveImGovernancePolicy({ projectDir: activeDir, scaleDir: ctx.scaleDir, policy: rawPolicy })
    return { ok: true, action, governance, state: collectScaleAppState(ctx) }
  }
  if (action === 'retry_im_outbox') {
    const receiptId = optionalTrimmedString(args.receiptId) ?? optionalTrimmedString(args.id)
    if (!activeDir || !receiptId) throw new Error('projectDir and receiptId are required')
    const retried = await retryImOutboxReceipt({
      projectDir: activeDir,
      scaleDir: ctx.scaleDir,
      receiptId,
      dryRun: args.dryRun !== false,
      deps: { homeDir: ctx.homeDir },
    })
    return { ok: retried.dispatch.ok, action, ...retried, state: collectScaleAppState(ctx) }
  }
  if (action === 'save_im_scenarios') {
    if (!activeDir) throw new Error('projectDir is required')
    const patch = (args.scenarios && typeof args.scenarios === 'object' ? args.scenarios : args) as Partial<ImScenarioConfig>
    const scenarios = saveImScenariosAction({ projectDir: activeDir, scaleDir: ctx.scaleDir, scenarios: patch })
    return { ok: true, action, scenarios, state: collectScaleAppState(ctx) }
  }
  if (action === 'preview_daily_digest') {
    if (!activeDir) throw new Error('projectDir is required')
    const digest = buildDailyGovernanceDigest(activeDir, ctx.homeDir, ctx.scaleDir)
    return { ok: true, action, digest }
  }
  return null
}

function resolveWorkspaceTargetArg(args: Record<string, unknown>): string {
  const target = optionalTrimmedString(args.workspaceId)
    ?? optionalTrimmedString(args.id)
    ?? optionalTrimmedString(args.projectDir)
  if (!target) throw new Error('workspaceId or projectDir is required')
  return target
}

function handleWorkspaceMutationAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'remove_workspace') {
    const res = removeRegisteredWorkspace(resolveWorkspaceTargetArg(args), { homeDir: ctx.homeDir })
    return {
      ok: res.removed,
      action,
      removed: res.removed,
      workspaces: res.workspaces,
      activeWorkspace: res.activeWorkspace,
      state: collectScaleAppState({
        ...ctx,
        workspaceDir: res.activeWorkspace?.projectDir ?? '',
      }),
    }
  }
  if (action === 'update_workspace_meta') {
    const workspace = updateWorkspaceMetadata(resolveWorkspaceTargetArg(args), {
      ...(typeof args.name === 'string' ? { name: args.name } : {}),
      ...(typeof args.alias === 'string' ? { alias: args.alias } : {}),
      ...(typeof args.memorySpace === 'string' ? { memorySpace: args.memorySpace } : {}),
      ...(typeof args.defaultAgent === 'string' ? { defaultAgent: args.defaultAgent } : {}),
      ...(typeof args.defaultChannelId === 'string' ? { defaultChannelId: args.defaultChannelId } : {}),
      ...(typeof args.pinned === 'boolean' ? { pinned: args.pinned } : {}),
    }, { homeDir: ctx.homeDir })
    return {
      ok: true,
      action,
      workspace,
      workspaces: listRegisteredWorkspaces({ homeDir: ctx.homeDir }),
      activeWorkspace: getActiveRegisteredWorkspace({ homeDir: ctx.homeDir }),
      state: collectScaleAppState(ctx),
    }
  }
  return null
}

function handleWorkspaceAppAction(
  action: string,
  args: Record<string, unknown>,
  ctx: AppStateContext,
): Record<string, unknown> | null {
  if (action === 'scan_host_workspaces') {
    const registered = listRegisteredWorkspaces({ homeDir: ctx.homeDir })
    const hostDiscovery = scanHostDiscovery({
      homeDir: ctx.homeDir,
      registeredDirs: registered.map(w => w.projectDir),
      currentProjectDir: ctx.workspaceDir ?? ctx.projectDir,
    })
    return {
      ok: true,
      action,
      discoveredWorkspaces: hostDiscovery.allWorkspaces,
      hostDiscovery,
      state: collectScaleAppState(ctx),
    }
  }
  if (action === 'register_workspace') {
    const dir = optionalTrimmedString(args.projectDir)
    if (!dir) throw new Error('projectDir is required')
    const workspace = registerWorkspace({
      projectDir: dir,
      name: optionalTrimmedString(args.name),
      alias: optionalTrimmedString(args.alias),
      memorySpace: optionalTrimmedString(args.memorySpace),
      defaultAgent: optionalTrimmedString(args.defaultAgent),
      defaultChannelId: optionalTrimmedString(args.defaultChannelId),
      pinned: typeof args.pinned === 'boolean' ? args.pinned : undefined,
      activate: args.activate === true,
      homeDir: ctx.homeDir,
    })
    const nextCtx = args.activate === true
      ? { ...ctx, workspaceDir: workspace.projectDir, scanWorkspaceDiff: true }
      : ctx
    return {
      ok: true,
      action,
      workspace,
      workspaces: listRegisteredWorkspaces({ homeDir: ctx.homeDir }),
      activeWorkspace: getActiveRegisteredWorkspace({ homeDir: ctx.homeDir }),
      state: collectScaleAppState(nextCtx),
    }
  }
  if (action === 'switch_workspace') {
    const workspace = setActiveRegisteredWorkspace(resolveWorkspaceTargetArg(args), { homeDir: ctx.homeDir })
    return {
      ok: true,
      action,
      workspace,
      workspaces: listRegisteredWorkspaces({ homeDir: ctx.homeDir }),
      activeWorkspace: workspace,
      state: collectScaleAppState({
        ...ctx,
        workspaceDir: workspace?.projectDir ?? '',
        scanWorkspaceDiff: true,
      }),
    }
  }
  return handleWorkspaceMutationAction(action, args, ctx)
}

/** 执行来自 SEP-1865 内嵌 Studio 的闭环控制面动作（自愈、规范、进化、任务、通道、知识创作、宿主、工作区与离线更新），仅对 app 可见。 */
export async function executeScaleAppAction(
  args: Record<string, unknown>,
  options: ScaleOpenDashboardOptions & { artifactCount?: number; eventCount?: number; artifacts?: Artifact[] } = {},
): Promise<Record<string, unknown>> {
  const action = optionalTrimmedString(args.action)
  if (!action) throw new Error('action is required')
  invalidateScaleAppStateCache()
  const homeDir = options.homeDir ?? homedir()
  const requestedDir = optionalTrimmedString(args.projectDir)
  const loadedArtifacts = options.artifacts ?? (options.store ? await options.store.query({ limit: 10000 }) : undefined)
  const ctx: AppStateContext = {
    homeDir,
    projectDir: options.projectDir ?? requestedDir,
    scaleDir: options.scaleDir,
    workspaceDir: requestedDir,
    artifactCount: options.artifactCount,
    eventCount: options.eventCount,
    artifacts: loadedArtifacts,
    store: options.store,
    fsm: options.fsm,
  }

  const finalizeAction = (res: Record<string, unknown>): Record<string, unknown> => {
    if (res.ok !== false && AUTO_SYNC_TRIGGER_ACTIONS.has(action)) {
      const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, homeDir)
      scheduleAutoCloudSync({ homeDir, projectDir: activeDir, scaleDir: ctx.scaleDir })
    }
    return res
  }

  const stdRes = handleStandardsAppAction(action, args, ctx)
  if (stdRes) return finalizeAction(stdRes)

  const evoRes = handleEvolutionAppAction(action, args, ctx)
  if (evoRes) return finalizeAction(evoRes)

  const lifeRes = await handleLifecycleAppAction(action, args, ctx)
  if (lifeRes) return finalizeAction(lifeRes)

  const wfRes = await handleWorkflowAppAction(action, args, ctx)
  if (wfRes) return finalizeAction(wfRes)

  const intRes = handleIntegrationsAppAction(action, args, ctx)
  if (intRes) return finalizeAction(intRes)

  const knowRes = handleKnowledgeAppAction(action, args, ctx)
  if (knowRes) return finalizeAction(knowRes)

  const memRes = await handleMemoryHubAppAction(action, args, ctx)
  if (memRes) return finalizeAction(memRes)

  const promptRes = handlePromptLibraryAppAction(action, args, ctx)
  if (promptRes) return finalizeAction(promptRes)

  const contentWechatRes = handleContentWechatAndPromptAction(action, args, ctx)
  if (contentWechatRes) return finalizeAction(contentWechatRes)

  const contentJobRes = handleContentJobAndApprovalAction(action, args, ctx)
  if (contentJobRes) return finalizeAction(contentJobRes)

  const contentCfgRes = await handleContentStudioConfigAndPublishAction(action, args, ctx)
  if (contentCfgRes) return finalizeAction(contentCfgRes)

  const canvasComfyRes = await handleCanvasPoseComfyAction(action, args, ctx)
  if (canvasComfyRes) return finalizeAction(canvasComfyRes)

  const overviewRes = handleOverviewDietPlaybookAction(action, args, ctx)
  if (overviewRes) return finalizeAction(overviewRes)

  const imHubRes = await handleImHubAppAction(action, args, ctx)
  if (imHubRes) return finalizeAction(imHubRes)

  const wsRes = handleWorkspaceAppAction(action, args, ctx)
  if (wsRes) return finalizeAction(wsRes)

  const skillHubRes = await handleSkillHubAppAction(action, args, ctx)
  if (skillHubRes) return finalizeAction(skillHubRes)

  const cloudSyncRes = await handleCloudSyncAppAction(action, args, ctx)
  if (cloudSyncRes) return finalizeAction(cloudSyncRes)

  const editorialRes = handleEditorialAppAction(action, args, ctx)
  if (editorialRes) return finalizeAction(editorialRes)

  const learningRes = await handleLearningDistillationAppAction(action, args, ctx)
  if (learningRes) return finalizeAction(learningRes)

  const securityCenterRes = handleSecurityCenterAppAction(action, args, {
    homeDir,
    projectDir: ctx.workspaceDir ?? ctx.projectDir,
    scaleDir: ctx.scaleDir,
  })
  if (securityCenterRes) return finalizeAction(securityCenterRes)

  const vaultAcademyRes = tryHandleVaultAndAcademyAction(action, args, {
    homeDir,
    activeDir: resolveActiveWorkspaceDir(ctx.workspaceDir ?? ctx.projectDir, homeDir),
    scaleDir: ctx.scaleDir,
    refreshState: () => collectScaleAppState({ ...ctx, slim: true }),
  })
  if (vaultAcademyRes) return finalizeAction(vaultAcademyRes)

  if (action === 'diagnose_health') {
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, homeDir)
    const health = diagnoseGovernanceHealth({ homeDir, projectDir: activeDir, scanWorkspaceDiff: true })
    return { ok: true, action, health, state: collectScaleAppState({ ...ctx, scanWorkspaceDiff: true }) }
  }
  if (action === 'preview_self_heal') {
    const checkIds = Array.isArray(args.checkIds) ? args.checkIds.map(String).filter(Boolean) : undefined
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, homeDir)
    const preview = previewSelfHealPlan({ homeDir, projectDir: activeDir, checkIds })
    return { ok: true, action, preview, state: collectScaleAppState(ctx) }
  }
  if (action === 'run_self_heal') {
    const checkIds = Array.isArray(args.checkIds) ? args.checkIds.map(String).filter(Boolean) : undefined
    const activeDir = resolveActiveWorkspaceDir(ctx.projectDir, homeDir)
    const healResult = runGovernanceSelfHeal({ homeDir, projectDir: activeDir, checkIds })
    return { ok: healResult.ok, action, healResult, state: collectScaleAppState(ctx) }
  }
  if (action === 'promote_observation') {
    const ruleId = optionalTrimmedString(args.ruleId)
    const message = optionalTrimmedString(args.observationMessage) ?? optionalTrimmedString(args.guidance)
    if (!ruleId || !message) throw new Error('ruleId and observationMessage are required')
    const candidate = promoteObservationToCandidate({
      homeDir,
      ruleId,
      message,
      category: optionalTrimmedString(args.category),
      severity: parseRuleSeverity(args.severity),
      file: optionalTrimmedString(args.file),
      evidenceRef: optionalTrimmedString(args.evidenceRef),
    })
    return { ok: true, action, candidate, state: collectScaleAppState(ctx) }
  }
  if (action === 'set_workspace') {
    if (!requestedDir) throw new Error('projectDir is required')
    const recentDirs = rememberWorkspaceDir(requestedDir, homeDir)
    const workspace = registerWorkspace({ projectDir: requestedDir, activate: true, homeDir })
    return {
      ok: true,
      action,
      recentDirs,
      workspace,
      state: collectScaleAppState({ ...ctx, workspaceDir: workspace.projectDir, scanWorkspaceDiff: true }),
    }
  }
  if (action === 'scan_workspace') {
    const state = collectScaleAppState({ ...ctx, scanWorkspaceDiff: true })
    const findings: CraftsmanshipFinding[] = state.workspace.findings
    return { ok: true, action, findingsCount: findings.length, findings, state }
  }
  if (action === 'open_browser') {
    const launched = executeScaleOpenDashboard(
      { page: optionalTrimmedString(args.page) ?? 'agents', openBrowser: true },
      options,
    )
    return { action, ...launched }
  }
  if (action === 'open_external_url') {
    const url = optionalTrimmedString(args.url)
    if (!url) throw new Error('url is required')
    const external = await openSafeExternalUrl(url)
    return { ok: external.ok, action, external }
  }
  throw new Error(`Unknown app action: ${action}`)
}

function resolveCompiledStudioHtmlPath(): string | null {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(here, '../ui/dashboard.html'),
    resolve(resolveScalePackageRoot(), 'dist', 'plugin-bundle', 'dashboard-app.html'),
  ]
  for (const path of candidates) {
    if (existsSync(path)) return path
  }
  return null
}

/**
 * 渲染遵循 SEP-1865 MCP Apps 协议的单文件全功能 HTML 治理控制台，优先加载编译后的模块化 Studio 单文件包。
 */
export function renderScaleDashboardMcpAppHtml(snapshot: ScaleDashboardAppSnapshot): string {
  const compiledPath = resolveCompiledStudioHtmlPath()
  const liveState = collectScaleAppState({
    projectDir: snapshot.projectDir,
    scaleDir: snapshot.scaleDir,
    artifactCount: snapshot.artifactCount,
    eventCount: snapshot.eventCount,
  })
  const safeSnapshotJson = JSON.stringify({
    ...liveState,
    serviceStatus: snapshot.serviceStatus ?? 'embedded-ready',
  }).replace(/<\//g, '<\\/')

  if (compiledPath) {
    const template = readFileSync(compiledPath, 'utf-8')
    const scriptTag = `<script id="scale-initial-snapshot" type="application/json">${safeSnapshotJson}</script>`
    if (template.includes('<!--SCALE_INITIAL_SNAPSHOT-->')) {
      return template.replace('<!--SCALE_INITIAL_SNAPSHOT-->', scriptTag)
    }
    return template.replace('</body>', `${scriptTag}\n</body>`)
  }

  return renderFallbackMcpAppHtml(snapshot, safeSnapshotJson)
}

function renderFallbackMcpAppHtml(snapshot: ScaleDashboardAppSnapshot, safeSnapshotJson: string): string {
  const initialUrl = safeHttpUrl(snapshot.dashboardUrl) ?? 'http://127.0.0.1:3210/#agents'
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>SCALE Governance Dashboard</title>
  <style>
    body { margin: 0; padding: 16px; font-family: system-ui, sans-serif; background: var(--color-background-primary, #0d1117); color: var(--color-text-primary, #e6edf3); }
    .card { border: 1px solid var(--color-border-primary, #30363d); border-radius: 10px; padding: 16px; background: var(--color-background-secondary, #161b22); }
    .btn { padding: 6px 12px; border-radius: 6px; border: 1px solid var(--color-border-primary, #30363d); background: transparent; color: inherit; cursor: pointer; margin-right: 6px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>SCALE Governance Dashboard</h1>
    <p id="status">正在连接 SEP-1865 宿主...</p>
    <div>
      <button class="btn" data-page="agents">Agents</button>
      <button class="btn" data-page="standards">Standards</button>
      <button class="btn" data-page="shadow-replay">Shadow Replay</button>
      <a class="btn" id="open-browser-btn" href="${escapeHtml(initialUrl)}" target="_blank" rel="noopener noreferrer">Browser</a>
    </div>
  </div>
  <script id="scale-initial-snapshot" type="application/json">${safeSnapshotJson}</script>
  <script>
    (function () {
      var seq = 1;
      function post(msg) { if (window.parent && window.parent !== window) window.parent.postMessage(msg, '*'); }
      window.addEventListener('message', function (ev) {
        var msg = ev && ev.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ping' && msg.id !== undefined) post({ jsonrpc: '2.0', id: msg.id, result: {} });
        if (msg.method === 'ui/notifications/tool-result' && msg.params) {
          document.getElementById('status').textContent = 'Ready';
        }
        if (msg.id === 'init-1') {
          post({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
          post({ jsonrpc: '2.0', id: 's-' + (seq++), method: 'tools/call', params: { name: 'scale_app_state', arguments: {} } });
          post({ jsonrpc: '2.0', id: 's-' + (seq++), method: 'tools/call', params: { name: 'scale_stats', arguments: {} } });
        }
      });
      if (window.parent && window.parent !== window) {
        post({ jsonrpc: '2.0', id: 'init-1', method: 'ui/initialize', params: { protocolVersion: '2026-01-26', appInfo: { name: 'SCALE Governance Dashboard', version: '${escapeHtml(SCALE_ENGINE_VERSION)}' }, appCapabilities: {} } });
      }
    })();
  </script>
</body>
</html>`
}

function parseRuleSeverity(value: unknown): RuleSeverity {
  const s = optionalTrimmedString(value)?.toLowerCase()
  if (s === 'warn' || s === 'off') return s
  return 'block'
}

function parseSourceArg(value: unknown): ScaleUpdateSource | undefined {
  const s = optionalTrimmedString(value)?.toLowerCase()
  return s === 'github-release' || s === 'npm' ? s : undefined
}

function parseChannelArg(value: unknown): ScaleUpdateChannel | undefined {
  const s = optionalTrimmedString(value)?.toLowerCase()
  return s === 'stable' || s === 'beta' ? s : undefined
}

function parseIntervalArg(value: unknown): ScaleCheckIntervalHours | undefined {
  const n = Number(value)
  return n === 6 || n === 24 || n === 168 ? n : undefined
}

function optionalTrimmedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function parsePortValue(value: unknown, fallback: number): number {
  const num = Number(value ?? fallback)
  return Number.isInteger(num) && num > 0 && num <= 65535 ? num : fallback
}

function safeHttpUrl(value: unknown): string | undefined {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim()) ? value.trim() : undefined
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
