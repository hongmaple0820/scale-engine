import { buildProofContract, formatProofContractMarkdown, type ProofContract } from './ProofContract.js'

export interface PromptSharpenInput {
  rawPrompt: string
  files?: string[]
  cwd?: string
  language?: 'zh' | 'en' | 'auto'
}

export interface PromptSharpenResult {
  originalPrompt: string
  language: 'zh' | 'en'
  sprawlDetected: boolean
  sprawlSignals: string[]
  antiPatchWarnings: string[]
  primaryBottleneck: string
  deferredScope: string[]
  rootCauseDirective: string
  proofContract: ProofContract
  sharpenedPrompt: string
}

const ANTI_PATCH_PATTERNS = [
  /最小补丁/,
  /最小改动/,
  /凑合/,
  /先绕过/,
  /minimal patch/i,
  /quick workaround/i,
  /temporary hack/i,
  /band-?aid/i,
]

export function sharpenPrompt(input: PromptSharpenInput): PromptSharpenResult {
  const rawPrompt = input.rawPrompt.trim()
  if (!rawPrompt) throw new Error('rawPrompt is required for /sharpen')

  const language: 'zh' | 'en' = input.language === 'zh' || input.language === 'en'
    ? input.language
    : (/[\u3400-\u9fff]/u.test(rawPrompt) ? 'zh' : 'en')

  const clauses = rawPrompt
    .split(/[\r\n。；;，,、]+/u)
    .map(c => c.trim())
    .filter(Boolean)

  const sprawlSignals: string[] = []
  if (clauses.length >= 4) {
    sprawlSignals.push(language === 'zh' ? `单次请求包含 ${clauses.length} 个独立子诉求，存在“摊大饼”风险` : `Request bundles ${clauses.length} separate clauses (risk of shallow sprawl)`)
  }
  if ((input.files?.length ?? 0) > 5) {
    sprawlSignals.push(language === 'zh' ? `涉及 ${input.files?.length} 个文件，建议聚焦唯一主链路` : `Touches ${input.files?.length} files; focus on one primary bottleneck first`)
  }

  const antiPatchWarnings: string[] = []
  for (const re of ANTI_PATCH_PATTERNS) {
    if (re.test(rawPrompt)) {
      antiPatchWarnings.push(language === 'zh'
        ? '检测到“最小补丁/绕过”倾向：pstack 原则优先根因重构与纵向做透，而非表面打补丁。'
        : 'Detected band-aid/minimal-patch framing: prioritize root-cause depth over superficial workarounds.')
      break
    }
  }

  const primaryBottleneck = clauses[0] ?? rawPrompt
  const deferredScope = clauses.length > 2 ? clauses.slice(2) : []
  const sprawlDetected = sprawlSignals.length > 0

  const rootCauseDirective = language === 'zh'
    ? '聚焦上述唯一核心瓶颈向纵深打磨：从数据模型、核心接口与调用链根因重构，不做无关模块的表面修补。'
    : 'Focus deeply on the single primary bottleneck above: fix root causes across data model, contracts, and call paths rather than surface patches.'

  const proofContract = buildProofContract({
    goal: primaryBottleneck,
    nonGoals: deferredScope.length > 0
      ? deferredScope.map(item => (language === 'zh' ? `本轮延后：${item}` : `Deferred for next slice: ${item}`))
      : undefined,
    cwd: input.cwd,
    language,
  })

  const lines = language === 'zh'
    ? [
        '## /sharpen 纵深打磨合约',
        `- 核心瓶颈: ${primaryBottleneck}`,
        `- 根因指令: ${rootCauseDirective}`,
        ...(deferredScope.length > 0 ? [`- 暂缓支线 (${deferredScope.length}): ${deferredScope.join('；')}`] : []),
        ...(input.files?.length ? [`- 锚定文件: ${input.files.join(', ')}`] : []),
        '',
        formatProofContractMarkdown(proofContract, 'zh'),
      ]
    : [
        '## /sharpen Depth Contract',
        `- Primary bottleneck: ${primaryBottleneck}`,
        `- Root-cause directive: ${rootCauseDirective}`,
        ...(deferredScope.length > 0 ? [`- Deferred scope (${deferredScope.length}): ${deferredScope.join('; ')}`] : []),
        ...(input.files?.length ? [`- Anchor files: ${input.files.join(', ')}`] : []),
        '',
        formatProofContractMarkdown(proofContract, 'en'),
      ]

  return {
    originalPrompt: rawPrompt,
    language,
    sprawlDetected,
    sprawlSignals,
    antiPatchWarnings,
    primaryBottleneck,
    deferredScope,
    rootCauseDirective,
    proofContract,
    sharpenedPrompt: lines.join('\n'),
  }
}
