import { useMemo, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { buildPartitionedDocTree } from '../utils/docTree'
import { renderMarkdownSafe } from '../utils/markdownPreview'
import type {
  AppActionResponse,
  DeliverySubTab,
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
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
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
        <span class="pill pill-neutral num">{grp.items.length}</span>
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
                <Icon name="file" size={13} />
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
          <span class="field-label">项目分区文档树</span>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="doc-create-btn" onClick={onStartNewDoc}>
            <Icon name="plus" size={13} />
            <span>新建</span>
          </button>
        </div>
        <input
          class="input"
          data-testid="doc-tree-filter"
          placeholder="筛选文档路径…"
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
  mode,
  busy,
  creating,
  newPath,
  onNewPathChange,
  onCancelCreate,
  onModeChange,
  onSave,
}: {
  activePath: string | null
  dirty: boolean
  mode: 'split' | 'edit' | 'preview'
  busy: boolean
  creating: boolean
  newPath: string
  onNewPathChange: (val: string) => void
  onCancelCreate: () => void
  onModeChange: (m: 'split' | 'edit' | 'preview') => void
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
            placeholder=".scale/content/note.md"
            value={newPath}
            onInput={e => onNewPathChange((e.target as HTMLInputElement).value)}
          />
        ) : (
          <span class="mono" style={{ color: 'var(--ink-1)', fontWeight: 600 }}>{activePath}</span>
        )}
        {dirty ? <span class="pill pill-warn">未保存</span> : null}
      </div>
      <div class="row-actions">
        <div class="seg">
          {([['split', '分栏'], ['edit', '编辑'], ['preview', '预览']] as const).map(([id, label]) => (
            <button key={id} type="button" class="seg-btn" data-active={mode === id ? 'true' : 'false'} onClick={() => onModeChange(id)}>
              {label}
            </button>
          ))}
        </div>
        {creating ? <button type="button" class="btn btn-ghost btn-sm" onClick={onCancelCreate}>取消</button> : null}
        <button type="button" class="btn btn-primary btn-sm" data-testid="doc-save-btn" disabled={busy || (creating && !newPath.trim())} onClick={onSave}>
          保存修改
        </button>
      </div>
    </div>
  )
}

function MarkdownSplitPane({
  activePath,
  content,
  savedContent,
  mode,
  busy,
  creating,
  newPath,
  onNewPathChange,
  onCancelCreate,
  onModeChange,
  onContentChange,
  onSave,
}: {
  activePath: string | null
  content: string
  savedContent: string
  mode: 'split' | 'edit' | 'preview'
  busy: boolean
  creating: boolean
  newPath: string
  onNewPathChange: (val: string) => void
  onCancelCreate: () => void
  onModeChange: (m: 'split' | 'edit' | 'preview') => void
  onContentChange: (val: string) => void
  onSave: () => void
}) {
  const renderedHtml = useMemo(() => renderMarkdownSafe(content), [content])

  if (!activePath && !creating) {
    return (
      <div class="doc-editor-pane" data-testid="doc-editor-empty">
        <div class="drawer-body" style={{ alignItems: 'center', justifyContent: 'center', color: 'var(--ink-3)' }}>
          <Icon name="file" size={24} />
          <span>从左侧分区文档树选择 Markdown 文档进行阅读或编辑</span>
        </div>
      </div>
    )
  }

  return (
    <div class="doc-editor-pane" data-testid="doc-editor-pane">
      <MarkdownPaneHeader
        activePath={activePath}
        dirty={content !== savedContent}
        mode={mode}
        busy={busy}
        creating={creating}
        newPath={newPath}
        onNewPathChange={onNewPathChange}
        onCancelCreate={onCancelCreate}
        onModeChange={onModeChange}
        onSave={onSave}
      />
      <div class={`doc-split-body ${mode === 'split' ? '' : 'single'}`}>
        {mode !== 'preview' ? (
          <textarea class="doc-textarea" data-testid="doc-editor-textarea" value={content} onInput={e => onContentChange((e.target as HTMLTextAreaElement).value)} />
        ) : null}
        {mode !== 'edit' ? (
          <div class="doc-preview" data-testid="doc-preview-pane" dangerouslySetInnerHTML={{ __html: renderedHtml }} />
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
  const [mode, setMode] = useState<'split' | 'edit' | 'preview'>('split')
  const [creating, setCreating] = useState(false)
  const [newPath, setNewPath] = useState('.scale/content/draft.md')

  const openDoc = async (doc: ProjectDocItem) => {
    setCreating(false)
    const res = await onRunAction('read_document', { docPath: doc.path })
    if (res.document?.content !== undefined) {
      setSelectedPath(res.document.path)
      setContent(res.document.content)
      setSavedContent(res.document.content)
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
  }

  return { selectedPath, content, savedContent, mode, creating, newPath, setMode, setContent, setCreating, setNewPath, openDoc, saveDoc, startNewDoc }
}

function ProjectDocTreeSubView({
  state,
  busy,
  onRunAction,
}: {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const [filter, setFilter] = useState('')
  const [collapsed, setCollapsed] = useState<Record<ProjectDocGroup, boolean>>({ root: false, docs: false, reports: false, content: false })
  const editor = useDocEditorController(onRunAction)
  const groups = useMemo(
    () => buildPartitionedDocTree(state.knowledge.documents, state.knowledge.docTree, filter),
    [state.knowledge.documents, state.knowledge.docTree, filter],
  )

  return (
    <div class="doc-tree-shell">
      <DocTreeSidebar
        groups={groups}
        filter={filter}
        selectedPath={editor.selectedPath}
        collapsedGroups={collapsed}
        onFilterChange={setFilter}
        onToggleGroup={g => setCollapsed(prev => ({ ...prev, [g]: !prev[g] }))}
        onSelectDoc={doc => void editor.openDoc(doc)}
        onStartNewDoc={editor.startNewDoc}
      />
      <MarkdownSplitPane
        activePath={editor.selectedPath}
        content={editor.content}
        savedContent={editor.savedContent}
        mode={editor.mode}
        busy={busy}
        creating={editor.creating}
        newPath={editor.newPath}
        onNewPathChange={editor.setNewPath}
        onCancelCreate={() => editor.setCreating(false)}
        onModeChange={editor.setMode}
        onContentChange={editor.setContent}
        onSave={() => void editor.saveDoc()}
      />
    </div>
  )
}

/** 研发交付领域视图：分区文档树编辑器、AgentOS 任务队列、Artifact 状态机、拓扑图与 Shield 流。 */
export function DeliveryView({
  state,
  subTab,
  busy,
  shieldFilter,
  onShieldFilterChange,
  onOpenShield,
  onRunAction,
}: DeliveryViewProps) {
  if (subTab === 'agentos') {
    return <AgentOsTasksSubView state={state} busy={busy} onOpenShield={onOpenShield} onRunAction={onRunAction} />
  }
  if (subTab === 'workflow') {
    return <ArtifactsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  if (subTab === 'topology') {
    return <TopologySubView state={state} />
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
  return <ProjectDocTreeSubView state={state} busy={busy} onRunAction={onRunAction} />
}
