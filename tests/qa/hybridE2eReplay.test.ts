import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { safeRmSync } from '../helpers/fs.js'
import {
  HybridE2eReplayRunner,
  auditReplayCache,
  createCuaHybridExecutor,
  createPlaywrightHybridExecutor,
  detectTesterArmyE2eRuntime,
  pruneReplayCache,
  sanitizeRecordedActionsForCache,
  scaffoldHybridE2eSpec,
  type HybridE2eFlowSpec,
  type IHybridE2eExecutor,
  type PlaywrightPageLike,
  type RecordedActionStep,
} from '../../src/qa/HybridE2eReplay.js'
import { CUACapability } from '../../src/capabilities/ComputerCapability.js'
import type { IDesktopBridge } from '../../src/capabilities/WinNativeBridge.js'
import { EventBus } from '../../src/core/eventBus.js'
import { auditE2eAciDirectory } from '../../src/qa/E2eAciAudit.js'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    safeRmSync(tempDirs.pop()!)
  }
})

describe('HybridE2eReplayRunner (Record-and-Replay + Self-Healing + Deterministic Gates)', () => {
  it('records agent_act on first run, replays with 0 LLM calls on second run, and self-heals on UI drift', async () => {
    const proj = makeTemp('scale-hybrid-e2e-')
    const runner = new HybridE2eReplayRunner({ projectDir: proj })

    let uiVersion: 'v1' | 'v2' = 'v1'
    let planTier = 'Free'
    let plannerCalls = 0
    let lastPlanPrevError: string | undefined

    const flow: HybridE2eFlowSpec = {
      id: 'billing-upgrade-pro',
      name: 'Member upgrades workspace to Pro',
      platform: 'web',
      entryUrl: '/settings/billing',
      steps: [
        { type: 'deterministic', id: 'open', description: 'Open billing page', action: { kind: 'open', url: '/settings/billing' } },
        { type: 'agent_act', id: 'upgrade', goal: 'upgrade the workspace to the Pro plan' },
        { type: 'agent_assert', id: 'preview-check', expectation: 'the invoice preview shows a prorated amount' },
        {
          type: 'assert',
          id: 'status-pro',
          description: 'Deterministic billing status equals Pro',
          verify: () => ({ ok: planTier === 'Pro', detail: `tier=${planTier}` }),
        },
      ],
    }

    const executor: IHybridE2eExecutor = {
      getStateFingerprint: () => `${uiVersion}:/settings/billing`,
      async executeAction(step: RecordedActionStep) {
        if (step.kind === 'open') return { ok: true }
        if (step.kind === 'click' && step.locator?.testId === 'upgrade-v1') {
          if (uiVersion !== 'v1') return { ok: false, error: 'Locator upgrade-v1 not found after redesign' }
          planTier = 'Pro'
          return { ok: true }
        }
        if (step.kind === 'click' && step.locator?.testId === 'upgrade-v2') {
          planTier = 'Pro'
          return { ok: true }
        }
        return { ok: false, error: `Unknown step ${step.kind}` }
      },
      async planAgentAct(input) {
        plannerCalls += 1
        lastPlanPrevError = input.previousError
        return {
          actions: [{ kind: 'click', locator: { testId: uiVersion === 'v1' ? 'upgrade-v1' : 'upgrade-v2' } }],
          estimatedTokens: 1100,
        }
      },
      async evaluateAgentAssert() {
        return { ok: true, detail: 'Prorated amount $14.50 visible', estimatedTokens: 450 }
      },
    }

    // Run 1: cold start -> plans & records
    const r1 = await runner.run(flow, executor)
    expect(r1.ok).toBe(true)
    expect(r1.cacheCommitted).toBe(true)
    expect(r1.summary.recordedCount).toBe(1)
    expect(r1.summary.replayHits).toBe(0)
    expect(r1.summary.deterministicAssertionsPassed).toBe(1)
    expect(plannerCalls).toBe(1)

    // Run 2: unchanged UI -> replays with 0 planner calls for agent_act!
    planTier = 'Free'
    const r2 = await runner.run(flow, executor)
    expect(r2.ok).toBe(true)
    expect(r2.summary.replayHits).toBe(1)
    expect(r2.summary.savedPlannerCalls).toBe(1)
    expect(r2.summary.estimatedTokensSaved).toBeGreaterThan(0)
    expect(plannerCalls).toBe(1) // unchanged!

    // Run 3: UI redesigned to v2 -> replay fails -> self-heals & updates cache!
    uiVersion = 'v2'
    planTier = 'Free'
    const r3 = await runner.run(flow, executor)
    expect(r3.ok).toBe(true)
    expect(r3.cacheCommitted).toBe(true)
    expect(r3.summary.healedCount).toBe(1)
    expect(plannerCalls).toBe(2)
    expect(lastPlanPrevError).toContain('upgrade-v1')

    // Run 4: v2 now replays cleanly with 0 planner calls!
    planTier = 'Free'
    const r4 = await runner.run(flow, executor)
    expect(r4.ok).toBe(true)
    expect(r4.summary.replayHits).toBe(1)
    expect(plannerCalls).toBe(2)

    const audit = auditReplayCache(proj)
    expect(audit.flowFiles).toBe(1)
    expect(audit.totalCachedSteps).toBe(1)
    expect(audit.totalHits).toBe(2)
    expect(audit.totalHeals).toBe(1)

    const pruned = pruneReplayCache(proj)
    expect(pruned.removedFiles).toBe(1)
    expect(auditReplayCache(proj).flowFiles).toBe(0)
  })

  it('never commits replay cache when deterministic assertions fail and blocks blind replay on sensitive steps', async () => {
    const proj = makeTemp('scale-hybrid-guard-')
    const runner = new HybridE2eReplayRunner({ projectDir: proj })

    const failingAssertFlow: HybridE2eFlowSpec = {
      id: 'payment-guard',
      name: 'Payment checkout guard',
      platform: 'web',
      steps: [
        { type: 'agent_act', id: 'pay', goal: 'submit payment', sensitive: true },
        { type: 'assert', id: 'check-ledger', description: 'Ledger recorded payment', verify: () => false },
      ],
    }

    let planCalls = 0
    const exec: IHybridE2eExecutor = {
      getStateFingerprint: () => 'checkout',
      executeAction: async () => ({ ok: true }),
      planAgentAct: async () => {
        planCalls += 1
        return { actions: [{ kind: 'click', locator: { role: 'button', name: 'Pay' } }] }
      },
    }

    const failed = await runner.run(failingAssertFlow, exec)
    expect(failed.ok).toBe(false)
    expect(failed.cacheCommitted).toBe(false)
    expect(existsSync(runner.getCachePath('payment-guard'))).toBe(false)

    // Sensitive step: even if flow succeeds once, next run refuses blind replay unless allowReplayOnSensitive=true
    const sensitivePassFlow: HybridE2eFlowSpec = {
      ...failingAssertFlow,
      steps: [
        { type: 'agent_act', id: 'pay', goal: 'submit payment', sensitive: true },
        { type: 'assert', id: 'check-ledger', description: 'Ledger recorded payment', verify: () => true },
      ],
    }
    const pass1 = await runner.run(sensitivePassFlow, exec)
    expect(pass1.ok).toBe(true)
    expect(pass1.cacheCommitted).toBe(true)
    const callsAfter1 = planCalls

    const pass2 = await runner.run(sensitivePassFlow, exec)
    expect(pass2.ok).toBe(true)
    expect(pass2.summary.replayHits).toBe(0)
    expect(planCalls).toBe(callsAfter1 + 1)
    expect(pass2.warnings.some(w => w.includes('sensitive'))).toBe(true)
  })

  it('detects TesterArmy e2e runtime across OSes, scaffolds specs, and enforces hybrid-e2e-deterministic-assert audit', () => {
    const proj = makeTemp('scale-hybrid-runtime-')

    const winStatus = detectTesterArmyE2eRuntime({
      projectDir: proj,
      platform: 'win32',
      nodeVersion: 'v22.14.0',
      commandExists: cmd => cmd === 'adb',
    })
    expect(winStatus.hostOs).toBe('windows')
    expect(winStatus.nodeCompatible).toBe(true)
    expect(winStatus.nodeRecommended).toBe(false)
    expect(winStatus.warnings.some(w => w.includes('WSL'))).toBe(true)
    expect(winStatus.mobileEngines.androidAdbReady).toBe(true)
    expect(winStatus.mobileEngines.iosSimulatorReady).toBe(false)

    const macStatus = detectTesterArmyE2eRuntime({
      projectDir: proj,
      platform: 'darwin',
      nodeVersion: 'v24.9.0',
      commandExists: cmd => cmd === 'xcrun' || cmd === 'e2e',
    })
    expect(macStatus.nodeRecommended).toBe(true)
    expect(macStatus.e2eCliInstalled).toBe(true)
    expect(macStatus.mobileEngines.iosSimulatorReady).toBe(true)

    const webSpec = scaffoldHybridE2eSpec({ outputDir: join(proj, 'e2e'), engine: 'web', flowName: 'billing-pro' })
    expect(existsSync(webSpec.filePath)).toBe(true)
    expect(readFileSync(webSpec.filePath, 'utf-8')).toContain("from 'e2e'")
    expect(readFileSync(webSpec.filePath, 'utf-8')).toContain('agent.act(')
    expect(readFileSync(webSpec.filePath, 'utf-8')).toContain('expect(')

    // E2eAciAudit passes well-formed hybrid spec
    const goodAudit = auditE2eAciDirectory(join(proj, 'e2e'), { strict: true })
    expect(goodAudit.ok).toBe(true)

    // E2eAciAudit flags hybrid spec using agent.act()/agent.assert() WITHOUT deterministic expect()/assert()
    const badDir = join(proj, 'bad-e2e')
    const badSpec = scaffoldHybridE2eSpec({ outputDir: badDir, engine: 'mobile', flowName: 'no-det' })
    writeFileSync(
      badSpec.filePath,
      `import { test } from 'e2e'\ntest('ai only', async ({ agent }) => {\n  await agent.act('click upgrade')\n  await agent.assert('looks upgraded')\n})\n`,
      'utf-8',
    )
    const badAudit = auditE2eAciDirectory(badDir, { strict: true })
    expect(badAudit.ok).toBe(false)
    expect(badAudit.findings.some(f => f.checkId === 'hybrid-e2e-deterministic-assert')).toBe(true)
  })

  it('enforces strict stateFingerprint drift detection and redacts sensitive credential fills before persisting cache', async () => {
    const proj = makeTemp('scale-hybrid-strict-')
    const runner = new HybridE2eReplayRunner({ projectDir: proj })

    let liveFp = 'state:v1'
    let planCalls = 0
    let lastPrevError: string | undefined

    const strictFlow: HybridE2eFlowSpec = {
      id: 'strict-login-flow',
      name: 'Strict fingerprint + password redaction',
      platform: 'web',
      stateMatchMode: 'strict',
      steps: [
        { type: 'agent_act', id: 'nav-step', goal: 'open account settings' },
        { type: 'agent_act', id: 'pwd-step', goal: 'enter password and unlock' },
        { type: 'assert', id: 'ok', description: 'unlocked', verify: () => true },
      ],
    }

    const exec: IHybridE2eExecutor = {
      getStateFingerprint: () => liveFp,
      executeAction: async () => ({ ok: true }),
      async planAgentAct(input) {
        planCalls += 1
        lastPrevError = input.previousError
        if (input.goal.includes('password')) {
          return {
            actions: [
              { kind: 'fill', locator: { label: 'Password' }, value: 'TOP-SECRET-PASS-999' },
              { kind: 'click', locator: { role: 'button', name: 'Unlock' } },
            ],
          }
        }
        return { actions: [{ kind: 'click', locator: { role: 'link', name: 'Settings' } }] }
      },
    }

    const r1 = await runner.run(strictFlow, exec)
    expect(r1.ok).toBe(true)
    expect(r1.cacheCommitted).toBe(true)
    // Verify plaintext password is NEVER persisted in replay cache!
    const rawCache = readFileSync(r1.cachePath, 'utf-8')
    expect(rawCache).not.toContain('TOP-SECRET-PASS-999')
    expect(rawCache).toContain('"valueRedacted": true')

    // Run 2 with SAME fingerprint: nav-step replays (0 calls), pwd-step refuses blind replay due to redaction!
    const callsAfter1 = planCalls
    const r2 = await runner.run(strictFlow, exec)
    expect(r2.ok).toBe(true)
    expect(r2.summary.replayHits).toBe(1)
    expect(planCalls).toBe(callsAfter1 + 1)
    expect(r2.warnings.some(w => w.includes('redacted'))).toBe(true)

    // Run 3 with DRIFTED fingerprint under strict mode: nav-step MUST re-plan instead of blind replay!
    liveFp = 'state:v2-changed'
    const callsAfter2 = planCalls
    const r3 = await runner.run(strictFlow, exec)
    expect(r3.ok).toBe(true)
    expect(r3.summary.replayHits).toBe(0)
    expect(planCalls).toBe(callsAfter2 + 2)
    expect(r3.warnings.some(w => w.includes('strict mode'))).toBe(true)
    expect(lastPrevError ?? '').toBeDefined()

    const sanitized = sanitizeRecordedActionsForCache([
      { kind: 'fill', locator: { testId: 'api-token-input' }, value: 'sk-12345' },
      { kind: 'fill', locator: { testId: 'display-name' }, value: 'Alice' },
    ])
    expect(sanitized.redactedCount).toBe(1)
    expect(sanitized.sanitized[0]?.value).toBeUndefined()
    expect(sanitized.sanitized[0]?.valueRedacted).toBe(true)
    expect(sanitized.sanitized[1]?.value).toBe('Alice')
  })

  it('runs built-in Playwright and Cross-OS CUA hybrid executors with 0-token replay on second run', async () => {
    const proj = makeTemp('scale-hybrid-adapters-')
    const runner = new HybridE2eReplayRunner({ projectDir: proj })

    // 1. Playwright Adapter
    const pwEvents: string[] = []
    let currentUrl = 'http://localhost:3210/'
    const fakePage: PlaywrightPageLike = {
      url: () => currentUrl,
      async goto(url) {
        currentUrl = url
        pwEvents.push(`goto:${url}`)
      },
      async title() {
        return 'Billing'
      },
      getByTestId(id) {
        return {
          async click() { pwEvents.push(`click:testId:${id}`) },
          async fill(v) { pwEvents.push(`fill:testId:${id}:${v}`) },
          async press(k) { pwEvents.push(`press:testId:${id}:${k}`) },
        }
      },
      locator(sel) {
        return {
          async click() { pwEvents.push(`click:sel:${sel}`) },
          async fill(v) { pwEvents.push(`fill:sel:${sel}:${v}`) },
          async press(k) { pwEvents.push(`press:sel:${sel}:${k}`) },
        }
      },
    }

    let pwPlans = 0
    const pwExec = createPlaywrightHybridExecutor(fakePage, {
      baseUrl: 'http://localhost:3210',
      async planAgentAct() {
        pwPlans += 1
        return { actions: [{ kind: 'click', locator: { testId: 'upgrade-pro-btn' } }] }
      },
    })

    const pwFlow: HybridE2eFlowSpec = {
      id: 'pw-adapter-flow',
      name: 'Playwright Adapter Replay',
      platform: 'web',
      steps: [
        { type: 'deterministic', id: 'open', description: 'open', action: { kind: 'open', url: '/billing' } },
        { type: 'agent_act', id: 'upgrade', goal: 'click upgrade' },
        { type: 'assert', id: 'check', description: 'clicked', verify: () => pwEvents.includes('click:testId:upgrade-pro-btn') },
      ],
    }

    const pwR1 = await runner.run(pwFlow, pwExec)
    expect(pwR1.ok).toBe(true)
    expect(pwPlans).toBe(1)

    const pwR2 = await runner.run(pwFlow, pwExec)
    expect(pwR2.ok).toBe(true)
    expect(pwR2.summary.replayHits).toBe(1)
    expect(pwPlans).toBe(1)

    // 2. Cross-OS CUA Desktop Adapter
    const cuaActions: string[] = []
    const mockBridge: IDesktopBridge = {
      name: 'mock-cua-hybrid',
      async probe() {
        return {
          available: true,
          bridgeName: 'mock-cua-hybrid',
          mode: 'mock',
          platform: 'win32',
          screenBounds: { x: 0, y: 0, width: 1920, height: 1080 },
          capabilities: ['ui_elements', 'ui_action'],
        }
      },
      async inspectAccessibilityTree() {
        return {
          tableId: 'tbl-cua-1',
          window: { title: 'Settings', processName: 'Settings.exe', isBrowser: false, foreground: true },
          nodes: [{ id: 7, role: 'Button', name: 'Apply Changes', automationId: 'btn-apply', interactive: true, bounds: { x: 10, y: 10, width: 80, height: 30 } }],
          capturedAtMs: Date.now(),
          observeMs: 1,
          dryRun: false,
        }
      },
      async captureScreen() {
        return { data: 'f', mimeType: 'image/jpeg', width: 10, height: 10, capturedAtMs: Date.now(), observeMs: 1, dryRun: false }
      },
      async executeAction(a) {
        cuaActions.push(`${a.type}:${a.uiaAction ?? ''}:${a.elementId ?? ''}`)
        return { success: true, dryRun: false, dispatchMs: 1, appResponseMs: 1 }
      },
    }
    const cua = new CUACapability(new EventBus(), { enabled: true, provider: 'cua', safetyMode: 'strict' }, { bridge: mockBridge })
    await cua.initialize()

    let cuaPlans = 0
    const cuaExec = createCuaHybridExecutor(cua, {
      async planAgentAct() {
        cuaPlans += 1
        return { actions: [{ kind: 'uia_action', locator: { testId: 'btn-apply', role: 'Button', name: 'Apply Changes' } }] }
      },
    })
    const cuaFlow: HybridE2eFlowSpec = {
      id: 'cua-adapter-flow',
      name: 'Desktop CUA Replay',
      platform: 'desktop-win',
      steps: [
        { type: 'agent_act', id: 'apply', goal: 'apply desktop settings' },
        { type: 'assert', id: 'check', description: 'uia pressed', verify: () => cuaActions.includes('uia_action:press:7') },
      ],
    }
    const cuaR1 = await runner.run(cuaFlow, cuaExec)
    expect(cuaR1.ok).toBe(true)
    expect(cuaPlans).toBe(1)

    const cuaR2 = await runner.run(cuaFlow, cuaExec)
    expect(cuaR2.ok).toBe(true)
    expect(cuaR2.summary.replayHits).toBe(1)
    expect(cuaPlans).toBe(1)
  })
})
