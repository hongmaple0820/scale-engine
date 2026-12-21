/**
 * SCALE Engine 交互式 CLI 统一品牌组件。
 * 目标：npx 与全局 CLI 的所有交互入口共享同一版式（品牌横幅、步骤编号、结果页脚），
 * 同时保证非 TTY / NO_COLOR 场景可降级为纯文本符号，不依赖颜色表达状态。
 */
import { SCALE_ENGINE_VERSION } from '../version.js'

export const SCALE_BRAND = {
  name: 'SCALE Engine',
  taglineZh: '可执行的 AI Agent 治理与工作流引擎',
  taglineEn: 'Executable AI agent governance and workflow engine',
  author: '鸿枫 / hongmaple',
  authorUrl: 'https://scale-os.hongmaple.top/',
  siteUrl: 'https://scale-engine.hongmaple.top/',
  mirrorSiteUrl: 'https://hongmaple0820.github.io/scale-engine/',
  repoUrl: 'https://github.com/hongmaple0820/scale-engine',
  changelogUrl: 'https://scale-engine.hongmaple.top/#changelog',
  roadmapUrl: 'https://scale-engine.hongmaple.top/#roadmap',
  license: 'Community License v2.0 (artifacts free, commercial use included)',
  email: '2496155694@qq.com',
  wechat: 'mapleCx330',
  qq: '2496155694',
  qqGroup: '628043364',
  x: 'https://x.com/hongmaple0820',
  bilibili: 'https://space.bilibili.com/435181713',
  wechatMp: '鸿枫技术栈',
} as const

const DEFAULT_HIGHLIGHTS_ZH = [
  '覆盖 23+ AI 宿主的全局规范、工作流门禁与 Shield 拦截引擎',
  '一键同步 10 大原生平台插件、MCP 工具与 Hooks 自动接线',
  '内置本地 Unified Studio 工作台、长期记忆与持续进化闭环',
] as const

const DEFAULT_HIGHLIGHTS_EN = [
  'Global engineering standards, workflow gates & Shield across 23+ AI hosts',
  'One-step sync for 10 native platform plugins, MCP tools & Hooks wiring',
  'Local Unified Studio, persistent memory & continuous evolution loop',
] as const

export type CliBrandLang = 'zh' | 'en'

export interface CliStyler {
  enabled: boolean
  bold: (value: string) => string
  dim: (value: string) => string
  red: (value: string) => string
  green: (value: string) => string
  yellow: (value: string) => string
  cyan: (value: string) => string
}

export function isInteractiveTty(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): boolean {
  return Boolean(
    (input as NodeJS.ReadStream).isTTY
      && (output as NodeJS.WriteStream).isTTY
      && !process.env.CI
      && process.env.SCALE_NON_INTERACTIVE !== '1',
  )
}

export function createCliStyler(output: NodeJS.WritableStream = process.stdout): CliStyler {
  // 仅 TTY 且未设置 NO_COLOR 时启用 ANSI，保证重定向/CI 输出可直接 JSON.parse。
  const enabled = Boolean((output as NodeJS.WriteStream).isTTY) && !process.env.NO_COLOR
  const wrap = (code: number, reset = 39) => (value: string) =>
    enabled ? `\x1b[${code}m${value}\x1b[${reset}m` : value
  return {
    enabled,
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    red: wrap(31),
    green: wrap(32),
    yellow: wrap(33),
    cyan: wrap(36),
  }
}

export function cliVersion(): string {
  return SCALE_ENGINE_VERSION
}

export interface BrandBannerOptions {
  lang: CliBrandLang
  subtitle?: string
  version?: string
  styler?: CliStyler
  highlights?: string[]
  scopeNote?: string
}

/** 品牌横幅卡片：几何徽标 + 产品名/版本 + 3 条核心价值 + 作者/双官网/协议/作用域说明。 */
export function renderBrandBanner(options: BrandBannerOptions): string[] {
  const zh = options.lang === 'zh'
  const s = options.styler ?? createCliStyler()
  const version = options.version ?? cliVersion()
  const tagline = options.subtitle ?? (zh ? SCALE_BRAND.taglineZh : SCALE_BRAND.taglineEn)
  const highlights = options.highlights ?? (zh ? [...DEFAULT_HIGHLIGHTS_ZH] : [...DEFAULT_HIGHLIGHTS_EN])
  const width = 66
  const top = s.dim(`  ┌${'─'.repeat(width)}┐`)
  const bottom = s.dim(`  └${'─'.repeat(width)}┘`)
  const sep = s.dim(`  ├${'─'.repeat(width)}┤`)
  const row = (text: string) => `  ${s.dim('│')} ${text}`
  const lines = [
    '',
    top,
    row(`${s.cyan(s.bold('◈ SCALE'))}  ${s.bold(`${SCALE_BRAND.name} v${version}`)}  ${s.dim('·')}  ${tagline}`),
    sep,
    ...highlights.slice(0, 3).map(item => row(`${s.cyan('•')} ${item}`)),
    sep,
    row(`${s.dim(zh ? '作者' : 'Author')}   ${SCALE_BRAND.author}  ${s.dim('·')}  ${SCALE_BRAND.authorUrl}`),
    row(`${s.dim(zh ? '主站' : 'Primary')}  ${SCALE_BRAND.siteUrl}  ${s.dim('·')}  ${s.dim(zh ? '镜像' : 'Mirror')}  ${SCALE_BRAND.mirrorSiteUrl}`),
    row(`${s.dim('GitHub')}   ${SCALE_BRAND.repoUrl}`),
    row(`${s.dim(zh ? '协议' : 'License')}  ${SCALE_BRAND.license}`),
  ]
  if (options.scopeNote) {
    lines.push(sep)
    lines.push(row(`${s.cyan('▸')} ${options.scopeNote}`))
  }
  lines.push(bottom)
  return lines
}

