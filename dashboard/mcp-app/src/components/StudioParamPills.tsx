import type { ModelCapabilitySpec } from '../../../../src/shared/contentPresetsData.js'

interface StudioParamPillsProps {
  spec: ModelCapabilitySpec
  aspectRatio: string
  resolution: string
  durationSec?: number
  onAspectChange: (val: string) => void
  onResolutionChange: (val: string) => void
  onDurationChange?: (val: number) => void
}

/** 按模型能力矩阵渲染胶囊参数组（比例 / 清晰度 / 视频时长）。 */
export function StudioParamPills({
  spec,
  aspectRatio,
  resolution,
  durationSec,
  onAspectChange,
  onResolutionChange,
  onDurationChange,
}: StudioParamPillsProps) {
  return (
    <div class="param-pills-stack" data-testid="studio-param-pills">
      <div class="param-pill-row">
        <span class="field-label">画面比例</span>
        <div class="param-pill-group">
          {spec.aspectRatios.map(ratio => (
            <button
              key={ratio}
              type="button"
              class={`param-pill ${aspectRatio === ratio ? 'active' : ''}`}
              data-testid={`param-ratio-${ratio}`}
              onClick={() => onAspectChange(ratio)}
            >
              {ratio}
            </button>
          ))}
        </div>
      </div>

      <div class="param-pill-row">
        <span class="field-label">输出规格</span>
        <div class="param-pill-group">
          {spec.resolutions.map(res => (
            <button
              key={res}
              type="button"
              class={`param-pill ${resolution.toUpperCase() === res.toUpperCase() ? 'active' : ''}`}
              data-testid={`param-res-${res}`}
              onClick={() => onResolutionChange(res)}
            >
              {res}
            </button>
          ))}
        </div>
      </div>

      {spec.durations && spec.durations.length > 0 && onDurationChange ? (
        <div class="param-pill-row">
          <span class="field-label">片段时长</span>
          <div class="param-pill-group">
            {spec.durations.map(sec => (
              <button
                key={sec}
                type="button"
                class={`param-pill ${durationSec === sec ? 'active' : ''}`}
                data-testid={`param-dur-${sec}`}
                onClick={() => onDurationChange(sec)}
              >
                {`${sec}s`}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
