/** 交互式趋势图单个采样点坐标与数值。 */
export interface SparklinePoint {
  index: number
  label: string
  value: number
  x: number
  y: number
}

/** 纯 SVG 趋势折线与面积区域几何计算结果。 */
export interface SparklineGeometry {
  points: SparklinePoint[]
  polyline: string
  area: string
  min: number
  max: number
}

/**
 * 计算趋势图各采样点 SVG 坐标、折线路径与填充面积路径，不依赖外部图表库。
 */
export function computeSparklineGeometry(
  values: readonly number[],
  options: {
    labels?: readonly string[]
    width?: number
    height?: number
    minVal?: number
    maxVal?: number
  } = {},
): SparklineGeometry {
  if (values.length === 0) {
    return { points: [], polyline: '', area: '', min: 0, max: 1 }
  }

  const width = options.width ?? 88
  const height = options.height ?? 24
  const padX = 6
  const padY = 6
  const innerW = Math.max(1, width - padX * 2)
  const innerH = Math.max(1, height - padY * 2)
  const min = options.minVal ?? Math.min(0, ...values)
  const max = Math.max(min + 1, options.maxVal ?? Math.max(...values))
  const span = max - min
  const stepX = values.length > 1 ? innerW / (values.length - 1) : 0

  const points: SparklinePoint[] = values.map((val, index) => {
    const x = values.length === 1
      ? Math.round((width / 2) * 10) / 10
      : Math.round((padX + index * stepX) * 10) / 10
    const ratio = Math.max(0, Math.min(1, (val - min) / span))
    const y = Math.round((height - padY - ratio * innerH) * 10) / 10
    const label = options.labels?.[index] ?? `#${index + 1}`
    return { index, label, value: val, x, y }
  })

  const polyline = points.map(p => `${p.x},${p.y}`).join(' ')
  const firstX = points[0].x
  const lastX = points[points.length - 1].x
  const area = `${firstX},${height} ${polyline} ${lastX},${height}`
  return { points, polyline, area, min, max }
}

/**
 * 基于当前治理健康分值与近 N 日拦截观测计数推算可交互健康分值趋势序列（范围锁定 0-100）。
 */
export function buildHealthScoreTrend(
  currentScore: number,
  observationTrend: ReadonlyArray<{ date: string; count: number }>,
): Array<{ date: string; score: number }> {
  const clamped = Math.max(0, Math.min(100, Math.round(currentScore)))
  if (observationTrend.length === 0) {
    return [
      { date: '基准', score: clamped },
      { date: '当前', score: clamped },
    ]
  }

  const todayCount = observationTrend[observationTrend.length - 1].count
  return observationTrend.map((item, idx) => {
    if (idx === observationTrend.length - 1) {
      return { date: item.date, score: clamped }
    }
    const delta = (todayCount - item.count) * 4
    const score = Math.max(0, Math.min(100, Math.round(clamped + delta)))
    return { date: item.date, score }
  })
}
