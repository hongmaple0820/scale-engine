import { useState } from 'preact/hooks'
import { HealPreviewDrawer } from '../components/HealPreviewDrawer'
import { Icon, type IconName } from '../components/Icon'
import { ScoreRing, Sparkline } from '../components/Sparkline'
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

interface ScenarioCardDef {
  id: string
  title: string
  summary: string
  icon: IconName
  domain: WorkspaceDomainId
  subTab: string
  buildPrompt: (projectDir: string) => string
}

const SCENARIO_CARDS: readonly ScenarioCardDef[] = [
  {
    id: 'delivery',
    title: '研发交付闭环',
    summary: '项目分区文档树、Artifact 状态机、AgentOS 队列与 Shield 防线。',
    icon: 'layers',
    domain: 'delivery',
    subTab: 'documents',
    buildPrompt: dir => `在项目 ${dir} 执行研发交付闭环：检查 docs/ 与 .scale/ 规范文档，创建或推进 AgentOS 任务并验证门禁。`,
  },
  {
    id: 'memory',
    title: '记忆沉淀与防线',
    summary: '检索 MemoryBrain 项目记忆节点，审核决策/踩坑并同步规则。',
    icon: 'book',
    domain: 'memory-prompts',
    subTab: 'memory',
    buildPrompt: dir => `梳理项目 ${dir} 近期踩坑与架构决策，沉淀为 MemoryBrain 节点并完成采纳审核。`,
  },
  {
    id: 'prompts',
    title: 'Prompt 结构化工坊',
    summary: '将零散需求提炼为带上下文约束与验收标准的工程化 Prompt。',
    icon: 'sparkles',
    domain: 'memory-prompts',
    subTab: 'prompts',
    buildPrompt: dir => `针对项目 ${dir} 当前待开发需求，使用 SCALE 阶段模板生成结构化工程 Prompt 与验收标准。`,
  },
  {
    id: 'content',
    title: '内容与多媒体工坊',
    summary: '围绕当前项目生成图文封面、分镜脚本文档与媒体渲染任务。',
    icon: 'palette',
    domain: 'content',
    subTab: 'media',
    buildPrompt: dir => `为项目 ${dir} 规划内容发布物料：在 .scale/content/ 编写 Markdown 草稿并生成配套视觉任务。`,
  },
  {
    id: 'governance',
    title: '通道协同与宿主同步',
    summary: '管理 23 类 AI 宿主插件同步、L3 进化审核与飞书控制队列。',
    icon: 'sliders',
    domain: 'channels-governance',
    subTab: 'agents',
    buildPrompt: dir => `检查项目 ${dir} 的工程规范同步覆盖率、待审进化候选及飞书/Agent 控制通道连通状态。`,
  },
]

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

