import { useState } from 'preact/hooks'
import { ContextDietCard } from '../components/ContextDietCard'
import { Drawer } from '../components/Drawer'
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

interface InboxAlertEntry {
  id: string
  badge: string
  badgeTone: 'error' | 'warn'
  title: string
  sub: string
  actionLabel: string
  onAction: () => void
  secondaryLabel?: string
  onSecondary?: () => void
}

function InboxRowItem({ item, busy }: { item: InboxAlertEntry; busy: boolean }) {
  return (
    <div class="row-card">
      <div class="row-main">
        <div class="row-title"><span class={`pill pill-${item.badgeTone}`}>{item.badge}</span><span>{item.title}</span></div>
        <div class="row-sub mono">{item.sub}</div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={item.onAction}>{item.actionLabel}</button>
        {item.secondaryLabel && item.onSecondary ? (
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={item.onSecondary}>{item.secondaryLabel}</button>
        ) : null}
      </div>
    </div>
  )
}

function buildInboxAlerts(
  state: StudioAppState,
  onOpenShield: (query?: string) => void,
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void,
  onPreviewHeal: (checkIds?: string[]) => void,
  onDecideApproval: (approvalId: string, approve: boolean) => void,
): InboxAlertEntry[] {
  const items: InboxAlertEntry[] = []
  for (const t of state.workflow.tasks.filter(x => x.status === 'blocked' || x.status === 'failed')) {
    items.push({ id: `task-${t.taskId}`, badge: t.status, badgeTone: 'error', title: t.name, sub: t.taskId, actionLabel: '查看 Shield', onAction: () => onOpenShield(t.taskId) })
  }
  for (const ap of (state.contentStudio?.approvals ?? []).filter(a => a.status === 'pending')) {
    items.push({
      id: `ap-${ap.id}`,
      badge: '内容费用审批',
      badgeTone: 'warn',
      title: ap.taskId,
      sub: ap.estimatedCny !== undefined && ap.estimatedCny !== null ? `预估费用 ¥${ap.estimatedCny}` : '未知定价，需人工放行',
      actionLabel: '批准',
      onAction: () => onDecideApproval(ap.id, true),
      secondaryLabel: '驳回',
      onSecondary: () => onDecideApproval(ap.id, false),
    })
  }
  for (const cand of state.evolution.candidates.filter(c => c.status === 'pending-review')) {
    items.push({ id: `evo-${cand.id}`, badge: '进化待审', badgeTone: 'warn', title: cand.title, sub: `${cand.category} · 命中 ${cand.hitCount} 次`, actionLabel: '去审核', onAction: () => onNavigate('channels-governance', 'evolution') })
  }
  for (const r of (state.imHub?.outbox ?? []).filter(x => x.status === 'failed')) {
    items.push({ id: `out-${r.id}`, badge: 'IM 投递失败', badgeTone: 'error', title: `[${r.kind}] ${r.text}`, sub: r.error ?? r.summary, actionLabel: '去重试', onAction: () => onNavigate('channels-governance', 'channels') })
  }
  for (const chk of state.health.checks.filter(c => c.status !== 'ok')) {
    items.push({
      id: `chk-${chk.id}`,
      badge: chk.tier,
      badgeTone: 'warn',
      title: chk.title,
      sub: chk.summary,
      actionLabel: chk.autoHealable ? '预览修复' : '去处理',
      onAction: () => chk.autoHealable ? onPreviewHeal([chk.id]) : onNavigate('channels-governance', chk.actionTab === 'overview' ? 'standards' : chk.actionTab),
    })
  }
  return items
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
  const [expanded, setExpanded] = useState(false)
  const alerts = buildInboxAlerts(state, onOpenShield, onNavigate, onPreviewHeal, onDecideApproval)
  const totalCount = alerts.length
  const visible = expanded ? alerts : alerts.slice(0, 4)

  if (totalCount === 0) {
    return (
      <div class="quiet-banner" data-testid="actionable-inbox" data-quiet="true">
        <div class="row-actions">
          <span class="dot dot-ok" />
          <strong>当前无需人工介入</strong>
          <span class="row-sub">无阻塞任务、待批费用或待审规范</span>
        </div>
        <span class="row-sub num">0 项待办</span>
      </div>
    )
  }

  return (
    <div class="card" data-testid="actionable-inbox" data-quiet="false">
      <div class="card-head">
        <div class="row-actions">
          <h3 class="card-title">待处理事项</h3>
          <span class="pill pill-warn num">{`${totalCount} 项`}</span>
        </div>
        {totalCount > 4 ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid="inbox-expand-btn" onClick={() => setExpanded(e => !e)}>
            {expanded ? '收起' : `展开其余 ${totalCount - 4} 项`}
          </button>
        ) : null}
      </div>
      <div class="list">
        {visible.map(item => <InboxRowItem key={item.id} item={item} busy={busy} />)}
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
              <span>系统健康与效能</span>
              <span class={`pill pill-${state.health.status === 'ok' ? 'ok' : state.health.status === 'error' ? 'error' : 'warn'}`}>{statusLabel}</span>
            </div>
            <div class="row-sub mono" style={{ marginTop: '4px' }}>
              {`${activeDir}${state.health.autoHealedL1?.length ? ` · 已自动修复 ${state.health.autoHealedL1.length} 项` : ''}`}
            </div>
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
        <h3 class="card-title">7 日健康趋势</h3>
        <span class="row-sub num">{`当前 ${score} 分`}</span>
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
  const [dietDrawerOpen, setDietDrawerOpen] = useState(false)
  const activeDir = state.workspace.activeWorkspace?.projectDir ?? state.workspace.activeDir ?? state.projectDir ?? '当前项目'
  const healthTrend = buildHealthScoreTrend(state.health.score, state.commandCenter.observationTrend)
  const defaultSession = state.integrations.sessions[0]

  const openContextDietAudit = () => {
    setDietDrawerOpen(true)
    void onRunAction('analyze_context_diet', {}, '上下文体积体检已刷新')
    const el = document.querySelector('[data-testid="context-diet-card"]')
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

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
        onOpen={(domain, subTab) => {
          if (domain === 'home') {
            openContextDietAudit()
            return
          }
          onNavigate(domain, subTab)
        }}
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

      <Drawer
        open={dietDrawerOpen}
        title="上下文体积与瘦身体检详情"
        onClose={() => setDietDrawerOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setDietDrawerOpen(false)}>关闭</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void onRunAction('analyze_context_diet', {}, '已重新扫描上下文体积')}>重新扫描</button>
          </>
        )}
      >
        {state.contextDiet ? (
          <div class="list" style={{ gap: '10px' }} data-testid="context-diet-drawer-body">
            <div class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span>静态上下文总占用</span>
                  <span class="mono num">{`~${state.contextDiet.estimatedStaticTokens.toLocaleString()} tokens`}</span>
                </div>
                <div class="row-sub num">{`共扫描 ${state.contextDiet.totalFilesScanned} 项规则 / 技能 / MCP 配置 · 近 7 日已省 ${state.contextDiet.savedTokens7d.toLocaleString()} tokens`}</div>
              </div>
            </div>
            {state.contextDiet.items.map(item => (
              <div key={item.id} class="row-card">
                <div class="row-main">
                  <div class="row-title" style={{ justifyContent: 'space-between', width: '100%' }}>
                    <span>{item.label}</span>
                    <span class="mono num">{`~${item.estimatedTokens} tokens`}</span>
                  </div>
                  <div class="row-sub mono">{item.path}</div>
                  <div class="row-sub">{item.tip}</div>
                </div>
              </div>
            ))}
            {state.contextDiet.recommendations.length > 0 ? (
              <div class="list" style={{ gap: '6px' }}>
                <span class="field-label">一键瘦身建议</span>
                {state.contextDiet.recommendations.map(rec => (
                  <div key={rec.id} class="row-card">
                    <div class="row-main">
                      <div class="row-title">{rec.title}</div>
                    </div>
                    <div class="row-actions">
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => void copyPromptToast('上下文瘦身', rec.actionPrompt)}>复制指令</button>
                      {defaultSession ? (
                        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void dispatchPrompt('上下文瘦身', rec.actionPrompt)}>派发执行</button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div class="row-sub">正在扫描工作区静态上下文开销…</div>
        )}
      </Drawer>
    </>
  )
}
