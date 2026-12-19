import { Icon } from '../components/Icon'
import type { DirectorShotItem } from '../types'

interface DirectorPlanSectionProps {
  shots: DirectorShotItem[]
  busy: boolean
  disabled: boolean
  onPlan: () => void
  onChangeShot: (index: number, patch: Partial<DirectorShotItem>) => void
  onMoveShot?: (from: number, to: number) => void
  onAddShot: () => void
  onRemoveShot: (index: number) => void
  onClear: () => void
}

/** 视频导演分镜预规划卡片：一键拆解镜头、可视化时间轴条与排序、微调运镜/时长/视觉描述。 */
export function DirectorPlanSection({
  shots,
  busy,
  disabled,
  onPlan,
  onChangeShot,
  onMoveShot,
  onAddShot,
  onRemoveShot,
  onClear,
}: DirectorPlanSectionProps) {
  const totalSec = shots.reduce((sum, s) => sum + (s.durationSec || 0), 0)

  return (
    <div style={{ marginTop: '10px', paddingTop: '10px', borderTop: '1px dashed var(--line-1)' }}>
      <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: shots.length > 0 ? '10px' : '0' }}>
        <div class="row-actions">
          <button type="button" class="btn btn-soft btn-sm" data-testid="director-plan-btn" disabled={busy || disabled} onClick={onPlan}>
            <Icon name="video" size={12} /><span>导演分镜预规划</span>
          </button>
          {shots.length > 0 ? (
            <span class="pill pill-accent num">{`${shots.length} 镜 · 总时长 ${totalSec}s`}</span>
          ) : null}
        </div>
        {shots.length > 0 ? (
          <div class="row-actions">
            <button type="button" class="btn btn-ghost btn-sm" onClick={onAddShot}>+ 加一镜</button>
            <button type="button" class="btn btn-ghost btn-sm" onClick={onClear}>清空规划</button>
          </div>
        ) : null}
      </div>

      {shots.length > 0 ? (
        <div class="timeline-strip" data-testid="director-timeline-strip" aria-label="分镜时间轴预览">
          {shots.map((shot, idx) => (
            <div
              key={`tl-${shot.id}`}
              class="timeline-block"
              style={{ flexGrow: Math.max(1, shot.durationSec || 4) }}
            >
              <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                <strong class="num">{`#${idx + 1}`}</strong>
                <span class="mono num">{`${shot.durationSec || 4}s`}</span>
              </div>
              <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 550 }}>
                {shot.title}
              </div>
              <div class="row-sub" style={{ fontSize: '10.5px' }}>{shot.cameraMove || 'static'}</div>
            </div>
          ))}
        </div>
      ) : null}

      {shots.length > 0 ? (
        <div class="director-shots-grid">
          {shots.map((shot, idx) => (
            <div key={shot.id} class="director-shot-card" data-testid="director-shot-card">
              <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
                <input class="input" style={{ flex: 1, fontWeight: 600 }} value={shot.title} onInput={e => onChangeShot(idx, { title: (e.target as HTMLInputElement).value })} />
                <input class="input num" style={{ width: '56px' }} type="number" min={2} max={30} value={String(shot.durationSec)} onInput={e => onChangeShot(idx, { durationSec: Number((e.target as HTMLInputElement).value) || 4 })} />
                {onMoveShot ? (
                  <>
                    <button type="button" class="btn-icon-quiet" title="前移镜头" disabled={idx === 0} onClick={() => onMoveShot(idx, idx - 1)}>
                      <Icon name="chevronLeft" size={12} />
                    </button>
                    <button type="button" class="btn-icon-quiet" title="后移镜头" disabled={idx === shots.length - 1} onClick={() => onMoveShot(idx, idx + 1)}>
                      <Icon name="chevronRight" size={12} />
                    </button>
                  </>
                ) : null}
                <button type="button" class="btn btn-ghost btn-sm" aria-label="删除分镜" onClick={() => onRemoveShot(idx)}>
                  <Icon name="x" size={12} />
                </button>
              </div>
              <input class="input" style={{ marginBottom: '6px' }} placeholder="画面视觉描述…" value={shot.visualPrompt} onInput={e => onChangeShot(idx, { visualPrompt: (e.target as HTMLInputElement).value })} />
              <input class="input" placeholder="口播/字幕文案…" value={shot.narration} onInput={e => onChangeShot(idx, { narration: (e.target as HTMLInputElement).value })} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
