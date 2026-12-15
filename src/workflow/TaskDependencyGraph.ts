// SCALE Engine — Task Dependency Graph (v0.36.0)
// Dependency declaration, topological sort, cycle detection for parallel task coordination

export type DependencyType = 'blocks' | 'soft-dep' | 'data-flow'

export interface TaskNode {
  taskId: string
  sessionId: string
  files: string[]
  status: 'planned' | 'active' | 'blocked' | 'done' | 'failed'
  startedAt?: string
  completedAt?: string
  metadata?: Record<string, unknown>
}

export interface DependencyEdge {
  from: string    // task ID that is the prerequisite
  to: string      // task ID that depends on `from`
  type: DependencyType
  reason: string
}

export interface TaskDependencyGraphOptions {
  maxTasks?: number
}

export interface TopologyResult {
  order: string[]           // task IDs in dependency order
  levels: string[][]        // parallel groups (level 0 = no deps, level 1 = depends on level 0, etc.)
  hasCycle: boolean
  cyclePath?: string[]      // if hasCycle, the cycle path
}

export interface BlockedTask {
  taskId: string
  waitingFor: string[]      // task IDs that must complete first
  reason: string[]
}

export interface DependencyGraphSummary {
  totalTasks: number
  totalEdges: number
  completedTasks: number
  activeTasks: number
  blockedTasks: number
  readyTasks: string[]      // tasks with all deps satisfied
  longestPath: number       // longest dependency chain
}

export class TaskDependencyGraph {
  private nodes = new Map<string, TaskNode>()
  private edges: DependencyEdge[] = []
  private outgoing = new Map<string, DependencyEdge[]>()
  private incoming = new Map<string, DependencyEdge[]>()
  private edgeSet = new Set<string>()
  private indexedEdgeCount = 0
  private maxTasks: number

  constructor(options: TaskDependencyGraphOptions = {}) {
    this.maxTasks = options.maxTasks ?? 100
  }

  addTask(task: TaskNode): void {
    if (this.nodes.size >= this.maxTasks && !this.nodes.has(task.taskId)) {
      throw new Error(`Task graph capacity (${this.maxTasks}) reached`)
    }
    this.nodes.set(task.taskId, task)
    if (!this.outgoing.has(task.taskId)) this.outgoing.set(task.taskId, [])
    if (!this.incoming.has(task.taskId)) this.incoming.set(task.taskId, [])
  }

  removeTask(taskId: string): void {
    this.nodes.delete(taskId)
    this.outgoing.delete(taskId)
    this.incoming.delete(taskId)
    this.edges = this.edges.filter(e => {
      if (e.from !== taskId && e.to !== taskId) return true
      this.edgeSet.delete(`${e.from}\0${e.to}`)
      return false
    })
    for (const [id, list] of this.outgoing) {
      this.outgoing.set(id, list.filter(e => e.to !== taskId))
    }
    for (const [id, list] of this.incoming) {
      this.incoming.set(id, list.filter(e => e.from !== taskId))
    }
    this.indexedEdgeCount = this.edges.length
  }

  addDependency(edge: DependencyEdge): { ok: boolean; error?: string } {
    if (!this.nodes.has(edge.from)) {
      return { ok: false, error: `Source task "${edge.from}" not found` }
    }
    if (!this.nodes.has(edge.to)) {
      return { ok: false, error: `Target task "${edge.to}" not found` }
    }
    if (edge.from === edge.to) {
      return { ok: false, error: 'Self-dependency is not allowed' }
    }

    // Check for duplicate in O(1)
    const edgeKey = `${edge.from}\0${edge.to}`
    if (this.edgeSet.has(edgeKey)) return { ok: true }

    // Check if adding this edge creates a cycle
    const cycle = this.detectCycleWithEdge(edge)
    if (cycle) {
      return { ok: false, error: `Dependency creates cycle: ${cycle.join(' → ')}` }
    }

    this.edges.push(edge)
    this.edgeSet.add(edgeKey)
    this.outgoing.get(edge.from)!.push(edge)
    this.incoming.get(edge.to)!.push(edge)
    this.indexedEdgeCount = this.edges.length
    return { ok: true }
  }

  getTask(taskId: string): TaskNode | undefined {
    return this.nodes.get(taskId)
  }

  updateTaskStatus(taskId: string, status: TaskNode['status']): void {
    const node = this.nodes.get(taskId)
    if (!node) return
    node.status = status
    if (status === 'done' || status === 'failed') {
      node.completedAt = new Date().toISOString()
    }
  }

  getDependencies(taskId: string): DependencyEdge[] {
    this.syncAdjacencyIfDesynced()
    return [...(this.incoming.get(taskId) ?? [])]
  }

  getDependents(taskId: string): DependencyEdge[] {
    this.syncAdjacencyIfDesynced()
    return [...(this.outgoing.get(taskId) ?? [])]
  }

  getBlockedTasks(): BlockedTask[] {
    const blocked: BlockedTask[] = []
    for (const [taskId, node] of this.nodes) {
      if (node.status === 'done' || node.status === 'failed') continue

      const deps = this.getDependencies(taskId)
      const waitingFor: string[] = []
      const reason: string[] = []

      for (const dep of deps) {
        const depNode = this.nodes.get(dep.from)
        if (depNode && depNode.status !== 'done') {
          waitingFor.push(dep.from)
          reason.push(`${dep.from} (${depNode.status}): ${dep.reason}`)
        }
      }

      if (waitingFor.length > 0) {
        blocked.push({ taskId, waitingFor, reason })
      }
    }
    return blocked
  }

  getReadyTasks(): string[] {
    const ready: string[] = []
    for (const [taskId, node] of this.nodes) {
      if (node.status !== 'planned') continue
      const deps = this.getDependencies(taskId)
      const allMet = deps.every(dep => {
        const depNode = this.nodes.get(dep.from)
        return depNode?.status === 'done'
      })
      if (allMet) ready.push(taskId)
    }
    return ready
  }

