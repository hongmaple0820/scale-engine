// Shared contract for SCALE Engine Workflow IR v1, Capability Manifest v1,
// Cross-Industry Outcome Profiles, Compliance Tiers, and White-Box Decision Receipts.
// Zero runtime dependencies: safe for import by src/, dashboard/mcp-app/src/, and scale-os.

import type {
  BlastRadius,
  CollaborationMode,
  ExecutionMode,
  ProjectProfileId,
  VerificationStepId,
  WorkflowIntent,
} from '../workflow/WorkflowProfileResolver.js'
import type {
  AdaptiveWorkflowRouterInput,
  WorkflowProfile,
} from '../workflow/AdaptiveWorkflowRouter.js'
import type { SkillTaskLevel } from '../skills/routing/SkillRoutingTypes.js'
import type { SkillWorkflowStage } from './skillHubTypes.js'

// ═══════════════════════════════════════════════════════════════════════════
// Part A — Capability Manifest v1 (Permissions, License, Trust & Mutex)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Coarse security risk tier derived strictly from declared permissions:
 * - P0: Pure reasoning / read-only workspace analysis (no write, no shell, no network)
 * - P1: Workspace-scoped reversible write OR read-only public/allowlisted fetch
 * - P2: Allowlisted build shell OR authenticated external API read/write OR host read
 * - P3: Irreversible external side-effects, unrestricted shell/network, host write, or raw credentials
 */
export type CapabilityRiskLevel = 'P0' | 'P1' | 'P2' | 'P3'

export type FilesystemScope =
  | 'none'
  | 'read-workspace'
  | 'write-workspace'
  | 'read-host'
  | 'write-host'

export type NetworkScope =
  | 'none'
  | 'allowlisted-read'
  | 'public-read'
  | 'authenticated-write'
  | 'unrestricted'

export type ShellScope =
  | 'none'
  | 'allowlisted-readonly'
  | 'allowlisted-build'
  | 'unrestricted'

export type SecretsScope =
  | 'none'
  | 'scoped-env-read'
  | 'vault-mediated'
  | 'raw-credentials'

export type SideEffectClass =
  | 'none'
  | 'reversible-local'
  | 'external-draft'
  | 'irreversible-external'

export interface CapabilityPermissions {
  fs: FilesystemScope
  network: NetworkScope
  /** Explicit hostname allowlist when network === 'allowlisted-read' | 'authenticated-write' */
  allowedHosts?: string[]
  shell: ShellScope
  /** Explicit command prefixes when shell is allowlisted (e.g. ['npm test', 'git status']) */
  allowedCommands?: string[]
  secrets: SecretsScope
  sideEffect: SideEffectClass
  /** Declared risk tier; validator enforces riskLevel >= max(fieldRisk) */
  riskLevel: CapabilityRiskLevel
}

export type CommercialUseStatus =
  | 'allowed'          // Permissive OSS (MIT/Apache-2.0/BSD/ISC) or commercial-free artifact
  | 'internal-only'    // Free for personal & internal enterprise use; commercial resale requires license
  | 'non-commercial'   // PolyForm Noncommercial / CC-BY-NC — blocked in commercial/enterprise tiers
  | 'paid-license'     // Requires commercial subscription or paid API billing
  | 'unknown'          // Unaudited — treated as restricted under opensource-pure & enterprise-strict

export type DataResidencyPolicy =
  | 'local-only'       // Zero outbound user data
  | 'cloud-optional'   // Works offline locally; optional remote enrichment
  | 'cloud-required'   // Sends task payload to third-party endpoint

export interface CapabilityLicensePolicy {
  /** SPDX identifier or custom license name (e.g. 'MIT', 'Apache-2.0', 'SCALE-Community-2.0') */
  spdx: string
  commercialUse: CommercialUseStatus
  attributionRequired: boolean
  dataResidency: DataResidencyPolicy
  /** Optional third-party vendors contacted when dataResidency !== 'local-only' */
  externalProcessors?: string[]
}

/**
 * Ecosystem curation slot:
 * - canonical: Default winner promoted in L0 UI & auto-router for its mutexGroup
 * - alternative: Valid option shown in L1 "Switch / Compare" drawer
 * - legacy: Preserved for SEO/index compatibility; excluded from auto-routing unless pinned
 */
