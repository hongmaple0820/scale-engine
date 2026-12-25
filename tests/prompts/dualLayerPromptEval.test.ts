import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_BEHAVIOR_ANTI_PATTERNS,
  comparePromptVariants,
  evaluateBehaviorSuite,
  evaluateDualLayerPrompt,
  evaluateTriggerSuite,
  formatDualLayerEvalReport,
  formatPromptCompareReport,
  loadCandidateVariantFromFile,
  loadDualLayerSpecFromFile,
  loadSkillEvalSpecFromDir,
  tokenizeBilingual,
  type DualLayerPromptSpec,
} from '../../src/prompts/DualLayerPromptEval.js'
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

describe('DualLayerPromptEval', () => {
  it('scores bilingual EN + CJK bigram triggers with precision, recall, F1, and false-positive tracking', () => {
    const tokens = tokenizeBilingual('Use multi-agent swarm governance; 适用于多智能体协作编排与记忆演进')
    expect(tokens.has('multi')).toBe(true)
    expect(tokens.has('swarm')).toBe(true)
    expect(tokens.has('多智')).toBe(true)
    expect(tokens.has('智能')).toBe(true)
    expect(tokens.has('use')).toBe(false) // stopword filtered

    const result = evaluateTriggerSuite({
      name: 'agentic-workflow-and-swarm',
      description:
        'Orchestrating multi-agent swarms, optimizing AGENTS.md context budgets, and 3-tier memory pipelines. 适用于多智能体协作编排、ACI 代码检索定位与三层记忆演进。',
      shouldTrigger: [
        'Orchestrate multi-agent swarms with AGENTS.md budgets',
        '需要提升多智能体协作效率，做三层记忆演进和代码检索定位',
        'Design a 3-tier memory pipeline for multi-agent governance',
      ],
      shouldNotTrigger: [
        'Automate Windows desktop clicks and Playwright E2E assertions',
        'Audit CSS tokens for 390px narrow mobile navigation',
        'Record a 2K promo video with ffmpeg audio mastering',
      ],
    })

    expect(result.truePositives).toBe(3)
    expect(result.falseNegatives).toBe(0)
    expect(result.falsePositives).toBe(0)
    expect(result.trueNegatives).toBe(3)
    expect(result.recall).toBe(1)
    expect(result.precision).toBe(1)
    expect(result.f1).toBe(1)
    expect(result.passed).toBe(true)
  })

  it('flags false negatives and false positives accurately in Layer 1', () => {
    const result = evaluateTriggerSuite({
      description: 'CSS typography and narrow-viewport mobile navigation audit',
      shouldTrigger: [
        'Audit narrow-viewport mobile navigation CSS tokens',
        'Deploy Kubernetes ingress TLS certificates',
      ],
      shouldNotTrigger: [
        'Check mobile navigation typography layout',
      ],
      threshold: 0.35,
      minRecall: 0.8,
      maxFalsePositives: 0,
    })

    expect(result.truePositives).toBe(1)
    expect(result.falseNegatives).toBe(1)
    expect(result.falsePositives).toBe(1)
    expect(result.trueNegatives).toBe(0)
    expect(result.recall).toBe(0.5)
    expect(result.precision).toBe(0.5)
    expect(result.f1).toBe(0.5)
    expect(result.passed).toBe(false)
  })

  it('evaluates Layer 2 behavioral rubric (mustInclude, mustExclude, CJK-aware maxTokens) and emits TextGrad hints', () => {
    const failing = evaluateBehaviorSuite({
      cases: [
        {
          id: 'missing-proof',
          text: 'Read C:\\Users\\alice\\repo\\src\\app.ts and TODO fix later. 这是一段很长的中文说明用来测试预算超限。',
          mustInclude: ['ProofContract', /verify/i],
          mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
          maxTokens: 15,
        },
        {
          id: 'clean-case',
          text: 'Verify with ProofContract and run vitest.',
          mustInclude: ['ProofContract', /verify/i],
          mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
          maxTokens: 100,
        },
      ],
    })

    expect(failing.totalCount).toBe(2)
    expect(failing.passedCount).toBe(1)
    expect(failing.passRate).toBe(0.5)
    expect(failing.passed).toBe(false)

    const failedCase = failing.cases[0]
    expect(failedCase.passed).toBe(false)
    expect(failedCase.missingIncludes).toContain('ProofContract')
    expect(failedCase.missingIncludes).toContain('/verify/i')
    expect(failedCase.matchedExcludes.length).toBeGreaterThanOrEqual(2)
    expect(failedCase.tokenBudgetExceeded).toBe(true)
    expect(failedCase.revisionHints.some(h => h.includes('Missing required assertion'))).toBe(true)
    expect(failedCase.revisionHints.some(h => h.includes('forbidden anti-pattern/leak'))).toBe(true)
    expect(failedCase.revisionHints.some(h => h.includes('Token budget exceeded'))).toBe(true)
    expect(failing.revisionHints.length).toBeGreaterThanOrEqual(3)
  })

  it('compares A/B prompt variants with promote, tie, and reject verdicts on the same suite', () => {
    const baselineSpec: DualLayerPromptSpec = {
      id: 'memory-eval',
      name: 'memory-eval',
      description: 'Memory pipeline helper for logs.',
      promptText: 'Use memory pipeline helper and TODO add checks.',
      shouldTrigger: [
        'Design a 3-tier cognitive memory pipeline for agent instincts',
        'Promote verified cortex instincts into executable skills',
        '三层记忆演进与本能晋升为可执行技能',
      ],
      shouldNotTrigger: [
        'Audit CSS tokens for 390px mobile navigation',
        'Configure cloud DNS records for blog',
      ],
      behavior: {
        text: 'Use memory pipeline helper and TODO add checks.',
        mustInclude: ['ProofContract'],
        mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
        maxTokens: 300,
      },
    }

    // Promote: improved description + clean behavioral text
    const promoted = comparePromptVariants(baselineSpec, {
      id: 'memory-eval-v2',
      description:
        'Design a 3-tier cognitive memory pipeline and promote verified cortex instincts into executable skills. 适用于三层记忆演进与本能晋升为可执行技能。',
      promptText: 'Follow the 3-tier memory pipeline and enforce ProofContract verification.',
    })

    expect(promoted.verdict).toBe('promote')
    expect(promoted.deltas.overallScore).toBeGreaterThan(0)
    expect(promoted.deltas.triggerF1).toBeGreaterThan(0)
    expect(promoted.deltas.behaviorPassRate).toBe(1)
    expect(promoted.deltas.falsePositives).toBe(0)
    expect(promoted.candidate.passed).toBe(true)
    expect(formatPromptCompareReport(promoted)).toContain('PROMOTE')

    // Tie: identical variant
    const tied = comparePromptVariants(baselineSpec, {
      description: baselineSpec.description,
      promptText: baselineSpec.promptText,
    })
    expect(tied.verdict).toBe('tie')
    expect(tied.deltas.overallScore).toBe(0)
    expect(tied.deltas.triggerF1).toBe(0)

    // Reject: candidate introduces false positive on shouldNotTrigger + drops behavior pass rate
    const passingBaseline: DualLayerPromptSpec = {
      ...baselineSpec,
      description:
        'Design a 3-tier cognitive memory pipeline and promote verified cortex instincts into executable skills. 适用于三层记忆演进与本能晋升为可执行技能。',
      promptText: 'Enforce ProofContract verification for 3-tier memory.',
      behavior: {
        text: 'Enforce ProofContract verification for 3-tier memory.',
        mustInclude: ['ProofContract'],
        mustExclude: [...DEFAULT_BEHAVIOR_ANTI_PATTERNS],
        maxTokens: 300,
      },
    }

    const rejected = comparePromptVariants(passingBaseline, {
      description:
        'Design a 3-tier cognitive memory pipeline, audit CSS tokens for 390px mobile navigation, and configure cloud DNS records.',
      promptText: 'Enforce ProofContract in E:\\Users\\dev\\secret.',
    })
    expect(rejected.verdict).toBe('reject')
    expect(rejected.deltas.falsePositives).toBeGreaterThan(0)
    expect(rejected.deltas.behaviorPassRate).toBeLessThan(0)
    expect(rejected.rationale.length).toBeGreaterThan(0)
  })

  it('loads SKILL.md + evals/triggers.json via loadSkillEvalSpecFromDir and formats unified report', () => {
    const dir = makeTempDir('scale-dual-eval-')
    mkdirSync(join(dir, 'evals'), { recursive: true })

    writeFileSync(
      join(dir, 'SKILL.md'),
      [
        '---',
        'name: cortex-guard-demo',
        'description: Automated workflow gate audit and Cortex instinct promotion for TypeScript repositories. 适用于工作流门禁审计与本能晋升。',
        '---',
        '',
        '# cortex-guard-demo',
        '',
        'Run `scale verify` and validate all workflow gates before shipping.',
        '',
      ].join('\n'),
      'utf8',
    )

    writeFileSync(
      join(dir, 'evals', 'triggers.json'),
      JSON.stringify({
        should_trigger: [
          'Run automated workflow gate audit on TypeScript repositories',
          'Promote Cortex instinct promotion rules in this repo',
          '进行工作流门禁审计和本能晋升检查',
        ],
        should_not_trigger: [
          'Generate Slack animated GIFs for release announcements',
          'Edit Figma component shadow tokens',
        ],
      }, null, 2),
      'utf8',
    )

    const spec = loadSkillEvalSpecFromDir(dir)
    expect(spec.name).toBe('cortex-guard-demo')
    expect(spec.shouldTrigger).toHaveLength(3)
    expect(spec.shouldNotTrigger).toHaveLength(2)

    const evalResult = evaluateDualLayerPrompt(spec)
    expect(evalResult.passed).toBe(true)
    expect(evalResult.overallScore).toBe(100)
    expect(evalResult.trigger.recall).toBe(1)
    expect(evalResult.behavior.passed).toBe(true)

    const formatted = formatDualLayerEvalReport(evalResult)
    expect(formatted).toContain('cortex-guard-demo [PASS]')
    expect(formatted).toContain('Overall Score: 100/100')

    // Also verify JSON spec & candidate file loaders
    const specFile = join(dir, 'spec.json')
    writeFileSync(specFile, JSON.stringify({
      name: 'json-spec-demo',
      description: spec.description,
      promptText: 'Clean instruction with ProofContract.',
      shouldTrigger: spec.shouldTrigger,
      shouldNotTrigger: spec.shouldNotTrigger,
      behavior: {
        mustInclude: ['ProofContract'],
        mustExclude: ['TODO'],
        maxTokens: 200,
      },
    }), 'utf8')
    const loadedSpec = loadDualLayerSpecFromFile(specFile)
    expect(loadedSpec.name).toBe('json-spec-demo')
    expect(evaluateDualLayerPrompt(loadedSpec).passed).toBe(true)

    const candidateMd = join(dir, 'candidate.md')
    writeFileSync(candidateMd, [
      '---',
      'name: candidate-skill',
      'description: Improved workflow gate audit and Cortex instinct promotion.',
      '---',
      '',
      '# candidate-skill',
      '',
      'Includes ProofContract.',
    ].join('\n'), 'utf8')
    const loadedCandidate = loadCandidateVariantFromFile(candidateMd)
    expect(loadedCandidate.name).toBe('candidate-skill')
    expect(loadedCandidate.description).toContain('Improved workflow gate audit')
  })
})
