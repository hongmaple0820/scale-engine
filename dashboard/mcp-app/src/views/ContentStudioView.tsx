import { useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import type { AppActionResponse, ContentSubTab, StudioAppState } from '../types'
import { ContentImageTrack, ContentAudioTrack, ContentVideoTrack } from './ContentMediaTracks'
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
}: {
  state: StudioAppState
  onOpenConfig: () => void
}) {
  const cs = state.contentStudio!
  const readyProviders = cs.providers.filter(p => p.enabled).length
  const readyWechat = cs.wechat.installedSkills.filter(s => s.installed).length
  const readyMotion = cs.motionSkills.filter(s => s.installed).length

  return (
    <div class="readiness-strip" data-testid="content-readiness-bar">
      <div class="row-actions">
        <span class={`pill ${readyWechat > 0 ? 'pill-ok' : 'pill-warn'}`}>{`wewrite ${readyWechat}/${cs.wechat.totalSkills}`}</span>
        <span class={`pill ${readyMotion > 0 ? 'pill-ok' : 'pill-neutral'}`}>{`huashu-motion ${readyMotion}/${cs.motionSkills.length}`}</span>
        <span class={`pill ${readyProviders > 0 ? 'pill-accent' : 'pill-warn'}`}>{`供应商 ${readyProviders}/${cs.providers.length} 就绪`}</span>
        <span class="pill pill-neutral num">{`日预算余 ¥${cs.budget.remainingCny.toFixed(2)}`}</span>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" data-testid="content-config-btn" onClick={onOpenConfig}>
        <Icon name="settings" size={13} /><span>环境变量与密钥指南</span>
      </button>
    </div>
  )
}

/** 四轨内容创作中心：公众号 (wewrite)、AI 生图、视频分镜 (huashu-motion) 与 Suno/TTS 音频。 */
export function ContentStudioView({ state, subTab, busy, onRunAction, onToast }: ContentStudioViewProps) {
  const [configOpen, setConfigOpen] = useState(false)
  const cs = state.contentStudio

  if (!cs) {
    return <KnowledgeView state={state} subTab="media" busy={busy} onRunAction={onRunAction} />
  }

  return (
    <>
      <ContentReadinessBar state={state} onOpenConfig={() => setConfigOpen(true)} />
      {subTab === 'image' ? <ContentImageTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'video' ? <ContentVideoTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'audio' ? <ContentAudioTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}
      {subTab === 'wechat' ? <ContentWechatTrack state={state} cs={cs} busy={busy} onRunAction={onRunAction} onToast={onToast} /> : null}

      <Drawer open={configOpen} title="内容创作供应商配置指南" onClose={() => setConfigOpen(false)}>
        <div class="list">
          {cs.providers.map(p => (
            <div key={p.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span>{p.name ?? p.id}</span>
                  <span class={`pill pill-${p.enabled ? 'ok' : 'warn'}`}>{p.enabled ? '已启用' : '待配置'}</span>
                </div>
                <div class="row-sub mono">{p.envHints.length > 0 ? `所需环境变量: ${p.envHints.join(', ')}` : '无需外部密钥'}</div>
              </div>
            </div>
          ))}
        </div>
      </Drawer>
    </>
  )
}
