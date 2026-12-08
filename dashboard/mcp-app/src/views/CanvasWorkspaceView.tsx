import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { CanvasNodeCard } from '../components/CanvasNodeCard'
import { Icon } from '../components/Icon'
import type { AppActionResponse, CanvasDocument, CanvasNode, CanvasNodeKind, CrossModuleAssetPayload } from '../types'
import { planCanvasLayers, runCanvasWorkflow } from '../utils/canvasWorkflowRunner'

interface CanvasWorkspaceViewProps {
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const NODE_PALETTE: ReadonlyArray<{ kind: CanvasNodeKind; label: string; title: string }> = [
  { kind: 'text', label: '+ 文本脚本', title: '创意文本节点' },
  { kind: 'pose', label: '+ 姿态参考', title: '3D 骨架姿态' },
  { kind: 'generate-image', label: '+ AI 生图', title: 'AI 图像生成' },
  { kind: 'generate-video', label: '+ AI 视频', title: '首帧视频生成' },
  { kind: 'comfyui', label: '+ ComfyUI', title: '本地 ComfyUI 工作流' },
]

function CanvasMinimap({ doc }: { doc: CanvasDocument }) {
  return (
    <svg class="canvas-minimap" viewBox="-40 -40 1200 720" aria-label="画布缩略导航图">
      {doc.edges.map(e => {
        const a = doc.nodes.find(n => n.id === e.from)
        const b = doc.nodes.find(n => n.id === e.to)
        if (!a || !b) return null
        return (
          <line
            key={e.id}
            x1={a.x + a.width}
            y1={a.y + 70}
            x2={b.x}
            y2={b.y + 70}
            stroke="var(--brand)"
            strokeWidth={3}
            strokeOpacity={0.5}
          />
        )
      })}
      {doc.nodes.map(n => (
        <rect key={n.id} x={n.x} y={n.y} width={n.width} height={110} rx={10} fill="var(--brand-soft)" stroke="var(--brand)" strokeWidth={3} />
      ))}
    </svg>
  )
}

function NodeInspectorPanel({
  node,
  onPatch,
}: {
  node: CanvasNode | undefined
  onPatch: (patch: Partial<CanvasNode>) => void
}) {
  if (!node) {
    return (
      <div class="card">
        <div class="field-label">节点检查器</div>
        <div class="row-sub" style={{ marginTop: '6px' }}>点击画布中任意节点可编辑标题、提示词、模型、画幅比例或 ComfyUI Checkpoint。</div>
      </div>
    )
  }
  return (
    <div class="card" data-testid="canvas-inspector">
      <div class="card-head">
        <h3 class="card-title">{`属性 · ${node.title}`}</h3>
        <span class="pill pill-neutral mono">{node.kind}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <input class="input" value={node.title} placeholder="节点标题" onInput={e => onPatch({ title: (e.target as HTMLInputElement).value })} />
        <input class="input mono" value={node.model ?? ''} placeholder="指定模型（如 gpt-image-1 / sora-2）" onInput={e => onPatch({ model: (e.target as HTMLInputElement).value })} />
        <div class="form-row">
          <select class="select" value={node.aspectRatio ?? '16:9'} onChange={e => onPatch({ aspectRatio: (e.target as HTMLSelectElement).value })}>
            <option value="16:9">16:9 横屏</option>
            <option value="9:16">9:16 竖屏</option>
            <option value="1:1">1:1 方形</option>
          </select>
          <input class="input" type="number" min={3} max={16} value={node.durationSeconds ?? 5} onInput={e => onPatch({ durationSeconds: Number((e.target as HTMLInputElement).value) || 5 })} />
        </div>
        <textarea class="textarea" rows={3} placeholder="节点提示词 / 剧本描述" value={node.prompt ?? ''} onInput={e => onPatch({ prompt: (e.target as HTMLTextAreaElement).value })} />
      </div>
    </div>
  )
}

/** 无限节点画布工作区：多节点 DAG 连线、拓扑分层执行、Asset Bus 跨模块入布与持久化存储。 */
export function CanvasWorkspaceView({
  busy,
  pendingAsset,
  onConsumeAsset,
  onRunAction,
  onToast,
}: CanvasWorkspaceViewProps) {
  const [doc, setDoc] = useState<CanvasDocument | null>(null)
  const [history, setHistory] = useState<CanvasDocument[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [connectingFrom, setConnectingFrom] = useState<string | null>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 24, y: 24 })
  const [runningFlow, setRunningFlow] = useState(false)
  const dragNodeRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null)
  const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  useEffect(() => {
    void onRunAction('load_canvas', { canvasId: 'default' }).then(res => {
      if (res.canvas) setDoc(res.canvas)
    })
  }, [])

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

  const addNode = (kind: CanvasNodeKind, title: string) => {
    if (!doc) return
    const newNode: CanvasNode = {
      id: `n_${Date.now().toString(36)}`,
      kind,
      title,
      x: 100 + doc.nodes.length * 36,
      y: 120 + (doc.nodes.length % 3) * 60,
      width: 245,
      height: 155,
      prompt: '',
      aspectRatio: '16:9',
      status: 'idle',
    }
    commitDoc(prev => ({ ...prev, nodes: [...prev.nodes, newNode] }))
    setSelectedId(newNode.id)
  }

  const handleRunWorkflow = async () => {
    if (!doc || runningFlow) return
    setRunningFlow(true)
    try {
      const logs = await runCanvasWorkflow(doc, (a, p) => onRunAction(a, p), patchNode)
      const errors = logs.filter(l => l.status === 'error').length
      onToast(errors > 0 ? `画布工作流完成，${errors} 个节点异常` : `画布工作流已按 ${planCanvasLayers(doc.nodes, doc.edges).length} 拓扑层运行完毕`, errors > 0 ? 'error' : 'ok')
    } finally {
      setRunningFlow(false)
    }
  }

  const handleSave = async () => {
    if (!doc) return
    await onRunAction('save_canvas', { canvas: { ...doc, viewport: { x: pan.x, y: pan.y, zoom } } }, '已保存无限画布工程')
  }

  const layerCount = useMemo(() => (doc ? planCanvasLayers(doc.nodes, doc.edges).length : 0), [doc])
  const selectedNode = doc?.nodes.find(n => n.id === selectedId)

  if (!doc) return <div class="card">正在加载无限节点画布…</div>

  return (
    <div class="canvas-workspace-shell" data-testid="canvas-workspace-view">
      <div class="canvas-toolbar">
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          {NODE_PALETTE.map(item => (
            <button key={item.kind} type="button" class="btn btn-soft btn-sm" onClick={() => addNode(item.kind, item.title)}>
              {item.label}
            </button>
          ))}
        </div>
        <div class="row-actions">
          <span class="pill pill-neutral num">{`${doc.nodes.length} 节点 · ${doc.edges.length} 连线 · ${layerCount} 拓扑层`}</span>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            disabled={history.length === 0}
            onClick={() => {
              const last = history[history.length - 1]
              if (last) { setDoc(last); setHistory(h => h.slice(0, -1)) }
            }}
          >
            撤销
          </button>
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.1).toFixed(2))))}>-</button>
          <span class="mono">{`${Math.round(zoom * 100)}%`}</span>
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setZoom(z => Math.min(1.8, Number((z + 0.1).toFixed(2))))}>+</button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="canvas-save-btn" disabled={busy} onClick={() => void handleSave()}>
            保存画布
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="canvas-run-workflow-btn" disabled={busy || runningFlow} onClick={() => void handleRunWorkflow()}>
            <Icon name="play" size={12} /><span>{runningFlow ? '执行中…' : '拓扑运行工作流'}</span>
          </button>
        </div>
      </div>

      <div class="canvas-body-grid">
        <div
          class="canvas-stage"
          onMouseDown={e => {
            panDragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
          }}
          onMouseMove={e => {
            if (dragNodeRef.current) {
              const d = dragNodeRef.current
              const dx = (e.clientX - d.startX) / zoom
              const dy = (e.clientY - d.startY) / zoom
              patchNode(d.id, { x: Math.round(d.origX + dx), y: Math.round(d.origY + dy) })
              return
            }
            if (panDragRef.current) {
              const p = panDragRef.current
              setPan({ x: Math.round(p.origX + (e.clientX - p.startX)), y: Math.round(p.origY + (e.clientY - p.startY)) })
            }
          }}
          onMouseUp={() => { dragNodeRef.current = null; panDragRef.current = null }}
          onMouseLeave={() => { dragNodeRef.current = null; panDragRef.current = null }}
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
                return (
                  <path
                    key={edge.id}
                    d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth={2.2}
                    strokeDasharray={from.status === 'done' ? undefined : '5 4'}
                  />
                )
              })}
            </svg>
            {doc.nodes.map(node => (
              <CanvasNodeCard
                key={node.id}
                node={node}
                selected={selectedId === node.id}
                connectingFrom={connectingFrom}
                onSelect={() => setSelectedId(node.id)}
                onDragStart={e => { dragNodeRef.current = { id: node.id, startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y } }}
                onStartConnect={() => setConnectingFrom(prev => (prev === node.id ? null : node.id))}
                onCompleteConnect={() => {
                  if (!connectingFrom || connectingFrom === node.id) return
                  const exists = doc.edges.some(ed => ed.from === connectingFrom && ed.to === node.id)
                  if (!exists) {
                    commitDoc(prev => ({
                      ...prev,
                      edges: [...prev.edges, { id: `e_${Date.now().toString(36)}`, from: connectingFrom, to: node.id }],
                    }))
                  }
                  setConnectingFrom(null)
                }}
                onDelete={() => commitDoc(prev => ({
                  ...prev,
                  nodes: prev.nodes.filter(n => n.id !== node.id),
                  edges: prev.edges.filter(e => e.from !== node.id && e.to !== node.id),
                }))}
                onPatch={patch => patchNode(node.id, patch)}
              />
            ))}
          </div>
          <CanvasMinimap doc={doc} />
        </div>

        <aside class="canvas-inspector-col">
          <NodeInspectorPanel node={selectedNode} onPatch={p => { if (selectedNode) patchNode(selectedNode.id, p) }} />
          {connectingFrom ? (
            <div class="card">
              <div class="row-sub">已选定输出端口，请点击目标节点的「← 输入端口」完成连线。</div>
              <button type="button" class="btn btn-ghost btn-sm" style={{ marginTop: '6px' }} onClick={() => setConnectingFrom(null)}>取消连线</button>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  )
}
