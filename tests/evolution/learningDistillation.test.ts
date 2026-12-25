import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { InstinctStore } from '../../src/cortex/InstinctStore.js'
import { ReflexionEngine } from '../../src/cortex/ReflexionEngine.js'
import { SessionInjector } from '../../src/cortex/SessionInjector.js'
import { handleLearningDistillationAppAction } from '../../src/dashboard/LearningDistillationAppActions.js'
import {
  createDefaultLearningDistillationConfig,
  evaluateTokenGate,
  readDailyTokenUsage,
  readLearningDistillationConfig,
  recordTokenUsage,
  resetDailyTokenUsage,
  saveLearningDistillationConfig,
} from '../../src/evolution/LearningDistillationConfig.js'
import {
  applyPromptDistillation,
  capturePromptSignal,
  planPromptDistillation,
  sanitizePromptText,
} from '../../src/evolution/PromptDistillationEngine.js'
import { createLearningStore } from '../../src/evolution/SessionLearnings.js'
import {
  applySkillDistillation,
  classifySkillTaxonomy,
  computeTextSimilarity,
  planSkillDistillation,
} from '../../src/evolution/SkillDistillationEngine.js'
import { listCustomPrompts } from '../../src/prompts/CustomPromptStore.js'
import { safeRmSync } from '../helpers/fs.js'

