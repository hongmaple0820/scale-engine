import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { EventBus } from '../../src/core/eventBus.js'
import { PrematureDoneDetector } from '../../src/guardrails/detectors.js'
import { RuntimeEvidenceLedger } from '../../src/runtime/RuntimeEvidenceLedger.js'
import { GUARDRAILS_DETECTOR_VERSIONS, GUARDRAILS_POLICY_VERSION } from '../../src/guardrails/versions.js'

const ROOT = resolve('./tmp/test-premature-verification-evidence')
const SESSION = 'verification-regression'

describe('PrematureDoneDetector verification evidence', () => {
  const originalProjectDir = process.env.SCALE_PROJECT_DIR
  const originalScaleDir = process.env.SCALE_DIR
  let bus: EventBus

  beforeEach(() => {
    if (existsSync(ROOT)) rmSync(ROOT, { recursive: true, force: true })
    mkdirSync(join(ROOT, '.scale'), { recursive: true })
    writeFileSync(join(ROOT, '.scale', 'verification.json'), JSON.stringify({
      version: 1,
      defaultProfile: 'default',
      profiles: {
        default: { commands: { smoke: 'powershell -File tools/validate-patterns.ps1' } },
      },
    }))
    process.env.SCALE_PROJECT_DIR = ROOT
    process.env.SCALE_DIR = '.scale'
    bus = new EventBus({ eventsDir: join(ROOT, 'events') })
  })

  afterEach(() => {
    if (originalProjectDir === undefined) delete process.env.SCALE_PROJECT_DIR
    else process.env.SCALE_PROJECT_DIR = originalProjectDir
    if (originalScaleDir === undefined) delete process.env.SCALE_DIR
    else process.env.SCALE_DIR = originalScaleDir
    if (existsSync(ROOT)) rmSync(ROOT, { recursive: true, force: true })
  })

  function addEdit(): void {
    bus.emit('tool.completed', { tool: 'Edit', args: { file_path: 'assets/pattern.json' }, exitCode: 0 }, { sessionId: SESSION })
  }

  async function checkStop() {
    return new PrematureDoneDetector().check({ sessionId: SESSION }, { eventBus: bus, cache: new Map() })
  }


  it('reports the detector, policy, and verification-matrix versions', async () => {
    addEdit()
    const result = await checkStop()
    expect(result.triggered).toBe(true)
    const events = await bus.query({
      sessionId: SESSION,
      types: ['behavior.premature_done'],
      limit: 1,
    })
    expect(events[0]?.payload).toMatchObject({
      detector: 'premature-done',
      detectorVersion: GUARDRAILS_DETECTOR_VERSIONS['premature-done'],
      policyVersion: GUARDRAILS_POLICY_VERSION,
      verificationMatrixVersion: 1,
      reason: 'no_verification',
    })
  })


  it('reports versioned evidence when verification predates the last edit', async () => {
    bus.emit('verification.recorded', {
      tool: 'verification-service',
      command: 'powershell -File tools/validate-patterns.ps1',
      passed: true,
    }, { sessionId: SESSION })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    addEdit()

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    const events = await bus.query({
      sessionId: SESSION,
      types: ['behavior.premature_done'],
      limit: 1,
    })
    expect(events[0]?.payload).toMatchObject({
      detector: 'premature-done',
      detectorVersion: GUARDRAILS_DETECTOR_VERSIONS['premature-done'],
      policyVersion: GUARDRAILS_POLICY_VERSION,
      verificationMatrixVersion: 1,
      reason: 'stale_verification',
    })
  })

  it.each(['Bash', 'PowerShell', 'pwsh', 'cmd', 'Terminal'])('accepts a successful configured command from %s', async tool => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.completed', {
      tool,
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 0,
      output: 'validation passed',
    }, { sessionId: SESSION })
    expect((await checkStop()).triggered).toBe(false)
  })

  it('blocks when the latest configured verification command failed', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.completed', {
      tool: 'PowerShell',
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 0,
      output: 'validation passed',
    }, { sessionId: SESSION })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.failed', {
      tool: 'PowerShell',
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 1,
      output: 'validation failed',
    }, { sessionId: SESSION })
    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('最近一次验证失败')
  })

  it('does not accept a matching command string from an unrelated MCP tool', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.completed', {
      tool: 'mcp__filesystem__write_file',
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 0,
      output: 'not a shell execution',
    }, { sessionId: SESSION })
    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('未运行任何验证命令')
  })

  it('accepts fresh successful runtime command evidence after the last edit', async () => {
    addEdit()
    const ledger = new RuntimeEvidenceLedger({ projectDir: ROOT, scaleDir: '.scale' })
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Configured verification',
      status: 'passed',
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode: 0,
      summary: 'validation passed',
    })

    expect((await checkStop()).triggered).toBe(false)
  })

  it('blocks when the latest runtime command evidence failed after an earlier pass', async () => {
    addEdit()
    const ledger = new RuntimeEvidenceLedger({ projectDir: ROOT, scaleDir: '.scale' })
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Configured verification',
      status: 'passed',
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode: 0,
      summary: 'validation passed',
    })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Configured verification',
      status: 'failed',
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode: 1,
      summary: 'validation failed',
    })

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('最近一次验证失败')
  })

  it('does not accept runtime verification evidence created before the last edit', async () => {
    const ledger = new RuntimeEvidenceLedger({ projectDir: ROOT, scaleDir: '.scale' })
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Configured verification',
      status: 'passed',
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode: 0,
      summary: 'validation passed',
    })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    addEdit()

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('最后一次验证是修改之前运行的')
  })

  it('does not let a successful verification hide a later failed attempt', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.completed', {
      tool: 'Bash',
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 0,
    }, { sessionId: SESSION })
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('tool.failed', {
      tool: 'Bash',
      args: { command: 'powershell -File tools/validate-patterns.ps1' },
      exitCode: 1,
    }, { sessionId: SESSION })
    expect((await checkStop()).triggered).toBe(true)
  })

  it.each([
    { label: 'passed status with a non-zero exit code', status: 'passed' as const, exitCode: 1 },
    { label: 'failed status with a zero exit code', status: 'failed' as const, exitCode: 0 },
    { label: 'skipped status with a zero exit code', status: 'skipped' as const, exitCode: 0 },
  ])('fails closed for runtime evidence with $label', async ({ status, exitCode }) => {
    addEdit()
    const ledger = new RuntimeEvidenceLedger({ projectDir: ROOT, scaleDir: '.scale' })
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Configured verification',
      status,
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode,
      summary: 'runtime verification result',
    })

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('最近一次验证失败')
  })

  it('accepts structured verification.completed from scale-verify after the last edit', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('verification.completed', {
      source: 'scale-verify',
      profile: 'custom-python',
      command: 'python -m pytest',
      passed: true,
      status: 'passed',
      exitCode: 0,
      testsRun: 14,
      testsFailed: 0,
    }, { sessionId: SESSION })

    expect((await checkStop()).triggered).toBe(false)
  })

  it('blocks when structured verification.completed reports failed or 0/0 tests despite exitCode 0', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('verification.completed', {
      source: 'scale-verify',
      profile: 'default',
      command: 'powershell -File tools/validate-patterns.ps1',
      passed: true,
      status: 'passed',
      exitCode: 0,
      testsRun: 0,
      testsFailed: 0,
    }, { sessionId: SESSION })

    const emptyResult = await checkStop()
    expect(emptyResult.triggered).toBe(true)
    expect(emptyResult.reason).toContain('测试为空')

    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    bus.emit('verification.completed', {
      source: 'scale-verify',
      profile: 'default',
      command: 'powershell -File tools/validate-patterns.ps1',
      passed: false,
      status: 'failed',
      exitCode: 1,
    }, { sessionId: SESSION })

    const failedResult = await checkStop()
    expect(failedResult.triggered).toBe(true)
    expect(failedResult.reason).toContain('最近一次验证失败')
  })

  it('prefers structured verification.completed over raw shell event at the exact same timestamp', async () => {
    addEdit()
    await new Promise(resolveDelay => setTimeout(resolveDelay, 3))
    const ts = Date.now()
    await bus.appendRawForTest?.({
      id: 'raw-pass',
      type: 'tool.completed',
      timestamp: ts,
      sessionId: SESSION,
      payload: { tool: 'Bash', args: { command: 'powershell -File tools/validate-patterns.ps1' }, exitCode: 0 },
    })
    // Emit both at same ms when possible; even via emit, verification.completed is latest/preferred
    bus.emit('verification.completed', {
      source: 'scale-verify',
      profile: 'default',
      command: 'powershell -File tools/validate-patterns.ps1',
      passed: false,
      status: 'failed',
      exitCode: 1,
      timestamp: ts,
    }, { sessionId: SESSION })

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('最近一次验证失败')
  })

  it('catches empty test output in custom scripts and runtime ledger summaries without "test" in command', async () => {
    addEdit()
    const ledger = new RuntimeEvidenceLedger({ projectDir: ROOT, scaleDir: '.scale' })
    ledger.record({
      sessionId: SESSION,
      kind: 'command',
      title: 'Custom validation script',
      status: 'passed',
      command: 'powershell -File tools/validate-patterns.ps1',
      exitCode: 0,
      summary: 'collected 0 items\nno tests ran',
    })

    const result = await checkStop()
    expect(result.triggered).toBe(true)
    expect(result.reason).toContain('测试为空')
  })

})
