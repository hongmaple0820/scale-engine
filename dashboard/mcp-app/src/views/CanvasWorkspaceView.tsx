import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { CanvasNodeCard } from '../components/CanvasNodeCard'
import { Icon } from '../components/Icon'
import { ModelDropdown } from '../components/ModelDropdown'
import { EmptyState } from '../components/StateNotice'
import type { AppActionResponse, CanvasDocument, CanvasNode, CanvasNodeKind, ContentStudioSnapshot, CrossModuleAssetPayload, IdentityAnchorItem } from '../types'
import {
  auditCanvasHealth,
  autoLayoutCanvasDag,
  planCanvasLayers,
  runCanvasWorkflow,
  type CanvasHealthIssue,
} from '../utils/canvasWorkflowRunner'

interface CanvasWorkspaceViewProps {
  cs?: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  pinnedAnchors?: IdentityAnchorItem[]
  hasConfiguredProvider?: boolean
  onOpenSettings?: () => void
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

interface CanvasListMeta {
  id: string
  title: string
  updatedAt: string
  nodeCount: number
}

interface DragEdgeState {
  fromId: string
  x1: number
  y1: number
  curX: number
  curY: number
}

const NODE_PALETTE: ReadonlyArray<{ kind: CanvasNodeKind; label: string; title: string }> = [
  { kind: 'text', label: '+ 文本脚本', title: '创意文本节点' },
  { kind: 'pose', label: '+ 姿态参考', title: '3D 骨架姿态' },
  { kind: 'generate-image', label: '+ AI 生图', title: 'AI 图像生成' },
  { kind: 'generate-video', label: '+ AI 视频', title: '首帧视频生成' },
  { kind: 'storyboard', label: '+ 分镜', title: '多镜头分镜节点' },
  { kind: 'comfyui', label: '+ ComfyUI', title: '本地 ComfyUI 工作流' },
]

const STORYBOARD_PRESETS: ReadonlyArray<{
  id: string
  label: string
  nodes: Array<{ kind: CanvasNodeKind; title: string; prompt: string; aspectRatio?: string; durationSeconds?: number }>
  edges: Array<{ fromIdx: number; toIdx: number; label: string }>
}> = [
  {
    id: 'wechat-pack',
    label: '套用：图文爆款三联',
    nodes: [
      { kind: 'text', title: '1. 核心选题与金句脚本', prompt: '提炼一手实战痛点、3 个关键数据对比与结尾互动提问' },
      { kind: 'generate-image', title: '2. 公众号 2.35:1 封面图', prompt: '极简杂志风主视觉，高对比度留白构图，无乱码文字', aspectRatio: '16:9' },
      { kind: 'generate-image', title: '3. 正文架构图解配图', prompt: '清晰信息层级流程图，青绿强调色，浅米纸质感', aspectRatio: '16:9' },
    ],
    edges: [
      { fromIdx: 0, toIdx: 1, label: '提示词输入' },
      { fromIdx: 0, toIdx: 2, label: '提示词输入' },
    ],
  },
  {
    id: 'short-video',
    label: '套用：口播短片流水线',
    nodes: [
      { kind: 'text', title: '1. 30秒口播分镜脚本', prompt: '3秒强钩子开场 + 18秒核心演示 + 9秒行动收尾' },
      { kind: 'pose', title: '2. 镜头人物姿态参考', prompt: '中景微俯拍，自然手势讲解姿态', aspectRatio: '9:16' },
      { kind: 'generate-image', title: '3. 关键首帧定妆图', prompt: '电影级柔光布景，人物主体清晰居中', aspectRatio: '9:16' },
      { kind: 'generate-video', title: '4. 图生视频成片', prompt: '缓慢推镜，口播自然微动，保持人物一致性', aspectRatio: '9:16', durationSeconds: 6 },
    ],
    edges: [
      { fromIdx: 0, toIdx: 2, label: '提示词输入' },
      { fromIdx: 1, toIdx: 2, label: '姿态控制' },
      { fromIdx: 2, toIdx: 3, label: '作为首帧' },
    ],
  },
]

const EDGE_LABELS = ['提示词输入', '作为首帧', '作为尾帧', '身份参考', '姿态控制', '参考素材'] as const

function CanvasMinimap({ doc }: { doc: CanvasDocument }) {
  return (
    <svg class="canvas-minimap" viewBox="-40 -40 1200 720" aria-label="画布缩略导航图">
      {doc.edges.map(e => {
        const a = doc.nodes.find(n => n.id === e.from)
        const b = doc.nodes.find(n => n.id === e.to)
        if (!a || !b) return null
        return <line key={e.id} x1={a.x + a.width} y1={a.y + 70} x2={b.x} y2={b.y + 70} stroke="var(--brand)" strokeWidth={3} strokeOpacity={0.5} />
      })}
      {doc.nodes.map(n => (
        <rect key={n.id} x={n.x} y={n.y} width={n.width} height={110} rx={10} fill="var(--brand-soft)" stroke="var(--brand)" strokeWidth={3} />
      ))}
    </svg>
  )
}

function NodeInspectorPanel({
  cs,
  node,
  edges,
  onPatch,
  onDuplicate,
  onPatchEdgeLabel,
  onDeleteEdge,
}: {
  cs?: ContentStudioSnapshot
  node: CanvasNode | undefined
  edges: CanvasDocument['edges']
  onPatch: (patch: Partial<CanvasNode>) => void
  onDuplicate: () => void
  onPatchEdgeLabel: (edgeId: string, label: string) => void
  onDeleteEdge: (edgeId: string) => void
}) {
  if (!node) {
    return (
      <div class="card">
        <div class="field-label">节点检查器</div>
        <div class="row-sub" style={{ marginTop: '6px' }}>点击画布中任意节点可编辑标题、提示词、模型、画幅比例或连线用途标签；从端口向右拖拽或点击即可连线。</div>
      </div>
    )
  }
  const relatedEdges = edges.filter(e => e.to === node.id || e.from === node.id)
  const isModelNode = node.kind === 'generate-image' || node.kind === 'generate-video' || node.kind === 'storyboard'
  const track: 'image' | 'video' = node.kind === 'generate-image' ? 'image' : 'video'
  return (
    <div class="card" data-testid="canvas-inspector">
      <div class="card-head">
        <h3 class="card-title">{`属性 · ${node.title}`}</h3>
        <div class="row-actions">
          <span class="meta-kind mono">{node.kind}</span>
          <button type="button" class="btn btn-ghost btn-sm" title="复制节点" onClick={onDuplicate}>复制</button>
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <input class="input" value={node.title} placeholder="节点标题" onInput={e => onPatch({ title: (e.target as HTMLInputElement).value })} />
        {isModelNode ? (
          <ModelDropdown
            track={track}
            cs={cs}
            value={node.model ?? (track === 'video' ? 'sora-2' : 'gpt-image-1')}
            onChange={m => onPatch({ model: m })}
            testId="canvas-node-model-dropdown"
          />
        ) : null}
        <div class="form-row">
          <select class="select" value={node.aspectRatio ?? '16:9'} onChange={e => onPatch({ aspectRatio: (e.target as HTMLSelectElement).value })}>
            <option value="16:9">16:9 横屏</option>
            <option value="9:16">9:16 竖屏</option>
            <option value="1:1">1:1 方形</option>
          </select>
          <input class="input" type="number" min={3} max={16} value={node.durationSeconds ?? 5} onInput={e => onPatch({ durationSeconds: Number((e.target as HTMLInputElement).value) || 5 })} />
        </div>
        <textarea class="textarea" rows={3} placeholder="节点提示词 / 剧本描述" value={node.prompt ?? ''} onInput={e => onPatch({ prompt: (e.target as HTMLTextAreaElement).value })} />
        {relatedEdges.length > 0 ? (
          <div style={{ borderTop: '1px solid var(--line-2)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '5px' }}>
            <div class="field-label">连线用途与断开</div>
            {relatedEdges.map(edge => (
              <div key={edge.id} class="row-actions" style={{ justifyContent: 'space-between', gap: '6px' }}>
                <span class="mono" style={{ fontSize: '11px', overflow: 'hidden', textOverflow: 'ellipsis' }}>{`${edge.from} → ${edge.to}`}</span>
                <div class="row-actions" style={{ gap: '4px' }}>
                  <select class="select" style={{ width: '108px', padding: '2px 6px' }} value={edge.label ?? '提示词输入'} onChange={e => onPatchEdgeLabel(edge.id, (e.target as HTMLSelectElement).value)}>
                    {EDGE_LABELS.map(lbl => <option key={lbl} value={lbl}>{lbl}</option>)}
                  </select>
                  <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} data-testid={`canvas-edge-del-${edge.id}`} title="断开连线" onClick={() => onDeleteEdge(edge.id)}>
                    <Icon name="x" size={11} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function CanvasProjectBar({
  doc,
  canvasList,
  busy,
  onSelectCanvas,
  onCreateCanvas,
  onRenameCanvas,
  onDeleteCanvas,
}: {
  doc: CanvasDocument
  canvasList: CanvasListMeta[]
  busy: boolean
  onSelectCanvas: (id: string) => void
  onCreateCanvas: () => void
  onRenameCanvas: (title: string) => void
  onDeleteCanvas: () => void
}) {
  const [titleInput, setTitleInput] = useState(doc.title)
  useEffect(() => { setTitleInput(doc.title) }, [doc.id, doc.title])
  const options = canvasList.some(c => c.id === doc.id)
    ? canvasList
    : [{ id: doc.id, title: doc.title, updatedAt: doc.updatedAt, nodeCount: doc.nodes.length }, ...canvasList]

  return (
    <div class="canvas-toolbar" style={{ padding: '7px 12px' }}>
      <div class="row-actions" style={{ flexWrap: 'wrap' }}>
        <span class="field-label">当前工程</span>
        <select class="select" style={{ width: '190px' }} data-testid="canvas-selector" value={doc.id} onChange={e => onSelectCanvas((e.target as HTMLSelectElement).value)}>
          {options.map(c => <option key={c.id} value={c.id}>{`${c.title} (${c.nodeCount})`}</option>)}
        </select>
        <input class="input" style={{ width: '170px' }} data-testid="canvas-title-input" value={titleInput} onInput={e => setTitleInput((e.target as HTMLInputElement).value)} />
        <button type="button" class="btn btn-ghost btn-sm" data-testid="canvas-rename-btn" disabled={busy || !titleInput.trim()} onClick={() => onRenameCanvas(titleInput.trim())}>
          重命名
        </button>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-soft btn-sm" data-testid="canvas-new-btn" disabled={busy} onClick={onCreateCanvas}>
          <Icon name="plus" size={12} /><span>新建画布</span>
        </button>
        {options.length > 1 ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid="canvas-delete-btn" disabled={busy} onClick={onDeleteCanvas}>
            删除当前画布
          </button>
        ) : null}
      </div>
    </div>
  )
}

function CanvasActionToolbar({
  doc,
  layerCount,
  historyCount,
  issueCount,
  pinnedAnchorCount,
  zoom,
  busy,
  runningFlow,
  onAddNode,
  onApplyPreset,
  onUndo,
  onHealthCheck,
  onAutoLayout,
  onFitView,
  onZoom,
  onSave,
  onRun,
}: {
  doc: CanvasDocument
  layerCount: number
  historyCount: number
  issueCount: number
  pinnedAnchorCount: number
  zoom: number
  busy: boolean
  runningFlow: boolean
  onAddNode: (kind: CanvasNodeKind, title: string) => void
  onApplyPreset: (presetId: string) => void
  onUndo: () => void
  onHealthCheck: () => void
  onAutoLayout: () => void
  onFitView: () => void
  onZoom: (delta: number) => void
  onSave: () => void
  onRun: () => void
}) {
  return (
    <div class="canvas-toolbar">
      <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
        <select
          class="select"
          style={{ width: '132px' }}
          aria-label="添加画布节点"
          value=""
          onChange={e => {
            const val = (e.target as HTMLSelectElement).value as CanvasNodeKind
            const found = NODE_PALETTE.find(n => n.kind === val)
            if (found) onAddNode(found.kind, found.title)
            ;(e.target as HTMLSelectElement).value = ''
          }}
        >
          <option value="">+ 添加节点…</option>
          {NODE_PALETTE.map(item => <option key={item.kind} value={item.kind}>{item.label}</option>)}
        </select>
        {STORYBOARD_PRESETS.map(p => (
          <button key={p.id} type="button" class="btn btn-soft btn-sm" data-testid={`canvas-preset-${p.id}`} onClick={() => onApplyPreset(p.id)}>
            <Icon name="sparkles" size={12} /><span>{p.label.replace(/^套用：/, '')}</span>
          </button>
        ))}
        {pinnedAnchorCount > 0 ? (
          <span class="pill pill-accent num" title="运行生图/视频节点时将自动注入已钉选身份锚点">
            {`锚点 ×${pinnedAnchorCount}`}
          </span>
        ) : null}
      </div>
      <div class="row-actions" style={{ flexWrap: 'wrap', gap: '5px' }}>
        <span class="row-sub num">{`${doc.nodes.length}节点 · ${layerCount}层`}</span>
        <button type="button" class={`btn btn-sm ${issueCount > 0 ? 'btn-soft' : 'btn-ghost'}`} data-testid="canvas-health-btn" onClick={onHealthCheck}>
          <Icon name="shield" size={12} /><span>{`体检${issueCount > 0 ? ` (${issueCount})` : ''}`}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="canvas-autolayout-btn" onClick={onAutoLayout}>
          <Icon name="layout" size={12} /><span>整理</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" onClick={onFitView}>适应</button>
        <button type="button" class="btn btn-ghost btn-sm" disabled={historyCount === 0} onClick={onUndo}>撤销</button>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => onZoom(-0.1)}>-</button>
        <span class="mono">{`${Math.round(zoom * 100)}%`}</span>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => onZoom(0.1)}>+</button>
        <button type="button" class="btn btn-soft btn-sm" data-testid="canvas-save-btn" disabled={busy} onClick={onSave}>保存</button>
        <button type="button" class="btn btn-primary btn-sm" data-testid="canvas-run-workflow-btn" disabled={busy || runningFlow} onClick={onRun}>
          <Icon name="play" size={12} /><span>{runningFlow ? '执行中…' : '运行'}</span>
        </button>
      </div>
    </div>
  )
}

function CanvasStageSurface({
  doc,
  pan,
  zoom,
  selectedId,
  connectingFrom,
  onSelectNode,
  onMoveNode,
  onPan,
  onConnectEdge,
  onSetConnecting,
  onDeleteNode,
  onPatchNode,
}: {
  doc: CanvasDocument
  pan: { x: number; y: number }
  zoom: number
  selectedId: string | null
  connectingFrom: string | null
  onSelectNode: (id: string) => void
  onMoveNode: (id: string, x: number, y: number) => void
  onPan: (x: number, y: number) => void
  onConnectEdge: (fromId: string, toId: string) => void
  onSetConnecting: (next: string | null) => void
  onDeleteNode: (id: string) => void
  onPatchNode: (id: string, patch: Partial<CanvasNode>) => void
}) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const dragNodeRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null)
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const [dragEdge, setDragEdge] = useState<DragEdgeState | null>(null)

  const toCanvasCoord = (clientX: number, clientY: number) => {
    const rect = stageRef.current?.getBoundingClientRect()
    return {
      x: Math.round((clientX - (rect?.left ?? 0) - pan.x) / zoom),
      y: Math.round((clientY - (rect?.top ?? 0) - pan.y) / zoom),
    }
  }

  const finishStagePointer = (e: MouseEvent) => {
    if (dragEdge) {
      const hitEl = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null
      const portTarget = hitEl?.closest('[data-port-in-node]')?.getAttribute('data-port-in-node')
      const cardTarget = hitEl?.closest('[data-canvas-node]')?.getAttribute('data-canvas-node')
      const targetId = portTarget || cardTarget
      if (targetId && targetId !== dragEdge.fromId) onConnectEdge(dragEdge.fromId, targetId)
      setDragEdge(null)
    }
    dragNodeRef.current = null
    panDragRef.current = null
  }

  return (
    <div
      ref={stageRef}
      class="canvas-stage"
      onMouseDown={e => { panDragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y } }}
      onMouseMove={e => {
        if (dragEdge) {
          const pt = toCanvasCoord(e.clientX, e.clientY)
          setDragEdge(prev => (prev ? { ...prev, curX: pt.x, curY: pt.y } : null))
          return
        }
        if (dragNodeRef.current) {
          const d = dragNodeRef.current
          onMoveNode(d.id, Math.round(d.origX + (e.clientX - d.startX) / zoom), Math.round(d.origY + (e.clientY - d.startY) / zoom))
          return
        }
        if (panDragRef.current) {
          const p = panDragRef.current
          onPan(Math.round(p.origX + (e.clientX - p.startX)), Math.round(p.origY + (e.clientY - p.startY)))
        }
      }}
      onMouseUp={finishStagePointer}
      onMouseLeave={() => { dragNodeRef.current = null; panDragRef.current = null; setDragEdge(null) }}
    >
      <div class="canvas-viewport" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: '0 0' }}>
        <svg class="canvas-edges-svg" width="2400" height="1400">
          {doc.edges.map(edge => {
            const from = doc.nodes.find(n => n.id === edge.from)
            const to = doc.nodes.find(n => n.id === edge.to)
            if (!from || !to) return null
            const x1 = from.x + from.width
            const y1 = from.y + 82
            const x2 = to.x
            const y2 = to.y + 82
            const cx = (x1 + x2) * 0.5
            return <path key={edge.id} d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`} fill="none" stroke="var(--brand)" strokeWidth={2.2} strokeDasharray={from.status === 'done' ? undefined : '5 4'} />
          })}
          {dragEdge ? (
            <path
              class="canvas-edge-draft"
              d={`M ${dragEdge.x1} ${dragEdge.y1} C ${(dragEdge.x1 + dragEdge.curX) * 0.5} ${dragEdge.y1}, ${(dragEdge.x1 + dragEdge.curX) * 0.5} ${dragEdge.curY}, ${dragEdge.curX} ${dragEdge.curY}`}
            />
          ) : null}
        </svg>
        {doc.nodes.map(node => (
          <CanvasNodeCard
            key={node.id}
            node={node}
            selected={selectedId === node.id}
            connectingFrom={connectingFrom}
            onSelect={() => onSelectNode(node.id)}
            onDragStart={e => { dragNodeRef.current = { id: node.id, startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y } }}
            onStartConnect={() => onSetConnecting(connectingFrom === node.id ? null : node.id)}
            onStartDragConnect={e => {
              const x1 = node.x + node.width
              const y1 = node.y + 82
              const pt = toCanvasCoord(e.clientX, e.clientY)
              setDragEdge({ fromId: node.id, x1, y1, curX: pt.x, curY: pt.y })
            }}
            onCompleteConnect={() => {
              if (!connectingFrom || connectingFrom === node.id) return
              onConnectEdge(connectingFrom, node.id)
              onSetConnecting(null)
            }}
            onDelete={() => onDeleteNode(node.id)}
            onPatch={patch => onPatchNode(node.id, patch)}
          />
        ))}
      </div>
      <CanvasMinimap doc={doc} />
    </div>
  )
}

/** 画布控制状态 Hook：封装多画布加载、新建/重命名/删除、节点连线与工作流执行。 */
function useCanvasController(
  pendingAsset: CrossModuleAssetPayload | null | undefined,
  pinnedAnchors: readonly IdentityAnchorItem[],
  hasConfiguredProvider: boolean,
  onOpenSettings: (() => void) | undefined,
  onConsumeAsset: (() => void) | undefined,
  onRunAction: CanvasWorkspaceViewProps['onRunAction'],
  onToast: CanvasWorkspaceViewProps['onToast'],
) {
  const [doc, setDoc] = useState<CanvasDocument | null>(null)
  const [canvasList, setCanvasList] = useState<CanvasListMeta[]>([])
  const [history, setHistory] = useState<CanvasDocument[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 24, y: 24 })
  const [runningFlow, setRunningFlow] = useState(false)

  const openCanvas = async (canvasId: string) => {
    const res = await onRunAction('load_canvas', { canvasId })
    if (res.canvas) setDoc(res.canvas)
    if (res.canvasList) setCanvasList(res.canvasList)
    setHistory([])
    setSelectedId(null)
  }

  useEffect(() => { void openCanvas('default') }, [])

  useEffect(() => {
    if (!doc || !pendingAsset || pendingAsset.target !== 'canvas') return
    const nextNode: CanvasNode = {
      id: `n_asset_${Date.now()}`,
      kind: pendingAsset.kind === 'pose' ? 'pose' : 'image',
      title: pendingAsset.name,
      x: 120 + (doc.nodes.length % 4) * 40,
      y: 90 + (doc.nodes.length % 4) * 35,
      width: 240,
      height: 170,
      mediaPath: pendingAsset.path,
      dataUri: pendingAsset.dataUri,
      status: 'done',
    }
    setDoc(prev => (prev ? { ...prev, nodes: [...prev.nodes, nextNode] } : prev))
    setSelectedId(nextNode.id)
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」插入无限画布节点`, 'ok')
  }, [doc?.id, pendingAsset?.id])

  const commitDoc = (updater: (prev: CanvasDocument) => CanvasDocument) => {
    setDoc(prev => {
      if (!prev) return prev
      setHistory(h => [...h.slice(-12), prev])
      return updater(prev)
    })
  }

  const patchNode = (nodeId: string, patch: Partial<CanvasNode>) => {
    setDoc(prev => (prev ? { ...prev, nodes: prev.nodes.map(n => (n.id === nodeId ? { ...n, ...patch } : n)) } : prev))
  }

  const createNewCanvas = async () => {
    const fresh: CanvasDocument = {
      id: `canvas_${Date.now().toString(36)}`,
      schemaVersion: 1,
      title: `新创作画布 ${canvasList.length + 1}`,
      updatedAt: new Date().toISOString(),
      nodes: [{ id: 'n_1', kind: 'text', title: '初始创意', x: 60, y: 100, width: 245, height: 155, prompt: '', status: 'idle' }],
      edges: [],
    }
    const res = await onRunAction('save_canvas', { canvas: fresh }, `已新建画布「${fresh.title}」`)
    if (res.canvas) setDoc(res.canvas)
    if (res.canvasList) setCanvasList(res.canvasList)
  }

  const renameCurrentCanvas = async (title: string) => {
    if (!doc) return
    const res = await onRunAction('rename_canvas', { canvasId: doc.id, title }, '画布已重命名')
    if (res.canvas) setDoc(res.canvas)
    if (res.canvasList) setCanvasList(res.canvasList)
  }

  const deleteCurrentCanvas = async () => {
    if (!doc) return
    const res = await onRunAction('delete_canvas', { canvasId: doc.id }, '已删除当前画布')
    if (res.canvasList?.length) {
      setCanvasList(res.canvasList)
      await openCanvas(res.canvasList[0].id)
    }
  }

  const handleRunWorkflow = async () => {
    if (!doc || runningFlow) return
    const needsAi = doc.nodes.some(n => n.kind === 'generate-image' || n.kind === 'generate-video' || n.kind === 'storyboard')
    if (needsAi && !hasConfiguredProvider) {
      onToast('当前尚未配置生图/生视频模型密钥，请先在「模型与通道」完成配置', 'error')
      onOpenSettings?.()
      return
    }
    setRunningFlow(true)
    try {
      const logs = await runCanvasWorkflow(doc, (a, p) => onRunAction(a, p), patchNode, pinnedAnchors)
      const errors = logs.filter(l => l.status === 'error').length
      onToast(errors > 0 ? `画布工作流完成，${errors} 个节点异常` : `画布工作流已按 ${planCanvasLayers(doc.nodes, doc.edges).length} 拓扑层运行完毕`, errors > 0 ? 'error' : 'ok')
    } finally {
      setRunningFlow(false)
    }
  }

  const undoLast = () => {
    const last = history[history.length - 1]
    if (!last) return
    setDoc(last)
    setHistory(h => h.slice(0, -1))
  }

  return {
    doc,
    canvasList,
    historyCount: history.length,
    selectedId,
    setSelectedId,
    connectingFrom,
    setConnectingFrom,
    zoom,
    setZoom,
    pan,
    setPan,
    runningFlow,
    openCanvas,
    commitDoc,
    patchNode,
    createNewCanvas,
    renameCurrentCanvas,
    deleteCurrentCanvas,
    handleRunWorkflow,
    undoLast,
    addNode: (kind: CanvasNode['kind'], title: string) => {
      if (!doc) return
      const newNode: CanvasNode = { id: `n_${Date.now().toString(36)}`, kind, title, x: 100 + doc.nodes.length * 36, y: 120 + (doc.nodes.length % 3) * 60, width: 245, height: 155, prompt: '', aspectRatio: '16:9', status: 'idle' }
      commitDoc(prev => ({ ...prev, nodes: [...prev.nodes, newNode] }))
      setSelectedId(newNode.id)
    },
    zoomBy: (delta: number) => setZoom(z => Math.max(0.5, Math.min(1.8, Number((z + delta).toFixed(2))))),
    saveCurrent: () => {
      if (!doc) return
      void onRunAction('save_canvas', { canvas: { ...doc, viewport: { x: pan.x, y: pan.y, zoom } } }, '已保存无限画布工程')
    },
    connectEdge: (fromId: string, toId: string) => {
      if (!doc || doc.edges.some(ed => ed.from === fromId && ed.to === toId)) return
      commitDoc(prev => ({ ...prev, edges: [...prev.edges, { id: `e_${Date.now().toString(36)}`, from: fromId, to: toId }] }))
    },
    deleteNode: (id: string) => commitDoc(prev => ({ ...prev, nodes: prev.nodes.filter(n => n.id !== id), edges: prev.edges.filter(e => e.from !== id && e.to !== id) })),
    patchSelected: (p: Partial<CanvasNode>) => { if (selectedId) patchNode(selectedId, p) },
  }
}

/** 无限节点画布工作区：多画布切换/新建/重命名、端口拖拽与点击连线、拓扑运行与结果缩略图展示。 */
export function CanvasWorkspaceView({
  cs,
  busy,
  pendingAsset,
  pinnedAnchors = [],
  hasConfiguredProvider = true,
  onOpenSettings,
  onConsumeAsset,
  onRunAction,
  onToast,
}: CanvasWorkspaceViewProps) {
  const c = useCanvasController(pendingAsset, pinnedAnchors, hasConfiguredProvider, onOpenSettings, onConsumeAsset, onRunAction, onToast)
  const [healthOpen, setHealthOpen] = useState(false)
  const layerCount = useMemo(() => (c.doc ? planCanvasLayers(c.doc.nodes, c.doc.edges).length : 0), [c.doc])
  const healthIssues = useMemo<CanvasHealthIssue[]>(() => (c.doc ? auditCanvasHealth(c.doc) : []), [c.doc])
  const selectedNode = c.doc?.nodes.find(n => n.id === c.selectedId)
  if (!c.doc) return <div class="card">正在加载无限节点画布…</div>
  const doc = c.doc

  const handleAutoLayout = () => {
    const res = autoLayoutCanvasDag(doc)
    if (!res.ok) {
      onToast(res.error, 'error')
      setHealthOpen(true)
      return
    }
    c.commitDoc(prev => ({ ...prev, nodes: res.nodes }))
    c.setPan({ x: 20, y: 20 })
    c.setZoom(1)
    onToast('已完成有向图拓扑自动整理', 'ok')
  }

  const handleFitView = () => {
    c.setPan({ x: 20, y: 20 })
    c.setZoom(doc.nodes.length > 6 ? 0.8 : 1)
  }

  const handleDuplicate = () => {
    if (!selectedNode) return
    const copy: CanvasNode = {
      ...selectedNode,
      id: `n_${Date.now().toString(36)}`,
      title: `${selectedNode.title} (副本)`,
      x: selectedNode.x + 36,
      y: selectedNode.y + 36,
      status: 'idle',
      error: undefined,
    }
    c.commitDoc(prev => ({ ...prev, nodes: [...prev.nodes, copy] }))
    c.setSelectedId(copy.id)
    onToast(`已复制节点「${selectedNode.title}」`, 'ok')
  }

  const handlePatchEdgeLabel = (edgeId: string, label: string) => {
    c.commitDoc(prev => ({
      ...prev,
      edges: prev.edges.map(ed => ed.id === edgeId ? { ...ed, label } : ed),
    }))
  }

  const handleDeleteEdge = (edgeId: string) => {
    c.commitDoc(prev => ({
      ...prev,
      edges: prev.edges.filter(ed => ed.id !== edgeId),
    }))
    onToast('已断开节点连线', 'ok')
  }

  const handleApplyPreset = (presetId: string) => {
    const preset = STORYBOARD_PRESETS.find(p => p.id === presetId)
    if (!preset) return
    const baseTs = Date.now().toString(36)
    const createdNodes: CanvasNode[] = preset.nodes.map((spec, idx) => ({
      id: `n_${baseTs}_${idx}`,
      kind: spec.kind,
      title: spec.title,
      x: 40 + idx * 300,
      y: 80 + (idx % 2) * 140,
      width: 245,
      height: 155,
      prompt: spec.prompt,
      aspectRatio: spec.aspectRatio ?? '16:9',
      durationSeconds: spec.durationSeconds ?? 5,
      status: 'idle',
    }))
    const createdEdges = preset.edges.map((ed, idx) => ({
      id: `e_${baseTs}_${idx}`,
      from: createdNodes[ed.fromIdx]!.id,
      to: createdNodes[ed.toIdx]!.id,
      label: ed.label,
    }))
    const nextDoc: CanvasDocument = {
      ...doc,
      nodes: [...doc.nodes, ...createdNodes],
      edges: [...doc.edges, ...createdEdges],
    }
    const laidOut = autoLayoutCanvasDag(nextDoc)
    c.commitDoc(() => (laidOut.ok ? { ...nextDoc, nodes: laidOut.nodes } : nextDoc))
    c.setSelectedId(createdNodes[0]!.id)
    onToast(`已插入预设工作流「${preset.label.replace(/^套用：/, '')}」（${createdNodes.length} 节点）`, 'ok')
  }

  return (
    <div class="canvas-workspace-shell" data-testid="canvas-workspace-view">
      <CanvasProjectBar doc={doc} canvasList={c.canvasList} busy={busy || c.runningFlow} onSelectCanvas={c.openCanvas} onCreateCanvas={c.createNewCanvas} onRenameCanvas={c.renameCurrentCanvas} onDeleteCanvas={c.deleteCurrentCanvas} />
      <CanvasActionToolbar
        doc={doc} layerCount={layerCount} historyCount={c.historyCount} issueCount={healthIssues.length}
        pinnedAnchorCount={pinnedAnchors.filter(a => a.pinned).length}
        zoom={c.zoom} busy={busy} runningFlow={c.runningFlow} onAddNode={c.addNode} onApplyPreset={handleApplyPreset} onUndo={c.undoLast}
        onHealthCheck={() => { setHealthOpen(v => !v); onToast(healthIssues.length === 0 ? '画布体检通过：零阻断、零孤立' : `发现 ${healthIssues.length} 项待关注`, healthIssues.some(i => i.severity === 'error') ? 'error' : 'ok') }}
        onAutoLayout={handleAutoLayout} onFitView={handleFitView}
        onZoom={c.zoomBy} onSave={c.saveCurrent} onRun={c.handleRunWorkflow}
      />
      {healthOpen ? (
        <div class="card" data-testid="canvas-health-panel" style={{ padding: '10px 14px' }}>
          <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: healthIssues.length > 0 ? '6px' : '0' }}>
            <strong style={{ fontSize: '12.5px' }}>{healthIssues.length === 0 ? '画布体检通过：无环路、无残线、无空配置' : `画布体检报告（${healthIssues.length} 项）`}</strong>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setHealthOpen(false)}>收起</button>
          </div>
          {healthIssues.length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {healthIssues.map(issue => (
                <button
                  key={issue.id}
                  type="button"
                  class={`btn btn-sm ${issue.severity === 'error' ? 'btn-danger' : 'btn-soft'}`}
                  onClick={() => issue.nodeId && c.setSelectedId(issue.nodeId)}
                >
                  {issue.message}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      {doc.nodes.length === 0 ? (
        <EmptyState icon="palette" title="当前画布暂无节点" description="点击上方节点工具栏添加文本创意、AI 生图或分镜视频节点" actionLabel="添加创意节点" onAction={() => c.addNode('text', '初始创意')} />
      ) : null}
      <div class="canvas-body-grid">
        <CanvasStageSurface
          doc={doc} pan={c.pan} zoom={c.zoom} selectedId={c.selectedId} connectingFrom={c.connectingFrom}
          onSelectNode={c.setSelectedId} onMoveNode={(id, x, y) => c.patchNode(id, { x, y })} onPan={(x, y) => c.setPan({ x, y })}
          onConnectEdge={c.connectEdge} onSetConnecting={c.setConnectingFrom} onDeleteNode={c.deleteNode} onPatchNode={c.patchNode}
        />
        <aside class="canvas-inspector-col">
          <NodeInspectorPanel cs={cs} node={selectedNode} edges={doc.edges} onPatch={c.patchSelected} onDuplicate={handleDuplicate} onPatchEdgeLabel={handlePatchEdgeLabel} onDeleteEdge={handleDeleteEdge} />
          {c.connectingFrom ? (
            <div class="card">
              <div class="row-sub">已选定输出端口，可拖拽到目标节点或点击「← 输入端口」完成连线。</div>
              <button type="button" class="btn btn-ghost btn-sm" style={{ marginTop: '6px' }} onClick={() => c.setConnectingFrom(null)}>取消连线</button>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
