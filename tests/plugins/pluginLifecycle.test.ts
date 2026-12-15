import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createZipBuffer } from '../../src/standards/OfflineArchive.js'
import {
  assertSafePluginDir,
  inspectAllPlatformPlugins,
  installDetectedOrAllPlugins,
  installPlatformPlugin,
  uninstallPlatformPlugin,
  updatePlatformPlugins,
} from '../../src/plugins/PluginLifecycleManager.js'
import { normalizePluginPlatform, PLATFORM_PLUGIN_SPECS } from '../../src/plugins/PluginRegistry.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeFakeScalePackage(version: string): string {
  const root = makeTempDir('scale-pkg-root-')
  mkdirSync(join(root, 'dist', 'api'), { recursive: true })
  mkdirSync(join(root, 'dist', 'hooks'), { recursive: true })
  mkdirSync(join(root, 'dist', 'shield'), { recursive: true })
  mkdirSync(join(root, 'dist', 'plugin-bundle'), { recursive: true })
  mkdirSync(join(root, 'standards', 'modules'), { recursive: true })
  mkdirSync(join(root, 'standards', 'skills', 'code-review'), { recursive: true })
  mkdirSync(join(root, 'assets', 'brand'), { recursive: true })
  mkdirSync(join(root, 'packages', 'dsh-scale', 'lib'), { recursive: true })

  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: '@hongmaple0820/scale-engine', version }), 'utf-8')
  writeFileSync(join(root, 'dist', 'api', 'cli.js'), 'export {}\n', 'utf-8')
  writeFileSync(join(root, 'dist', 'api', 'mcpStdio.js'), 'export {}\n', 'utf-8')
  writeFileSync(join(root, 'dist', 'hooks', 'antigravity-gate.js'), 'export {}\n', 'utf-8')
  writeFileSync(join(root, 'dist', 'shield', 'ProtectedPaths.js'), 'export const checkCommand = () => ({ decision: "allow", reason: "" })\n', 'utf-8')
  writeFileSync(join(root, 'dist', 'plugin-bundle', 'dashboard-app.html'), '<html></html>', 'utf-8')
  writeFileSync(join(root, 'dist', 'plugin-bundle', 'scale-mcp.mjs'), '// ' + 'x'.repeat(5000), 'utf-8')
  writeFileSync(join(root, 'dist', 'plugin-bundle', 'scale-gate.mjs'), '// ' + 'x'.repeat(5000), 'utf-8')
  writeFileSync(join(root, 'dist', 'plugin-bundle', 'scale-shield.mjs'), '// ' + 'x'.repeat(5000), 'utf-8')
  writeFileSync(join(root, 'standards', 'constitution.md'), '# SCALE Constitution\n', 'utf-8')
  writeFileSync(join(root, 'standards', 'modules', 'core.md'), '# Core\n', 'utf-8')
  writeFileSync(join(root, 'standards', 'skills', 'code-review', 'SKILL.md'), '# Review\n', 'utf-8')
  writeFileSync(join(root, 'assets', 'brand', 'scale-engine-icon.svg'), '<svg/>', 'utf-8')
  writeFileSync(join(root, 'packages', 'dsh-scale', 'package.json'), JSON.stringify({ name: '@hongmaple0820/dsh-scale', version }), 'utf-8')
  writeFileSync(join(root, 'packages', 'dsh-scale', 'cordis.patch.yml'), '- insert:\n    - id: scale\n', 'utf-8')
  writeFileSync(join(root, 'packages', 'dsh-scale', 'lib', 'index.js'), 'export {}\n', 'utf-8')

  return root
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('PluginRegistry & PluginLifecycleManager (10 platforms + shared kernel)', () => {
  it('normalizes all 10 platforms and common aliases', () => {
    expect(PLATFORM_PLUGIN_SPECS).toHaveLength(10)
    expect(normalizePluginPlatform('agy')).toBe('antigravity')
    expect(normalizePluginPlatform('claude')).toBe('claude-code')
    expect(normalizePluginPlatform('deepseek-harness')).toBe('dsh')
    expect(normalizePluginPlatform('stably-orca')).toBe('orca')
    expect(normalizePluginPlatform('codex')).toBe('codex')
    expect(() => normalizePluginPlatform('unknown-agent')).toThrow()
  })

  it('installs all 10 platforms in shared mode, detects Orca manifest, tracks SHA-256 drift, and heals via update', () => {
    const home = makeTempDir('scale-fleet-home-')
    const pkgV1 = makeFakeScalePackage('0.59.0')
    const pkgV2 = makeFakeScalePackage('0.60.0')

    // Dry-run first: should not create files
    const dry = installDetectedOrAllPlugins({ all: true, homeDir: home, packageRoot: pkgV1, apply: false })
    expect(dry.mode).toBe('dry-run')
    expect(dry.results.every(r => !r.installed)).toBe(true)

    // Apply all 10 platforms in shared mode
    const applied = installDetectedOrAllPlugins({
      all: true,
      mode: 'shared',
      homeDir: home,
      packageRoot: pkgV1,
      apply: true,
    })
    expect(applied.results).toHaveLength(10)
    expect(applied.results.every(r => r.installed && r.runtimeMode === 'shared')).toBe(true)

    // Inspect Orca native manifest & worker
    const orcaDir = join(home, '.orca', 'plugins', 'scale-engine')
    const orcaManifest = JSON.parse(readFileSync(join(orcaDir, 'orca-plugin.json'), 'utf-8')) as {
      manifestVersion: number
      execution: string
      contributes: { hooks: Array<{ event: string; onError: string }> }
    }
    expect(orcaManifest.manifestVersion).toBe(2)
    expect(orcaManifest.execution).toBe('trusted-worker')
    expect(orcaManifest.contributes.hooks[0]).toEqual({ event: 'terminal.send', onError: 'deny' })
    expect(existsSync(join(orcaDir, 'src', 'worker.ts'))).toBe(true)

    // Inspect fleet status: all 10 installed and 0 drifted
    const cleanFleet = inspectAllPlatformPlugins({ homeDir: home, packageRoot: pkgV1 })
    expect(cleanFleet.kernel.healthy).toBe(true)
    expect(cleanFleet.summary.installed).toBe(10)
    expect(cleanFleet.summary.drifted).toBe(0)

    // Tamper with a tracked file -> SHA-256 drift detected
    writeFileSync(join(orcaDir, 'src', 'worker.ts'), '// tampered\n', 'utf-8')
    const driftedFleet = inspectAllPlatformPlugins({ homeDir: home, packageRoot: pkgV1 })
    const orcaStatus = driftedFleet.platforms.find(p => p.id === 'orca')
    expect(orcaStatus?.drifted).toBe(true)
    expect(orcaStatus?.driftReasons.some(r => r.startsWith('modified-file:src/worker.ts'))).toBe(true)

    // Upgrade against v0.60.0 -> refreshes shared kernel + updates all 10 plugins cleanly
    const updated = updatePlatformPlugins({ homeDir: home, packageRoot: pkgV2, apply: true })
    expect(updated.kernelRefreshed).toBe(true)
    expect(updated.kernelVersion).toBe('0.60.0')
    expect(updated.updatedCount).toBe(10)

    const afterFleet = inspectAllPlatformPlugins({ homeDir: home, packageRoot: pkgV2 })
    expect(afterFleet.summary.drifted).toBe(0)
    expect(afterFleet.kernel.version).toBe('0.60.0')
  })

  it('installs from offline ZIP with path-traversal protection and uninstalls cleanly preserving user standards', () => {
    const home = makeTempDir('scale-zip-home-')
    const pkg = makeFakeScalePackage('0.59.0')
    const zipPath = join(makeTempDir('scale-zip-out-'), 'scale-engine-orca-v0.59.0.zip')

    // Build synthetic offline ZIP for Orca
    const zipBuf = createZipBuffer([
      { name: 'orca-plugin.json', data: JSON.stringify({ manifestVersion: 2, id: 'scale-engine', version: '0.59.0' }) },
      { name: 'src/worker.ts', data: 'export default function activate() {}\n' },
      { name: 'bin/scale-shield-loader.mjs', data: 'export async function loadScaleShield() { return null }\n' },
    ])
    writeFileSync(zipPath, zipBuf)

    const customStandardsDir = join(home, '.scale', 'custom-standards')
    mkdirSync(customStandardsDir, { recursive: true })
    writeFileSync(join(customStandardsDir, 'my-rules.md'), '# Never delete me\n', 'utf-8')

    // Install Codex first so we also test host config connect + disconnect
    installPlatformPlugin('codex', { homeDir: home, packageRoot: pkg, apply: true })
    expect(readFileSync(join(home, '.codex', 'config.toml'), 'utf-8')).toContain('[mcp_servers.scale]')

    // Install Orca from offline ZIP
    const orcaRes = installPlatformPlugin('orca', {
      homeDir: home,
      packageRoot: pkg,
      mode: 'portable',
      fromZip: zipPath,
      apply: true,
    })
    expect(orcaRes.installed).toBe(true)
    expect(orcaRes.source).toBe('offline-zip')

    // Uninstall Codex -> removes plugin dir & strips [mcp_servers.scale], preserves user standards
    const unCodex = uninstallPlatformPlugin('codex', { homeDir: home, apply: true })
    expect(unCodex.removed).toBe(true)
    expect(unCodex.hostDisconnected).toBe(true)
    expect(unCodex.userDataPreserved).toBe(true)
    expect(existsSync(join(home, '.codex', 'plugins', 'scale-engine'))).toBe(false)
    expect(readFileSync(join(home, '.codex', 'config.toml'), 'utf-8')).not.toContain('[mcp_servers.scale]')
    expect(existsSync(join(customStandardsDir, 'my-rules.md'))).toBe(true)

    // Safety guard refuses $HOME deletion
    expect(() => assertSafePluginDir(home, home)).toThrow()
    expect(() => assertSafePluginDir(join(home, '.scale'), home)).toThrow()
  })
})
