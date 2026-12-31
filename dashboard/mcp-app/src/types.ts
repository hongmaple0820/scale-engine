import type {
  ChannelConfigEntry,
  ChannelDescriptor,
  ChannelKind,
  ImGovernancePolicy,
  ImOnboardingKit,
  ImOutboxReceipt,
  TelegramQrBindResult,
  TelegramQrPollResult,
} from '../../../src/shared/imTypes.js'
import type {
  ComfyUiProbeResult,
  ComfyUiRunResult,
  ComfyUiWorkflowTemplate,
  ContentProviderTestResult,
  ContentStudioSettingsSnapshot,
  DirectorShotItem,
  DiscoverModelsResult,
  SaveContentStudioSettingsInput,
  StudioDiagnosticEntry,
  WechatDraftPushResult,
  WechatFormattedArticle,
  WechatThemeId,
} from '../../../src/shared/contentStudioTypes.js'
import type { CanvasDocument } from '../../../src/shared/canvasTypes.js'
import type {
  ContextDietGrade,
  ContextDietItem,
  ContextDietRecommendation,
  ContextDietReport,
  StudioPlaybookItem,
} from '../../../src/shared/studioOverviewTypes.js'
import type {
  AgentHostId,
  AgentHostKind,
  DiscoveredHostWorkspace,
  HostDiscoverySnapshot,
  HostSessionSummary,
  HostWorkspaceGroup,
  HostWorkspaceSourceId,
} from '../../../src/shared/hostDiscoveryTypes.js'
import type {
  ComposedSkillWorkflow,
  SkillBatchUpdateResult,
  SkillDedupeResult,
  SkillHubQueryResult,
  SkillHubSummarySnapshot,
  SkillInstallJobRecord,
  SkillMarketInstallResult,
  SkillMarketPreview,
  SkillMarketSearchResult,
  SkillSyncResult,
  SkillTrashItem,
  SkillTrashRestoreResult,
  SkillUninstallPreviewResult,
  SkillUpdateCheckResult,
  SkillUpdatePolicy,
} from '../../../src/shared/skillHubTypes.js'
import type {
  CloudSyncDiffPreview,
  CloudSyncPortablePack,
  CloudSyncReport,
  CloudSyncStatusSnapshot,
} from '../../../src/shared/cloudSyncTypes.js'
import type {
  EditorialItem,
  EditorialSnapshot,
  IdentityAnchorItem,
} from '../../../src/shared/editorialTypes.js'
import type {
  LearningDistillationSnapshot,
  PromptDistillationApplyResult,
  PromptDistillationPlan,
  SkillDistillationApplyResult,
  SkillDistillationPlan,
} from '../../../src/shared/learningDistillationTypes.js'
import type {
  SecurityCenterSnapshot,
  SecurityDlpPreviewResult,
  SecurityExportReportResult,
  SecurityHealApplyView,
  SecurityHealPreviewView,
} from '../../../src/shared/securityCenterTypes.js'
import type { VaultAiPromptBundle, VaultCatalogEntryView, VaultHubSnapshot } from '../../../src/shared/vaultTypes.js'
import type { AcademyCoachPromptResult, AcademyLearningPath, AcademySnapshot, AcademyStudyCard } from '../../../src/shared/academyTypes.js'
export type * from '../../../src/shared/imTypes.js'
export type * from '../../../src/shared/contentStudioTypes.js'
export type * from '../../../src/shared/contentPresetsData.js'
export type * from '../../../src/shared/canvasTypes.js'
export type * from '../../../src/shared/hostDiscoveryTypes.js'
export type * from '../../../src/shared/skillHubTypes.js'
export * from '../../../src/shared/cloudSyncTypes.js'
export * from '../../../src/shared/editorialTypes.js'
export type * from '../../../src/shared/learningDistillationTypes.js'
export type * from '../../../src/shared/securityCenterTypes.js'
export * from '../../../src/shared/vaultTypes.js'
export * from '../../../src/shared/academyTypes.js'

