# SCALE Engine — Workflow IR v1 & Capability Manifest v1 Specification

> **Status:** Draft for Review (linked to [ADR-0007](../adr/proposed/ADR-0007-workflow-ir-v1-and-capability-manifest.md))  
> **Baseline:** `@hongmaple0820/scale-engine` `v0.63.0`  
> **Design Principle:** **Complex inside the kernel, effortless for the user** — deterministic compilation, machine-verifiable permissions & licenses, zero-collision mutual-exclusion routing, and a single white-box decision receipt.

---

## 1. Compiler Architecture Overview

`WorkflowFacade` acts as the single orchestration frontend over `scale-engine` v0.63.0's five existing decision engines, compiling user intent and host context into a deterministic **`WorkflowIRv1`** that targets both execution backends and user-facing UI surfaces.

```mermaid
flowchart LR
  subgraph Inputs["1. Inputs (Auto-Inferred First)"]
    I1["User Intent / Outcome Profile"]
    I2["Env Probe (OS, Hosts, Files, Offline)"]
    I3["ComplianceTier (personal / oss / enterprise)"]
  end

  subgraph Kernel["2. WorkflowFacade (Strangler-Fig Composition)"]
    K1["WorkflowProfileResolver<br/>(Profile × Intent × BlastRadius)"]
    K2["AdaptiveWorkflowRouter<br/>(Risk & Uncertainty Escalation)"]
    K3["SkillPlanner + CapabilityManifestV1<br/>(Domain Detect + Compliance Filter)"]
    K4["Mutex Arbitrator + SkillOutcomeStore<br/>(1 Winner/Group + Bayesian & Synergy Boost)"]
    K5["SkillComposer<br/>(Acyclic Staged DAG Builder)"]
  end

  subgraph IR["3. Canonical Intermediate Representation"]
    W["WorkflowIRv1<br/>+ WorkflowLockV1<br/>+ UserDecisionReceipt"]
  end

  subgraph Targets["4. Multi-Target Compilers & Surfaces"]
    T1["Host Configs<br/>(Claude / Codex / OpenCode / Antigravity / DSH / Magpie)"]
    T2["Runtime Execution<br/>(OrchestratorDaemon / Shield Hooks / MCP)"]
    T3["Zero-Wizard UI<br/>(scale-os Receipt Card / Studio / CLI TUI)"]
  end

  Inputs --> Kernel --> IR --> Targets
```

### Design Invariants
1. **Zero runtime dependencies in contract types:** All types below are designed to live in `src/shared/workflowIrTypes.ts` so `scale-engine` (`src/`), MCP App (`dashboard/mcp-app/`), and `scale-os` (`src/lib/`) import the exact same schema.
2. **100% backward compatible with v0.63.0:** Every existing `ProjectProfileId`, `WorkflowIntent`, `BlastRadius`, `ExecutionMode`, `WorkflowProfile`, `SkillWorkflowStage`, and `SkillOutcomeStats` type is preserved without breaking renames.
3. **Fail-closed on compliance, fail-open on UX:** Missing permission/license metadata never silently passes `enterprise-strict` or `opensource-pure`; instead the arbitrator selects a compliant alternative and records the exclusion in `arbitrationLog`.

---

## 2. Capability Manifest v1 — TypeScript Contract

> Target module (P1-B): `src/shared/workflowIrTypes.ts`  
> Purpose: Give every Skill, MCP Server, CLI Tool, and Industry Pack an App-Store-grade machine-readable declaration of **what it can touch, whether it is safe for commercial/enterprise use, and which skills it competes with**.

