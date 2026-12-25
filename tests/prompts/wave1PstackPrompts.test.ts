import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { getDefaultPromptCatalog } from '../../src/prompts/PromptCatalog.js'
import { alignPrompt } from '../../src/prompts/PromptAlignmentEngine.js'
import { reframePrompt } from '../../src/prompts/DomainReframer.js'
import { sharpenPrompt } from '../../src/prompts/PromptSharpener.js'
import { buildBroSummary } from '../../src/prompts/CrossSessionBrief.js'
import { createArenaPlan, scoreArenaResults } from '../../src/prompts/ArenaWorkflow.js'
import { auditRepoRules, buildShieldPromotionSnippets } from '../../src/prompts/RulesAuditor.js'
import { optimizeCodingPrompt } from '../../src/prompts/PromptOptimizer.js'
import { PhasePromptRegistry } from '../../src/prompts/PhasePromptRegistry.js'
import { listVisualVibeTemplates } from '../../src/prompts/VibeTemplateGallery.js'
import { recordPromptTelemetry, readPromptTelemetryMap } from '../../src/prompts/PromptTelemetryStore.js'
import { safeRmSync } from '../helpers/fs.js'

const dirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) safeRmSync(dir)
})

describe('Wave 1: PromptCatalog & pstack prompt engineering', () => {
  it('unifies VibeTemplateGallery and PhasePromptRegistry with zero ID shadowing and {{repoFacts}} injection', () => {
    const catalog = getDefaultPromptCatalog()
    const all = catalog.list()
    const uniqueIds = new Set(all.map(t => t.id))
    expect(uniqueIds.size).toBe(all.length)
    expect(all.length).toBeGreaterThanOrEqual(27)
    expect(catalog.get('content-wechat-topic')).toBeDefined()
    expect(catalog.get('pstack-git-archaeology')).toBeDefined()
    expect(catalog.get('pstack-comment-slop-purge')).toBeDefined()

    const vibeIds = new Set(listVisualVibeTemplates().map(t => t.id))
    const phaseIds = new Set(new PhasePromptRegistry().listPrompts().map(t => t.id))
    for (const id of vibeIds) {
      expect(phaseIds.has(id)).toBe(false)
    }

    const renderedContent = catalog.render('content-wechat-topic', {
      appName: 'scale-engine',
      variables: { topic: 'AI 提示词工程', audience: '全栈开发者', angle: '实证闭环' },
    })
    expect(renderedContent).toContain('AI 提示词工程')
    expect(renderedContent).toContain('全栈开发者')
    expect(renderedContent).not.toContain('{{topic}}')

    const rendered = catalog.render('implementation-slice', {
      appName: 'scale-engine',
      scenario: '优化性能',
      cwd: process.cwd(),
    })
    expect(rendered).toContain('scale-engine')
    expect(rendered).toContain('TypeScript')
    expect(rendered).not.toContain('{{repoFacts}}')
  })

  it('PromptOptimizer drops minimal-patch dogma, keeps compact density, and attaches ProofContract', () => {
    const res = optimizeCodingPrompt({
      rawPrompt: '重构 Dashboard 数据加载链路并验证首屏体积',
      cwd: process.cwd(),
    })
    expect(res.optimizedPrompt).not.toContain('保持最小必要改动')
    expect(res.optimizedPrompt).not.toContain('Keep the smallest necessary scope')
    expect(res.stats.optimizedChars).toBeLessThan(1200)
    expect(res.proofContract.verificationCommands.length).toBeGreaterThan(0)
    expect(res.repoFacts.stack).toContain('TypeScript')
  })

  it('alignPrompt returns 3-sentence restatement and advances one question at a time', () => {
    const step1 = alignPrompt({ rawPrompt: '把界面做流畅一点', cwd: process.cwd() })
    expect(step1.restatement.goal).toContain('把界面做流畅一点')
    expect(step1.restatement.coreContradiction).toBeTruthy()
    expect(step1.restatement.nonGoals).toBeTruthy()
    expect(step1.ambiguity.blocked).toBe(true)
    expect(step1.nextQuestion).not.toBeNull()
    expect(step1.readyToDispatch).toBe(false)
    expect(step1.nextQuestion?.options.some(o => o.recommended)).toBe(true)
    expect(step1.questionIndex).toBe(1)
    expect(step1.totalQuestions).toBeGreaterThanOrEqual(2)
    expect(step1.progressPct).toBe(0)

    const q1 = step1.nextQuestion!
    const step2 = alignPrompt({
      rawPrompt: '把界面做流畅一点',
      cwd: process.cwd(),
      answers: { [q1.id]: q1.defaultOptionId },
    })
    expect(step2.answeredCount).toBe(1)
    expect(step2.progressPct).toBeGreaterThan(0)
    if (step2.nextQuestion) {
      expect(step2.nextQuestion.id).not.toBe(q1.id)
    }
  })

  it('reframePrompt detects domain and returns 8+ architectural-impact-ranked terms', () => {
    const uiRes = reframePrompt({ rawPrompt: '页面动效卡顿，想做到 60fps 丝滑动效' })
    expect(uiRes.detectedDomain).toBe('frontend-motion')
    expect(uiRes.terms.length).toBeGreaterThanOrEqual(8)
    expect(uiRes.terms[0].architecturalImpact).toBe('high')
    expect(uiRes.reframedPrompt).toContain('Spring Physics')

    const dbRes = reframePrompt({ rawPrompt: 'SQLite 检索全表扫描太慢且中文查不到' })
    expect(dbRes.detectedDomain).toBe('database')
    expect(dbRes.terms.map(t => t.term)).toContain('SQLite FTS5 + BM25 Ranking')
  })

  it('sharpenPrompt flags sprawl and minimal-patch wording while extracting ProofContract', () => {
    const res = sharpenPrompt({
      rawPrompt: '用最小补丁改一下登录，顺便加导出，再改主题颜色，还有修缓存和重构 CLI',
      cwd: process.cwd(),
    })
    expect(res.sprawlDetected).toBe(true)
    expect(res.antiPatchWarnings.length).toBeGreaterThan(0)
    expect(res.deferredScope.length).toBeGreaterThan(0)
    expect(res.sharpenedPrompt).toContain('Proof Contract')
  })

  it('buildBroSummary produces plain-language decision cards from repo & .scale/tasks', () => {
    const dir = makeTempDir('scale-bro-')
    mkdirSync(join(dir, '.scale', 'tasks', 'TASK-1'), { recursive: true })
    mkdirSync(join(dir, '.scale', 'reviews'), { recursive: true })
    writeFileSync(join(dir, '.scale', 'tasks', 'TASK-1', 'task.json'), JSON.stringify({
      id: 'TASK-1',
      name: 'Fix Wave 1',
      phase: 'BUILD',
      status: 'active',
    }))
    writeFileSync(join(dir, '.scale', 'reviews', 'rev.json'), JSON.stringify({
      verdict: 'BLOCK',
      blockers: [{ message: 'Typecheck error in PromptCatalog' }],
    }))

    const bro = buildBroSummary(dir, {
      sessions: [
        { sessionId: 's1', name: 'UI Worker', status: 'running', pendingCount: 2 },
        { sessionId: 's2', name: 'API Worker', status: 'error', pendingCount: 1, lastError: 'Lint failed' },
      ],
    })
    expect(bro.activeTasks).toHaveLength(1)
    expect(bro.blockers).toHaveLength(1)
    expect(bro.activeSessionsCount).toBe(2)
    expect(bro.pendingMessagesCount).toBe(3)
    expect(bro.decisionsNeeded.some(d => d.id === 'resolve-blockers')).toBe(true)
    expect(bro.decisionsNeeded.some(d => d.id === 'session-error-recovery')).toBe(true)
    expect(bro.plainTextSummary).toContain('/bro')
  })

  it('ArenaWorkflow creates isolated worktree plans and ranks empirical runs', () => {
    const plan = createArenaPlan({ goal: 'Compare UI layouts', cwd: process.cwd() })
    expect(plan.candidates).toHaveLength(2)
    expect(plan.candidates[0].worktreePath).toContain('.scale')

    const report = scoreArenaResults([
      { candidateId: 'proto-a', label: 'A', buildOk: true, typecheckOk: true, lintOk: true, testsPassed: 8, testsTotal: 10, durationMs: 900, bundleKb: 400 },
      { candidateId: 'proto-b', label: 'B', buildOk: true, typecheckOk: true, lintOk: true, testsPassed: 10, testsTotal: 10, durationMs: 1100, bundleKb: 220 },
    ])
    expect(report.winnerId).toBe('proto-b')
    expect(report.entries.find(e => e.candidateId === 'proto-a')?.disqualified).toBe(true)
  })

  it('auditRepoRules verifies repo resident rule tokens <= 1,500 (including GEMINI.md), zero mismatches, and Shield snippets', () => {
    const report = auditRepoRules(process.cwd(), { tokenBudget: 1500 })
    expect(report.residentFiles.map(f => f.path)).toContain('GEMINI.md')
    expect(report.residentRuleTokens).toBeLessThanOrEqual(1500)
    expect(report.withinBudget).toBe(true)
    expect(report.duplicateSkills).toHaveLength(0)
    expect(report.stackMismatches).toHaveLength(0)
    const snippets = buildShieldPromotionSnippets(report)
    expect(snippets.length).toBeGreaterThan(0)
  })

  it('PromptTelemetryStore tracks copies, dispatches, and passRate', () => {
    const dir = makeTempDir('scale-telemetry-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    recordPromptTelemetry({ promptId: 'pstack-align', event: 'copy', projectDir: dir })
    recordPromptTelemetry({ promptId: 'pstack-align', event: 'dispatch', projectDir: dir })
    recordPromptTelemetry({ promptId: 'pstack-align', event: 'verify_pass', projectDir: dir })
    const summary = recordPromptTelemetry({ promptId: 'pstack-align', event: 'verify_fail', projectDir: dir })
    expect(summary.uses).toBe(4)
    expect(summary.copies).toBe(1)
    expect(summary.dispatches).toBe(1)
    expect(summary.passRate).toBe(50)
    const map = readPromptTelemetryMap({ projectDir: dir })
    expect(map['pstack-align']?.passRate).toBe(50)
  })
})
