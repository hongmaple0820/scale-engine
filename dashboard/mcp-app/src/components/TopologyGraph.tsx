import { useMemo, useState } from 'preact/hooks'
import type { TopologyViewEdge, TopologyViewNode } from '../types'

interface TopologyGraphProps {
  source: 'codegraph' | 'coordination' | 'empty'
  nodes: TopologyViewNode[]
  edges: TopologyViewEdge[]
  totalNodes: number
  totalEdges: number
}

const LAYER_ORDER = ['api', 'service', 'data', 'ui', 'utility', 'config', 'test', 'unknown']

function layerColor(layer: string): string {
  if (layer === 'api') return '#3b82f6'
  if (layer === 'service') return '#22c55e'
  if (layer === 'data') return '#f59e0b'
  if (layer === 'ui') return '#a855f7'
  if (layer === 'test') return '#ec4899'
  return 'var(--muted)'
}

/** 零依赖纯 SVG 分层拓扑图，支持按架构分层排列并点击高亮查看上下游连接。 */
export function TopologyGraph({ source, nodes, edges, totalNodes, totalEdges }: TopologyGraphProps) {
  const [selectedId, setSelectedId] = useState<string | null>(nodes[0]?.id ?? null)

  const layout = useMemo(() => {
    const groups = new Map<string, TopologyViewNode[]>()
    for (const node of nodes) {
      const layer = LAYER_ORDER.includes(node.layer) ? node.layer : 'unknown'
      const arr = groups.get(layer) ?? []
      arr.push(node)
      groups.set(layer, arr)
    }
    const activeLayers = LAYER_ORDER.filter(l => (groups.get(l)?.length ?? 0) > 0)
    const width = Math.max(540, activeLayers.length * 140)
    const maxRows = Math.max(1, ...activeLayers.map(l => groups.get(l)?.length ?? 0))
    const height = Math.max(220, maxRows * 46 + 48)
    const pos = new Map<string, { x: number; y: number; node: TopologyViewNode }>()

    activeLayers.forEach((layer, colIdx) => {
      const colNodes = groups.get(layer) ?? []
      const x = Math.round(((colIdx + 0.5) / activeLayers.length) * width)
      colNodes.forEach((node, rowIdx) => {
        const y = Math.round(36 + ((rowIdx + 0.5) / colNodes.length) * (height - 52))
        pos.set(node.id, { x, y, node })
      })
    })
    return { width, height, activeLayers, pos }
  }, [nodes])

  if (nodes.length === 0) {
    return (
      <div class="row-card">
        <span class="row-sub">暂无代码图谱或活跃会话节点，创建任务或运行 CodeGraph 索引后自动生成拓扑</span>
      </div>
    )
  }

  const activeNode = nodes.find(n => n.id === selectedId) ?? nodes[0]
  const connected = new Set<string>()
  for (const edge of edges) {
    if (edge.from === activeNode.id) connected.add(edge.to)
    if (edge.to === activeNode.id) connected.add(edge.from)
  }

  return (
    <div class="list" style={{ gap: '8px' }}>
      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
        <span class="row-sub num">{`来源: ${source} · 展示 ${nodes.length}/${totalNodes} 节点 · ${edges.length}/${totalEdges} 连线`}</span>
        <span class="pill pill-accent mono">{`${activeNode.layer}: ${activeNode.label}`}</span>
      </div>
      <div style={{ overflowX: 'auto', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--bg)' }}>
        <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}>
          {layout.activeLayers.map((layer, idx) => {
            const x = Math.round(((idx + 0.5) / layout.activeLayers.length) * layout.width)
            return (
              <text key={layer} x={x} y={18} text-anchor="middle" fill="var(--muted)" font-size="11" font-family="var(--font-mono)">
                {layer}
              </text>
            )
          })}
          {edges.map((e, idx) => {
            const from = layout.pos.get(e.from)
            const to = layout.pos.get(e.to)
            if (!from || !to) return null
            const highlight = e.from === activeNode.id || e.to === activeNode.id
            return (
              <line
                key={idx}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={highlight ? 'var(--accent)' : 'var(--border)'}
                stroke-width={highlight ? 1.8 : 1}
                stroke-opacity={highlight ? 0.95 : 0.6}
              />
            )
          })}
          {nodes.map((node) => {
            const p = layout.pos.get(node.id)
            if (!p) return null
            const isSel = node.id === activeNode.id
            const isPeer = connected.has(node.id)
            const short = node.label.length > 14 ? `${node.label.slice(0, 12)}..` : node.label
            return (
              <g key={node.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(node.id)}>
                <circle
                  cx={p.x}
                  cy={p.y}
                  r={isSel ? 9 : 6.5}
                  fill={layerColor(node.layer)}
                  stroke={isSel ? 'var(--text)' : isPeer ? 'var(--accent)' : 'var(--surface)'}
                  stroke-width={isSel ? 2.5 : 1.5}
                />
                <text x={p.x} y={p.y + 18} text-anchor="middle" fill={isSel ? 'var(--text)' : 'var(--muted)'} font-size="10">
                  {short}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
      <div class="row-card">
        <div class="row-main">
          <div class="row-title">
            <span class="mono">{activeNode.label}</span>
            <span class="pill pill-neutral">{activeNode.kind}</span>
            <span class="pill pill-accent num">{`关联度数 ${activeNode.degree}`}</span>
          </div>
          <div class="row-sub mono">{activeNode.id}</div>
        </div>
      </div>
    </div>
  )
}
