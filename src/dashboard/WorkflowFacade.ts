// SCALE Engine — Workflow Domain Facade
// 统一聚合 Artifact FSM 产物状态机、AgentOS 任务生命周期、多会话协同冲突与纯 SVG 分层拓扑数据，供 MCP App 与 HTTP 共用。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { EventBus } from '../core/eventBus.js'
import { FSM, type IFSM } from '../artifact/fsm.js'
import { INITIAL_STATES, registerAllFSMs } from '../artifact/fsmDefinitions.js'
import { InMemoryArtifactStore } from '../artifact/store.js'
import type { Artifact, ArtifactType } from '../artifact/types.js'
import { dumpCodeGraphData } from '../codegraph/CodeIntelligence.js'
import {
  AgentOsTaskStore,
  type AgentOsCompletionOutcome,
  type AgentOsTaskLevel,
  type AgentOsTaskManifest,
  type AgentOsTaskMutationResult,
} from '../os/AgentOsTaskStore.js'
import { classifyLayers } from '../topology/LayerClassifier.js'
import { SessionCoordinator, type CoordinationStatus } from '../workflow/SessionCoordinator.js'

/** 经过裁剪的 Artifact 视图项（附当前状态合法迁移动作与预览明细）。 */
export interface WorkflowArtifactItem {
  id: string
  type: ArtifactType
  title: string
  status: string
  version: number
  updatedAt: number
  availableTransitions: string[]
  contentRef?: string
  payload?: Record<string, unknown>
  tags?: string[]
  createdAt?: number
  statusHistory?: Array<{ from: string; to: string; timestamp: number; reason?: string }>
}

/** 轻量拓扑图节点视图（用于零依赖 SVG 渲染）。 */
export interface TopologyViewNode {
  id: string
  label: string
  layer: string
  kind: string
  degree: number
}

/** 轻量拓扑图连线视图。 */
export interface TopologyViewEdge {
  from: string
  to: string
  label?: string
}

/** 任务编排领域全量快照。 */
export interface WorkflowSnapshot {
  generatedAt: string
  artifacts: WorkflowArtifactItem[]
  tasks: AgentOsTaskManifest[]
  taskCounts: {
    total: number
    running: number
    completed: number
    blocked: number
  }
  coordination: CoordinationStatus
  topology: {
    source: 'codegraph' | 'coordination' | 'empty'
    nodes: TopologyViewNode[]
    edges: TopologyViewEdge[]
    totalNodes: number
    totalEdges: number
  }
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(projectDir, scaleDir ?? '.scale')
}

function emptyCoordination(): CoordinationStatus {
  return {
    activeSessions: 0,
    activeTasks: [],
    fileOverlaps: [],
    blockedTasks: [],
    conflicts: [],
    recommendations: [],
  }
}

/** 创建并注册全套内置 11 种 Artifact 状态机。 */
export function createRegisteredWorkflowFsm(scaleDir?: string): FSM {
  const bus = new EventBus(scaleDir ? { eventsDir: join(scaleDir, 'events') } : undefined)
  const store = new InMemoryArtifactStore(bus, scaleDir ? { artifactsDir: join(scaleDir, 'artifacts') } : undefined)
  const fsm = new FSM(store, bus)
  registerAllFSMs(fsm)
  return fsm
}

function computeAvailableTransitions(artifact: Artifact, fsm: IFSM): string[] {
  const def = fsm.getDefinition(artifact.type)
  if (!def) return []
  return def.transitions
    .filter(t => t.from === artifact.status)
    .map(t => t.action)
}

function buildCoordinationTopology(
  coordination: CoordinationStatus,
  tasks: AgentOsTaskManifest[],
): WorkflowSnapshot['topology'] {
  const nodes: TopologyViewNode[] = []
  const edges: TopologyViewEdge[] = []
  const seenIds = new Set<string>()

  for (const t of coordination.activeTasks.slice(0, 12)) {
    if (seenIds.has(t.taskId)) continue
    seenIds.add(t.taskId)
    nodes.push({
      id: t.taskId,
      label: t.taskId,
      layer: t.status === 'blocked' ? 'data' : 'service',
      kind: 'session-task',
      degree: t.dependencies.length + 1,
    })
    for (const dep of t.dependencies) {
      edges.push({ from: dep, to: t.taskId, label: 'blocks' })
    }
  }
  for (const t of tasks.slice(0, 12)) {
    if (seenIds.has(t.taskId)) continue
    seenIds.add(t.taskId)
    nodes.push({
      id: t.taskId,
      label: t.name,
      layer: t.status === 'blocked' ? 'test' : t.status === 'completed' ? 'ui' : 'api',
      kind: 'agentos-task',
      degree: Math.max(1, t.files.length),
    })
  }
  if (nodes.length === 0) {
    return { source: 'empty', nodes: [], edges: [], totalNodes: 0, totalEdges: 0 }
  }
  return {
    source: 'coordination',
    nodes: nodes.slice(0, 24),
    edges: edges.slice(0, 48),
    totalNodes: nodes.length,
    totalEdges: edges.length,
  }
}