  topologicalSort(): TopologyResult {
    this.syncAdjacencyIfDesynced()
    const ids = [...this.nodes.keys()]
    const inDegree = new Map<string, number>()

    for (const id of ids) {
      inDegree.set(id, this.incoming.get(id)?.length ?? 0)
    }

    // Kahn's algorithm with O(1) index cursor and level tracking
    const queue: string[] = []
    for (const [id, deg] of inDegree) {
      if (deg === 0) queue.push(id)
    }

    const order: string[] = []
    const levels: string[][] = []
    let cursor = 0

    while (cursor < queue.length) {
      const levelEnd = queue.length
      const currentLevel: string[] = []

      while (cursor < levelEnd) {
        const current = queue[cursor++]
        currentLevel.push(current)
        order.push(current)

        for (const edge of this.outgoing.get(current) ?? []) {
          const newDeg = inDegree.get(edge.to)! - 1
          inDegree.set(edge.to, newDeg)
          if (newDeg === 0) queue.push(edge.to)
        }
      }

      levels.push(currentLevel)
    }

    if (order.length !== ids.length) {
      const cycle = this.findCycle()
      return { order, levels, hasCycle: true, cyclePath: cycle ?? undefined }
    }

    return { order, levels, hasCycle: false }
  }

  summarize(): DependencyGraphSummary {
    const nodes = [...this.nodes.values()]
    const totalTasks = nodes.length
    const completedTasks = nodes.filter(n => n.status === 'done').length
    const activeTasks = nodes.filter(n => n.status === 'active').length
    const blockedTasks = this.getBlockedTasks().length
    const readyTasks = this.getReadyTasks()
    const longestPath = this.computeLongestPath()

    return {
      totalTasks,
      totalEdges: this.edges.length,
      completedTasks,
      activeTasks,
      blockedTasks,
      readyTasks,
      longestPath,
    }
  }

  listTasks(): TaskNode[] {
    return [...this.nodes.values()]
  }

  listEdges(): DependencyEdge[] {
    return [...this.edges]
  }

  toJSON(): { nodes: TaskNode[]; edges: DependencyEdge[] } {
    return { nodes: this.listTasks(), edges: this.listEdges() }
  }

  static fromJSON(data: { nodes: TaskNode[]; edges: DependencyEdge[] }): TaskDependencyGraph {
    const graph = new TaskDependencyGraph({ maxTasks: data.nodes.length + 50 })
    for (const node of data.nodes) graph.addTask(node)
    for (const edge of data.edges) graph.addDependency(edge)
    return graph
  }

  // --- Private ---

  private syncAdjacencyIfDesynced(): void {
    if (this.indexedEdgeCount === this.edges.length) return
    this.outgoing.clear()
    this.incoming.clear()
    this.edgeSet.clear()
    for (const id of this.nodes.keys()) {
      this.outgoing.set(id, [])
      this.incoming.set(id, [])
    }
    for (const edge of this.edges) {
      this.edgeSet.add(`${edge.from}\0${edge.to}`)
      if (!this.outgoing.has(edge.from)) this.outgoing.set(edge.from, [])
      if (!this.incoming.has(edge.to)) this.incoming.set(edge.to, [])
      this.outgoing.get(edge.from)!.push(edge)
      this.incoming.get(edge.to)!.push(edge)
    }
    this.indexedEdgeCount = this.edges.length
  }

  private detectCycleWithEdge(newEdge: DependencyEdge): string[] | null {
    this.syncAdjacencyIfDesynced()
    // Check if adding newEdge (from -> to) creates a path to -> ... -> from using 3-color DFS
    const outList = this.outgoing.get(newEdge.from)!
    outList.push(newEdge)
    const color = new Map<string, 0 | 1 | 2>() // 0/undefined=unvisited, 1=visiting, 2=visited
    const parent = new Map<string, string>()

    const result = this.dfsCycleColor(newEdge.from, color, parent)
    outList.pop()
    return result
  }

  private findCycle(): string[] | null {
    const color = new Map<string, 0 | 1 | 2>()
    const parent = new Map<string, string>()

    for (const start of this.nodes.keys()) {
      if ((color.get(start) ?? 0) !== 0) continue
      const result = this.dfsCycleColor(start, color, parent)
      if (result) return result
    }
    return null
  }

  private dfsCycleColor(
    current: string,
    color: Map<string, 0 | 1 | 2>,
    parent: Map<string, string>,
  ): string[] | null {
    color.set(current, 1)

    for (const edge of this.outgoing.get(current) ?? []) {
      const neighbor = edge.to
      const state = color.get(neighbor) ?? 0
      if (state === 0) {
        parent.set(neighbor, current)
        const result = this.dfsCycleColor(neighbor, color, parent)
        if (result) return result
      } else if (state === 1) {
        const cycle = [neighbor, current]
        let node = current
        while (node !== neighbor) {
          node = parent.get(node)!
          cycle.push(node)
        }
        return cycle.reverse()
      }
    }

    color.set(current, 2)
    return null
  }

  private computeLongestPath(): number {
    const topo = this.topologicalSort()
    if (topo.hasCycle) return -1

    const dist = new Map<string, number>()
    for (const id of this.nodes.keys()) dist.set(id, 0)

    for (const node of topo.order) {
      const base = dist.get(node)!
      for (const edge of this.outgoing.get(node) ?? []) {
        const next = dist.get(edge.to)!
        if (base + 1 > next) dist.set(edge.to, base + 1)
      }
    }

    let max = 0
    for (const d of dist.values()) max = Math.max(max, d)
    return max
  }
}
