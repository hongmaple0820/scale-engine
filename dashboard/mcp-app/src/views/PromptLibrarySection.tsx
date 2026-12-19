import { useMemo, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { PstackWorkbench } from '../components/PstackWorkbench'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import {
  extractPromptVariables,
  filterUnifiedPrompts,
  interpolatePromptTemplate,
  type PromptFilterScope,
} from '../utils/promptTemplates'
import type {
  AppActionResponse,
  PromptDomain,
  StudioAppState,
  UnifiedPromptItem,
  WorkspaceDomainId,
} from '../types'

interface PromptLibrarySectionProps {
  state: StudioAppState
  busy: boolean
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const PROMPT_DOMAIN_LABELS: Record<string, string> = {
  engineering: '工程',
  specialist: '专家',
  content: '创作',
  pstack: '原语',
}

const PROMPT_SOURCE_LABELS: Record<string, string> = {
  builtin: '内置',
  global: '全局',
  project: '项目',
}

const SCOPE_TABS: ReadonlyArray<{ id: PromptFilterScope; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'pstack', label: 'pstack 原语' },
  { id: 'engineering', label: '工程全周期' },
  { id: 'specialist', label: '专家排障审计' },
  { id: 'content', label: '内容创作' },
  { id: 'global', label: '我的全局库' },
  { id: 'project', label: '当前项目库' },
  { id: 'favorites', label: '已收藏' },
]

function normalizePromptItems(state: StudioAppState): UnifiedPromptItem[] {
  if (state.knowledge.promptLibrary?.items?.length) {
    return state.knowledge.promptLibrary.items
  }
  return state.knowledge.prompts.templates.map(t => ({
    id: t.id,
    title: t.name,
    description: t.description,
    domain: 'engineering',
    source: 'builtin',
    category: t.phase,
    template: `# ${t.name}\n\n${t.description}`,
    variables: [],
    tags: [t.phase.toLowerCase()],
    suggestedSkills: [],
    estimatedTime: '10 min',
    favorite: false,
  }))
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // ignore clipboard errors
  }
  return false
}

