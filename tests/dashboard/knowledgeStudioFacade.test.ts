import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { executeScaleAppAction } from '../../src/api/mcpAppDashboard.js'
import {
  addMemoryNodeAction,
  collectKnowledgeStudioSnapshot,
  createStudioMediaJobAction,
  optimizeStudioPromptAction,
  readProjectDocumentAction,
  reviewMemoryNodeAction,
  saveProjectDocumentAction,
} from '../../src/dashboard/KnowledgeStudioFacade.js'
import { registerStandardsApi } from '../../src/dashboard/StandardsControlPlane.js'
import { createJob } from '../../src/media/index.js'

let tmpProj: string

describe('KnowledgeStudioFacade', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpProj = mkdtempSync(join(tmpdir(), `scale-know-proj-${suffix}-`))
    mkdirSync(join(tmpProj, '.scale'), { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpProj)) {
      try {
        rmSync(tmpProj, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 })
      } catch {
        // Ignore transient Windows SQLite/directory lock on temp cleanup
      }
    }
  })

  it('reads/saves safe project docs, blocks path traversal, manages memory nodes, and optimizes prompts', () => {
    writeFileSync(join(tmpProj, 'README.md'), '# Demo Project\n', 'utf-8')

    const saveRes = saveProjectDocumentAction({
      projectDir: tmpProj,
      relPath: 'docs/notes.md',
      content: '# Architecture\n\nUnified Studio',
    })
    expect(saveRes.ok).toBe(true)
    expect(readProjectDocumentAction({ projectDir: tmpProj, relPath: 'docs/notes.md' }).content).toContain('Unified Studio')

    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: '../secret.md' })).toThrow()
    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: '.env' })).toThrow()
    const codeSave = saveProjectDocumentAction({ projectDir: tmpProj, relPath: 'docs/sample.ts', content: 'export const ok = true\n' })
    expect(codeSave.ok).toBe(true)
    expect(readProjectDocumentAction({ projectDir: tmpProj, relPath: 'docs/sample.ts' }).editable).toBe(true)
    expect(() => saveProjectDocumentAction({ projectDir: tmpProj, relPath: 'docs/bad.exe', content: 'x' })).toThrow()

    const node = addMemoryNodeAction({
      projectDir: tmpProj,
      title: '禁止手写重复表格组件',
      summary: '所有表格统一复用公共封装',
    })
    expect(node.id).toBeTruthy()
    reviewMemoryNodeAction({ projectDir: tmpProj, nodeId: node.id, action: 'approve', reason: 'Verified' })

    const opt = optimizeStudioPromptAction({ rawPrompt: '重构设置页并保证单测通过', language: 'zh' })
    expect(opt.quality.score).toBeGreaterThan(0)
    expect(opt.optimizedPrompt).toContain('重构设置页')

    const snap = collectKnowledgeStudioSnapshot({ projectDir: tmpProj })
    expect(snap.documents.some(d => d.path === 'docs/notes.md')).toBe(true)
    expect(snap.memory.available).toBe(true)
    expect(snap.memory.totalNodes).toBe(1)
    expect(snap.prompts.templates.length).toBeGreaterThan(0)
  })

  it('handles missing workspace/brain, nested doc walk, security checks, memory review variants, and media jobs', () => {
    const nullSnap = collectKnowledgeStudioSnapshot({ projectDir: null })
    expect(nullSnap.memory.available).toBe(false)
    expect(nullSnap.documents).toEqual([])

    const noBrainSnap = collectKnowledgeStudioSnapshot({ projectDir: tmpProj })
    expect(noBrainSnap.memory.available).toBe(false)
    expect(noBrainSnap.memory.totalNodes).toBe(0)

    mkdirSync(join(tmpProj, 'docs', 'sub'), { recursive: true })
    mkdirSync(join(tmpProj, 'docs', 'node_modules', 'pkg'), { recursive: true })
    mkdirSync(join(tmpProj, '.scale', 'reports', 'workflow'), { recursive: true })
    writeFileSync(join(tmpProj, 'docs', 'sub', 'guide.md'), '# Guide\n', 'utf-8')
    writeFileSync(join(tmpProj, 'docs', 'node_modules', 'pkg', 'ignored.md'), '# Ignore\n', 'utf-8')
    writeFileSync(join(tmpProj, '.scale', 'reports', 'workflow', 'r1.md'), '# Report\n', 'utf-8')

    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: '' })).toThrow('非法的文档相对路径')
    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: '/abs/path.md' })).toThrow('非法的文档相对路径')
    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: 'secrets/api.md' })).toThrow('敏感配置文件')
    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: 'sub/.env.local' })).toThrow('敏感配置文件')
    expect(() => readProjectDocumentAction({ projectDir: tmpProj, relPath: 'docs/missing.md' })).toThrow('文档不存在')

    expect(() => addMemoryNodeAction({ projectDir: tmpProj, title: '  ', summary: 'x' })).toThrow('title and summary are required')
    expect(() => reviewMemoryNodeAction({ projectDir: tmpProj, nodeId: ' ', action: 'reject' })).toThrow('nodeId is required')

    const createdNode = addMemoryNodeAction({
      projectDir: tmpProj,
      title: 'Test memory lifecycle',
      summary: 'Cover reject stale and restore transitions',
    })
    reviewMemoryNodeAction({ projectDir: tmpProj, nodeId: createdNode.id, action: 'stale', reason: 'Outdated' })
    reviewMemoryNodeAction({ projectDir: tmpProj, nodeId: createdNode.id, action: 'restore', reason: 'Still valid' })
    reviewMemoryNodeAction({ projectDir: tmpProj, nodeId: createdNode.id, action: 'reject', reason: 'Superseded' })

    createJob({
      root: tmpProj,
      type: 'generate_image',
      imageRequest: { prompt: 'studio facade coverage', size: '1024x1024', providerId: 'mock' },
      idempotencyKey: 'know-facade-media-1',
    })

    const fullSnap = collectKnowledgeStudioSnapshot({ projectDir: tmpProj })
    expect(fullSnap.documents.some(d => d.path === 'docs/sub/guide.md')).toBe(true)
    expect(fullSnap.documents.some(d => d.path === '.scale/reports/workflow/r1.md')).toBe(true)
    expect(fullSnap.documents.some(d => d.path.includes('node_modules'))).toBe(false)
    expect(fullSnap.docTree.map(g => g.id)).toEqual(['root', 'docs', 'assets', 'reports', 'content'])
    expect(fullSnap.media.jobsCount).toBeGreaterThanOrEqual(1)
    expect(fullSnap.media.jobs[0].type).toBe('generate_image')
  })

  it('builds partitioned docTree including .scale/content/*.md and prevents cross-project doc leakage', () => {
    const projOther = mkdtempSync(join(tmpdir(), 'scale-know-other-'))
    try {
      mkdirSync(join(projOther, '.scale', 'content', 'wechat'), { recursive: true })
      writeFileSync(join(projOther, 'README.md'), '# Other Project\n', 'utf-8')
      writeFileSync(join(projOther, '.scale', 'content', 'wechat', 'leak-check.md'), '# Other Draft\n', 'utf-8')

      const contentSave = saveProjectDocumentAction({
        projectDir: tmpProj,
        relPath: '.scale/content/wechat/launch.md',
        content: '# Launch Article\n',
      })
      expect(contentSave.ok).toBe(true)
      expect(readProjectDocumentAction({
        projectDir: tmpProj,
        relPath: '.scale/content/wechat/launch.md',
      }).content).toContain('Launch Article')

      expect(() => saveProjectDocumentAction({
        projectDir: tmpProj,
        relPath: '.scale/content/../.env',
        content: 'blocked',
      })).toThrow()
      expect(() => saveProjectDocumentAction({
        projectDir: tmpProj,
        relPath: '.scale/content/secrets/token.md',
        content: 'blocked',
      })).toThrow()

      const snapA = collectKnowledgeStudioSnapshot({ projectDir: tmpProj })
      const contentGroupA = snapA.docTree.find(g => g.id === 'content')
      expect(contentGroupA?.count).toBe(1)
      expect(contentGroupA?.items[0].path).toBe('.scale/content/wechat/launch.md')
      expect(contentGroupA?.nodes[0]).toMatchObject({ kind: 'dir', name: 'wechat' })
      expect(snapA.documents.some(d => d.path.includes('leak-check.md'))).toBe(false)

      const snapOther = collectKnowledgeStudioSnapshot({ projectDir: projOther })
      expect(snapOther.documents.some(d => d.path.includes('launch.md'))).toBe(false)
      expect(snapOther.docTree.find(g => g.id === 'content')?.count).toBe(1)
    } finally {
      if (existsSync(projOther)) rmSync(projOther, { recursive: true, force: true })
    }
  })

  it('wires M2 memoryHub and promptLibrary actions across MCP app actions and REST endpoints', async () => {
    const tmpHome = mkdtempSync(join(tmpdir(), 'scale-know-m2-home-'))
    try {
      mkdirSync(join(tmpProj, '.mnemon', 'runtime'), { recursive: true })
      writeFileSync(
        join(tmpProj, '.mnemon', 'runtime', 'memories.json'),
        JSON.stringify([{ id: 'm1', title: 'Memloom M2 Verification', summary: 'Cross provider recall works' }]),
        'utf-8',
      )

      const bindRes = await executeScaleAppAction(
        { action: 'bind_memory_space', projectDir: tmpProj, memorySpace: 'm2-space' },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect(bindRes.ok).toBe(true)
      expect((bindRes.memoryHub as { memorySpace: string }).memorySpace).toBe('m2-space')

      const toggleRes = await executeScaleAppAction(
        { action: 'toggle_memory_provider', projectDir: tmpProj, providerId: 'gbrain', enabled: false },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect(toggleRes.ok).toBe(true)

      const reorderRes = await executeScaleAppAction(
        { action: 'reorder_memory_providers', projectDir: tmpProj, providerId: 'scale-brain', direction: 'up' },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect((reorderRes.memoryHub as { providers: Array<{ id: string }> }).providers[0].id).toBe('scale-brain')

      const recallRes = await executeScaleAppAction(
        { action: 'test_memory_recall', projectDir: tmpProj, query: 'Memloom M2' },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect(recallRes.ok).toBe(true)
      expect((recallRes.recallReport as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(1)

      const launchRes = await executeScaleAppAction(
        { action: 'launch_memloom_studio', projectDir: tmpProj },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect(launchRes.ok).toBe(true)

      const forkRes = await executeScaleAppAction(
        { action: 'fork_builtin_prompt', projectDir: tmpProj, builtinId: 'content-wechat-topic', scope: 'project' },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      const forkedId = (forkRes.prompt as { id: string }).id
      expect(forkedId).toBeTruthy()

      const favRes = await executeScaleAppAction(
        { action: 'toggle_prompt_favorite', projectDir: tmpProj, promptId: forkedId },
        { homeDir: tmpHome, projectDir: tmpProj },
      )
      expect(favRes.favorite).toBe(true)

      const app = new Hono()
      registerStandardsApi(app, { projectDir: tmpProj, homeDir: tmpHome })

      const hubHttp = await app.request('/api/studio/memory/hub')
      expect(hubHttp.status).toBe(200)
      const promptsHttp = await app.request('/api/studio/prompts')
      expect(promptsHttp.status).toBe(200)
      const promptsJson = (await promptsHttp.json()) as { counts: { projectCustom: number; content: number } }
      expect(promptsJson.counts.projectCustom).toBeGreaterThanOrEqual(1)
      expect(promptsJson.counts.content).toBeGreaterThanOrEqual(5)

      const delHttp = await app.request(`/api/studio/prompts/custom/${forkedId}?scope=project`, { method: 'DELETE' })
      expect(delHttp.status).toBe(200)
    } finally {
      if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    }
  })

  it('creates generate_image and render media jobs via createStudioMediaJobAction and rejects blank inputs', () => {
    expect(() => createStudioMediaJobAction({
      projectDir: '   ',
      prompt: 'valid',
    })).toThrow('projectDir is required')

    expect(() => createStudioMediaJobAction({
      projectDir: tmpProj,
      prompt: '  ',
    })).toThrow('prompt is required')

    const imgRes = createStudioMediaJobAction({
      projectDir: tmpProj,
      mediaType: 'generate_image',
      prompt: 'Unified Studio dark UI banner',
      size: '1280x720',
      providerId: 'mock',
    })
    expect(imgRes.job.type).toBe('generate_image')

    const renderRes = createStudioMediaJobAction({
      projectDir: tmpProj,
      mediaType: 'render',
      prompt: 'SCALE Studio 3 分钟快速上手演示分镜',
    })
    expect(renderRes.job.type).toBe('render')

    const snap = collectKnowledgeStudioSnapshot({ projectDir: tmpProj })
    expect(snap.media.jobsCount).toBe(2)
    expect(snap.media.jobs.some(j => j.id === renderRes.job.id)).toBe(true)
  })
})
