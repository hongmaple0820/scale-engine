import type { AppActionResponse, MemoryPromptsSubTab, StudioAppState, WorkspaceDomainId } from '../types'
import { MemoryHubSection } from './MemoryHubSection'
import { PromptLibrarySection } from './PromptLibrarySection'

interface MemoryPromptsViewProps {
  state: StudioAppState
  subTab: MemoryPromptsSubTab
  busy: boolean
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

/** 记忆与 Prompt 场景视图：聚合多源记忆 Hub（Memloom #1）与三域提示词库工作台。 */
export function MemoryPromptsView({ state, subTab, busy, onNavigate, onRunAction, onToast }: MemoryPromptsViewProps) {
  if (subTab === 'prompts') {
    return <PromptLibrarySection state={state} busy={busy} onNavigate={onNavigate} onRunAction={onRunAction} onToast={onToast} />
  }
  return <MemoryHubSection state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
}
