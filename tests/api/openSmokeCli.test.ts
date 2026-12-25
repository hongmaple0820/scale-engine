import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { DashboardServiceStatus } from '../../src/dashboard/DashboardServiceSupervisor.js'
import { buildDashboardPageUrl, createOpenCommandReport, normalizeOpenArgs } from '../../src/cli/openCommands.js'
import { normalizeSmokeArgs, runSmokeChecks } from '../../src/cli/smokeCommands.js'
import { safeRmSync } from '../helpers/fs.js'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) safeRmSync(dir)
})

describe('open and smoke CLI helpers', () => {
  it('builds dashboard page URLs without opening a real browser in tests', () => {
    const projectDir = makeProject('scale-open-cli-')
    const scaleDir = join(projectDir, '.scale')
    const report = createOpenCommandReport({
      projectDir,
      scaleDir,
      host: '127.0.0.1',
      port: 43212,
      page: 'integrations',
      openBrowser: true,
    }, {
      ensureService: () => fakeDashboardStatus(projectDir, scaleDir, 43212),
      openBrowser: (url) => {
        expect(url).toBe('http://127.0.0.1:43212/#integrations')
        return { ok: true, command: 'test-open' }
      },
    })

    expect(buildDashboardPageUrl('http://127.0.0.1:3210/', '#agents')).toBe('http://127.0.0.1:3210/#agents')
    expect(report.ok).toBe(true)
    expect(report.opened).toBe(true)
    expect(report.browserCommand).toBe('test-open')
    expect(report.nextActions[0]).toContain('scale smoke')
    expect(report.nextActions[0]).toContain('--port 43212')
    expect(report.nextActions[1]).toContain('--port 43212')
    expect(normalizeOpenArgs({ dir: projectDir, browser: false }).openBrowser).toBe(false)
  })

  it('reports the resolved dashboard port after service fallback', async () => {
    const projectDir = makeProject('scale-open-fallback-cli-')
    const scaleDir = join(projectDir, '.scale')
    writeScaleInstallFiles(scaleDir)
    const starting = fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false })
    const fallback = fakeDashboardStatus(projectDir, scaleDir, 43212)

    const openReport = createOpenCommandReport({
      projectDir,
      scaleDir,
      host: '127.0.0.1',
      port: 3210,
      page: 'agents',
      openBrowser: false,
    }, {
      ensureService: () => starting,
      waitForService: () => fallback,
    })

    expect(openReport.url).toBe('http://127.0.0.1:43212/#agents')
    expect(openReport.nextActions[0]).toContain('--port 43212')

    const smokeReport = await runSmokeChecks({
      projectDir,
      scaleDir,
      port: 3210,
      sessionId: 'vitest-fallback',
      agentId: 'vitest-agent',
      messageText: 'Vitest fallback smoke message loop.',
    }, {
      ensureService: () => starting,
      waitForService: () => fallback,
      fetchHealth: async (url) => {
        expect(url).toBe('http://127.0.0.1:43212/api/health')
        return { ok: true, status: 200, body: { ok: true } }
      },
    })

    expect(smokeReport.status).toBe('passed')
    expect(smokeReport.dashboard?.url).toBe('http://127.0.0.1:43212/#agents')
    expect(smokeReport.nextActions).toContain(`scale open --dir ${projectDir} --port 43212`)
    expect(smokeReport.customerSummary.headline).toBe('All 4 checks passed. The workspace is ready to use.')
    expect(smokeReport.customerSummary.passed).toBe(4)
    expect(smokeReport.customerSummary.failed).toBe(0)
    expect(smokeReport.customerSummary.fixFirst).toEqual([])
    expect(smokeReport.customerSummary.dashboardUrl).toBe('http://127.0.0.1:43212/#agents')
  }, 120_000)

  it('waits past the health timeout so a port fallback can complete before reporting', () => {
    const projectDir = makeProject('scale-open-readiness-')
    const scaleDir = join(projectDir, '.scale')
    writeScaleInstallFiles(scaleDir)
    const observed: Array<number | undefined> = []

    const report = createOpenCommandReport({
      projectDir,
      scaleDir,
      host: '127.0.0.1',
      port: 3210,
      page: 'agents',
      openBrowser: false,
    }, {
      ensureService: () => fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false }),
      waitForService: (_options, timeoutMs) => {
        observed.push(timeoutMs)
        return fakeDashboardStatus(projectDir, scaleDir, 3220)
      },
    })

    // The deadline must cover the daemon's fallback sequence (health interval + restart
    // delay), not just the 8s health-check timeout it used before.
    expect(observed[0]).toBeGreaterThanOrEqual(20_000)
    expect(report.url).toBe('http://127.0.0.1:3220/#agents')
    expect(report.nextActions[0]).toContain('--port 3220')
  })

  it('honors an explicit readiness timeout', () => {
    const projectDir = makeProject('scale-open-readiness-override-')
    const scaleDir = join(projectDir, '.scale')
    writeScaleInstallFiles(scaleDir)
    const observed: Array<number | undefined> = []

    createOpenCommandReport({
      projectDir,
      scaleDir,
      host: '127.0.0.1',
      port: 3210,
      page: 'agents',
      openBrowser: false,
      readinessTimeoutMs: 3000,
    }, {
      ensureService: () => fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false }),
      waitForService: (_options, timeoutMs) => {
        observed.push(timeoutMs)
        return fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false })
      },
    })

    expect(observed[0]).toBe(3000)
  })

  it('warns that the reported port may change when the daemon is not live yet', () => {
    const projectDir = makeProject('scale-open-unready-warning-')
    const scaleDir = join(projectDir, '.scale')
    writeScaleInstallFiles(scaleDir)

    const report = createOpenCommandReport({
      projectDir,
      scaleDir,
      host: '127.0.0.1',
      port: 3210,
      page: 'agents',
      openBrowser: false,
    }, {
      ensureService: () => fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false }),
      waitForService: () => fakeDashboardStatus(projectDir, scaleDir, 3210, { status: 'starting', serverAlive: false }),
    })

    expect(report.warnings.some(warning => warning.includes('may change') || warning.includes('is taken'))).toBe(true)
  })

  it('runs the local smoke message loop and writes an acceptance report', async () => {
    const projectDir = makeProject('scale-smoke-cli-')
    const scaleDir = join(projectDir, '.scale')
    writeScaleInstallFiles(scaleDir)

    const report = await runSmokeChecks({
      projectDir,
      scaleDir,
      startDashboard: false,
      port: 43212,
      sessionId: 'vitest-smoke',
      agentId: 'vitest-agent',
      messageText: 'Vitest smoke message loop.',
    })

    expect(report.status).toBe('passed')
    expect(report.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'scale-install', status: 'pass' }),
      expect.objectContaining({ id: 'dashboard-health', status: 'skip' }),
      expect.objectContaining({ id: 'agent-control-loop', status: 'pass' }),
    ]))
    expect(report.artifacts.reportPath).toBeTruthy()
    expect(existsSync(report.artifacts.reportPath ?? '')).toBe(true)
    expect(report.nextActions).toContain(`scale open --dir ${projectDir} --port 43212`)
    expect(report.nextActions).toContain('http://127.0.0.1:43212/#agents')
    expect(report.customerSummary.headline).toBe('All 3 checks passed (1 skipped). The workspace is ready to use.')
    expect(report.customerSummary.skipped).toBe(1)
    expect(normalizeSmokeArgs({ dir: projectDir, dashboard: false }).startDashboard).toBe(false)
  }, 120_000)

  it('summarizes failures for the customer when the workspace is not initialized', async () => {
    const projectDir = makeProject('scale-smoke-uninitialized-')
    const scaleDir = join(projectDir, '.scale')

    const report = await runSmokeChecks({
      projectDir,
      scaleDir,
      startDashboard: false,
      port: 43212,
      sessionId: 'vitest-smoke-uninitialized',
      agentId: 'vitest-agent',
      messageText: 'Vitest uninitialized smoke.',
    })

    expect(report.status).toBe('failed')
    expect(report.customerSummary.failed).toBe(1)
    expect(report.customerSummary.headline).toBe('1 of 4 checks failed. Fix the items below before delivery.')
    expect(report.customerSummary.fixFirst).toEqual(['SCALE install'])
    expect(report.customerSummary.skipped).toBe(2)
  }, 120_000)
})

