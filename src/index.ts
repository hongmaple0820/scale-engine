// SCALE Engine v0.7.0 — Public API
// S · C · A · L · E: Scaffold · Control · Artifact · Learn · Evolve

// Core types
export * from './artifact/types.js'

// FSM
export { FSM, SpecFSM } from './artifact/fsm.js'

// FSM Agent Bridge (v0.7.0)
export { FSMAgentBridge } from './fsm/FSMAgentBridge.js'
export type { IFSMAgentBridge, FSMContextSnapshot } from './fsm/FSMAgentBridge.js'

// Artifact Store
export { InMemoryArtifactStore } from './artifact/store.js'
export type { IArtifactStore } from './artifact/store.js'

// Core Infrastructure
export { EventBus } from './core/eventBus.js'
export type { IEventBus } from './core/eventBus.js'
export { Container, container, createToken } from './core/container.js'
export { logger } from './core/logger.js'

// Task Engine
export { TaskEngine } from './tasks/TaskEngine.js'

// Knowledge Base
export { KnowledgeBase } from './knowledge/KnowledgeBase.js'
export { SQLiteKnowledgeBase } from './knowledge/SQLiteKnowledgeBase.js'
export { GraphifyKnowledgeBase } from './knowledge/GraphifyKnowledgeBase.js'
export { CerebrumManager } from './knowledge/CerebrumManager.js'
export type { CerebrumEntry, CerebrumHit } from './knowledge/CerebrumManager.js'
export type { IKnowledgeBase } from './knowledge/KnowledgeBase.js'

// Ubiquitous Language (mattpocock/skills style)
export { UbiquitousLanguageManager, createUbiquitousLanguageManager } from './knowledge/UbiquitousLanguageManager.js'
export type { IUbiquitousLanguageManager } from './knowledge/UbiquitousLanguageManager.js'

// Evolution
export { BehaviorTracker } from './evolution/BehaviorTracker.js'
export type { IBehaviorTracker, SessionMetrics, AutoEvolveConfig } from './evolution/BehaviorTracker.js'
export { LessonExtractor, RuleProposer, HookGenerator, EvolutionEngine } from './evolution/EvolutionEngine.js'
export { LessonValidator } from './evolution/LessonValidator.js'
export type { ILessonValidator, ValidationResult, GateResult } from './evolution/LessonValidator.js'
export { EvolutionEvaluator } from './evolution/EvolutionEvaluator.js'
export type { IEvolutionEvaluator, EvolutionMetrics, EvolutionSnapshot } from './evolution/EvolutionEvaluator.js'
export { AutoDefectCreator } from './evolution/AutoDefectCreator.js'
export type { IAutoDefectCreator, DefectPayload } from './evolution/AutoDefectCreator.js'
export * from './evolution/RuleMaturity.js'

// Skills System (v0.7.0)
export { SkillRegistry } from './skills/SkillRegistry.js'
export type { ISkillRegistry, SkillDefinition, SkillRecommendation } from './skills/SkillRegistry.js'
export { TriggerEngine } from './skills/TriggerEngine.js'
export { SkillExecutor } from './skills/SkillExecutor.js'
export type { ISkillExecutor } from './skills/SkillExecutor.js'
export { SkillDiscovery } from './skills/SkillDiscovery.js'
export {
  collectSkillHubRoots,
  scanUnifiedSkills,
  readUnifiedSkill,
  saveUnifiedSkill,
  toggleUnifiedSkill,
  syncSkillAcrossPlatforms,
  uninstallUnifiedSkill,
  invalidateSkillHubCache,
} from './skills/SkillHubManager.js'
export { SkillMarketClient, reconcileInstallState } from './skills/SkillMarketClient.js'
export { searchInstalledSkills, tokenizeBilingual } from './skills/SkillDynamicIndex.js'
export { composeSkillWorkflow, toPlaybookDraft, executeComposedWorkflow } from './skills/SkillComposer.js'
export { recordSkillOutcome, readSkillOutcomes, computeSkillOutcomeStats } from './skills/SkillOutcomeStore.js'
export * from './skills/SkillRepository.js'
export * from './prompts/PromptOptimizer.js'
export * from './prompts/VibeTemplateGallery.js'
export * from './agents/LeadershipPresets.js'

// Hooks System (v0.7.0)
export { HookGeneratorEnhanced, HookDeployer } from './hooks/index.js'
export type { HookTemplate, EnhancedHook, IHookGeneratorEnhanced, DeploymentResult, DeploymentStatus, IHookDeployer } from './hooks/index.js'

// Workflows (v0.7.0)
export { WorkflowExecutor } from './workflow/dag/WorkflowExecutor.js'
export type { IWorkflowExecutor, WorkflowSession } from './workflow/dag/WorkflowExecutor.js'
export { GateParser } from './workflow/dag/GateParser.js'
export type { IGateParser, GateExpression } from './workflow/dag/GateParser.js'

