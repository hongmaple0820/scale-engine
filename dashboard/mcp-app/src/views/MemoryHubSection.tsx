import { useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  MemoryHubProviderState,
  MemoryHubRecallReport,
  StudioAppState,
} from '../types'
import { MemorySubView } from './KnowledgeView'

interface MemoryHubSectionProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function ProviderPriorityFooter({
  provider,
  index,
  total,
  busy,
  onMove,
  onLaunchMemloom,
}: {
  provider: MemoryHubProviderState
  index: number
  total: number
  busy: boolean
  onMove: (id: string, dir: 'up' | 'down') => void
  onLaunchMemloom: () => void
}) {
  return (
    <div class="provider-card-foot">
      <div class="row-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-testid={`provider-up-${provider.id}`} disabled={busy || index === 0} title="提高优先级" onClick={() => onMove(provider.id, 'up')}>
          <Icon name="arrowUp" size={12} />
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid={`provider-down-${provider.id}`} disabled={busy || index >= total - 1} title="降低优先级" onClick={() => onMove(provider.id, 'down')}>
          <Icon name="arrowDown" size={12} />
        </button>
      </div>
      {provider.kind === 'memloom' ? (
        <button type="button" class="btn btn-soft btn-sm" data-testid="launch-memloom-btn" disabled={busy} onClick={onLaunchMemloom}>
          <Icon name="externalLink" size={12} />
          <span>打开 Memloom Studio</span>
        </button>
      ) : null}
    </div>
  )
}

