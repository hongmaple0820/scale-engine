import { useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { TopologyGraph } from '../components/TopologyGraph'
import type { AgentOsTaskItem, AppActionResponse, StudioAppState, WorkSubTab } from '../types'

interface WorkViewProps {
  state: StudioAppState
  subTab: WorkSubTab
  busy: boolean
  onOpenShield?: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

const ARTIFACT_TYPES = ['Need', 'Insight', 'Spec', 'Plan', 'TestPlan', 'Task', 'Change', 'Evidence', 'Defect', 'Lesson', 'Release'] as const

/** 任务编排领域完全体：Artifact FSM 状态流转、AgentOS 任务全生命周期、多会话与拓扑视图。 */
export function WorkView({ state, subTab, busy, onOpenShield, onRunAction }: WorkViewProps) {
  if (subTab === 'agentos') {
    return <AgentOsTasksSubView state={state} busy={busy} onOpenShield={onOpenShield} onRunAction={onRunAction} />
  }
  if (subTab === 'topology') {
    return <TopologySubView state={state} />
  }
  return <ArtifactsSubView state={state} busy={busy} onRunAction={onRunAction} />
}

interface SubProps {
  state: StudioAppState
  busy: boolean
  onOpenShield?: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** 产物状态机子视图，支持类型过滤、创建与状态流转。 */
export function ArtifactsSubView({ state, busy, onRunAction }: SubProps) {
  const [typeFilter, setTypeFilter] = useState<string>('all')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [artifactType, setArtifactType] = useState<string>('Task')
  const [title, setTitle] = useState('')
  const [objective, setObjective] = useState('')

  const wf = state.workflow
  const filtered = typeFilter === 'all' ? wf.artifacts : wf.artifacts.filter(a => a.type === typeFilter)

  const submitCreate = async () => {
    if (!title.trim()) return
    setDrawerOpen(false)
    await onRunAction('create_artifact', {
      artifactType,
      title: title.trim(),
      ...(objective.trim() ? { objective: objective.trim() } : {}),
    }, 'Artifact 已创建')
    setTitle('')
    setObjective('')
  }

  return (
    <>
      <div class="kpi-grid">
        <div class="kpi">
          <span class="kpi-label">工作流产物数</span>
          <span class="kpi-val">{String(wf.artifacts.length)}</span>
          <span class="row-sub num">{`总事件 ${state.eventCount}`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">AgentOS 活跃任务</span>
          <span class="kpi-val">{String(wf.taskCounts.running)}</span>
          <span class="row-sub num">{`总任务 ${wf.taskCounts.total}`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">多会话文件重叠风险</span>
          <span class="kpi-val">{String(wf.coordination.fileOverlaps.length)}</span>
          <span class="row-sub num">{`活跃会话 ${wf.coordination.activeSessions}`}</span>
        </div>
      </div>

      <div class="toolbar">
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <select class="select" style={{ width: '160px' }} value={typeFilter} onChange={e => setTypeFilter((e.target as HTMLSelectElement).value)}>
            <option value="all">全部产物类型</option>
            {ARTIFACT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => setDrawerOpen(true)}>
          + 新建 Artifact
        </button>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">{`Artifact 状态机列表 (${filtered.length})`}</h3></div>
        <div class="list">
          {filtered.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前暂无工作流产物，可点击右上角新建</span></div>
          ) : filtered.map(art => (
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
                {art.availableTransitions.slice(0, 3).map(tx => (
                  <button
                    key={tx}
                    type="button"
                    class="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void onRunAction('transition_artifact', { artifactId: art.id, targetStatus: tx }, `${art.id} -> ${tx}`)}
                  >
                    {tx}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <Drawer
        open={drawerOpen}
        title="新建工作流 Artifact"
        onClose={() => setDrawerOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setDrawerOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || !title.trim()} onClick={() => void submitCreate()}>创建</button>
          </>
        )}
      >
        <div class="field">
          <span class="field-label">产物类型</span>
          <select class="select" value={artifactType} onChange={e => setArtifactType((e.target as HTMLSelectElement).value)}>
            {ARTIFACT_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div class="field"><span class="field-label">标题</span><input class="input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field"><span class="field-label">目标描述（可选）</span><textarea class="textarea" value={objective} onInput={e => setObjective((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>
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

  const wf = state.workflow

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

      <div class="card">
        <div class="card-head"><h3 class="card-title">AgentOS 任务生命周期队列</h3></div>
        <div class="list">
          {wf.tasks.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前工作区暂无 AgentOS 任务记录</span></div>
          ) : wf.tasks.map(t => (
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
                {t.status === 'created' || t.status === 'planned' ? (
                  <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void startTask(t.taskId)}>
                    启动
                  </button>
                ) : null}
                {t.status !== 'completed' && t.status !== 'cancelled' ? (
                  <>
                    <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setSummary(''); setMutateTarget({ task: t, op: 'checkpoint' }) }}>
                      检查点
                    </button>
                    <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setSummary(''); setOutcome('complete'); setMutateTarget({ task: t, op: 'complete' }) }}>
                      完成
                    </button>
                  </>
                ) : null}
                {isFailedOrBlockedTask(t.status) ? (
                  <button
                    type="button"
                    class="btn btn-danger btn-sm"
                    data-testid="task-jump-shield"
                    onClick={() => onOpenShield?.(t.taskId)}
                  >
                    查看 Shield 拦截
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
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

/** 多会话与工程架构分层拓扑子视图。 */
export function TopologySubView({ state }: { state: StudioAppState }) {
  const wf = state.workflow
  return (
    <div class="list" style={{ gap: '12px' }}>
      <div class="card">
        <div class="card-head"><h3 class="card-title">多会话与工程架构分层拓扑</h3></div>
        <TopologyGraph {...wf.topology} />
      </div>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">多会话文件重叠与冲突监测</h3>
          <span class="pill pill-neutral num">{`活跃任务 ${wf.coordination.activeTasks.length}`}</span>
        </div>
        <div class="list">
          {wf.coordination.fileOverlaps.length === 0 && wf.coordination.conflicts.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前未检测到并发文件写入重叠或冲突</span></div>
          ) : (
            <>
              {wf.coordination.fileOverlaps.map((ov, i) => (
                <div key={i} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span class={`pill pill-${ov.risk === 'high' ? 'error' : 'warn'}`}>{ov.risk}</span>
                      <span class="mono">{ov.file}</span>
                    </div>
                    <div class="row-sub">{ov.suggestion}</div>
                  </div>
                </div>
              ))}
              {wf.coordination.conflicts.map(c => (
                <div key={c.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title"><span class="mono">{c.file}</span><span class="pill pill-accent">{c.resolution}</span></div>
                    <div class="row-sub">{`sessions: ${c.sessions.join(', ')}`}</div>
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
