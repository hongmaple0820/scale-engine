import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'
import { usePresence } from '../hooks/usePresence'

interface DrawerProps {
  open: boolean
  title: string
  onClose: () => void
  footer?: ComponentChildren
  children?: ComponentChildren
}

/** 右侧滑出抽屉（usePresence 驱动可打断进/退场动画），支持 Escape 与遮罩点击关闭。 */
export function Drawer({ open, title, onClose, footer, children }: DrawerProps) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const { mounted, state } = usePresence(open, 210)

  // Register synchronously on DOM commit so Escape works immediately once the drawer is visible
  useLayoutEffect(() => {
    if (!open) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open])

  if (!mounted) return null
  return (
    <div
      class="drawer-backdrop"
      data-state={state}
      aria-hidden={state === 'exiting' ? 'true' : undefined}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div class="drawer-panel" data-state={state} role="dialog" aria-modal="true" aria-label={title}>
        <div class="drawer-head">
          <h3 class="card-title">{title}</h3>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}>关闭</button>
        </div>
        <div class="drawer-body">{children}</div>
        {footer ? <div class="drawer-foot">{footer}</div> : null}
      </div>
    </div>
  )
}
