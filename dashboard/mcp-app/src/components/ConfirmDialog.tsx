import { useLayoutEffect, useRef } from 'preact/hooks'
import { usePresence } from '../hooks/usePresence'
import { Icon } from './Icon'

interface ConfirmDialogProps {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
  testId?: string
}

/**
 * 统一非阻塞二次确认弹窗（usePresence 驱动可打断进/退场动画），兼容浏览器与沙箱化 MCP App iframe。
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = '确认执行',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
  testId = 'confirm-dialog',
}: ConfirmDialogProps) {
  const { mounted, state } = usePresence(open, 160)
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel

  useLayoutEffect(() => {
    if (!open || busy) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCancelRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, busy])

  if (!mounted) return null
  return (
    <div
      class="modal-backdrop"
      data-state={state}
      aria-hidden={state === 'exiting' ? 'true' : undefined}
      onClick={busy ? undefined : onCancel}
    >
      <div
        class="modal-card"
        data-state={state}
        role="alertdialog"
        aria-modal="true"
        data-testid={testId}
        onClick={e => e.stopPropagation()}
      >
        <div class="drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="alert" size={16} />
            <strong>{title}</strong>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={onCancel}>
            <Icon name="x" size={14} />
          </button>
        </div>
        <div class="row-sub" style={{ fontSize: '13px', color: 'var(--ink-2)', lineHeight: 1.55 }}>{message}</div>
        <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '8px' }}>
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`${testId}-cancel`} disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            class={`btn ${danger ? 'btn-danger' : 'btn-primary'} btn-sm`}
            data-testid={`${testId}-ok`}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
