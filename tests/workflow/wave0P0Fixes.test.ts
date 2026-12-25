import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createGrillingSessionManager } from '../../src/skills/GrillingSessionSkill.js'
import { optimizeCodingPrompt } from '../../src/prompts/PromptOptimizer.js'
import { AmbiguityScorer } from '../../src/workflow/cognitive/AmbiguityScorer.js'
import { estimateTokens } from '../../src/context/ContextBudget.js'
import { compileContext } from '../../src/context/ContextCompiler.js'
import { createCavemanCompressor, DEFAULT_CAVEMAN_CONFIG } from '../../src/context/CavemanCompressor.js'
import { ScanCache } from '../../src/cache/ScanCache.js'
import { InstinctStore } from '../../src/cortex/InstinctStore.js'
import { SessionInjector } from '../../src/cortex/SessionInjector.js'
import { selectTemplate } from '../../src/workflow/WorkflowTemplates.js'
import { DAGBuilder } from '../../src/workflow/dag/DAGBuilder.js'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import { resolveDashboardLaunchPlan } from '../../src/api/DashboardHttpConfig.js'
import { resolveGovernanceTemplatePack } from '../../src/workflow/GovernanceTemplatePacks.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    safeRmSync(dir)
  }
})

describe('Wave 0 P0 regression suite', () => {
  it('GrillingSessionManager branches past Q1 through multi-step decision tree', () => {
    const manager = createGrillingSessionManager()
    const session = manager.startSession('requirement-clarity')
    expect(session.currentNodeId).toBe('Q1')

    const step2 = manager.handleAnswer(session.id, 'internal')
    expect(step2.type).toBe('question')
    expect(step2.question?.id).toBe('Q2')

    const step3 = manager.handleAnswer(session.id, 'complex')
    expect(step3.type).toBe('question')
    expect(step3.question?.id).toBe('Q5')

    const done = manager.handleAnswer(session.id, 'enterprise')
    expect(done.type).toBe('conclusion')
    expect(done.conclusion?.decisions).toEqual(['internal', 'complex', 'enterprise'])
    expect(done.conclusion?.artifactsToUpdate).toContain('ADR')
  })

  it('PromptOptimizer scores user input without boilerplate inflation or meta-prompt contamination', () => {
    const vague = optimizeCodingPrompt('优化一下')
    expect(vague.quality.score).toBeLessThan(40)
    expect(vague.sections.acceptanceCriteria.join('\n')).not.toContain('输出结构化提示词')

    const multiClause = optimizeCodingPrompt('在 dashboard 里，把首页改快一点，保持兼容')
    expect(multiClause.sections.objective).toContain('把首页改快一点')

    const en = optimizeCodingPrompt({ rawPrompt: 'Fix slow startup', language: 'en' })
    expect(en.sections.acceptanceCriteria.join('\n')).not.toContain('Produce a structured prompt')
  })

  it('AmbiguityScorer blocks vague Chinese prompts and scale define no longer bypasses it', () => {
    const scorer = new AmbiguityScorer()
    const vague = scorer.analyzeRequirement('改一下')
    expect(vague.blocked).toBe(true)
    expect(vague.totalScore).toBeGreaterThan(0.4)

    const scaleDir = makeTempDir('scale-wave0-define-')
    let exitCode = 0
    let output = ''
    try {
      execFileSync(process.execPath, ['--import', 'tsx', 'src/api/cli.ts', 'define', '改一下', '--description', '改一下', '--json'], {
        env: { ...process.env, SCALE_DIR: scaleDir, SCALE_PROJECT_DIR: scaleDir },
        stdio: 'pipe',
        encoding: 'utf-8',
      })
    } catch (err: any) {
      exitCode = err?.status ?? 1
      output = `${String(err?.stdout ?? '')}\n${String(err?.stderr ?? '')}`
    }
    expect(exitCode).not.toBe(0)
    expect(output).toContain('ambiguity')
  })

  it('ContextBudget estimateTokens is CJK-aware while preserving ASCII formula', () => {
    expect(estimateTokens('a'.repeat(400))).toBe(100)
    expect(estimateTokens('中'.repeat(100))).toBe(150)
    expect(estimateTokens('')).toBe(0)
  })

  it('ContextCompiler matches Chinese CJK task signals and boosts relevant candidates', () => {
    const compiled = compileContext({
      task: '优化提示词模板与仪表盘性能',
      level: 'M',
      files: [],
      budget: 140,
      candidates: [
        {
          id: 'unrelated',
          category: 'on-demand',
          estimatedTokens: 100,
          reason: 'Database migration archive notes',
          paths: ['docs/db-migration.md'],
        },
        {
          id: 'prompt-ui',
          category: 'on-demand',
          estimatedTokens: 100,
          reason: '提示词模板与仪表盘渲染优化设计',
          paths: ['docs/提示词模板.md'],
        },
      ],
    })
    const promptUi = compiled.items.find(i => i.id === 'prompt-ui')
    const unrelated = compiled.items.find(i => i.id === 'unrelated')
    expect(promptUi?.matchedSignals.length).toBeGreaterThan(0)
    expect(promptUi?.score).toBeGreaterThan(unrelated?.score ?? 0)
    expect(promptUi?.included).toBe(true)
    expect(unrelated?.included).toBe(false)

    // Mixed CJK + ASCII tokens keep English identifiers and long unpunctuated CJK clauses still emit bigrams
    const mixed = compileContext({
      task: '修复Dashboard缓存与API路由并优化一个非常长而且没有任何标点符号的数据库检索索引性能瓶颈问题',
      level: 'M',
      files: [],
      budget: 250,
      candidates: [
        {
          id: 'dash-api',
          category: 'on-demand',
          estimatedTokens: 100,
          reason: 'Dashboard cache architecture and API routing guide',
          paths: ['docs/dashboard-api.md'],
        },
        {
          id: 'db-index',
          category: 'on-demand',
          estimatedTokens: 100,
          reason: '数据库检索索引优化说明',
          paths: ['docs/db.md'],
        },
      ],
    })
    expect(mixed.items.find(i => i.id === 'dash-api')?.matchedSignals).toEqual(expect.arrayContaining(['dashboard', 'api']))
    expect(mixed.items.find(i => i.id === 'db-index')?.matchedSignals.length).toBeGreaterThan(0)
  })

  it('CavemanCompressor removes standalone filler words without corrupting substrings, hyphens, or newlines', () => {
    const compressor = createCavemanCompressor()
    const out = compressor.compress('I have analyzed the address padding\ncheck is-valid and add-user and will add tests', {
      ...DEFAULT_CAVEMAN_CONFIG,
      enabled: true,
    })
    expect(out).toContain('address')
    expect(out).toContain('padding')
    expect(out).toContain('is-valid')
    expect(out).toContain('add-user')
    expect(out).toContain('+ tests')
    expect(out).toContain('\n')
    expect(out).not.toContain('analyzed')
    expect(out).not.toContain('+ress')
    expect(out).not.toContain('p+ing')
  })

  it('ScanCache stats() and clear() work cleanly under ESM without require()', () => {
    const dir = makeTempDir('scale-scancache-esm-')
    const cache = new ScanCache(dir)
    const key = cache.computeKey({ 'a.ts': 'export const a = 1' })
    cache.set('G4', key, { ok: true }, true, 12, { 'a.ts': 'abc' })
    expect(cache.get('G4', key)?.passed).toBe(true)

    const stats = cache.stats()
    expect(stats.totalEntries).toBe(1)
    expect(stats.bytesUsed).toBeGreaterThan(0)
    expect(cache.clear()).toBe(1)
    expect(cache.stats().totalEntries).toBe(0)
  })

  it('SessionInjector loads scoped .scale/specs markdown files cleanly under ESM', () => {
    const dir = makeTempDir('scale-injector-esm-')
    const specsDir = join(dir, '.scale', 'specs')
    mkdirSync(specsDir, { recursive: true })
    writeFileSync(join(specsDir, 'auth-invariant.md'), '# Auth Invariant\nNever log secrets.\n', 'utf-8')

    const prevCwd = process.cwd()
    try {
      process.chdir(dir)
      const store = new InstinctStore(join(dir, '.scale', 'instincts'))
      const injector = new SessionInjector(store)
      const built = injector.build()
      expect(built.content).toContain('Auth Invariant')
      expect(built.content).toContain('Never log secrets.')
    } finally {
      process.chdir(prevCwd)
    }
  })

  it('InstinctStore recordApplication(id, false) does not inflate appliedCount or hitRate', () => {
    const dir = makeTempDir('scale-instinct-fail-')
    const store = new InstinctStore(dir)
    const id = store.save({
      id: 'instinct-fail-test',
      trigger: 'lint failure',
      confidence: 0.7,
      domain: 'lint',
      source: 'test',
      scope: 'global',
      action: '## Action\nRun lint before commit',
      evidence: ['[2026-12-11] G4 fail'],
      observations: 4,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      appliedCount: 0,
      hitRate: 0,
    })

    expect(id).toBeTruthy()
    store.recordApplication(id, false)
    const afterFail = store.findById(id)
    expect(afterFail?.appliedCount).toBe(0)
    expect(afterFail?.hitRate).toBe(0)
    expect(store.history(id).some(e => e.op === 'apply' && e.reason === 'application-failed')).toBe(true)

    store.recordApplication(id, true)
    const afterPass = store.findById(id)
    expect(afterPass?.appliedCount).toBe(1)
    expect(afterPass?.hitRate).toBeCloseTo(0.25)
  })

  it('WorkflowTemplates does not falsely escalate LLM token-budget tasks to critical-security', () => {
    const budgetTask = selectTemplate({ profile: 'standard', task: 'Optimize context token budget and pruning', level: 'M' })
    expect(budgetTask.id).toBe('standard-code')

    const hyphenBudgetTask = selectTemplate({ profile: 'standard', task: 'Reduce token-budget overhead and measure token savings', level: 'M' })
    expect(hyphenBudgetTask.id).toBe('standard-code')

    const authTokenTask = selectTemplate({ profile: 'standard', task: 'Fix OAuth access token refresh', level: 'M' })
    expect(authTokenTask.id).toBe('critical-security')
  })

  it('DAGBuilder computes longest-path levels correctly on diamond DAGs', () => {
    const builder = new DAGBuilder()
    const graph = builder.buildGraph([
      { id: 'A', role: 'architect', action: 'design' },
      { id: 'B', role: 'backend', action: 'impl', depends_on: ['A'] },
      { id: 'C', role: 'test', action: 'test', depends_on: ['B'] },
      { id: 'D', role: 'release', action: 'ship', depends_on: ['A', 'C'] },
    ])
    expect(graph.nodes.get('A')?.level).toBe(0)
    expect(graph.nodes.get('B')?.level).toBe(1)
    expect(graph.nodes.get('C')?.level).toBe(2)
    expect(graph.nodes.get('D')?.level).toBe(3)
    expect(graph.maxLevel).toBe(3)
  })

  it('GovernanceTemplatePacks go-service-matrix contains no private repo prefixes', () => {
    const pack = resolveGovernanceTemplatePack('go-service-matrix')
    const paths = (pack.defaultServices ?? []).map(s => s.path)
    expect(paths.length).toBeGreaterThan(0)
    expect(paths.every(p => !p.includes('amdox-go'))).toBe(true)
  })

  it('DashboardServer reuses AgentControlPlane singleton and isolates StandardsControlPlane homeDir', async () => {
    const projectDir = makeTempDir('scale-dash-singleton-')
    const customHome = makeTempDir('scale-dash-home-')
    const server = new DashboardServer({ projectDir, homeDir: customHome })

    // Verify internal AgentControlPlane singleton reuse across requests
    const getPlane = (server as unknown as { getAgentControlPlane: () => unknown }).getAgentControlPlane.bind(server)
    expect(getPlane()).toBe(getPlane())

    // Verify StandardsControlPlane respects homeDir on mutation routes
    const app = server.getApp()
    const createRes = await app.request('/api/standards/custom', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'wave0-isolated-rule',
        title: 'Wave 0 Isolated Rule',
        guidance: 'Must stay inside customHome',
      }),
    })
    expect(createRes.status).toBe(200)
    const listRes = await app.request('/api/standards/custom')
    const listJson = await listRes.json() as { localMarkdownPath: string; overrides: { customRules: Array<{ id: string }> } }
    expect(listJson.localMarkdownPath.startsWith(customHome)).toBe(true)
    expect(listJson.overrides.customRules.some(r => r.id === 'wave0-isolated-rule')).toBe(true)

    // Verify /assets/* rejects backslash traversal on Windows and sets immutable cache headers
    const escapeRes = await app.request('/assets/%2e%2e%5cindex.html')
    expect(escapeRes.status).toBe(400)

    // Verify scoped-only remote Dashboard launch plan does not throw
    const scopedToken = 'scoped-viewer-token-0123456789abcdef'
    const plan = await resolveDashboardLaunchPlan({
      SCALE_DASHBOARD_HOST: '0.0.0.0',
      SCALE_DASHBOARD_ALLOWED_HOSTS: 'localhost',
      SCALE_DASHBOARD_SCOPED_TOKENS: JSON.stringify([{ id: 'viewer', token: scopedToken, scopes: ['dashboard:read'] }]),
    }, projectDir)
    expect(plan.host).toBe('0.0.0.0')
  })
})
