import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { collectScaleAppState, executeScaleAppAction } from '../../src/api/mcpAppDashboard.js'
import { saveProjectDocumentAction } from '../../src/dashboard/KnowledgeStudioFacade.js'
import { registerStandardsApi } from '../../src/dashboard/StandardsControlPlane.js'
import { createAgentOsTaskAction } from '../../src/dashboard/WorkflowFacade.js'
import { saveFeishuRouteAction } from '../../src/dashboard/IntegrationsFacade.js'
import {
  getActiveRegisteredWorkspace,
  listRegisteredWorkspaces,
  registerWorkspace,
  removeRegisteredWorkspace,
  resolveWorkspacePartition,
  setActiveRegisteredWorkspace,
  updateWorkspaceMetadata,
} from '../../src/dashboard/WorkspaceRegistry.js'
import { recordStandardObservation } from '../../src/standards/StandardsEvolution.js'

let tmpHome: string
let projA: string
let projB: string

describe('WorkspaceRegistry & Multi-Project Partition Isolation', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-ws-home-${suffix}-`))
    projA = mkdtempSync(join(tmpdir(), `scale-ws-projA-${suffix}-`))
    projB = mkdtempSync(join(tmpdir(), `scale-ws-projB-${suffix}-`))
    mkdirSync(join(projA, '.scale'), { recursive: true })
    mkdirSync(join(projB, '.scale'), { recursive: true })
  })

  afterEach(() => {
    for (const dir of [tmpHome, projA, projB]) {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persists workspaces, enforces plugin path exclusion, updates metadata, resolves partitions, and removes cleanly', () => {
    const pluginDir = join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine')
    mkdirSync(pluginDir, { recursive: true })
    expect(() => registerWorkspace({ projectDir: pluginDir, homeDir: tmpHome })).toThrow('插件安装目录')
    expect(() => registerWorkspace({ projectDir: tmpHome, homeDir: tmpHome })).toThrow(/用户家目录或系统根目录/)
    expect(() => registerWorkspace({ projectDir: join(tmpHome, 'missing-proj'), homeDir: tmpHome })).toThrow('不存在')

    const wsA = registerWorkspace({
      projectDir: projA,
      name: 'Alpha App',
      alias: 'alpha',
      memorySpace: 'space-alpha',
      defaultAgent: 'codex',
      defaultChannelId: 'feishu-alpha',
      homeDir: tmpHome,
    })
    const wsB = registerWorkspace({
      projectDir: projB,
      name: 'Beta Service',
      pinned: true,
      homeDir: tmpHome,
    })

    const listed = listRegisteredWorkspaces({ homeDir: tmpHome })
    expect(listed.map(w => w.id)).toEqual([wsB.id, wsA.id])
    expect(getActiveRegisteredWorkspace({ homeDir: tmpHome })?.id).toBe(wsA.id)

    const updatedA = updateWorkspaceMetadata(wsA.id, {
      alias: 'alpha-v2',
      pinned: true,
      defaultAgent: 'claude-code',
      defaultChannelId: '',
    }, { homeDir: tmpHome })
    expect(updatedA.alias).toBe('alpha-v2')
    expect(updatedA.pinned).toBe(true)
    expect(updatedA.defaultAgent).toBe('claude-code')
    expect(updatedA.defaultChannelId).toBeUndefined()

    const partA = resolveWorkspacePartition(wsA.id, { homeDir: tmpHome })
    const partB = resolveWorkspacePartition(wsB.id, { homeDir: tmpHome })
    expect(partA.memorySpace).toBe('space-alpha')
    expect(partA.projectDir).toBe(resolve(projA))
    expect(partB.projectDir).toBe(resolve(projB))
    expect(partA.memoryDbPath).not.toBe(partB.memoryDbPath)
    expect(partA.contentDir).not.toBe(partB.contentDir)
    expect(partA.reportsDir).not.toBe(partB.reportsDir)

    const switched = setActiveRegisteredWorkspace(wsB.id, { homeDir: tmpHome })
    expect(switched?.id).toBe(wsB.id)
    expect(getActiveRegisteredWorkspace({ homeDir: tmpHome })?.id).toBe(wsB.id)

    const rawFile = JSON.parse(readFileSync(join(tmpHome, '.scale', 'workspaces.json'), 'utf-8')) as {
      activeWorkspaceId: string
      workspaces: unknown[]
    }
    expect(rawFile.activeWorkspaceId).toBe(wsB.id)
    expect(rawFile.workspaces).toHaveLength(2)

    const removedB = removeRegisteredWorkspace(wsB.id, { homeDir: tmpHome })
    expect(removedB.removed).toBe(true)
    expect(removedB.workspaces).toHaveLength(1)
    expect(removedB.activeWorkspace?.id).toBe(wsA.id)

    const removedA = removeRegisteredWorkspace(wsA.id, { homeDir: tmpHome })
    expect(removedA.removed).toBe(true)
    expect(removedA.workspaces).toEqual([])
    expect(removedA.activeWorkspace).toBeNull()
  })

  it('isolates commandCenter, workflow, integrations, and knowledge snapshots on switch_workspace and REST routes', async () => {
    writeFileSync(join(projA, 'README.md'), '# Alpha Readme\n', 'utf-8')
    saveProjectDocumentAction({ projectDir: projA, relPath: '.scale/content/wechat/a.md', content: '# Alpha Post' })
    saveProjectDocumentAction({ projectDir: projB, relPath: 'docs/beta.md', content: '# Beta Doc' })
    createAgentOsTaskAction({ projectDir: projA, name: 'Task Alpha Only', level: 'M' })
    createAgentOsTaskAction({ projectDir: projB, name: 'Task Beta Only', level: 'S' })
    saveFeishuRouteAction({
      projectDir: projA,
      route: { enabled: true, targetType: 'chat', targetId: 'oc_alpha_chat', targetLabel: 'Alpha群' },
    })
    saveFeishuRouteAction({
      projectDir: projB,
      route: { enabled: true, targetType: 'chat', targetId: 'oc_beta_chat', targetLabel: 'Beta群' },
    })
    recordStandardObservation({
      ruleId: 'ui-unsolicited-hint',
      category: 'ui-ux',
      projectDir: projA,
      summary: 'Alpha only hit',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'security-hardcoded-secret',
      category: 'security',
      projectDir: projB,
      summary: 'Beta only hit',
    }, { homeDir: tmpHome })

    const regA = await executeScaleAppAction(
      { action: 'register_workspace', projectDir: projA, name: 'Alpha', activate: true },
      { homeDir: tmpHome, projectDir: projA },
    )
    expect(regA.ok).toBe(true)

    const regB = await executeScaleAppAction(
      { action: 'register_workspace', projectDir: projB, name: 'Beta' },
      { homeDir: tmpHome, projectDir: projA },
    )
    const wsB = regB.workspace as { id: string }

    const switched = await executeScaleAppAction(
      { action: 'switch_workspace', workspaceId: wsB.id, projectDir: projA },
      { homeDir: tmpHome, projectDir: projA, artifactCount: 99, eventCount: 88 },
    )
    expect(switched.ok).toBe(true)
    const stateB = switched.state as ReturnType<typeof collectScaleAppState>
    expect(stateB.workspace.activeWorkspace?.id).toBe(wsB.id)
    expect(stateB.workspace.workspaces).toHaveLength(2)
    expect(stateB.knowledge.documents.some(d => d.path === 'docs/beta.md')).toBe(true)
    expect(stateB.knowledge.documents.some(d => d.path.includes('wechat/a.md') || d.path === 'README.md')).toBe(false)
    expect(stateB.workflow.tasks.map(t => t.name)).toEqual(['Task Beta Only'])
    expect(stateB.integrations.feishuRoutes.some(r => r.targetId === 'oc_beta_chat')).toBe(true)
    expect(stateB.integrations.feishuRoutes.some(r => r.targetId === 'oc_alpha_chat')).toBe(false)
    expect(stateB.commandCenter.observations.every(o => o.summary === 'Beta only hit')).toBe(true)
    expect(stateB.artifactCount).toBe(0)

    const app = new Hono()
    registerStandardsApi(app, { projectDir: projA, homeDir: tmpHome })

    const listRes = await app.request('/api/studio/workspaces')
    expect(listRes.status).toBe(200)
    const listJson = (await listRes.json()) as { workspaces: Array<{ id: string }>; activeWorkspace: { id: string } }
    expect(listJson.workspaces).toHaveLength(2)
    expect(listJson.activeWorkspace.id).toBe(wsB.id)

    const patchRes = await app.request(`/api/studio/workspaces/${wsB.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alias: 'beta-alias', pinned: true }),
    })
    expect(patchRes.status).toBe(200)
    const patchJson = (await patchRes.json()) as { workspace: { alias?: string; pinned?: boolean } }
    expect(patchJson.workspace.alias).toBe('beta-alias')
    expect(patchJson.workspace.pinned).toBe(true)

    const switchRes = await app.request('/api/studio/workspaces/switch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectDir: projA }),
    })
    expect(switchRes.status).toBe(200)
    const switchJson = (await switchRes.json()) as { state: ReturnType<typeof collectScaleAppState> }
    expect(switchJson.state.knowledge.documents.some(d => d.path === '.scale/content/wechat/a.md')).toBe(true)
    expect(switchJson.state.knowledge.documents.some(d => d.path === 'docs/beta.md')).toBe(false)

    const delRes = await app.request(`/api/studio/workspaces/${wsB.id}`, { method: 'DELETE' })
    expect(delRes.status).toBe(200)
    const delJson = (await delRes.json()) as { removed: boolean; workspaces: unknown[] }
    expect(delJson.removed).toBe(true)
    expect(delJson.workspaces).toHaveLength(1)
  })
})