```ts
// ═══════════════════════════════════════════════════════════════════════════
// Part A — Capability Manifest v1 (Permissions, License, Trust & Mutex)
// ═══════════════════════════════════════════════════════════════════════════

/** Coarse security risk tier derived strictly from declared permissions */
export type CapabilityRiskLevel = 'P0' | 'P1' | 'P2' | 'P3'
// P0 = Pure reasoning / read-only analysis (no fs write, no shell, no external network)
// P1 = Workspace-scoped reversible write OR read-only public web/API fetch
// P2 = Local shell execution (allowlisted) OR authenticated external API read/write
// P3 = Irreversible external side-effects (publish/pay/delete/send), unrestricted shell, or credential access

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
  /** Computed or declared risk ceiling; validator enforces riskLevel >= max(fieldRisk) */
  riskLevel: CapabilityRiskLevel
}

export type CommercialUseStatus =
  | 'allowed'          // Permissive OSS (MIT/Apache-2.0/BSD/ISC) or explicit commercial-free artifact
  | 'internal-only'    // Free for personal & internal enterprise use; commercial redistribution/resale requires license
  | 'non-commercial'   // PolyForm Noncommercial / CC-BY-NC — blocked in commercial/enterprise tiers
  | 'paid-license'     // Requires commercial subscription or API billing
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
 * - legacy: Preserved for SEO/index compatibility; excluded from auto-routing
 */
export type CapabilityCurationRole = 'canonical' | 'alternative' | 'legacy'

export type CapabilityVerificationStatus = 'verified' | 'community' | 'unverified'

export type CapabilityKind = 'skill' | 'mcp' | 'cli' | 'workflow-pack' | 'gate'

export interface CapabilityCompatibility {
  /** Host IDs (e.g. 'claude-code', 'codex', 'opencode', 'antigravity', 'cursor', 'dsh', 'magpie', '*') */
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

  /** Authoritative upstream source (validated by verify:skills-integrity) */
  sourceRepo: string
  homepage?: string
  installCommand?: Partial<Record<string, string>>
  sha256?: string

  /** Routing & taxonomy */
  track: 'engineering' | 'industry' | 'universal'
  domains: string[]
  tags: string[]
  stages: Array<'DEFINE' | 'PLAN' | 'BUILD' | 'VERIFY' | 'REVIEW' | 'SHIP'>

  /** Mutual-exclusion & composition constraints */
  role: CapabilityCurationRole
  /**
   * Mutually exclusive functional slot (e.g. 'engineering.tdd', 'engineering.planning',
   * 'engineering.code-review', 'legal.contract-audit'). At most ONE skill per mutexGroup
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
```

### Permission Risk Derivation Matrix (`P0`–`P3`)

Static validation enforces that `permissions.riskLevel` can **never** be lower than the maximum risk implied by its individual axes:

| Risk Tier | `fs` | `network` | `shell` | `secrets` | `sideEffect` | Default Execution Policy |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **`P0`** | `none` / `read-workspace` | `none` | `none` | `none` | `none` | Auto-run silently |
| **`P1`** | `write-workspace` | `allowlisted-read` / `public-read` | `allowlisted-readonly` | `none` | `reversible-local` | Auto-run with receipt log |
| **`P2`** | `read-host` | `authenticated-write` | `allowlisted-build` | `scoped-env-read` / `vault-mediated` | `external-draft` | Auto-run in `personal-lite`; confirm once in `enterprise-strict` |
| **`P3`** | `write-host` | `unrestricted` | `unrestricted` | `raw-credentials` | `irreversible-external` | **Always require explicit Human-in-the-Loop (HITL) confirmation** |

---

## 3. Workflow IR v1 — TypeScript Contract

> Aligned directly with existing `scale-engine` v0.63.0 types:  
> `ProjectProfileId`, `WorkflowIntent`, `BlastRadius`, `ExecutionMode`, `CollaborationMode`, `VerificationStepId` (`WorkflowProfileResolver.ts`), `WorkflowProfile` (`AdaptiveWorkflowRouter.ts`), `SkillTaskLevel` (`SkillRoutingTypes.ts`), and `SkillWorkflowStage`, `SkillOutcomeStats`, `SkillSynergyStats` (`skillHubTypes.ts`).

