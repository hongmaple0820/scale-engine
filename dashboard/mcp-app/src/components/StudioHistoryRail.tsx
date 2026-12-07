import type { ContentStudioJobItem } from '../types'
import { Icon } from './Icon'

interface StudioHistoryRailProps {
  title: string
  jobs: ContentStudioJobItem[]
  onInspect: (job: ContentStudioJobItem) => void
  onReusePrompt?: (prompt: string) => void
}

/** 创作工坊右侧运行历史栏：集中展示状态、预估花费并支持一键灯箱预览或复用提示词。 */
export function StudioHistoryRail({
  title,
  jobs,
  onInspect,
  onReusePrompt,
}: StudioHistoryRailProps) {
  return (
    <div class="card history-rail" data-testid="studio-history-rail">
      <div class="card-head">
        <h3 class="card-title">{`${title} (${jobs.length})`}</h3>
      </div>
      {jobs.length === 0 ? (
        <div class="row-sub">暂无历史任务，提交后将在此展示进度与成片</div>
      ) : (
        <div class="history-rail-list">
          {jobs.slice(0, 12).map(job => {
            const preview = job.previews[0]
            return (
              <div key={job.id} class="history-rail-item" data-testid={`history-item-${job.id}`}>
                {preview?.kind === 'image' && preview.previewUrl ? (
                  <img class="history-rail-thumb" src={preview.previewUrl} alt={job.prompt ?? job.id} onClick={() => onInspect(job)} />
                ) : (
                  <button type="button" class="history-rail-icon" onClick={() => onInspect(job)}>
                    <Icon name={job.track === 'video' || job.track === 'storyboard' ? 'play' : 'sparkles'} size={16} />
                  </button>
                )}
                <div class="row-main">
                  <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                    <span class={`pill pill-${job.status === 'succeeded' ? 'ok' : job.status === 'failed' ? 'error' : 'warn'}`}>{job.status}</span>
                    {job.cost?.estimatedCny !== null && job.cost?.estimatedCny !== undefined ? (
                      <span class="row-sub num">{`¥${job.cost.estimatedCny.toFixed(2)}`}</span>
                    ) : null}
                  </div>
                  <div class="row-title" style={{ fontSize: '12px', marginTop: '2px' }}>{job.prompt?.slice(0, 56) || job.id}</div>
                  <div class="row-actions" style={{ marginTop: '4px' }}>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => onInspect(job)}>查看</button>
                    {job.prompt && onReusePrompt ? (
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => onReusePrompt(job.prompt!)}>复用词</button>
                    ) : null}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
