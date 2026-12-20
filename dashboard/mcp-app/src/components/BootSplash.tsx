import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './Icon'
import type { StudioAppState } from '../types'

/** Minimum duration for the Studio boot choreography (>= 5s per product spec). */
export const MIN_BOOT_DURATION_MS = 5400
const EXIT_FADE_MS = 380

export interface BootSplashProps {
  visible: boolean
  state: StudioAppState | null
  minDurationMs?: number
  onFinish: () => void
}

interface BootStageSpec {
  id: string
  atPct: number
  label: string
  detail: string
}

/** Decide whether to display the boot animation on initial mount. */
export function shouldShowBootSplash(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const params = new URLSearchParams(window.location.search)
    const explicit = params.get('boot') ?? params.get('splash')
    if (explicit === '1' || explicit === 'true') return true
    if (explicit === '0' || explicit === 'false') return false
    if (typeof navigator !== 'undefined' && navigator.webdriver === true) return false
  } catch {
    // fallback to showing splash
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
 * SCALE Studio 主题化开机加载动画（默认 >= 5.4s，支持随时点击或按 Esc / Space 跳过）。
 * 自动同步亮色暖纸白 (#faf9f7) 与暗色深炭灰 (#121316) 主题 Token。
 */
export function BootSplash({
  visible,
  state,
  minDurationMs = MIN_BOOT_DURATION_MS,
  onFinish,
}: BootSplashProps) {
  const [elapsedMs, setElapsedMs] = useState(0)
  const [exiting, setExiting] = useState(false)
  const [skipRequested, setSkipRequested] = useState(false)
  const startedAtRef = useRef<number>(0)
  const finishedRef = useRef(false)
  const stateReadyRef = useRef(Boolean(state))
  stateReadyRef.current = Boolean(state)

  const triggerExit = () => {
    if (finishedRef.current) return
    finishedRef.current = true
    setExiting(true)
    window.setTimeout(() => { onFinish() }, EXIT_FADE_MS)
  }

  const handleSkip = () => {
    setSkipRequested(true)
    if (stateReadyRef.current) {
      triggerExit()
    }
  }
  const handleSkipRef = useRef(handleSkip)
  handleSkipRef.current = handleSkip

  useEffect(() => {
    if (!visible) return
    finishedRef.current = false
    setExiting(false)
    setSkipRequested(false)
    setElapsedMs(0)
    startedAtRef.current = performance.now()

    let rafId = 0
    const tick = (now: number) => {
      if (finishedRef.current) return
      const dt = Math.max(0, now - startedAtRef.current)
      setElapsedMs(dt)
      if (dt >= minDurationMs && stateReadyRef.current) {
        triggerExit()
        return
      }
      rafId = window.requestAnimationFrame(tick)
    }
    rafId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(rafId)
  }, [visible, minDurationMs])

  // If user skipped before state finished loading, dismiss as soon as state arrives
  useEffect(() => {
    if (visible && skipRequested && state) {
      triggerExit()
    }
  }, [visible, skipRequested, Boolean(state)])

  // Keyboard skip (Escape / Space) — registered synchronously on DOM commit to avoid race
  useLayoutEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ') {
        e.preventDefault()
        handleSkipRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible])

  const stages = useMemo(() => buildBootStages(state), [
    state?.health.score,
    state?.skillHub?.totalSkills,
    state?.agents?.length,
    state?.knowledge?.memoryHub?.availableCount,
    state?.cloudSync?.config.enabled,
  ])

  if (!visible) return null

  const rawRatio = Math.min(1, elapsedMs / Math.max(1000, minDurationMs))
  // Smooth cubic ease-out curve for crisp telemetry motion
  const easedRatio = 1 - Math.pow(1 - rawRatio, 2.2)
  const displayPct = state
    ? Math.min(100, Math.round(easedRatio * 100))
    : Math.min(99, Math.round(easedRatio * 99))
  const secNow = Math.min(minDurationMs / 1000, elapsedMs / 1000).toFixed(1)
  const secTotal = (minDurationMs / 1000).toFixed(1)

  const activeIdx = stages.reduce((acc, st, idx) => (displayPct >= st.atPct ? idx : acc), 0)
  const versionText = state?.version ? `v${state.version}` : 'Studio'

  return (
    <div
      class={`boot-splash ${exiting ? 'exiting' : ''}`}
      data-testid="boot-splash"
      data-duration-ms={String(minDurationMs)}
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
              {`${secNow}s / ${secTotal}s · ${displayPct}%`}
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
