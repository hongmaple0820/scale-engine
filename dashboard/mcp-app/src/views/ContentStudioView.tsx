import { useState } from 'preact/hooks'
import { DiagnosticsDrawer } from '../components/DiagnosticsDrawer'
import { Icon } from '../components/Icon'
import { PromptTemplateDrawer } from '../components/PromptTemplateDrawer'
import type { AppActionResponse, ContentSubTab, StudioAppState } from '../types'
import { copyContentText } from '../utils/contentStudio'
import { ContentConfigDrawer } from './ContentConfigDrawer'
import { ContentAudioTrack, ContentImageTrack, ContentVideoTrack } from './ContentMediaTracks'
import { ContentWechatTrack } from './ContentWechatTrack'
import { KnowledgeView } from './KnowledgeView'

interface ContentStudioViewProps {
  state: StudioAppState
  subTab: ContentSubTab
  busy: boolean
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
  const readyWechat = cs.wechat.installedSkills.filter(s => s.installed).length
  const readyMotion = cs.motionSkills.filter(s => s.installed).length
  const configuredChannels = (cs.settings?.channels ?? []).filter(c => c.secretConfigured).length

  return (
    <div class="readiness-strip" data-testid="content-readiness-bar">
      <div class="row-actions">
        <span class={`pill ${readyWechat > 0 ? 'pill-ok' : 'pill-warn'}`}>{`wewrite ${readyWechat}/${cs.wechat.totalSkills}`}</span>
        <span class={`pill ${readyMotion > 0 ? 'pill-ok' : 'pill-neutral'}`}>{`huashu-motion ${readyMotion}/${cs.motionSkills.length}`}</span>
        <span class={`pill ${configuredChannels > 0 || readyProviders > 0 ? 'pill-accent' : 'pill-warn'}`}>
          {`通道 ${(cs.settings?.channels ?? []).length} (${configuredChannels} 已配密钥)`}
        </span>
        <span class={`pill ${cs.settings?.wechat.secretConfigured ? 'pill-ok' : 'pill-neutral'}`}>{cs.settings?.wechat.secretConfigured ? '公众号已配凭据' : '公众号未配凭据'}</span>
        <span class="pill pill-neutral num">{`日预算余 ¥${cs.budget.remainingCny.toFixed(2)}`}</span>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-testid="content-templates-btn" onClick={onOpenTemplates}>
          <Icon name="book" size={13} /><span>模板库</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="content-diagnostics-btn" onClick={onOpenDiagnostics}>
          <Icon name="terminal" size={13} /><span>诊断面板</span>
        </button>
        <button type="button" class="btn btn-soft btn-sm" data-testid="content-config-btn" onClick={onOpenConfig}>
          <Icon name="settings" size={13} /><span>供应商与预算配置</span>
        </button>
      </div>
    </div>
  )
}

/** 四轨内容创作中心：公众号 (wewrite)、AI 生图三栏工作台、视频导演分镜、Suno/TTS 与诊断抽屉。 */
export function ContentStudioView({ state, subTab, busy, onRunAction, onToast }: ContentStudioViewProps) {
  const [configOpen, setConfigOpen] = useState(false)
  const [tplOpen, setTplOpen] = useState(false)
  const [diagOpen, setDiagOpen] = useState(false)
  const cs = state.contentStudio

  if (!cs) {
    return <KnowledgeView state={state} subTab="media" busy={busy} onRunAction={onRunAction} />
  }

  return (
    <>
      <ContentReadinessBar
        state={state}
        onOpenConfig={() => setConfigOpen(true)}
        onOpenTemplates={() => setTplOpen(true)}
        onOpenDiagnostics={() => setDiagOpen(true)}
      />
      {subTab === 'image' ? <ContentImageTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'video' ? <ContentVideoTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'audio' ? <ContentAudioTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'wechat' ? <ContentWechatTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}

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
