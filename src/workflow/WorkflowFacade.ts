// SCALE Engine — Unified Workflow Facade (Strangler-Fig Compiler Frontend)
// Wraps WorkflowProfileResolver, AdaptiveWorkflowRouter, SkillPlanner, SkillComposer concepts,
// and SkillOutcomeStore into a single deterministic WorkflowIRv1 + UserDecisionReceipt + WorkflowLockV1.
// See: docs/adr/proposed/ADR-0007-workflow-ir-v1-and-capability-manifest.md
//      docs/architecture/WORKFLOW_IR_V1_SPEC.md

import { createHash } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { SCALE_ENGINE_VERSION } from '../version.js'
import {
  PROJECT_PROFILE_IDS,
  inferProjectProfile,
  resolveWorkflowOrchestrationPlan,
  type BlastRadius,
  type CollaborationMode,
  type ExecutionMode,
  type ProjectProfileId,
  type WorkflowIntent,
} from './WorkflowProfileResolver.js'
import {
  routeAdaptiveWorkflow,
  type WorkflowProfile,
} from './AdaptiveWorkflowRouter.js'
import {
  createSkillPlan,
  loadSkillRoutingPolicy,
} from '../skills/routing/index.js'
import type { SkillTaskLevel } from '../skills/routing/SkillRoutingTypes.js'
import { tokenizeBilingual } from '../skills/SkillDynamicIndex.js'
import {
  computeSkillOutcomeStats,
  recordSkillOutcome,
} from '../skills/SkillOutcomeStore.js'
import type {
  SkillOutcomeStats,
  SkillSynergyStats,
  SkillWorkflowStage,
} from '../shared/skillHubTypes.js'
import type {
  CapabilityLicensePolicy,
  CapabilityManifestV1,
  CapabilityManifestValidationIssue,
  CapabilityManifestValidationResult,
  CapabilityPermissions,
  CapabilityRiskLevel,
  CapabilityVerificationStatus,
  ComplianceCeiling,
  ComplianceTier,
  DetectedEnvironmentContext,
  DomainVerificationStepId,
  HitlCheckpoint,
  HostCompileResult,
  IndustryOutcomeProfileId,
  MutexArbitrationRecord,
  OutcomeProfileId,
  PlanWorkflowRequest,
  RecordWorkflowExecutionOutcomeInput,
  TrustShieldSummary,
  UniversalVerificationStepId,
  UserDecisionReceipt,
  WorkflowFacade,
  WorkflowIREdge,
  WorkflowIRNode,
  WorkflowIRv1,
  WorkflowLockV1,
} from '../shared/workflowIrTypes.js'

// ═══════════════════════════════════════════════════════════════════════════
// Constants & Ordered Enums
// ═══════════════════════════════════════════════════════════════════════════

export const DEFAULT_COMPLIANCE_TIER: ComplianceTier = 'opensource-pure'
export const DEFAULT_MAX_CONTEXT_TOKENS = 4000

export const PRIORITY_HOST_COMPILERS = [
  'claude-code',
  'codex',
  'opencode',
  'antigravity',
  'dsh',
  'magpie',
] as const

const STAGE_ORDER: readonly SkillWorkflowStage[] = [
  'DEFINE',
  'PLAN',
  'BUILD',
  'VERIFY',
  'REVIEW',
  'SHIP',
]

const RISK_ORDER: readonly CapabilityRiskLevel[] = ['P0', 'P1', 'P2', 'P3']
const PROFILE_ORDER: readonly WorkflowProfile[] = ['light', 'standard', 'strict', 'critical']

export const INDUSTRY_OUTCOME_PROFILE_IDS: readonly IndustryOutcomeProfileId[] = [
  'content-studio',
  'legal-review',
  'finance-analysis',
  'market-research',
  'education-career',
  'personal-ops',
]

export const OUTCOME_PROFILE_IDS: readonly OutcomeProfileId[] = [
  ...PROJECT_PROFILE_IDS,
  ...INDUSTRY_OUTCOME_PROFILE_IDS,
]

export const COMPLIANCE_CEILINGS: Record<ComplianceTier, ComplianceCeiling> = {
  'personal-lite': {
    tier: 'personal-lite',
    maxAutoRiskLevel: 'P2',
    allowedCommercialStatuses: ['allowed', 'internal-only', 'non-commercial', 'paid-license'],
    allowedDataResidency: ['local-only', 'cloud-optional', 'cloud-required'],
    allowUnverifiedCapabilities: true,
    requireHitlOnExternalWrite: false,
    requireAuditTrail: false,
  },
  'opensource-pure': {
    tier: 'opensource-pure',
    maxAutoRiskLevel: 'P1',
    allowedCommercialStatuses: ['allowed', 'internal-only'],
    allowedDataResidency: ['local-only', 'cloud-optional'],
    allowUnverifiedCapabilities: false,
    requireHitlOnExternalWrite: true,
    requireAuditTrail: false,
  },
  'enterprise-strict': {
    tier: 'enterprise-strict',
    maxAutoRiskLevel: 'P1',
    allowedCommercialStatuses: ['allowed', 'internal-only'],
    allowedDataResidency: ['local-only'],
    allowUnverifiedCapabilities: false,
    requireHitlOnExternalWrite: true,
    requireAuditTrail: true,
  },
}

function riskRank(level: CapabilityRiskLevel): number {
  return RISK_ORDER.indexOf(level)
}

function profileRank(profile: WorkflowProfile): number {
  return PROFILE_ORDER.indexOf(profile)
}

function stageIndex(stage: SkillWorkflowStage): number {
  return STAGE_ORDER.indexOf(stage)
}

export function isProjectProfileId(id: string): id is ProjectProfileId {
  return (PROJECT_PROFILE_IDS as readonly string[]).includes(id)
}

export function isIndustryOutcomeProfileId(id: string): id is IndustryOutcomeProfileId {
  return (INDUSTRY_OUTCOME_PROFILE_IDS as readonly string[]).includes(id)
}

// ═══════════════════════════════════════════════════════════════════════════
// Permission Risk Derivation, Validation & Trust Shield
// ═══════════════════════════════════════════════════════════════════════════

export function deriveMinimumRiskLevel(permissions: Omit<CapabilityPermissions, 'riskLevel'>): CapabilityRiskLevel {
  let maxRisk: CapabilityRiskLevel = 'P0'
  const bump = (next: CapabilityRiskLevel) => {
    if (riskRank(next) > riskRank(maxRisk)) maxRisk = next
  }

  if (permissions.fs === 'write-host') bump('P3')
  else if (permissions.fs === 'read-host') bump('P2')
  else if (permissions.fs === 'write-workspace') bump('P1')

  if (permissions.network === 'unrestricted') bump('P3')
  else if (permissions.network === 'authenticated-write') bump('P2')
  else if (permissions.network === 'allowlisted-read' || permissions.network === 'public-read') bump('P1')

  if (permissions.shell === 'unrestricted') bump('P3')
  else if (permissions.shell === 'allowlisted-build') bump('P2')
  else if (permissions.shell === 'allowlisted-readonly') bump('P1')

  if (permissions.secrets === 'raw-credentials') bump('P3')
  else if (permissions.secrets === 'scoped-env-read' || permissions.secrets === 'vault-mediated') bump('P2')

  if (permissions.sideEffect === 'irreversible-external') bump('P3')
  else if (permissions.sideEffect === 'external-draft') bump('P2')
  else if (permissions.sideEffect === 'reversible-local') bump('P1')

  return maxRisk
}

export function validateCapabilityManifest(manifest: CapabilityManifestV1): CapabilityManifestValidationResult {
  const issues: CapabilityManifestValidationIssue[] = []
  const computedMinRisk = deriveMinimumRiskLevel(manifest.permissions)

  if (!manifest.id?.trim()) {
    issues.push({ field: 'id', code: 'missing-required-field', message: 'Capability id must be non-empty.' })
  }
  if (!manifest.name?.trim()) {
    issues.push({ field: 'name', code: 'missing-required-field', message: 'Capability name must be non-empty.' })
  }
  if (!manifest.sourceRepo?.trim()) {
    issues.push({ field: 'sourceRepo', code: 'missing-required-field', message: 'Capability sourceRepo must be non-empty.' })
  }
  if (!manifest.license?.spdx?.trim()) {
    issues.push({ field: 'license.spdx', code: 'missing-required-field', message: 'License SPDX identifier must be non-empty.' })
  }
  if (!Array.isArray(manifest.stages) || manifest.stages.length === 0) {
    issues.push({ field: 'stages', code: 'empty-stages', message: 'Capability must declare at least one workflow stage.' })
  }
  if (!Array.isArray(manifest.compatibility?.hosts) || manifest.compatibility.hosts.length === 0) {
    issues.push({ field: 'compatibility.hosts', code: 'empty-hosts', message: 'Capability must declare at least one compatible host or "*".' })
  }
  if (riskRank(manifest.permissions.riskLevel) < riskRank(computedMinRisk)) {
    issues.push({
      field: 'permissions.riskLevel',
      code: 'risk-underdeclared',
      message: `Declared riskLevel "${manifest.permissions.riskLevel}" is below derived minimum "${computedMinRisk}".`,
    })
  }
  if (
    (manifest.permissions.network === 'allowlisted-read' || manifest.permissions.network === 'authenticated-write') &&
    (!manifest.permissions.allowedHosts || manifest.permissions.allowedHosts.length === 0)
  ) {
    issues.push({
      field: 'permissions.allowedHosts',
      code: 'missing-allowed-hosts',
      message: `Network scope "${manifest.permissions.network}" requires explicit allowedHosts.`,
    })
  }
  if (
    (manifest.permissions.shell === 'allowlisted-readonly' || manifest.permissions.shell === 'allowlisted-build') &&
    (!manifest.permissions.allowedCommands || manifest.permissions.allowedCommands.length === 0)
  ) {
    issues.push({
      field: 'permissions.allowedCommands',
      code: 'missing-allowed-commands',
      message: `Shell scope "${manifest.permissions.shell}" requires explicit allowedCommands.`,
    })
  }

  return {
    valid: issues.length === 0,
    computedMinRisk,
    issues,
  }
}