function ProviderCard({
  provider,
  index,
  total,
  busy,
  onToggle,
  onMove,
  onLaunchMemloom,
}: {
  provider: MemoryHubProviderState
  index: number
  total: number
  busy: boolean
  onToggle: (p: MemoryHubProviderState, endpoint?: string) => void
  onMove: (id: string, dir: 'up' | 'down') => void
  onLaunchMemloom: () => void
}) {
  const [endpoint, setEndpoint] = useState(provider.endpoint ?? '')
  return (
    <div class={`provider-card ${provider.isPrimary ? 'is-primary' : ''}`} data-testid={`provider-card-${provider.id}`}>
      <div class="provider-card-head">
        <div class="row-title">
          <span class="pill pill-accent">{provider.badge}</span>
          <span>{provider.name}</span>
          {provider.isPrimary ? <span class="pill pill-ok">#1 首选</span> : null}
        </div>
        <Switch checked={provider.enabled} disabled={busy} testId={`provider-toggle-${provider.id}`} onChange={() => onToggle(provider, endpoint)} />
      </div>
      <div class="row-actions">
        <span class={`pill pill-${provider.available ? 'ok' : 'neutral'}`}>{provider.available ? '已检出' : '未检出'}</span>
        <span class="pill pill-neutral num">{`${provider.itemCount} 条`}</span>
      </div>
      <div class="row-sub">{provider.reason}</div>
      {provider.kind === 'custom-http' ? (
        <div class="row-actions">
          <input class="input" placeholder="http://127.0.0.1:8787/recall" value={endpoint} onInput={e => setEndpoint((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onToggle(provider, endpoint)}>保存</button>
        </div>
      ) : null}
      <ProviderPriorityFooter provider={provider} index={index} total={total} busy={busy} onMove={onMove} onLaunchMemloom={onLaunchMemloom} />
    </div>
  )
}

function RecallBenchPanel({
  query,
  busy,
  report,
  onQueryChange,
  onRunRecall,
}: {
  query: string
  busy: boolean
  report: MemoryHubRecallReport | null
  onQueryChange: (q: string) => void
  onRunRecall: () => void
}) {
  return (
    <div class="card" data-testid="memory-recall-bench">
      <div class="card-head">
        <h3 class="card-title">多源记忆实时召回测试台</h3>
        {report ? (
          <div class="row-actions">
            <span class="pill pill-ok num">{`总耗时 ${report.totalLatencyMs} ms`}</span>
            <span class="pill pill-accent num">{`节省 ${report.tokenSavings.savedTokens} tokens (${report.tokenSavings.reductionPercent}%)`}</span>
          </div>
        ) : null}
      </div>
      <div class="row-actions" style={{ marginBottom: report ? '10px' : '0' }}>
        <input
          class="input"
          style={{ flex: 1, minWidth: '220px' }}
          data-testid="memory-recall-input"
          placeholder="输入问题或关键词，跨 Memloom / MemoryBrain / 外部源联合召回…"
          value={query}
          onInput={e => onQueryChange((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onRunRecall() }}
        />
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid="memory-recall-btn"
          disabled={busy || !query.trim()}
          onClick={onRunRecall}
        >
          <Icon name="search" size={13} />
          <span>测试召回</span>
        </button>
      </div>
      {report ? (
        <div class="list">
          <div class="row-actions">
            {report.providerMetrics.map(pm => (
              <span key={pm.providerId} class={`pill ${pm.available ? 'pill-neutral' : 'pill-warn'} num`}>
                {`${pm.providerBadge}: ${pm.hitCount} 条 · ${pm.latencyMs}ms`}
              </span>
            ))}
          </div>
          {report.items.length === 0 ? (
            <div class="row-card"><span class="row-sub">未召回匹配记忆片段</span></div>
          ) : report.items.map(item => (
            <div key={`${item.provider}-${item.id}`} class="row-card" data-testid="recall-result-item">
              <div class="row-main">
                <div class="row-title">
                  <span class="pill pill-accent">{item.providerBadge}</span>
                  <span>{item.title}</span>
                  <span class="pill pill-ok num">{`${Math.round(item.score * 100)}%`}</span>
                  <span class="pill pill-neutral num">{`${item.latencyMs}ms`}</span>
                </div>
                <div class="row-sub">{item.summary}</div>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** 多源记忆 Hub 视图：Memloom #1 引擎接入、Space 绑定、跨源召回测试与 MemoryBrain 节点管理。 */
export function MemoryHubSection({ state, busy, onRunAction, onToast }: MemoryHubSectionProps) {
  const hub = state.knowledge.memoryHub
  const [spaceInput, setSpaceInput] = useState(hub?.memorySpace ?? 'default')
  const [recallQuery, setRecallQuery] = useState('')
  const [recallReport, setRecallReport] = useState<MemoryHubRecallReport | null>(null)

  const handleToggle = (p: MemoryHubProviderState, ep?: string) => void onRunAction(
    'toggle_memory_provider',
    { providerId: p.id, enabled: !p.enabled, ...(p.kind === 'custom-http' && ep?.trim() ? { endpoint: ep.trim() } : {}) },
    `${p.name} 已${!p.enabled ? '启用' : '停用'}`,
  )
  const handleTestRecall = async () => {
    if (!recallQuery.trim()) return
    const res = await onRunAction('test_memory_recall', { query: recallQuery.trim(), memorySpace: spaceInput.trim() || undefined })
    if (res.recallReport) setRecallReport(res.recallReport)
  }
  const handleLaunchMemloom = async () => {
    const res = await onRunAction('launch_memloom_studio', {})
    if (res.launch?.message) onToast(res.launch.message, res.launch.ok ? 'ok' : 'error')
  }

  return (
    <>
      {hub ? (
        <div class="card" data-testid="memory-hub-providers">
          <div class="card-head">
            <h3 class="card-title">{`多源记忆引擎矩阵 (${hub.availableCount}/${hub.providers.length} 可用)`}</h3>
            <div class="row-actions">
              <input class="input" style={{ width: '160px' }} data-testid="memory-space-input" placeholder="记忆空间 ID" value={spaceInput} onInput={e => setSpaceInput((e.target as HTMLInputElement).value)} />
              <button type="button" class="btn btn-ghost btn-sm" data-testid="memory-space-bind-btn" disabled={busy || !spaceInput.trim()} onClick={() => spaceInput.trim() && void onRunAction('bind_memory_space', { memorySpace: spaceInput.trim() }, `已绑定记忆空间：${spaceInput.trim()}`)}>
                绑定 Space
              </button>
            </div>
          </div>
          <div class="provider-grid">
            {hub.providers.map((p, idx) => (
              <ProviderCard
                key={p.id} provider={p} index={idx} total={hub.providers.length} busy={busy}
                onToggle={handleToggle}
                onMove={(id, dir) => void onRunAction('reorder_memory_providers', { providerId: id, direction: dir }, '记忆源优先级已更新')}
                onLaunchMemloom={() => void handleLaunchMemloom()}
              />
            ))}
          </div>
        </div>
      ) : null}
      <RecallBenchPanel query={recallQuery} busy={busy} report={recallReport} onQueryChange={setRecallQuery} onRunRecall={() => void handleTestRecall()} />
      <MemorySubView state={state} busy={busy} onRunAction={onRunAction} />
    </>
  )
}
