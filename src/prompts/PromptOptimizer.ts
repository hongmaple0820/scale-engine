import { buildProofContract, collectRepoFacts, type ProofContract, type RepoFacts } from './ProofContract.js'

export type PromptOptimizationLanguage = 'zh' | 'en'
export type PromptOptimizationLanguageInput = PromptOptimizationLanguage | 'auto'
export type PromptIntentType = 'feature' | 'bugfix' | 'refactor' | 'review' | 'docs' | 'research' | 'optimization' | 'unknown'

export type PromptOptimizationMode = 'compact' | 'detailed'

export interface PromptOptimizationInput {
  rawPrompt: string
  title?: string
  language?: PromptOptimizationLanguageInput
  mode?: PromptOptimizationMode
  level?: string
  files?: string[]
  services?: string[]
  successCriteria?: string[]
  cwd?: string
}

export interface PromptOptimizationSections {
  objective: string
  context: string[]
  constraints: string[]
  acceptanceCriteria: string[]
  executionRules: string[]
  deliverables: string[]
  risks: string[]
  missingInfoQuestions: string[]
}

export interface PromptOptimizationResult {
  originalPrompt: string
  optimizedPrompt: string
  language: PromptOptimizationLanguage
  intent: {
    type: PromptIntentType
    summary: string
  }
  sections: PromptOptimizationSections
  quality: {
    score: number
    missingInfo: string[]
    improvements: string[]
  }
  stats: {
    originalChars: number
    optimizedChars: number
  }
  proofContract: ProofContract
  repoFacts: RepoFacts
}

const ZH_EXECUTION_RULES = [
  '先检查现有实现和项目约束，再制定改动方案。',
  '聚焦核心目标与根因重构，不做无关扩边，也不做掩盖根因的临时凑合补丁。',
  '涉及代码变更时先补可失败的测试，再实现并验证通过。',
  '保留用户已有未提交改动，最终汇报实际改动、验证命令与未验证项。',
]

const EN_EXECUTION_RULES = [
  'Inspect the existing implementation and project constraints before changing files.',
  'Focus on root-cause depth for the primary goal without unrelated scope expansion or superficial band-aid patches.',
  'For code changes, add a failing test first, then implement and verify it passes.',
  'Preserve uncommitted user changes and report actual changes, verification commands, and unverified items.',
]

export function optimizeCodingPrompt(input: PromptOptimizationInput | string): PromptOptimizationResult {
  const normalizedInput = normalizeInput(input)
  const rawPrompt = normalizedInput.rawPrompt.trim()
  if (!rawPrompt) throw new Error('Prompt input is required.')

  const language = resolveLanguage(rawPrompt, normalizedInput.language)
  const clauses = splitClauses(rawPrompt)
  const intentType = detectIntentType(rawPrompt)
  const objective = buildObjective({ rawPrompt, title: normalizedInput.title, clauses, language, intentType })
  const context = buildContext(normalizedInput, clauses, language)
  const userConstraints = uniqueLines(extractByKeywords(clauses, constraintKeywords(language)))
  const constraints = uniqueLines([
    ...userConstraints,
    ...defaultConstraints(language),
  ])
  const userAcceptanceCriteria = uniqueLines([
    ...normalizeList(normalizedInput.successCriteria),
    ...extractByKeywords(clauses, acceptanceKeywords(language)),
  ])
  const acceptanceCriteria = uniqueLines([
    ...userAcceptanceCriteria,
    ...defaultAcceptanceCriteria(language),
  ]).slice(0, 8)
  const executionRules = language === 'zh' ? ZH_EXECUTION_RULES : EN_EXECUTION_RULES
  const deliverables = buildDeliverables(language, intentType)
  const risks = buildRisks(language)
  const missingInfo = detectMissingInfo(rawPrompt, normalizedInput, language)
  const missingInfoQuestions = missingInfo.map(item => missingInfoQuestion(item, language))
  const improvements = buildImprovements(language)
  const summary = summarizeIntent(objective, intentType, language)
  const sections: PromptOptimizationSections = {
    objective,
    context,
    constraints,
    acceptanceCriteria,
    executionRules,
    deliverables,
    risks,
    missingInfoQuestions,
  }
  const repoFacts = collectRepoFacts(normalizedInput.cwd)
  const proofContract = buildProofContract({
    goal: objective,
    nonGoals: constraints.slice(0, 2),
    verificationCommands: repoFacts.verifyCommands.slice(0, 3),
    cwd: normalizedInput.cwd,
    language,
  })
  const mode: PromptOptimizationMode = normalizedInput.mode === 'detailed' ? 'detailed' : 'compact'
  const optimizedPrompt = renderOptimizedPrompt({
    language,
    originalPrompt: rawPrompt,
    intentType,
    sections,
    level: normalizedInput.level,
    mode,
    proofContract,
  })
  const score = scorePrompt({
    rawPrompt,
    clauses,
    acceptanceCriteria: userAcceptanceCriteria,
    constraints: userConstraints,
    missingInfo,
  })

  return {
    originalPrompt: rawPrompt,
    optimizedPrompt,
    language,
    intent: { type: intentType, summary },
    sections,
    quality: { score, missingInfo, improvements },
    stats: {
      originalChars: rawPrompt.length,
      optimizedChars: optimizedPrompt.length,
    },
    proofContract,
    repoFacts,
  }
}

