import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { buildPlatformAdaptation, runPublishingGate, utf8ByteLength } from '../../../../src/shared/writingLintAndGate.js'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { copyContentText, WECHAT_WIZARD_STAGES } from '../utils/contentStudio'
import { renderMarkdownSafe } from '../utils/markdownPreview'
import { paginateItems } from '../utils/pagination'
import {
  EDITORIAL_PLATFORM_LABELS,
  type AppActionResponse,
  type ContentAgentPromptResult,
  type ContentStudioSnapshot,
  type CrossModuleAssetPayload,
  type EditorialItem,
  type EditorialPlatformId,
  type StudioAppState,
  type WechatDraftSummary,
  type WechatPromptStage,
  type WechatThemeId,
} from '../types'
import { WechatPublishDrawer } from './WechatPublishDrawer'

interface ContentWechatTrackProps {
  state: StudioAppState
  cs: ContentStudioSnapshot
  busy: boolean
  pendingAsset?: CrossModuleAssetPayload | null
  activeEditorial?: EditorialItem | null
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function WechatWizardCard({
  cs, stage, topic, audience, busy, hasSession, promptResult,
  onStage, onTopic, onAudience, onBuildPrompt, onCopyPrompt, onDispatchPrompt,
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

function WechatGatePanel({
  title,
  digest,
  body,
  platform,
  hasCover,
  onAdapt,
}: {
  title: string
  digest: string
  body: string
  platform: EditorialPlatformId
  hasCover: boolean
  onAdapt: (target: EditorialPlatformId) => void
}) {
  const gate = useMemo(
    () => runPublishingGate({ title, digest, body, platform, hasCover }),
    [title, digest, body, platform, hasCover],
  )
  const tone = gate.pass ? (gate.score >= 82 ? 'ok' : 'accent') : 'error'

  return (
    <div class="card" data-testid="wechat-gate-panel">
      <div class="card-head" style={{ marginBottom: '8px' }}>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <h3 class="card-title">实时去 AI 味体检与发布闸门</h3>
          <span class={`pill pill-${tone} num`} data-testid="gate-score-badge">
            {`${gate.pass ? '可放行' : '红线拦截'} · ${gate.score} 分 (${gate.grade})`}
          </span>
          <span class="pill pill-neutral num">{`${gate.plainChars} 字 · 约 ${gate.lint.stats.readMin} 分钟`}</span>
          <span class="pill pill-neutral num">{`「我」×${gate.lint.stats.firstPerson} · 数据点 ×${gate.lint.stats.digits}`}</span>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          {(['xiaohongshu', 'x', 'video-script', 'wechat'] as EditorialPlatformId[]).filter(p => p !== platform).map(p => (
            <button key={p} type="button" class="btn btn-ghost btn-sm" onClick={() => onAdapt(p)}>
              {`改编 → ${EDITORIAL_PLATFORM_LABELS[p]}`}
            </button>
          ))}
        </div>
      </div>

      {gate.lint.rhythm.length > 0 ? (
        <div class="rhythm-bars" title="段落节奏分布（绿=短句 / 青=中段 / 橙=长段）">
          {gate.lint.rhythm.map((bar, idx) => (
            <div
              key={idx}
              class={`rhythm-bar ${bar.kind}`}
              style={{ height: `${Math.max(16, Math.min(100, Math.round((bar.length / 220) * 100)))}%` }}
            />
          ))}
        </div>
      ) : null}

      <div class="gate-strip">
        <div>
          <div class="field-label" style={{ color: gate.reds.length > 0 ? 'var(--danger)' : 'var(--ok)' }}>
            {`硬红线 (${gate.reds.length})`}
          </div>
          {gate.reds.length === 0 ? <div class="row-sub">全部通过</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '4px' }}>
              {gate.reds.map((r, i) => <div key={i} class="row-sub" style={{ color: 'var(--danger)' }}>{`• ${r.rule}: ${r.detail}`}</div>)}
            </div>
          )}
        </div>
        <div>
          <div class="field-label" style={{ color: 'var(--warn)' }}>{`优化建议 (${gate.yellows.length})`}</div>
          {gate.yellows.length === 0 ? <div class="row-sub">文风克制干净</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', marginTop: '4px' }}>
              {gate.yellows.slice(0, 4).map((y, i) => <div key={i} class="row-sub">{`• ${y.detail}`}</div>)}
            </div>
          )}
        </div>
        <div>
          <div class="field-label">底部四件套</div>
          <div class="ending-checks">
            {([
              ['留言', gate.lint.ending.talk],
              ['点赞在看', gate.lint.ending.triple],
              ['往期精选', gate.lint.ending.past],
              ['关注', gate.lint.ending.follow],
            ] as const).map(([label, ok]) => (
              <span key={label} class={`pill ${ok ? 'pill-ok' : 'pill-neutral'}`}>{`${ok ? '✓' : '○'} ${label}`}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}

/** Track 1 多平台自媒体稿件台：五阶段创作向导、实时去 AI 味体检与发布闸门、6 主题原生排版预览、一键多平台改编与草稿箱推送。 */
export function ContentWechatTrack({
  state, cs, busy, pendingAsset, activeEditorial, onConsumeAsset, onRunAction, onToast,
}: ContentWechatTrackProps) {
  const [stage, setStage] = useState<WechatPromptStage>('topic')
  const [topic, setTopic] = useState('')
  const [audience, setAudience] = useState('')
  const [platform, setPlatform] = useState<EditorialPlatformId>(activeEditorial?.platform ?? 'wechat')
  const [title, setTitle] = useState(activeEditorial?.title ?? '公众号草稿标题')
  const [digest, setDigest] = useState(activeEditorial?.digest ?? '')
  const [promptResult, setPromptResult] = useState<ContentAgentPromptResult | null>(null)
  const [draftPath, setDraftPath] = useState(activeEditorial?.draftPath ?? cs.wechat.drafts[0]?.path ?? 'article-draft.md')
  const [content, setContent] = useState('# 公众号草稿\n\n在此编写 Markdown **正文**…')
  const [theme, setTheme] = useState<WechatThemeId>(() => cs.settings?.wechat.defaultTheme ?? 'editorial')
  const [phoneMode, setPhoneMode] = useState(false)
  const [styledHtml, setStyledHtml] = useState<string | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [attachedCover, setAttachedCover] = useState(activeEditorial?.coverRef ?? '')
  const [adaptedResult, setAdaptedResult] = useState<{ platform: EditorialPlatformId; text: string; score: number } | null>(null)
  const [draftSearch, setDraftSearch] = useState('')
  const [draftPage, setDraftPage] = useState(1)
  const [draftPageSize, setDraftPageSize] = useState(8)
  const [dirty, setDirty] = useState(false)
  const [coverValid, setCoverValid] = useState<boolean>(true)
  const loadSeqRef = useRef(0)
  const latestDraftRef = useRef({ draftPath, content, dirty: false })
  latestDraftRef.current = { draftPath, content, dirty }

  // Flush unsaved draft via keepalive fetch on page close so last keystrokes are never lost
  useEffect(() => {
    const onBeforeUnload = () => {
      const cur = latestDraftRef.current
      if (!cur.dirty || !cur.draftPath.trim()) return
      try {
        void fetch('/api/app/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({ action: 'save_wechat_draft', draftPath: cur.draftPath.trim(), content: cur.content }),
        })
      } catch { /* ignore unload errors */ }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  // Debounced autosave (3s after editing pauses) when editing an existing draft file
  useEffect(() => {
    if (!dirty || !draftPath.trim()) return
    const timer = window.setTimeout(() => {
      void onRunAction('save_wechat_draft', { draftPath: draftPath.trim(), content }).then(r => {
        if (r.ok !== false) setDirty(false)
      })
    }, 3000)
    return () => window.clearTimeout(timer)
  }, [dirty, draftPath, content])

  useEffect(() => {
    if (!activeEditorial) return
    setPlatform(activeEditorial.platform)
    setTitle(activeEditorial.title)
    setDigest(activeEditorial.digest)
    setCoverValid(!activeEditorial.coverMissing)
    if (activeEditorial.draftPath) setDraftPath(activeEditorial.draftPath)
    if (activeEditorial.coverRef) setAttachedCover(activeEditorial.coverRef)
  }, [activeEditorial?.id, activeEditorial?.coverMissing])

  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'wechat-cover') return
    setAttachedCover(pendingAsset.path || pendingAsset.dataUri || '')
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」设为公众号候选封面图`, 'ok')
  }, [pendingAsset?.id])

  const defaultSession = state.integrations.sessions[0]
  const fallbackHtml = useMemo(() => renderMarkdownSafe(content), [content])
  const filteredDrafts = useMemo(() => {
    const q = draftSearch.trim().toLowerCase()
    return cs.wechat.drafts.filter(d => !q || `${d.name} ${d.title ?? ''} ${d.path}`.toLowerCase().includes(q))
  }, [cs.wechat.drafts, draftSearch])
  const pagedDrafts = useMemo(() => paginateItems<WechatDraftSummary>(filteredDrafts, draftPage, draftPageSize), [filteredDrafts, draftPage, draftPageSize])

  const titleBytes = utf8ByteLength(title)
  const digestBytes = utf8ByteLength(digest)

  const buildPrompt = async () => {
    if (!topic.trim()) return
    const res = await onRunAction('build_wechat_prompt', { stage, topic: topic.trim(), ...(audience.trim() ? { audience: audience.trim() } : {}), draftPath })
    if (res.promptResult) setPromptResult(res.promptResult)
  }

  const loadDraft = async (path: string) => {
    const seq = ++loadSeqRef.current
    const res = await onRunAction('read_wechat_draft', { draftPath: path })
    if (loadSeqRef.current !== seq) return // anti-race guard against stale responses
    const loaded = res.draft as { path?: string; content?: string } | undefined
    if (loaded?.content === undefined) return
    setDraftPath(loaded.path ?? path)
    setContent(loaded.content)
    setDirty(false)
    const h1 = loaded.content.split(/\r?\n/).find(l => /^#\s+/.test(l.trim()))?.trim().replace(/^#\s+/, '')
    if (h1) setTitle(h1)
    setStyledHtml(null)
  }

  const copyWechatHtml = async () => {
    const res = await onRunAction('preview_wechat_html', { markdown: content, theme, title, digest })
    const html = res.wechatPreview?.html ?? styledHtml ?? fallbackHtml
    if (res.wechatPreview?.html) setStyledHtml(res.wechatPreview.html)
    const ok = await copyContentText(html)
    onToast(ok ? '已复制公众号原生排版 HTML，可直接粘贴到公众号后台' : '公众号 HTML 已生成', 'ok')
  }

  const handleAdapt = (target: EditorialPlatformId) => {
    const res = buildPlatformAdaptation({ title, markdown: content, targetPlatform: target })
    setAdaptedResult({ platform: target, text: res.adaptedText, score: res.lint.score })
    onToast(`已生成 ${EDITORIAL_PLATFORM_LABELS[target]} 适配稿（体检 ${res.lint.score} 分）`, 'ok')
  }

  return (
    <>
      <WechatWizardCard
        cs={cs} stage={stage} topic={topic} audience={audience} busy={busy} hasSession={Boolean(defaultSession)} promptResult={promptResult}
        onStage={setStage} onTopic={setTopic} onAudience={setAudience} onBuildPrompt={() => void buildPrompt()}
        onCopyPrompt={text => void copyContentText(text).then(ok => onToast(ok ? '已复制公众号 Agent 召唤词' : '召唤词已生成', 'ok'))}
        onDispatchPrompt={text => defaultSession && void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text, dryRun: defaultSession.mode === 'dry-run' }, `已派发给会话 ${defaultSession.name}`)}
      />

      <WechatGatePanel title={title} digest={digest} body={content} platform={platform} hasCover={Boolean(attachedCover) && coverValid} onAdapt={handleAdapt} />

      {adaptedResult ? (
        <div class="card" data-testid="adapted-draft-card">
          <div class="card-head">
            <div class="row-actions">
              <h3 class="card-title">{`${EDITORIAL_PLATFORM_LABELS[adaptedResult.platform]} 适配稿`}</h3>
              <span class="pill pill-ok num">{`质检 ${adaptedResult.score} 分`}</span>
            </div>
            <div class="row-actions">
              <button type="button" class="btn btn-soft btn-sm" onClick={() => void copyContentText(adaptedResult.text).then(() => onToast('已复制适配稿'))}>复制全文</button>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => setAdaptedResult(null)}>收起</button>
            </div>
          </div>
          <pre class="prompt-code-box" style={{ maxHeight: '220px' }}>{adaptedResult.text}</pre>
        </div>
      ) : null}

      <div class="card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">{`多平台稿件与排版发布 (.scale/content/wechat/ · ${cs.wechat.drafts.length} 篇)`}</h3>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <select class="select" style={{ width: '124px' }} data-testid="editorial-platform-select" value={platform} onChange={e => setPlatform((e.target as HTMLSelectElement).value as EditorialPlatformId)}>
              {(Object.keys(EDITORIAL_PLATFORM_LABELS) as EditorialPlatformId[]).map(p => (
                <option key={p} value={p}>{EDITORIAL_PLATFORM_LABELS[p]}</option>
              ))}
            </select>
            <select class="select" style={{ width: '132px' }} data-testid="wechat-theme-select" value={theme} onChange={e => {
              const nextTheme = (e.target as HTMLSelectElement).value as WechatThemeId
              setTheme(nextTheme)
              void onRunAction('preview_wechat_html', { markdown: content, theme: nextTheme, title, digest }).then(r => {
                if (r.wechatPreview?.html) setStyledHtml(r.wechatPreview.html)
              })
            }}>
              <option value="editorial">深度编辑 (绿)</option>
              <option value="tech-minimal">极客蓝调</option>
              <option value="warm-magazine">暖刊杂志</option>
              <option value="dark-accent">夜航专栏</option>
              <option value="minimal-ink">留白水墨</option>
              <option value="card-note">卡片笔记</option>
            </select>
            <button type="button" class={`btn btn-sm ${phoneMode ? 'btn-soft' : 'btn-ghost'}`} data-testid="wechat-phone-toggle" onClick={() => setPhoneMode(v => !v)}>
              <Icon name="monitor" size={12} /><span>{phoneMode ? '手机实景' : '标准预览'}</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="wechat-copy-html-btn" disabled={busy} onClick={() => void copyWechatHtml()}>
              <Icon name="copy" size={12} /><span>复制排版 HTML</span>
            </button>
            <input class="input" style={{ width: '160px' }} data-testid="wechat-draft-path" value={draftPath} onInput={e => setDraftPath((e.target as HTMLInputElement).value)} />
            <button
              type="button"
              class="btn btn-soft btn-sm"
              data-testid="wechat-save-draft-btn"
              disabled={busy || !draftPath.trim()}
              onClick={() => void onRunAction('save_wechat_draft', { draftPath: draftPath.trim(), content }, `草稿 ${draftPath} 已保存`).then(r => { if (r.ok !== false) setDirty(false) })}
            >
              {dirty ? '保存草稿 *' : '保存草稿'}
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-testid="wechat-push-open-btn" disabled={busy} onClick={() => setPublishOpen(true)}>
              <Icon name="externalLink" size={12} /><span>推送到草稿箱</span>
            </button>
          </div>
        </div>

        <div class="settings-form-grid" style={{ marginBottom: '10px' }}>
          <div class="field-group">
            <label class="field-label">{`标题 (${titleBytes}/${platform === 'wechat' ? 64 : 100}B)`}</label>
            <input class="input" data-testid="wechat-title-input" value={title} onInput={e => setTitle((e.target as HTMLInputElement).value)} placeholder="输入文章标题…" />
          </div>
          <div class="field-group">
            <label class="field-label">{`摘要 (${digestBytes}/${platform === 'wechat' ? 120 : 200}B)`}</label>
            <input class="input" data-testid="wechat-digest-input" value={digest} onInput={e => setDigest((e.target as HTMLInputElement).value)} placeholder="公众号摘要必填，提升打开率…" />
          </div>
        </div>

        {cs.wechat.drafts.length > 0 ? (
          <div style={{ marginBottom: '10px' }}>
            <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
              {cs.wechat.drafts.length > 8 ? (
                <input class="input" style={{ width: '180px' }} placeholder="筛草稿…" value={draftSearch} onInput={e => { setDraftSearch((e.target as HTMLInputElement).value); setDraftPage(1) }} />
              ) : null}
              {pagedDrafts.items.map(d => (
                <button key={d.path} type="button" class={`btn btn-sm ${draftPath === d.path ? 'btn-soft' : 'btn-ghost'}`} data-testid="wechat-draft-item" onClick={() => void loadDraft(d.path)}>
                  {d.name}
                </button>
              ))}
            </div>
            {filteredDrafts.length > 8 ? (
              <PaginationBar
                page={pagedDrafts.page}
                pageSize={draftPageSize}
                total={pagedDrafts.total}
                onPageChange={setDraftPage}
                onPageSizeChange={n => { setDraftPageSize(n); setDraftPage(1) }}
                pageSizeOptions={[8, 16, 32]}
                testId="drafts-pagination"
                unitLabel="篇草稿"
              />
            ) : null}
          </div>
        ) : null}

        {attachedCover ? (
          <div class="quiet-banner" style={{ marginBottom: '10px', borderColor: coverValid ? undefined : 'var(--danger)' }} data-testid="wechat-attached-cover">
            <span class="mono">{coverValid ? `已接收封面图资产: ${attachedCover.slice(0, 68)}` : `⚠ 幽灵封面警告：文件在磁盘上丢失 (${attachedCover.slice(0, 56)})，请重新绑定`}</span>
            <button type="button" class="btn btn-soft btn-sm" onClick={() => setPublishOpen(true)}>{coverValid ? '立即打开草稿箱推送' : '重新绑定封面'}</button>
          </div>
        ) : null}

        <div class="content-split">
          <textarea
            class="textarea"
            style={{ minHeight: '280px' }}
            data-testid="wechat-draft-textarea"
            value={content}
            onInput={e => { setContent((e.target as HTMLTextAreaElement).value); setStyledHtml(null); setDirty(true) }}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                void onRunAction('save_wechat_draft', { draftPath: draftPath.trim(), content }, `草稿 ${draftPath} 已保存`).then(r => { if (r.ok !== false) setDirty(false) })
              }
            }}
          />
          <div class={phoneMode ? 'wechat-phone-frame' : 'doc-preview'} style={phoneMode ? undefined : { border: '1px solid var(--line-1)', borderRadius: '8px', minHeight: '280px', maxHeight: '380px' }} data-testid="wechat-draft-preview" dangerouslySetInnerHTML={{ __html: styledHtml ?? fallbackHtml }} />
        </div>
      </div>

      <WechatPublishDrawer open={publishOpen} cs={cs} markdown={content} theme={theme} initialCoverPath={attachedCover || undefined} busy={busy} onClose={() => setPublishOpen(false)} onRunAction={onRunAction} />
    </>
  )
}