// Guardrails
export { Gateway } from './guardrails/Gateway.js'
export { ROLES, getRole, listRoles } from './guardrails/roles.js'
export {
  BruteRetryDetector, IdleToolDetector, BusyLoopDetector,
  PrematureDoneDetector, BlameShiftDetector,
} from './guardrails/detectors.js'
export {
  DangerousCommandDetector, SecretLeakDetector, RoleGateDetector, ScopeCreepDetector,
  BUILT_IN_ROLES,
} from './guardrails/advancedDetectors.js'
export {
  loadSecretLeakConfig,
  resolveSecretLeakRuleSeverity,
} from './guardrails/secretLeakConfig.js'
export type {
  SecretLeakProjectConfig,
  SecretLeakRuleId,
  SecretLeakRuleOverride,
  SecretLeakSeverity,
} from './guardrails/secretLeakConfig.js'
export * from './guardrails/DependencyAuditor.js'
export * from './guardrails/ActiveRedTeam.js'
export {
  DetectorStatisticsTracker,
  DetectorRegistry,
  AISlopDetector,
  HallucinationDetector,
  DuplicateEditDetector,
  EnhancedGatewayContext,
  ALL_ENHANCED_DETECTORS,
} from './guardrails/DetectorEnhanced.js'
export type {
  IDetectorStatisticsTracker,
  DetectorTriggerRecord,
  DetectorStatistics,
  DetectorConfig,
  IDetectorRegistry,
  IEnhancedGateway,
} from './guardrails/DetectorEnhanced.js'

// Context
export { ContextBuilder } from './context/ContextBuilder.js'
export * from './context/ContextCompiler.js'
export { ProjectAnatomy } from './context/ProjectAnatomy.js'
export type { AnatomyEntry } from './context/ProjectAnatomy.js'

// Orchestration
export { wireEffects } from './orchestrator/EffectsWiring.js'

// Tool Orchestration Governance
export * from './tools/index.js'
export * from './communication/index.js'
export * from './loops/LoopRegistry.js'
export * from './workflow/WorkflowGuidance.js'
export * from './workflow/WorkflowOpenTasks.js'
export * from './agents/AcpCollaboration.js'
export * from './agents/ExternalAgentCatalog.js'
export * from './product/index.js'

// Runtime Evidence Governance
export * from './runtime/index.js'

// Memory Fabric Context Packs
export * from './memory/index.js'

// Routing
export { ModelRouter, DEFAULT_MODELS } from './routing/ModelRouter.js'
export { PromptCachePolicy, resolvePromptCachePolicy, shouldCacheContextCategory } from './routing/PromptCachePolicy.js'
export type { PromptCachePolicyInput, PromptCachePolicyOptions, PromptCachePolicyResult, PromptCacheCandidate, PromptCacheProvider } from './routing/PromptCachePolicy.js'

// Adapters
export {
  ClaudeCodeAdapter,
  CodexAdapter,
  OpenCodeAdapter,
  CursorAdapter,
  GeminiAdapter,
  OpenClawAdapter,
  HermesAdapter,
  TraeAdapter,
  WorkBuddyAdapter,
  ZCodeAdapter,
  VSCAdapter,
  WarpAdapter,
  QCoderAdapter,
  DeepSeekTuiAdapter,
  AiderAdapter,
  WindsurfAdapter,
  KimiAdapter,
  DoubaoAdapter,
  KiroAdapter,
  QoderAdapter,
  JCodeAdapter,
  ClineAdapter,
  KiloCodeAdapter,
  AntigravityAdapter,
  createAdapter,
  SUPPORTED_AGENTS,
} from './adapters/index.js'
export type { IAgentAdapter, AdapterConfig, InitResult, SettingsJson, HookEntry } from './adapters/ClaudeCodeAdapter.js'

// Out-of-Scope Knowledge Base
export { OutOfScopeStore } from './workflow/OutOfScopeStore.js'
export type { OutOfScopeEntry } from './workflow/OutOfScopeStore.js'

// Workflow Presets
export {
  WORKFLOW_PRESETS,
  getWorkflowPreset,
  listWorkflowPresets,
  getPresetsByScenario,
  BASIC_DEV,
  TDD_DEV,
  BUG_FIX,
  SDD,
  CODE_REVIEW,
  SECURITY_AUDIT,
  RALPH_LOOP,
  RAPID_PROTO,
  MASSIVE_REFACTOR,
  PARALLEL_EXEC,
} from './workflow/dag/presets.js'

// Agents (Phase 1)
export {
  AgentManager,
  initializeAgentManager,
  registerAllAgents,
  ALL_AGENTS,
  AGENT_MANAGER_TOKEN,
} from './agents/index.js'
export type {
  IAgentManager,
  IAgent,
  AgentDefinition,
  AgentTaskContext,
  AgentResult,
  AgentCapability,
} from './agents/index.js'

// Shadow Replay evidence artifacts & closed-loop pipeline
export { canonicalizeShadowReplayJson, createShadowReplayArtifactManifest, verifyShadowReplayArtifactManifest, writeShadowReplayArtifact, verifyShadowReplayArtifactFile } from './evolution/ShadowReplayArtifact.js'
export type { ShadowReplayArtifactManifestV1, WriteShadowReplayArtifactOptions } from './evolution/ShadowReplayArtifact.js'
export { compareShadowReplayBaseline, evaluateFalsePositivesAcrossEvidence, isDockerAttestedManifest, verifyShadowReplayEvidenceArtifact } from './evolution/ShadowReplayEvaluator.js'
export type { FalsePositiveSummary, ShadowReplayAttestationTier, ShadowReplayComparison, VerifiedShadowReplayEvidence } from './evolution/ShadowReplayEvaluator.js'
export { LocalDryRunShadowReplayAdapter, ShadowReplayScheduler } from './evolution/ShadowReplayScheduler.js'
export type { ShadowReplayScheduledJob, ShadowReplayScheduledOutcome, ShadowReplaySchedulerOptions } from './evolution/ShadowReplayScheduler.js'
export { ingestShadowReplayEvidence, RulePromotionGate, ShadowReplayRollbackManager } from './evolution/ShadowReplayPromotion.js'
export type { IngestShadowReplayEvidenceInput, PromotionAuditEvent, PromotionAuditEventType, PromotionRollbackSnapshot, RulePromotionGateOptions } from './evolution/ShadowReplayPromotion.js'

