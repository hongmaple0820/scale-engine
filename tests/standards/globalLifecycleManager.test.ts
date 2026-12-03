import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyScaleEngineUpdate,
  checkScaleEngineUpdate,
  compareSemver,
  detectScaleInstallMode,
  executeGlobalAgentUninstall,
  inspectAllGlobalAgents,
  maybeRunAutoUpdate,
  planGlobalAgentUninstall,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
} from '../../src/standards/GlobalLifecycleManager.js'
import { getCustomStandardsDir, syncGlobalStandards } from '../../src/standards/GlobalStandardsManager.js'

let tmpHome: string
let fakePkgRoot: string

function createFakePackageRoot(version: string, withSrcDir: boolean): string {
  const root = mkdtempSync(join(tmpdir(), 'scale-fake-pkg-'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@hongmaple0820/scale-engine', version }), 'utf-8')
  if (withSrcDir) {
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'tsconfig.json'), '{}', 'utf-8')
  }
  return root
}

describe('GlobalLifecycleManager', () => {
  beforeEach(() => {
    tmpHome = mkdtempSync(join(tmpdir(), 'scale-lifecycle-home-'))
    fakePkgRoot = createFakePackageRoot('0.58.0', false)
  })

  afterEach(() => {
    if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    if (existsSync(fakePkgRoot)) rmSync(fakePkgRoot, { recursive: true, force: true })
  })

  it('compares SemVer versions accurately including prerelease tags', () => {
    expect(compareSemver('0.59.0', '0.58.0')).toBe(1)
    expect(compareSemver('0.58.0', '0.59.0')).toBe(-1)
    expect(compareSemver('1.0.0', '1.0.0-beta.1')).toBe(1)
    expect(compareSemver('1.0.0-beta.2', '1.0.0-beta.1')).toBe(1)
    expect(compareSemver('0.58.0', '0.58.0')).toBe(0)
  })

  it('inspects live agent status and executes surgical uninstall preserving user configs', () => {
    mkdirSync(join(tmpHome, '.gemini', 'config'), { recursive: true })
    mkdirSync(join(tmpHome, '.claude'), { recursive: true })
    mkdirSync(join(tmpHome, '.config', 'opencode'), { recursive: true })
    mkdirSync(join(tmpHome, '.codex'), { recursive: true })
    mkdirSync(join(tmpHome, '.workbuddy'), { recursive: true })
    mkdirSync(join(tmpHome, '.zcode'), { recursive: true })
    mkdirSync(join(tmpHome, '.config', 'magpie'), { recursive: true })

    writeFileSync(
      join(tmpHome, '.gemini', 'config', 'config.json'),
      JSON.stringify({ plugins: { 'obsidian-prism': { enabled: true } }, userSettings: { theme: 'dark' } }, null, 2),
      'utf-8',
    )
    writeFileSync(
      join(tmpHome, '.claude', 'CLAUDE.md'),
      '# My Personal Claude Rules\nKeep code clean.\n',
      'utf-8',
    )
    writeFileSync(
      join(tmpHome, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Read(//tmp/**)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo user-hook' }] }] } }, null, 2),
      'utf-8',
    )
    writeFileSync(
      join(tmpHome, '.config', 'opencode', 'opencode.jsonc'),
      JSON.stringify({ mcp: { calc: { type: 'remote', url: 'http://127.0.0.1:3425/calc', enabled: true } } }, null, 2),
      'utf-8',
    )
    writeFileSync(join(tmpHome, '.config', 'opencode', 'AGENTS.md'), '# Existing OpenCode Notes\n', 'utf-8')
    writeFileSync(join(tmpHome, '.codex', 'config.toml'), 'model = "o4-mini"\n', 'utf-8')
    writeFileSync(
      join(tmpHome, '.workbuddy', 'mcp.json'),
      JSON.stringify({ mcpServers: { existing: { command: 'demo' } } }, null, 2),
      'utf-8',
    )
    writeFileSync(join(tmpHome, '.config', 'magpie', 'library.json'), JSON.stringify({ mcp: [] }), 'utf-8')

    syncGlobalStandards({
      homeDir: tmpHome,
      agents: ['antigravity', 'claude-code', 'opencode', 'codex', 'workbuddy', 'zcode', 'magpie'],
    })

    const beforeStatus = new Map(inspectAllGlobalAgents({ homeDir: tmpHome }).map(a => [a.id, a]))
    expect(beforeStatus.get('antigravity')?.installed).toBe(true)
    expect(beforeStatus.get('antigravity')?.capabilities.mcp).toBe(true)
    expect(beforeStatus.get('antigravity')?.capabilities.pluginBundle).toBe(true)
    expect(beforeStatus.get('antigravity')?.capabilities.sidecar).toBe(false)
    expect(beforeStatus.get('opencode')?.capabilities.hooks).toBe(true)
    expect(beforeStatus.get('opencode')?.capabilities.mcp).toBe(true)
    expect(beforeStatus.get('codex')?.capabilities.mcp).toBe(true)
    expect(beforeStatus.get('zcode')?.capabilities.pluginBundle).toBe(true)
    expect(beforeStatus.get('magpie')?.capabilities.pluginBundle).toBe(true)

    const preview = planGlobalAgentUninstall({
      homeDir: tmpHome,
      agents: ['antigravity', 'claude-code', 'opencode', 'codex', 'workbuddy', 'zcode', 'magpie'],
    })
    expect(preview.dryRun).toBe(true)
    expect(preview.removals.length).toBeGreaterThan(0)
    expect(preview.strips.length).toBeGreaterThan(0)
    expect(preview.postCommands).toContain('magpie library plugin rm scale-engine')
    // Preview must not delete anything
    expect(existsSync(join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine'))).toBe(true)

    const execRes = executeGlobalAgentUninstall({
      homeDir: tmpHome,
      agents: ['antigravity', 'claude-code', 'opencode', 'codex', 'workbuddy', 'zcode', 'magpie'],
      dryRun: false,
    })
    expect(execRes.ok).toBe(true)
    expect(execRes.appliedCount).toBeGreaterThan(0)

    // User configs are preserved verbatim
    const agyCfg = JSON.parse(readFileSync(join(tmpHome, '.gemini', 'config', 'config.json'), 'utf-8')) as {
      plugins: Record<string, unknown>
      sidecars?: Record<string, unknown>
      userSettings: Record<string, unknown>
    }
    expect(agyCfg.plugins['obsidian-prism']).toBeDefined()
    expect(agyCfg.plugins['scale-engine']).toBeUndefined()
    expect(agyCfg.sidecars?.['scale-engine/dashboard']).toBeUndefined()
    expect(agyCfg.userSettings.theme).toBe('dark')

    const claudeMd = readFileSync(join(tmpHome, '.claude', 'CLAUDE.md'), 'utf-8')
    expect(claudeMd).toContain('# My Personal Claude Rules')
    expect(claudeMd).not.toContain('@SCALE_STANDARDS.md')

    const claudeSettings = JSON.parse(readFileSync(join(tmpHome, '.claude', 'settings.json'), 'utf-8')) as {
      permissions: { allow: string[] }
      hooks: { PreToolUse: Array<Record<string, unknown>> }
    }
    expect(claudeSettings.permissions.allow).toContain('Read(//tmp/**)')
    expect(JSON.stringify(claudeSettings.hooks)).toContain('echo user-hook')
    expect(JSON.stringify(claudeSettings.hooks)).not.toContain('antigravity-gate.js')

    const ocCfg = JSON.parse(readFileSync(join(tmpHome, '.config', 'opencode', 'opencode.jsonc'), 'utf-8')) as {
      mcp: Record<string, unknown>
    }
    expect(ocCfg.mcp.calc).toBeDefined()
    expect(ocCfg.mcp.scale).toBeUndefined()
    expect(readFileSync(join(tmpHome, '.config', 'opencode', 'AGENTS.md'), 'utf-8')).toContain('# Existing OpenCode Notes')
    expect(readFileSync(join(tmpHome, '.config', 'opencode', 'AGENTS.md'), 'utf-8')).not.toContain('SCALE-STANDARDS:BEGIN')

    const codexToml = readFileSync(join(tmpHome, '.codex', 'config.toml'), 'utf-8')
    expect(codexToml).toContain('model = "o4-mini"')
    expect(codexToml).not.toContain('[mcp_servers.scale]')

    const wbMcp = JSON.parse(readFileSync(join(tmpHome, '.workbuddy', 'mcp.json'), 'utf-8')) as {
      mcpServers: Record<string, unknown>
    }
    expect(wbMcp.mcpServers.existing).toBeDefined()
    expect(wbMcp.mcpServers.scale).toBeUndefined()

    expect(existsSync(join(tmpHome, '.config', 'magpie', 'library.json'))).toBe(true)
    expect(existsSync(getCustomStandardsDir(tmpHome))).toBe(true)

    const afterStatus = new Map(inspectAllGlobalAgents({ homeDir: tmpHome }).map(a => [a.id, a]))
    expect(afterStatus.get('antigravity')?.installed).toBe(false)
    expect(afterStatus.get('opencode')?.installed).toBe(false)
    expect(afterStatus.get('codex')?.installed).toBe(false)
    expect(readLifecycleAuditLog(tmpHome)[0]?.action).toBe('uninstall')
  })

  it('handles update checks, caching, offline fallback, npm-link-dev guard, and auto-update cleanly', async () => {
    const devPkg = createFakePackageRoot('0.58.0', true)
    expect(detectScaleInstallMode(devPkg)).toBe('npm-link-dev')
    expect(detectScaleInstallMode(fakePkgRoot)).toBe('npm-global')

    const saved = saveUpdatePolicy({ autoCheck: true, autoApply: false, channel: 'beta', checkIntervalHours: 6 }, tmpHome)
    expect(saved.channel).toBe('beta')
    expect(readUpdatePolicy(tmpHome).checkIntervalHours).toBe(6)

    const mockFetch: typeof fetch = async () => new Response(JSON.stringify({
      'dist-tags': { latest: '0.59.0', beta: '1.0.0-beta.1' },
    }), { status: 200 })

    const checkRes = await checkScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      channel: 'beta',
      fetchImpl: mockFetch,
    })
    expect(checkRes.ok).toBe(true)
    expect(checkRes.latestVersion).toBe('1.0.0-beta.1')
    expect(checkRes.updateAvailable).toBe(true)
    expect(checkRes.fromCache).toBe(false)

    // Subsequent non-forced check hits cache
    const cachedRes = await checkScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      channel: 'beta',
      fetchImpl: async () => { throw new Error('network should not be called') },
    })
    expect(cachedRes.fromCache).toBe(true)
    expect(cachedRes.latestVersion).toBe('1.0.0-beta.1')

    // Offline graceful degradation on forced check
    const offlineRes = await checkScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      force: true,
      fetchImpl: async () => { throw new Error('ENOTFOUND') },
    })
    expect(offlineRes.offline).toBe(true)
    expect(offlineRes.reason).toContain('无法连接 npm Registry')

    // npm-link-dev blocks npm install -g
    const devBlocked = await applyScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: devPkg,
      dryRun: false,
      fetchImpl: mockFetch,
    })
    expect(devBlocked.blockedByDevLink).toBe(true)
    expect(devBlocked.applied).toBe(false)
    rmSync(devPkg, { recursive: true, force: true })

    // Global install mode dry-run + real apply with mock exec
    const dryApply = await applyScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      channel: 'beta',
      dryRun: true,
      fetchImpl: mockFetch,
    })
    expect(dryApply.dryRun).toBe(true)
    expect(dryApply.command).toBe('npm install -g @hongmaple0820/scale-engine@1.0.0-beta.1')

    const executed: string[] = []
    saveUpdatePolicy({ autoCheck: true, autoApply: true, channel: 'stable', checkIntervalHours: 6 }, tmpHome)
    const autoRes = await maybeRunAutoUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      fetchImpl: mockFetch,
      execImpl: (cmd, args) => { executed.push(`${cmd} ${args.join(' ')}`) },
    })
    expect(autoRes.triggered).toBe(true)
    expect(autoRes.apply?.applied).toBe(true)
    expect(executed[0]).toContain('@hongmaple0820/scale-engine@0.59.0')
  })

  it('checks GitHub Releases source and installs verified offline ZIP archives cleanly', async () => {
    const {
      computeSha256Hex,
      createZipBuffer,
      installFromOfflineArchive,
    } = await import('../../src/index.js')

    const ghFetch: typeof fetch = async () => new Response(JSON.stringify([
      {
        tag_name: 'v0.60.0',
        prerelease: false,
        draft: false,
        html_url: 'https://github.com/hongmaple0820/scale-engine/releases/tag/v0.60.0',
        assets: [
          {
            name: 'scale-engine-v0.60.0-all-agents-offline.zip',
            browser_download_url: 'https://example.invalid/scale-engine-v0.60.0-all-agents-offline.zip',
            size: 12345,
          },
        ],
      },
    ]), { status: 200 })

    const ghCheck = await checkScaleEngineUpdate({
      homeDir: tmpHome,
      packageRoot: fakePkgRoot,
      source: 'github-release',
      force: true,
      fetchImpl: ghFetch,
    })
    expect(ghCheck.ok).toBe(true)
    expect(ghCheck.source).toBe('github-release')
    expect(ghCheck.latestVersion).toBe('0.60.0')
    expect(ghCheck.updateAvailable).toBe(true)
    expect(ghCheck.assets?.[0]?.name).toContain('all-agents-offline.zip')

    const zipBuf = createZipBuffer([
      { name: 'plugin.json', data: JSON.stringify({ name: 'scale-engine', version: '0.60.0' }) },
      { name: 'mcp_config.json', data: JSON.stringify({ mcpServers: { scale: { command: 'node', args: ['${PLUGIN_ROOT}/bin/scale-mcp.mjs'] } } }) },
      { name: 'bin/scale-mcp.mjs', data: '#!/usr/bin/env node\n' },
    ])
    const zipPath = join(tmpHome, 'scale-engine-v0.60.0-antigravity-plugin.zip')
    writeFileSync(zipPath, zipBuf)
    const actualSha = computeSha256Hex(zipBuf)

    expect(() => installFromOfflineArchive({
      archivePath: zipPath,
      expectedSha256: '0'.repeat(64),
      homeDir: tmpHome,
      dryRun: false,
    })).toThrow(/SHA-256/)

    const preview = installFromOfflineArchive({
      archivePath: zipPath,
      expectedSha256: actualSha,
      homeDir: tmpHome,
      dryRun: true,
    })
    expect(preview.checksumVerified).toBe(true)
    expect(preview.archiveKind).toBe('antigravity-plugin')
    expect(preview.targetAgents).toEqual(['antigravity'])

    const installed = installFromOfflineArchive({
      archivePath: zipPath,
      expectedSha256: actualSha,
      homeDir: tmpHome,
      dryRun: false,
    })
    expect(installed.ok).toBe(true)
    expect(installed.installedFiles).toBe(3)
    expect(existsSync(join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine', 'mcp_config.json'))).toBe(true)
  })
})
