import type { ViewMode } from '../utils/pagination'
import { Icon, type IconName } from './Icon'

interface ViewModeOption {
  id: ViewMode
  label: string
  icon: IconName
}

const DEFAULT_OPTIONS: readonly ViewModeOption[] = [
  { id: 'grid', label: '网格', icon: 'grid' },
  { id: 'list', label: '列表', icon: 'list' },
  { id: 'table', label: '表格', icon: 'table' },
]

interface ViewModeToggleProps {
  value: ViewMode
  onChange: (next: ViewMode) => void
  modes?: readonly ViewMode[]
  labels?: Partial<Record<ViewMode, string>>
  testId?: string
}

/** Accessible segmented toggle for switching between Grid, List, and Table layouts. */
export function ViewModeToggle({
  value,
  onChange,
  modes = ['grid', 'list', 'table'],
  labels,
  testId = 'view-mode-toggle',
}: ViewModeToggleProps) {
  const options = DEFAULT_OPTIONS.filter(opt => modes.includes(opt.id))
  return (
    <div class="view-mode-seg" data-testid={testId} role="group" aria-label="视图切换">
      {options.map(opt => {
        const text = labels?.[opt.id] ?? opt.label
        const active = value === opt.id
        return (
          <button
            key={opt.id}
            type="button"
            class={`view-mode-btn ${active ? 'active' : ''}`}
            data-testid={`${testId}-${opt.id}`}
            aria-pressed={active}
            title={`切换为${text}视图`}
            onClick={() => onChange(opt.id)}
          >
            <Icon name={opt.icon} size={13} />
            <span>{text}</span>
          </button>
        )
      })}
    </div>
  )
}