// Evolution Positive Learning (Phase 4)
export { PatternExtractor } from './evolution/PatternExtractor.js'
export type { Pattern, PatternStep, IPatternExtractor } from './evolution/PatternExtractor.js'
export { SkillCreator } from './evolution/SkillCreator.js'
export type { SkillProposal, SkillStep, ISkillCreator, SkillExample, SkillCriteria, SkillCandidate } from './evolution/SkillCreator.js'

// Grilling Session (Phase 11 - mattpoclock/skills style)
export { GrillingSessionManager } from './skills/GrillingSessionSkill.js'
export type { GrillingSession, GrillingQuestion, GrillingOption, GrillingConclusion } from './skills/GrillingSessionSkill.js'
export { REQUIREMENT_CLARITY_TREE, DESIGN_DEPTH_TREE, TECH_SELECTION_TREE } from './skills/GrillingTemplates.js'
export * from './workflow/ContextGovernance.js'
export * from './workflow/DiagnosticLoop.js'
export * from './workflow/TddLoop.js'
export * from './workflow/gates/VisualGate.js'

// Issue Triage FSM (Phase 12 - mattpoclock/skills style)
export { IssueTriageFSM, ISSUE_TRIAGE_MACHINE } from './tasks/IssueTriageFSM.js'
export type { IssueRole, IssueState, IssueTriageTransition, TriageResult } from './tasks/IssueTriageFSM.js'

// Caveman Compressor (Phase 13 - mattpoclock/skills style)
export { CavemanCompressor } from './context/CavemanCompressor.js'
export type { CavemanConfig } from './context/CavemanCompressor.js'
export { DEFAULT_SYMBOL_MAP, DEFAULT_PRESERVE_TERMS } from './context/CavemanCompressor.js'

// Anti-Pattern Registry (andrej-karpathy-skills style)
export { AntiPatternRegistry, createAntiPatternRegistry } from './context/AntiPatternRegistry.js'
export type { AntiPattern, AntiPatternMatch, IAntiPatternRegistry } from './context/AntiPatternRegistry.js'

// A/B Benchmark Fixtures & Harness
export { BENCHMARK_FIXTURE_IDS, checkFixtureRuntimeAvailability, loadBenchmarkFixtures, stageIsolatedFixtureWorkspace, verifyBenchmarkFixtureHealth } from './eval/AbBenchmarkFixtures.js'
export type { BenchmarkFixtureId, BenchmarkFixtureManifest, BenchmarkRuntimeKind, BenchmarkTaskSpec, FixtureHealthResult, FixtureRuntimeCheck } from './eval/AbBenchmarkFixtures.js'
export { aggregateAbGroupMetrics, compareAbBenchmarkExperiments, computeGovernanceNetBenefit, DEFAULT_GOVERNANCE_COST_WEIGHTS, normalizeAbTrial, runAbBenchmarkExperiment, writeAbBenchmarkArtifacts } from './eval/AbBenchmarkHarness.js'
export type { AbBenchmarkGroup, AbBenchmarkRunner, AbExperimentResult, AbFixtureMetricsBreakdown, AbGroupMetrics, AbRunnerMode, AbTrialExecutionContext, AbTrialInput, AbTrialRecord, GovernanceCostWeights, GovernanceNetBenefitReport, RealTokenUsage, WrittenAbBenchmarkArtifacts } from './eval/AbBenchmarkHarness.js'

// Dashboard 2.0
export { DashboardServer } from './dashboard/DashboardServer.js'
export type { DashboardOptions, DashboardState, ArtifactTreeNode, GateSummary, DetectorStatSummary, RecentEvent, AutoDefectSummary, RecentDefect } from './dashboard/DashboardServer.js'

