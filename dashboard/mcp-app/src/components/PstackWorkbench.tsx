import { useState } from 'preact/hooks'
import { Icon } from './Icon'
import type {
  AppActionResponse,
  PstackAlignResult,
  PstackArenaPlan,
  PstackBroSummary,
  PstackReframeResult,
  PstackRulesAuditReport,
  PstackSharpenResult,
  PstackShieldSnippet,
} from '../types'

type WorkbenchMode = 'optimize' | 'align' | 'reframe' | 'sharpen' | 'arena'

const REFRAME_DOMAINS = [
  'auto',
  'frontend-ui',
  'frontend-motion',
  'database',
  'performance',
  'distributed-systems',
  'security',
  'testing',
  'cli-architecture',
  'ai-workflow',
] as const

interface PstackWorkbenchProps {
  busy: boolean
  hasSession: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onCopyText: (text: string) => void
  onDispatchText: (text: string) => void
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function OutputActionBar({
  text,
  hasSession,
  busy,
  onCopyText,
  onDispatchText,
  extraButton,
}: {
  text: string
  hasSession: boolean
  busy: boolean
  onCopyText: (t: string) => void
  onDispatchText: (t: string) => void
  extraButton?: preact.JSX.Element
}) {
  return (
    <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '6px' }}>
      {extraButton}
      <button type="button" class="btn btn-soft btn-sm" onClick={() => onCopyText(text)}>
        <Icon name="copy" size={12} /><span>复制结果</span>
      </button>
      <button type="button" class="btn btn-primary btn-sm" disabled={busy || !hasSession} onClick={() => onDispatchText(text)}>
        <Icon name="play" size={12} /><span>派发 Agent</span>
      </button>
    </div>
  )
}

