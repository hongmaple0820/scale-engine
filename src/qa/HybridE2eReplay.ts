// SCALE Engine — Hybrid AI E2E Record-and-Replay Engine (TesterArmy `e2e` Philosophy + Deterministic Gates)
// Combines AI agent flexibility (`agent_act` for fragile/volatile UI steps) with deterministic code assertions
// (`assert` / `expect`), plus state-fingerprinted action caching & self-healing replay to cut token cost & flakiness.

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { externalCommandExists } from '../core/ExternalCommand.js'
import { isWslEnvironment, resolveHostOs, type HostOsKind } from '../capabilities/OsPlatformProfile.js'

export type HybridE2ePlatform =
  | 'web'
  | 'mobile-ios'
  | 'mobile-android'
  | 'desktop-win'
  | 'desktop-mac'
  | 'desktop-linux'

export interface SemanticActionLocator {
  role?: string
  name?: string
  testId?: string
  label?: string
  text?: string
  selector?: string
}

export interface RecordedActionStep {
  kind:
    | 'open'
    | 'click'
    | 'fill'
    | 'press'
    | 'hover'
    | 'select'
    | 'tap'
    | 'swipe'
    | 'uia_action'
    | 'act_batch'
  locator?: SemanticActionLocator
  url?: string
  value?: string
  /** True when a sensitive input value (password/token/OTP) was stripped prior to cache persistence. */
  valueRedacted?: boolean
  key?: string
  note?: string
}

export type HybridReplayStateMatchMode = 'optimistic' | 'strict'

export type HybridE2eStep =
  | {
      type: 'deterministic'
      id: string
      description: string
      action: RecordedActionStep
    }
  | {
      type: 'agent_act'
      id: string
      goal: string
      /** Mark payment / deletion / permission-mutation steps so blind replay is blocked unless explicitly allowed. */
      sensitive?: boolean
      allowReplayOnSensitive?: boolean
      forceReplan?: boolean
      /** Override flow-level state fingerprint matching mode for this step. */
      stateMatchMode?: HybridReplayStateMatchMode
    }
  | {
      type: 'agent_assert'
      id: string
      expectation: string
    }
  | {
      type: 'assert'
      id: string
      description: string
      verify: () => Promise<boolean | { ok: boolean; detail?: string }> | boolean | { ok: boolean; detail?: string }
    }

export interface HybridE2eFlowSpec {
  id: string
  name: string
  platform: HybridE2ePlatform
  entryUrl?: string
  /**
   * - `optimistic` (default): attempt cached actions first, self-heal on failure.
   * - `strict`: require `cached.stateFingerprint === liveFingerprint` before replaying; otherwise re-plan with drift context.
   */
  stateMatchMode?: HybridReplayStateMatchMode
  steps: HybridE2eStep[]
}

export interface ReplayCacheRecord {
  schemaVersion: 1
  flowId: string
  stepId: string
  goal: string
  goalHash: string
  platform: HybridE2ePlatform
  stateFingerprint: string
  actions: RecordedActionStep[]
  hitCount: number
  healCount: number
  lastVerifiedAt: string
  updatedAt: string
}

interface FlowReplayCacheFile {
  schemaVersion: 1
  flowId: string
  updatedAt: string
  records: Record<string, ReplayCacheRecord>
}

export interface IHybridE2eExecutor {
  getStateFingerprint(): Promise<string> | string
  executeAction(step: RecordedActionStep): Promise<{ ok: boolean; error?: string; detail?: string }>
  planAgentAct(input: {
    goal: string
    platform: HybridE2ePlatform
    stateFingerprint: string
    previousError?: string
    previousActions?: RecordedActionStep[]
  }): Promise<{ actions: RecordedActionStep[]; estimatedTokens?: number }>
  evaluateAgentAssert?(input: {
    expectation: string
    platform: HybridE2ePlatform
    stateFingerprint: string
  }): Promise<{ ok: boolean; detail?: string; estimatedTokens?: number }>
}

export type HybridStepExecutionMode =
  | 'deterministic'
  | 'replayed'
  | 'recorded'
  | 'healed'
  | 'agent_assert'
  | 'deterministic_assert'

export interface HybridStepRunResult {
  stepId: string
  stepType: HybridE2eStep['type']
  mode: HybridStepExecutionMode
  ok: boolean
  durationMs: number
  plannerCalls: number
  estimatedTokensUsed: number
  estimatedTokensSaved: number
  actionsExecuted: number
  detail?: string
  error?: string
}

export interface HybridE2eRunReport {
  ok: boolean
  flowId: string
  flowName: string
  platform: HybridE2ePlatform
  cachePath: string
  cacheCommitted: boolean
  durationMs: number
  steps: HybridStepRunResult[]
  summary: {
    totalSteps: number
    passedSteps: number
    failedSteps: number
    replayHits: number
    recordedCount: number
    healedCount: number
    plannerCalls: number
    savedPlannerCalls: number
    estimatedTokensUsed: number
    estimatedTokensSaved: number
    deterministicAssertionsTotal: number
    deterministicAssertionsPassed: number
    missingDeterministicAssert: boolean
  }
  warnings: string[]
}