// API
export { Doctor } from './api/doctor.js'
export { ScaleMCPServer } from './api/mcp.js'
export {
  SCALE_DASHBOARD_APP_URI,
  SCALE_DASHBOARD_APP_MIME,
  collectScaleAppState,
  executeScaleAppAction,
  executeScaleOpenDashboard,
  renderScaleDashboardMcpAppHtml,
} from './api/mcpAppDashboard.js'
export type {
  ScaleOpenDashboardInput,
  ScaleOpenDashboardOptions,
  ScaleOpenDashboardResult,
  ScaleDashboardAppSnapshot,
  StudioWorkspaceState,
  ScaleAppLiveState,
} from './api/mcpAppDashboard.js'
export {
  GLOBAL_AGENT_REGISTRY,
  describeAgentUiPanel,
  selectTargetGlobalAgents,
} from './adapters/GlobalAgentRegistry.js'
export type {
  AgentUiPanelMode,
  AgentUiPanelDescription,
  GlobalAgentSpec,
} from './adapters/GlobalAgentRegistry.js'
export { buildZCodePluginManifest } from './adapters/ZCodeAdapter.js'
export type { ZCodePluginManifest, ZCodeSettings } from './adapters/ZCodeAdapter.js'
export {
  buildScaleMcpServerEntry,
  buildClaudePluginManifest,
  buildMcpJsonPayload,
  mergeMcpJsonFile,
  buildCodexMcpTomlBlock,
  mergeCodexMcpToml,
  resolveBundledRuntimeFiles,
  installPluginRuntimeEntries,
  copyBundledRuntimeIntoPlugin,
  scaffoldAntigravityPluginBundle,
  scaffoldClaudePluginBundle,
  scaffoldZCodePluginBundle,
  scaffoldCodexPluginBundle,
  scaffoldCodeBuddyPluginBundle,
  scaffoldOrcaPluginBundle,
  buildOpenCodeMcpServerEntry,
  stripJsoncComments,
  mergeOpenCodeMcpConfig,
  buildOpenCodeShieldPluginScript,
  scaffoldOpenCodeShieldPlugin,
  resolveMagpieExecutable,
  scaffoldMagpieLibraryPluginBundle,
} from './adapters/AgentPluginManifest.js'
export type {
  ScaleMcpServerEntry,
  ClaudePluginManifest,
  OpenCodeMcpServerEntry,
  BundledRuntimePaths,
  PluginBundleScaffoldOptions,
} from './adapters/AgentPluginManifest.js'
export {
  detectScaleInstallMode,
  compareSemver,
  inspectGlobalAgentStatus,
  inspectAllGlobalAgents,
  planGlobalAgentUninstall,
  executeGlobalAgentUninstall,
  installFromOfflineArchive,
  readUpdatePolicy,
  saveUpdatePolicy,
  checkScaleEngineUpdate,
  applyScaleEngineUpdate,
  maybeRunAutoUpdate,
  appendLifecycleAudit,
  readLifecycleAuditLog,
} from './standards/GlobalLifecycleManager.js'
export type {
  ScaleInstallMode,
  ScaleUpdateChannel,
  ScaleUpdateSource,
  ScaleReleaseAsset,
  ScaleCheckIntervalHours,
  ScaleUpdatePolicy,
  GlobalAgentCapabilities,
  GlobalAgentLiveStatus,
  GlobalUninstallItem,
  GlobalUninstallPlan,
  GlobalUninstallResult,
  ScaleUpdateCheckResult,
  ScaleUpdateApplyResult,
  OfflineArchiveKind,
  OfflineArchiveInstallResult,
  LifecycleAuditEntry,
} from './standards/GlobalLifecycleManager.js'
export {
  normalizeArchiveEntryName,
  computeSha256Hex,
  parseSha256Sums,
  createZipBuffer,
  extractZipBuffer,
} from './standards/OfflineArchive.js'
export type { ZipInputEntry, ZipExtractedEntry } from './standards/OfflineArchive.js'
export {
  BUILTIN_GATE_RULES,
  isNonProjectSystemPath,
  isPluginInstallPath,
  readRecentWorkspaces,
  rememberWorkspaceDir,
  resolveActiveWorkspaceDir,
  inspectWorkspaceGovernance,
  diagnoseGovernanceHealth,
  previewSelfHealPlan,
  runSafeL1AutoHeal,
  runGovernanceSelfHeal,
} from './standards/GovernanceSelfHeal.js'
export type {
  BuiltinGateRuleMeta,
  SelfHealStatus,
  SelfHealTier,
  StudioTabId,
  SelfHealCheckItem,
  SelfHealPlanItem,
  SelfHealPlanPreview,
  GovernanceHealthReport,
  SelfHealExecutionResult,
  WorkspaceGovernanceSummary,
} from './standards/GovernanceSelfHeal.js'
export {
  collectCommandCenterSnapshot,
  promoteObservationToCandidate,
} from './dashboard/CommandCenterFacade.js'
export type {
  ShieldRuleHitSummary,
  ObservationTrendPoint,
  CommandCenterSnapshot,
} from './dashboard/CommandCenterFacade.js'
export {
  createRegisteredWorkflowFsm,
  collectWorkflowSnapshot,
  createAgentOsTaskAction,
  mutateAgentOsTaskAction,
  WORKFLOW_INITIAL_STATES,
} from './dashboard/WorkflowFacade.js'
export type {
  WorkflowArtifactItem,
  TopologyViewNode,
  TopologyViewEdge,
  WorkflowSnapshot,
} from './dashboard/WorkflowFacade.js'
export {
  collectIntegrationsSnapshot,
  saveAgentControlSessionAction,
  sendAgentControlMessageAction,
  saveFeishuRouteAction,
  healIntegrationsReadiness,
  readImScenarios,
  saveImScenariosAction,
  buildDailyGovernanceDigest,
} from './dashboard/IntegrationsFacade.js'
export type {
  FeishuRouteItem,
  IntegrationReadinessCheck,
  ImScenarioConfig,
  DailyGovernanceDigest,
  ImHubSnapshot,
  IntegrationsSnapshot,
} from './dashboard/IntegrationsFacade.js'
export {
  collectContentStudioSnapshot,
  listWechatDrafts,
  readWechatDraftAction,
  saveWechatDraftAction,
  buildWechatAgentPromptAction,
  buildMediaAgentPromptAction,
  estimateContentCostAction,
  createContentJobAction,
  decideContentApprovalAction,
  exportContentPackageAction,
} from './dashboard/ContentStudioFacade.js'
export type {
  ContentTrack,
  ContentSkillSource,
  ContentSkillProbe,
  WechatDraftSummary,
  WechatDraftContent,
  WechatPromptStage,
  ContentProviderInfo,
  ContentStudioJobPreview,
  MusicJobRecord,
  ContentStudioJobItem,
  ContentStudioSnapshot,
  EstimateContentCostOptions,
  CreateContentJobOptions,
  CreateContentJobResult,
  DecideContentApprovalOptions,
  ExportContentPackageOptions,
  BuildWechatAgentPromptOptions,
  BuildMediaAgentPromptOptions,
  ContentAgentPromptResult,
} from './dashboard/ContentStudioFacade.js'
export {
  CHANNEL_DESCRIPTORS,
  CHANNEL_KINDS,
  normalizeMaskedSecretRef,
  listChannelConfigs,
  saveChannelConfig,
  removeChannelConfig,
  readImGovernancePolicy,
  saveImGovernancePolicy,
  listImOutboxReceipts,
  appendImOutboxReceipt,
  retryImOutboxReceipt,
  describeWechatReadonlyChannel,
  getChannelAdapter,
  probeAllChannels,
  sendChannelTestMessage,
} from './communication/ChannelAdapter.js'
export type {
  ChannelKind,
  ChannelAuthMode,
  ImAcceptMode,
  ImGroupTriggerMode,
  ImGovernancePolicy,
  ImOutboxReceipt,
  ChannelCapabilities,
  ChannelDescriptor,
  ChannelConfigEntry,
  SaveChannelInput,
  ChannelHealthResult,
  ChannelDispatchInput,
  ChannelDispatchResult,
  IChannelAdapter,
} from './communication/ChannelAdapter.js'
export {
  scanHostWorkspaces,
  decodeFileUriToPath,
} from './dashboard/HostWorkspaceScanner.js'
export type {
  HostWorkspaceSourceId,
  DiscoveredHostWorkspace,
  ScanHostWorkspacesOptions,
} from './dashboard/HostWorkspaceScanner.js'
export {
  isVaultRef,
  parseVaultRefKey,
  maskSecret,
  buildKeychainCommandSpec,
  inspectVaultProtectionStatus,
  setVaultSecret,
  getVaultSecretBuffer,
  getVaultSecret,
  withVaultSecret,
  migrateLegacyVaultEntries,
  hasVaultSecret,
  deleteVaultSecret,
  listVaultKeys,
  resolveMaskedOrVaultSecret,
} from './security/CredentialVault.js'
export type {
  VaultKeyProtectionTier,
  VaultKeyBackendPreference,
  VaultKeychainDriver,
  KeychainCommandSpec,
  VaultProtectionStatus,
  VaultMigrationResult,
  VaultEntrySummary,
  VaultOptions,
} from './security/CredentialVault.js'
export {
  inspectExternalCommandTrust,
  inspectCliSupplyChainArgs,
} from './core/ExternalCommand.js'
export type {
  PathTrustStatus,
  ExternalCommandTrustOptions,
  ExternalCommandTrustReport,
  CliSupplyChainFinding,
  ExternalCommandSyncOptions,
} from './core/ExternalCommand.js'
export {
  auditSafeCommand,
} from './tools/SafeCommandRunner.js'
export type {
  SafeCommandSecurityAudit,
  SafeCommandOptions,
  SafeCommandResult,
} from './tools/SafeCommandRunner.js'