export type CapabilityCurationRole = 'canonical' | 'alternative' | 'legacy'

export type CapabilityVerificationStatus = 'verified' | 'community' | 'unverified'

export type CapabilityKind = 'skill' | 'mcp' | 'cli' | 'workflow-pack' | 'gate'

export interface CapabilityCompatibility {
  /** Host IDs (e.g. 'claude-code', 'codex', 'opencode', 'antigravity', 'dsh', 'magpie', '*') */
  hosts: string[]
  os?: Array<'windows' | 'macos' | 'linux'>
  minScaleEngineVersion?: string
  runtimeRequirements?: string[]
}

/**
 * Canonical Capability Manifest v1 — single contract shared by:
 * - scale-engine (.scale/skills, SkillCatalog, SkillHubManager, SkillMarket)
 * - scale-os (skills-data.json, skills/registry.json, Configurator)
 */
export interface CapabilityManifestV1 {
  manifestVersion: 1
  id: string
  kind: CapabilityKind
  name: string
  nameZh?: string
  version: string
  summary: string
  summaryZh?: string

  /** Authoritative upstream source */
  sourceRepo: string
  homepage?: string
  installCommand?: Partial<Record<string, string>>
  sha256?: string

  /** Routing & taxonomy */
  track: 'engineering' | 'industry' | 'universal'
  domains: string[]
  tags: string[]
  stages: SkillWorkflowStage[]

  /** Mutual-exclusion & composition constraints */
  role: CapabilityCurationRole
  /**
   * Mutually exclusive functional slot (e.g. 'eng.tdd', 'eng.planning',
   * 'eng.code-review', 'ind.legal-audit'). At most ONE capability per mutexGroup
   * is activated in a compiled WorkflowIRv1.
   */
  mutexGroup?: string
  conflictsWith?: string[]
  requires?: string[]
  synergizesWith?: string[]

  /** Security & commercial governance */
  verificationStatus: CapabilityVerificationStatus
  permissions: CapabilityPermissions
  license: CapabilityLicensePolicy
  compatibility: CapabilityCompatibility

  /** Context & latency cost hints for budget-aware routing */
  contextCostTokens?: number
  staticPriority?: number // 0..100 baseline tie-breaker
}

export interface CapabilityManifestValidationIssue {
  field: string
  code:
    | 'missing-required-field'
    | 'risk-underdeclared'
    | 'missing-allowed-hosts'
    | 'missing-allowed-commands'
    | 'empty-stages'
    | 'empty-hosts'
  message: string
}

export interface CapabilityManifestValidationResult {
  valid: boolean
  computedMinRisk: CapabilityRiskLevel
  issues: CapabilityManifestValidationIssue[]
}

/** User-facing 3-color trust shield derived deterministically from CapabilityManifestV1 */
export interface TrustShieldSummary {
  level: 'green' | 'amber' | 'red'
  headline: string
  headlineZh: string
  badges: string[]
  commercialOk: boolean
  localOnly: boolean
  requiresConfirmation: boolean
}

// ═══════════════════════════════════════════════════════════════════════════
// Part B — Workflow IR v1 (Outcome Profiles, Compliance Tiers, DAG & Receipt)
// ═══════════════════════════════════════════════════════════════════════════

/** Cross-industry non-software Outcome Profiles (first batch: 6 curated domains) */
export type IndustryOutcomeProfileId =
  | 'content-studio'      // Research -> Outline -> Draft -> Layout/Visual -> Fact-check
  | 'legal-review'        // Clause extraction -> Risk matrix -> Redline -> Disclaimer boundary
  | 'finance-analysis'    // Ledger hygiene -> Reconcile -> Variance attribution -> Charts
  | 'market-research'     // Primary source capture -> Cross-verify -> Citation matrix -> Report
  | 'education-career'    // Literature survey / Resume-JD alignment / Study plan / Quiz
  | 'personal-ops'        // Local file/disk read-only audit, docs/PPT/sheet synthesis, scheduling

/** Unified Outcome Profile ID — 100% superset of existing ProjectProfileId */
export type OutcomeProfileId = ProjectProfileId | IndustryOutcomeProfileId