export interface ReplayCacheAuditSummary {
  cacheDir: string
  flowFiles: number
  totalCachedSteps: number
  totalHits: number
  totalHeals: number
  staleCount: number
  flows: Array<{
    flowId: string
    cachedSteps: number
    hits: number
    heals: number
    updatedAt: string
  }>
}

export interface TesterArmyE2eRuntimeStatus {
  ok: boolean
  hostOs: HostOsKind
  isWsl: boolean
  nodeVersion: string
  nodeCompatible: boolean
  nodeRecommended: boolean
  e2eCliInstalled: boolean
  e2eDependencyDeclared: boolean
  playwrightAvailable: boolean
  mobileEngines: {
    iosSimulatorReady: boolean
    androidAdbReady: boolean
  }
  replayCache: ReplayCacheAuditSummary
  warnings: string[]
  recommendations: string[]
}

const DEFAULT_TOKENS_PER_AGENT_ACT = 1200
const DEFAULT_TOKENS_PER_AGENT_ASSERT = 600
const STALE_CACHE_DAYS = 30

const SENSITIVE_FIELD_RE =
  /\b(password|passwd|passcode|secret|token|api[-_]?key|credential|cvv|otp|2fa|pin[-_]?code|private[-_]?key)\b|密码|口令|验证码|密钥|私钥/i

export function isSensitiveFillStep(step: RecordedActionStep): boolean {
  if (step.kind !== 'fill') return false
  const descriptor = [
    step.locator?.role,
    step.locator?.name,
    step.locator?.label,
    step.locator?.testId,
    step.locator?.text,
    step.locator?.selector,
    step.note,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
  return SENSITIVE_FIELD_RE.test(descriptor)
}

/**
 * Strips plaintext credential values from recorded actions before persisting to `.scale/qa/replay-cache/`
 * (aligned with Freefall Saved Routines: never persist raw password/secret field values on disk).
 */
export function sanitizeRecordedActionsForCache(
  actions: readonly RecordedActionStep[],
  forceRedactAllFills = false,
): { sanitized: RecordedActionStep[]; redactedCount: number } {
  let redactedCount = 0
  const sanitized = actions.map(step => {
    if (step.kind === 'fill' && step.value !== undefined && (forceRedactAllFills || isSensitiveFillStep(step))) {
      redactedCount += 1
      const { value: _omitted, ...rest } = step
      return { ...rest, valueRedacted: true }
    }
    return { ...step }
  })
  return { sanitized, redactedCount }
}

function sha256Short(text: string): string {
  return createHash('sha256').update(text, 'utf-8').digest('hex').slice(0, 16)
}

function sanitizeFlowFilename(flowId: string): string {
  const clean = flowId.trim().replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80)
  return clean || `flow_${sha256Short(flowId)}`
}

export function resolveReplayCacheDir(projectDir: string, scaleDir = '.scale'): string {
  return join(resolve(projectDir), scaleDir, 'qa', 'replay-cache')
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmp, filePath)
}

function readCacheFile(filePath: string, flowId: string): FlowReplayCacheFile {
  if (!existsSync(filePath)) {
    return { schemaVersion: 1, flowId, updatedAt: '', records: {} }
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<FlowReplayCacheFile>
    return {
      schemaVersion: 1,
      flowId: parsed.flowId || flowId,
      updatedAt: parsed.updatedAt || '',
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
    }
  } catch {
    return { schemaVersion: 1, flowId, updatedAt: '', records: {} }
  }
}

/**
 * Runs a hybrid AI + deterministic E2E flow with record-and-replay caching and automatic self-healing on UI drift.
 * Invariant: Replay cache is ONLY updated after all steps AND deterministic assertions pass.
 */
export class HybridE2eReplayRunner {
  private readonly cacheDir: string

  constructor(options: { projectDir: string; scaleDir?: string }) {
    this.cacheDir = resolveReplayCacheDir(options.projectDir, options.scaleDir)
  }

  getCachePath(flowId: string): string {
    return join(this.cacheDir, `${sanitizeFlowFilename(flowId)}.json`)
  }

  private async executeRecordedSequence(
    executor: IHybridE2eExecutor,
    actions: RecordedActionStep[],
  ): Promise<{ ok: boolean; executed: number; error?: string }> {
    let executed = 0
    for (const action of actions) {
      const res = await executor.executeAction(action)
      executed += 1
      if (!res.ok) {
        return { ok: false, executed, error: res.error || `Action ${action.kind} failed` }
      }
    }
    return { ok: true, executed }
  }