// Phase S0 Trust & Defense Core — DataGuard DLP, EnvSanitizer & SupplyChainScanner
export {
  DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS,
  computeShannonEntropy,
  isValidChineseIdCard,
  isValidLuhnCard,
  maskSensitivePreview,
  loadConfidentialPatterns,
  isConfidentialSource,
  inspectAndSanitizeText,
  inspectAndSanitizePayload,
  restoreRedactedText,
} from './security/DataGuard.js'
export type {
  DataSecurityTier,
  SecurityPolicyTier,
  DataGuardDirection,
  DataGuardAction,
  DataGuardSeverity,
  DataGuardMatch,
  DataGuardOptions,
  DataGuardResult,
  DataGuardPayloadResult,
  ConfidentialCheckResult,
} from './security/DataGuard.js'
export {
  ANTI_TELEMETRY_ENV,
  BASE_SAFE_ENV_KEYS,
  CLI_TOOLCHAIN_ENV_KEYS,
  PROXY_ENV_KEYS,
  DANGEROUS_LOADER_ENV_KEYS,
  isSensitiveEnvKey,
  isDangerousLoaderEnvKey,
  sanitizeProcessEnv,
  auditEnvExposure,
  zeroBuffer,
  withSanitizedEnv,
} from './security/EnvSanitizer.js'
export type {
  EnvIsolationProfile,
  EnvSanitizeOptions,
  SanitizedEnvResult,
  EnvExposureFinding,
  EnvExposureReport,
} from './security/EnvSanitizer.js'
export {
  hasRemotePipeToShell,
  computeFilesMerkleHash,
  scanSingleFile,
  scanSkillPackage,
  scanSkillDirectory,
  scanMcpToolDefinitions,
  derivePermissionFootprint,
} from './security/SupplyChainScanner.js'
export type {
  SupplyChainFindingCategory,
  SupplyChainSeverity,
  SupplyChainVerdict,
  ConfirmationSource,
  ScannedFileEntry,
  SkillPackageScanInput,
  McpToolDescriptor,
  SupplyChainScanOptions,
  SupplyChainFinding,
  PermissionFootprint,
  SupplyChainScanReport,
} from './security/SupplyChainScanner.js'

