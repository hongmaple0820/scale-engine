import { Icon } from './Icon'
import type { CanvasNode, CanvasNodeKind } from '../types'

interface CanvasNodeCardProps {
  node: CanvasNode
  selected: boolean
  connectingFrom: string | null
  onSelect: () => void
  onDragStart: (e: MouseEvent) => void
  onStartConnect: () => void
  onStartDragConnect?: (e: MouseEvent) => void
  onCompleteConnect: () => void
  onDelete: () => void
  onPatch: (patch: Partial<CanvasNode>) => void
}

const KIND_BADGE: Record<CanvasNodeKind, { label: string; tone: string }> = {
  text: { label: '文本脚本', tone: 'pill-neutral' },
  image: { label: '图像资产', tone: 'pill-accent' },
  pose: { label: '3D 姿态', tone: 'pill-accent' },
  sketch: { label: '草图线稿', tone: 'pill-neutral' },
  'generate-image': { label: 'AI 生图', tone: 'pill-ok' },
  'generate-video': { label: 'AI 视频', tone: 'pill-ok' },
  storyboard: { label: '分镜编排', tone: 'pill-warn' },
  comfyui: { label: 'ComfyUI', tone: 'pill-ok' },
  file: { label: '工作区文件', tone: 'pill-neutral' },
}

/** 无限节点画布中的单个可拖拽、可连线工作流节点卡片。 */
export function CanvasNodeCard({
  node,
  selected,
  connectingFrom,
  onSelect,
  onDragStart,
  onStartConnect,
  onStartDragConnect,
  onCompleteConnect,
  onDelete,
  onPatch,
}: CanvasNodeCardProps) {
  const badge = KIND_BADGE[node.kind]
  const previewSrc = node.outputUrl || node.dataUri
  const statusTone = node.status === 'done'
    ? 'pill-ok'
    : node.status === 'running'
      ? 'pill-warn'
      : node.status === 'error'
        ? 'pill-error'
        : 'pill-neutral'

  return (
    <div
      class={`canvas-node ${selected ? 'selected' : ''}`}
      data-testid={`canvas-node-${node.id}`}
      data-canvas-node={node.id}
      style={{
        left: `${node.x}px`,
        top: `${node.y}px`,
        width: `${node.width}px`,
      }}
      onMouseDown={e => {
        if ((e.target as HTMLElement).closest('button, input, textarea, select')) return
        e.stopPropagation()
        onSelect()
        onDragStart(e)
      }}
    >
      <div class="canvas-node-head">
        <span class={`pill ${badge.tone}`}>{badge.label}</span>
        <div class="row-actions">
          <span class={`pill ${statusTone}`}>{node.status || 'idle'}</span>
          <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} onClick={onDelete} title="删除节点">
            <Icon name="x" size={11} />
          </button>
        </div>
      </div>

      <div class="canvas-node-body">
        <div style={{ fontWeight: 650, fontSize: '12.5px' }}>{node.title}</div>
        {previewSrc ? (
          <img class="canvas-node-thumb" src={previewSrc} alt={node.title} />
        ) : null}
        {node.kind === 'text' || node.kind === 'generate-image' || node.kind === 'generate-video' || node.kind === 'comfyui' ? (
          <textarea
            class="textarea canvas-node-prompt"
            rows={2}
            placeholder="输入节点提示词…"
            value={node.prompt ?? ''}
            onInput={e => onPatch({ prompt: (e.target as HTMLTextAreaElement).value })}
          />
        ) : (
          <div class="row-sub mono">{node.mediaPath || node.posePresetId || '连接上级节点或上传素材'}</div>
        )}
        {node.error ? <div class="row-sub" style={{ color: 'var(--danger)' }}>{node.error}</div> : null}
      </div>

      <div class="canvas-node-ports">
        <button
          type="button"
          class={`canvas-port-btn ${connectingFrom && connectingFrom !== node.id ? 'can-target' : ''}`}
          data-testid={`canvas-port-in-${node.id}`}
          data-port-in-node={node.id}
          onClick={e => { e.stopPropagation(); onCompleteConnect() }}
        >
          ← 输入端口
        </button>
        <button
          type="button"
          class={`canvas-port-btn ${connectingFrom === node.id ? 'active' : ''}`}
          data-testid={`canvas-port-out-${node.id}`}
          onMouseDown={e => { e.stopPropagation(); onStartDragConnect?.(e) }}
          onClick={e => { e.stopPropagation(); onStartConnect() }}
        >
          拖拽/点击连线 →
        </button>
      </div>
    </div>
  )
}
