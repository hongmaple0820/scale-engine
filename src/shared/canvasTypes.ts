// SCALE Engine — Shared Infinite Canvas Contract Types
// 单一数据源：供后端 CanvasStore、前端 CanvasWorkspaceView 与分层工作流执行器共享。

/** 画布节点类型。 */
export type CanvasNodeKind =
  | 'text'
  | 'image'
  | 'pose'
  | 'sketch'
  | 'generate-image'
  | 'generate-video'
  | 'storyboard'
  | 'comfyui'
  | 'file'

/** 画布节点执行状态。 */
export type CanvasNodeStatus = 'idle' | 'running' | 'done' | 'error'

/** 画布单节点数据结构。 */
export interface CanvasNode {
  id: string
  kind: CanvasNodeKind
  title: string
  x: number
  y: number
  width: number
  height: number
  prompt?: string
  negativePrompt?: string
  model?: string
  aspectRatio?: string
  resolution?: string
  durationSeconds?: number
  mediaPath?: string
  dataUri?: string
  comfyTemplateId?: string
  comfyWorkflowJson?: string
  posePresetId?: string
  checkpoint?: string
  status?: CanvasNodeStatus
  outputText?: string
  outputUrl?: string
  jobId?: string
  error?: string
}

/** 画布有向边结构。 */
export interface CanvasEdge {
  id: string
  from: string
  to: string
  label?: string
}

/** 完整画布持久化文档。 */
export interface CanvasDocument {
  id: string
  schemaVersion: 1
  title: string
  updatedAt: string
  viewport?: { x: number; y: number; zoom: number }
  nodes: CanvasNode[]
  edges: CanvasEdge[]
}

/** 用户自定义 3D 骨架姿势预设（持久化至 `.scale/content/poses/presets.json`）。 */
export interface CustomPosePreset {
  id: string
  name: string
  category: string
  createdAt: string
  params: Record<string, number>
}