// Phase S1 Trust & Defense — QuarantineManager, TrustLockStore, McpGuardProxy & Host MCP Discovery
export {
  getQuarantineRoot,
  quarantineFiles,
  quarantineDirectory,
  listQuarantineRecords,
  getQuarantineRecord,
  releaseQuarantineRecord,
  purgeQuarantineRecord,
  pruneExpiredQuarantine,
} from './security/QuarantineManager.js'
export type {
  QuarantineAssetKind,
  QuarantineRecord,
  QuarantineFilesInput,
  QuarantineDirectoryInput,
  QuarantineReleaseResult,
} from './security/QuarantineManager.js'
export {
  getTrustLockPath,
  createEmptyTrustLock,
  readTrustLock,
  writeTrustLock,
  computeSingleMcpToolDigest,
  computeMcpToolsSchemaFingerprint,
  recordTrustedSkill,
  verifySkillTrustLock,
  recordTrustedMcpServer,
  verifyMcpTrustLock,
  recordTrustedCliTool,
} from './security/TrustLockStore.js'
export type {
  TrustedSkillLockEntry,
  TrustedMcpLockEntry,
  TrustedCliLockEntry,
  TrustLockFile,
  SkillTrustVerifyResult,
  McpTrustVerifyResult,
} from './security/TrustLockStore.js'
export {
  prepareGuardedMcpLaunch,
  guardMcpToolsList,
  guardMcpToolCall,
  guardMcpToolResponse,
  McpGuardSession,
} from './security/McpGuardProxy.js'
export type {
  McpLaunchSpec,
  McpLaunchGuardOptions,
  GuardedMcpLaunchPlan,
  McpToolsGuardOptions,
  McpToolsGuardResult,
  McpOutboundCallGuardResult,
  McpInboundResponseGuardResult,
  McpGuardTelemetry,
} from './security/McpGuardProxy.js'
export { discoverHostMcpServers } from './workflow/McpGovernance.js'
export type { DiscoveredHostMcpServer, DiscoverHostMcpOptions } from './workflow/McpGovernance.js'

// Phase S3 Trust & Defense — SecuritySelfHeal (L1/L2/L3), Audit Chain & SecurityVerifier
export {
  defaultSecurityPolicy,
  readSecurityPolicy,
  writeSecurityPolicy,
  appendSecurityAuditEvent,
  readSecurityAuditEvents,
  verifySecurityAuditChain,
  runSecurityL1AutoHeal,
  diagnoseSecurityPosture,
  previewSecuritySelfHealPlan,
  runSecuritySelfHeal,
  triggerSecurityEmergencyResponse,
} from './security/SecuritySelfHeal.js'
export type {
  SecurityPolicyConfig,
  SecuritySelfHealTier,
  SecurityCheckStatus,
  SecuritySelfHealCheckItem,
  SecurityPostureReport,
  SecuritySelfHealPlanItem,
  SecuritySelfHealPlanPreview,
  SecurityIncidentReport,
  SecuritySelfHealResult,
  SecurityAuditEvent,
  SecuritySelfHealOptions,
} from './security/SecuritySelfHeal.js'

// Phase S4 Trust & Defense — Unified Studio Security Center Facade & Types
export {
  collectSecurityCenterSnapshot,
  updateSecurityPolicyAction,
  saveConfidentialIgnoreAction,
  previewDlpRedactionAction,
  previewSecurityHealAction,
  applySecurityHealAction,
  manageQuarantineAction,
  exportSecurityAuditReportAction,
  handleSecurityCenterAppAction,
} from './dashboard/SecurityFacade.js'
export type { SecurityFacadeScope } from './dashboard/SecurityFacade.js'
export type {
  SecurityCenterPolicyTier,
  SecurityCenterCheckStatus,
  SecurityCenterHealTier,
  SecurityCenterAssetKind,
  SecurityCenterAssetStatus,
  SecurityCenterRiskLevel,
  SecurityCenterSubTab,
  SecurityCenterPolicyView,
  SecurityCenterVaultView,
  SecurityCenterCheckView,
  SecurityAssetRow,
  SecurityQuarantineItemView,
  SecurityAuditEventView,
  SecurityAuditChainView,
  SecurityCenterSnapshot,
  SecurityDlpPreviewResult,
  SecurityHealPreviewView,
  SecurityHealApplyView,
  SecurityExportReportResult,
} from './shared/securityCenterTypes.js'