/** 通用卡片区块（用于变更预览、执行结果总结等结构化展示）。 */
export function renderSectionBox(title: string, bodyLines: string[], styler?: CliStyler): string[] {
  const s = styler ?? createCliStyler()
  const rule = s.dim('─'.repeat(58))
  return [
    `  ${s.cyan('┌')} ${s.bold(title)} ${rule}`,
    ...bodyLines.map(line => `  ${s.dim('│')} ${line}`),
    `  ${s.dim('└')}${s.dim('─'.repeat(64))}`,
  ]
}

/** 结果总结底部统一署名与出口（含主站与镜像双入口）。 */
export function renderBrandFooter(lang: CliBrandLang, styler?: CliStyler): string[] {
  const zh = lang === 'zh'
  const s = styler ?? createCliStyler()
  return [
    '',
    s.dim(`  ${'─'.repeat(64)}`),
    `  ${s.dim(zh ? '作者' : 'Author')} ${SCALE_BRAND.author} ${s.dim('·')} ${SCALE_BRAND.authorUrl}`,
    `  ${s.dim(zh ? '主站' : 'Primary')} ${SCALE_BRAND.siteUrl} ${s.dim('·')} ${s.dim(zh ? '镜像' : 'Mirror')} ${SCALE_BRAND.mirrorSiteUrl}`,
    `  ${s.dim(zh ? '更新日志' : 'Changelog')} ${SCALE_BRAND.changelogUrl} ${s.dim('·')} ${s.dim(zh ? '路线图' : 'Roadmap')} ${SCALE_BRAND.roadmapUrl}`,
    `  ${s.dim(zh ? '反馈' : 'Issues')} ${SCALE_BRAND.repoUrl}/issues ${s.dim('·')} ${SCALE_BRAND.email}`,
    `  ${s.dim(zh ? '社群' : 'Community')} ${zh ? '微信' : 'WeChat'} ${SCALE_BRAND.wechat} ${s.dim('·')} QQ${zh ? '群' : ' Group'} ${SCALE_BRAND.qqGroup} (${zh ? '仅限技术交流' : 'tech only'}) ${s.dim('·')} ${zh ? '公众号' : 'MP'}「${SCALE_BRAND.wechatMp}」`,
    `  ${s.dim(zh ? '动态' : 'Social')} X ${SCALE_BRAND.x} ${s.dim('·')} B${zh ? '站' : 'ilibili'} ${SCALE_BRAND.bilibili}`,
    s.dim(`  ${'─'.repeat(64)}`),
  ]
}

/** 步骤标题：`[1/4] 选择安装配置`。 */
export function renderStepHeading(step: number, total: number, title: string, styler?: CliStyler): string {
  const s = styler ?? createCliStyler()
  return `\n  ${s.cyan(s.bold(`[${step}/${total}]`))} ${s.bold(title)}`
}

export type CliStepStatus = 'start' | 'done' | 'warn' | 'skip' | 'fail'

/** 文本符号进度行；无颜色时仍能区分成功/警告/跳过/失败。 */
export function renderCliStep(
  step: number,
  total: number,
  label: string,
  status: CliStepStatus,
  detail?: string,
  styler?: CliStyler,
): string {
  const s = styler ?? createCliStyler()
  const mark = status === 'done'
    ? s.green('✓')
    : status === 'warn'
      ? s.yellow('!')
      : status === 'skip'
        ? s.dim('-')
        : status === 'fail'
          ? s.red('x')
          : s.cyan('>')
  const tail = detail ? ` ${s.dim('·')} ${detail}` : ''
  return `  ${mark} ${s.dim(`[${step}/${total}]`)} ${label}${tail}`
}

export function writeLines(output: NodeJS.WritableStream, lines: string[]): void {
  for (const line of lines) output.write(`${line}\n`)
}

export function cancellationMessage(lang: CliBrandLang): string {
  return lang === 'zh'
    ? '  已取消，未做任何改动（Ctrl+C / 输入流已结束）。'
    : '  Cancelled; nothing was changed (Ctrl+C / input stream closed).'
}
