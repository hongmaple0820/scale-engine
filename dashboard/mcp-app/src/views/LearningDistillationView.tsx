import { useEffect, useMemo, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { Switch } from '../components/Switch'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AppActionResponse,
  CuratedPromptCandidate,
  LearningDistillationConfig,
  LearningSubTab,
  PromptDistillationApplyResult,
  PromptDistillationPlan,
  PromptDomain,
  SkillDistillationApplyResult,
  SkillDistillationPlan,
  SkillTaxonomyCategory,
  StudioAppState,
  TokenUsageDayRecord,
  WorkspaceDomainId,
} from '../types'

interface LearningDistillationViewProps {
  state: StudioAppState
  activeTab?: LearningSubTab
  busy: boolean
  onTabChange?: (next: LearningSubTab) => void
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

interface PreviewDrawerPayload {
  title: string
  subtitle?: string
  content: string
  bullets?: string[]
}

const DEFAULT_CONFIG: LearningDistillationConfig = {
  schemaVersion: 1,
  updatedAt: '',
  skillDistillation: {
    enabled: false,
    autoGenerate: false,
    autoEvolve: false,
    autoOrganize: false,
    requireApproval: true,
    minConfidence: 0.75,
    minObservations: 2,
    similarityMergeThreshold: 0.62,
    maxLinesBeforeSplit: 220,
    outDir: '.scale/distilled-skills',
  },
  promptDistillation: {
    enabled: false,
    autoCapture: false,
    autoDeduplicate: false,
    autoOptimize: false,
    minUses: 2,
    minQualityScore: 70,
    minPassRate: 0.7,
    dedupeSimilarityThreshold: 0.72,
    maxCuratedPrompts: 50,
    targetScope: 'project',
  },
  tokenControls: {
    allowLlmSynthesis: false,
    allowLlmSkillMergeSplit: false,
    allowLlmPromptOptimization: false,
    allowSessionContextInjection: false,
    allowBackgroundReflexion: false,
    preferLocalZeroCostModel: true,
    maxTokensPerRun: 4000,
    dailyTokenBudget: 20000,
    requireConfirmAboveTokens: 2000,
  },
}

const CATEGORY_LABELS: Record<SkillTaxonomyCategory | string, string> = {
  architecture: '架构设计',
  'frontend-ui': '前端界面',
  'backend-api': '后端接口',
  'testing-qa': '测试验收',
  'security-governance': '安全治理',
  'devops-release': '构建发布',
  'prompt-workflow': '提示词编排',
  'data-memory': '数据与记忆',
  'content-media': '内容媒体',
  general: '通用规范',
}

const TOKEN_SWITCH_ROWS: ReadonlyArray<{
  key: keyof Pick<
    LearningDistillationConfig['tokenControls'],
    | 'allowLlmSynthesis'
    | 'allowLlmSkillMergeSplit'
    | 'allowLlmPromptOptimization'
    | 'allowSessionContextInjection'
    | 'allowBackgroundReflexion'
  >
  label: string
  hint: string
  testId: string
}> = [
  { key: 'allowLlmSynthesis', label: 'LLM 语义提炼 Skill', hint: '关闭时走本能/学习日志模板生成（0 Token）', testId: 'token-switch-synthesis' },
  { key: 'allowLlmSkillMergeSplit', label: 'LLM 辅助合并与划分', hint: '关闭时走词法相似度聚类与章节拆分（0 Token）', testId: 'token-switch-merge-split' },
  { key: 'allowLlmPromptOptimization', label: 'LLM 深度润色提示词', hint: '关闭时走确定性结构化优化器（0 Token）', testId: 'token-switch-prompt-opt' },
  { key: 'allowSessionContextInjection', label: '会话自动注入沉淀摘要', hint: '关闭时避免向每次对话额外注入输入 Token', testId: 'token-switch-injection' },
  { key: 'allowBackgroundReflexion', label: '后台 Reflexion 模型反思', hint: '关闭时 cortex evolve 强制零 Token 启发式反思', testId: 'token-switch-reflexion' },
]

function countEnabledLlmSwitches(tc: LearningDistillationConfig['tokenControls']): number {
  return TOKEN_SWITCH_ROWS.reduce((acc, row) => acc + (tc[row.key] ? 1 : 0), 0)
}

function formatShortTime(iso?: string): string {
  if (!iso) return '尚未执行'
  return iso.slice(0, 16).replace('T', ' ')
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // clipboard unavailable in restricted host
  }
  return false
}

