import { useEffect, useRef, useState } from 'preact/hooks'

export type PresenceState = 'unmounted' | 'entering' | 'entered' | 'exiting'

export interface PresenceResult {
  mounted: boolean
  state: PresenceState
}

/**
 * 零依赖可打断进/退场原语：
 * - open=true：首次从 unmounted 进入 entering → 双帧 rAF 提交到 entered，确保 CSS 过渡有明确起止帧；
 *   若正处于 exiting，立即取消卸载计时器并无缝切回 entered，支持动画中途打断。
 * - open=false：切换到 exiting，在 exitDurationMs 后卸载；自动尊重 prefers-reduced-motion。
 */
export function usePresence(
  open: boolean,
  exitDurationMs = 210,
  animateOnMount = false,
): PresenceResult {
  const [state, setState] = useState<PresenceState>(() =>
    open ? (animateOnMount ? 'entering' : 'entered') : 'unmounted',
  )
  const stateRef = useRef<PresenceState>(state)
  stateRef.current = state

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    const exitMs = reduced ? 60 : exitDurationMs

    if (open) {
      if (stateRef.current === 'entered') return
      if (stateRef.current === 'exiting') {
        setState('entered')
        return
      }
      if (stateRef.current !== 'entering') setState('entering')
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        setState('entered')
        return
      }
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setState('entered'))
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        window.cancelAnimationFrame(raf2)
      }
    }

    if (stateRef.current === 'unmounted') return
    setState('exiting')
    if (typeof window === 'undefined') {
      setState('unmounted')
      return
    }
    const timer = window.setTimeout(() => setState('unmounted'), exitMs)
    return () => window.clearTimeout(timer)
  }, [open, exitDurationMs])

  return { mounted: state !== 'unmounted', state }
}
