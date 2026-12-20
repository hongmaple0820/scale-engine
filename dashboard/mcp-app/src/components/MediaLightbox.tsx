import { useLayoutEffect, useRef } from 'preact/hooks'
import { Icon } from './Icon'
import type { ContentStudioJobItem } from '../types'

interface MediaLightboxProps {
  job: ContentStudioJobItem | null
  onClose: () => void
  onCopyRef: (ref: string) => void
}

/** 媒体作品高清灯箱弹窗：放大查看图像/音视频产物、元信息与一键复制引用。 */
export function MediaLightbox({ job, onClose, onCopyRef }: MediaLightboxProps) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Register synchronously on DOM commit so Escape works immediately once the lightbox is visible
  useLayoutEffect(() => {
    if (!job) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [Boolean(job)])

  if (!job) return null
  const preview = job.previews[0]
  const refText = preview?.assetRef ?? `asset://${job.id}`

  return (
    <div class="lightbox-overlay" data-testid="media-lightbox" onClick={onClose}>
      <div class="lightbox-body" onClick={e => e.stopPropagation()}>
        <div class="lightbox-head">
          <div class="row-actions">
            <span class="pill pill-accent">{job.track}</span>
            <span class="mono">{job.id}</span>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="media-lightbox-close" onClick={onClose}>
            <Icon name="x" size={14} /><span>关闭</span>
          </button>
        </div>
        <div class="lightbox-stage">
          {preview?.kind === 'image' && preview.previewUrl ? (
            <img class="lightbox-img" src={preview.previewUrl} alt={job.prompt ?? job.id} />
          ) : preview?.kind === 'video' && preview.previewUrl ? (
            <video class="lightbox-img" controls autoplay src={preview.previewUrl} />
          ) : preview?.kind === 'audio' && preview.previewUrl ? (
            <audio controls src={preview.previewUrl} style={{ width: '100%' }} />
          ) : (
            <div class="row-sub">当前任务暂无可内联渲染的媒体流，请通过资产引用或输出目录查看</div>
          )}
        </div>
        <div class="lightbox-foot">
          <div class="row-main">
            <div class="row-title">{job.prompt ?? job.id}</div>
            <div class="row-sub mono">{`状态: ${job.status}${job.providerId ? ` · ${job.providerId}` : ''}`}</div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" onClick={() => onCopyRef(refText)}>
            <Icon name="copy" size={12} /><span>{`复制 ${refText}`}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
