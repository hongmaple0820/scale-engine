# ADR-0007 — Unified Workflow IR v1, Capability Manifest v1 & Cross-Industry Outcome Profiles

- **Status**: proposed
- **Date**: 2026-12-29
- **Author**: SCALE Engine Architecture Review
- **Related Spec**: [WORKFLOW_IR_V1_SPEC.md](../../architecture/WORKFLOW_IR_V1_SPEC.md)
- **Baseline Version**: `@hongmaple0820/scale-engine` `v0.63.0`

---

## Context

`scale-engine` v0.63.0 already implements five high-value workflow & skill subsystems, yet they remain loosely stitched together across separate outputs and schemas:

1. **`WorkflowProfileResolver`** (`src/workflow/WorkflowProfileResolver.ts`): resolves `ProjectProfileId` (6 software-only repo types) × `WorkflowIntent` × `BlastRadius` × `ExecutionMode` into a flat `ResolvedWorkflowPlan`.
2. **`AdaptiveWorkflowRouter`** (`src/workflow/AdaptiveWorkflowRouter.ts`): routes `ProgressiveGovernanceReport` + `AiOsEvaluatorIntelligence` + `AiOsToolStrategyPlan` into `AdaptiveWorkflowProfile` (`light | standard | strict | critical`) with `gateOverrides` and `behavioralConstraints`.
3. **`SkillPlanner`** (`src/skills/routing/SkillPlanner.ts` & `SkillPolicy.ts`): classifies `TaskIntent` across 23 hardcoded keyword/glob domains into `SkillPlan` (`requiredSkills`, `recommendedSkills`, `executionPlan`).
4. **`SkillComposer`** (`src/skills/SkillComposer.ts`): combines `SkillPlanner`, `SkillRadar`, `SkillDynamicIndex`, and `SkillOutcomeStore` into a staged DAG `ComposedSkillWorkflow` (`DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP`).
5. **`SkillOutcomeStore`** (`src/skills/SkillOutcomeStore.ts`): records `skill-outcomes.jsonl` and computes Bayesian-smoothed `winRate`, `outcomeBoost` (`[-0.15, +0.25]`), and pairwise `SkillSynergyStats`.

Meanwhile, the user-facing configurator (`scale-os`) maintains a parallel `WorkflowState v2.1` schema (`workflow-adapters.ts`, drifted at `v0.50.x`), and both catalogs lack machine-readable permission, license, commercial-use, data-residency, and mutual-exclusion metadata. This produces four concrete problems:

- **Schema & Runtime Drift:** Five internal producers emit incompatible shapes; downstream hosts (Claude Code, Codex, OpenCode, Antigravity, DSH, Magpie, Web Configurator) must re-implement translation logic.
- **Clone Collision & Context Bloat:** Without `mutexGroup` or `canonical` vs `alternative` declarations, semantically identical skills (e.g., multiple TDD, planning, or review skills) can be co-selected into the same workflow, burning context tokens and issuing conflicting instructions.
- **Opaque Security & Commercial Compliance:** Skills carry no structured `fs / network / shell / secrets / sideEffect` capability bounds or `commercialUse / dataResidency` declarations, preventing enterprise teams and non-technical users from trusting automated routing.
- **Software-Only Ceiling:** `ProjectProfileId` and `VerificationStepId` assume code repositories (`typecheck`, `focused-unit`), blocking expansion into content, legal, finance, research, education, and personal office workflows.

---

## Decision

Adopt a **Strangler-Fig compiler architecture** centered on three canonical contracts specified in [WORKFLOW_IR_V1_SPEC.md](../../architecture/WORKFLOW_IR_V1_SPEC.md):

1. **Introduce `CapabilityManifestV1` as the mandatory metadata contract for all skills, MCP servers, and workflow templates.**
   - Every capability declares structured permissions (`P0–P3` risk tier + `fs`, `network`, `shell`, `secrets`, `sideEffect`), commercial/open-source licensing (`spdx`, `commercialUse`, `attributionRequired`, `dataResidency`), ecosystem slot (`role: 'canonical' | 'alternative' | 'legacy'`), and mutual-exclusion rules (`mutexGroup`, `conflictsWith`, `requires`).
   - Any skill missing a verified manifest is automatically downgraded to `unverified` (excluded from auto-routing under `enterprise-strict` and `opensource-pure` compliance tiers; manual opt-in only).

2. **Introduce `WorkflowIRv1` as the single intermediate representation emitted by a unified `WorkflowFacade` (`planWorkflow()`).**
   - `WorkflowFacade` wraps (without immediately rewriting) `WorkflowProfileResolver`, `AdaptiveWorkflowRouter`, `SkillPlanner`, `SkillComposer`, and `SkillOutcomeStore`.
   - `WorkflowIRv1` unifies staged DAG execution (`DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP`), universal + code verification assertions, explicit HITL checkpoints, deterministic mutual-exclusion arbitration, `WorkflowLockV1` reproducibility, and a first-class **`UserDecisionReceipt`** projection so frontends can show a single white-box summary card instead of a 7-step form.

3. **Generalize `ProjectProfileId` to `OutcomeProfileId` (`engineering` + `industry` tracks) paired with `ComplianceTier` (`personal-lite | opensource-pure | enterprise-strict`).**
   - All 6 existing `ProjectProfileId` values remain valid verbatim (`100%` backward-compatible).
   - Add 6 curated cross-industry Outcome Profiles (`content-studio`, `legal-review`, `finance-analysis`, `market-research`, `education-career`, `personal-ops`), each defining one `canonical` default skill bundle, explicit permission ceilings, domain-native verification checks, and mandatory human-signoff boundaries.

