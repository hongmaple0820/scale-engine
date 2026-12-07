import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  copyBundledRuntimeIntoPlugin,
  resolveBundledRuntimeFiles,
  scaffoldAntigravityPluginBundle,
} from '../../src/adapters/AgentPluginManifest.js'
import { buildAntigravityHooksPayload } from '../../src/adapters/AntigravityAdapter.js'

let tmpRoot: string

describe('Antigravity plugin self-clobber guard & PreToolUse fail-open', () => {
  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), `scale-clobber-${Date.now()}-`))
  })

  afterEach(() => {
    if (existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('recognizes existing plugin bin standalone bundles (>4KB) and never overwrites them with thin wrappers', () => {
    const pluginDir = join(tmpRoot, 'scale-engine')
    const binDir = join(pluginDir, 'bin')
    mkdirSync(join(pluginDir, 'standards'), { recursive: true })
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(pluginDir, 'standards', 'constitution.md'), '# SCALE\n', 'utf-8')

    const largeBundle = `#!/usr/bin/env node\n// ${'x'.repeat(6000)}\nconsole.log('standalone-ok')\n`
    writeFileSync(join(binDir, 'scale-gate.mjs'), largeBundle, 'utf-8')
    writeFileSync(join(binDir, 'scale-mcp.mjs'), largeBundle, 'utf-8')

    // Self-referential sync (packageRoot === targetDir)
    const runtime = resolveBundledRuntimeFiles(pluginDir)
    expect(runtime.hasBundledGate).toBe(true)
    expect(runtime.hasBundledMcp).toBe(true)

    scaffoldAntigravityPluginBundle(pluginDir, {
      packageRoot: pluginDir,
      version: '0.58.0',
      ruleContent: '# rules',
      localRuleContent: '# local',
    })

    const gateAfter = readFileSync(join(binDir, 'scale-gate.mjs'), 'utf-8')
    const mcpAfter = readFileSync(join(binDir, 'scale-mcp.mjs'), 'utf-8')
    expect(gateAfter.length).toBeGreaterThan(4096)
    expect(mcpAfter.length).toBeGreaterThan(4096)
    expect(gateAfter).toContain('standalone-ok')
  })

  it('emits {"decision":"allow"} from thin PreToolUse gate wrapper when target dist file is missing', () => {
    const pkgDir = join(tmpRoot, 'empty-pkg')
    const targetDir = join(tmpRoot, 'target-plugin')
    mkdirSync(pkgDir, { recursive: true })

    const copied = copyBundledRuntimeIntoPlugin(pkgDir, targetDir)
    expect(copied.standalone).toBe(false)

    const out = execFileSync(process.execPath, [copied.gatePath, '--event', 'PreToolUse'], {
      encoding: 'utf-8',
      input: '{}',
    })
    expect(JSON.parse(out.trim())).toEqual({ decision: 'allow' })
  })

  it('uses >= 15s hook timeouts on Antigravity PreToolUse/SessionStart to avoid spurious Windows timeouts', () => {
    const hooks = buildAntigravityHooksPayload(e => `node scale-gate.mjs --event ${e}`)
    expect(hooks.SessionStart[0].timeout).toBeGreaterThanOrEqual(15)
    expect(hooks.PreToolUse[0].hooks[0].timeout).toBeGreaterThanOrEqual(15)
    expect(hooks.Stop[0].timeout).toBeGreaterThanOrEqual(20)
  })
})
