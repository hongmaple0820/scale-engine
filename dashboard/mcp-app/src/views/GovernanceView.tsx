import { useState } from 'preact/hooks'
import { DiffViewer } from '../components/DiffViewer'
import { Drawer } from '../components/Drawer'
import type {
  AppActionResponse,
  CustomRuleEntry,
  EvolutionCandidate,
  GovernanceSubTab,
  ReviewDecision,
  RuleSeverity,
  StudioAppState,
} from '../types'
import { AgentsSubView, WorkspaceSubView } from './GovernanceSubViews'

interface GovernanceViewProps {
  state: StudioAppState
  subTab: GovernanceSubTab
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** 治理进化领域视图：规范中心、L3 Diff 进化审核、多平台插件与项目工作区发布。 */
export function GovernanceView({ state, subTab, busy, onRunAction }: GovernanceViewProps) {
  if (subTab === 'agents') {
    return <AgentsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'workspace') {
    return <WorkspaceSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'evolution') {
    return <EvolutionSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  return <StandardsSubView state={state} busy={busy} onRunAction={onRunAction} />
}

interface SubViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

function StandardsSubView({ state, busy, onRunAction }: SubViewProps) {
  const [innerTab, setInnerTab] = useState<'gates' | 'custom' | 'local' | 'constitution'>('gates')
  const [editingRule, setEditingRule] = useState<Partial<CustomRuleEntry> | null>(null)
  const [ruleId, setRuleId] = useState('')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('craftsmanship')
  const [severity, setSeverity] = useState<RuleSeverity>('block')
  const [guidance, setGuidance] = useState('')
  const [pattern, setPattern] = useState('')
  const [armedDeleteId, setArmedDeleteId] = useState<string | null>(null)
  const [localMd, setLocalMd] = useState(state.standards.custom.localMarkdown)
  const [selectedDocId, setSelectedDocId] = useState('constitution')

  const openRuleDrawer = (rule?: CustomRuleEntry) => {
    setRuleId(rule?.id ?? '')
    setTitle(rule?.title ?? '')
    setCategory(rule?.category ?? 'craftsmanship')
    setSeverity(rule?.severity ?? 'block')
    setGuidance(rule?.guidance ?? '')
    setPattern(rule?.pattern ?? '')
    setEditingRule(rule ?? {})
  }

  const submitRule = async () => {
    if (!ruleId.trim() || !title.trim() || !guidance.trim()) return
    const res = await onRunAction('save_custom_rule', {
      ruleId: ruleId.trim(),
      title: title.trim(),
      category: category.trim() || 'custom',
      severity,
      guidance: guidance.trim(),
      ...(pattern.trim() ? { pattern: pattern.trim() } : {}),
    }, '自定义规则已保存并同步全平台')
    if (res.ok !== false) setEditingRule(null)
  }

  const activeDoc = selectedDocId === 'constitution'
    ? { title: 'SCALE 全局工程宪法', path: state.standards.constitution.path, content: state.standards.constitution.content }
    : (() => {
        const mod = state.standards.modules.find(m => m.id === selectedDocId) ?? state.standards.modules[0]
        return mod ? { title: mod.fileName, path: mod.id, content: mod.content } : { title: '宪法', path: '', content: '' }
      })()

  return (
    <>
      <div class="toolbar">
        <div class="seg">
          {([
            ['gates', `内置门禁 (${state.standards.builtinGates.length})`],
            ['custom', `自定义规则 (${state.standards.customRulesCount})`],
            ['local', '个人规范'],
            ['constitution', '全局宪法'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" class="seg-btn" data-active={innerTab === id ? 'true' : 'false'} onClick={() => setInnerTab(id)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" class="btn btn-primary btn-sm" onClick={() => openRuleDrawer()}>+ 新建规则</button>
      </div>

      {innerTab === 'gates' ? (
        <div class="card">
          <div class="card-head"><h3 class="card-title">内置 Shield 拦截与编码门禁</h3></div>
          <div class="list">
            {state.standards.builtinGates.map(gate => (
              <div key={gate.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span>{gate.title}</span>
                    <span class="pill pill-neutral">{gate.stage}</span>
                    <span class={`pill pill-${gate.enabled ? 'ok' : 'warn'}`}>{gate.enabled ? gate.severity : '已停用'}</span>
                  </div>
                  <div class="row-sub mono">{gate.id}</div>
                </div>
                <button
                  type="button"
                  class={`btn btn-sm ${gate.enabled ? 'btn-ghost' : 'btn-primary'}`}
                  disabled={busy}
                  onClick={() => void onRunAction('toggle_rule', { ruleId: gate.id, enabled: !gate.enabled }, `规则 ${gate.id} 已更新`)}
                >
                  {gate.enabled ? '停用' : '启用'}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {innerTab === 'custom' ? (
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">用户自定义门禁规则</h3>
            <span class="row-sub mono">{state.standards.custom.dir}</span>
          </div>
          <div class="list">
            {state.standards.custom.customRules.length === 0 ? (
              <div class="row-card"><span class="row-sub">暂无自定义规则</span></div>
            ) : state.standards.custom.customRules.map(rule => (
              <div key={rule.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span>{rule.title}</span>
                    <span class="pill pill-accent">{rule.category}</span>
                    <span class={`pill pill-${rule.enabled ? 'ok' : 'warn'}`}>{rule.enabled ? rule.severity : '已停用'}</span>
                  </div>
                  <div class="row-sub">{rule.guidance}</div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-ghost btn-sm" onClick={() => openRuleDrawer(rule)}>编辑</button>
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void onRunAction('toggle_rule', { ruleId: rule.id, enabled: !rule.enabled }, `规则 ${rule.id} 状态已更新`)}
                  >
                    {rule.enabled ? '停用' : '启用'}
                  </button>
                  <button
                    type="button"
                    class="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={() => {
                      if (armedDeleteId === rule.id) {
                        setArmedDeleteId(null)
                        void onRunAction('delete_custom_rule', { ruleId: rule.id }, `规则 ${rule.id} 已删除`)
                      } else {
                        setArmedDeleteId(rule.id)
                      }
                    }}
                  >
                    {armedDeleteId === rule.id ? '确认删除' : '删除'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {innerTab === 'local' ? (
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">个人工程规范（rules.local.md）</h3>
            <span class="row-sub mono">{state.standards.custom.localMarkdownPath}</span>
          </div>
          <textarea class="textarea" style={{ minHeight: '240px' }} value={localMd} onInput={e => setLocalMd((e.target as HTMLTextAreaElement).value)} />
          <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '10px' }}>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void onRunAction('save_local_markdown', { content: localMd }, '个人规范已保存并全平台同步')}>
              保存并全平台同步
            </button>
          </div>
        </div>
      ) : null}

      {innerTab === 'constitution' ? (
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">{activeDoc.title}</h3>
            <select class="select" style={{ maxWidth: '240px' }} value={selectedDocId} onChange={e => setSelectedDocId((e.target as HTMLSelectElement).value)}>
              <option value="constitution">总纲 · AGENTS.md</option>
              {state.standards.modules.map(m => <option key={m.id} value={m.id}>{m.fileName}</option>)}
            </select>
          </div>
          <pre class="row-card mono" style={{ margin: 0, whiteSpace: 'pre-wrap', maxHeight: '380px', overflow: 'auto' }}>{activeDoc.content}</pre>
        </div>
      ) : null}

      <Drawer
        open={Boolean(editingRule)}
        title={editingRule?.id ? `编辑规则 · ${editingRule.id}` : '新建自定义规范规则'}
        onClose={() => setEditingRule(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingRule(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void submitRule()}>保存并同步</button>
          </>
        )}
      >
        <div class="field">
          <span class="field-label">规则 ID</span>
          <input class="input" value={ruleId} disabled={Boolean(editingRule?.id)} placeholder="custom-no-console" onInput={e => setRuleId((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">标题</span>
          <input class="input" value={title} placeholder="生产代码禁止遗留调试日志" onInput={e => setTitle((e.target as HTMLInputElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">分类 / 级别</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input class="input" value={category} onInput={e => setCategory((e.target as HTMLInputElement).value)} />
            <select class="select" style={{ width: '140px' }} value={severity} onChange={e => setSeverity((e.target as HTMLSelectElement).value as RuleSeverity)}>
              <option value="block">block</option>
              <option value="warn">warn</option>
              <option value="off">off</option>
            </select>
          </div>
        </div>
        <div class="field">
          <span class="field-label">规则正文（注入全平台 Prompt）</span>
          <textarea class="textarea" value={guidance} onInput={e => setGuidance((e.target as HTMLTextAreaElement).value)} />
        </div>
        <div class="field">
          <span class="field-label">正则拦截表达式（可选）</span>
          <input class="input mono" value={pattern} placeholder="console\\.log\\(" onInput={e => setPattern((e.target as HTMLInputElement).value)} />
        </div>
      </Drawer>
    </>
  )
}

function EvolutionSubView({ state, busy, onRunAction }: SubViewProps) {
  const [filter, setFilter] = useState<'pending-review' | 'all' | 'approved' | 'shadow' | 'rejected'>('pending-review')
  const [reviewing, setReviewing] = useState<EvolutionCandidate | null>(null)
  const [editedText, setEditedText] = useState('')
  const [proposing, setProposing] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newCat, setNewCat] = useState('craftsmanship')
  const [newSev, setNewSev] = useState<'block' | 'warn'>('block')
  const [newText, setNewText] = useState('')
  const [armedAuditId, setArmedAuditId] = useState<string | null>(null)

  const list = filter === 'all' ? state.evolution.candidates : state.evolution.candidates.filter(c => c.status === filter)

  const submitReview = async (decision: ReviewDecision) => {
    if (!reviewing) return
    const target = reviewing
    setReviewing(null)
    await onRunAction('review_candidate', {
      candidateId: target.id,
      decision,
      ...(editedText.trim() !== target.proposedRuleText.trim() ? { editedText: editedText.trim() } : {}),
    }, 'L3 进化审核结论已生效并同步')
  }

  const submitPropose = async () => {
    if (!newTitle.trim() || !newText.trim()) return
    setProposing(false)
    await onRunAction('propose_candidate', {
      title: newTitle.trim(),
      category: newCat.trim() || 'custom',
      severity: newSev,
      guidance: newText.trim(),
    }, '已提交进化候选规范')
    setNewTitle('')
    setNewText('')
  }

  return (
    <>
      <div class="toolbar">
        <div class="seg">
          {([
            ['pending-review', '待审核'],
            ['all', '全部'],
            ['approved', '已采纳'],
            ['shadow', '影子试跑'],
            ['rejected', '已驳回'],
          ] as const).map(([id, label]) => (
            <button key={id} type="button" class="seg-btn" data-active={filter === id ? 'true' : 'false'} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
        <button type="button" class="btn btn-primary btn-sm" onClick={() => setProposing(true)}>+ 提交规范提议</button>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">{`进化候选队列 (${list.length})`}</h3></div>
        <div class="list">
          {list.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前筛选下无候选规则</span></div>
          ) : list.map(cand => (
            <div key={cand.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span>{cand.title}</span>
                  <span class={`pill pill-${cand.status === 'approved' ? 'ok' : cand.status === 'rejected' ? 'error' : 'warn'}`}>{cand.status}</span>
                  <span class="pill pill-neutral num">{`命中 ${cand.hitCount}`}</span>
                </div>
                <div class="row-sub">{cand.proposedRuleText}</div>
              </div>
              {cand.status === 'pending-review' || cand.status === 'shadow' ? (
                <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => { setReviewing(cand); setEditedText(cand.proposedRuleText) }}>
                  Diff 审核
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">L3 审核历史与一键回滚</h3></div>
        <div class="list">
          {state.evolution.audits.length === 0 ? (
            <div class="row-card"><span class="row-sub">暂无审核快照</span></div>
          ) : state.evolution.audits.map(item => (
            <div key={item.auditId} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="mono">{`${item.action} · ${item.candidateId ?? item.auditId}`}</span>
                  <span class="pill pill-neutral">{item.decision ?? item.action}</span>
                </div>
                <div class="row-sub">{`${new Date(item.timestamp).toLocaleString()} · ${item.reviewer} · ${item.rationale}`}</div>
              </div>
              {item.action === 'review' && item.decision !== 'reject' ? (
                <button
                  type="button"
                  class="btn btn-danger btn-sm"
                  disabled={busy}
                  onClick={() => {
                    if (armedAuditId === item.auditId) {
                      setArmedAuditId(null)
                      void onRunAction('rollback_evolution', { auditId: item.auditId }, '已回滚至变更前快照')
                    } else {
                      setArmedAuditId(item.auditId)
                    }
                  }}
                >
                  {armedAuditId === item.auditId ? '确认回滚' : '回滚'}
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <Drawer
        open={Boolean(reviewing)}
        title={`L3 人工 Diff 审核 · ${reviewing?.title ?? ''}`}
        onClose={() => setReviewing(null)}
        footer={reviewing ? (
          <>
            <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void submitReview('reject')}>驳回</button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void submitReview('shadow')}>影子试跑</button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              disabled={busy}
              onClick={() => void submitReview(editedText.trim() !== reviewing.proposedRuleText.trim() ? 'edit-approve' : 'approve')}
            >
              {editedText.trim() !== reviewing.proposedRuleText.trim() ? '修订并入库' : '采纳生效'}
            </button>
          </>
        ) : null}
      >
        {reviewing ? (
          <>
            <div class="field">
              <span class="field-label">修订规范正文（可直接修改后比对）</span>
              <textarea class="textarea" value={editedText} onInput={e => setEditedText((e.target as HTMLTextAreaElement).value)} />
            </div>
            <div class="field">
              <span class="field-label">变更前后 Diff 对比</span>
              <DiffViewer beforeText={reviewing.proposedRuleText} afterText={editedText} />
            </div>
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={proposing}
        title="提交规范进化提议"
        onClose={() => setProposing(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setProposing(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void submitPropose()}>提交入队</button>
          </>
        )}
      >
        <div class="field"><span class="field-label">标题</span><input class="input" value={newTitle} onInput={e => setNewTitle((e.target as HTMLInputElement).value)} /></div>
        <div class="field">
          <span class="field-label">分类与级别</span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <input class="input" value={newCat} onInput={e => setNewCat((e.target as HTMLInputElement).value)} />
            <select class="select" style={{ width: '130px' }} value={newSev} onChange={e => setNewSev((e.target as HTMLSelectElement).value as 'block' | 'warn')}>
              <option value="block">block</option>
              <option value="warn">warn</option>
            </select>
          </div>
        </div>
        <div class="field"><span class="field-label">建议规则正文</span><textarea class="textarea" value={newText} onInput={e => setNewText((e.target as HTMLTextAreaElement).value)} /></div>
      </Drawer>
    </>
  )
}