// Workflow IR v1, Capability Manifest v1 & Unified Workflow Facade (ADR-0007)
export {
  DEFAULT_COMPLIANCE_TIER,
  DEFAULT_MAX_CONTEXT_TOKENS,
  PRIORITY_HOST_COMPILERS,
  INDUSTRY_OUTCOME_PROFILE_IDS,
  OUTCOME_PROFILE_IDS,
  COMPLIANCE_CEILINGS,
  BUILTIN_CAPABILITY_MANIFESTS,
  INDUSTRY_OUTCOME_PROFILES,
  isProjectProfileId,
  isIndustryOutcomeProfileId,
  deriveMinimumRiskLevel,
  validateCapabilityManifest,
  deriveTrustShield,
  inferOutcomeProfile,
  inferWorkflowIntent,
  DefaultWorkflowFacade,
  createWorkflowFacade,
  planWorkflow,
} from './workflow/WorkflowFacade.js'
export type {
  DefaultWorkflowFacadeOptions,
  IndustryOutcomeProfileSpec,
} from './workflow/WorkflowFacade.js'
export type {
  CapabilityRiskLevel,
  FilesystemScope,
  NetworkScope,
  ShellScope,
  SecretsScope,
  SideEffectClass,
  CapabilityPermissions,
  CommercialUseStatus,
  DataResidencyPolicy,
  CapabilityLicensePolicy,
  CapabilityCurationRole,
  CapabilityVerificationStatus,
  CapabilityKind,
  CapabilityCompatibility,
  CapabilityManifestV1,
  CapabilityManifestValidationIssue,
  CapabilityManifestValidationResult,
  TrustShieldSummary,
  IndustryOutcomeProfileId,
  OutcomeProfileId,
  DomainVerificationStepId,
  UniversalVerificationStepId,
  ComplianceTier,
  ComplianceCeiling,
  DetectedEnvironmentContext,
  WorkflowIRNode,
  WorkflowIREdge,
  HitlCheckpoint,
  MutexArbitrationRecord,
  UserDecisionReceipt,
  WorkflowIRv1,
  WorkflowLockV1,
  HostCompileResult,
  RecordWorkflowExecutionOutcomeInput,
  PlanWorkflowRequest,
  WorkflowFacade,
} from './shared/workflowIrTypes.js'
export {
  generatePureTsQrMatrix,
  renderQrMatrixSvg,
  startFeishuQrLogin,
  pollFeishuAuthStatus,
  listFeishuChats,
} from './communication/FeishuQrAuth.js'
export type {
  FeishuAuthState,
  FeishuQrLoginResult,
  FeishuAuthStatusResult,
  FeishuChatOption,
  FeishuChatListResult,
} from './communication/FeishuQrAuth.js'
export { parseFeishuInboundCommand } from './communication/FeishuBridge.js'
export type { FeishuInboundIntent, RoutedFeishuCommand } from './communication/FeishuBridge.js'
export {
  collectKnowledgeStudioSnapshot,
  createStudioMediaJobAction,
  readProjectDocumentAction,
  saveProjectDocumentAction,
  addMemoryNodeAction,
  reviewMemoryNodeAction,
  optimizeStudioPromptAction,
  toggleMemoryProviderAction,
  reorderMemoryProvidersAction,
  bindMemorySpaceAction,
  testMemoryRecallAction,
  launchMemloomStudioAction,
  saveCustomPromptAction,
  deleteCustomPromptAction,
  forkBuiltinPromptAction,
  togglePromptFavoriteAction,
} from './dashboard/KnowledgeStudioFacade.js'
export {
  inspectMemoryHub,
  toggleMemoryHubProvider,
  reorderMemoryHubProviders,
  bindProjectMemorySpace,
  recallAcrossMemoryProviders,
} from './memory/MemoryProviders.js'
export type {
  MemoryProviderKind,
  MemoryHubProviderState,
  MemoryHubRecallItem,
  MemoryHubRecallReport,
  MemoryHubSnapshot,
} from './memory/MemoryProviders.js'
export { extractPromptVariables } from './prompts/PhasePromptRegistry.js'
export type { PromptDomain } from './prompts/PhasePromptRegistry.js'
export {
  listCustomPrompts,
  listPromptFavorites,
  saveCustomPrompt,
  deleteCustomPrompt,
  togglePromptFavorite,
  forkBuiltinPrompt,
  buildUnifiedPromptLibrary,
} from './prompts/CustomPromptStore.js'
export type {
  CustomPromptScope,
  UnifiedPromptSource,
  CustomPromptEntry,
  SaveCustomPromptInput,
  UnifiedPromptItem,
  UnifiedPromptLibrarySnapshot,
} from './prompts/CustomPromptStore.js'
export type {
  KnowledgeMemoryItem,
  ProjectDocGroup,
  ProjectDocItem,
  ProjectDocTreeNode,
  ProjectDocTreeGroup,
  KnowledgeStudioSnapshot,
} from './dashboard/KnowledgeStudioFacade.js'
export {
  listRegisteredWorkspaces,
  getActiveRegisteredWorkspace,
  setActiveRegisteredWorkspace,
  registerWorkspace,
  removeRegisteredWorkspace,
  updateWorkspaceMetadata,
  resolveWorkspacePartition,
} from './dashboard/WorkspaceRegistry.js'
export type {
  RegisteredWorkspace,
  RegisterWorkspaceInput,
  WorkspaceMetadataPatch,
  WorkspacePartition,
} from './dashboard/WorkspaceRegistry.js'

// Shield（供 DSH 插件直接调用）
export {
  checkToolInput,
  checkCommand,
  checkWarnHits,
  checkProtectedPath,
} from './shield/ProtectedPaths.js'
export type { ShieldInput, ShieldDecision } from './shield/ShieldProtocol.js'
export { verifyProjectSecurity } from './shield/SecurityVerifier.js'
export type {
  SecurityCheckCategory,
  SecurityVerifySeverity,
  SecurityVerifyReport,
  SecurityVerifyFinding,
  SecurityVerifyOptions,
  SecurityCheckSummary,
} from './shield/SecurityVerifier.js'

// Cortex + Evidence（供 DSH 插件直接调用；与 Shield 同属 T1 三桥依赖面）
export { InstinctStore } from './cortex/InstinctStore.js'
export { SessionInjector } from './cortex/SessionInjector.js'
export type { SessionInjection } from './cortex/SessionInjector.js'
export { RuntimeEvidenceLedger } from './runtime/RuntimeEvidenceLedger.js'
export type {
  RuntimeEvidenceInput,
  RuntimeEvidenceRecord,
  RuntimeEvidenceStatus,
  RuntimeEvidenceKind,
  RuntimeEvidenceSummary,
} from './runtime/RuntimeEvidenceLedger.js'

// Output (HTML Document Rendering)
export { HTMLDocumentRenderer } from './output/HTMLDocumentRenderer.js'
export type { HTMLRenderOptions, OutputFormat, ThemeMode, DocLang, SpecData, PlanData, ReviewData, ReportData } from './output/HTMLDocumentRenderer.js'
export { BrandThemeLoader } from './output/BrandThemeLoader.js'
export type { BrandTheme, BrandColors, BrandTypography, BrandSpacing, BrandShadows } from './output/BrandThemeLoader.js'
export { UIPrototypeRenderer } from './output/UIPrototypeRenderer.js'
export type { PageSpec, ComponentSpec, NavItem, DashboardLayout, DashboardWidget, UIPrototypeOptions } from './output/UIPrototypeRenderer.js'

