import type { ComponentChildren } from 'preact'

interface DrawerProps {
  open: boolean
  title: string
  onClose: () => void
  footer?: ComponentChildren
  children?: ComponentChildren
}

/** 右侧滑出抽屉，承载规则编辑、L2 自愈预览、L3 Diff 审核与卸载/离线安装详情。 */
export function Drawer({ open, title, onClose, footer, children }: DrawerProps) {
  if (!open) return null
  return (
    <div class="drawer-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div class="drawer-panel" role="dialog" aria-label={title}>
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
