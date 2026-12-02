import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventBus } from '../../src/core/eventBus.js'
import { SecretLeakDetector } from '../../src/guardrails/advancedDetectors.js'
import { loadSecretLeakConfig, resolveSecretLeakRuleSeverity } from '../../src/guardrails/secretLeakConfig.js'

describe('SecretLeakDetector project-level per-rule config', () => {
  const roots: string[] = []
  const prevEnvMode = process.env.SCALE_SECRET_LEAK_MODE
  const prevProjectDir = process.env.SCALE_PROJECT_DIR
  const prevScaleDir = process.env.SCALE_DIR

  beforeEach(() => {
    delete process.env.SCALE_SECRET_LEAK_MODE
  })

  afterEach(() => {
    if (prevEnvMode === undefined) delete process.env.SCALE_SECRET_LEAK_MODE
    else process.env.SCALE_SECRET_LEAK_MODE = prevEnvMode
    if (prevProjectDir === undefined) delete process.env.SCALE_PROJECT_DIR
    else process.env.SCALE_PROJECT_DIR = prevProjectDir
    if (prevScaleDir === undefined) delete process.env.SCALE_DIR
    else process.env.SCALE_DIR = prevScaleDir
    for (const root of roots.splice(0)) {
      if (existsSync(root)) rmSync(root, { recursive: true, force: true })
    }
  })

  function createProjectWithConfig(secretLeak: Record<string, unknown>): { projectDir: string; bus: EventBus } {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-secret-leak-cfg-'))
    roots.push(projectDir)
    mkdirSync(join(projectDir, '.scale'), { recursive: true })
    writeFileSync(join(projectDir, '.scale', 'guardrails.json'), JSON.stringify({ secretLeak }), 'utf8')
    process.env.SCALE_PROJECT_DIR = projectDir
    process.env.SCALE_DIR = '.scale'
    return {
      projectDir,
      bus: new EventBus({ eventsDir: join(projectDir, 'events') }),
    }
  }

  it('loads valid per-rule overrides and falls back safely on missing or malformed files', () => {
    const emptyDir = mkdtempSync(join(tmpdir(), 'scale-secret-leak-empty-'))
    roots.push(emptyDir)
    expect(loadSecretLeakConfig(emptyDir, '.scale')).toEqual({})

    mkdirSync(join(emptyDir, '.scale'), { recursive: true })
    writeFileSync(join(emptyDir, '.scale', 'guardrails.json'), '{not-json', 'utf8')
    expect(loadSecretLeakConfig(emptyDir, '.scale')).toEqual({})

    const { projectDir } = createProjectWithConfig({
      mode: 'block',
      rules: {
        'generic-quoted-high-entropy': { enabled: false },
        'hardcoded-password': { severity: 'warn' },
      },
    })
    expect(loadSecretLeakConfig(projectDir, '.scale')).toEqual({
      mode: 'block',
      rules: {
        'generic-quoted-high-entropy': { enabled: false },
        'hardcoded-password': { severity: 'warn' },
      },
    })
  })

  it('disables noisy generic heuristic per-project while still blocking high-confidence secrets', async () => {
    const { projectDir, bus } = createProjectWithConfig({
      rules: {
        'generic-quoted-high-entropy': { enabled: false },
      },
    })
    const detector = new SecretLeakDetector({ projectDir, scaleDir: '.scale' })

    const genericResult = await detector.check(
      { sessionId: 's1', tool: 'Write', args: { content: '"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"' } },
      { eventBus: bus, cache: new Map() },
    )
    expect(genericResult.triggered).toBe(false)

    const awsResult = await detector.check(
      { sessionId: 's1', tool: 'Write', args: { content: 'AWS_ACCESS_KEY_ID=AKIA0000000000000000' } },
      { eventBus: bus, cache: new Map() },
    )
    expect(awsResult).toMatchObject({ triggered: true, severity: 'block' })
    const events = await bus.query({ sessionId: 's1', types: ['tool.blocked'], limit: 1 })
    expect(events[0]?.payload).toMatchObject({ ruleId: 'aws-access-key' })
  })

  it('supports downgrading a rule to warn, upgrading generic rule to block, and disabling a rule', async () => {
    const { projectDir, bus } = createProjectWithConfig({
      rules: {
        'hardcoded-password': { severity: 'warn' },
        'generic-quoted-high-entropy': { severity: 'block' },
        'github-pat': { enabled: false },
      },
    })
    const detector = new SecretLeakDetector({ projectDir, scaleDir: '.scale' })

    const pwdRes = await detector.check(
      { sessionId: 's2', tool: 'Edit', args: { content: "password='fixture-test-value-123'" } },
      { eventBus: bus, cache: new Map() },
    )
    expect(pwdRes).toMatchObject({ triggered: true, severity: 'warn' })

    const genericRes = await detector.check(
      { sessionId: 's2', tool: 'Write', args: { content: '"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN"' } },
      { eventBus: bus, cache: new Map() },
    )
    expect(genericRes).toMatchObject({ triggered: true, severity: 'block' })

    const patRes = await detector.check(
      { sessionId: 's2', tool: 'Write', args: { content: 'ghp_0123456789abcdefghijklmnopqrstuvwxyz' } },
      { eventBus: bus, cache: new Map() },
    )
    expect(patRes.triggered).toBe(false)
  })

  it('respects SCALE_SECRET_LEAK_MODE precedence over project config', () => {
    const cfg = { mode: 'block' as const, rules: { 'aws-access-key': { severity: 'block' as const } } }
    expect(resolveSecretLeakRuleSeverity('aws-access-key', 'block', cfg, 'warn')).toBe('warn')
    expect(resolveSecretLeakRuleSeverity('aws-access-key', 'block', cfg, 'off')).toBe('off')
    expect(resolveSecretLeakRuleSeverity('generic-quoted-high-entropy', 'warn', { mode: 'warn' })).toBe('warn')
  })

  it('keeps generic-quoted-high-entropy as warn by default unless disabled in project config', async () => {
    const { bus: defaultBus } = createProjectWithConfig({})
    const defaultDetector = new SecretLeakDetector()

    const quotedSha = await defaultDetector.check(
      { sessionId: 's3', tool: 'Write', args: { content: '"commit": "7e8e451c5fee43e41bd82812586edb95f38a906c"' } },
      { eventBus: defaultBus, cache: new Map() },
    )
    expect(quotedSha).toMatchObject({ triggered: true, severity: 'warn' })

    const { projectDir, bus } = createProjectWithConfig({
      rules: {
        'generic-quoted-high-entropy': { enabled: false },
      },
    })
    const configuredDetector = new SecretLeakDetector({ projectDir, scaleDir: '.scale' })
    const suppressedSha = await configuredDetector.check(
      { sessionId: 's3', tool: 'Write', args: { content: '"commit": "7e8e451c5fee43e41bd82812586edb95f38a906c"' } },
      { eventBus: bus, cache: new Map() },
    )
    expect(suppressedSha.triggered).toBe(false)
  })
})
