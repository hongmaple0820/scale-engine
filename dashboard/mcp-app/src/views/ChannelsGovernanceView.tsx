import type {
  AppActionResponse,
  ChannelsGovernanceSubTab,
  GovernanceSubTab,
  StudioAppState,
} from '../types'
import { GovernanceView } from './GovernanceView'
import { ImChannelsSection } from './ImChannelsSection'
import { IntegrationsView } from './IntegrationsView'

interface ChannelsGovernanceViewProps {
  state: StudioAppState
  subTab: ChannelsGovernanceSubTab
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

/** 通道与治理视图：聚合飞书扫码与多端 IM Hub、Agent 控制队列与多宿主规范治理。 */
export function ChannelsGovernanceView({
  state,
  subTab,
  busy,
  onRunAction,
  onToast,
}: ChannelsGovernanceViewProps) {
  const imHub = state.imHub ?? state.integrations.imHub
  if (subTab === 'channels') {
    if (imHub) {
      return <ImChannelsSection state={state} imHub={imHub} busy={busy} onRunAction={onRunAction} onToast={onToast} />
    }
    return <IntegrationsView state={state} subTab="channels" busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'sessions') {
    return <IntegrationsView state={state} subTab="sessions" busy={busy} onRunAction={onRunAction} />
  }
  return <GovernanceView state={state} subTab={subTab as GovernanceSubTab} busy={busy} onRunAction={onRunAction} />
}