  async run(flow: HybridE2eFlowSpec, executor: IHybridE2eExecutor): Promise<HybridE2eRunReport> {
    const startedAt = Date.now()
    const cachePath = this.getCachePath(flow.id)
    const cacheFile = readCacheFile(cachePath, flow.id)
    const pendingRecords: Record<string, ReplayCacheRecord> = { ...cacheFile.records }
    let cacheDirty = false

    const stepResults: HybridStepRunResult[] = []
    const warnings: string[] = []
    let replayHits = 0
    let recordedCount = 0
    let healedCount = 0
    let plannerCalls = 0
    let savedPlannerCalls = 0
    let estimatedTokensUsed = 0
    let estimatedTokensSaved = 0
    let deterministicAssertionsTotal = 0
    let deterministicAssertionsPassed = 0
    let hasAgentSteps = false
    let flowOk = true

    for (const step of flow.steps) {
      const stepStart = Date.now()

      if (step.type === 'deterministic') {
        const res = await executor.executeAction(step.action)
        stepResults.push({
          stepId: step.id,
          stepType: step.type,
          mode: 'deterministic',
          ok: res.ok,
          durationMs: Date.now() - stepStart,
          plannerCalls: 0,
          estimatedTokensUsed: 0,
          estimatedTokensSaved: 0,
          actionsExecuted: 1,
          ...(res.detail ? { detail: res.detail } : {}),
          ...(res.error ? { error: res.error } : {}),
        })
        if (!res.ok) {
          flowOk = false
          break
        }
        continue
      }

      if (step.type === 'assert') {
        deterministicAssertionsTotal += 1
        try {
          const raw = await step.verify()
          const ok = typeof raw === 'boolean' ? raw : raw.ok
          const detail = typeof raw === 'boolean' ? step.description : (raw.detail ?? step.description)
          if (ok) deterministicAssertionsPassed += 1
          stepResults.push({
            stepId: step.id,
            stepType: step.type,
            mode: 'deterministic_assert',
            ok,
            durationMs: Date.now() - stepStart,
            plannerCalls: 0,
            estimatedTokensUsed: 0,
            estimatedTokensSaved: 0,
            actionsExecuted: 0,
            detail,
            ...(ok ? {} : { error: `Deterministic assertion failed: ${detail}` }),
          })
          if (!ok) {
            flowOk = false
            break
          }
        } catch (err) {
          flowOk = false
          stepResults.push({
            stepId: step.id,
            stepType: step.type,
            mode: 'deterministic_assert',
            ok: false,
            durationMs: Date.now() - stepStart,
            plannerCalls: 0,
            estimatedTokensUsed: 0,
            estimatedTokensSaved: 0,
            actionsExecuted: 0,
            error: err instanceof Error ? err.message : String(err),
          })
          break
        }
        continue
      }

      if (step.type === 'agent_assert') {
        hasAgentSteps = true
        const fp = String(await executor.getStateFingerprint())
        if (!executor.evaluateAgentAssert) {
          flowOk = false
          stepResults.push({
            stepId: step.id,
            stepType: step.type,
            mode: 'agent_assert',
            ok: false,
            durationMs: Date.now() - stepStart,
            plannerCalls: 0,
            estimatedTokensUsed: 0,
            estimatedTokensSaved: 0,
            actionsExecuted: 0,
            error: 'Executor does not implement evaluateAgentAssert',
          })
          break
        }
        const evalRes = await executor.evaluateAgentAssert({
          expectation: step.expectation,
          platform: flow.platform,
          stateFingerprint: fp,
        })
        const tok = evalRes.estimatedTokens ?? DEFAULT_TOKENS_PER_AGENT_ASSERT
        plannerCalls += 1
        estimatedTokensUsed += tok
        stepResults.push({
          stepId: step.id,
          stepType: step.type,
          mode: 'agent_assert',
          ok: evalRes.ok,
          durationMs: Date.now() - stepStart,
          plannerCalls: 1,
          estimatedTokensUsed: tok,
          estimatedTokensSaved: 0,
          actionsExecuted: 0,
          ...(evalRes.detail ? { detail: evalRes.detail } : {}),
          ...(evalRes.ok ? {} : { error: evalRes.detail || `Agent assertion failed: ${step.expectation}` }),
        })
        if (!evalRes.ok) {
          flowOk = false
          break
        }
        continue
      }

      // step.type === 'agent_act'
      hasAgentSteps = true
      const fp = String(await executor.getStateFingerprint())
      const goalHash = sha256Short(`${flow.platform}::${step.goal.trim()}`)
      const cached = cacheFile.records[step.id]
      const matchMode = step.stateMatchMode ?? flow.stateMatchMode ?? 'optimistic'
      const hasRedactedAction = Boolean(cached?.actions.some(a => a.valueRedacted === true))
      const strictFingerprintDrifted = Boolean(
        matchMode === 'strict' &&
        cached &&
        cached.goalHash === goalHash &&
        cached.platform === flow.platform &&
        cached.stateFingerprint !== fp,
      )
      const canTryReplay = Boolean(
        cached &&
        cached.goalHash === goalHash &&
        cached.platform === flow.platform &&
        cached.actions.length > 0 &&
        !hasRedactedAction &&
        !strictFingerprintDrifted &&
        !step.forceReplan &&
        (!step.sensitive || step.allowReplayOnSensitive === true),
      )

      if (step.sensitive && !step.allowReplayOnSensitive && cached) {
        warnings.push(`Step "${step.id}" is marked sensitive; skipped blind replay and re-planned with live state verification.`)
      }
      if (hasRedactedAction && cached) {
        warnings.push(`Step "${step.id}" contains redacted credential fill(s); skipped blind replay to require live secret injection/planning.`)
      }
      if (strictFingerprintDrifted && cached) {
        warnings.push(`Step "${step.id}" state fingerprint drifted under strict mode (${cached.stateFingerprint} -> ${fp}); re-planning.`)
      }

      let previousError: string | undefined = strictFingerprintDrifted && cached
        ? `Strict state fingerprint mismatch: cached "${cached.stateFingerprint}" vs live "${fp}"`
        : undefined
      let previousActions: RecordedActionStep[] | undefined = strictFingerprintDrifted && cached
        ? cached.actions
        : undefined

      if (canTryReplay && cached) {
        const replayRes = await this.executeRecordedSequence(executor, cached.actions)
        if (replayRes.ok) {
          replayHits += 1
          savedPlannerCalls += 1
          estimatedTokensSaved += DEFAULT_TOKENS_PER_AGENT_ACT
          const nowIso = new Date().toISOString()
          pendingRecords[step.id] = {
            ...cached,
            stateFingerprint: fp,
            hitCount: cached.hitCount + 1,
            lastVerifiedAt: nowIso,
            updatedAt: nowIso,
          }
          cacheDirty = true
          stepResults.push({
            stepId: step.id,
            stepType: step.type,
            mode: 'replayed',
            ok: true,
            durationMs: Date.now() - stepStart,
            plannerCalls: 0,
            estimatedTokensUsed: 0,
            estimatedTokensSaved: DEFAULT_TOKENS_PER_AGENT_ACT,
            actionsExecuted: replayRes.executed,
            detail: `Replayed ${replayRes.executed} cached action(s) with 0 LLM calls`,
          })
          continue
        }
        // UI drifted — fall through to self-healing re-plan!
        previousError = replayRes.error
        previousActions = cached.actions
      }

      const planRes = await executor.planAgentAct({
        goal: step.goal,
        platform: flow.platform,
        stateFingerprint: fp,
        ...(previousError ? { previousError } : {}),
        ...(previousActions ? { previousActions } : {}),
      })
      const tok = planRes.estimatedTokens ?? DEFAULT_TOKENS_PER_AGENT_ACT
      plannerCalls += 1
      estimatedTokensUsed += tok

      if (!Array.isArray(planRes.actions) || planRes.actions.length === 0) {
        flowOk = false
        stepResults.push({
          stepId: step.id,
          stepType: step.type,
          mode: previousError ? 'healed' : 'recorded',
          ok: false,
          durationMs: Date.now() - stepStart,
          plannerCalls: 1,
          estimatedTokensUsed: tok,
          estimatedTokensSaved: 0,
          actionsExecuted: 0,
          error: `Agent planner returned 0 actions for goal "${step.goal}"`,
        })
        break
      }

      const execRes = await this.executeRecordedSequence(executor, planRes.actions)
      const isHeal = Boolean(previousError)
      if (execRes.ok) {
        if (isHeal) healedCount += 1
        else recordedCount += 1
        const nowIso = new Date().toISOString()
        const { sanitized, redactedCount } = sanitizeRecordedActionsForCache(planRes.actions, Boolean(step.sensitive))
        if (redactedCount > 0) {
          warnings.push(`Step "${step.id}" redacted ${redactedCount} sensitive fill value(s) before caching.`)
        }
        pendingRecords[step.id] = {
          schemaVersion: 1,
          flowId: flow.id,
          stepId: step.id,
          goal: step.goal,
          goalHash,
          platform: flow.platform,
          stateFingerprint: fp,
          actions: sanitized,
          hitCount: cached?.hitCount ?? 0,
          healCount: (cached?.healCount ?? 0) + (isHeal ? 1 : 0),
          lastVerifiedAt: nowIso,
          updatedAt: nowIso,
        }
        cacheDirty = true
      } else {
        flowOk = false
      }

      stepResults.push({
        stepId: step.id,
        stepType: step.type,
        mode: isHeal ? 'healed' : 'recorded',
        ok: execRes.ok,
        durationMs: Date.now() - stepStart,
        plannerCalls: 1,
        estimatedTokensUsed: tok,
        estimatedTokensSaved: 0,
        actionsExecuted: execRes.executed,
        detail: isHeal
          ? `Self-healed after replay failure (${previousError}) with ${execRes.executed} action(s)`
          : `Recorded ${execRes.executed} new action(s)`,
        ...(execRes.error ? { error: execRes.error } : {}),
      })
      if (!execRes.ok) break
    }

    const missingDeterministicAssert = hasAgentSteps && deterministicAssertionsTotal === 0
    if (missingDeterministicAssert) {
      warnings.push(
        'Flow contains AI agent_act/agent_assert steps without any deterministic code assertion (assert). Add explicit expect/assert checks for business truth.',
      )
    }

    // Critical invariant: ONLY commit updated replay traces when the entire flow & all assertions succeeded!
    let cacheCommitted = false
    if (flowOk && cacheDirty) {
      writeJsonAtomic(cachePath, {
        schemaVersion: 1,
        flowId: flow.id,
        updatedAt: new Date().toISOString(),
        records: pendingRecords,
      } satisfies FlowReplayCacheFile)
      cacheCommitted = true
    }

    const passedSteps = stepResults.filter(s => s.ok).length
    return {
      ok: flowOk,
      flowId: flow.id,
      flowName: flow.name,
      platform: flow.platform,
      cachePath,
      cacheCommitted,
      durationMs: Date.now() - startedAt,
      steps: stepResults,
      summary: {
        totalSteps: flow.steps.length,
        passedSteps,
        failedSteps: stepResults.filter(s => !s.ok).length,
        replayHits,
        recordedCount,
        healedCount,
        plannerCalls,
        savedPlannerCalls,
        estimatedTokensUsed,
        estimatedTokensSaved,
        deterministicAssertionsTotal,
        deterministicAssertionsPassed,
        missingDeterministicAssert,
      },
      warnings,
    }
  }
}