function PromptSidebar({
  items,
  selectedId,
  search,
  tag,
  tags,
  busy,
  onSearch,
  onTag,
  onSelect,
  onToggleFavorite,
}: {
  items: UnifiedPromptItem[]
  selectedId: string | null
  search: string
  tag: string
  tags: string[]
  busy: boolean
  onSearch: (v: string) => void
  onTag: (v: string) => void
  onSelect: (item: UnifiedPromptItem) => void
  onToggleFavorite: (item: UnifiedPromptItem) => void
}) {
  return (
    <aside class="prompt-sidebar">
      <div class="doc-tree-controls">
        <input
          class="input"
          data-testid="prompt-search-input"
          placeholder="搜索模板名称、标签或正文…"
          value={search}
          onInput={e => onSearch((e.target as HTMLInputElement).value)}
        />
        <select class="select" data-testid="prompt-tag-filter" value={tag} onChange={e => onTag((e.target as HTMLSelectElement).value)}>
          <option value="all">全部标签</option>
          {tags.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div class="prompt-list">
        {items.length === 0 ? (
          <div class="row-sub" style={{ padding: '12px' }}>未找到匹配的 Prompt 模板</div>
        ) : items.map(item => (
          <div key={item.id} class={`prompt-item ${selectedId === item.id ? 'selected' : ''}`} data-testid={`prompt-item-${item.id}`} onClick={() => onSelect(item)}>
            <div class="row-actions" style={{ justifyContent: 'space-between' }}>
              <div class="row-title" style={{ fontSize: '12.5px' }}>
                <span>{item.title}</span>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid={`prompt-fav-${item.id}`}
                disabled={busy}
                onClick={(e) => { e.stopPropagation(); onToggleFavorite(item) }}
              >
                <Icon name="star" size={12} />
              </button>
            </div>
            <div class="row-actions" style={{ gap: '6px' }}>
              <span class="meta-kind">{PROMPT_DOMAIN_LABELS[item.domain] ?? item.domain}</span>
              <span class="row-sub">{PROMPT_SOURCE_LABELS[item.source] ?? item.source}</span>
              <span class="mono">{item.estimatedTime}</span>
              {item.telemetry?.uses ? (
                <span class="row-sub num">{`${item.telemetry.uses}次${item.telemetry.passRate !== null ? ` · ${item.telemetry.passRate}%` : ''}`}</span>
              ) : null}
            </div>
            <div class="row-sub">{item.description}</div>
          </div>
        ))}
      </div>
    </aside>
  )
}

function PromptDetailPane({
  item,
  varValues,
  busy,
  hasSession,
  onVarChange,
  onCopy,
  onDispatch,
  onFork,
  onEdit,
  onDelete,
}: {
  item: UnifiedPromptItem | null
  varValues: Record<string, string>
  busy: boolean
  hasSession: boolean
  onVarChange: (k: string, v: string) => void
  onCopy: (rendered: string) => void
  onDispatch: (rendered: string) => void
  onFork: (item: UnifiedPromptItem) => void
  onEdit: (item: UnifiedPromptItem) => void
  onDelete: (item: UnifiedPromptItem) => void
}) {
  if (!item) {
    return (
      <div class="prompt-detail" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}>
        <span>从左侧选择 Prompt 模板查看完整指令与变量工作台</span>
      </div>
    )
  }
  const variables = item.variables.length > 0 ? item.variables : extractPromptVariables(item.template)
  const rendered = interpolatePromptTemplate(item.template, varValues)

  return (
    <div class="prompt-detail" data-testid="prompt-detail-pane">
      <div class="card-head" style={{ marginBottom: 0 }}>
        <div>
          <div class="row-title" style={{ fontSize: '15px' }}>
            <span>{item.title}</span>
            <span class="pill pill-accent">{PROMPT_DOMAIN_LABELS[item.domain] ?? item.domain}</span>
            <span class="meta-kind">{PROMPT_SOURCE_LABELS[item.source] ?? item.source}</span>
          </div>
          <div class="row-sub" style={{ marginTop: '3px' }}>{item.description}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-sm" data-testid="prompt-copy-btn" onClick={() => onCopy(rendered)}>
            <Icon name="copy" size={13} /><span>复制全文</span>
          </button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="prompt-dispatch-btn" disabled={busy || !hasSession} onClick={() => onDispatch(rendered)}>
            <Icon name="play" size={12} /><span>派发 Agent</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="prompt-fork-btn" disabled={busy} onClick={() => onFork(item)}>
            <Icon name="gitFork" size={13} /><span>派生模板</span>
          </button>
          {item.source !== 'builtin' ? (
            <>
              <button type="button" class="btn btn-ghost btn-sm" data-testid="prompt-edit-btn" disabled={busy} onClick={() => onEdit(item)}>编辑</button>
              <button type="button" class="btn btn-danger btn-sm" data-testid="prompt-delete-btn" disabled={busy} onClick={() => onDelete(item)}>删除</button>
            </>
          ) : null}
        </div>
      </div>
      {variables.length > 0 ? (
        <div class="prompt-var-grid">
          {variables.map(v => (
            <div key={v} class="field" style={{ marginBottom: 0 }}>
              <span class="field-label mono">{v}</span>
              <input class="input" data-testid={`prompt-var-${v}`} placeholder={`输入 ${v}`} value={varValues[v] ?? ''} onInput={e => onVarChange(v, (e.target as HTMLInputElement).value)} />
            </div>
          ))}
        </div>
      ) : null}
      <pre class="prompt-code-box" data-testid="prompt-rendered-preview">{rendered}</pre>
    </div>
  )
}

