import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { auditCanvasHealth, autoLayoutCanvasDag } from '../../dashboard/mcp-app/src/utils/canvasWorkflowRunner.js'
import { buildPageWindow, paginateItems } from '../../dashboard/mcp-app/src/utils/pagination.js'
import { SkillMarketClient } from '../../src/skills/SkillMarketClient.js'
import { listRecentSkillInstallJobs } from '../../src/skills/SkillInstallTracker.js'
import type { CanvasDocument } from '../../src/shared/canvasTypes.js'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('Pagination utilities', () => {
  it('clamps out-of-bounds pages and builds compact ellipsis windows', () => {
    const items = Array.from({ length: 53 }, (_, i) => i + 1)
    const p1 = paginateItems(items, 1, 24)
    expect(p1.startIndex).toBe(1)
    expect(p1.endIndex).toBe(24)
    expect(p1.totalPages).toBe(3)

    const clamped = paginateItems(items, 99, 24)
    expect(clamped.page).toBe(3)
    expect(clamped.items).toEqual([49, 50, 51, 52, 53])

    expect(buildPageWindow(1, 3)).toEqual([1, 2, 3])
    expect(buildPageWindow(5, 10)).toContain('ellipsis')
    expect(buildPageWindow(5, 10)[0]).toBe(1)
    expect(buildPageWindow(5, 10).at(-1)).toBe(10)
  })
})

describe('Canvas DAG Health Audit & Auto-Layout', () => {
  const baseDoc = (): CanvasDocument => ({
    id: 'test',
    schemaVersion: 1,
    title: 'Test',
    updatedAt: '',
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [
      { id: 'a', kind: 'text', title: 'Prompt', x: 500, y: 400, width: 240, height: 150, prompt: 'hello' },
      { id: 'b', kind: 'generate-image', title: 'Image', x: 100, y: 100, width: 240, height: 150 },
      { id: 'iso', kind: 'generate-video', title: 'Orphan', x: 900, y: 50, width: 240, height: 150 },
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'bad', from: 'b', to: 'missing' },
    ],
  })

  it('detects dangling edges, empty prompts, isolated nodes, and cycles', () => {
    const issues = auditCanvasHealth(baseDoc())
    expect(issues.some(i => i.kind === 'dangling-edge')).toBe(true)
    expect(issues.some(i => i.kind === 'empty-prompt' && i.nodeId === 'iso')).toBe(true)
    expect(issues.some(i => i.kind === 'isolated' && i.nodeId === 'iso')).toBe(true)

    const cyclic = baseDoc()
    cyclic.edges.push({ id: 'cyc', from: 'b', to: 'a' })
    expect(auditCanvasHealth(cyclic).some(i => i.kind === 'cycle')).toBe(true)
    expect(autoLayoutCanvasDag(cyclic).ok).toBe(false)
  })

  it('lays out connected DAG left-to-right and parks isolated nodes below', () => {
    const doc = baseDoc()
    doc.edges = [{ id: 'e1', from: 'a', to: 'b' }]
    const layout = autoLayoutCanvasDag(doc)
    expect(layout.ok).toBe(true)
    if (!layout.ok) return
    const nodeA = layout.nodes.find(n => n.id === 'a')!
    const nodeB = layout.nodes.find(n => n.id === 'b')!
    const nodeIso = layout.nodes.find(n => n.id === 'iso')!
    expect(nodeB.x).toBeGreaterThan(nodeA.x)
    expect(nodeIso.y).toBeGreaterThan(nodeA.y)
  })
})

describe('SkillMarketClient 4-stage install receipt & skipped-target error', () => {
  it('returns measured 4-stage receipt on install and explicit error when skipped without overwrite', async () => {
    const home = makeTemp('scale-skill-receipt-')
    const proj = makeTemp('scale-skill-proj-')
    mkdirSync(join(home, '.agents', 'skills'), { recursive: true })
    writeFileSync(join(proj, 'package.json'), '{}', 'utf-8')

    const client = new SkillMarketClient({ homeDir: home })
    const item = {
      slug: 'receipt-demo',
      title: 'Receipt Demo',
      description: 'Test skill',
      sourceId: 'local-test',
      sourceKind: 'curated' as const,
      repoOrUrl: 'https://github.com/hongmaple0820/receipt-demo',
      trust: 'official' as const,
      tags: ['test'],
    }
    const md = '---\nname: receipt-demo\ndescription: Test skill\n---\n\n# Receipt Demo\nSafe content.\n'

    const first = await client.installFromMarket({
      item,
      targetPlatformIds: ['universal'],
      projectDir: proj,
      skillMarkdownOverride: md,
      offlineOnly: true,
    })
    expect(first.ok, `install failed: ${first.error ?? first.summaryMessage}`).toBe(true)
    expect(first.stages).toHaveLength(4)
    expect(first.stages!.every(s => s.status === 'done')).toBe(true)
    expect(first.summaryMessage).toContain('receipt-demo')
    expect(first.jobId).toBeTruthy()
    expect(listRecentSkillInstallJobs(5).some(j => j.jobId === first.jobId)).toBe(true)

    // Re-install without overwrite MUST return explicit error + summaryMessage (no silent failure!)
    const second = await client.installFromMarket({
      item,
      targetPlatformIds: ['universal'],
      projectDir: proj,
      skillMarkdownOverride: md,
      offlineOnly: true,
    })
    expect(second.ok).toBe(false)
    expect(second.error).toBeTruthy()
    expect(second.error).toContain('已存在')
    expect(second.summaryMessage).toBeTruthy()
    expect(second.skippedTargets).toHaveLength(1)
  })
})
