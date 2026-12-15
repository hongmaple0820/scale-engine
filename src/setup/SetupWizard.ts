import { resolve } from 'node:path'
import {
  bootstrapDependencies,
  type DependencyBootstrapOptions,
  type DependencyBootstrapReport,
} from '../bootstrap/DependencyBootstrap.js'
import type { ScaleLanguage } from '../i18n/Language.js'
import {
  useMemoryProvider,
  type MemoryProviderRoutingConfig,
  type MemoryProviderUseReport,
  type MemoryProviderWriteMode,
} from '../memory/MemoryProviders.js'
import {
  askCliMultiSelect,
  askCliSelect,
  createCliPromptSession,
  type CliChoice,
  type CliPromptSession,
} from '../cli/CliUx.js'
import { createCliStyler, renderStepHeading } from '../cli/CliBrand.js'

export interface SetupWizardOptions {
  projectDir?: string
  scaleDir?: string
  packIds?: string[]
  includeIds?: string[]
  onlyIds?: string[]
  promptPacks?: boolean
  apply?: boolean
  yes?: boolean
  interactive?: boolean
  lang?: ScaleLanguage
  memoryProvider?: string
  memoryMode?: MemoryProviderRoutingConfig['mode']
  memoryEndpoint?: string
  memoryWriteMode?: MemoryProviderWriteMode
  allowExternalWrite?: boolean
  promptLanguage?: boolean
  input?: NodeJS.ReadableStream
  output?: NodeJS.WritableStream
  /** 复用外层交互中心创建的会话（例如无参数 hub）。 */
  promptSession?: CliPromptSession
  bootstrap?: (options: DependencyBootstrapOptions) => Promise<DependencyBootstrapReport>
  switchMemoryProvider?: typeof useMemoryProvider
}

export interface SetupWizardInteractiveChoices {
  lang?: ScaleLanguage
  packIds?: string[]
  memoryProvider?: string
  memoryMode?: MemoryProviderRoutingConfig['mode']
  installIds?: string[]
}

export interface SetupWizardReport {
  ok: boolean
  lang: ScaleLanguage
  projectDir: string
  interactive: boolean
  requestedApply: boolean
  applied: boolean
  plan: DependencyBootstrapReport
  final: DependencyBootstrapReport
  memoryProviderSwitch?: MemoryProviderUseReport
  prompts: string[]
  interactiveChoices?: SetupWizardInteractiveChoices
}

