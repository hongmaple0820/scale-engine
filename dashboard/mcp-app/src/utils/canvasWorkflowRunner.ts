// 画布有向无环图（DAG）分层拓扑规划与执行引擎（借鉴 dsh-imagegen-video workflow-runner）。

import type { AppActionResponse, CanvasDocument, CanvasEdge, CanvasNode } from '../types'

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

function gatherUpstreamContext(
  nodeId: string,
  nodes: readonly CanvasNode[],
  edges: readonly CanvasEdge[],
): { prompts: string[]; mediaPaths: string[] } {
  const upstreamIds = new Set(edges.filter(e => e.to === nodeId).map(e => e.from))
  const upstream = nodes.filter(n => upstreamIds.has(n.id))
  const prompts = upstream
    .map(n => (n.outputText || n.prompt || '').trim())
    .filter(Boolean)
  const mediaPaths = upstream
    .map(n => (n.outputUrl || n.mediaPath || '').trim())
    .filter(Boolean)
  return { prompts, mediaPaths }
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
  upstream: { prompts: string[]; mediaPaths: string[] },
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
): Promise<CanvasWorkflowStepLog[]> {
  const layers = planCanvasLayers(doc.nodes, doc.edges)
  const workingNodes = doc.nodes.map(n => ({ ...n }))
  const logs: CanvasWorkflowStepLog[] = []

  for (let layerIdx = 0; layerIdx < layers.length; layerIdx += 1) {
    for (const layerNode of layers[layerIdx]) {
      onUpdateNode(layerNode.id, { status: 'running', error: undefined })
      const upstream = gatherUpstreamContext(layerNode.id, workingNodes, doc.edges)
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
