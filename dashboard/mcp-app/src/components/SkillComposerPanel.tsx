import { useState } from 'preact/hooks'
import type {
  AppActionResponse,
  ComposedSkillWorkflow,
  SkillOutcomeStats,
} from '../types'

interface SkillComposerPanelProps {
  outcomeTopSkills: SkillOutcomeStats[]
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
  onJumpToMarket: (query: string) => void
}

export function SkillComposerPanel({
  outcomeTopSkills,
  busy,
  onRunAction,
  onToast,
  onJumpToMarket,
}: SkillComposerPanelProps) {
  const [task, setTask] = useState('')
  const [level, setLevel] = useState<'S' | 'M' | 'L' | 'CRITICAL'>('M')
  const [filesRaw, setFilesRaw] = useState('')
  const [maxSkills, setMaxSkills] = useState(8)
  const [workflow, setWorkflow] = useState<ComposedSkillWorkflow | null>(null)

  const handleCompose = async () => {
    if (!task.trim()) return
    const files = filesRaw.split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    const res = await onRunAction('skill_compose', {
      task: task.trim(),
      level,
      files,
      maxSkills,
      includeMarketSuggestions: true,
    })
    if (res.composedWorkflow) {
      setWorkflow(res.composedWorkflow)
    }
  }

  const handleSavePlaybook = async () => {
    if (!workflow) return
    const res = await onRunAction('skill_compose_save_playbook', { workflow }, '已保存为工作台 Playbook')
    if (!res.ok) onToast('保存 Playbook 失败', 'error')
  }

  const handleCopyPrompt = async () => {
    if (!workflow) return
    try {
      await navigator.clipboard.writeText(workflow.promptBundle)
      onToast('已复制组合执行 Prompt')
    } catch {
      onToast('无法访问剪贴板，请手动选中复制', 'error')
    }
  }

  return (
    <div data-testid="skill-composer-panel" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">动态技能检索与工作流 DAG 编排</h3>
            <div class="row-sub">自动索引本机全部已启用技能 + 政策必选 + 历史胜率加权，按 DEFINE → PLAN → BUILD → VERIFY → REVIEW → SHIP 拼装无环流水线</div>
          </div>
        </div>
        <div class="list" style={{ gap: '8px' }}>
          <textarea
            class="textarea"
            data-testid="composer-task-input"
            placeholder="输入你的任务目标，例如：设计前端组件并完成 Playwright 端到端验证与 Cloudflare 发版…"
            value={task}
            onInput={e => setTask((e.target as HTMLTextAreaElement).value)}
          />
          <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <select class="select" style={{ width: '115px' }} value={level} onChange={e => setLevel((e.target as HTMLSelectElement).value as 'S' | 'M' | 'L' | 'CRITICAL')}>
              <option value="S">等级 S</option>
              <option value="M">等级 M</option>
              <option value="L">等级 L</option>
              <option value="CRITICAL">等级 CRITICAL</option>
            </select>
            <input
              class="input mono"
              style={{ flex: '1 1 200px' }}
              placeholder="可选：涉及文件（逗号分隔，如 src/App.tsx, tests/e2e/app.spec.ts）"
              value={filesRaw}
              onInput={e => setFilesRaw((e.target as HTMLInputElement).value)}
            />
            <input
              class="input num"
              style={{ width: '90px' }}
              type="number"
              min={2}
              max={16}
              value={maxSkills}
              onInput={e => setMaxSkills(Number((e.target as HTMLInputElement).value) || 8)}
              title="最大组合技能数"
            />
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="composer-run-btn"
              disabled={busy || !task.trim()}
              onClick={() => void handleCompose()}
            >
              智能编排工作流
            </button>
          </div>
        </div>
      </div>

      {workflow ? (
        <div class="card" data-testid="composer-result-card">
          <div class="card-head">
            <div>
              <h3 class="card-title">{`编排结果 · ${workflow.nodes.length} 个技能 / ${workflow.stages.length} 个阶段`}</h3>
              <div class="row-sub mono">{`ID: ${workflow.id} · 扫描本地候选 ${workflow.totalCandidatesScanned} · 元数据预算 ~${workflow.contextBudgetTokens} tokens`}</div>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-soft btn-sm" onClick={() => void handleCopyPrompt()}>
                复制组合 Prompt
              </button>
              <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void handleSavePlaybook()}>
                保存为 Playbook
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px', overflowX: 'auto', paddingBottom: '6px' }}>
            {workflow.stages.map((stage, idx) => (
              <div key={stage.stage} style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                <div class="row-card" style={{ minWidth: '210px', flexDirection: 'column', alignItems: 'stretch', gap: '6px' }}>
                  <div class="row-title">
                    <span class="pill pill-accent">{stage.stage}</span>
                    <span class="row-sub">{`${stage.nodeIds.length} 项`}</span>
                  </div>
                  {stage.nodeIds.map(nodeId => {
                    const node = workflow.nodes.find(n => n.skillId === nodeId)
                    if (!node) return null
                    return (
                      <div key={node.skillId} style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid var(--border, rgba(127,127,127,0.22))' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '4px' }}>
                          <span class="mono" style={{ fontWeight: 600, fontSize: '12px' }}>{node.skillId}</span>
                          <span class={`pill pill-${node.installed ? 'ok' : 'warn'}`}>{node.installed ? '已装' : '缺失'}</span>
                        </div>
                        <div class="row-sub" style={{ marginTop: '4px' }}>
                          {`总分 ${node.score.toFixed(2)} (语义 ${node.lexicalScore.toFixed(2)} / 领域 ${node.domainScore.toFixed(2)} / 胜率 ${node.outcomeBoost >= 0 ? '+' : ''}${node.outcomeBoost.toFixed(2)})`}
                        </div>
                        {!node.installed ? (
                          <button type="button" class="btn btn-ghost btn-sm" style={{ marginTop: '4px' }} onClick={() => onJumpToMarket(node.skillId)}>
                            去云市场安装
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
                {idx < workflow.stages.length - 1 ? <span style={{ alignSelf: 'center', opacity: 0.55 }}>→</span> : null}
              </div>
            ))}
          </div>

          <details style={{ marginTop: '10px' }}>
            <summary style={{ cursor: 'pointer', fontSize: '12px' }}>查看生成的执行 Prompt Bundle</summary>
            <pre class="code-box mono" style={{ marginTop: '6px', maxHeight: '220px', overflow: 'auto', whiteSpace: 'pre-wrap' }}>
              {workflow.promptBundle}
            </pre>
          </details>
        </div>
      ) : null}

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`历史执行胜率榜 (${outcomeTopSkills.length})`}</h3>
          <span class="row-sub">贝叶斯平滑胜率会自动反哺到动态检索排序权重 [-0.15, +0.25]</span>
        </div>
        {outcomeTopSkills.length === 0 ? (
          <div class="row-sub">暂无执行反馈记录。运行 `scale skill outcome --skills a,b --domain frontend --success --gate-passed` 后将自动累计。</div>
        ) : (
          <div class="list">
            {outcomeTopSkills.slice(0, 8).map(stat => (
              <div key={stat.skillId} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span class="mono">{stat.skillId}</span>
                    <span class="pill pill-ok">{`胜率 ${(stat.winRate * 100).toFixed(0)}%`}</span>
                    <span class="pill pill-accent">{`加成 ${stat.outcomeBoost >= 0 ? '+' : ''}${stat.outcomeBoost.toFixed(2)}`}</span>
                  </div>
                  <div class="row-sub">{`执行 ${stat.runs} 次 · 成功 ${stat.successes} · 门禁通过 ${stat.gatePasses}`}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