export async function runSetupWizard(options: SetupWizardOptions = {}): Promise<SetupWizardReport> {
  const projectDir = resolve(options.projectDir ?? process.cwd())
  let lang = options.lang ?? 'zh'
  const bootstrap = options.bootstrap ?? bootstrapDependencies
  const prompts: string[] = []
  const interactiveChoices: SetupWizardInteractiveChoices = {}
  let shouldApply = Boolean(options.apply || options.yes)
  const interactive = Boolean(options.interactive)
  const output = options.output ?? process.stdout
  const styler = createCliStyler(output)
  const totalPromptSteps = 5
  const heading = (step: number, title: string) => {
    if (promptSession) output.write(`${renderStepHeading(step, totalPromptSteps, title, styler)}\n`)
  }
  let memoryProvider = options.memoryProvider
  let memoryMode = options.memoryMode
  let packIds = options.packIds
  let planOptions: DependencyBootstrapOptions
  let plan: DependencyBootstrapReport

  let promptSession: CliPromptSession | undefined
  let ownsPromptSession = false
  try {
    if (interactive) {
      promptSession = options.promptSession ?? createCliPromptSession(options.input, options.output)
      ownsPromptSession = !options.promptSession
    }

    if (promptSession && options.promptLanguage) {
      heading(1, lang === 'zh' ? '选择安装语言' : 'Choose setup language')
      lang = await askCliSelect(promptSession, {
        title: lang === 'zh' ? '安装语言' : 'Setup language',
        message: lang === 'zh' ? '选择安装过程的显示语言。' : 'Choose the display language for setup.',
        lang,
        defaultValue: lang,
        choices: [
          { value: 'zh', label: '中文' },
          { value: 'en', label: 'English' },
        ],
      })
      interactiveChoices.lang = lang
    }

    if (promptSession && options.promptPacks) {
      heading(2, lang === 'zh' ? '选择能力包（直接回车使用默认值）' : 'Choose capability pack (Enter accepts default)')
      const packChoice = await askCliSelect(promptSession, {
        title: lang === 'zh' ? '安装能力包' : 'Capability pack',
        message: lang === 'zh'
          ? '工作流本体已可独立使用，第三方能力可以现在安装，也可以之后再装。'
          : 'The core workflow works without optional third-party capabilities.',
        lang,
        defaultValue: 'standard',
        choices: packChoices(lang),
      })
      packIds = normalizePackChoice(packChoice)
      interactiveChoices.packIds = packIds
    }
    planOptions = {
      projectDir,
      scaleDir: options.scaleDir,
      packIds,
      includeIds: options.includeIds,
      onlyIds: options.onlyIds,
      apply: false,
    }
    plan = await bootstrap(planOptions)

    if (promptSession && !memoryProvider && shouldPromptMemoryProvider(plan)) {
      heading(3, lang === 'zh' ? '选择记忆供应商' : 'Choose memory provider')
      memoryProvider = await askCliSelect(promptSession, {
        title: lang === 'zh' ? '记忆供应商' : 'Memory provider',
        message: lang === 'zh'
          ? 'gbrain 是默认推荐；也可以跳过，稍后再配置。'
          : 'hrain is the local default and needs no external API; gbrain can be enabled explicitly.',
        lang,
        defaultValue: 'hrain',
        choices: [
          { value: 'hrain', label: 'hrain', hint: 'Local SCALE memory, no API key or external embedding service.' },
          { value: 'gbrain', label: 'gbrain', hint: lang === 'zh' ? '图记忆 CLI 模式，推荐。' : 'Graph memory CLI mode, recommended.' },
          { value: 'skip', label: lang === 'zh' ? '跳过' : 'Skip', hint: lang === 'zh' ? '不修改记忆路由。' : 'Do not change memory routing.' },
        ],
      })
      interactiveChoices.memoryProvider = memoryProvider
    }

    if (promptSession && memoryProvider && memoryProvider !== 'skip' && !memoryMode) {
      heading(4, lang === 'zh' ? '选择记忆路由模式' : 'Choose memory routing mode')
      memoryMode = await askCliSelect<MemoryProviderRoutingConfig['mode']>(promptSession, {
        title: lang === 'zh' ? 'gbrain 路由模式' : 'gbrain routing mode',
        message: lang === 'zh'
          ? 'external-first 优先使用外部记忆，失败时再回落。'
          : 'local-only uses local memory only; external-first prefers an external provider.',
        lang,
        defaultValue: memoryProvider === 'hrain' ? 'local-only' : 'external-first',
        choices: [
          { value: 'local-only', label: 'local-only' },
          { value: 'external-first', label: 'external-first' },
          { value: 'auto', label: 'auto' },
        ],
      })
      interactiveChoices.memoryMode = memoryMode
    }

    const readyIds = plan.items.filter(item => item.status === 'ready').map(item => item.id)
    if (promptSession && !shouldApply && readyIds.length > 0) {
      // R7：执行前给出计划摘要，列出能力包、可安装项、记忆路由与存储作用域。
      output.write(`${renderStepHeading(5, totalPromptSteps, lang === 'zh' ? '安装计划摘要' : 'Setup plan summary', styler)}\n`)
      const summaryLines = lang === 'zh'
        ? [
            `  能力包: ${plan.packIds.join(', ') || 'core'}`,
            `  可安装项 (${readyIds.length}): ${readyIds.join(', ')}`,
            `  记忆供应商: ${memoryProvider ?? '不修改'}${memoryMode ? ` · 路由模式 ${memoryMode}` : ''}`,
            `  存储作用域: ${plan.scaleDir}`,
            `  执行安装: 待确认（回车跳过，仅保留计划）`,
          ]
        : [
            `  Packs: ${plan.packIds.join(', ') || 'core'}`,
            `  Ready items (${readyIds.length}): ${readyIds.join(', ')}`,
            `  Memory provider: ${memoryProvider ?? 'unchanged'}${memoryMode ? ` · routing ${memoryMode}` : ''}`,
            `  Storage scope: ${plan.scaleDir}`,
            `  Apply: pending confirmation (Enter skips and keeps plan only)`,
          ]
      for (const line of summaryLines) output.write(`${line}\n`)
      const installChoice = await askCliMultiSelect(promptSession, {
        title: lang === 'zh' ? '执行安装' : 'Run installation',
        message: lang === 'zh'
          ? '只会安装状态为 ready 的项目；缺少前置依赖的项目会留在修复建议里。'
          : 'Only ready items will be installed; blocked items remain in the fix suggestions.',
        lang,
        allowAll: true,
        allowNone: true,
        choices: readyIds.map(id => ({ value: id, label: id })),
      })
      shouldApply = installChoice.all || installChoice.values.length > 0
      if (installChoice.values.length > 0) interactiveChoices.installIds = installChoice.values
    }
  } finally {
    if (promptSession) prompts.push(...promptSession.prompts.map(prompt => prompt.trim()))
    if (ownsPromptSession) promptSession?.rl.close()
  }

  const final = shouldApply
    ? await bootstrap({ ...planOptions, onlyIds: interactiveChoices.installIds ?? options.onlyIds, apply: true })
    : plan
  const memoryProviderSwitch = memoryProvider && memoryProvider !== 'skip'
    ? (options.switchMemoryProvider ?? useMemoryProvider)({
      projectDir,
      scaleDir: options.scaleDir,
      provider: memoryProvider,
      mode: memoryMode,
      endpoint: options.memoryEndpoint,
      writeMode: options.memoryWriteMode,
      allowExternalWrite: options.allowExternalWrite,
    })
    : undefined

  return {
    ok: final.ok && (memoryProviderSwitch?.ok ?? true),
    lang,
    projectDir,
    interactive,
    requestedApply: Boolean(options.apply || options.yes),
    applied: shouldApply,
    plan,
    final,
    memoryProviderSwitch,
    prompts,
    interactiveChoices: Object.keys(interactiveChoices).length > 0 ? interactiveChoices : undefined,
  }
}