function CustomPromptDrawer({
  open,
  editing,
  busy,
  onClose,
  onSave,
}: {
  open: boolean
  editing: Partial<UnifiedPromptItem> | null
  busy: boolean
  onClose: () => void
  onSave: (payload: Record<string, unknown>) => void
}) {
  const [title, setTitle] = useState(editing?.title ?? '')
  const [description, setDescription] = useState(editing?.description ?? '')
  const [domain, setDomain] = useState<PromptDomain>(editing?.domain ?? 'engineering')
  const [scope, setScope] = useState<'global' | 'project'>(editing?.source === 'global' ? 'global' : 'project')
  const [tagsText, setTagsText] = useState((editing?.tags ?? []).join(', '))
  const [template, setTemplate] = useState(editing?.template ?? '# 自定义模板\n\n目标：{{goal}}')

  const submit = () => {
    if (!title.trim() || !template.trim()) return
    onSave({
      ...(editing?.id ? { promptId: editing.id } : {}),
      title: title.trim(),
      description: description.trim(),
      domain,
      scope,
      tags: tagsText.split(',').map(s => s.trim()).filter(Boolean),
      template,
    })
  }

  return (
    <Drawer
      open={open}
      title={editing?.id ? '编辑自定义 Prompt' : '新建自定义 Prompt'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" class="btn btn-primary" data-testid="prompt-save-custom-btn" disabled={busy || !title.trim() || !template.trim()} onClick={submit}>保存模板</button>
        </>
      )}
    >
      <div class="field"><span class="field-label">标题</span><input class="input" data-testid="custom-prompt-title" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} /></div>
      <div class="field"><span class="field-label">简介</span><input class="input" value={description} onInput={e => setDescription((e.target as HTMLInputElement).value)} /></div>
      <div class="row-actions">
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">领域</span>
          <select class="select" data-testid="custom-prompt-domain" value={domain} onChange={e => setDomain((e.target as HTMLSelectElement).value as PromptDomain)}>
            <option value="engineering">engineering</option><option value="specialist">specialist</option><option value="content">content</option><option value="pstack">pstack</option>
          </select>
        </div>
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">存储分区</span>
          <select class="select" data-testid="custom-prompt-scope" value={scope} onChange={e => setScope((e.target as HTMLSelectElement).value as 'global' | 'project')}>
            <option value="project">当前项目库</option><option value="global">我的全局库</option>
          </select>
        </div>
      </div>
      <div class="field"><span class="field-label">标签（逗号分隔）</span><input class="input" value={tagsText} onInput={e => setTagsText((e.target as HTMLInputElement).value)} /></div>
      <div class="field"><span class="field-label">模板正文（支持 {"{{var}}"} 变量）</span><textarea class="textarea" data-testid="custom-prompt-template" style={{ minHeight: '220px' }} value={template} onInput={e => setTemplate((e.target as HTMLTextAreaElement).value)} /></div>
    </Drawer>
  )
}

