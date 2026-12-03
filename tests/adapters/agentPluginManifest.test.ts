import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildClaudePluginManifest,
  buildCodexMcpTomlBlock,
  buildMcpJsonPayload,
  buildOpenCodeMcpServerEntry,
  buildScaleMcpServerEntry,
  mergeCodexMcpToml,
  mergeMcpJsonFile,
  mergeOpenCodeMcpConfig,
  scaffoldAntigravityPluginBundle,
  scaffoldClaudePluginBundle,
  scaffoldMagpieLibraryPluginBundle,
  scaffoldOpenCodeShieldPlugin,
  scaffoldZCodePluginBundle,
  stripJsoncComments,
} from '../../src/adapters/AgentPluginManifest.js'

let tmpDir: string

describe('AgentPluginManifest builders and scaffolds', () => {
  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'scale-plugin-manifest-'))
  })

  afterEach(() => {
    if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
  })

  it('builds consistent stdio MCP server entry and Claude plugin manifest', () => {
    const entry = buildScaleMcpServerEntry('F:/maple/scale-engine')
    expect(entry.command).toBe('node')
    expect(entry.args[0]).toContain('dist/api/mcpStdio.js')
    expect(entry.env.SCALE_DIR).toBe('.scale')

    const manifest = buildClaudePluginManifest({ packageRoot: 'F:/maple/scale-engine', version: '0.58.0' })
    expect(manifest.name).toBe('scale-engine')
    expect(manifest.hooks).toBe('./hooks/hooks.json')
    expect(manifest.mcpServers).toBe('./.mcp.json')
    expect(manifest.ui.protocol).toBe('mcp-apps-sep-1865')
    expect(manifest.ui.resourceUri).toBe('ui://scale/dashboard.html')
  })

  it('merges mcp.json idempotently while preserving existing MCP servers and failing safe on bad JSON', () => {
    const mcpPath = join(tmpDir, 'mcp.json')
    writeFileSync(mcpPath, JSON.stringify({ mcpServers: { github: { command: 'gh' } }, custom: 1 }, null, 2), 'utf-8')
    expect(mergeMcpJsonFile(mcpPath, 'F:/maple/scale-engine')).toBe(true)
    const updated = JSON.parse(readFileSync(mcpPath, 'utf-8')) as {
      mcpServers: Record<string, unknown>
      custom: number
    }
    expect(updated.custom).toBe(1)
    expect(updated.mcpServers.github).toEqual({ command: 'gh' })
    expect(updated.mcpServers.scale).toEqual(buildMcpJsonPayload('F:/maple/scale-engine').mcpServers.scale)

    const badPath = join(tmpDir, 'bad-mcp.json')
    writeFileSync(badPath, '{not valid json', 'utf-8')
    expect(mergeMcpJsonFile(badPath, 'F:/maple/scale-engine')).toBe(false)
    expect(readFileSync(badPath, 'utf-8')).toBe('{not valid json')
  })

  it('merges Codex TOML [mcp_servers.scale] idempotently and respects hand-written config', () => {
    const base = 'model = "o4-mini"\n'
    const once = mergeCodexMcpToml(base, 'F:/maple/scale-engine')
    expect(once).toContain('model = "o4-mini"')
    expect(once).toContain(buildCodexMcpTomlBlock('F:/maple/scale-engine'))
    const twice = mergeCodexMcpToml(once, 'F:/maple/scale-engine')
    expect(twice.match(/# SCALE-MCP:BEGIN/g)?.length).toBe(1)

    const handWritten = '[mcp_servers.scale]\ncommand = "custom-scale"\n'
    expect(mergeCodexMcpToml(handWritten, 'F:/maple/scale-engine')).toBe(handWritten)
  })

  it('scaffolds complete Claude Code and ZCode plugin bundles with skills', () => {
    const brandSrc = join(tmpDir, 'assets', 'brand')
    mkdirSync(brandSrc, { recursive: true })
    writeFileSync(join(brandSrc, 'scale-engine-icon.svg'), '<svg/>', 'utf-8')
    const skillsSrc = join(tmpDir, 'skills-src')
    mkdirSync(join(skillsSrc, 'requirement-fidelity'), { recursive: true })
    writeFileSync(join(skillsSrc, 'requirement-fidelity', 'SKILL.md'), '# fidelity\n', 'utf-8')

    const claudeBundle = join(tmpDir, 'claude-bundle')
    scaffoldClaudePluginBundle(claudeBundle, {
      packageRoot: tmpDir,
      version: '0.58.0',
      skillsSourceDir: skillsSrc,
    })
    expect(existsSync(join(claudeBundle, '.claude-plugin', 'plugin.json'))).toBe(true)
    expect(existsSync(join(claudeBundle, '.mcp.json'))).toBe(true)
    expect(existsSync(join(claudeBundle, 'hooks', 'hooks.json'))).toBe(true)
    expect(existsSync(join(claudeBundle, 'skills', 'requirement-fidelity', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(claudeBundle, 'assets', 'brand', 'scale-engine-icon.svg'))).toBe(true)

    const zcodeBundle = join(tmpDir, 'zcode-bundle')
    scaffoldZCodePluginBundle(zcodeBundle, {
      packageRoot: tmpDir,
      version: '0.58.0',
      skillsSourceDir: skillsSrc,
    })
    expect(existsSync(join(zcodeBundle, '.zcode-plugin', 'plugin.json'))).toBe(true)
    expect(existsSync(join(zcodeBundle, '.mcp.json'))).toBe(true)
    expect(existsSync(join(zcodeBundle, 'skills', 'requirement-fidelity', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(zcodeBundle, 'assets', 'brand', 'scale-engine-icon.svg'))).toBe(true)
  })

  it('strips JSONC comments safely while preserving URLs and merges opencode.jsonc cleanly', () => {
    const rawJsonc = `{
      // line comment before URL
      "mcp": {
        "calc": { "type": "remote", "url": "http://127.0.0.1:3425/mcp/magpie/tools/calc", "enabled": true }, /* block comment */
      },
    }`
    const parsed = JSON.parse(stripJsoncComments(rawJsonc)) as { mcp: Record<string, { url?: string }> }
    expect(parsed.mcp.calc.url).toBe('http://127.0.0.1:3425/mcp/magpie/tools/calc')

    const opencodeDir = join(tmpDir, 'opencode')
    mkdirSync(opencodeDir, { recursive: true })
    writeFileSync(join(opencodeDir, 'opencode.jsonc'), rawJsonc, 'utf-8')
    const res = mergeOpenCodeMcpConfig(opencodeDir, process.cwd())
    expect(res.updated).toBe(true)
    expect(res.configPath).toBe(join(opencodeDir, 'opencode.jsonc'))
    const merged = JSON.parse(readFileSync(res.configPath, 'utf-8')) as {
      mcp: Record<string, unknown>
    }
    expect(merged.mcp.calc).toBeDefined()
    expect(merged.mcp.scale).toEqual(buildOpenCodeMcpServerEntry(process.cwd()))

    const brokenDir = join(tmpDir, 'opencode-broken')
    mkdirSync(brokenDir, { recursive: true })
    writeFileSync(join(brokenDir, 'opencode.json'), '{broken', 'utf-8')
    const failRes = mergeOpenCodeMcpConfig(brokenDir, process.cwd())
    expect(failRes.updated).toBe(false)
    expect(readFileSync(join(brokenDir, 'opencode.json'), 'utf-8')).toBe('{broken')
  })

  it('scaffolds an executable OpenCode Shield plugin that blocks rm -rf / and allows safe commands', async () => {
    const pluginPath = scaffoldOpenCodeShieldPlugin(join(tmpDir, 'opencode-plugins'), process.cwd())
    expect(existsSync(pluginPath)).toBe(true)
    const mod = (await import(pathToFileURL(pluginPath).href)) as {
      ScaleShieldPlugin: (ctx: { directory: string }) => Promise<{
        'tool.execute.before': (input: Record<string, unknown>, output: Record<string, unknown>) => Promise<void>
      }>
    }
    const hooks = await mod.ScaleShieldPlugin({ directory: tmpDir })
    await expect(
      hooks['tool.execute.before']({ tool: 'bash' }, { args: { command: 'rm -rf /' } }),
    ).rejects.toThrow(/\[SCALE Shield\]/)
    await expect(
      hooks['tool.execute.before']({ tool: 'bash' }, { args: { command: 'echo ok' } }),
    ).resolves.toBeUndefined()
  })

  it('scaffolds Magpie library plugin bundle with magpie-import.json without touching library.json', () => {
    const bundleDir = join(tmpDir, 'magpie-bundle')
    const res = scaffoldMagpieLibraryPluginBundle(bundleDir, {
      packageRoot: process.cwd(),
      version: '0.58.0',
    })
    expect(existsSync(join(bundleDir, '.claude-plugin', 'plugin.json'))).toBe(true)
    expect(existsSync(join(bundleDir, '.mcp.json'))).toBe(true)
    expect(existsSync(join(bundleDir, 'hooks', 'hooks.json'))).toBe(true)
    expect(existsSync(join(bundleDir, 'magpie-import.json'))).toBe(true)
    expect(res.importCommand).toContain('library plugin import')
    expect(existsSync(join(tmpDir, 'library.json'))).toBe(false)
  })

  it('scaffolds portable Antigravity bundle and Claude marketplace.json', () => {
    const agyPortable = join(tmpDir, 'agy-portable')
    scaffoldAntigravityPluginBundle(agyPortable, {
      packageRoot: process.cwd(),
      version: '0.58.0',
      portable: true,
    })
    expect(existsSync(join(agyPortable, 'plugin.json'))).toBe(true)
    expect(existsSync(join(agyPortable, 'mcp_config.json'))).toBe(true)
    expect(existsSync(join(agyPortable, 'hooks.json'))).toBe(true)
    expect(existsSync(join(agyPortable, 'bin', 'scale-mcp.mjs'))).toBe(true)
    expect(existsSync(join(agyPortable, 'assets', 'logo.svg'))).toBe(true)

    const mcp = JSON.parse(readFileSync(join(agyPortable, 'mcp_config.json'), 'utf-8')) as {
      mcpServers: { scale: { command: string; args: string[] } }
    }
    expect(mcp.mcpServers.scale.command).toBe('node')
    expect(mcp.mcpServers.scale.args[0]).toBe('${PLUGIN_ROOT}/bin/scale-mcp.mjs')

    const claudePortable = join(tmpDir, 'claude-portable')
    scaffoldClaudePluginBundle(claudePortable, {
      packageRoot: process.cwd(),
      version: '0.58.0',
      portable: true,
      includeMarketplace: true,
    })
    expect(existsSync(join(claudePortable, '.claude-plugin', 'marketplace.json'))).toBe(true)
  })
})
