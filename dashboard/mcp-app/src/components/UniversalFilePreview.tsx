import { useEffect, useLayoutEffect, useMemo, useState } from 'preact/hooks'
import { DiffViewer } from './DiffViewer'
import { Icon } from './Icon'
import { highlightCodeLine, parseRichMarkdown, type TocHeading } from '../utils/markdownPreview'
import type { AssetDispatchTarget } from '../types'

export interface UniversalFilePreviewProps {
  path: string
  content: string
  kind?: string
  dataUri?: string
  inlineImages?: Record<string, string>
  projectDir?: string
  bytes?: number
  truncated?: boolean
  hasSession?: boolean
  testId?: string
  onQuoteEdit?: (instruction: string, dispatch: boolean) => void
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}

function inferKind(path: string, declared?: string): string {
  if (declared) return declared
  const ext = path.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'md' || ext === 'markdown') return 'markdown'
  if (ext === 'json') return 'json'
  if (ext === 'yaml' || ext === 'yml') return 'yaml'
  if (ext === 'csv' || ext === 'tsv') return 'csv'
  if (ext === 'html' || ext === 'htm') return 'html'
  if (ext === 'svg') return 'svg'
  if (ext === 'diff' || ext === 'patch') return 'diff'
  if (ext === 'pdf') return 'pdf'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico'].includes(ext)) return 'image'
  if (['mp4', 'webm'].includes(ext)) return 'video'
  if (['mp3', 'wav'].includes(ext)) return 'audio'
  if (['ts', 'tsx', 'js', 'mjs', 'css'].includes(ext)) return 'code'
  return 'text'
}

function parseCsvGrid(text: string): string[][] {
  const sep = text.includes('\t') && !text.includes(',') ? '\t' : ','
  return text
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0)
    .slice(0, 120)
    .map(row => row.split(sep).map(c => c.trim().replace(/^"|"$/g, '')))
}

function CsvTableView({ text }: { text: string }) {
  const rows = useMemo(() => parseCsvGrid(text), [text])
  if (rows.length === 0) return <div class="row-sub">空表格内容</div>
  const [head, ...body] = rows
  return (
    <div class="md-table-wrap">
      <table class="md-table">
        <thead><tr>{head.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>{body.map((r, ri) => <tr key={ri}>{head.map((_, ci) => <td key={ci}>{r[ci] ?? ''}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

function CodeLinesView({ text }: { text: string }) {
  const lines = useMemo(() => text.split(/\r?\n/).slice(0, 500), [text])
  return (
    <div class="md-code-wrap">
      <pre class="md-code-pre">
        <code>
          {lines.map((line, i) => (
            <div key={i} class="md-code-line">
              <span class="md-ln">{i + 1}</span>
              <span dangerouslySetInnerHTML={{ __html: highlightCodeLine(line) }} />
            </div>
          ))}
        </code>
      </pre>
    </div>
  )
}

function InteractiveImageStage({ src, alt, testId }: { src: string; alt: string; testId: string }) {
  const [zoom, setZoom] = useState(100)
  const [rotate, setRotate] = useState(0)
  const [checker, setChecker] = useState(true)
  return (
    <div class="preview-image-stage" data-testid={testId}>
      <div class="preview-image-controls">
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setZoom(z => Math.max(50, z - 25))}>-</button>
        <span class="mono" style={{ minWidth: '46px', textAlign: 'center' }}>{`${zoom}%`}</span>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setZoom(z => Math.min(300, z + 25))}>+</button>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setRotate(r => (r + 90) % 360)}>旋转 90°</button>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setChecker(c => !c)}>{checker ? '纯底' : '透明棋盘'}</button>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => { setZoom(100); setRotate(0) }}>重置</button>
      </div>
      <div class={`preview-media-box ${checker ? 'is-checker' : ''}`}>
        <img
          src={src}
          alt={alt}
          style={{ transform: `scale(${zoom / 100}) rotate(${rotate}deg)`, transformOrigin: 'center center', transition: 'transform 0.15s ease' }}
        />
      </div>
    </div>
  )
}

function SvgPreviewBox({ svg }: { svg: string }) {
  const [darkBg, setDarkBg] = useState(false)
  const blobUrl = useMemo(() => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), [svg])
  useEffect(() => () => URL.revokeObjectURL(blobUrl), [blobUrl])
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => setDarkBg(v => !v)}>
          {darkBg ? '浅色画布' : '深色画布'}
        </button>
      </div>
      <div class={`preview-svg-stage ${darkBg ? 'is-dark' : ''}`}>
        <img src={blobUrl} alt="SVG Preview" />
      </div>
    </div>
  )
}