/**
 * Audits `.scale/qa/replay-cache/` to inspect cached flows, hit/heal counters, and stale traces.
 */
export function auditReplayCache(
  projectDir: string,
  options: { scaleDir?: string; staleDays?: number; nowMs?: number } = {},
): ReplayCacheAuditSummary {
  const cacheDir = resolveReplayCacheDir(projectDir, options.scaleDir)
  const staleMs = (options.staleDays ?? STALE_CACHE_DAYS) * 86_400_000
  const nowMs = options.nowMs ?? Date.now()

  if (!existsSync(cacheDir)) {
    return { cacheDir, flowFiles: 0, totalCachedSteps: 0, totalHits: 0, totalHeals: 0, staleCount: 0, flows: [] }
  }

  let totalCachedSteps = 0
  let totalHits = 0
  let totalHeals = 0
  let staleCount = 0
  const flows: ReplayCacheAuditSummary['flows'] = []

  for (const name of readdirSync(cacheDir).filter(f => f.endsWith('.json')).sort()) {
    const file = readCacheFile(join(cacheDir, name), name.replace(/\.json$/, ''))
    const recs = Object.values(file.records)
    const hits = recs.reduce((s, r) => s + (r.hitCount || 0), 0)
    const heals = recs.reduce((s, r) => s + (r.healCount || 0), 0)
    for (const r of recs) {
      const ts = Date.parse(r.lastVerifiedAt || r.updatedAt)
      if (!Number.isFinite(ts) || nowMs - ts > staleMs) staleCount += 1
    }
    totalCachedSteps += recs.length
    totalHits += hits
    totalHeals += heals
    flows.push({ flowId: file.flowId, cachedSteps: recs.length, hits, heals, updatedAt: file.updatedAt })
  }

  return {
    cacheDir,
    flowFiles: flows.length,
    totalCachedSteps,
    totalHits,
    totalHeals,
    staleCount,
    flows,
  }
}