const TOPOLOGY_DISK_CACHE_TTL_MS = 24 * 60 * 60 * 1000

function computeCodeGraphSignature(projectDir: string, scaleRoot: string | null): string {
  const parts: string[] = []
  const candidates = [
    scaleRoot ? join(scaleRoot, 'code-intelligence.json') : '',
    join(projectDir, '.codegraph', 'index.db'),
  ].filter(Boolean)
  for (const p of candidates) {
    try {
      if (existsSync(p)) {
        const st = statSync(p)
        parts.push(`${p}:${Math.floor(st.mtimeMs)}:${st.size}`)
      }
    } catch { /* ignore */ }
  }
  return parts.join('|')
}

function buildTopologySnapshot(
  projectDir: string | null | undefined,
  coordination: CoordinationStatus,
  tasks: AgentOsTaskManifest[],
  scaleRoot?: string | null,
): WorkflowSnapshot['topology'] {
  if (projectDir && existsSync(projectDir)) {
    const cachePath = scaleRoot ? join(scaleRoot, 'cache', 'topology-summary.v1.json') : null
    const sig = computeCodeGraphSignature(projectDir, scaleRoot ?? null)
    if (cachePath && existsSync(cachePath)) {
      try {
        const cached = JSON.parse(readFileSync(cachePath, 'utf-8')) as {
          version?: number
          savedAt?: number
          sig?: string
          topology?: WorkflowSnapshot['topology']
        }
        if (
          cached.version === 1
          && cached.sig === sig
          && cached.topology
          && typeof cached.savedAt === 'number'
          && Date.now() - cached.savedAt <= TOPOLOGY_DISK_CACHE_TTL_MS
        ) {
          return cached.topology
        }
      } catch { /* ignore stale cache */ }
    }
    try {
      const layered = classifyLayers(dumpCodeGraphData({ projectDir }))
      if (layered.nodes.length > 0) {
        const degreeMap = new Map<string, number>()
        for (const edge of layered.edges) {
          degreeMap.set(edge.source, (degreeMap.get(edge.source) ?? 0) + 1)
          degreeMap.set(edge.target, (degreeMap.get(edge.target) ?? 0) + 1)
        }
        const selected = [...layered.nodes]
          .sort((a, b) => (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0))
          .slice(0, 24)
        const selectedSet = new Set(selected.map(n => n.id))
        const edges = layered.edges
          .filter(e => selectedSet.has(e.source) && selectedSet.has(e.target))
          .slice(0, 48)
          .map(e => ({ from: e.source, to: e.target, label: e.kind }))
        const topology: WorkflowSnapshot['topology'] = {
          source: 'codegraph',
          nodes: selected.map(n => ({
            id: n.id,
            label: n.name || n.filePath,
            layer: n.layer ?? 'unknown',
            kind: n.kind,
            degree: degreeMap.get(n.id) ?? 0,
          })),
          edges,
          totalNodes: layered.nodes.length,
          totalEdges: layered.edges.length,
        }
        if (cachePath) {
          try {
            mkdirSync(dirname(cachePath), { recursive: true })
            const tmp = `${cachePath}.${randomUUID().slice(0, 8)}.tmp`
            writeFileSync(tmp, JSON.stringify({ version: 1, savedAt: Date.now(), sig, topology }), 'utf-8')
            renameSync(tmp, cachePath)
          } catch { /* non-fatal */ }
        }
        return topology
      }
    } catch {
      // Fallback to coordination / task graph when CodeGraph index is unavailable.
    }
  }
  return buildCoordinationTopology(coordination, tasks)
}

/**
 * 采集任务编排全量快照：Artifact 状态流转、AgentOS 任务清单、多会话文件重叠冲突及轻量拓扑图。
 */