export type PrimaryDomainId = 'home' | 'explorer' | 'content' | 'settings'
export type WorkspaceDomainId = PrimaryDomainId | 'delivery' | 'memory-prompts' | 'channels-governance'
export type ExplorerSubTab = 'documents' | 'memory' | 'prompts' | 'skills' | 'academy' | 'agentos' | 'workflow' | 'topology' | 'shield'
export type DeliverySubTab = 'documents' | 'agentos' | 'workflow' | 'topology' | 'shield'
export type MemoryPromptsSubTab = 'memory' | 'prompts'
export type ContentSubTab = 'pipeline' | 'canvas' | 'pose' | 'image' | 'comfyui' | 'video' | 'wechat' | 'audio'
export type SettingsSubTab = 'providers' | 'comfyui' | 'wechat' | 'sync' | 'vault' | 'security' | 'learning' | 'im' | 'sessions' | 'governance' | 'agents' | 'workspace'
export type LearningSubTab = 'switches' | 'skills' | 'prompts'
export type ChannelsGovernanceSubTab = 'channels' | 'sessions' | 'standards' | 'evolution' | 'agents' | 'workspace'
export type CommandSubTab = 'overview' | 'shield' | 'costs'
export type WorkSubTab = 'workflow' | 'agentos' | 'topology'
export type GovernanceSubTab = 'standards' | 'evolution' | 'agents' | 'workspace'
export type IntegrationsSubTab = 'sessions' | 'channels'
export type KnowledgeSubTab = 'memory' | 'documents' | 'prompts' | 'media'
export type StudioTabId = 'overview' | 'standards' | 'evolution' | 'agents' | 'workspace'

export type {
  AgentHostId,
  AgentHostKind,
  DiscoveredHostWorkspace,
  HostDiscoverySnapshot,
  HostSessionSummary,
  HostWorkspaceGroup,
  HostWorkspaceSourceId,
}

export interface RegisteredWorkspace {
  id: string
  name: string
  projectDir: string
  alias?: string
  memorySpace?: string
  defaultAgent?: string
  defaultChannelId?: string
  pinned?: boolean
  lastOpenedAt: string
  createdAt: string
}
export type SelfHealTier = 'L1' | 'L2' | 'L3'
export type RuleSeverity = 'block' | 'warn' | 'off'
export type CandidateStatus = 'pending-review' | 'shadow' | 'approved' | 'rejected'
export type ReviewDecision = 'approve' | 'edit-approve' | 'shadow' | 'reject'

export interface SelfHealCheckItem {
  id: string
  title: string
  tier: SelfHealTier
  status: 'ok' | 'warn' | 'error'
  summary: string
  autoHealable: boolean
  actionTab: StudioTabId
  details?: string[]
}

export interface GovernanceHealthReport {
  checkedAt: string
  score: number
  status: 'ok' | 'warn' | 'error'
  autoHealableCount: number
  autoHealedL1?: string[]
  checks: SelfHealCheckItem[]
}

export interface SelfHealPlanItem {
  id: string
  title: string
  tier: SelfHealTier
  status: 'ok' | 'warn' | 'error'
  summary: string
  effectSummary: string
  affectedAgents?: string[]
}

export interface SelfHealPlanPreview {
  beforeScore: number
  estimatedAfterScore: number
  currentChecks: SelfHealCheckItem[]
  planItems: SelfHealPlanItem[]
  agentsToSync: string[]
  requiresManualReview: SelfHealCheckItem[]
}

export interface CraftsmanshipFinding {
  ruleId: string
  severity: 'block' | 'warn'
  file?: string
  line?: number
  message: string
  optionA: string
  optionB: string
}

export interface CustomRuleEntry {
  id: string
  title: string
  category: string
  severity: RuleSeverity
  guidance: string
  pattern?: string
  enabled: boolean
  updatedAt: string
}

export interface BuiltinGateState {
  id: string
  title: string
  stage: 'PreToolUse' | 'Stop'
  defaultSeverity: 'block' | 'warn'
  severity: RuleSeverity
  enabled: boolean
}

export interface EvolutionCandidate {
  id: string
  title: string
  category: string
  severity: RuleSeverity
  proposedRuleText: string
  pattern?: string
  source: string
  evidence: string[]
  hitCount: number
  status: CandidateStatus
  createdAt: string
  updatedAt: string
}

export interface EvolutionAuditEntry {
  auditId: string
  timestamp: string
  action: 'review' | 'rollback'
  candidateId?: string
  decision?: ReviewDecision
  reviewer: string
  rationale: string
}

export interface AgentLiveStatus {
  id: string
  displayName: string
  detected: boolean
  detectedDir: string | null
  installed: boolean
  globalRulePath: string
  uiPanelMode: string
  uiPanelLabel: string
  uiOpenHint: string
  capabilities: {
    rules: boolean
    hooks: boolean
    mcp: boolean
    pluginBundle: boolean
    sidecar: boolean
  }
}

