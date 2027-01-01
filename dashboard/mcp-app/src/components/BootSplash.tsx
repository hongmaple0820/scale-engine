import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './Icon'
import type { StudioAppState } from '../types'

/**
 * 自适应启动阈值（150ms）：
 * - 若首屏快照在 150ms 内就绪，直接零闪现进入工作台（Instant Launch），不弹出启动遮罩；
 * - 超过 150ms 仍未就绪才展示启动动画，且数据到达瞬间立即平滑淡出交接，零人工等待。
 */
export const BOOT_ADAPTIVE_THRESHOLD_MS = 150
/** 仅在显式重播（?boot=1 或 Ctrl+K 重播）时使用的短节奏展示时长。 */
export const BOOT_REPLAY_DURATION_MS = 1800
const EXIT_FADE_MS = 160

export interface BootSplashProps {
  visible: boolean
  state: StudioAppState | null
  /** 显式重播模式（?boot=1 或命令面板手动触发）：立即显示并完整播放短编排，仍可随时跳过。 */
  replay?: boolean
  adaptiveThresholdMs?: number
  replayDurationMs?: number
  onFinish: () => void
}

interface BootStageSpec {
  id: string
  atPct: number
  label: string
  detail: string
}

/** 检测 URL 是否显式请求重播启动动画（?boot=1 / ?splash=1）。 */
export function isExplicitBootQuery(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const params = new URLSearchParams(window.location.search)
    const explicit = params.get('boot') ?? params.get('splash')
    return explicit === '1' || explicit === 'true'
  } catch {
    return false
  }
}

/** 解析可选的重播时长覆盖参数（?bootDuration=<ms>），限定在 [200, 30000]ms，默认 1800ms。 */
export function resolveExplicitBootDurationMs(defaultMs: number = BOOT_REPLAY_DURATION_MS): number {
  if (typeof window === 'undefined') return defaultMs
  try {
    const params = new URLSearchParams(window.location.search)
    const raw = params.get('bootDuration')
    if (raw === null || raw.trim() === '') return defaultMs
    const parsed = Number(raw)
    if (!Number.isFinite(parsed)) return defaultMs
    return Math.max(200, Math.min(30_000, Math.round(parsed)))
  } catch {
    return defaultMs
  }
}

/** Decide whether to mount the adaptive boot splash controller on initial mount. */
export function shouldShowBootSplash(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const params = new URLSearchParams(window.location.search)
    const explicit = params.get('boot') ?? params.get('splash')
    if (explicit === '1' || explicit === 'true') return true
    if (explicit === '0' || explicit === 'false') return false
    if (typeof navigator !== 'undefined' && navigator.webdriver === true) return false
  } catch {
    // fallback to adaptive mount
  }
  return true
}

function buildBootStages(state: StudioAppState | null): BootStageSpec[] {
  const skillCount = state?.skillHub?.totalSkills
  const hostCount = state?.agents?.filter(a => a.installed).length
  const memCount = state?.knowledge?.memoryHub?.availableCount
  const syncEnabled = state?.cloudSync?.config.enabled

  return [
    {
      id: 'constitution',
      atPct: 0,
      label: '加载工程治理宪法与安全门禁',
      detail: state ? `健康度 ${state.health.score} 分 · 门禁就绪` : '初始化核心策略引擎',
    },
    {
      id: 'skills',
      atPct: 22,
      label: '校验多平台技能索引与磁盘缓存',
      detail: skillCount !== undefined ? `${skillCount.toLocaleString()} 项技能 · ${hostCount ?? 0} 个宿主` : '读取本地索引快照',
    },
    {
      id: 'memory',
      atPct: 45,
      label: '连接多源记忆引擎与提示词工坊',
      detail: memCount !== undefined ? `${memCount} 组记忆源在线` : '建立检索通道',
    },
    {
      id: 'studio',
      atPct: 68,
      label: '装配自媒体产线、三栏稿件台与画布',
      detail: '去 AI 味闸门与排版引擎就绪',
    },
    {
      id: 'sync',
      atPct: 86,
      label: '核验多端云同步状态并进入工作台',
      detail: state ? (syncEnabled ? 'E2EE 云同步已启用' : '本地优先模式就绪') : '同步工作区上下文',
    },
  ]
}

