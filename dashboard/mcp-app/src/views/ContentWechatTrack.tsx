import { useMemo, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { copyContentText, WECHAT_WIZARD_STAGES } from '../utils/contentStudio'
import { renderMarkdownSafe } from '../utils/markdownPreview'
import type {
  AppActionResponse,
  ContentAgentPromptResult,
  ContentStudioSnapshot,
  StudioAppState,
  WechatPromptStage,
} from '../types'

interface ContentWechatTrackProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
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

function WechatDraftWorkspace({
  cs,
  draftPath,
  content,
  busy,
  onDraftPath,
  onContent,
  onLoadDraft,
  onSaveDraft,
}: {
  cs: ContentStudioSnapshot
  draftPath: string
  content: string
  busy: boolean
  onDraftPath: (p: string) => void
  onContent: (c: string) => void
  onLoadDraft: (p: string) => void
  onSaveDraft: () => void
}) {
  const previewHtml = useMemo(() => renderMarkdownSafe(content), [content])

  return (
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">{`公众号草稿箱 (.scale/content/wechat/ · ${cs.wechat.drafts.length} 篇)`}</h3>
        <div class="row-actions">
          <input class="input" style={{ width: '210px' }} data-testid="wechat-draft-path" value={draftPath} onInput={e => onDraftPath((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn btn-primary btn-sm" data-testid="wechat-save-draft-btn" disabled={busy || !draftPath.trim()} onClick={onSaveDraft}>
            保存草稿
          </button>
        </div>
      </div>
      {cs.wechat.drafts.length > 0 ? (
        <div class="row-actions" style={{ marginBottom: '10px' }}>
          {cs.wechat.drafts.map(d => (
            <button key={d.path} type="button" class={`btn btn-sm ${draftPath === d.path ? 'btn-soft' : 'btn-ghost'}`} data-testid="wechat-draft-item" onClick={() => onLoadDraft(d.path)}>
              {d.name}
            </button>
          ))}
        </div>
      ) : null}
      <div class="content-split">
        <textarea class="textarea" style={{ minHeight: '240px' }} data-testid="wechat-draft-textarea" value={content} onInput={e => onContent((e.target as HTMLTextAreaElement).value)} />
        <div class="doc-preview" style={{ border: '1px solid var(--line-1)', borderRadius: '8px', minHeight: '240px', maxHeight: '320px' }} data-testid="wechat-draft-preview" dangerouslySetInnerHTML={{ __html: previewHtml }} />
      </div>
    </div>
  )
}

/** Track 1 公众号创作向导与 `.scale/content/wechat/` 草稿双向预览工作区。 */
export function ContentWechatTrack({ state, cs, busy, onRunAction, onToast }: ContentWechatTrackProps) {
  const [stage, setStage] = useState<WechatPromptStage>('topic')
  const [topic, setTopic] = useState('')
  const [audience, setAudience] = useState('')
  const [promptResult, setPromptResult] = useState<ContentAgentPromptResult | null>(null)
  const [draftPath, setDraftPath] = useState(cs.wechat.drafts[0]?.path ?? 'article-draft.md')
  const [content, setContent] = useState('# 公众号草稿\n\n在此编写 Markdown 正文…')
  const defaultSession = state.integrations.sessions[0]

  const buildPrompt = async () => {
    if (!topic.trim()) return
    const res = await onRunAction('build_wechat_prompt', { stage, topic: topic.trim(), ...(audience.trim() ? { audience: audience.trim() } : {}), draftPath })
    if (res.promptResult) setPromptResult(res.promptResult)
  }

  const loadDraft = async (path: string) => {
    const res = await onRunAction('read_wechat_draft', { draftPath: path })
    const loaded = res.draft as { path?: string; content?: string } | undefined
    if (loaded?.content !== undefined) {
      setDraftPath(loaded.path ?? path)
      setContent(loaded.content)
    }
  }

  return (
    <>
      <WechatWizardCard
        cs={cs} stage={stage} topic={topic} audience={audience} busy={busy} hasSession={Boolean(defaultSession)} promptResult={promptResult}
        onStage={setStage} onTopic={setTopic} onAudience={setAudience}
        onBuildPrompt={() => void buildPrompt()}
        onCopyPrompt={text => void copyContentText(text).then(ok => onToast(ok ? '已复制公众号 Agent 召唤词' : '召唤词已生成', 'ok'))}
        onDispatchPrompt={text => defaultSession && void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已派发给会话 ${defaultSession.name}`)}
      />
      <WechatDraftWorkspace
        cs={cs} draftPath={draftPath} content={content} busy={busy}
        onDraftPath={setDraftPath} onContent={setContent}
        onLoadDraft={p => void loadDraft(p)}
        onSaveDraft={() => void onRunAction('save_wechat_draft', { draftPath: draftPath.trim(), content }, `草稿 ${draftPath} 已保存`)}
      />
    </>
  )
}