/** Non-software & universal verification assertions complementing VerificationStepId */
export type DomainVerificationStepId =
  | 'fact-citation'        // Every factual/numeric claim links to an inspected source
  | 'calc-reconcile'       // Totals/ratios verified via deterministic script execution
  | 'disclaimer-check'     // Legal/medical/financial boundary disclaimer present
  | 'privacy-redaction'    // Zero PII / secrets / local paths in output artifacts
  | 'human-signoff'        // Explicit human approval recorded before final delivery

export type UniversalVerificationStepId = VerificationStepId | DomainVerificationStepId

/** User-facing compliance & licensing preset (3 clear tiers) */
export type ComplianceTier =
  | 'personal-lite'        // Fast, zero-friction, allows P0-P2 + non-commercial skills for personal use
  | 'opensource-pure'      // Default: verified OSS/commercial-safe skills only, strict attribution
  | 'enterprise-strict'    // Local-first, P0-P1 auto / P2-P3 HITL, allowed/internal-only, audit trail

export interface ComplianceCeiling {
  tier: ComplianceTier
  maxAutoRiskLevel: CapabilityRiskLevel
  allowedCommercialStatuses: CommercialUseStatus[]
  allowedDataResidency: DataResidencyPolicy[]
  allowUnverifiedCapabilities: boolean
  requireHitlOnExternalWrite: boolean
  requireAuditTrail: boolean
}

export interface DetectedEnvironmentContext {
  os: 'windows' | 'macos' | 'linux'
  detectedHosts: string[]
  primaryHost: string
  workspaceKind: 'git-repo' | 'document-folder' | 'empty' | 'unknown'
  inferredProfile: OutcomeProfileId
  offlineMode: boolean
}

export interface WorkflowIRNode {
  nodeId: string
  capabilityId: string
  capabilityKind: CapabilityKind
  name: string
  stage: SkillWorkflowStage
  role: 'primary' | 'supporting' | 'verifier'
  required: boolean
  /** Resolved effective permission boundary for this step */
  permissions: CapabilityPermissions
  license: CapabilityLicensePolicy
  /** Parallel execution lane (nodes in same stage without edge may run concurrently) */
  laneId: string
  inputs: string[]
  outputs: string[]
  verificationChecks: UniversalVerificationStepId[]
  evidenceRequired: string[]
  fallback: {
    strategy: 'skip-with-note' | 'use-alternative' | 'degrade-readonly' | 'block'
    alternativeCapabilityId?: string
    reason: string
  }
  /** Provenance & scoring audit */
  scoreBreakdown: {
    total: number
    domainScore: number
    lexicalScore: number
    outcomeBoost: number
    synergyBoost: number
    curationBonus: number
  }
  rationale: string
}

export interface WorkflowIREdge {
  fromNodeId: string
  toNodeId: string
  kind: 'sequence' | 'artifact-dependency' | 'verification-gate'
  artifactName?: string
}

export interface HitlCheckpoint {
  id: string
  beforeNodeId: string
  trigger:
    | 'high-risk-permission'
    | 'irreversible-side-effect'
    | 'compliance-boundary'
    | 'blast-radius'
    | 'ambiguity'
  title: string
  titleZh: string
  summary: string
  summaryZh: string
  defaultAction: 'abort' | 'pause'
}

export interface MutexArbitrationRecord {
  mutexGroup: string
  winnerId: string
  winnerReason: string
  rejected: Array<{
    capabilityId: string
    reason:
      | 'compliance-blocked'
      | 'host-incompatible'
      | 'lower-score'
      | 'legacy-role'
      | 'explicit-conflict'
    score?: number
  }>
}

/**
 * White-Box Decision Receipt — directly rendered in L0/L1 UI ("complex inside, simple outside").
 */
export interface UserDecisionReceipt {
  headline: string
  headlineZh: string
  outcomeProfile: OutcomeProfileId
  complianceTier: ComplianceTier
  trustShield: TrustShieldSummary
  selectedSummary: Array<{
    capabilityId: string
    name: string
    whyZh: string
    whyEn: string
    riskLevel: CapabilityRiskLevel
    commercialUse: CommercialUseStatus
  }>
  permissionDigestZh: string
  permissionDigestEn: string
  estimatedStepCount: number
  hitlCheckpointCount: number
  contextBudgetTokens: number
  alternativesAvailable: number
}

