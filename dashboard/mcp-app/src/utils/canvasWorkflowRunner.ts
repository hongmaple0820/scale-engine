// 画布有向无环图（DAG）分层拓扑规划与执行引擎（借鉴 dsh-imagegen-video workflow-runner）。

import type { AppActionResponse, CanvasDocument, CanvasEdge, CanvasNode, IdentityAnchorItem } from '../types'

export interface CanvasWorkflowStepLog {
  nodeId: string
  layerIndex: number
  status: 'done' | 'error' | 'skipped'
  message: string
}

/** 按拓扑依赖将画布节点划分为并行执行层级（若存在环则自动降级按坐标从左到右排列）。 */
export function planCanvasLayers(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): CanvasNode[][] {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()

  for (const n of nodes) {
    inDegree.set(n.id, 0)
    outgoing.set(n.id, [])
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1)
    outgoing.get(e.from)!.push(e.to)
  }

  const layers: CanvasNode[][] = []
  let frontier = nodes.filter(n => (inDegree.get(n.id) ?? 0) === 0)
  const visited = new Set<string>()

  while (frontier.length > 0) {
    layers.push(frontier)
    const nextIds: string[] = []
    for (const node of frontier) {
      visited.add(node.id)
      for (const target of outgoing.get(node.id) ?? []) {
        const rem = (inDegree.get(target) ?? 1) - 1
        inDegree.set(target, rem)
        if (rem === 0) nextIds.push(target)
      }
    }
    frontier = nextIds.map(id => byId.get(id)).filter((n): n is CanvasNode => Boolean(n))
  }

  const remaining = nodes.filter(n => !visited.has(n.id)).sort((a, b) => a.x - b.x)
  if (remaining.length > 0) layers.push(remaining)
  return layers
}

interface UpstreamCanvasContext {
  prompts: string[]
  mediaPaths: string[]
  firstFrame?: string
  lastFrame?: string
  referenceImages: string[]
}

function gatherUpstreamContext(
  nodeId: string,
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
  pinnedAnchors: readonly IdentityAnchorItem[] = [],
): UpstreamCanvasContext {
  const byId = new Map(nodes.map(n => [n.id, n]))
  const incoming = edges.filter(e => e.to === nodeId)
  const prompts: string[] = []
  const mediaPaths: string[] = []
  const referenceImages: string[] = []
  let firstFrame: string | undefined
  let lastFrame: string | undefined

  for (const edge of incoming) {
    const src = byId.get(edge.from)
    if (!src) continue
    const txt = (src.outputText || src.prompt || '').trim()
    const media = (src.outputUrl || src.mediaPath || '').trim()
    const role = (edge.label || '').trim()
    if (txt) prompts.push(txt)
    if (media) {
      mediaPaths.push(media)
      if (role === '作为首帧') firstFrame = media
      else if (role === '作为尾帧') lastFrame = media
      else referenceImages.push(media)
    }
  }

  for (const anc of pinnedAnchors) {
    if (!anc.pinned) continue
    if (anc.imageRef?.trim() && !referenceImages.includes(anc.imageRef.trim())) {
      referenceImages.push(anc.imageRef.trim())
    }
    if (anc.notes?.trim()) {
      prompts.push(`保持${anc.name}一致：${anc.notes.trim()}`)
    }
  }

  return { prompts, mediaPaths, firstFrame, lastFrame, referenceImages }
}

async function resolveJobPreviewUrl(
  res: AppActionResponse,
  onRunAction: (action: string, params: Record<string, unknown>) => Promise<AppActionResponse>,
): Promise<string | undefined> {
  if (res.job?.previewUrl) return res.job.previewUrl
  const first = res.job?.previews?.[0]
  if (first?.previewUrl) return first.previewUrl
  if (!first?.path) return undefined
  if (typeof window !== 'undefined' && window.parent !== window) {
    const docRes = await onRunAction('read_document', { docPath: first.path })
    if (docRes.document?.dataUri) return docRes.document.dataUri
  }
  return `/api/studio/knowledge/document/raw?path=${encodeURIComponent(first.path)}`
}