export function collectWorkflowSnapshot(options: {
  projectDir?: string | null
  scaleDir?: string
  artifacts?: Artifact[]
  fsm?: IFSM
} = {}): WorkflowSnapshot {
  const fsm = options.fsm ?? createRegisteredWorkflowFsm()
  const rawArtifacts = options.artifacts ?? []
  const artifacts: WorkflowArtifactItem[] = rawArtifacts.slice(0, 60).map(item => ({
    id: item.id,
    type: item.type,
    title: item.title,
    status: item.status,
    version: item.version,
    updatedAt: item.updatedAt,
    availableTransitions: computeAvailableTransitions(item, fsm),
    ...(item.contentRef ? { contentRef: item.contentRef } : {}),
    ...(item.payload && typeof item.payload === 'object' && !Array.isArray(item.payload)
      ? { payload: item.payload as Record<string, unknown> }
      : {}),
    ...(Array.isArray(item.tags) && item.tags.length > 0 ? { tags: item.tags } : {}),
    createdAt: item.createdAt,
    ...(Array.isArray(item.statusHistory) ? {
      statusHistory: item.statusHistory.slice(-12).map(h => ({
        from: h.from,
        to: h.to,
        timestamp: h.at,
        ...(h.reason ? { reason: h.reason } : {}),
      })),
    } : {}),
  }))

  let tasks: AgentOsTaskManifest[] = []
  let coordination = emptyCoordination()
  const projectDir = options.projectDir ? resolve(options.projectDir) : null
  const scaleRoot = projectDir ? resolveScaleRoot(projectDir, options.scaleDir) : null

  if (projectDir && scaleRoot && existsSync(scaleRoot)) {
    try {
      tasks = new AgentOsTaskStore({ projectDir, scaleDir: options.scaleDir, createDirs: false }).list({ limit: 50 })
    } catch {
      tasks = []
    }
    try {
      coordination = new SessionCoordinator({ projectDir, scaleDir: options.scaleDir }).getCoordinationStatus()
    } catch {
      coordination = emptyCoordination()
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    artifacts,
    tasks,
    taskCounts: {
      total: tasks.length,
      running: tasks.filter(t => t.status === 'running' || t.status === 'verifying').length,
      completed: tasks.filter(t => t.status === 'completed').length,
      blocked: tasks.filter(t => t.status === 'blocked' || t.status === 'waiting_for_approval').length,
    },
    coordination,
    topology: buildTopologySnapshot(projectDir, coordination, tasks, scaleRoot),
  }
}

/** 创建一条新的 AgentOS 任务清单并持久化到 `.scale/tasks`。 */
export function createAgentOsTaskAction(options: {
  projectDir: string
  scaleDir?: string
  name: string
  objective?: string
  level?: AgentOsTaskLevel
  files?: string[]
}): AgentOsTaskMutationResult<AgentOsTaskManifest> {
  const name = options.name.trim()
  if (!name) throw new Error('Task name is required')
  const store = new AgentOsTaskStore({ projectDir: resolve(options.projectDir), scaleDir: options.scaleDir })
  return store.create({
    name,
    objective: options.objective?.trim() || name,
    level: options.level ?? 'M',
    files: options.files?.filter(Boolean),
  })
}

/** 执行 AgentOS 任务状态推进：启动 (`start`)、保存检查点 (`checkpoint`) 或收口完成 (`complete`)。 */
export function mutateAgentOsTaskAction(options: {
  projectDir: string
  scaleDir?: string
  taskId: string
  operation: 'start' | 'checkpoint' | 'complete'
  summary?: string
  outcome?: AgentOsCompletionOutcome
  agent?: string
  validation?: string[]
}): AgentOsTaskMutationResult<unknown> {
  const taskId = options.taskId.trim()
  if (!taskId) throw new Error('taskId is required')
  const store = new AgentOsTaskStore({ projectDir: resolve(options.projectDir), scaleDir: options.scaleDir })
  if (options.operation === 'start') {
    return store.start({ taskId, agent: options.agent?.trim() || 'studio-operator' })
  }
  if (options.operation === 'checkpoint') {
    return store.checkpoint({
      taskId,
      summary: options.summary?.trim() || 'Studio checkpoint recorded',
    })
  }
  const outcome = options.outcome ?? 'complete'
  const summary = options.summary?.trim() || 'Completed from SCALE Studio'
  const explicitValidation = (options.validation ?? []).map(v => v.trim()).filter(Boolean)
  const validation = (outcome === 'complete' || outcome === 'partial')
    ? (explicitValidation.length > 0 ? explicitValidation : [`studio-operator: ${summary}`])
    : explicitValidation
  return store.complete({
    taskId,
    outcome,
    summary,
    validation,
  })
}

export { INITIAL_STATES as WORKFLOW_INITIAL_STATES }
