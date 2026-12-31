import { describe, expect, it } from 'vitest'
import {
  filterMemoryNodes,
  paginateItems,
} from '../../dashboard/mcp-app/src/utils/memoryFilter.js'
import {
  buildHealthScoreTrend,
  computeSparklineGeometry,
} from '../../dashboard/mcp-app/src/utils/sparklineUtils.js'
import {
  markOnboardingDismissed,
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
  readOnboardingDismissed,
} from '../../dashboard/mcp-app/src/utils/onboarding.js'
import { buildPartitionedDocTree } from '../../dashboard/mcp-app/src/utils/docTree.js'
import { renderMarkdownSafe } from '../../dashboard/mcp-app/src/utils/markdownPreview.js'
import { extractPromptVariables, filterUnifiedPrompts, interpolatePromptTemplate } from '../../dashboard/mcp-app/src/utils/promptTemplates.js'
import { applyThemeToDocument, readStoredTheme, saveStoredTheme, THEME_STORAGE_KEY } from '../../dashboard/mcp-app/src/utils/theme.js'
import {
  copyContentText,
  IMAGE_STYLE_PRESETS,
  MUSIC_MOOD_OPTIONS,
  SPEECH_VOICE_OPTIONS,
  VIDEO_ASPECT_OPTIONS,
  VIDEO_RESOLUTION_OPTIONS,
  WECHAT_WIZARD_STAGES,
} from '../../dashboard/mcp-app/src/utils/contentStudio.js'
import type { KnowledgeMemoryItem, UnifiedPromptItem } from '../../dashboard/mcp-app/src/types.js'

function makeNode(index: number, overrides: Partial<KnowledgeMemoryItem> = {}): KnowledgeMemoryItem {
  const statuses = ['approved', 'pending', 'stale', 'rejected']
  const types = ['decision', 'pitfall', 'pattern', 'constraint']
  return {
    id: `node-${index}`,
    type: types[index % types.length],
    layer: index % 2 === 0 ? 'project' : 'global',
    title: `规则节点 #${index} 表格复用检查`,
    summary: `Summary item ${index}: avoid duplicated UI logic`,
    status: statuses[index % statuses.length],
    confidence: 0.9,
    updatedAt: '2026-12-06T12:00:00.000Z',
    ...overrides,
  }
}

