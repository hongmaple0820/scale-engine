import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { installPlatformPlugin } from '../../src/plugins/PluginLifecycleManager.js'
import {
  applyScaleEngineUpdate,
  executeGlobalAgentUninstall,
  inspectGlobalPluginFleet,
  installFromOfflineArchive,
} from '../../src/standards/GlobalLifecycleManager.js'
import { createZipBuffer } from '../../src/standards/OfflineArchive.js'

const roots: string[] = []
afterEach(() => {
  for (const dir of roots.splice(0)) {
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('10-Platform Plugin Lifecycle Integration', () => {
  it('detects and installs all newly added standalone offline plugin ZIP kinds accurately', () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'scale-offline-10p-'))
    roots.push(homeDir)

    const cases = [
      {
        file: 'scale-engine-orca-v0.59.0.zip',
        expectedKind: 'orca-plugin',
        expectedTarget: 'orca',
        entries: [
          { name: 'orca-plugin.json', data: JSON.stringify({ manifestVersion: 2, id: 'scale-engine', version: '0.59.0' }) },
          { name: 'src/worker.ts', data: '// worker\n' },
        ],
        checkPath: join(homeDir, '.orca', 'plugins', 'scale-engine', 'orca-plugin.json'),
      },
      {
        file: 'scale-engine-codex-v0.59.0.zip',
        expectedKind: 'codex-plugin',
        expectedTarget: 'codex',
        entries: [{ name: '.codex-plugin/plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.59.0' }) }],
        checkPath: join(homeDir, '.codex', 'plugins', 'scale-engine', '.codex-plugin', 'plugin.json'),
      },
      {
        file: 'scale-engine-codebuddy-v0.59.0.zip',
        expectedKind: 'codebuddy-plugin',
        expectedTarget: 'codebuddy',
        entries: [{ name: '.codebuddy-plugin/plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.59.0' }) }],
        checkPath: join(homeDir, '.codebuddy', 'plugins', 'scale-engine', '.codebuddy-plugin', 'plugin.json'),
      },
      {
        file: 'scale-engine-workbuddy-v0.59.0.zip',
        expectedKind: 'workbuddy-plugin',
        expectedTarget: 'workbuddy',
        entries: [{ name: '.codebuddy-plugin/plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.59.0' }) }],
        checkPath: join(homeDir, '.workbuddy', 'plugins', 'scale-engine', '.codebuddy-plugin', 'plugin.json'),
      },
      {
        file: 'scale-engine-opencode-v0.59.0.zip',
        expectedKind: 'opencode-plugin',
        expectedTarget: 'opencode',
        entries: [
          { name: 'package.json', data: JSON.stringify({ name: '@hongmaple0820/opencode-scale', version: '0.59.0' }) },
          { name: 'scale-shield.mjs', data: 'export default {}\n' },
        ],
        checkPath: join(homeDir, '.config', 'opencode', 'plugins', 'scale-engine', 'scale-shield.mjs'),
      },
      {
        file: 'scale-engine-magpie-v0.59.0.zip',
        expectedKind: 'magpie-plugin',
        expectedTarget: 'magpie',
        entries: [
          { name: 'magpie-import.json', data: JSON.stringify({ name: 'scale-engine' }) },
          { name: '.claude-plugin/plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.59.0' }) },
        ],
        checkPath: join(homeDir, '.config', 'magpie', 'scale-engine-plugin', 'magpie-import.json'),
      },
      {
        file: 'scale-engine-dsh-v0.59.0.zip',
        expectedKind: 'dsh-plugin',
        expectedTarget: 'dsh',
        entries: [
          { name: 'package.json', data: JSON.stringify({ name: '@hongmaple0820/dsh-scale', version: '0.59.0' }) },
          { name: 'cordis.patch.yml', data: '- insert: []\n' },
        ],
        checkPath: join(homeDir, '.dsh', 'plugins', 'dsh-scale', 'cordis.patch.yml'),
      },
    ]

    for (const item of cases) {
      const zipPath = join(homeDir, item.file)
      writeFileSync(zipPath, createZipBuffer(item.entries))
      const res = installFromOfflineArchive({ archivePath: zipPath, homeDir, dryRun: false })
      expect(res.ok).toBe(true)
      expect(res.archiveKind).toBe(item.expectedKind)
      expect(res.targetAgents).toEqual([item.expectedTarget])
      expect(existsSync(item.checkPath)).toBe(true)
    }

    const fleet = inspectGlobalPluginFleet({ homeDir })
    expect(fleet.platforms).toHaveLength(10)
  })

  it('refreshes managed plugins on applyScaleEngineUpdate and cleans managed bundle dirs on uninstall', async () => {
    const homeDir = mkdtempSync(join(tmpdir(), 'scale-update-plug-'))
    const pkgRoot = mkdtempSync(join(tmpdir(), 'scale-global-pkg-'))
    roots.push(homeDir, pkgRoot)

    writeFileSync(join(pkgRoot, 'package.json'), JSON.stringify({ name: '@hongmaple0820/scale-engine', version: '0.58.0' }))
    mkdirSync(join(pkgRoot, 'dist', 'api'), { recursive: true })
    mkdirSync(join(pkgRoot, 'dist', 'hooks'), { recursive: true })
    mkdirSync(join(pkgRoot, 'dist', 'shield'), { recursive: true })
    writeFileSync(join(pkgRoot, 'dist', 'api', 'mcpStdio.js'), '// mcp\n')
    writeFileSync(join(pkgRoot, 'dist', 'hooks', 'antigravity-gate.js'), '// gate\n')
    writeFileSync(join(pkgRoot, 'dist', 'shield', 'ProtectedPaths.js'), '// shield\n')

    mkdirSync(join(homeDir, '.codex'), { recursive: true })
    mkdirSync(join(homeDir, '.workbuddy'), { recursive: true })
    installPlatformPlugin('codex', { homeDir, packageRoot: pkgRoot, apply: true, connectHost: true })
    installPlatformPlugin('workbuddy', { homeDir, packageRoot: pkgRoot, apply: true, connectHost: true })

    expect(existsSync(join(homeDir, '.codex', 'plugins', 'scale-engine', '.codex-plugin', 'plugin.json'))).toBe(true)
    expect(existsSync(join(homeDir, '.workbuddy', 'plugins', 'scale-engine', '.codebuddy-plugin', 'plugin.json'))).toBe(true)

    const updateRes = await applyScaleEngineUpdate({
      homeDir,
      packageRoot: pkgRoot,
      source: 'npm',
      dryRun: false,
      execImpl: () => {},
      fetchImpl: async () => new Response(JSON.stringify({ 'dist-tags': { latest: '9.9.9' } }), { status: 200 }),
    })
    expect(updateRes.ok).toBe(true)
    expect(updateRes.applied).toBe(true)
    expect(updateRes.pluginUpdate?.kernelRefreshed).toBe(true)

    const uninstallRes = executeGlobalAgentUninstall({
      homeDir,
      packageRoot: pkgRoot,
      agents: ['codex', 'workbuddy'],
      dryRun: false,
    })
    expect(uninstallRes.ok).toBe(true)
    expect(existsSync(join(homeDir, '.codex', 'plugins', 'scale-engine'))).toBe(false)
    expect(existsSync(join(homeDir, '.workbuddy', 'plugins', 'scale-engine'))).toBe(false)
  })
})
