import { useMemo, useState } from 'preact/hooks'
import {
  ACADEMY_DOMAIN_LABELS,
  type AcademyCoachPromptResult,
  type AcademyDomainTag,
  type AcademyLearningPath,
  type AcademyReviewRating,
  type AcademyStudyCard,
  type MilestoneStatus,
} from '../../../../src/shared/academyTypes.js'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { EmptyState } from '../components/StateNotice'
import { copyContentText } from '../utils/contentStudio'
import type { AppActionResponse, StudioAppState } from '../types'

interface LearningAcademyViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const DOMAINS: readonly AcademyDomainTag[] = [
  'ai-engineering',
  'architecture',
  'frontend-craft',
  'security-ops',
  'product-thinking',
  'general',
]

const STARTER_TPLS: ReadonlyArray<{ id: string; title: string; domain: AcademyDomainTag; desc: string }> = [
  { id: 'tpl-ai-agent', title: 'AI Agent 工程化与 MCP 实战', domain: 'ai-engineering', desc: '工具契约、上下文瘦身、副作用门禁与记忆沉淀' },
  { id: 'tpl-system-arch', title: '高性能系统架构与可靠性工程', domain: 'architecture', desc: '冷启动诊断、原子写入、并发锁与三方无冲突合并' },
  { id: 'tpl-product-craft', title: '克制高端界面与多端交互审美', domain: 'frontend-craft', desc: '去 AI 模板味、信息降噪与 390px 移动端原生体验' },
]

const MILESTONE_NEXT: Record<MilestoneStatus, MilestoneStatus> = {
  todo: 'learning',
  learning: 'mastered',
  mastered: 'todo',
}

const MILESTONE_LABEL: Record<MilestoneStatus, string> = {
  todo: '待开始',
  learning: '学习中',
  mastered: '已掌握',
}

