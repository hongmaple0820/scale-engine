import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  paginateItems,
  readPageSizePref,
  readViewPref,
  saveViewPref,
  type ViewMode,
} from '../utils/pagination'
import { Drawer } from './Drawer'
import { Icon } from './Icon'
import { PaginationBar } from './PaginationBar'
import { ViewModeToggle } from './ViewModeToggle'
import type {
  AppActionResponse,
  SkillBatchUpdateResult,
  SkillInstallStage,
  SkillMarketInstallResult,
  SkillMarketItem,
  SkillMarketPreview,
  SkillMarketSearchResult,
  SkillMarketSourceEntry,
  SkillMarketSourceKind,
  SkillRootInventory,
  SkillUpdateCheckIntervalHours,
  SkillUpdateCheckResult,
  SkillUpdatePolicy,
} from '../types'

interface SkillMarketPanelProps {
  sources: SkillMarketSourceEntry[]
  roots: SkillRootInventory[]
  updatePolicy?: SkillUpdatePolicy
  trackedSkillCount?: number
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
  onJumpToInstalled?: () => void
}

const CATEGORIES = [
  ['all', '全部'],
  ['development', '研发'],
  ['design-ui', '前端设计'],
  ['devops', '发版运维'],
  ['debugging', '测试调试'],
  ['productivity', '编排协作'],
  ['content-creation', '内容创作'],
] as const

const MARKET_VIEW_KEY = 'scale.view.skills-market'
const MARKET_SIZE_KEY = 'scale.pageSize.skills-market'

type MarketSortKey = 'recommended' | 'state' | 'name'

interface LiveInstallState {
  phase: 'running' | 'done' | 'warning' | 'failed'
  label: string
  progressPct?: number
  stages?: SkillInstallStage[]
  result?: SkillMarketInstallResult
  startedAt: number
}

function defaultStagesForRunning(): SkillInstallStage[] {
  return [
    { id: 'fetch', label: '拉取与校验', status: 'running', durationMs: 0, detail: '正在校验来源…' },
    { id: 'audit', label: '安全审计', status: 'pending', durationMs: 0, detail: '等待静态扫描…' },
    { id: 'write', label: '写入平台', status: 'pending', durationMs: 0, detail: '待执行' },
    { id: 'ledger', label: '账本更新', status: 'pending', durationMs: 0, detail: '待执行' },
  ]
}

function sortMarketItems(items: SkillMarketItem[], sortBy: MarketSortKey): SkillMarketItem[] {
  if (sortBy === 'recommended') return items
  const copy = [...items]
  if (sortBy === 'name') {
    return copy.sort((a, b) => (a.titleZh || a.title).localeCompare(b.titleZh || b.title))
  }
  const order: Record<string, number> = { update: 0, conflict: 1, available: 2, installed: 3 }
  return copy.sort((a, b) => (order[a.installState ?? 'available'] ?? 2) - (order[b.installState ?? 'available'] ?? 2))
}