/** Clears all cached hybrid replay traces under `.scale/qa/replay-cache/`. */
export function pruneReplayCache(projectDir: string, scaleDir = '.scale'): { removedFiles: number; cacheDir: string } {
  const cacheDir = resolveReplayCacheDir(projectDir, scaleDir)
  if (!existsSync(cacheDir)) return { removedFiles: 0, cacheDir }
  const files = readdirSync(cacheDir).filter(f => f.endsWith('.json'))
  for (const f of files) {
    rmSync(join(cacheDir, f), { force: true })
  }
  return { removedFiles: files.length, cacheDir }
}

function parseNodeMajorMinor(version: string): { major: number; minor: number } {
  const clean = version.replace(/^v/i, '')
  const [maj, min] = clean.split('.').map(n => Number.parseInt(n, 10) || 0)
  return { major: maj ?? 0, minor: min ?? 0 }
}

/**
 * Probes local readiness for TesterArmy's `e2e` framework + SCALE's built-in HybridE2eReplayRunner
 * across Windows (with WSL advisory), macOS (Web + iOS/Android), and Linux.
 */
export function detectTesterArmyE2eRuntime(options: {
  projectDir?: string
  scaleDir?: string
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  nodeVersion?: string
  commandExists?: (cmd: string) => boolean
} = {}): TesterArmyE2eRuntimeStatus {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  const platform = options.platform ?? process.platform
  const env = options.env ?? process.env
  const nodeVersion = options.nodeVersion ?? process.version
  const cmdExists = options.commandExists ?? externalCommandExists
  const hostOs = resolveHostOs(platform)
  const wsl = isWslEnvironment(platform, env)

  const { major, minor } = parseNodeMajorMinor(nodeVersion)
  const nodeCompatible = major > 22 || (major === 22 && minor >= 0)
  const nodeRecommended = major > 24 || (major === 24 && minor >= 8)

  let e2eDependencyDeclared = false
  const pkgPath = join(projectDir, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      e2eDependencyDeclared = Boolean(pkg.dependencies?.e2e || pkg.devDependencies?.e2e)
    } catch {
      // ignore invalid package.json
    }
  }

  const e2eCliInstalled = cmdExists('e2e') || existsSync(join(projectDir, 'node_modules', '.bin', platform === 'win32' ? 'e2e.cmd' : 'e2e'))
  const playwrightAvailable = cmdExists('playwright') || existsSync(join(projectDir, 'node_modules', 'playwright')) || existsSync(join(projectDir, 'node_modules', '@playwright', 'test'))
  const iosSimulatorReady = hostOs === 'macos' && cmdExists('xcrun')
  const androidAdbReady = cmdExists('adb')

  const warnings: string[] = []
  const recommendations: string[] = []

  if (!nodeCompatible) {
    warnings.push(`当前 Node.js ${nodeVersion} 低于 e2e 框架最低兼容版本（需 >= 22.x，官方推荐 >= 24.8）`)
    recommendations.push('升级 Node.js 至 24.8+，或直接使用 SCALE 内置 HybridE2eReplayRunner 配合 Playwright')
  } else if (!nodeRecommended) {
    warnings.push(`当前 Node.js ${nodeVersion} 处于 22.x 兼容区间；TesterArmy e2e 官方推荐 Node.js >= 24.8`)
  }

  if (hostOs === 'windows') {
    warnings.push('TesterArmy `e2e` 官方 CLI 在 Windows 上要求通过 WSL 运行；原生 Windows 可直接使用 SCALE 内置 HybridE2eReplayRunner + Playwright / WinNative 侧车')
    recommendations.push('原生 Windows：使用 `scale qa hybrid --scaffold tests/e2e --engine scale-replay`；如需运行上游 `npx e2e run`，请在 WSL2 Ubuntu 中执行')
  }

  if (!e2eCliInstalled && !e2eDependencyDeclared) {
    recommendations.push('渐进接入上游 e2e 框架：仅挑 1–2 条定位器最脆弱的核心流程试用 `npx e2e init`（注意 0.x 阶段暂勿全量替换核心回归套件）')
  }

  const replayCache = auditReplayCache(projectDir, { scaleDir: options.scaleDir })

  return {
    ok: true,
    hostOs,
    isWsl: wsl,
    nodeVersion,
    nodeCompatible,
    nodeRecommended,
    e2eCliInstalled,
    e2eDependencyDeclared,
    playwrightAvailable,
    mobileEngines: {
      iosSimulatorReady,
      androidAdbReady,
    },
    replayCache,
    warnings,
    recommendations,
  }
}

