import { useState } from 'preact/hooks'
import { DiagnosticsDrawer } from '../components/DiagnosticsDrawer'
import { Icon } from '../components/Icon'
import { PromptTemplateDrawer } from '../components/PromptTemplateDrawer'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  ContentSubTab,
  CrossModuleAssetPayload,
  EditorialItem,
  StudioAppState,
} from '../types'
import { copyContentText } from '../utils/contentStudio'
import { CanvasWorkspaceView } from './CanvasWorkspaceView'
import { ComfyUiStudioView } from './ComfyUiStudioView'
import { ContentConfigDrawer } from './ContentConfigDrawer'
import { ContentAudioTrack, ContentImageTrack, ContentVideoTrack } from './ContentMediaTracks'
import { ContentWechatTrack } from './ContentWechatTrack'
import { EditorialPipelineView } from './EditorialPipelineView'
import { KnowledgeView } from './KnowledgeView'
import { PoseStudioView } from './PoseStudioView'

interface ContentStudioViewProps {
  state: StudioAppState
  subTab: ContentSubTab
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onSelectSubTab?: (tab: ContentSubTab) => void
  onDispatchAsset: (target: AssetDispatchTarget, payload: { path?: string; name: string; dataUri?: string; kind?: string }) => void
  onOpenSettings: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function ContentReadinessBar({
  state,
  onOpenConfig,
  onOpenTemplates,
  onOpenDiagnostics,
}: {
  state: StudioAppState
  onOpenConfig: () => void
  onOpenTemplates: () => void
  onOpenDiagnostics: () => void
}) {
  const cs = state.contentStudio!
  const readyProviders = cs.providers.filter(p => p.enabled).length
  const configuredChannels = (cs.settings?.channels ?? []).filter(c => c.secretConfigured).length

  return (
    <div class="readiness-strip readiness-compact" data-testid="content-readiness-bar">
      <div class="row-actions" style={{ gap: '10px', flexWrap: 'wrap' }}>
        <span class="row-sub">
          <span class={`dot ${configuredChannels > 0 || readyProviders > 0 ? 'dot-ok' : 'dot-warn'}`} style={{ marginRight: '5px' }} />
          {`通道 ${configuredChannels}/${(cs.settings?.channels ?? []).length}`}
        </span>
        <span class="row-sub num">{`日预算余 ¥${cs.budget.remainingCny.toFixed(2)}`}</span>
        <span class="row-sub">{cs.settings?.wechat.secretConfigured ? '公众号已鉴权' : '公众号未配凭据'}</span>
      </div>
      <div class="row-actions" style={{ gap: '6px' }}>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="content-templates-btn" onClick={onOpenTemplates}>
          <Icon name="book" size={13} /><span>模板</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="content-diagnostics-btn" onClick={onOpenDiagnostics}>
          <Icon name="terminal" size={13} /><span>诊断</span>
        </button>
        <button type="button" class="btn btn-soft btn-sm" data-testid="content-config-btn" onClick={onOpenConfig}>
          <Icon name="settings" size={13} /><span>通道与预算</span>
        </button>
      </div>
    </div>
  )
}

/** 全链路创作中心：无限节点画布、17 关节姿势库、AI 生图、ComfyUI 本地引擎、视频与代码动效、公众号与配音。 */
export function ContentStudioView({
  state,
  subTab,
  busy,
  pendingAsset,
  onConsumeAsset,
  onSelectSubTab,
  onDispatchAsset,
  onOpenSettings,
  onRunAction,
  onToast,
}: ContentStudioViewProps) {
  const [configOpen, setConfigOpen] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const [activeEditorial, setActiveEditorial] = useState<EditorialItem | null>(null)
  const cs = state.contentStudio

  if (!cs) {
    return <KnowledgeView state={state} subTab="media" busy={busy} onRunAction={onRunAction} />
  }

  const hasConfiguredProvider = (cs.settings?.channels ?? []).some(c => c.secretConfigured) || cs.providers.some(p => p.enabled)

  return (
    <>
      {subTab !== 'wechat' ? (
        <ContentReadinessBar
          state={state}
          onOpenConfig={() => setConfigOpen(true)}
          onOpenTemplates={() => setTplOpen(true)}
          onOpenDiagnostics={() => setDiagOpen(true)}
        />
      ) : null}
      {subTab === 'pipeline' ? (
        <EditorialPipelineView
          editorial={cs.editorial}
          busy={busy}
          onRunAction={onRunAction}
          onOpenInDesk={item => { setActiveEditorial(item); onSelectSubTab?.('wechat') }}
          onToast={onToast}
        />
      ) : null}
      {subTab === 'canvas' ? (
        <CanvasWorkspaceView
          cs={cs}
          busy={busy}
          pendingAsset={pendingAsset}
          pinnedAnchors={cs.editorial?.anchors ?? []}
          hasConfiguredProvider={hasConfiguredProvider}
          onOpenSettings={onOpenSettings}
          onConsumeAsset={onConsumeAsset}
          onRunAction={onRunAction}
          onToast={onToast}
        />
      ) : null}
      {subTab === 'pose' ? <PoseStudioView busy={busy} onRunAction={onRunAction} onDispatchAsset={onDispatchAsset} onToast={onToast} /> : null}
      {subTab === 'image' ? <ContentImageTrack state={state} cs={cs} busy={busy} pendingAsset={pendingAsset} onConsumeAsset={onConsumeAsset} onOpenPoseStudio={() => onSelectSubTab?.('pose')} onDispatchAsset={onDispatchAsset} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'comfyui' ? <ComfyUiStudioView state={state} cs={cs} busy={busy} pendingAsset={pendingAsset} onConsumeAsset={onConsumeAsset} onRunAction={onRunAction} onDispatchAsset={onDispatchAsset} onToast={onToast} /> : null}
      {subTab === 'video' ? <ContentVideoTrack state={state} cs={cs} busy={busy} pendingAsset={pendingAsset} onConsumeAsset={onConsumeAsset} onDispatchAsset={onDispatchAsset} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'audio' ? <ContentAudioTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'wechat' ? (
        <ContentWechatTrack
          state={state}
          cs={cs}
          busy={busy}
          pendingAsset={pendingAsset}
          activeEditorial={activeEditorial}
          onSelectEditorial={setActiveEditorial}
          onConsumeAsset={onConsumeAsset}
          onRunAction={onRunAction}
          onToast={onToast}
        />
      ) : null}

      <ContentConfigDrawer
        open={configOpen}
        settings={cs.settings}
        busy={busy}
        onClose={() => setConfigOpen(false)}
        onRunAction={onRunAction}
      />
      <PromptTemplateDrawer
        open={tplOpen}
        onClose={() => setTplOpen(false)}
        onApply={tpl => void copyContentText(tpl.prompt).then(ok => onToast(ok ? `已复制模板「${tpl.title}」提示词` : tpl.title, 'ok'))}
      />
      <DiagnosticsDrawer
        open={diagOpen}
        settings={cs.settings}
        diagnostics={cs.diagnostics ?? []}
        onClose={() => setDiagOpen(false)}
      />
    </>
  )
}