function TocSidebar({ headings, onJump }: { headings: TocHeading[]; onJump: (id: string) => void }) {
  if (headings.length < 2) return null
  return (
    <aside class="preview-toc" data-testid="preview-toc">
      <div class="field-label" style={{ marginBottom: '6px' }}>文档大纲</div>
      {headings.map(h => (
        <button
          key={h.id}
          type="button"
          class="preview-toc-item"
          style={{ paddingLeft: `${(h.level - 1) * 10 + 6}px` }}
          onClick={() => onJump(h.id)}
        >
          {h.text}
        </button>
      ))}
    </aside>
  )
}

function buildQuoteInstruction(path: string, content: string, quote: string): string {
  const clean = quote.trim().slice(0, 360)
  const lines = content.split(/\r?\n/)
  const firstFrag = clean.split(/\r?\n/)[0]?.trim() ?? ''
  const idx = firstFrag ? lines.findIndex(l => l.includes(firstFrag.slice(0, 40))) : -1
  const lineHint = idx >= 0 ? `（约第 ${idx + 1} 行附近）` : ''
  return `请精准修改 \`${path}\`${lineHint}，保留其余内容不变：\n> ${clean.replace(/\n/g, '\n> ')}\n\n修改要求：`
}

/**
 * 统一多格式文件与产物预览组件（借鉴 dsh-imagegen-video 与 Claude Artifacts）：
 * 支持富 Markdown（表格/TOC/代码高亮/Mermaid）、JSON/YAML/CSV、沙箱 HTML、SVG、图片/音视频、Diff、全屏阅览与「划选批注」精准指令。
 */