function LaunchCardsSection({
  projectDir,
  hasSession,
  busy,
  onOpen,
  onCopy,
  onDispatch,
}: {
  projectDir: string
  hasSession: boolean
  busy: boolean
  onOpen: (card: ScenarioCardDef) => void
  onCopy: (card: ScenarioCardDef) => void
  onDispatch: (card: ScenarioCardDef) => void
}) {
  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">五大场景一键启动</h3>
        <span class="mono">{projectDir || '未绑定工作区'}</span>
      </div>
      <div class="launch-grid">
        {SCENARIO_CARDS.map((card) => (
          <div key={card.id} class="launch-card" data-testid={`launch-card-${card.id}`}>
            <div>
              <div class="launch-head">
                <div class="launch-title-wrap">
                  <span class="launch-ico"><Icon name={card.icon} size={15} /></span>
                  <span>{card.title}</span>
                </div>
              </div>
              <div class="launch-desc" style={{ marginTop: '8px' }}>{card.summary}</div>
            </div>
            <div class="launch-foot">
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid={`launch-open-${card.id}`}
                onClick={() => onOpen(card)}
              >
                <Icon name="arrowRight" size={13} />
                <span>打开</span>
              </button>
              <div class="row-actions">
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  data-testid={`launch-copy-${card.id}`}
                  onClick={() => onCopy(card)}
                >
                  <Icon name="copy" size={13} />
                  <span>复制</span>
                </button>
                {hasSession ? (
                  <button
                    type="button"
                    class="btn btn-soft btn-sm"
                    disabled={busy}
                    data-testid={`launch-dispatch-${card.id}`}
                    onClick={() => onDispatch(card)}
                  >
                    <Icon name="play" size={12} />
                    <span>下发</span>
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function InboxHealthCheckRows({
  checks,
  busy,
  onNavigate,
  onPreviewHeal,
}: {
  checks: StudioAppState['health']['checks']
  busy: boolean
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onPreviewHeal: (checkIds?: string[]) => void
}) {
  return (
    <>
      {checks.map(chk => (
        <div key={chk.id} class="row-card">
          <div class="row-main">
            <div class="row-title">
              <span class={`dot dot-${chk.status}`} />
              <span>{chk.title}</span>
              <span class="pill pill-accent">{chk.tier}</span>
            </div>
            <div class="row-sub">{chk.summary}</div>
          </div>
          {chk.autoHealable ? (
            <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => onPreviewHeal([chk.id])}>
              预览修复
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => onNavigate('channels-governance', chk.actionTab === 'overview' ? 'standards' : chk.actionTab)}
            >
              去处理
            </button>
          )}
        </div>
      ))}
    </>
  )
}

function ActionableInboxPanel({
  state,
  busy,
  onOpenShield,
  onNavigate,
  onPreviewHeal,
}: {
  state: StudioAppState
  busy: boolean
  onOpenShield: (query?: string) => void
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onPreviewHeal: (checkIds?: string[]) => void
}) {
  const blockedTasks = state.workflow.tasks.filter(t => t.status === 'blocked' || t.status === 'failed')
  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review')
  const warnChecks = state.health.checks.filter(c => c.status !== 'ok')
  const totalCount = blockedTasks.length + pendingEvo.length + warnChecks.length

  return (
    <div class="card" data-testid="actionable-inbox">
      <div class="card-head">
        <h3 class="card-title">待办收件箱</h3>
        <span class={`pill ${totalCount > 0 ? 'pill-warn' : 'pill-ok'} num`}>{`${totalCount} 项待处理`}</span>
      </div>
      <div class="list">
        {totalCount === 0 ? (
          <div class="row-card">
            <span class="row-sub">当前工作区无阻塞任务、待审进化或自愈告警</span>
          </div>
        ) : null}
        {blockedTasks.map(task => (
          <div key={task.taskId} class="row-card">
            <div class="row-main">
              <div class="row-title"><span class="pill pill-error">{task.status}</span><span>{task.name}</span></div>
              <div class="row-sub mono">{task.taskId}</div>
            </div>
            <button type="button" class="btn btn-danger btn-sm" onClick={() => onOpenShield(task.taskId)}>查看 Shield</button>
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
        <InboxHealthCheckRows checks={warnChecks} busy={busy} onNavigate={onNavigate} onPreviewHeal={onPreviewHeal} />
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
              <span>治理控制面健康度</span>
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
          <span class="kpi-label">宿主平台覆盖</span><span class="kpi-val">{`${installedAgents}/${state.agents.length}`}</span><span class="row-sub num">{`节省 ${state.commandCenter.metrics.commandRuns.savedEstimatedTokens.toLocaleString()} tokens`}</span>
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

/** 场景化首页 Launchpad：治理评分环、7 日健康趋势、五大场景启动卡与待办收件箱。 */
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

  const handleCopyPrompt = async (card: ScenarioCardDef) => {
    const prompt = card.buildPrompt(activeDir)
    const copied = await copyText(prompt)
    onToast(copied ? `已复制「${card.title}」Agent 指令` : `指令已就绪：${prompt}`, 'ok')
  }

  const handleDispatchPrompt = async (card: ScenarioCardDef) => {
    if (!defaultSession) return
    await onRunAction('send_control_message', {
      sessionId: defaultSession.sessionId,
      text: card.buildPrompt(activeDir),
      dryRun: defaultSession.mode === 'dry-run',
    }, `已向会话 ${defaultSession.name} 下发「${card.title}」指令`)
  }

  return (
    <>
      <HomeHeroAndKpis
        state={state}
        busy={busy}
        activeDir={activeDir}
        onNavigate={onNavigate}
        onDiagnose={() => void onRunAction('diagnose_health', {}, '已完成 6 项治理体检')}
        onOpenHeal={() => void openHealPreview()}
      />
      <div class="home-grid">
        <div class="stack" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <LaunchCardsSection
            projectDir={activeDir}
            hasSession={Boolean(defaultSession)}
            busy={busy}
            onOpen={card => onNavigate(card.domain, card.subTab)}
            onCopy={card => void handleCopyPrompt(card)}
            onDispatch={card => void handleDispatchPrompt(card)}
          />
          <HealthTrendCard score={state.health.score} trend={healthTrend} />
        </div>
        <ActionableInboxPanel
          state={state}
          busy={busy}
          onOpenShield={onOpenShield}
          onNavigate={onNavigate}
          onPreviewHeal={ids => void openHealPreview(ids)}
        />
      </div>
      <HealPreviewDrawer preview={healPreview} busy={busy} onClose={() => setHealPreview(null)} onExecute={() => void executeHealedPlan()} />
    </>
  )
}