/**
 * Scaffolds a hybrid AI + deterministic E2E spec file (supports TesterArmy `e2e` Web/Mobile syntax
 * or zero-dependency SCALE `HybridE2eReplayRunner` syntax).
 */
export function scaffoldHybridE2eSpec(options: {
  outputDir: string
  engine: 'web' | 'mobile' | 'scale-replay'
  flowName?: string
  entryUrl?: string
}): { filePath: string; engine: string; content: string } {
  const dir = resolve(options.outputDir)
  mkdirSync(dir, { recursive: true })
  const flowName = options.flowName?.trim() || 'workspace-upgrade'
  const safeName = sanitizeFlowFilename(flowName)
  const entryUrl = options.entryUrl?.trim() || '/settings/billing'

  let fileName: string
  let content: string

  if (options.engine === 'web') {
    fileName = `${safeName}.e2e.ts`
    content = [
      `// Hybrid AI E2E Spec (TesterArmy \`e2e\` Web Engine — Playwright + Record-and-Replay)`,
      `// Run: npx e2e run (macOS / Linux / Windows WSL2, Node >= 24.8 recommended)`,
      `import { test, expect } from 'e2e'`,
      ``,
      `test('${flowName}: hybrid agent.act() + deterministic expect()', async ({ app, agent, screen }) => {`,
      `  // 1. Deterministic navigation`,
      `  await app.open('${entryUrl}')`,
      ``,
      `  // 2. Fragile / volatile UI interaction delegated to AI (recorded & replayed with 0 LLM cost when UI unchanged)`,
      `  await agent.act('complete the primary user goal for ${flowName}')`,
      ``,
      `  // 3. Semantic AI check + MANDATORY deterministic assertion guarding business truth`,
      `  await agent.assert('the updated state and billing/status preview are visible')`,
      `  await expect(screen.getByRole('status')).toBeVisible()`,
      `})`,
      ``,
    ].join('\n')
  } else if (options.engine === 'mobile') {
    fileName = `${safeName}.mobile.e2e.ts`
    content = [
      `// Hybrid AI E2E Spec (TesterArmy \`e2e\` Mobile Engine — iOS Xcode / Android SDK Simulator)`,
      `// Prereq: iOS Simulator (macOS Xcode) or Android Emulator (adb + AVD)`,
      `import { test, expect } from 'e2e'`,
      ``,
      `test('${flowName} (mobile): hybrid agent.act() + deterministic assert', async ({ app, agent, screen }) => {`,
      `  await app.open('${entryUrl}')`,
      `  await agent.act('navigate to ${flowName} screen and submit the form')`,
      `  await agent.assert('confirmation state is shown on screen')`,
      `  await expect(screen.getByRole('status')).toBeVisible()`,
      `})`,
      ``,
    ].join('\n')
  } else {
    fileName = `${safeName}.hybrid-replay.test.ts`
    content = [
      `// SCALE Native Hybrid AI E2E Record-and-Replay Spec (Cross-OS: Windows / macOS / Linux)`,
      `// Zero extra framework lock-in: caches verified agent_act traces in .scale/qa/replay-cache/`,
      `import { describe, expect, it } from 'vitest'`,
      `import { HybridE2eReplayRunner, type HybridE2eFlowSpec, type IHybridE2eExecutor } from '@hongmaple0820/scale-engine'`,
      ``,
      `describe('${flowName} (Hybrid Record-and-Replay)', () => {`,
      `  it('replays cached UI actions at 0 token cost and enforces deterministic assertions', async () => {`,
      `    const runner = new HybridE2eReplayRunner({ projectDir: process.cwd() })`,
      `    const flow: HybridE2eFlowSpec = {`,
      `      id: '${safeName}',`,
      `      name: '${flowName}',`,
      `      platform: 'web',`,
      `      entryUrl: '${entryUrl}',`,
      `      steps: [`,
      `        { type: 'deterministic', id: 'open', description: 'Open entry route', action: { kind: 'open', url: '${entryUrl}' } },`,
      `        { type: 'agent_act', id: 'act-main', goal: 'complete ${flowName} workflow' },`,
      `        { type: 'assert', id: 'assert-status', description: 'Deterministic business state check', verify: () => ({ ok: true, detail: 'Replace with real DB/API/DOM status assertion' }) },`,
      `      ],`,
      `    }`,
      `    // Inject Playwright / CDP / WinNative executor implementing IHybridE2eExecutor`,
      `    const executor: IHybridE2eExecutor = {`,
      `      getStateFingerprint: () => 'v1:${entryUrl}',`,
      `      executeAction: async () => ({ ok: true }),`,
      `      planAgentAct: async () => ({ actions: [{ kind: 'click', locator: { role: 'button', name: 'Continue' } }] }),`,
      `    }`,
      `    const report = await runner.run(flow, executor)`,
      `    expect(report.ok).toBe(true)`,
      `    expect(report.summary.deterministicAssertionsPassed).toBeGreaterThanOrEqual(1)`,
      `  })`,
      `})`,
      ``,
    ].join('\n')
  }

  const filePath = join(dir, fileName)
  writeFileSync(filePath, content, 'utf-8')
  return { filePath, engine: options.engine, content }
}

