import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as publicApi from '../../src/index.js'
import {
  ClineAdapter,
  CursorAdapter,
  DECLARATIVE_ADAPTER_MAP,
  DECLARATIVE_ADAPTER_SPECS,
  DoubaoAdapter,
  GeminiAdapter,
  HermesAdapter,
  JCodeAdapter,
  KiloCodeAdapter,
  KimiAdapter,
  KiroAdapter,
  OpenClawAdapter,
  QCoderAdapter,
  QoderAdapter,
  SUPPORTED_AGENTS,
  TraeAdapter,
  VSCAdapter,
  WarpAdapter,
  WindsurfAdapter,
  WorkBuddyAdapter,
  createAdapter,
} from '../../src/adapters/index.js'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))

const EXPECTED_SUPPORTED_AGENTS = [
  'claude-code',
  'codex',
  'opencode',
  'cursor',
  'gemini',
  'openclaw',
  'hermes',
  'trae',
  'workbuddy',
  'zcode',
  'vsc',
  'qcoder',
  'deepseek-tui',
  'aider',
  'windsurf',
  'kimi',
  'doubao',
  'kiro',
  'qoder',
  'jcode',
  'cline',
  'kilocode',
  'antigravity',
  'warp',
] as const

const RETIRED_SHELL_ADAPTER_FILES = [
  'ClineAdapter.ts',
  'CursorAdapter.ts',
  'DoubaoAdapter.ts',
  'GeminiAdapter.ts',
  'HermesAdapter.ts',
  'JCodeAdapter.ts',
  'KiloCodeAdapter.ts',
  'KimiAdapter.ts',
  'KiroAdapter.ts',
  'OpenClawAdapter.ts',
  'QCoderAdapter.ts',
  'QoderAdapter.ts',
  'TraeAdapter.ts',
  'VSCAdapter.ts',
  'WindsurfAdapter.ts',
  'WorkBuddyAdapter.ts',
] as const

describe('Phase 2: Declarative Adapter Convergence & Legacy Hygiene', () => {
  it('preserves all 24 SUPPORTED_AGENTS in exact order and instantiates every platform', () => {
    expect(SUPPORTED_AGENTS).toEqual([...EXPECTED_SUPPORTED_AGENTS])
    for (const agent of SUPPORTED_AGENTS) {
      const instance = createAdapter(agent)
      expect(instance.agentType).toBe(agent)
      expect(typeof instance.getSettingsPath()).toBe('string')
      expect(typeof instance.getKnowledgeDocPath()).toBe('string')
      expect(typeof instance.getSkillsDir()).toBe('string')
    }
  })

  it('converges all 17 declarative shell adapters into DeclarativeAdapters while preserving named exports and WorkBuddy MCP helper', () => {
    const declarativeIds = Object.keys(DECLARATIVE_ADAPTER_SPECS)
    expect(declarativeIds).toHaveLength(17)
    expect(Object.keys(DECLARATIVE_ADAPTER_MAP).sort()).toEqual([...declarativeIds].sort())

    // Ensure all 16 tiny shell files were actually removed from src/adapters/
    for (const filename of RETIRED_SHELL_ADAPTER_FILES) {
      expect(existsSync(join(REPO_ROOT, 'src', 'adapters', filename)), `${filename} should be converged`).toBe(false)
    }

    // Verify 100% public named class export compatibility on both adapters/index and root src/index
    const exportedClasses = {
      ClineAdapter,
      CursorAdapter,
      DoubaoAdapter,
      GeminiAdapter,
      HermesAdapter,
      JCodeAdapter,
      KiloCodeAdapter,
      KimiAdapter,
      KiroAdapter,
      OpenClawAdapter,
      QCoderAdapter,
      QoderAdapter,
      TraeAdapter,
      VSCAdapter,
      WarpAdapter,
      WindsurfAdapter,
      WorkBuddyAdapter,
    }
    for (const [name, Cls] of Object.entries(exportedClasses)) {
      expect(typeof Cls, `adapter index export ${name}`).toBe('function')
      expect((publicApi as Record<string, unknown>)[name], `root public API export ${name}`).toBe(Cls)
      const inst = new Cls()
      expect(inst.agentType).toBeTruthy()
      expect(createAdapter(inst.agentType)).toBeInstanceOf(Cls)
    }

    const wb = new WorkBuddyAdapter()
    const mcpCfg = wb.buildMcpConfig('/tmp/fake-scale-pkg')
    expect(mcpCfg.mcpServers).toBeDefined()
    expect(Object.keys(mcpCfg.mcpServers).length).toBeGreaterThan(0)
  })

  it('retires obsolete Vue dependencies, src/dashboard/spa/index.html, and dashboard/web scratch build', () => {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>
      scripts?: Record<string, string>
    }
    expect(pkg.devDependencies?.vue).toBeUndefined()
    expect(pkg.devDependencies?.['@vitejs/plugin-vue']).toBeUndefined()
    expect(pkg.devDependencies?.echarts).toBeUndefined()
    // vite MUST remain installed for vitest & rolldown
    expect(pkg.devDependencies?.vite).toBeDefined()
    // pre-build cleanup runs before tsc
    expect(pkg.scripts?.build).toMatch(/^node scripts\/workflow\/cleanup-dashboard-legacy\.mjs && tsc\b/)

    expect(existsSync(join(REPO_ROOT, 'src', 'dashboard', 'spa', 'index.html'))).toBe(false)
    expect(existsSync(join(REPO_ROOT, 'dashboard', 'web'))).toBe(false)
  })

  it('keeps dist/ free of orphan compiled JS artifacts (including dist/orchestration and dist/workflows)', () => {
    const distDir = join(REPO_ROOT, 'dist')
    const srcDir = join(REPO_ROOT, 'src')
    if (!existsSync(distDir)) return

    expect(existsSync(join(distDir, 'orchestration'))).toBe(false)
    expect(existsSync(join(distDir, 'workflows'))).toBe(false)

    const generatedSpecialDirs = new Set([
      'plugin-bundle',
      'plugins',
      'dashboard',
      'platform-plugins',
      'release-bundles',
    ])
    const orphans: string[] = []

    const walk = (dir: string, relPrefix: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (!relPrefix && generatedSpecialDirs.has(entry.name)) continue
          walk(full, rel)
        } else if (entry.name.endsWith('.js')) {
          const base = rel.slice(0, -3)
          const hasSource =
            existsSync(resolve(srcDir, `${base}.ts`))
            || existsSync(resolve(srcDir, `${base}.tsx`))
            || existsSync(resolve(srcDir, `${base}.js`))
          if (!hasSource) orphans.push(`dist/${rel}`)
        }
      }
    }

    walk(distDir, '')
    expect(orphans, `orphan compiled JS artifacts found in dist/: ${orphans.join(', ')}`).toEqual([])
  })
})
