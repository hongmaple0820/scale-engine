import { AmbiguityScorer } from '../workflow/cognitive/AmbiguityScorer.js'
import { createGrillingSessionManager } from '../skills/GrillingSessionSkill.js'
import type { GrillingTopic } from '../skills/GrillingTemplates.js'
import { buildProofContract, collectRepoFacts, type ProofContract, type RepoFacts } from './ProofContract.js'

export interface AlignOption {
  id: string
  label: string
  explanation: string
  recommended?: boolean
}

export interface AlignQuestion {
  id: string
  dimension: string
  question: string
  options: AlignOption[]
  defaultOptionId: string
}

export interface PromptAlignInput {
  rawPrompt: string
  cwd?: string
  topic?: GrillingTopic
  answers?: Record<string, string>
  language?: 'zh' | 'en' | 'auto'
}

export interface PromptAlignResult {
  originalPrompt: string
  language: 'zh' | 'en'
  restatement: {
    goal: string
    coreContradiction: string
    nonGoals: string
  }
  ambiguity: {
    score: number
    blocked: boolean
    requiresQuestioning: boolean
    shouldProceed: boolean
  }
  repoFacts: RepoFacts
  answeredCount: number
  remainingCount: number
  readyToDispatch: boolean
  nextQuestion: AlignQuestion | null
  decisions: Array<{ id: string; answer: string }>
  proofContract: ProofContract
  alignedPrompt: string
}

function buildDynamicQuestions(
  rawPrompt: string,
  language: 'zh' | 'en',
  repoFacts: RepoFacts,
  topic: GrillingTopic,
  ambiguityDimensions: Record<string, number>,
): AlignQuestion[] {
  const questions: AlignQuestion[] = []
  const stackLabel = repoFacts.stack.join(' / ') || 'TypeScript'
  const verifyDefault = repoFacts.verifyCommands.slice(0, 2).join(' + ') || 'npm test'

  if ((ambiguityDimensions.goalClarity ?? 0) > 0.25 || (ambiguityDimensions.riskBoundaries ?? 0) > 0.25) {
    questions.push({
      id: 'scope-depth',
      dimension: 'goalClarity',
      question: language === 'zh'
        ? '这次改造优先采用哪种交付深度？'
        : 'Which delivery depth should this change optimize for?',
      defaultOptionId: 'root-cause',
      options: [
        {
          id: 'root-cause',
          label: language === 'zh' ? '根因重构并打通闭环 (Recommended)' : 'Root-cause refactor & end-to-end loop (Recommended)',
          explanation: language === 'zh' ? '解决底层瓶颈并补全前端/后端/门禁闭环' : 'Fix underlying bottleneck and complete E2E loop',
          recommended: true,
        },
        {
          id: 'targeted-fix',
          label: language === 'zh' ? '仅修当前指定问题' : 'Targeted fix on current issue only',
          explanation: language === 'zh' ? '不动周边模块，最小影响面快速止血' : 'Limit changes strictly to the named defect',
        },
        {
          id: 'arena-compare',
          label: language === 'zh' ? '并行做 2 个原型方案实证对比' : 'Compare 2 prototypes empirically via /arena',
          explanation: language === 'zh' ? '适合高风险架构或 UI 改版' : 'Best for high-leverage architecture or UI bets',
        },
      ],
    })
  }

  if ((ambiguityDimensions.acceptanceCriteria ?? 0) > 0.25 || (ambiguityDimensions.qualityStandards ?? 0) > 0.25) {
    questions.push({
      id: 'proof-gate',
      dimension: 'acceptanceCriteria',
      question: language === 'zh'
        ? `验收时必须以哪组实证为准？（当前识别技术栈：${stackLabel}）`
        : `Which empirical proof gate should lock completion? (Stack: ${stackLabel})`,
      defaultOptionId: 'repo-gates',
      options: [
        {
          id: 'repo-gates',
          label: language === 'zh' ? `全量标准门禁 (${verifyDefault}) (Recommended)` : `Standard repo gates (${verifyDefault}) (Recommended)`,
          explanation: language === 'zh' ? '运行仓库真实 typecheck/lint/test 并附退出码' : 'Run real typecheck/lint/test commands and report exit codes',
          recommended: true,
        },
        {
          id: 'e2e-visual',
          label: language === 'zh' ? '标准门禁 + 浏览器截图/性能对比' : 'Repo gates + browser screenshots/benchmark',
          explanation: language === 'zh' ? '适合 Dashboard UI 与性能敏感改造' : 'For UI and performance-critical work',
        },
        {
          id: 'unit-only',
          label: language === 'zh' ? '仅最小相关单测' : 'Targeted unit tests only',
          explanation: language === 'zh' ? '快速迭代草稿阶段' : 'Fast iteration draft only',
        },
      ],
    })
  }

  // Pull the opening decision node from GrillingSessionManager so the legacy tree stays wired
  const grill = createGrillingSessionManager()
  const session = grill.startSession(topic)
  const firstStep = grill.handleAnswer(session.id, session.topic === 'requirement-clarity' ? 'internal' : session.topic === 'design-depth' ? 'deep' : 'backend')
  if (firstStep.type === 'question' && firstStep.question && questions.length < 3 && rawPrompt.length < 40) {
    const q = firstStep.question
    const firstOpt = q.options[0]
    if (firstOpt) {
      questions.push({
        id: `grill-${q.id}`,
        dimension: 'context',
        question: q.question,
        defaultOptionId: firstOpt.id,
        options: q.options.map((o, idx) => ({
          id: o.id,
          label: idx === 0 ? `${o.label} (Recommended)` : o.label,
          explanation: o.explanation,
          recommended: idx === 0,
        })),
      })
    }
  }

  return questions
}