// ============================================================================
// Built-In Zero-Lock-In Adapters: Playwright Web & Cross-OS CUA Desktop
// ============================================================================

export interface PlaywrightLocatorLike {
  click(): Promise<void>
  fill(value: string): Promise<void>
  press(key: string): Promise<void>
  hover?(): Promise<void>
  selectOption?(value: string): Promise<unknown>
}

export interface PlaywrightPageLike {
  url(): string
  goto(url: string): Promise<unknown>
  title?(): Promise<string>
  getByTestId?(testId: string): PlaywrightLocatorLike
  getByRole?(role: string, options?: { name?: string }): PlaywrightLocatorLike
  getByLabel?(label: string): PlaywrightLocatorLike
  getByText?(text: string): PlaywrightLocatorLike
  locator(selector: string): PlaywrightLocatorLike
  keyboard?: { press(key: string): Promise<void> }
}

export interface CreatePlaywrightHybridExecutorOptions {
  baseUrl?: string
  planAgentAct: IHybridE2eExecutor['planAgentAct']
  evaluateAgentAssert?: IHybridE2eExecutor['evaluateAgentAssert']
  customFingerprint?: (page: PlaywrightPageLike) => Promise<string> | string
}

function resolvePlaywrightLocator(page: PlaywrightPageLike, loc?: SemanticActionLocator): PlaywrightLocatorLike | null {
  if (!loc) return null
  if (loc.testId && page.getByTestId) return page.getByTestId(loc.testId)
  if (loc.role && page.getByRole) return page.getByRole(loc.role, loc.name ? { name: loc.name } : undefined)
  if (loc.label && page.getByLabel) return page.getByLabel(loc.label)
  if (loc.text && page.getByText) return page.getByText(loc.text)
  if (loc.selector) return page.locator(loc.selector)
  return null
}

/**
 * Wraps any Playwright-compatible `Page` into an `IHybridE2eExecutor` with semantic-locator priority
 * (`testId -> role+name -> label -> text -> selector`) and automatic URL/title state fingerprinting.
 */
