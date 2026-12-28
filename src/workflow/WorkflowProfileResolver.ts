// SCALE Engine — Dynamic Workflow Profile Resolver
// Composes built-in project profile presets, intent overlays, blast-radius escalations,
// execution-mode guardrails, and repository patches into a deterministic orchestration plan.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import type { WorkflowProfile } from './AdaptiveWorkflowRouter.js'

export type ProjectProfileId =
  | 'web-app'
  | 'desktop-native'
  | 'agent-runtime'
  | 'backend-service'
  | 'static-site'
  | 'monorepo'

export type WorkflowIntent =
  | 'feature'
  | 'bugfix'
  | 'refactor'
  | 'perf'
  | 'release'
  | 'audit'

export type BlastRadius =
  | 'local'
  | 'cross-module'
  | 'public-contract'
  | 'persistence-or-security'

export type ExecutionMode =
  | 'interactive'
  | 'background-unattended'
  | 'always-on'

export type CollaborationMode =
  | 'single-agent'
  | 'orchestrator'
  | 'swarm-lane-isolated'

export type VerificationStepId =
  | 'static'
  | 'typecheck'
  | 'focused-unit'
  | 'full-suite'
  | 'built-smoke'
  | 'golden-e2e'
  | 'perf-ab'

export interface WorkflowProfileBaseConfig {
  skills?: string[]
  gates?: string[]
  verificationLadder?: VerificationStepId[]
  collaboration?: CollaborationMode
  requiredArtifacts?: string[]
  guardrails?: string[]
}

export interface WorkflowIntentOverlayConfig {
  addSkills?: string[]
  addGates?: string[]
  verificationLadder?: VerificationStepId[]
  requiredArtifacts?: string[]
  guardrails?: string[]
  requireRedToGreenProof?: boolean
  requireAdr?: boolean | 'when-contract-changes'
  requireIsolatedBenchmark?: boolean
}

export interface WorkflowRiskEscalationConfig {
  collaboration?: CollaborationMode
  addSkills?: string[]
  addGates?: string[]
  requiredArtifacts?: string[]
  guardrails?: string[]
  requireReadOnlyMapFirst?: boolean
  requireAdr?: boolean
  requireUpgradeGuide?: boolean
  requireIndependentVerifier?: boolean
  requireHumanConfirm?: boolean
}

export interface WorkflowProfilePatches {
  disableGates?: string[]
  extraSkills?: string[]
  extraGates?: string[]
  extraGuardrails?: string[]
}

export interface WorkflowProfileFile {
  version?: number
  projectProfile: ProjectProfileId
  executionMode?: ExecutionMode
  base?: WorkflowProfileBaseConfig
  intentOverlays?: Partial<Record<WorkflowIntent, WorkflowIntentOverlayConfig>>
  riskEscalation?: Partial<Record<BlastRadius, WorkflowRiskEscalationConfig>>
  patches?: WorkflowProfilePatches
}

export interface LoadedWorkflowProfile {
  path: string
  exists: boolean
  inferred: boolean
  profile: Required<Pick<WorkflowProfileFile, 'version' | 'projectProfile' | 'executionMode'>> &
    Omit<WorkflowProfileFile, 'version' | 'projectProfile' | 'executionMode'>
}

export interface ResolveWorkflowPlanOptions {
  projectDir?: string
  scaleDir?: string
  intent?: WorkflowIntent
  blastRadius?: BlastRadius
  executionMode?: ExecutionMode
  changedFiles?: string[]
  profileOverride?: ProjectProfileId
}

export interface ResolvedWorkflowPlan {
  projectDir: string
  profilePath: string
  profileSource: 'file' | 'inferred' | 'override'
  projectProfile: ProjectProfileId
  intent: WorkflowIntent
  blastRadius: BlastRadius
  blastRadiusSource: 'explicit' | 'inferred-from-files' | 'default'
  executionMode: ExecutionMode
  mappedAdaptiveProfile: WorkflowProfile
  collaboration: CollaborationMode
  skills: string[]
  gates: string[]
  verificationLadder: VerificationStepId[]
  requiredArtifacts: string[]
  guardrails: string[]
  policies: {
    requireReadOnlyMapFirst: boolean
    requireRedToGreenProof: boolean
    requireAdr: boolean
    requireUpgradeGuide: boolean
    requireIndependentVerifier: boolean
    requireHumanConfirm: boolean
    requireIsolatedBenchmark: boolean
  }
  reasons: string[]
}

