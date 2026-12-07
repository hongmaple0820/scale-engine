import { useState } from 'preact/hooks'
import { computeSparklineGeometry } from '../utils/sparklineUtils'

interface SparklineProps {
  values: number[]
  labels?: string[]
  unit?: string
  width?: number
  height?: number
  minVal?: number
  maxVal?: number
  interactive?: boolean
  testId?: string
}

/** 轻量纯 SVG 趋势图组件：支持紧凑迷你模式与悬停/聚焦节点交互模式，无外部图表库依赖。 */
export function Sparkline({
  values,
  labels,
  unit = '',
  width = 88,
  height = 24,
  minVal,
  maxVal,
  interactive = false,
  testId,
}: SparklineProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const pts = values.length > 0 ? values : [0, 0]
  const geo = computeSparklineGeometry(pts, { labels, width, height, minVal, maxVal })

  if (!interactive) {
    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <polygon points={geo.area} fill="var(--accent)" fill-opacity="0.14" />
        <polyline points={geo.polyline} fill="none" stroke="var(--accent)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    )
  }

  const selected = geo.points.length > 0
    ? geo.points[activeIndex !== null && activeIndex < geo.points.length ? activeIndex : geo.points.length - 1]
    : null

  return (
    <div class="sparkline-interactive" data-testid={testId}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        onMouseLeave={() => setActiveIndex(null)}
      >
        <polygon points={geo.area} fill="var(--accent)" fill-opacity="0.14" />
        <polyline points={geo.polyline} fill="none" stroke="var(--accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        {selected ? (
          <line x1={selected.x} y1={4} x2={selected.x} y2={height - 4} stroke="var(--accent)" stroke-opacity="0.35" stroke-dasharray="2 2" />
        ) : null}
        {geo.points.map((pt) => {
          const active = selected?.index === pt.index
          return (
            <g key={pt.index}>
              <circle
                cx={pt.x}
                cy={pt.y}
                r={active ? 4.2 : 2.6}
                fill={active ? 'var(--accent)' : 'var(--surface)'}
                stroke="var(--accent)"
                stroke-width="1.6"
              />
              <circle
                cx={pt.x}
                cy={pt.y}
                r={10}
                fill="transparent"
                style={{ cursor: 'pointer' }}
                tabIndex={0}
                role="button"
                aria-label={`${pt.label}: ${pt.value}${unit}`}
                data-testid={testId ? `${testId}-point-${pt.index}` : undefined}
                onMouseEnter={() => setActiveIndex(pt.index)}
                onFocus={() => setActiveIndex(pt.index)}
                onClick={() => setActiveIndex(pt.index)}
              />
            </g>
          )
        })}
      </svg>
      {selected ? (
        <span class="row-sub num sparkline-readout" data-testid={testId ? `${testId}-tooltip` : undefined}>
          {`${selected.label} · ${selected.value}${unit}`}
        </span>
      ) : null}
    </div>
  )
}

interface ScoreRingProps {
  score: number
  status: 'ok' | 'warn' | 'error'
}

/** 纯 SVG 治理健康度评分环。 */
export function ScoreRing({ score, status }: ScoreRingProps) {
  const r = 21
  const c = 2 * Math.PI * r
  const clamped = Math.max(0, Math.min(100, score))
  const offset = c * (1 - clamped / 100)
  const stroke = status === 'error' ? 'var(--err-fg)' : status === 'warn' ? 'var(--warn-fg)' : 'var(--ok-fg)'
  return (
    <svg width="54" height="54" viewBox="0 0 54 54" style={{ flexShrink: 0 }}>
      <circle cx="27" cy="27" r={r} fill="none" stroke="var(--border)" stroke-width="4" />
      <circle
        cx="27"
        cy="27"
        r={r}
        fill="none"
        stroke={stroke}
        stroke-width="4"
        stroke-linecap="round"
        stroke-dasharray={`${c}`}
        stroke-dashoffset={`${offset}`}
        transform="rotate(-90 27 27)"
      />
      <text x="27" y="31" text-anchor="middle" fill="var(--text)" font-size="13" font-weight="700" class="score-num">
        {clamped}
      </text>
    </svg>
  )
}
