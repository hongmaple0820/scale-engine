import { useEffect, useMemo, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { DiffViewer } from '../components/DiffViewer'
import { Drawer } from '../components/Drawer'
import { PaginationBar } from '../components/PaginationBar'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AppActionResponse,
  CustomRuleEntry,
  EvolutionCandidate,
  GovernanceSubTab,
  ReviewDecision,
  RuleSeverity,
  StudioAppState,
} from '../types'
import { AgentsSubView, WorkspaceSubView } from './GovernanceSubViews'

interface GovernanceViewProps {
  state: StudioAppState
  subTab: GovernanceSubTab
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** 治理进化领域视图：规范中心、L3 Diff 进化审核、多平台插件与项目工作区发布。 */
export function GovernanceView({ state, subTab, busy, onRunAction }: GovernanceViewProps) {
  if (subTab === 'agents') {
    return <AgentsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'workspace') {
    return <WorkspaceSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'evolution') {
    return <EvolutionSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  return <StandardsSubView state={state} busy={busy} onRunAction={onRunAction} />
}

interface SubViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

const SEVERITY_LABELS: Record<string, string> = {
  block: '强阻断',
  warn: '告警',
  off: '已停用',
}

const EVO_STATUS_LABELS: Record<string, string> = {
  'pending-review': '待审核',
  approved: '已采纳',
  shadow: '影子试跑',
  rejected: '已驳回',
}

function StandardsSubView({ state, busy, onRunAction }: SubViewProps) {
  const [innerTab, setInnerTab] = useState<'gates' | 'custom' | 'local' | 'constitution'>('gates')
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.standards', ['list', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)
  const [editingRule, setEditingRule] = useState<Partial<CustomRuleEntry> | null>(null)
  const [ruleId, setRuleId] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('craftsmanship')
  const [severity, setSeverity] = useState<RuleSeverity>('block')
  const [guidance, setGuidance] = useState('')
  const [pattern, setPattern] = useState('')
  const [confirmDeleteRule, setConfirmDeleteRule] = useState<CustomRuleEntry | null>(null)
  const [localMd, setLocalMd] = useState(state.standards.custom.localMarkdown)
  const [selectedDocId, setSelectedDocId] = useState('constitution')

  useEffect(() => {
    setLocalMd(state.standards.custom.localMarkdown)
  }, [state.standards.custom.localMarkdown, state.standards.custom.localMarkdownPath])

  const q = search.trim().toLowerCase()
  const filteredGates = useMemo(() => (
    q
      ? state.standards.builtinGates.filter(g => `${g.id} ${g.title} ${g.stage}`.toLowerCase().includes(q))
      : state.standards.builtinGates
  ), [state.standards.builtinGates, q])
  const pagedGates = useMemo(() => paginateItems(filteredGates, page, pageSize), [filteredGates, page, pageSize])

  const filteredCustom = useMemo(() => (
    q
      ? state.standards.custom.customRules.filter(r => `${r.id} ${r.title} ${r.category} ${r.guidance}`.toLowerCase().includes(q))
      : state.standards.custom.customRules
  ), [state.standards.custom.customRules, q])
  const pagedCustom = useMemo(() => paginateItems(filteredCustom, page, pageSize), [filteredCustom, page, pageSize])

  const openRuleDrawer = (rule?: CustomRuleEntry) => {
    setRuleId(rule?.id ?? '')
    setTitle(rule?.title ?? '')
    setCategory(rule?.category ?? 'craftsmanship')
    setSeverity(rule?.severity ?? 'block')
    setGuidance(rule?.guidance ?? '')
    setPattern(rule?.pattern ?? '')
    setEditingRule(rule ?? {})
  }

  const submitRule = async () => {
    if (!ruleId.trim() || !title.trim() || !guidance.trim()) return
    const res = await onRunAction('save_custom_rule', {
      ruleId: ruleId.trim(),
      title: title.trim(),
      category: category.trim() || 'custom',
      severity,
      guidance: guidance.trim(),
      ...(pattern.trim() ? { pattern: pattern.trim() } : {}),
    }, '自定义规则已保存并同步全平台')
    if (res.ok !== false) setEditingRule(null)
  }

  const activeDoc = selectedDocId === 'constitution'
    ? { title: 'SCALE 全局工程宪法', path: state.standards.constitution.path, content: state.standards.constitution.content }
    : (() => {
        const mod = state.standards.modules.find(m => m.id === selectedDocId) ?? state.standards.modules[0]
        return mod ? { title: mod.fileName, path: mod.id, content: mod.content } : { title: '宪法', path: '', content: '' }
      })()

  return (
    <>
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="seg">
          {([
            ['gates', `内置门禁 (${state.standards.builtinGates.length})`],
            ['custom', `自定义规则 (${state.standards.customRulesCount})`],
            ['local', '个人规范'],
            ['constitution', '全局宪法'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" class="seg-btn" data-active={innerTab === id ? 'true' : 'false'} onClick={() => { setInnerTab(id); setPage(1) }}>
              {label}
            </button>
          ))}
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          {innerTab === 'gates' || innerTab === 'custom' ? (
            <>
              <input
                class="input"
                style={{ width: '190px' }}
                placeholder="筛选规则名称或 ID…"
                value={search}
                onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }}
              />
              <ViewModeToggle
                value={viewMode}
                modes={['list', 'table']}
                onChange={m => { setViewMode(m); saveViewPref('scale.view.standards', m) }}
                testId="standards-view-toggle"
              />
            </>
          ) : null}
          <button type="button" class="btn btn-primary btn-sm" onClick={() => openRuleDrawer()}>+ 新建规则</button>
        </div>
      </div>

      {innerTab === 'gates' ? (
        <div class="card" style={{ paddingBottom: '6px' }}>
          <div class="card-head"><h3 class="card-title">{`内置拦截与编码门禁 (${filteredGates.length})`}</h3></div>
          {pagedGates.items.length === 0 ? (
            <div class="row-card"><span class="row-sub">未找到匹配的内置门禁</span></div>
          ) : viewMode === 'table' ? (
            <div class="table-wrap" data-testid="standards-gates-table">
              <table class="data-table">
                <thead><tr><th>门禁名称</th><th>阶段</th><th>级别</th><th>标识</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
                <tbody>
                  {pagedGates.items.map(gate => (
                    <tr key={gate.id}>
                      <td style={{ fontWeight: 600 }}>{gate.title}</td>
                      <td class="mono">{gate.stage}</td>
                      <td><span class={`pill pill-${gate.enabled ? 'ok' : 'warn'}`}>{gate.enabled ? (SEVERITY_LABELS[gate.severity] ?? gate.severity) : '已停用'}</span></td>
                      <td class="mono">{gate.id}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button type="button" class={`btn btn-sm ${gate.enabled ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => void onRunAction('toggle_rule', { ruleId: gate.id, enabled: !gate.enabled }, `规则 ${gate.id} 已更新`)}>
                          {gate.enabled ? '停用' : '启用'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list" data-testid="standards-gates-list">
              {pagedGates.items.map(gate => (
                <div key={gate.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span>{gate.title}</span>
                      <span class={`pill pill-${gate.enabled ? 'ok' : 'warn'}`}>{gate.enabled ? (SEVERITY_LABELS[gate.severity] ?? gate.severity) : '已停用'}</span>
                      <span class="meta-kind mono">{gate.stage}</span>
                    </div>
                    <div class="row-sub mono">{gate.id}</div>
                  </div>
                  <button
                    type="button"
                    class={`btn btn-sm ${gate.enabled ? 'btn-ghost' : 'btn-primary'}`}
                    disabled={busy}
                    onClick={() => void onRunAction('toggle_rule', { ruleId: gate.id, enabled: !gate.enabled }, `规则 ${gate.id} 已更新`)}
                  >
                    {gate.enabled ? '停用' : '启用'}
                  </button>
                </div>
              ))}
            </div>
          )}
          <PaginationBar
            page={pagedGates.page}
            pageSize={pagedGates.pageSize}
            total={pagedGates.total}
            onPageChange={setPage}
            onPageSizeChange={n => { setPageSize(n); setPage(1) }}
            pageSizeOptions={[12, 24, 48]}
            testId="standards-gates-pagination"
            unitLabel="条门禁"
          />
        </div>
      ) : null}

      {innerTab === 'custom' ? (
        <div class="card" style={{ paddingBottom: '6px' }}>
          <div class="card-head">
            <h3 class="card-title">{`用户自定义规则 (${filteredCustom.length})`}</h3>
            <span class="row-sub mono">{state.standards.custom.dir}</span>
          </div>
          {pagedCustom.items.length === 0 ? (
            <div class="row-card"><span class="row-sub">暂无自定义规则</span></div>
          ) : viewMode === 'table' ? (
            <div class="table-wrap" data-testid="standards-custom-table">
              <table class="data-table">
                <thead><tr><th>规则名称</th><th>分类</th><th>级别</th><th>正文</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
                <tbody>
                  {pagedCustom.items.map(rule => (
                    <tr key={rule.id}>
                      <td style={{ fontWeight: 600 }}>{rule.title}</td>
                      <td class="row-sub">{rule.category}</td>
                      <td><span class={`pill pill-${rule.enabled ? 'ok' : 'warn'}`}>{rule.enabled ? (SEVERITY_LABELS[rule.severity] ?? rule.severity) : '已停用'}</span></td>
                      <td class="cell-desc" title={rule.guidance}>{rule.guidance}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" class="btn btn-ghost btn-sm" onClick={() => openRuleDrawer(rule)}>编辑</button>
                          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('toggle_rule', { ruleId: rule.id, enabled: !rule.enabled }, `规则 ${rule.id} 状态已更新`)}>{rule.enabled ? '停用' : '启用'}</button>
                          <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => setConfirmDeleteRule(rule)}>删除</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list" data-testid="standards-custom-list">
              {pagedCustom.items.map(rule => (
                <div key={rule.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span>{rule.title}</span>
                      <span class={`pill pill-${rule.enabled ? 'ok' : 'warn'}`}>{rule.enabled ? (SEVERITY_LABELS[rule.severity] ?? rule.severity) : '已停用'}</span>
                      <span class="meta-kind">{rule.category}</span>
                    </div>
                    <div class="row-sub">{rule.guidance}</div>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => openRuleDrawer(rule)}>编辑</button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      disabled={busy}
                      onClick={() => void onRunAction('toggle_rule', { ruleId: rule.id, enabled: !rule.enabled }, `规则 ${rule.id} 状态已更新`)}
                    >
                      {rule.enabled ? '停用' : '启用'}
                    </button>
                    <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => setConfirmDeleteRule(rule)}>删除</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <PaginationBar
            page={pagedCustom.page}
            pageSize={pagedCustom.pageSize}
            total={pagedCustom.total}
            onPageChange={setPage}
            onPageSizeChange={n => { setPageSize(n); setPage(1) }}
            pageSizeOptions={[12, 24, 48]}
            testId="standards-custom-pagination"
            unitLabel="条规则"
          />
        </div>
      ) : null}

      {innerTab === 'local' ? (
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">个人工程规范（rules.local.md）</h3>
            <span class="row-sub mono">{state.standards.custom.localMarkdownPath}</span>
          </div>
          <textarea class="textarea" style={{ minHeight: '240px' }} value={localMd} onInput={e => setLocalMd((e.target as HTMLTextAreaElement).value)} />
          <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '10px' }}>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void onRunAction('save_local_markdown', { content: localMd }, '个人规范已保存并全平台同步')}>
              保存并全平台同步
            </button>
          </div>
        </div>
      ) : null}

      {innerTab === 'constitution' ? (
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">{activeDoc.title}</h3>
            <select class="select" style={{ maxWidth: '240px' }} value={selectedDocId} onChange={e => setSelectedDocId((e.target as HTMLSelectElement).value)}>
              <option value="constitution">总纲 · AGENTS.md</option>
              {state.standards.modules.map(m => <option key={m.id} value={m.id}>{m.fileName}</option>)}
            </select>
          </div>
          <pre class="row-card mono" style={{ margin: 0, whiteSpace: 'pre-wrap', maxHeight: '380px', overflow: 'auto' }}>{activeDoc.content}</pre>
        </div>
      ) : null}

      <Drawer
        open={Boolean(editingRule)}
        title={editingRule?.id ? `编辑规则 · ${editingRule.id}` : '新建自定义规范规则'}
        onClose={() => setEditingRule(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingRule(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void submitRule()}>保存并同步</button>
          </>
        )}
      >
        <div class="field">
          <span class="field-label">规则 ID</span>
          <input class="input" value={ruleId} disabled={Boolean(editingRule?.id)} placeholder="custom-no-console" onInput={e => setRuleId((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">标题</span>
          <input class="input" value={title} placeholder="生产代码禁止遗留调试日志" onInput={e => setTitle((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">分类 / 级别</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input class="input" value={category} onInput={e => setCategory((e.target as HTMLInputElement).value)} />
            <select class="select" style={{ width: '140px' }} value={severity} onChange={e => setSeverity((e.target as HTMLSelectElement).value as RuleSeverity)}>
              <option value="block">block</option>
              <option value="warn">warn</option>
              <option value="off">off</option>
            </select>
          </div>
        </div>
        <div class="field">
          <span class="field-label">规则正文（注入全平台 Prompt）</span>
          <textarea class="textarea" value={guidance} onInput={e => setGuidance((e.target as HTMLTextAreaElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">正则拦截表达式（可选）</span>
          <input class="input mono" value={pattern} placeholder="console\\.log\\(" onInput={e => setPattern((e.target as HTMLInputElement).value)} />
        </div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmDeleteRule)}
        title="删除自定义规则"
        message={`确认删除规则「${confirmDeleteRule?.title ?? ''}」(${confirmDeleteRule?.id ?? ''})？删除后将从所有已同步宿主中移除。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="standards-delete-confirm"
        onCancel={() => setConfirmDeleteRule(null)}
        onConfirm={() => {
          if (!confirmDeleteRule) return
          const target = confirmDeleteRule
          setConfirmDeleteRule(null)
          void onRunAction('delete_custom_rule', { ruleId: target.id }, `规则 ${target.id} 已删除`)
        }}
      />
    </>
  )
}

function EvolutionSubView({ state, busy, onRunAction }: SubViewProps) {
  const [filter, setFilter] = useState<'pending-review' | 'all' | 'approved' | 'shadow' | 'rejected'>('pending-review')
  const [candPage, setCandPage] = useState(1)
  const [auditPage, setAuditPage] = useState(1)
  const [reviewing, setReviewing] = useState<EvolutionCandidate | null>(null)
  const [editedText, setEditedText] = useState('')
  const [proposing, setProposing] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newCat, setNewCat] = useState('craftsmanship')
  const [newSev, setNewSev] = useState<'block' | 'warn'>('block')
  const [newText, setNewText] = useState('')
  const [confirmRollback, setConfirmRollback] = useState<{ auditId: string; label: string } | null>(null)

  const list = useMemo(
    () => (filter === 'all' ? state.evolution.candidates : state.evolution.candidates.filter(c => c.status === filter)),
    [state.evolution.candidates, filter],
  )
  const pagedCands = useMemo(() => paginateItems(list, candPage, 10), [list, candPage])
  const pagedAudits = useMemo(() => paginateItems(state.evolution.audits, auditPage, 10), [state.evolution.audits, auditPage])

  const submitReview = async (decision: ReviewDecision) => {
    if (!reviewing) return
    const target = reviewing
    setReviewing(null)
    await onRunAction('review_candidate', {
      candidateId: target.id,
      decision,
      ...(editedText.trim() !== target.proposedRuleText.trim() ? { editedText: editedText.trim() } : {}),
    }, '审核结论已生效并同步')
  }

  const submitPropose = async () => {
    if (!newTitle.trim() || !newText.trim()) return
    setProposing(false)
    await onRunAction('propose_candidate', {
      title: newTitle.trim(),
      category: newCat.trim() || 'custom',
      severity: newSev,
      guidance: newText.trim(),
    }, '已提交进化候选规范')
    setNewTitle('')
    setNewText('')
  }

  return (
    <>
      <div class="toolbar">
        <div class="seg">
          {([
            ['pending-review', '待审核'],
            ['all', '全部'],
            ['approved', '已采纳'],
            ['shadow', '影子试跑'],
            ['rejected', '已驳回'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" class="seg-btn" data-active={filter === id ? 'true' : 'false'} onClick={() => { setFilter(id); setCandPage(1) }}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" class="btn btn-primary btn-sm" onClick={() => setProposing(true)}>+ 提交规范提议</button>
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head"><h3 class="card-title">{`进化候选队列 (${list.length})`}</h3></div>
        <div class="list">
          {pagedCands.items.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前筛选下无候选规则</span></div>
          ) : pagedCands.items.map(cand => (
            <div key={cand.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span>{cand.title}</span>
                  <span class={`pill pill-${cand.status === 'approved' ? 'ok' : cand.status === 'rejected' ? 'error' : 'warn'}`}>{EVO_STATUS_LABELS[cand.status] ?? cand.status}</span>
                  <span class="row-sub num">{`命中 ${cand.hitCount} 次`}</span>
                </div>
                <div class="row-sub">{cand.proposedRuleText}</div>
              </div>
              {cand.status === 'pending-review' || cand.status === 'shadow' ? (
                <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setReviewing(cand); setEditedText(cand.proposedRuleText) }}>
                  Diff 审核
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {list.length > 10 ? (
          <PaginationBar page={pagedCands.page} pageSize={10} total={pagedCands.total} onPageChange={setCandPage} onPageSizeChange={() => {}} pageSizeOptions={[10]} testId="evolution-cands-pagination" unitLabel="条候选" />
        ) : null}
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head"><h3 class="card-title">审核历史与回滚</h3></div>
        <div class="list">
          {pagedAudits.items.length === 0 ? (
            <div class="row-card"><span class="row-sub">暂无审核快照</span></div>
          ) : pagedAudits.items.map(item => (
            <div key={item.auditId} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="mono">{item.candidateId ?? item.auditId}</span>
                  <span class="meta-kind">{item.decision ?? item.action}</span>
                </div>
                <div class="row-sub">{`${new Date(item.timestamp).toLocaleString()} · ${item.reviewer} · ${item.rationale}`}</div>
              </div>
              {item.action === 'review' && item.decision !== 'reject' ? (
                <button
                  type="button"
                  class="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={() => setConfirmRollback({ auditId: item.auditId, label: item.candidateId ?? item.auditId })}
                >
                  回滚
                </button>
              ) : null}
            </div>
          ))}
        </div>
        {state.evolution.audits.length > 10 ? (
          <PaginationBar page={pagedAudits.page} pageSize={10} total={pagedAudits.total} onPageChange={setAuditPage} onPageSizeChange={() => {}} pageSizeOptions={[10]} testId="evolution-audits-pagination" unitLabel="条快照" />
        ) : null}
      </div>

      <ConfirmDialog
        open={Boolean(confirmRollback)}
        title="确认回滚规范快照"
        message={`确认回滚「${confirmRollback?.label ?? ''}」的变更？回滚将恢复至该次审核生效前的规范状态并重新同步。`}
        confirmLabel="确认回滚"
        danger
        busy={busy}
        testId="evolution-rollback-confirm"
        onCancel={() => setConfirmRollback(null)}
        onConfirm={() => {
          if (!confirmRollback) return
          const id = confirmRollback.auditId
          setConfirmRollback(null)
          void onRunAction('rollback_evolution', { auditId: id }, '已回滚至变更前快照')
        }}
      />

      <Drawer
        open={Boolean(reviewing)}
        title={`L3 人工 Diff 审核 · ${reviewing?.title ?? ''}`}
        onClose={() => setReviewing(null)}
        footer={reviewing ? (
          <>
            <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void submitReview('reject')}>驳回</button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void submitReview('shadow')}>影子试跑</button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void submitReview(editedText.trim() !== reviewing.proposedRuleText.trim() ? 'edit-approve' : 'approve')}
            >
              {editedText.trim() !== reviewing.proposedRuleText.trim() ? '修订并入库' : '采纳生效'}
            </button>
          </>
        ) : null}
      >
        {reviewing ? (
          <>
            <div class="field">
              <span class="field-label">修订规范正文（可直接修改后比对）</span>
              <textarea class="textarea" value={editedText} onInput={e => setEditedText((e.target as HTMLTextAreaElement).value)} />
            </div>
            <div class="field">
              <span class="field-label">变更前后 Diff 对比</span>
              <DiffViewer beforeText={reviewing.proposedRuleText} afterText={editedText} />
            </div>
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={proposing}
        title="提交规范进化提议"
        onClose={() => setProposing(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setProposing(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void submitPropose()}>提交入队</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">标题</span><input class="input" value={newTitle} onInput={e => setNewTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field">
          <span class="field-label">分类与级别</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input class="input" value={newCat} onInput={e => setNewCat((e.target as HTMLInputElement).value)} />
            <select class="select" style={{ width: '130px' }} value={newSev} onChange={e => setNewSev((e.target as HTMLSelectElement).value as 'block' | 'warn')}>
              <option value="block">block</option>
              <option value="warn">warn</option>
            </select>
          </div>
        </div>
        <div class="field"><span class="field-label">建议规则正文</span><textarea class="textarea" value={newText} onInput={e => setNewText((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>
    </>
  )
}
