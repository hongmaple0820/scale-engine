import { useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { HealPreviewDrawer } from '../components/HealPreviewDrawer'
import { PaginationBar } from '../components/PaginationBar'
import { ScoreRing, Sparkline } from '../components/Sparkline'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import { buildHealthScoreTrend } from '../utils/sparklineUtils'
import type {
  AppActionResponse,
  CommandSubTab,
  GovernanceSubTab,
  SelfHealPlanPreview,
  SelfHealTier,
  StandardObservation,
  StudioAppState,
  StudioTabId,
} from '../types'

interface CommandViewProps {
  state: StudioAppState
  subTab: CommandSubTab
  busy: boolean
  shieldFilter?: string
  onShieldFilterChange?: (next: string) => void
  onNavigateGovernance: (sub: GovernanceSubTab) => void
  onSubTab: (sub: CommandSubTab) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

function tierTone(tier: SelfHealTier): string {
  if (tier === 'L1') return 'ok'
  if (tier === 'L2') return 'accent'
  return 'warn'
}

function mapActionTabToGov(tab: StudioTabId): GovernanceSubTab {
  if (tab === 'evolution' || tab === 'agents' || tab === 'workspace') return tab
  return 'standards'
}

/** 指挥台领域视图：聚合总览与分级自愈、Shield 实时拦截流、成本与门禁指标。 */
export function CommandView(props: CommandViewProps) {
  const { state, subTab, busy, onNavigateGovernance, onSubTab, onRunAction } = props
  const [healPreview, setHealPreview] = useState<SelfHealPlanPreview | null>(null)
  const [localShieldFilter, setLocalShieldFilter] = useState('')
  const shieldFilter = props.shieldFilter ?? localShieldFilter
  const setShieldFilter = props.onShieldFilterChange ?? setLocalShieldFilter

  const openHealPreview = async (checkIds?: string[]) => {
    const res = await onRunAction('preview_self_heal', checkIds ? { checkIds } : {})
    if (res.preview) setHealPreview(res.preview)
  }

  const executeHealedPlan = async () => {
    const ids = healPreview?.planItems.map(i => i.id)
    setHealPreview(null)
    await onRunAction('run_self_heal', ids?.length ? { checkIds: ids } : {}, '分级自愈已执行')
  }

  if (subTab === 'shield') {
    return (
      <ShieldSubView
        state={state}
        busy={busy}
        shieldFilter={shieldFilter}
        onShieldFilterChange={setShieldFilter}
        onRunAction={onRunAction}
      />
    )
  }

  if (subTab === 'costs') {
    const m = state.commandCenter.metrics
    const byGateEntries = Object.entries(m.gateFailures.byGate)
    return (
      <div class="list" style={{ gap: '12px' }}>
        <div class="kpi-grid">
          <div class="kpi">
            <span class="kpi-label">任务首次通过率</span>
            <span class="kpi-val">{`${Math.round(m.taskMetrics.firstPassRate * 100)}%`}</span>
            <span class="row-sub num">{`${m.taskMetrics.total} 个记录任务`}</span>
          </div>
          <div class="kpi">
            <span class="kpi-label">门禁失败次数</span>
            <span class="kpi-val">{String(m.gateFailures.failed)}</span>
            <span class="row-sub num">{`总校验 ${m.gateFailures.total} 次`}</span>
          </div>
          <div class="kpi">
            <span class="kpi-label">RTK 节省 Token</span>
            <span class="kpi-val">{m.commandRuns.savedEstimatedTokens.toLocaleString()}</span>
            <span class="row-sub num">{`命令执行 ${m.commandRuns.total} 次`}</span>
          </div>
          <div class="kpi">
            <span class="kpi-label">模型累计估算成本</span>
            <span class="kpi-val">{`$${(m.modelUsage.estimatedCostUsd ?? 0).toFixed(2)}`}</span>
            <span class="row-sub num">{`${m.modelUsage.totalTokens.toLocaleString()} tokens`}</span>
          </div>
          {state.contextDiet ? (
            <div class="kpi">
              <span class="kpi-label">静态上下文体积 (Context Diet)</span>
              <span class="kpi-val">{`~${state.contextDiet.estimatedStaticTokens.toLocaleString()}`}</span>
              <span class="row-sub">{`评级: ${state.contextDiet.grade} · 扫描 ${state.contextDiet.totalFilesScanned} 项`}</span>
            </div>
          ) : null}
        </div>

        <div class="card">
          <div class="card-head">
            <h3 class="card-title">高频失败门禁分布</h3>
            <span class="pill pill-neutral num">{`近 ${m.sinceDays} 天`}</span>
          </div>
          <div class="list">
            {byGateEntries.length === 0 ? (
              <div class="row-card"><span class="row-sub">当前工作区暂无失败门禁记录</span></div>
            ) : byGateEntries.map(([gate, count]) => {
              const pct = Math.min(100, Math.round((count / Math.max(1, m.gateFailures.failed)) * 100))
              return (
                <div key={gate} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span class="mono">{gate}</span>
                      <span class="pill pill-warn num">{`${count} 次`}</span>
                    </div>
                    <div class="bar-track"><div class="bar-fill" style={{ width: `${pct}%` }} /></div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    )
  }

  const pendingEvo = state.evolution.candidates.filter(c => c.status === 'pending-review').length
  const installedAgents = state.agents.filter(a => a.installed).length
  const detectedAgents = state.agents.filter(a => a.detected).length
  const trendValues = state.commandCenter.observationTrend.map(t => t.count)
  const healthTrend = buildHealthScoreTrend(state.health.score, state.commandCenter.observationTrend)

  return (
    <>
      <div class="hero">
        <div class="hero-left">
          <ScoreRing score={state.health.score} status={state.health.status} />
          <div>
            <div class="row-title">
              <span>治理控制面运行状态</span>
              <span class={`pill pill-${state.health.status === 'ok' ? 'ok' : state.health.status === 'error' ? 'error' : 'warn'}`}>
                {state.health.status === 'ok' ? '健康就绪' : state.health.autoHealableCount > 0 ? `${state.health.autoHealableCount} 项可自愈` : '需人工处理'}
              </span>
              {state.health.autoHealedL1?.length ? (
                <span class="pill pill-ok">{`L1 已自动修复 ${state.health.autoHealedL1.length} 项`}</span>
              ) : null}
            </div>
            <div class="row-sub" style={{ marginTop: '3px' }}>
              {state.workspace.activeDir ? `当前工作区: ${state.workspace.activeDir}` : '尚未绑定业务工作区，请前往「项目与发布」绑定仓库'}
            </div>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost" disabled={busy} onClick={() => void onRunAction('diagnose_health', {}, '已完成 6 项治理体检')}>
            重新体检
          </button>
          <button type="button" class="btn btn-primary" disabled={busy || state.health.autoHealableCount === 0} onClick={() => void openHealPreview()}>
            预览并自愈 L2
          </button>
        </div>
      </div>

      <div class="kpi-grid">
        <button type="button" class="kpi" onClick={() => onNavigateGovernance('standards')}>
          <span class="kpi-label">内置与自定义规范</span>
          <span class="kpi-val">{`${state.standards.builtinGates.length + state.standards.customRulesCount}`}</span>
          <span class="row-sub num">{`已启用自定义 ${state.standards.enabledCustomRulesCount} 条`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onSubTab('shield')}>
          <div class="kpi-top">
            <span class="kpi-label">7 日 Shield 观察</span>
            <Sparkline values={trendValues} width={68} height={20} />
          </div>
          <span class="kpi-val">{String(state.commandCenter.totalObservations)}</span>
          <span class="row-sub num">{`规则命中 ${state.commandCenter.ruleHitSummary.length} 类`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onNavigateGovernance('evolution')}>
          <span class="kpi-label">待人工审核进化</span>
          <span class="kpi-val">{String(pendingEvo)}</span>
          <span class="row-sub num">{`总候选 ${state.evolution.candidates.length} 条`}</span>
        </button>
        <button type="button" class="kpi" onClick={() => onNavigateGovernance('agents')}>
          <span class="kpi-label">多宿主同步覆盖</span>
          <span class="kpi-val">{`${installedAgents}/${detectedAgents || state.agents.length}`}</span>
          <span class="row-sub num">{`平台支持 ${state.agents.length} 种`}</span>
        </button>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">7 日健康分值趋势</h3>
          <span class="pill pill-neutral num">{`当前 ${state.health.score} 分`}</span>
        </div>
        <Sparkline
          values={healthTrend.map(h => h.score)}
          labels={healthTrend.map(h => h.date)}
          unit=" 分"
          minVal={0}
          maxVal={100}
          width={520}
          height={76}
          interactive
          testId="health-trend-chart"
        />
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">6 项分级自愈与诊断清单</h3>
          <span class="row-sub num">{`最近检查: ${new Date(state.health.checkedAt).toLocaleTimeString()}`}</span>
        </div>
        <div class="list">
          {state.health.checks.map(chk => (
            <div key={chk.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`dot dot-${chk.status}`} />
                  <span>{chk.title}</span>
                  <span class={`pill pill-${tierTone(chk.tier)}`}>{chk.tier}</span>
                </div>
                <div class="row-sub">{chk.summary}</div>
              </div>
              <div class="row-actions">
                {chk.status !== 'ok' && chk.autoHealable ? (
                  <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void openHealPreview([chk.id])}>
                    预览修复
                  </button>
                ) : null}
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => onNavigateGovernance(mapActionTabToGov(chk.actionTab))}>
                  查看详情
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <HealPreviewDrawer
        preview={healPreview}
        busy={busy}
        onClose={() => setHealPreview(null)}
        onExecute={() => void executeHealedPlan()}
      />
    </>
  )
}

interface ShieldSubViewProps {
  state: StudioAppState
  busy: boolean
  shieldFilter: string
  onShieldFilterChange: (next: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** Shield 拦截观察流子视图：支持关键词过滤、7 日趋势与一键提炼为候选规范。 */
export function ShieldSubView({
  state,
  busy,
  shieldFilter,
  onShieldFilterChange,
  onRunAction,
}: ShieldSubViewProps) {
  const [promoteTarget, setPromoteTarget] = useState<StandardObservation | null>(null)
  const [promoteSeverity, setPromoteSeverity] = useState<'block' | 'warn'>('block')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.shield', ['list', 'table'] as const, 'list'))
  const [obsPage, setObsPage] = useState(1)
  const [obsPageSize, setObsPageSize] = useState(24)

  const confirmPromote = async () => {
    if (!promoteTarget) return
    const target = promoteTarget
    setPromoteTarget(null)
    await onRunAction('promote_observation', {
      ruleId: target.ruleId,
      observationMessage: target.summary,
      category: target.category,
      severity: promoteSeverity,
      evidenceRef: target.evidenceRef,
    }, `已将 ${target.ruleId} 转入进化审核队列`)
  }

  const q = shieldFilter.trim().toLowerCase()
  const obsList = useMemo(() => (
    q
      ? state.commandCenter.observations.filter(o => `${o.ruleId} ${o.category} ${o.summary}`.toLowerCase().includes(q))
      : state.commandCenter.observations
  ), [state.commandCenter.observations, q])
  const pagedObs = useMemo(() => paginateItems(obsList, obsPage, obsPageSize), [obsList, obsPage, obsPageSize])

  return (
    <>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`Shield 拦截与观察流 (${state.commandCenter.totalObservations})`}</h3>
          <div class="row-actions">
            <Sparkline
              values={state.commandCenter.observationTrend.map(t => t.count)}
              labels={state.commandCenter.observationTrend.map(t => t.date)}
              unit=" 次"
              width={150}
              height={32}
              interactive
              testId="shield-trend-chart"
            />
            <input
              class="input"
              style={{ width: '190px' }}
              data-testid="shield-filter-input"
              placeholder="筛选规则 ID / 摘要…"
              value={shieldFilter}
              onInput={e => onShieldFilterChange((e.target as HTMLInputElement).value)}
            />
            {shieldFilter.trim() ? (
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="shield-clear-filter"
                onClick={() => onShieldFilterChange('')}
              >
                清空筛选
              </button>
            ) : null}
            <ViewModeToggle
              value={viewMode}
              modes={['list', 'table']}
              onChange={m => { setViewMode(m); saveViewPref('scale.view.shield', m) }}
              testId="shield-view-toggle"
            />
          </div>
        </div>
        {obsList.length === 0 ? (
          <div class="row-card">
            <span class="row-sub">
              {q && state.commandCenter.observations.length > 0
                ? `未找到匹配 "${shieldFilter}" 的拦截记录`
                : '暂无 Shield 观察记录'}
            </span>
            {q && state.commandCenter.observations.length > 0 ? (
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => onShieldFilterChange('')}>
                查看全部拦截记录
              </button>
            ) : null}
          </div>
        ) : viewMode === 'table' ? (
          <div class="table-wrap" data-testid="shield-table-view">
            <table class="data-table">
              <thead><tr><th>规则 ID</th><th>分类</th><th>摘要</th><th>时间</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
              <tbody>
                {pagedObs.items.map(obs => (
                  <tr key={obs.id}>
                    <td class="mono">{obs.ruleId}</td>
                    <td><span class="pill pill-neutral">{obs.category}</span></td>
                    <td class="cell-desc" title={obs.summary}>{obs.summary}</td>
                    <td class="mono num">{new Date(obs.timestamp).toLocaleString()}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setPromoteTarget(obs); setPromoteSeverity('block') }}>提炼为规范</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="list" data-testid="shield-list-view">
            {pagedObs.items.map(obs => (
              <div key={obs.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span class="mono">{obs.ruleId}</span>
                    <span class="pill pill-neutral">{obs.category}</span>
                    <span class="row-sub num">{new Date(obs.timestamp).toLocaleString()}</span>
                  </div>
                  <div class="row-sub">{obs.summary}</div>
                </div>
                <div class="row-actions">
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    disabled={busy}
                    onClick={() => { setPromoteTarget(obs); setPromoteSeverity('block') }}
                  >
                    提炼为规范
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <PaginationBar page={pagedObs.page} pageSize={pagedObs.pageSize} total={pagedObs.total} onPageChange={setObsPage} onPageSizeChange={n => { setObsPageSize(n); setObsPage(1) }} testId="shield-pagination" unitLabel="条记录" />
      </div>
      <PromoteObservationDrawer
        obs={promoteTarget}
        severity={promoteSeverity}
        busy={busy}
        onSeverity={setPromoteSeverity}
        onClose={() => setPromoteTarget(null)}
        onConfirm={() => void confirmPromote()}
      />
    </>
  )
}

interface PromoteDrawerProps {
  obs: StandardObservation | null
  severity: 'block' | 'warn'
  busy: boolean
  onSeverity: (sev: 'block' | 'warn') => void
  onClose: () => void
  onConfirm: () => void
}

function PromoteObservationDrawer({ obs, severity, busy, onSeverity, onClose, onConfirm }: PromoteDrawerProps) {
  return (
    <Drawer
      open={Boolean(obs)}
      title="将 Shield 拦截提炼为进化规范"
      onClose={onClose}
      footer={obs ? (
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" class="btn btn-primary" disabled={busy} onClick={onConfirm}>提交至待审核队列</button>
        </>
      ) : null}
    >
      {obs ? (
        <>
          <div class="field">
            <span class="field-label">命中规则</span>
            <div class="row-card mono">{obs.ruleId}</div>
          </div>
          <div class="field">
            <span class="field-label">拦截证据摘要</span>
            <div class="row-card">{obs.summary}</div>
          </div>
          <div class="field">
            <span class="field-label">目标级别</span>
            <select class="select" value={severity} onChange={e => onSeverity((e.target as HTMLSelectElement).value as 'block' | 'warn')}>
              <option value="block">block（强阻断）</option>
              <option value="warn">warn（告警）</option>
            </select>
          </div>
        </>
      ) : null}
    </Drawer>
  )
}
