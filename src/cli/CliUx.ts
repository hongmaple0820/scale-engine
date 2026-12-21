import { stdin as defaultInput, stdout as defaultOutput } from 'node:process'
import { createInterface, emitKeypressEvents, type Interface } from 'node:readline'
import type { ScaleLanguage } from '../i18n/Language.js'
import { createCliStyler } from './CliBrand.js'
import {
  CliBackError,
  isCliBackError,
  reduceConfirmKey,
  reduceMultiSelectKey,
  reduceSelectKey,
  type TuiKeyEvent,
} from './CliTuiKeys.js'

export { CliBackError, isCliBackError }

export interface CliChoice<T extends string = string> {
  value: T
  label: string
  hint?: string
}

export interface CliPromptSession {
  rl: Pick<Interface, 'close'>
  input: NodeJS.ReadableStream
  output: NodeJS.WritableStream
  iterator: AsyncIterator<string> | null
  prompts: string[]
  cancelled: boolean
  rawMode: boolean
}

export interface CliSelectOptions<T extends string = string> {
  title: string
  message?: string
  choices: Array<CliChoice<T>>
  defaultValue?: T
  lang?: ScaleLanguage
  allowBack?: boolean
}

export interface CliMultiSelectOptions<T extends string = string> {
  title: string
  message?: string
  choices: Array<CliChoice<T>>
  initialSelected?: T[]
  lang?: ScaleLanguage
  allowAll?: boolean
  allowNone?: boolean
  allowBack?: boolean
}

export interface CliMultiSelectResult<T extends string = string> {
  all: boolean
  values: T[]
}

export type CliProgressStatus = 'run' | 'ok' | 'warn' | 'fail' | 'skip'

export interface CliProgressEvent {
  index: number
  total: number
  label: string
  status: CliProgressStatus
  detail?: string
}

export interface CliSpinner {
  update: (text: string) => void
  succeed: (detail?: string) => void
  warn: (detail?: string) => void
  fail: (detail?: string) => void
  stop: () => void
}

const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']
const HIDE_CURSOR = '\x1b[?25l'
const SHOW_CURSOR = '\x1b[?25h'

/** 输入流结束或用户按 Ctrl+C 时抛出，由命令层输出明确取消提示并返回可判断退出码。 */
export class CliCancelledError extends Error {
  constructor(message = 'CLI prompt cancelled') {
    super(message)
    this.name = 'CliCancelledError'
  }
}

export function isCliCancelledError(error: unknown): error is CliCancelledError {
  return error instanceof CliCancelledError || (error instanceof Error && error.name === 'CliCancelledError')
}

/** 判断当前输入输出流是否支持零依赖 Raw-Mode 键盘交互（非 TTY/CI/TERM=dumb 返回 false）。 */
export function canUseRawTty(
  input: NodeJS.ReadableStream = defaultInput,
  output: NodeJS.WritableStream = defaultOutput,
): boolean {
  const readStream = input as NodeJS.ReadStream
  const writeStream = output as NodeJS.WriteStream
  return Boolean(
    readStream.isTTY
      && typeof readStream.setRawMode === 'function'
      && writeStream.isTTY
      && !process.env.CI
      && process.env.SCALE_NON_INTERACTIVE !== '1'
      && process.env.TERM !== 'dumb',
  )
}

export function createCliPromptSession(
  input: NodeJS.ReadableStream = defaultInput,
  output: NodeJS.WritableStream = defaultOutput,
): CliPromptSession {
  const rawMode = canUseRawTty(input, output)
  if (rawMode) {
    return {
      rl: {
        close: () => {
          const readStream = input as NodeJS.ReadStream & { unref?: () => void }
          if (readStream.isRaw) {
            try { readStream.setRawMode(false) } catch { /* ignore tty restore errors */ }
          }
          try { readStream.pause?.() } catch { /* ignore pause errors */ }
          try { readStream.unref?.() } catch { /* ignore unref errors */ }
          output.write(SHOW_CURSOR)
        },
      },
      input,
      output,
      iterator: null,
      prompts: [],
      cancelled: false,
      rawMode: true,
    }
  }
  const rl = createInterface({ input, crlfDelay: Infinity })
  const session: CliPromptSession = {
    rl,
    input,
    output,
    iterator: rl[Symbol.asyncIterator](),
    prompts: [],
    cancelled: false,
    rawMode: false,
  }
  rl.on('SIGINT', () => {
    session.cancelled = true
    rl.close()
  })
  return session
}