async function executeSingleCanvasNode(
  node: CanvasNode,
  upstream: UpstreamCanvasContext,
  onRunAction: (action: string, params: Record<string, unknown>) => Promise<AppActionResponse>,
): Promise<Partial<CanvasNode>> {
  const mergedPrompt = [node.prompt?.trim(), ...upstream.prompts].filter(Boolean).join('；')
  if (node.kind === 'text' || node.kind === 'image' || node.kind === 'pose' || node.kind === 'sketch' || node.kind === 'file') {
    return { status: 'done', outputText: mergedPrompt || node.title }
  }
  if (!mergedPrompt && upstream.mediaPaths.length === 0) {
    return { status: 'error', error: '缺少上游或本地提示词输入' }
  }
  if (node.kind === 'generate-image') {
    const res = await onRunAction('create_content_job', {
      track: 'image',
      prompt: mergedPrompt || node.title,
      aspectRatio: node.aspectRatio || '16:9',
      resolution: node.resolution || '1K',
      model: node.model || 'gpt-image-1',
      ...(upstream.referenceImages.length > 0 ? { referenceImages: upstream.referenceImages } : {}),
    })
    return res.ok === false
      ? { status: 'error', error: res.error || '生图任务失败' }
      : { status: 'done', jobId: res.job?.id, outputUrl: await resolveJobPreviewUrl(res, onRunAction) }
  }
  if (node.kind === 'generate-video' || node.kind === 'storyboard') {
    const res = await onRunAction('create_content_job', {
      track: 'video',
      prompt: mergedPrompt || node.title,
      aspectRatio: node.aspectRatio === '9:16' || node.aspectRatio === '1:1' ? node.aspectRatio : '16:9',
      durationSeconds: node.durationSeconds || 5,
      model: node.model || 'sora-2',
      ...(upstream.firstFrame ? { firstFrameImage: upstream.firstFrame } : {}),
      ...(upstream.lastFrame ? { lastFrameImage: upstream.lastFrame } : {}),
      ...(upstream.referenceImages.length > 0 ? { referenceImages: upstream.referenceImages } : {}),
    })
    return res.ok === false
      ? { status: 'error', error: res.error || '视频任务失败' }
      : { status: 'done', jobId: res.job?.id, outputUrl: await resolveJobPreviewUrl(res, onRunAction) }
  }
  if (node.kind === 'comfyui') {
    const templateRes = await onRunAction('list_comfyui_templates', {})
    const wfJson = node.comfyWorkflowJson || templateRes.comfyTemplates?.[0]?.workflowJson || '{}'
    const res = await onRunAction('run_comfyui', {
      workflowJson: wfJson,
      bindings: { prompt: mergedPrompt || node.title, checkpoint: node.checkpoint || '', image: upstream.mediaPaths[0] || '' },
    })
    return res.ok === false
      ? { status: 'error', error: res.error || res.comfyRun?.message || 'ComfyUI 执行失败' }
      : { status: 'done', outputUrl: res.comfyRun?.outputUrls?.[0], jobId: res.comfyRun?.promptId }
  }
  return { status: 'done' }
}

