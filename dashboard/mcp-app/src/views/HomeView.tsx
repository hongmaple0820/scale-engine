import { useState } from 'preact/hooks'
import { ContextDietCard } from '../components/ContextDietCard'
import { HealPreviewDrawer } from '../components/HealPreviewDrawer'
import { Icon } from '../components/Icon'
import { PlaybooksSection } from '../components/PlaybooksSection'
import { ScoreRing, Sparkline } from '../components/Sparkline'
import { WorkflowTraceCard } from '../components/WorkflowTraceCard'
import { buildHealthScoreTrend } from '../utils/sparklineUtils'
import type {
  AppActionResponse,
  SelfHealPlanPreview,
  StudioAppState,
  WorkspaceDomainId,
} from '../types'

interface HomeViewProps {
  state: StudioAppState
  busy: boolean
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onOpenShield: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fallback below
  }
  return false
}

function ActionableInboxPanel({
  state,
  busy,
  onOpenShield,
  onNavigate,
  onPreviewHeal,
  onDecideApproval,
}: {
  state: StudioAppState
  busy: boolean
  onOpenShield: (query?: string) => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onPreviewHeal: (checkIds?: string[]) => void
  onDecideApproval: (approvalId: string, approve: boolean) => void
}) {
  const blockedTasks = state.workflow.tasks.filter(t => t.status === 'blocked' || t.status === 'failed')
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review')
  const pendingMedia = (state.contentStudio?.approvals ?? []).filter(a => a.status === 'pending')
  const failedOutbox = (state.imHub?.outbox ?? []).filter(r => r.status === 'failed')
  const warnChecks = state.health.checks.filter(c => c.status !== 'ok')
  const totalCount = blockedTasks.length + pendingEvo.length + pendingMedia.length + failedOutbox.length + warnChecks.length

  if (totalCount === 0) {
    return (
      <div class="quiet-banner" data-testid="actionable-inbox" data-quiet="true">
        <div class="row-actions">
          <span class="dot dot-ok" />
          <strong>现在无需人工介入</strong>
          <span class="row-sub">无阻塞任务、待批预算、待审进化或自愈告警（Quiet-by-Default）</span>
        </div>
        <span class="pill pill-ok num">0 项待办</span>
      </div>
    )
  }

  return (
    <div class="card" data-testid="actionable-inbox" data-quiet="false">
      <div class="card-head">
        <div class="row-actions">
          <h3 class="card-title">1. 现在需要你处理</h3>
          <span class="pill pill-warn num">{`${totalCount} 项待拍板`}</span>
        </div>
      </div>
      <div class="list">
        {blockedTasks.map(task => (
          <div key={task.taskId} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class="pill pill-error">{task.status}</span><span>{task.name}</span></div>
              <div class="row-sub mono">{task.taskId}</div>
            </div>
            <button type="button" class="btn btn-danger btn-sm" onClick={() => onOpenShield(task.taskId)}>查看 Shield</button>
          </div>
        ))}
        {pendingMedia.map(ap => (
          <div key={ap.id} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class="pill pill-warn">内容费用审批</span><span class="mono">{ap.taskId}</span></div>
              <div class="row-sub">{ap.estimatedCny !== undefined && ap.estimatedCny !== null ? `预估费用 ¥${ap.estimatedCny}` : '未知定价，需人工放行'}</div>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => onDecideApproval(ap.id, true)}>批准</button>
              <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onDecideApproval(ap.id, false)}>驳回</button>
            </div>
          </div>
        ))}
        {pendingEvo.map(cand => (
          <div key={cand.id} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class="pill pill-warn">进化待审</span><span>{cand.title}</span></div>
              <div class="row-sub mono">{`${cand.category} · 命中 ${cand.hitCount} 次`}</div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate('channels-governance', 'evolution')}>去审核</button>
          </div>
        ))}
        {failedOutbox.map(r => (
          <div key={r.id} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class="pill pill-error">IM 投递失败</span><span>{`[${r.kind}] ${r.text}`}</span></div>
              <div class="row-sub">{r.error ?? r.summary}</div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate('channels-governance', 'channels')}>去重试</button>
          </div>
        ))}
        {warnChecks.map(chk => (
          <div key={chk.id} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class={`dot dot-${chk.status}`} /><span>{chk.title}</span><span class="pill pill-accent">{chk.tier}</span></div>
              <div class="row-sub">{chk.summary}</div>
            </div>
            {chk.autoHealable ? (
              <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => onPreviewHeal([chk.id])}>预览修复</button>
            ) : (
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigate('channels-governance', chk.actionTab === 'overview' ? 'standards' : chk.actionTab)}>去处理</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

function HomeHeroAndKpis({
  state, busy, activeDir, onNavigate, onDiagnose, onOpenHeal,
}: {
  state: StudioAppState
  busy: boolean
  activeDir: string
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onDiagnose: () => void
  onOpenHeal: () => void
}) {
  const installedAgents = state.agents.filter(a => a.installed).length
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const docCount = state.knowledge.documents.length
  const statusLabel = state.health.status === 'ok' ? '健康就绪' : state.health.autoHealableCount > 0 ? `${state.health.autoHealableCount} 项可自愈` : '需人工处理'

  return (
    <>
      <div class="hero" data-testid="home-score-hero">
        <div class="hero-left">
          <ScoreRing score={state.health.score} status={state.health.status} />
          <div>
            <div class="row-title">
              <span>2. 系统健康与 Token 效能</span>
              <span class={`pill pill-${state.health.status === 'ok' ? 'ok' : state.health.status === 'error' ? 'error' : 'warn'}`}>{statusLabel}</span>
              {state.health.autoHealedL1?.length ? <span class="pill pill-ok">{`L1 已自动修复 ${state.health.autoHealedL1.length} 项`}</span> : null}
            </div>
            <div class="row-sub mono" style={{ marginTop: '4px' }}>{activeDir}</div>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost" disabled={busy} onClick={onDiagnose}>
            <Icon name="refresh" size={14} /><span>重新体检</span>
          </button>
          <button type="button" class="btn btn-primary" data-testid="home-heal-preview-btn" disabled={busy || state.health.autoHealableCount === 0} onClick={onOpenHeal}>
            <Icon name="zap" size={14} /><span>预览并自愈 L2</span>
          </button>
        </div>
      </div>

      <div class="kpi-grid">
        <button type="button" class="kpi" onClick={() => onNavigate('delivery', 'documents')}>
          <span class="kpi-label">项目文档资产</span><span class="kpi-val">{String(docCount)}</span><span class="row-sub num">{`任务 ${state.workflow.taskCounts.total} 个`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onNavigate('delivery', 'shield')}>
          <span class="kpi-label">7 日 Shield 观察</span><span class="kpi-val">{String(state.commandCenter.totalObservations)}</span><span class="row-sub num">{`规则命中 ${state.commandCenter.ruleHitSummary.length} 类`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onNavigate('channels-governance', 'evolution')}>
          <span class="kpi-label">待审核进化候选</span><span class="kpi-val">{String(pendingEvo)}</span><span class="row-sub num">{`总候选 ${state.evolution.candidates.length} 条`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onNavigate('channels-governance', 'agents')}>
          <span class="kpi-label">宿主覆盖与省 Token</span><span class="kpi-val">{`${installedAgents}/${state.agents.length}`}</span><span class="row-sub num">{`节省 ${state.commandCenter.metrics.commandRuns.savedEstimatedTokens.toLocaleString()} tokens`}</span>
        </button>
      </div>
    </>
  )
}

function HealthTrendCard({ score, trend }: { score: number; trend: Array<{ date: string; score: number }> }) {
  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">7 日健康分值趋势</h3>
        <span class="pill pill-neutral num">{`当前 ${score} 分`}</span>
      </div>
      <Sparkline
        values={trend.map(h => h.score)}
        labels={trend.map(h => h.date)}
        unit=" 分"
        minVal={0}
        maxVal={100}
        width={520}
        height={76}
        interactive
        testId="health-trend-chart"
      />
    </div>
  )
}

/** Superagent 三问式场景总览首页：1. 需要我处理吗(Quiet-by-Default) → 2. 系统健康与 Context Diet → 3. 剧本启动与链路追踪。 */
export function HomeView({ state, busy, onNavigate, onOpenShield, onRunAction, onToast }: HomeViewProps) {
  const [healPreview, setHealPreview] = useState<SelfHealPlanPreview | null>(null)
  const activeDir = state.workspace.activeWorkspace?.projectDir ?? state.workspace.activeDir ?? state.projectDir ?? '当前项目'
  const healthTrend = buildHealthScoreTrend(state.health.score, state.commandCenter.observationTrend)
  const defaultSession = state.integrations.sessions[0]

  const openHealPreview = async (checkIds?: string[]) => {
    const res = await onRunAction('preview_self_heal', checkIds ? { checkIds } : {})
    if (res.preview) setHealPreview(res.preview)
  }

  const executeHealedPlan = async () => {
    const ids = healPreview?.planItems.map(i => i.id)
    setHealPreview(null)
    await onRunAction('run_self_heal', ids?.length ? { checkIds: ids } : {}, '分级自愈已执行')
  }

  const copyPromptToast = async (label: string, text: string) => {
    const ok = await copyText(text)
    onToast(ok ? `已复制「${label}」指令` : `指令已就绪：${text}`, 'ok')
  }

  const dispatchPrompt = async (label: string, text: string) => {
    if (!defaultSession) return
    await onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已向会话 ${defaultSession.name} 下发「${label}」`)
  }

  return (
    <>
      <ActionableInboxPanel
        state={state}
        busy={busy}
        onOpenShield={onOpenShield}
        onNavigate={onNavigate}
        onPreviewHeal={ids => void openHealPreview(ids)}
        onDecideApproval={(id, approve) => void onRunAction('decide_content_approval', { approvalId: id, approve }, approve ? '已批准内容任务' : '已驳回内容任务')}
      />

      <HomeHeroAndKpis
        state={state}
        busy={busy}
        activeDir={activeDir}
        onNavigate={onNavigate}
        onDiagnose={() => void onRunAction('diagnose_health', {}, '已完成 6 项治理体检')}
        onOpenHeal={() => void openHealPreview()}
      />

      <div class="content-split">
        <ContextDietCard
          report={state.contextDiet}
          busy={busy}
          onRefresh={() => void onRunAction('analyze_context_diet', {}, 'Context Diet 体检已刷新')}
          onCopyPrompt={p => void copyPromptToast('Context Diet 瘦身', p)}
          onDispatchPrompt={defaultSession ? (p => void dispatchPrompt('Context Diet 瘦身', p)) : undefined}
        />
        <HealthTrendCard score={state.health.score} trend={healthTrend} />
      </div>

      <PlaybooksSection
        playbooks={state.playbooks}
        projectDir={activeDir}
        hasSession={Boolean(defaultSession)}
        busy={busy}
        onOpen={(domain, subTab) => onNavigate(domain, subTab)}
        onCopy={(title, prompt) => void copyPromptToast(title, prompt)}
        onDispatch={(title, prompt) => void dispatchPrompt(title, prompt)}
        onSavePlaybook={async input => {
          await onRunAction('save_playbook', input as unknown as Record<string, unknown>, `已保存剧本「${input.title}」`)
        }}
        onDeletePlaybook={async id => {
          await onRunAction('delete_playbook', { id }, '已删除自定义剧本')
        }}
      />

      <WorkflowTraceCard state={state} onNavigate={onNavigate} />

      <HealPreviewDrawer preview={healPreview} busy={busy} onClose={() => setHealPreview(null)} onExecute={() => void executeHealedPlan()} />
    </>
  )
}