describe('Learning Distillation & Token Controls', () => {
  let rootDir: string
  let homeDir: string
  let projectDir: string
  let scaleDir: string

  beforeEach(() => {
    rootDir = mkdtempSync(join(tmpdir(), 'scale-learn-distill-'))
    homeDir = join(rootDir, 'home')
    projectDir = join(rootDir, 'project')
    scaleDir = join(projectDir, '.scale')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(scaleDir, { recursive: true })
  })

  afterEach(() => {
    safeRmSync(rootDir)
  })

  it('默认配置全部功能开关与额外 Token 消耗开关均为 false，并支持预算硬门禁', () => {
    const def = createDefaultLearningDistillationConfig()
    expect(def.skillDistillation.enabled).toBe(false)
    expect(def.skillDistillation.autoGenerate).toBe(false)
    expect(def.skillDistillation.autoEvolve).toBe(false)
    expect(def.skillDistillation.autoOrganize).toBe(false)
    expect(def.promptDistillation.enabled).toBe(false)
    expect(def.promptDistillation.autoCapture).toBe(false)
    expect(def.promptDistillation.autoDeduplicate).toBe(false)
    expect(def.promptDistillation.autoOptimize).toBe(false)
    expect(def.tokenControls.allowLlmSynthesis).toBe(false)
    expect(def.tokenControls.allowLlmSkillMergeSplit).toBe(false)
    expect(def.tokenControls.allowLlmPromptOptimization).toBe(false)
    expect(def.tokenControls.allowSessionContextInjection).toBe(false)
    expect(def.tokenControls.allowBackgroundReflexion).toBe(false)

    // 未开开关 -> 强制 zero-token-local
    const disabledGate = evaluateTokenGate(def, 'allowLlmSynthesis', 500, 0)
    expect(disabledGate.allowed).toBe(false)
    expect(disabledGate.mode).toBe('zero-token-local')

    // 全局 + 项目级覆写合并
    saveLearningDistillationConfig(
      { tokenControls: { allowLlmSynthesis: true, maxTokensPerRun: 3000, dailyTokenBudget: 4000, requireConfirmAboveTokens: 1500 } },
      { homeDir, scope: 'global' },
    )
    saveLearningDistillationConfig(
      { skillDistillation: { enabled: true } },
      { homeDir, projectDir, scope: 'project' },
    )
    const merged = readLearningDistillationConfig({ homeDir, projectDir })
    expect(merged.tokenControls.allowLlmSynthesis).toBe(true)
    expect(merged.skillDistillation.enabled).toBe(true)

    expect(evaluateTokenGate(merged, 'allowLlmSynthesis', 1000, 0).mode).toBe('llm-enabled')
    expect(evaluateTokenGate(merged, 'allowLlmSynthesis', 3500, 0).mode).toBe('blocked-budget')
    expect(evaluateTokenGate(merged, 'allowLlmSynthesis', 2000, 2500).mode).toBe('blocked-budget')
    expect(evaluateTokenGate(merged, 'allowLlmSynthesis', 2000, 0).mode).toBe('requires-confirmation')
    expect(evaluateTokenGate(merged, 'allowLlmSynthesis', 2000, 0, { confirmed: true }).allowed).toBe(true)

    recordTokenUsage({ homeDir, projectDir }, 'allowLlmSynthesis', 450)
    expect(readDailyTokenUsage({ homeDir, projectDir }).usedTokens).toBe(450)
    resetDailyTokenUsage({ homeDir, projectDir })
    expect(readDailyTokenUsage({ homeDir, projectDir }).usedTokens).toBe(0)
  })

  it('ReflexionEngine 显式关闭 allowLlm 与 SessionInjector 关闭 enabled 时保持零 Token', async () => {
    const engine = new ReflexionEngine({ model: 'fake-model', allowLlm: false })
    const res = await engine.reflect([{
      timestamp: new Date().toISOString(),
      sessionId: 's1',
      gateName: 'typecheck',
      gateStatus: 'FAIL',
      errorPattern: 'TS2322',
      filePaths: ['src/a.ts'],
      tokensUsed: 0,
      modelUsed: 'none',
    }])
    expect(res.modelUsed).toBe('heuristic')
    expect(res.tokensUsed).toBe(0)

    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const injector = new SessionInjector(store)
    const skipped = injector.buildIfEnabled({ enabled: false })
    expect(skipped.content).toBe('')
    expect(skipped.instinctCount).toBe(0)
  })

  it('Skills 沉淀：开关关闭时阻断写入；开启后自动生成、分类、进化、合并与划分且备份至 .trash', () => {
    // 开关关闭必须拒绝落盘
    const blocked = applySkillDistillation({ projectDir, homeDir })
    expect(blocked.ok).toBe(false)
    expect(blocked.blockedReason).toContain('skillDistillation.enabled is false')

    // 写入高置信本能与重复学习日志
    const instStore = new InstinctStore(join(scaleDir, 'instincts'))
    instStore.save({
      id: 'inst-1',
      trigger: 'postgres migration lock timeout',
      confidence: 0.9,
      domain: 'database',
      source: 'test',
      scope: 'project',
      action: 'Ensure lock_timeout is set before ALTER TABLE in E:\\project\\demo\\migrations.',
      evidence: ['Observed 3 lock timeouts on E:\\project\\demo\\db.ts'],
      observations: 3,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      appliedCount: 0,
      hitRate: 0,
    })
    const learningStore = createLearningStore({ storePath: join(scaleDir, 'learnings') })
    for (let i = 0; i < 2; i += 1) {
      learningStore.append({
        id: `l-${i}`,
        ts: new Date().toISOString(),
        projectSlug: 'demo',
        category: 'failure',
        title: 'Docker build cache miss on release pipeline',
        detail: 'Pin base image digest and reuse buildx layer cache.',
        evidenceIds: [],
        tags: ['docker', 'release'],
      })
    }

    // 构造 2 个高度相似 Skill（触发合并）与 1 个超长多章节 Skill（触发划分）
    const skillsRoot = join(scaleDir, 'skills')
    const writeSkill = (slug: string, md: string) => {
      mkdirSync(join(skillsRoot, slug), { recursive: true })
      writeFileSync(join(skillsRoot, slug, 'SKILL.md'), md, 'utf-8')
    }
    writeSkill('api-auth-guard', [
      '---',
      'name: api-auth-guard',
      'description: Enforce API authentication token verification and permission checks on HTTP routes',
      'metadata:',
      '  version: "0.1.0"',
      '---',
      '',
      '## Checklist',
      '- Verify bearer token signature before handler execution',
      '- Enforce role permission matrix on every HTTP route',
    ].join('\n'))
    writeSkill('http-auth-check', [
      '---',
      'name: http-auth-check',
      'description: Enforce HTTP route authentication token verification and permission checks for API',
      'metadata:',
      '  version: "0.1.0"',
      '---',
      '',
      '## Checklist',
      '- Verify bearer token signature before handler execution',
      '- Return 401 on missing authentication token',
    ].join('\n'))
    const filler = Array.from({ length: 45 }, (_, idx) => `- Check rule line ${idx + 1} for compliance`).join('\n')
    writeSkill('giant-workflow', [
      '---',
      'name: giant-workflow',
      'description: Combined frontend layout and backend database deployment guide',
      'metadata:',
      '  version: "0.1.0"',
      '---',
      '',
      '## Frontend Layout',
      filler,
      '',
      '## Database Migration',
      filler,
    ].join('\n'))

    expect(classifySkillTaxonomy({ name: 'vitest-e2e-helper', description: 'playwright testing coverage' }).category).toBe('testing-qa')
    expect(classifySkillTaxonomy({ name: 'wechat-mp-writer', description: '公众号文章排版与分镜视频' }).category).toBe('content-media')
    expect(computeTextSimilarity('api auth token verification', 'http api auth token verification')).toBeGreaterThan(0.6)

    saveLearningDistillationConfig({
      skillDistillation: {
        enabled: true,
        autoGenerate: true,
        autoEvolve: true,
        autoOrganize: true,
        maxLinesBeforeSplit: 80,
        similarityMergeThreshold: 0.55,
      },
    }, { homeDir, projectDir })

    const plan = planSkillDistillation({ homeDir, projectDir })
    expect(plan.generations.length).toBeGreaterThanOrEqual(2)
    expect(plan.merges.length).toBeGreaterThanOrEqual(1)
    expect(plan.splits.some(s => s.sourceSlug === 'giant-workflow')).toBe(true)

    const applied = applySkillDistillation({ homeDir, projectDir, plan })
    expect(applied.ok).toBe(true)
    expect(applied.tokensUsed).toBe(0)
    expect(applied.generated.length).toBeGreaterThanOrEqual(2)
    expect(applied.merged.length).toBeGreaterThanOrEqual(1)
    expect(applied.split).toContain('giant-workflow')
    expect(applied.backedUpDirs.length).toBeGreaterThanOrEqual(2)
    expect(applied.taxonomyIndexPath && existsSync(applied.taxonomyIndexPath)).toBe(true)

    // 确认生成的 SKILL.md 已脱敏本机路径
    const genDir = join(projectDir, '.scale', 'distilled-skills', applied.generated[0]!)
    expect(readFileSync(join(genDir, 'SKILL.md'), 'utf-8')).not.toContain('E:\\project\\demo')
  })

  it('提示词沉淀：关闭采集不落盘；开启后脱敏、聚类去重、优质高频筛选并幂等入库', () => {
    const disabledCap = capturePromptSignal({
      homeDir,
      projectDir,
      text: 'Please review the API route security before shipping',
    })
    expect(disabledCap.captured).toBe(false)
    expect(sanitizePromptText('Use key sk-1234567890abcdefghijkl in E:\\project\\secret\\app.ts')).toBe('Use key <redacted> in <project-root>')

    saveLearningDistillationConfig({
      promptDistillation: {
        enabled: true,
        autoCapture: true,
        autoDeduplicate: true,
        autoOptimize: true,
        minUses: 2,
        minQualityScore: 30,
        minPassRate: 0.6,
        dedupeSimilarityThreshold: 0.65,
        targetScope: 'project',
      },
    }, { homeDir, projectDir })

    // 高频相似优质提示词（3 条相似）
    capturePromptSignal({
      homeDir,
      projectDir,
      title: '接口安全审查',
      text: '请审查后端接口鉴权与权限边界，输出风险等级、文件行号证据和可执行的根因修复方案，不要跳过测试。',
      outcome: 'pass',
    })
    capturePromptSignal({
      homeDir,
      projectDir,
      title: '接口安全审查模板',
      text: '请审查后端接口鉴权与权限边界，输出风险等级、文件行号证据和可执行的根因修复方案，确保验证通过。',
      outcome: 'pass',
    })
    capturePromptSignal({
      homeDir,
      projectDir,
      title: '接口安全审查',
      text: '请审查后端接口鉴权与权限边界，输出风险等级、文件行号证据和可执行的根因修复方案，不要跳过测试。',
      outcome: 'pass',
    })
    // 低频单条应被过滤
    capturePromptSignal({
      homeDir,
      projectDir,
      title: '一次性随意提问',
      text: '帮我改个按钮颜色',
      outcome: 'unknown',
    })

    const plan = planPromptDistillation({ homeDir, projectDir })
    expect(plan.candidates.length).toBe(1)
    expect(plan.candidates[0]!.uses).toBe(3)
    expect(plan.candidates[0]!.passRate).toBe(100)
    expect(plan.duplicateClusters.length).toBeGreaterThanOrEqual(1)
    expect(plan.filteredOutCount).toBeGreaterThanOrEqual(1)

    const firstApply = applyPromptDistillation({ homeDir, projectDir, plan })
    const secondApply = applyPromptDistillation({ homeDir, projectDir, plan })
    expect(firstApply.ok).toBe(true)
    expect(firstApply.savedIds).toEqual(secondApply.savedIds)
    expect(listCustomPrompts({ homeDir, projectDir, scope: 'project' }).length).toBe(1)
  })

  it('App Actions 全链路打通 save_config / preview / capture / apply / status', async () => {
    const ctx = { homeDir, projectDir, scaleDir: '.scale' }
    const saved = await handleLearningDistillationAppAction('learning_distill_save_config', {
      config: {
        skillDistillation: { enabled: true },
        promptDistillation: { enabled: true, autoCapture: true, minUses: 1, minQualityScore: 20 },
      },
    }, ctx)
    expect(saved?.ok).toBe(true)

    const cap = await handleLearningDistillationAppAction('learning_distill_capture_prompt', {
      text: '实现支付回调验签与幂等入库，先补失败单测再运行构建与回归测试验证。',
      outcome: 'pass',
    }, ctx)
    expect(cap?.ok).toBe(true)

    const preview = await handleLearningDistillationAppAction('learning_distill_preview_prompts', {}, ctx)
    expect(preview?.ok).toBe(true)

    const applied = await handleLearningDistillationAppAction('learning_distill_apply_prompts', {}, ctx)
    expect(applied?.ok).toBe(true)

    const skillPreview = await handleLearningDistillationAppAction('learning_distill_preview_skills', {}, ctx)
    expect(skillPreview?.ok).toBe(true)
  })
})