/** 提示词库工作台：三域内置模板、全局变量/项目自定义 CRUD、变量工作台与结构化优化。 */
export function PromptLibrarySection({ state, busy, onNavigate, onRunAction, onToast }: PromptLibrarySectionProps) {
  const allItems = useMemo(() => normalizePromptItems(state), [state.knowledge.promptLibrary, state.knowledge.prompts.templates])
  const [scope, setScope] = useState<PromptFilterScope>('all')
  const [search, setSearch] = useState('')
  const [tag, setTag] = useState('all')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.prompts', ['list', 'grid', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref('scale.pageSize.prompts', 12))
  const [selectedId, setSelectedId] = useState<string | null>(() => allItems[0]?.id ?? null)
  const [varValues, setVarValues] = useState<Record<string, string>>({})
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState<Partial<UnifiedPromptItem> | null>(null)
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<UnifiedPromptItem | null>(null)

  const allTags = useMemo(() => [...new Set(allItems.flatMap(i => i.tags))].sort(), [allItems])
  const filtered = useMemo(() => filterUnifiedPrompts(allItems, { scope, query: search, tag }), [allItems, scope, search, tag])
  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])
  const selected = useMemo(() => filtered.find(i => i.id === selectedId) ?? filtered[0] ?? null, [filtered, selectedId])
  const defaultSession = state.integrations.sessions[0]

  const handleSaveCustom = async (payload: Record<string, unknown>) => {
    setDrawerOpen(false)
    const res = await onRunAction('save_custom_prompt', payload, '自定义 Prompt 已保存')
    const saved = res.prompt as UnifiedPromptItem | undefined
    if (saved?.id) setSelectedId(saved.id)
  }

  return (
    <>
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="cat-pills">
          {SCOPE_TABS.map(tab => (
            <button key={tab.id} type="button" class={`cat-pill ${scope === tab.id ? 'active' : ''}`} data-testid={`prompt-scope-${tab.id}`} onClick={() => { setScope(tab.id); setPage(1) }}>
              {tab.label}
            </button>
          ))}
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <ViewModeToggle
            value={viewMode}
            onChange={m => { setViewMode(m); saveViewPref('scale.view.prompts', m) }}
            labels={{ list: '分栏', grid: '卡片', table: '表格' }}
            testId="prompts-view-toggle"
          />
          {onNavigate ? (
            <button type="button" class="btn btn-soft btn-sm" data-testid="prompts-open-learning-btn" onClick={() => onNavigate('settings', 'learning-prompts')}>
              <Icon name="sparkles" size={13} /><span>沉淀精选</span>
            </button>
          ) : null}
          <button type="button" class="btn btn-primary btn-sm" data-testid="prompt-create-btn" onClick={() => { setEditing({}); setDrawerOpen(true) }}>
            <Icon name="plus" size={13} /><span>新建自定义模板</span>
          </button>
        </div>
      </div>
      {viewMode === 'list' ? (
        <div class="prompt-shell" data-testid="prompts-split-view">
          <PromptSidebar
            items={paged.items} selectedId={selected?.id ?? null} search={search} tag={tag} tags={allTags} busy={busy}
            onSearch={v => { setSearch(v); setPage(1) }} onTag={v => { setTag(v); setPage(1) }} onSelect={(it) => { setSelectedId(it.id); setVarValues({}) }}
            onToggleFavorite={it => void onRunAction('toggle_prompt_favorite', { promptId: it.id, favorite: !it.favorite }, it.favorite ? '已取消收藏' : '已收藏模板')}
          />
          <PromptDetailPane
            item={selected} varValues={varValues} busy={busy} hasSession={Boolean(defaultSession)}
            onVarChange={(k, v) => setVarValues(prev => ({ ...prev, [k]: v }))}
            onCopy={(text) => {
              void copyToClipboard(text).then(ok => onToast(ok ? '已复制完整 Prompt 到剪贴板' : 'Prompt 已就绪', 'ok'))
              if (selected) {
                void onRunAction('record_prompt_usage', { promptId: selected.id, event: 'copy' }).catch(() => {})
              }
            }}
            onDispatch={(text) => {
              if (!defaultSession) return
              void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已派发至会话 ${defaultSession.name}`)
              if (selected) {
                void onRunAction('record_prompt_usage', { promptId: selected.id, event: 'dispatch' }).catch(() => {})
              }
            }}
            onFork={it => void onRunAction('fork_builtin_prompt', { builtinId: it.id, scope: 'project' }, `已派生到当前项目库：${it.title}`)}
            onEdit={it => { setEditing(it); setDrawerOpen(true) }}
            onDelete={it => setConfirmDeleteItem(it)}
          />
        </div>
      ) : (
        <div class="card" style={{ paddingBottom: '6px' }}>
          <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
            <input class="input" style={{ flex: '1 1 220px' }} placeholder="搜索模板名称、标签或正文…" value={search} onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }} />
            <select class="select" style={{ width: '140px' }} value={tag} onChange={e => { setTag((e.target as HTMLSelectElement).value); setPage(1) }}>
              <option value="all">全部标签</option>
              {allTags.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          {paged.items.length === 0 ? (
            <div class="row-sub" style={{ padding: '12px' }}>未找到匹配的 Prompt 模板</div>
          ) : viewMode === 'grid' ? (
            <div class="item-grid" data-testid="prompts-grid-view">
              {paged.items.map(item => (
                <div key={item.id} class={`item-card ${selected?.id === item.id ? 'selected' : ''}`} onClick={() => { setSelectedId(item.id); setViewMode('list') }}>
                  <div>
                    <div class="item-card-head">
                      <span class="item-card-title">{item.title}</span>
                      <button type="button" class="btn btn-ghost btn-sm" onClick={e => { e.stopPropagation(); void onRunAction('toggle_prompt_favorite', { promptId: item.id, favorite: !item.favorite }, item.favorite ? '已取消收藏' : '已收藏模板') }}>
                        <Icon name="star" size={12} />
                      </button>
                    </div>
                    <div class="item-card-meta" style={{ marginTop: '6px' }}>
                      <span class="pill pill-accent">{PROMPT_DOMAIN_LABELS[item.domain] ?? item.domain}</span>
                      <span class="meta-kind">{PROMPT_SOURCE_LABELS[item.source] ?? item.source}</span>
                      <span class="mono">{item.estimatedTime}</span>
                    </div>
                    <div class="item-card-desc" style={{ marginTop: '6px' }}>{item.description}</div>
                  </div>
                  <div class="item-card-foot">
                    <span class="row-sub mono">{item.tags.slice(0, 3).join(', ')}</span>
                    <button type="button" class="btn btn-soft btn-sm" onClick={e => { e.stopPropagation(); void copyToClipboard(item.template).then(ok => onToast(ok ? '已复制模板全文' : '已就绪', 'ok')) }}>复制</button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div class="table-wrap" data-testid="prompts-table-view">
              <table class="data-table">
                <thead><tr><th>模板名称</th><th>领域</th><th>来源</th><th>预计耗时</th><th>简介</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
                <tbody>
                  {paged.items.map(item => (
                    <tr key={item.id}>
                      <td style={{ fontWeight: 600 }}>{item.title}</td>
                      <td><span class="meta-kind">{PROMPT_DOMAIN_LABELS[item.domain] ?? item.domain}</span></td>
                      <td class="row-sub">{PROMPT_SOURCE_LABELS[item.source] ?? item.source}</td>
                      <td class="mono">{item.estimatedTime}</td>
                      <td class="cell-desc" title={item.description}>{item.description}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" class="btn btn-soft btn-sm" onClick={() => { setSelectedId(item.id); setViewMode('list') }}>打开</button>
                          <button type="button" class="btn btn-ghost btn-sm" onClick={() => void copyToClipboard(item.template).then(ok => onToast(ok ? '已复制模板全文' : '已就绪', 'ok'))}>复制</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <PaginationBar
        page={paged.page}
        pageSize={paged.pageSize}
        total={paged.total}
        onPageChange={setPage}
        onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref('scale.pageSize.prompts', String(n)) }}
        testId="prompts-pagination"
        unitLabel="个模板"
      />
      <PstackWorkbench
        busy={busy}
        hasSession={Boolean(defaultSession)}
        onRunAction={onRunAction}
        onCopyText={text => void copyToClipboard(text).then(ok => onToast(ok ? '已复制完整 Prompt 到剪贴板' : 'Prompt 已就绪', 'ok'))}
        onDispatchText={text => defaultSession && void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已派发至会话 ${defaultSession.name}`)}
        onToast={onToast}
      />
      {drawerOpen ? <CustomPromptDrawer key={editing?.id ?? 'new'} open={drawerOpen} editing={editing} busy={busy} onClose={() => setDrawerOpen(false)} onSave={p => void handleSaveCustom(p)} /> : null}
      <ConfirmDialog
        open={Boolean(confirmDeleteItem)}
        title="删除自定义模板"
        message={`确认删除提示词模板「${confirmDeleteItem?.title ?? ''}」？删除后无法撤销。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="prompt-delete-confirm"
        onCancel={() => setConfirmDeleteItem(null)}
        onConfirm={() => {
          if (!confirmDeleteItem) return
          const target = confirmDeleteItem
          setConfirmDeleteItem(null)
          void onRunAction('delete_custom_prompt', { promptId: target.id, scope: target.source === 'global' ? 'global' : 'project' }, '已删除自定义模板')
        }}
      />
    </>
  )
}
