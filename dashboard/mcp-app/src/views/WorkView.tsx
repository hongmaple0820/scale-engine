import { useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { PaginationBar } from '../components/PaginationBar'
import { TopologyGraph } from '../components/TopologyGraph'
import { UniversalFilePreview } from '../components/UniversalFilePreview'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type { AgentOsTaskItem, AppActionResponse, StudioAppState, WorkflowArtifactItem, WorkSubTab } from '../types'

interface WorkViewProps {
  state: StudioAppState
  subTab: WorkSubTab
  busy: boolean
  onOpenShield?: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}

const ARTIFACT_TYPES = ['Need', 'Insight', 'Spec', 'Plan', 'TestPlan', 'Task', 'Change', 'Evidence', 'Defect', 'Lesson', 'Release'] as const

/** 任务编排领域完全体：Artifact FSM 状态流转、AgentOS 任务全生命周期、多会话与拓扑视图。 */
export function WorkView({ state, subTab, busy, onOpenShield, onRunAction, onToast }: WorkViewProps) {
  if (subTab === 'agentos') {
    return <AgentOsTasksSubView state={state} busy={busy} onOpenShield={onOpenShield} onRunAction={onRunAction} />
  }
  if (subTab === 'topology') {
    return <TopologySubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  return <ArtifactsSubView state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
}

interface SubProps {
  state: StudioAppState
  busy: boolean
  onOpenShield?: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}

function ArtifactDetailDrawer({
  detailArt,
  linkedDoc,
  busy,
  onClose,
  onTransition,
  onToast,
}: {
  detailArt: WorkflowArtifactItem | null
  linkedDoc: { path: string; content: string; kind?: string } | null
  busy: boolean
  onClose: () => void
  onTransition: (id: string, tx: string) => void
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}) {
  return (
    <Drawer
      open={Boolean(detailArt)}
      title={detailArt ? `${detailArt.type} · ${detailArt.title}` : ''}
      onClose={onClose}
      footer={detailArt ? (
        <>
          {detailArt.availableTransitions.map(tx => (
            <button key={tx} type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => onTransition(detailArt.id, tx)}>
              {tx}
            </button>
          ))}
          <button type="button" class="btn btn-primary btn-sm" onClick={onClose}>完成</button>
        </>
      ) : null}
    >
      {detailArt ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div class="row-actions">
            <span class="pill pill-accent">{detailArt.type}</span>
            <span class="pill pill-ok">{detailArt.status}</span>
            <span class="pill pill-neutral num">{`v${detailArt.version}`}</span>
            {detailArt.tags?.map(t => <span key={t} class="pill pill-neutral">{t}</span>)}
          </div>
          {detailArt.contentRef ? <div class="mono">{`关联文档: ${detailArt.contentRef}`}</div> : null}
          {linkedDoc ? (
            <UniversalFilePreview
              path={linkedDoc.path}
              content={linkedDoc.content}
              kind={linkedDoc.kind}
              testId="artifact-linked-doc-preview"
              onToast={onToast}
            />
          ) : null}
          {detailArt.payload && Object.keys(detailArt.payload).length > 0 ? (
            <div>
              <div class="field-label" style={{ marginBottom: '6px' }}>结构化 Payload</div>
              <UniversalFilePreview
                path={`${detailArt.id}.json`}
                content={JSON.stringify(detailArt.payload, null, 2)}
                kind="json"
                testId="artifact-payload-preview"
                onToast={onToast}
              />
            </div>
          ) : null}
          {detailArt.statusHistory && detailArt.statusHistory.length > 0 ? (
            <div class="card" style={{ padding: '10px 12px' }}>
              <div class="field-label" style={{ marginBottom: '6px' }}>状态迁徙历史</div>
              <div class="list">
                {detailArt.statusHistory.map((h, idx) => (
                  <div key={idx} class="row-sub mono">{`${h.from} -> ${h.to}${h.reason ? ` (${h.reason})` : ''}`}</div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </Drawer>
  )
}

function CreateArtifactDrawer({
  open,
  artifactType,
  title,
  objective,
  busy,
  onClose,
  onType,
  onTitle,
  onObjective,
  onSubmit,
}: {
  open: boolean
  artifactType: string
  title: string
  objective: string
  busy: boolean
  onClose: () => void
  onType: (v: string) => void
  onTitle: (v: string) => void
  onObjective: (v: string) => void
  onSubmit: () => void
}) {
  return (
    <Drawer
      open={open}
      title="新建工作流 Artifact"
      onClose={onClose}
      footer={(
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" class="btn btn-primary" disabled={busy || !title.trim()} onClick={onSubmit}>创建</button>
        </>
      )}
    >
      <div class="field">
        <span class="field-label">产物类型</span>
        <select class="select" value={artifactType} onChange={e => onType((e.target as HTMLSelectElement).value)}>
          {ARTIFACT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div class="field"><span class="field-label">标题</span><input class="input" value={title} onInput={e => onTitle((e.target as HTMLInputElement).value)} /></div>
      <div class="field"><span class="field-label">目标描述（可选）</span><textarea class="textarea" value={objective} onInput={e => onObjective((e.target as HTMLTextAreaElement).value)} /></div>
    </Drawer>
  )
}

interface ArtifactListCardProps {
  artifacts: WorkflowArtifactItem[]
  busy: boolean
  onOpenDetail: (art: WorkflowArtifactItem) => void
  onTransition: (id: string, targetStatus: string) => void
}

function ArtifactListCard({ artifacts, busy, onOpenDetail, onTransition }: ArtifactListCardProps) {
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.artifacts', ['grid', 'list', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(24)
  const paged = useMemo(() => paginateItems(artifacts, page, pageSize), [artifacts, page, pageSize])

  return (
    <div class="card" style={{ paddingBottom: '6px' }}>
      <div class="card-head">
        <h3 class="card-title">{`Artifact 状态机列表 (${artifacts.length})`}</h3>
        <ViewModeToggle value={viewMode} onChange={m => { setViewMode(m); saveViewPref('scale.view.artifacts', m) }} testId="artifacts-view-toggle" />
      </div>
      {paged.items.length === 0 ? (
        <div class="row-card"><span class="row-sub">当前暂无工作流产物，可点击右上角新建</span></div>
      ) : viewMode === 'grid' ? (
        <div class="item-grid">
          {paged.items.map(art => (
            <div key={art.id} class="item-card">
              <div>
                <div class="item-card-meta">
                  <span class="pill pill-accent">{art.type}</span>
                  <span class="pill pill-ok">{art.status}</span>
                  <span class="mono">{`v${art.version}`}</span>
                </div>
                <div class="item-card-title" style={{ marginTop: '6px' }}>{art.title}</div>
                <div class="row-sub mono" style={{ marginTop: '4px' }}>{art.id}</div>
              </div>
              <div class="item-card-foot">
                <button type="button" class="btn btn-soft btn-sm" data-testid="artifact-detail-btn" disabled={busy} onClick={() => onOpenDetail(art)}>详情预览</button>
                <div class="row-actions">
                  {art.availableTransitions.slice(0, 2).map(tx => (
                    <button key={tx} type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onTransition(art.id, tx)}>{tx}</button>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'table' ? (
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>类型</th><th>标题</th><th>状态</th><th>版本</th><th>ID</th><th style={{ textAlign: 'right' }}>操作</th></tr>
            </thead>
            <tbody>
              {paged.items.map(art => (
                <tr key={art.id}>
                  <td><span class="pill pill-accent">{art.type}</span></td>
                  <td style={{ fontWeight: 600 }}>{art.title}</td>
                  <td><span class="pill pill-ok">{art.status}</span></td>
                  <td class="mono num">{`v${art.version}`}</td>
                  <td class="mono">{art.id}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" class="btn btn-soft btn-sm" data-testid="artifact-detail-btn" disabled={busy} onClick={() => onOpenDetail(art)}>详情</button>
                      {art.availableTransitions.slice(0, 2).map(tx => (
                        <button key={tx} type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onTransition(art.id, tx)}>{tx}</button>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div class="list">
          {paged.items.map(art => (
            <div key={art.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="pill pill-accent">{art.type}</span>
                  <span>{art.title}</span>
                  <span class="pill pill-ok">{art.status}</span>
                </div>
                <div class="row-sub mono">{`${art.id} · v${art.version}`}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-soft btn-sm" data-testid="artifact-detail-btn" disabled={busy} onClick={() => onOpenDetail(art)}>详情预览</button>
                {art.availableTransitions.slice(0, 3).map(tx => (
                  <button key={tx} type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onTransition(art.id, tx)}>{tx}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <PaginationBar page={paged.page} pageSize={paged.pageSize} total={paged.total} onPageChange={setPage} onPageSizeChange={n => { setPageSize(n); setPage(1) }} testId="artifacts-pagination" unitLabel="个产物" />
    </div>
  )
}

/** 产物状态机子视图，支持类型过滤、创建、详情富文本预览与状态流转。 */
export function ArtifactsSubView({ state, busy, onRunAction, onToast }: SubProps) {
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [detailArt, setDetailArt] = useState<WorkflowArtifactItem | null>(null)
  const [linkedDoc, setLinkedDoc] = useState<{ path: string; content: string; kind?: string } | null>(null)
  const [artifactType, setArtifactType] = useState<string>('Task')
  const [title, setTitle] = useState('')
  const [objective, setObjective] = useState('')

  const wf = state.workflow
  const filtered = typeFilter === 'all' ? wf.artifacts : wf.artifacts.filter(a => a.type === typeFilter)

  const openArtifactDetail = async (art: WorkflowArtifactItem) => {
    setDetailArt(art)
    setLinkedDoc(null)
    if (!art.contentRef?.trim()) return
    const res = await onRunAction('read_document', { docPath: art.contentRef.trim() })
    if (res.document?.content !== undefined) {
      setLinkedDoc({ path: res.document.path, content: res.document.content, kind: res.document.kind })
    }
  }

  const submitCreate = async () => {
    if (!title.trim()) return
    setDrawerOpen(false)
    const input = { artifactType, title: title.trim(), ...(objective.trim() ? { objective: objective.trim() } : {}) }
    await onRunAction('create_artifact', input, 'Artifact 已创建')
    setTitle('')
    setObjective('')
  }

  const handleTransition = (id: string, tx: string) =>
    void onRunAction('transition_artifact', { artifactId: id, targetStatus: tx }, `${id} -> ${tx}`)

  return (
    <>
      <div class="kpi-grid">
        <div class="kpi"><span class="kpi-label">工作流产物数</span><span class="kpi-val">{String(wf.artifacts.length)}</span><span class="row-sub num">{`总事件 ${state.eventCount}`}</span></div>
        <div class="kpi"><span class="kpi-label">AgentOS 活跃任务</span><span class="kpi-val">{String(wf.taskCounts.running)}</span><span class="row-sub num">{`总任务 ${wf.taskCounts.total}`}</span></div>
        <div class="kpi"><span class="kpi-label">多会话文件重叠风险</span><span class="kpi-val">{String(wf.coordination.fileOverlaps.length)}</span><span class="row-sub num">{`活跃会话 ${wf.coordination.activeSessions}`}</span></div>
      </div>

      <div class="toolbar">
        <select class="select" style={{ width: '160px' }} value={typeFilter} onChange={e => setTypeFilter((e.target as HTMLSelectElement).value)}>
          <option value="all">全部产物类型</option>
          {ARTIFACT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
        </select>
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => setDrawerOpen(true)}>+ 新建 Artifact</button>
      </div>

      <ArtifactListCard artifacts={filtered} busy={busy} onOpenDetail={art => void openArtifactDetail(art)} onTransition={handleTransition} />

      <ArtifactDetailDrawer
        detailArt={detailArt}
        linkedDoc={linkedDoc}
        busy={busy}
        onClose={() => setDetailArt(null)}
        onTransition={(id, tx) => { setDetailArt(null); handleTransition(id, tx) }}
        onToast={onToast}
      />

      <CreateArtifactDrawer
        open={drawerOpen} artifactType={artifactType} title={title} objective={objective} busy={busy}
        onClose={() => setDrawerOpen(false)} onType={setArtifactType} onTitle={setTitle} onObjective={setObjective}
        onSubmit={() => void submitCreate()}
      />
    </>
  )
}

function isFailedOrBlockedTask(status: string): boolean {
  return status === 'blocked' || status === 'failed' || status === 'cancelled'
}

/** AgentOS 任务队列子视图，支持创建、启动、检查点/收口与阻塞跳转 Shield。 */
export function AgentOsTasksSubView({ state, busy, onOpenShield, onRunAction }: SubProps) {
  const [createOpen, setCreateOpen] = useState(false)
  const [taskName, setTaskName] = useState('')
  const [objective, setObjective] = useState('')
  const [level, setLevel] = useState<'S' | 'M' | 'L' | 'CRITICAL'>('M')
  const [mutateTarget, setMutateTarget] = useState<{ task: AgentOsTaskItem; op: 'checkpoint' | 'complete' } | null>(null)
  const [summary, setSummary] = useState('')
  const [outcome, setOutcome] = useState<'complete' | 'partial' | 'blocked'>('complete')
  const [taskViewMode, setTaskViewMode] = useState<ViewMode>(() => readViewPref('scale.view.tasks', ['grid', 'list', 'table'] as const, 'list'))
  const [taskPage, setTaskPage] = useState(1)
  const [taskPageSize, setTaskPageSize] = useState(24)

  const wf = state.workflow
  const pagedTasks = useMemo(() => paginateItems(wf.tasks, taskPage, taskPageSize), [wf.tasks, taskPage, taskPageSize])

  const submitTask = async () => {
    if (!taskName.trim()) return
    setCreateOpen(false)
    await onRunAction('create_agentos_task', {
      taskName: taskName.trim(),
      ...(objective.trim() ? { objective: objective.trim() } : {}),
      taskLevel: level,
    }, 'AgentOS 任务已创建')
    setTaskName('')
    setObjective('')
  }

  const startTask = async (taskId: string) => {
    const res = await onRunAction('mutate_agentos_task', { taskId, operation: 'start' }, `${taskId} 已启动`)
    if (!res.ok) {
      onOpenShield?.(taskId)
    }
  }

  const submitMutate = async () => {
    if (!mutateTarget) return
    const { task, op } = mutateTarget
    setMutateTarget(null)
    const res = await onRunAction('mutate_agentos_task', {
      taskId: task.taskId,
      operation: op,
      ...(summary.trim() ? { guidance: summary.trim() } : {}),
      ...(op === 'complete' ? { outcome } : {}),
    }, `任务 ${task.taskId} 已更新`)
    setSummary('')
    if (!res.ok || (op === 'complete' && outcome === 'blocked')) {
      onOpenShield?.(task.taskId)
    }
  }

  return (
    <>
      <div class="toolbar">
        <div class="row-actions">
          <span class="pill pill-neutral num">{`总数 ${wf.taskCounts.total}`}</span>
          <span class="pill pill-accent num">{`运行中 ${wf.taskCounts.running}`}</span>
          <span class="pill pill-ok num">{`已完成 ${wf.taskCounts.completed}`}</span>
          <span class="pill pill-warn num">{`阻塞 ${wf.taskCounts.blocked}`}</span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => setCreateOpen(true)}>
          + 新建 AgentOS 任务
        </button>
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head">
          <h3 class="card-title">{`AgentOS 任务生命周期队列 (${wf.tasks.length})`}</h3>
          <ViewModeToggle value={taskViewMode} onChange={m => { setTaskViewMode(m); saveViewPref('scale.view.tasks', m) }} testId="tasks-view-toggle" />
        </div>
        {pagedTasks.items.length === 0 ? (
          <div class="row-card"><span class="row-sub">当前工作区暂无 AgentOS 任务记录</span></div>
        ) : taskViewMode === 'table' ? (
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>等级</th><th>任务名</th><th>状态</th><th>任务 ID</th><th>目标</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
              <tbody>
                {pagedTasks.items.map(t => (
                  <tr key={t.taskId}>
                    <td><span class="pill pill-neutral">{t.level}</span></td>
                    <td style={{ fontWeight: 600 }}>{t.name}</td>
                    <td><span class={`pill pill-${t.status === 'completed' ? 'ok' : t.status === 'blocked' ? 'error' : 'accent'}`}>{t.status}</span></td>
                    <td class="mono">{t.taskId}</td>
                    <td class="cell-desc" title={t.objective}>{t.objective}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                        {t.status === 'created' || t.status === 'planned' ? <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void startTask(t.taskId)}>启动</button> : null}
                        {t.status !== 'completed' && t.status !== 'cancelled' ? (
                          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setSummary(''); setOutcome('complete'); setMutateTarget({ task: t, op: 'complete' }) }}>完成</button>
                        ) : null}
                        {isFailedOrBlockedTask(t.status) ? <button type="button" class="btn btn-danger btn-sm" data-testid="task-jump-shield" onClick={() => onOpenShield?.(t.taskId)}>Shield</button> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : taskViewMode === 'grid' ? (
          <div class="item-grid">
            {pagedTasks.items.map(t => (
              <div key={t.taskId} class="item-card">
                <div>
                  <div class="item-card-meta">
                    <span class="pill pill-neutral">{t.level}</span>
                    <span class={`pill pill-${t.status === 'completed' ? 'ok' : t.status === 'blocked' ? 'error' : 'accent'}`}>{t.status}</span>
                  </div>
                  <div class="item-card-title" style={{ marginTop: '6px' }}>{t.name}</div>
                  <div class="item-card-desc" style={{ marginTop: '4px' }}>{t.objective}</div>
                </div>
                <div class="item-card-foot">
                  <span class="mono">{t.taskId}</span>
                  <div class="row-actions">
                    {t.status !== 'completed' && t.status !== 'cancelled' ? (
                      <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => { setSummary(''); setOutcome('complete'); setMutateTarget({ task: t, op: 'complete' }) }}>完成</button>
                    ) : null}
                    {isFailedOrBlockedTask(t.status) ? <button type="button" class="btn btn-danger btn-sm" data-testid="task-jump-shield" onClick={() => onOpenShield?.(t.taskId)}>Shield</button> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div class="list">
            {pagedTasks.items.map(t => (
              <div key={t.taskId} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span class="pill pill-neutral">{t.level}</span>
                    <span>{t.name}</span>
                    <span class={`pill pill-${t.status === 'completed' ? 'ok' : t.status === 'blocked' ? 'error' : 'accent'}`}>{t.status}</span>
                  </div>
                  <div class="row-sub">{`${t.taskId} · ${t.objective}`}</div>
                </div>
                <div class="row-actions">
                  {t.status === 'created' || t.status === 'planned' ? <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void startTask(t.taskId)}>启动</button> : null}
                  {t.status !== 'completed' && t.status !== 'cancelled' ? (
                    <>
                      <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setSummary(''); setMutateTarget({ task: t, op: 'checkpoint' }) }}>检查点</button>
                      <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setSummary(''); setOutcome('complete'); setMutateTarget({ task: t, op: 'complete' }) }}>完成</button>
                    </>
                  ) : null}
                  {isFailedOrBlockedTask(t.status) ? <button type="button" class="btn btn-danger btn-sm" data-testid="task-jump-shield" onClick={() => onOpenShield?.(t.taskId)}>查看 Shield 拦截</button> : null}
                </div>
              </div>
            ))}
          </div>
        )}
        <PaginationBar page={pagedTasks.page} pageSize={pagedTasks.pageSize} total={pagedTasks.total} onPageChange={setTaskPage} onPageSizeChange={n => { setTaskPageSize(n); setTaskPage(1) }} testId="tasks-pagination" unitLabel="个任务" />
      </div>

      <Drawer
        open={createOpen}
        title="新建 AgentOS 任务"
        onClose={() => setCreateOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setCreateOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || !taskName.trim()} onClick={() => void submitTask()}>创建任务</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">任务名称</span><input class="input" value={taskName} onInput={e => setTaskName((e.target as HTMLInputElement).value)} /></div>
        <div class="field">
          <span class="field-label">等级</span>
          <select class="select" value={level} onChange={e => setLevel((e.target as HTMLSelectElement).value as 'S' | 'M' | 'L' | 'CRITICAL')}>
            <option value="S">S</option><option value="M">M</option><option value="L">L</option><option value="CRITICAL">CRITICAL</option>
          </select>
        </div>
        <div class="field"><span class="field-label">目标说明</span><textarea class="textarea" value={objective} onInput={e => setObjective((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>

      <Drawer
        open={Boolean(mutateTarget)}
        title={mutateTarget ? `${mutateTarget.op === 'checkpoint' ? '记录检查点' : '收口完成'} · ${mutateTarget.task.taskId}` : ''}
        onClose={() => setMutateTarget(null)}
        footer={mutateTarget ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setMutateTarget(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void submitMutate()}>确认提交</button>
          </>
        ) : null}
      >
        {mutateTarget ? (
          <>
            {mutateTarget.op === 'complete' ? (
              <div class="field">
                <span class="field-label">收口结论</span>
                <select class="select" value={outcome} onChange={e => setOutcome((e.target as HTMLSelectElement).value as 'complete' | 'partial' | 'blocked')}>
                  <option value="complete">complete</option>
                  <option value="partial">partial</option>
                  <option value="blocked">blocked</option>
                </select>
              </div>
            ) : null}
            <div class="field"><span class="field-label">阶段摘要</span><textarea class="textarea" value={summary} onInput={e => setSummary((e.target as HTMLTextAreaElement).value)} /></div>
          </>
        ) : null}
      </Drawer>
    </>
  )
}

/** 多会话与工程架构分层拓扑子视图（清晰导览 + 交互式代码依赖图谱 + 并发文件冲突监测）。 */
export function TopologySubView({
  state,
  busy = false,
  onRunAction,
}: {
  state: StudioAppState
  busy?: boolean
  onRunAction?: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const wf = state.workflow
  const riskCount = wf.coordination.fileOverlaps.length + wf.coordination.conflicts.length
  return (
    <div class="list" style={{ gap: '12px' }} data-testid="topology-subview">
      <div class="kpi-grid">
        <div class="kpi">
          <span class="kpi-label">架构依赖节点</span>
          <span class="kpi-val">{String(wf.topology.totalNodes)}</span>
          <span class="row-sub num">{`依赖连线 ${wf.topology.totalEdges} 条`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">当前并发任务</span>
          <span class="kpi-val">{String(wf.coordination.activeTasks.length)}</span>
          <span class="row-sub num">{`活跃会话 ${wf.coordination.activeSessions} 个`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">并发文件冲突预警</span>
          <span class="kpi-val">{String(riskCount)}</span>
          <span class="row-sub">{riskCount === 0 ? '无并发写冲突' : '建议错峰或切分支'}</span>
        </div>
      </div>

      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div>
            <h3 class="card-title">项目架构依赖图谱</h3>
            <div class="row-sub">按接口 / 业务 / 数据 / 界面自动分层，点击任意模块即可查看「谁依赖我」和「我依赖谁」，改代码前先评影响面。</div>
          </div>
          {onRunAction ? (
            <button
              type="button"
              class="btn btn-soft btn-sm"
              disabled={busy}
              onClick={() => void onRunAction('scan_workspace', {}, '已刷新工作区架构扫描')}
            >
              刷新扫描
            </button>
          ) : null}
        </div>
        <TopologyGraph {...wf.topology} />
      </div>

      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">多 Agent 并发写冲突监测</h3>
            <div class="row-sub">同时跑多个 Agent 会话时，实时监测是否改动同一批文件，提前拦截覆盖冲突。</div>
          </div>
          <span class="row-sub num">{`活跃任务 ${wf.coordination.activeTasks.length}`}</span>
        </div>
        <div class="list">
          {wf.coordination.fileOverlaps.length === 0 && wf.coordination.conflicts.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前未检测到并发文件写入重叠或冲突，可安全并行开发。</span></div>
          ) : (
            <>
              {wf.coordination.fileOverlaps.map((ov, i) => (
                <div key={i} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span class={`pill pill-${ov.risk === 'high' ? 'error' : 'warn'}`}>{ov.risk === 'high' ? '高风险' : '注意'}</span>
                      <span class="mono">{ov.file}</span>
                    </div>
                    <div class="row-sub">{ov.suggestion}</div>
                  </div>
                </div>
              ))}
              {wf.coordination.conflicts.map(c => (
                <div key={c.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title"><span class="mono">{c.file}</span><span class="meta-kind">{c.resolution}</span></div>
                    <div class="row-sub">{`涉及会话: ${c.sessions.join(', ')}`}</div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