/** 依次按拓扑层级运行画布工作流，并持续回调刷新各节点执行态与产物链接。 */
export async function runCanvasWorkflow(
  doc: CanvasDocument,
  onRunAction: (action: string, params: Record<string, unknown>) => Promise<AppActionResponse>,
  onUpdateNode: (nodeId: string, patch: Partial<CanvasNode>) => void,
  pinnedAnchors: readonly IdentityAnchorItem[] = [],
): Promise<CanvasWorkflowStepLog[]> {
  const layers = planCanvasLayers(doc.nodes, doc.edges)
  const workingNodes = doc.nodes.map(n => ({ ...n }))
  const logs: CanvasWorkflowStepLog[] = []

  for (let layerIdx = 0; layerIdx < layers.length; layerIdx += 1) {
    for (const layerNode of layers[layerIdx]) {
      onUpdateNode(layerNode.id, { status: 'running', error: undefined })
      const upstream = gatherUpstreamContext(layerNode.id, workingNodes, doc.edges, pinnedAnchors)
      try {
        const patch = await executeSingleCanvasNode(layerNode, upstream, onRunAction)
        const target = workingNodes.find(n => n.id === layerNode.id)
        if (target) Object.assign(target, patch)
        onUpdateNode(layerNode.id, patch)
        logs.push({
          nodeId: layerNode.id,
          layerIndex: layerIdx,
          status: patch.status === 'error' ? 'error' : 'done',
          message: patch.error || '完成',
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        onUpdateNode(layerNode.id, { status: 'error', error: msg })
        logs.push({ nodeId: layerNode.id, layerIndex: layerIdx, status: 'error', message: msg })
      }
    }
  }
  return logs
}

export interface CanvasHealthIssue {
  id: string
  kind: 'cycle' | 'dangling-edge' | 'empty-prompt' | 'isolated'
  severity: 'error' | 'warn'
  message: string
  nodeId?: string
  edgeId?: string
}

function detectCanvasCycleNodeIds(nodes: readonly CanvasNode[], edges: readonly CanvasEdge[]): string[] {
  const byId = new Set(nodes.map(n => n.id))
  const inDegree = new Map<string, number>()
  const outgoing = new Map<string, string[]>()
  for (const n of nodes) {
    inDegree.set(n.id, 0)
    outgoing.set(n.id, [])
  }
  for (const e of edges) {
    if (!byId.has(e.from) || !byId.has(e.to)) continue
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1)
    outgoing.get(e.from)!.push(e.to)
  }
  const queue = nodes.filter(n => (inDegree.get(n.id) ?? 0) === 0).map(n => n.id)
  const visited = new Set<string>()
  while (queue.length > 0) {
    const id = queue.shift()!
    visited.add(id)
    for (const next of outgoing.get(id) ?? []) {
      const rem = (inDegree.get(next) ?? 1) - 1
      inDegree.set(next, rem)
      if (rem === 0) queue.push(next)
    }
  }
  return nodes.filter(n => !visited.has(n.id)).map(n => n.id)
}

/** 体检画布 DAG：检测循环依赖、残缺连线、空提示词节点与孤立节点（借鉴 dsh-imagegen-video 画布体检）。 */
export function auditCanvasHealth(doc: CanvasDocument): CanvasHealthIssue[] {
  const issues: CanvasHealthIssue[] = []
  const nodeIds = new Set(doc.nodes.map(n => n.id))
  const hasIncoming = new Set<string>()
  const hasOutgoing = new Set<string>()

  for (const e of doc.edges) {
    const validFrom = nodeIds.has(e.from)
    const validTo = nodeIds.has(e.to)
    if (!validFrom || !validTo) {
      issues.push({
        id: `dangling-${e.id}`,
        kind: 'dangling-edge',
        severity: 'error',
        edgeId: e.id,
        nodeId: validFrom ? e.from : validTo ? e.to : undefined,
        message: `残缺连线 ${e.id}：指向不存在的节点`,
      })
      continue
    }
    hasOutgoing.add(e.from)
    hasIncoming.add(e.to)
  }

  const cycleIds = detectCanvasCycleNodeIds(doc.nodes, doc.edges)
  if (cycleIds.length > 0) {
    issues.push({
      id: 'cycle-detected',
      kind: 'cycle',
      severity: 'error',
      nodeId: cycleIds[0],
      message: `检测到循环依赖，涉及 ${cycleIds.length} 个节点（请断开成环连线）`,
    })
  }

  for (const n of doc.nodes) {
    const needsPrompt = n.kind === 'generate-image' || n.kind === 'generate-video' || n.kind === 'storyboard' || n.kind === 'comfyui'
    if (needsPrompt && !(n.prompt ?? '').trim() && !hasIncoming.has(n.id)) {
      issues.push({
        id: `empty-${n.id}`,
        kind: 'empty-prompt',
        severity: 'warn',
        nodeId: n.id,
        message: `节点「${n.title}」既无提示词也无上游输入`,
      })
    }
    if (doc.nodes.length > 1 && !hasIncoming.has(n.id) && !hasOutgoing.has(n.id)) {
      issues.push({
        id: `iso-${n.id}`,
        kind: 'isolated',
        severity: 'warn',
        nodeId: n.id,
        message: `节点「${n.title}」未接入任何连线（孤立节点）`,
      })
    }
  }

  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1))
}

/** 确定性 DAG 左到右拓扑自动整理；存在环时拒绝整理，孤立节点停放在下方停放带。 */
export function autoLayoutCanvasDag(
  doc: CanvasDocument,
): { ok: true; nodes: CanvasNode[] } | { ok: false; error: string } {
  const cycleIds = detectCanvasCycleNodeIds(doc.nodes, doc.edges)
  if (cycleIds.length > 0) {
    return { ok: false, error: '画布存在循环依赖，请先断开成环连线后再整理' }
  }
  const byId = new Map(doc.nodes.map(n => [n.id, n]))
  const connectedIds = new Set<string>()
  for (const e of doc.edges) {
    if (byId.has(e.from) && byId.has(e.to)) {
      connectedIds.add(e.from)
      connectedIds.add(e.to)
    }
  }

  const connectedNodes = doc.nodes.filter(n => connectedIds.has(n.id))
  const isolatedNodes = doc.nodes.filter(n => !connectedIds.has(n.id))
  const validEdges = doc.edges.filter(e => byId.has(e.from) && byId.has(e.to))
  const layers = planCanvasLayers(connectedNodes, validEdges)
  const positions = new Map<string, { x: number; y: number }>()

  let maxConnectedY = 60
  layers.forEach((layer, colIdx) => {
    layer.forEach((node, rowIdx) => {
      const x = 40 + colIdx * 320
      const y = 60 + rowIdx * 220
      positions.set(node.id, { x, y })
      if (y + node.height > maxConnectedY) maxConnectedY = y + node.height
    })
  })

  const parkY = connectedNodes.length > 0 ? maxConnectedY + 80 : 60
  isolatedNodes.forEach((node, idx) => {
    positions.set(node.id, { x: 40 + idx * 300, y: parkY })
  })

  return {
    ok: true,
    nodes: doc.nodes.map(n => {
      const pos = positions.get(n.id)
      return pos ? { ...n, x: pos.x, y: pos.y } : n
    }),
  }
}