export type PluginRuntimeMode = 'shared' | 'portable'

export interface SharedKernelHealthSnapshot {
  healthy: boolean
  pointerPath: string
  version: string | null
  packageRoot: string | null
  issues: string[]
}

export interface PlatformPluginStatusItem {
  id: string
  displayName: string
  distributionKind: 'directory-zip' | 'npm-and-zip'
  npmPackageName?: string
  detected: boolean
  installed: boolean
  drifted: boolean
  driftReasons: string[]
  installedVersion: string | null
  availableVersion: string
  mode: PluginRuntimeMode | null
  installDir: string
  restartRequired: boolean
  connectHint: string
}

export interface PluginFleetStatusSnapshot {
  checkedAt: string
  availableVersion: string
  kernel: SharedKernelHealthSnapshot
  platforms: PlatformPluginStatusItem[]
  summary: {
    total: number
    detected: number
    installed: number
    drifted: number
  }
}

export interface PluginUninstallResultItem {
  mode: 'dry-run' | 'apply'
  platform: string
  pluginDir: string
  wasInstalled: boolean
  removed: boolean
  hostDisconnected: boolean
  kernelPurged: boolean
  userDataPreserved: boolean
  preservedPaths: string[]
  message: string
}

export interface UpdatePolicy {
  version: 1
  autoCheck: boolean
  autoApply: boolean
  channel: 'stable' | 'beta'
  checkIntervalHours: 6 | 24 | 168
  source?: 'npm' | 'github-release'
  lastCheckedAt?: string
  latestVersion?: string
  releaseUrl?: string
  lastAppliedAt?: string
  lastError?: string
}

export interface LifecycleAuditItem {
  auditId: string
  timestamp: string
  action: string
  target: string
  outcome: 'ok' | 'blocked' | 'error'
  detail: string
}

export interface StandardObservation {
  id: string
  timestamp: string
  ruleId: string
  category: string
  sessionId?: string
  projectDir?: string
  summary: string
  evidenceRef?: string
  blocked?: boolean
}

export interface ShieldRuleHitSummary {
  ruleId: string
  category: string
  count: number
  lastSeenAt: string
  latestSummary: string
}

export interface ObservationTrendPoint {
  date: string
  count: number
}

export interface CommandCenterSnapshot {
  generatedAt: string
  observations: StandardObservation[]
  totalObservations: number
  ruleHitSummary: ShieldRuleHitSummary[]
  observationTrend: ObservationTrendPoint[]
  metrics: {
    sinceDays: number
    taskMetrics: {
      total: number
      firstPassRate: number
      averageFixIterations: number
      recentTasks: number
      recentFirstPassRate: number
    }
    gateFailures: {
      total: number
      failed: number
      byGate: Record<string, number>
    }
    commandRuns: {
      total: number
      passed: number
      failed: number
      rawEstimatedTokens: number
      compressedEstimatedTokens: number
      savedEstimatedTokens: number
    }
    modelUsage: {
      totalRecords: number
      totalInputTokens: number
      totalOutputTokens: number
      totalTokens: number
      cacheSavingsTokens: number
      estimatedCostUsd?: number
    }
  }
}

export interface WorkflowArtifactItem {
  id: string
  type: string
  title: string
  status: string
  version: number
  updatedAt: number
  availableTransitions: string[]
  contentRef?: string
  payload?: Record<string, unknown>
  tags?: string[]
  createdAt?: number
  statusHistory?: Array<{ from: string; to: string; timestamp: number; reason?: string }>
}

export interface AgentOsTaskItem {
  taskId: string
  name: string
  objective: string
  level: 'S' | 'M' | 'L' | 'CRITICAL'
  status: string
  files: string[]
  updatedAt: string
}

export interface TopologyViewNode {
  id: string
  label: string
  layer: string
  kind: string
  degree: number
}

export interface TopologyViewEdge {
  from: string
  to: string
  label?: string
}

export interface WorkflowSnapshot {
  generatedAt: string
  artifacts: WorkflowArtifactItem[]
  tasks: AgentOsTaskItem[]
  taskCounts: {
    total: number
    running: number
    completed: number
    blocked: number
  }
  coordination: {
    activeSessions: number
    activeTasks: Array<{ sessionId: string; taskId: string; status: string }>
    fileOverlaps: Array<{ file: string; risk: string; suggestion: string }>
    conflicts: Array<{ id: string; file: string; sessions: string[]; resolution: string }>
    recommendations: string[]
  }
  topology: {
    source: 'codegraph' | 'coordination' | 'empty'
    nodes: TopologyViewNode[]
    edges: TopologyViewEdge[]
    totalNodes: number
    totalEdges: number
  }
}

