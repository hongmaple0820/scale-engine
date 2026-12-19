import { useEffect, useRef, useState } from 'preact/hooks'
import { Drawer } from './Drawer'
import type {
  AppActionResponse,
  SkillBatchUpdateResult,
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

export function SkillMarketPanel({
  sources,
  roots,
  updatePolicy,
  trackedSkillCount = 0,
  busy,
  onRunAction,
  onToast,
}: SkillMarketPanelProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [sourceId, setSourceId] = useState('')
  const [offlineOnly, setOfflineOnly] = useState(false)
  const [searchResult, setSearchResult] = useState<SkillMarketSearchResult | null>(null)
  const [revalidating, setRevalidating] = useState(false)
  const [preview, setPreview] = useState<SkillMarketPreview | null>(null)
  const [installTargets, setInstallTargets] = useState<string[]>(['universal'])
  const [overwrite, setOverwrite] = useState(false)
  const [addSourceOpen, setAddSourceOpen] = useState(false)
  const [newKind, setNewKind] = useState<SkillMarketSourceKind>('github')
  const [newLabel, setNewLabel] = useState('')
  const [newLocation, setNewLocation] = useState('')
  const [policy, setPolicy] = useState<SkillUpdatePolicy>(
    updatePolicy ?? { autoCheck: true, checkIntervalHours: 24 },
  )
  const [updateCheck, setUpdateCheck] = useState<SkillUpdateCheckResult | null>(null)
  const [batchResult, setBatchResult] = useState<SkillBatchUpdateResult | null>(null)
  const [forceOverwriteLocal, setForceOverwriteLocal] = useState(false)

  const offlineOnlyRef = useRef(offlineOnly)
  offlineOnlyRef.current = offlineOnly
  const requestSeqRef = useRef(0)

  useEffect(() => {
    if (updatePolicy) setPolicy(updatePolicy)
  }, [updatePolicy])

  // SWR Auto-Load: instant offline cache + bundled catalog render (<20ms),
  // followed by silent background remote revalidation unless offlineOnly is enabled.
  useEffect(() => {
    let cancelled = false
    const seq = ++requestSeqRef.current

    const runInitialSwr = async () => {
      const cachedRes = await onRunAction('skill_market_search', { offlineOnly: true })
      if (cancelled || requestSeqRef.current !== seq) return
      if (cachedRes.marketSearch) {
        setSearchResult(cachedRes.marketSearch)
      }

      if (offlineOnlyRef.current) return
      setRevalidating(true)
      try {
        const remoteRes = await onRunAction('skill_market_search', {
          offlineOnly: false,
          forceRefresh: false,
        })
        if (!cancelled && requestSeqRef.current === seq && remoteRes.marketSearch) {
          setSearchResult(remoteRes.marketSearch)
        }
      } finally {
        if (!cancelled && requestSeqRef.current === seq) {
          setRevalidating(false)
        }
      }
    }

    void runInitialSwr()
    return () => {
      cancelled = true
    }
  }, [])

  const writableRoots = roots.filter(r => r.writable)

  const handleSearch = async (forceRefresh = false) => {
    const seq = ++requestSeqRef.current
    setRevalidating(false)
    const res = await onRunAction('skill_market_search', {
      query: query.trim() || undefined,
      category: category === 'all' ? undefined : category,
      sourceId: sourceId || undefined,
      offlineOnly,
      forceRefresh,
    })
    if (requestSeqRef.current === seq && res.marketSearch) {
      setSearchResult(res.marketSearch)
    }
  }

  const handleCheckUpdates = async () => {
    const res = await onRunAction('skill_market_check_updates', {
      offlineOnly,
      forceRefresh: !offlineOnly,
    })
    if (res.updateCheck) {
      setUpdateCheck(res.updateCheck)
      setPolicy(res.updateCheck.policy)
      onToast(
        `检查完成：可更新 ${res.updateCheck.updateAvailableCount} · 本地修改 ${res.updateCheck.modifiedLocallyCount} · 最新 ${res.updateCheck.upToDateCount}`,
      )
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
      onToast(
        `批量更新完成：成功 ${res.batchUpdate.updatedCount} · 跳过 ${res.batchUpdate.skippedCount} · 阻断 ${res.batchUpdate.blockedCount}`,
        tone,
      )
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
    if (res.updatePolicy) {
      setPolicy(res.updatePolicy)
    }
  }

  const openPreview = async (item: SkillMarketItem) => {
    const res = await onRunAction('skill_market_preview', { item, offlineOnly })
    if (res.marketPreview) {
      setPreview(res.marketPreview)
      setOverwrite(res.marketPreview.installState === 'update' || res.marketPreview.installState === 'installed')
    }
  }

  const toggleTarget = (platformId: string) => {
    setInstallTargets(prev => (prev.includes(platformId) ? prev.filter(x => x !== platformId) : [...prev, platformId]))
  }

  const handleInstall = async () => {
    if (!preview || installTargets.length === 0) return
    const res = await onRunAction('skill_market_install', {
      item: preview.item,
      targetPlatformIds: installTargets,
      overwrite,
      offlineOnly,
    })
    const install = res.marketInstall as SkillMarketInstallResult | undefined
    if (install?.ok) {
      onToast(`已安全安装 ${install.slug} 到 ${install.installedTargets.length} 个平台`)
      setPreview(null)
      await handleSearch(false)
    } else if (install?.error) {
      onToast(install.error, 'error')
    }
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

  return (
    <div data-testid="skill-market-panel" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <div>
            <h3 class="card-title">{`开放云市场源 (${sources.filter(s => s.enabled).length}/${sources.length} 已启用)`}</h3>
            <div class="row-sub">支持 Maple 官方精选、SCALE 内置仓库、skills.sh、GitHub 仓库、well-known 与自定义 JSON Registry</div>
          </div>
          <button type="button" class="btn btn-soft btn-sm" onClick={() => setAddSourceOpen(true)}>
            添加市场源
          </button>
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {sources.map(src => (
            <div key={src.id} class={`pill ${src.enabled ? 'pill-accent' : 'pill-neutral'}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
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
            <strong style={{ fontSize: '13px' }}>技能溯源账本与自动更新</strong>
            <span class="pill pill-neutral num">{`已追踪 ${updateCheck?.totalTracked ?? trackedSkillCount}`}</span>
            {updateCheck ? (
              <>
                <span class="pill pill-ok num">{`最新 ${updateCheck.upToDateCount}`}</span>
                <span class={`pill pill-${updateCheck.updateAvailableCount > 0 ? 'accent' : 'neutral'} num`}>
                  {`可更新 ${updateCheck.updateAvailableCount}`}
                </span>
                {updateCheck.modifiedLocallyCount > 0 ? (
                  <span class="pill pill-warn num">{`本地修改保护 ${updateCheck.modifiedLocallyCount}`}</span>
                ) : null}
              </>
            ) : null}
            {policy.lastCheckedAt ? (
              <span class="row-sub mono">{`上次检查: ${policy.lastCheckedAt.slice(0, 19).replace('T', ' ')}`}</span>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
              <input
                type="checkbox"
                data-testid="market-autocheck-toggle"
                checked={policy.autoCheck}
                disabled={busy}
                onChange={e => void handlePolicyChange({ autoCheck: (e.target as HTMLInputElement).checked })}
              />
              <span>自动检查</span>
            </label>
            <select
              class="select"
              style={{ width: '96px' }}
              value={String(policy.checkIntervalHours)}
              disabled={busy}
              onChange={e => void handlePolicyChange({ checkIntervalHours: Number((e.target as HTMLSelectElement).value) as SkillUpdateCheckIntervalHours })}
            >
              <option value="6">每 6 小时</option>
              <option value="24">每 24 小时</option>
              <option value="168">每 7 天</option>
            </select>
            <button
              type="button"
              class="btn btn-soft btn-sm"
              data-testid="market-check-updates-btn"
              disabled={busy}
              onClick={() => void handleCheckUpdates()}
            >
              检查更新
            </button>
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
                <input
                  type="checkbox"
                  checked={forceOverwriteLocal}
                  onChange={e => setForceOverwriteLocal((e.target as HTMLInputElement).checked)}
                />
                <span>允许强制覆盖本地已修改技能 (force=true)；安全审计阻断项永不绕过</span>
              </label>
            ) : null}
            <div class="list">
              {updateCheck.items.map(entry => {
                const badgeClass = entry.status === 'up-to-date'
                  ? 'pill-ok'
                  : entry.status === 'update-available'
                    ? 'pill-accent'
                    : 'pill-warn'
                const badgeLabel = entry.status === 'up-to-date'
                  ? '最新'
                  : entry.status === 'update-available'
                    ? '可更新'
                    : '本地已改'
                return (
                  <div key={entry.slug} class="row-card" data-testid={`update-row-${entry.slug}`}>
                    <div class="row-main">
                      <div class="row-title">
                        <span class="mono">{entry.slug}</span>
                        <span class={`pill ${badgeClass}`}>{badgeLabel}</span>
                        <span class="pill pill-neutral">{entry.sourceId}</span>
                        {entry.installedVersion || entry.latestVersion ? (
                          <span class="row-sub mono">{`${entry.installedVersion ?? '?'} → ${entry.latestVersion ?? entry.installedVersion ?? '?'}`}</span>
                        ) : null}
                      </div>
                      <div class="row-sub">{entry.reason}</div>
                    </div>
                    <div class="row-actions">
                      {entry.status === 'update-available' || (entry.status === 'modified-locally' && forceOverwriteLocal) ? (
                        <button
                          type="button"
                          class="btn btn-soft btn-sm"
                          disabled={busy}
                          onClick={() => void handleBatchUpdate([entry.slug])}
                        >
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
          <div class="row-sub" style={{ color: 'var(--warn, #d97706)', marginTop: '8px' }}>
            {batchResult.results
              .filter(r => r.status === 'blocked' || r.status === 'error')
              .map(r => `[${r.slug}] ${r.status}: ${r.error ?? '已阻止'}`)
              .join(' · ')}
          </div>
        ) : null}
      </div>

      <div class="card">
        <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <input
            class="input"
            style={{ flex: '1 1 220px' }}
            placeholder="搜索技能（中英文关键词，如 release / 前端 / 幂等）…"
            value={query}
            onInput={e => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={e => { if (e.key === 'Enter') void handleSearch(false) }}
          />
          <select class="select" style={{ width: '120px' }} value={category} onChange={e => setCategory((e.target as HTMLSelectElement).value)}>
            {CATEGORIES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <select class="select" style={{ width: '165px' }} value={sourceId} onChange={e => setSourceId((e.target as HTMLSelectElement).value)}>
            <option value="">全部启用源</option>
            {sources.filter(s => s.enabled).map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
            <input type="checkbox" checked={offlineOnly} onChange={e => setOfflineOnly((e.target as HTMLInputElement).checked)} />
            <span>仅离线</span>
          </label>
          <button type="button" class="btn btn-primary btn-sm" data-testid="market-search-btn" disabled={busy} onClick={() => void handleSearch(false)}>
            检索市场
          </button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void handleSearch(true)}>
            强刷
          </button>
        </div>

        {revalidating ? (
          <div
            data-testid="market-swr-indicator"
            class="row-sub"
            style={{ marginTop: '8px', opacity: 0.8, fontSize: '12px' }}
          >
            已从缓存秒开，正在静默刷新云端...
          </div>
        ) : null}

        {searchResult?.errors.length ? (
          <div class="row-sub" style={{ color: 'var(--warn, #d97706)', marginTop: '8px' }}>
            {searchResult.errors.map(e => `[${e.sourceId}] ${e.error}`).join(' · ')}
          </div>
        ) : null}

        <div class="list" style={{ marginTop: '10px' }}>
          {!searchResult ? (
            <div class="row-sub">正在从本地缓存与内置精选目录秒开加载技能列表…</div>
          ) : searchResult.items.length === 0 ? (
            <div class="row-sub">未找到匹配技能，可尝试清空关键词或勾选/取消「仅离线」。</div>
          ) : (
            searchResult.items.map(item => {
              const stateTone = item.installState === 'installed' ? 'ok' : item.installState === 'conflict' || item.installState === 'update' ? 'warn' : 'neutral'
              const stateLabel = item.installState === 'installed' ? '已安装' : item.installState === 'update' ? '可更新' : item.installState === 'conflict' ? '版本冲突' : '可安装'
              return (
                <div key={`${item.sourceId}:${item.slug}`} class="row-card" data-testid={`market-item-${item.slug}`}>
                  <div class="row-main">
                    <div class="row-title">
                      <span>{item.titleZh || item.title}</span>
                      <span class="pill pill-neutral mono">{item.slug}</span>
                      <span class={`pill pill-${item.trust === 'official' ? 'accent' : 'neutral'}`}>{item.trust}</span>
                      <span class={`pill pill-${stateTone}`}>{stateLabel}</span>
                    </div>
                    <div class="row-sub">{item.descriptionZh || item.description}</div>
                    <div class="row-sub mono">{`${item.sourceId} · ${item.tags.slice(0, 5).join(', ')}`}</div>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void openPreview(item)}>
                      审查与安装
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      <Drawer
        open={Boolean(preview)}
        title={`安全审查与安装 · ${preview?.item.slug ?? ''}`}
        onClose={() => setPreview(null)}
        footer={preview ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setPreview(null)}>取消</button>
            <button
              type="button"
              class="btn btn-primary"
              disabled={busy || preview.blocked || installTargets.length === 0}
              onClick={() => void handleInstall()}
            >
              {preview.blocked ? '已阻断安装' : `安全安装到 (${installTargets.length}) 个平台`}
            </button>
          </>
        ) : undefined}
      >
        {preview ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`pill pill-${preview.blocked ? 'error' : preview.risk === 'low' ? 'ok' : 'warn'}`}>
                    {`风险: ${preview.risk}`}
                  </span>
                  <span class="mono">{`SHA-256: ${preview.verifiedSha256.slice(0, 16)}…`}</span>
                  <span class="pill pill-neutral">{`${preview.lineCount} 行`}</span>
                </div>
                {preview.findings.length > 0 ? (
                  <div class="row-sub">
                    {preview.findings.map(f => `[${f.severity.toUpperCase()}] ${f.rule}: ${f.message}`).join(' · ')}
                  </div>
                ) : (
                  <div class="row-sub">通过全部供应链静态安全检查。</div>
                )}
              </div>
            </div>

            <div class="field-group">
              <label class="field-label">安装目标平台（可多选）</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {writableRoots.map(root => (
                  <label key={root.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
                    <input
                      type="checkbox"
                      checked={installTargets.includes(root.platformId)}
                      onChange={() => toggleTarget(root.platformId)}
                    />
                    <span>{root.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
              <input type="checkbox" checked={overwrite} onChange={e => setOverwrite((e.target as HTMLInputElement).checked)} />
              <span>允许覆盖已有同名 SKILL.md</span>
            </label>

            <pre class="code-box mono" style={{ maxHeight: '280px', overflow: 'auto', whiteSpace: 'pre-wrap' }}>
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
            <button type="button" class="btn btn-primary" disabled={busy || !newLabel.trim() || !newLocation.trim()} onClick={() => void handleAddSource()}>
              保存市场源
            </button>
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
