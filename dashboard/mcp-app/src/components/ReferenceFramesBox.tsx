import { Icon } from './Icon'

interface ReferenceFramesBoxProps {
  mode: 'image' | 'video'
  maxImages?: number
  images: string[]
  firstFrame?: string
  lastFrame?: string
  onImagesChange?: (imgs: string[]) => void
  onFirstFrameChange?: (img?: string) => void
  onLastFrameChange?: (img?: string) => void
}

function readFilesAsDataUrls(files: FileList | null, limit: number, cb: (urls: string[]) => void): void {
  if (!files || files.length === 0) return
  const slice = Array.from(files).slice(0, limit)
  const out: string[] = []
  let done = 0
  for (const file of slice) {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') out.push(reader.result)
      done += 1
      if (done === slice.length) cb(out)
    }
    reader.readAsDataURL(file)
  }
}

function FrameSlotButton({
  label,
  value,
  testId,
  onPick,
  onClear,
}: {
  label: string
  value?: string
  testId: string
  onPick: (url: string) => void
  onClear: () => void
}) {
  return (
    <div class="ref-slot-card">
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="field-label">{label}</span>
        {value ? (
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClear}>清除</button>
        ) : null}
      </div>
      {value ? (
        <img class="ref-thumb" src={value} alt={label} />
      ) : (
        <label class="ref-upload-trigger" data-testid={testId}>
          <Icon name="plus" size={14} />
          <span>上传图片</span>
          <input
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={e => readFilesAsDataUrls((e.target as HTMLInputElement).files, 1, urls => { if (urls[0]) onPick(urls[0]) })}
          />
        </label>
      )}
    </div>
  )
}

/** 参考图 / 首尾关键帧上传组件：用于生图参考垫图与视频首尾帧约束。 */
export function ReferenceFramesBox({
  mode,
  maxImages = 4,
  images,
  firstFrame,
  lastFrame,
  onImagesChange,
  onFirstFrameChange,
  onLastFrameChange,
}: ReferenceFramesBoxProps) {
  if (mode === 'video') {
    return (
      <div class="ref-frames-grid" data-testid="video-keyframes-box">
        <FrameSlotButton
          label="首帧参考图"
          value={firstFrame}
          testId="video-first-frame-input"
          onPick={url => onFirstFrameChange?.(url)}
          onClear={() => onFirstFrameChange?.(undefined)}
        />
        <FrameSlotButton
          label="尾帧参考图"
          value={lastFrame}
          testId="video-last-frame-input"
          onPick={url => onLastFrameChange?.(url)}
          onClear={() => onLastFrameChange?.(undefined)}
        />
      </div>
    )
  }

  return (
    <div class="ref-images-box" data-testid="image-ref-frames-box">
      <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
        <span class="field-label">{`参考图 (${images.length}/${maxImages})`}</span>
        {images.length < maxImages ? (
          <label class="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}>
            <Icon name="plus" size={12} />
            <span>添加参考图</span>
            <input
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={e => readFilesAsDataUrls((e.target as HTMLInputElement).files, maxImages - images.length, urls => {
                onImagesChange?.([...images, ...urls].slice(0, maxImages))
              })}
            />
          </label>
        ) : null}
      </div>
      {images.length > 0 ? (
        <div class="ref-thumb-row">
          {images.map((src, idx) => (
            <div key={idx} class="ref-thumb-wrap">
              <img class="ref-thumb" src={src} alt={`参考图 ${idx + 1}`} />
              <button
                type="button"
                class="ref-remove-btn"
                onClick={() => onImagesChange?.(images.filter((_, i) => i !== idx))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