function makeProject(prefix: string): string {
  const dir = join(tmpdir(), `${prefix}${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  mkdirSync(dir, { recursive: true })
  dirs.push(dir)
  return dir
}

function writeScaleInstallFiles(scaleDir: string): void {
  mkdirSync(scaleDir, { recursive: true })
  writeFileSync(join(scaleDir, 'config.yaml'), 'version: 1\n', 'utf-8')
  writeFileSync(join(scaleDir, 'workspace.json'), JSON.stringify({ id: 'smoke', name: 'Smoke Project' }, null, 2), 'utf-8')
  writeFileSync(join(scaleDir, 'verification.json'), JSON.stringify({ profiles: {} }, null, 2), 'utf-8')
}

function fakeDashboardStatus(
  projectDir: string,
  scaleDir: string,
  port = 3210,
  overrides: Partial<DashboardServiceStatus> = {},
): DashboardServiceStatus {
  return {
    status: 'running',
    projectDir,
    scaleDir,
    host: '127.0.0.1',
    port,
    url: `http://127.0.0.1:${port}`,
    healthUrl: `http://127.0.0.1:${port}/api/health`,
    serviceDir: join(scaleDir, 'artifacts', 'dashboard-service'),
    statusPath: join(scaleDir, 'artifacts', 'dashboard-service', 'status.json'),
    logPath: join(scaleDir, 'artifacts', 'dashboard-service', 'daemon.log'),
    serverLogPath: join(scaleDir, 'artifacts', 'dashboard-service', 'server.log'),
    launcherPath: join(scaleDir, 'artifacts', 'dashboard-service', 'dashboard-service.ps1'),
    supervisorPid: 123,
    serverPid: 456,
    supervisorAlive: true,
    serverAlive: true,
    restartCount: 0,
    installed: false,
    ...overrides,
  }
}