```ts
// ═══════════════════════════════════════════════════════════════════════════
// Part B — Workflow IR v1 (Outcome Profiles, Compliance Tiers, DAG & Receipt)
// ═══════════════════════════════════════════════════════════════════════════

import type {
  BlastRadius,
  CollaborationMode,
  ExecutionMode,
  ProjectProfileId,
  VerificationStepId,
  WorkflowIntent,
} from '../workflow/WorkflowProfileResolver.js'
import type { WorkflowProfile } from '../workflow/AdaptiveWorkflowRouter.js'
import type { SkillTaskLevel } from '../skills/routing/SkillRoutingTypes.js'
import type { SkillWorkflowStage } from './skillHubTypes.js'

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
  | 'opensource-pure'      // Only verified OSS/commercial-safe skills (no unknown/non-commercial), strict attribution
  | 'enterprise-strict'    // Local-first, P0-P1 auto / P2-P3 HITL, commercialUse allowed/internal-only, full audit trail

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
  /** Resolved effective permission boundary for this step (<= ceiling) */
  permissions: CapabilityPermissions
  license: CapabilityLicensePolicy
  /** Parallel execution lane (nodes in same stage & lane without edge may run concurrently) */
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
  trigger: 'high-risk-permission' | 'irreversible-side-effect' | 'compliance-boundary' | 'blast-radius' | 'ambiguity'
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
    reason: 'compliance-blocked' | 'host-incompatible' | 'lower-score' | 'legacy-role' | 'explicit-conflict'
    score?: number
  }>
}

/**
 * White-Box Decision Receipt — directly rendered in L0/L1 UI ("complex inside, simple outside").
 * Explains in plain language what will run, why, what it touches, and whether it is safe for commercial use.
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

/** Unified Facade Entrypoint (P1-B implementation target: src/workflow/WorkflowFacade.ts) */
export interface PlanWorkflowRequest {
  prompt: string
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
  pinnedCapabilities?: string[]
  excludedCapabilities?: string[]
  maxContextTokens?: number
}

export interface WorkflowFacade {
  planWorkflow(request: PlanWorkflowRequest): Promise<WorkflowIRv1>
  compileForHost(ir: WorkflowIRv1, hostId: string): { files: Array<{ path: string; content: string }>; lock: WorkflowLockV1 }
  recordExecutionOutcome(ir: WorkflowIRv1, outcome: { success: boolean; gatePassed: boolean; durationMs?: number; tokenCost?: number; notes?: string }): void
}
```

### Compliance Tier Default Ceilings

| `ComplianceTier` | `maxAutoRiskLevel` | `allowedCommercialStatuses` | `allowedDataResidency` | `allowUnverified` | `requireHitlOnExternalWrite` |
| :--- | :---: | :--- | :--- | :---: | :---: |
| **`personal-lite`** | `P2` | `allowed`, `internal-only`, `non-commercial`, `paid-license` | `local-only`, `cloud-optional`, `cloud-required` | `true` (with warning badge) | `false` (still blocks `P3` without HITL) |
| **`opensource-pure`** | `P1` | `allowed`, `internal-only` | `local-only`, `cloud-optional` | `false` | `true` |
| **`enterprise-strict`** | `P1` | `allowed`, `internal-only` | `local-only` (or explicitly allowlisted `cloud-optional`) | `false` | `true` + full audit trail |

---

## 4. Mutex-Group & Outcome-Driven Arbitration Rules

To solve the **clone collision problem** (e.g., 15 planning skills, 8 code-review skills, 3 TDD skills in `skills-data.json`), `WorkflowFacade` runs a deterministic 5-step arbitration pass before DAG construction:

1. **Compliance & Compatibility Hard Filter**
   - Drop any capability failing `compliance.allowedCommercialStatuses`, `compliance.allowedDataResidency`, `verificationStatus` (when `!allowUnverifiedCapabilities`), or `compatibility.hosts` (not matching `targetHost` or `'*'`).
   - Record every dropped item in `ir.excludedByCompliance` with a plain-language reason.
2. **Legacy & Conflict Filter**
   - Exclude `role === 'legacy'` from automatic selection unless explicitly requested via `pinnedCapabilities`.
   - Enforce bidirectional `conflictsWith`: if a higher-priority or pinned skill conflicts with a candidate, reject the candidate with reason `'explicit-conflict'`.
