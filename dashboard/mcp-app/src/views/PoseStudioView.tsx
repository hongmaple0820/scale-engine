import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import type { AppActionResponse, AssetDispatchTarget, CustomPosePreset } from '../types'
import { POSE_PRESETS, renderPoseToCanvas, type PoseRigParams } from '../utils/poseRig'

interface PoseStudioViewProps {
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onDispatchAsset: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const SLIDER_DEFS: ReadonlyArray<{ key: keyof PoseRigParams; label: string; min: number; max: number }> = [
  { key: 'yaw', label: '相机水平旋转', min: -180, max: 180 },
  { key: 'pitch', label: '相机俯仰倾角', min: -45, max: 45 },
  { key: 'torsoTilt', label: '躯干前倾/后仰', min: -35, max: 45 },
  { key: 'headTurn', label: '头部左右扭转', min: -45, max: 45 },
  { key: 'leftArmLift', label: '左臂抬起角度', min: -45, max: 165 },
  { key: 'rightArmLift', label: '右臂抬起角度', min: -45, max: 165 },
  { key: 'leftLegLift', label: '左腿跨步角度', min: -40, max: 95 },
  { key: 'rightLegLift', label: '右腿跨步角度', min: -40, max: 95 },
]

function PosePresetSidebar({
  busy,
  activeId,
  customPoses,
  customName,
  onCustomNameChange,
  onSaveCustom,
  onSelectPreset,
  onDeleteCustom,
}: {
  busy: boolean
  activeId: string
  customPoses: CustomPosePreset[]
  customName: string
  onCustomNameChange: (v: string) => void
  onSaveCustom: () => void
  onSelectPreset: (id: string) => void
  onDeleteCustom: (id: string) => void
}) {
  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">{`姿势库 (${POSE_PRESETS.length} 预设 + ${customPoses.length} 自定义)`}</h3>
        <span class="pill pill-accent">17 关节 FK</span>
      </div>
      <div class="row-actions" style={{ marginBottom: '8px' }}>
        <input class="input" data-testid="pose-custom-name-input" placeholder="输入自定义姿势名…" value={customName} onInput={e => onCustomNameChange((e.target as HTMLInputElement).value)} />
        <button type="button" class="btn btn-soft btn-sm" data-testid="pose-save-custom-btn" disabled={busy || !customName.trim()} onClick={onSaveCustom}>
          存预设
        </button>
      </div>
      <div class="pose-preset-list">
        {customPoses.map(cp => (
          <div key={cp.id} class={`preset-chip ${activeId === cp.id ? 'active' : ''}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
            <button type="button" style={{ border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'left', flex: 1, cursor: 'pointer', padding: 0 }} data-testid={`pose-preset-${cp.id}`} onClick={() => onSelectPreset(cp.id)}>
              <div>{cp.name}</div>
              <div class="row-sub">{cp.category}</div>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} onClick={() => onDeleteCustom(cp.id)} title="删除预设">
              <Icon name="x" size={11} />
            </button>
          </div>
        ))}
        {POSE_PRESETS.map(p => (
          <button key={p.id} type="button" class={`preset-chip ${activeId === p.id ? 'active' : ''}`} data-testid={`pose-preset-${p.id}`} onClick={() => onSelectPreset(p.id)}>
            <div>{p.name}</div>
            <div class="row-sub">{p.category}</div>
          </button>
        ))}
      </div>
    </div>
  )
}

function PoseSlidersCard({ params, onChange }: { params: PoseRigParams; onChange: (next: PoseRigParams) => void }) {
  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">关节与视角微调</h3>
      </div>
      <div class="pose-sliders-col">
        {SLIDER_DEFS.map(item => (
          <label key={item.key} class="pose-slider-row">
            <div class="row-actions" style={{ justifyContent: 'space-between' }}>
              <span class="field-label">{item.label}</span>
              <span class="mono num">{`${params[item.key]}°`}</span>
            </div>
            <input
              type="range"
              min={item.min}
              max={item.max}
              value={params[item.key]}
              onInput={e => onChange({ ...params, [item.key]: Number((e.target as HTMLInputElement).value) })}
            />
          </label>
        ))}
      </div>
    </div>
  )
}

/** 17 关节 3D 姿势图库与 OpenPose 控制工作台。 */
export function PoseStudioView({ busy, onRunAction, onDispatchAsset, onToast }: PoseStudioViewProps) {
  const [activeId, setActiveId] = useState(POSE_PRESETS[0].id)
  const [params, setParams] = useState<PoseRigParams>({ ...POSE_PRESETS[0].params })
  const [customPoses, setCustomPoses] = useState<CustomPosePreset[]>([])
  const [customName, setCustomName] = useState('')
  const [darkBg, setDarkBg] = useState(true)
  const [savedPath, setSavedPath] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const dragRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    void onRunAction('list_pose_presets', {}).then(res => {
      if (res.customPoses) setCustomPoses(res.customPoses)
    })
  }, [])

  useEffect(() => {
    if (!canvasRef.current) return
    renderPoseToCanvas(canvasRef.current, params, { darkBackground: darkBg, showGrid: true })
  }, [params, darkBg])

  const selectPreset = (id: string) => {
    const custom = customPoses.find(p => p.id === id)
    if (custom) {
      setActiveId(custom.id)
      setParams({ ...POSE_PRESETS[0].params, ...(custom.params as Partial<PoseRigParams>) })
      return
    }
    const found = POSE_PRESETS.find(p => p.id === id)
    if (!found) return
    setActiveId(found.id)
    setParams({ ...found.params })
  }

  const saveAsCustomPose = async () => {
    const trimmed = customName.trim()
    if (!trimmed) return
    const res = await onRunAction('save_pose_preset', { name: trimmed, params }, `已保存自定义姿势「${trimmed}」`)
    if (res.customPoses) setCustomPoses(res.customPoses)
    setCustomName('')
  }

  const removeCustomPose = async (presetId: string) => {
    const res = await onRunAction('delete_pose_preset', { presetId }, '已删除自定义姿势')
    if (res.customPoses) setCustomPoses(res.customPoses)
  }

  const handleSaveAsset = async (): Promise<{ path?: string; dataUri: string }> => {
    const dataUri = canvasRef.current ? renderPoseToCanvas(canvasRef.current, params, { darkBackground: true, showGrid: false }) : ''
    const preset = POSE_PRESETS.find(p => p.id === activeId)
    const res = await onRunAction('save_pose_asset', { dataUri, label: activeId }, `已导出姿势参考图 (${preset?.name ?? activeId})`)
    if (res.asset?.path) setSavedPath(res.asset.path)
    return { path: res.asset?.path, dataUri }
  }

  const sendToTarget = async (target: AssetDispatchTarget) => {
    const { path, dataUri } = await handleSaveAsset()
    const presetName = POSE_PRESETS.find(p => p.id === activeId)?.name ?? activeId
    onDispatchAsset(target, { path, name: `姿态-${presetName}.png`, dataUri, kind: 'pose' })
  }

  return (
    <div class="pose-studio-grid" data-testid="pose-studio-view">
      <PosePresetSidebar
        busy={busy}
        activeId={activeId}
        customPoses={customPoses}
        customName={customName}
        onCustomNameChange={setCustomName}
        onSaveCustom={() => void saveAsCustomPose()}
        onSelectPreset={selectPreset}
        onDeleteCustom={id => void removeCustomPose(id)}
      />
      <div class="card">
        <div class="card-head">
          <div class="row-actions">
            <h3 class="card-title">交互式 3D 骨架画布</h3>
            <span class="pill pill-neutral">拖拽可旋转视角</span>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setDarkBg(v => !v)}>{darkBg ? '浅色参考底' : 'OpenPose 深底'}</button>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => selectPreset(activeId)}><Icon name="refresh" size={12} /><span>重置</span></button>
          </div>
        </div>
        <canvas
          ref={canvasRef}
          width={560}
          height={420}
          class="pose-canvas-stage"
          data-testid="pose-canvas"
          onMouseDown={e => { dragRef.current = { x: e.clientX, y: e.clientY } }}
          onMouseUp={() => { dragRef.current = null }}
          onMouseLeave={() => { dragRef.current = null }}
          onMouseMove={e => {
            if (!dragRef.current) return
            const dx = e.clientX - dragRef.current.x
            const dy = e.clientY - dragRef.current.y
            dragRef.current = { x: e.clientX, y: e.clientY }
            setParams(prev => ({
              ...prev,
              yaw: Math.max(-180, Math.min(180, Math.round(prev.yaw + dx * 0.7))),
              pitch: Math.max(-45, Math.min(45, Math.round(prev.pitch + dy * 0.5))),
            }))
          }}
        />
        <div class="row-actions" style={{ marginTop: '10px', flexWrap: 'wrap' }}>
          <button type="button" class="btn btn-soft btn-sm" data-testid="pose-save-btn" disabled={busy} onClick={() => void handleSaveAsset()}>
            <Icon name="download" size={13} /><span>保存姿势 PNG</span>
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="pose-send-canvas-btn" disabled={busy} onClick={() => void sendToTarget('canvas')}>送入无限画布</button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="pose-send-image-btn" disabled={busy} onClick={() => void sendToTarget('image-ref')}>送入 AI 生图参考</button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="pose-send-comfy-btn" disabled={busy} onClick={() => void sendToTarget('comfyui-ref')}>送入 ComfyUI 姿态控制</button>
          {savedPath ? <button type="button" class="btn btn-ghost btn-sm" onClick={() => onToast(`已保存路径: ${savedPath}`, 'ok')}><span class="mono">{savedPath}</span></button> : null}
        </div>
      </div>
      <PoseSlidersCard params={params} onChange={setParams} />
    </div>
  )
}