describe('memoryFilter', () => {
  it('filters memory nodes by keyword tokens across title, summary, type, layer, id and status', () => {
    const nodes: KnowledgeMemoryItem[] = [
      makeNode(1, { id: 'mem-pay', type: 'decision', title: '支付网关幂等校验', summary: 'Order payment token check', status: 'approved' }),
      makeNode(2, { id: 'mem-ui', type: 'pitfall', title: '表格组件复用原则', summary: 'Reuse shared table component', status: 'pending', layer: 'frontend' }),
      makeNode(3, { id: 'mem-sec', type: 'constraint', title: '禁止硬编码密钥', summary: 'Secret literal scan rule', status: 'stale' }),
    ]

    const all = filterMemoryNodes(nodes, { query: '   ', status: 'all' })
    expect(all).toHaveLength(3)
    expect(all).not.toBe(nodes)

    // Multi-token AND match across type and Chinese title
    const payMatches = filterMemoryNodes(nodes, { query: 'decision 幂等' })
    expect(payMatches.map(n => n.id)).toEqual(['mem-pay'])

    // Case-insensitive match across summary/layer
    const uiMatches = filterMemoryNodes(nodes, { query: 'SHARED frontend', status: 'pending' })
    expect(uiMatches.map(n => n.id)).toEqual(['mem-ui'])

    // Status-only filter
    const staleMatches = filterMemoryNodes(nodes, { query: '', status: 'stale' })
    expect(staleMatches.map(n => n.id)).toEqual(['mem-sec'])

    // Match by id
    expect(filterMemoryNodes(nodes, { query: 'MEM-SEC' }).map(n => n.id)).toEqual(['mem-sec'])
  })

  it('paginates items safely across empty lists, valid slices, and out-of-range parameters', () => {
    const empty = paginateItems([], 2, 10)
    expect(empty).toEqual({
      items: [],
      page: 1,
      pageSize: 10,
      totalItems: 0,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
    })

    const data = Array.from({ length: 25 }, (_, i) => i + 1)
    const p1 = paginateItems(data, 1, 10)
    expect(p1.items).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(p1.startIndex).toBe(1)
    expect(p1.endIndex).toBe(10)
    expect(p1.totalPages).toBe(3)

    const p2 = paginateItems(data, 2, 10)
    expect(p2.items).toEqual([11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
    expect(p2.startIndex).toBe(11)
    expect(p2.endIndex).toBe(20)

    const pLast = paginateItems(data, 999, 10)
    expect(pLast.page).toBe(3)
    expect(pLast.items).toEqual([21, 22, 23, 24, 25])
    expect(pLast.startIndex).toBe(21)
    expect(pLast.endIndex).toBe(25)

    const pZero = paginateItems(data, 0, -5)
    expect(pZero.page).toBe(1)
    expect(pZero.pageSize).toBe(1)
    expect(pZero.items).toEqual([1])
  })

  it('filters and paginates 5,000 MemoryBrain nodes accurately without mutating input', () => {
    const largeNodes: KnowledgeMemoryItem[] = Array.from({ length: 5000 }, (_, i) => {
      const hit = i % 25 === 0
      return makeNode(i + 1, {
        type: hit ? 'decision' : 'pitfall',
        status: hit ? 'approved' : i % 2 === 0 ? 'pending' : 'stale',
        title: hit ? `性能优化缓存策略 #${i + 1}` : `常规编码约束 #${i + 1}`,
        summary: hit ? 'Cache hot path lookup under 100ms' : 'Standard lint guardrail entry',
      })
    })

    const filtered = filterMemoryNodes(largeNodes, { query: 'decision 性能优化', status: 'approved' })
    const paged = paginateItems(filtered, 2, 20)

    expect(largeNodes).toHaveLength(5000)
    expect(filtered).toHaveLength(200)
    expect(filtered.every(node => node.type === 'decision' && node.status === 'approved')).toBe(true)
    expect(paged.totalItems).toBe(200)
    expect(paged.totalPages).toBe(10)
    expect(paged.items).toHaveLength(20)
    expect(paged.startIndex).toBe(21)
    expect(paged.endIndex).toBe(40)
    expect(paged.items[0]?.id).toBe('node-501')
    expect(paged.items[19]?.id).toBe('node-976')
  })
})

describe('sparklineUtils', () => {
  it('computes SVG coordinates for empty, single, and multi-point series with custom bounds', () => {
    expect(computeSparklineGeometry([])).toEqual({
      points: [],
      polyline: '',
      area: '',
      min: 0,
      max: 1,
    })

    const single = computeSparklineGeometry([80], {
      labels: ['2026-12-06'],
      width: 100,
      height: 50,
      minVal: 0,
      maxVal: 100,
    })
    expect(single.points).toHaveLength(1)
    expect(single.points[0]).toMatchObject({ index: 0, label: '2026-12-06', value: 80, x: 50 })

    const multi = computeSparklineGeometry([20, 60, 100], {
      labels: ['D1', 'D2', 'D3'],
      width: 120,
      height: 60,
      minVal: 0,
      maxVal: 100,
    })
    expect(multi.points).toHaveLength(3)
    expect(multi.points[0].y).toBeGreaterThan(multi.points[2].y)
    expect(multi.polyline).toContain(',')
    expect(multi.area.startsWith(`${multi.points[0].x},60`)).toBe(true)
  })

  it('builds clamped 0-100 health score trend with final point matching current score', () => {
    const emptyTrend = buildHealthScoreTrend(120, [])
    expect(emptyTrend).toEqual([
      { date: '基准', score: 100 },
      { date: '当前', score: 100 },
    ])

    const trend = buildHealthScoreTrend(84, [
      { date: '2026-12-04', count: 5 },
      { date: '2026-12-05', count: 1 },
      { date: '2026-12-06', count: 2 },
    ])
    expect(trend).toHaveLength(3)
    expect(trend[2]).toEqual({ date: '2026-12-06', score: 84 })
    expect(trend[0].score).toBe(72)
    expect(trend[1].score).toBe(88)
  })
})

describe('onboarding storage & steps', () => {
  it('persists dismissal state and fails safe on restricted storage', () => {
    const store = new Map<string, string>()
    const memoryStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => { store.set(key, val) },
    }
    expect(ONBOARDING_STEPS).toHaveLength(4)
    expect(readOnboardingDismissed(memoryStorage)).toBe(false)
    markOnboardingDismissed(memoryStorage)
    expect(store.get(ONBOARDING_STORAGE_KEY)).toBe('dismissed')
    expect(readOnboardingDismissed(memoryStorage)).toBe(true)

    const brokenStorage = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    }
    expect(readOnboardingDismissed(brokenStorage)).toBe(false)
    expect(() => markOnboardingDismissed(brokenStorage)).not.toThrow()
    expect(readOnboardingDismissed(null)).toBe(false)
  })
})

