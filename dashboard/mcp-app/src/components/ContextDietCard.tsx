import { Icon } from './Icon'
import type { ContextDietGrade, ContextDietReport } from '../types'

interface ContextDietCardProps {
  report?: ContextDietReport
  busy: boolean
  onRefresh: () => void
  onCopyPrompt: (prompt: string) => void
  onDispatchPrompt?: (prompt: string) => void
}

function gradeBadge(grade: ContextDietGrade): { label: string; cls: string } {
  if (grade === 'lean') return { label: '精简健康', cls: 'pill-ok' }
  if (grade === 'moderate') return { label: '适中可优化', cls: 'pill-warn' }
  return { label: '上下文偏重', cls: 'pill-error' }
}

/** Context Diet Token 体检仪卡片：展示静态上下文开销明细与一键瘦身指令。 */
export function ContextDietCard({ report, busy, onRefresh, onCopyPrompt, onDispatchPrompt }: ContextDietCardProps) {
  if (!report) return null
  const badge = gradeBadge(report.grade)
  const ratioPct = Math.min(100, Math.round((report.estimatedStaticTokens / 12000) * 100))

  return (
    <div class="card" data-testid="context-diet-card">
      <div class="card-head">
        <div class="row-actions">
          <h3 class="card-title">上下文体积体检</h3>
          <span class={`pill ${badge.cls}`}>{badge.label}</span>
          <span class="row-sub num">{`~${report.estimatedStaticTokens.toLocaleString()} tokens`}</span>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="context-diet-refresh-btn" disabled={busy} onClick={onRefresh}>
          <Icon name="refresh" size={12} /><span>重扫</span>
        </button>
      </div>

      <div class="diet-meter">
        <div class={`diet-fill ${report.grade}`} style={{ width: `${ratioPct}%` }} />
      </div>
      <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '6px' }}>
        <span class="row-sub num">{`已扫描 ${report.totalFilesScanned} 项配置`}</span>
        <span class="row-sub num">{`近 7 日已省 ${report.savedTokens7d.toLocaleString()} tokens`}</span>
      </div>

      <div class="list" style={{ marginTop: '10px', gap: '6px' }}>
        {report.items.slice(0, 4).map(item => (
          <div key={item.id} class="diet-row">
            <div class="row-main">
              <div class="row-title" style={{ justifyContent: 'space-between', width: '100%' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span class={`dot dot-${item.status === 'bloated' ? 'error' : item.status === 'warn' ? 'warn' : 'ok'}`} />
                  <span>{item.label}</span>
                </span>
                <span class="mono num">{`~${item.estimatedTokens}`}</span>
              </div>
              <div class="row-sub">{item.tip}</div>
            </div>
          </div>
        ))}
      </div>

      {report.recommendations.length > 0 ? (
        <div class="list" style={{ marginTop: '10px', gap: '6px' }}>
          {report.recommendations.slice(0, 2).map(rec => (
            <div key={rec.id} class="row-card">
              <div class="row-main">
                <div class="row-title">{rec.title}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => onCopyPrompt(rec.actionPrompt)}>复制瘦身指令</button>
                {onDispatchPrompt ? (
                  <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => onDispatchPrompt(rec.actionPrompt)}>派发瘦身</button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