function normalizeInput(input: PromptOptimizationInput | string): PromptOptimizationInput {
  if (typeof input === 'string') return { rawPrompt: input }
  return input
}

function resolveLanguage(rawPrompt: string, language?: PromptOptimizationLanguageInput): PromptOptimizationLanguage {
  if (language === 'zh' || language === 'en') return language
  return /[\u3400-\u9fff]/u.test(rawPrompt) ? 'zh' : 'en'
}

function splitClauses(rawPrompt: string): string[] {
  return rawPrompt
    .split(/[\r\n。；;，,、.!?？]+/u)
    .map(item => item.trim())
    .filter(Boolean)
}

function detectIntentType(rawPrompt: string): PromptIntentType {
  const lower = rawPrompt.toLowerCase()
  if (hasAny(lower, ['bug', 'fix', 'error', 'crash', '修复', '错误', '异常', '失败'])) return 'bugfix'
  if (hasAny(lower, ['refactor', 'restructure', '重构', '改造'])) return 'refactor'
  if (hasAny(lower, ['review', 'audit', '检查', '评审', '审查'])) return 'review'
  if (hasAny(lower, ['doc', 'readme', '文档', '教程'])) return 'docs'
  if (hasAny(lower, ['research', '调研', '研究'])) return 'research'
  if (hasAny(lower, ['implement', 'build', 'create', 'add', 'support', 'capability', 'feature', '实现', '构建', '新增', '支持', '做一个', '功能', '能力', '自动'])) return 'feature'
  if (hasAny(lower, ['optimize', 'optimization', '性能', '优化'])) return 'optimization'
  return 'unknown'
}

function buildObjective(options: {
  rawPrompt: string
  title?: string
  clauses: string[]
  language: PromptOptimizationLanguage
  intentType: PromptIntentType
}): string {
  const normalized = options.rawPrompt.replace(/\s+/g, ' ').trim()
  const base = normalized.length <= 160
    ? normalized.replace(/[。.!！?？]+$/u, '')
    : (options.clauses[0] ?? normalized.slice(0, 160))
  const titlePrefix = options.title ? `${options.title}: ` : ''
  if (options.language === 'zh') {
    return `${titlePrefix}实现并交付：${base}。`
  }
  return `${titlePrefix}Implement and deliver: ${base}.`
}

function buildContext(input: PromptOptimizationInput, clauses: string[], language: PromptOptimizationLanguage): string[] {
  const context = extractByKeywords(clauses, contextKeywords(language))
  if (input.files?.length) context.push(`${language === 'zh' ? '相关文件' : 'Relevant files'}: ${input.files.join(', ')}`)
  if (input.services?.length) context.push(`${language === 'zh' ? '相关服务' : 'Relevant services'}: ${input.services.join(', ')}`)
  if (input.level) context.push(`${language === 'zh' ? '任务等级' : 'Task level'}: ${input.level}`)
  if (context.length > 0) return uniqueLines(context)
  return [language === 'zh'
    ? '上下文不足时，先从仓库现状、现有文档、测试和配置中补齐，不自行假设业务事实。'
    : 'When context is incomplete, derive it from the repository, docs, tests, and config instead of inventing business facts.']
}

function defaultConstraints(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? [
        '忠于用户真实意图，禁止擅自改写需求或扩散到无关模块。',
        '信息不足时显式标注假设并逐题澄清，不猜着写。',
      ]
    : [
        'Preserve true user intent without drifting into unrelated modules.',
        'When context is missing, surface explicit assumptions and clarify one step at a time.',
      ]
}

