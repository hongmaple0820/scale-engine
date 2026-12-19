import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { EmptyState } from '../components/StateNotice'
import { UniversalFilePreview } from '../components/UniversalFilePreview'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { buildPartitionedDocTree } from '../utils/docTree'
import { paginateItems, readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AppActionResponse,
  AssetDispatchTarget,
  DeliverySubTab,
  PreviewDocumentKind,
  ProjectDocGroup,
  ProjectDocItem,
  ProjectDocTreeGroup,
  StudioAppState,
} from '../types'
import { ShieldSubView } from './CommandView'
import { AgentOsTasksSubView, ArtifactsSubView, TopologySubView } from './WorkView'

interface DeliveryViewProps {
  state: StudioAppState
  subTab: DeliverySubTab
  busy: boolean
  shieldFilter: string
  onShieldFilterChange: (next: string) => void
  onOpenShield: (query?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function resolveDocIcon(kind?: PreviewDocumentKind): 'image' | 'video' | 'music' | 'book' | 'file' {
  if (kind === 'image' || kind === 'svg') return 'image'
  if (kind === 'video') return 'video'
  if (kind === 'audio') return 'music'
  if (kind === 'markdown' || kind === 'pdf') return 'book'
  return 'file'
}

function DocTreeGroupSection({
  grp,
  isCollapsed,
  selectedPath,
  onToggle,
  onSelectDoc,
}: {
  grp: ProjectDocTreeGroup
  isCollapsed: boolean
  selectedPath: string | null
  onToggle: () => void
  onSelectDoc: (doc: ProjectDocItem) => void
}) {
  return (
    <div>
      <button
        type="button"
        class="doc-group-btn"
        data-testid={`doc-group-${grp.id}`}
        aria-expanded={!isCollapsed}
        onClick={onToggle}
      >
        <span class="doc-group-left">
          <Icon name={isCollapsed ? 'chevronRight' : 'chevronDown'} size={13} />
          <Icon name={isCollapsed ? 'folder' : 'folderOpen'} size={13} />
          <span>{grp.label}</span>
        </span>
        <span class="row-sub num">{grp.items.length}</span>
      </button>
      {!isCollapsed && grp.items.length > 0 ? (
        <div class="doc-tree-items">
          {grp.items.map(doc => (
            <button
              key={doc.path}
              type="button"
              class={`doc-node ${selectedPath === doc.path ? 'selected' : ''}`}
              data-testid="doc-tree-node"
              data-doc-path={doc.path}
              title={doc.path}
              onClick={() => onSelectDoc(doc)}
            >
              <span class="doc-node-name">
                <Icon name={resolveDocIcon(doc.kind)} size={13} />
                <span>{doc.name}</span>
              </span>
              <span class="mono">{formatBytes(doc.bytes)}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function DocTreeSidebar({
  groups,
  filter,
  selectedPath,
  collapsedGroups,
  onFilterChange,
  onToggleGroup,
  onSelectDoc,
  onStartNewDoc,
}: {
  groups: ProjectDocTreeGroup[]
  filter: string
  selectedPath: string | null
  collapsedGroups: Record<ProjectDocGroup, boolean>
  onFilterChange: (val: string) => void
  onToggleGroup: (group: ProjectDocGroup) => void
  onSelectDoc: (doc: ProjectDocItem) => void
  onStartNewDoc: () => void
}) {
  return (
    <aside class="doc-tree-sidebar" data-testid="partitioned-doc-tree">
      <div class="doc-tree-controls">
        <div class="row-actions" style={{ justifyContent: 'space-between' }}>
          <span class="field-label">项目资源治理 (AIDE)</span>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="doc-create-btn" onClick={onStartNewDoc}>
            <Icon name="plus" size={13} />
            <span>新建</span>
          </button>
        </div>
        <input
          class="input"
          data-testid="doc-tree-filter"
          placeholder="筛选代码、文档或媒体路径…"
          value={filter}
          onInput={e => onFilterChange((e.target as HTMLInputElement).value)}
        />
      </div>
      <div class="doc-tree-scroll">
        {groups.map(grp => (
          <DocTreeGroupSection
            key={grp.id}
            grp={grp}
            isCollapsed={Boolean(collapsedGroups[grp.id])}
            selectedPath={selectedPath}
            onToggle={() => onToggleGroup(grp.id)}
            onSelectDoc={onSelectDoc}
          />
        ))}
      </div>
    </aside>
  )
}

function MarkdownPaneHeader({
  activePath,
  dirty,
  editable,
  canCopy,
  mode,
  busy,
  creating,
  newPath,
  onNewPathChange,
  onCancelCreate,
  onModeChange,
  onCopyFull,
  onDownload,
  onSave,
}: {
  activePath: string | null
  dirty: boolean
  editable: boolean
  canCopy: boolean
  mode: 'split' | 'edit' | 'preview'
  busy: boolean
  creating: boolean
  newPath: string
  onNewPathChange: (val: string) => void
  onCancelCreate: () => void
  onModeChange: (m: 'split' | 'edit' | 'preview') => void
  onCopyFull: () => void
  onDownload: () => void
  onSave: () => void
}) {
  return (
    <div class="doc-editor-head">
      <div class="row-title" style={{ minWidth: 0, flex: 1 }}>
        <Icon name="edit" size={14} />
        {creating ? (
          <input
            class="input"
            style={{ maxWidth: '300px' }}
            data-testid="doc-new-path-input"
            placeholder="docs/note.md 或 src/helper.ts"
            value={newPath}
            onInput={e => onNewPathChange((e.target as HTMLInputElement).value)}
          />
        ) : (
          <span class="mono" style={{ color: 'var(--ink-1)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={activePath ?? ''}>{activePath}</span>
        )}
        {dirty ? <span class="pill pill-warn">未保存</span> : null}
        {!editable && !creating ? <span class="row-sub">只读</span> : null}
      </div>
      <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
        {editable || creating ? (
          <div class="seg">
            {([['split', '分栏'], ['edit', '编辑'], ['preview', '预览']] as const).map(([id, label]) => (
              <button key={id} type="button" class="seg-btn" data-active={mode === id ? 'true' : 'false'} onClick={() => onModeChange(id)}>
                {label}
              </button>
            ))}
          </div>
        ) : null}
        {canCopy ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid="doc-copy-btn" title="复制全文内容" onClick={onCopyFull}>
            <Icon name="copy" size={12} /><span>复制</span>
          </button>
        ) : null}
        {activePath || creating ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid="doc-download-btn" title="下载当前文件" onClick={onDownload}>
            <Icon name="download" size={12} /><span>下载</span>
          </button>
        ) : null}
        {creating ? <button type="button" class="btn btn-ghost btn-sm" onClick={onCancelCreate}>取消</button> : null}
        {editable || creating ? (
          <button type="button" class="btn btn-primary btn-sm" data-testid="doc-save-btn" disabled={busy || (creating && !newPath.trim())} onClick={onSave}>
            保存修改
          </button>
        ) : null}
      </div>
    </div>
  )
}

function MarkdownSplitPane({
  activePath,
  content,
  savedContent,
  docKind,
  docBytes,
  dataUri,
  inlineImages,
  projectDir,
  truncated,
  editable,
  hasSession,
  mode,
  busy,
  creating,
  newPath,
  onNewPathChange,
  onCancelCreate,
  onModeChange,
  onContentChange,
  onSave,
  onQuoteEdit,
  onDispatchAsset,
  onToast,
}: {
  activePath: string | null
  content: string
  savedContent: string
  docKind?: PreviewDocumentKind
  docBytes?: number
  dataUri?: string
  inlineImages?: Record<string, string>
  projectDir?: string
  truncated?: boolean
  editable: boolean
  hasSession: boolean
  mode: 'split' | 'edit' | 'preview'
  busy: boolean
  creating: boolean
  newPath: string
  onNewPathChange: (val: string) => void
  onCancelCreate: () => void
  onModeChange: (m: 'split' | 'edit' | 'preview') => void
  onContentChange: (val: string) => void
  onSave: () => void
  onQuoteEdit: (instruction: string, dispatch: boolean) => void
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}) {
  const splitWrapRef = useRef<HTMLDivElement | null>(null)
  const [splitPct, setSplitPct] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('scale.aide.splitPct'))
      return Number.isFinite(saved) && saved >= 25 && saved <= 75 ? saved : 50
    } catch { return 50 }
  })

  if (!activePath && !creating) {
    return (
      <div class="doc-editor-pane" data-testid="doc-editor-empty">
        <div class="drawer-body" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)', gap: '8px' }}>
          <Icon name="file" size={24} />
          <span>从左侧选择文档、代码、配置或媒体文件进行预览、编辑与下载</span>
        </div>
      </div>
    )
  }

  const effectiveMode = editable || creating ? mode : 'preview'
  const effectivePath = creating ? (newPath || 'draft.md') : (activePath ?? 'document')
  const isBinaryKind = docKind === 'image' || docKind === 'pdf' || docKind === 'video' || docKind === 'audio'

  const handleCopyFull = () => {
    const textToCopy = content || ''
    if (!textToCopy) return
    void navigator?.clipboard?.writeText(textToCopy).then(() => {
      onToast?.(`已复制「${effectivePath.split('/').pop()}」全文`, 'ok')
    }).catch(() => {
      onToast?.('复制失败，请检查浏览器剪贴板权限', 'error')
    })
  }

  const handleDownload = () => {
    const fileName = effectivePath.split('/').pop() || 'file.txt'
    if (activePath && !creating && typeof window !== 'undefined' && window.parent === window) {
      const url = `/api/studio/knowledge/document/raw?path=${encodeURIComponent(activePath)}${projectDir ? `&projectDir=${encodeURIComponent(projectDir)}` : ''}&download=1`
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      onToast?.(`已开始下载 ${fileName}`, 'ok')
      return
    }
    const href = dataUri || URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = href
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    if (!dataUri) window.setTimeout(() => URL.revokeObjectURL(href), 2000)
    onToast?.(`已导出下载 ${fileName}`, 'ok')
  }

  const startSplitDrag = (e: MouseEvent) => {
    e.preventDefault()
    const rect = splitWrapRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const onMove = (ev: MouseEvent) => {
      const pct = Math.max(25, Math.min(75, Math.round(((ev.clientX - rect.left) / rect.width) * 100)))
      setSplitPct(pct)
      try { window.localStorage.setItem('scale.aide.splitPct', String(pct)) } catch { /* ignore */ }
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return (
    <div class="doc-editor-pane" data-testid="doc-editor-pane">
      <MarkdownPaneHeader
        activePath={activePath}
        dirty={(editable || creating) && content !== savedContent}
        editable={editable}
        canCopy={!isBinaryKind && Boolean(content)}
        mode={effectiveMode}
        busy={busy}
        creating={creating}
        newPath={newPath}
        onNewPathChange={onNewPathChange}
        onCancelCreate={onCancelCreate}
        onModeChange={onModeChange}
        onCopyFull={handleCopyFull}
        onDownload={handleDownload}
        onSave={onSave}
      />
      <div
        ref={splitWrapRef}
        class={`doc-split-body ${effectiveMode === 'split' ? 'resizable' : 'single'}`}
        style={effectiveMode === 'split' ? { gridTemplateColumns: `minmax(0, ${splitPct}fr) 6px minmax(0, ${100 - splitPct}fr)` } : undefined}
      >
        {effectiveMode !== 'preview' ? (
          <textarea
            class="doc-textarea"
            data-testid="doc-editor-textarea"
            value={content}
            onInput={e => onContentChange((e.target as HTMLTextAreaElement).value)}
            onKeyDown={e => {
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                onSave()
              }
            }}
          />
        ) : null}
        {effectiveMode === 'split' ? (
          <div
            class="aide-resizer-v"
            role="separator"
            aria-orientation="vertical"
            title="左右拖拽调整编辑/预览比例（双击恢复 50/50）"
            data-testid="aide-split-resizer"
            onMouseDown={startSplitDrag}
            onDblClick={() => {
              setSplitPct(50)
              try { window.localStorage.setItem('scale.aide.splitPct', '50') } catch { /* ignore */ }
            }}
          />
        ) : null}
        {effectiveMode !== 'edit' ? (
          <UniversalFilePreview
            path={effectivePath}
            content={content}
            kind={creating ? 'markdown' : docKind}
            bytes={docBytes}
            dataUri={dataUri}
            inlineImages={inlineImages}
            projectDir={projectDir}
            truncated={truncated}
            hasSession={hasSession}
            testId="doc-preview-pane"
            onQuoteEdit={onQuoteEdit}
            onDispatchAsset={onDispatchAsset}
            onToast={onToast}
          />
        ) : null}
      </div>
    </div>
  )
}

function useDocEditorController(
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>,
) {
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [docKind, setDocKind] = useState<PreviewDocumentKind | undefined>(undefined)
  const [docBytes, setDocBytes] = useState<number | undefined>(undefined)
  const [dataUri, setDataUri] = useState<string | undefined>(undefined)
  const [inlineImages, setInlineImages] = useState<Record<string, string> | undefined>(undefined)
  const [truncated, setTruncated] = useState(false)
  const [editable, setEditable] = useState(true)
  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>('split')
  const [creating, setCreating] = useState(false)
  const [newPath, setNewPath] = useState('.scale/content/draft.md')

  const openDoc = async (doc: ProjectDocItem) => {
    setCreating(false)
    const res = await onRunAction('read_document', { docPath: doc.path })
    if (res.document) {
      const nextEditable = res.document.editable !== false
      setSelectedPath(res.document.path)
      setContent(res.document.content ?? '')
      setSavedContent(res.document.content ?? '')
      setDocKind(res.document.kind ?? doc.kind)
      setDocBytes(res.document.bytes)
      setDataUri(res.document.dataUri)
      setInlineImages(res.document.inlineImages)
      setTruncated(Boolean(res.document.truncated))
      setEditable(nextEditable)
      if (!nextEditable) setMode('preview')
      else if (mode === 'preview' && editable === false) setMode('split')
    }
  }

  const saveDoc = async () => {
    const targetPath = creating ? newPath.trim() : selectedPath
    if (!targetPath) return
    const res = await onRunAction('save_document', { docPath: targetPath, content }, `文档 ${targetPath} 已保存`)
    if (res.ok !== false) {
      setSelectedPath(targetPath)
      setSavedContent(content)
      setCreating(false)
    }
  }

  const startNewDoc = () => {
    setCreating(true)
    setSelectedPath(null)
    setNewPath('.scale/content/draft.md')
    setContent('# 新建文档\n\n')
    setSavedContent('')
    setDocKind('markdown')
    setDataUri(undefined)
    setInlineImages(undefined)
    setTruncated(false)
    setEditable(true)
    setMode('split')
  }

  return {
    selectedPath, content, savedContent, docKind, docBytes, dataUri, inlineImages, truncated, editable,
    mode, creating, newPath, setMode, setContent, setCreating, setNewPath, openDoc, saveDoc, startNewDoc,
  }
}

const embeddedThumbCache = new Map<string, string>()

function isEmbeddedMcpHost(): boolean {
  return typeof window !== 'undefined' && window.parent !== window
}

function GalleryThumbCard({
  doc,
  selected,
  projectDir,
  onRunAction,
  onSelectDoc,
  onDispatchAsset,
}: {
  doc: ProjectDocItem
  selected: boolean
  projectDir?: string
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onSelectDoc: (doc: ProjectDocItem) => void
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
}) {
  const isImg = doc.kind === 'image' || doc.kind === 'svg'
  const rawUrl = `/api/studio/knowledge/document/raw?path=${encodeURIComponent(doc.path)}${projectDir ? `&projectDir=${encodeURIComponent(projectDir)}` : ''}`
  const embedded = isEmbeddedMcpHost()
  const [dataSrc, setDataSrc] = useState<string | undefined>(() => (embedded ? embeddedThumbCache.get(doc.path) : undefined))

  useEffect(() => {
    if (!isImg || !embedded || dataSrc) return
    let active = true
    void onRunAction('read_document', { docPath: doc.path }).then(res => {
      const uri = res.document?.dataUri
      if (!uri) return
      embeddedThumbCache.set(doc.path, uri)
      if (active) setDataSrc(uri)
    })
    return () => { active = false }
  }, [doc.path, isImg, embedded])

  const imgSrc = embedded ? dataSrc : rawUrl
  return (
    <div class={`asset-gallery-card ${selected ? 'selected' : ''}`}>
      <button type="button" class="asset-gallery-thumb" onClick={() => onSelectDoc(doc)}>
        {isImg && imgSrc ? <img src={imgSrc} alt={doc.name} loading="lazy" /> : <Icon name={resolveDocIcon(doc.kind)} size={28} />}
      </button>
      <div class="asset-gallery-meta">
        <div class="mono" style={{ fontWeight: 600, fontSize: '11.5px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={doc.path}>{doc.name}</div>
        <div class="row-actions" style={{ justifyContent: 'space-between' }}>
          <span class="row-sub">{`${(doc.kind ?? 'file').toUpperCase()} · ${formatBytes(doc.bytes)}`}</span>
          {isImg && onDispatchAsset ? (
            <button type="button" class="btn btn-soft btn-sm" onClick={() => onDispatchAsset('canvas', { path: doc.path, dataUri: imgSrc ?? rawUrl, kind: doc.kind })}>
              入画布
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}

function AssetGalleryGrid({
  items,
  selectedPath,
  projectDir,
  onRunAction,
  onSelectDoc,
  onDispatchAsset,
}: {
  items: ProjectDocItem[]
  selectedPath: string | null
  projectDir?: string
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onSelectDoc: (doc: ProjectDocItem) => void
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
}) {
  const [galleryView, setGalleryView] = useState<ViewMode>(() => readViewPref('scale.view.asset-gallery', ['grid', 'list', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref('scale.pageSize.asset-gallery', 12))
  const mediaItems = useMemo(() => items.filter(d => ['image', 'svg', 'pdf', 'video', 'audio'].includes(d.kind ?? '')), [items])
  const paged = useMemo(() => paginateItems(mediaItems, page, pageSize), [mediaItems, page, pageSize])

  if (mediaItems.length === 0) {
    return (
      <div style={{ padding: '16px' }}>
        <EmptyState icon="image" title="暂无媒体与 PDF 资产" description="在工作区 docs/、assets/ 或 .scale/media/ 添加图片、SVG、PDF 或音视频后自动呈现。" />
      </div>
    )
  }
  return (
    <div class="card" style={{ paddingBottom: '6px' }}>
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <h3 class="card-title">{`媒体与 PDF 资产 (${mediaItems.length})`}</h3>
        <ViewModeToggle
          value={galleryView}
          onChange={m => { setGalleryView(m); saveViewPref('scale.view.asset-gallery', m) }}
          testId="asset-gallery-view-toggle"
        />
      </div>
      {galleryView === 'table' ? (
        <div class="table-wrap" data-testid="asset-gallery-table">
          <table class="data-table">
            <thead><tr><th>名称</th><th>类型</th><th>大小</th><th>路径</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
            <tbody>
              {paged.items.map(doc => (
                <tr key={doc.path} class={selectedPath === doc.path ? 'selected' : ''}>
                  <td style={{ fontWeight: 600 }}>{doc.name}</td>
                  <td class="mono">{(doc.kind ?? 'file').toUpperCase()}</td>
                  <td class="mono num">{formatBytes(doc.bytes)}</td>
                  <td class="cell-desc mono" title={doc.path}>{doc.path}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button type="button" class="btn btn-soft btn-sm" onClick={() => onSelectDoc(doc)}>预览</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : galleryView === 'list' ? (
        <div class="list" data-testid="asset-gallery-list">
          {paged.items.map(doc => (
            <div key={doc.path} class={`row-card ${selectedPath === doc.path ? 'selected' : ''}`}>
              <div class="row-main">
                <div class="row-title">
                  <Icon name={resolveDocIcon(doc.kind)} size={14} />
                  <span>{doc.name}</span>
                  <span class="row-sub mono">{`${(doc.kind ?? 'file').toUpperCase()} · ${formatBytes(doc.bytes)}`}</span>
                </div>
                <div class="row-sub mono">{doc.path}</div>
              </div>
              <button type="button" class="btn btn-soft btn-sm" onClick={() => onSelectDoc(doc)}>预览</button>
            </div>
          ))}
        </div>
      ) : (
        <div class="asset-gallery-grid" data-testid="asset-gallery-grid">
          {paged.items.map(doc => (
            <GalleryThumbCard
              key={doc.path}
              doc={doc}
              selected={selectedPath === doc.path}
              projectDir={projectDir}
              onRunAction={onRunAction}
              onSelectDoc={onSelectDoc}
              onDispatchAsset={onDispatchAsset}
            />
          ))}
        </div>
      )}
      <PaginationBar
        page={paged.page}
        pageSize={paged.pageSize}
        total={paged.total}
        onPageChange={setPage}
        onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref('scale.pageSize.asset-gallery', String(n)) }}
        pageSizeOptions={[12, 24, 48]}
        testId="asset-gallery-pagination"
        unitLabel="个资产"
      />
    </div>
  )
}

function ProjectDocTreeSubView({
  state,
  busy,
  onRunAction,
  onDispatchAsset,
  onToast,
}: {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onDispatchAsset?: (target: AssetDispatchTarget, payload: { path: string; dataUri?: string; kind?: string }) => void
  onToast?: (text: string, tone?: 'ok' | 'error') => void
}) {
  const [filter, setFilter] = useState('')
  const [viewMode, setViewMode] = useState<'tree' | 'table' | 'gallery'>('tree')
  const [tablePage, setTablePage] = useState(1)
  const [tablePageSize, setTablePageSize] = useState(() => readPageSizePref('scale.pageSize.docs-table', 24))
  const [collapsed, setCollapsed] = useState<Record<ProjectDocGroup, boolean>>({ root: false, docs: false, assets: false, reports: false, content: false })
  const [pendingNav, setPendingNav] = useState<{ kind: 'open'; doc: ProjectDocItem } | { kind: 'new' } | null>(null)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const n = Number(window.localStorage.getItem('scale.aide.sidebarWidth'))
      return Number.isFinite(n) && n >= 180 && n <= 520 ? n : 280
    } catch { return 280 }
  })
  const [workspaceHeight, setWorkspaceHeight] = useState<number | null>(() => {
    try {
      const n = Number(window.localStorage.getItem('scale.aide.height'))
      return Number.isFinite(n) && n >= 460 && n <= 1200 ? n : null
    } catch { return null }
  })
  const shellRef = useRef<HTMLDivElement | null>(null)
  const editor = useDocEditorController(onRunAction)

  const startSidebarResize = (e: MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startW = sidebarWidth
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(180, Math.min(520, Math.round(startW + (ev.clientX - startX))))
      setSidebarWidth(next)
      try { window.localStorage.setItem('scale.aide.sidebarWidth', String(next)) } catch { /* ignore */ }
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const startHeightResize = (e: MouseEvent) => {
    e.preventDefault()
    const startY = e.clientY
    const startH = shellRef.current?.getBoundingClientRect().height ?? 620
    const onMove = (ev: MouseEvent) => {
      const next = Math.max(460, Math.min(1200, Math.round(startH + (ev.clientY - startY))))
      setWorkspaceHeight(next)
      try { window.localStorage.setItem('scale.aide.height', String(next)) } catch { /* ignore */ }
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }
  const defaultSession = state.integrations.sessions[0]
  const groups = useMemo(
    () => buildPartitionedDocTree(state.knowledge.documents, state.knowledge.docTree, filter),
    [state.knowledge.documents, state.knowledge.docTree, filter],
  )
  const allItems = useMemo(() => groups.flatMap(g => g.items), [groups])
  const pagedTable = useMemo(() => paginateItems(allItems, tablePage, tablePageSize), [allItems, tablePage, tablePageSize])
  const isDirty = (editor.editable || editor.creating) && editor.content !== editor.savedContent

  const requestOpenDoc = (doc: ProjectDocItem) => {
    if (isDirty && doc.path !== editor.selectedPath) {
      setPendingNav({ kind: 'open', doc })
      return
    }
    void editor.openDoc(doc)
  }

  const requestStartNew = () => {
    if (isDirty) {
      setPendingNav({ kind: 'new' })
      return
    }
    editor.startNewDoc()
  }

  const handleQuoteEdit = (instruction: string, dispatch: boolean) => {
    if (dispatch && defaultSession) {
      void onRunAction(
        'send_control_message',
        { sessionId: defaultSession.sessionId, text: instruction, dryRun: defaultSession.mode === 'dry-run' },
        `已将修改指令派发给会话 ${defaultSession.name}`,
      )
      return
    }
    void navigator?.clipboard?.writeText(instruction).then(() => {
      onToast?.('已复制修改指令', 'ok')
    }).catch(() => {})
  }

  const renderSplitPane = () => (
    <MarkdownSplitPane
      activePath={editor.selectedPath}
      content={editor.content}
      savedContent={editor.savedContent}
      docKind={editor.docKind}
      docBytes={editor.docBytes}
      dataUri={editor.dataUri}
      inlineImages={editor.inlineImages}
      projectDir={state.workspace.activeDir ?? state.projectDir ?? undefined}
      truncated={editor.truncated}
      editable={editor.editable}
      hasSession={Boolean(defaultSession)}
      mode={editor.mode}
      busy={busy}
      creating={editor.creating}
      newPath={editor.newPath}
      onNewPathChange={editor.setNewPath}
      onCancelCreate={() => editor.setCreating(false)}
      onModeChange={editor.setMode}
      onContentChange={editor.setContent}
      onSave={() => void editor.saveDoc()}
      onQuoteEdit={handleQuoteEdit}
      onDispatchAsset={onDispatchAsset}
      onToast={onToast}
    />
  )

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', height: '100%' }}>
      <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
        <div class="seg" data-testid="explorer-view-toggle">
          <button type="button" class="seg-btn" data-active={viewMode === 'tree' ? 'true' : 'false'} onClick={() => setViewMode('tree')}>文件树与预览</button>
          <button type="button" class="seg-btn" data-testid="docs-view-table-btn" data-active={viewMode === 'table' ? 'true' : 'false'} onClick={() => setViewMode('table')}>文件表格</button>
          <button type="button" class="seg-btn" data-active={viewMode === 'gallery' ? 'true' : 'false'} onClick={() => setViewMode('gallery')}>媒体资产画廊</button>
        </div>
        <span class="row-sub num">{`共 ${allItems.length} 项文件`}</span>
      </div>
      {viewMode === 'gallery' ? (
        <div style={{ display: 'grid', gridTemplateColumns: editor.selectedPath ? 'minmax(0, 1fr) minmax(0, 1fr)' : '1fr', gap: '12px' }}>
          <AssetGalleryGrid
            items={allItems}
            selectedPath={editor.selectedPath}
            projectDir={state.workspace.activeDir ?? state.projectDir ?? undefined}
            onRunAction={onRunAction}
            onSelectDoc={requestOpenDoc}
            onDispatchAsset={onDispatchAsset}
          />
          {editor.selectedPath ? renderSplitPane() : null}
        </div>
      ) : viewMode === 'table' ? (
        <div style={{ display: 'grid', gridTemplateColumns: editor.selectedPath || editor.creating ? 'minmax(0, 1fr) minmax(0, 1fr)' : '1fr', gap: '12px' }}>
          <div class="card" style={{ paddingBottom: '6px' }} data-testid="docs-table-card">
            <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
              <input
                class="input"
                style={{ width: '240px' }}
                placeholder="筛选文件名或路径…"
                value={filter}
                onInput={e => { setFilter((e.target as HTMLInputElement).value); setTablePage(1) }}
              />
              <button type="button" class="btn btn-primary btn-sm" onClick={requestStartNew}>
                <Icon name="plus" size={13} /><span>新建文档</span>
              </button>
            </div>
            <div class="table-wrap" data-testid="docs-table-view">
              <table class="data-table">
                <thead><tr><th>文件名</th><th>分区</th><th>类型</th><th>大小</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
                <tbody>
                  {pagedTable.items.length === 0 ? (
                    <tr><td colSpan={5} class="row-sub">未找到匹配文件</td></tr>
                  ) : pagedTable.items.map(doc => (
                    <tr key={doc.path} class={editor.selectedPath === doc.path ? 'selected' : ''}>
                      <td style={{ fontWeight: 600 }} title={doc.path}>{doc.name}</td>
                      <td class="row-sub">{doc.group}</td>
                      <td class="mono">{(doc.kind ?? 'file').toUpperCase()}</td>
                      <td class="mono num">{formatBytes(doc.bytes)}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div class="row-actions" style={{ justifyContent: 'flex-end', gap: '4px' }}>
                          <button type="button" class="btn btn-soft btn-sm" onClick={() => requestOpenDoc(doc)}>打开</button>
                          <a
                            class="btn btn-ghost btn-sm"
                            href={`/api/studio/knowledge/document/raw?path=${encodeURIComponent(doc.path)}${state.workspace.activeDir ? `&projectDir=${encodeURIComponent(state.workspace.activeDir)}` : ''}&download=1`}
                            download={doc.name}
                          >
                            下载
                          </a>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <PaginationBar
              page={pagedTable.page}
              pageSize={pagedTable.pageSize}
              total={pagedTable.total}
              onPageChange={setTablePage}
              onPageSizeChange={n => { setTablePageSize(n); setTablePage(1); saveViewPref('scale.pageSize.docs-table', String(n)) }}
              testId="docs-table-pagination"
              unitLabel="个文件"
            />
          </div>
          {editor.selectedPath || editor.creating ? renderSplitPane() : null}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div
            ref={shellRef}
            class="doc-tree-shell aide-resizable-shell"
            style={{
              gridTemplateColumns: `${sidebarWidth}px 6px minmax(0, 1fr)`,
              ...(workspaceHeight ? { height: `${workspaceHeight}px`, minHeight: `${workspaceHeight}px` } : {}),
            }}
          >
            <DocTreeSidebar
              groups={groups}
              filter={filter}
              selectedPath={editor.selectedPath}
              collapsedGroups={collapsed}
              onFilterChange={setFilter}
              onToggleGroup={g => setCollapsed(prev => ({ ...prev, [g]: !prev[g] }))}
              onSelectDoc={requestOpenDoc}
              onStartNewDoc={requestStartNew}
            />
            <div
              class="aide-resizer-v"
              role="separator"
              aria-orientation="vertical"
              title="左右拖拽调整文件树宽度（双击恢复默认）"
              data-testid="aide-sidebar-resizer"
              onMouseDown={startSidebarResize}
              onDblClick={() => {
                setSidebarWidth(280)
                try { window.localStorage.setItem('scale.aide.sidebarWidth', '280') } catch { /* ignore */ }
              }}
            />
            {renderSplitPane()}
          </div>
          <div
            class="aide-resizer-h"
            role="separator"
            aria-orientation="horizontal"
            title="上下拖拽调整工作区高度（双击恢复自适应）"
            data-testid="aide-height-resizer"
            onMouseDown={startHeightResize}
            onDblClick={() => {
              setWorkspaceHeight(null)
              try { window.localStorage.removeItem('scale.aide.height') } catch { /* ignore */ }
            }}
          />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingNav)}
        title="放弃未保存的文档修改"
        message="当前文档尚有未保存的内容，切换后将丢失本次编辑。确认继续吗？"
        confirmLabel="放弃并切换"
        danger
        testId="doc-unsaved-confirm"
        onCancel={() => setPendingNav(null)}
        onConfirm={() => {
          const next = pendingNav
          setPendingNav(null)
          if (next?.kind === 'open') void editor.openDoc(next.doc)
          else if (next?.kind === 'new') editor.startNewDoc()
        }}
      />
    </div>
  )
}

/** 研发交付领域视图：分区文档树/资产画廊、AgentOS 任务队列、Artifact 状态机、拓扑图与 Shield 流。 */
export function DeliveryView({
  state,
  subTab,
  busy,
  shieldFilter,
  onShieldFilterChange,
  onOpenShield,
  onRunAction,
  onDispatchAsset,
  onToast,
}: DeliveryViewProps) {
  if (subTab === 'agentos') {
    return <AgentOsTasksSubView state={state} busy={busy} onOpenShield={onOpenShield} onRunAction={onRunAction} />
  }
  if (subTab === 'workflow') {
    return <ArtifactsSubView state={state} busy={busy} onRunAction={onRunAction} onToast={onToast} />
  }
  if (subTab === 'topology') {
    return <TopologySubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'shield') {
    return (
      <ShieldSubView
        state={state}
        busy={busy}
        shieldFilter={shieldFilter}
        onShieldFilterChange={onShieldFilterChange}
        onRunAction={onRunAction}
      />
    )
  }
  return <ProjectDocTreeSubView state={state} busy={busy} onRunAction={onRunAction} onDispatchAsset={onDispatchAsset} onToast={onToast} />
}
