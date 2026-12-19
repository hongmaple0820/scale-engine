import { useMemo, useState } from 'preact/hooks'
import { Icon } from './Icon'
import type { TopologyViewEdge, TopologyViewNode } from '../types'

interface TopologyGraphProps {
  source: 'codegraph' | 'coordination' | 'empty'
  nodes: TopologyViewNode[]
  edges: TopologyViewEdge[]
  totalNodes: number
  totalEdges: number
  onInspectFile?: (filePath: string) => void
}

const LAYER_ORDER = ['api', 'service', 'data', 'ui', 'utility', 'config', 'test', 'unknown']

const LAYER_LABELS: Record<string, string> = {
  api: '接口层',
  service: '业务层',
  data: '数据层',
  ui: '界面层',
  utility: '工具层',
  config: '配置层',
  test: '测试层',
  unknown: '其他模块',
}

const SOURCE_LABELS: Record<TopologyGraphProps['source'], string> = {
  codegraph: '代码依赖图谱',
  coordination: '多会话协同图谱',
  empty: '待生成',
}

function layerColor(layer: string): string {
  if (layer === 'api') return '#2563eb'
  if (layer === 'service') return '#0f766e'
  if (layer === 'data') return '#d97706'
  if (layer === 'ui') return '#7c3aed'
  if (layer === 'utility') return '#0891b2'
  if (layer === 'test') return '#db2777'
  return 'var(--ink-3)'
}

/**
 * 工程架构依赖与多会话协同交互图谱：
 * - 按架构分层自动排布模块节点
 * - 支持层级筛选、关键词定位、点击节点高亮并直接下钻上下游依赖节点
 */
