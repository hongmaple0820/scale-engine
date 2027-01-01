import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SUPPORTED_AGENTS } from '../../src/adapters/index.js'
import { AntigravityAdapter } from '../../src/adapters/AntigravityAdapter.js'
import { GLOBAL_AGENT_REGISTRY, describeAgentUiPanel, selectTargetGlobalAgents } from '../../src/adapters/GlobalAgentRegistry.js'
import {
  addOrUpdateCustomRule,
  deleteCustomRule,
  loadStandardsBundle,
  mergeMarkedSection,
  setRuleEnabled,
  syncGlobalStandards,
} from '../../src/standards/GlobalStandardsManager.js'
import {
  listCandidates,
  proposeStandardCandidate,
  reviewCandidate,
  rollbackStandardsByAuditId,
} from '../../src/standards/StandardsEvolution.js'
import {
  evaluateIncrementalDiff,
  evaluatePreToolUse,
  resolveGitBinary,
  runCraftsmanshipHook,
} from '../../src/shield/CraftsmanshipGate.js'
import { safeRmSync } from '../helpers/fs.js'

let TMP_HOME: string
let TMP_PROJ: string

describe('Global Standards, CraftsmanshipGate & Evolution Loop', () => {
  beforeEach(() => {
    TMP_HOME = mkdtempSync(join(tmpdir(), 'scale-std-home-'))
    TMP_PROJ = mkdtempSync(join(tmpdir(), 'scale-std-proj-'))
  })

  afterEach(() => {
    safeRmSync(TMP_HOME)
    safeRmSync(TMP_PROJ)
  })

  it('covers all 24 AgentPlatforms in GlobalAgentRegistry plus codebuddy', () => {
    const ids = new Set(GLOBAL_AGENT_REGISTRY.map(entry => entry.id))
    for (const platform of SUPPORTED_AGENTS) {
      expect(ids.has(platform)).toBe(true)
    }
    expect(ids.has('warp')).toBe(true)
    expect(ids.has('codebuddy')).toBe(true)
    expect(selectTargetGlobalAgents({ all: true, homeDir: TMP_HOME }).length).toBe(GLOBAL_AGENT_REGISTRY.length)
  })

  it('syncs idempotently across detected agents, preserves @RTK.md, and scaffolds Antigravity native plugin', () => {
    mkdirSync(join(TMP_HOME, '.gemini', 'config'), { recursive: true })
    mkdirSync(join(TMP_HOME, '.claude'), { recursive: true })
    writeFileSync(join(TMP_HOME, '.claude', 'CLAUDE.md'), '@RTK.md\n', 'utf-8')
    writeFileSync(
      join(TMP_HOME, '.claude', 'settings.json'),
      JSON.stringify({ permissions: { allow: ['Read(//tmp/**)'] } }, null, 2),
      'utf-8',
    )

    const report = syncGlobalStandards({ homeDir: TMP_HOME })
    expect(report.ok).toBe(true)
    expect(report.syncedCount).toBe(3)
    expect(report.targets.map(t => t.id)).toEqual(expect.arrayContaining(['antigravity', 'gemini', 'claude-code']))

    const claudeEntry = readFileSync(join(TMP_HOME, '.claude', 'CLAUDE.md'), 'utf-8')
    expect(claudeEntry).toContain('@RTK.md')
    expect(claudeEntry).toContain('@SCALE_STANDARDS.md')

    const pluginDir = join(TMP_HOME, '.gemini', 'config', 'plugins', 'scale-engine')
    expect(existsSync(join(pluginDir, 'plugin.json'))).toBe(true)
    expect(existsSync(join(pluginDir, 'mcp_config.json'))).toBe(true)
    expect(existsSync(join(pluginDir, 'hooks.json'))).toBe(true)
    expect(existsSync(join(pluginDir, 'assets', 'logo.svg'))).toBe(true)
    expect(existsSync(join(pluginDir, 'bin', 'scale-mcp.mjs'))).toBe(true)
    expect(existsSync(join(pluginDir, 'bin', 'scale-gate.mjs'))).toBe(true)
    expect(existsSync(join(pluginDir, 'rules', 'AGENTS.md'))).toBe(true)
    expect(existsSync(join(pluginDir, 'rules', 'AGENTS.local.md'))).toBe(true)
    expect(existsSync(join(pluginDir, 'skills', 'requirement-fidelity', 'SKILL.md'))).toBe(true)

    const pluginManifest = JSON.parse(readFileSync(join(pluginDir, 'plugin.json'), 'utf-8')) as {
      logo?: string
      license?: string
      suggestedPrompts?: string[]
    }
    expect(pluginManifest.logo).toBe('assets/logo.svg')
    expect(pluginManifest.license).toBeUndefined()
    expect(pluginManifest.suggestedPrompts).toHaveLength(3)

    const mcpConfig = JSON.parse(readFileSync(join(pluginDir, 'mcp_config.json'), 'utf-8')) as {
      mcpServers?: { scale?: { args?: string[] } }
    }
    expect(mcpConfig.mcpServers?.scale?.args?.[0]).toBe('${PLUGIN_ROOT}/bin/scale-mcp.mjs')

    const agentsMd = readFileSync(join(pluginDir, 'rules', 'AGENTS.md'), 'utf-8')
    expect(agentsMd.startsWith('---\ntrigger: always_on\n---')).toBe(true)
    expect(Buffer.byteLength(agentsMd, 'utf-8')).toBeLessThan(6500)

    const hooksJson = JSON.parse(readFileSync(join(pluginDir, 'hooks.json'), 'utf-8')) as Record<string, unknown>
    expect(hooksJson['scale-engine-governance']).toBeDefined()
    expect(existsSync(join(pluginDir, 'sidecars'))).toBe(false)

    // Idempotent section merge should not duplicate markers
    const mergedTwice = mergeMarkedSection(mergeMarkedSection('existing rule', 'A'), 'B')
    expect(mergedTwice.match(/SCALE-STANDARDS:BEGIN/g)?.length).toBe(1)
    expect(mergedTwice).toContain('existing rule')
    expect(mergedTwice).toContain('B')
    expect(mergedTwice).not.toContain('\nA\n')
  })

  it('enables scale-engine plugin and cleans stale sidecar entry in Antigravity config.json without overwriting existing entries', () => {
    const agyConfigDir = join(TMP_HOME, '.gemini', 'config')
    mkdirSync(agyConfigDir, { recursive: true })
    writeFileSync(
      join(agyConfigDir, 'config.json'),
      JSON.stringify({
        plugins: {
          'obsidian-prism': { enabled: true },
        },
        sidecars: {
          'obsidian-prism/daemon': { projectId: 'p-1', schemaVersion: 1 },
          'scale-engine/dashboard': { enabled: true },
        },
        userSettings: { permissionPreset: 'TURBO' },
      }, null, 2),
      'utf-8',
    )

    syncGlobalStandards({ homeDir: TMP_HOME, agents: ['antigravity'] })
    const updated = JSON.parse(readFileSync(join(agyConfigDir, 'config.json'), 'utf-8')) as {
      plugins: Record<string, { enabled?: boolean }>
      sidecars: Record<string, { enabled?: boolean; projectId?: string }>
      userSettings: Record<string, string>
    }
    expect(updated.plugins['obsidian-prism']?.enabled).toBe(true)
    expect(updated.plugins['scale-engine']?.enabled).toBe(true)
    expect(updated.sidecars['obsidian-prism/daemon']?.projectId).toBe('p-1')
    expect(updated.sidecars['scale-engine/dashboard']).toBeUndefined()
    expect(updated.userSettings.permissionPreset).toBe('TURBO')
  })

  it('produces valid Antigravity hooks.json contract in AntigravityAdapter', () => {
    const adapter = new AntigravityAdapter()
    const hooksFile = adapter.generateAntigravityHooksFile()
    const gov = hooksFile['scale-engine-governance']
    expect(Array.isArray(gov.SessionStart)).toBe(true)
    expect(Array.isArray(gov.Stop)).toBe(true)
    expect(Array.isArray(gov.PreToolUse)).toBe(true)
    expect(gov.PreToolUse?.[0]?.matcher).toContain('run_command')
  })

  it('blocks temp files in repo and hardcoded secrets on PreToolUse, and triggers 2-hit escape hatch', () => {
    mkdirSync(join(TMP_HOME, '.gemini', 'config'), { recursive: true })
    const payload = {
      conversationId: 'conv-escape-test',
      cwd: TMP_PROJ,
      toolCall: {
        name: 'write_file',
        args: {
          Path: join(TMP_PROJ, '.tmp-fix.py'),
          CodeContent: 'print("hi")\n',
        },
      },
    }

    const first = runCraftsmanshipHook('PreToolUse', payload, { homeDir: TMP_HOME })
    expect(first.decision).toBe('deny')
    expect(String(first.reason)).toContain('方案 A')
    expect(String(first.reason)).toContain('方案 B')

    // Second consecutive hit in same session triggers anti-loop escape hatch (ask user instead of loop)
    const second = runCraftsmanshipHook('PreToolUse', payload, { homeDir: TMP_HOME })
    expect(second.decision).toBe('ask')
    expect(String(second.reason)).toContain('防死循环逃生舱')

    // Secret detection
    const secretFindings = evaluatePreToolUse(
      {
        cwd: TMP_PROJ,
        toolCall: {
          name: 'write_file',
          args: {
            Path: join(TMP_PROJ, 'config.ts'),
            CodeContent: 'const apiKey = "sk-live-secret-token-1234567890"\n',
          },
        },
      },
      { homeDir: TMP_HOME, projectDir: TMP_PROJ },
    )
    expect(secretFindings.some(f => f.ruleId === 'security-hardcoded-secret')).toBe(true)
  })

  it('detects unsolicited form-hint, hardcoded business value, and missing JSDoc in incremental git diff', () => {
    const gitBin = resolveGitBinary()
    if (!gitBin) return

    execFileSync(gitBin, ['init'], { cwd: TMP_PROJ, stdio: 'ignore' })
    execFileSync(gitBin, ['config', 'user.email', 'test@example.com'], { cwd: TMP_PROJ, stdio: 'ignore' })
    execFileSync(gitBin, ['config', 'user.name', 'Tester'], { cwd: TMP_PROJ, stdio: 'ignore' })
    writeFileSync(join(TMP_PROJ, 'README.md'), '# init\n', 'utf-8')
    execFileSync(gitBin, ['add', '.'], { cwd: TMP_PROJ, stdio: 'ignore' })
    execFileSync(gitBin, ['commit', '-m', 'init'], { cwd: TMP_PROJ, stdio: 'ignore' })

    writeFileSync(join(TMP_PROJ, 'Demo.vue'), '<template><div /></template>\n<script setup>\n</script>\n', 'utf-8')
    writeFileSync(join(TMP_PROJ, 'helper.ts'), 'export const placeholder = 1\n', 'utf-8')
    execFileSync(gitBin, ['add', '.'], { cwd: TMP_PROJ, stdio: 'ignore' })
    execFileSync(gitBin, ['commit', '-m', 'baseline'], { cwd: TMP_PROJ, stdio: 'ignore' })

    writeFileSync(
      join(TMP_PROJ, 'Demo.vue'),
      `<template>
  <span class="form-hint">次日 12:00 后出榜，不涉及资金</span>
</template>
<script setup>
const MONTHLY_PRIZE = { 1: 1888, 2: 1388, 3: 888 }
const extra = '¥888~1888'
</script>
`,
      'utf-8',
    )
    writeFileSync(
      join(TMP_PROJ, 'helper.ts'),
      `export const placeholder = 1
export function newUndocumentedApi(y: number) {
  return y * 2
}
`,
      'utf-8',
    )

    const findings = evaluateIncrementalDiff(TMP_PROJ, { homeDir: TMP_HOME })
    const ruleIds = new Set(findings.map(f => f.ruleId))
    expect(ruleIds.has('ui-unsolicited-hint')).toBe(true)
    expect(ruleIds.has('ui-hardcoded-business-value')).toBe(true)
    expect(ruleIds.has('code-missing-doc-comment')).toBe(true)
  })

  it('supports custom rule CRUD, evolution propose -> review -> approve -> rollback without auto-activating unreviewed candidates', () => {
    mkdirSync(join(TMP_HOME, '.gemini', 'config'), { recursive: true })

    addOrUpdateCustomRule(
      {
        id: 'custom-no-todo',
        title: '禁止遗留 FIXME_TEMP',
        category: 'cleanliness',
        severity: 'block',
        guidance: '清理 FIXME_TEMP 标记后再交付',
        pattern: 'FIXME_TEMP',
        enabled: true,
      },
      { homeDir: TMP_HOME },
    )
    expect(loadStandardsBundle({ homeDir: TMP_HOME }).overrides.customRules.length).toBe(1)

    setRuleEnabled('custom-no-todo', false, { homeDir: TMP_HOME })
    expect(loadStandardsBundle({ homeDir: TMP_HOME }).overrides.disabledRules).toContain('custom-no-todo')

    // Propose candidate: must stay pending-review and NOT appear in localMarkdown before review
    const cand = proposeStandardCandidate(
      {
        id: 'cand-ios-date',
        title: 'iOS 日期统一用斜杠解析',
        category: 'uniapp',
        severity: 'block',
        targetLayer: 'custom-markdown',
        proposedRuleText: '禁止直接 new Date("yyyy-MM-dd HH:mm:ss")，必须替换为 /。',
      },
      { homeDir: TMP_HOME },
    )
    expect(listCandidates({ homeDir: TMP_HOME, status: 'pending-review' }).length).toBe(1)
    expect(loadStandardsBundle({ homeDir: TMP_HOME }).localMarkdown).not.toContain('cand-ios-date')

    const reviewed = reviewCandidate(
      cand.id,
      { decision: 'approve', rationale: 'Verified by maintainer', reviewer: 'maple' },
      { homeDir: TMP_HOME },
    )
    expect(reviewed.candidate.status).toBe('approved')
    expect(loadStandardsBundle({ homeDir: TMP_HOME }).localMarkdown).toContain('cand-ios-date')

    // Rollback restores state prior to approval
    rollbackStandardsByAuditId(reviewed.audit.auditId, { homeDir: TMP_HOME })
    expect(loadStandardsBundle({ homeDir: TMP_HOME }).localMarkdown).not.toContain('cand-ios-date')

    const del = deleteCustomRule('custom-no-todo', { homeDir: TMP_HOME })
    expect(del.removed).toBe(true)
  })

  it('assigns uiPanelMode across all agents and syncs Claude Code, ZCode, WorkBuddy, and Codex plugin/MCP configs', () => {
    for (const spec of GLOBAL_AGENT_REGISTRY) {
      const desc = describeAgentUiPanel(spec)
      expect(['antigravity-mcp-app', 'dsh-toolview', 'mcp-app-capable', 'browser-fallback']).toContain(desc.mode)
      expect(desc.openHint.trim().length).toBeGreaterThan(0)
    }
    const byId = new Map(GLOBAL_AGENT_REGISTRY.map(s => [s.id, s]))
    expect(byId.get('workbuddy')?.uiPanelMode).toBe('mcp-app-capable')
    expect(byId.get('codebuddy')?.uiPanelMode).toBe('mcp-app-capable')

    mkdirSync(join(TMP_HOME, '.claude'), { recursive: true })
    mkdirSync(join(TMP_HOME, '.zcode'), { recursive: true })
    mkdirSync(join(TMP_HOME, '.workbuddy'), { recursive: true })
    mkdirSync(join(TMP_HOME, '.codex'), { recursive: true })
    writeFileSync(
      join(TMP_HOME, '.workbuddy', 'mcp.json'),
      JSON.stringify({ mcpServers: { existing: { command: 'demo' } } }, null, 2),
      'utf-8',
    )
    writeFileSync(join(TMP_HOME, '.codex', 'config.toml'), 'model = "o4-mini"\n', 'utf-8')

    const report = syncGlobalStandards({ homeDir: TMP_HOME, agents: ['claude-code', 'zcode', 'workbuddy', 'codex'] })
    expect(report.ok).toBe(true)
    expect(report.targets).toHaveLength(4)

    const claudePluginJson = join(TMP_HOME, '.claude', 'plugins', 'scale-engine', '.claude-plugin', 'plugin.json')
    expect(existsSync(claudePluginJson)).toBe(true)
    expect(existsSync(join(TMP_HOME, '.claude', 'plugins', 'scale-engine', '.mcp.json'))).toBe(true)
    expect(existsSync(join(TMP_HOME, '.claude', 'plugins', 'scale-engine', 'hooks', 'hooks.json'))).toBe(true)

    const zcodeManifestPath = join(TMP_HOME, '.zcode', 'plugins', 'scale-engine', '.zcode-plugin', 'plugin.json')
    expect(existsSync(zcodeManifestPath)).toBe(true)
    expect(existsSync(join(TMP_HOME, '.zcode', 'plugins', 'scale-engine', '.mcp.json'))).toBe(true)
    const manifest = JSON.parse(readFileSync(zcodeManifestPath, 'utf-8')) as {
      mcpServers?: { scale?: { args?: string[] } }
      ui?: { protocol?: string; resourceUri?: string }
    }
    expect(manifest.mcpServers?.scale?.args?.[0]).toContain('bin/scale-mcp.mjs')
    expect(manifest.ui?.protocol).toBe('mcp-apps-sep-1865')
    expect(manifest.ui?.resourceUri).toBe('ui://scale/dashboard.html')

    const wbMcp = JSON.parse(readFileSync(join(TMP_HOME, '.workbuddy', 'mcp.json'), 'utf-8')) as {
      mcpServers: Record<string, unknown>
    }
    expect(wbMcp.mcpServers.existing).toEqual({ command: 'demo' })
    expect(wbMcp.mcpServers.scale).toBeDefined()

    const codexToml = readFileSync(join(TMP_HOME, '.codex', 'config.toml'), 'utf-8')
    expect(codexToml).toContain('model = "o4-mini"')
    expect(codexToml).toContain('[mcp_servers.scale]')
  })

  it('syncs OpenCode MCP + Shield plugin and Magpie Library bundle without writing library.json', () => {
    const byId = new Map(GLOBAL_AGENT_REGISTRY.map(s => [s.id, s]))
    expect(byId.get('magpie')?.uiPanelMode).toBe('mcp-app-capable')

    const opencodeDir = join(TMP_HOME, '.config', 'opencode')
    const magpieDir = join(TMP_HOME, '.config', 'magpie')
    mkdirSync(opencodeDir, { recursive: true })
    mkdirSync(magpieDir, { recursive: true })
    writeFileSync(
      join(opencodeDir, 'opencode.jsonc'),
      `{
        // keep comment and URL
        "mcp": {
          "calc": { "type": "remote", "url": "http://127.0.0.1:3425/mcp/magpie/tools/calc", "enabled": true }
        }
      }`,
      'utf-8',
    )

    const report = syncGlobalStandards({ homeDir: TMP_HOME, agents: ['opencode', 'magpie'] })
    expect(report.ok).toBe(true)
    expect(report.targets).toHaveLength(2)

    const opencodeMerged = JSON.parse(readFileSync(join(opencodeDir, 'opencode.jsonc'), 'utf-8')) as {
      mcp: Record<string, unknown>
    }
    expect(opencodeMerged.mcp.calc).toBeDefined()
    expect(opencodeMerged.mcp.scale).toBeDefined()
    expect(existsSync(join(opencodeDir, 'plugins', 'scale-shield.mjs'))).toBe(true)

    expect(existsSync(join(magpieDir, 'scale-engine-plugin', '.claude-plugin', 'plugin.json'))).toBe(true)
    expect(existsSync(join(magpieDir, 'scale-engine-plugin', 'magpie-import.json'))).toBe(true)
    expect(existsSync(join(magpieDir, 'library.json'))).toBe(false)
  })
})