3. **Composite Candidate Scoring**
   - Reuses `SkillPlanner` domain score + `SkillDynamicIndex` lexical score + `SkillOutcomeStore.computeSkillOutcomeStats()` Bayesian `outcomeBoost` (`[-0.15, +0.25]`) + pairwise `SkillSynergyStats` boost (`[0, +0.10]` when co-occurring with an already-selected required skill):
   - `totalScore = domainScore * 0.40 + lexicalScore * 0.20 + curationBonus + outcomeBoost + synergyBoost + (staticPriority / 1000)`
   - Where `curationBonus = +0.18` for `role === 'canonical'`, `0` for `'alternative'`.
4. **Mutex-Group Winner Election (`<= 1` active capability per `mutexGroup`)**
   - Group all eligible candidates by `mutexGroup`.
   - Tie-break deterministically: `pinnedCapabilities` > `required` (from Profile/Policy) > highest `totalScore` > lower `riskLevel` (`P0 < P1 < P2 < P3`) > alphabetical `id`.
   - Emit winner into `ir.nodes`; log runners-up into `ir.arbitrationLog` so users can swap them in 1 click inside the L1 drawer.
5. **Context Budget Guard & Promotion Feedback**
   - Enforce `sum(node.contextCostTokens) <= maxContextTokens` (default `1,500` tokens for常驻规则 / `4,000` for active turn bundle), trimming lowest-score `supporting` nodes first while never dropping `required` or `verifier` nodes.
   - An `alternative` skill may only overtake a `canonical` skill automatically when `SkillOutcomeStore` records `runs >= 10`, `bayesianScore` exceeds the incumbent by `>= +0.12`, and `Baseline-vs-Candidate` backtest (`cortex-promotion`) reports zero regression.

### Standard Mutex Groups (Initial Registry)

| `mutexGroup` | Purpose | Default `canonical` Winner | Typical `alternative` Candidates |
| :--- | :--- | :--- | :--- |
| `eng.planning` | Task specification & plan decomposition | `planning` (scale-engine built-in) | `writing-plans`, `ralplan`, `openspec-propose`, `speckit-plan` |
| `eng.tdd` | Test-driven execution discipline | `tdd` (scale-engine built-in) | `mp-tdd`, `ecc-tdd-workflow` |
| `eng.debugging` | Root-cause diagnosis loop | `debugging` (scale-engine built-in) | `systematic-debugging`, `diagnose`, `investigate` |
| `eng.code-review` | Independent pre-merge quality review | `code-review` (scale-engine built-in) | `review`, `ce-review`, `ecc-code-review` |
| `eng.ui-design` | Anti-template frontend craft & responsive UX | `frontend-design` + `fe-design-discipline` | `impeccable`, `taste-skill`, `ui-ux-pro-max` |
| `eng.memory` | Cross-session tiered memory OS | `memloom` | `gbrain-memory`, `openwolf`, `mem0` |
| `ind.doc-parse` | PDF / Office / OCR ingestion | `liteparse` | `memect-ppx`, `anthropic-doc-skills` |
| `ind.slide-deck` | Presentation & visual deck generation | `pptx` / `ppt-master` | `guizang-ppt`, `html-anything` |
| `ind.legal-audit` | Contract risk & clause redlining | `legal-contract-review` (curated) | `claude-legal` |
| `ind.finance-audit` | Financial reconciliation & forecasting | `finance-analyst` (curated) | `stock-analysis-skill` |

---

## 5. Cross-Industry Outcome Profile Showcase Catalog (12 Profiles)

### A. Software Engineering Track (6 Existing `ProjectProfileId` — Preserved & Upgraded with Ceilings)