export function UniversalFilePreview({
  path,
  content,
  kind: declaredKind,
  dataUri,
  inlineImages,
  projectDir,
  bytes,
  truncated,
  hasSession,
  testId = 'doc-preview-pane',
  onQuoteEdit,
  onDispatchAsset,
  onToast,
}: UniversalFilePreviewProps) {
  const kind = inferKind(path, declaredKind)
  const [sourceMode, setSourceMode] = useState(false)
  const [showToc, setShowToc] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [selectedQuote, setSelectedQuote] = useState('')

  const formattedText = useMemo(() => {
    if (kind !== 'json') return content
    try {
      return JSON.stringify(JSON.parse(content), null, 2)
    } catch {
      return content
    }
  }, [content, kind])

  const mdParsed = useMemo(
    () => (kind === 'markdown' ? parseRichMarkdown(content, { docPath: path, inlineImages, projectDir }) : { html: '', headings: [] }),
    [content, kind, path, inlineImages, projectDir],
  )

  // Register synchronously on DOM commit so Escape exits fullscreen immediately
  useLayoutEffect(() => {
    if (!fullscreen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setFullscreen(false) } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullscreen])

  const handleMouseUp = () => {
    const sel = window.getSelection()?.toString().trim() ?? ''
    setSelectedQuote(sel.length >= 2 ? sel : '')
  }

  const handleBodyClick = (e: MouseEvent) => {
    const target = (e.target as HTMLElement | null)?.closest('[data-copy-code]') as HTMLElement | null
    if (!target) return
    const raw = target.getAttribute('data-copy-code') ?? ''
    void navigator?.clipboard?.writeText(raw).then(() => {
      onToast?.('已复制代码块', 'ok')
    }).catch(() => {})
  }

  const handleCopyAll = () => {
    void navigator?.clipboard?.writeText(formattedText).then(() => {
      onToast?.(`已复制 ${path}`, 'ok')
    }).catch(() => {})
  }

  const triggerQuote = (dispatch: boolean) => {
    if (!selectedQuote) return
    const instruction = buildQuoteInstruction(path, content, selectedQuote)
    setSelectedQuote('')
    if (onQuoteEdit) {
      onQuoteEdit(instruction, dispatch)
      return
    }
    void navigator?.clipboard?.writeText(instruction).then(() => {
      onToast?.('已复制划选精准修改指令', 'ok')
    }).catch(() => {})
  }

  const bodyNode = (() => {
    if (sourceMode && kind !== 'image' && kind !== 'video' && kind !== 'audio') {
      return <CodeLinesView text={formattedText} />
    }
    if (kind === 'markdown') {
      return (
        <div class="preview-md-shell">
          <div
            class="doc-preview"
            data-testid={testId}
            onMouseUp={handleMouseUp}
            onClick={handleBodyClick}
            dangerouslySetInnerHTML={{ __html: mdParsed.html }}
          />
          {showToc ? (
            <TocSidebar
              headings={mdParsed.headings}
              onJump={id => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
            />
          ) : null}
        </div>
      )
    }
    if (kind === 'csv') return <div class="doc-preview" data-testid={testId}><CsvTableView text={content} /></div>
    if (kind === 'html') return <iframe class="preview-html-frame" sandbox="" srcDoc={content} title={path} referrerPolicy="no-referrer" />
    if (kind === 'svg') return <div class="doc-preview" data-testid={testId}><SvgPreviewBox svg={content} /></div>
    if (kind === 'diff') return <div class="doc-preview" data-testid={testId}><DiffViewer text={content} /></div>
    if (kind === 'pdf') {
      const pdfSrc = dataUri || `/api/studio/knowledge/document/raw?path=${encodeURIComponent(path)}${projectDir ? `&projectDir=${encodeURIComponent(projectDir)}` : ''}`
      return <iframe class="preview-pdf-frame" data-testid={testId} src={pdfSrc} title={path} />
    }
    if (kind === 'image') {
      const imgSrc = dataUri || `/api/studio/knowledge/document/raw?path=${encodeURIComponent(path)}${projectDir ? `&projectDir=${encodeURIComponent(projectDir)}` : ''}`
      return <InteractiveImageStage src={imgSrc} alt={path} testId={testId} />
    }
    if (kind === 'video' && dataUri) return <div class="preview-media-box" data-testid={testId}><video controls src={dataUri} /></div>
    if (kind === 'audio' && dataUri) return <div class="preview-media-box" data-testid={testId}><audio controls src={dataUri} /></div>
    return <div class="doc-preview" data-testid={testId} onMouseUp={handleMouseUp}><CodeLinesView text={formattedText} /></div>
  })()

  const canDispatchImage = (kind === 'image' || kind === 'svg') && Boolean(onDispatchAsset)
  const assetDataUri = dataUri || (kind === 'svg' && content ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}` : undefined)

  const shell = (
    <div class={`preview-shell ${fullscreen ? 'is-fullscreen' : ''}`}>
      <div class="preview-toolbar">
        <div class="row-actions">
          <span class="pill pill-accent">{kind.toUpperCase()}</span>
          {bytes ? <span class="mono">{`${Math.max(1, Math.round(bytes / 1024))} KB`}</span> : null}
          {truncated ? <span class="pill pill-warn">大文件已截断预览</span> : null}
        </div>
        <div class="row-actions">
          {canDispatchImage ? (
            <>
              <button type="button" class="btn btn-soft btn-sm" data-testid="asset-dispatch-canvas" onClick={() => onDispatchAsset!('canvas', { path, dataUri: assetDataUri, kind })}>
                送入画布
              </button>
              <button type="button" class="btn btn-soft btn-sm" data-testid="asset-dispatch-wechat" onClick={() => onDispatchAsset!('wechat-cover', { path, dataUri: assetDataUri, kind })}>
                设为公众号封面
              </button>
              <button type="button" class="btn btn-soft btn-sm" data-testid="asset-dispatch-video" onClick={() => onDispatchAsset!('video-first-frame', { path, dataUri: assetDataUri, kind })}>
                设为视频首帧
              </button>
            </>
          ) : null}
          {kind === 'markdown' && mdParsed.headings.length >= 2 ? (
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setShowToc(v => !v)}>
              {showToc ? '隐藏目录' : '大纲目录'}
            </button>
          ) : null}
          {!['image', 'video', 'audio', 'pdf'].includes(kind) ? (
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setSourceMode(v => !v)}>
              {sourceMode ? '渲染预览' : '源码'}
            </button>
          ) : null}
          {formattedText ? (
            <button type="button" class="btn btn-ghost btn-sm" onClick={handleCopyAll}>
              <Icon name="copy" size={12} /><span>复制</span>
            </button>
          ) : null}
          <button type="button" class="btn btn-ghost btn-sm" data-testid="preview-fullscreen-btn" onClick={() => setFullscreen(v => !v)}>
            <Icon name="externalLink" size={12} /><span>{fullscreen ? '退出全屏' : '全屏'}</span>
          </button>
        </div>
      </div>

      {selectedQuote ? (
        <div class="quote-edit-bar" data-testid="quote-edit-bar">
          <span class="row-sub">{`已选中 ${selectedQuote.length} 字：生成精准位置指令（省 Token）`}</span>
          <div class="row-actions">
            <button type="button" class="btn btn-primary btn-sm" data-testid="quote-copy-btn" onClick={() => triggerQuote(false)}>
              复制修改指令
            </button>
            {hasSession ? (
              <button type="button" class="btn btn-soft btn-sm" data-testid="quote-dispatch-btn" onClick={() => triggerQuote(true)}>
                派发 Agent 修改
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div class="preview-body-wrap">{bodyNode}</div>
    </div>
  )

  return shell
}
