import { useMemo, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { ViewModeToggle } from '../components/ViewModeToggle'
import {
  EDITORIAL_PLATFORM_LABELS,
  EDITORIAL_STAGE_LABELS,
  EDITORIAL_STAGE_ORDER,
  type AppActionResponse,
  type EditorialItem,
  type EditorialPlatformId,
  type EditorialSnapshot,
  type EditorialStage,
} from '../types'
import { paginateItems, readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'

interface EditorialPipelineViewProps {
  editorial?: EditorialSnapshot
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onOpenInDesk: (item: EditorialItem) => void
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const VIEW_KEY = 'scale.view.editorial-pipeline'
const SIZE_KEY = 'scale.pageSize.editorial-pipeline'

function stageTone(stage: EditorialStage): string {
  if (stage === 'published') return 'ok'
  if (stage === 'publishing') return 'warn'
  if (stage === 'pushed') return 'accent'
  if (stage === 'ready') return 'ok'
  if (stage === 'review') return 'warn'
  return 'neutral'
}

function CadenceBarChart({ cadence }: { cadence: Array<{ day: string; count: number }> }) {
  const maxVal = Math.max(1, ...cadence.map(c => c.count))
  return (
    <div class="rhythm-bars" style={{ height: '54px', alignItems: 'flex-end', gap: '4px' }} aria-label="近 14 天发布节奏">
      {cadence.map(c => {
        const pct = Math.max(8, Math.round((c.count / maxVal) * 100))
        return (
          <div
            key={c.day}
            title={`${c.day}: ${c.count} 篇`}
            class={`rhythm-bar ${c.count > 0 ? 'short' : ''}`}
            style={{ height: `${c.count > 0 ? pct : 10}%`, opacity: c.count > 0 ? 1 : 0.25 }}
          />
        )
      })}
    </div>
  )
}

function emptyEditorial(): EditorialSnapshot {
  return {
    items: [],
    anchors: [],
    kpis: {
      total: 0,
      byStage: { idea: 0, drafting: 0, review: 0, ready: 0, pushed: 0, publishing: 0, published: 0 },
      totalViews: 0,
      totalLikes: 0,
      totalFollowersDelta: 0,
      cadence14d: [],
      metricSnapshots: [],
    },
  }
}

/** Unified Self-Media Editorial Pipeline (Kanban/Grid, List, Table + Pagination + Review Metrics). */
export function EditorialPipelineView({
  editorial,
  busy,
  onRunAction,
  onOpenInDesk,
  onToast,
}: EditorialPipelineViewProps) {
  const snap = editorial ?? emptyEditorial()
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref(VIEW_KEY, ['grid', 'list', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref(SIZE_KEY, 12))
  const [stageFilter, setStageFilter] = useState<'all' | EditorialStage>('all')
  const [platformFilter, setPlatformFilter] = useState<'all' | EditorialPlatformId>('all')
  const [search, setSearch] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newPlatform, setNewPlatform] = useState<EditorialPlatformId>('wechat')
  const [newTags, setNewTags] = useState('')
  const [newNotes, setNewNotes] = useState('')
  const [metricsTarget, setMetricsTarget] = useState<EditorialItem | null>(null)
  const [mViews, setMViews] = useState('0')
  const [mLikes, setMLikes] = useState('0')
  const [mComments, setMComments] = useState('0')
  const [mFollowers, setMFollowers] = useState('0')
  const [publishUrl, setPublishUrl] = useState('')
  const [anchorsOpen, setAnchorsOpen] = useState(false)
  const [ancName, setAncName] = useState('')
  const [ancRole, setAncRole] = useState<'character' | 'product' | 'style'>('character')
  const [ancImageRef, setAncImageRef] = useState('')
  const [ancNotes, setAncNotes] = useState('')
  const [confirmDelete, setConfirmDelete] = useState<{ kind: 'item' | 'anchor'; id: string; title: string } | null>(null)

  const handleSaveAnchor = async () => {
    if (!ancName.trim() || !ancImageRef.trim()) return
    const res = await onRunAction('anchor_save', {
      name: ancName.trim(),
      role: ancRole,
      imageRef: ancImageRef.trim(),
      notes: ancNotes.trim() || undefined,
      pinned: true,
    }, `已保存身份锚点「${ancName.trim()}」`)
    if (res.ok !== false) {
      setAncName('')
      setAncImageRef('')
      setAncNotes('')
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return snap.items.filter(item => {
      if (stageFilter !== 'all' && item.stage !== stageFilter) return false
      if (platformFilter !== 'all' && item.platform !== platformFilter) return false
      if (!q) return true
      return `${item.title} ${item.digest} ${item.tags.join(' ')} ${item.notes ?? ''}`.toLowerCase().includes(q)
    })
  }, [snap.items, stageFilter, platformFilter, search])

  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])

  const handleCreate = async () => {
    if (!newTitle.trim()) return
    const res = await onRunAction('editorial_create', {
      title: newTitle.trim(),
      platform: newPlatform,
      tags: newTags.split(/[,，]/).map(t => t.trim()).filter(Boolean),
      notes: newNotes.trim() || undefined,
    }, '已新增选题到流水线')
    if (res.ok !== false) {
      setCreateOpen(false)
      setNewTitle('')
      setNewTags('')
      setNewNotes('')
    }
  }

  const openMetricsDrawer = (item: EditorialItem) => {
    setMetricsTarget(item)
    setMViews(String(item.metrics?.views ?? 0))
    setMLikes(String(item.metrics?.likes ?? 0))
    setMComments(String(item.metrics?.comments ?? 0))
    setMFollowers(String(item.metrics?.followersDelta ?? 0))
    setPublishUrl(item.publishUrl ?? '')
  }

  const handleSaveMetrics = async () => {
    if (!metricsTarget) return
    const res = await onRunAction('editorial_update_metrics', {
      id: metricsTarget.id,
      metrics: {
        views: Number(mViews) || 0,
        likes: Number(mLikes) || 0,
        comments: Number(mComments) || 0,
        followersDelta: Number(mFollowers) || 0,
      },
    }, '数据复盘指标已保存')
    if (res.ok !== false) setMetricsTarget(null)
  }

  const handleMarkPublished = async (item: EditorialItem) => {
    if (!publishUrl.trim()) {
      onToast('请先填写线上发布链接，或明确区分「已入草稿箱」与「已发布」', 'error')
      return
    }
    const res = await onRunAction('editorial_transition', {
      id: item.id,
      stage: 'published',
      publishUrl: publishUrl.trim(),
    }, '已标记为正式发布')
    if (res.ok !== false) setMetricsTarget(null)
  }

  const advanceStage = (item: EditorialItem, next: EditorialStage) => {
    if (next === 'published' && !item.publishUrl) {
      openMetricsDrawer(item)
      onToast('正式发布前请填写线上链接回执', 'ok')
      return
    }
    void onRunAction('editorial_transition', { id: item.id, stage: next }, `已流转至「${EDITORIAL_STAGE_LABELS[next]}」`)
  }

  return (
    <div data-testid="editorial-pipeline-view" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="kpi-grid">
        <div class="kpi"><span class="kpi-label">选题池</span><span class="kpi-val">{String(snap.kpis.byStage.idea)}</span><span class="row-sub num">{`总内容 ${snap.kpis.total}`}</span></div>
        <div class="kpi"><span class="kpi-label">写作 / 质检中</span><span class="kpi-val">{String(snap.kpis.byStage.drafting + snap.kpis.byStage.review)}</span><span class="row-sub num">{`待发布 ${snap.kpis.byStage.ready}`}</span></div>
        <div class="kpi"><span class="kpi-label">已入草稿箱 / 审核中</span><span class="kpi-val">{String(snap.kpis.byStage.pushed + (snap.kpis.byStage.publishing ?? 0))}</span><span class="row-sub num">{`草稿箱 ${snap.kpis.byStage.pushed} · 审核中 ${snap.kpis.byStage.publishing ?? 0}`}</span></div>
        <div class="kpi"><span class="kpi-label">正式已发布</span><span class="kpi-val">{String(snap.kpis.byStage.published)}</span><span class="row-sub num">{`累计阅读 ${snap.kpis.totalViews.toLocaleString()} · 涨粉 ${snap.kpis.totalFollowersDelta >= 0 ? '+' : ''}${snap.kpis.totalFollowersDelta}`}</span></div>
      </div>

      <div class="content-split">
        {snap.kpis.cadence14d.length > 0 ? (
          <div class="card" style={{ padding: '12px 16px' }}>
            <div class="card-head" style={{ marginBottom: '6px' }}>
              <h3 class="card-title">近 14 天发布节奏</h3>
              <span class="row-sub num">{`点赞 ${snap.kpis.totalLikes.toLocaleString()}`}</span>
            </div>
            <CadenceBarChart cadence={snap.kpis.cadence14d} />
          </div>
        ) : null}
        <div class="card" style={{ padding: '12px 16px' }} data-testid="pipeline-metric-trend">
          <div class="card-head" style={{ marginBottom: '6px' }}>
            <h3 class="card-title">真实按日阅读快照趋势</h3>
            <span class="pill pill-neutral num">{`${(snap.kpis.metricSnapshots ?? []).length} 个快照点`}</span>
          </div>
          {(snap.kpis.metricSnapshots ?? []).length < 2 ? (
            <div class="row-sub" style={{ paddingTop: '6px' }}>
              按日真实快照从今天起累计，不足 2 天不做估算或伪造折线；每次填写复盘指标或确认发布会自动记录当日快照。
            </div>
          ) : (() => {
            const pts = snap.kpis.metricSnapshots!
            const maxV = Math.max(1, ...pts.map(p => p.totalViews))
            const poly = pts.map((p, idx) => {
              const x = Math.round((idx / Math.max(1, pts.length - 1)) * 280) + 10
              const y = 66 - Math.round((p.totalViews / maxV) * 54)
              return `${x},${y}`
            }).join(' ')
            return (
              <div class="metric-trend-wrap">
                <svg class="metric-trend-svg" viewBox="0 0 300 76" preserveAspectRatio="none" aria-label="按日阅读快照折线图">
                  <polyline fill="none" stroke="var(--brand)" strokeWidth="2.5" points={poly} />
                </svg>
                <div class="row-sub mono num">{`${pts[0]!.day} (${pts[0]!.totalViews}) → ${pts[pts.length - 1]!.day} (${pts[pts.length - 1]!.totalViews})`}</div>
              </div>
            )
          })()}
        </div>
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px', marginBottom: '10px', justifyContent: 'space-between' }}>
          <div class="row-actions" style={{ flex: '1 1 320px', flexWrap: 'wrap' }}>
            <input
              class="input"
              style={{ flex: '1 1 180px' }}
              placeholder="搜索选题、标签或备注…"
              value={search}
              onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }}
            />
            <select class="select" style={{ width: '128px' }} value={platformFilter} onChange={e => { setPlatformFilter((e.target as HTMLSelectElement).value as 'all' | EditorialPlatformId); setPage(1) }}>
              <option value="all">全部平台</option>
              {(Object.keys(EDITORIAL_PLATFORM_LABELS) as EditorialPlatformId[]).map(p => (
                <option key={p} value={p}>{EDITORIAL_PLATFORM_LABELS[p]}</option>
              ))}
            </select>
            <select class="select" style={{ width: '120px' }} value={stageFilter} onChange={e => { setStageFilter((e.target as HTMLSelectElement).value as 'all' | EditorialStage); setPage(1) }}>
              <option value="all">全部阶段</option>
              {EDITORIAL_STAGE_ORDER.map(st => (
                <option key={st} value={st}>{EDITORIAL_STAGE_LABELS[st]}</option>
              ))}
            </select>
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <ViewModeToggle
              value={viewMode}
              onChange={m => { setViewMode(m); saveViewPref(VIEW_KEY, m) }}
              labels={{ grid: '看板', list: '列表', table: '表格' }}
              testId="pipeline-view-toggle"
            />
            <button type="button" class="btn btn-soft btn-sm" data-testid="pipeline-anchors-btn" onClick={() => setAnchorsOpen(true)}>
              <Icon name="anchor" size={13} /><span>{`身份锚点 (${snap.anchors.length})`}</span>
            </button>
            <button type="button" class="btn btn-primary btn-sm" data-testid="pipeline-new-btn" disabled={busy} onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={13} /><span>记新选题</span>
            </button>
          </div>
        </div>

        {snap.items.length === 0 ? (
          <div class="state-notice" style={{ marginBottom: '10px' }}>
            <span class="state-notice-icon"><Icon name="kanban" size={16} /></span>
            <div class="state-notice-body">
              <strong>自媒体内容流水线为空</strong>
              <span class="row-sub">严格区分「已入草稿箱」与「正式已发布」。点击右上角「记新选题」开始从选题到复盘的完整闭环。</span>
            </div>
            <button type="button" class="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>创建第一个选题</button>
          </div>
        ) : viewMode === 'grid' ? (
          <div class="kanban-board" data-testid="pipeline-kanban-view">
            {EDITORIAL_STAGE_ORDER.map(st => {
              const colItems = filtered.filter(i => i.stage === st)
              return (
                <div key={st} class="kanban-col" data-testid={`kanban-col-${st}`}>
                  <div class="kanban-col-head">
                    <span>{EDITORIAL_STAGE_LABELS[st]}</span>
                    <span class={`pill pill-${stageTone(st)} num`}>{colItems.length}</span>
                  </div>
                  {colItems.length === 0 ? (
                    <div class="row-sub" style={{ fontSize: '11px', opacity: 0.7 }}>暂无稿件</div>
                  ) : colItems.map(item => (
                    <div key={item.id} class="kanban-card" data-testid={`editorial-card-${item.id}`} onClick={() => onOpenInDesk(item)}>
                      <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                        <span class="pill pill-accent">{EDITORIAL_PLATFORM_LABELS[item.platform]}</span>
                        {item.gateScore !== undefined ? (
                          <span class={`pill ${item.gatePass ? 'pill-ok' : 'pill-warn'} num`}>{`${item.gateScore}分`}</span>
                        ) : null}
                      </div>
                      <strong style={{ fontSize: '12.5px', lineHeight: 1.4 }}>{item.title}</strong>
                      {item.metrics ? (
                        <div class="row-sub mono num">{`阅读 ${item.metrics.views} · 赞 ${item.metrics.likes}`}</div>
                      ) : null}
                      <div class="row-actions" style={{ justifyContent: 'space-between' }} onClick={e => e.stopPropagation()}>
                        <button type="button" class="btn btn-ghost btn-sm" onClick={() => openMetricsDrawer(item)}>复盘</button>
                        {st !== 'published' ? (
                          <button
                            type="button"
                            class="btn btn-soft btn-sm"
                            onClick={() => advanceStage(item, EDITORIAL_STAGE_ORDER[EDITORIAL_STAGE_ORDER.indexOf(st) + 1]!)}
                          >
                            下一步
                          </button>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        ) : viewMode === 'table' ? (
          <div class="table-wrap" data-testid="pipeline-table-view">
            <table class="data-table">
              <thead>
                <tr>
                  <th>标题</th>
                  <th>平台</th>
                  <th>阶段</th>
                  <th>质检分</th>
                  <th>阅读 / 点赞</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {paged.items.map(item => (
                  <tr key={item.id} data-testid={`editorial-row-${item.id}`}>
                    <td style={{ fontWeight: 600 }}>{item.title}</td>
                    <td><span class="pill pill-accent">{EDITORIAL_PLATFORM_LABELS[item.platform]}</span></td>
                    <td><span class={`pill pill-${stageTone(item.stage)}`}>{EDITORIAL_STAGE_LABELS[item.stage]}</span></td>
                    <td class="mono num">{item.gateScore !== undefined ? `${item.gateScore} 分` : '—'}</td>
                    <td class="mono num">{item.metrics ? `${item.metrics.views} / ${item.metrics.likes}` : '—'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                        <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenInDesk(item)}>写稿</button>
                        <button type="button" class="btn btn-ghost btn-sm" onClick={() => openMetricsDrawer(item)}>复盘</button>
                        <button type="button" class="btn btn-danger btn-sm" data-testid={`editorial-delete-${item.id}`} onClick={() => setConfirmDelete({ kind: 'item', id: item.id, title: item.title })}>删</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="list" data-testid="pipeline-list-view">
            {paged.items.map(item => (
              <div key={item.id} class="row-card" data-testid={`editorial-row-${item.id}`}>
                <div class="row-main">
                  <div class="row-title">
                    <span class="pill pill-accent">{EDITORIAL_PLATFORM_LABELS[item.platform]}</span>
                    <span class={`pill pill-${stageTone(item.stage)}`}>{EDITORIAL_STAGE_LABELS[item.stage]}</span>
                    <span>{item.title}</span>
                    {item.gateScore !== undefined ? <span class={`pill ${item.gatePass ? 'pill-ok' : 'pill-warn'} num`}>{`${item.gateScore}分`}</span> : null}
                    {item.coverMissing ? <span class="pill pill-error">封面丢失</span> : null}
                  </div>
                  <div class="row-sub">{item.notes || item.digest || `更新于 ${item.updatedAt.slice(0, 16).replace('T', ' ')}`}</div>
                </div>
                <div class="row-actions">
                  <button type="button" class="btn btn-soft btn-sm" onClick={() => onOpenInDesk(item)}>进入稿件台</button>
                  <button type="button" class="btn btn-ghost btn-sm" onClick={() => openMetricsDrawer(item)}>数据复盘</button>
                  <button type="button" class="btn btn-danger btn-sm" data-testid={`editorial-delete-${item.id}`} onClick={() => setConfirmDelete({ kind: 'item', id: item.id, title: item.title })}>删除</button>
                </div>
              </div>
            ))}
          </div>
        )}

        {viewMode !== 'grid' ? (
          <PaginationBar
            page={paged.page}
            pageSize={paged.pageSize}
            total={paged.total}
            onPageChange={setPage}
            onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref(SIZE_KEY, String(n)) }}
            testId="pipeline-pagination"
            unitLabel="篇内容"
          />
        ) : null}
      </div>

      <Drawer
        open={createOpen}
        title="新增自媒体选题"
        onClose={() => setCreateOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setCreateOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" data-testid="pipeline-create-submit" disabled={busy || !newTitle.trim()} onClick={() => void handleCreate()}>加入选题池</button>
          </>
        )}
      >
        <div class="list" style={{ gap: '10px' }}>
          <div class="field-group">
            <label class="field-label">选题标题 *</label>
            <input class="input" data-testid="pipeline-new-title" placeholder="如：用多智能体搭一条自动化自媒体流水线" value={newTitle} onInput={e => setNewTitle((e.target as HTMLInputElement).value)} />
          </div>
          <div class="field-group">
            <label class="field-label">主发平台</label>
            <select class="select" value={newPlatform} onChange={e => setNewPlatform((e.target as HTMLSelectElement).value as EditorialPlatformId)}>
              {(Object.keys(EDITORIAL_PLATFORM_LABELS) as EditorialPlatformId[]).map(p => (
                <option key={p} value={p}>{EDITORIAL_PLATFORM_LABELS[p]}</option>
              ))}
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">标签（逗号分隔）</label>
            <input class="input" placeholder="AI工作流, 开源工具" value={newTags} onInput={e => setNewTags((e.target as HTMLInputElement).value)} />
          </div>
          <div class="field-group">
            <label class="field-label">角度与备忘</label>
            <textarea class="textarea" rows={3} placeholder="记录核心论点、一手数据或对标参考…" value={newNotes} onInput={e => setNewNotes((e.target as HTMLTextAreaElement).value)} />
          </div>
        </div>
      </Drawer>

      <Drawer
        open={Boolean(metricsTarget)}
        title={`数据复盘与发布确认 · ${metricsTarget?.title ?? ''}`}
        onClose={() => setMetricsTarget(null)}
        footer={metricsTarget ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setMetricsTarget(null)}>取消</button>
            {metricsTarget.stage !== 'published' ? (
              <button type="button" class="btn btn-soft" disabled={busy} onClick={() => void handleMarkPublished(metricsTarget)}>确认已发布</button>
            ) : null}
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void handleSaveMetrics()}>保存复盘指标</button>
          </>
        ) : undefined}
      >
        {metricsTarget ? (
          <div class="list" style={{ gap: '10px' }}>
            <div class="field-group">
              <label class="field-label">线上发布链接（仅填入真实链接后才标为「已发布」）</label>
              <input class="input mono" placeholder="https://mp.weixin.qq.com/s/..." value={publishUrl} onInput={e => setPublishUrl((e.target as HTMLInputElement).value)} />
            </div>
            <div class="settings-form-grid">
              <div class="field-group"><label class="field-label">阅读 / 播放</label><input class="input num" type="number" value={mViews} onInput={e => setMViews((e.target as HTMLInputElement).value)} /></div>
              <div class="field-group"><label class="field-label">点赞</label><input class="input num" type="number" value={mLikes} onInput={e => setMLikes((e.target as HTMLInputElement).value)} /></div>
              <div class="field-group"><label class="field-label">评论</label><input class="input num" type="number" value={mComments} onInput={e => setMComments((e.target as HTMLInputElement).value)} /></div>
              <div class="field-group"><label class="field-label">净涨粉</label><input class="input num" type="number" value={mFollowers} onInput={e => setMFollowers((e.target as HTMLInputElement).value)} /></div>
            </div>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={anchorsOpen}
        title={`角色 / 风格身份锚点库 (${snap.anchors.length})`}
        onClose={() => setAnchorsOpen(false)}
        footer={<button type="button" class="btn btn-ghost" onClick={() => setAnchorsOpen(false)}>关闭</button>}
      >
        <div class="list" style={{ gap: '10px' }} data-testid="pipeline-anchors-drawer">
          <div class="row-sub">已钉选（Pinned）的身份锚点会自动注入生图与视频首帧生成，确保系列图文/短片的角色与画风一致。</div>
          <div class="card" style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="settings-form-grid">
              <div class="field-group">
                <label class="field-label">锚点名称 *</label>
                <input class="input" data-testid="anchor-name-input" placeholder="如：主理人形象 / 极简杂志风" value={ancName} onInput={e => setAncName((e.target as HTMLInputElement).value)} />
              </div>
              <div class="field-group">
                <label class="field-label">类型</label>
                <select class="select" value={ancRole} onChange={e => setAncRole((e.target as HTMLSelectElement).value as 'character' | 'product' | 'style')}>
                  <option value="character">角色形象</option>
                  <option value="product">产品主体</option>
                  <option value="style">视觉画风</option>
                </select>
              </div>
            </div>
            <div class="field-group">
              <label class="field-label">参考图路径或 URL *</label>
              <input class="input mono" data-testid="anchor-ref-input" placeholder="如：assets/brand/mascot.png 或 https://..." value={ancImageRef} onInput={e => setAncImageRef((e.target as HTMLInputElement).value)} />
            </div>
            <div class="field-group">
              <label class="field-label">一致性提示备忘（可选）</label>
              <input class="input" placeholder="如：米白背景、青绿点缀、镜头平视" value={ancNotes} onInput={e => setAncNotes((e.target as HTMLInputElement).value)} />
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-testid="anchor-save-submit" disabled={busy || !ancName.trim() || !ancImageRef.trim()} onClick={() => void handleSaveAnchor()}>
              添加并钉选锚点
            </button>
          </div>
          {snap.anchors.length === 0 ? (
            <div class="row-sub">暂无身份锚点。</div>
          ) : snap.anchors.map(a => (
            <div key={a.id} class="row-card" data-testid={`anchor-item-${a.id}`}>
              <div class="row-main">
                <div class="row-title">
                  <span class={`pill ${a.pinned ? 'pill-ok' : 'pill-neutral'}`}>{a.pinned ? '已钉选' : '未启用'}</span>
                  <span class="pill pill-accent">{a.role}</span>
                  <strong>{a.name}</strong>
                </div>
                <div class="row-sub mono">{a.imageRef}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void onRunAction('anchor_toggle', { id: a.id, pinned: !a.pinned })}>
                  {a.pinned ? '取消钉选' : '钉选'}
                </button>
                <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => setConfirmDelete({ kind: 'anchor', id: a.id, title: a.name })}>删除</button>
              </div>
            </div>
          ))}
        </div>
      </Drawer>

      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title={confirmDelete?.kind === 'anchor' ? '删除身份锚点' : '删除内容选题'}
        message={confirmDelete?.kind === 'anchor'
          ? `确认删除身份锚点「${confirmDelete.title}」？删除后将不再注入后续生图与视频生成。`
          : `确认从流水线移除「${confirmDelete?.title ?? ''}」？（本地 .md 草稿文件仍保留在磁盘）`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="editorial-confirm-delete"
        onCancel={() => setConfirmDelete(null)}
        onConfirm={() => {
          if (!confirmDelete) return
          const target = confirmDelete
          setConfirmDelete(null)
          if (target.kind === 'anchor') {
            void onRunAction('anchor_delete', { id: target.id }, '已删除身份锚点')
          } else {
            void onRunAction('editorial_delete', { id: target.id }, '已从流水线移除选题')
          }
        }}
      />
    </div>
  )
}