function shouldPromptMemoryProvider(plan: DependencyBootstrapReport): boolean {
  return plan.packIds.includes('memory') || plan.items.some(item => item.id === 'gbrain')
}

function packChoices(lang: ScaleLanguage): Array<CliChoice<string>> {
  return [
    {
      value: 'standard',
      label: lang === 'zh' ? '标准能力包' : 'Standard pack',
      hint: lang === 'zh' ? 'external-cli, memory, knowledge, ui。' : 'external-cli, memory, knowledge, ui.',
    },
    {
      value: 'minimal',
      label: lang === 'zh' ? '最小能力包' : 'Minimal pack',
      hint: lang === 'zh' ? '只规划 external-cli。' : 'Plans external-cli only.',
    },
    { value: 'full', label: lang === 'zh' ? '完整能力包' : 'Full pack' },
    { value: 'ui', label: lang === 'zh' ? '只安装 UI skills' : 'UI skills only' },
    { value: 'memory', label: lang === 'zh' ? '只安装记忆能力' : 'Memory only' },
    { value: 'knowledge', label: lang === 'zh' ? '只安装知识图谱能力' : 'Knowledge only' },
  ]
}

function normalizePackChoice(value: string): string[] {
  const normalized = value.trim().toLowerCase()
  if (!normalized || normalized === '1' || normalized === 'standard' || normalized === '推荐' || normalized === '标准') {
    return ['external-cli', 'memory', 'knowledge', 'ui']
  }
  if (normalized === '2' || normalized === 'minimal' || normalized === 'min' || normalized === '最小') return ['external-cli']
  if (normalized === '3' || normalized === 'full' || normalized === 'all' || normalized === '全部') return ['full']
  if (normalized === '4' || normalized === 'ui') return ['ui']
  if (normalized === '5' || normalized === 'memory' || normalized === '记忆') return ['memory']
  if (normalized === '6' || normalized === 'knowledge' || normalized === '知识') return ['knowledge']
  const selected = normalized
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
    .map(item => item === 'external' || item === 'cli' ? 'external-cli' : item)
    .filter(item => ['external-cli', 'memory', 'knowledge', 'ui', 'full'].includes(item))
  return selected.length > 0 ? selected : ['external-cli', 'memory', 'knowledge', 'ui']
}
