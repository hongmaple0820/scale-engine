import { useState } from 'preact/hooks'
import { buildPageWindow } from '../utils/pagination'
import { Icon } from './Icon'

interface PaginationBarProps {
  page: number
  pageSize: number
  total: number
  onPageChange: (nextPage: number) => void
  onPageSizeChange: (nextSize: number) => void
  pageSizeOptions?: readonly number[]
  testId?: string
  unitLabel?: string
}

const DEFAULT_SIZES = [12, 24, 48, 96] as const

/** Accessible, compact pagination bar with range readout, page-size picker, ellipsis buttons, and quick jump. */
export function PaginationBar({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_SIZES,
  testId = 'pagination-bar',
  unitLabel = '项',
}: PaginationBarProps) {
  const [jumpInput, setJumpInput] = useState('')
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const safePage = Math.max(1, Math.min(totalPages, page))
  const start = total === 0 ? 0 : (safePage - 1) * pageSize + 1
  const end = total === 0 ? 0 : Math.min(total, safePage * pageSize)
  const pageWindow = buildPageWindow(safePage, totalPages)

  const handleJump = () => {
    const parsed = Number.parseInt(jumpInput.trim(), 10)
    if (!Number.isFinite(parsed)) return
    const clamped = Math.max(1, Math.min(totalPages, parsed))
    setJumpInput('')
    onPageChange(clamped)
  }

  return (
    <nav class="pagination-bar" data-testid={testId} aria-label="分页导航">
      <div class="pagination-info num">
        {total === 0 ? `共 0 ${unitLabel}` : `第 ${start}–${end} ${unitLabel} / 共 ${total} ${unitLabel}`}
      </div>

      <div class="pagination-controls">
        <label class="pagination-size-wrap">
          <span>每页</span>
          <select
            class="select pagination-size-select num"
            data-testid={`${testId}-size`}
            aria-label="每页显示条数"
            value={String(pageSize)}
            onChange={e => onPageSizeChange(Number((e.target as HTMLSelectElement).value))}
          >
            {pageSizeOptions.map(size => (
              <option key={size} value={String(size)}>{`${size} 条`}</option>
            ))}
          </select>
        </label>

        <div class="pagination-pages" role="group" aria-label="页码">
          <button
            type="button"
            class="page-btn"
            data-testid={`${testId}-prev`}
            disabled={safePage <= 1}
            aria-label="上一页"
            onClick={() => onPageChange(safePage - 1)}
          >
            <Icon name="chevronLeft" size={13} />
          </button>

          {pageWindow.map((entry, idx) => entry === 'ellipsis' ? (
            <span key={`e-${idx}`} class="page-ellipsis" aria-hidden="true">…</span>
          ) : (
            <button
              key={entry}
              type="button"
              class={`page-btn num ${entry === safePage ? 'active' : ''}`}
              data-testid={`${testId}-page-${entry}`}
              aria-current={entry === safePage ? 'page' : undefined}
              onClick={() => onPageChange(entry)}
            >
              {entry}
            </button>
          ))}

          <button
            type="button"
            class="page-btn"
            data-testid={`${testId}-next`}
            disabled={safePage >= totalPages}
            aria-label="下一页"
            onClick={() => onPageChange(safePage + 1)}
          >
            <Icon name="chevronRight" size={13} />
          </button>
        </div>

        {totalPages > 3 ? (
          <div class="pagination-jump">
            <input
              class="input pagination-jump-input num"
              type="number"
              min={1}
              max={totalPages}
              placeholder="跳页"
              aria-label="跳转到指定页码"
              value={jumpInput}
              onInput={e => setJumpInput((e.target as HTMLInputElement).value)}
              onKeyDown={e => { if (e.key === 'Enter') handleJump() }}
            />
            <button type="button" class="btn btn-ghost btn-sm" onClick={handleJump}>跳转</button>
          </div>
        ) : null}
      </div>
    </nav>
  )
}