export function alignPrompt(input: PromptAlignInput): PromptAlignResult {
  const rawPrompt = input.rawPrompt.trim()
  if (!rawPrompt) throw new Error('rawPrompt is required for alignPrompt')

  const language: 'zh' | 'en' = input.language === 'zh' || input.language === 'en'
    ? input.language
    : (/[\u3400-\u9fff]/u.test(rawPrompt) ? 'zh' : 'en')

  const repoFacts = collectRepoFacts(input.cwd)
  const scorer = new AmbiguityScorer()
  const ambiguityResult = scorer.analyzeRequirement(rawPrompt)

  const topic: GrillingTopic = input.topic
    ?? (/(ui|ux|design|界面|设计|交互)/i.test(rawPrompt)
      ? 'design-depth'
      : /(react|vue|sqlite|db|架构|技术)/i.test(rawPrompt)
        ? 'tech-selection'
        : 'requirement-clarity')

  const allQuestions = buildDynamicQuestions(
    rawPrompt,
    language,
    repoFacts,
    topic,
    ambiguityResult.dimensions as unknown as Record<string, number>,
  )

  const answers = input.answers ?? {}
  const answeredDecisions: Array<{ id: string; answer: string }> = []
  const unanswered: AlignQuestion[] = []

  for (const q of allQuestions) {
    if (answers[q.id] !== undefined && String(answers[q.id]).trim() !== '') {
      answeredDecisions.push({ id: q.id, answer: String(answers[q.id]).trim() })
    } else {
      unanswered.push(q)
    }
  }

  const nextQuestion = unanswered[0] ?? null
  const readyToDispatch = nextQuestion === null

  const cleanGoal = rawPrompt.replace(/[。.!！?？]+$/u, '')
  const restatement = language === 'zh'
    ? {
        goal: `目标：围绕 ${repoFacts.projectName}（${repoFacts.stack.join('/') || 'Node/TS'}）实现「${cleanGoal}」。`,
        coreContradiction: ambiguityResult.totalScore > 0.2
          ? '核心矛盾：当前输入仍缺少明确的验收边界或影响范围，直接开工极易导致理解偏差与返工。'
          : '核心矛盾：需在保证现有功能零回退的前提下，从根因落地改动并给出实证。',
        nonGoals: '非目标：不修改与本目标无关的模块，不靠跳过测试或局部补丁蒙混过关。',
      }
    : {
        goal: `Goal: Deliver "${cleanGoal}" in ${repoFacts.projectName} (${repoFacts.stack.join('/') || 'Node/TS'}).`,
        coreContradiction: ambiguityResult.totalScore > 0.2
          ? 'Core tension: Acceptance bounds or scope remain ambiguous, creating rework risk if implementation starts immediately.'
          : 'Core tension: Solve the root cause cleanly without breaking existing contracts, backed by empirical proof.',
        nonGoals: 'Non-goals: Do not touch unrelated modules or ship unverified workarounds.',
      }

  const decisionSummary = answeredDecisions.map(d => `${d.id}=${d.answer}`)
  const proofContract = buildProofContract({
    goal: cleanGoal,
    domainAnchors: decisionSummary,
    cwd: input.cwd,
    language,
  })

  const alignedPrompt = language === 'zh'
    ? [
        '## 对齐摘要 (3-Sentence Restatement)',
        `- ${restatement.goal}`,
        `- ${restatement.coreContradiction}`,
        `- ${restatement.nonGoals}`,
        ...(decisionSummary.length > 0 ? [`- 已确认决策: ${decisionSummary.join(', ')}`] : []),
        `- 实证命令: ${proofContract.verificationCommands.map(c => `\`${c}\``).join(' / ')}`,
      ].join('\n')
    : [
        '## Alignment Restatement',
        `- ${restatement.goal}`,
        `- ${restatement.coreContradiction}`,
        `- ${restatement.nonGoals}`,
        ...(decisionSummary.length > 0 ? [`- Confirmed decisions: ${decisionSummary.join(', ')}`] : []),
        `- Verification: ${proofContract.verificationCommands.map(c => `\`${c}\``).join(' / ')}`,
      ].join('\n')

  return {
    originalPrompt: rawPrompt,
    language,
    restatement,
    ambiguity: {
      score: Number(ambiguityResult.totalScore.toFixed(2)),
      blocked: ambiguityResult.blocked,
      requiresQuestioning: ambiguityResult.requiresQuestioning,
      shouldProceed: ambiguityResult.shouldProceed,
    },
    repoFacts,
    answeredCount: answeredDecisions.length,
    remainingCount: unanswered.length,
    readyToDispatch,
    nextQuestion,
    decisions: answeredDecisions,
    proofContract,
    alignedPrompt,
  }
}
