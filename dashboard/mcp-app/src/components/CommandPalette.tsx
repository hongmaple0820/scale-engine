import { useEffect, useRef, useState } from 'preact/hooks'
import { usePresence } from '../hooks/usePresence'

export interface CommandItem {
  id: string
  label: string
  group: string
  hint?: string
  run: () => void
}

interface CommandPaletteProps {
  open: boolean
  items: CommandItem[]
  onClose: () => void
}

/** 全局 Cmd/Ctrl + K 命令面板（usePresence 驱动可打断进/退场动画），直达全部领域与高频动作。 */
export function CommandPalette({ open, items, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const { mounted, state } = usePresence(open, 160)

  const q = query.trim().toLowerCase()
  const filtered = q
    ? items.filter(i => `${i.label} ${i.group} ${i.hint ?? ''}`.toLowerCase().includes(q))
    : items

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(0)
    queueMicrotask(() => inputRef.current?.focus())
  }, [open])

  if (!mounted) return null

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSelected(s => Math.min(Math.max(filtered.length - 1, 0), s + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSelected(s => Math.max(0, s - 1))
    } else if (e.key === 'Enter' && filtered[selected]) {
      e.preventDefault()
      filtered[selected].run()
      onClose()
    }
  }

  return (
    <div
      class="cmd-backdrop"
      data-state={state}
      aria-hidden={state === 'exiting' ? 'true' : undefined}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div class="cmd-dialog" data-state={state} role="dialog" aria-label="快速命令面板">
        <div class="cmd-input-row">
          <input
            ref={inputRef}
            class="input"
            placeholder="输入页面名称或动作（体检、自愈、同步、规范、任务、知识库…）"
            value={query}
            onInput={e => { setQuery((e.target as HTMLInputElement).value); setSelected(0) }}
            onKeyDown={onKeyDown}
          />
        </div>
        <div class="cmd-list">
          {filtered.length === 0 ? (
            <div class="row-sub" style={{ padding: '12px' }}>无匹配命令</div>
          ) : filtered.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              class="cmd-item"
              data-selected={idx === selected ? 'true' : 'false'}
              onClick={() => { item.run(); onClose() }}
            >
              <span>{item.label}</span>
              <span class="pill pill-neutral">{item.group}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