export function deriveTrustShield(input: {
  maxRisk: CapabilityRiskLevel
  allCommercialOk: boolean
  allLocalOnly: boolean
  hasUnverified: boolean
  hitlCheckpointCount: number
}): TrustShieldSummary {
  const badges: string[] = []
  if (input.allLocalOnly) badges.push('纯本地')
  else badges.push('含网络读取')
  if (input.allCommercialOk) badges.push('可商用')
  else badges.push('商用受限')
  badges.push(`最高权限 ${input.maxRisk}`)
  if (input.hitlCheckpointCount > 0) badges.push(`${input.hitlCheckpointCount} 处人工确认`)

  if (input.hasUnverified || !input.allCommercialOk || input.maxRisk === 'P3') {
    return {
      level: input.maxRisk === 'P3' || input.hasUnverified ? 'red' : 'amber',
      headline: input.maxRisk === 'P3'
        ? 'High-impact actions guarded by mandatory confirmation'
        : 'Review compliance & permission boundaries before running',
      headlineZh: input.maxRisk === 'P3'
        ? '含高风险操作，已设置强制人工确认拦截'
        : '请先确认商用许可或外部权限边界后再执行',
      badges,
      commercialOk: input.allCommercialOk,
      localOnly: input.allLocalOnly,
      requiresConfirmation: input.hitlCheckpointCount > 0 || input.maxRisk === 'P3',
    }
  }

  if (input.maxRisk === 'P2' || !input.allLocalOnly || input.hitlCheckpointCount > 0) {
    return {
      level: 'amber',
      headline: 'Verified commercial-safe workflow with bounded permissions',
      headlineZh: '已审核可商用 · 权限边界清晰，关键动作前提示确认',
      badges,
      commercialOk: input.allCommercialOk,
      localOnly: input.allLocalOnly,
      requiresConfirmation: input.hitlCheckpointCount > 0,
    }
  }

  return {
    level: 'green',
    headline: 'Local-only, commercial-safe, zero-friction verified workflow',
    headlineZh: '纯本地 · 可商用 · 无需联网 · 放心一键执行',
    badges,
    commercialOk: true,
    localOnly: true,
    requiresConfirmation: false,
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Curated Built-In Capability Manifest Catalog (36 Core Skills / 10 Mutex Groups)
// ═══════════════════════════════════════════════════════════════════════════

interface ManifestSeed {
  id: string
  kind?: CapabilityManifestV1['kind']
  name: string
  nameZh: string
  summary: string
  summaryZh: string
  sourceRepo: string
  track: CapabilityManifestV1['track']
  domains: string[]
  tags: string[]
  stages: SkillWorkflowStage[]
  role: CapabilityManifestV1['role']
  mutexGroup?: string
  conflictsWith?: string[]
  requires?: string[]
  synergizesWith?: string[]
  verificationStatus?: CapabilityVerificationStatus
  permissions: CapabilityPermissions
  license: CapabilityLicensePolicy
  hosts?: string[]
  contextCostTokens?: number
  staticPriority?: number
}

function makeManifest(seed: ManifestSeed): CapabilityManifestV1 {
  const canonicalPayload = `${seed.id}@1.0.0:${seed.sourceRepo}:${seed.permissions.riskLevel}`
  const sha256 = createHash('sha256').update(canonicalPayload).digest('hex')
  return {
    manifestVersion: 1,
    id: seed.id,
    kind: seed.kind ?? 'skill',
    name: seed.name,
    nameZh: seed.nameZh,
    version: '1.0.0',
    summary: seed.summary,
    summaryZh: seed.summaryZh,
    sourceRepo: seed.sourceRepo,
    sha256,
    track: seed.track,
    domains: seed.domains,
    tags: seed.tags,
    stages: seed.stages,
    role: seed.role,
    mutexGroup: seed.mutexGroup,
    conflictsWith: seed.conflictsWith,
    requires: seed.requires,
    synergizesWith: seed.synergizesWith,
    verificationStatus: seed.verificationStatus ?? 'verified',
    permissions: seed.permissions,
    license: seed.license,
    compatibility: {
      hosts: seed.hosts ?? ['*'],
    },
    contextCostTokens: seed.contextCostTokens ?? 260,
    staticPriority: seed.staticPriority ?? 75,
  }
}

const P0_LOCAL: CapabilityPermissions = {
  fs: 'read-workspace',
  network: 'none',
  shell: 'none',
  secrets: 'none',
  sideEffect: 'none',
  riskLevel: 'P0',
}

const P1_WORKSPACE_WRITE: CapabilityPermissions = {
  fs: 'write-workspace',
  network: 'none',
  shell: 'none',
  secrets: 'none',
  sideEffect: 'reversible-local',
  riskLevel: 'P1',
}

const P1_LOCAL_READONLY_CMD: CapabilityPermissions = {
  fs: 'read-workspace',
  network: 'none',
  shell: 'allowlisted-readonly',
  allowedCommands: ['git status', 'git diff', 'node --check', 'tsc --noEmit'],
  secrets: 'none',
  sideEffect: 'none',
  riskLevel: 'P1',
}

const P1_WEB_READ: CapabilityPermissions = {
  fs: 'read-workspace',
  network: 'public-read',
  shell: 'none',
  secrets: 'none',
  sideEffect: 'none',
  riskLevel: 'P1',
}

const P2_BUILD_TEST: CapabilityPermissions = {
  fs: 'write-workspace',
  network: 'none',
  shell: 'allowlisted-build',
  allowedCommands: ['npm test', 'npx vitest', 'npx tsc', 'npm run build'],
  secrets: 'none',
  sideEffect: 'reversible-local',
  riskLevel: 'P2',
}

const LICENSE_SCALE_LOCAL: CapabilityLicensePolicy = {
  spdx: 'SCALE-Community-2.0',
  commercialUse: 'allowed',
  attributionRequired: true,
  dataResidency: 'local-only',
}

const LICENSE_MIT_LOCAL: CapabilityLicensePolicy = {
  spdx: 'MIT',
  commercialUse: 'allowed',
  attributionRequired: true,
  dataResidency: 'local-only',
}

const LICENSE_MIT_CLOUD_OPT: CapabilityLicensePolicy = {
  spdx: 'MIT',
  commercialUse: 'allowed',
  attributionRequired: true,
  dataResidency: 'cloud-optional',
}

const LICENSE_APACHE_LOCAL: CapabilityLicensePolicy = {
  spdx: 'Apache-2.0',
  commercialUse: 'allowed',
  attributionRequired: true,
  dataResidency: 'local-only',
}

const SE_REPO = 'https://github.com/hongmaple0820/scale-engine'
const SO_REPO = 'https://github.com/hongmaple0820/scale-os'
const MEMLOOM_REPO = 'https://github.com/hongmaple0820/memloom'

export const BUILTIN_CAPABILITY_MANIFESTS: readonly CapabilityManifestV1[] = [
  // ── Mutex Group: eng.planning ──────────────────────────────────────────
  makeManifest({
    id: 'planning',
    name: 'SCALE Planning',
    nameZh: '结构化任务规划',
    summary: 'Break requirements into verifiable steps with acceptance criteria and rollback paths.',
    summaryZh: '将需求拆解为可验证的实施步骤、验收标准与回滚方案',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['planning', 'engineering', 'general'],
    tags: ['plan', 'spec', 'breakdown', '规划', '方案'],
    stages: ['DEFINE', 'PLAN'],
    role: 'canonical',
    mutexGroup: 'eng.planning',
    synergizesWith: ['tdd', 'code-review'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 95,
  }),
  makeManifest({
    id: 'writing-plans',
    name: 'Writing Plans (Superpowers)',
    nameZh: '精细化实施计划',
    summary: 'Step-by-step zero-placeholder implementation plans with TDD checkpoints.',
    summaryZh: '2-5 分钟粒度的无占位符实施计划与测试节点',
    sourceRepo: 'https://github.com/obra/superpowers',
    track: 'engineering',
    domains: ['planning', 'engineering'],
    tags: ['plan', 'tdd', 'superpowers'],
    stages: ['PLAN'],
    role: 'alternative',
    mutexGroup: 'eng.planning',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 260,
    staticPriority: 82,
  }),
  makeManifest({
    id: 'openspec-propose',
    name: 'OpenSpec Propose',
    nameZh: '轻量变更提案',
    summary: 'Generate lightweight proposal, specs, design, and task artifacts without rigid gates.',
    summaryZh: '快速生成 proposal/specs/tasks 轻量化变更提案',
    sourceRepo: 'https://github.com/fission-ai/openspec',
    track: 'engineering',
    domains: ['planning', 'engineering'],
    tags: ['spec', 'proposal', 'lightweight'],
    stages: ['DEFINE', 'PLAN'],
    role: 'alternative',
    mutexGroup: 'eng.planning',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_APACHE_LOCAL,
    contextCostTokens: 230,
    staticPriority: 78,
  }),
  makeManifest({
    id: 'ralplan',
    name: 'Ralplan (OMC)',
    nameZh: '多视角共识规划',
    summary: 'Multi-role consensus planning optimized for Claude Code.',
    summaryZh: '面向 Claude Code 的多角色共识规划',
    sourceRepo: 'https://github.com/Yeachan-Heo/oh-my-claudecode',
    track: 'engineering',
    domains: ['planning'],
    tags: ['consensus', 'plan', 'claude-code'],
    stages: ['PLAN'],
    role: 'alternative',
    mutexGroup: 'eng.planning',
    hosts: ['claude-code'],
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 280,
    staticPriority: 76,
  }),

  // ── Mutex Group: eng.tdd ───────────────────────────────────────────────
  makeManifest({
    id: 'tdd',
    name: 'SCALE TDD',
    nameZh: '红绿重构测试驱动',
    summary: 'Enforce red-green-refactor vertical slices with real execution evidence.',
    summaryZh: '强制先红后绿的垂直切片测试与真实命令验证',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['quality', 'testing', 'engineering'],
    tags: ['tdd', 'test', 'verification', '测试'],
    stages: ['BUILD', 'VERIFY'],
    role: 'canonical',
    mutexGroup: 'eng.tdd',
    synergizesWith: ['planning', 'code-review'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 95,
  }),
  makeManifest({
    id: 'mp-tdd',
    name: 'TDD Loop (MattPocock)',
    nameZh: '垂直切片 TDD 循环',
    summary: 'Strict behavior-focused vertical-slice TDD cycle.',
    summaryZh: '面向行为断言的垂直切片 TDD 工作流',
    sourceRepo: 'https://github.com/mattpocock/skills',
    track: 'engineering',
    domains: ['quality', 'testing'],
    tags: ['tdd', 'vertical-slice', 'test'],
    stages: ['BUILD', 'VERIFY'],
    role: 'alternative',
    mutexGroup: 'eng.tdd',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 250,
    staticPriority: 84,
  }),
  makeManifest({
    id: 'ecc-tdd-workflow',
    name: 'ECC TDD Workflow',
    nameZh: 'ECC 测试驱动流',
    summary: 'Everything Claude Code TDD loop with autofix retries.',
    summaryZh: 'ECC 红绿重构与自动修复验证流',
    sourceRepo: 'https://github.com/affaan-m/everything-claude-code',
    track: 'engineering',
    domains: ['quality', 'testing'],
    tags: ['tdd', 'ecc'],
    stages: ['BUILD', 'VERIFY'],
    role: 'alternative',
    mutexGroup: 'eng.tdd',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 270,
    staticPriority: 78,
  }),

  // ── Mutex Group: eng.debugging ─────────────────────────────────────────
  makeManifest({
    id: 'debugging',
    name: 'SCALE Root-Cause Debugging',
    nameZh: '系统化根因定位',
    summary: 'Reproduce, form falsifiable hypotheses, probe, fix, and lock regression tests.',
    summaryZh: '复现 → 可证伪假设 → 探针验证 → 根因修复与回归锁定',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['debugging', 'bugfix', 'engineering'],
    tags: ['debug', 'bug', 'fix', 'root-cause', '排障', '修复'],
    stages: ['DEFINE', 'BUILD', 'VERIFY'],
    role: 'canonical',
    mutexGroup: 'eng.debugging',
    synergizesWith: ['tdd'],
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 250,
    staticPriority: 94,
  }),
  makeManifest({
    id: 'systematic-debugging',
    name: 'Systematic Debugging (Superpowers)',
    nameZh: '四阶段系统调试',
    summary: 'Four-phase root-cause investigation stopping brute-force retry loops.',
    summaryZh: '四阶段根因排查，杜绝盲目重试与表面补丁',
    sourceRepo: 'https://github.com/obra/superpowers',
    track: 'engineering',
    domains: ['debugging', 'bugfix'],
    tags: ['debug', 'bugfix', 'root-cause'],
    stages: ['DEFINE', 'BUILD'],
    role: 'alternative',
    mutexGroup: 'eng.debugging',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 260,
    staticPriority: 85,
  }),
  makeManifest({
    id: 'diagnose',
    name: 'Diagnose (MattPocock)',
    nameZh: '反馈循环六步诊断',
    summary: 'Build a tight feedback loop before attempting any bug fix.',
    summaryZh: '先构建最小反馈循环再单变量探测定位缺陷',
    sourceRepo: 'https://github.com/mattpocock/skills',
    track: 'engineering',
    domains: ['debugging', 'bugfix'],
    tags: ['diagnose', 'debug'],
    stages: ['DEFINE', 'BUILD'],
    role: 'alternative',
    mutexGroup: 'eng.debugging',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 240,
    staticPriority: 82,
  }),

  // ── Mutex Group: eng.code-review ───────────────────────────────────────
  makeManifest({
    id: 'code-review',
    name: 'SCALE Independent Review',
    nameZh: '独立代码审查',
    summary: 'Independent post-change review catching logic, contract, and security regressions.',
    summaryZh: '读写分离的独立代码审查，提前拦截逻辑、契约与安全隐患',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['review', 'quality', 'engineering'],
    tags: ['review', 'pr', 'quality', '审查'],
    stages: ['REVIEW'],
    role: 'canonical',
    mutexGroup: 'eng.code-review',
    synergizesWith: ['tdd', 'security-audit'],
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 95,
  }),
  makeManifest({
    id: 'review',
    name: 'Review (gstack)',
    nameZh: '生产级 PR 审查',
    summary: 'Catches production bugs that pass CI and highlights silent failure paths.',
    summaryZh: '聚焦能过 CI 但会在生产出故障的隐蔽缺陷',
    sourceRepo: 'https://github.com/garrytan/gstack',
    track: 'engineering',
    domains: ['review', 'quality'],
    tags: ['review', 'gstack'],
    stages: ['REVIEW'],
    role: 'alternative',
    mutexGroup: 'eng.code-review',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 250,
    staticPriority: 82,
  }),

  // ── Mutex Group: eng.ui-design ─────────────────────────────────────────
  makeManifest({
    id: 'frontend-design',
    name: 'Frontend Design Discipline',
    nameZh: '反模板前端与动效规范',
    summary: 'Anti-template UI craft, 390px responsive overflow defense, and unified motion physics.',
    summaryZh: '去 AI 模板味美学、390px 窄屏防溢出与统一动效物理规范',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['ui', 'frontend', 'design'],
    tags: ['ui', 'ux', 'frontend', 'motion', 'responsive', '前端', '页面', '动效'],
    stages: ['PLAN', 'BUILD', 'REVIEW'],
    role: 'canonical',
    mutexGroup: 'eng.ui-design',
    synergizesWith: ['webapp-testing'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 280,
    staticPriority: 95,
  }),
  makeManifest({
    id: 'impeccable',
    name: 'Impeccable UI Polish',
    nameZh: '界面精细打磨审计',
    summary: 'Deterministic UI anti-pattern detection and visual refinement.',
    summaryZh: '确定性 UI 反模式检测与视觉精修',
    sourceRepo: 'https://github.com/pbakaus/impeccable',
    track: 'engineering',
    domains: ['ui', 'frontend', 'design'],
    tags: ['ui', 'polish', 'design-audit'],
    stages: ['REVIEW'],
    role: 'alternative',
    mutexGroup: 'eng.ui-design',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 240,
    staticPriority: 84,
  }),
  makeManifest({
    id: 'taste-skill',
    name: 'Taste Skill',
    nameZh: '视觉方向与调性设计',
    summary: 'Select distinctive visual language before implementing interfaces.',
    summaryZh: '在写界面前确定产品视觉语言与排版层次',
    sourceRepo: 'https://github.com/LeonxlnX/taste-skill',
    track: 'engineering',
    domains: ['ui', 'design'],
    tags: ['aesthetic', 'brand', 'design'],
    stages: ['PLAN'],
    role: 'alternative',
    mutexGroup: 'eng.ui-design',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 220,
    staticPriority: 78,
  }),

  // ── Mutex Group: eng.memory ────────────────────────────────────────────
  makeManifest({
    id: 'memloom',
    name: 'Memloom Cognitive Memory OS',
    nameZh: 'Memloom 分层记忆系统',
    summary: 'Zero-SQLite tiered memory (L0-L3) with adoption closed-loop and secret redaction.',
    summaryZh: '纯文件分层认知与程序记忆系统，支持采纳闭环与密钥脱敏',
    sourceRepo: MEMLOOM_REPO,
    track: 'universal',
    domains: ['memory', 'knowledge'],
    tags: ['memory', 'knowledge', 'context', '记忆'],
    stages: ['DEFINE', 'SHIP'],
    role: 'canonical',
    mutexGroup: 'eng.memory',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 220,
    staticPriority: 94,
  }),
  makeManifest({
    id: 'gbrain-memory',
    name: 'GBrain Memory',
    nameZh: 'GBrain 知识图谱记忆',
    summary: 'Knowledge-graph backed long-term memory with entity linking.',
    summaryZh: '知识图谱与实体关联驱动的长期记忆',
    sourceRepo: 'https://github.com/garrytan/gbrain',
    track: 'universal',
    domains: ['memory', 'knowledge'],
    tags: ['memory', 'graph'],
    stages: ['DEFINE', 'SHIP'],
    role: 'alternative',
    mutexGroup: 'eng.memory',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 260,
    staticPriority: 82,
  }),

  // ── Core Engineering Non-Mutex Capabilities ────────────────────────────
  makeManifest({
    id: 'api-design',
    name: 'API & Contract Design',
    nameZh: '接口契约与幂等设计',
    summary: 'Contract-first API design, idempotency, error envelopes, and schema validation.',
    summaryZh: '契约优先 API 设计、幂等防重、统一错误码与边界校验',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['api', 'backend', 'engineering'],
    tags: ['api', 'rest', 'openapi', 'contract', '接口', '后端'],
    stages: ['PLAN', 'BUILD'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'security-audit',
    name: 'Security & Threat Audit',
    nameZh: '安全漏洞与越权审计',
    summary: 'OWASP Top 10, secret-leak scan, SQLi/XSS/SSRF, and RBAC tenant isolation checks.',
    summaryZh: 'OWASP 安全扫描、密钥防泄露、注入防护与越权审计',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['security', 'audit', 'backend'],
    tags: ['security', 'owasp', 'audit', '安全', '审计'],
    stages: ['REVIEW', 'VERIFY'],
    role: 'canonical',
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 260,
    staticPriority: 94,
  }),
  makeManifest({
    id: 'refactoring',
    name: 'Safe Refactoring',
    nameZh: '保行为安全重构',
    summary: 'Behavior-preserving structural refactoring backed by characterization tests.',
    summaryZh: '以基线测试护航的保行为重构与模块加深',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['refactor', 'engineering'],
    tags: ['refactor', 'cleanup', 'architecture', '重构'],
    stages: ['PLAN', 'BUILD'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 220,
    staticPriority: 88,
  }),
  makeManifest({
    id: 'performance',
    name: 'Performance & A/B Benchmark',
    nameZh: '性能剖析与基准测试',
    summary: 'Measure-first profiling and alternating A/B verification before optimizing.',
    summaryZh: '度量先行、交替 A/B 基准对比与性能回归拦截',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['perf', 'engineering'],
    tags: ['performance', 'benchmark', 'latency', '性能', '提速'],
    stages: ['DEFINE', 'VERIFY'],
    role: 'canonical',
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 230,
    staticPriority: 88,
  }),
  makeManifest({
    id: 'webapp-testing',
    name: 'Webapp E2E Verification',
    nameZh: '真实浏览器端到端验收',
    summary: 'Headless browser verification across 390px and desktop viewports.',
    summaryZh: '覆盖 390px 移动端与桌面端的真实浏览器验收与零报错核查',
    sourceRepo: 'https://github.com/anthropics/skills',
    track: 'engineering',
    domains: ['ui', 'testing', 'browserAutomation'],
    tags: ['playwright', 'browser', 'e2e', '390px', '验收'],
    stages: ['VERIFY'],
    role: 'canonical',
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_APACHE_LOCAL,
    contextCostTokens: 250,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'desktop-prepack-gate',
    name: 'Desktop Prepack Gate',
    nameZh: '桌面打包前四卡点门禁',
    summary: 'Verify clean seed DB, zero symlink residue, bundled runtime smoke, and NTFS safety.',
    summaryZh: '种子库清洗、零符号链接残留、内置运行时烟测与打包黑名单检查',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['desktop-native', 'release'],
    tags: ['tauri', 'electron', 'desktop', 'prepack', '桌面'],
    stages: ['VERIFY', 'SHIP'],
    role: 'canonical',
    permissions: P1_LOCAL_READONLY_CMD,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 220,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'affected-test-graph',
    name: 'Affected Test Graph',
    nameZh: '变更影响图增量测试',
    summary: 'Run only tests affected by changed modules on fast paths while reserving full suite for releases.',
    summaryZh: '基于依赖影响图仅执行受影响测试子集，大幅压缩日常验证耗时',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['monorepo', 'testing', 'perf'],
    tags: ['monorepo', 'affected', 'vitest', '增量测试'],
    stages: ['VERIFY'],
    role: 'canonical',
    permissions: P2_BUILD_TEST,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 200,
    staticPriority: 88,
  }),
  makeManifest({
    id: 'release',
    name: 'CI-First Release Pipeline',
    nameZh: 'CI 优先安全发版',
    summary: 'Preflight checks, SHA-256 verification, release manifest sync, and rollback readiness.',
    summaryZh: '本地预检、校验和核验与防漂移安全发版流程',
    sourceRepo: SE_REPO,
    track: 'engineering',
    domains: ['release', 'deployment'],
    tags: ['release', 'publish', 'deploy', '发版', '上线'],
    stages: ['SHIP'],
    role: 'canonical',
    permissions: {
      fs: 'write-workspace',
      network: 'authenticated-write',
      allowedHosts: ['api.github.com', 'registry.npmjs.org', 'api.cloudflare.com'],
      shell: 'allowlisted-build',
      allowedCommands: ['npm pack', 'npm publish', 'git tag', 'git push'],
      secrets: 'vault-mediated',
      sideEffect: 'irreversible-external',
      riskLevel: 'P3',
    },
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 260,
    staticPriority: 92,
  }),
  makeManifest({
    id: 'update-docs',
    name: 'Docs & Release Sync',
    nameZh: '文档与变更日志同步',
    summary: 'Keep README, CHANGELOG, bilingual guides, and API docs in sync with code.',
    summaryZh: '同步更新双语 README、更新日志与接口说明文档',
    sourceRepo: SE_REPO,
    track: 'universal',
    domains: ['docs', 'release', 'static-site'],
    tags: ['docs', 'readme', 'changelog', '文档'],
    stages: ['SHIP'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 200,
    staticPriority: 86,
  }),

  // ── Cross-Industry Capabilities & Mutex Groups ─────────────────────────
  makeManifest({
    id: 'liteparse',
    name: 'LiteParse Document Ingestion',
    nameZh: '多格式文档精准解析',
    summary: 'Local-first structured parsing for PDF, DOCX, PPTX, XLSX, and scanned images.',
    summaryZh: '本地优先解析 PDF/Word/PPT/Excel 与扫描件，保留原文页码引用',
    sourceRepo: 'https://github.com/run-llama/llamaparse-agent-skills',
    track: 'industry',
    domains: ['documentParsing', 'legal-review', 'finance-analysis', 'education-career'],
    tags: ['pdf', 'docx', 'xlsx', 'ocr', 'parse', '文档解析', '合同', '报表'],
    stages: ['DEFINE', 'BUILD'],
    role: 'canonical',
    mutexGroup: 'ind.doc-parse',
    permissions: P0_LOCAL,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 220,
    staticPriority: 92,
  }),
  makeManifest({
    id: 'memect-ppx',
    name: 'memect-ppx OCR Parser',
    nameZh: '高精度本地 OCR 解析',
    summary: 'Local multi-backend OCR engine converting PDF/images to structured Markdown.',
    summaryZh: '多后端本地高精度 OCR 文档解析引擎',
    sourceRepo: 'https://github.com/memect/memect-ppx',
    track: 'industry',
    domains: ['documentParsing'],
    tags: ['pdf', 'ocr', 'parse'],
    stages: ['BUILD'],
    role: 'alternative',
    mutexGroup: 'ind.doc-parse',
    permissions: P0_LOCAL,
    license: LICENSE_APACHE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 80,
  }),
  makeManifest({
    id: 'blog-writer',
    name: 'Editorial Content Writer',
    nameZh: '深度内容与专栏撰写',
    summary: 'Research-backed drafting with anti-slop voice control and multi-platform adaptation.',
    summaryZh: '去 AI 腔的深度文章、公众号与社媒专栏撰写及多平台排版',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['content-studio', 'wechatContent'],
    tags: ['content', 'blog', 'wechat', 'article', '写作', '公众号', '自媒体', '小红书', '文案'],
    stages: ['PLAN', 'BUILD'],
    role: 'canonical',
    synergizesWith: ['visual-design-foundations'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 250,
    staticPriority: 92,
  }),
  makeManifest({
    id: 'visual-design-foundations',
    name: 'Visual & Poster Design',
    nameZh: '配图海报与排版美学',
    summary: 'Clean typography, cover graphics, and social card layouts without AI template clichés.',
    summaryZh: '高质量封面图、信息图与分享卡片排版规范',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['content-studio', 'design'],
    tags: ['poster', 'visual', 'typography', '海报', '排版', '封面'],
    stages: ['BUILD', 'REVIEW'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 220,
    staticPriority: 86,
  }),
  makeManifest({
    id: 'legal-contract-review',
    name: 'Local Contract Risk Review',
    nameZh: '本地合同风险条款初审',
    summary: 'Local-only clause extraction, liability/IP/termination risk checklist, and redline notes with strict legal disclaimer.',
    summaryZh: '纯本地合同条款拆解、违约/知识产权/保密风险标红与修订建议（附非正式法律意见声明）',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['legal-review'],
    tags: ['legal', 'contract', 'nda', 'clause', '法务', '合同', '协议', '条款', '审查'],
    stages: ['PLAN', 'BUILD', 'REVIEW'],
    role: 'canonical',
    mutexGroup: 'ind.legal-audit',
    requires: ['liteparse'],
    permissions: P0_LOCAL,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 260,
    staticPriority: 94,
  }),
  makeManifest({
    id: 'claude-legal',
    name: 'Claude Legal Skill (Community)',
    nameZh: '社区合同审查技能',
    summary: 'Community CUAD contract review workflow (non-commercial research reference).',
    summaryZh: '社区版 CUAD 风险合同审查参考流（非商用）',
    sourceRepo: 'https://github.com/evolsb/claude-legal-skill',
    track: 'industry',
    domains: ['legal-review'],
    tags: ['legal', 'contract', 'cuad'],
    stages: ['BUILD', 'REVIEW'],
    role: 'alternative',
    mutexGroup: 'ind.legal-audit',
    permissions: P0_LOCAL,
    license: {
      spdx: 'PolyForm-Noncommercial-1.0.0',
      commercialUse: 'non-commercial',
      attributionRequired: true,
      dataResidency: 'cloud-optional',
    },
    contextCostTokens: 280,
    staticPriority: 78,
  }),
  makeManifest({
    id: 'finance-analyst',
    name: 'Deterministic Financial Analyst',
    nameZh: '确定性财务分析与勾稽',
    summary: 'Local spreadsheet reconciliation, P&L/cash-flow variance attribution, and formula-verified tables.',
    summaryZh: '本地确定性脚本核算损益、现金流、毛利与预算勾稽，严禁模型心算',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['finance-analysis'],
    tags: ['finance', 'pnl', 'cashflow', 'budget', 'invoice', '财务', '损益', '预算', '对账', '现金流', '毛利'],
    stages: ['PLAN', 'BUILD', 'VERIFY'],
    role: 'canonical',
    mutexGroup: 'ind.finance-audit',
    synergizesWith: ['xlsx'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 260,
    staticPriority: 94,
  }),
  makeManifest({
    id: 'stock-analysis-skill',
    name: 'Cloud Equity Research Skill',
    nameZh: '云端行情与财报分析',
    summary: 'Fetches public market feeds for equity screening (requires outbound network).',
    summaryZh: '联网拉取公开市场行情与财报指标（需外网访问）',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['finance-analysis', 'market-research'],
    tags: ['stock', 'equity', 'market', '股票', '财报'],
    stages: ['BUILD'],
    role: 'alternative',
    mutexGroup: 'ind.finance-audit',
    permissions: P1_WEB_READ,
    license: {
      spdx: 'MIT',
      commercialUse: 'allowed',
      attributionRequired: true,
      dataResidency: 'cloud-required',
      externalProcessors: ['public-market-data-apis'],
    },
    contextCostTokens: 240,
    staticPriority: 75,
  }),
  makeManifest({
    id: 'web-reader',
    name: 'Primary-Source Web Reader',
    nameZh: '一手信源网页精读',
    summary: 'Read-only web extraction preserving publication dates and direct source citations.',
    summaryZh: '只读提取网页正文并保留发布日期与原文溯源链接',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['market-research', 'webResearch', 'content-studio'],
    tags: ['web', 'research', 'source', '调研', '竞品', '搜索', '资料'],
    stages: ['DEFINE', 'BUILD'],
    role: 'canonical',
    permissions: P1_WEB_READ,
    license: LICENSE_MIT_CLOUD_OPT,
    contextCostTokens: 210,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'market-research-reports',
    name: 'Market & Competitor Research',
    nameZh: '市场与竞品调研报告',
    summary: 'Cross-verified competitive landscape synthesis clearly separating primary facts from estimates.',
    summaryZh: '交叉验证竞品矩阵、区分一手事实与推论并输出结构化调研报告',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['market-research'],
    tags: ['market', 'competitor', 'report', '市场', '竞品', '行业报告'],
    stages: ['PLAN', 'BUILD', 'VERIFY', 'SHIP'],
    role: 'canonical',
    synergizesWith: ['web-reader'],
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 250,
    staticPriority: 92,
  }),
  makeManifest({
    id: 'jd-resume-tailor',
    name: 'JD-Aligned Resume & Career Coach',
    nameZh: '岗位匹配简历与面试辅导',
    summary: 'Aligns real experience with target JDs without fabricating history, plus PII redaction check.',
    summaryZh: '基于真实经历对齐目标岗位 JD、生成面试准备清单并提示隐私脱敏',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['education-career'],
    tags: ['resume', 'cv', 'interview', 'career', 'job', '简历', '求职', '面试'],
    stages: ['DEFINE', 'BUILD', 'VERIFY'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 230,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'literature-survey',
    name: 'Academic Literature Survey',
    nameZh: '学术文献综述与核验',
    summary: 'Structured paper synthesis with mandatory citation existence verification.',
    summaryZh: '结构化论文综述与引文存在性强制核验，杜绝虚构参考文献',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['education-career', 'market-research'],
    tags: ['paper', 'academic', 'survey', 'study', '论文', '文献', '科研', '学习'],
    stages: ['PLAN', 'BUILD', 'VERIFY'],
    role: 'canonical',
    permissions: P0_LOCAL,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 240,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'storage-analyzer',
    name: 'Guarded Storage Analyzer',
    nameZh: '只读磁盘巡检与清理建议',
    summary: 'Read-only disk usage audit producing an HTML report before any user-approved cleanup.',
    summaryZh: '先只读扫描并生成可视化报告，任何清理操作必须由用户逐项确认',
    sourceRepo: SE_REPO,
    track: 'industry',
    domains: ['personal-ops', 'storageAnalysis'],
    tags: ['disk', 'storage', 'cleanup', '磁盘', '空间', '清理', 'C盘'],
    stages: ['DEFINE', 'VERIFY'],
    role: 'canonical',
    permissions: {
      fs: 'read-host',
      network: 'none',
      shell: 'allowlisted-readonly',
      allowedCommands: ['du', 'df', 'Get-ChildItem'],
      secrets: 'none',
      sideEffect: 'none',
      riskLevel: 'P2',
    },
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 210,
    staticPriority: 90,
  }),
  makeManifest({
    id: 'docx',
    name: 'DOCX Document Synthesizer',
    nameZh: 'Word 文档结构化生成',
    summary: 'Create and edit styled DOCX reports and deliverables locally.',
    summaryZh: '本地生成与修订规范排版的 Word 文档',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['personal-ops', 'legal-review', 'education-career', 'content-studio'],
    tags: ['docx', 'word', 'document', '文档', '报告'],
    stages: ['BUILD', 'SHIP'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 190,
    staticPriority: 86,
  }),
  makeManifest({
    id: 'xlsx',
    name: 'XLSX Spreadsheet Engine',
    nameZh: 'Excel 表格与公式处理',
    summary: 'Build formula-backed spreadsheets and verify reconciliation totals locally.',
    summaryZh: '本地生成带公式校验的 Excel 表格与统计汇总',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['finance-analysis', 'personal-ops'],
    tags: ['xlsx', 'excel', 'sheet', 'spreadsheet', '表格', '账单'],
    stages: ['BUILD', 'VERIFY', 'SHIP'],
    role: 'canonical',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 190,
    staticPriority: 88,
  }),
  makeManifest({
    id: 'pptx',
    name: 'PPTX Presentation Builder',
    nameZh: '原生可编辑 PPT 生成',
    summary: 'Generate editable slide decks from outlines and structured data.',
    summaryZh: '从提纲与数据生成原生可编辑演示文稿',
    sourceRepo: SO_REPO,
    track: 'industry',
    domains: ['personal-ops', 'content-studio', 'market-research'],
    tags: ['pptx', 'ppt', 'slides', 'deck', '演示', '汇报'],
    stages: ['BUILD', 'SHIP'],
    role: 'canonical',
    mutexGroup: 'ind.slide-deck',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 200,
    staticPriority: 88,
  }),
  makeManifest({
    id: 'guizang-ppt',
    name: 'Editorial Web Slide Deck',
    nameZh: '杂志风网页演示稿',
    summary: 'Magazine-style single-file HTML slide decks.',
    summaryZh: '单文件电子杂志风网页 PPT',
    sourceRepo: 'https://github.com/op7418/guizang-ppt-skill',
    track: 'industry',
    domains: ['personal-ops', 'content-studio'],
    tags: ['ppt', 'slides', 'html'],
    stages: ['BUILD'],
    role: 'alternative',
    mutexGroup: 'ind.slide-deck',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_MIT_LOCAL,
    contextCostTokens: 210,
    staticPriority: 78,
  }),
]

// ═══════════════════════════════════════════════════════════════════════════
// 6 Curated Cross-Industry Outcome Profile Definitions
// ═══════════════════════════════════════════════════════════════════════════

export interface IndustryOutcomeProfileSpec {
  id: IndustryOutcomeProfileId
  title: string
  titleZh: string
  detectKeywords: string[]
  detectExtensions: string[]
  defaultSkills: string[]
  verificationLadder: DomainVerificationStepId[]
  gates: string[]
  requiredArtifacts: string[]
  guardrails: string[]
  requireHumanSignoff: boolean
  hitlReasonEn: string
  hitlReasonZh: string
}

export const INDUSTRY_OUTCOME_PROFILES: Record<IndustryOutcomeProfileId, IndustryOutcomeProfileSpec> = {
  'content-studio': {
    id: 'content-studio',
    title: 'Content & Media Studio',
    titleZh: '内容创作与自媒体排版',
    detectKeywords: ['公众号', '小红书', '文章', '文案', '专栏', '海报', '推文', 'blog', 'article', 'newsletter', 'copywriting', 'social post'],
    detectExtensions: ['.md', '.mdx'],
    defaultSkills: ['blog-writer', 'visual-design-foundations', 'update-docs'],
    verificationLadder: ['fact-citation', 'privacy-redaction'],
    gates: ['fact-citation', 'anti-slop-copy'],
    requiredArtifacts: ['outline.md', 'draft.md'],
    guardrails: ['no-fabricated-citations-or-stats', 'require-hitl-before-external-publish'],
    requireHumanSignoff: true,
    hitlReasonEn: 'Confirm draft tone, citations, and target channel before external publishing.',
    hitlReasonZh: '外发至公众号、X 或社群前，请确认成稿语气、数据引用与发布渠道。',
  },
  'legal-review': {
    id: 'legal-review',
    title: 'Legal & Contract Review',
    titleZh: '合同与法务条款初审',
    detectKeywords: ['合同', '协议', '法务', '条款', '保密协议', '违约', '免责', '授权书', 'contract', 'legal', 'nda', 'clause', 'redline', 'agreement'],
    detectExtensions: ['.pdf', '.docx'],
    defaultSkills: ['liteparse', 'legal-contract-review', 'docx'],
    verificationLadder: ['fact-citation', 'disclaimer-check', 'privacy-redaction', 'human-signoff'],
    gates: ['local-only-residency', 'legal-disclaimer-required'],
    requiredArtifacts: ['risk-matrix.md', 'redline-notes.md'],
    guardrails: [
      'local-only-no-unapproved-cloud-upload',
      'attach-non-legal-advice-disclaimer',
      'cite-exact-clause-numbers-from-source',
    ],
    requireHumanSignoff: true,
    hitlReasonEn: 'Automated legal review is preliminary only; human/counsel sign-off is required before signing or sending.',
    hitlReasonZh: 'AI 合同审查仅作辅助初审，不构成正式法律意见；签署或对外发送前须由人工/法务复核确认。',
  },
  'finance-analysis': {
    id: 'finance-analysis',
    title: 'Financial & Business Analysis',
    titleZh: '财务核算与经营分析',
    detectKeywords: ['财务', '损益', '利润表', '现金流', '毛利', '预算', '对账', '发票', '成本', '定价', 'pnl', 'balance sheet', 'cashflow', 'budget', 'invoice', 'margin', 'reconcile'],
    detectExtensions: ['.xlsx', '.csv'],
    defaultSkills: ['liteparse', 'finance-analyst', 'xlsx'],
    verificationLadder: ['calc-reconcile', 'privacy-redaction', 'disclaimer-check'],
    gates: ['deterministic-calc-reconcile', 'zero-fabricated-numbers'],
    requiredArtifacts: ['reconciliation.md', 'financial-summary.xlsx'],
    guardrails: [
      'never-mental-math-aggregate-totals',
      'verify-row-level-reconciliation-via-script',
      'keep-sensitive-ledgers-local',
    ],
    requireHumanSignoff: false,
    hitlReasonEn: 'Review reconciled financial numbers before sharing externally.',
    hitlReasonZh: '对外汇报或做经营决策前，请复核已勾稽的财务汇总口径。',
  },
  'market-research': {
    id: 'market-research',
    title: 'Market & Competitor Research',
    titleZh: '市场调研与竞品分析',
    detectKeywords: ['竞品', '市场调研', '行业报告', '商业分析', '调研报告', '竞争格局', 'competitor', 'market research', 'industry report', 'benchmarking'],
    detectExtensions: [],
    defaultSkills: ['web-reader', 'market-research-reports', 'pptx'],
    verificationLadder: ['fact-citation', 'privacy-redaction'],
    gates: ['primary-source-citation', 'separate-facts-from-estimates'],
    requiredArtifacts: ['source-matrix.md', 'research-report.md'],
    guardrails: ['distinguish-verified-facts-from-estimates', 'stamp-source-date-and-url'],
    requireHumanSignoff: false,
    hitlReasonEn: 'Verify source provenance before external distribution.',
    hitlReasonZh: '对外发布调研结论前，请核对一手信源日期与引用链接。',
  },
  'education-career': {
    id: 'education-career',
    title: 'Education, Research & Career',
    titleZh: '求职简历、备考与文献综述',
    detectKeywords: ['简历', '求职', '面试', '岗位', '论文', '文献综述', '备考', '学习计划', 'resume', 'cv', 'interview', 'literature survey', 'paper review', 'study plan'],
    detectExtensions: ['.pdf', '.docx'],
    defaultSkills: ['liteparse', 'jd-resume-tailor', 'literature-survey', 'docx'],
    verificationLadder: ['fact-citation', 'privacy-redaction'],
    gates: ['no-fabricated-credentials-or-citations', 'pii-redaction-check'],
    requiredArtifacts: ['gap-analysis.md', 'deliverable.md'],
    guardrails: ['never-fabricate-experience-or-citations', 'redact-phone-and-id-numbers-before-sharing'],
    requireHumanSignoff: false,
    hitlReasonEn: 'Review personal info redaction before sharing resumes or notes.',
    hitlReasonZh: '导出或投递前，请确认手机号/证件号等敏感信息已按需处理。',
  },
  'personal-ops': {
    id: 'personal-ops',
    title: 'Personal Office & System Ops',
    titleZh: '个人办公自动化与系统巡检',
    detectKeywords: ['磁盘', '清理空间', 'C盘', '整理文件', '做个ppt', '做一份ppt', '汇报ppt', '日程', '办公', 'disk cleanup', 'storage', 'organize files', 'slide deck', 'presentation'],
    detectExtensions: ['.pptx', '.docx', '.xlsx'],
    defaultSkills: ['storage-analyzer', 'pptx', 'docx', 'xlsx'],
    verificationLadder: ['privacy-redaction', 'human-signoff'],
    gates: ['readonly-scan-before-mutate'],
    requiredArtifacts: ['scan-report.md'],
    guardrails: ['read-only-report-before-any-delete', 'require-hitl-for-host-file-mutations'],
    requireHumanSignoff: true,
    hitlReasonEn: 'Review the read-only scan report before approving any file deletion or move.',
    hitlReasonZh: '请先审阅只读扫描报告，确认无误后再授权任何文件删除或移动操作。',
  },
}

// ═══════════════════════════════════════════════════════════════════════════
// Environment & Intent Inference Helpers
// ═══════════════════════════════════════════════════════════════════════════

function detectRuntimeOs(): 'windows' | 'macos' | 'linux' {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'macos'
  return 'linux'
}

function detectWorkspaceKind(projectDir: string): DetectedEnvironmentContext['workspaceKind'] {
  if (!existsSync(projectDir)) return 'unknown'
  if (existsSync(join(projectDir, '.git')) || existsSync(join(projectDir, 'package.json'))) {
    return 'git-repo'
  }
  try {
    const entries = readdirSync(projectDir)
    if (entries.length === 0) return 'empty'
    if (entries.some(name => /\.(pdf|docx|xlsx|pptx|csv|md)$/i.test(name))) {
      return 'document-folder'
    }
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

export function inferOutcomeProfile(
  prompt: string,
  projectDir = process.cwd(),
  changedFiles: string[] = [],
): OutcomeProfileId {
  const lower = (prompt || '').toLowerCase()
  let bestIndustry: { id: IndustryOutcomeProfileId; hits: number } | null = null

  for (const id of INDUSTRY_OUTCOME_PROFILE_IDS) {
    const spec = INDUSTRY_OUTCOME_PROFILES[id]
    let hits = 0
    for (const kw of spec.detectKeywords) {
      if (lower.includes(kw.toLowerCase())) hits += 1
    }
    if (hits > 0 && (!bestIndustry || hits > bestIndustry.hits)) {
      bestIndustry = { id, hits }
    }
  }

  // If prompt clearly targets an industry scenario (and doesn't carry strong code-only markers), route to industry track
  const strongCodeSignal = /\b(typescript|react|next\.js|tauri|prisma|vitest|refactor|bugfix|endpoint|sql|microservice|monorepo)\b/i.test(lower)
  if (bestIndustry && (!strongCodeSignal || bestIndustry.hits >= 2)) {
    return bestIndustry.id
  }

  // Check file extensions if prompt was terse
  if (changedFiles.length > 0 && changedFiles.every(f => /\.(pdf|docx|xlsx|pptx|csv)$/i.test(f))) {
    if (changedFiles.some(f => /\.(xlsx|csv)$/i.test(f))) return 'finance-analysis'
    if (changedFiles.some(f => /\.pptx$/i.test(f))) return 'personal-ops'
    return 'legal-review'
  }

  return inferProjectProfile(projectDir)
}

export function inferWorkflowIntent(prompt: string): WorkflowIntent {
  const lower = (prompt || '').toLowerCase()
  if (/\b(release|publish|deploy|ship)\b|发版|上线|发布/.test(lower)) return 'release'
  if (/\b(audit|security|pentest|vulnerability|contract|legal)\b|审计|安全|合同|审查/.test(lower)) return 'audit'
  if (/\b(perf|benchmark|optimize|latency|speed|faster)\b|性能|提速|优化耗时/.test(lower)) return 'perf'
  if (/\b(refactor|cleanup|dedup|decouple|simplify)\b|重构|整理|解耦/.test(lower)) return 'refactor'
  if (/\b(fix|bug|broken|crash|error|404|timeout)\b|修复|报错|崩溃|异常|排查/.test(lower)) return 'bugfix'
  return 'feature'
}

// ═══════════════════════════════════════════════════════════════════════════
// Internal Helpers: Compliance Filter, Scoring, Mutex Arbitration & DAG
// ═══════════════════════════════════════════════════════════════════════════

function unique<T>(items: Iterable<T>): T[] {
  return Array.from(new Set(items))
}

function hostMatches(manifest: CapabilityManifestV1, hostId: string): boolean {
  const hosts = manifest.compatibility.hosts
  if (hosts.includes('*')) return true
  const target = hostId.trim().toLowerCase()
  return hosts.some(h => h.toLowerCase() === target)
}

function checkComplianceEligibility(
  manifest: CapabilityManifestV1,
  ceiling: ComplianceCeiling,
): { ok: true } | { ok: false; reason: string } {
  if (!ceiling.allowUnverifiedCapabilities && manifest.verificationStatus === 'unverified') {
    return { ok: false, reason: `unverified capability blocked under compliance tier "${ceiling.tier}"` }
  }
  if (!ceiling.allowedCommercialStatuses.includes(manifest.license.commercialUse)) {
    return {
      ok: false,
      reason: `commercialUse="${manifest.license.commercialUse}" (${manifest.license.spdx}) disallowed under "${ceiling.tier}"`,
    }
  }
  if (!ceiling.allowedDataResidency.includes(manifest.license.dataResidency)) {
    return {
      ok: false,
      reason: `dataResidency="${manifest.license.dataResidency}" disallowed under "${ceiling.tier}"`,
    }
  }
  return { ok: true }
}

function buildSynthesizedProjectManifest(id: string): CapabilityManifestV1 {
  return makeManifest({
    id,
    name: id,
    nameZh: id,
    summary: `Project-configured workflow skill "${id}".`,
    summaryZh: `项目级配置的技能 "${id}"`,
    sourceRepo: 'local://.scale/skills',
    track: 'engineering',
    domains: ['general'],
    tags: [id],
    stages: ['BUILD'],
    role: 'canonical',
    verificationStatus: 'verified',
    permissions: P1_WORKSPACE_WRITE,
    license: LICENSE_SCALE_LOCAL,
    contextCostTokens: 200,
    staticPriority: 80,
  })
}

function computeLexicalOverlap(promptTokens: string[], manifest: CapabilityManifestV1): number {
  if (promptTokens.length === 0) return 0
  const haystack = new Set(
    tokenizeBilingual(
      `${manifest.id} ${manifest.name} ${manifest.nameZh ?? ''} ${manifest.summary} ${manifest.summaryZh ?? ''} ${manifest.tags.join(' ')} ${manifest.domains.join(' ')}`,
    ),
  )
  let hits = 0
  for (const tok of promptTokens) {
    if (haystack.has(tok)) hits += 1
  }
  return Number(Math.min(1, hits / Math.max(2, Math.min(promptTokens.length, 6))).toFixed(4))
}

function computeSynergyBoost(
  skillId: string,
  anchorSkillIds: Set<string>,
  synergies: SkillSynergyStats[],
  manifest: CapabilityManifestV1,
): number {
  let boost = 0
  // Empirical synergy from SkillOutcomeStore
  for (const syn of synergies) {
    if (syn.runs < 2 || syn.winRate < 0.6) continue
    const [a, b] = syn.skills
    if ((a === skillId && anchorSkillIds.has(b)) || (b === skillId && anchorSkillIds.has(a))) {
      boost = Math.max(boost, Number(Math.min(0.1, (syn.winRate - 0.5) * 0.2).toFixed(4)))
    }
  }
  // Declared static synergy hint (smaller weight than empirical)
  if (boost === 0 && manifest.synergizesWith) {
    for (const partner of manifest.synergizesWith) {
      if (anchorSkillIds.has(partner)) {
        boost = 0.03
        break
      }
    }
  }
  return boost
}

function primaryStageOf(manifest: CapabilityManifestV1): SkillWorkflowStage {
  if (manifest.stages.length === 0) return 'BUILD'
  let best = manifest.stages[0]!
  for (const s of manifest.stages) {
    if (stageIndex(s) < stageIndex(best)) best = s
  }
  return best
}

function stageIo(stage: SkillWorkflowStage): { inputs: string[]; outputs: string[] } {
  switch (stage) {
    case 'DEFINE': return { inputs: ['task-brief'], outputs: ['scope-and-constraints'] }
    case 'PLAN': return { inputs: ['scope-and-constraints'], outputs: ['plan.md'] }
    case 'BUILD': return { inputs: ['plan.md'], outputs: ['deliverable-artifacts'] }
    case 'VERIFY': return { inputs: ['deliverable-artifacts'], outputs: ['verification-evidence'] }
    case 'REVIEW': return { inputs: ['verification-evidence'], outputs: ['review-signoff'] }
    case 'SHIP': return { inputs: ['review-signoff'], outputs: ['final-release-package'] }
  }
}

function assertIrAcyclic(nodes: WorkflowIRNode[], edges: WorkflowIREdge[]): void {
  const adj = new Map<string, string[]>()
  for (const n of nodes) adj.set(n.nodeId, [])
  for (const e of edges) {
    adj.get(e.fromNodeId)?.push(e.toNodeId)
  }
  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (id: string) => {
    if (visited.has(id)) return
    if (visiting.has(id)) {
      throw new Error(`Cycle detected in WorkflowIRv1 DAG at node "${id}"`)
    }
    visiting.add(id)
    for (const next of adj.get(id) ?? []) visit(next)
    visiting.delete(id)
    visited.add(id)
  }
  for (const n of nodes) visit(n.nodeId)
}

function buildPermissionDigest(nodes: WorkflowIRNode[]): { zh: string; en: string } {
  const hasWrite = nodes.some(n => n.permissions.fs === 'write-workspace' || n.permissions.fs === 'write-host')
  const hasHostRead = nodes.some(n => n.permissions.fs === 'read-host' || n.permissions.fs === 'write-host')
  const hasNet = nodes.some(n => n.permissions.network !== 'none')
  const hasShell = nodes.some(n => n.permissions.shell !== 'none')
  const hasIrreversible = nodes.some(n => n.permissions.sideEffect === 'irreversible-external')

  const zhParts: string[] = []
  const enParts: string[] = []
  if (hasHostRead) {
    zhParts.push('读取本机目录')
    enParts.push('host read')
  } else if (hasWrite) {
    zhParts.push('仅限当前工作区读写')
    enParts.push('workspace-scoped read/write')
  } else {
    zhParts.push('仅只读分析')
    enParts.push('read-only')
  }
  if (hasNet) {
    zhParts.push('按需联网检索')
    enParts.push('bounded network read')
  } else {
    zhParts.push('零外网上传')
    enParts.push('zero outbound network')
  }
  if (hasShell) {
    zhParts.push('白名单本地命令')
    enParts.push('allowlisted local commands')
  }
  if (hasIrreversible) {
    zhParts.push('含外部发布动作（需确认）')
    enParts.push('external publish guarded by HITL')
  }
  return { zh: zhParts.join(' · '), en: enParts.join(' · ') }
}

// ═══════════════════════════════════════════════════════════════════════════
// Concrete DefaultWorkflowFacade Implementation
// ═══════════════════════════════════════════════════════════════════════════

export interface DefaultWorkflowFacadeOptions {
  defaultComplianceTier?: ComplianceTier
  defaultTargetHost?: string
  manifests?: CapabilityManifestV1[]
}

export class DefaultWorkflowFacade implements WorkflowFacade {
  private readonly defaultTier: ComplianceTier
  private readonly defaultHost: string
  private readonly baseManifests: readonly CapabilityManifestV1[]

  constructor(options: DefaultWorkflowFacadeOptions = {}) {
    this.defaultTier = options.defaultComplianceTier ?? DEFAULT_COMPLIANCE_TIER
    this.defaultHost = options.defaultTargetHost ?? 'claude-code'
    this.baseManifests = options.manifests ?? BUILTIN_CAPABILITY_MANIFESTS
  }

  async planWorkflow(request: PlanWorkflowRequest): Promise<WorkflowIRv1> {
    const projectDir = resolve(request.projectDir ?? process.cwd())
    const scaleDir = request.scaleDir
      ? (isAbsolute(request.scaleDir) ? request.scaleDir : join(projectDir, request.scaleDir))
      : join(projectDir, '.scale')

    const complianceTier = request.complianceTier ?? this.defaultTier
    const ceiling = COMPLIANCE_CEILINGS[complianceTier]
    const targetHost = request.targetHost ?? this.defaultHost
    const changedFiles = request.changedFiles ?? []
    const intent = request.intent ?? inferWorkflowIntent(request.prompt)
    const level: SkillTaskLevel = request.level ?? 'M'
    const executionMode: ExecutionMode = request.executionMode ?? 'interactive'
    const maxContextTokens = request.maxContextTokens ?? DEFAULT_MAX_CONTEXT_TOKENS

    const inferredProfile = inferOutcomeProfile(request.prompt, projectDir, changedFiles)
    const outcomeProfile: OutcomeProfileId = request.outcomeProfile ?? inferredProfile
    const track: 'engineering' | 'industry' = isIndustryOutcomeProfileId(outcomeProfile)
      ? 'industry'
      : 'engineering'

    const environment: DetectedEnvironmentContext = {
      os: detectRuntimeOs(),
      detectedHosts: [targetHost],
      primaryHost: targetHost,
      workspaceKind: detectWorkspaceKind(projectDir),
      inferredProfile,
      offlineMode: Boolean(request.offlineMode),
    }

    // 1. Resolve baseline plan via WorkflowProfileResolver (engineering) or IndustryOutcomeProfileSpec
    let blastRadius: BlastRadius = request.blastRadius ?? 'local'
    let adaptiveProfile: WorkflowProfile = 'standard'
    let collaboration: CollaborationMode = 'single-agent'
    let requiredSkills: string[] = []
    let recommendedSkills: string[] = []
    let gates: string[] = []
    let verificationLadder: UniversalVerificationStepId[] = []
    let requiredArtifacts: string[] = []
    let guardrails: string[] = []
    let requireHumanConfirm = false
    const escalationReasons: string[] = []

    if (track === 'engineering') {
      const engPlan = resolveWorkflowOrchestrationPlan({
        projectDir,
        scaleDir,
        intent,
        blastRadius: request.blastRadius,
        executionMode,
        changedFiles,
        profileOverride: isProjectProfileId(outcomeProfile) ? outcomeProfile : undefined,
      })
      blastRadius = engPlan.blastRadius
      adaptiveProfile = engPlan.mappedAdaptiveProfile
      collaboration = engPlan.collaboration
      requiredSkills = [...engPlan.skills]
      gates = [...engPlan.gates]
      verificationLadder = [...engPlan.verificationLadder]
      requiredArtifacts = [...engPlan.requiredArtifacts]
      guardrails = [...engPlan.guardrails]
      requireHumanConfirm = engPlan.policies.requireHumanConfirm
      escalationReasons.push(...engPlan.reasons)
    } else {
      const indSpec = INDUSTRY_OUTCOME_PROFILES[outcomeProfile as IndustryOutcomeProfileId]
      blastRadius = request.blastRadius ?? (indSpec.requireHumanSignoff ? 'public-contract' : 'local')
      adaptiveProfile = indSpec.requireHumanSignoff ? 'strict' : 'standard'
      collaboration = 'single-agent'
      requiredSkills = [...indSpec.defaultSkills]
      gates = [...indSpec.gates]
      verificationLadder = [...indSpec.verificationLadder]
      requiredArtifacts = [...indSpec.requiredArtifacts]
      guardrails = [...indSpec.guardrails]
      requireHumanConfirm = indSpec.requireHumanSignoff
      escalationReasons.push(`Industry Outcome Profile "${indSpec.id}" sets canonical bundle and verification assertions.`)
    }

    // 2. Apply AdaptiveWorkflowRouter escalations when evaluator/toolStrategy signals are supplied
    if (request.adaptiveInput) {
      const adaptive = routeAdaptiveWorkflow(request.adaptiveInput)
      if (profileRank(adaptive.profile) > profileRank(adaptiveProfile)) {
        adaptiveProfile = adaptive.profile
      }
      for (const ov of adaptive.gateOverrides) {
        if (!gates.includes(ov.gateId)) gates.push(ov.gateId)
      }
      for (const constraint of adaptive.behavioralConstraints) {
        if (constraint.required && !guardrails.includes(constraint.id)) {
          guardrails.push(constraint.id)
        }
      }
      escalationReasons.push(...adaptive.escalationReasons)
      if (adaptive.profile === 'critical') requireHumanConfirm = true
    }

    // 3. Apply SkillPlanner (domain intent classification & policy skills)
    const routingPolicy = loadSkillRoutingPolicy(projectDir)
    const skillPlan = createSkillPlan({
      taskId: request.taskId ?? 'wf-plan',
      taskName: request.prompt.slice(0, 80) || outcomeProfile,
      description: request.prompt,
      files: changedFiles,
      services: request.services,
      level,
      policy: routingPolicy,
    })
    for (const reqSkill of skillPlan.requiredSkills) {
      if (!requiredSkills.includes(reqSkill)) requiredSkills.push(reqSkill)
    }
    for (const recSkill of skillPlan.recommendedSkills) {
      if (!requiredSkills.includes(recSkill) && !recommendedSkills.includes(recSkill)) {
        recommendedSkills.push(recSkill)
      }
    }
    for (const art of skillPlan.requiredArtifacts) {
      if (!requiredArtifacts.includes(art)) requiredArtifacts.push(art)
    }

    // 4. Read empirical outcomes & synergies from SkillOutcomeStore
    const domainKey = skillPlan.intents[0]?.domain ?? outcomeProfile
    const outcomeData = computeSkillOutcomeStats(scaleDir)
    const domainOutcomeData = computeSkillOutcomeStats(scaleDir, { domain: domainKey })

    const outcomeBySkill = new Map<string, SkillOutcomeStats>(outcomeData.bySkillId)
    for (const [sid, stats] of domainOutcomeData.bySkillId.entries()) {
      if (stats.runs >= 2) outcomeBySkill.set(sid, stats)
    }
    const synergies = domainOutcomeData.synergies.length > 0
      ? domainOutcomeData.synergies
      : outcomeData.synergies

    // 5. Build active manifest lookup (base + additional OR override)
    const rawCatalog = request.manifestCatalogOverride
      ? [...request.manifestCatalogOverride]
      : [...this.baseManifests, ...(request.additionalManifests ?? [])]
    const catalogById = new Map<string, CapabilityManifestV1>()
    for (const m of rawCatalog) catalogById.set(m.id, m)

    const pinnedSet = new Set(request.pinnedCapabilities ?? [])
    const excludedSet = new Set(request.excludedCapabilities ?? [])
    const requiredSet = new Set([...requiredSkills, ...pinnedSet])
    const promptTokens = tokenizeBilingual(request.prompt)

    // Ensure required skills from repo workflow.profile.json or pins exist in candidate pool
    const candidateManifests: CapabilityManifestV1[] = [...catalogById.values()]
    for (const reqId of requiredSet) {
      if (!catalogById.has(reqId) && !excludedSet.has(reqId)) {
        const synth = buildSynthesizedProjectManifest(reqId)
        catalogById.set(reqId, synth)
        candidateManifests.push(synth)
      }
    }

    // Expand `requires` transitive dependencies for required/pinned skills
    for (const reqId of [...requiredSet]) {
      const m = catalogById.get(reqId)
      for (const dep of m?.requires ?? []) {
        if (!excludedSet.has(dep)) requiredSet.add(dep)
      }
    }

    // ── Deterministic 5-Step Arbitration Pass ────────────────────────────
    const excludedByCompliance: Array<{ capabilityId: string; reason: string }> = []
    const domainScoreMap = new Map<string, number>()
    for (const di of skillPlan.intents) {
      domainScoreMap.set(di.domain, Math.min(1, di.score / 5))
    }

    interface ScoredCandidate {
      manifest: CapabilityManifestV1
      isPinned: boolean
      isRequired: boolean
      domainScore: number
      lexicalScore: number
      curationBonus: number
      outcomeBoost: number
      synergyBoost: number
      totalScore: number
    }

    const eligible: ScoredCandidate[] = []
    const rejectedByGroup = new Map<string, MutexArbitrationRecord['rejected']>()
    const recordGroupRejection = (
      group: string | undefined,
      entry: MutexArbitrationRecord['rejected'][number],
    ) => {
      if (!group) return
      const arr = rejectedByGroup.get(group) ?? []
      arr.push(entry)
      rejectedByGroup.set(group, arr)
    }

    const relevantDomainKeys = new Set<string>([
      outcomeProfile,
      intent,
      ...skillPlan.intents.map(d => d.domain),
    ])

    for (const manifest of candidateManifests) {
      if (excludedSet.has(manifest.id)) continue

      const isPinned = pinnedSet.has(manifest.id)
      const isRequired = requiredSet.has(manifest.id)
      const isRecommended = recommendedSkills.includes(manifest.id)

      // Determine whether this candidate is even relevant to the current task
      const domainHits = manifest.domains.filter(d => relevantDomainKeys.has(d))
      const lexicalScore = computeLexicalOverlap(promptTokens, manifest)
      const isSameGroupAsRequired = Boolean(
        manifest.mutexGroup &&
        [...requiredSet].some(rid => catalogById.get(rid)?.mutexGroup === manifest.mutexGroup),
      )

      if (!isPinned && !isRequired && !isRecommended && !isSameGroupAsRequired && domainHits.length === 0 && lexicalScore < 0.35) {
        continue
      }

      // Step 1: Compliance & Host compatibility hard filter
      if (!hostMatches(manifest, targetHost)) {
        excludedByCompliance.push({
          capabilityId: manifest.id,
          reason: `host "${targetHost}" not in compatibility.hosts (${manifest.compatibility.hosts.join(', ')})`,
        })
        recordGroupRejection(manifest.mutexGroup, {
          capabilityId: manifest.id,
          reason: 'host-incompatible',
        })
        continue
      }

      const comp = checkComplianceEligibility(manifest, ceiling)
      if (!comp.ok) {
        excludedByCompliance.push({ capabilityId: manifest.id, reason: comp.reason })
        recordGroupRejection(manifest.mutexGroup, {
          capabilityId: manifest.id,
          reason: 'compliance-blocked',
        })
        continue
      }

      // Offline mode filter for cloud-required capabilities
      if (environment.offlineMode && manifest.license.dataResidency === 'cloud-required') {
        const reason = 'cloud-required capability unavailable in offlineMode'
        excludedByCompliance.push({ capabilityId: manifest.id, reason })
        recordGroupRejection(manifest.mutexGroup, {
          capabilityId: manifest.id,
          reason: 'compliance-blocked',
        })
        continue
      }

      // Step 2a: Legacy role excluded unless pinned
      if (manifest.role === 'legacy' && !isPinned) {
        recordGroupRejection(manifest.mutexGroup, {
          capabilityId: manifest.id,
          reason: 'legacy-role',
        })
        continue
      }

      // Step 3: Composite scoring
      // Peer candidates competing inside the same mutexGroup as a required skill inherit
      // the slot's baseline domainScore so empirical outcomeBoost + synergyBoost can fairly
      // promote a proven alternative over a failing canonical default.
      const maxDomainFromPlanner = domainHits.reduce(
        (acc, d) => Math.max(acc, domainScoreMap.get(d) ?? (d === outcomeProfile ? 0.9 : 0.65)),
        0,
      )
      const domainScore =
        isRequired || isSameGroupAsRequired
          ? Math.max(0.85, maxDomainFromPlanner)
          : maxDomainFromPlanner
      const curationBonus = manifest.role === 'canonical' ? 0.18 : 0
      const outcomeBoost = outcomeBySkill.get(manifest.id)?.outcomeBoost ?? 0
      const synergyBoost = computeSynergyBoost(manifest.id, requiredSet, synergies, manifest)
      const staticTerm = (manifest.staticPriority ?? 75) / 1000
      const totalScore = Number(
        (domainScore * 0.4 + lexicalScore * 0.2 + curationBonus + outcomeBoost + synergyBoost + staticTerm).toFixed(4),
      )

      eligible.push({
        manifest,
        isPinned,
        isRequired,
        domainScore,
        lexicalScore,
        curationBonus,
        outcomeBoost,
        synergyBoost,
        totalScore,
      })
    }

    // Deterministic comparator (higher rank comes first)
    const compareCandidates = (a: ScoredCandidate, b: ScoredCandidate): number => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1
      if (a.totalScore !== b.totalScore) return b.totalScore - a.totalScore
      if (a.isRequired !== b.isRequired) return a.isRequired ? -1 : 1
      const rDiff = riskRank(a.manifest.permissions.riskLevel) - riskRank(b.manifest.permissions.riskLevel)
      if (rDiff !== 0) return rDiff
      return a.manifest.id.localeCompare(b.manifest.id)
    }

    // Step 4: Mutex-Group Winner Election (<= 1 active capability per mutexGroup)
    const byGroup = new Map<string, ScoredCandidate[]>()
    const ungrouped: ScoredCandidate[] = []
    for (const c of eligible) {
      if (c.manifest.mutexGroup) {
        const list = byGroup.get(c.manifest.mutexGroup) ?? []
        list.push(c)
        byGroup.set(c.manifest.mutexGroup, list)
      } else {
        ungrouped.push(c)
      }
    }

    const winners: ScoredCandidate[] = []
    const arbitrationLog: MutexArbitrationRecord[] = []
    const groupRunnerUp = new Map<string, string>()

    for (const [group, candidates] of byGroup.entries()) {
      const sorted = [...candidates].sort(compareCandidates)
      const winner = sorted[0]!
      const groupRequired = sorted.some(c => c.isRequired)
      if (groupRequired) winner.isRequired = true
      winners.push(winner)

      const rejected: MutexArbitrationRecord['rejected'] = [
        ...(rejectedByGroup.get(group) ?? []),
      ]
      for (const loser of sorted.slice(1)) {
        rejected.push({
          capabilityId: loser.manifest.id,
          reason: 'lower-score',
          score: loser.totalScore,
        })
      }
      if (sorted.length > 1) {
        groupRunnerUp.set(group, sorted[1]!.manifest.id)
      }

      if (rejected.length > 0) {
        const winnerReason = winner.isPinned
          ? `explicitly pinned by user (score=${winner.totalScore})`
          : winner.outcomeBoost > 0
            ? `highest composite score ${winner.totalScore} incl. empirical outcomeBoost +${winner.outcomeBoost}`
            : `canonical/highest composite score ${winner.totalScore}`
        arbitrationLog.push({
          mutexGroup: group,
          winnerId: winner.manifest.id,
          winnerReason,
          rejected,
        })
      }
    }

    // Add ungrouped candidates (required/pinned + top relevant supporting)
    const sortedUngrouped = [...ungrouped].sort(compareCandidates)
    for (const c of sortedUngrouped) {
      if (c.isPinned || c.isRequired || c.totalScore >= 0.45) {
        winners.push(c)
      }
    }

    // Step 2b: Bidirectional conflictsWith resolution (higher-ranked candidate wins)
    const sortedWinners = [...winners].sort(compareCandidates)
    const conflictFree: ScoredCandidate[] = []
    const selectedIds = new Set<string>()
    for (const cand of sortedWinners) {
      const conflictWithExisting = conflictFree.find(existing =>
        (cand.manifest.conflictsWith ?? []).includes(existing.manifest.id) ||
        (existing.manifest.conflictsWith ?? []).includes(cand.manifest.id),
      )
      if (conflictWithExisting) {
        const groupKey = cand.manifest.mutexGroup ?? `conflict:${conflictWithExisting.manifest.id}`
        arbitrationLog.push({
          mutexGroup: groupKey,
          winnerId: conflictWithExisting.manifest.id,
          winnerReason: `higher priority over conflicting capability "${cand.manifest.id}"`,
          rejected: [{
            capabilityId: cand.manifest.id,
            reason: 'explicit-conflict',
            score: cand.totalScore,
          }],
        })
        continue
      }
      conflictFree.push(cand)
      selectedIds.add(cand.manifest.id)
    }

    // Step 5: Context Budget Guard (trim lowest-score non-required supporting nodes first)
    const budgeted: ScoredCandidate[] = [...conflictFree]
    const totalTokens = (list: ScoredCandidate[]) =>
      list.reduce((sum, item) => sum + (item.manifest.contextCostTokens ?? 240), 0)

    while (totalTokens(budgeted) > maxContextTokens) {
      // Find lowest-score trimmable candidate (not pinned, not required, not verifier stage)
      let trimIdx = -1
      let lowestScore = Infinity
      for (let i = 0; i < budgeted.length; i++) {
        const item = budgeted[i]!
        const stage = primaryStageOf(item.manifest)
        const isVerifier = stage === 'VERIFY' || stage === 'REVIEW'
        if (item.isPinned || item.isRequired || isVerifier) continue
        if (item.totalScore < lowestScore) {
          lowestScore = item.totalScore
          trimIdx = i
        }
      }
      if (trimIdx < 0) break
      budgeted.splice(trimIdx, 1)
    }

    // ── Construct Staged Acyclic DAG (WorkflowIRv1) ──────────────────────
    const orderedCandidates = [...budgeted].sort((a, b) => {
      const sDiff = stageIndex(primaryStageOf(a.manifest)) - stageIndex(primaryStageOf(b.manifest))
      if (sDiff !== 0) return sDiff
      return compareCandidates(a, b)
    })

    const nodes: WorkflowIRNode[] = orderedCandidates.map((c, idx) => {
      const stage = primaryStageOf(c.manifest)
      const io = stageIo(stage)
      const role: WorkflowIRNode['role'] =
        stage === 'VERIFY' || stage === 'REVIEW'
          ? 'verifier'
          : c.isRequired || c.isPinned
            ? 'primary'
            : 'supporting'
      const altId = c.manifest.mutexGroup ? groupRunnerUp.get(c.manifest.mutexGroup) : undefined
      return {
        nodeId: `node-${idx + 1}-${c.manifest.id}`,
        capabilityId: c.manifest.id,
        capabilityKind: c.manifest.kind,
        name: c.manifest.name,
        stage,
        role,
        required: c.isRequired || c.isPinned,
        permissions: c.manifest.permissions,
        license: c.manifest.license,
        laneId: `${stage.toLowerCase()}-lane-${idx % 2 === 0 ? 'a' : 'b'}`,
        inputs: io.inputs,
        outputs: io.outputs,
        verificationChecks: stage === 'VERIFY' || stage === 'REVIEW' ? verificationLadder : [],
        evidenceRequired:
          role === 'verifier'
            ? ['verification-output-and-pass-status']
            : ['execution-artifact-recorded'],
        fallback: altId
          ? {
              strategy: 'use-alternative',
              alternativeCapabilityId: altId,
              reason: `Fallback to mutex runner-up "${altId}" if "${c.manifest.id}" is unavailable.`,
            }
          : {
              strategy: c.isRequired ? 'block' : 'skip-with-note',
              reason: c.isRequired
                ? `Required capability "${c.manifest.id}" must succeed or be explicitly waived.`
                : `Optional capability "${c.manifest.id}" may be skipped with audit note.`,
            },
        scoreBreakdown: {
          total: c.totalScore,
          domainScore: c.domainScore,
          lexicalScore: c.lexicalScore,
          outcomeBoost: c.outcomeBoost,
          synergyBoost: c.synergyBoost,
          curationBonus: c.curationBonus,
        },
        rationale: c.isPinned
          ? 'Pinned explicitly by user.'
          : c.isRequired
            ? `Required by "${outcomeProfile}" profile (${c.manifest.role}).`
            : `Matched task intent (score=${c.totalScore}).`,
      }
    })

    const stages: Array<{ stage: SkillWorkflowStage; nodeIds: string[] }> = STAGE_ORDER
      .map(stage => ({
        stage,
        nodeIds: nodes.filter(n => n.stage === stage).map(n => n.nodeId),
      }))
      .filter(entry => entry.nodeIds.length > 0)

    const edges: WorkflowIREdge[] = []
    const edgeKeys = new Set<string>()
    const addEdge = (edge: WorkflowIREdge) => {
      if (edge.fromNodeId === edge.toNodeId) return
      const key = `${edge.fromNodeId}->${edge.toNodeId}:${edge.kind}`
      if (edgeKeys.has(key)) return
      edgeKeys.add(key)
      edges.push(edge)
    }

    // Explicit `requires` dependency edges (only if stage order preserves acyclicity)
    const nodeByCapId = new Map(nodes.map(n => [n.capabilityId, n]))
    for (const node of nodes) {
      const m = catalogById.get(node.capabilityId)
      for (const depCapId of m?.requires ?? []) {
        const depNode = nodeByCapId.get(depCapId)
        if (depNode && stageIndex(depNode.stage) <= stageIndex(node.stage)) {
          addEdge({
            fromNodeId: depNode.nodeId,
            toNodeId: node.nodeId,
            kind: 'artifact-dependency',
            artifactName: depNode.outputs[0],
          })
        }
      }
    }

    // Stage progression edges
    for (let i = 0; i < stages.length - 1; i++) {
      const curStage = stages[i]!
      const nextStage = stages[i + 1]!
      const edgeKind: WorkflowIREdge['kind'] =
        nextStage.stage === 'VERIFY' || nextStage.stage === 'REVIEW'
          ? 'verification-gate'
          : 'sequence'
      const fromId = curStage.nodeIds[curStage.nodeIds.length - 1]!
      for (const toId of nextStage.nodeIds) {
        addEdge({ fromNodeId: fromId, toNodeId: toId, kind: edgeKind })
      }
    }

    assertIrAcyclic(nodes, edges)

    // ── HITL Checkpoints ──────────────────────────────────────────────────
    const hitlCheckpoints: HitlCheckpoint[] = []
    for (const node of nodes) {
      const exceedsAutoRisk = riskRank(node.permissions.riskLevel) > riskRank(ceiling.maxAutoRiskLevel)
      const isIrreversible = node.permissions.sideEffect === 'irreversible-external'
      const isExternalWriteGuarded =
        ceiling.requireHitlOnExternalWrite &&
        (node.permissions.network === 'authenticated-write' || node.permissions.sideEffect === 'external-draft')

      if (exceedsAutoRisk || isIrreversible || isExternalWriteGuarded) {
        hitlCheckpoints.push({
          id: `hitl-${node.capabilityId}`,
          beforeNodeId: node.nodeId,
          trigger: isIrreversible ? 'irreversible-side-effect' : 'high-risk-permission',
          title: `Confirm before running ${node.name} (${node.permissions.riskLevel})`,
          titleZh: `执行「${catalogById.get(node.capabilityId)?.nameZh ?? node.name}」前需人工确认（${node.permissions.riskLevel}）`,
          summary: `Risk=${node.permissions.riskLevel}, sideEffect=${node.permissions.sideEffect}, fs=${node.permissions.fs}, network=${node.permissions.network}.`,
          summaryZh: `权限级别 ${node.permissions.riskLevel}，文件范围 ${node.permissions.fs}，网络 ${node.permissions.network}。`,
          defaultAction: 'pause',
        })
      }
    }

    if (requireHumanConfirm && nodes.length > 0 && hitlCheckpoints.length === 0) {
      const targetNode = nodes[nodes.length - 1]!
      const indSpec = isIndustryOutcomeProfileId(outcomeProfile)
        ? INDUSTRY_OUTCOME_PROFILES[outcomeProfile]
        : null
      hitlCheckpoints.push({
        id: `hitl-profile-${outcomeProfile}`,
        beforeNodeId: targetNode.nodeId,
        trigger: indSpec ? 'compliance-boundary' : 'blast-radius',
        title: indSpec ? `Human sign-off required (${indSpec.title})` : `Confirm high-blast-radius changes (${blastRadius})`,
        titleZh: indSpec ? `最终交付前需人工复核确认（${indSpec.titleZh}）` : `高影响面变更（${blastRadius}）需人工确认`,
        summary: indSpec?.hitlReasonEn ?? `Blast radius "${blastRadius}" requires human confirmation before finalizing.`,
        summaryZh: indSpec?.hitlReasonZh ?? `当前改动影响面为「${blastRadius}」，进入最终步骤前需人工确认。`,
        defaultAction: 'pause',
      })
    }

    // ── Build White-Box UserDecisionReceipt ───────────────────────────────
    const maxRisk = nodes.reduce<CapabilityRiskLevel>(
      (acc, n) => (riskRank(n.permissions.riskLevel) > riskRank(acc) ? n.permissions.riskLevel : acc),
      'P0',
    )
    const allCommercialOk = nodes.every(
      n => n.license.commercialUse === 'allowed' || n.license.commercialUse === 'internal-only',
    )
    const allLocalOnly = nodes.every(n => n.license.dataResidency === 'local-only')
    const hasUnverified = nodes.some(
      n => (catalogById.get(n.capabilityId)?.verificationStatus ?? 'verified') === 'unverified',
    )
    const trustShield = deriveTrustShield({
      maxRisk,
      allCommercialOk,
      allLocalOnly,
      hasUnverified,
      hitlCheckpointCount: hitlCheckpoints.length,
    })
    const permDigest = buildPermissionDigest(nodes)
    const contextBudgetTokens = nodes.reduce(
      (sum, n) => sum + (catalogById.get(n.capabilityId)?.contextCostTokens ?? 240),
      0,
    )
    const alternativesAvailable = arbitrationLog.reduce(
      (sum, rec) => sum + rec.rejected.filter(r => r.reason === 'lower-score').length,
      0,
    )

    const profileLabelZh = isIndustryOutcomeProfileId(outcomeProfile)
      ? INDUSTRY_OUTCOME_PROFILES[outcomeProfile].titleZh
      : outcomeProfile

    const receipt: UserDecisionReceipt = {
      headline: `${outcomeProfile} (${complianceTier}) — ${nodes.length} verified capabilities ready`,
      headlineZh: `已按「${profileLabelZh}」与「${complianceTier}」编排 ${nodes.length} 项精选能力`,
      outcomeProfile,
      complianceTier,
      trustShield,
      selectedSummary: nodes.map(n => {
        const m = catalogById.get(n.capabilityId)
        return {
          capabilityId: n.capabilityId,
          name: m?.nameZh ?? n.name,
          whyZh: m?.summaryZh ?? n.rationale,
          whyEn: m?.summary ?? n.rationale,
          riskLevel: n.permissions.riskLevel,
          commercialUse: n.license.commercialUse,
        }
      }),
      permissionDigestZh: permDigest.zh,
      permissionDigestEn: permDigest.en,
      estimatedStepCount: nodes.length,
      hitlCheckpointCount: hitlCheckpoints.length,
      contextBudgetTokens,
      alternativesAvailable,
    }

    const compositionHash = createHash('sha256')
      .update(JSON.stringify({
        outcomeProfile,
        intent,
        complianceTier,
        nodeIds: nodes.map(n => n.capabilityId),
      }))
      .digest('hex')
      .slice(0, 12)

    return {
      irVersion: 1,
      irId: `ir-${compositionHash}`,
      generatedAt: new Date().toISOString(),
      engineVersion: SCALE_ENGINE_VERSION,
      task: {
        id: request.taskId,
        prompt: request.prompt,
        intent,
        level,
        outcomeProfile,
        track,
        blastRadius,
        executionMode,
        adaptiveProfile,
        collaboration,
      },
      environment,
      compliance: ceiling,
      stages,
      nodes,
      edges,
      hitlCheckpoints,
      verificationLadder: unique(verificationLadder),
      gates: unique(gates),
      requiredArtifacts: unique(requiredArtifacts),
      guardrails: unique(guardrails),
      arbitrationLog,
      excludedByCompliance,
      escalationReasons: unique(escalationReasons),
      receipt,
      telemetry: {
        compositionHash,
        domainKey,
        recordOutcomeOnFinish: true,
      },
    }
  }

  compileForHost(ir: WorkflowIRv1, hostId: string): HostCompileResult {
    const normalized = hostId.trim().toLowerCase()
    const compilerKind: HostCompileResult['compilerKind'] =
      (PRIORITY_HOST_COMPILERS as readonly string[]).includes(normalized)
        ? (normalized as HostCompileResult['compilerKind'])
        : 'generic'

    const catalogById = new Map(this.baseManifests.map(m => [m.id, m]))
    const lock: WorkflowLockV1 = {
      lockVersion: 1,
      irId: ir.irId,
      engineVersion: ir.engineVersion,
      outcomeProfile: ir.task.outcomeProfile,
      complianceTier: ir.compliance.tier,
      generatedAt: ir.generatedAt,
      capabilities: ir.nodes.map(n => {
        const m = catalogById.get(n.capabilityId)
        return {
          id: n.capabilityId,
          version: m?.version ?? '1.0.0',
          sourceRepo: m?.sourceRepo ?? 'local://.scale/skills',
          sha256: m?.sha256 ?? createHash('sha256').update(n.capabilityId).digest('hex'),
          riskLevel: n.permissions.riskLevel,
          commercialUse: n.license.commercialUse,
          mutexGroup: m?.mutexGroup,
        }
      }),
    }

    const lockJson = `${JSON.stringify(lock, null, 2)}\n`
    const irJson = `${JSON.stringify(ir, null, 2)}\n`
    const markdownGuide = renderHostGuideMarkdown(ir, compilerKind)

    const files: Array<{ path: string; content: string }> = [
      { path: '.scale/workflow.lock.json', content: lockJson },
    ]

    switch (compilerKind) {
      case 'claude-code':
        files.push({ path: 'CLAUDE.md', content: markdownGuide })
        files.push({ path: '.claude/workflow-ir.json', content: irJson })
        break
      case 'codex':
        files.push({ path: 'AGENTS.md', content: markdownGuide })
        files.push({ path: '.codex/workflow-ir.json', content: irJson })
        break
      case 'opencode':
        files.push({ path: 'AGENTS.md', content: markdownGuide })
        files.push({ path: '.opencode/workflow-ir.json', content: irJson })
        break
      case 'antigravity':
        files.push({ path: 'AGENTS.md', content: markdownGuide })
        files.push({ path: '.agents/workflow-ir.json', content: irJson })
        break
      case 'dsh':
        files.push({ path: '.deepseek/instructions.md', content: markdownGuide })
        files.push({ path: '.scale/workflow-ir.json', content: irJson })
        break
      case 'magpie':
        files.push({ path: 'AGENTS.md', content: markdownGuide })
        files.push({ path: '.scale/workflow-ir.json', content: irJson })
        break
      default:
        files.push({ path: 'AGENTS.md', content: markdownGuide })
        break
    }

    return { hostId, compilerKind, files, lock }
  }

  recordExecutionOutcome(
    ir: WorkflowIRv1,
    outcome: RecordWorkflowExecutionOutcomeInput,
    scaleDir = join(process.cwd(), '.scale'),
  ): void {
    recordSkillOutcome(scaleDir, {
      taskId: ir.task.id,
      compositionId: ir.irId,
      domain: ir.telemetry.domainKey,
      skillIds: ir.nodes.map(n => n.capabilityId),
      success: outcome.success,
      gatePassed: outcome.gatePassed,
      durationMs: outcome.durationMs,
      tokenCost: outcome.tokenCost,
      notes: outcome.notes,
      timestamp: outcome.timestamp,
    })
  }
}

function renderHostGuideMarkdown(ir: WorkflowIRv1, hostId: string): string {
  const stepLines = ir.nodes.map(
    (n, i) =>
      `${i + 1}. **[${n.stage}] ${n.name}** (\`${n.capabilityId}\`, risk: \`${n.permissions.riskLevel}\`, license: \`${n.license.spdx}\`) — ${n.rationale}`,
  )
  const hitlLines = ir.hitlCheckpoints.length
    ? ir.hitlCheckpoints.map(cp => `- **${cp.titleZh}** (${cp.trigger}): ${cp.summaryZh}`)
    : ['- None (all selected capabilities are within auto-execution risk ceiling).']

  return `# SCALE Workflow Plan (${ir.irId})

- **Target Host**: \`${hostId}\`
- **Outcome Profile**: \`${ir.task.outcomeProfile}\` (\`${ir.task.track}\`)
- **Compliance Tier**: \`${ir.compliance.tier}\` (${ir.receipt.trustShield.headlineZh})
- **Permission Digest**: ${ir.receipt.permissionDigestZh}
- **Verification Ladder**: ${ir.verificationLadder.map(v => `\`${v}\``).join(' -> ')}

## Execution Pipeline

${stepLines.join('\n')}

## Human-in-the-Loop Checkpoints

${hitlLines.join('\n')}

## Guardrails

${ir.guardrails.map(g => `- ${g}`).join('\n')}
`
}

export function createWorkflowFacade(options?: DefaultWorkflowFacadeOptions): DefaultWorkflowFacade {
  return new DefaultWorkflowFacade(options)
}

export async function planWorkflow(request: PlanWorkflowRequest): Promise<WorkflowIRv1> {
  return createWorkflowFacade().planWorkflow(request)
}