export interface AgentControlSessionSummary {
  sessionId: string
  name: string
  platformId: string
  modelId: string
  mode: 'dry-run' | 'interactive' | 'live-guarded'
  localExecutor?: boolean
  status: string
  messageCount: number
  pendingCount: number
}

export interface AgentControlMessageRecord {
  id: string
  sessionId: string
  direction: string
  text: string
  status: string
  createdAt: number
}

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

export interface IntegrationsSnapshot {
  generatedAt: string
  sessions: AgentControlSessionSummary[]
  recentMessages: AgentControlMessageRecord[]
  modelOptions: Array<{ id: string; label: string; provider: string; tier: string }>
  feishuRoutes: FeishuRouteItem[]
  feishuCliAvailable: boolean
  feishuReadiness: { ready: boolean; blockers: string[] }
  bridges: Array<{ bridgeId: string; name: string; kind: string; status: string; endpoint?: string }>
  checks: Array<{ id: string; title: string; status: 'ok' | 'warn' | 'error'; summary: string; autoHealable: boolean }>
}

export type { ContextDietGrade, ContextDietItem, ContextDietRecommendation, ContextDietReport, StudioPlaybookItem }

export interface ImScenarioConfig {
  remoteCodingControl: boolean
  approvalCards: boolean
  contentCreationTrigger: boolean
  chatMemoryCapture: boolean
  dailyGovernanceDigest: boolean
  projectRouteIsolation: boolean
}

export interface DailyGovernanceDigest {
  generatedAt: string
  projectDir: string | null
  projectName: string
  healthScore: number
  healthStatus: string
  totalObservations: number
  recentRuleHits: Array<{ ruleId: string; count: number }>
  taskSummary: { total: number; running: number; completed: number; blocked: number }
  pendingCandidatesCount: number
  markdown: string
}

export interface ImHubSnapshot {
  feishuAuth: { cliAvailable: boolean; state: 'pending' | 'authorized' | 'expired' | 'cli-missing'; identity?: string; tenantName?: string }
  descriptors: ChannelDescriptor[]
  channels: ChannelConfigEntry[]
  scenarios: ImScenarioConfig
  governance?: ImGovernancePolicy
  outbox?: ImOutboxReceipt[]
  dailyDigest: DailyGovernanceDigest | null
}

export type ContentTrack = 'image' | 'video' | 'storyboard' | 'speech' | 'music'
export type WechatPromptStage = 'topic' | 'write' | 'review' | 'visual' | 'publish' | 'rewrite' | 'stats' | 'style' | 'learn' | 'full'

export interface ContentSkillProbe {
  id: string
  installed: boolean
  source: 'project' | 'agents' | 'gemini' | null
  rootDir: string | null
  skillMdPath: string | null
}

export interface WechatDraftSummary {
  path: string
  name: string
  bytes: number
  updatedAt: string
  title?: string
}

export interface WechatDraftContent extends WechatDraftSummary {
  content: string
}

export interface ContentProviderInfo {
  id: string
  name?: string
  kind?: string
  enabled: boolean
  configured?: boolean
  envHints: string[]
  reason?: string
}

export interface ContentStudioJobPreview {
  assetId: string
  kind: 'video' | 'audio' | 'image' | 'other'
  path: string
  bytes: number
  assetRef: string | null
  previewUrl: string
}

export interface ContentStudioJobItem {
  id: string
  projectId: string
  track: ContentTrack | 'export'
  jobType: string
  status: string
  prompt?: string
  providerId?: string
  createdAt: string
  updatedAt: string
  cost?: { estimatedCny: number | null; reservedCny: number; actualCny?: number | null }
  approval?: { approvalId: string; status: string }
  previews: ContentStudioJobPreview[]
  previewUrl: string | null
  musicMeta?: { enabled: boolean; configured: boolean; message: string; experimental: boolean }
  error?: { code: string; message: string; retryable?: boolean }
}

export interface ContentTemplateDefinition {
  id: string
  name: string
  description: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  durationSeconds?: number
}

export interface ContentApprovalRecord {
  id: string
  taskId: string
  status: 'pending' | 'approved' | 'rejected'
  reason?: string
  estimatedCny?: number | null
  createdAt: string
}