/**
 * Canonical Workflow IR v1 — single compiled intermediate representation
 * consumed by CLI, MCP, OrchestratorDaemon, Studio, and scale-os Configurator.
 */
export interface WorkflowIRv1 {
  irVersion: 1
  irId: string
  generatedAt: string
  engineVersion: string

  /** Normalized task & routing context */
  task: {
    id?: string
    prompt: string
    intent: WorkflowIntent
    level: SkillTaskLevel
    outcomeProfile: OutcomeProfileId
    track: 'engineering' | 'industry'
    blastRadius: BlastRadius
    executionMode: ExecutionMode
    adaptiveProfile: WorkflowProfile
    collaboration: CollaborationMode
  }

  environment: DetectedEnvironmentContext
  compliance: ComplianceCeiling

  /** Executable Acyclic Graph */
  stages: Array<{ stage: SkillWorkflowStage; nodeIds: string[] }>
  nodes: WorkflowIRNode[]
  edges: WorkflowIREdge[]
  hitlCheckpoints: HitlCheckpoint[]

  /** Verification & Artifact Contract */
  verificationLadder: UniversalVerificationStepId[]
  gates: string[]
  requiredArtifacts: string[]
  guardrails: string[]

  /** White-box transparency & arbitration provenance */
  arbitrationLog: MutexArbitrationRecord[]
  excludedByCompliance: Array<{ capabilityId: string; reason: string }>
  escalationReasons: string[]
  receipt: UserDecisionReceipt

  /** Feedback loop metadata for SkillOutcomeStore */
  telemetry: {
    compositionHash: string
    domainKey: string
    recordOutcomeOnFinish: boolean
  }
}

/** Reproducible lockfile emitted alongside WorkflowIRv1 (.scale/workflow.lock.json) */
export interface WorkflowLockV1 {
  lockVersion: 1
  irId: string
  engineVersion: string
  outcomeProfile: OutcomeProfileId
  complianceTier: ComplianceTier
  generatedAt: string
  capabilities: Array<{
    id: string
    version: string
    sourceRepo: string
    sha256: string
    riskLevel: CapabilityRiskLevel
    commercialUse: CommercialUseStatus
    mutexGroup?: string
  }>
}

export interface HostCompileResult {
  hostId: string
  compilerKind: 'claude-code' | 'codex' | 'opencode' | 'antigravity' | 'dsh' | 'magpie' | 'generic'
  files: Array<{ path: string; content: string }>
  lock: WorkflowLockV1
}

export interface RecordWorkflowExecutionOutcomeInput {
  success: boolean
  gatePassed: boolean
  durationMs?: number
  tokenCost?: number
  notes?: string
  timestamp?: string
}

/** Unified Facade Request & Interface */
export interface PlanWorkflowRequest {
  prompt: string
  taskId?: string
  projectDir?: string
  scaleDir?: string
  outcomeProfile?: OutcomeProfileId
  intent?: WorkflowIntent
  level?: SkillTaskLevel
  blastRadius?: BlastRadius
  executionMode?: ExecutionMode
  complianceTier?: ComplianceTier
  targetHost?: string
  changedFiles?: string[]
  services?: string[]
  pinnedCapabilities?: string[]
  excludedCapabilities?: string[]
  maxContextTokens?: number
  /** Optional evaluator/governance signals routed through AdaptiveWorkflowRouter */
  adaptiveInput?: AdaptiveWorkflowRouterInput
  /** Optional custom or extended capability manifests (e.g. enterprise registry or tests) */
  additionalManifests?: CapabilityManifestV1[]
  /** Override built-in manifest catalog entirely when testing custom registries */
  manifestCatalogOverride?: CapabilityManifestV1[]
  /** Offline environment hint */
  offlineMode?: boolean
}

export interface WorkflowFacade {
  planWorkflow(request: PlanWorkflowRequest): Promise<WorkflowIRv1>
  compileForHost(ir: WorkflowIRv1, hostId: string): HostCompileResult
  recordExecutionOutcome(ir: WorkflowIRv1, outcome: RecordWorkflowExecutionOutcomeInput): void
}
