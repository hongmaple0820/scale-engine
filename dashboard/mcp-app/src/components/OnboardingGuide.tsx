import { useEffect, useState } from 'preact/hooks'
import { ONBOARDING_STEPS, type OnboardingStep } from '../utils/onboarding'

interface OnboardingGuideProps {
  open: boolean
  steps?: readonly OnboardingStep[]
  onDemoStep: (step: OnboardingStep) => void
  onClose: () => void
}

/** 首次打开轻量化操作引导与交互演示卡片，支持单步跳转演示、上/下一步切换与跳过。 */
export function OnboardingGuide({
  open,
  steps = ONBOARDING_STEPS,
  onDemoStep,
  onClose,
}: OnboardingGuideProps) {
  const [stepIndex, setStepIndex] = useState(0)

  useEffect(() => {
    if (open) setStepIndex(0)
  }, [open])

  if (!open || steps.length === 0) return null
  const safeIndex = Math.min(steps.length - 1, Math.max(0, stepIndex))
  const current = steps[safeIndex]
  const isLast = safeIndex === steps.length - 1

  return (
    <section class="card onboarding-card" data-testid="onboarding-guide" aria-label="Studio 操作引导">
      <div class="card-head">
        <div class="row-title">
          <span class="pill pill-accent num">{`引导 ${safeIndex + 1}/${steps.length}`}</span>
          <span>{current.title}</span>
        </div>
        <div class="row-actions">
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-testid="onboarding-demo-btn"
            onClick={() => onDemoStep(current)}
          >
            {current.actionLabel}
          </button>
          {safeIndex > 0 ? (
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onClick={() => setStepIndex(i => Math.max(0, i - 1))}
            >
              上一步
            </button>
          ) : null}
          <button
            type="button"
            class="btn btn-primary btn-sm"
            data-testid="onboarding-next-btn"
            onClick={() => {
              if (isLast) {
                onClose()
                return
              }
              setStepIndex(i => Math.min(steps.length - 1, i + 1))
            }}
          >
            {isLast ? '完成引导' : '下一步'}
          </button>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            data-testid="onboarding-skip-btn"
            onClick={onClose}
          >
            跳过引导
          </button>
        </div>
      </div>
      <div class="row-sub">{current.summary}</div>
    </section>
  )
}
