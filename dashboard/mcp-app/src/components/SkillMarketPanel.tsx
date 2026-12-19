import { useState } from 'preact/hooks'
import { Drawer } from './Drawer'
import type {
  AppActionResponse,
  SkillMarketInstallResult,
  SkillMarketItem,
  SkillMarketPreview,
  SkillMarketSearchResult,
  SkillMarketSourceEntry,
  SkillMarketSourceKind,
  SkillRootInventory,
} from '../types'

interface SkillMarketPanelProps {
  sources: SkillMarketSourceEntry[]
  roots: SkillRootInventory[]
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

export function SkillMarketPanel({ sources, roots, busy, onRunAction, onToast }: SkillMarketPanelProps) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [sourceId, setSourceId] = useState('')
  const [offlineOnly, setOfflineOnly] = useState(false)
  const [searchResult, setSearchResult] = useState<SkillMarketSearchResult | null>(null)
  const [preview, setPreview] = useState<SkillMarketPreview | null>(null)
  const [installTargets, setInstallTargets] = useState<string[]>(['universal'])
  const [overwrite, setOverwrite] = useState(false)
  const [addSourceOpen, setAddSourceOpen] = useState(false)
  const [newKind, setNewKind] = useState<SkillMarketSourceKind>('github')
  const [newLabel, setNewLabel] = useState('')
  const [newLocation, setNewLocation] = useState('')

  const writableRoots = roots.filter(r => r.writable)

  const handleSearch = async (forceRefresh = false) => {
    const res = await onRunAction('skill_market_search', {
      query: query.trim() || undefined,
      category: category === 'all' ? undefined : category,
      sourceId: sourceId || undefined,
      offlineOnly,
      forceRefresh,
    })
    if (res.marketSearch) {
      setSearchResult(res.marketSearch)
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

        {searchResult?.errors.length ? (
          <div class="row-sub" style={{ color: 'var(--warn, #d97706)', marginTop: '8px' }}>
            {searchResult.errors.map(e => `[${e.sourceId}] ${e.error}`).join(' · ')}
          </div>
        ) : null}

        <div class="list" style={{ marginTop: '10px' }}>
          {!searchResult ? (
            <div class="row-sub">点击「检索市场」加载云端与内置精选技能目录（离线环境自动回退到本地精选源与缓存）。</div>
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
