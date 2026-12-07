import { Drawer } from './Drawer'
import type { SelfHealPlanPreview, SelfHealTier } from '../types'

function tierTone(tier: SelfHealTier): string {
  if (tier === 'L1') return 'ok'
  if (tier === 'L2') return 'accent'
  return 'warn'
}

interface HealPreviewDrawerProps {
  preview: SelfHealPlanPreview | null
  busy: boolean
  onClose: () => void
  onExecute: () => void
}

/** 分级自愈预览抽屉（L1 / L2 自动修复清单与 L3 人工裁决项展示）。 */
export function HealPreviewDrawer({ preview, busy, onClose, onExecute }: HealPreviewDrawerProps) {
  return (
    <Drawer
      open={Boolean(preview)}
      title="分级自愈预览（L1 / L2）"
      onClose={onClose}
      footer={preview ? (
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button
            type="button"
            class="btn btn-primary"
            data-testid="confirm-self-heal-btn"
            disabled={busy || preview.planItems.length === 0}
            onClick={onExecute}
          >
            确认执行修复
          </button>
        </>
      ) : null}
    >
      {preview ? (
        <>
          <div class="row-card">
            <span class="row-title">预期评分变化</span>
            <span class="pill pill-ok num">{`${preview.beforeScore} -> ${preview.estimatedAfterScore}`}</span>
          </div>
          {preview.planItems.length === 0 ? (
            <div class="row-sub">当前无待执行的 L1/L2 修复项</div>
          ) : preview.planItems.map(item => (
            <div key={item.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`pill pill-${tierTone(item.tier)}`}>{item.tier}</span>
                  <span>{item.title}</span>
                </div>
                <div class="row-sub">{item.effectSummary}</div>
              </div>
            </div>
          ))}
          {preview.requiresManualReview.length > 0 ? (
            <div class="row-card">
              <div class="row-main">
                <span class="row-title">L3 需人工裁决项（本次不自动修改）</span>
                {preview.requiresManualReview.map(r => (
                  <span key={r.id} class="row-sub">{`${r.title}: ${r.summary}`}</span>
                ))}
              </div>
            </div>
          ) : null}
        </>
      ) : null}
    </Drawer>
  )
}
