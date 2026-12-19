import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { WECHAT_THEME_CATALOG } from '../../../../src/shared/contentStudioTypes.js'
import { buildPlatformAdaptation, runPublishingGate, utf8ByteLength } from '../../../../src/shared/writingLintAndGate.js'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { copyContentText, WECHAT_WIZARD_STAGES } from '../utils/contentStudio'
import {
  appendWechatEndingFourPieces,
  buildEditorialAgentAssistPrompt,
  deAiRewriteText,
  renderPlatformNativePreviewHtml,
  suggestTitlesAndDigest,
} from '../utils/editorialAssist'
import { renderMarkdownSafe } from '../utils/markdownPreview'
import { paginateItems } from '../utils/pagination'
import {
  EDITORIAL_PLATFORM_LABELS,
  EDITORIAL_STAGE_LABELS,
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
  onSelectEditorial?: (item: EditorialItem | null) => void
  onConsumeAsset?: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

type InspectorTab = 'preview' | 'gate' | 'adapt' | 'wizard'

/**
 * 全平台自媒体专注写作与排版台（首屏直达三栏布局）：
 * 左栏：产线选题 + 完整本地草稿库管理（新建/搜索/复制/安全删除/分页）；
 * 中栏：AI 协同写作栏（选段去 AI 味重写 / 标题摘要提炼 / 补全四件套 / Agent 精修）+ 无干扰 Markdown 编辑器；
 * 右栏：14 套 wewrite 公众号主题 + 非微信平台原生排版预览 / 实时质检闸门 / 多平台持久化改编 / wewrite 向导。
 */
export function ContentWechatTrack({
  state,
  cs,
  busy,
  pendingAsset,
  activeEditorial,
  onSelectEditorial,
  onConsumeAsset,
  onRunAction,
  onToast,
}: ContentWechatTrackProps) {
  const editorialItems = cs.editorial?.items ?? []
  const liveActiveEditorial = useMemo(
    () => (activeEditorial ? editorialItems.find(i => i.id === activeEditorial.id) ?? activeEditorial : null),
    [editorialItems, activeEditorial],
  )

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('preview')
  const [railOpen, setRailOpen] = useState(true)
  const [stage, setStage] = useState<WechatPromptStage>('topic')
  const [topic, setTopic] = useState('')
  const [audience, setAudience] = useState('')
  const [platform, setPlatform] = useState<EditorialPlatformId>(liveActiveEditorial?.platform ?? 'wechat')
  const [title, setTitle] = useState(liveActiveEditorial?.title ?? '未命名草稿')
  const [digest, setDigest] = useState(liveActiveEditorial?.digest ?? '')
  const [promptResult, setPromptResult] = useState<ContentAgentPromptResult | null>(null)
  const [draftPath, setDraftPath] = useState(liveActiveEditorial?.draftPath ?? cs.wechat.drafts[0]?.path ?? 'article-draft.md')
  const [content, setContent] = useState('# 未命名草稿\n\n在这里开始写作……')
  const [prevContentUndo, setPrevContentUndo] = useState<string | null>(null)
  const [theme, setTheme] = useState<WechatThemeId>(() => cs.settings?.wechat.defaultTheme ?? 'magpie-editorial')
  const [fontSize, setFontSize] = useState(15)
  const [lineHeight, setLineHeight] = useState(1.8)
  const [phoneMode, setPhoneMode] = useState(false)
  const [styledHtml, setStyledHtml] = useState<string | null>(null)
  const [publishOpen, setPublishOpen] = useState(false)
  const [manualPublishUrl, setManualPublishUrl] = useState(liveActiveEditorial?.publishUrl ?? '')
  const [attachedCover, setAttachedCover] = useState(liveActiveEditorial?.coverRef ?? '')
  const [adaptedPreview, setAdaptedPreview] = useState<{ platform: EditorialPlatformId; text: string; score: number } | null>(null)
  const [aiSuggestions, setAiSuggestions] = useState<{ titles: string[]; digest: string } | null>(null)
  const [draftSearch, setDraftSearch] = useState('')
  const [draftPage, setDraftPage] = useState(1)
  const [draftPageSize, setDraftPageSize] = useState(8)
  const [confirmDeleteDraft, setConfirmDeleteDraft] = useState<WechatDraftSummary | null>(null)
  const [dirty, setDirty] = useState(false)
  const [coverValid, setCoverValid] = useState<boolean>(true)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const loadSeqRef = useRef(0)

  const latestRef = useRef({
    draftPath,
    content,
    dirty: false,
    editorialId: liveActiveEditorial?.id,
    title,
    digest,
    platform,
    coverRef: attachedCover,
  })
  latestRef.current = {
    draftPath,
    content,
    dirty,
    editorialId: liveActiveEditorial?.id,
    title,
    digest,
    platform,
    coverRef: attachedCover,
  }

  // Keepalive flush on tab close so last keystrokes are never lost
  useEffect(() => {
    const onBeforeUnload = () => {
      const cur = latestRef.current
      if (!cur.dirty || !cur.draftPath.trim()) return
      try {
        void fetch('/api/app/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          keepalive: true,
          body: JSON.stringify({
            action: 'save_wechat_draft',
            draftPath: cur.draftPath.trim(),
            content: cur.content,
            ...(cur.editorialId ? { editorialId: cur.editorialId } : {}),
            title: cur.title,
            digest: cur.digest,
            platform: cur.platform,
            ...(cur.coverRef ? { coverRef: cur.coverRef } : {}),
          }),
        })
      } catch { /* ignore unload errors */ }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  const saveDraftNow = async (silent = false) => {
    if (!draftPath.trim()) return
    const res = await onRunAction(
      'save_wechat_draft',
      {
        draftPath: draftPath.trim(),
        content,
        ...(liveActiveEditorial?.id ? { editorialId: liveActiveEditorial.id } : {}),
        title: title.trim() || '未命名草稿',
        digest,
        platform,
        ...(attachedCover.trim() ? { coverRef: attachedCover.trim() } : {}),
      },
      silent ? undefined : `已保存草稿${liveActiveEditorial ? '并同步更新流水线质检态' : ''}`,
    )
    if (res.ok !== false) setDirty(false)
  }

  // Debounced 3s autosave when editing
  useEffect(() => {
    if (!dirty || !draftPath.trim()) return
    const timer = window.setTimeout(() => { void saveDraftNow(true) }, 3000)
    return () => window.clearTimeout(timer)
  }, [dirty, draftPath, content, title, digest, platform])

  const refreshWechatThemePreview = (nextTheme = theme, nextFont = fontSize, nextLine = lineHeight) => {
    if (platform !== 'wechat') return
    void onRunAction('preview_wechat_html', {
      markdown: content,
      theme: nextTheme,
      title,
      digest,
      fontSize: nextFont,
      lineHeight: nextLine,
    }).then(r => {
      if (r.wechatPreview?.html) setStyledHtml(r.wechatPreview.html)
    })
  }

  const loadDraftFromDisk = async (path: string, fallbackTitle?: string) => {
    const seq = ++loadSeqRef.current
    const res = await onRunAction('read_wechat_draft', { draftPath: path })
    if (loadSeqRef.current !== seq) return
    const loaded = res.draft as { path?: string; content?: string } | undefined
    if (loaded?.content !== undefined) {
      setDraftPath(loaded.path ?? path)
      setContent(loaded.content)
      setDirty(false)
      setStyledHtml(null)
      setPrevContentUndo(null)
      if (!fallbackTitle) {
        const h1 = loaded.content.split(/\r?\n/).find(l => /^#\s+/.test(l.trim()))?.trim().replace(/^#\s+/, '')
        if (h1) setTitle(h1)
      }
    } else if (fallbackTitle) {
      setDraftPath(path)
      setContent(`# ${fallbackTitle}\n\n在这里开始写作……\n`)
      setDirty(false)
      setStyledHtml(null)
    }
  }

  // Hydrate Desk when activeEditorial switches
  useEffect(() => {
    if (!liveActiveEditorial) return
    setPlatform(liveActiveEditorial.platform)
    setTitle(liveActiveEditorial.title)
    setDigest(liveActiveEditorial.digest)
    setManualPublishUrl(liveActiveEditorial.publishUrl ?? '')
    setCoverValid(!liveActiveEditorial.coverMissing)
    setAttachedCover(liveActiveEditorial.coverRef ?? '')
    const targetPath = liveActiveEditorial.draftPath || `${liveActiveEditorial.id}.md`
    setDraftPath(targetPath)
    void loadDraftFromDisk(targetPath, liveActiveEditorial.title)
  }, [liveActiveEditorial?.id])

  // Receive dispatched cover asset
  useEffect(() => {
    if (!pendingAsset || pendingAsset.target !== 'wechat-cover') return
    setAttachedCover(pendingAsset.path || pendingAsset.dataUri || '')
    setCoverValid(true)
    onConsumeAsset?.()
    onToast(`已将「${pendingAsset.name}」设为候选封面图`, 'ok')
  }, [pendingAsset?.id])

  const defaultSession = state.integrations.sessions[0]
  const fallbackHtml = useMemo(() => {
    if (platform !== 'wechat') {
      return renderPlatformNativePreviewHtml(platform, title, content)
    }
    return renderMarkdownSafe(content)
  }, [platform, title, content])

  const gate = useMemo(
    () => runPublishingGate({ title, digest, body: content, platform, hasCover: Boolean(attachedCover) && coverValid }),
    [title, digest, content, platform, attachedCover, coverValid],
  )
  const gateTone = gate.pass ? (gate.score >= 82 ? 'ok' : 'accent') : 'error'

  const filteredDrafts = useMemo(() => {
    const q = draftSearch.trim().toLowerCase()
    return cs.wechat.drafts.filter(d => !q || `${d.name} ${d.title ?? ''} ${d.path}`.toLowerCase().includes(q))
  }, [cs.wechat.drafts, draftSearch])
  const pagedDrafts = useMemo(() => paginateItems<WechatDraftSummary>(filteredDrafts, draftPage, draftPageSize), [filteredDrafts, draftPage, draftPageSize])

  const titleBytes = utf8ByteLength(title)
  const digestBytes = utf8ByteLength(digest)

  const handleCreateNewDraft = async () => {
    const stamp = new Date().toISOString().slice(5, 16).replace(/[-T:]/g, '')
    const file = `draft-${stamp}.md`
    const starter = '# 新建草稿\n\n从核心问题或实测数据切入……\n'
    onSelectEditorial?.(null)
    setTitle('新建草稿')
    setDigest('')
    setDraftPath(file)
    setContent(starter)
    setStyledHtml(null)
    await onRunAction('save_wechat_draft', { draftPath: file, content: starter, title: '新建草稿', platform }, `已新建草稿 ${file}`)
    setDirty(false)
  }

  const handleDuplicateDraft = async () => {
    const base = draftPath.replace(/\.md$/i, '')
    const copyPath = `${base}-copy-${Date.now().toString(36).slice(-4)}.md`
    onSelectEditorial?.(null)
    setDraftPath(copyPath)
    await onRunAction('save_wechat_draft', { draftPath: copyPath, content, title: `${title} (副本)`, platform }, `已复制副本 ${copyPath}`)
    setDirty(false)
  }

  const handleDeleteDraft = async (d: WechatDraftSummary) => {
    setConfirmDeleteDraft(null)
    const res = await onRunAction('delete_wechat_draft', { draftPath: d.path }, `已删除草稿 ${d.name}`)
    if (res.ok !== false && draftPath === d.path) {
      setDraftPath('article-draft.md')
      setContent('# 未命名草稿\n\n')
      setDirty(false)
    }
  }

  const getSelectedSlice = (): { start: number; end: number; selected: string } => {
    const el = textareaRef.current
    if (!el) return { start: 0, end: 0, selected: '' }
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? 0
    return { start, end, selected: end > start ? content.slice(start, end) : '' }
  }

  const handleAiDeAiRewrite = () => {
    const { start, end, selected } = getSelectedSlice()
    const target = selected || content
    const { text, changes } = deAiRewriteText(target)
    if (changes === 0) {
      onToast('当前文本未检出明显 AI 套话，表现干净', 'ok')
      return
    }
    setPrevContentUndo(content)
    const nextFull = selected ? `${content.slice(0, start)}${text}${content.slice(end)}` : text
    setContent(nextFull)
    setStyledHtml(null)
    setDirty(true)
    onToast(`已自动去 AI 味重写（清理 ${changes} 处套话），可随时撤销`, 'ok')
  }

  const handleAiSuggestTitles = () => {
    const res = suggestTitlesAndDigest(title, content)
    setAiSuggestions(res)
  }

  const handleAppendFourPieces = () => {
    const next = appendWechatEndingFourPieces(content)
    if (next === content) {
      onToast('底部四件套已完整，无需重复添加', 'ok')
      return
    }
    setPrevContentUndo(content)
    setContent(next)
    setStyledHtml(null)
    setDirty(true)
    onToast('已补齐公众号底部四件套', 'ok')
  }

  const handleAiAgentRefine = async (goal: 'de-ai' | 'polish' | 'expand' | 'full-review', dispatch: boolean) => {
    const { selected } = getSelectedSlice()
    const prompt = buildEditorialAgentAssistPrompt({
      platform,
      platformLabel: EDITORIAL_PLATFORM_LABELS[platform],
      title,
      digest,
      selectedText: selected,
      fullBody: content,
      goal,
    })
    if (dispatch && defaultSession) {
      await onRunAction(
        'send_control_message',
        { sessionId: defaultSession.sessionId, text: prompt, dryRun: defaultSession.mode === 'dry-run' },
        `已派发深度改稿任务至 ${defaultSession.name}`,
      )
      return
    }
    const ok = await copyContentText(prompt)
    onToast(ok ? '已复制带质检清单与 wewrite 约束的改稿指令' : '改稿指令已生成', 'ok')
  }

  const buildPrompt = async () => {
    const activeTopic = topic.trim() || title.trim()
    if (!activeTopic) return
    const res = await onRunAction('build_wechat_prompt', {
      stage,
      topic: activeTopic,
      ...(audience.trim() ? { audience: audience.trim() } : {}),
      draftPath,
    })
    if (res.promptResult) setPromptResult(res.promptResult)
  }

  const copyRenderedHtml = async () => {
    if (platform !== 'wechat') {
      const ok = await copyContentText(content)
      onToast(ok ? `已复制 ${EDITORIAL_PLATFORM_LABELS[platform]} 正文` : '正文已就绪', 'ok')
      return
    }
    const res = await onRunAction('preview_wechat_html', { markdown: content, theme, title, digest, fontSize, lineHeight })
    const html = res.wechatPreview?.html ?? styledHtml ?? fallbackHtml
    if (res.wechatPreview?.html) setStyledHtml(res.wechatPreview.html)
    const ok = await copyContentText(html)
    onToast(ok ? '已复制公众号内联排版 HTML，可直接粘贴到公众号后台' : '公众号 HTML 已生成', 'ok')
  }

  const handleAdapt = async (target: EditorialPlatformId) => {
    if (liveActiveEditorial?.id) {
      const res = await onRunAction('editorial_adapt_platform', {
        id: liveActiveEditorial.id,
        title,
        markdown: content,
        targetPlatform: target,
        persist: true,
      })
      const adapted = res.adapted as { adaptedText?: string; lint?: { score?: number } } | undefined
      if (adapted?.adaptedText) {
        const sc = adapted.lint?.score ?? 80
        setAdaptedPreview({ platform: target, text: adapted.adaptedText, score: sc })
        setInspectorTab('adapt')
        onToast(`已生成并保存 ${EDITORIAL_PLATFORM_LABELS[target]} 适配稿（${sc} 分）`, 'ok')
        return
      }
    }
    const localRes = buildPlatformAdaptation({ title, markdown: content, targetPlatform: target })
    setAdaptedPreview({ platform: target, text: localRes.adaptedText, score: localRes.lint.score })
    setInspectorTab('adapt')
    onToast(`已生成 ${EDITORIAL_PLATFORM_LABELS[target]} 适配稿（${localRes.lint.score} 分）`, 'ok')
  }

  const handleConfirmNonWechatPublished = async () => {
    if (!liveActiveEditorial) {
      onToast('请先在左侧选择或于内容产线创建选题后再记录发布回执', 'error')
      return
    }
    if (!manualPublishUrl.trim()) {
      onToast('请填写该平台已发布的真实链接', 'error')
      return
    }
    await onRunAction(
      'editorial_transition',
      { id: liveActiveEditorial.id, stage: 'published', publishUrl: manualPublishUrl.trim() },
      `已登记 ${EDITORIAL_PLATFORM_LABELS[platform]} 发布回执`,
    )
  }

  const savedAdaptations = liveActiveEditorial?.adaptations ?? {}
  const isWechat = platform === 'wechat'
  const activeThemeMeta = WECHAT_THEME_CATALOG.find(t => t.id === theme)

  return (
    <div class="desk-wrapper" data-testid="editorial-desk-view">
      {/* Compact Top Action Bar */}
      <div class="desk-topbar">
        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            title={railOpen ? '收起稿件库' : '展开稿件库'}
            onClick={() => setRailOpen(v => !v)}
          >
            <Icon name="layers" size={13} />
            <span>{railOpen ? '收起库' : '稿件库'}</span>
          </button>
          <select
            class="select"
            style={{ width: '124px' }}
            data-testid="editorial-platform-select"
            value={platform}
            onChange={e => {
              const nextPlat = (e.target as HTMLSelectElement).value as EditorialPlatformId
              setPlatform(nextPlat)
              setStyledHtml(null)
              setDirty(true)
            }}
          >
            {(Object.keys(EDITORIAL_PLATFORM_LABELS) as EditorialPlatformId[]).map(p => (
              <option key={p} value={p}>{EDITORIAL_PLATFORM_LABELS[p]}</option>
            ))}
          </select>
          {liveActiveEditorial ? (
            <span class="pill pill-accent" data-testid="desk-editorial-stage">
              {EDITORIAL_STAGE_LABELS[liveActiveEditorial.stage]}
            </span>
          ) : null}
          <button
            type="button"
            class={`pill pill-${gateTone} num`}
            style={{ border: 0, cursor: 'pointer' }}
            data-testid="gate-score-badge"
            onClick={() => setInspectorTab('gate')}
          >
            {`${gate.pass ? '可放行' : '红线拦截'} · ${gate.score} 分 (${gate.grade})`}
          </button>
          <span class="row-sub num">{`${gate.plainChars} 字 · ${gate.lint.stats.readMin} 分钟`}</span>
        </div>

        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
          <input
            class="input mono"
            style={{ width: '148px' }}
            data-testid="wechat-draft-path"
            value={draftPath}
            onInput={e => setDraftPath((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-soft btn-sm"
            data-testid="wechat-save-draft-btn"
            disabled={busy || !draftPath.trim()}
            onClick={() => void saveDraftNow(false)}
          >
            <Icon name="check" size={13} />
            <span>{dirty ? '保存草稿 *' : '保存草稿'}</span>
          </button>
          {isWechat ? (
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="wechat-push-open-btn"
              disabled={busy}
              onClick={() => setPublishOpen(true)}
            >
              <Icon name="externalLink" size={12} />
              <span>推送微信草稿箱</span>
            </button>
          ) : (
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="desk-platform-adapt-btn"
              disabled={busy}
              onClick={() => void handleAdapt(platform)}
            >
              <Icon name="sparkles" size={12} />
              <span>{`生成${EDITORIAL_PLATFORM_LABELS[platform]}成稿`}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main 3-Column First-Screen Studio */}
      <div class={`desk-shell ${railOpen ? '' : 'rail-collapsed'}`}>
        {/* Left Rail: Editorial Topics + Draft Library Management */}
        {railOpen ? (
          <aside class="desk-rail" data-testid="desk-left-rail">
            <div class="desk-rail-section">
              <div class="desk-rail-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>产线选题 ({editorialItems.length})</span>
              </div>
              {editorialItems.length === 0 ? (
                <div class="row-sub" style={{ padding: '4px' }}>暂无产线选题</div>
              ) : (
                <div class="desk-rail-list">
                  {editorialItems.slice(0, 12).map(item => (
                    <button
                      key={item.id}
                      type="button"
                      class={`desk-rail-item ${liveActiveEditorial?.id === item.id ? 'active' : ''}`}
                      data-testid={`desk-topic-${item.id}`}
                      onClick={() => onSelectEditorial?.(item)}
                    >
                      <span class="desk-rail-title">{item.title}</span>
                      <span class="desk-rail-meta">
                        <span>{EDITORIAL_STAGE_LABELS[item.stage]}</span>
                        {item.gateScore !== undefined ? <span class="num">{`${item.gateScore}分`}</span> : null}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div class="desk-rail-section">
              <div class="desk-rail-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>稿件库 ({cs.wechat.drafts.length})</span>
                <div class="row-actions" style={{ gap: '4px' }}>
                  <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} data-testid="desk-new-draft-btn" title="新建草稿" onClick={() => void handleCreateNewDraft()}>
                    <Icon name="plus" size={11} />
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '2px 5px' }} title="复制当前草稿副本" onClick={() => void handleDuplicateDraft()}>
                    <Icon name="copy" size={11} />
                  </button>
                </div>
              </div>
              <input
                class="input"
                style={{ marginBottom: '4px' }}
                placeholder="搜索草稿标题或文件名…"
                value={draftSearch}
                onInput={e => { setDraftSearch((e.target as HTMLInputElement).value); setDraftPage(1) }}
              />
              <div class="desk-rail-list">
                {pagedDrafts.items.length === 0 ? (
                  <div class="row-sub" style={{ padding: '4px' }}>暂无匹配草稿</div>
                ) : pagedDrafts.items.map(d => (
                  <div key={d.path} class={`desk-rail-item ${draftPath === d.path ? 'active' : ''}`} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: '4px', padding: '5px 7px' }}>
                    <button
                      type="button"
                      data-testid="wechat-draft-item"
                      style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'transparent', border: 0, color: 'inherit', font: 'inherit', cursor: 'pointer', padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}
                      onClick={() => { onSelectEditorial?.(null); void loadDraftFromDisk(d.path) }}
                    >
                      <span class="desk-rail-title">{d.title || d.name}</span>
                      <span class="desk-rail-meta mono">{d.name}</span>
                    </button>
                    <button
                      type="button"
                      class="btn btn-ghost btn-sm"
                      style={{ padding: '2px 4px' }}
                      title="删除草稿"
                      onClick={() => setConfirmDeleteDraft(d)}
                    >
                      <Icon name="trash" size={11} />
                    </button>
                  </div>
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
                  unitLabel="篇"
                />
              ) : null}
            </div>
          </aside>
        ) : null}

        {/* Center Pane: AI Co-Writing Bar + Immediate Distraction-Free Editor */}
        <section class="desk-editor-col">
          {attachedCover ? (
            <div
              class="quiet-banner"
              style={{ borderColor: coverValid ? undefined : 'var(--danger)' }}
              data-testid="wechat-attached-cover"
            >
              <span class="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {coverValid ? `封面资产: ${attachedCover.slice(0, 60)}` : `封面文件不可读: ${attachedCover.slice(0, 44)}`}
              </span>
              {isWechat ? (
                <button type="button" class="btn btn-soft btn-sm" onClick={() => setPublishOpen(true)}>
                  {coverValid ? '配置推送' : '重绑封面'}
                </button>
              ) : null}
            </div>
          ) : null}

          <div class="desk-meta-inputs">
            <div class="field-group">
              <label class="field-label">{`标题 (${titleBytes}/${isWechat ? 64 : 100}B)`}</label>
              <input
                class="input desk-title-input"
                data-testid="wechat-title-input"
                value={title}
                onInput={e => { setTitle((e.target as HTMLInputElement).value); setDirty(true) }}
                placeholder="输入文章标题…"
              />
            </div>
            <div class="field-group">
              <label class="field-label">{`摘要 (${digestBytes}/${isWechat ? 120 : 200}B)${isWechat ? ' *' : ''}`}</label>
              <input
                class="input"
                data-testid="wechat-digest-input"
                value={digest}
                onInput={e => { setDigest((e.target as HTMLInputElement).value); setDirty(true) }}
                placeholder={isWechat ? '公众号摘要（必填，提升打开率）…' : '一句话核心摘要（可选）…'}
              />
            </div>
          </div>

          {/* AI Co-Writing Toolbar */}
          <div class="desk-ai-bar" data-testid="desk-ai-assist-bar">
            <span class="meta-kind">AI 协同写作</span>
            <button type="button" class="btn btn-soft btn-sm" data-testid="desk-ai-deai-btn" onClick={handleAiDeAiRewrite}>
              去 AI 味重写
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="desk-ai-title-btn" onClick={handleAiSuggestTitles}>
              提炼标题摘要
            </button>
            {isWechat ? (
              <button type="button" class="btn btn-ghost btn-sm" data-testid="desk-ai-ending-btn" onClick={handleAppendFourPieces}>
                补底部四件套
              </button>
            ) : null}
            <button type="button" class="btn btn-ghost btn-sm" data-testid="desk-ai-agent-copy-btn" onClick={() => void handleAiAgentRefine('polish', false)}>
              <Icon name="copy" size={11} /><span>复制精修指令</span>
            </button>
            {defaultSession ? (
              <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void handleAiAgentRefine('full-review', true)}>
                <Icon name="play" size={11} /><span>派发 Agent 改稿</span>
              </button>
            ) : null}
            {prevContentUndo !== null ? (
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onClick={() => { setContent(prevContentUndo); setPrevContentUndo(null); setDirty(true) }}
              >
                撤销改写
              </button>
            ) : null}
          </div>

          {aiSuggestions ? (
            <div class="desk-suggest-box" data-testid="desk-ai-suggestions">
              <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                <span class="field-label" style={{ margin: 0 }}>候选标题与摘要（点击一键填入）</span>
                <button type="button" class="btn btn-ghost btn-sm" style={{ padding: '1px 6px' }} onClick={() => setAiSuggestions(null)}>关闭</button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {aiSuggestions.titles.map((cand, idx) => (
                  <button
                    key={idx}
                    type="button"
                    class="desk-rail-item"
                    style={{ padding: '4px 8px' }}
                    onClick={() => { setTitle(cand); setDirty(true); onToast('已填入标题', 'ok') }}
                  >
                    <span style={{ fontSize: '12px' }}>{cand}</span>
                  </button>
                ))}
                <button
                  type="button"
                  class="desk-rail-item"
                  style={{ padding: '4px 8px' }}
                  onClick={() => { setDigest(aiSuggestions.digest); setDirty(true); onToast('已填入摘要', 'ok') }}
                >
                  <span class="row-sub">{`摘要建议：${aiSuggestions.digest}`}</span>
                </button>
              </div>
            </div>
          ) : null}

          <textarea
            ref={textareaRef}
            class="textarea desk-markdown-area"
            data-testid="wechat-draft-textarea"
            value={content}
            placeholder="使用 Markdown 编写正文，选中段落可点上方「去 AI 味重写 / 精修指令」，Ctrl+S 保存并回写产线……"
            onInput={e => { setContent((e.target as HTMLTextAreaElement).value); setStyledHtml(null); setDirty(true) }}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                void saveDraftNow(false)
              }
            }}
          />
        </section>

        {/* Right Inspector: 14-Theme WeChat & Platform-Native Preview / Gate / Adapt / wewrite Wizard */}
        <aside class="desk-inspector" data-testid="wechat-gate-panel">
          <div class="desk-inspector-tabs">
            {([
              ['preview', isWechat ? '公众号排版' : `${EDITORIAL_PLATFORM_LABELS[platform].slice(0, 3)}预览`],
              ['gate', `质检 (${gate.score})`],
              ['adapt', `多平台 (${Object.keys(savedAdaptations).length})`],
              ['wizard', 'AI 向导'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                class={`desk-insp-tab ${inspectorTab === id ? 'active' : ''}`}
                data-testid={`desk-insp-${id}`}
                onClick={() => setInspectorTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          <div class="desk-inspector-body">
            {inspectorTab === 'preview' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', height: '100%' }}>
                {isWechat ? (
                  <>
                    <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                      <select
                        class="select"
                        style={{ flex: 1, minWidth: '140px' }}
                        data-testid="wechat-theme-select"
                        value={theme}
                        onChange={e => {
                          const nextTheme = (e.target as HTMLSelectElement).value as WechatThemeId
                          setTheme(nextTheme)
                          refreshWechatThemePreview(nextTheme, fontSize, lineHeight)
                        }}
                      >
                        {WECHAT_THEME_CATALOG.map(t => (
                          <option key={t.id} value={t.id}>{t.label}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        class={`btn btn-sm ${phoneMode ? 'btn-soft' : 'btn-ghost'}`}
                        data-testid="wechat-phone-toggle"
                        onClick={() => setPhoneMode(v => !v)}
                      >
                        <Icon name="monitor" size={12} /><span>{phoneMode ? '手机' : '标准'}</span>
                      </button>
                      <button
                        type="button"
                        class="btn btn-ghost btn-sm"
                        data-testid="wechat-copy-html-btn"
                        disabled={busy}
                        onClick={() => void copyRenderedHtml()}
                      >
                        <Icon name="copy" size={12} /><span>复制 HTML</span>
                      </button>
                    </div>
                    <div class="theme-swatch-row">
                      <span class="row-sub" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {activeThemeMeta?.desc ?? 'wewrite 官方内联样式主题'}
                      </span>
                      <select
                        class="select"
                        style={{ width: '68px', padding: '2px 5px', fontSize: '11px' }}
                        title="正文字号"
                        value={String(fontSize)}
                        onChange={e => {
                          const n = Number((e.target as HTMLSelectElement).value)
                          setFontSize(n)
                          refreshWechatThemePreview(theme, n, lineHeight)
                        }}
                      >
                        {[14, 15, 16, 17].map(n => <option key={n} value={String(n)}>{`${n}px`}</option>)}
                      </select>
                      <select
                        class="select"
                        style={{ width: '74px', padding: '2px 5px', fontSize: '11px' }}
                        title="行距"
                        value={String(lineHeight)}
                        onChange={e => {
                          const n = Number((e.target as HTMLSelectElement).value)
                          setLineHeight(n)
                          refreshWechatThemePreview(theme, fontSize, n)
                        }}
                      >
                        {[1.65, 1.8, 1.95, 2.1].map(n => <option key={n} value={String(n)}>{`行距 ${n}`}</option>)}
                      </select>
                    </div>
                  </>
                ) : (
                  <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                    <span class="row-sub">{`${EDITORIAL_PLATFORM_LABELS[platform]} 原生端内版式预览`}</span>
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => void copyRenderedHtml()}>
                      <Icon name="copy" size={12} /><span>复制正文</span>
                    </button>
                  </div>
                )}
                <div
                  class={phoneMode && isWechat ? 'wechat-phone-frame' : 'doc-preview desk-preview-pane'}
                  data-testid="wechat-draft-preview"
                  dangerouslySetInnerHTML={{ __html: isWechat ? (styledHtml ?? fallbackHtml) : fallbackHtml }}
                />
              </div>
            ) : null}

            {inspectorTab === 'gate' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div class="row-actions" style={{ flexWrap: 'wrap' }}>
                  <span class={`pill pill-${gateTone} num`}>{`${gate.pass ? '可放行' : '红线拦截'} · ${gate.score} 分`}</span>
                  <span class="row-sub num">{`「我」×${gate.lint.stats.firstPerson} · 数据点 ×${gate.lint.stats.digits}`}</span>
                </div>
                {gate.lint.rhythm.length > 0 ? (
                  <div>
                    <div class="field-label" style={{ marginBottom: '4px' }}>段落节奏分布</div>
                    <div class="rhythm-bars" title="绿=短句 / 青=中段 / 橙=长段">
                      {gate.lint.rhythm.map((bar, idx) => (
                        <div
                          key={idx}
                          class={`rhythm-bar ${bar.kind}`}
                          style={{ height: `${Math.max(16, Math.min(100, Math.round((bar.length / 220) * 100)))}%` }}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
                <div>
                  <div class="field-label" style={{ color: gate.reds.length > 0 ? 'var(--danger)' : 'var(--ok)' }}>
                    {`硬红线 (${gate.reds.length})`}
                  </div>
                  {gate.reds.length === 0 ? (
                    <div class="row-sub">全部通过</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
                      {gate.reds.map((r, i) => <div key={i} class="row-sub" style={{ color: 'var(--danger)' }}>{`• ${r.rule}: ${r.detail}`}</div>)}
                    </div>
                  )}
                </div>
                <div>
                  <div class="field-label" style={{ color: 'var(--warn)' }}>{`文风优化建议 (${gate.yellows.length})`}</div>
                  {gate.yellows.length === 0 ? (
                    <div class="row-sub">文风克制干净</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px' }}>
                      {gate.yellows.slice(0, 6).map((y, i) => <div key={i} class="row-sub">{`• ${y.detail}`}</div>)}
                    </div>
                  )}
                </div>
                <div>
                  <div class="field-label">公众号底部四件套</div>
                  <div class="ending-checks">
                    {([
                      ['留言', gate.lint.ending.talk],
                      ['点赞在看', gate.lint.ending.triple],
                      ['往期精选', gate.lint.ending.past],
                      ['关注', gate.lint.ending.follow],
                    ] as const).map(([label, ok]) => (
                      <span key={label} class={`pill ${ok ? 'pill-ok' : 'pill-neutral'}`}>{label}</span>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {inspectorTab === 'adapt' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div class="field-label">一键生成并持久化多平台版本</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {(['xiaohongshu', 'zhihu', 'juejin', 'x', 'video-script', 'wechat'] as EditorialPlatformId[])
                    .filter(p => p !== platform)
                    .map(p => (
                      <button
                        key={p}
                        type="button"
                        class="btn btn-soft btn-sm"
                        data-testid={`adapt-btn-${p}`}
                        onClick={() => void handleAdapt(p)}
                      >
                        {`改编 → ${EDITORIAL_PLATFORM_LABELS[p]}`}
                      </button>
                    ))}
                </div>

                {adaptedPreview ? (
                  <div class="card" style={{ padding: '10px' }} data-testid="adapted-draft-card">
                    <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '6px' }}>
                      <strong style={{ fontSize: '12.5px' }}>{`${EDITORIAL_PLATFORM_LABELS[adaptedPreview.platform]} 适配稿`}</strong>
                      <div class="row-actions">
                        <span class="pill pill-ok num">{`${adaptedPreview.score} 分`}</span>
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          onClick={() => void copyContentText(adaptedPreview.text).then(() => onToast('已复制适配稿'))}
                        >
                          复制
                        </button>
                      </div>
                    </div>
                    <pre class="prompt-code-box" style={{ maxHeight: '220px' }}>{adaptedPreview.text}</pre>
                  </div>
                ) : null}

                {Object.keys(savedAdaptations).length > 0 ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div class="field-label">已保存的分发版本</div>
                    {(Object.entries(savedAdaptations) as Array<[EditorialPlatformId, { text: string; score: number; updatedAt: string }]>).map(([pid, entry]) => (
                      <div key={pid} class="row-card" style={{ padding: '7px 10px' }} data-testid={`saved-adapt-${pid}`}>
                        <div class="row-main">
                          <div class="row-title">
                            <span>{EDITORIAL_PLATFORM_LABELS[pid]}</span>
                            <span class="pill pill-ok num">{`${entry.score} 分`}</span>
                          </div>
                        </div>
                        <div class="row-actions">
                          <button type="button" class="btn btn-ghost btn-sm" onClick={() => setAdaptedPreview({ platform: pid, text: entry.text, score: entry.score })}>查看</button>
                          <button type="button" class="btn btn-soft btn-sm" onClick={() => void copyContentText(entry.text).then(() => onToast('已复制'))}>复制</button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {!isWechat ? (
                  <div class="card" style={{ padding: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    <div class="field-label">{`${EDITORIAL_PLATFORM_LABELS[platform]} 发布回执登记`}</div>
                    <input
                      class="input mono"
                      placeholder="粘贴线上已发布链接…"
                      value={manualPublishUrl}
                      onInput={e => setManualPublishUrl((e.target as HTMLInputElement).value)}
                    />
                    <button type="button" class="btn btn-primary btn-sm" disabled={busy || !manualPublishUrl.trim()} onClick={() => void handleConfirmNonWechatPublished()}>
                      确认已发布并归档
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {inspectorTab === 'wizard' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div class="field-label">wewrite 五阶段创作指令</div>
                <div class="wizard-steps">
                  {WECHAT_WIZARD_STAGES.map(s => (
                    <button key={s.id} type="button" class={`wizard-step ${stage === s.id ? 'active' : ''}`} data-testid={`wechat-stage-${s.id}`} onClick={() => setStage(s.id)}>
                      {s.label}
                    </button>
                  ))}
                </div>
                <input
                  class="input"
                  data-testid="wechat-topic-input"
                  placeholder={`主题（留空默认用当前标题：${title.slice(0, 16)}）`}
                  value={topic}
                  onInput={e => setTopic((e.target as HTMLInputElement).value)}
                />
                <input
                  class="input"
                  data-testid="wechat-audience-input"
                  placeholder="目标读者（可选）"
                  value={audience}
                  onInput={e => setAudience((e.target as HTMLInputElement).value)}
                />
                <div class="row-actions" style={{ flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    data-testid="wechat-build-prompt-btn"
                    disabled={busy || (!topic.trim() && !title.trim())}
                    onClick={() => void buildPrompt()}
                  >
                    <Icon name="sparkles" size={13} /><span>生成召唤词</span>
                  </button>
                  {promptResult ? (
                    <>
                      <button
                        type="button"
                        class="btn btn-ghost btn-sm"
                        data-testid="wechat-copy-prompt-btn"
                        onClick={() => void copyContentText(promptResult.prompt).then(ok => onToast(ok ? '已复制召唤词' : '已生成', 'ok'))}
                      >
                        复制
                      </button>
                      <button
                        type="button"
                        class="btn btn-soft btn-sm"
                        data-testid="wechat-dispatch-prompt-btn"
                        disabled={busy || !defaultSession}
                        onClick={() => defaultSession && void onRunAction('send_control_message', { sessionId: defaultSession.sessionId, text: promptResult.prompt, dryRun: defaultSession.mode === 'dry-run' }, `已派发给 ${defaultSession.name}`)}
                      >
                        派发 Agent
                      </button>
                    </>
                  ) : null}
                </div>
                {promptResult ? (
                  <pre class="prompt-code-box" style={{ maxHeight: '240px' }} data-testid="wechat-prompt-preview">{promptResult.prompt}</pre>
                ) : null}
              </div>
            ) : null}
          </div>
        </aside>
      </div>

      <WechatPublishDrawer
        open={publishOpen}
        cs={cs}
        markdown={content}
        theme={theme}
        initialTitle={title}
        initialDigest={digest}
        initialCoverPath={attachedCover || undefined}
        editorialId={liveActiveEditorial?.id}
        busy={busy}
        onClose={() => setPublishOpen(false)}
        onRunAction={onRunAction}
      />

      <ConfirmDialog
        open={Boolean(confirmDeleteDraft)}
        title="删除本地草稿文件"
        message={`确认删除本地草稿「${confirmDeleteDraft?.name ?? ''}」？此操作不可撤销。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="desk-delete-draft-confirm"
        onCancel={() => setConfirmDeleteDraft(null)}
        onConfirm={() => { if (confirmDeleteDraft) void handleDeleteDraft(confirmDeleteDraft) }}
      />
    </div>
  )
}
