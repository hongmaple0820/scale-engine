import type { WorkspaceDomainId } from '../types'

/** 首次打开 Studio 引导已读状态的 localStorage 持久化键。 */
export const ONBOARDING_STORAGE_KEY = 'scale.studio.onboarding.v1'

/** 单步首次引导与实时域跳转演示配置。 */
export interface OnboardingStep {
  id: string
  title: string
  summary: string
  actionLabel: string
  domain: WorkspaceDomainId
  subTab: string
}

/** Studio v2 首次打开 4 步交互式操作演示清单。 */
export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
  {
    id: 'home',
    title: '场景化工作台与健康趋势',
    summary: '查看实时治理评分趋势、五大场景启动卡与待办收件箱，预览执行 L1/L2 一键自愈。',
    actionLabel: '查看首页',
    domain: 'home',
    subTab: 'home',
  },
  {
    id: 'delivery',
    title: '分区文档树与 AgentOS 防线联动',
    summary: '在项目分区文档树编辑 Markdown，推进 AgentOS 任务并在阻塞时直达 Shield 拦截流。',
    actionLabel: '查看研发交付',
    domain: 'delivery',
    subTab: 'agentos',
  },
  {
    id: 'channels-governance',
    title: '通道协同、进化审核与宿主同步',
    summary: '审核由高频拦截提炼的候选规范，配置飞书路由并同步到全部已检出 AI 宿主。',
    actionLabel: '查看通道与治理',
    domain: 'channels-governance',
    subTab: 'evolution',
  },
  {
    id: 'memory-prompts',
    title: '记忆沉淀与 Ctrl+K 命令面板',
    summary: '在前端毫秒检索 MemoryBrain 记忆、结构化优化 Prompt，并随时按 Ctrl+K 快速跳转。',
    actionLabel: '体验记忆与 Prompt',
    domain: 'memory-prompts',
    subTab: 'memory',
  },
]

function resolveStorage<T extends object>(storage?: T | null): T | null {
  if (storage !== undefined) return storage
  try {
    return typeof window !== 'undefined' ? (window.localStorage as unknown as T) : null
  } catch {
    return null
  }
}

/**
 * 读取用户是否已关闭或完成首次引导（存储受限或异常时安全返回 false）。
 */
export function readOnboardingDismissed(
  storage?: Pick<Storage, 'getItem'> | null,
): boolean {
  const target = resolveStorage(storage)
  if (!target) return false
  try {
    return target.getItem(ONBOARDING_STORAGE_KEY) === 'dismissed'
  } catch {
    return false
  }
}

/**
 * 持久化标记首次引导已完成或跳过，避免日常打开重复弹出。
 */
export function markOnboardingDismissed(
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const target = resolveStorage(storage)
  if (!target) return
  try {
    target.setItem(ONBOARDING_STORAGE_KEY, 'dismissed')
  } catch {
    // ignore storage quota or privacy-mode errors
  }
}