export function createPlaywrightHybridExecutor(
  page: PlaywrightPageLike,
  options: CreatePlaywrightHybridExecutorOptions,
): IHybridE2eExecutor {
  return {
    async getStateFingerprint(): Promise<string> {
      if (options.customFingerprint) return String(await options.customFingerprint(page))
      const url = page.url()
      const title = page.title ? await page.title().catch(() => '') : ''
      return `${url}::${sha256Short(title)}`
    },
    async executeAction(step: RecordedActionStep): Promise<{ ok: boolean; error?: string; detail?: string }> {
      try {
        if (step.kind === 'open') {
          const rawUrl = step.url ?? '/'
          const target = /^https?:\/\//i.test(rawUrl)
            ? rawUrl
            : options.baseUrl
              ? `${options.baseUrl.replace(/\/+$/, '')}/${rawUrl.replace(/^\/+/, '')}`
              : rawUrl
          await page.goto(target)
          return { ok: true, detail: `Navigated to ${target}` }
        }
        if (step.kind === 'press' && !step.locator && page.keyboard && step.key) {
          await page.keyboard.press(step.key)
          return { ok: true, detail: `Pressed ${step.key}` }
        }
        const locator = resolvePlaywrightLocator(page, step.locator)
        if (!locator) {
          return { ok: false, error: `Missing semantic locator for Playwright action "${step.kind}"` }
        }
        if (step.kind === 'click' || step.kind === 'tap') {
          await locator.click()
          return { ok: true }
        }
        if (step.kind === 'fill') {
          if (step.value === undefined) return { ok: false, error: 'Missing fill value (possibly redacted)' }
          await locator.fill(step.value)
          return { ok: true }
        }
        if (step.kind === 'press') {
          await locator.press(step.key ?? 'Enter')
          return { ok: true }
        }
        if (step.kind === 'hover' && locator.hover) {
          await locator.hover()
          return { ok: true }
        }
        if (step.kind === 'select' && locator.selectOption && step.value !== undefined) {
          await locator.selectOption(step.value)
          return { ok: true }
        }
        return { ok: false, error: `Unsupported Playwright hybrid step kind "${step.kind}"` }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    planAgentAct: options.planAgentAct,
    ...(options.evaluateAgentAssert ? { evaluateAgentAssert: options.evaluateAgentAssert } : {}),
  }
}

export interface CuaHybridHostLike {
  perceiveHybrid(options?: { skipFrameCapture?: boolean }): Promise<{
    success: boolean
    error?: string
    data?: {
      tableId?: string
      window?: { processName?: string; title?: string }
      uiaNodes: Array<{ id: number | string; role: string; name: string; automationId?: string }>
    }
  }>
  execute(action: {
    type: 'uia_action' | 'type' | 'key' | 'click'
    tableId?: string
    elementId?: number
    elementPath?: string
    uiaAction?: 'press' | 'focus' | 'set_value'
    expectedRole?: string
    expectedName?: string
    text?: string
    shortcut?: string
    confirmed?: boolean
  }): Promise<{ success: boolean; error?: string }>
}

export interface CreateCuaHybridExecutorOptions {
  planAgentAct: IHybridE2eExecutor['planAgentAct']
  evaluateAgentAssert?: IHybridE2eExecutor['evaluateAgentAssert']
  confirmed?: boolean
}

/**
 * Wraps SCALE `CUACapability` into an `IHybridE2eExecutor`, bringing record-and-replay + self-healing
 * to cross-OS desktop automation (Windows UIA / macOS AX / Linux AT-SPI2) while preserving safety guards.
 */
export function createCuaHybridExecutor(
  cua: CuaHybridHostLike,
  options: CreateCuaHybridExecutorOptions,
): IHybridE2eExecutor {
  let lastTableId: string | undefined
  let lastNodes: Array<{ id: number | string; role: string; name: string; automationId?: string }> = []

  const refreshPerception = async () => {
    const res = await cua.perceiveHybrid({ skipFrameCapture: true })
    if (res.success && res.data) {
      lastTableId = res.data.tableId
      lastNodes = res.data.uiaNodes
    }
    return res
  }

  return {
    async getStateFingerprint(): Promise<string> {
      const res = await refreshPerception()
      if (!res.success || !res.data) return 'cua:unavailable'
      const winKey = `${res.data.window?.processName ?? 'unknown'}|${res.data.window?.title ?? ''}`
      const nodeSig = res.data.uiaNodes
        .slice(0, 40)
        .map(n => `${n.role}:${n.name}:${n.automationId ?? ''}`)
        .join(';')
      return `${winKey}::${sha256Short(nodeSig)}`
    },
    async executeAction(step: RecordedActionStep): Promise<{ ok: boolean; error?: string; detail?: string }> {
      if (step.kind === 'press' && step.key && !step.locator) {
        const res = await cua.execute({ type: 'key', shortcut: step.key, confirmed: options.confirmed })
        return { ok: res.success, ...(res.error ? { error: res.error } : {}) }
      }
      if (lastNodes.length === 0) {
        await refreshPerception()
      }
      const loc = step.locator
      const matched = loc
        ? lastNodes.find(n => (
            (loc.testId && n.automationId === loc.testId) ||
            ((!loc.role || n.role.toLowerCase() === loc.role.toLowerCase()) &&
              Boolean(loc.name || loc.label || loc.text) &&
              n.name.toLowerCase().includes((loc.name ?? loc.label ?? loc.text ?? '').toLowerCase()))
          ))
        : undefined

      if ((step.kind === 'click' || step.kind === 'uia_action' || step.kind === 'fill') && !matched) {
        return { ok: false, error: `Desktop UIA/AX target not found for locator ${JSON.stringify(loc ?? {})}` }
      }

      if (matched && (step.kind === 'click' || step.kind === 'uia_action')) {
        const res = await cua.execute({
          type: 'uia_action',
          tableId: lastTableId,
          ...(typeof matched.id === 'number' ? { elementId: matched.id } : { elementPath: String(matched.id) }),
          uiaAction: 'press',
          expectedRole: matched.role,
          expectedName: matched.name,
          confirmed: options.confirmed,
        })
        return { ok: res.success, ...(res.error ? { error: res.error } : {}) }
      }
      if (matched && step.kind === 'fill') {
        if (step.value === undefined) return { ok: false, error: 'Missing fill value (possibly redacted)' }
        const res = await cua.execute({
          type: 'uia_action',
          tableId: lastTableId,
          ...(typeof matched.id === 'number' ? { elementId: matched.id } : { elementPath: String(matched.id) }),
          uiaAction: 'set_value',
          text: step.value,
          expectedRole: matched.role,
          expectedName: matched.name,
          confirmed: options.confirmed,
        })
        return { ok: res.success, ...(res.error ? { error: res.error } : {}) }
      }
      return { ok: false, error: `Unsupported CUA hybrid step kind "${step.kind}"` }
    },
    planAgentAct: options.planAgentAct,
    ...(options.evaluateAgentAssert ? { evaluateAgentAssert: options.evaluateAgentAssert } : {}),
  }
}
