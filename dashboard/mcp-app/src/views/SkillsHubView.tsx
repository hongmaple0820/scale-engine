import { useEffect, useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { SkillComposerPanel } from '../components/SkillComposerPanel'
import { SkillMarketPanel } from '../components/SkillMarketPanel'
import { Switch } from '../components/Switch'
import { ViewModeToggle } from '../components/ViewModeToggle'
import {
  paginateItems,
  readPageSizePref,
  readViewPref,
  saveViewPref,
  type ViewMode,
} from '../utils/pagination'
import type {
  AppActionResponse,
  SkillDedupeResult,
  SkillHubSummarySnapshot,
  SkillRootScope,
  SkillTrashItem,
  SkillUninstallPreviewResult,
  StudioAppState,
  UnifiedInstalledSkill,
  WorkspaceDomainId,
} from '../types'

interface SkillsHubViewProps {
  state: StudioAppState
  busy: boolean
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

type HubSection = 'installed' | 'market' | 'composer'
type SkillSortKey = 'name' | 'platform' | 'lines' | 'status'

const VIEW_PREF_KEY = 'scale.view.skills-installed'
const SIZE_PREF_KEY = 'scale.pageSize.skills-installed'

function sortSkills(items: UnifiedInstalledSkill[], sortBy: SkillSortKey): UnifiedInstalledSkill[] {
  const copy = [...items]
  if (sortBy === 'platform') return copy.sort((a, b) => a.platformLabel.localeCompare(b.platformLabel) || a.name.localeCompare(b.name))
  if (sortBy === 'lines') return copy.sort((a, b) => b.lineCount - a.lineCount || a.name.localeCompare(b.name))
  if (sortBy === 'status') return copy.sort((a, b) => Number(b.enabled) - Number(a.enabled) || Number(Boolean(b.conflict)) - Number(Boolean(a.conflict)) || a.name.localeCompare(b.name))
  return copy.sort((a, b) => a.name.localeCompare(b.name))
}

export function SkillsHubView({ state, busy, onNavigate, onRunAction, onToast }: SkillsHubViewProps) {
  const [section, setSection] = useState<HubSection>('installed')
  const [platformFilter, setPlatformFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled' | 'duplicate'>('all')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [sortBy, setSortBy] = useState<SkillSortKey>('name')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref(VIEW_PREF_KEY, ['grid', 'list', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref(SIZE_PREF_KEY, 24))
  const [remotePageData, setRemotePageData] = useState<{ items: UnifiedInstalledSkill[]; total: number; page: number; pageSize: number; totalPages: number } | null>(null)
  const [queryNonce, setQueryNonce] = useState(0)
  const [loadingPage, setLoadingPage] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [editingSkill, setEditingSkill] = useState<{ skill: UnifiedInstalledSkill; content: string; editable: boolean } | null>(null)
  const [syncTargetSkill, setSyncTargetSkill] = useState<UnifiedInstalledSkill | null>(null)
  const [syncPlatforms, setSyncPlatforms] = useState<string[]>([])
  const [syncOverwrite, setSyncOverwrite] = useState(false)
  const [uninstallPreview, setUninstallPreview] = useState<{ skill: UnifiedInstalledSkill; preview: SkillUninstallPreviewResult } | null>(null)
  const [uninstallPermanent, setUninstallPermanent] = useState(false)
  const [trashOpen, setTrashOpen] = useState(false)
  const [trashItems, setTrashItems] = useState<SkillTrashItem[]>([])
  const [trashTargetPlatform, setTrashTargetPlatform] = useState('universal')
  const [trashOverwrite, setTrashOverwrite] = useState(false)
  const [dedupeOpen, setDedupeOpen] = useState(false)
  const [dedupePreview, setDedupePreview] = useState<SkillDedupeResult | null>(null)
  const [dedupePriorityPreset, setDedupePriorityPreset] = useState<'project-first' | 'universal-first' | 'agent-first'>('project-first')
  const [dedupeKeepPlatform, setDedupeKeepPlatform] = useState('')

  useEffect(() => {
    const t = window.setTimeout(() => { setDebouncedSearch(search); setPage(1) }, 140)
    return () => window.clearTimeout(t)
  }, [search])

  const hub: SkillHubSummarySnapshot = state.skillHub ?? {
    generatedAt: '',
    totalSkills: 0,
    uniqueSlugs: 0,
    enabledCount: 0,
    disabledCount: 0,
    overloadedRootCount: 0,
    duplicateCount: 0,
    conflictCount: 0,
    roots: [],
    skills: [],
    duplicates: [],
    marketSources: [],
    outcomeTopSkills: [],
  }

  const activeRoots = useMemo(() => hub.roots.filter(r => r.exists), [hub.roots])
  const writableRoots = useMemo(() => hub.roots.filter(r => r.writable), [hub.roots])

  const useServerPaging = Boolean(hub.skillsTruncated)

  useEffect(() => {
    if (!useServerPaging || section !== 'installed') {
      setRemotePageData(null)
      return
    }
    let cancelled = false
    setLoadingPage(true)
    void onRunAction('skill_hub_query', {
      query: debouncedSearch.trim() || undefined,
      platformId: platformFilter,
      status: statusFilter,
      sortBy,
      page,
      pageSize,
    }).then(res => {
      if (cancelled) return
      if (res.skillHubQuery) setRemotePageData(res.skillHubQuery)
    }).finally(() => {
      if (!cancelled) setLoadingPage(false)
    })
    return () => { cancelled = true }
  }, [useServerPaging, section, debouncedSearch, platformFilter, statusFilter, sortBy, page, pageSize, hub.generatedAt, hub.totalSkills, queryNonce])

  const filteredSkills = useMemo(() => {
    if (useServerPaging) return []
    const q = debouncedSearch.trim().toLowerCase()
    const matched = hub.skills.filter(skill => {
      if (platformFilter !== 'all' && skill.platformId !== platformFilter) return false
      if (statusFilter === 'enabled' && !skill.enabled) return false
      if (statusFilter === 'disabled' && skill.enabled) return false
      if (statusFilter === 'duplicate' && !skill.duplicatePlatforms?.length) return false
      if (!q) return true
      return `${skill.slug} ${skill.name} ${skill.description} ${skill.tags.join(' ')} ${skill.platformLabel}`.toLowerCase().includes(q)
    })
    return sortSkills(matched, sortBy)
  }, [useServerPaging, hub.skills, platformFilter, statusFilter, debouncedSearch, sortBy])

  const localPaged = useMemo(() => paginateItems(filteredSkills, page, pageSize), [filteredSkills, page, pageSize])
  const paged = useServerPaging
    ? (remotePageData ?? {
        items: hub.skills.slice(0, pageSize),
        total: hub.totalSkills,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(hub.totalSkills / Math.max(1, pageSize))),
      })
    : localPaged

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id])
  }

  const toggleSelectPage = () => {
    const pageIds = paged.items.map(s => s.id)
    const allSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.includes(id))
    if (allSelected) {
      setSelectedIds(prev => prev.filter(id => !pageIds.includes(id)))
    } else {
      setSelectedIds(prev => Array.from(new Set([...prev, ...pageIds])))
    }
  }

  const handleBatchToggle = async (enabled: boolean) => {
    const pool = useServerPaging ? paged.items : hub.skills
    const targets = pool.filter(s => selectedIds.includes(s.id) && s.editable && s.enabled !== enabled)
    if (targets.length === 0) {
      onToast('所选技能中无需要变更的可编辑条目', 'ok')
      return
    }
    let done = 0
    for (const sk of targets) {
      const res = await onRunAction('skill_hub_toggle', { rootDir: sk.rootDir, slug: sk.slug, enabled })
      if (res.ok !== false) done += 1
    }
    setSelectedIds([])
    onToast(`已批量${enabled ? '启用' : '停用'} ${done}/${targets.length} 个技能`, done > 0 ? 'ok' : 'error')
  }

  const changeViewMode = (next: ViewMode) => {
    setViewMode(next)
    saveViewPref(VIEW_PREF_KEY, next)
  }

  const changePageSize = (nextSize: number) => {
    setPageSize(nextSize)
    setPage(1)
    saveViewPref(SIZE_PREF_KEY, String(nextSize))
  }

  const openEditor = async (skill: UnifiedInstalledSkill) => {
    const res = await onRunAction('skill_hub_read', { skillMdPath: skill.skillMdPath })
    if (res.skillDetail?.content !== undefined) {
      setEditingSkill({
        skill,
        content: res.skillDetail.content,
        editable: Boolean(res.skillDetail.skill?.editable ?? skill.editable),
      })
    }
  }

  const handleSaveEditor = async () => {
    if (!editingSkill) return
    const res = await onRunAction(
      'skill_hub_save',
      { skillMdPath: editingSkill.skill.skillMdPath, content: editingSkill.content },
      `已保存 ${editingSkill.skill.slug}/SKILL.md`,
    )
    if (res.ok) setEditingSkill(null)
  }

  const openSync = (skill: UnifiedInstalledSkill) => {
    setSyncTargetSkill(skill)
    setSyncOverwrite(false)
    setSyncPlatforms(writableRoots.filter(r => r.platformId !== skill.platformId).slice(0, 2).map(r => r.platformId))
  }

  const handleSync = async () => {
    if (!syncTargetSkill || syncPlatforms.length === 0) return
    const res = await onRunAction(
      'skill_hub_sync',
      {
        sourceSkillDir: syncTargetSkill.skillDir,
        slug: syncTargetSkill.slug,
        targetPlatformIds: syncPlatforms,
        overwrite: syncOverwrite,
      },
      `已完成 ${syncTargetSkill.slug} 跨平台同步`,
    )
    if (res.ok) setSyncTargetSkill(null)
  }

  const openUninstall = async (skill: UnifiedInstalledSkill) => {
    setUninstallPermanent(false)
    const res = await onRunAction('skill_hub_uninstall_preview', { rootDir: skill.rootDir, slug: skill.slug })
    if (res.uninstallPreview) {
      setUninstallPreview({ skill, preview: res.uninstallPreview })
    }
  }

  const confirmUninstall = async () => {
    if (!uninstallPreview) return
    const { skill } = uninstallPreview
    const res = await onRunAction(
      'skill_hub_uninstall_apply',
      { rootDir: skill.rootDir, slug: skill.slug, permanent: uninstallPermanent },
      uninstallPermanent ? `已永久删除 ${skill.slug}` : `已移入回收站 ${skill.slug}`,
    )
    if (res.ok) {
      setUninstallPreview(null)
      setRemotePageData(prev => prev ? { ...prev, items: prev.items.filter(s => s.id !== skill.id), total: Math.max(0, prev.total - 1) } : prev)
      setQueryNonce(n => n + 1)
    }
  }

  const scopePriorityForPreset = (preset: 'project-first' | 'universal-first' | 'agent-first'): SkillRootScope[] => {
    if (preset === 'universal-first') return ['universal', 'project', 'agent', 'plugin']
    if (preset === 'agent-first') return ['agent', 'universal', 'project', 'plugin']
    return ['project', 'universal', 'agent', 'plugin']
  }

  const openTrashDrawer = async () => {
    setTrashOpen(true)
    if (writableRoots.length > 0 && !writableRoots.some(r => r.platformId === trashTargetPlatform)) {
      setTrashTargetPlatform(writableRoots[0]!.platformId)
    }
    const res = await onRunAction('skill_hub_trash_list', {})
    if (res.trashItems) setTrashItems(res.trashItems)
  }

  const handleRestoreTrash = async (item: SkillTrashItem) => {
    const res = await onRunAction(
      'skill_hub_trash_restore',
      { trashName: item.trashName, targetPlatformId: trashTargetPlatform, overwrite: trashOverwrite },
      `已恢复 ${item.slug} 到 ${trashTargetPlatform}`,
    )
    if (res.trashItems) setTrashItems(res.trashItems)
    if (res.ok) setQueryNonce(n => n + 1)
  }

  const runDedupePreview = async (preset = dedupePriorityPreset, keepPlatform = dedupeKeepPlatform) => {
    const res = await onRunAction('skill_hub_dedupe_preview', {
      keepScopePriority: scopePriorityForPreset(preset),
      keepPlatform: keepPlatform || undefined,
    })
    if (res.dedupeResult) setDedupePreview(res.dedupeResult)
  }

  const openDedupeDrawer = async () => {
    setDedupeOpen(true)
    await runDedupePreview(dedupePriorityPreset, dedupeKeepPlatform)
  }

  const handleApplyDedupe = async () => {
    if (!dedupePreview || !dedupePreview.dryRun || dedupePreview.plannedRemovals === 0) return
    const res = await onRunAction(
      'skill_hub_dedupe_apply',
      { keepScopePriority: scopePriorityForPreset(dedupePriorityPreset), keepPlatform: dedupeKeepPlatform || undefined },
      '已完成冗余技能去重治理（已移入可恢复回收站）',
    )
    if (res.dedupeResult) {
      setDedupePreview(res.dedupeResult)
      setQueryNonce(n => n + 1)
    }
    // Re-preview remaining duplicates so already-trashed items never remain actionable
    await runDedupePreview(dedupePriorityPreset, dedupeKeepPlatform)
  }

  const toggleOneSkill = (skill: UnifiedInstalledSkill) => {
    void onRunAction(
      'skill_hub_toggle',
      { rootDir: skill.rootDir, slug: skill.slug, enabled: !skill.enabled },
      `${skill.slug} 已${skill.enabled ? '停用' : '启用'}`,
    )
  }

  const allPageSelected = paged.items.length > 0 && paged.items.every(s => selectedIds.includes(s.id))

  return (
    <div data-testid="skills-hub-view" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '10px', justifyContent: 'space-between' }}>
          <div class="seg">
            {([
              ['installed', `多平台已装技能 (${hub.totalSkills})`],
              ['market', '开放云市场'],
              ['composer', '动态工作流编排'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                class="seg-btn"
                data-testid={`skills-tab-${id}`}
                data-active={section === id ? 'true' : 'false'}
                onClick={() => setSection(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <span class="row-sub num">
              {`唯一 ${hub.uniqueSlugs} · 已启 ${hub.enabledCount}${hub.duplicateCount > 0 ? ` · 重复 ${hub.duplicateCount}` : ''}`}
            </span>
            {hub.conflictCount > 0 || hub.overloadedRootCount > 0 ? (
              <span class="pill pill-warn num">
                {hub.conflictCount > 0 ? `漂移 ${hub.conflictCount}` : `超载目录 ${hub.overloadedRootCount}`}
              </span>
            ) : null}
            <button
              type="button"
              class={`btn btn-sm ${hub.duplicateCount > 0 || hub.overloadedRootCount > 0 ? 'btn-soft' : 'btn-ghost'}`}
              data-testid="skills-dedupe-btn"
              disabled={busy}
              onClick={() => void openDedupeDrawer()}
            >
              {`去重${hub.duplicateCount > 0 ? ` (${hub.duplicateCount})` : ''}`}
            </button>
            {onNavigate ? (
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                data-testid="skills-open-learning-btn"
                onClick={() => onNavigate('settings', 'learning-skills')}
              >
                <Icon name="sparkles" size={12} /><span>沉淀</span>
              </button>
            ) : null}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              data-testid="skills-trash-btn"
              disabled={busy}
              onClick={() => void openTrashDrawer()}
            >
              {`回收站${hub.trashCount ? ` (${hub.trashCount})` : ''}`}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('skill_hub_refresh', {}, '已重新扫描全部平台技能目录')}>
              <Icon name="refresh" size={12} /><span>重扫</span>
            </button>
          </div>
        </div>
      </div>

      {section === 'installed' ? (
        <div class="card" style={{ paddingBottom: '6px' }}>
          <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
            <input
              class="input"
              data-testid="skills-search-input"
              style={{ flex: '1 1 200px' }}
              placeholder="搜索已装技能名称、描述、标签或宿主…"
              value={search}
              onInput={e => setSearch((e.target as HTMLInputElement).value)}
            />
            <select class="select" style={{ width: '175px' }} value={platformFilter} onChange={e => { setPlatformFilter((e.target as HTMLSelectElement).value); setPage(1) }}>
              <option value="all">{`全部平台 (${activeRoots.length} 个目录)`}</option>
              {activeRoots.map(r => (
                <option key={r.id} value={r.platformId}>{`${r.label} (${r.skillCount}${r.overloaded ? '!' : ''})`}</option>
              ))}
            </select>
            <select class="select" style={{ width: '125px' }} value={sortBy} onChange={e => setSortBy((e.target as HTMLSelectElement).value as SkillSortKey)}>
              <option value="name">按名称</option>
              <option value="platform">按平台</option>
              <option value="lines">按行数</option>
              <option value="status">按状态</option>
            </select>
            <div class="seg">
              {([
                ['all', '全部'],
                ['enabled', '已启用'],
                ['disabled', '已停用'],
                ['duplicate', '重复'],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" class="seg-btn" data-active={statusFilter === id ? 'true' : 'false'} onClick={() => { setStatusFilter(id); setPage(1) }}>
                  {label}
                </button>
              ))}
            </div>
            <ViewModeToggle value={viewMode} onChange={changeViewMode} testId="skills-view-toggle" />
          </div>

          {selectedIds.length > 0 ? (
            <div class="batch-bar" data-testid="skills-batch-bar">
              <div class="row-actions">
                <strong class="num">{`已选 ${selectedIds.length} 项`}</strong>
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => setSelectedIds([])}>取消选择</button>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void handleBatchToggle(true)}>批量启用</button>
                <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void handleBatchToggle(false)}>批量停用</button>
              </div>
            </div>
          ) : null}

          {loadingPage ? (
            <div class="skel-grid" data-testid="skills-page-skeleton" aria-busy="true" aria-label="正在加载技能分页" style={{ marginBottom: '12px' }}>
              {[0, 1, 2, 3, 4, 5].map(idx => (
                <div key={idx} class="skel-card">
                  <div class="skeleton" style={{ height: '16px', width: '62%' }} />
                  <div class="skeleton" style={{ height: '30px', width: '100%' }} />
                  <div class="skeleton" style={{ height: '20px', width: '44%' }} />
                </div>
              ))}
            </div>
          ) : paged.items.length === 0 ? (
            <div class="state-notice" style={{ marginBottom: '10px' }}>
              <span class="state-notice-icon"><Icon name="search" size={16} /></span>
              <div class="state-notice-body">
                <strong>未匹配到已安装技能</strong>
                <span class="row-sub">可调整筛选条件，或切换到「开放云市场」一键安装官方与生态技能。</span>
              </div>
              <button type="button" class="btn btn-primary btn-sm" onClick={() => setSection('market')}>浏览云市场</button>
            </div>
          ) : viewMode === 'grid' ? (
            <div class="item-grid" data-testid="skills-grid-view">
              {paged.items.map(skill => {
                const selected = selectedIds.includes(skill.id)
                return (
                  <div key={skill.id} class={`item-card ${selected ? 'selected' : ''}`} data-testid={`skill-row-${skill.slug}`}>
                    <div>
                      <div class="item-card-head">
                        <label style={{ display: 'inline-flex', alignItems: 'flex-start', gap: '7px', cursor: 'pointer', minWidth: 0 }}>
                          <input type="checkbox" checked={selected} onChange={() => toggleSelect(skill.id)} style={{ marginTop: '3px' }} />
                          <span class="item-card-title">{skill.name}</span>
                        </label>
                        {skill.editable ? (
                          <Switch checked={skill.enabled} label="" onChange={() => toggleOneSkill(skill)} />
                        ) : <span class="row-sub">只读</span>}
                      </div>
                      <div class="item-card-meta" style={{ marginTop: '5px' }}>
                        <span class="pill pill-accent">{skill.platformLabel}</span>
                        {skill.conflict ? (
                          <span class="pill pill-warn">内容漂移</span>
                        ) : !skill.enabled ? (
                          <span class="pill pill-neutral">已停用</span>
                        ) : null}
                        <span class="mono">{skill.slug}</span>
                      </div>
                      <div class="item-card-desc" style={{ marginTop: '6px' }}>{skill.description || '暂无描述'}</div>
                    </div>
                    <div class="item-card-foot">
                      <span class="row-sub mono num">{`${skill.lineCount} 行${skill.isSymlink ? ' · 软链' : ''}`}</span>
                      <div class="row-actions">
                        <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openEditor(skill)}>{skill.editable ? '编辑' : '查看'}</button>
                        <button type="button" class="btn btn-soft btn-sm" onClick={() => openSync(skill)}>同步</button>
                        {skill.editable ? (
                          <button type="button" class="btn btn-danger btn-sm" onClick={() => void openUninstall(skill)}>卸载</button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : viewMode === 'table' ? (
            <div class="table-wrap" data-testid="skills-table-view">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style={{ width: '34px' }}>
                      <input type="checkbox" checked={allPageSelected} aria-label="全选当前页" onChange={toggleSelectPage} />
                    </th>
                    <th>技能名称</th>
                    <th>Slug</th>
                    <th>宿主平台</th>
                    <th>状态</th>
                    <th>规模</th>
                    <th>说明</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map(skill => {
                    const selected = selectedIds.includes(skill.id)
                    return (
                      <tr key={skill.id} class={selected ? 'selected' : ''} data-testid={`skill-row-${skill.slug}`}>
                        <td><input type="checkbox" checked={selected} onChange={() => toggleSelect(skill.id)} /></td>
                        <td style={{ fontWeight: 600 }}>{skill.name}</td>
                        <td class="mono">{skill.slug}</td>
                        <td><span class="row-sub">{skill.platformLabel}</span></td>
                        <td>
                          {skill.editable ? (
                            <Switch checked={skill.enabled} label={skill.enabled ? '启' : '停'} onChange={() => toggleOneSkill(skill)} />
                          ) : <span class="row-sub">只读</span>}
                        </td>
                        <td class="mono num">{`${skill.lineCount} 行`}</td>
                        <td class="cell-desc" title={skill.description}>{skill.description || '—'}</td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                            <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openEditor(skill)}>{skill.editable ? '编辑' : '查看'}</button>
                            <button type="button" class="btn btn-soft btn-sm" onClick={() => openSync(skill)}>同步</button>
                            {skill.editable ? <button type="button" class="btn btn-danger btn-sm" onClick={() => void openUninstall(skill)}>卸载</button> : null}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list" data-testid="skills-list-view">
              {paged.items.map(skill => {
                const selected = selectedIds.includes(skill.id)
                return (
                  <div key={skill.id} class={`row-card ${selected ? 'selected' : ''}`} data-testid={`skill-row-${skill.slug}`}>
                    <div class="row-main">
                      <div class="row-title">
                        <input type="checkbox" checked={selected} onChange={() => toggleSelect(skill.id)} />
                        <span>{skill.name}</span>
                        <span class="pill pill-accent">{skill.platformLabel}</span>
                        {skill.conflict ? <span class="pill pill-warn">内容漂移</span> : !skill.enabled ? <span class="pill pill-neutral">已停用</span> : null}
                        <span class="mono">{skill.slug}</span>
                      </div>
                      <div class="row-sub">{skill.description || '暂无描述'}</div>
                      <div class="row-sub mono">{`${skill.lineCount} 行${skill.isSymlink ? ' · 软链' : ''}${skill.duplicatePlatforms?.length ? ` · 副本: ${skill.duplicatePlatforms.join(', ')}` : ''}`}</div>
                    </div>
                    <div class="row-actions">
                      {skill.editable ? (
                        <Switch checked={skill.enabled} label={skill.enabled ? '启' : '停'} onChange={() => toggleOneSkill(skill)} />
                      ) : null}
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openEditor(skill)}>{skill.editable ? '查看/编辑' : '查看'}</button>
                      <button type="button" class="btn btn-soft btn-sm" onClick={() => openSync(skill)}>同步</button>
                      {skill.editable ? <button type="button" class="btn btn-danger btn-sm" onClick={() => void openUninstall(skill)}>卸载</button> : null}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          <PaginationBar
            page={paged.page}
            pageSize={paged.pageSize}
            total={paged.total}
            onPageChange={setPage}
            onPageSizeChange={changePageSize}
            testId="skills-pagination"
            unitLabel="个技能"
          />
        </div>
      ) : null}

      {section === 'market' ? (
        <SkillMarketPanel
          sources={hub.marketSources}
          roots={hub.roots}
          updatePolicy={hub.updatePolicy}
          trackedSkillCount={hub.trackedSkillCount}
          busy={busy}
          onRunAction={onRunAction}
          onToast={onToast}
          onJumpToInstalled={() => setSection('installed')}
        />
      ) : null}

      {section === 'composer' ? (
        <SkillComposerPanel
          outcomeTopSkills={hub.outcomeTopSkills}
          busy={busy}
          onRunAction={onRunAction}
          onToast={onToast}
          onJumpToMarket={() => setSection('market')}
        />
      ) : null}

      <Drawer
        open={Boolean(editingSkill)}
        title={`SKILL.md · ${editingSkill?.skill.slug ?? ''}`}
        onClose={() => setEditingSkill(null)}
        footer={editingSkill ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingSkill(null)}>关闭</button>
            {editingSkill.editable ? <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void handleSaveEditor()}>保存修改</button> : null}
          </>
        ) : undefined}
      >
        {editingSkill ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="row-sub mono">{editingSkill.skill.skillMdPath}</div>
            <textarea
              class="textarea mono"
              style={{ minHeight: '360px' }}
              readOnly={!editingSkill.editable}
              value={editingSkill.content}
              onInput={e => setEditingSkill({ ...editingSkill, content: (e.target as HTMLTextAreaElement).value })}
            />
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={Boolean(syncTargetSkill)}
        title={`跨平台同步 · ${syncTargetSkill?.slug ?? ''}`}
        onClose={() => setSyncTargetSkill(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setSyncTargetSkill(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || syncPlatforms.length === 0} onClick={() => void handleSync()}>
              {`同步到 (${syncPlatforms.length}) 个平台`}
            </button>
          </>
        )}
      >
        {syncTargetSkill ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div class="row-sub mono">{`来源: ${syncTargetSkill.skillDir}`}</div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {writableRoots.filter(r => r.platformId !== syncTargetSkill.platformId).map(root => (
                <label key={root.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
                  <input
                    type="checkbox"
                    checked={syncPlatforms.includes(root.platformId)}
                    onChange={() => setSyncPlatforms(prev => prev.includes(root.platformId) ? prev.filter(x => x !== root.platformId) : [...prev, root.platformId])}
                  />
                  <span>{root.label}</span>
                </label>
              ))}
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={syncOverwrite} onChange={e => setSyncOverwrite((e.target as HTMLInputElement).checked)} />
              <span>覆盖目标平台已存在的同名技能</span>
            </label>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={Boolean(uninstallPreview)}
        title={`卸载预览 · ${uninstallPreview?.skill.slug ?? ''}`}
        onClose={() => setUninstallPreview(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setUninstallPreview(null)}>取消</button>
            <button type="button" class="btn btn-danger" disabled={busy} onClick={() => void confirmUninstall()}>
              {uninstallPermanent ? '永久删除' : '移入回收站'}
            </button>
          </>
        )}
      >
        {uninstallPreview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="row-sub mono">{`目录: ${uninstallPreview.preview.skillDir}`}</div>
            <div class="row-sub">{`包含文件数: ${uninstallPreview.preview.fileCount}`}</div>
            <div class="row-sub">{uninstallPreview.preview.preservedNotice}</div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={uninstallPermanent} onChange={e => setUninstallPermanent((e.target as HTMLInputElement).checked)} />
              <span>永久删除（跳过可恢复回收站）</span>
            </label>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={trashOpen}
        title={`技能回收站 (${trashItems.length})`}
        onClose={() => setTrashOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" disabled={busy} onClick={() => void openTrashDrawer()}>刷新回收站</button>
            <button type="button" class="btn btn-primary" onClick={() => setTrashOpen(false)}>完成</button>
          </>
        )}
      >
        <div data-testid="skills-trash-drawer" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div class="row-sub">卸载或去重移入 ~/.scale/skills-trash/ 的技能可随时恢复到任意可写平台目录。</div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <label class="field-label" style={{ margin: 0 }}>恢复目标平台</label>
            <select class="select" style={{ width: '220px' }} value={trashTargetPlatform} onChange={e => setTrashTargetPlatform((e.target as HTMLSelectElement).value)}>
              {writableRoots.map(r => <option key={r.id} value={r.platformId}>{r.label}</option>)}
            </select>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
              <input type="checkbox" checked={trashOverwrite} onChange={e => setTrashOverwrite((e.target as HTMLInputElement).checked)} />
              <span>允许覆盖同名目录</span>
            </label>
          </div>
          <div class="list">
            {trashItems.length === 0 ? <div class="row-sub">回收站为空，暂无可恢复技能。</div> : trashItems.map(item => (
              <div key={item.trashName} class="row-card" data-testid={`trash-row-${item.slug}`}>
                <div class="row-main">
                  <div class="row-title">
                    <span class="mono">{item.slug}</span>
                    <span class="pill pill-neutral num">{`${item.fileCount} 文件`}</span>
                    {!item.hasSkillMd ? <span class="pill pill-warn">无 SKILL.md</span> : null}
                  </div>
                  {item.description ? <div class="row-sub">{item.description}</div> : null}
                  <div class="row-sub mono">{`${item.removedAt.slice(0, 19).replace('T', ' ')}${item.sha256 ? ` · ${item.sha256.slice(0, 10)}…` : ''}`}</div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-primary btn-sm" disabled={busy || !trashTargetPlatform} onClick={() => void handleRestoreTrash(item)}>恢复</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </Drawer>

      <Drawer
        open={dedupeOpen}
        title="重复与超载治理预览"
        onClose={() => setDedupeOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setDedupeOpen(false)}>取消</button>
            <button
              type="button"
              class="btn btn-primary"
              data-testid="skills-dedupe-apply-btn"
              disabled={busy || !dedupePreview || !dedupePreview.dryRun || dedupePreview.plannedRemovals === 0}
              onClick={() => void handleApplyDedupe()}
            >
              {dedupePreview
                ? (dedupePreview.plannedRemovals === 0 ? '已无冗余可清理' : `移入回收站 (${dedupePreview.plannedRemovals})`)
                : '移入回收站'}
            </button>
          </>
        )}
      >
        <div data-testid="skills-dedupe-drawer" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div class="row-sub">安全将内容一致的冗余副本移入可恢复回收站，帮助控制单目录 ≤150 技能上限；内容漂移/冲突副本默认受保护跳过，除非显式指定保留平台。</div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              class="select"
              style={{ width: '220px' }}
              value={dedupePriorityPreset}
              onChange={e => {
                const next = (e.target as HTMLSelectElement).value as 'project-first' | 'universal-first' | 'agent-first'
                setDedupePriorityPreset(next)
                void runDedupePreview(next, dedupeKeepPlatform)
              }}
            >
              <option value="project-first">优先保留：项目 &gt; 通用 &gt; 宿主 &gt; 插件</option>
              <option value="universal-first">优先保留：通用 &gt; 项目 &gt; 宿主 &gt; 插件</option>
              <option value="agent-first">优先保留：宿主 &gt; 通用 &gt; 项目 &gt; 插件</option>
            </select>
            <select
              class="select"
              style={{ width: '210px' }}
              value={dedupeKeepPlatform}
              onChange={e => {
                const next = (e.target as HTMLSelectElement).value
                setDedupeKeepPlatform(next)
                void runDedupePreview(dedupePriorityPreset, next)
              }}
            >
              <option value="">自动策略（保护漂移冲突副本）</option>
              {activeRoots.map(r => <option key={r.id} value={r.platformId}>{`强制保留：${r.label}`}</option>)}
            </select>
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void runDedupePreview()}>刷新预览</button>
          </div>
          {dedupePreview ? (
            <>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <span class="pill pill-neutral num">{`重复组 ${dedupePreview.totalDuplicateGroups}`}</span>
                <span class={`pill pill-${dedupePreview.plannedRemovals > 0 ? 'accent' : 'neutral'} num`}>
                  {`${dedupePreview.dryRun ? '待清理' : '已清理'} ${dedupePreview.dryRun ? dedupePreview.plannedRemovals : dedupePreview.removedCount}`}
                </span>
                <span class={`pill pill-${dedupePreview.skippedConflictCount > 0 ? 'warn' : 'neutral'} num`}>{`冲突受保护 ${dedupePreview.skippedConflictCount}`}</span>
                <span class={`pill pill-${dedupePreview.overloadedRootsAfter < dedupePreview.overloadedRootsBefore ? 'ok' : 'neutral'} num`}>
                  {`超载目录 ${dedupePreview.overloadedRootsBefore} → ${dedupePreview.overloadedRootsAfter}`}
                </span>
              </div>
              <div class="list">
                {dedupePreview.actions.length === 0 ? <div class="row-sub">当前不存在可治理的重复技能副本。</div> : dedupePreview.actions.map(act => {
                  const tone = act.action === 'trash' ? 'accent' : act.action === 'skip-conflict' ? 'warn' : 'neutral'
                  const label = act.action === 'trash'
                    ? (dedupePreview.dryRun ? '将移入回收站' : '已移入回收站')
                    : act.action === 'skip-conflict' ? '冲突保护' : act.action === 'skip-symlink' ? 'Symlink 跳过' : '只读跳过'
                  return (
                    <div key={`${act.slug}:${act.removeSkillDir}`} class="row-card">
                      <div class="row-main">
                        <div class="row-title">
                          <span class="mono">{act.slug}</span>
                          <span class={`pill pill-${tone}`}>{label}</span>
                          <span class="row-sub">{`保留 ${act.keepPlatformLabel} · 处理 ${act.removePlatformLabel}`}</span>
                        </div>
                        <div class="row-sub">{act.reason}</div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          ) : <div class="row-sub">正在计算重复副本治理方案…</div>}
        </div>
      </Drawer>
    </div>
  )
}
