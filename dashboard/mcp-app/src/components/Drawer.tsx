import type { ComponentChildren } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

interface DrawerProps {
  open: boolean
  title: string
  onClose: () => void
  footer?: ComponentChildren
  children?: ComponentChildren
}

/** 右侧滑出抽屉，承载规则编辑、L2 自愈预览、L3 Diff 审核与卸载/离线安装详情。支持 Escape 键与遮罩点击关闭。 */
export function Drawer({ open, title, onClose, footer, children }: DrawerProps) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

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

  if (!open) return null
  return (
    <div class="drawer-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div class="drawer-panel" role="dialog" aria-modal="true" aria-label={title}>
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