describe('theme & partitioned docTree & markdownPreview', () => {
  it('persists light/dark/system theme preference safely', () => {
    const store = new Map<string, string>()
    const memStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => { store.set(key, val) },
    }
    expect(readStoredTheme(memStorage)).toBe('system')
    saveStoredTheme('dark', memStorage)
    expect(store.get(THEME_STORAGE_KEY)).toBe('dark')
    expect(readStoredTheme(memStorage)).toBe('dark')
    saveStoredTheme('light', memStorage)
    expect(readStoredTheme(memStorage)).toBe('light')
    saveStoredTheme('system', memStorage)
    expect(readStoredTheme(memStorage)).toBe('system')
    const broken = { getItem: () => { throw new Error('err') }, setItem: () => { throw new Error('err') } }
    expect(readStoredTheme(broken)).toBe('system')
    expect(() => saveStoredTheme('dark', broken)).not.toThrow()
    expect(() => applyThemeToDocument('system')).not.toThrow()
  })

  it('partitions project docs into root/docs/reports/content and handles docTree input', () => {
    const groups = buildPartitionedDocTree([
      { path: 'README.md', name: 'README.md', bytes: 100, group: 'root' },
      { path: 'docs/plan.md', name: 'plan.md', bytes: 200, group: 'docs' },
      { path: '.scale/content/wechat.md', name: 'wechat.md', bytes: 300, group: 'content' },
    ], undefined, 'wechat')
    expect(groups.map(g => g.id)).toEqual(['root', 'docs', 'assets', 'reports', 'content'])
    expect(groups.find(g => g.id === 'content')?.items.map(i => i.path)).toEqual(['.scale/content/wechat.md'])
    expect(groups.find(g => g.id === 'docs')?.items).toEqual([])

    const fromTree = buildPartitionedDocTree([], [
      { id: 'reports', label: '自定义报告', rootPath: '.scale/reports/workflow', count: 1, items: [{ path: 'r.md', name: 'r.md', bytes: 50, group: 'reports' }], nodes: [] },
    ])
    expect(fromTree.find(g => g.id === 'reports')?.label).toBe('自定义报告')
    expect(fromTree.find(g => g.id === 'reports')?.count).toBe(1)
  })

  it('escapes raw HTML while rendering headings, blockquotes, hr, lists, and code blocks', () => {
    const html = renderMarkdownSafe('# Title\n## H2\n### H3\n> Quote\n---\n- **Bold** *em* `<script>alert(1)</script>`\n\n```ts\nconst x = 1\n```\nParagraph\n```\nunclosed')
    expect(html).toContain('<h1 id="sec-1">Title</h1>')
    expect(html).toContain('<h2 id="sec-2">H2</h2>')
    expect(html).toContain('<h3 id="sec-3">H3</h3>')
    expect(html).toContain('<blockquote>Quote</blockquote>')
    expect(html).toContain('<hr />')
    expect(html).toContain('<strong>Bold</strong>')
    expect(html).toContain('<em>em</em>')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('class="md-code-wrap"')
    expect(html).toContain('class="tok-kw"')
    expect(html).toContain('unclosed')
  })

  it('extracts deduplicated variables, interpolates templates, and filters unified prompts by domain/scope/tag', () => {
    const tpl = '针对 {{project}} 的 {AppName} 执行 {{task}}，再次确认 {{project}} 规范。'
    expect(extractPromptVariables(tpl)).toEqual(['project', 'AppName', 'task'])
    const rendered = interpolatePromptTemplate(tpl, { project: 'scale-engine', task: '安全审计' })
    expect(rendered).toBe('针对 scale-engine 的 {AppName} 执行 安全审计，再次确认 scale-engine 规范。')

    const prompts: UnifiedPromptItem[] = [
      { id: 'p1', title: '架构设计', description: '设计', domain: 'engineering', source: 'builtin', category: 'design', template: '', variables: [], tags: ['arch'], suggestedSkills: [], estimatedTime: '5m', favorite: true },
      { id: 'p2', title: '专家审计', description: '安全', domain: 'specialist', source: 'global', category: 'sec', template: '', variables: [], tags: ['sec'], suggestedSkills: [], estimatedTime: '5m', favorite: false },
      { id: 'p3', title: '公众号排版', description: '内容', domain: 'content', source: 'project', category: 'wechat', template: '', variables: [], tags: ['wechat'], suggestedSkills: [], estimatedTime: '5m', favorite: true },
      { id: 'p4', title: '目标对齐', description: 'pstack', domain: 'pstack', source: 'builtin', category: 'pstack:product', template: '', variables: [], tags: ['pstack'], suggestedSkills: [], estimatedTime: '5m', favorite: false },
    ]
    expect(filterUnifiedPrompts(prompts, { scope: 'favorites', query: '' }).map(i => i.id)).toEqual(['p1', 'p3'])
    expect(filterUnifiedPrompts(prompts, { scope: 'global', query: '' }).map(i => i.id)).toEqual(['p2'])
    expect(filterUnifiedPrompts(prompts, { scope: 'content', query: '公众号', tag: 'wechat' }).map(i => i.id)).toEqual(['p3'])
    expect(filterUnifiedPrompts(prompts, { scope: 'pstack', query: '' }).map(i => i.id)).toEqual(['p4'])
    expect(filterUnifiedPrompts(prompts, { scope: 'all', query: '', tag: 'sec' }).map(i => i.id)).toEqual(['p2'])
  })

  it('exposes Content Studio presets and handles copyContentText gracefully', async () => {
    expect(WECHAT_WIZARD_STAGES).toHaveLength(5)
    expect(IMAGE_STYLE_PRESETS.length).toBeGreaterThanOrEqual(4)
    expect(VIDEO_ASPECT_OPTIONS).toContain('16:9')
    expect(VIDEO_RESOLUTION_OPTIONS).toContain('720p')
    expect(MUSIC_MOOD_OPTIONS.length).toBeGreaterThan(0)
    expect(SPEECH_VOICE_OPTIONS).toContain('alloy')
    expect(await copyContentText('test')).toBe(false)
  })
})