function ScaleBootEmblem() {
  return (
    <div class="boot-emblem-wrap" aria-hidden="true">
      <svg class="boot-orbit-ring" viewBox="0 0 180 180" fill="none">
        <circle cx="90" cy="90" r="82" class="boot-ring-outer" />
        <circle cx="90" cy="90" r="68" class="boot-ring-inner" />
        <line x1="90" y1="2" x2="90" y2="12" class="boot-tick" />
        <line x1="90" y1="168" x2="90" y2="178" class="boot-tick" />
        <line x1="2" y1="90" x2="12" y2="90" class="boot-tick" />
        <line x1="168" y1="90" x2="178" y2="90" class="boot-tick" />
      </svg>
      <svg class="boot-logo-svg" viewBox="0 0 512 512" fill="none">
        <rect x="28" y="28" width="456" height="456" rx="104" class="boot-logo-plate" />
        <path
          d="M256 62 L410 136 L410 282 Q410 388 256 448 Q102 388 102 282 L102 136 Z"
          class="boot-stroke-shield"
          strokeWidth="22"
          strokeLinejoin="round"
        />
        <path
          d="M350 155 H205 Q172 155 172 188 V204 Q172 235 203 248 L309 289 Q340 301 340 333 V347 Q340 378 309 378 H162"
          class="boot-stroke-s"
          strokeWidth="42"
          strokeLinecap="square"
          strokeLinejoin="bevel"
        />
        <path
          d="M172 309 V347 Q172 378 203 378 H244"
          class="boot-stroke-accent"
          strokeWidth="42"
          strokeLinecap="square"
        />
        <path
          d="M86 286 C105 369 218 404 331 354 C384 331 421 291 438 250"
          class="boot-stroke-orbit"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <path
          d="M438 205 L449 232 L476 243 L449 254 L438 281 L427 254 L400 243 L427 232 Z"
          class="boot-spark-star"
        />
      </svg>
    </div>
  )
}

/**
 * SCALE Studio 自适应启动过渡（150ms 瞬开阈值，零人工强制等待）。
 * - 常规启动：150ms 内数据就绪直接跳过遮罩；超过 150ms 才平滑显现，数据到达立即淡出交接；
 * - 显式重播（?boot=1 / Ctrl+K）：展示完整短编排并支持 Esc / Space / 跳过按钮瞬时退出。
 */
