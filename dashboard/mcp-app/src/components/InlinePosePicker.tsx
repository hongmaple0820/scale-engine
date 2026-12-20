import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from './Icon'
import { POSE_PRESETS, renderPoseToCanvas, type PoseRigParams } from '../utils/poseRig'
import type { AppActionResponse, CustomPosePreset } from '../types'

interface InlinePosePickerProps {
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onAttachPose: (dataUrl: string, poseName: string) => void
  onOpenFullPoseStudio?: () => void
}

function toPoseRigParams(raw: Record<string, number>, fallback: PoseRigParams): PoseRigParams {
  const pick = (key: keyof PoseRigParams): number => {
    const val = raw[key]
    return typeof val === 'number' && Number.isFinite(val) ? val : fallback[key]
  }
  return {
    yaw: pick('yaw'),
    pitch: pick('pitch'),
    zoom: pick('zoom'),
    torsoTilt: pick('torsoTilt'),
    headTurn: pick('headTurn'),
    leftArmLift: pick('leftArmLift'),
    rightArmLift: pick('rightArmLift'),
    leftLegLift: pick('leftLegLift'),
    rightLegLift: pick('rightLegLift'),
  }
}

/**
 * 生图侧栏内嵌 17 关节姿势参考选择器（借鉴 dsh-imagegen-video 姿势参考抽屉）：
 * 无需跳出 AI 生图台即可实时预览骨架姿势并一键注入为生图参考帧。
 */
export function InlinePosePicker({
  busy,
  onRunAction,
  onAttachPose,
  onOpenFullPoseStudio,
}: InlinePosePickerProps) {
  const [open, setOpen] = useState(false)
  const [customPoses, setCustomPoses] = useState<CustomPosePreset[]>([])
  const [selectedId, setSelectedId] = useState<string>(POSE_PRESETS[0]!.id)
  const [yaw, setYaw] = useState<number>(POSE_PRESETS[0]!.params.yaw)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    if (!open) return
    void onRunAction('list_pose_presets', {}).then(res => {
      if (res.customPoses) setCustomPoses(res.customPoses)
    }).catch(() => {})
  }, [open])

  const defaultParams = POSE_PRESETS[0]!.params
  const allPoses: Array<{ id: string; name: string; category: string; params: PoseRigParams }> = [
    ...customPoses.map(c => ({ id: c.id, name: c.name, category: c.category, params: toPoseRigParams(c.params, defaultParams) })),
    ...POSE_PRESETS,
  ]
  const current = allPoses.find(p => p.id === selectedId) ?? POSE_PRESETS[0]!
  const activeParams: PoseRigParams = { ...current.params, yaw }

  useEffect(() => {
    if (!open || !canvasRef.current) return
    renderPoseToCanvas(canvasRef.current, activeParams, { darkBackground: true, showGrid: true })
  }, [open, selectedId, yaw, customPoses.length])

  const handleSelect = (id: string) => {
    setSelectedId(id)
    const found = allPoses.find(p => p.id === id)
    if (found) setYaw(found.params.yaw)
  }

  const handleInject = () => {
    const offscreen = document.createElement('canvas')
    offscreen.width = 512
    offscreen.height = 512
    renderPoseToCanvas(offscreen, activeParams, { darkBackground: true, showGrid: false })
    const dataUrl = offscreen.toDataURL('image/png')
    onAttachPose(dataUrl, current.name)
  }

  return (
    <div class="inline-pose-box" data-testid="image-inline-pose-picker">
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <button
          type="button"
          class="btn btn-ghost btn-sm"
          style={{ padding: '2px 4px', fontWeight: 600 }}
          data-testid="image-pose-toggle-btn"
          onClick={() => setOpen(v => !v)}
        >
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
          <span>17 关节姿势参考</span>
        </button>
        {onOpenFullPoseStudio ? (
          <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 6px' }} onClick={onOpenFullPoseStudio}>
            3D 精细调姿
          </button>
        ) : null}
      </div>

      {open ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
          <select
            class="select"
            data-testid="image-pose-preset-select"
            value={selectedId}
            onChange={e => handleSelect((e.target as HTMLSelectElement).value)}
          >
            {customPoses.length > 0 ? (
              <optgroup label="自定义姿势">
                {customPoses.map(cp => <option key={cp.id} value={cp.id}>{`${cp.name} (${cp.category})`}</option>)}
              </optgroup>
            ) : null}
            <optgroup label="内置 17 关节预设">
              {POSE_PRESETS.map(p => <option key={p.id} value={p.id}>{`${p.name} · ${p.category}`}</option>)}
            </optgroup>
          </select>

          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <canvas
              ref={canvasRef}
              width={112}
              height={112}
              style={{ borderRadius: '8px', border: '1px solid var(--line-1)', background: '#0b0e14', flexShrink: 0 }}
            />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', minWidth: 0 }}>
              <label style={{ fontSize: '11px', color: 'var(--ink-2)', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <span>{`机位旋转 ${yaw}°`}</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={yaw}
                  onInput={e => setYaw(Number((e.target as HTMLInputElement).value))}
                />
              </label>
              <button
                type="button"
                class="btn btn-soft btn-sm"
                data-testid="image-pose-inject-btn"
                disabled={busy}
                onClick={handleInject}
              >
                <Icon name="plus" size={12} />
                <span>注入参考图</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