/** 人机共学与认知成长台（#academy）：SM-2 间隔重复主动回忆 + 费曼苏格拉底 AI 导师 + 学习路线里程碑 + MemoryBrain 双向闭环。 */
export function LearningAcademyView({ state, busy, onRunAction, onToast }: LearningAcademyViewProps) {
  const academy = state.academy
  const paths = academy?.paths ?? []
  const cards = academy?.cards ?? []
  const defaultSession = state.integrations.sessions[0]

  const [tab, setTab] = useState<'review' | 'paths' | 'coach'>('review')
  const [revealedCardId, setRevealedCardId] = useState<string | null>(null)
  const [feynmanDraft, setFeynmanDraft] = useState('')
  const [coachResult, setCoachResult] = useState<AcademyCoachPromptResult | null>(null)

  // AI Coach Lab form
  const [coachTopic, setCoachTopic] = useState('')
  const [coachMode, setCoachMode] = useState<'research' | 'feynman' | 'practice'>('research')
  const [coachLevel, setCoachLevel] = useState('进阶实战工程师')

  // Create Path / Card Drawers
  const [pathOpen, setPathOpen] = useState(false)
  const [pathTitle, setPathTitle] = useState('')
  const [pathDomain, setPathDomain] = useState<AcademyDomainTag>('ai-engineering')
  const [pathSummary, setPathSummary] = useState('')

  const [cardOpen, setCardOpen] = useState(false)
  const [cardTitle, setCardTitle] = useState('')
  const [cardDomain, setCardDomain] = useState<AcademyDomainTag>('ai-engineering')
  const [cardQuestion, setCardQuestion] = useState('')
  const [cardAnswer, setCardAnswer] = useState('')
  const [cardTags, setCardTags] = useState('')

  const [deleteCardTarget, setDeleteCardTarget] = useState<AcademyStudyCard | null>(null)
  const [deletePathTarget, setDeletePathTarget] = useState<AcademyLearningPath | null>(null)

  const dueCards = useMemo(() => {
    const now = Date.now()
    return cards
      .filter(c => Date.parse(c.dueAt) <= now)
      .sort((a, b) => a.masteryScore - b.masteryScore)
  }, [cards])

  const activeCard = dueCards[0] ?? cards[0] ?? null
  const isRevealed = Boolean(activeCard && revealedCardId === activeCard.id)

  const handleReview = async (rating: AcademyReviewRating) => {
    if (!activeCard) return
    const res = await onRunAction(
      'academy_review_card',
      {
        cardId: activeCard.id,
        rating,
        ...(feynmanDraft.trim() ? { feynmanNote: feynmanDraft.trim() } : {}),
      },
      rating === 1 ? '已标记明天重学' : rating === 4 ? '已精通，拉长复习间隔' : '已完成本轮 SM-2 记忆强化',
    )
    if (res.ok !== false) {
      setRevealedCardId(null)
      setFeynmanDraft('')
    }
  }

  const requestCoachPrompt = async (opts: {
    mode: 'feynman' | 'research' | 'practice'
    topic: string
    question?: string
    answer?: string
    feynmanNote?: string
    level?: string
  }) => {
    const res = await onRunAction('academy_build_coach_prompt', opts)
    if (res.academyCoachPrompt) {
      setCoachResult(res.academyCoachPrompt as AcademyCoachPromptResult)
    }
  }

  const handleCreatePath = async () => {
    const res = await onRunAction('academy_save_path', {
      title: pathTitle.trim(),
      domain: pathDomain,
      summary: pathSummary.trim(),
    }, `已创建学习路线「${pathTitle.trim()}」`)
    if (res.ok !== false) {
      setPathOpen(false)
      setPathTitle('')
      setPathSummary('')
    }
  }

  const handleCreateCard = async () => {
    const res = await onRunAction('academy_save_card', {
      title: cardTitle.trim(),
      domain: cardDomain,
      question: cardQuestion.trim(),
      answer: cardAnswer.trim(),
      tags: cardTags,
    }, `已新增主动回忆知识卡「${cardTitle.trim()}」`)
    if (res.ok !== false) {
      setCardOpen(false)
      setCardTitle('')
      setCardQuestion('')
      setCardAnswer('')
      setCardTags('')
    }
  }

  const memoryNodes = state.knowledge.memory.nodes.slice(0, 6)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="learning-academy-view">
      {/* KPI Header */}
      <div class="kpi-grid">
        <div class="kpi">
          <span class="kpi-label">今日到期复习 (SM-2)</span>
          <span class="kpi-val">{String(academy?.dueCount ?? 0)}</span>
          <span class="row-sub num">{`今日已学 ${academy?.reviewedToday ?? 0} 张 · 总计 ${cards.length} 张`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">已掌握知识卡</span>
          <span class="kpi-val">{String(academy?.masteredCount ?? 0)}</span>
          <span class="row-sub num">{`平均掌握度 ${academy?.avgMastery ?? 0}%`}</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">连续学习记录</span>
          <span class="kpi-val">{`${academy?.streakDays ?? 0} 天`}</span>
          <span class="row-sub">{`${paths.length} 条学习路线 · 云端可漫游`}</span>
        </div>
      </div>

      {/* Mode Switcher */}
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="seg" data-testid="academy-tabs">
          <button type="button" class="seg-btn" data-testid="academy-tab-review" data-active={tab === 'review' ? 'true' : 'false'} onClick={() => setTab('review')}>
            {`今日复习 (${academy?.dueCount ?? 0})`}
          </button>
          <button type="button" class="seg-btn" data-testid="academy-tab-paths" data-active={tab === 'paths' ? 'true' : 'false'} onClick={() => setTab('paths')}>
            {`学习路线 (${paths.length})`}
          </button>
          <button type="button" class="seg-btn" data-testid="academy-tab-coach" data-active={tab === 'coach' ? 'true' : 'false'} onClick={() => setTab('coach')}>
            AI 引导导师与知识库
          </button>
        </div>
        <div class="row-actions" style={{ gap: '6px' }}>
          <button type="button" class="btn btn-soft btn-sm" data-testid="academy-new-path-btn" onClick={() => setPathOpen(true)}>
            + 新建路线
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="academy-new-card-btn" onClick={() => setCardOpen(true)}>
            + 新建知识卡
          </button>
        </div>
      </div>

      {/* TAB 1: SM-2 Active Recall & Feynman Study Deck */}
      {tab === 'review' ? (
        activeCard ? (
          <div class="card academy-deck-card" data-testid="academy-review-deck">
            <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <div>
                <span class="meta-kind">{ACADEMY_DOMAIN_LABELS[activeCard.domain]}</span>
                <h3 class="card-title" style={{ marginTop: '4px' }}>{activeCard.title}</h3>
              </div>
              <div class="row-actions" style={{ gap: '6px' }}>
                <span class="pill pill-accent num">{`掌握度 ${activeCard.masteryScore}%`}</span>
                <span class="row-sub num">{dueCards.length > 0 ? `到期队列 ${dueCards.length} 张` : '今日到期已清空 · 自由巩固'}</span>
              </div>
            </div>

            <div class="academy-question-box">
              <div class="field-label">主动回忆问题</div>
              <p style={{ margin: '6px 0 0', fontSize: '15px', lineHeight: 1.65, color: 'var(--ink-1)', fontWeight: 550 }}>
                {activeCard.question}
              </p>
            </div>

            <div class="field" style={{ marginTop: '12px' }}>
              <span class="field-label">费曼复述（先用自己的话写出核心原理，再核对解析或召唤 AI 追问）</span>
              <textarea
                class="textarea"
                rows={3}
                data-testid="academy-feynman-input"
                placeholder="试着用通俗语言讲清本质、边界条件与反例……"
                value={feynmanDraft || activeCard.feynmanNote || ''}
                onInput={e => setFeynmanDraft((e.target as HTMLTextAreaElement).value)}
              />
            </div>

            <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginTop: '8px' }}>
              <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  data-testid="academy-reveal-answer-btn"
                  onClick={() => setRevealedCardId(isRevealed ? null : activeCard.id)}
                >
                  {isRevealed ? '隐藏解析' : '核对核心解析'}
                </button>
                <button
                  type="button"
                  class="btn btn-soft btn-sm"
                  data-testid="academy-feynman-coach-btn"
                  disabled={busy}
                  onClick={() => void requestCoachPrompt({
                    mode: 'feynman',
                    topic: activeCard.title,
                    question: activeCard.question,
                    answer: activeCard.answer,
                    feynmanNote: feynmanDraft || activeCard.feynmanNote,
                  })}
                >
                  <Icon name="sparkles" size={12} /><span>AI 苏格拉底追问</span>
                </button>
              </div>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="academy-promote-memory-btn"
                disabled={busy}
                onClick={() => void onRunAction('academy_promote_to_memory', {
                  title: `学习沉淀: ${activeCard.title}`,
                  summary: `${activeCard.answer}${feynmanDraft.trim() ? `\n个人费曼心得：${feynmanDraft.trim()}` : ''}`,
                }, '已将掌握的认知沉淀回项目 MemoryBrain')}
              >
                沉淀回项目记忆
              </button>
            </div>

            {isRevealed ? (
              <div class="academy-answer-box" data-testid="academy-answer-box">
                <div class="field-label">核心原理解析与边界</div>
                <p style={{ margin: '6px 0 12px', fontSize: '14px', lineHeight: 1.72, color: 'var(--ink-1)' }}>
                  {activeCard.answer}
                </p>
                <div class="field-label" style={{ marginBottom: '6px' }}>按真实回忆程度打分（SM-2 自动排定下次复习时间）</div>
                <div class="academy-rating-grid">
                  {([
                    [1, '忘记 · 明天重学', 'btn-danger'],
                    [2, '困难 · 缩短间隔', 'btn-ghost'],
                    [3, '良好 · 正常巩固', 'btn-soft'],
                    [4, '精通 · 拉长周期', 'btn-primary'],
                  ] as const).map(([score, label, cls]) => (
                    <button
                      key={score}
                      type="button"
                      class={`btn ${cls} btn-sm`}
                      data-testid={`academy-rate-${score}`}
                      disabled={busy}
                      onClick={() => void handleReview(score)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div class="card" data-testid="academy-starter-card">
            <div class="card-head">
              <h3 class="card-title">从精选体系化路线开启人机共学</h3>
            </div>
            <div class="item-grid">
              {STARTER_TPLS.map(tpl => (
                <div key={tpl.id} class="item-card">
                  <span class="meta-kind">{ACADEMY_DOMAIN_LABELS[tpl.domain]}</span>
                  <h4 style={{ margin: '4px 0', fontSize: '14px', fontWeight: 650 }}>{tpl.title}</h4>
                  <p class="row-sub" style={{ margin: '0 0 10px' }}>{tpl.desc}</p>
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    data-testid={`academy-seed-${tpl.id}`}
                    disabled={busy}
                    onClick={() => void onRunAction('academy_seed_template', { templateId: tpl.id }, `已导入「${tpl.title}」路线与复习闪卡`)}
                  >
                    一键导入路线与闪卡
                  </button>
                </div>
              ))}
            </div>
          </div>
        )
      ) : null}

      {/* TAB 2: Structured Learning Roadmaps & Milestones */}
      {tab === 'paths' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="academy-paths-panel">
          <div class="card">
            <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <h3 class="card-title">快速导入内置成长路线</h3>
              <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
                {STARTER_TPLS.map(tpl => (
                  <button
                    key={tpl.id}
                    type="button"
                    class="btn btn-soft btn-sm"
                    data-testid={`academy-quick-seed-${tpl.id}`}
                    disabled={busy}
                    onClick={() => void onRunAction('academy_seed_template', { templateId: tpl.id }, `已导入「${tpl.title}」`)}
                  >
                    {`+ ${tpl.title.slice(0, 10)}`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {paths.length === 0 ? (
            <EmptyState icon="book" title="暂无学习路线" description="导入上方精选路线或新建你自己的阶段学习计划，每个里程碑都可召唤 AI 出实战题。" actionLabel="新建学习路线" onAction={() => setPathOpen(true)} />
          ) : paths.map(p => {
            const done = p.milestones.filter(m => m.status === 'mastered').length
            const pct = p.milestones.length > 0 ? Math.round((done / p.milestones.length) * 100) : 0
            return (
              <div key={p.id} class="card" data-testid={`academy-path-${p.id}`}>
                <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
                  <div>
                    <span class="meta-kind">{ACADEMY_DOMAIN_LABELS[p.domain]}</span>
                    <h3 class="card-title" style={{ marginTop: '3px' }}>{p.title}</h3>
                    {p.summary ? <div class="row-sub" style={{ marginTop: '2px' }}>{p.summary}</div> : null}
                  </div>
                  <div class="row-actions" style={{ gap: '6px' }}>
                    <span class="pill pill-ok num">{`${done}/${p.milestones.length} (${pct}%)`}</span>
                    <button
                      type="button"
                      class="btn btn-soft btn-sm"
                      onClick={() => void requestCoachPrompt({ mode: 'practice', topic: p.title })}
                    >
                      AI 出实战题
                    </button>
                    <button type="button" class="btn btn-ghost btn-sm" title="删除路线" onClick={() => setDeletePathTarget(p)}>
                      <Icon name="trash" size={12} />
                    </button>
                  </div>
                </div>
                <div class="list" style={{ marginTop: '8px' }}>
                  {p.milestones.map(ms => (
                    <div key={ms.id} class="row-card">
                      <div class="row-main">
                        <div class="row-title">
                          <span style={{ fontWeight: 600 }}>{ms.title}</span>
                          <span class={`pill pill-${ms.status === 'mastered' ? 'ok' : ms.status === 'learning' ? 'accent' : 'neutral'}`}>
                            {MILESTONE_LABEL[ms.status]}
                          </span>
                        </div>
                        {ms.goal ? <div class="row-sub">{ms.goal}</div> : null}
                        {ms.practiceTask ? <div class="row-sub mono">{`实操练习: ${ms.practiceTask}`}</div> : null}
                      </div>
                      <div class="row-actions">
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          disabled={busy}
                          onClick={() => void onRunAction('academy_update_milestone', {
                            pathId: p.id,
                            milestoneId: ms.id,
                            status: MILESTONE_NEXT[ms.status],
                          })}
                        >
                          {`标记为${MILESTONE_LABEL[MILESTONE_NEXT[ms.status]]}`}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {/* TAB 3: AI Learning Coach Lab + Human/AI Knowledge Bridge */}
      {tab === 'coach' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="academy-coach-panel">
          <div class="card">
            <div class="card-head">
              <h3 class="card-title">AI 认知引导导师（调研前沿 / 苏格拉底追问 / 刻意练习）</h3>
            </div>
            <div class="settings-form-grid">
              <div class="field-group">
                <label class="field-label">你想深入掌握的主题</label>
                <input
                  class="input"
                  data-testid="academy-coach-topic-input"
                  placeholder="如：SQLite WAL 并发原理 / WebGPU 着色器 / 分布式共识"
                  value={coachTopic}
                  onInput={e => setCoachTopic((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="field-group">
                <label class="field-label">目标深度</label>
                <input class="input" value={coachLevel} onInput={e => setCoachLevel((e.target as HTMLInputElement).value)} />
              </div>
            </div>
            <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
              <div class="seg">
                {([
                  ['research', '权威调研 & 提炼闪卡'],
                  ['feynman', '费曼苏格拉底追问'],
                  ['practice', '刻意练习实战出题'],
                ] as const).map(([m, lbl]) => (
                  <button key={m} type="button" class="seg-btn" data-active={coachMode === m ? 'true' : 'false'} onClick={() => setCoachMode(m)}>
                    {lbl}
                  </button>
                ))}
              </div>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid="academy-generate-coach-btn"
                disabled={busy || !coachTopic.trim()}
                onClick={() => void requestCoachPrompt({ mode: coachMode, topic: coachTopic.trim(), level: coachLevel })}
              >
                <Icon name="sparkles" size={12} /><span>生成 AI 引导指令</span>
              </button>
            </div>
          </div>

          {memoryNodes.length > 0 ? (
            <div class="card">
              <div class="card-head">
                <h3 class="card-title">把项目 MemoryBrain 经验转为人类复习卡</h3>
              </div>
              <div class="list">
                {memoryNodes.map(n => (
                  <div key={n.id} class="row-card">
                    <div class="row-main">
                      <div class="row-title"><span style={{ fontWeight: 600 }}>{n.title}</span><span class="meta-kind">{n.type}</span></div>
                      <div class="row-sub">{n.summary.slice(0, 120)}</div>
                    </div>
                    <button
                      type="button"
                      class="btn btn-soft btn-sm"
                      disabled={busy}
                      onClick={() => void onRunAction('academy_save_card', {
                        title: n.title,
                        domain: 'architecture',
                        question: `在项目实践中，为什么需要遵守「${n.title}」？违背会有什么后果？`,
                        answer: n.summary,
                        sourceRef: `memory:${n.id}`,
                        tags: ['memory-bridge', n.type],
                      }, `已将「${n.title}」转为人类学习闪卡`)}
                    >
                      转为复习卡
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div class="card">
            <div class="card-head">
              <h3 class="card-title">{`全部知识卡库 (${cards.length})`}</h3>
            </div>
            <div class="list">
              {cards.length === 0 ? (
                <div class="row-card"><span class="row-sub">暂无知识卡，可在上方导入路线或新建。</span></div>
              ) : cards.map(c => (
                <div key={c.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span style={{ fontWeight: 600 }}>{c.title}</span>
                      <span class="pill pill-accent num">{`${c.masteryScore}%`}</span>
                    </div>
                    <div class="row-sub">{c.question}</div>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => { setTab('review'); setRevealedCardId(null) }}>去复习</button>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => setDeleteCardTarget(c)}>
                      <Icon name="trash" size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Coach Prompt Output Drawer */}
      <Drawer
        open={Boolean(coachResult)}
        title={coachResult?.title ?? 'AI 导师引导指令'}
        onClose={() => setCoachResult(null)}
        footer={coachResult ? (
          <>
            <button
              type="button"
              class="btn btn-soft btn-sm"
              data-testid="academy-copy-coach-btn"
              onClick={() => void copyContentText(coachResult.prompt).then(() => onToast('已复制 AI 引导学习指令', 'ok'))}
            >
              <Icon name="copy" size={12} /><span>复制指令</span>
            </button>
            {defaultSession ? (
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void onRunAction(
                  'send_control_message',
                  { sessionId: defaultSession.sessionId, text: coachResult.prompt, dryRun: defaultSession.mode === 'dry-run' },
                  `已派发给 ${defaultSession.name} 开启互动引导`,
                )}
              >
                <Icon name="play" size={12} /><span>派发给 Agent 开始引导</span>
              </button>
            ) : null}
          </>
        ) : null}
      >
        {coachResult ? (
          <pre class="prompt-code-box" data-testid="academy-coach-prompt-text">{coachResult.prompt}</pre>
        ) : null}
      </Drawer>

      {/* New Path Drawer */}
      <Drawer
        open={pathOpen}
        title="新建体系化学习路线"
        onClose={() => setPathOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setPathOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" data-testid="academy-save-path-submit" disabled={busy || !pathTitle.trim()} onClick={() => void handleCreatePath()}>创建路线</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">路线名称 *</span><input class="input" data-testid="academy-path-title-input" placeholder="如：深入理解 Rust 异步与内存安全" value={pathTitle} onInput={e => setPathTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field">
          <span class="field-label">领域分类</span>
          <select class="select" value={pathDomain} onChange={e => setPathDomain((e.target as HTMLSelectElement).value as AcademyDomainTag)}>
            {DOMAINS.map(d => <option key={d} value={d}>{ACADEMY_DOMAIN_LABELS[d]}</option>)}
          </select>
        </div>
        <div class="field"><span class="field-label">目标简介</span><textarea class="textarea" rows={3} value={pathSummary} onInput={e => setPathSummary((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>

      {/* New Card Drawer */}
      <Drawer
        open={cardOpen}
        title="新建主动回忆知识卡"
        onClose={() => setCardOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setCardOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" data-testid="academy-save-card-submit" disabled={busy || !cardTitle.trim() || !cardQuestion.trim() || !cardAnswer.trim()} onClick={() => void handleCreateCard()}>保存知识卡</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">概念标题 *</span><input class="input" data-testid="academy-card-title-input" value={cardTitle} onInput={e => setCardTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field">
          <span class="field-label">领域分类</span>
          <select class="select" value={cardDomain} onChange={e => setCardDomain((e.target as HTMLSelectElement).value as AcademyDomainTag)}>
            {DOMAINS.map(d => <option key={d} value={d}>{ACADEMY_DOMAIN_LABELS[d]}</option>)}
          </select>
        </div>
        <div class="field"><span class="field-label">主动回忆问题（正面）*</span><textarea class="textarea" rows={2} data-testid="academy-card-q-input" value={cardQuestion} onInput={e => setCardQuestion((e.target as HTMLTextAreaElement).value)} /></div>
        <div class="field"><span class="field-label">核心解析与边界（背面）*</span><textarea class="textarea" rows={4} data-testid="academy-card-a-input" value={cardAnswer} onInput={e => setCardAnswer((e.target as HTMLTextAreaElement).value)} /></div>
        <div class="field"><span class="field-label">标签（逗号分隔）</span><input class="input" value={cardTags} onInput={e => setCardTags((e.target as HTMLInputElement).value)} /></div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteCardTarget)}
        title="删除知识卡"
        message={`确认删除知识卡「${deleteCardTarget?.title ?? ''}」及其 SM-2 记忆曲线记录？`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        onCancel={() => setDeleteCardTarget(null)}
        onConfirm={() => {
          if (!deleteCardTarget) return
          const t = deleteCardTarget
          setDeleteCardTarget(null)
          void onRunAction('academy_delete_card', { cardId: t.id }, `已删除知识卡「${t.title}」`)
        }}
      />
      <ConfirmDialog
        open={Boolean(deletePathTarget)}
        title="删除学习路线"
        message={`确认删除学习路线「${deletePathTarget?.title ?? ''}」？关联的知识卡仍会保留。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        onCancel={() => setDeletePathTarget(null)}
        onConfirm={() => {
          if (!deletePathTarget) return
          const t = deletePathTarget
          setDeletePathTarget(null)
          void onRunAction('academy_delete_path', { pathId: t.id }, `已删除学习路线「${t.title}」`)
        }}
      />
    </div>
  )
}
