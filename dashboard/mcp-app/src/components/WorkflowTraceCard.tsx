import type { StudioAppState, WorkspaceDomainId } from '../types'

interface TraceEntry {
  id: string
  kind: 'task' | 'artifact' | 'shield' | 'im'
  title: string
  status: string
  tone: 'ok' | 'warn' | 'error' | 'accent'
  timeMs: number
  domain: WorkspaceDomainId
  subTab: string
}

interface WorkflowTraceCardProps {
  state: StudioAppState
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
}

function collectRecentTraces(state: StudioAppState): TraceEntry[] {
  const entries: TraceEntry[] = []
  for (const t of state.workflow.tasks.slice(0, 5)) {
    const tone = t.status === 'completed' ? 'ok' : (t.status === 'blocked' || t.status === 'failed') ? 'error' : 'accent'
    entries.push({ id: `t-${t.taskId}`, kind: 'task', title: t.name, status: t.status, tone, timeMs: Date.parse(t.updatedAt) || 0, domain: 'delivery', subTab: 'agentos' })
  }
  for (const a of state.workflow.artifacts.slice(0, 4)) {
    entries.push({ id: `a-${a.id}`, kind: 'artifact', title: `${a.type}: ${a.title}`, status: a.status, tone: 'ok', timeMs: a.updatedAt || 0, domain: 'delivery', subTab: 'workflow' })
  }
  for (const obs of state.commandCenter.observations.slice(0, 4)) {
    const isBlocked = obs.blocked === true || obs.category === 'security' || /拦截|禁止|block/i.test(obs.summary)
    entries.push({ id: `o-${obs.id}`, kind: 'shield', title: `${obs.ruleId}: ${obs.summary}`, status: isBlocked ? '已拦截' : '已观察', tone: isBlocked ? 'warn' : 'accent', timeMs: Date.parse(obs.timestamp) || 0, domain: 'delivery', subTab: 'shield' })
  }
  for (const r of (state.imHub?.outbox ?? []).slice(0, 3)) {
    entries.push({ id: `m-${r.id}`, kind: 'im', title: `[${r.kind}] ${r.text}`, status: r.status, tone: r.status === 'failed' ? 'error' : 'ok', timeMs: Date.parse(r.updatedAt) || 0, domain: 'channels-governance', subTab: 'channels' })
  }
  return entries.sort((a, b) => b.timeMs - a.timeMs).slice(0, 6)
}

const TRACE_KIND_LABELS: Record<TraceEntry['kind'], string> = {
  task: '任务',
  artifact: '产物',
  shield: '防线',
  im: '消息',
}

/** 近期工作链路追踪卡，回答"工作干到哪了"。 */
export function WorkflowTraceCard({ state, onNavigate }: WorkflowTraceCardProps) {
  const traces = collectRecentTraces(state)

  return (
    <div class="card" data-testid="workflow-trace-card">
      <div class="card-head">
        <h3 class="card-title">近期动态</h3>
        <span class="row-sub num">{`${traces.length} 条`}</span>
      </div>
      {traces.length === 0 ? (
        <div class="row-sub">暂无近期动态，可从上方快捷工作流开始任务</div>
      ) : (
        <div class="trace-timeline">
          {traces.map(item => (
            <div key={item.id} class="trace-item">
              <div class="row-main">
                <div class="row-title">
                  <span class={`dot dot-${item.tone === 'accent' ? 'ok' : item.tone}`} />
                  <span class="meta-kind">{TRACE_KIND_LABELS[item.kind]}</span>
                  <span>{item.title}</span>
                  <span class="row-sub">{item.status}</span>
                </div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate(item.domain, item.subTab)}>查看</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