4. **Enforce deterministic Mutex-Group Arbitration fed by `SkillOutcomeStore`.**
   - Each `mutexGroup` emits **at most one** active winner per workflow run, ranked by: compliance & permission eligibility → host compatibility → explicit user pin → `canonical` role → Bayesian `outcomeBoost` + pairwise `synergyBoost` → static priority.
   - Rejected alternatives remain inspectable in `ir.arbitrationLog` and L1/L2 UI drawers.

---

## Alternatives considered

### Alternative A — Expand the existing skill catalogs directly without an IR or Manifest

- **Idea:** Keep `WorkflowProfileResolver` and `scale-os/skills-data.json` as-is and ingest hundreds of new industry `SKILL.md` entries directly.
- **Why rejected:** P0 audit already uncovered 169 catalog integrity violations (duplicate IDs, 42 misattributed `sourceRepo` values, 110 copy-paste install commands, 0/198 permission/license entries). Adding volume before introducing `CapabilityManifestV1` and `mutexGroup` would amplify routing collisions, prompt bloat, and commercial compliance risk.

### Alternative B — Big-bang rewrite of `src/workflow/` and `src/skills/` (deleting existing orchestrators first)

- **Idea:** Delete the overlapping orchestrators (`WorkflowOrchestrator.ts`, `dag/WorkflowOrchestrator.ts`, `WorkflowEngine.ts`, `ShipPipeline.ts`) and build a greenfield Super-Agent runtime from scratch.
- **Why rejected:** `scale-engine` has 600 source files, 373 test suites, and published npm/plugin consumers (`v0.63.0`). A big-bang rewrite carries unacceptable regression risk and freezes delivery for months. The Strangler-Fig `WorkflowFacade` delivers the unified IR and cross-industry routing immediately while allowing legacy entrypoints to be deprecated behind equivalence tests.

### Alternative C — Pure LLM-driven dynamic routing (no deterministic IR or lockfile)

- **Idea:** Feed all skill descriptions into an LLM prompt at runtime and let the model pick skills, order steps, and decide permissions dynamically.
- **Why rejected:** Non-deterministic routing breaks enterprise auditability, increases latency and token cost on every run, and allows prompt injection to escalate tool permissions. Keeping routing deterministic in `WorkflowIRv1` (with LLM limited to bounded intent/ambiguity clarification before IR compilation) preserves security boundaries, zero-LLM offline operation, and reproducible `workflow.lock.json` snapshots.

---

## Consequences & Rollout Plan

### Positive
- **Single source of truth** across `scale-engine` CLI/MCP/Studio and `scale-os` Web Configurator, eliminating version drift.
- **Simple UX backed by rigorous governance:** End users select an intent or Outcome Profile and review one `UserDecisionReceipt` card; experts still retain full DAG and override control.
- **Safe cross-industry adoption:** Explicit permission ceilings, commercial-use badges, and non-code verification gates make the engine usable beyond software teams.
- **Closed-loop quality flywheel:** `SkillOutcomeStore` win rates and `Baseline-vs-Candidate` backtests directly govern which skill holds the `canonical` slot.

### Trade-offs & Mitigations
- **Manifest authoring overhead:** Existing skills need `CapabilityManifestV1` annotations. *Mitigation:* Ship an automated migration & inference script that drafts manifests from `SKILL.md` frontmatter and `allowedTools`, flagging uncertain entries as `unverified` until human signoff.
- **Temporary dual-surface coexistence:** During P1–P2, `WorkflowFacade` coexists with legacy entrypoints. *Mitigation:* Mark duplicate legacy orchestrators `@deprecated` in JSDoc, route all new CLI/MCP/Web callers exclusively through `WorkflowFacade`, and enforce contract parity tests before removal.

### Phased Rollout
1. **P1-A (This ADR + Spec):** Review and freeze `CapabilityManifestV1` & `WorkflowIRv1` TypeScript contracts and the 12 Outcome Profiles.
2. **P1-B (Types & Facade):** Land `src/shared/workflowIrTypes.ts` (zero-dependency shared types) and `src/workflow/WorkflowFacade.ts` wrapping existing resolvers with unit + equivalence tests.
3. **P1-C (Compiler Backends & Lockfile):** Emit host configs (Claude/Codex/OpenCode/Antigravity/DSH/Magpie) and `.scale/workflow.lock.json` from `WorkflowIRv1`; sync `scale-os` configurator to consume `WorkflowIRv1` + `UserDecisionReceipt`.
4. **P1-D (Deprecation):** Sunset duplicate `src/workflow/dag/WorkflowOrchestrator.ts` and legacy `scale-os/workflow-adapters.ts` v2.1 once parity tests stay green across two minor releases.

---

## Verification & Exit Criteria (for Promotion to `implemented`)

- `WorkflowIRv1` and `CapabilityManifestV1` compile under strict TypeScript (`tsc --noEmit`) with zero runtime dependencies in `src/shared/`.
- Equivalence tests prove `WorkflowFacade.planWorkflow()` preserves 100% of existing `WorkflowProfileResolver` and `SkillPlanner` invariants for all 6 engineering profiles.
- Arbitration tests verify: (a) at most 1 skill per `mutexGroup`, (b) `enterprise-strict` blocks `commercialUse: 'restricted' | 'unknown'` and `dataResidency: 'cloud-required'` skills, (c) `SkillOutcomeStore` positive/negative boosts deterministically break ties without violating compliance ceilings.
- All 6 cross-industry Outcome Profiles pass golden-prompt routing tests with valid `UserDecisionReceipt` output and explicit HITL checkpoints.
- `npm run verify:adr` and `npm run docs:health` pass with zero findings.
