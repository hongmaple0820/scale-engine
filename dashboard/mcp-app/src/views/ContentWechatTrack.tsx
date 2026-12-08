import { useEffect, useMemo, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { copyContentText, WECHAT_WIZARD_STAGES } from '../utils/contentStudio'
import { renderMarkdownSafe } from '../utils/markdownPreview'
import type {
  AppActionResponse,
  ContentAgentPromptResult,
  ContentStudioSnapshot,
  CrossModuleAssetPayload,
  StudioAppState,
  WechatDraftSummary,
  WechatPromptStage,
  WechatThemeId,
} from '../types'
import { WechatPublishDrawer } from './WechatPublishDrawer'

interface ContentWechatTrackProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function WechatWizardCard({
  cs,
  stage,
  topic,
  audience,
  busy,
  hasSession,
  promptResult,
  onStage,
  onTopic,
  onAudience,
  onBuildPrompt,
  onCopyPrompt,
  onDispatchPrompt,
}: {
  cs: ContentStudioSnapshot
  stage: WechatPromptStage
  topic: string
  audience: string
  busy: boolean
  hasSession: boolean
  promptResult: ContentAgentPromptResult | null
  onStage: (s: WechatPromptStage) => void
  onTopic: (v: string) => void
  onAudience: (v: string) => void
  onBuildPrompt: () => void
  onCopyPrompt: (text: string) => void
  onDispatchPrompt: (text: string) => void
}) {
  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">{`公众号 wewrite 五阶段创作 (${cs.wechat.installedSkills.filter(s => s.installed).length}/${cs.wechat.totalSkills} 技能就绪)`}</h3>
        <div class="row-actions">
          {cs.wechat.installedSkills.slice(0, 5).map(sk => (
            <span key={sk.id} class={`pill ${sk.installed ? 'pill-ok' : 'pill-neutral'}`}>{sk.id}</span>
          ))}
        </div>
      </div>
      <div class="wizard-steps">
        {WECHAT_WIZARD_STAGES.map(s => (
          <button key={s.id} type="button" class={`wizard-step ${stage === s.id ? 'active' : ''}`} data-testid={`wechat-stage-${s.id}`} onClick={() => onStage(s.id)}>
            {s.label}
          </button>
        ))}
      </div>
      <div class="content-split">
        <input class="input" data-testid="wechat-topic-input" placeholder="文章主题或核心观点…" value={topic} onInput={e => onTopic((e.target as HTMLInputElement).value)} />
        <input class="input" data-testid="wechat-audience-input" placeholder="目标读者（可选）" value={audience} onInput={e => onAudience((e.target as HTMLInputElement).value)} />
      </div>
      <div class="row-actions" style={{ marginTop: '10px' }}>
        <button type="button" class="btn btn-primary btn-sm" data-testid="wechat-build-prompt-btn" disabled={busy || !topic.trim()} onClick={onBuildPrompt}>
          <Icon name="sparkles" size={13} /><span>生成阶段召唤词</span>
        </button>
        {promptResult ? (
          <>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="wechat-copy-prompt-btn" onClick={() => onCopyPrompt(promptResult.prompt)}>
              <Icon name="copy" size={13} /><span>复制召唤词</span>
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-testid="wechat-dispatch-prompt-btn" disabled={busy || !hasSession} onClick={() => onDispatchPrompt(promptResult.prompt)}>
              <Icon name="play" size={12} /><span>派发当前项目 Agent</span>
            </button>
          </>
        ) : null}
      </div>
      {promptResult ? <pre class="prompt-code-box" style={{ marginTop: '10px' }} data-testid="wechat-prompt-preview">{promptResult.prompt}</pre> : null}
    </div>
  )
}

