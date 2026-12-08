import { Icon, type IconName } from './Icon'

interface EmptyStateProps {
  icon?: IconName
  title: string
  description?: string
  actionLabel?: string
  onAction?: () => void
  testId?: string
}

/** 统一空态提示组件，用于列表、画廊或队列暂无数据时的可操作引导。 */
export function EmptyState({ icon = 'layers', title, description, actionLabel, onAction, testId }: EmptyStateProps) {
  return (
    <div class="state-notice" data-testid={testId ?? 'empty-state'}>
      <span class="state-notice-icon"><Icon name={icon} size={18} /></span>
      <div class="state-notice-body">
        <div class="row-title">{title}</div>
        {description ? <div class="row-sub">{description}</div> : null}
      </div>
      {actionLabel && onAction ? (
        <button type="button" class="btn btn-soft btn-sm" onClick={onAction}>{actionLabel}</button>
      ) : null}
    </div>
  )
}

interface ErrorNoticeProps {
  title?: string
  message: string
  retryLabel?: string
  onRetry?: () => void
  testId?: string
}

/** 统一异常与恢复提示条，附带重试入口。 */
export function ErrorNotice({ title = '操作未完成', message, retryLabel = '重试', onRetry, testId }: ErrorNoticeProps) {
  return (
    <div class="state-notice state-notice-error" role="alert" data-testid={testId ?? 'error-notice'}>
      <span class="state-notice-icon"><Icon name="alert" size={18} /></span>
      <div class="state-notice-body">
        <div class="row-title">{title}</div>
        <div class="row-sub mono">{message}</div>
      </div>
      {onRetry ? (
        <button type="button" class="btn btn-danger btn-sm" onClick={onRetry}>{retryLabel}</button>
      ) : null}
    </div>
  )
}
