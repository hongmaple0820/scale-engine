import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectWorkflowSnapshot,
  createAgentOsTaskAction,
  createRegisteredWorkflowFsm,
  mutateAgentOsTaskAction,
} from '../../src/dashboard/WorkflowFacade.js'
import { InMemoryArtifactStore } from '../../src/artifact/store.js'
import { EventBus } from '../../src/core/eventBus.js'
import type { Artifact } from '../../src/artifact/types.js'
import { SessionCoordinator } from '../../src/workflow/SessionCoordinator.js'

let tmpProj: string

describe('WorkflowFacade', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpProj = mkdtempSync(join(tmpdir(), `scale-wf-proj-${suffix}-`))
    mkdirSync(join(tmpProj, '.scale'), { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpProj)) rmSync(tmpProj, { recursive: true, force: true })
  })

  it('creates and mutates AgentOS tasks and builds coordination topology fallback + artifact transitions', async () => {
    const bus = new EventBus({ eventsDir: join(tmpProj, '.scale', 'events') })
    const store = new InMemoryArtifactStore(bus)
    const fsm = createRegisteredWorkflowFsm()
    const need = await store.create({
      type: 'Need',
      title: '支持任务编排面板',
      payload: { objective: '闭环展示' },
      initialStatus: 'DRAFT',
      createdBy: { kind: 'human', userId: 'tester' },
    })

    const created = createAgentOsTaskAction({
      projectDir: tmpProj,
      name: 'Implement WorkView',
      level: 'L',
      files: ['src/dashboard/WorkflowFacade.ts'],
    })
    expect(created.task.taskId).toBeTruthy()

    const started = mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: created.task.taskId,
      operation: 'start',
      agent: 'codex',
    })
    expect(started.task.status).toBe('running')

    const checkpointed = mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: created.task.taskId,
      operation: 'checkpoint',
      summary: 'Facade implemented',
    })
    expect(checkpointed.task.latestCheckpointId).toBeTruthy()

    const coordinator = new SessionCoordinator({ projectDir: tmpProj })
    coordinator.registerSession({
      sessionId: 'sess-1',
      taskId: 'TASK-A',
      files: ['src/shared.ts'],
      dependencies: [],
    })
    coordinator.registerSession({
      sessionId: 'sess-2',
      taskId: 'TASK-B',
      files: ['src/shared.ts'],
      dependencies: ['TASK-A'],
    })

    const artifacts = await store.query({ limit: 50 })
    const snap = collectWorkflowSnapshot({
      projectDir: tmpProj,
      artifacts,
      fsm,
    })

    expect(snap.artifacts[0].id).toBe(need.id)
    expect(snap.artifacts[0].availableTransitions.length).toBeGreaterThan(0)
    expect(snap.taskCounts.total).toBe(1)
    expect(snap.taskCounts.running).toBe(1)
    expect(snap.coordination.fileOverlaps.length).toBe(1)
    expect(snap.topology.nodes.length).toBeGreaterThan(0)
  })

  it('handles null projectDir, empty scale workspace, and unknown artifact types', () => {
    const nullSnap = collectWorkflowSnapshot({ projectDir: null })
    expect(nullSnap.artifacts).toEqual([])
    expect(nullSnap.tasks).toEqual([])
    expect(nullSnap.taskCounts).toEqual({ total: 0, running: 0, completed: 0, blocked: 0 })
    expect(nullSnap.coordination.activeSessions).toBe(0)
    expect(nullSnap.topology.source).toBe('empty')

    const noScaleDir = mkdtempSync(join(tmpdir(), 'scale-wf-empty-'))
    try {
      const fsm = createRegisteredWorkflowFsm(join(tmpProj, '.scale'))
      const unknownArtifact = {
        id: 'UNK-1',
        type: 'UnknownType' as Artifact['type'],
        title: 'Unknown',
        status: 'DRAFT',
        version: 1,
        updatedAt: Date.now(),
        payload: {},
        createdAt: Date.now(),
        createdBy: { kind: 'human', userId: 'tester' },
        history: [],
      } as unknown as Artifact
      const snap = collectWorkflowSnapshot({
        projectDir: noScaleDir,
        artifacts: [unknownArtifact],
        fsm,
      })
      expect(snap.artifacts[0].availableTransitions).toEqual([])
      expect(snap.topology.source).toBe('empty')
    } finally {
      rmSync(noScaleDir, { recursive: true, force: true })
    }
  })

  it('validates AgentOS task mutations, completes/blocks tasks, deduplicates topology nodes, and renders codegraph topology', () => {
    expect(() => createAgentOsTaskAction({
      projectDir: tmpProj,
      name: '   ',
    })).toThrow('Task name is required')

    expect(() => mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: '  ',
      operation: 'start',
    })).toThrow('taskId is required')

    const completedCreated = createAgentOsTaskAction({
      projectDir: tmpProj,
      name: 'Shared Task',
      files: ['src/a.ts'],
    })
    mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: completedCreated.task.taskId,
      operation: 'start',
    })
    mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: completedCreated.task.taskId,
      operation: 'complete',
      outcome: 'complete',
      summary: 'Finished cleanly',
    })

    const blockedCreated = createAgentOsTaskAction({
      projectDir: tmpProj,
      name: 'Blocked Task',
    })
    mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: blockedCreated.task.taskId,
      operation: 'start',
    })
    mutateAgentOsTaskAction({
      projectDir: tmpProj,
      taskId: blockedCreated.task.taskId,
      operation: 'complete',
      outcome: 'blocked',
      summary: 'Waiting for schema decision',
    })

    const coordinator = new SessionCoordinator({ projectDir: tmpProj })
    // Share taskId with AgentOsTaskStore to exercise duplicate ID guard, plus mark session blocked
    coordinator.registerSession({
      sessionId: 'sess-dup',
      taskId: completedCreated.task.taskId,
      files: ['src/a.ts'],
      dependencies: [],
    })
    coordinator.registerSession({
      sessionId: 'sess-active',
      taskId: 'TASK-COORD-ACTIVE',
      files: ['src/b.ts'],
      dependencies: [completedCreated.task.taskId],
    })

    const coordSnap = collectWorkflowSnapshot({ projectDir: tmpProj })
    expect(coordSnap.taskCounts.total).toBe(2)
    expect(coordSnap.taskCounts.completed).toBe(1)
    expect(coordSnap.taskCounts.blocked).toBe(1)
    expect(coordSnap.topology.source).toBe('coordination')
    expect(coordSnap.topology.nodes.find(n => n.id === 'TASK-COORD-ACTIVE')?.layer).toBe('service')
    expect(coordSnap.topology.nodes.find(n => n.id === completedCreated.task.taskId)?.layer).toBe('service')
    expect(coordSnap.topology.nodes.find(n => n.id === blockedCreated.task.taskId)?.layer).toBe('test')

    // Now add minimal TypeScript files so CodeGraph fallback topology runs
    mkdirSync(join(tmpProj, 'src', 'api'), { recursive: true })
    mkdirSync(join(tmpProj, 'src', 'service'), { recursive: true })
    writeFileSync(join(tmpProj, 'src', 'service', 'worker.ts'), 'export function runWork(): number { return 1 }\n', 'utf-8')
    writeFileSync(
      join(tmpProj, 'src', 'api', 'route.ts'),
      "import { runWork } from '../service/worker.js'\nexport function handleRoute(): number { return runWork() }\n",
      'utf-8',
    )
    const graphSnap = collectWorkflowSnapshot({ projectDir: tmpProj })
    expect(graphSnap.topology.source).toBe('codegraph')
    expect(graphSnap.topology.nodes.length).toBeGreaterThan(0)
    expect(graphSnap.topology.totalNodes).toBeGreaterThan(0)
  })
})