export async function askCliSelect<T extends string>(
  session: CliPromptSession,
  options: CliSelectOptions<T>,
): Promise<T> {
  if (options.choices.length === 0) throw new Error(`No choices available for prompt: ${options.title}`)
  const defaultIndex = Math.max(0, options.choices.findIndex(choice => choice.value === options.defaultValue))
  if (session.rawMode) {
    session.prompts.push(options.title)
    return runRawSelect(session, options, defaultIndex)
  }
  const title = formatSelectPrompt(options, defaultIndex)
  session.prompts.push(title)
  for (;;) {
    session.output.write(title)
    const answer = await readLine(session)
    if (answer === null) throw new CliCancelledError()
    const selected = resolveChoice(answer, options.choices, defaultIndex)
    if (selected) return selected.value
    session.output.write(invalidChoiceMessage(options.lang ?? 'zh', options.choices.length))
  }
}

export async function askCliConfirm(
  session: CliPromptSession,
  options: { title: string; message?: string; defaultValue?: boolean; lang?: ScaleLanguage; allowBack?: boolean },
): Promise<boolean> {
  const lang = options.lang ?? 'zh'
  if (session.rawMode) {
    session.prompts.push(options.title)
    return runRawConfirm(session, { ...options, lang })
  }
  const suffix = options.defaultValue ? 'Y/n' : 'y/N'
  const prompt = [
    '',
    options.title,
    options.message ? `  ${options.message}` : undefined,
    `> ${lang === 'zh' ? '请输入' : 'Enter'} ${suffix}: `,
  ].filter(Boolean).join('\n')
  session.prompts.push(prompt)
  for (;;) {
    session.output.write(prompt)
    const answer = await readLine(session)
    if (answer === null) throw new CliCancelledError()
    const normalized = answer.trim().toLowerCase()
    if (!normalized) return Boolean(options.defaultValue)
    if (['y', 'yes', '1', 'true', '是', '好', '确认'].includes(normalized)) return true
    if (['n', 'no', '0', 'false', '否', '不', '跳过'].includes(normalized)) return false
    session.output.write(lang === 'zh' ? '  输入无效，请输入 y 或 n。\n' : '  Invalid input. Enter y or n.\n')
  }
}

export async function askCliText(
  session: CliPromptSession,
  options: { title: string; message?: string; placeholder?: string; lang?: ScaleLanguage },
): Promise<string> {
  const lines = ['', options.title]
  if (options.message) lines.push(`  ${options.message}`)
  if (options.placeholder) lines.push(`  ${options.placeholder}`)
  const prompt = `${lines.join('\n')}\n> `
  session.prompts.push(prompt)
  if (!session.rawMode) {
    session.output.write(prompt)
    const answer = await readLine(session)
    if (answer === null) throw new CliCancelledError()
    return answer.trim()
  }
  return readSingleLineRawSession(session, prompt)
}

export async function askCliMultiSelect<T extends string>(
  session: CliPromptSession,
  options: CliMultiSelectOptions<T>,
): Promise<CliMultiSelectResult<T>> {
  if (options.choices.length === 0) return { all: false, values: [] }
  const lang = options.lang ?? 'zh'
  const initial = (options.initialSelected ?? [])
    .filter(val => options.choices.some(choice => choice.value === val))
  if (session.rawMode) {
    session.prompts.push(options.title)
    return runRawMultiSelect(session, options, initial)
  }
  const prompt = formatMultiSelectPrompt(options, initial)
  session.prompts.push(prompt)
  for (;;) {
    session.output.write(prompt)
    const rawAnswer = await readLine(session)
    if (rawAnswer === null) throw new CliCancelledError()
    const raw = rawAnswer.trim().toLowerCase()
    if (!raw) {
      if (initial.length > 0) return { all: false, values: [...new Set(initial)] }
      if (options.allowNone === false) {
        session.output.write(invalidChoiceMessage(lang, options.choices.length, true))
        continue
      }
      return { all: false, values: [] }
    }
    if (options.allowAll !== false && ['all', 'a', 'yes', 'y', '全部', '全选'].includes(raw)) {
      return { all: true, values: [] }
    }
    if (options.allowNone !== false && ['none', 'n', 'no', 'skip', '跳过', '不安装'].includes(raw)) {
      return { all: false, values: [] }
    }
    const values = raw
      .split(',')
      .map(item => item.trim())
      .filter(Boolean)
      .map(item => resolveChoice(item, options.choices, -1)?.value)
      .filter((item): item is T => Boolean(item))
    if (values.length > 0) return { all: false, values: [...new Set(values)] }
    session.output.write(invalidChoiceMessage(lang, options.choices.length, true))
  }
}

