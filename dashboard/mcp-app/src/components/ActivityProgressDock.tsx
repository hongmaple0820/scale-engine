import { useState } from 'preact/hooks'
import { Icon } from './Icon'

export interface ActivityStageItem {
  id: string
  label: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped'
  detail?: string
  durationMs?: number
}

export interface ActivityTaskItem {
  id: string
  title: string
  category: 'skill' | 'sync' | 'content' | 'system'
  status: 'running' | 'succeeded' | 'warning' | 'failed'
  progressPct: number
  summary: string
  error?: string
  startedAt: number
  finishedAt?: number
  stages?: ActivityStageItem[]
}

interface ActivityProgressDockProps {
  items: ActivityTaskItem[]
  open: boolean
  onToggleOpen: () => void
  onClearDone: () => void
  onDismiss: (id: string) => void
}

function formatDuration(startedAt: number, finishedAt?: number): string {
  const ms = Math.max(0, (finishedAt ?? Date.now()) - startedAt)
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

function statusIcon(status: ActivityTaskItem['status']) {
  if (status === 'running') return <Icon name="loader" size={14} className="spin" />
  if (status === 'succeeded') return <Icon name="checkCircle" size={14} />
  if (status === 'warning') return <Icon name="alert" size={14} />
  return <Icon name="xCircle" size={14} />
}

function toneForStatus(status: ActivityTaskItem['status']): string {
  if (status === 'succeeded') return 'ok'
  if (status === 'warning') return 'warn'
  if (status === 'failed') return 'error'
  return 'accent'
}

/**
 * Global non-blocking Activity & Task Progress Dock.
 * Displays live multi-stage progress and receipts for skill installs, batch updates, cloud sync, and media jobs.
 */
export function ActivityProgressDock({
  items,
  open,
  onToggleOpen,
  onClearDone,
  onDismiss,
}: ActivityProgressDockProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const runningCount = items.filter(i => i.status === 'running').length
  const failedCount = items.filter(i => i.status === 'failed').length

  if (items.length === 0 && !open) return null

  return (
    <div class={`activity-dock ${open ? 'open' : ''}`} data-testid="activity-progress-dock">
      <button
        type="button"
        class="activity-dock-trigger"
        data-testid="activity-dock-trigger"
        onClick={onToggleOpen}
        aria-expanded={open}
      >
        <span class={`activity-dot ${runningCount > 0 ? 'running' : failedCount > 0 ? 'error' : 'ok'}`} />
        <Icon name={runningCount > 0 ? 'loader' : 'activity'} size={13} className={runningCount > 0 ? 'spin' : undefined} />
        <span>
          {runningCount > 0
            ? `进行中 ${runningCount} 项任务`
            : failedCount > 0
              ? `任务记录 (${failedCount} 项失败)`
              : `任务记录 (${items.length})`}
        </span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
      </button>

      {open ? (
        <div class="activity-dock-panel" role="region" aria-label="后台任务进度与回执">
          <div class="activity-dock-head">
            <strong>活动与进度中心</strong>
            <div class="row-actions">
              {items.some(i => i.status !== 'running') ? (
                <button type="button" class="btn btn-ghost btn-sm" onClick={onClearDone}>清空已完成</button>
              ) : null}
              <button type="button" class="btn btn-ghost btn-sm" onClick={onToggleOpen} aria-label="收起进度面板">
                <Icon name="x" size={13} />
              </button>
            </div>
          </div>

          <div class="activity-dock-list">
            {items.length === 0 ? (
              <div class="row-sub" style={{ padding: '14px', textAlign: 'center' }}>暂无近期任务记录</div>
            ) : items.map(item => {
              const expanded = expandedId === item.id || item.status === 'failed'
              const tone = toneForStatus(item.status)
              return (
                <div key={item.id} class={`activity-item tone-${tone}`} data-testid={`activity-item-${item.id}`}>
                  <div class="activity-item-head" onClick={() => setExpandedId(cur => cur === item.id ? null : item.id)}>
                    <span class={`activity-ico tone-${tone}`}>{statusIcon(item.status)}</span>
                    <div class="activity-item-main">
                      <div class="activity-item-title">{item.title}</div>
                      <div class="row-sub">{item.summary}</div>
                    </div>
                    <span class="mono activity-time">{formatDuration(item.startedAt, item.finishedAt)}</span>
                    {item.status !== 'running' ? (
                      <button
                        type="button"
                        class="btn-icon-quiet"
                        title="移除记录"
                        onClick={e => { e.stopPropagation(); onDismiss(item.id) }}
                      >
                        <Icon name="x" size={12} />
                      </button>
                    ) : null}
                  </div>
                  <div class="activity-bar-track">
                    <div
                      class={`activity-bar-fill tone-${tone} ${item.status === 'running' ? 'animated' : ''}`}
                      style={{ width: `${Math.max(6, Math.min(100, item.progressPct))}%` }}
                    />
                  </div>
                  {item.error ? (
                    <div class="activity-error">{item.error}</div>
                  ) : null}
                  {expanded && item.stages?.length ? (
                    <div class="activity-stages">
                      {item.stages.map(st => (
                        <div key={st.id} class={`activity-stage st-${st.status}`}>
                          <span class="activity-stage-dot" />
                          <span class="activity-stage-label">{st.label}</span>
                          {st.durationMs !== undefined ? <span class="mono">{`${st.durationMs}ms`}</span> : null}
                          {st.detail ? <span class="activity-stage-detail">{st.detail}</span> : null}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}