function defaultAcceptanceCriteria(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? [
        '核心闭环完整打通并覆盖原始需求的关键对象、动作与边界。',
        '附真实可复现的实证验证结果（测试/构建/截图/前后指标对比）。',
        '从根因解决而非临时凑合补丁。',
      ]
    : [
        'Core end-to-end behavior covers key objects, actions, and boundaries.',
        'Attach reproducible empirical proof (tests, build, screenshots, or before/after metrics).',
        'Resolve root causes rather than adding superficial workarounds.',
      ]
}

function buildDeliverables(language: PromptOptimizationLanguage, intentType: PromptIntentType): string[] {
  if (language === 'zh') {
    const deliverables = ['完成可落地的实现或配置改动。', '补充或更新必要测试。', '同步必要文档或使用说明。']
    if (intentType === 'review') return ['输出按严重程度排序的问题清单。', '给出文件/行号证据和可执行修复建议。']
    if (intentType === 'docs') return ['更新目标文档。', '确保示例、命令和入口说明一致。']
    return deliverables
  }
  const deliverables = ['Deliver the implementation or configuration change.', 'Add or update required tests.', 'Update required documentation or usage notes.']
  if (intentType === 'review') return ['Return findings ordered by severity.', 'Include file/line evidence and actionable fixes.']
  if (intentType === 'docs') return ['Update the target documentation.', 'Keep examples, commands, and entry points consistent.']
  return deliverables
}

function buildRisks(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? [
        '需求边界不清可能导致实现范围扩大。',
        '只做文本优化但未接入执行链路，会导致能力不可用。',
        '未验证就声称完成会破坏工作流可信度。',
      ]
    : [
        'Unclear boundaries can expand implementation scope.',
        'Text-only optimization without workflow integration leaves the capability unused.',
        'Claiming completion without validation weakens workflow trust.',
      ]
}

function detectMissingInfo(rawPrompt: string, input: PromptOptimizationInput, language: PromptOptimizationLanguage): string[] {
  const lower = rawPrompt.toLowerCase()
  const missing: string[] = []
  if (!hasAny(lower, language === 'zh' ? ['验收', '成功', '测试', '验证', '标准'] : ['acceptance', 'success', 'test', 'verify', 'standard'])) {
    missing.push(language === 'zh' ? '验收标准' : 'acceptance criteria')
  }
  if (!input.files?.length && !hasAny(lower, language === 'zh' ? ['文件', '模块', '仓库', '项目'] : ['file', 'module', 'repo', 'project'])) {
    missing.push(language === 'zh' ? '影响范围' : 'affected scope')
  }
  if (!hasAny(lower, language === 'zh' ? ['不要', '不能', '边界', '约束', '保留'] : ['do not', 'boundary', 'constraint', 'preserve'])) {
    missing.push(language === 'zh' ? '约束边界' : 'constraints')
  }
  return missing
}

function missingInfoQuestion(item: string, language: PromptOptimizationLanguage): string {
  if (language === 'zh') return `请补充：${item}是什么？`
  return `Clarify the ${item}.`
}

function buildImprovements(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? ['补齐结构层次', '显式化验收标准', '加入执行边界和验证要求', '降低模型理解歧义']
    : ['Add structure', 'Make acceptance criteria explicit', 'Add boundaries and validation rules', 'Reduce model ambiguity']
}

function summarizeIntent(objective: string, intentType: PromptIntentType, language: PromptOptimizationLanguage): string {
  if (language === 'zh') return `${intentType}：${objective}`
  return `${intentType}: ${objective}`
}

function scorePrompt(options: {
  rawPrompt: string
  clauses: string[]
  acceptanceCriteria: string[]
  constraints: string[]
  missingInfo: string[]
}): number {
  let score = 45
  if (options.rawPrompt.length >= 30) score += 12
  if (options.clauses.length >= 2) score += 8
  if (options.acceptanceCriteria.length >= 3) score += 20
  else if (options.acceptanceCriteria.length >= 1) score += 12
  if (options.constraints.length >= 2) score += 12
  else if (options.constraints.length >= 1) score += 6
  score -= options.missingInfo.length * 6
  return Math.max(15, Math.min(95, score))
}

