// Zero-dependency pure keyboard state reducers for interactive raw-mode CLI prompts.
// Kept pure and side-effect-free so arrow/Space/Enter/Esc/Ctrl+C logic is unit-testable without a TTY.

export interface TuiKeyEvent {
  name?: string
  str?: string
  ctrl?: boolean
}

export class CliBackError extends Error {
  constructor(message = 'CLI prompt navigated back') {
    super(message)
    this.name = 'CliBackError'
  }
}

export function isCliBackError(error: unknown): error is CliBackError {
  return error instanceof CliBackError || (error instanceof Error && error.name === 'CliBackError')
}

export type SelectKeyResult =
  | { action: 'move'; cursor: number }
  | { action: 'submit'; cursor: number }
  | { action: 'back' }
  | { action: 'cancel' }
  | { action: 'noop'; cursor: number }

export function reduceSelectKey(
  cursor: number,
  key: TuiKeyEvent,
  count: number,
  allowBack = false,
): SelectKeyResult {
  if (count <= 0) return { action: 'cancel' }
  if (key.ctrl && key.name === 'c') return { action: 'cancel' }
  if (key.name === 'escape') return allowBack ? { action: 'back' } : { action: 'cancel' }
  if (key.name === 'return' || key.name === 'enter') return { action: 'submit', cursor }
  if (key.name === 'up' || key.str === 'k' || key.str === 'K') {
    return { action: 'move', cursor: (cursor - 1 + count) % count }
  }
  if (key.name === 'down' || key.str === 'j' || key.str === 'J') {
    return { action: 'move', cursor: (cursor + 1) % count }
  }
  if (key.str && /^[1-9]$/.test(key.str)) {
    const target = Number.parseInt(key.str, 10) - 1
    if (target >= 0 && target < count) return { action: 'move', cursor: target }
  }
  return { action: 'noop', cursor }
}

export interface MultiSelectState {
  cursor: number
  selected: Set<number>
}

export type MultiSelectKeyResult =
  | { action: 'update'; state: MultiSelectState }
  | { action: 'submit'; state: MultiSelectState }
  | { action: 'back' }
  | { action: 'cancel' }
  | { action: 'noop'; state: MultiSelectState }

export function reduceMultiSelectKey(
  state: MultiSelectState,
  key: TuiKeyEvent,
  count: number,
  options: { allowAll?: boolean; allowBack?: boolean } = {},
): MultiSelectKeyResult {
  if (count <= 0) return { action: 'submit', state }
  if (key.ctrl && key.name === 'c') return { action: 'cancel' }
  if (key.name === 'escape') return options.allowBack ? { action: 'back' } : { action: 'cancel' }
  if (key.name === 'return' || key.name === 'enter') return { action: 'submit', state }
  if (key.name === 'up' || key.str === 'k' || key.str === 'K') {
    return { action: 'update', state: { cursor: (state.cursor - 1 + count) % count, selected: state.selected } }
  }
  if (key.name === 'down' || key.str === 'j' || key.str === 'J') {
    return { action: 'update', state: { cursor: (state.cursor + 1) % count, selected: state.selected } }
  }
  if (key.name === 'space' || key.str === ' ') {
    const next = new Set(state.selected)
    if (next.has(state.cursor)) next.delete(state.cursor)
    else next.add(state.cursor)
    return { action: 'update', state: { cursor: state.cursor, selected: next } }
  }
  if (options.allowAll !== false && (key.str === 'a' || key.str === 'A')) {
    const allSelected = state.selected.size === count
    const next = allSelected ? new Set<number>() : new Set(Array.from({ length: count }, (_, idx) => idx))
    return { action: 'update', state: { cursor: state.cursor, selected: next } }
  }
  return { action: 'noop', state }
}

export type ConfirmKeyResult =
  | { action: 'update'; value: boolean }
  | { action: 'submit'; value: boolean }
  | { action: 'back' }
  | { action: 'cancel' }
  | { action: 'noop'; value: boolean }

export function reduceConfirmKey(
  value: boolean,
  key: TuiKeyEvent,
  allowBack = false,
): ConfirmKeyResult {
  if (key.ctrl && key.name === 'c') return { action: 'cancel' }
  if (key.name === 'escape') return allowBack ? { action: 'back' } : { action: 'cancel' }
  if (key.name === 'return' || key.name === 'enter') return { action: 'submit', value }
  if (key.name === 'left' || key.name === 'right' || key.name === 'tab' || key.name === 'up' || key.name === 'down') {
    return { action: 'update', value: !value }
  }
  if (key.str === 'y' || key.str === 'Y') return { action: 'submit', value: true }
  if (key.str === 'n' || key.str === 'N') return { action: 'submit', value: false }
  return { action: 'noop', value }
}