| Profile ID | Target Users | Canonical Default Bundle | Permission Ceiling (Auto) | Verification Ladder | Mandatory HITL Trigger |
| :--- | :--- | :--- | :---: | :--- | :--- |
| **`web-app`** | Full-stack / frontend web builders | `planning`, `frontend-design`, `tdd`, `code-review`, `webapp-testing` | `P1` | `static → typecheck → focused-unit → golden-e2e` | Public API/schema change or prod deploy |
| **`desktop-native`** | Tauri / Electron / native desktop teams | `planning`, `frontend-design`, `tdd`, `code-review`, `desktop-prepack-gate` | `P2` | `static → typecheck → focused-unit → built-smoke → golden-e2e` | Installer signing, native permissions, OS registry/hook edits |
| **`agent-runtime`** | AI Agent / MCP / CLI kernel engineers | `planning`, `tdd`, `code-review`, `security-audit` | `P2` | `static → typecheck → focused-unit → built-smoke` | Policy/Shield/Sandbox boundary changes |
| **`backend-service`** | API / microservice / DB teams | `planning`, `api-design`, `tdd`, `security-audit`, `code-review` | `P1` | `static → typecheck → focused-unit → built-smoke` | DB migration, auth/RBAC, payment/idempotency changes |
| **`static-site`** | Docs portals, product landing sites | `planning`, `frontend-design`, `update-docs`, `code-review` | `P1` | `static → golden-e2e` | Custom domain DNS / CDN deployment |
| **`monorepo`** | Multi-package / multi-repo teams | `planning`, `tdd`, `code-review`, `affected-test-graph` | `P1` | `static → typecheck → focused-unit → built-smoke` | Cross-package public contract break (requires ADR + upgrade guide) |

### B. Cross-Industry Track (6 New `IndustryOutcomeProfileId` — Universal Non-Code Workflows)

| Profile ID | Target Scenario & Users | Stage Pipeline & Canonical Combo | Permission Ceiling & Residency | Verification Assertions | Mandatory HITL & Compliance Guardrails |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`content-studio`** | 公众号、X/小红书、技术专栏、产品宣发创作者 | `DEFINE`(选题对齐) → `PLAN`(大纲与信源) → `BUILD`(`blog-writer` + `visual-design-foundations`) → `VERIFY`(`fact-citation` + 去AI腔) → `SHIP`(多平台排版/海报草稿) | `P1` · `local-only` / `cloud-optional` (`allowed`) | `fact-citation`, `privacy-redaction` | 外发至公众号/X/飞书群前**必经 HITL 确认**；严禁编造数据与引用 |
| **`legal-review`** | 企业法务、创业者、自由职业者（合同/协议初审） | `DEFINE`(立场与交易背景) → `PLAN`(风险清单) → `BUILD`(`liteparse` 解析 + `legal-contract-review` 条款标红) → `VERIFY`(`fact-citation` 逐条回指原文 + `disclaimer-check`) → `REVIEW`(`human-signoff`) | **`P0`–`P1` 严格纯本地** · `local-only` (`allowed` / `internal-only`) | `fact-citation`, `disclaimer-check`, `privacy-redaction`, `human-signoff` | **禁止上传合同原文至未授权云端**；输出强制声明“辅助初审，非正式法律意见”，签署前必须人工复核 |
| **`finance-analysis`** | 中小企业主、财务、运营（P&L/现金流/定价/预算） | `DEFINE`(口径确认) → `PLAN`(指标树) → `BUILD`(`xlsx` + `finance-analyst` 确定性脚本计算) → `VERIFY`(`calc-reconcile` 勾稽核平) → `SHIP`(可编辑表格 + 图表报告) | **`P1` 本地沙箱计算** · `local-only` (`allowed` / `internal-only`) | `calc-reconcile`, `privacy-redaction`, `disclaimer-check` | **严禁模型心算核心财务汇总**，所有口径须经本地脚本复算并附原始表行号；敏感账目仅本地处理 |
| **`market-research`** | 产品经理、投资研究、行业分析师（竞品与市场调研） | `DEFINE`(研究问题) → `PLAN`(信源矩阵) → `BUILD`(`web-reader` / `aminer-deep-search` + `market-research-reports`) → `VERIFY`(`fact-citation` 一手源交叉验证) → `SHIP`(结构化报告 + 对比表) | `P1` (`allowlisted-read` / `public-read`) · `cloud-optional` (`allowed`) | `fact-citation`, `privacy-redaction` | 明确区分**实测一手事实**与**推论/估算**；每个数据点强制标注抓取日期与来源链接 |
| **`education-career`** | 求职者、学生、教研与科研人员（简历/文献/备考） | `DEFINE`(目标岗位/课题) → `PLAN`(差距清单) → `BUILD`(`jd-resume-tailor` / `literature-survey` / `study-buddy`) → `VERIFY`(`fact-citation` 核验真实经历与文献存在性) → `SHIP`(`docx` / `pdf` / 练习卡片) | `P1` · `local-only` / `cloud-optional` (`allowed`) | `fact-citation`, `privacy-redaction` | **严禁编造论文引用或虚构履历**；导出简历前提醒脱敏手机号/身份证号 |
| **`personal-ops`** | 个人效率与办公自动化（文档整理、PPT、磁盘巡检） | `DEFINE`(任务目标) → `PLAN`(只读扫描与变更预览) → `BUILD`(`storage-analyzer` / `docx` / `pptx` / `xlsx`) → `VERIFY`(变更前后清单核对) → `SHIP`(可回滚交付) | `P1`（读取默认，删除/覆写升 `P3`）· `local-only` (`allowed`) | `privacy-redaction`, `human-signoff` (on delete) | **先只读出报告，再确认执行**；任何删除、移动系统目录或外发邮件动作强制 HITL 二次确认 |