function WechatDraftToolbar({
  draftCount,
  draftPath,
  theme,
  phoneMode,
  busy,
  onDraftPath,
  onTheme,
  onTogglePhone,
  onCopyHtml,
  onSaveDraft,
  onOpenPush,
}: {
  draftCount: number
  draftPath: string
  theme: WechatThemeId
  phoneMode: boolean
  busy: boolean
  onDraftPath: (p: string) => void
  onTheme: (t: WechatThemeId) => void
  onTogglePhone: () => void
  onCopyHtml: () => void
  onSaveDraft: () => void
  onOpenPush: () => void
}) {
  return (
    <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
      <h3 class="card-title">{`公众号草稿与排版发布 (.scale/content/wechat/ · ${draftCount} 篇)`}</h3>
      <div class="row-actions" style={{ flexWrap: 'wrap' }}>
        <select class="select" style={{ width: '132px' }} data-testid="wechat-theme-select" value={theme} onChange={e => onTheme((e.target as HTMLSelectElement).value as WechatThemeId)}>
          <option value="editorial">深度编辑 (绿)</option>
          <option value="tech-minimal">极客蓝调</option>
          <option value="warm-magazine">暖刊杂志</option>
          <option value="dark-accent">夜航专栏</option>
        </select>
        <button type="button" class={`btn btn-sm ${phoneMode ? 'btn-soft' : 'btn-ghost'}`} data-testid="wechat-phone-toggle" onClick={onTogglePhone}>
          <Icon name="monitor" size={12} /><span>{phoneMode ? '手机实景' : '标准预览'}</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="wechat-copy-html-btn" disabled={busy} onClick={onCopyHtml}>
          <Icon name="copy" size={12} /><span>复制排版 HTML</span>
        </button>
        <input class="input" style={{ width: '170px' }} data-testid="wechat-draft-path" value={draftPath} onInput={e => onDraftPath((e.target as HTMLInputElement).value)} />
        <button type="button" class="btn btn-soft btn-sm" data-testid="wechat-save-draft-btn" disabled={busy || !draftPath.trim()} onClick={onSaveDraft}>保存草稿</button>
        <button type="button" class="btn btn-primary btn-sm" data-testid="wechat-push-open-btn" disabled={busy} onClick={onOpenPush}>
          <Icon name="externalLink" size={12} /><span>推送到草稿箱</span>
        </button>
      </div>
    </div>
  )
}

function WechatDraftEditorCard({
  drafts,
  draftPath,
  content,
  theme,
  phoneMode,
  attachedCover,
  previewHtml,
  busy,
  onDraftPath,
  onTheme,
  onTogglePhone,
  onCopyHtml,
  onSaveDraft,
  onOpenPush,
  onLoadDraft,
  onChangeContent,
}: {
  drafts: WechatDraftSummary[]
  draftPath: string
  content: string
  theme: WechatThemeId
  phoneMode: boolean
  attachedCover: string
  previewHtml: string
  busy: boolean
  onDraftPath: (p: string) => void
  onTheme: (t: WechatThemeId) => void
  onTogglePhone: () => void
  onCopyHtml: () => void
  onSaveDraft: () => void
  onOpenPush: () => void
  onLoadDraft: (p: string) => void
  onChangeContent: (v: string) => void
}) {
  return (
    <div class="card">
      <WechatDraftToolbar
        draftCount={drafts.length} draftPath={draftPath} theme={theme} phoneMode={phoneMode} busy={busy}
        onDraftPath={onDraftPath} onTheme={onTheme} onTogglePhone={onTogglePhone}
        onCopyHtml={onCopyHtml} onSaveDraft={onSaveDraft} onOpenPush={onOpenPush}
      />
      {drafts.length > 0 ? (
        <div class="row-actions" style={{ marginBottom: '10px' }}>
          {drafts.map(d => (
            <button key={d.path} type="button" class={`btn btn-sm ${draftPath === d.path ? 'btn-soft' : 'btn-ghost'}`} data-testid="wechat-draft-item" onClick={() => onLoadDraft(d.path)}>
              {d.name}
            </button>
          ))}
        </div>
      ) : null}
      {attachedCover ? (
        <div class="quiet-banner" style={{ marginBottom: '10px' }} data-testid="wechat-attached-cover">
          <span class="mono">{`已接收封面图资产: ${attachedCover.slice(0, 68)}`}</span>
          <button type="button" class="btn btn-soft btn-sm" onClick={onOpenPush}>立即打开草稿箱推送</button>
        </div>
      ) : null}
      <div class="content-split">
        <textarea class="textarea" style={{ minHeight: '260px' }} data-testid="wechat-draft-textarea" value={content} onInput={e => onChangeContent((e.target as HTMLTextAreaElement).value)} />
        <div class={phoneMode ? 'wechat-phone-frame' : 'doc-preview'} style={phoneMode ? undefined : { border: '1px solid var(--line-1)', borderRadius: '8px', minHeight: '260px', maxHeight: '360px' }} data-testid="wechat-draft-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
      </div>
    </div>
  )
}