export function BootSplash({
  visible,
  state,
  replay = false,
  adaptiveThresholdMs = BOOT_ADAPTIVE_THRESHOLD_MS,
  replayDurationMs = resolveExplicitBootDurationMs(BOOT_REPLAY_DURATION_MS),
  onFinish,
}: BootSplashProps) {
  const [shown, setShown] = useState<boolean>(() => Boolean(visible && replay))
  const [elapsedMs, setElapsedMs] = useState(0)
  const [exiting, setExiting] = useState(false)
  const [skipRequested, setSkipRequested] = useState(false)
  const startedAtRef = useRef<number>(0)
  const finishedRef = useRef(false)
  const shownRef = useRef(shown)
  shownRef.current = shown
  const stateReadyRef = useRef(Boolean(state))
  stateReadyRef.current = Boolean(state)
  const onFinishRef = useRef(onFinish)
  onFinishRef.current = onFinish

  const triggerExit = (immediate = false) => {
    if (finishedRef.current) return
    finishedRef.current = true
    if (immediate || !shownRef.current) {
      onFinishRef.current()
      return
    }
    const reduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    setExiting(true)
    window.setTimeout(() => { onFinishRef.current() }, reduced ? 40 : EXIT_FADE_MS)
  }

  const handleSkip = () => {
    setSkipRequested(true)
    if (stateReadyRef.current) {
      triggerExit(false)
    }
  }
  const handleSkipRef = useRef(handleSkip)
  handleSkipRef.current = handleSkip

  // Adaptive startup: if state arrives within 150ms, never render the overlay at all.
  useEffect(() => {
    if (!visible) return
    finishedRef.current = false
    setExiting(false)
    setSkipRequested(false)
    setElapsedMs(0)
    startedAtRef.current = performance.now()

    if (!replay) {
      if (stateReadyRef.current) {
        triggerExit(true)
        return
      }
      setShown(false)
      const thresholdTimer = window.setTimeout(() => {
        if (finishedRef.current) return
        if (stateReadyRef.current) {
          triggerExit(true)
          return
        }
        startedAtRef.current = performance.now()
        setShown(true)
      }, adaptiveThresholdMs)
      return () => window.clearTimeout(thresholdTimer)
    }

    setShown(true)
  }, [visible, replay, adaptiveThresholdMs])

  // Dismiss immediately when state arrives (adaptive) or after user requested skip
  useEffect(() => {
    if (!visible || !state || finishedRef.current) return
    if (!replay) {
      triggerExit(!shownRef.current)
    } else if (skipRequested) {
      triggerExit(false)
    }
  }, [visible, replay, skipRequested, Boolean(state)])

  // Progress animation while splash is visible
  useEffect(() => {
    if (!visible || !shown) return
    let rafId = 0
    const targetDuration = replay ? replayDurationMs : 1200

    const tick = (now: number) => {
      if (finishedRef.current) return
      const dt = Math.max(0, now - startedAtRef.current)
      setElapsedMs(dt)
      if (replay && dt >= replayDurationMs && stateReadyRef.current) {
        triggerExit(false)
        return
      }
      if (!replay && stateReadyRef.current) {
        triggerExit(false)
        return
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)

    // Backup timer in case background tabs throttle rAF during explicit replay
    const safetyTimer = replay
      ? window.setTimeout(() => {
          if (!finishedRef.current && stateReadyRef.current) triggerExit(false)
        }, targetDuration + 120)
      : 0

    return () => {
      window.cancelAnimationFrame(rafId)
      if (safetyTimer) window.clearTimeout(safetyTimer)
    }
  }, [visible, shown, replay, replayDurationMs])

  // Keyboard skip (Escape / Space) — registered synchronously on DOM commit
  useLayoutEffect(() => {
    if (!visible || !shown) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault()
        handleSkipRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, shown])

  const stages = useMemo(() => buildBootStages(state), [
    state?.health.score,
    state?.skillHub?.totalSkills,
    state?.agents?.length,
    state?.knowledge?.memoryHub?.availableCount,
    state?.cloudSync?.config.enabled,
  ])

  if (!visible || !shown) return null

  const targetMs = replay ? replayDurationMs : 1200
  const rawRatio = Math.min(1, elapsedMs / Math.max(200, targetMs))
  const easedRatio = 1 - Math.pow(1 - rawRatio, 2.2)
  const displayPct = state
    ? Math.min(100, Math.round(easedRatio * 100))
    : Math.min(95, Math.round(easedRatio * 95))
  const secNow = (elapsedMs / 1000).toFixed(1)
  const activeIdx = stages.reduce((acc, st, idx) => (displayPct >= st.atPct ? idx : acc), 0)
  const versionText = state?.version ? `v${state.version}` : 'Studio'

  return (
    <div
      class={`boot-splash ${exiting ? 'exiting' : ''}`}
      data-testid="boot-splash"
      data-state={exiting ? 'exiting' : 'visible'}
      data-mode={replay ? 'replay' : 'adaptive'}
      data-threshold-ms={String(adaptiveThresholdMs)}
      data-duration-ms={String(targetMs)}
      role="dialog"
      aria-modal="true"
      aria-label="SCALE Studio 启动加载"
    >
      <div class="boot-grid-bg" aria-hidden="true" />
      <div class="boot-vignette" aria-hidden="true" />

      <div class="boot-top-actions">
        <span class="boot-sys-tag mono">SCALE ENGINE RUNTIME</span>
        <button
          type="button"
          class="boot-skip-btn"
          data-testid="boot-skip-btn"
          onClick={handleSkip}
        >
          <span>{skipRequested && !state ? '正在进入…' : '跳过启动动画'}</span>
          <kbd class="kbd">Esc</kbd>
        </button>
      </div>

      <div class="boot-center-stage">
        <ScaleBootEmblem />

        <div class="boot-brand-block">
          <div class="boot-title-row">
            <h1 class="boot-title">SCALE Studio</h1>
            <span class="boot-ver mono">{versionText}</span>
          </div>
          <p class="boot-subtitle">可执行 AI 工程治理与全链路创作工作台</p>
        </div>

        <div class="boot-progress-box">
          <div class="boot-progress-meta">
            <span class="boot-stage-caption" data-testid="boot-active-stage">
              {!state && rawRatio >= 1 ? '正在同步工作区实时状态…' : stages[activeIdx]?.label}
            </span>
            <span class="boot-timer mono num" data-testid="boot-progress-readout">
              {`${secNow}s · ${displayPct}%`}
            </span>
          </div>
          <div class="boot-bar-track" role="progressbar" aria-valuenow={displayPct} aria-valuemin={0} aria-valuemax={100}>
            <div class="boot-bar-fill" style={{ width: `${displayPct}%` }} />
          </div>
        </div>

        <div class="boot-stage-list" aria-label="系统启动检查项">
          {stages.map((st, idx) => {
            const done = idx < activeIdx || (displayPct >= 100 && Boolean(state))
            const active = idx === activeIdx && !done
            return (
              <div key={st.id} class={`boot-stage-row ${done ? 'done' : active ? 'active' : 'pending'}`}>
                <span class="boot-stage-indicator" aria-hidden="true">
                  {done ? <Icon name="check" size={11} /> : <span class={`boot-stage-dot ${active ? 'active' : ''}`} />}
                </span>
                <span class="boot-stage-name">{st.label}</span>
                <span class="boot-stage-detail mono">{st.detail}</span>
              </div>
            )
          })}
        </div>
      </div>

      <div class="boot-footer-hint">
        <span class="row-sub">按 <kbd class="kbd">Esc</kbd> 或 <kbd class="kbd">Space</kbd> 随时跳过</span>
      </div>
    </div>
  )
}