---

## 6. Strangler-Fig Migration Matrix (Zero-Breakage Mapping to Existing Code)

| Existing Asset (v0.63.0 / `scale-os`) | Role in P1–P2 Transition | Action |
| :--- | :--- | :--- |
| `src/workflow/WorkflowProfileResolver.ts` | Provides `projectProfile × intent × blastRadius × executionMode` base plan | **Wrap** inside `WorkflowFacade`; extend profile registry with the 6 `IndustryOutcomeProfileId` presets |
| `src/workflow/AdaptiveWorkflowRouter.ts` | Provides `evaluator` risk/uncertainty escalation & `gateOverrides` | **Wrap** inside `WorkflowFacade` escalation pass |
| `src/skills/routing/SkillPlanner.ts` & `SkillPolicy.ts` | Provides domain classification & policy-required skills | **Wrap** inside `WorkflowFacade` candidate recall pass; add industry domains |
| `src/skills/SkillComposer.ts` | Provides acyclic staged DAG builder (`assertAcyclic`, `topologicalOrderNodes`) | **Upgrade** to consume `CapabilityManifestV1`, enforce `mutexGroup` arbitration, and emit `WorkflowIRv1` |
| `src/skills/SkillOutcomeStore.ts` | Provides Bayesian `outcomeBoost` & `SkillSynergyStats` | **Wire directly** into `WorkflowFacade` scoring & post-run outcome recording |
| `src/workflow/dag/WorkflowOrchestrator.ts` | Legacy v0.10.0 parallel DAG orchestrator | **Deprecate** (keep behind compatibility export until P1-D equivalence tests complete) |
| `scale-os/src/lib/config/workflow-adapters.ts` | Legacy v2.1 web schema drifted at `scale-engine v0.50.x` | **Replace in P2** with `WorkflowIRv1` + `UserDecisionReceipt` consumer |
| `scale-os/src/lib/skills-data.json` (197 entries, P0-cleaned) | Web skill catalog & SEO directory | **Augment in P2** with `CapabilityManifestV1` fields (`permissions`, `license`, `role`, `mutexGroup`), keeping SEO catalog full while L0 configurator shows canonical winners only |

---

## 7. Open Review Questions (Before Writing P1-B Code)

1. **Manifest Backfill Strategy:** For the 197 existing entries in `scale-os/src/lib/skills-data.json`, should P1-B first hand-curate **30–40 core `canonical` skills** across the 12 Outcome Profiles (with verified permissions & licenses), while marking the remaining long-tail entries as `role: 'alternative', verificationStatus: 'community'`? *(Recommended: Yes — delivers immediate high-trust L0 UX without blocking on 197 manual audits.)*
2. **Default `ComplianceTier`:** Should CLI/Web default to `opensource-pure` (safe for both personal & commercial internal use out of the box) with 1-click toggle to `personal-lite` or `enterprise-strict`? *(Recommended: Yes.)*
3. **Host Compiler Priority Order:** In P1-C, prioritize compilers in order: `Claude Code / Codex / OpenCode / Antigravity / DSH / Magpie` first, and emit generic `AGENTS.md + workflow.lock.json` fallback for the remaining hosts? *(Recommended: Yes.)*