/** Track 1 公众号创作向导、4 主题原生排版预览与一键推送微信草稿箱工作区。 */
export function ContentWechatTrack({ state, cs, busy, pendingAsset, onConsumeAsset, onRunAction, onToast }: ContentWechatTrackProps) {
  const [stage, setStage] = useState<WechatPromptStage>('topic')
  const [topic, setTopic] = useState('')
  const [audience, setAudience] = useState('')
  const [promptResult, setPromptResult] = useState<ContentAgentPromptResult | null>(null)
  const [draftPath, setDraftPath] = useState(cs.wechat.drafts[0]?.path ?? 'article-draft.md')
  const [content, setContent] = useState('# 公众号草稿\n\n在此编写 Markdown **正文**…')
  const [theme, setTheme] = useState<WechatThemeId>(() => cs.settings?.wechat.defaultTheme ?? 'editorial')
  const [phoneMode, setPhoneMode] = useState(false)
  const [styledHtml, setStyledHtml] = useState<string | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [attachedCover, setAttachedCover] = useState('')

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'wechat-cover') return
    setAttachedCover(pendingAsset.path || pendingAsset.dataUri || '')
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」设为公众号候选封面图`, 'ok')
  }, [pendingAsset?.id])

  const defaultSession = state.integrations.sessions[0]
  const fallbackHtml = useMemo(() => renderMarkdownSafe(content), [content])

  const buildPrompt = async () => {
    if (!topic.trim()) return
    const res = await onRunAction('build_wechat_prompt', { stage, topic: topic.trim(), ...(audience.trim() ? { audience: audience.trim() } : {}), draftPath })
    if (res.promptResult) setPromptResult(res.promptResult)
  }

  const loadDraft = async (path: string) => {
    const res = await onRunAction('read_wechat_draft', { draftPath: path })
    const loaded = res.draft as { path?: string; content?: string } | undefined
    if (loaded?.content === undefined) return
    setDraftPath(loaded.path ?? path)
    setContent(loaded.content)
    setStyledHtml(null)
  }

  const copyWechatHtml = async () => {
    const res = await onRunAction('preview_wechat_html', { markdown: content, theme })
    const html = res.wechatPreview?.html ?? styledHtml ?? fallbackHtml
    if (res.wechatPreview?.html) setStyledHtml(res.wechatPreview.html)
    const ok = await copyContentText(html)
    onToast(ok ? '已复制公众号原生排版 HTML，可直接粘贴到公众号后台' : '公众号 HTML 已生成', 'ok')
  }

  return (
    <>
      <WechatWizardCard
        cs={cs} stage={stage} topic={topic} audience={audience} busy={busy} hasSession={Boolean(defaultSession)} promptResult={promptResult}
        onStage={setStage} onTopic={setTopic} onAudience={setAudience} onBuildPrompt={() => void buildPrompt()}
        onCopyPrompt={text => void copyContentText(text).then(ok => onToast(ok ? '已复制公众号 Agent 召唤词' : '召唤词已生成', 'ok'))}
        onDispatchPrompt={text => defaultSession && void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已派发给会话 ${defaultSession.name}`)}
      />
      <WechatDraftEditorCard
        drafts={cs.wechat.drafts} draftPath={draftPath} content={content} theme={theme} phoneMode={phoneMode}
        attachedCover={attachedCover} previewHtml={styledHtml ?? fallbackHtml} busy={busy}
        onDraftPath={setDraftPath}
        onTheme={nextTheme => { setTheme(nextTheme); void onRunAction('preview_wechat_html', { markdown: content, theme: nextTheme }).then(r => { if (r.wechatPreview?.html) setStyledHtml(r.wechatPreview.html) }) }}
        onTogglePhone={() => setPhoneMode(v => !v)}
        onCopyHtml={() => void copyWechatHtml()}
        onSaveDraft={() => void onRunAction('save_wechat_draft', { draftPath: draftPath.trim(), content }, `草稿 ${draftPath} 已保存`)}
        onOpenPush={() => setPublishOpen(true)}
        onLoadDraft={p => void loadDraft(p)}
        onChangeContent={v => { setContent(v); setStyledHtml(null) }}
      />
      <WechatPublishDrawer open={publishOpen} cs={cs} markdown={content} theme={theme} initialCoverPath={attachedCover || undefined} busy={busy} onClose={() => setPublishOpen(false)} onRunAction={onRunAction} />
    </>
  )
}
