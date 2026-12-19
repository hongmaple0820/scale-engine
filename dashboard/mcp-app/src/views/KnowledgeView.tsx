import { useMemo, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { PaginationBar } from '../components/PaginationBar'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { filterMemoryNodes, paginateItems } from '../utils/memoryFilter'
import { readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type { AppActionResponse, KnowledgeMemoryItem, KnowledgeSubTab, StudioAppState } from '../types'

interface KnowledgeViewProps {
  state: StudioAppState
  subTab: KnowledgeSubTab
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** 知识创作领域完全体：MemoryBrain 记忆节点、Markdown 文档编辑、Prompt 结构化优化、Media 工坊。 */
export function KnowledgeView({ state, subTab, busy, onRunAction }: KnowledgeViewProps) {
  if (subTab === 'documents') {
    return <DocumentsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'prompts') {
    return <PromptsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'media') {
    return <MediaSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  return <MemorySubView state={state} busy={busy} onRunAction={onRunAction} />
}

interface SubProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

const MEMORY_STATUS_LABELS: Record<string, string> = {
  approved: '已采纳',
  pending: '待审核',
  stale: '已过时',
  rejected: '已驳回',
}

/** MemoryBrain 记忆节点子视图（毫秒检索、统一分页、多视图切换、新增与采纳审核）。 */
export function MemorySubView({ state, busy, onRunAction }: SubProps) {
  const mem = state.knowledge.memory
  const [addOpen, setAddOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [summary, setSummary] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.memory-nodes', ['grid', 'list', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref('scale.pageSize.memory-nodes', 12))
  const [confirmReject, setConfirmReject] = useState<KnowledgeMemoryItem | null>(null)

  const filtered = useMemo(() => filterMemoryNodes(mem.nodes, { query, status: statusFilter }), [mem.nodes, query, statusFilter])
  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])
  const isFiltered = Boolean(query.trim() || statusFilter !== 'all')

  const submitAdd = async () => {
    if (!title.trim() || !summary.trim()) return
    setAddOpen(false)
    await onRunAction('add_memory_node', { title: title.trim(), guidance: summary.trim() }, '记忆节点已写入记忆库')
    setTitle('')
    setSummary('')
  }

  const renderActions = (n: KnowledgeMemoryItem) => (
    <div class="row-actions">
      <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('review_memory_node', { nodeId: n.id, memoryAction: 'approve' }, '节点已采纳')}>采纳</button>
      <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('review_memory_node', { nodeId: n.id, memoryAction: 'stale' }, '已标记过时')}>过时</button>
      <button type="button" class="btn btn-danger btn-sm" data-testid={`memory-reject-${n.id}`} disabled={busy} onClick={() => setConfirmReject(n)}>驳回</button>
    </div>
  )

  return (
    <>
      <div class="toolbar">
        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <span class="row-sub">
            <span class={`dot ${mem.available ? 'dot-ok' : ''}`} style={{ marginRight: '5px' }} />
            {mem.available ? '本地记忆库已连接' : '本地记忆库未初始化'}
          </span>
          <span class="row-sub num">{`节点 ${mem.totalNodes}`}</span>
          {mem.providers.length > 0 ? (
            <span class="row-sub mono">{mem.providers.filter(p => p.available).map(p => p.id).join(' · ') || '离线模式'}</span>
          ) : null}
        </div>
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => setAddOpen(true)}>
          + 新增记忆节点
        </button>
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">
            {isFiltered
              ? `项目记忆节点 (匹配 ${filtered.length}/${mem.totalNodes})`
              : `项目记忆节点 (${mem.nodes.length}/${mem.totalNodes})`}
          </h3>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <input
              class="input"
              style={{ width: '210px' }}
              data-testid="memory-search-input"
              placeholder="搜索记忆标题、摘要或类型…"
              value={query}
              onInput={(e) => { setQuery((e.target as HTMLInputElement).value); setPage(1) }}
            />
            <select
              class="select"
              style={{ width: '112px' }}
              data-testid="memory-status-filter"
              value={statusFilter}
              onChange={(e) => { setStatusFilter((e.target as HTMLSelectElement).value); setPage(1) }}
            >
              <option value="all">全部状态</option>
              <option value="approved">已采纳</option>
              <option value="pending">待审核</option>
              <option value="stale">已过时</option>
              <option value="rejected">已驳回</option>
            </select>
            <ViewModeToggle
              value={viewMode}
              onChange={m => { setViewMode(m); saveViewPref('scale.view.memory-nodes', m) }}
              testId="memory-view-toggle"
            />
          </div>
        </div>
        {paged.items.length === 0 ? (
          <div class="row-card"><span class="row-sub">{isFiltered ? '未找到匹配的记忆节点' : '当前项目暂无记忆节点'}</span></div>
        ) : viewMode === 'grid' ? (
          <div class="item-grid" data-testid="memory-grid-view">
            {paged.items.map(n => (
              <div key={n.id} class="item-card">
                <div>
                  <div class="item-card-meta">
                    <span class="meta-kind">{n.type}</span>
                    <span class={`pill pill-${n.status === 'approved' ? 'ok' : n.status === 'rejected' ? 'error' : 'warn'}`}>{MEMORY_STATUS_LABELS[n.status] ?? n.status}</span>
                    <span class="row-sub num">{`${Math.round(n.confidence * 100)}%`}</span>
                  </div>
                  <div class="item-card-title" style={{ marginTop: '6px' }}>{n.title}</div>
                  <div class="item-card-desc" style={{ marginTop: '6px' }}>{n.summary}</div>
                </div>
                <div class="item-card-foot">{renderActions(n)}</div>
              </div>
            ))}
          </div>
        ) : viewMode === 'table' ? (
          <div class="table-wrap" data-testid="memory-table-view">
            <table class="data-table">
              <thead>
                <tr><th>类型</th><th>标题</th><th>状态</th><th>置信度</th><th>摘要</th><th style={{ textAlign: 'right' }}>操作</th></tr>
              </thead>
              <tbody>
                {paged.items.map(n => (
                  <tr key={n.id}>
                    <td class="row-sub">{n.type}</td>
                    <td style={{ fontWeight: 600 }}>{n.title}</td>
                    <td><span class={`pill pill-${n.status === 'approved' ? 'ok' : n.status === 'rejected' ? 'error' : 'warn'}`}>{MEMORY_STATUS_LABELS[n.status] ?? n.status}</span></td>
                    <td class="mono num">{`${Math.round(n.confidence * 100)}%`}</td>
                    <td class="cell-desc" title={n.summary}>{n.summary}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{renderActions(n)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="list" data-testid="memory-list-view">
            {paged.items.map(n => (
              <div key={n.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span class="meta-kind">{n.type}</span>
                    <span>{n.title}</span>
                    <span class={`pill pill-${n.status === 'approved' ? 'ok' : n.status === 'rejected' ? 'error' : 'warn'}`}>{MEMORY_STATUS_LABELS[n.status] ?? n.status}</span>
                    <span class="row-sub num">{`${Math.round(n.confidence * 100)}%`}</span>
                  </div>
                  <div class="row-sub">{n.summary}</div>
                </div>
                {renderActions(n)}
              </div>
            ))}
          </div>
        )}
        <PaginationBar
          page={paged.page}
          pageSize={pageSize}
          total={paged.totalItems}
          onPageChange={setPage}
          onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref('scale.pageSize.memory-nodes', String(n)) }}
          pageSizeOptions={[10, 12, 24, 48]}
          testId="memory-pagination"
          unitLabel="条记忆"
        />
      </div>

      <Drawer
        open={addOpen}
        title="新增记忆节点"
        onClose={() => setAddOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setAddOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || !title.trim() || !summary.trim()} onClick={() => void submitAdd()}>保存节点</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">节点标题</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field"><span class="field-label">知识摘要与约束</span><textarea class="textarea" value={summary} onInput={e => setSummary((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmReject)}
        title="驳回记忆节点"
        message={`确认驳回记忆节点「${confirmReject?.title ?? ''}」？驳回后该节点将不再参与后续自动召回。`}
        confirmLabel="确认驳回"
        danger
        busy={busy}
        testId="memory-reject-confirm"
        onCancel={() => setConfirmReject(null)}
        onConfirm={() => {
          if (!confirmReject) return
          const id = confirmReject.id
          setConfirmReject(null)
          void onRunAction('review_memory_node', { nodeId: id, memoryAction: 'reject' }, '已驳回节点')
        }}
      />
    </>
  )
}

function DocumentsSubView({ state, busy, onRunAction }: SubProps) {
  const [filter, setFilter] = useState('')
  const [editingPath, setEditingPath] = useState<string | null>(null)
  const [docContent, setDocContent] = useState('')

  const q = filter.trim().toLowerCase()
  const docs = q
    ? state.knowledge.documents.filter(d => `${d.path} ${d.group}`.toLowerCase().includes(q))
    : state.knowledge.documents

  const openDoc = async (docPath: string) => {
    const res = await onRunAction('read_document', { docPath })
    if (res.document?.content !== undefined) {
      setEditingPath(res.document.path)
      setDocContent(res.document.content)
    }
  }

  const saveDoc = async () => {
    if (!editingPath) return
    const p = editingPath
    const res = await onRunAction('save_document', { docPath: p, content: docContent }, `文档 ${p} 已保存`)
    if (res.ok) setEditingPath(null)
  }

  return (
    <>
      <div class="toolbar">
        <input class="input" style={{ maxWidth: '280px' }} placeholder="筛选文档路径…" value={filter} onInput={e => setFilter((e.target as HTMLInputElement).value)} />
        <span class="pill pill-neutral num">{`${docs.length} 份 Markdown 文档`}</span>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">项目文档与规范资产</h3></div>
        <div class="list">
          {docs.length === 0 ? (
            <div class="row-card"><span class="row-sub">未发现匹配的项目文档</span></div>
          ) : docs.map(doc => (
            <div key={doc.path} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="pill pill-neutral">{doc.group}</span>
                  <span class="mono">{doc.path}</span>
                  <span class="row-sub num">{`${Math.max(1, Math.round(doc.bytes / 1024))} KB`}</span>
                </div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void openDoc(doc.path)}>查看 / 编辑</button>
            </div>
          ))}
        </div>
      </div>

      <Drawer
        open={Boolean(editingPath)}
        title={`编辑文档 · ${editingPath ?? ''}`}
        onClose={() => setEditingPath(null)}
        footer={editingPath ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingPath(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void saveDoc()}>保存修改</button>
          </>
        ) : null}
      >
        <textarea class="textarea" style={{ minHeight: '420px' }} value={docContent} onInput={e => setDocContent((e.target as HTMLTextAreaElement).value)} />
      </Drawer>
    </>
  )
}

function PromptsSubView({ state, busy, onRunAction }: SubProps) {
  const [rawPrompt, setRawPrompt] = useState('')
  const [language, setLanguage] = useState<'auto' | 'zh' | 'en'>('auto')
  const [result, setResult] = useState<AppActionResponse['optimization'] | null>(null)

  const runOptimize = async () => {
    if (!rawPrompt.trim()) return
    const res = await onRunAction('optimize_prompt', { rawPrompt: rawPrompt.trim(), language }, '已完成 Prompt 结构化优化')
    if (res.optimization) setResult(res.optimization)
  }

  return (
    <div class="list" style={{ gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Prompt 结构化优化工坊</h3>
          <div class="row-actions">
            <select class="select" style={{ width: '110px' }} value={language} onChange={e => setLanguage((e.target as HTMLSelectElement).value as 'auto' | 'zh' | 'en')}>
              <option value="auto">自动语言</option>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
            <button type="button" class="btn btn-primary btn-sm" disabled={busy || !rawPrompt.trim()} onClick={() => void runOptimize()}>
              结构化优化
            </button>
          </div>
        </div>
        <textarea class="textarea" placeholder="输入原始需求或任务描述，生成带上下文、约束与验收标准的工程化 Prompt…" value={rawPrompt} onInput={e => setRawPrompt((e.target as HTMLTextAreaElement).value)} />
        {result ? (
          <div class="list" style={{ marginTop: '10px' }}>
            <div class="row-card">
              <span class="row-title">优化质量评分</span>
              <div class="row-actions">
                <span class="pill pill-accent">{result.intent.type}</span>
                <span class="pill pill-ok num">{`${result.quality.score}/100`}</span>
              </div>
            </div>
            <pre class="row-card mono" style={{ margin: 0, whiteSpace: 'pre-wrap', maxHeight: '220px', overflow: 'auto' }}>{result.optimizedPrompt}</pre>
          </div>
        ) : null}
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`内置阶段模板 (${state.knowledge.prompts.templates.length})`}</h3>
          <span class="pill pill-neutral num">{`Visual Vibe ${state.knowledge.prompts.vibeTemplatesCount} 模板 / ${state.knowledge.prompts.vibePacksCount} 套件`}</span>
        </div>
        <div class="list">
          {state.knowledge.prompts.templates.map(tpl => (
            <div key={tpl.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="pill pill-accent">{tpl.phase}</span>
                  <span>{tpl.name}</span>
                  <span class="row-sub mono">{tpl.id}</span>
                </div>
                <div class="row-sub">{tpl.description}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function MediaSubView({ state, busy, onRunAction }: SubProps) {
  const media = state.knowledge.media
  const [createOpen, setCreateOpen] = useState(false)
  const [mediaType, setMediaType] = useState<'generate_image' | 'render'>('generate_image')
  const [providerId, setProviderId] = useState(() => media.providers.find(p => p.enabled)?.id ?? 'mock')
  const [size, setSize] = useState('1024x1024')
  const [prompt, setPrompt] = useState('')

  const submitCreate = async () => {
    if (!prompt.trim()) return
    setCreateOpen(false)
    await onRunAction('create_media_task', {
      mediaType,
      prompt: prompt.trim(),
      size,
      providerId,
    }, '媒体任务已创建')
    setPrompt('')
  }

  return (
    <div class="list" style={{ gap: '12px' }}>
      <div class="toolbar">
        <span class="pill pill-neutral num">{`累计任务 ${media.jobsCount}`}</span>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="media-create-btn"
          disabled={busy}
          onClick={() => setCreateOpen(true)}
        >
          + 创建媒体任务
        </button>
      </div>
      <div class="kpi-grid">
        <div class="kpi"><span class="kpi-label">媒体生成任务</span><span class="kpi-val">{String(media.jobsCount)}</span></div>
        <div class="kpi"><span class="kpi-label">分镜组合模板</span><span class="kpi-val">{String(media.templatesCount)}</span></div>
        <div class="kpi"><span class="kpi-label">已启用 Provider</span><span class="kpi-val">{String(media.providers.filter(p => p.enabled).length)}</span></div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">Provider 状态与最近任务</h3></div>
        <div class="list">
          {media.providers.map(p => (
            <div key={p.id} class="row-card">
              <span class="mono">{p.id}</span>
              <span class={`pill pill-${p.enabled ? 'ok' : 'neutral'}`}>{p.enabled ? '已启用' : '未启用'}</span>
            </div>
          ))}
          {media.jobs.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前工作区暂无 Media 渲染任务</span></div>
          ) : media.jobs.map(j => (
            <div key={j.id} class="row-card">
              <div class="row-main">
                <div class="row-title"><span class="pill pill-accent">{j.type}</span><span class="mono">{j.id}</span></div>
                <div class="row-sub">{j.status}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Drawer
        open={createOpen}
        title="新建 Media 生成任务"
        onClose={() => setCreateOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setCreateOpen(false)}>取消</button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="media-submit-btn"
              disabled={busy || !prompt.trim()}
              onClick={() => void submitCreate()}
            >
              提交任务
            </button>
          </>
        )}
      >
        <div class="field">
          <span class="field-label">任务类型</span>
          <select
            class="select"
            data-testid="media-type-select"
            value={mediaType}
            onChange={e => setMediaType((e.target as HTMLSelectElement).value as 'generate_image' | 'render')}
          >
            <option value="generate_image">generate_image</option>
            <option value="render">render</option>
          </select>
        </div>
        <div class="field">
          <span class="field-label">Provider</span>
          <select
            class="select"
            data-testid="media-provider-select"
            value={providerId}
            onChange={e => setProviderId((e.target as HTMLSelectElement).value)}
          >
            <option value="mock">mock</option>
            {media.providers.filter(p => p.id !== 'mock').map(p => (
              <option key={p.id} value={p.id}>{p.id}</option>
            ))}
          </select>
        </div>
        {mediaType === 'generate_image' ? (
          <div class="field">
            <span class="field-label">尺寸规格</span>
            <select
              class="select"
              data-testid="media-size-select"
              value={size}
              onChange={e => setSize((e.target as HTMLSelectElement).value)}
            >
              <option value="1024x1024">1024x1024</option>
              <option value="1280x720">1280x720</option>
              <option value="720x1280">720x1280</option>
            </select>
          </div>
        ) : null}
        <div class="field">
          <span class="field-label">生成描述 / 分镜文案</span>
          <textarea
            class="textarea"
            data-testid="media-prompt-input"
            placeholder="输入画面描述或分镜核心标题…"
            value={prompt}
            onInput={e => setPrompt((e.target as HTMLTextAreaElement).value)}
          />
        </div>
      </Drawer>
    </div>
  )
}