export function SkillMarketPanel({
  sources,
  roots,
  updatePolicy,
  trackedSkillCount = 0,
  busy,
  onRunAction,
  onToast,
  onJumpToInstalled,
}: SkillMarketPanelProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [sourceId, setSourceId] = useState('')
  const [offlineOnly, setOfflineOnly] = useState(false)
  const [sortBy, setSortBy] = useState<MarketSortKey>('recommended')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref(MARKET_VIEW_KEY, ['grid', 'list', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref(MARKET_SIZE_KEY, 12))
  const [searchResult, setSearchResult] = useState<SkillMarketSearchResult | null>(null)
  const [revalidating, setRevalidating] = useState(false)
  const [preview, setPreview] = useState<SkillMarketPreview | null>(null)
  const [installTargets, setInstallTargets] = useState<string[]>(['universal'])
  const [overwrite, setOverwrite] = useState(false)
  const [installingMap, setInstallingMap] = useState<Record<string, LiveInstallState>>({})
  const [lastReceipt, setLastReceipt] = useState<SkillMarketInstallResult | null>(null)
  const [installingInDrawer, setInstallingInDrawer] = useState(false)
  const [addSourceOpen, setAddSourceOpen] = useState(false)
  const [newKind, setNewKind] = useState<SkillMarketSourceKind>('github')
  const [newLabel, setNewLabel] = useState('')
  const [newLocation, setNewLocation] = useState('')
  const [policy, setPolicy] = useState<SkillUpdatePolicy>(updatePolicy ?? { autoCheck: true, checkIntervalHours: 24 })
  const [updateCheck, setUpdateCheck] = useState<SkillUpdateCheckResult | null>(null)
  const [batchResult, setBatchResult] = useState<SkillBatchUpdateResult | null>(null)
  const [forceOverwriteLocal, setForceOverwriteLocal] = useState(false)

  const offlineOnlyRef = useRef(offlineOnly)
  offlineOnlyRef.current = offlineOnly
  const requestSeqRef = useRef(0)
  const locallyInstalledSlugsRef = useRef<Set<string>>(new Set())

  const mergeLocalInstalled = (res: SkillMarketSearchResult): SkillMarketSearchResult => {
    if (locallyInstalledSlugsRef.current.size === 0) return res
    return {
      ...res,
      items: res.items.map(it =>
        locallyInstalledSlugsRef.current.has(it.slug)
          ? { ...it, installState: 'installed' }
          : it,
      ),
    }
  }

  useEffect(() => {
    if (updatePolicy) setPolicy(updatePolicy)
  }, [updatePolicy])

  useEffect(() => {
    let cancelled = false
    const seq = ++requestSeqRef.current
    const runInitialSwr = async () => {
      const cachedRes = await onRunAction('skill_market_search', { offlineOnly: true })
      if (cancelled || requestSeqRef.current !== seq) return
      if (cachedRes.marketSearch) setSearchResult(mergeLocalInstalled(cachedRes.marketSearch))
      if (offlineOnlyRef.current) return
      setRevalidating(true)
      try {
        const remoteRes = await onRunAction('skill_market_search', { offlineOnly: false, forceRefresh: false })
        if (!cancelled && requestSeqRef.current === seq && remoteRes.marketSearch) {
          setSearchResult(mergeLocalInstalled(remoteRes.marketSearch))
        }
      } finally {
        if (!cancelled && requestSeqRef.current === seq) setRevalidating(false)
      }
    }
    void runInitialSwr()
    // Hydrate recent install job receipts from backend so page reload never loses install status
    void onRunAction('skill_market_install_jobs', { limit: 12 }).then(jobRes => {
      if (cancelled || !Array.isArray(jobRes.installJobs)) return
      setInstallingMap(prev => {
        const next = { ...prev }
        for (const job of jobRes.installJobs!) {
          if (next[job.slug]) continue
          next[job.slug] = {
            phase: job.status === 'running' ? 'running' : job.status === 'succeeded' ? 'done' : job.status === 'warning' ? 'warning' : 'failed',
            label: job.summaryMessage,
            progressPct: job.progressPct ?? (job.status === 'running' ? 35 : 100),
            stages: job.stages,
            startedAt: Date.parse(job.startedAt) || Date.now(),
          }
        }
        return next
      })
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const writableRoots = roots.filter(r => r.writable)
  const sortedItems = useMemo(() => sortMarketItems(searchResult?.items ?? [], sortBy), [searchResult?.items, sortBy])
  const paged = useMemo(() => paginateItems(sortedItems, page, pageSize), [sortedItems, page, pageSize])

  const changeViewMode = (next: ViewMode) => {
    setViewMode(next)
    saveViewPref(MARKET_VIEW_KEY, next)
  }

  const changePageSize = (nextSize: number) => {
    setPageSize(nextSize)
    setPage(1)
    saveViewPref(MARKET_SIZE_KEY, String(nextSize))
  }

  const handleSearch = async (forceRefresh = false) => {
    const seq = ++requestSeqRef.current
    setRevalidating(false)
    setPage(1)
    const res = await onRunAction('skill_market_search', {
      query: query.trim() || undefined,
      category: category === 'all' ? undefined : category,
      sourceId: sourceId || undefined,
      offlineOnly,
      forceRefresh,
    })
    if (requestSeqRef.current === seq && res.marketSearch) setSearchResult(res.marketSearch)
  }

  const handleCheckUpdates = async () => {
    const res = await onRunAction('skill_market_check_updates', { offlineOnly, forceRefresh: !offlineOnly })
    if (res.updateCheck) {
      setUpdateCheck(res.updateCheck)
      setPolicy(res.updateCheck.policy)
      onToast(`检查完成：可更新 ${res.updateCheck.updateAvailableCount} · 本地修改 ${res.updateCheck.modifiedLocallyCount} · 最新 ${res.updateCheck.upToDateCount}`)
    }
  }

  const handleBatchUpdate = async (slugs?: string[]) => {
    const res = await onRunAction('skill_market_batch_update', {
      slugs,
      force: forceOverwriteLocal,
      offlineOnly,
      forceRefresh: !offlineOnly,
    })
    if (res.batchUpdate) {
      setBatchResult(res.batchUpdate)
      const tone = res.batchUpdate.blockedCount > 0 || res.batchUpdate.errorCount > 0 ? 'error' : 'ok'
      onToast(`批量更新完成：成功 ${res.batchUpdate.updatedCount} · 跳过 ${res.batchUpdate.skippedCount} · 阻断 ${res.batchUpdate.blockedCount}`, tone)
      const recheck = await onRunAction('skill_market_check_updates', { offlineOnly: true })
      if (recheck.updateCheck) setUpdateCheck(recheck.updateCheck)
    }
  }

  const handlePolicyChange = async (next: { autoCheck?: boolean; checkIntervalHours?: SkillUpdateCheckIntervalHours }) => {
    const merged: SkillUpdatePolicy = {
      ...policy,
      ...(typeof next.autoCheck === 'boolean' ? { autoCheck: next.autoCheck } : {}),
      ...(next.checkIntervalHours !== undefined ? { checkIntervalHours: next.checkIntervalHours } : {}),
    }
    setPolicy(merged)
    const res = await onRunAction(
      'skill_market_update_policy',
      { autoCheck: merged.autoCheck, checkIntervalHours: merged.checkIntervalHours },
      '已更新技能自动检查策略',
    )
    if (res.updatePolicy) setPolicy(res.updatePolicy)
  }

  const openPreview = async (item: SkillMarketItem) => {
    setLastReceipt(null)
    const res = await onRunAction('skill_market_preview', { item, offlineOnly })
    if (res.marketPreview) {
      setPreview(res.marketPreview)
      setOverwrite(res.marketPreview.installState === 'update' || res.marketPreview.installState === 'installed')
    }
  }

  const toggleTarget = (platformId: string) => {
    setInstallTargets(prev => (prev.includes(platformId) ? prev.filter(x => x !== platformId) : [...prev, platformId]))
  }

  const executeInstall = async (
    item: SkillMarketItem,
    targets: string[],
    allowOverwrite: boolean,
    fromDrawer: boolean,
  ) => {
    const slug = item.slug
    const startedAt = Date.now()
    if (fromDrawer) {
      setInstallingInDrawer(true)
      setLastReceipt(null)
    }
    setInstallingMap(prev => ({
      ...prev,
      [slug]: { phase: 'running', label: '正在拉取、审计并写入…', progressPct: 12, stages: defaultStagesForRunning(), startedAt },
    }))

    let settled = false
    let pollTimer: number | null = null
    const pollStages = async () => {
      if (settled) return
      try {
        const jr = await onRunAction('skill_market_install_jobs', { limit: 6 })
        if (settled) return
        const live = jr.installJobs?.find(j => j.slug === slug && j.status === 'running')
        if (live) {
          setInstallingMap(prev => {
            const cur = prev[slug]
            if (settled || (cur && cur.startedAt === startedAt && cur.phase !== 'running')) return prev
            return {
              ...prev,
              [slug]: {
                ...cur,
                phase: 'running',
                label: live.summaryMessage,
                progressPct: live.progressPct ?? 45,
                stages: live.stages.length > 0 ? live.stages : defaultStagesForRunning(),
                startedAt,
              },
            }
          })
        }
      } catch { /* ignore transient poll errors */ }
    }
    pollTimer = window.setInterval(() => { void pollStages() }, 400)

    let res: AppActionResponse
    try {
      res = await onRunAction('skill_market_install', {
        item,
        targetPlatformIds: targets,
        overwrite: allowOverwrite,
        offlineOnly,
      })
    } finally {
      settled = true
      if (pollTimer !== null) window.clearInterval(pollTimer)
    }
    const install = res.marketInstall as SkillMarketInstallResult | undefined

    if (fromDrawer) setInstallingInDrawer(false)

    if (install) {
      if (fromDrawer) setLastReceipt(install)
      const phase: LiveInstallState['phase'] = install.ok
        ? (install.skippedTargets.length > 0 ? 'warning' : 'done')
        : (install.blocked ? 'failed' : 'warning')
      const summary = install.summaryMessage || install.error || (install.ok ? `已安装 ${slug}` : `安装 ${slug} 未写入任何平台`)
      setInstallingMap(prev => ({
        ...prev,
        [slug]: { phase, label: summary, progressPct: 100, stages: install.stages, result: install, startedAt },
      }))
      onToast(summary, install.ok ? 'ok' : 'error')
      if (!fromDrawer && !install.ok) {
        await openPreview(item)
        setLastReceipt(install)
      }
      if (install.ok) {
        locallyInstalledSlugsRef.current.add(slug)
        // Immediately reflect installed state in-place so UI & overwrite button never lag behind remote search
        setSearchResult(prev => prev ? {
          ...prev,
          items: prev.items.map(it => it.slug === slug ? { ...it, installState: 'installed' } : it),
        } : prev)
      }
      return
    }

    const errMsg = res.error || `安装 ${slug} 失败，请检查网络或目录权限`
    setInstallingMap(prev => ({ ...prev, [slug]: { phase: 'failed', label: errMsg, startedAt } }))
    onToast(errMsg, 'error')
  }

  const handleAddSource = async () => {
    if (!newLabel.trim() || !newLocation.trim()) return
    const res = await onRunAction(
      'skill_market_source_add',
      { kind: newKind, label: newLabel.trim(), location: newLocation.trim() },
      '已添加自定义云市场源',
    )
    if (res.ok) {
      setAddSourceOpen(false)
      setNewLabel('')
      setNewLocation('')
    }
  }

  const stateMeta = (item: SkillMarketItem) => {
    const tone = item.installState === 'installed' ? 'ok' : item.installState === 'conflict' || item.installState === 'update' ? 'warn' : 'neutral'
    const label = item.installState === 'installed' ? '已安装' : item.installState === 'update' ? '可更新' : item.installState === 'conflict' ? '版本冲突' : '可安装'
    return { tone, label }
  }

  const renderInstallStatusStrip = (item: SkillMarketItem) => {
    const slug = item.slug
    const st = installingMap[slug]
    if (!st) return null
    const pct = Math.max(8, Math.min(100, st.progressPct ?? (st.phase === 'running' ? 35 : 100)))
    const canOverwriteRetry = st.phase === 'warning' && Boolean(st.result?.skippedTargets?.some(t => t.reason.includes('Already installed')))
    return (
      <div class="row-sub" data-testid={`install-status-${slug}`} style={{ marginTop: '6px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '11.5px', color: st.phase === 'done' ? 'var(--ok)' : st.phase === 'failed' ? 'var(--danger)' : st.phase === 'warning' ? 'var(--warn)' : 'var(--brand)' }}>
            <Icon name={st.phase === 'running' ? 'loader' : st.phase === 'done' ? 'checkCircle' : st.phase === 'failed' ? 'xCircle' : 'alert'} size={12} className={st.phase === 'running' ? 'spin' : undefined} />
            <span>{st.label}</span>
          </div>
          {canOverwriteRetry ? (
            <button
              type="button"
              class="btn btn-soft btn-sm"
              style={{ padding: '2px 7px', fontSize: '11px' }}
              onClick={() => void executeInstall(item, activeTargets, true, false)}
            >
              覆盖重试
            </button>
          ) : null}
        </div>
        {st.phase === 'running' ? (
          <div class="inline-progress-track">
            <div class="inline-progress-fill" style={{ width: `${pct}%` }} />
          </div>
        ) : null}
        {st.stages && st.stages.length > 0 ? (
          <div class="stage-pill-row">
            {st.stages.map(stage => (
              <span key={stage.id} class={`stage-mini st-${stage.status}`} title={stage.detail ?? stage.label}>
                {stage.label}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  const activeTargets = installTargets.length > 0 ? installTargets : [writableRoots[0]?.platformId ?? 'universal']

  return (
    <div data-testid="skill-market-panel" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">{`开放云市场源 (${sources.filter(s => s.enabled).length}/${sources.length} 已启用)`}</h3>
            <div class="row-sub">支持 Maple 官方精选、SCALE 内置仓库、skills.sh、GitHub 仓库、well-known 与自定义 JSON Registry</div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" onClick={() => setAddSourceOpen(true)}>添加市场源</button>
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {sources.map(src => (
            <div key={src.id} class={`filter-chip ${src.enabled ? 'active' : ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }}
                disabled={busy}
                onClick={() => void onRunAction('skill_market_source_toggle', { id: src.id, enabled: !src.enabled })}
              >
                {`${src.enabled ? '●' : '○'} ${src.label}`}
              </button>
              {!src.builtin ? (
                <button
                  type="button"
                  title="移除自定义源"
                  style={{ background: 'transparent', border: 0, color: 'inherit', cursor: 'pointer', padding: 0 }}
                  disabled={busy}
                  onClick={() => void onRunAction('skill_market_source_remove', { id: src.id }, '已移除自定义市场源')}
                >
                  ×
                </button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      <div class="card" data-testid="skill-market-updates-bar">
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '13px' }}>技能更新检查</strong>
            <span class="row-sub num">
              {`已追踪 ${updateCheck?.totalTracked ?? trackedSkillCount}${updateCheck ? ` · 最新 ${updateCheck.upToDateCount}` : ''}`}
            </span>
            {updateCheck && updateCheck.updateAvailableCount > 0 ? (
              <span class="pill pill-accent num">{`可更新 ${updateCheck.updateAvailableCount}`}</span>
            ) : null}
            {updateCheck && updateCheck.modifiedLocallyCount > 0 ? (
              <span class="pill pill-warn num">{`本地修改 ${updateCheck.modifiedLocallyCount}`}</span>
            ) : null}
            {policy.lastCheckedAt ? <span class="row-sub mono">{policy.lastCheckedAt.slice(0, 16).replace('T', ' ')}</span> : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
              <input type="checkbox" data-testid="market-autocheck-toggle" checked={policy.autoCheck} disabled={busy} onChange={e => void handlePolicyChange({ autoCheck: (e.target as HTMLInputElement).checked })} />
              <span>自动检查</span>
            </label>
            <select class="select" style={{ width: '96px' }} value={String(policy.checkIntervalHours)} disabled={busy} onChange={e => void handlePolicyChange({ checkIntervalHours: Number((e.target as HTMLSelectElement).value) as SkillUpdateCheckIntervalHours })}>
              <option value="6">每 6 小时</option>
              <option value="24">每 24 小时</option>
              <option value="168">每 7 天</option>
            </select>
            <button type="button" class="btn btn-soft btn-sm" data-testid="market-check-updates-btn" disabled={busy} onClick={() => void handleCheckUpdates()}>检查更新</button>
            <button
              type="button"
              class="btn btn-primary btn-sm"
              data-testid="market-batch-update-btn"
              disabled={busy || (updateCheck ? updateCheck.updateAvailableCount === 0 && (!forceOverwriteLocal || updateCheck.modifiedLocallyCount === 0) : trackedSkillCount === 0)}
              onClick={() => void handleBatchUpdate()}
            >
              {updateCheck ? `批量更新 (${updateCheck.updateAvailableCount})` : '批量更新'}
            </button>
          </div>
        </div>

        {updateCheck && updateCheck.items.length > 0 ? (
          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
            {updateCheck.modifiedLocallyCount > 0 ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                <input type="checkbox" checked={forceOverwriteLocal} onChange={e => setForceOverwriteLocal((e.target as HTMLInputElement).checked)} />
                <span>允许强制覆盖本地已修改技能 (force=true)；安全审计阻断项永不绕过</span>
              </label>
            ) : null}
            <div class="list">
              {updateCheck.items.map(entry => {
                const badgeClass = entry.status === 'up-to-date' ? 'pill-ok' : entry.status === 'update-available' ? 'pill-accent' : 'pill-warn'
                const badgeLabel = entry.status === 'up-to-date' ? '最新' : entry.status === 'update-available' ? '可更新' : '本地已改'
                return (
                  <div key={entry.slug} class="row-card" data-testid={`update-row-${entry.slug}`}>
                    <div class="row-main">
                      <div class="row-title">
                        <span class="mono">{entry.slug}</span>
                        <span class={`pill ${badgeClass}`}>{badgeLabel}</span>
                        <span class="pill pill-neutral">{entry.sourceId}</span>
                        {entry.installedVersion || entry.latestVersion ? <span class="row-sub mono">{`${entry.installedVersion ?? '?'} → ${entry.latestVersion ?? entry.installedVersion ?? '?'}`}</span> : null}
                      </div>
                      <div class="row-sub">{entry.reason}</div>
                    </div>
                    <div class="row-actions">
                      {entry.status === 'update-available' || (entry.status === 'modified-locally' && forceOverwriteLocal) ? (
                        <button type="button" class="btn btn-soft btn-sm" disabled={busy} onClick={() => void handleBatchUpdate([entry.slug])}>
                          {entry.status === 'modified-locally' ? '强制更新' : '更新'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : null}

        {batchResult && (batchResult.blockedCount > 0 || batchResult.errorCount > 0) ? (
          <div class="row-sub" style={{ color: 'var(--warn)', marginTop: '8px' }}>
            {batchResult.results.filter(r => r.status === 'blocked' || r.status === 'error').map(r => `[${r.slug}] ${r.status}: ${r.error ?? '已阻止'}`).join(' · ')}
          </div>
        ) : null}
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <input
            class="input"
            style={{ flex: '1 1 200px' }}
            placeholder="搜索技能（中英文关键词，如 release / 前端 / 幂等）…"
            value={query}
            onInput={e => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === 'Enter') void handleSearch(false) }}
          />
          <select class="select" style={{ width: '112px' }} value={category} onChange={e => setCategory((e.target as HTMLSelectElement).value)}>
            {CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <select class="select" style={{ width: '150px' }} value={sourceId} onChange={e => setSourceId((e.target as HTMLSelectElement).value)}>
            <option value="">全部启用源</option>
            {sources.filter(s => s.enabled).map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <select class="select" style={{ width: '108px' }} value={sortBy} onChange={e => setSortBy((e.target as HTMLSelectElement).value as MarketSortKey)}>
            <option value="recommended">推荐排序</option>
            <option value="state">按安装态</option>
            <option value="name">按名称</option>
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
            <input type="checkbox" checked={offlineOnly} onChange={e => setOfflineOnly((e.target as HTMLInputElement).checked)} />
            <span>仅离线</span>
          </label>
          <button type="button" class="btn btn-primary btn-sm" data-testid="market-search-btn" disabled={busy} onClick={() => void handleSearch(false)}>检索市场</button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void handleSearch(true)}>强刷</button>
          <ViewModeToggle value={viewMode} onChange={changeViewMode} testId="market-view-toggle" />
        </div>

        {revalidating ? (
          <div data-testid="market-swr-indicator" class="row-sub" style={{ marginTop: '8px', display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}>
            <Icon name="loader" size={12} className="spin" />
            <span>已从缓存秒开，正在静默刷新云端...</span>
          </div>
        ) : null}

        {searchResult?.errors.length ? (
          <div class="row-sub" style={{ color: 'var(--warn)', marginTop: '8px' }}>
            {searchResult.errors.map(e => `[${e.sourceId}] ${e.error}`).join(' · ')}
          </div>
        ) : null}

        <div style={{ marginTop: '10px' }}>
          {!searchResult ? (
            <div class="item-grid">
              {[1, 2, 3, 4].map(i => (
                <div key={i} class="item-card">
                  <div class="skeleton" style={{ height: '18px', width: '60%' }} />
                  <div class="skeleton" style={{ height: '32px', width: '100%' }} />
                  <div class="skeleton" style={{ height: '24px', width: '40%' }} />
                </div>
              ))}
            </div>
          ) : paged.items.length === 0 ? (
            <div class="row-sub" style={{ padding: '12px' }}>未找到匹配技能，可尝试清空关键词或勾选/取消「仅离线」。</div>
          ) : viewMode === 'grid' ? (
            <div class="item-grid" data-testid="market-grid-view">
              {paged.items.map(item => {
                const { tone, label } = stateMeta(item)
                const isRunning = installingMap[item.slug]?.phase === 'running'
                return (
                  <div key={`${item.sourceId}:${item.slug}`} class="item-card" data-testid={`market-item-${item.slug}`}>
                    <div>
                      <div class="item-card-head">
                        <div class="item-card-title">{item.titleZh || item.title}</div>
                        <span class={`pill pill-${tone}`}>{label}</span>
                      </div>
                      <div class="item-card-meta" style={{ marginTop: '5px' }}>
                        <span class="mono">{item.slug}</span>
                        {item.trust === 'official' ? <span class="pill pill-accent">官方</span> : <span class="row-sub">{item.trust}</span>}
                      </div>
                      <div class="item-card-desc" style={{ marginTop: '6px' }}>{item.descriptionZh || item.description}</div>
                      {renderInstallStatusStrip(item)}
                    </div>
                    <div class="item-card-foot">
                      <span class="row-sub mono">{item.sourceId}</span>
                      <div class="row-actions">
                        <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openPreview(item)}>审查</button>
                        <button
                          type="button"
                          class="btn btn-primary btn-sm"
                          data-testid={`market-quick-install-${item.slug}`}
                          disabled={isRunning}
                          onClick={() => void executeInstall(item, activeTargets, item.installState === 'update' || item.installState === 'installed' || item.installState === 'conflict' || installingMap[item.slug]?.phase === 'done', false)}
                        >
                          {isRunning ? <Icon name="loader" size={12} className="spin" /> : null}
                          <span>{isRunning ? '安装中' : item.installState === 'installed' ? '重装覆盖' : item.installState === 'update' ? '更新' : '安装'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : viewMode === 'table' ? (
            <div class="table-wrap" data-testid="market-table-view">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>技能名称</th>
                    <th>Slug</th>
                    <th>来源</th>
                    <th>信任度</th>
                    <th>状态</th>
                    <th>简介</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.items.map(item => {
                    const { tone, label } = stateMeta(item)
                    const isRunning = installingMap[item.slug]?.phase === 'running'
                    return (
                      <tr key={`${item.sourceId}:${item.slug}`} data-testid={`market-item-${item.slug}`}>
                        <td style={{ fontWeight: 600 }}>{item.titleZh || item.title}</td>
                        <td class="mono">{item.slug}</td>
                        <td class="mono">{item.sourceId}</td>
                        <td><span class={`pill pill-${item.trust === 'official' ? 'accent' : 'neutral'}`}>{item.trust}</span></td>
                        <td><span class={`pill pill-${tone}`}>{label}</span></td>
                        <td class="cell-desc" title={item.descriptionZh || item.description}>
                          <div>{item.descriptionZh || item.description}</div>
                          {renderInstallStatusStrip(item)}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                            <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openPreview(item)}>审查</button>
                            <button
                              type="button"
                              class="btn btn-primary btn-sm"
                              data-testid={`market-quick-install-${item.slug}`}
                              disabled={isRunning}
                              onClick={() => void executeInstall(item, activeTargets, item.installState === 'update' || item.installState === 'installed' || item.installState === 'conflict' || installingMap[item.slug]?.phase === 'done', false)}
                            >
                              {isRunning ? '安装中…' : item.installState === 'installed' ? '重装覆盖' : item.installState === 'update' ? '更新' : '安装'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list" data-testid="market-list-view">
              {paged.items.map(item => {
                const { tone, label } = stateMeta(item)
                const isRunning = installingMap[item.slug]?.phase === 'running'
                return (
                  <div key={`${item.sourceId}:${item.slug}`} class="row-card" data-testid={`market-item-${item.slug}`}>
                    <div class="row-main">
                      <div class="row-title">
                        <span>{item.titleZh || item.title}</span>
                        <span class={`pill pill-${tone}`}>{label}</span>
                        {item.trust === 'official' ? <span class="pill pill-accent">官方</span> : null}
                        <span class="mono">{item.slug}</span>
                      </div>
                      <div class="row-sub">{item.descriptionZh || item.description}</div>
                      <div class="row-sub mono">{`${item.sourceId} · ${item.tags.slice(0, 5).join(', ')}`}</div>
                      {renderInstallStatusStrip(item)}
                    </div>
                    <div class="row-actions">
                      <button type="button" class="btn btn-ghost btn-sm" onClick={() => void openPreview(item)}>审查</button>
                      <button
                        type="button"
                        class="btn btn-primary btn-sm"
                        data-testid={`market-quick-install-${item.slug}`}
                        disabled={isRunning}
                        onClick={() => void executeInstall(item, activeTargets, item.installState === 'update' || item.installState === 'installed' || item.installState === 'conflict' || installingMap[item.slug]?.phase === 'done', false)}
                      >
                        {isRunning ? '安装中…' : item.installState === 'installed' ? '重装覆盖' : item.installState === 'update' ? '更新' : '安装'}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <PaginationBar
          page={paged.page}
          pageSize={paged.pageSize}
          total={paged.total}
          onPageChange={setPage}
          onPageSizeChange={changePageSize}
          testId="market-pagination"
          unitLabel="个市场技能"
        />
      </div>

      <Drawer
        open={Boolean(preview)}
        title={`安全审查与安装 · ${preview?.item.slug ?? ''}`}
        onClose={() => setPreview(null)}
        footer={preview ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setPreview(null)}>
              {lastReceipt?.ok ? '完成关闭' : '取消'}
            </button>
            {lastReceipt?.ok && onJumpToInstalled ? (
              <button type="button" class="btn btn-soft" onClick={() => { setPreview(null); onJumpToInstalled() }}>
                去已装技能查看
              </button>
            ) : null}
            <button
              type="button"
              class="btn btn-primary"
              data-testid="market-drawer-install-btn"
              disabled={installingInDrawer || preview.blocked || installTargets.length === 0}
              onClick={() => void executeInstall(preview.item, installTargets, overwrite, true)}
            >
              {installingInDrawer ? '安装执行中…' : preview.blocked ? '已阻断安装' : `安全安装到 (${installTargets.length}) 个平台`}
            </button>
          </>
        ) : undefined}
      >
        {preview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {(installingInDrawer || lastReceipt) ? (
              <div class="card" style={{ padding: '12px' }} data-testid="market-install-receipt">
                <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '8px' }}>
                  <strong style={{ fontSize: '13px' }}>
                    {installingInDrawer ? '正在执行 4 阶段安全安装…' : lastReceipt?.summaryMessage || '安装执行回执'}
                  </strong>
                  {lastReceipt?.totalDurationMs !== undefined ? (
                    <span class="pill pill-neutral num">{`${lastReceipt.totalDurationMs}ms`}</span>
                  ) : null}
                </div>
                <div class="stepper">
                  {(lastReceipt?.stages ?? installingMap[preview.item.slug]?.stages ?? defaultStagesForRunning()).map(st => (
                    <div key={st.id} class={`step-item st-${st.status}`}>
                      <div class="step-head">
                        <span>{st.label}</span>
                        <span class="mono">{st.status === 'running' ? '…' : st.status === 'pending' ? '—' : `${st.durationMs}ms`}</span>
                      </div>
                      <span class="row-sub" style={{ fontSize: '11px' }}>{st.detail || st.status}</span>
                    </div>
                  ))}
                </div>
                {lastReceipt && (lastReceipt.installedTargets.length > 0 || lastReceipt.skippedTargets.length > 0) ? (
                  <div class="list" style={{ marginTop: '10px', gap: '6px' }}>
                    {lastReceipt.installedTargets.map(t => (
                      <div key={`ok-${t.platformId}`} class="row-card" style={{ padding: '7px 10px' }}>
                        <div class="row-main">
                          <div class="row-title"><span class="pill pill-ok">已安装</span><span class="mono">{t.platformId}</span></div>
                          <div class="row-sub mono">{t.skillMdPath}</div>
                        </div>
                      </div>
                    ))}
                    {lastReceipt.skippedTargets.map(s => (
                      <div key={`sk-${s.platformId}`} class="row-card" style={{ padding: '7px 10px' }}>
                        <div class="row-main">
                          <div class="row-title"><span class="pill pill-warn">已跳过</span><span class="mono">{s.platformId}</span></div>
                          <div class="row-sub">{s.reason.includes('Already installed') ? '目标平台已存在同名技能，勾选下方覆盖选项后可更新。' : s.reason}</div>
                        </div>
                        {s.reason.includes('Already installed') ? (
                          <button
                            type="button"
                            class="btn btn-soft btn-sm"
                            onClick={() => { setOverwrite(true); void executeInstall(preview.item, [s.platformId], true, true) }}
                          >
                            覆盖重试
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            <div class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`pill pill-${preview.blocked ? 'error' : preview.risk === 'low' ? 'ok' : 'warn'}`}>{`风险: ${preview.risk}`}</span>
                  <span class="mono">{`SHA-256: ${preview.verifiedSha256.slice(0, 16)}…`}</span>
                  <span class="pill pill-neutral num">{`${preview.lineCount} 行`}</span>
                </div>
                {preview.findings.length > 0 ? (
                  <div class="row-sub">{preview.findings.map(f => `[${f.severity.toUpperCase()}] ${f.rule}: ${f.message}`).join(' · ')}</div>
                ) : <div class="row-sub">通过全部供应链静态安全检查。</div>}
              </div>
            </div>

            <div class="field-group">
              <label class="field-label">安装目标平台（可多选）</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {writableRoots.map(root => (
                  <label key={root.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
                    <input type="checkbox" checked={installTargets.includes(root.platformId)} onChange={() => toggleTarget(root.platformId)} />
                    <span>{root.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={overwrite} onChange={e => setOverwrite((e.target as HTMLInputElement).checked)} />
              <span>允许覆盖已有同名 SKILL.md</span>
            </label>

            <pre class="code-box mono" style={{ maxHeight: '260px', overflow: 'auto', whiteSpace: 'pre-wrap' }}>
              {preview.skillMarkdown}
            </pre>
          </div>
        ) : null}
      </Drawer>

      <Drawer
        open={addSourceOpen}
        title="添加自定义云市场源"
        onClose={() => setAddSourceOpen(false)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setAddSourceOpen(false)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy || !newLabel.trim() || !newLocation.trim()} onClick={() => void handleAddSource()}>保存市场源</button>
          </>
        )}
      >
        <div class="list" style={{ gap: '10px' }}>
          <div class="field-group">
            <label class="field-label">源类型</label>
            <select class="select" value={newKind} onChange={e => setNewKind((e.target as HTMLSelectElement).value as SkillMarketSourceKind)}>
              <option value="github">GitHub 仓库 (owner/repo)</option>
              <option value="well-known">Well-Known Agent Skills Index (HTTPS)</option>
              <option value="registry-json">JSON Registry (HTTPS)</option>
            </select>
          </div>
          <div class="field-group">
            <label class="field-label">显示名称</label>
            <input class="input" placeholder="如：团队内部技能源" value={newLabel} onInput={e => setNewLabel((e.target as HTMLInputElement).value)} />
          </div>
          <div class="field-group">
            <label class="field-label">仓库或 HTTPS 地址</label>
            <input class="input mono" placeholder={newKind === 'github' ? 'owner/repo' : 'https://example.com/.well-known/agent-skills/index.json'} value={newLocation} onInput={e => setNewLocation((e.target as HTMLInputElement).value)} />
          </div>
        </div>
      </Drawer>
    </div>
  )
}