export {
  getContentStudioSettingsSnapshot,
  saveContentStudioSettings,
  testContentProviderConnection,
  resolveEffectiveImageConfig,
  resolveEffectiveSpeechConfig,
  resolveEffectiveVideoMode,
  resolveEffectiveMusicConfig,
  resolveEffectiveBudgetPolicy,
  resolveEffectiveWechatConfig,
} from './media/config/ContentStudioConfig.js'
export {
  WECHAT_THEMES,
  renderWechatArticleHtml,
  pushWechatDraftToMpBox,
} from './media/publish/WechatMpClient.js'
export {
  buildDirectorStoryboardPlan,
  convertDirectorShotsToStoryboard,
} from './dashboard/ContentStudioFacade.js'
export {
  analyzeContextDiet,
  estimateTextTokens,
} from './dashboard/ContextDietAnalyzer.js'
export {
  listStudioPlaybooks,
  saveStudioPlaybook,
  deleteStudioPlaybook,
} from './dashboard/PlaybookRegistry.js'
export type {
  WechatThemeId,
  ContentStudioSettingsSnapshot,
  SaveContentStudioSettingsInput,
  ContentProviderTestResult,
  WechatFormattedArticle,
  WechatDraftPushResult,
  DirectorShotItem,
} from './shared/contentStudioTypes.js'
export type {
  ContextDietGrade,
  ContextDietItem,
  ContextDietRecommendation,
  ContextDietReport,
  StudioPlaybookItem,
} from './shared/studioOverviewTypes.js'

export { SCALE_ENGINE_VERSION, getScaleEngineVersion, getScaleEngineReleaseManifest } from './version.js'
export type { ScaleEngineReleaseManifest } from './version.js'

// Fireworks-Inspired Deterministic Engineering Upgrades
export {
  compressCommandOutput,
  runAndCompactCommand,
} from './tools/CommandOutputCompressor.js'
export type {
  CommandOutputCompressionPreset,
  CommandOutputCompressionStrategy,
  CommandOutputCompressionInput,
  CommandOutputCompressionResult,
  RunAndCompactOptions,
  RunAndCompactResult,
} from './tools/CommandOutputCompressor.js'
export * from './workflow/MultiLangLeftShiftGate.js'
export * from './review/DeltaReviewPack.js'
export * from './workflow/WorktreeHygiene.js'
export * from './workflow/DiagnosticForensics.js'
export * from './runtime/SessionTokenAuditor.js'
export * from './orchestrator/StableHashPrecheck.js'
export * from './env/EnvBridge.js'

// Shared-Kernel Multi-Agent Plugin Architecture
export * from './plugins/SharedKernel.js'
export * from './plugins/PluginRegistry.js'
export * from './plugins/PluginLifecycleManager.js'

// P0–P3 Runtime Upgrades: Skills Lifecycle, Token Slim 2.0, Hybrid CUA, Zero-CLI AST RepoMap & Search Router
export {
  readSkillLedger,
  checkForUpdates,
  batchUpdateSkills,
} from './skills/SkillLedger.js'
export {
  resolveMcpToolProfile,
  measureMcpSchemaTokens,
} from './api/mcpToolProfiles.js'
export {
  compressToolOutput,
} from './context/OutputSpillCompressor.js'
export {
  batchReadFileRanges,
  fastParallelSearch,
  quickCodeOutline,
} from './tools/FastLocalBatchTools.js'
export {
  tryInstantShortcut,
  FrameChangeGate,
  dedupePerceptionElements,
  ComputerSafetyGuard,
  type ComputerControlMode,
  type PrivateWindowBinding,
  type LiveWindowIdentity,
} from './capabilities/ComputerControlProtocol.js'
export {
  WinNativeMcpBridge,
  FreefallMcpBridge,
} from './capabilities/WinNativeBridge.js'
export {
  MacNativeBridge,
  LinuxDesktopBridge,
  createCrossOsDesktopBridge,
  getOsWorkflowProfile,
  diagnoseOsControlReadiness,
  isSecureMacAxElement,
  isGlobalMacShortcut,
  explainMacPermissionError,
} from './capabilities/OsPlatformProfile.js'
export {
  buildAstRepoMap,
  queryAstRepoMap,
} from './codegraph/AstRepoMap.js'
export {
  UnifiedSearchRouter,
} from './capabilities/SearchCapability.js'
export {
  HybridE2eReplayRunner,
  auditReplayCache,
  pruneReplayCache,
  detectTesterArmyE2eRuntime,
  scaffoldHybridE2eSpec,
  resolveReplayCacheDir,
  isSensitiveFillStep,
  sanitizeRecordedActionsForCache,
  createPlaywrightHybridExecutor,
  createCuaHybridExecutor,
  type HybridE2ePlatform,
  type HybridReplayStateMatchMode,
  type SemanticActionLocator,
  type RecordedActionStep,
  type HybridE2eStep,
  type HybridE2eFlowSpec,
  type ReplayCacheRecord,
  type IHybridE2eExecutor,
  type HybridStepRunResult,
  type HybridE2eRunReport,
  type ReplayCacheAuditSummary,
  type TesterArmyE2eRuntimeStatus,
  type PlaywrightLocatorLike,
  type PlaywrightPageLike,
  type CreatePlaywrightHybridExecutorOptions,
  type CuaHybridHostLike,
  type CreateCuaHybridExecutorOptions,
} from './qa/HybridE2eReplay.js'