/** 创建支持 TTY Braille 动效与耗时统计的轻量化 Spinner（非 TTY/NO_COLOR 自动降级静态输出）。 */
export function createCliSpinner(
  label: string,
  output: NodeJS.WritableStream = defaultOutput,
): CliSpinner {
  const styler = createCliStyler(output)
  const animated = Boolean((output as NodeJS.WriteStream).isTTY)
    && !process.env.NO_COLOR
    && process.env.TERM !== 'dumb'
    && !process.env.CI
  const startAt = Date.now()
  let currentLabel = label
  let frame = 0
  let stopped = false
  let timer: ReturnType<typeof setInterval> | undefined

  const elapsed = () => {
    const ms = Date.now() - startAt
    return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`
  }
  const clearLine = () => {
    if (animated) output.write('\r\x1b[2K')
  }
  const renderFrame = () => {
    if (!animated || stopped) return
    const glyph = styler.cyan(SPINNER_FRAMES[frame % SPINNER_FRAMES.length])
    frame += 1
    output.write(`\r\x1b[2K  ${glyph} ${currentLabel}`)
  }

  if (animated) {
    output.write(HIDE_CURSOR)
    renderFrame()
    timer = setInterval(renderFrame, 80)
    timer.unref?.()
  }

  const finish = (mark: string, detail?: string) => {
    if (stopped) return
    stopped = true
    if (timer) clearInterval(timer)
    clearLine()
    if (animated) output.write(SHOW_CURSOR)
    const suffix = detail ? ` ${styler.dim('·')} ${detail}` : ''
    output.write(`  ${mark} ${currentLabel}${suffix} ${styler.dim(`(${elapsed()})`)}\n`)
  }

  return {
    update: (text: string) => {
      currentLabel = text
      renderFrame()
    },
    succeed: (detail?: string) => finish(styler.green('✓'), detail),
    warn: (detail?: string) => finish(styler.yellow('!'), detail),
    fail: (detail?: string) => finish(styler.red('x'), detail),
    stop: () => {
      if (stopped) return
      stopped = true
      if (timer) clearInterval(timer)
      clearLine()
      if (animated) output.write(SHOW_CURSOR)
    },
  }
}

export function renderProgressLine(event: CliProgressEvent): string {
  const symbol = {
    run: '>',
    ok: '✓',
    warn: '!',
    fail: 'x',
    skip: '-',
  }[event.status]
  const detail = event.detail ? ` · ${event.detail}` : ''
  return `  [${symbol}] [${event.index}/${event.total}] ${event.label}${detail}`
}

export function renderCliError(error: unknown, lang: ScaleLanguage, context?: {
  title?: string
  command?: string
  next?: string[]
}): string {
  const message = error instanceof Error ? error.message : String(error)
  const stackHint = error instanceof Error && error.stack
    ? error.stack.split('\n').slice(1, 3).map(line => line.trim()).filter(Boolean)
    : []
  const lines = lang === 'zh'
    ? [
        '',
        context?.title ?? 'SCALE 操作失败',
        '',
        `原因: ${message}`,
        context?.command ? `命令: ${context.command}` : undefined,
        ...stackHint.map(line => `  位置: ${line}`),
        '',
        '建议:',
        ...(context?.next?.length ? context.next.map(item => `    - ${item}`) : [
          '    - 使用 --json 获取机器可读错误信息',
          '    - 运行 scale doctor 检查本机与项目状态',
          '    - 修复上方原因后重新执行同一条命令',
        ]),
      ]
    : [
        '',
        context?.title ?? 'SCALE operation failed',
        '',
        `Reason: ${message}`,
        context?.command ? `Command: ${context.command}` : undefined,
        ...stackHint.map(line => `  Location: ${line}`),
        '',
        'Try:',
        ...(context?.next?.length ? context.next.map(item => `    - ${item}`) : [
          '    - Re-run with --json for machine-readable output',
          '    - Run scale doctor to inspect host and project state',
          '    - Fix the reason above, then retry the same command',
        ]),
      ]
  return lines.filter(Boolean).join('\n')
}

async function runRawKeyLoop<T>(
  session: CliPromptSession,
  render: () => string[],
  onKey: (key: TuiKeyEvent) => { done: boolean; value?: T; cancel?: boolean; back?: boolean },
  formatSummary: (value: T) => string,
): Promise<T> {
  const readStream = session.input as NodeJS.ReadStream
  const out = session.output
  const wasRaw = Boolean(readStream.isRaw)
  let lineCount = 0

  const paint = () => {
    const lines = render()
    if (lineCount > 0) out.write(`\x1b[${lineCount}A\x1b[0J`)
    out.write(`${lines.join('\n')}\n`)
    lineCount = lines.length
  }

  emitKeypressEvents(readStream)
  readStream.setRawMode(true)
  ;(readStream as NodeJS.ReadStream & { ref?: () => void }).ref?.()
  readStream.resume()
  out.write(HIDE_CURSOR)
  paint()

  return new Promise<T>((resolvePromise, rejectPromise) => {
    const cleanup = (summaryLine?: string) => {
      readStream.removeListener('keypress', handleKey)
      if (lineCount > 0) out.write(`\x1b[${lineCount}A\x1b[0J`)
      if (summaryLine) out.write(`${summaryLine}\n`)
      out.write(SHOW_CURSOR)
      try { readStream.setRawMode(wasRaw) } catch { /* ignore tty restore errors */ }
      try { readStream.pause?.() } catch { /* ignore pause errors */ }
    }

    const handleKey = (str: string | undefined, key: { name?: string; ctrl?: boolean } | undefined) => {
      const event: TuiKeyEvent = { name: key?.name, str, ctrl: key?.ctrl }
      const step = onKey(event)
      if (step.cancel) {
        session.cancelled = true
        cleanup()
        rejectPromise(new CliCancelledError())
        return
      }
      if (step.back) {
        cleanup()
        rejectPromise(new CliBackError())
        return
      }
      if (step.done) {
        const val = step.value as T
        cleanup(formatSummary(val))
        resolvePromise(val)
        return
      }
      paint()
    }

    readStream.on('keypress', handleKey)
  })
}

async function runRawSelect<T extends string>(
  session: CliPromptSession,
  options: CliSelectOptions<T>,
  defaultIndex: number,
): Promise<T> {
  const s = createCliStyler(session.output)
  const zh = (options.lang ?? 'zh') !== 'en'
  let cursor = defaultIndex
  const keyHint = zh
    ? (options.allowBack ? '↑/↓ 移动 · Enter 确认 · Esc 返回' : '↑/↓ 移动 · 1-9 直达 · Enter 确认 · Esc 取消')
    : (options.allowBack ? '↑/↓ move · Enter confirm · Esc back' : '↑/↓ move · 1-9 jump · Enter confirm · Esc cancel')

  return runRawKeyLoop<T>(
    session,
    () => {
      const lines = [
        `  ${s.cyan('┌')} ${s.bold(options.title)}`,
        `  ${s.dim('│')} ${s.dim(options.message ? `${options.message}  (${keyHint})` : keyHint)}`,
      ]
      options.choices.forEach((choice, idx) => {
        const active = idx === cursor
        const radio = active ? s.cyan('◉') : s.dim('◯')
        const label = active ? s.bold(s.cyan(choice.label)) : s.dim(choice.label)
        lines.push(`  ${s.dim('│')} ${radio} ${label}`)
        if (active && choice.hint) lines.push(`  ${s.dim('│')}   ${s.dim(choice.hint)}`)
      })
      lines.push(`  ${s.dim('└')}`)
      return lines
    },
    (key) => {
      const next = reduceSelectKey(cursor, key, options.choices.length, options.allowBack)
      if (next.action === 'cancel') return { done: false, cancel: true }
      if (next.action === 'back') return { done: false, back: true }
      if (next.action === 'submit') return { done: true, value: options.choices[next.cursor].value }
      if (next.action === 'move') cursor = next.cursor
      return { done: false }
    },
    (val) => {
      const picked = options.choices.find(choice => choice.value === val)?.label ?? val
      return `  ${s.green('◆')} ${s.bold(options.title)} ${s.dim('·')} ${s.cyan(picked)}`
    },
  )
}

async function runRawMultiSelect<T extends string>(
  session: CliPromptSession,
  options: CliMultiSelectOptions<T>,
  initial: T[],
): Promise<CliMultiSelectResult<T>> {
  const s = createCliStyler(session.output)
  const zh = (options.lang ?? 'zh') !== 'en'
  const selected = new Set<number>()
  options.choices.forEach((choice, idx) => {
    if (initial.includes(choice.value)) selected.add(idx)
  })
  let state = { cursor: 0, selected }
  let warnEmpty = false
  const keyHint = zh
    ? '↑/↓ 移动 · Space 勾选 · a 全选/清空 · Enter 确认'
    : '↑/↓ move · Space toggle · a all/none · Enter confirm'

  const pickedValues = await runRawKeyLoop<T[]>(
    session,
    () => {
      const lines = [
        `  ${s.cyan('┌')} ${s.bold(options.title)}`,
        `  ${s.dim('│')} ${s.dim(options.message ? `${options.message}  (${keyHint})` : keyHint)}`,
      ]
      options.choices.forEach((choice, idx) => {
        const focused = idx === state.cursor
        const checked = state.selected.has(idx)
        const pointer = focused ? s.cyan('❯') : ' '
        const box = checked ? s.green('◼') : s.dim('◻')
        const label = focused ? s.bold(choice.label) : choice.label
        const hint = focused && choice.hint ? ` ${s.dim(`— ${choice.hint}`)}` : ''
        lines.push(`  ${s.dim('│')} ${pointer} ${box} ${label}${hint}`)
      })
      if (warnEmpty) {
        lines.push(`  ${s.dim('│')} ${s.yellow(zh ? '请至少选择 1 项' : 'Select at least 1 option')}`)
      }
      lines.push(`  ${s.dim('└')}`)
      return lines
    },
    (key) => {
      const next = reduceMultiSelectKey(state, key, options.choices.length, {
        allowAll: options.allowAll,
        allowBack: options.allowBack,
      })
      if (next.action === 'cancel') return { done: false, cancel: true }
      if (next.action === 'back') return { done: false, back: true }
      if (next.action === 'submit') {
        if (options.allowNone === false && state.selected.size === 0) {
          warnEmpty = true
          return { done: false }
        }
        const values = [...state.selected].sort((a, b) => a - b).map(idx => options.choices[idx].value)
        return { done: true, value: values }
      }
      if (next.action === 'update') {
        state = next.state
        warnEmpty = false
      }
      return { done: false }
    },
    (vals) => {
      const labels = vals.length > 0
        ? vals.map(v => options.choices.find(c => c.value === v)?.label ?? v).join(', ')
        : (zh ? '无' : 'none')
      return `  ${s.green('◆')} ${s.bold(options.title)} ${s.dim('·')} ${s.cyan(labels)}`
    },
  )
  return { all: pickedValues.length === options.choices.length, values: pickedValues }
}

async function runRawConfirm(
  session: CliPromptSession,
  options: { title: string; message?: string; defaultValue?: boolean; lang: ScaleLanguage; allowBack?: boolean },
): Promise<boolean> {
  const s = createCliStyler(session.output)
  const zh = options.lang !== 'en'
  let value = Boolean(options.defaultValue)
  const yesLabel = zh ? '是' : 'Yes'
  const noLabel = zh ? '否' : 'No'

  return runRawKeyLoop<boolean>(
    session,
    () => {
      const lines = [`  ${s.cyan('┌')} ${s.bold(options.title)}`]
      if (options.message) lines.push(`  ${s.dim('│')} ${s.dim(options.message)}`)
      const yesNode = value ? `${s.green('●')} ${s.bold(yesLabel)}` : `${s.dim('○')} ${s.dim(yesLabel)}`
      const noNode = !value ? `${s.yellow('●')} ${s.bold(noLabel)}` : `${s.dim('○')} ${s.dim(noLabel)}`
      lines.push(`  ${s.dim('│')} ${yesNode}   ${noNode}   ${s.dim(zh ? '(←/→ 切换 · y/n 直选 · Enter 确认)' : '(←/→ toggle · y/n · Enter confirm)')}`)
      lines.push(`  ${s.dim('└')}`)
      return lines
    },
    (key) => {
      const next = reduceConfirmKey(value, key, options.allowBack)
      if (next.action === 'cancel') return { done: false, cancel: true }
      if (next.action === 'back') return { done: false, back: true }
      if (next.action === 'submit') return { done: true, value: next.value }
      if (next.action === 'update') value = next.value
      return { done: false }
    },
    (val) => `  ${s.green('◆')} ${s.bold(options.title)} ${s.dim('·')} ${s.cyan(val ? yesLabel : noLabel)}`,
  )
}

function readSingleLineRawSession(session: CliPromptSession, prompt: string): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const rl = createInterface({ input: session.input, output: session.output })
    let settled = false
    const onSigint = () => {
      if (settled) return
      settled = true
      session.cancelled = true
      rl.close()
      try { (session.input as NodeJS.ReadStream).pause?.() } catch { /* ignore pause errors */ }
      rejectPromise(new CliCancelledError())
    }
    rl.once('SIGINT', onSigint)
    rl.question(prompt, (answer) => {
      if (settled) return
      settled = true
      rl.removeListener('SIGINT', onSigint)
      rl.close()
      try { (session.input as NodeJS.ReadStream).pause?.() } catch { /* ignore pause errors */ }
      resolvePromise(answer.trim())
    })
  })
}

async function readLine(session: CliPromptSession): Promise<string | null> {
  if (session.cancelled || !session.iterator) return null
  const answer = await session.iterator.next()
  if (answer.done) return null
  return String(answer.value)
}

function formatSelectPrompt<T extends string>(options: CliSelectOptions<T>, defaultIndex: number): string {
  const lines = ['', options.title]
  if (options.message) lines.push(`  ${options.message}`)
  options.choices.forEach((choice, index) => {
    const recommended = index === defaultIndex ? (options.lang === 'en' ? ' (default)' : '（默认）') : ''
    lines.push(`  ${index + 1}. ${choice.label}${recommended}`)
    if (choice.hint) lines.push(`     ${choice.hint}`)
  })
  lines.push(`> ${options.lang === 'en' ? 'Choose number/ID, Enter for default' : '输入编号/ID，直接回车使用默认值'} [${defaultIndex + 1}]: `)
  return lines.join('\n')
}

function formatMultiSelectPrompt<T extends string>(options: CliMultiSelectOptions<T>, initial: T[]): string {
  const lang = options.lang ?? 'zh'
  const lines = ['', options.title]
  if (options.message) lines.push(`  ${options.message}`)
  options.choices.forEach((choice, index) => {
    const mark = initial.includes(choice.value) ? '[x]' : '[ ]'
    lines.push(`  ${index + 1}. ${mark} ${choice.label}`)
    if (choice.hint) lines.push(`     ${choice.hint}`)
  })
  const all = options.allowAll === false ? '' : (lang === 'zh' ? 'all=全部，' : 'all=all, ')
  const none = initial.length > 0
    ? (lang === 'zh' ? '回车=采用默认勾选' : 'Enter=keep pre-selected')
    : (options.allowNone === false ? '' : (lang === 'zh' ? '回车=跳过（默认）' : 'Enter=skip (default)'))
  lines.push(`> ${lang === 'zh' ? '输入编号/ID，逗号分隔；' : 'Enter numbers/IDs separated by comma; '}${all}${none}: `)
  return lines.join('\n')
}

function resolveChoice<T extends string>(
  raw: string,
  choices: Array<CliChoice<T>>,
  defaultIndex: number,
): CliChoice<T> | undefined {
  const normalized = raw.trim().toLowerCase()
  if (!normalized && defaultIndex >= 0) return choices[defaultIndex]
  const index = Number.parseInt(normalized, 10)
  if (Number.isFinite(index) && index > 0 && index <= choices.length) return choices[index - 1]
  return choices.find(choice => choice.value.toLowerCase() === normalized || choice.label.toLowerCase() === normalized)
}

function invalidChoiceMessage(lang: ScaleLanguage, total: number, multi = false): string {
  if (lang === 'en') {
    return multi
      ? `  Invalid choice. Enter all, press Enter, or use numbers from 1-${total} separated by commas.\n`
      : `  Invalid choice. Enter a number from 1-${total}.\n`
  }
  return multi
    ? `  输入无效。请输入 all、直接回车，或输入 1-${total} 的编号并用逗号分隔。\n`
    : `  输入无效。请输入 1-${total} 之间的编号。\n`
}
