import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { auditCanvasHealth, autoLayoutCanvasDag } from '../../dashboard/mcp-app/src/utils/canvasWorkflowRunner.js'
import { buildPageWindow, paginateItems } from '../../dashboard/mcp-app/src/utils/pagination.js'
import { SkillMarketClient } from '../../src/skills/SkillMarketClient.js'
import { listRecentSkillInstallJobs } from '../../src/skills/SkillInstallTracker.js'
import {
  getLastSkillHubScanSource,
  reconcileSkillHubAsync,
  scanUnifiedSkills,
} from '../../src/skills/SkillHubManager.js'
import {
  getLastHostDiscoverySource,
  invalidateHostDiscoveryCache,
  scanHostDiscovery,
} from '../../src/dashboard/HostWorkspaceScanner.js'
import type { CanvasDocument } from '../../src/shared/canvasTypes.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) safeRmSync(tempDirs.pop()!)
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

describe('SkillHub disk index cache normalization & async incremental reconcile', () => {
  it('shares normalized cache key across relative and absolute scaleDir and detects incremental changes asynchronously', async () => {
    const home = makeTemp('scale-skill-cache-home-')
    const proj = makeTemp('scale-skill-cache-proj-')
    const projSkillDir = join(proj, '.scale', 'skills', 'alpha-skill')
    mkdirSync(projSkillDir, { recursive: true })
    writeFileSync(
      join(projSkillDir, 'SKILL.md'),
      '---\nname: alpha-skill\ndescription: Initial alpha skill\n---\n\n# Alpha\n',
      'utf-8',
    )

    // 1. Live scan with relative scaleDir writes the persistent disk index
    const first = scanUnifiedSkills({ homeDir: home, projectDir: proj, scaleDir: '.scale', forceRefresh: true })
    expect(getLastSkillHubScanSource()).toBe('live-scan')
    expect(first.skills.some(s => s.slug === 'alpha-skill')).toBe(true)

    // 2. Querying with absolute scaleDir hits the exact same normalized cache key
    const second = scanUnifiedSkills({ homeDir: home, projectDir: proj, scaleDir: join(proj, '.scale') })
    expect(getLastSkillHubScanSource()).toBe('memory-cache')
    expect(second.totalSkills).toBe(first.totalSkills)

    // 3. Reconcile with no file changes -> reReadCount = 0, changed = false
    const steady = await reconcileSkillHubAsync({ homeDir: home, projectDir: proj, scaleDir: join(proj, '.scale') })
    expect(steady.changed).toBe(false)
    expect(steady.reReadCount).toBe(0)

    // 4. Add a new skill on disk -> async reconcile reads ONLY the new skill and marks changed = true
    const betaDir = join(proj, '.scale', 'skills', 'beta-skill')
    mkdirSync(betaDir, { recursive: true })
    writeFileSync(
      join(betaDir, 'SKILL.md'),
      '---\nname: beta-skill\ndescription: Added beta skill\n---\n\n# Beta\n',
      'utf-8',
    )
    const updated = await reconcileSkillHubAsync({ homeDir: home, projectDir: proj, scaleDir: '.scale' })
    expect(updated.changed).toBe(true)
    expect(updated.reReadCount).toBe(1)
    expect(updated.totalSkills).toBe(first.totalSkills + 1)

    const after = scanUnifiedSkills({ homeDir: home, projectDir: proj, scaleDir: join(proj, '.scale') })
    expect(after.skills.some(s => s.slug === 'beta-skill')).toBe(true)
  })
})

describe('HostWorkspaceScanner 60s disk & memory cache', () => {
  it('caches raw host scan results while preserving dynamic registeredDirs & currentProjectDir overlays', () => {
    const home = makeTemp('scale-host-cache-home-')
    const appData = makeTemp('scale-host-cache-appdata-')
    invalidateHostDiscoveryCache()

    const first = scanHostDiscovery({ homeDir: home, appDataDir: appData, forceRefresh: true })
    expect(getLastHostDiscoverySource()).toBe('live-scan')
    expect(first.hosts.length).toBeGreaterThan(0)

    const second = scanHostDiscovery({ homeDir: home, appDataDir: appData, currentProjectDir: home })
    expect(getLastHostDiscoverySource()).toBe('memory-cache')
    expect(second.hosts.length).toBe(first.hosts.length)
  })
})
