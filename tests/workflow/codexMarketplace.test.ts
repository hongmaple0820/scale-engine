import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { scaffoldCodexPluginBundle } from '../../src/adapters/AgentPluginManifest.js'
import { safeRmSync } from '../helpers/fs.js'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

describe('Codex native plugin marketplace & manifest (openai/plugins spec)', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) safeRmSync(dir)
  })

  it('ships valid .agents/plugins/marketplace.json and .codex-plugin/plugin.json synced with package.json', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string }
    const marketplacePath = join(REPO_ROOT, '.agents', 'plugins', 'marketplace.json')
    const pluginPath = join(REPO_ROOT, '.codex-plugin', 'plugin.json')

    expect(existsSync(marketplacePath)).toBe(true)
    expect(existsSync(pluginPath)).toBe(true)

    const marketplace = JSON.parse(readFileSync(marketplacePath, 'utf8')) as {
      name: string
      interface?: { displayName?: string }
      plugins: Array<{
        name: string
        source: { source: string; path: string }
        policy: { installation: string; authentication: string }
        category: string
      }>
    }

    expect(marketplace.name).toBe('scale-engine')
    expect(marketplace.interface?.displayName).toBe('SCALE Engine')
    expect(marketplace.plugins).toHaveLength(1)
    const entry = marketplace.plugins[0]!
    expect(entry.name).toBe('scale-engine')
    expect(entry.source.source).toBe('local')
    expect(entry.policy.installation).toBe('AVAILABLE')
    expect(entry.policy.authentication).toBe('ON_INSTALL')
    expect(entry.category).toBe('Developer Tools')

    const resolvedPluginDir = resolve(REPO_ROOT, entry.source.path)
    expect(existsSync(join(resolvedPluginDir, '.codex-plugin', 'plugin.json'))).toBe(true)

    const manifest = JSON.parse(readFileSync(pluginPath, 'utf8')) as {
      name: string
      version: string
      description: string
      license: string
      skills: string
      interface: {
        displayName: string
        shortDescription: string
        developerName: string
        category: string
        capabilities: string[]
        defaultPrompt: string[]
      }
    }
    expect(manifest.name).toBe('scale-engine')
    expect(manifest.version).toBe(pkg.version)
    expect(manifest.license).toBe('SEE LICENSE IN LICENSE')
    expect(existsSync(resolve(resolvedPluginDir, manifest.skills))).toBe(true)
    expect(manifest.interface.shortDescription.length).toBeGreaterThan(0)
    expect(manifest.interface.shortDescription.length).toBeLessThanOrEqual(30)
    expect(manifest.interface.capabilities.length).toBeGreaterThan(0)
    expect(manifest.interface.defaultPrompt.length).toBeGreaterThan(0)
  })

  it('scaffoldCodexPluginBundle emits openai/plugins manifest and camelCase .mcp.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'scale-codex-bundle-'))
    const fakePkg = mkdtempSync(join(tmpdir(), 'scale-codex-pkg-'))
    tempDirs.push(dir, fakePkg)

    mkdirSync(join(fakePkg, 'dist', 'api'), { recursive: true })
    mkdirSync(join(fakePkg, 'dist', 'hooks'), { recursive: true })
    mkdirSync(join(fakePkg, 'dist', 'shield'), { recursive: true })
    writeFileSync(join(fakePkg, 'dist', 'api', 'mcpStdio.js'), '// mcp\n')
    writeFileSync(join(fakePkg, 'dist', 'hooks', 'antigravity-gate.js'), '// gate\n')
    writeFileSync(join(fakePkg, 'dist', 'shield', 'ProtectedPaths.js'), '// shield\n')

    scaffoldCodexPluginBundle(dir, {
      packageRoot: fakePkg,
      version: '0.63.0',
      portable: true,
      runtimeMode: 'shared',
    })

    const manifest = JSON.parse(readFileSync(join(dir, '.codex-plugin', 'plugin.json'), 'utf8')) as {
      name: string
      version: string
      skills: string
      mcpServers: string
      interface: { shortDescription: string; displayName: string }
    }
    expect(manifest.name).toBe('scale-engine')
    expect(manifest.version).toBe('0.63.0')
    expect(manifest.skills).toBe('./skills/')
    expect(manifest.mcpServers).toBe('./.mcp.json')
    expect(manifest.interface.displayName).toBe('SCALE Engine')
    expect(manifest.interface.shortDescription.length).toBeLessThanOrEqual(30)

    const dotMcp = JSON.parse(readFileSync(join(dir, '.mcp.json'), 'utf8')) as { mcpServers?: Record<string, unknown> }
    expect(dotMcp.mcpServers).toBeDefined()
    expect(existsSync(join(dir, 'mcp.json'))).toBe(true)
  })
})