export interface ContentStudioSnapshot {
  generatedAt: string
  wechat: {
    installedSkills: ContentSkillProbe[]
    missingSkills: string[]
    totalSkills: number
    drafts: WechatDraftSummary[]
  }
  motionSkills: ContentSkillProbe[]
  providers: ContentProviderInfo[]
  templates: readonly ContentTemplateDefinition[]
  budget: { day: string; budgetCny: number; spentCny: number; remainingCny: number }
  approvals: ContentApprovalRecord[]
  jobs: ContentStudioJobItem[]
  settings?: ContentStudioSettingsSnapshot
  diagnostics?: StudioDiagnosticEntry[]
  editorial?: EditorialSnapshot
}

export interface ContentAgentPromptResult {
  skill: string
  stage: string
  prompt: string
  checklist: string[]
  constraints: string[]
}

export interface ContentCostEstimate {
  estimatedCny: number | null
  currency?: string
  requiresApproval?: boolean
  reason?: string
}

export interface StudioAppState {
  version: string
  projectDir: string
  scaleDir: string
  artifactCount: number
  eventCount: number
  dashboardUrl: string
  installMode: 'npm-global' | 'npm-link-dev' | 'npx-ephemeral'
  serviceStatus?: string
  workspace: {
    activeDir: string | null
    recentDirs: string[]
    isPluginCwdFallback: boolean
    artifactCount: number
    eventCount: number
    gitAvailable: boolean
    findings: CraftsmanshipFinding[]
    workspaces?: RegisteredWorkspace[]
    activeWorkspace?: RegisteredWorkspace | null
    discoveredWorkspaces?: DiscoveredHostWorkspace[]
    hostDiscovery?: HostDiscoverySnapshot
  }
  health: GovernanceHealthReport
  standards: {
    customRulesCount: number
    enabledCustomRulesCount: number
    disabledRulesCount: number
    pendingCandidatesCount: number
    modulesCount: number
    constitution: { path: string; bytes: number; content: string }
    modules: Array<{ id: string; fileName: string; bytes: number; content: string }>
    builtinGates: BuiltinGateState[]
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
  agents: AgentLiveStatus[]
  pluginFleet?: PluginFleetStatusSnapshot
  update: {
    policy: UpdatePolicy
    recentAudits: LifecycleAuditItem[]
  }
  commandCenter: CommandCenterSnapshot
  workflow: WorkflowSnapshot
  integrations: IntegrationsSnapshot & { imHub?: ImHubSnapshot }
  knowledge: KnowledgeStudioSnapshot
  contentStudio?: ContentStudioSnapshot
  imHub?: ImHubSnapshot
  contextDiet?: ContextDietReport
  playbooks?: StudioPlaybookItem[]
  skillHub?: SkillHubSummarySnapshot
  cloudSync?: CloudSyncStatusSnapshot
  learningDistillation?: LearningDistillationSnapshot
  securityCenter?: SecurityCenterSnapshot
  vaultHub?: VaultHubSnapshot
  academy?: AcademySnapshot
}

export interface KnowledgeMemoryItem {
  id: string
  type: string
  layer: string
  title: string
  summary: string
  status: string
  confidence: number
  updatedAt: string
}

export type PreviewDocumentKind =
  | 'markdown'
  | 'json'
  | 'yaml'
  | 'csv'
  | 'html'
  | 'svg'
  | 'diff'
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'code'
  | 'text'

export type ProjectDocGroup = 'root' | 'docs' | 'assets' | 'reports' | 'content'

export type AssetDispatchTarget = 'canvas' | 'image-ref' | 'comfyui-ref' | 'wechat-cover' | 'video-first-frame'

export interface CrossModuleAssetPayload {
  id: string
  path?: string
  name: string
  dataUri?: string
  kind?: PreviewDocumentKind | 'pose'
  target: AssetDispatchTarget
}

export interface ProjectDocItem {
  path: string
  name: string
  bytes: number
  group: ProjectDocGroup
  kind?: PreviewDocumentKind
}

export interface ProjectDocTreeNode {
  id: string
  name: string
  path: string
  kind: 'dir' | 'file'
  group: ProjectDocGroup
  bytes?: number
  children?: ProjectDocTreeNode[]
}

export interface ProjectDocTreeGroup {
  id: ProjectDocGroup
  label: string
  rootPath: string
  count: number
  items: ProjectDocItem[]
  nodes: ProjectDocTreeNode[]
}

export type MemoryProviderKind =
  | 'memloom'
  | 'scale-brain'
  | 'gbrain'
  | 'hrain'
  | 'hindsight'
  | 'mem0'
  | 'custom-http'

export interface MemoryHubProviderState {
  id: string
  kind: MemoryProviderKind
  name: string
  badge: string
  enabled: boolean
  available: boolean
  priority: number
  orderIndex: number
  isPrimary: boolean
  endpoint?: string
  apiKeyEnv?: string
  apiKeyConfigured?: boolean
  detectedPaths: string[]
  memorySpace?: string
  itemCount: number
  reason: string
  capabilities: string[]
}

export interface MemoryHubSnapshot {
  generatedAt: string
  projectDir: string | null
  memorySpace: string
  configPath: string | null
  memloomDetected: boolean
  memloomCliAvailable: boolean
  memloomPaths: string[]
  providers: MemoryHubProviderState[]
  availableCount: number
}

export interface MemoryHubRecallItem {
  provider: string
  providerKind: MemoryProviderKind
  providerBadge: string
  id: string
  title: string
  summary: string
  score: number
  confidence: number
  latencyMs: number
  memorySpace?: string
  evidencePaths: string[]
  sourceUrl?: string
}

export interface MemoryHubRecallReport {
  ok: boolean
  query: string
  projectDir: string | null
  memorySpace: string
  generatedAt: string
  totalLatencyMs: number
  providerMetrics: Array<{
    providerId: string
    providerBadge: string
    available: boolean
    hitCount: number
    latencyMs: number
    error?: string
  }>
  items: MemoryHubRecallItem[]
  tokenSavings: {
    naiveContextTokens: number
    recalledTokens: number
    savedTokens: number
    reductionPercent: number
  }
  warnings: string[]
}

export type PromptDomain = 'engineering' | 'specialist' | 'content' | 'pstack'

export interface PromptTelemetrySummary {
  uses: number
  copies: number
  dispatches: number
  verifiedPasses: number
  verifiedFails: number
  passRate: number | null
  lastUsedAt?: string
}

export interface UnifiedPromptItem {
  id: string
  title: string
  description: string
  domain: PromptDomain
  source: 'builtin' | 'global' | 'project'
  category: string
  template: string
  variables: string[]
  tags: string[]
  suggestedSkills: string[]
  estimatedTime: string
  favorite: boolean
  forkedFrom?: string
  updatedAt?: string
  telemetry?: PromptTelemetrySummary
}

export interface UnifiedPromptLibrarySnapshot {
  generatedAt: string
  items: UnifiedPromptItem[]
  counts: {
    total: number
    engineering: number
    specialist: number
    content: number
    pstack?: number
    globalCustom: number
    projectCustom: number
    favorites: number
  }
}

export interface PstackProofContract {
  goal: string
  nonGoals: string[]
  domainAnchors: string[]
  verificationCommands: string[]
  baselineMetrics: string[]
  screenshotTargets: string[]
  redlines: string[]
}

export interface PstackAlignResult {
  originalPrompt: string
  language: 'zh' | 'en'
  restatement: { goal: string; coreContradiction: string; nonGoals: string }
  ambiguity: { score: number; blocked: boolean; requiresQuestioning: boolean; shouldProceed: boolean }
  answeredCount: number
  remainingCount: number
  questionIndex?: number
  totalQuestions?: number
  progressPct?: number
  readyToDispatch: boolean
  nextQuestion: {
    id: string
    dimension: string
    question: string
    defaultOptionId: string
    options: Array<{ id: string; label: string; explanation: string; recommended?: boolean }>
  } | null
  decisions: Array<{ id: string; answer: string }>
  proofContract: PstackProofContract
  alignedPrompt: string
}

export interface PstackReframeResult {
  originalPrompt: string
  detectedDomain: string
  language: 'zh' | 'en'
  terms: Array<{
    term: string
    plainExplanation: string
    architecturalImpact: 'high' | 'medium' | 'low'
    whenToUse: string
    tradeoff: string
  }>
  reframedPrompt: string
}

export interface PstackSharpenResult {
  originalPrompt: string
  language: 'zh' | 'en'
  sprawlDetected: boolean
  sprawlSignals: string[]
  antiPatchWarnings: string[]
  primaryBottleneck: string
  deferredScope: string[]
  rootCauseDirective: string
  proofContract: PstackProofContract
  sharpenedPrompt: string
}

export interface PstackBroSummary {
  generatedAt: string
  branch: string
  dirtyFilesCount: number
  dirtySample: string[]
  activeTasks: Array<{ id: string; name: string; phase: string; status: string }>
  activeSessionsCount?: number
  pendingMessagesCount?: number
  blockers: string[]
  decisionsNeeded: Array<{
    id: string
    title: string
    context: string
    optionA: string
    optionB: string
    recommended: 'A' | 'B'
  }>
  headline: string
  plainTextSummary: string
}

export interface PstackArenaPlan {
  arenaId: string
  goal: string
  cwd: string
  verifyCommands: string[]
  candidates: Array<{ id: string; label: string; approach: string; worktreePath: string; branchName: string }>
  cleanupCommands: string[]
}

export interface PstackRulesAuditReport {
  cwd: string
  tokenBudget: number
  residentRuleTokens: number
  withinBudget: boolean
  residentFiles: Array<{ path: string; bytes: number; tokens: number; kind: string }>
  duplicateSkills: Array<{ canonical: string; duplicate: string; reason: string }>
  stackMismatches: Array<{ path: string; finding: string }>
  optionalReferenceMatches?: Array<{ path: string; finding: string }>
  shieldCandidates: Array<{ sourcePath: string; ruleSummary: string; targetGate: string }>
  recommendations: string[]
}

export interface PstackShieldSnippet {
  id: string
  targetGate: string
  summary: string
  snippet: string
}

export interface KnowledgeStudioSnapshot {
  generatedAt: string
  memory: {
    available: boolean
    totalNodes: number
    nodes: KnowledgeMemoryItem[]
    providers: Array<{ id: string; available: boolean; summary: string }>
  }
  memoryHub?: MemoryHubSnapshot
  documents: ProjectDocItem[]
  docTree?: ProjectDocTreeGroup[]
  prompts: {
    templates: Array<{ id: string; phase: string; name: string; description: string }>
    vibeTemplatesCount: number
    vibePacksCount: number
  }
  promptLibrary?: UnifiedPromptLibrarySnapshot
  media: {
    jobsCount: number
    templatesCount: number
    providers: Array<{ id: string; enabled: boolean }>
    jobs: Array<{ id: string; type: string; status: string; taskId?: string; updatedAt?: string }>
  }
}

export interface AppActionResponse {
  ok?: boolean
  action?: string
  state?: StudioAppState
  summary?: string
  error?: string
  preview?: SelfHealPlanPreview
  document?: {
    path: string
    content?: string
    bytes: number
    kind?: PreviewDocumentKind
    mimeType?: string
    dataUri?: string
    inlineImages?: Record<string, string>
    truncated?: boolean
    editable?: boolean
  }
  discoveredWorkspaces?: DiscoveredHostWorkspace[]
  hostDiscovery?: HostDiscoverySnapshot
  external?: { ok: boolean; url: string; opened: boolean; message: string }
  governance?: ImGovernancePolicy
  receipt?: ImOutboxReceipt
  draft?: WechatDraftContent | WechatDraftSummary
  promptResult?: ContentAgentPromptResult
  estimate?: ContentCostEstimate
  job?: ContentStudioJobItem
  jobs?: ContentStudioJobItem[]
  settings?: ContentStudioSettingsSnapshot
  providerTest?: ContentProviderTestResult
  discoveredModels?: DiscoverModelsResult
  enhancedPrompt?: { enhancedPrompt: string; addedElements: string[] }
  wechatPreview?: WechatFormattedArticle
  wechatPush?: WechatDraftPushResult
  directorShots?: DirectorShotItem[]
  canvas?: CanvasDocument
  canvasList?: Array<{ id: string; title: string; updatedAt: string; nodeCount: number }>
  customPoses?: import('../../../src/shared/canvasTypes.js').CustomPosePreset[]
  asset?: { path: string; bytes: number }
  comfyTemplates?: ComfyUiWorkflowTemplate[]
  comfyProbe?: ComfyUiProbeResult
  comfyRun?: ComfyUiRunResult
  contextDiet?: ContextDietReport
  playbooks?: StudioPlaybookItem[]
  recallReport?: MemoryHubRecallReport
  qr?: {
    ok: boolean
    state: 'pending' | 'authorized' | 'expired' | 'cli-missing'
    loginUrl?: string
    qrSvg: string
    qrMatrix?: boolean[][]
    expiresInSeconds?: number
    command?: string
    message: string
  }
  authStatus?: {
    ok: boolean
    state: 'pending' | 'authorized' | 'expired' | 'cli-missing'
    identity?: string
    tenantName?: string
    expiresAt?: string
    message: string
  }
  chats?: Array<{ chatId: string; name: string; memberCount?: number }>
  channel?: ChannelConfigEntry
  onboardingKit?: ImOnboardingKit
  telegramQr?: TelegramQrBindResult
  telegramPoll?: TelegramQrPollResult
  dispatch?: { ok: boolean; dryRun?: boolean; message?: string; summary?: string }
  scenarios?: ImScenarioConfig
  digest?: DailyGovernanceDigest
  launch?: {
    ok: boolean
    available: boolean
    launched: boolean
    mode?: string
    command?: string
    detectedPaths?: string[]
    message?: string
  }
  optimization?: {
    optimizedPrompt: string
    language: string
    intent: { type: string; summary: string }
    quality: { score: number; missingInfo: string[]; improvements: string[] }
    proofContract?: PstackProofContract
  }
  alignResult?: PstackAlignResult
  reframeResult?: PstackReframeResult
  sharpenResult?: PstackSharpenResult
  broSummary?: PstackBroSummary
  arenaPlan?: PstackArenaPlan
  arenaReport?: { winnerId: string | null; winnerLabel: string | null; markdownSummary: string }
  rulesAudit?: PstackRulesAuditReport
  shieldSnippets?: PstackShieldSnippet[]
  telemetry?: PromptTelemetrySummary
  healResult?: {
    beforeScore: number
    afterScore: number
    healedChecks: string[]
  }
  check?: {
    currentVersion: string
    latestVersion: string | null
    updateAvailable: boolean
    offline: boolean
    reason?: string
  }
  plan?: {
    targetAgents: string[]
    removals: Array<{ agentId: string; path: string; summary: string }>
    strips: Array<{ agentId: string; path: string; summary: string }>
    preservedUserItems: string[]
    postCommands: string[]
  }
  offlineResult?: {
    archiveKind: string
    version?: string
    sha256: string
    checksumVerified: boolean
    targetAgents: string[]
    installedFiles: number
  }
  pluginResult?: unknown
  pluginUpdate?: {
    mode: 'dry-run' | 'apply'
    kernelRefreshed: boolean
    kernelVersion: string
    updatedCount: number
  }
  pluginUninstall?: PluginUninstallResultItem
  skillHub?: SkillHubSummarySnapshot
  skillHubQuery?: SkillHubQueryResult
  cloudSync?: CloudSyncStatusSnapshot
  skillDetail?: { skill: { skillMdPath: string; sha256: string; lineCount: number; editable: boolean; platformLabel: string }; content: string }
  marketSearch?: SkillMarketSearchResult
  marketPreview?: SkillMarketPreview
  marketInstall?: SkillMarketInstallResult
  installJobs?: SkillInstallJobRecord[]
  diffPreview?: CloudSyncDiffPreview
  syncReport?: CloudSyncReport
  pack?: CloudSyncPortablePack
  editorial?: EditorialSnapshot
  editorialItem?: EditorialItem
  anchors?: IdentityAnchorItem[]
  composedWorkflow?: ComposedSkillWorkflow
  uninstallPreview?: SkillUninstallPreviewResult
  syncResult?: SkillSyncResult
  trashItems?: SkillTrashItem[]
  trashRestore?: SkillTrashRestoreResult
  dedupeResult?: SkillDedupeResult
  updateCheck?: SkillUpdateCheckResult
  batchUpdate?: SkillBatchUpdateResult
  updatePolicy?: SkillUpdatePolicy
  learningDistillation?: LearningDistillationSnapshot
  securityCenter?: SecurityCenterSnapshot
  dlpPreview?: SecurityDlpPreviewResult
  securityHealPreview?: SecurityHealPreviewView
  securityHealResult?: SecurityHealApplyView
  securityExport?: SecurityExportReportResult
  knowledge?: StudioAppState['knowledge']
  skillPlan?: SkillDistillationPlan
  skillApplyResult?: SkillDistillationApplyResult
  promptPlan?: PromptDistillationPlan
  promptApplyResult?: PromptDistillationApplyResult
  vaultItem?: VaultCatalogEntryView
  vaultPrompt?: VaultAiPromptBundle
  vaultRevealed?: { id: string; secret: string | null; secondarySecret: string | null }
  generatedSecret?: string
  academyPath?: AcademyLearningPath
  academyCard?: AcademyStudyCard
  academyCoachPrompt?: AcademyCoachPromptResult
  findingsCount?: number
  [key: string]: unknown
}