export function TopologyGraph({
  source,
  nodes,
  edges,
  totalNodes,
  totalEdges,
  onInspectFile,
}: TopologyGraphProps) {
  const [selectedId, setSelectedId] = useState<string | null>(nodes[0]?.id ?? null)
  const [layerFilter, setLayerFilter] = useState<string>('all')
  const [query, setQuery] = useState('')

  const availableLayers = useMemo(() => {
    const set = new Set(nodes.map(n => (LAYER_ORDER.includes(n.layer) ? n.layer : 'unknown')))
    return LAYER_ORDER.filter(l => set.has(l))
  }, [nodes])

  const filteredNodes = useMemo(() => {
    const q = query.trim().toLowerCase()
    return nodes.filter(n => {
      const layer = LAYER_ORDER.includes(n.layer) ? n.layer : 'unknown'
      if (layerFilter !== 'all' && layer !== layerFilter) return false
      if (!q) return true
      return `${n.label} ${n.id} ${n.kind} ${LAYER_LABELS[layer] ?? layer}`.toLowerCase().includes(q)
    })
  }, [nodes, layerFilter, query])

  const visibleIdSet = useMemo(() => new Set(filteredNodes.map(n => n.id)), [filteredNodes])
  const filteredEdges = useMemo(
    () => edges.filter(e => visibleIdSet.has(e.from) && visibleIdSet.has(e.to)),
    [edges, visibleIdSet],
  )

  const layout = useMemo(() => {
    const groups = new Map<string, TopologyViewNode[]>()
    for (const node of filteredNodes) {
      const layer = LAYER_ORDER.includes(node.layer) ? node.layer : 'unknown'
      const arr = groups.get(layer) ?? []
      arr.push(node)
      groups.set(layer, arr)
    }
    const activeLayers = LAYER_ORDER.filter(l => (groups.get(l)?.length ?? 0) > 0)
    const width = Math.max(580, activeLayers.length * 164)
    const maxRows = Math.max(1, ...activeLayers.map(l => groups.get(l)?.length ?? 0))
    const height = Math.max(240, maxRows * 52 + 58)
    const pos = new Map<string, { x: number; y: number; node: TopologyViewNode }>()

    activeLayers.forEach((layer, colIdx) => {
      const colNodes = groups.get(layer) ?? []
      const x = Math.round(((colIdx + 0.5) / activeLayers.length) * width)
      colNodes.forEach((node, rowIdx) => {
        const y = Math.round(44 + ((rowIdx + 0.5) / colNodes.length) * (height - 62))
        pos.set(node.id, { x, y, node })
      })
    })
    return { width, height, activeLayers, pos }
  }, [filteredNodes])

  if (nodes.length === 0) {
    return (
      <div class="state-notice" data-testid="topology-empty-state">
        <span class="state-notice-icon"><Icon name="activity" size={16} /></span>
        <div class="state-notice-body">
          <strong>尚未生成项目架构拓扑图</strong>
          <span class="row-sub">
            架构图谱用于直观查看模块依赖关系与改动影响面。在当前项目运行代码索引（如 <code class="mono">scale graph build</code>）或发起 AgentOS 任务后自动呈现。
          </span>
        </div>
      </div>
    )
  }

  const nodeById = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])
  const activeNode = filteredNodes.find(n => n.id === selectedId) ?? filteredNodes[0] ?? nodes[0]!

  const downstream = useMemo(
    () => edges.filter(e => e.from === activeNode.id).map(e => nodeById.get(e.to)).filter((n): n is TopologyViewNode => Boolean(n)),
    [edges, activeNode.id, nodeById],
  )
  const upstream = useMemo(
    () => edges.filter(e => e.to === activeNode.id).map(e => nodeById.get(e.from)).filter((n): n is TopologyViewNode => Boolean(n)),
    [edges, activeNode.id, nodeById],
  )
  const connected = useMemo(() => new Set([...downstream.map(n => n.id), ...upstream.map(n => n.id)]), [downstream, upstream])
  const looksLikeFile = /\.[a-z0-9]{1,8}$/i.test(activeNode.id) && !activeNode.id.includes('://')

  return (
    <div class="list" style={{ gap: '10px' }} data-testid="topology-graph-view">
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
          <button
            type="button"
            class={`filter-chip ${layerFilter === 'all' ? 'active' : ''}`}
            onClick={() => setLayerFilter('all')}
          >
            {`全部层 (${nodes.length})`}
          </button>
          {availableLayers.map(layer => (
            <button
              key={layer}
              type="button"
              class={`filter-chip ${layerFilter === layer ? 'active' : ''}`}
              data-testid={`topology-layer-${layer}`}
              onClick={() => setLayerFilter(layer)}
            >
              <span style={{ display: 'inline-block', width: '7px', height: '7px', borderRadius: '999px', background: layerColor(layer), marginRight: '5px' }} />
              <span>{LAYER_LABELS[layer] ?? layer}</span>
            </button>
          ))}
        </div>
        <div class="row-actions" style={{ gap: '8px' }}>
          <input
            class="input"
            style={{ width: '185px' }}
            data-testid="topology-search-input"
            placeholder="定位模块或文件路径…"
            value={query}
            onInput={e => setQuery((e.target as HTMLInputElement).value)}
          />
          <span class="row-sub num">{`${SOURCE_LABELS[source]} · ${filteredNodes.length}/${totalNodes} 节点 · ${filteredEdges.length}/${totalEdges} 依赖`}</span>
        </div>
      </div>

      {filteredNodes.length === 0 ? (
        <div class="row-card"><span class="row-sub">当前筛选条件下无匹配节点，可清空关键词或切换层级。</span></div>
      ) : (
        <div class="topology-canvas-wrap">
          <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`}>
            {layout.activeLayers.map((layer, idx) => {
              const colW = layout.width / layout.activeLayers.length
              const x = Math.round((idx + 0.5) * colW)
              return (
                <g key={layer}>
                  {idx > 0 ? (
                    <line
                      x1={Math.round(idx * colW)}
                      y1={10}
                      x2={Math.round(idx * colW)}
                      y2={layout.height - 10}
                      stroke="var(--line-2)"
                      stroke-dasharray="3 4"
                    />
                  ) : null}
                  <text x={x} y={22} text-anchor="middle" fill="var(--ink-2)" font-size="11.5" font-weight="600">
                    {LAYER_LABELS[layer] ?? layer}
                  </text>
                </g>
              )
            })}
            {filteredEdges.map((e, idx) => {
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
                  stroke={highlight ? 'var(--brand)' : 'var(--line-1)'}
                  stroke-width={highlight ? 2 : 1.1}
                  stroke-opacity={highlight ? 0.95 : 0.65}
                />
              )
            })}
            {filteredNodes.map((node) => {
              const p = layout.pos.get(node.id)
              if (!p) return null
              const isSel = node.id === activeNode.id
              const isPeer = connected.has(node.id)
              const short = node.label.length > 16 ? `${node.label.slice(0, 14)}..` : node.label
              return (
                <g key={node.id} style={{ cursor: 'pointer' }} onClick={() => setSelectedId(node.id)}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isSel ? 9.5 : isPeer ? 7.5 : 6}
                    fill={layerColor(node.layer)}
                    stroke={isSel ? 'var(--ink-1)' : isPeer ? 'var(--brand)' : 'var(--surface-1)'}
                    stroke-width={isSel ? 2.5 : 1.5}
                  />
                  <text
                    x={p.x}
                    y={p.y + 20}
                    text-anchor="middle"
                    fill={isSel ? 'var(--ink-1)' : isPeer ? 'var(--ink-2)' : 'var(--ink-3)'}
                    font-size={isSel ? '11' : '10'}
                    font-weight={isSel ? '650' : '400'}
                  >
                    {short}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>
      )}

      <div class="row-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '8px' }} data-testid="topology-node-detail">
        <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div class="row-title">
            <span class="meta-kind">{LAYER_LABELS[activeNode.layer] ?? activeNode.layer}</span>
            <span class="mono" style={{ fontWeight: 650 }}>{activeNode.label}</span>
            <span class="row-sub num">{`关联度 ${activeNode.degree} · 上游 ${upstream.length} / 下游 ${downstream.length}`}</span>
          </div>
          {looksLikeFile && onInspectFile ? (
            <button type="button" class="btn btn-soft btn-sm" onClick={() => onInspectFile(activeNode.id)}>
              在资源治理中打开
            </button>
          ) : null}
        </div>
        <div class="row-sub mono">{activeNode.id}</div>
        {(upstream.length > 0 || downstream.length > 0) ? (
          <div class="topology-neighbors">
            {upstream.length > 0 ? (
              <div class="row-actions" style={{ flexWrap: 'wrap', gap: '5px' }}>
                <span class="row-sub">谁依赖我：</span>
                {upstream.slice(0, 8).map(n => (
                  <button key={n.id} type="button" class="filter-chip mono" onClick={() => { setLayerFilter('all'); setSelectedId(n.id) }}>
                    {n.label}
                  </button>
                ))}
              </div>
            ) : null}
            {downstream.length > 0 ? (
              <div class="row-actions" style={{ flexWrap: 'wrap', gap: '5px' }}>
                <span class="row-sub">我依赖谁：</span>
                {downstream.slice(0, 8).map(n => (
                  <button key={n.id} type="button" class="filter-chip mono" onClick={() => { setLayerFilter('all'); setSelectedId(n.id) }}>
                    {n.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  )
}