function BroAndRulesRibbon({
  busy,
  onRunAction,
  onPrefillPrompt,
  onCopyText,
}: {
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onPrefillPrompt: (text: string, targetMode?: WorkbenchMode) => void
  onCopyText: (text: string) => void
}) {
  const [broSummary, setBroSummary] = useState<PstackBroSummary | null>(null)
  const [rulesAudit, setRulesAudit] = useState<PstackRulesAuditReport | null>(null)
  const [shieldSnippets, setShieldSnippets] = useState<PstackShieldSnippet[]>([])
  const [panel, setPanel] = useState<'none' | 'bro' | 'rules'>('none')

  const loadBro = async () => {
    const res = await onRunAction('pstack_bro', {}, '已生成 /bro 30秒拍板摘要')
    if (res.broSummary) {
      setBroSummary(res.broSummary)
      setPanel('bro')
    }
  }

  const loadRules = async () => {
    const res = await onRunAction('pstack_rules_audit', { budget: 1500 }, '已完成常驻规则与倒金字塔审计')
    if (res.rulesAudit) {
      setRulesAudit(res.rulesAudit)
      setShieldSnippets(res.shieldSnippets ?? [])
      setPanel('rules')
    }
  }

  return (
    <div class="pstack-ribbon" data-testid="pstack-bro-ribbon">
      <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div class="row-actions">
          <span class="pill pill-accent">pstack 2.0</span>
          <span class="row-sub">目标对齐 · 术语升维 · 纵深打磨 · 30秒拍板 · 规则倒金字塔</span>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-soft btn-sm" data-testid="pstack-bro-btn" disabled={busy} onClick={() => void loadBro()}>
            <Icon name="zap" size={12} /><span>/bro 30秒拍板</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="pstack-rules-audit-btn" disabled={busy} onClick={() => void loadRules()}>
            <Icon name="shield" size={12} /><span>规则预算审计</span>
          </button>
          {panel !== 'none' ? (
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setPanel('none')}>收起</button>
          ) : null}
        </div>
      </div>

      {panel === 'bro' && broSummary ? (
        <div class="pstack-panel" data-testid="pstack-bro-panel">
          <div class="row-actions" style={{ justifyContent: 'space-between' }}>
            <strong style={{ fontSize: '13px' }}>{broSummary.headline}</strong>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => onCopyText(broSummary.plainTextSummary)}>
              <Icon name="copy" size={12} /><span>复制摘要</span>
            </button>
          </div>
          <div class="list" style={{ marginTop: '8px' }}>
            {broSummary.decisionsNeeded.map(dec => (
              <div key={dec.id} class="pstack-decision-card">
                <div class="row-title" style={{ fontSize: '12.5px' }}>{dec.title}</div>
                <div class="row-sub">{dec.context}</div>
                <div class="row-actions" style={{ marginTop: '6px' }}>
                  <button
                    type="button"
                    class={`btn btn-sm ${dec.recommended === 'A' ? 'btn-primary' : 'btn-soft'}`}
                    onClick={() => onPrefillPrompt(`${dec.title}：${dec.optionA}`, 'sharpen')}
                  >
                    A: {dec.optionA}{dec.recommended === 'A' ? ' (推荐)' : ''}
                  </button>
                  <button
                    type="button"
                    class={`btn btn-sm ${dec.recommended === 'B' ? 'btn-primary' : 'btn-soft'}`}
                    onClick={() => onPrefillPrompt(`${dec.title}：${dec.optionB}`, 'align')}
                  >
                    B: {dec.optionB}{dec.recommended === 'B' ? ' (推荐)' : ''}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {panel === 'rules' && rulesAudit ? (
        <div class="pstack-panel" data-testid="pstack-rules-panel">
          <div class="row-actions" style={{ justifyContent: 'space-between' }}>
            <div class="row-actions">
              <strong style={{ fontSize: '13px' }}>常驻规则 Token 预算</strong>
              <span class={`pill ${rulesAudit.withinBudget ? 'pill-ok' : 'pill-warn'} num`}>
                {rulesAudit.residentRuleTokens} / {rulesAudit.tokenBudget}
              </span>
              <span class="pill pill-neutral">错配 {rulesAudit.stackMismatches.length}</span>
              <span class="pill pill-accent">可转硬门禁 {rulesAudit.shieldCandidates.length}</span>
            </div>
          </div>
          <div class="bar-track" style={{ margin: '8px 0' }}>
            <div
              class="bar-fill"
              style={{
                width: `${Math.min(100, Math.round((rulesAudit.residentRuleTokens / Math.max(1, rulesAudit.tokenBudget)) * 100))}%`,
                background: rulesAudit.withinBudget ? 'var(--ok)' : 'var(--danger)',
              }}
            />
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
            {rulesAudit.residentFiles.map(f => (
              <span key={f.path} class="pill pill-neutral mono">{f.path}: {f.tokens} tok</span>
            ))}
          </div>
          {shieldSnippets.length > 0 ? (
            <div class="list" style={{ marginTop: '8px' }}>
              {shieldSnippets.map(s => (
                <div key={s.id} class="row-card" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '4px' }}>
                  <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                    <span class="row-title" style={{ fontSize: '12px' }}>[{s.targetGate}] {s.summary}</span>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => onCopyText(s.snippet)}>复制规则</button>
                  </div>
                  <pre class="prompt-code-box" style={{ maxHeight: '110px' }}>{s.snippet}</pre>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** pstack 2.0 交互式提示词工程工作台：聚合 Optimize / Align / Reframe / Sharpen / Arena / /bro / 规则倒金字塔。 */
export function PstackWorkbench({
  busy,
  hasSession,
  onRunAction,
  onCopyText,
  onDispatchText,
  onToast,
}: PstackWorkbenchProps) {
  const [mode, setMode] = useState<WorkbenchMode>('optimize')
  const [rawPrompt, setRawPrompt] = useState('')
  const [language, setLanguage] = useState<'auto' | 'zh' | 'en'>('auto')
  const [optResult, setOptResult] = useState<AppActionResponse['optimization'] | null>(null)
  const [alignResult, setAlignResult] = useState<PstackAlignResult | null>(null)
  const [alignAnswers, setAlignAnswers] = useState<Record<string, string>>({})
  const [reframeDomain, setReframeDomain] = useState<string>('auto')
  const [selectedTerms, setSelectedTerms] = useState<string[]>([])
  const [reframeResult, setReframeResult] = useState<PstackReframeResult | null>(null)
  const [sharpenResult, setSharpenResult] = useState<PstackSharpenResult | null>(null)
  const [arenaPlan, setArenaPlan] = useState<PstackArenaPlan | null>(null)

  const trimmed = rawPrompt.trim()

  const runOptimize = async () => {
    if (!trimmed) return
    const res = await onRunAction('optimize_prompt', { rawPrompt: trimmed, language }, '已完成 Prompt 结构化优化')
    if (res.optimization) setOptResult(res.optimization)
  }

  const runAlign = async (answersMap: Record<string, string> = alignAnswers) => {
    if (!trimmed) return
    const res = await onRunAction('pstack_align', { rawPrompt: trimmed, language, answers: answersMap }, '已完成目标复述与澄清')
    if (res.alignResult) setAlignResult(res.alignResult)
  }

  const handleAnswerOption = (questionId: string, optionId: string) => {
    const next = { ...alignAnswers, [questionId]: optionId }
    setAlignAnswers(next)
    void runAlign(next)
  }

  const runReframe = async (domainOverride = reframeDomain, termsOverride = selectedTerms) => {
    if (!trimmed) return
    const res = await onRunAction(
      'pstack_reframe',
      {
        rawPrompt: trimmed,
        language,
        ...(domainOverride !== 'auto' ? { domain: domainOverride } : {}),
        ...(termsOverride.length > 0 ? { selectedTerms: termsOverride } : {}),
      },
      '已完成领域术语升维',
    )
    if (res.reframeResult) setReframeResult(res.reframeResult)
  }

  const toggleTerm = (term: string) => {
    const next = selectedTerms.includes(term)
      ? selectedTerms.filter(t => t !== term)
      : [...selectedTerms, term]
    setSelectedTerms(next)
    void runReframe(reframeDomain, next)
  }

  const runSharpen = async () => {
    if (!trimmed) return
    const res = await onRunAction('pstack_sharpen', { rawPrompt: trimmed, language }, '已生成纵深打磨合约')
    if (res.sharpenResult) setSharpenResult(res.sharpenResult)
  }

  const runArena = async () => {
    if (!trimmed) return
    const res = await onRunAction('pstack_arena', { goal: trimmed }, '已生成多原型隔离对比方案')
    if (res.arenaPlan) setArenaPlan(res.arenaPlan)
  }

  const runActiveMode = () => {
    if (mode === 'optimize') void runOptimize()
    else if (mode === 'align') { setAlignAnswers({}); void runAlign({}) }
    else if (mode === 'reframe') void runReframe()
    else if (mode === 'sharpen') void runSharpen()
    else void runArena()
  }

  const actionLabel: Record<WorkbenchMode, string> = {
    optimize: '结构化优化',
    align: '复述与采访',
    reframe: '术语升维',
    sharpen: '纵深打磨',
    arena: '生成 /arena 方案',
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <BroAndRulesRibbon
        busy={busy}
        onRunAction={onRunAction}
        onPrefillPrompt={(text, target) => {
          setRawPrompt(text)
          if (target) setMode(target)
          onToast('已填入工作台输入框', 'ok')
        }}
        onCopyText={onCopyText}
      />

      <div class="card" data-testid="pstack-workbench-card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div class="pstack-tabs">
            {([
              ['optimize', '0. Optimize 紧凑合约'],
              ['align', '1. Align 对齐采访'],
              ['reframe', '2. Reframe 术语升维'],
              ['sharpen', '3. Sharpen 纵深打磨'],
              ['arena', '4. Arena 多原型对比'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                class={`pstack-tab ${mode === id ? 'active' : ''}`}
                data-testid={`pstack-tab-${id}`}
                onClick={() => setMode(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div class="row-actions">
            <select class="select" style={{ width: '110px' }} value={language} onChange={e => setLanguage((e.target as HTMLSelectElement).value as 'auto' | 'zh' | 'en')}>
              <option value="auto">自动语言</option><option value="zh">中文</option><option value="en">English</option>
            </select>
            <button type="button" class="btn btn-primary btn-sm" disabled={busy || !trimmed} onClick={runActiveMode}>
              {actionLabel[mode]}
            </button>
          </div>
        </div>

        <textarea
          class="textarea"
          data-testid="pstack-workbench-input"
          placeholder="输入原始需求或任务描述，生成带上下文、约束与验收标准的工程化 Prompt…"
          value={rawPrompt}
          onInput={e => setRawPrompt((e.target as HTMLTextAreaElement).value)}
        />

        {mode === 'optimize' && optResult ? (
          <div class="list" style={{ marginTop: '10px' }}>
            <div class="row-card">
              <span class="row-title">优化质量评分</span>
              <div class="row-actions">
                <span class="pill pill-accent">{optResult.intent.type}</span>
                <span class="pill pill-ok num">{`${optResult.quality.score}/100`}</span>
              </div>
            </div>
            <pre class="prompt-code-box">{optResult.optimizedPrompt}</pre>
            <OutputActionBar text={optResult.optimizedPrompt} hasSession={hasSession} busy={busy} onCopyText={onCopyText} onDispatchText={onDispatchText} />
          </div>
        ) : null}

        {mode === 'align' && alignResult ? (
          <div class="list" style={{ marginTop: '10px' }} data-testid="pstack-align-output">
            <div class="pstack-restatement-grid">
              <div class="pstack-mini-card">
                <span class="pill pill-accent">目标</span>
                <div class="row-sub" style={{ marginTop: '4px' }}>{alignResult.restatement.goal}</div>
              </div>
              <div class="pstack-mini-card">
                <span class="pill pill-warn">核心矛盾</span>
                <div class="row-sub" style={{ marginTop: '4px' }}>{alignResult.restatement.coreContradiction}</div>
              </div>
              <div class="pstack-mini-card">
                <span class="pill pill-neutral">非目标</span>
                <div class="row-sub" style={{ marginTop: '4px' }}>{alignResult.restatement.nonGoals}</div>
              </div>
            </div>
            {alignResult.nextQuestion ? (
              <div class="pstack-question-card" data-testid="pstack-align-question">
                <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: '13px' }}>
                    {`问题 ${alignResult.questionIndex ?? 1}/${alignResult.totalQuestions ?? 1}：${alignResult.nextQuestion.question}`}
                  </strong>
                  <span class="pill pill-neutral num">歧义度 {alignResult.ambiguity.score}</span>
                </div>
                <div class="pstack-option-list">
                  {alignResult.nextQuestion.options.map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      class={`pstack-option-btn ${opt.recommended ? 'is-recommended' : ''}`}
                      disabled={busy}
                      onClick={() => handleAnswerOption(alignResult.nextQuestion!.id, opt.id)}
                    >
                      <span class="row-title" style={{ fontSize: '12.5px' }}>{opt.label}</span>
                      <span class="row-sub">{opt.explanation}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div class="row-card">
                <span class="pill pill-ok">对齐完成</span>
                <span class="row-sub">已确认 {alignResult.answeredCount} 项关键边界，可直接送入 Reframe 或派发执行。</span>
              </div>
            )}
            <pre class="prompt-code-box">{alignResult.alignedPrompt}</pre>
            <OutputActionBar
              text={alignResult.alignedPrompt}
              hasSession={hasSession}
              busy={busy}
              onCopyText={onCopyText}
              onDispatchText={onDispatchText}
              extraButton={(
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => { setMode('reframe'); void runReframe() }}>
                  送入术语升维 →
                </button>
              )}
            />
          </div>
        ) : null}

        {mode === 'reframe' ? (
          <div class="list" style={{ marginTop: '10px' }} data-testid="pstack-reframe-output">
            <div class="row-actions" style={{ justifyContent: 'space-between' }}>
              <span class="row-sub">领域字典（点击专业原语芯片即可勾选/取消并重写规格）：</span>
              <select
                class="select"
                style={{ width: '190px' }}
                value={reframeDomain}
                onChange={e => {
                  const next = (e.target as HTMLSelectElement).value
                  setReframeDomain(next)
                  setSelectedTerms([])
                  if (trimmed) void runReframe(next, [])
                }}
              >
                {REFRAME_DOMAINS.map(d => <option key={d} value={d}>{d === 'auto' ? '自动识别领域' : d}</option>)}
              </select>
            </div>
            {reframeResult ? (
              <>
                <div class="pstack-term-grid">
                  {reframeResult.terms.map(t => {
                    const active = selectedTerms.includes(t.term)
                    return (
                      <button
                        key={t.term}
                        type="button"
                        class={`pstack-term-chip ${active ? 'active' : ''}`}
                        onClick={() => toggleTerm(t.term)}
                      >
                        <div class="row-actions" style={{ justifyContent: 'space-between', width: '100%' }}>
                          <strong style={{ fontSize: '12px' }}>{t.term}</strong>
                          <span class={`pill ${t.architecturalImpact === 'high' ? 'pill-accent' : 'pill-neutral'}`}>{t.architecturalImpact}</span>
                        </div>
                        <span class="row-sub">{t.plainExplanation}</span>
                      </button>
                    )
                  })}
                </div>
                <pre class="prompt-code-box">{reframeResult.reframedPrompt}</pre>
                <OutputActionBar text={reframeResult.reframedPrompt} hasSession={hasSession} busy={busy} onCopyText={onCopyText} onDispatchText={onDispatchText} />
              </>
            ) : null}
          </div>
        ) : null}

        {mode === 'sharpen' && sharpenResult ? (
          <div class="list" style={{ marginTop: '10px' }} data-testid="pstack-sharpen-output">
            {sharpenResult.antiPatchWarnings.map((w, i) => (
              <div key={i} class="pstack-alert-warn">{w}</div>
            ))}
            {sharpenResult.sprawlSignals.map((s, i) => (
              <div key={i} class="pstack-alert-warn">{s}</div>
            ))}
            <div class="row-card">
              <div>
                <div class="row-title" style={{ fontSize: '12.5px' }}>核心瓶颈：{sharpenResult.primaryBottleneck}</div>
                {sharpenResult.deferredScope.length > 0 ? (
                  <div class="row-sub">暂缓支线：{sharpenResult.deferredScope.join('；')}</div>
                ) : null}
              </div>
            </div>
            <pre class="prompt-code-box">{sharpenResult.sharpenedPrompt}</pre>
            <OutputActionBar text={sharpenResult.sharpenedPrompt} hasSession={hasSession} busy={busy} onCopyText={onCopyText} onDispatchText={onDispatchText} />
          </div>
        ) : null}

        {mode === 'arena' && arenaPlan ? (
          <div class="list" style={{ marginTop: '10px' }} data-testid="pstack-arena-output">
            <div class="row-card">
              <span class="row-title">Arena ID: {arenaPlan.arenaId}</span>
              <span class="pill pill-accent">{arenaPlan.candidates.length} 隔离原型</span>
            </div>
            <div class="pstack-restatement-grid">
              {arenaPlan.candidates.map(c => (
                <div key={c.id} class="pstack-mini-card">
                  <div class="row-title" style={{ fontSize: '12.5px' }}>{c.label} ({c.id})</div>
                  <div class="row-sub">{c.approach}</div>
                  <div class="mono" style={{ marginTop: '4px', wordBreak: 'break-all' }}>{c.branchName}</div>
                </div>
              ))}
            </div>
            <pre class="prompt-code-box">
              {[
                `# Arena Goal: ${arenaPlan.goal}`,
                ...arenaPlan.candidates.map(c => `git worktree add -b "${c.branchName}" "${c.worktreePath}"`),
                `# Verify: ${arenaPlan.verifyCommands.join(' && ')}`,
                ...arenaPlan.cleanupCommands,
              ].join('\n')}
            </pre>
          </div>
        ) : null}
      </div>
    </div>
  )
}
