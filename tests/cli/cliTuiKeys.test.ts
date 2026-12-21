import { Readable, Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  reduceConfirmKey,
  reduceMultiSelectKey,
  reduceSelectKey,
} from '../../src/cli/CliTuiKeys.js'
import {
  askCliMultiSelect,
  createCliPromptSession,
  createCliSpinner,
} from '../../src/cli/CliUx.js'

function collectOutput(): { stream: Writable; text: () => string } {
  const chunks: string[] = []
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk))
      callback()
    },
  })
  return { stream, text: () => chunks.join('') }
}

describe('CliTuiKeys pure keyboard reducers', () => {
  it('handles select wrap-around, vim j/k, 1-9 jump, submit, back and cancel', () => {
    expect(reduceSelectKey(0, { name: 'up' }, 4)).toEqual({ action: 'move', cursor: 3 })
    expect(reduceSelectKey(3, { name: 'down' }, 4)).toEqual({ action: 'move', cursor: 0 })
    expect(reduceSelectKey(1, { str: 'j' }, 4)).toEqual({ action: 'move', cursor: 2 })
    expect(reduceSelectKey(2, { str: 'k' }, 4)).toEqual({ action: 'move', cursor: 1 })
    expect(reduceSelectKey(0, { str: '3' }, 4)).toEqual({ action: 'move', cursor: 2 })
    expect(reduceSelectKey(2, { name: 'return' }, 4)).toEqual({ action: 'submit', cursor: 2 })
    expect(reduceSelectKey(1, { name: 'escape' }, 4, true)).toEqual({ action: 'back' })
    expect(reduceSelectKey(1, { name: 'escape' }, 4, false)).toEqual({ action: 'cancel' })
    expect(reduceSelectKey(1, { name: 'c', ctrl: true }, 4, true)).toEqual({ action: 'cancel' })
  })

  it('handles multi-select arrow navigation, Space toggle, and a toggle-all', () => {
    const start = { cursor: 0, selected: new Set<number>() }
    const toggled = reduceMultiSelectKey(start, { name: 'space' }, 3)
    expect(toggled.action).toBe('update')
    if (toggled.action === 'update') {
      expect([...toggled.state.selected]).toEqual([0])
      const all = reduceMultiSelectKey(toggled.state, { str: 'a' }, 3)
      expect(all.action).toBe('update')
      if (all.action === 'update') {
        expect([...all.state.selected]).toEqual([0, 1, 2])
        const cleared = reduceMultiSelectKey(all.state, { str: 'a' }, 3)
        expect(cleared.action).toBe('update')
        if (cleared.action === 'update') {
          expect([...cleared.state.selected]).toEqual([])
        }
      }
    }
    expect(reduceMultiSelectKey(start, { name: 'escape' }, 3, { allowBack: true })).toEqual({ action: 'back' })
    expect(reduceMultiSelectKey(start, { name: 'c', ctrl: true }, 3)).toEqual({ action: 'cancel' })
  })

  it('handles confirm toggle, y/n direct submit, enter and cancel', () => {
    expect(reduceConfirmKey(true, { name: 'right' })).toEqual({ action: 'update', value: false })
    expect(reduceConfirmKey(false, { name: 'tab' })).toEqual({ action: 'update', value: true })
    expect(reduceConfirmKey(false, { str: 'y' })).toEqual({ action: 'submit', value: true })
    expect(reduceConfirmKey(true, { str: 'n' })).toEqual({ action: 'submit', value: false })
    expect(reduceConfirmKey(true, { name: 'return' })).toEqual({ action: 'submit', value: true })
    expect(reduceConfirmKey(true, { name: 'c', ctrl: true })).toEqual({ action: 'cancel' })
  })
})

describe('CliUx piped fallback and spinner', () => {
  it('keeps pre-selected items on empty Enter in piped multi-select fallback', async () => {
    const out = collectOutput()
    const session = createCliPromptSession(Readable.from(['\n']), out.stream)
    const result = await askCliMultiSelect(session, {
      title: 'Hosts',
      choices: [
        { value: 'codex', label: 'Codex' },
        { value: 'claude-code', label: 'Claude Code' },
      ],
      initialSelected: ['claude-code'],
      allowNone: false,
      lang: 'en',
    })
    session.rl.close()
    expect(result).toEqual({ all: false, values: ['claude-code'] })
    expect(out.text()).toContain('[x] Claude Code')
  })

  it('renders clean static completion lines in non-TTY spinner mode', () => {
    const out = collectOutput()
    const spinner = createCliSpinner('Syncing hosts', out.stream)
    spinner.succeed('2/2 agents')
    const text = out.text()
    expect(text).toContain('✓ Syncing hosts')
    expect(text).toContain('2/2 agents')
    expect(text).not.toContain('\x1b[')
  })

  it('restores raw mode, pauses, unrefs stdin, and shows cursor when closing a raw-TTY session', () => {
    const prevCi = process.env.CI
    const prevNonInteractive = process.env.SCALE_NON_INTERACTIVE
    const prevTerm = process.env.TERM
    delete process.env.CI
    delete process.env.SCALE_NON_INTERACTIVE
    process.env.TERM = 'xterm-256color'
    try {
      const calls: string[] = []
      const mockInput = new Readable({ read() {} }) as Readable & {
        isTTY: boolean
        isRaw: boolean
        setRawMode: (mode: boolean) => void
        pause: () => Readable
        unref: () => void
      }
      mockInput.isTTY = true
      mockInput.isRaw = true
      mockInput.setRawMode = (mode: boolean) => {
        calls.push(`setRawMode:${mode}`)
        mockInput.isRaw = mode
      }
      mockInput.pause = () => {
        calls.push('pause')
        return mockInput
      }
      mockInput.unref = () => {
        calls.push('unref')
      }

      const chunks: string[] = []
      const mockOutput = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(String(chunk))
          cb()
        },
      }) as Writable & { isTTY: boolean }
      mockOutput.isTTY = true

      const session = createCliPromptSession(mockInput, mockOutput)
      expect(session.rawMode).toBe(true)
      session.rl.close()

      expect(calls).toEqual(['setRawMode:false', 'pause', 'unref'])
      expect(chunks.join('')).toContain('\x1b[?25h')
    } finally {
      if (prevCi === undefined) delete process.env.CI
      else process.env.CI = prevCi
      if (prevNonInteractive === undefined) delete process.env.SCALE_NON_INTERACTIVE
      else process.env.SCALE_NON_INTERACTIVE = prevNonInteractive
      if (prevTerm === undefined) delete process.env.TERM
      else process.env.TERM = prevTerm
    }
  })
})
