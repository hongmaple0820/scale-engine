import {
  INSPIRATION_CASES,
  type InspirationCase,
} from '../../../../src/shared/contentPresetsData.js'
import { Icon } from './Icon'

interface InspirationWallProps {
  track: 'image' | 'video'
  onApply: (item: InspirationCase) => void
}

/** 精选灵感画廊墙：展示常见高水准配图/分镜示例，支持一键复用提示词与比例。 */
export function InspirationWall({ track, onApply }: InspirationWallProps) {
  const items = INSPIRATION_CASES.filter(c => c.track === track)
  const displayList = items.length > 0 ? items : INSPIRATION_CASES.slice(0, 4)

  return (
    <div class="card" data-testid="inspiration-wall">
      <div class="card-head">
        <h3 class="card-title">{`精选灵感示例 (${displayList.length})`}</h3>
        <span class="pill pill-accent">点击卡片直接填入参数</span>
      </div>
      <div class="inspiration-grid">
        {displayList.map(item => (
          <div
            key={item.id}
            class="inspiration-card"
            data-testid={`inspiration-card-${item.id}`}
            onClick={() => onApply(item)}
          >
            <div class="inspiration-poster" style={{ background: item.accentGradient }}>
              <div class="inspiration-poster-badges">
                <span class="pill pill-neutral">{item.category}</span>
                <span class="pill pill-neutral mono">{item.aspectRatio}</span>
              </div>
              <div class="inspiration-poster-title">{item.title}</div>
            </div>
            <div class="inspiration-meta">
              <div class="row-sub" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                {item.prompt}
              </div>
              <div class="row-actions" style={{ justifyContent: 'space-between', marginTop: '6px' }}>
                <span class="pill pill-neutral mono">{item.modelTag}</span>
                <span class="btn btn-ghost btn-sm" style={{ padding: '2px 6px' }}>
                  <Icon name="sparkles" size={12} />
                  <span>复用</span>
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
