import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import { DASHBOARD_CONFIRMATION_ENDPOINT, DASHBOARD_CONFIRMATION_HEADER } from '../../src/dashboard/DashboardSecurity.js'
import { createZipBuffer } from '../../src/standards/OfflineArchive.js'

const roots: string[] = []
afterEach(() => {
  for (const dir of roots.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('Dashboard Lifecycle API & High-Risk Confirmation Gates', () => {
  it('exposes live agent status, enforces 428 confirmation on uninstall and update apply, and persists update policy', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-lifecycle-proj-'))
    const homeDir = mkdtempSync(join(tmpdir(), 'scale-lifecycle-home-'))
    roots.push(projectDir, homeDir)
    mkdirSync(join(homeDir, '.claude'), { recursive: true })

    const app = new DashboardServer({ projectDir, homeDir }).getApp()

    // 1. Overview includes lifecycle and live agents
    const overviewRes = await app.request('/api/standards/overview')
    expect(overviewRes.status).toBe(200)
    const overview = (await overviewRes.json()) as {
      lifecycle: { currentVersion: string; installMode: string; updatePolicy: { channel: string } }
      agents: Array<{ id: string; detected: boolean; installed: boolean; uiPanelMode: string }>
    }
    expect(overview.lifecycle.currentVersion).toBeTruthy()
    expect(overview.agents.find(a => a.id === 'claude-code')?.detected).toBe(true)

    // 2. Install claude-code
    const installRes = await app.request('/api/standards/agents/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agents: ['claude-code'] }),
    })
    expect(installRes.status).toBe(200)
    expect(existsSync(join(homeDir, '.claude', 'SCALE_STANDARDS.md'))).toBe(true)

    // 3. Uninstall preview works without confirmation token (read-only plan)
    const previewRes = await app.request('/api/standards/agents/uninstall-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agents: ['claude-code'], purgeCustom: false }),
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as { removals: Array<{ path: string }> }
    expect(preview.removals.length).toBeGreaterThan(0)

    // 4. Uninstall execution without token MUST return 428 confirmation_required
    const uninstallBody = JSON.stringify({ agents: ['claude-code'], purgeCustom: false })
    const deniedUninstall = await app.request('/api/standards/agents/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: uninstallBody,
    })
    expect(deniedUninstall.status).toBe(428)

    // 5. Update apply without token MUST return 428 confirmation_required
    const deniedUpdate = await app.request('/api/standards/update/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'stable', dryRun: false }),
    })
    expect(deniedUpdate.status).toBe(428)

    // 6. Issue bound token and verify uninstall succeeds once and cannot be replayed
    const challengeRes = await app.request(DASHBOARD_CONFIRMATION_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'POST',
        path: '/api/standards/agents/uninstall',
        body: uninstallBody,
      }),
    })
    expect(challengeRes.status).toBe(201)
    const { confirmationToken } = (await challengeRes.json()) as { confirmationToken: string }

    const okUninstall = await app.request('/api/standards/agents/uninstall', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DASHBOARD_CONFIRMATION_HEADER]: confirmationToken,
      },
      body: uninstallBody,
    })
    expect(okUninstall.status).toBe(200)
    expect(existsSync(join(homeDir, '.claude', 'SCALE_STANDARDS.md'))).toBe(false)

    // Replay with same token fails cleanly
    const replayRes = await app.request('/api/standards/agents/uninstall', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DASHBOARD_CONFIRMATION_HEADER]: confirmationToken,
      },
      body: uninstallBody,
    })
    expect(replayRes.status).toBe(409)

    // 7. Policy update persists cleanly (including GitHub Releases source)
    const policyRes = await app.request('/api/standards/update/policy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoCheck: true, channel: 'beta', source: 'github-release', checkIntervalHours: 6 }),
    })
    expect(policyRes.status).toBe(200)
    const statusRes = await app.request('/api/standards/update/status')
    const statusJson = (await statusRes.json()) as {
      updatePolicy: { channel: string; source: string; checkIntervalHours: number }
    }
    expect(statusJson.updatePolicy.channel).toBe('beta')
    expect(statusJson.updatePolicy.source).toBe('github-release')
    expect(statusJson.updatePolicy.checkIntervalHours).toBe(6)

    // 8. Offline archive preview + install endpoint works end-to-end
    const archivePath = join(homeDir, 'zcode-plugin.zip')
    writeFileSync(archivePath, createZipBuffer([
      { name: '.zcode-plugin/plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.58.0' }) },
      { name: '.mcp.json', data: JSON.stringify({ mcpServers: {} }) },
    ]))
    const offlinePreviewRes = await app.request('/api/standards/offline/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archivePath, dryRun: true }),
    })
    expect(offlinePreviewRes.status).toBe(200)
    const previewJson = (await offlinePreviewRes.json()) as { archiveKind: string; targetAgents: string[] }
    expect(previewJson.archiveKind).toBe('zcode-plugin')

    const offlineApplyRes = await app.request('/api/standards/offline/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ archivePath, dryRun: false }),
    })
    expect(offlineApplyRes.status).toBe(200)
    expect(existsSync(join(homeDir, '.zcode', 'plugins', 'scale-engine', '.zcode-plugin', 'plugin.json'))).toBe(true)
  })

  it('exposes 10-platform /api/standards/plugins/* endpoints and enforces 428 confirmation on plugin uninstall', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'scale-plugin-api-proj-'))
    const homeDir = mkdtempSync(join(tmpdir(), 'scale-plugin-api-home-'))
    roots.push(projectDir, homeDir)
    mkdirSync(join(homeDir, '.orca'), { recursive: true })

    const app = new DashboardServer({ projectDir, homeDir }).getApp()

    const statusRes = await app.request('/api/standards/plugins/status')
    expect(statusRes.status).toBe(200)
    const statusJson = (await statusRes.json()) as {
      platforms: Array<{ id: string; detected: boolean; installed: boolean }>
    }
    expect(statusJson.platforms).toHaveLength(10)
    expect(statusJson.platforms.find(p => p.id === 'orca')?.detected).toBe(true)

    const installRes = await app.request('/api/standards/plugins/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'orca', mode: 'shared', connectHost: false, apply: true }),
    })
    expect(installRes.status).toBe(200)
    const installJson = (await installRes.json()) as {
      ok: boolean
      fleet: { platforms: Array<{ id: string; installed: boolean }> }
    }
    expect(installJson.ok).toBe(true)
    expect(installJson.fleet.platforms.find(p => p.id === 'orca')?.installed).toBe(true)
    expect(existsSync(join(homeDir, '.orca', 'plugins', 'scale-engine', 'orca-plugin.json'))).toBe(true)

    const updateRes = await app.request('/api/standards/plugins/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platforms: ['orca'], apply: true }),
    })
    expect(updateRes.status).toBe(200)

    const previewRes = await app.request('/api/standards/plugins/uninstall-preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform: 'orca' }),
    })
    expect(previewRes.status).toBe(200)
    const previewJson = (await previewRes.json()) as { mode: string; platform: string }
    expect(previewJson.mode).toBe('dry-run')
    expect(previewJson.platform).toBe('orca')

    const uninstallBody = JSON.stringify({ platform: 'orca' })
    const deniedRes = await app.request('/api/standards/plugins/uninstall', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: uninstallBody,
    })
    expect(deniedRes.status).toBe(428)

    const challengeRes = await app.request(DASHBOARD_CONFIRMATION_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'POST',
        path: '/api/standards/plugins/uninstall',
        body: uninstallBody,
      }),
    })
    expect(challengeRes.status).toBe(201)
    const { confirmationToken } = (await challengeRes.json()) as { confirmationToken: string }

    const uninstallRes = await app.request('/api/standards/plugins/uninstall', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DASHBOARD_CONFIRMATION_HEADER]: confirmationToken,
      },
      body: uninstallBody,
    })
    expect(uninstallRes.status).toBe(200)
    const uninstallJson = (await uninstallRes.json()) as {
      ok: boolean
      result: { removed: boolean; userDataPreserved: boolean }
      fleet: { platforms: Array<{ id: string; installed: boolean }> }
    }
    expect(uninstallJson.ok).toBe(true)
    expect(uninstallJson.result.removed).toBe(true)
    expect(uninstallJson.result.userDataPreserved).toBe(true)
    expect(uninstallJson.fleet.platforms.find(p => p.id === 'orca')?.installed).toBe(false)
  })
})