function LearningHeroBanner({
  config,
  usage,
  capturedCount,
  lastUpdatedAt,
  tab,
  busy,
  onTabChange,
  onDisableAllTokens,
}: {
  config: LearningDistillationConfig
  usage: TokenUsageDayRecord
  capturedCount: number
  lastUpdatedAt?: string
  tab: LearningSubTab
  busy: boolean
  onTabChange: (t: LearningSubTab) => void
  onDisableAllTokens: () => void
}) {
  const llmOnCount = countEnabledLlmSwitches(config.tokenControls)
  const budget = Math.max(0, config.tokenControls.dailyTokenBudget)
  const pct = budget > 0 ? Math.min(100, Math.round((usage.usedTokens / budget) * 100)) : 0
  const tone = pct >= 95 ? 'danger' : pct >= 75 ? 'warn' : 'ok'

  return (
    <div class="card" data-testid="learning-hero-banner">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <div class="row-title">
            <Icon name="sparkles" size={16} />
            <h3 class="card-title">学习沉淀与额外 Token 开关中心</h3>
          </div>
          <div class="row-sub" style={{ marginTop: '3px' }}>
            统一管理 Skills 自进化归类整理、优质高频提示词去重优化及全部额外 Token 消耗硬门禁。
          </div>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '10px' }}>
          <span class="row-sub">
            <span class={`dot ${config.skillDistillation.enabled ? 'dot-ok' : ''}`} style={{ marginRight: '5px' }} />
            {config.skillDistillation.enabled ? 'Skills 沉淀已开' : 'Skills 沉淀已关'}
          </span>
          <span class="row-sub">
            <span class={`dot ${config.promptDistillation.enabled ? 'dot-ok' : ''}`} style={{ marginRight: '5px' }} />
            {config.promptDistillation.enabled ? '提示词沉淀已开' : '提示词沉淀已关'}
          </span>
          <span class={`pill ${llmOnCount > 0 ? 'pill-warn' : 'pill-accent'}`} data-testid="learning-token-mode-pill">
            {llmOnCount > 0 ? `已开 ${llmOnCount} 项 LLM 开关` : '严格零 Token 本地'}
          </span>
          {llmOnCount > 0 ? (
            <button type="button" class="btn btn-danger btn-sm" disabled={busy} data-testid="learning-kill-tokens-btn" onClick={onDisableAllTokens}>
              一键全关 Token 消耗
            </button>
          ) : null}
        </div>
      </div>

      <div class="ld-kpi-grid">
        <div class="ld-kpi-tile">
          <div class="ld-kpi-label">今日已用 Token</div>
          <div class="ld-kpi-value num">{`${usage.usedTokens.toLocaleString()} / ${budget.toLocaleString()}`}</div>
          <div class="ld-budget-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
            <div class="ld-budget-fill" data-tone={tone} style={{ width: `${pct}%` }} />
          </div>
        </div>
        <div class="ld-kpi-tile">
          <div class="ld-kpi-label">额外 Token 开关</div>
          <div class="ld-kpi-value num">{`${llmOnCount} / ${TOKEN_SWITCH_ROWS.length}`}</div>
          <div class="row-sub">{llmOnCount === 0 ? '100% 确定性零成本运行' : '按预算上限硬拦截'}</div>
        </div>
        <div class="ld-kpi-tile">
          <div class="ld-kpi-label">已采集提示词信号</div>
          <div class="ld-kpi-value num" data-testid="learning-captured-count">{capturedCount}</div>
          <div class="row-sub">{`目标库：${config.promptDistillation.targetScope === 'global' ? '全局库' : '项目库'}`}</div>
        </div>
        <div class="ld-kpi-tile">
          <div class="ld-kpi-label">最近沉淀记录</div>
          <div class="ld-kpi-value num" style={{ fontSize: '14px' }}>{formatShortTime(lastUpdatedAt)}</div>
          <div class="row-sub">{`今日调用 ${usage.runs} 次`}</div>
        </div>
      </div>

      <div class="seg" style={{ marginTop: '12px', width: 'fit-content', maxWidth: '100%', flexWrap: 'wrap' }}>
        {([
          ['switches', '开关与 Token 护栏'],
          ['skills', 'Skills 自进化与归类整理'],
          ['prompts', '优质高频提示词沉淀'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            class="seg-btn"
            data-testid={`learning-tab-${id}`}
            data-active={tab === id ? 'true' : 'false'}
            onClick={() => onTabChange(id)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

function TokenControlsCard({
  config,
  usage,
  busy,
  onSave,
  onReset,
}: {
  config: LearningDistillationConfig
  usage: TokenUsageDayRecord
  busy: boolean
  onSave: (patch: Partial<LearningDistillationConfig>) => void
  onReset: () => void
}) {
  const [tc, setTc] = useState(config.tokenControls)
  const [confirmReset, setConfirmReset] = useState(false)
  useEffect(() => {
    setTc(config.tokenControls)
  }, [config.updatedAt, config.tokenControls.dailyTokenBudget, config.tokenControls.maxTokensPerRun])

  const isDirty = JSON.stringify(tc) !== JSON.stringify(config.tokenControls)
  const actionEntries = Object.entries(usage.byAction ?? {})

  return (
    <div class="card" data-testid="learning-token-controls-card">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 class="card-title">额外 Token 消耗开关与预算护栏</h3>
          <div class="row-sub">默认全部关闭，预算超限时自动降级为本地确定性模式。</div>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          {isDirty ? <span class="pill pill-warn">未保存</span> : null}
          {isDirty ? <button type="button" class="btn btn-ghost btn-sm" onClick={() => setTc(config.tokenControls)}>撤销</button> : null}
          <button type="button" class="btn btn-ghost btn-sm" data-testid="learning-reset-token-btn" disabled={busy} onClick={() => setConfirmReset(true)}>重置今日计数</button>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} data-testid="learning-save-token-btn" onClick={() => onSave({ tokenControls: tc })}>
            保存 Token 策略
          </button>
        </div>
      </div>

      <div class="ld-switch-list">
        {TOKEN_SWITCH_ROWS.map(row => (
          <div key={row.key} class="ld-switch-row">
            <div style={{ minWidth: 0 }}>
              <div class="row-title" style={{ fontSize: '12.5px' }}>{row.label}</div>
              <div class="row-sub">{row.hint}</div>
            </div>
            <Switch checked={tc[row.key]} testId={row.testId} onChange={() => setTc(v => ({ ...v, [row.key]: !v[row.key] }))} />
          </div>
        ))}
        <div class="ld-switch-row">
          <div>
            <div class="row-title" style={{ fontSize: '12.5px' }}>优先本机零费用模型</div>
            <div class="row-sub">开启 LLM 开关后仍优先尝试 Ollama / 本地端点，避免产生 API 账单。</div>
          </div>
          <Switch checked={tc.preferLocalZeroCostModel} onChange={() => setTc(v => ({ ...v, preferLocalZeroCostModel: !v.preferLocalZeroCostModel }))} />
        </div>
      </div>

      <div class="settings-form-grid" style={{ marginTop: '12px' }}>
        <div class="field-group">
          <label class="field-label">单次上限 (0 = 严格零 Token)</label>
          <input class="input num" type="number" min={0} value={tc.maxTokensPerRun} onInput={e => setTc(v => ({ ...v, maxTokensPerRun: Number((e.target as HTMLInputElement).value) }))} />
        </div>
        <div class="field-group">
          <label class="field-label">每日 Token 预算上限</label>
          <input class="input num" type="number" min={0} value={tc.dailyTokenBudget} onInput={e => setTc(v => ({ ...v, dailyTokenBudget: Number((e.target as HTMLInputElement).value) }))} />
        </div>
        <div class="field-group">
          <label class="field-label">超额二次确认阈值</label>
          <input class="input num" type="number" min={0} value={tc.requireConfirmAboveTokens} onInput={e => setTc(v => ({ ...v, requireConfirmAboveTokens: Number((e.target as HTMLInputElement).value) }))} />
        </div>
      </div>

      <div class="row-actions" style={{ marginTop: '10px', flexWrap: 'wrap', gap: '8px' }}>
        <span class="row-sub">分动作消耗：</span>
        {actionEntries.length === 0
          ? <span class="row-sub" style={{ color: 'var(--ok)' }}>今日零 Token 消耗</span>
          : actionEntries.map(([k, v]) => <span key={k} class="meta-kind num">{`${k}: ${v}`}</span>)}
      </div>

      <ConfirmDialog
        open={confirmReset}
        title="重置今日 Token 统计"
        message="确认清零今日已记录的额外 Token 消耗计数？此操作仅重置统计，不会修改预算上限。"
        confirmLabel="确认重置"
        danger
        busy={busy}
        testId="learning-reset-confirm"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => { setConfirmReset(false); onReset() }}
      />
    </div>
  )
}

function DistillationFeatureSwitchesCard({
  config,
  busy,
  onSave,
}: {
  config: LearningDistillationConfig
  busy: boolean
  onSave: (patch: Partial<LearningDistillationConfig>) => void
}) {
  const [sk, setSk] = useState(config.skillDistillation)
  const [pr, setPr] = useState(config.promptDistillation)
  useEffect(() => {
    setSk(config.skillDistillation)
    setPr(config.promptDistillation)
  }, [config.updatedAt, config.skillDistillation.enabled, config.promptDistillation.enabled])

  const isDirty = JSON.stringify(sk) !== JSON.stringify(config.skillDistillation)
    || JSON.stringify(pr) !== JSON.stringify(config.promptDistillation)

  return (
    <div class="card" data-testid="learning-feature-switches-card">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 class="card-title">学习沉淀功能开关与门槛参数</h3>
          <div class="row-sub">Skills 自进化归类与提示词去重优化各自独立控制，均可随时关闭。</div>
        </div>
        <div class="row-actions">
          {isDirty ? <span class="pill pill-warn">有未保存更改</span> : null}
          {isDirty ? (
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => { setSk(config.skillDistillation); setPr(config.promptDistillation) }}>
              撤销
            </button>
          ) : null}
          <button
            type="button"
            class="btn btn-primary btn-sm"
            disabled={busy}
            data-testid="learning-save-feature-btn"
            onClick={() => onSave({ skillDistillation: sk, promptDistillation: pr })}
          >
            保存沉淀开关
          </button>
        </div>
      </div>

      <div class="settings-form-grid">
        <div class="ld-group-box">
          <div class="row-title" style={{ marginBottom: '6px' }}>Skills 自动生成 / 自进化 / 归类整理</div>
          <Switch checked={sk.enabled} testId="switch-skill-distill-enabled" label="Skills 学习沉淀总开关" onChange={() => setSk(v => ({ ...v, enabled: !v.enabled }))} />
          <Switch checked={sk.autoGenerate} label="自动生成候选 Skill" onChange={() => setSk(v => ({ ...v, autoGenerate: !v.autoGenerate }))} />
          <Switch checked={sk.autoEvolve} label="自动自进化既有 Skill" onChange={() => setSk(v => ({ ...v, autoEvolve: !v.autoEvolve }))} />
          <Switch checked={sk.autoOrganize} label="自动归类、合并与划分" onChange={() => setSk(v => ({ ...v, autoOrganize: !v.autoOrganize }))} />
          <Switch checked={sk.requireApproval} label="落盘前默认预览审批" onChange={() => setSk(v => ({ ...v, requireApproval: !v.requireApproval }))} />
          <div class="settings-form-grid" style={{ marginTop: '6px' }}>
            <div class="field-group">
              <label class="field-label">最低置信度 (0.3–0.99)</label>
              <input class="input num" type="number" step="0.05" min={0.3} max={0.99} value={sk.minConfidence} onInput={e => setSk(v => ({ ...v, minConfidence: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">最少观测次数</label>
              <input class="input num" type="number" min={1} max={100} value={sk.minObservations} onInput={e => setSk(v => ({ ...v, minObservations: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">合并相似度阈值</label>
              <input class="input num" type="number" step="0.05" min={0.3} max={0.98} value={sk.similarityMergeThreshold} onInput={e => setSk(v => ({ ...v, similarityMergeThreshold: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">拆分触发行数</label>
              <input class="input num" type="number" min={60} max={2000} value={sk.maxLinesBeforeSplit} onInput={e => setSk(v => ({ ...v, maxLinesBeforeSplit: Number((e.target as HTMLInputElement).value) }))} />
            </div>
          </div>
          <div class="field-group" style={{ marginTop: '4px' }}>
            <label class="field-label">沉淀输出目录</label>
            <input class="input mono" value={sk.outDir} onInput={e => setSk(v => ({ ...v, outDir: (e.target as HTMLInputElement).value }))} />
          </div>
        </div>

        <div class="ld-group-box">
          <div class="row-title" style={{ marginBottom: '6px' }}>优质高频提示词沉淀与去重优化</div>
          <Switch checked={pr.enabled} testId="switch-prompt-distill-enabled" label="提示词学习沉淀总开关" onChange={() => setPr(v => ({ ...v, enabled: !v.enabled }))} />
          <Switch checked={pr.autoCapture} label="自动采集提示词信号" onChange={() => setPr(v => ({ ...v, autoCapture: !v.autoCapture }))} />
          <Switch checked={pr.autoDeduplicate} label="自动去重合并相似项" onChange={() => setPr(v => ({ ...v, autoDeduplicate: !v.autoDeduplicate }))} />
          <Switch checked={pr.autoOptimize} label="自动结构化优化模板" onChange={() => setPr(v => ({ ...v, autoOptimize: !v.autoOptimize }))} />
          <div class="settings-form-grid" style={{ marginTop: '6px' }}>
            <div class="field-group">
              <label class="field-label">高频最小次数</label>
              <input class="input num" type="number" min={1} max={100} value={pr.minUses} onInput={e => setPr(v => ({ ...v, minUses: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">最低质量分 (0–100)</label>
              <input class="input num" type="number" min={0} max={100} value={pr.minQualityScore} onInput={e => setPr(v => ({ ...v, minQualityScore: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">最低通过率 (0–1)</label>
              <input class="input num" type="number" step="0.05" min={0} max={1} value={pr.minPassRate} onInput={e => setPr(v => ({ ...v, minPassRate: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">去重阈值</label>
              <input class="input num" type="number" step="0.05" min={0.4} max={0.98} value={pr.dedupeSimilarityThreshold} onInput={e => setPr(v => ({ ...v, dedupeSimilarityThreshold: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">精选保留上限</label>
              <input class="input num" type="number" min={1} max={500} value={pr.maxCuratedPrompts} onInput={e => setPr(v => ({ ...v, maxCuratedPrompts: Number((e.target as HTMLInputElement).value) }))} />
            </div>
            <div class="field-group">
              <label class="field-label">写入作用域</label>
              <select class="select" value={pr.targetScope} onChange={e => setPr(v => ({ ...v, targetScope: (e.target as HTMLSelectElement).value as 'project' | 'global' }))}>
                <option value="project">当前项目库</option>
                <option value="global">全局提示词库</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function SkillCategoryBars({
  counts,
  selected,
  onSelect,
}: {
  counts: Record<string, number>
  selected: string
  onSelect: (cat: string) => void
}) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) return null
  const maxVal = Math.max(...entries.map(([, n]) => n), 1)
  return (
    <div class="ld-cat-bars" data-testid="learning-skill-category-bars">
      <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
        <span class="field-label">10 领域自动归类分布（点击筛选）</span>
        {selected !== 'all' ? (
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => onSelect('all')}>清除筛选</button>
        ) : null}
      </div>
      {entries.map(([cat, count]) => (
        <button
          key={cat}
          type="button"
          class={`ld-cat-bar-row ${selected === cat ? 'active' : ''}`}
          onClick={() => onSelect(selected === cat ? 'all' : cat)}
        >
          <span class="ld-cat-name">{CATEGORY_LABELS[cat] ?? cat}</span>
          <span class="ld-budget-track" style={{ flex: 1 }}>
            <span class="ld-budget-fill" data-tone="ok" style={{ width: `${Math.round((count / maxVal) * 100)}%` }} />
          </span>
          <span class="mono num">{count}</span>
        </button>
      ))}
    </div>
  )
}

function SkillDistillationWorkbench({
  plan,
  applyResult,
  enabled,
  busy,
  onEnableSwitch,
  onPreview,
  onApply,
  onOpenPreview,
}: {
  plan: SkillDistillationPlan | null
  applyResult: SkillDistillationApplyResult | null
  enabled: boolean
  busy: boolean
  onEnableSwitch: () => void
  onPreview: () => void
  onApply: (opts: Record<string, boolean>) => void
  onOpenPreview: (payload: PreviewDrawerPayload) => void
}) {
  const [subTab, setSubTab] = useState<'gen' | 'evo' | 'merge' | 'split' | 'all'>('gen')
  const [catFilter, setCatFilter] = useState('all')
  const [allViewMode, setAllViewMode] = useState<ViewMode>(() => readViewPref('scale.view.learning-skills', ['grid', 'list', 'table'] as const, 'table'))
  const [allPage, setAllPage] = useState(1)
  const [allPageSize, setAllPageSize] = useState(24)
  const [ops, setOps] = useState({ includeGenerate: true, includeEvolve: true, includeMerge: true, includeSplit: true, includeClassify: true })

  const filteredAssignments = useMemo(() => {
    if (!plan) return []
    return catFilter === 'all' ? plan.assignments : plan.assignments.filter(a => a.category === catFilter)
  }, [plan, catFilter])
  const pagedAssignments = useMemo(() => paginateItems(filteredAssignments, allPage, allPageSize), [filteredAssignments, allPage, allPageSize])

  return (
    <div class="card" data-testid="learning-skill-workbench-card">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 class="card-title">Skills 自动生成 / 自进化 / 归类合并划分</h3>
          <div class="row-sub">变更前自动备份原目录到 .trash，零 Token 本地词法聚类，支持随时回滚。</div>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" class="btn btn-soft btn-sm" disabled={busy} data-testid="learning-preview-skills-btn" onClick={onPreview}>
            <Icon name="search" size={12} /><span>预演沉淀方案</span>
          </button>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy || !enabled || !plan} data-testid="learning-apply-skills-btn" onClick={() => onApply(ops)}>
            应用选中动作
          </button>
        </div>
      </div>

      {!enabled ? (
        <div class="quiet-banner" style={{ marginBottom: '10px' }}>
          <span class="row-sub">Skills 学习沉淀总开关当前已关闭，可先预演查看；开启后才能写入磁盘。</span>
          <button type="button" class="btn btn-soft btn-sm" disabled={busy} data-testid="learning-quick-enable-skills-btn" onClick={onEnableSwitch}>
            开启 Skills 沉淀总开关
          </button>
        </div>
      ) : null}

      <div class="row-actions" style={{ flexWrap: 'wrap', marginBottom: '10px' }}>
        {([
          ['includeGenerate', '生成'],
          ['includeEvolve', '自进化'],
          ['includeMerge', '合并'],
          ['includeSplit', '划分'],
          ['includeClassify', '写分类索引'],
        ] as const).map(([key, label]) => (
          <label key={key} class="ld-check-chip">
            <input type="checkbox" checked={ops[key]} onChange={() => setOps(v => ({ ...v, [key]: !v[key] }))} />
            <span>{label}</span>
          </label>
        ))}
      </div>

      {applyResult ? (
        <div class={`quiet-banner ${applyResult.ok ? '' : 'error'}`} style={{ marginBottom: '10px' }} data-testid="learning-skill-apply-receipt">
          <span class="row-sub">
            {applyResult.ok
              ? `已执行：生成 ${applyResult.generated.length} · 进化 ${applyResult.evolved.length} · 合并 ${applyResult.merged.length} · 划分 ${applyResult.split.length} · 备份 ${applyResult.backedUpDirs.length} 目录 · 消耗 ${applyResult.tokensUsed} Token`
              : `已阻断：${applyResult.blockedReason ?? '开关未开启'}`}
          </span>
        </div>
      ) : null}

      {!plan ? (
        <div class="row-sub">点击「预演沉淀方案」扫描本能、学习日志与现有技能（零 Token）。</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <SkillCategoryBars counts={plan.categoryCounts} selected={catFilter} onSelect={c => { setCatFilter(c); setSubTab('all') }} />
          <div class="cat-pills">
            {([
              ['gen', `待生成 (${plan.generations.length})`],
              ['evo', `自进化 (${plan.evolutions.length})`],
              ['merge', `相似合并 (${plan.merges.length})`],
              ['split', `过大划分 (${plan.splits.length})`],
              ['all', `全部分类 (${filteredAssignments.length})`],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" class={`cat-pill ${subTab === id ? 'active' : ''}`} data-testid={`learning-skill-sub-${id}`} onClick={() => setSubTab(id)}>
                {label}
              </button>
            ))}
          </div>

          {subTab === 'gen' ? (plan.generations.length === 0 ? <div class="row-sub">暂无达到阈值的新 Skill 候选。</div> : plan.generations.map(g => (
            <div key={g.skillId} class="ld-item-card">
              <div style={{ minWidth: 0 }}>
                <div class="row-title"><span class="mono">{g.skillId}</span><span class="pill pill-accent">{CATEGORY_LABELS[g.category] ?? g.category}</span><span class="pill pill-ok num">{`置信度 ${Math.round(g.confidence * 100)}%`}</span></div>
                <div class="row-sub">{`来源：${g.sourceKind} · 观测 ${g.observations} 次 · ${g.triggerSummary}`}</div>
              </div>
              <button type="button" class="btn btn-soft btn-sm" data-testid={`preview-gen-${g.skillId}`} onClick={() => onOpenPreview({ title: g.skillId, subtitle: '待生成 SKILL.md 预览', content: g.skillMd })}>预览 SKILL.md</button>
            </div>
          ))) : null}

          {subTab === 'evo' ? (plan.evolutions.length === 0 ? <div class="row-sub">暂无待自进化升级的 Skill。</div> : plan.evolutions.map(ev => (
            <div key={ev.slug} class="ld-item-card">
              <div style={{ minWidth: 0 }}>
                <div class="row-title"><span class="mono">{ev.slug}</span><span class="pill pill-ok num">{`v${ev.currentVersion} → v${ev.nextVersion}`}</span></div>
                <div class="row-sub">{`${ev.reason} · 相似度 ${Math.round(ev.similarity * 100)}%`}</div>
              </div>
              <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenPreview({ title: `${ev.slug} (v${ev.nextVersion})`, subtitle: '自进化增补内容', content: ev.patchSection })}>查看增补</button>
            </div>
          ))) : null}

          {subTab === 'merge' ? (plan.merges.length === 0 ? <div class="row-sub">未检测到需要合并的高相似 Skill。</div> : plan.merges.map(m => (
            <div key={m.targetSlug} class="ld-item-card">
              <div style={{ minWidth: 0 }}>
                <div class="row-title"><span class="mono">{`${m.mergedFrom.join(' + ')} → ${m.targetSlug}`}</span><span class="pill pill-warn num">{`相似度 ${Math.round(m.similarity * 100)}%`}</span></div>
                <div class="row-sub">{`目标领域：${CATEGORY_LABELS[m.targetCategory] ?? m.targetCategory} · ${m.reason}`}</div>
              </div>
              <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenPreview({ title: m.targetSlug, subtitle: '合并版 SKILL.md 预览', content: m.mergedSkillMd })}>预览合并版</button>
            </div>
          ))) : null}

          {subTab === 'split' ? (plan.splits.length === 0 ? <div class="row-sub">未检测到超出拆分行数的多章节 Skill。</div> : plan.splits.map(sp => (
            <div key={sp.sourceSlug} class="ld-item-card">
              <div style={{ minWidth: 0 }}>
                <div class="row-title"><span class="mono">{sp.sourceSlug}</span><span class="pill pill-neutral num">{`${sp.lineCount} 行 → ${sp.parts.length} 子技能`}</span></div>
                <div class="row-sub">{sp.reason}</div>
              </div>
              <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenPreview({ title: sp.sourceSlug, subtitle: '拆分路由索引预览', content: sp.indexSkillMd, bullets: sp.parts.map(p => `${p.slug} — ${p.title} (${p.lineCount} 行)`) })}>预览拆分</button>
            </div>
          ))) : null}

          {subTab === 'all' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <span class="row-sub num">{`共 ${filteredAssignments.length} 个已分类技能`}</span>
                <ViewModeToggle value={allViewMode} onChange={m => { setAllViewMode(m); saveViewPref('scale.view.learning-skills', m) }} testId="learning-all-view-toggle" />
              </div>
              {allViewMode === 'grid' ? (
                <div class="item-grid">
                  {pagedAssignments.items.map(a => (
                    <div key={a.slug} class="item-card">
                      <div>
                        <div class="item-card-title mono">{a.slug}</div>
                        <div class="item-card-meta" style={{ marginTop: '6px' }}>
                          <span class="pill pill-accent">{CATEGORY_LABELS[a.category] ?? a.category}</span>
                          <span class="pill pill-neutral mono num">{`v${a.version}`}</span>
                          <span class="pill pill-ok num">{`${Math.round(a.confidence * 100)}%`}</span>
                        </div>
                        <div class="item-card-desc" style={{ marginTop: '6px' }}>{a.suggestedTags.join(', ') || '—'}</div>
                      </div>
                      <div class="item-card-foot"><span class="row-sub mono num">{`${a.lineCount} 行`}</span></div>
                    </div>
                  ))}
                </div>
              ) : allViewMode === 'list' ? (
                <div class="list">
                  {pagedAssignments.items.map(a => (
                    <div key={a.slug} class="row-card">
                      <div class="row-main">
                        <div class="row-title">
                          <span class="mono">{a.slug}</span>
                          <span class="pill pill-accent">{CATEGORY_LABELS[a.category] ?? a.category}</span>
                          <span class="pill pill-neutral mono num">{`v${a.version}`}</span>
                          <span class="pill pill-ok num">{`${Math.round(a.confidence * 100)}%`}</span>
                        </div>
                        <div class="row-sub">{a.suggestedTags.join(', ') || '—'}</div>
                      </div>
                      <span class="mono num">{`${a.lineCount} 行`}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div class="table-wrap">
                  <table class="data-table">
                    <thead><tr><th>技能 Slug</th><th>领域</th><th>版本</th><th>行数</th><th>置信度</th><th>建议标签</th></tr></thead>
                    <tbody>
                      {pagedAssignments.items.map(a => (
                        <tr key={a.slug}>
                          <td class="mono">{a.slug}</td>
                          <td><span class="pill pill-neutral">{CATEGORY_LABELS[a.category] ?? a.category}</span></td>
                          <td class="mono num">{`v${a.version}`}</td>
                          <td class="mono num">{a.lineCount}</td>
                          <td class="mono num">{`${Math.round(a.confidence * 100)}%`}</td>
                          <td class="row-sub">{a.suggestedTags.join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <PaginationBar
                page={pagedAssignments.page}
                pageSize={pagedAssignments.pageSize}
                total={pagedAssignments.total}
                onPageChange={setAllPage}
                onPageSizeChange={n => { setAllPageSize(n); setAllPage(1) }}
                testId="learning-all-pagination"
                unitLabel="个技能"
              />
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

function PromptDistillationWorkbench({
  plan,
  applyResult,
  capturedCount,
  enabled,
  busy,
  onEnableSwitch,
  onCapture,
  onPreview,
  onApply,
  onOpenPreview,
  onGoPrompts,
  onToast,
}: {
  plan: PromptDistillationPlan | null
  applyResult: PromptDistillationApplyResult | null
  capturedCount: number
  enabled: boolean
  busy: boolean
  onEnableSwitch: () => void
  onCapture: (payload: { text: string; title?: string; domain: PromptDomain; outcome: 'pass' | 'fail' | 'unknown' }) => void
  onPreview: () => void
  onApply: (selectedIds: string[], pruneDuplicates: boolean) => void
  onOpenPreview: (payload: PreviewDrawerPayload) => void
  onGoPrompts: () => void
  onToast: (text: string, tone?: 'ok' | 'error') => void
}) {
  const [title, setTitle] = useState('')
  const [domain, setDomain] = useState<PromptDomain>('engineering')
  const [outcome, setOutcome] = useState<'pass' | 'fail' | 'unknown'>('pass')
  const [draft, setDraft] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [pruneDups, setPruneDups] = useState(false)
  const [candPage, setCandPage] = useState(1)

  useEffect(() => {
    if (plan) {
      setSelectedIds(plan.candidates.map(c => c.id))
      setCandPage(1)
    }
  }, [plan?.generatedAt])

  const pagedCandidates = useMemo(() => paginateItems(plan?.candidates ?? [], candPage, 10), [plan?.candidates, candPage])

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  return (
    <div class="card" data-testid="learning-prompt-workbench-card">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 class="card-title">优质高频提示词沉淀与去重优化</h3>
          <div class="row-sub">{`已采集信号 ${capturedCount} 条 · 自动脱敏路径与密钥，去重合并后幂等写入提示词库。`}</div>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <label class="ld-check-chip">
            <input type="checkbox" checked={pruneDups} onChange={() => setPruneDups(v => !v)} />
            <span>清理冗余旧条目</span>
          </label>
          <button type="button" class="btn btn-soft btn-sm" disabled={busy} data-testid="learning-preview-prompts-btn" onClick={onPreview}>
            预演去重与优化
          </button>
          <button
            type="button"
            class="btn btn-primary btn-sm"
            disabled={busy || !enabled || !plan || selectedIds.length === 0}
            data-testid="learning-apply-prompts-btn"
            onClick={() => onApply(selectedIds, pruneDups)}
          >
            {`写入已选提示词 (${selectedIds.length})`}
          </button>
        </div>
      </div>

      {!enabled ? (
        <div class="quiet-banner" style={{ marginBottom: '10px' }}>
          <span class="row-sub">提示词学习沉淀总开关当前已关闭，可先预演；开启后才能落盘。</span>
          <button type="button" class="btn btn-soft btn-sm" disabled={busy} data-testid="learning-quick-enable-prompts-btn" onClick={onEnableSwitch}>
            开启提示词沉淀总开关
          </button>
        </div>
      ) : null}

      <div class="ld-capture-box">
        <div class="settings-form-grid">
          <input class="input" data-testid="learning-capture-title" placeholder="标题（可选，默认自动提取）" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} />
          <select class="select" value={domain} onChange={e => setDomain((e.target as HTMLSelectElement).value as PromptDomain)}>
            <option value="engineering">工程全周期</option>
            <option value="specialist">专家排障审计</option>
            <option value="content">内容创作</option>
            <option value="pstack">pstack 原语</option>
          </select>
          <select class="select" value={outcome} onChange={e => setOutcome((e.target as HTMLSelectElement).value as 'pass' | 'fail' | 'unknown')}>
            <option value="pass">实证通过</option>
            <option value="unknown">未验证</option>
            <option value="fail">实证失败</option>
          </select>
        </div>
        <div class="row-actions" style={{ marginTop: '8px', alignItems: 'stretch' }}>
          <textarea class="textarea" data-testid="learning-capture-text" style={{ minHeight: '64px', flex: 1 }} placeholder="输入一条高频提示词样本（自动脱敏本机路径与密钥）…" value={draft} onInput={e => setDraft((e.target as HTMLTextAreaElement).value)} />
          <button
            type="button"
            class="btn btn-soft btn-sm"
            data-testid="learning-capture-submit-btn"
            disabled={busy || draft.trim().length < 4}
            onClick={() => { onCapture({ text: draft.trim(), title: title.trim() || undefined, domain, outcome }); setDraft(''); setTitle('') }}
          >
            脱敏入录
          </button>
        </div>
      </div>

      {applyResult ? (
        <div class="quiet-banner" style={{ marginTop: '10px' }} data-testid="learning-prompt-apply-receipt">
          <span class="row-sub">
            {applyResult.ok
              ? `已幂等写入 ${applyResult.savedIds.length} 条至${applyResult.targetScope === 'global' ? '全局库' : '项目库'}，清理冗余 ${applyResult.prunedDuplicateIds.length} 条 · 消耗 ${applyResult.tokensUsed} Token`
              : `已阻断：${applyResult.blockedReason ?? '开关未开启'}`}
          </span>
          {applyResult.ok ? (
            <button type="button" class="btn btn-soft btn-sm" onClick={onGoPrompts}>去提示词库查看</button>
          ) : null}
        </div>
      ) : null}

      {!plan ? (
        <div class="row-sub" style={{ marginTop: '10px' }}>点击「预演去重与优化」筛选不重复、优质、高频提示词（零 Token）。</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '10px' }}>
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '10px' }}>
            <span class="row-sub num">{`精选 ${plan.candidates.length} · 去重簇 ${plan.duplicateClusters.length} · 跳过内置 ${plan.skippedBuiltinDuplicates} · 过滤低质 ${plan.filteredOutCount}`}</span>
          </div>

          {plan.duplicateClusters.length > 0 ? (
            <div class="ld-group-box">
              <div class="field-label" style={{ marginBottom: '6px' }}>已聚簇合并的重复提示词</div>
              {plan.duplicateClusters.map(dc => (
                <div key={dc.clusterId} class="row-sub">{`「${dc.canonicalTitle}」合并 ${dc.memberCount} 条相似记录（总使用 ${dc.totalUses} 次 · 相似度 ${Math.round(dc.similarity * 100)}%）`}</div>
              ))}
            </div>
          ) : null}

          {pagedCandidates.items.length === 0 ? (
            <div class="row-sub">当前暂无同时满足频次与质量门槛的提示词候选。</div>
          ) : pagedCandidates.items.map((item: CuratedPromptCandidate) => (
            <div key={item.id} class="ld-item-card">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0, flex: 1 }}>
                <input type="checkbox" checked={selectedIds.includes(item.id)} onChange={() => toggleSelect(item.id)} style={{ marginTop: '4px' }} />
                <span class="ld-score-badge num">{item.compositeScore}</span>
                <div style={{ minWidth: 0 }}>
                  <div class="row-title" style={{ flexWrap: 'wrap' }}>
                    <span>{item.title}</span>
                    <span class="meta-kind">{item.domain}</span>
                    {item.duplicateOfCount > 0 ? <span class="pill pill-warn num">{`已去重 +${item.duplicateOfCount}`}</span> : null}
                  </div>
                  <div class="row-sub num">
                    {`使用 ${item.uses} 次 · 结构质量 ${item.qualityScore} 分 · ${item.passRate !== null ? `实证通过率 ${item.passRate}%` : '未验证'}`}
                  </div>
                </div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenPreview({ title: item.title, subtitle: `综合分 ${item.compositeScore} · 优化后模板`, content: item.template, bullets: item.improvements })}>
                  预览模板
                </button>
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => void copyTextSafe(item.template).then(ok => onToast(ok ? '已复制优化后模板' : '模板已就绪', 'ok'))}>
                  <Icon name="copy" size={12} />
                </button>
              </div>
            </div>
          ))}
          {plan.candidates.length > 10 ? (
            <PaginationBar
              page={pagedCandidates.page}
              pageSize={10}
              total={pagedCandidates.total}
              onPageChange={setCandPage}
              onPageSizeChange={() => {}}
              pageSizeOptions={[10]}
              testId="learning-prompt-cands-pagination"
              unitLabel="条候选"
            />
          ) : null}
        </div>
      )}
    </div>
  )
}

/** 学习沉淀与额外 Token 开关可视化工作台。 */
export function LearningDistillationView({
  state,
  activeTab,
  busy,
  onTabChange,
  onNavigate,
  onRunAction,
  onToast,
}: LearningDistillationViewProps) {
  const snapshot = state.learningDistillation
  const config = snapshot?.config ?? DEFAULT_CONFIG
  const usage = snapshot?.tokenUsageToday ?? { date: '', usedTokens: 0, runs: 0, byAction: {} }
  const [localTab, setLocalTab] = useState<LearningSubTab>(activeTab ?? 'switches')
  const [skillPlan, setSkillPlan] = useState<SkillDistillationPlan | null>(null)
  const [skillApply, setSkillApply] = useState<SkillDistillationApplyResult | null>(null)
  const [promptPlan, setPromptPlan] = useState<PromptDistillationPlan | null>(null)
  const [promptApply, setPromptApply] = useState<PromptDistillationApplyResult | null>(null)
  const [drawer, setDrawer] = useState<PreviewDrawerPayload | null>(null)

  useEffect(() => { if (activeTab) setLocalTab(activeTab) }, [activeTab])
  const tab = activeTab ?? localTab
  const setTab = (next: LearningSubTab) => { setLocalTab(next); onTabChange?.(next) }

  const lastUpdatedAt = snapshot?.lastPromptPlanSummary?.generatedAt ?? snapshot?.lastSkillPlanSummary?.generatedAt
  const savePatch = (patch: Partial<LearningDistillationConfig>, okMsg = '学习沉淀配置已保存') => {
    void onRunAction('learning_distill_save_config', { config: patch }, okMsg)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="settings-learning-panel">
      <LearningHeroBanner
        config={config}
        usage={usage}
        capturedCount={snapshot?.capturedSignalsCount ?? 0}
        lastUpdatedAt={lastUpdatedAt}
        tab={tab}
        busy={busy}
        onTabChange={setTab}
        onDisableAllTokens={() => savePatch({
          tokenControls: {
            ...config.tokenControls,
            allowLlmSynthesis: false,
            allowLlmSkillMergeSplit: false,
            allowLlmPromptOptimization: false,
            allowSessionContextInjection: false,
            allowBackgroundReflexion: false,
          },
        }, '已一键关闭全部额外 Token 消耗开关')}
      />

      {tab === 'switches' ? (
        <>
          <TokenControlsCard
            config={config}
            usage={usage}
            busy={busy}
            onSave={savePatch}
            onReset={() => void onRunAction('learning_distill_reset_token_usage', {}, '已重置今日 Token 统计')}
          />
          <DistillationFeatureSwitchesCard config={config} busy={busy} onSave={savePatch} />
        </>
      ) : null}

      {tab === 'skills' ? (
        <SkillDistillationWorkbench
          plan={skillPlan}
          applyResult={skillApply}
          enabled={config.skillDistillation.enabled}
          busy={busy}
          onEnableSwitch={() => savePatch({ skillDistillation: { ...config.skillDistillation, enabled: true } }, '已开启 Skills 沉淀总开关')}
          onPreview={() => void onRunAction('learning_distill_preview_skills', { forcePreview: true }).then(r => {
            if (r.skillPlan) setSkillPlan(r.skillPlan)
            onToast('已完成 Skills 沉淀预演（零 Token）', 'ok')
          })}
          onApply={ops => void onRunAction('learning_distill_apply_skills', ops, '已完成 Skills 沉淀与整理').then(r => {
            if (r.skillApplyResult) setSkillApply(r.skillApplyResult)
          })}
          onOpenPreview={setDrawer}
        />
      ) : null}

      {tab === 'prompts' ? (
        <PromptDistillationWorkbench
          plan={promptPlan}
          applyResult={promptApply}
          capturedCount={snapshot?.capturedSignalsCount ?? 0}
          enabled={config.promptDistillation.enabled}
          busy={busy}
          onEnableSwitch={() => savePatch({ promptDistillation: { ...config.promptDistillation, enabled: true, autoCapture: true } }, '已开启提示词沉淀总开关与自动采集')}
          onCapture={p => void onRunAction('learning_distill_capture_prompt', { ...p, force: true }, '已脱敏入录提示词样本')}
          onPreview={() => void onRunAction('learning_distill_preview_prompts', { forcePreview: true }).then(r => {
            if (r.promptPlan) setPromptPlan(r.promptPlan)
            onToast('已完成提示词去重与优化预演（零 Token）', 'ok')
          })}
          onApply={(selectedIds, pruneDuplicates) => void onRunAction('learning_distill_apply_prompts', { selectedIds, pruneDuplicates }, '已写入精选提示词库').then(r => {
            if (r.promptApplyResult) setPromptApply(r.promptApplyResult)
          })}
          onOpenPreview={setDrawer}
          onGoPrompts={() => onNavigate?.('explorer', 'prompts')}
          onToast={onToast}
        />
      ) : null}

      <Drawer
        open={Boolean(drawer)}
        title={drawer?.title ?? ''}
        onClose={() => setDrawer(null)}
        footer={drawer ? (
          <button type="button" class="btn btn-primary btn-sm" onClick={() => void copyTextSafe(drawer.content).then(ok => onToast(ok ? '已复制到剪贴板' : '内容已就绪', 'ok'))}>
            <Icon name="copy" size={12} /><span>复制全文</span>
          </button>
        ) : null}
      >
        {drawer?.subtitle ? <div class="row-sub" style={{ marginBottom: '8px' }}>{drawer.subtitle}</div> : null}
        {drawer?.bullets?.length ? (
          <div class="ld-group-box" style={{ marginBottom: '10px' }}>
            {drawer.bullets.map(b => <div key={b} class="row-sub">{`• ${b}`}</div>)}
          </div>
        ) : null}
        <pre class="ld-preview-pre" data-testid="learning-drawer-preview">{drawer?.content ?? ''}</pre>
      </Drawer>
    </div>
  )
}