function renderOptimizedPrompt(options: {
  language: PromptOptimizationLanguage
  originalPrompt: string
  intentType: PromptIntentType
  sections: PromptOptimizationSections
  level?: string
  mode: PromptOptimizationMode
  proofContract: ProofContract
}): string {
  const verifyText = options.proofContract.verificationCommands.map(c => `\`${c}\``).join(' / ') || 'npm test'
  if (options.mode === 'compact') {
    if (options.language === 'zh') {
      return [
        '# Coding Prompt',
        '',
        '## 任务目标',
        `${options.sections.objective} (意图: ${options.intentType})`,
        '',
        '## 输入与输出边界',
        `- 上下文: ${options.sections.context[0] ?? '基于当前仓库现状补齐'}`,
        `- 约束: ${options.sections.constraints.slice(0, 2).join('；')}`,
        `- 实证命令: ${verifyText}（禁止未验证或表面凑合补丁）`,
        '',
        renderList('## 验收标准', options.sections.acceptanceCriteria.slice(0, 2)),
        renderList('## 执行要求', options.sections.executionRules.slice(0, 2)),
        ...(options.sections.missingInfoQuestions.length
          ? ['', renderList('## 待澄清问题', options.sections.missingInfoQuestions.slice(0, 3))]
          : []),
      ].filter(Boolean).join('\n')
    }
    return [
      '# Coding Prompt',
      '',
      '## Objective',
      `${options.sections.objective} (intent: ${options.intentType})`,
      '',
      '## Input & Proof Contract',
      `- Context: ${options.sections.context[0] ?? 'Inspect repository state first'}`,
      `- Constraints: ${options.sections.constraints.slice(0, 2).join('; ')}`,
      `- Verify: ${verifyText} (root-cause fix only, attach empirical proof)`,
      '',
      renderList('## Acceptance Criteria', options.sections.acceptanceCriteria.slice(0, 2)),
      renderList('## Execution Rules', options.sections.executionRules.slice(0, 2)),
      ...(options.sections.missingInfoQuestions.length
        ? ['', renderList('## Clarification Questions', options.sections.missingInfoQuestions.slice(0, 3))]
        : []),
    ].filter(Boolean).join('\n')
  }

  if (options.language === 'zh') {
    return [
      '# Coding Prompt',
      '',
      '## 任务目标',
      `${options.sections.objective} (意图: ${options.intentType})`,
      '',
      '## 输入与输出边界',
      '- 输入：原始需求、仓库现状、相关代码与测试；输出：纵深改动、实证命令结果与风险说明。',
      '',
      renderList('## 背景与上下文', options.sections.context),
      renderList('## 约束与边界', options.sections.constraints),
      renderList('## 验收标准', options.sections.acceptanceCriteria),
      renderList('## 执行要求', options.sections.executionRules),
      ...(options.sections.missingInfoQuestions.length
        ? [renderList('## 待澄清问题', options.sections.missingInfoQuestions)]
        : []),
    ].filter(Boolean).join('\n')
  }

  return [
    '# Coding Prompt',
    '',
    '## Objective',
    `${options.sections.objective} (intent: ${options.intentType})`,
    '',
    '## Input and Output Boundaries',
    '- Input: request, repo state, relevant files & tests; Output: root-cause changes, empirical proof, and risks.',
    '',
    renderList('## Context', options.sections.context),
    renderList('## Constraints', options.sections.constraints),
    renderList('## Acceptance Criteria', options.sections.acceptanceCriteria),
    renderList('## Execution Rules', options.sections.executionRules),
    ...(options.sections.missingInfoQuestions.length
      ? [renderList('## Clarification Questions', options.sections.missingInfoQuestions)]
      : []),
  ].filter(Boolean).join('\n')
}

function renderList(title: string, items: string[]): string {
  return [title, ...items.map(item => `- ${item}`)].join('\n')
}

function normalizeList(items?: string[]): string[] {
  return (items ?? []).map(item => item.trim()).filter(Boolean)
}

function extractByKeywords(clauses: string[], keywords: string[]): string[] {
  return clauses.filter(clause => hasAny(clause.toLowerCase(), keywords))
}

function hasAny(value: string, keywords: string[]): boolean {
  return keywords.some(keyword => value.includes(keyword.toLowerCase()))
}

function uniqueLines(items: string[]): string[] {
  return Array.from(new Set(items.map(item => item.trim()).filter(Boolean)))
}

function constraintKeywords(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? ['要求', '必须', '不要', '不能', '保留', '边界', '约束', '默认', '兼容']
    : ['must', 'require', 'do not', 'cannot', 'preserve', 'boundary', 'constraint', 'default', 'compatible']
}

function acceptanceKeywords(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? ['验收', '成功', '测试', '验证', '标准', '确保']
    : ['acceptance', 'success', 'test', 'verify', 'standard', 'ensure']
}

function contextKeywords(language: PromptOptimizationLanguage): string[] {
  return language === 'zh'
    ? ['项目', '仓库', '文件', '模块', '系统', '用户', 'agent', '模型']
    : ['project', 'repo', 'file', 'module', 'system', 'user', 'agent', 'model']
}