export const PROJECT_PROFILE_IDS: readonly ProjectProfileId[] = [
  'web-app',
  'desktop-native',
  'agent-runtime',
  'backend-service',
  'static-site',
  'monorepo',
]

export const WORKFLOW_INTENTS: readonly WorkflowIntent[] = [
  'feature',
  'bugfix',
  'refactor',
  'perf',
  'release',
  'audit',
]

export const BLAST_RADII: readonly BlastRadius[] = [
  'local',
  'cross-module',
  'public-contract',
  'persistence-or-security',
]

export const EXECUTION_MODES: readonly ExecutionMode[] = [
  'interactive',
  'background-unattended',
  'always-on',
]

const COLLABORATION_MODES: readonly CollaborationMode[] = [
  'single-agent',
  'orchestrator',
  'swarm-lane-isolated',
]

const VERIFICATION_STEPS: readonly VerificationStepId[] = [
  'static',
  'typecheck',
  'focused-unit',
  'full-suite',
  'built-smoke',
  'golden-e2e',
  'perf-ab',
]

const BUILTIN_PROJECT_PROFILES: Record<ProjectProfileId, Required<WorkflowProfileBaseConfig>> = {
  'web-app': {
    skills: ['planning', 'code-review', 'tdd', 'frontend-design'],
    gates: ['docs:health', 'standards:ratchet', 'typecheck', 'lint'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'golden-e2e'],
    collaboration: 'single-agent',
    requiredArtifacts: ['plan.md', 'verification.md'],
    guardrails: ['verify-responsive-viewports-390-and-desktop', 'zero-console-and-pageerror'],
  },
  'desktop-native': {
    skills: ['planning', 'code-review', 'tdd', 'frontend-design'],
    gates: ['docs:health', 'standards:ratchet', 'typecheck', 'lint', 'desktop-prepack-gate'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke', 'golden-e2e'],
    collaboration: 'orchestrator',
    requiredArtifacts: ['plan.md', 'verification.md'],
    guardrails: ['BACKGROUND_LAUNCH=1', 'no-focus-stealing-during-automation', 'zero-orphan-child-processes'],
  },
  'agent-runtime': {
    skills: ['planning', 'code-review', 'tdd'],
    gates: ['docs:health', 'learning:health', 'standards:ratchet', 'typecheck', 'lint'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
    collaboration: 'single-agent',
    requiredArtifacts: ['plan.md', 'verification.md'],
    guardrails: ['test-built-artifact-under-plain-node', 'honest-four-state-reporting'],
  },
  'backend-service': {
    skills: ['planning', 'code-review', 'tdd', 'api-design', 'security-audit'],
    gates: ['docs:health', 'standards:ratchet', 'typecheck', 'lint'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
    collaboration: 'single-agent',
    requiredArtifacts: ['plan.md', 'api-contract.md', 'verification.md'],
    guardrails: ['strict-external-boundary-validation', 'idempotent-side-effects'],
  },
  'static-site': {
    skills: ['planning', 'code-review', 'frontend-design', 'update-docs'],
    gates: ['docs:health', 'docs:i18n-layout'],
    verificationLadder: ['static', 'golden-e2e'],
    collaboration: 'single-agent',
    requiredArtifacts: ['verification.md'],
    guardrails: ['bump-asset-cache-buster-version', 'bilingual-en-zh-key-parity'],
  },
  monorepo: {
    skills: ['planning', 'code-review', 'tdd'],
    gates: ['docs:health', 'standards:ratchet', 'typecheck', 'lint'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
    collaboration: 'orchestrator',
    requiredArtifacts: ['plan.md', 'verification.md'],
    guardrails: ['scope-checks-to-affected-packages', 'non-overlapping-file-lanes'],
  },
}

const DEFAULT_INTENT_OVERLAYS: Record<WorkflowIntent, WorkflowIntentOverlayConfig> = {
  feature: {
    addSkills: ['api-design'],
    requireAdr: 'when-contract-changes',
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
  },
  bugfix: {
    addSkills: ['debugging'],
    requireRedToGreenProof: true,
    verificationLadder: ['static', 'typecheck', 'focused-unit'],
    guardrails: ['regression-test-must-fail-before-fix'],
  },
  refactor: {
    addSkills: ['refactoring'],
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
    guardrails: ['preserve-external-behavior-and-contracts'],
  },
  perf: {
    addSkills: ['performance'],
    requireIsolatedBenchmark: true,
    verificationLadder: ['static', 'typecheck', 'focused-unit', 'perf-ab'],
    guardrails: ['prove-correctness-before-speed', 'use-operation-counts-or-alternating-ab-benchmark'],
  },
  release: {
    addSkills: ['release', 'update-docs'],
    addGates: ['eval:golden', 'smoke:package', 'smoke:tarball'],
    verificationLadder: ['static', 'typecheck', 'full-suite', 'built-smoke', 'golden-e2e'],
    requiredArtifacts: ['summary.md'],
    guardrails: ['verify-release-manifest-matches-head-sha'],
  },
  audit: {
    addSkills: ['security-audit'],
    verificationLadder: ['static', 'typecheck'],
    guardrails: ['read-only-evidence-with-relative-paths-and-line-numbers'],
  },
}

const DEFAULT_RISK_ESCALATIONS: Record<BlastRadius, WorkflowRiskEscalationConfig> = {
  local: {
    collaboration: 'single-agent',
    requireReadOnlyMapFirst: false,
    requireIndependentVerifier: false,
  },
  'cross-module': {
    collaboration: 'swarm-lane-isolated',
    requireReadOnlyMapFirst: true,
    guardrails: ['publish-read-only-risk-map-before-editing'],
  },
  'public-contract': {
    collaboration: 'swarm-lane-isolated',
    addSkills: ['update-docs'],
    requireReadOnlyMapFirst: true,
    requireAdr: true,
    requireUpgradeGuide: true,
    requiredArtifacts: ['api-contract.md', 'docs-impact.md'],
    guardrails: ['record-adr-with-alternatives-considered', 'include-500-word-upgrade-guide-for-breaking-changes'],
  },
  'persistence-or-security': {
    collaboration: 'swarm-lane-isolated',
    addSkills: ['security-audit'],
    requireReadOnlyMapFirst: true,
    requireAdr: true,
    requireIndependentVerifier: true,
    requireHumanConfirm: true,
    requiredArtifacts: ['security-review.md', 'verification.md'],
    guardrails: ['fail-closed-security-boundary', 'immutable-generation-migrations-only'],
  },
}

const EXECUTION_MODE_GUARDRAILS: Record<ExecutionMode, string[]> = {
  interactive: [],
  'background-unattended': [
    'BACKGROUND_LAUNCH=1',
    'default-readonly-or-dry-run-for-destructive-actions',
  ],
  'always-on': [
    'BACKGROUND_LAUNCH=1',
    'durable-event-inbox-with-source-id-dedupe',
    'single-active-worker-per-session',
    'idempotent-outbox-delivery',
  ],
}

export function workflowProfilePath(projectDir = process.cwd(), scaleDir = '.scale'): string {
  const root = isAbsolute(scaleDir) ? scaleDir : join(projectDir, scaleDir)
  return join(root, 'workflow.profile.json')
}

export function inferProjectProfile(projectDir = process.cwd()): ProjectProfileId {
  if (
    existsSync(join(projectDir, 'src-tauri')) ||
    existsSync(join(projectDir, 'electron-builder.yml'))
  ) {
    return 'desktop-native'
  }

  const pkgPath = join(projectDir, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as {
        workspaces?: unknown
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      if (existsSync(join(projectDir, 'pnpm-workspace.yaml')) || Array.isArray(pkg.workspaces)) {
        return 'monorepo'
      }
      if ('@modelcontextprotocol/sdk' in deps || existsSync(join(projectDir, 'src', 'api', 'mcp.ts'))) {
        return 'agent-runtime'
      }
      if ('react' in deps || 'vue' in deps || 'next' in deps || 'vite' in deps) {
        return 'web-app'
      }
      if ('hono' in deps || 'express' in deps || 'fastify' in deps || 'koa' in deps) {
        return 'backend-service'
      }
    } catch (error) {
      // Unreadable package.json falls through to non-Node heuristics below.
      void error
    }
  }

  if (
    existsSync(join(projectDir, 'go.mod')) ||
    existsSync(join(projectDir, 'pom.xml')) ||
    existsSync(join(projectDir, 'pyproject.toml'))
  ) {
    return 'backend-service'
  }

  if (existsSync(join(projectDir, 'index.html')) || existsSync(join(projectDir, 'docs', 'index.html'))) {
    return 'static-site'
  }

  return 'agent-runtime'
}

export function inferBlastRadiusFromFiles(changedFiles: string[]): BlastRadius {
  const normalized = changedFiles.map(file => file.replace(/\\/g, '/').replace(/^\.\//, '')).filter(Boolean)
  if (normalized.length === 0) return 'local'

  if (normalized.some(isPersistenceOrSecurityPath)) {
    return 'persistence-or-security'
  }

  const publicContractRe =
    /(?:^|\/)(?:package\.json|openapi\.ya?ml|protocol\/|src\/index\.ts|src\/api\/(?:cli|mcp|http)\.ts|packages\/[^/]+\/package\.json)/i
  if (normalized.some(file => publicContractRe.test(file))) {
    return 'public-contract'
  }

  const topBuckets = new Set(
    normalized.map(file => {
      const parts = file.split('/')
      if (parts[0] === 'src' && parts.length >= 2) return `src/${parts[1]}`
      if (parts[0] === 'packages' && parts.length >= 2) return `packages/${parts[1]}`
      return parts[0]
    }),
  )
  if (topBuckets.size >= 3 || normalized.length >= 8) {
    return 'cross-module'
  }

  return 'local'
}

export function loadWorkflowProfile(projectDir = process.cwd(), scaleDir = '.scale'): LoadedWorkflowProfile {
  const path = workflowProfilePath(projectDir, scaleDir)
  if (!existsSync(path)) {
    const inferredProfile = inferProjectProfile(projectDir)
    return {
      path,
      exists: false,
      inferred: true,
      profile: {
        version: 1,
        projectProfile: inferredProfile,
        executionMode: 'interactive',
      },
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(path, 'utf-8'))
  } catch (error) {
    throw new Error(`Invalid JSON in workflow profile ${path}: ${(error as Error).message}`)
  }

  const validated = validateWorkflowProfileFile(parsed, path)
  return {
    path,
    exists: true,
    inferred: false,
    profile: validated,
  }
}

export function workflowProfileTemplate(projectProfile: ProjectProfileId = 'agent-runtime'): string {
  const preset = BUILTIN_PROJECT_PROFILES[projectProfile]
  const payload: WorkflowProfileFile = {
    version: 1,
    projectProfile,
    executionMode: 'interactive',
    base: {
      skills: [...preset.skills],
      gates: [...preset.gates],
      verificationLadder: [...preset.verificationLadder],
      collaboration: preset.collaboration,
    },
    intentOverlays: {
      bugfix: {
        addSkills: ['debugging'],
        requireRedToGreenProof: true,
        verificationLadder: ['static', 'typecheck', 'focused-unit'],
      },
      feature: {
        addSkills: ['api-design'],
        requireAdr: 'when-contract-changes',
        verificationLadder: ['static', 'typecheck', 'focused-unit', 'built-smoke'],
      },
      perf: {
        addSkills: ['performance'],
        requireIsolatedBenchmark: true,
        verificationLadder: ['static', 'typecheck', 'focused-unit', 'perf-ab'],
      },
      release: {
        addSkills: ['release', 'update-docs'],
        addGates: ['eval:golden', 'smoke:package', 'smoke:tarball'],
        verificationLadder: ['static', 'typecheck', 'full-suite', 'built-smoke', 'golden-e2e'],
      },
    },
    riskEscalation: {
      local: {
        collaboration: 'single-agent',
        requireIndependentVerifier: false,
      },
      'cross-module': {
        collaboration: 'swarm-lane-isolated',
        requireReadOnlyMapFirst: true,
      },
      'public-contract': {
        collaboration: 'swarm-lane-isolated',
        requireReadOnlyMapFirst: true,
        requireAdr: true,
        requireUpgradeGuide: true,
      },
      'persistence-or-security': {
        collaboration: 'swarm-lane-isolated',
        requireReadOnlyMapFirst: true,
        requireAdr: true,
        requireIndependentVerifier: true,
        requireHumanConfirm: true,
      },
    },
    patches: {
      disableGates: [],
      extraSkills: [],
      extraGates: [],
    },
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}

export function writeWorkflowProfile(
  projectDir = process.cwd(),
  projectProfile?: ProjectProfileId,
  scaleDir = '.scale',
): { path: string; projectProfile: ProjectProfileId } {
  const chosen = projectProfile ?? inferProjectProfile(projectDir)
  const root = isAbsolute(scaleDir) ? scaleDir : join(projectDir, scaleDir)
  mkdirSync(root, { recursive: true })
  const target = workflowProfilePath(projectDir, scaleDir)
  writeFileSync(target, workflowProfileTemplate(chosen), 'utf-8')
  return { path: target, projectProfile: chosen }
}

export function resolveWorkflowOrchestrationPlan(options: ResolveWorkflowPlanOptions = {}): ResolvedWorkflowPlan {
  const projectDir = options.projectDir ?? process.cwd()
  const scaleDir = options.scaleDir ?? '.scale'
  const loaded = loadWorkflowProfile(projectDir, scaleDir)
  const projectProfile = options.profileOverride ?? loaded.profile.projectProfile
  const profileSource: ResolvedWorkflowPlan['profileSource'] = options.profileOverride
    ? 'override'
    : loaded.exists
      ? 'file'
      : 'inferred'

  const intent: WorkflowIntent = options.intent ?? 'feature'
  const blastRadiusSource: ResolvedWorkflowPlan['blastRadiusSource'] = options.blastRadius
    ? 'explicit'
    : options.changedFiles && options.changedFiles.length > 0
      ? 'inferred-from-files'
      : 'default'
  const blastRadius: BlastRadius = options.blastRadius ??
    (options.changedFiles && options.changedFiles.length > 0
      ? inferBlastRadiusFromFiles(options.changedFiles)
      : 'local')
  const executionMode: ExecutionMode = options.executionMode ?? loaded.profile.executionMode

  const reasons: string[] = [
    `Project profile "${projectProfile}" (${profileSource}) sets baseline skills, gates, and verification ladder.`,
    `Intent overlay "${intent}" applied.`,
    `Blast radius "${blastRadius}" (${blastRadiusSource}) applied.`,
  ]

  const preset = BUILTIN_PROJECT_PROFILES[projectProfile]
  const base = loaded.profile.base ?? {}
  const intentOverlay: WorkflowIntentOverlayConfig = {
    ...DEFAULT_INTENT_OVERLAYS[intent],
    ...(loaded.profile.intentOverlays?.[intent] ?? {}),
  }
  const riskOverlay: WorkflowRiskEscalationConfig = {
    ...DEFAULT_RISK_ESCALATIONS[blastRadius],
    ...(loaded.profile.riskEscalation?.[blastRadius] ?? {}),
  }
  const patches = loaded.profile.patches ?? {}

  const skills = uniqueStrings([
    ...(base.skills ?? preset.skills),
    ...(intentOverlay.addSkills ?? []),
    ...(riskOverlay.addSkills ?? []),
    ...(patches.extraSkills ?? []),
  ])

  const disabledGates = new Set(patches.disableGates ?? [])
  const gates = uniqueStrings([
    ...(base.gates ?? preset.gates),
    ...(intentOverlay.addGates ?? []),
    ...(riskOverlay.addGates ?? []),
    ...(patches.extraGates ?? []),
  ]).filter(gate => !disabledGates.has(gate))
  if (disabledGates.size > 0) {
    reasons.push(`Repo patch disabled gate(s): ${[...disabledGates].join(', ')}.`)
  }

  const verificationLadder = uniqueSteps(
    intentOverlay.verificationLadder ?? base.verificationLadder ?? preset.verificationLadder,
  )

  const collaboration = pickStrongerCollaboration(
    base.collaboration ?? preset.collaboration,
    riskOverlay.collaboration,
  )

  const requiredArtifacts = uniqueStrings([
    ...(base.requiredArtifacts ?? preset.requiredArtifacts),
    ...(intentOverlay.requiredArtifacts ?? []),
    ...(riskOverlay.requiredArtifacts ?? []),
  ])

  const modeGuardrails = EXECUTION_MODE_GUARDRAILS[executionMode]
  if (executionMode !== 'interactive') {
    reasons.push(`Execution mode "${executionMode}" adds non-intrusive / idempotency guardrails.`)
  }

  const guardrails = uniqueStrings([
    ...(base.guardrails ?? preset.guardrails),
    ...(intentOverlay.guardrails ?? []),
    ...(riskOverlay.guardrails ?? []),
    ...modeGuardrails,
    ...(patches.extraGuardrails ?? []),
  ])

  const requireAdr = Boolean(riskOverlay.requireAdr) ||
    intentOverlay.requireAdr === true ||
    (intentOverlay.requireAdr === 'when-contract-changes' &&
      (blastRadius === 'public-contract' || blastRadius === 'persistence-or-security'))

  const policies = {
    requireReadOnlyMapFirst: Boolean(riskOverlay.requireReadOnlyMapFirst),
    requireRedToGreenProof: Boolean(intentOverlay.requireRedToGreenProof),
    requireAdr,
    requireUpgradeGuide: Boolean(riskOverlay.requireUpgradeGuide),
    requireIndependentVerifier: Boolean(riskOverlay.requireIndependentVerifier),
    requireHumanConfirm: Boolean(riskOverlay.requireHumanConfirm),
    requireIsolatedBenchmark: Boolean(intentOverlay.requireIsolatedBenchmark),
  }

  const mappedAdaptiveProfile = mapToAdaptiveProfile(intent, blastRadius, policies)
  reasons.push(`Mapped to adaptive workflow profile "${mappedAdaptiveProfile}" with collaboration "${collaboration}".`)

  return {
    projectDir,
    profilePath: loaded.path,
    profileSource,
    projectProfile,
    intent,
    blastRadius,
    blastRadiusSource,
    executionMode,
    mappedAdaptiveProfile,
    collaboration,
    skills,
    gates,
    verificationLadder,
    requiredArtifacts,
    guardrails,
    policies,
    reasons,
  }
}

function mapToAdaptiveProfile(
  intent: WorkflowIntent,
  blastRadius: BlastRadius,
  policies: ResolvedWorkflowPlan['policies'],
): WorkflowProfile {
  if (blastRadius === 'persistence-or-security' || intent === 'release' || policies.requireHumanConfirm) {
    return 'critical'
  }
  if (blastRadius === 'public-contract' || blastRadius === 'cross-module' || policies.requireIndependentVerifier) {
    return 'strict'
  }
  if (intent === 'audit') {
    return 'light'
  }
  return 'standard'
}

function pickStrongerCollaboration(
  base: CollaborationMode,
  escalated?: CollaborationMode,
): CollaborationMode {
  if (!escalated) return base
  const rank: Record<CollaborationMode, number> = {
    'single-agent': 0,
    orchestrator: 1,
    'swarm-lane-isolated': 2,
  }
  return rank[escalated] > rank[base] ? escalated : base
}

function validateWorkflowProfileFile(
  raw: unknown,
  path: string,
): LoadedWorkflowProfile['profile'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Workflow profile ${path} must be a JSON object.`)
  }
  const obj = raw as Record<string, unknown>
  if (typeof obj.projectProfile !== 'string' || !PROJECT_PROFILE_IDS.includes(obj.projectProfile as ProjectProfileId)) {
    throw new Error(
      `Invalid projectProfile "${String(obj.projectProfile)}" in ${path}. Expected one of: ${PROJECT_PROFILE_IDS.join(', ')}.`,
    )
  }
  const executionMode = obj.executionMode === undefined ? 'interactive' : obj.executionMode
  if (typeof executionMode !== 'string' || !EXECUTION_MODES.includes(executionMode as ExecutionMode)) {
    throw new Error(
      `Invalid executionMode "${String(executionMode)}" in ${path}. Expected one of: ${EXECUTION_MODES.join(', ')}.`,
    )
  }
  if (obj.base !== undefined) {
    if (!obj.base || typeof obj.base !== 'object' || Array.isArray(obj.base)) {
      throw new Error(`Invalid "base" section in ${path}; expected an object.`)
    }
    const base = obj.base as Record<string, unknown>
    if (base.collaboration !== undefined && !COLLABORATION_MODES.includes(base.collaboration as CollaborationMode)) {
      throw new Error(`Invalid base.collaboration "${String(base.collaboration)}" in ${path}.`)
    }
    if (base.verificationLadder !== undefined) {
      validateVerificationLadder(base.verificationLadder, `${path}#base.verificationLadder`)
    }
  }
  if (obj.intentOverlays !== undefined) {
    if (!obj.intentOverlays || typeof obj.intentOverlays !== 'object' || Array.isArray(obj.intentOverlays)) {
      throw new Error(`Invalid "intentOverlays" section in ${path}; expected an object.`)
    }
    for (const [key, value] of Object.entries(obj.intentOverlays as Record<string, unknown>)) {
      if (!WORKFLOW_INTENTS.includes(key as WorkflowIntent)) {
        throw new Error(`Unknown intent overlay "${key}" in ${path}. Expected one of: ${WORKFLOW_INTENTS.join(', ')}.`)
      }
      if (value && typeof value === 'object' && 'verificationLadder' in value && value.verificationLadder !== undefined) {
        validateVerificationLadder((value as Record<string, unknown>).verificationLadder, `${path}#intentOverlays.${key}`)
      }
    }
  }
  if (obj.riskEscalation !== undefined) {
    if (!obj.riskEscalation || typeof obj.riskEscalation !== 'object' || Array.isArray(obj.riskEscalation)) {
      throw new Error(`Invalid "riskEscalation" section in ${path}; expected an object.`)
    }
    for (const key of Object.keys(obj.riskEscalation as Record<string, unknown>)) {
      if (!BLAST_RADII.includes(key as BlastRadius)) {
        throw new Error(`Unknown riskEscalation key "${key}" in ${path}. Expected one of: ${BLAST_RADII.join(', ')}.`)
      }
    }
  }

  if (obj.patches !== undefined && (!obj.patches || typeof obj.patches !== 'object' || Array.isArray(obj.patches))) {
    throw new Error(`Invalid "patches" section in ${path}; expected an object.`)
  }

  return {
    version: typeof obj.version === 'number' ? obj.version : 1,
    projectProfile: obj.projectProfile as ProjectProfileId,
    executionMode: executionMode as ExecutionMode,
    ...(obj.base !== undefined ? { base: obj.base as WorkflowProfileBaseConfig } : {}),
    ...(obj.intentOverlays !== undefined
      ? { intentOverlays: obj.intentOverlays as Partial<Record<WorkflowIntent, WorkflowIntentOverlayConfig>> }
      : {}),
    ...(obj.riskEscalation !== undefined
      ? { riskEscalation: obj.riskEscalation as Partial<Record<BlastRadius, WorkflowRiskEscalationConfig>> }
      : {}),
    ...(obj.patches !== undefined ? { patches: obj.patches as WorkflowProfilePatches } : {}),
  }
}

function validateVerificationLadder(value: unknown, label: string): void {
  if (!Array.isArray(value)) {
    throw new Error(`Invalid verificationLadder at ${label}; expected an array.`)
  }
  for (const step of value) {
    if (typeof step !== 'string' || !VERIFICATION_STEPS.includes(step as VerificationStepId)) {
      throw new Error(
        `Unknown verification step "${String(step)}" at ${label}. Expected one of: ${VERIFICATION_STEPS.join(', ')}.`,
      )
    }
  }
}

function isPersistenceOrSecurityPath(file: string): boolean {
  if (/(?:^|[/_.-])(?:migrations?|schema|sqlite|database|security|shield|guardrails|secrets?|persistence|crypto|permissions?)/i.test(file)) {
    return true
  }
  return /(?:^|\/)(?:auth|db)(?:\/|\.|_|-|$)/i.test(file) || /(?:^|\/)(?:auth|db)[A-Z]/.test(file)
}

function uniqueStrings(items: string[]): string[] {
  return [...new Set(items.filter(item => typeof item === 'string' && item.trim().length > 0))]
}

function uniqueSteps(items: VerificationStepId[]): VerificationStepId[] {
  return [...new Set(items)]
}
