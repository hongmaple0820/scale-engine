import { useEffect, useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { PaginationBar } from '../components/PaginationBar'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AgentLiveStatus,
  AppActionResponse,
  PluginFleetStatusSnapshot,
  PluginRuntimeMode,
  PluginUninstallResultItem,
  StudioAppState,
} from '../types'

interface SubViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

function capabilityText(agent: AgentLiveStatus): string[] {
  const tags: string[] = []
  if (agent.capabilities.rules) tags.push('Rules')
  if (agent.capabilities.hooks) tags.push('Hooks')
  if (agent.capabilities.mcp) tags.push('MCP')
  if (agent.capabilities.pluginBundle) tags.push('原生插件')
  if (agent.capabilities.sidecar) tags.push('Sidecar')
  return tags
}

function PluginFleetCard({
  fleet,
  searchQuery,
  busy,
  onRunAction,
}: {
  fleet: PluginFleetStatusSnapshot
  searchQuery: string
  busy: boolean
  onRunAction: SubViewProps['onRunAction']
}) {
  const [runtimeMode, setRuntimeMode] = useState<PluginRuntimeMode>('portable')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.plugin-fleet', ['grid', 'list', 'table'] as const, 'list'))
  const [uninstallPreview, setUninstallPreview] = useState<PluginUninstallResultItem | null>(null)
  const [keepConfig, setKeepConfig] = useState(false)

  const q = searchQuery.trim().toLowerCase()
  const rows = fleet.platforms.filter((p) => {
    if (!q) return true
    return `${p.id} ${p.displayName} ${p.installDir} ${p.npmPackageName ?? ''}`.toLowerCase().includes(q)
  })
  const repairTargets = fleet.platforms.filter(p => (p.detected && !p.installed) || p.drifted).map(p => p.id)

  const openUninstallPreview = async (platformId: string) => {
    setKeepConfig(false)
    const res = await onRunAction('plugin_uninstall_preview', { platform: platformId })
    if (res.pluginUninstall) {
      setUninstallPreview(res.pluginUninstall)
    }
  }

  const confirmPluginUninstall = async () => {
    if (!uninstallPreview) return
    const target = uninstallPreview.platform
    setUninstallPreview(null)
    await onRunAction('plugin_uninstall_apply', { platform: target, keepConfig }, `${target} 插件已安全卸载`)
  }

  return (
    <>
      <div class="card" data-testid="plugin-fleet-card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <div title={fleet.kernel.pointerPath}>
            <h3 class="card-title">{`原生平台插件 (${fleet.summary.installed}/${fleet.summary.total})`}</h3>
            <div class="row-sub mono">{`${fleet.kernel.healthy ? `内核 v${fleet.kernel.version ?? fleet.availableVersion}` : '内核未注册'}${fleet.summary.drifted > 0 ? ` · 漂移 ${fleet.summary.drifted} 项` : ''}`}</div>
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <select
              class="select"
              style={{ width: '150px' }}
              value={runtimeMode}
              onChange={e => setRuntimeMode((e.target as HTMLSelectElement).value as PluginRuntimeMode)}
            >
              <option value="portable">离线便携 (portable)</option>
              <option value="shared">共享内核 (shared)</option>
            </select>
            {repairTargets.length > 0 ? (
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid="plugin-repair-all-btn"
                disabled={busy}
                onClick={() => void onRunAction('plugin_install', { platforms: repairTargets, mode: runtimeMode }, `已补齐/修复 ${repairTargets.length} 个平台插件`)}
              >
                {`一键补齐修复 (${repairTargets.length})`}
              </button>
            ) : null}
            <button
              type="button"
              class={`btn btn-sm ${repairTargets.length > 0 ? 'btn-soft' : 'btn-primary'}`}
              disabled={busy}
              onClick={() => void onRunAction('plugin_install', { mode: runtimeMode }, '已完成已检出平台插件安装')}
            >
              安装已检出
            </button>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              disabled={busy}
              onClick={() => void onRunAction('plugin_update', { mode: runtimeMode }, '已完成共享内核与插件更新')}
            >
              增量更新
            </button>
            <ViewModeToggle
              value={viewMode}
              onChange={m => { setViewMode(m); saveViewPref('scale.view.plugin-fleet', m) }}
              testId="plugin-fleet-view-toggle"
            />
          </div>
        </div>
        {viewMode === 'table' ? (
          <div class="table-wrap" data-testid="plugin-fleet-table-view">
            <table class="data-table">
              <thead>
                <tr><th>平台</th><th>状态</th><th>模式 / 包名</th><th>安装目录</th><th style={{ textAlign: 'right' }}>操作</th></tr>
              </thead>
              <tbody>
                {rows.map(p => {
                  const statusClass = p.drifted ? 'warn' : p.installed ? 'ok' : p.detected ? 'accent' : 'neutral'
                  const statusLabel = p.drifted ? '漂移需修复' : p.installed ? '已安装' : p.detected ? '已检出' : '未检出'
                  return (
                    <tr key={p.id} data-testid={`plugin-row-${p.id}`}>
                      <td style={{ fontWeight: 600 }}>{p.displayName}</td>
                      <td><span class={`pill pill-${statusClass}`}>{statusLabel}</span></td>
                      <td class="mono">{[p.mode, p.npmPackageName].filter(Boolean).join(' · ') || '—'}</td>
                      <td class="cell-desc mono" title={p.installDir}>{p.installDir}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" class={`btn btn-sm ${p.installed ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => void onRunAction('plugin_install', { platform: p.id, mode: runtimeMode }, `${p.displayName} 插件已安装`)}>{p.installed ? '重装' : '安装'}</button>
                          {p.installed || p.drifted ? <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('plugin_update', { platforms: [p.id], mode: runtimeMode }, `${p.displayName} 插件已更新`)}>更新</button> : null}
                          {p.installed ? <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstallPreview(p.id)}>卸载</button> : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : viewMode === 'grid' ? (
          <div class="item-grid" data-testid="plugin-fleet-grid-view">
            {rows.map(p => {
              const statusClass = p.drifted ? 'warn' : p.installed ? 'ok' : p.detected ? 'accent' : 'neutral'
              const statusLabel = p.drifted ? '漂移需修复' : p.installed ? '已安装' : p.detected ? '已检出' : '未检出'
              return (
                <div key={p.id} class="item-card" data-testid={`plugin-row-${p.id}`}>
                  <div>
                    <div class="item-card-head">
                      <span class="item-card-title">{p.displayName}</span>
                      <span class={`pill pill-${statusClass}`}>{statusLabel}</span>
                    </div>
                    <div class="item-card-desc mono" style={{ marginTop: '6px' }} title={`${p.installDir}\n${p.connectHint}`}>
                      {[p.mode, p.npmPackageName ?? p.installDir].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <div class="item-card-foot">
                    <span class="row-sub" style={p.drifted ? { color: 'var(--warn)' } : undefined} title={p.drifted ? p.driftReasons.join(', ') : p.connectHint}>
                      {p.drifted ? `${p.driftReasons.length} 项文件漂移` : (p.installed ? `v${p.installedVersion ?? fleet.availableVersion}` : (p.detected ? '待安装' : '未检出'))}
                    </span>
                    <div class="row-actions">
                      <button type="button" class={`btn btn-sm ${p.installed ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => void onRunAction('plugin_install', { platform: p.id, mode: runtimeMode }, `${p.displayName} 插件已安装`)}>{p.installed ? '重装' : '安装'}</button>
                      {p.installed ? <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstallPreview(p.id)}>卸载</button> : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <div class="list" data-testid="plugin-fleet-list-view">
            {rows.map((p) => {
              const statusClass = p.drifted ? 'warn' : p.installed ? 'ok' : p.detected ? 'accent' : 'neutral'
              const statusLabel = p.drifted ? '漂移需修复' : p.installed ? '已安装' : p.detected ? '已检出' : '未检出'
              const metaLine = [p.mode, p.npmPackageName, p.installDir].filter(Boolean).join(' · ')
              return (
                <div key={p.id} class="row-card" data-testid={`plugin-row-${p.id}`}>
                  <div class="row-main">
                    <div class="row-title">
                      <span>{p.displayName}</span>
                      <span class={`pill pill-${statusClass}`}>{statusLabel}</span>
                    </div>
                    <div class="row-sub mono">{metaLine}</div>
                    {p.drifted && p.driftReasons.length > 0 ? (
                      <div class="row-sub" style={{ color: 'var(--warn)' }}>{`漂移项: ${p.driftReasons.join(', ')}`}</div>
                    ) : null}
                  </div>
                  <div class="row-actions">
                    <button
                      type="button"
                      class={`btn btn-sm ${p.installed ? 'btn-ghost' : 'btn-primary'}`}
                      disabled={busy}
                      onClick={() => void onRunAction('plugin_install', { platform: p.id, mode: runtimeMode }, `${p.displayName} 插件已安装`)}
                    >
                      {p.installed ? '重装' : '安装'}
                    </button>
                    {p.installed || p.drifted ? (
                      <button
                        type="button"
                        class="btn btn-ghost btn-sm"
                        disabled={busy}
                        onClick={() => void onRunAction('plugin_update', { platforms: [p.id], mode: runtimeMode }, `${p.displayName} 插件已更新`)}
                      >
                        更新
                      </button>
                    ) : null}
                    {p.installed ? (
                      <button
                        type="button"
                        class="btn btn-danger btn-sm"
                        disabled={busy}
                        onClick={() => void openUninstallPreview(p.id)}
                      >
                        卸载
                      </button>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <Drawer
        open={Boolean(uninstallPreview)}
        title={`卸载平台插件预览 · ${uninstallPreview?.platform ?? ''}`}
        onClose={() => setUninstallPreview(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setUninstallPreview(null)}>取消</button>
            <button type="button" class="btn btn-danger" disabled={busy} onClick={() => void confirmPluginUninstall()}>确认卸载</button>
          </>
        )}
      >
        {uninstallPreview ? (
          <>
            <div class="row-card">
              <div class="row-main">
                <div class="row-title">插件目录</div>
                <div class="row-sub mono">{uninstallPreview.pluginDir}</div>
              </div>
            </div>
            <div class="row-card">
              <div class="row-main">
                <div class="row-title">受保护保留路径</div>
                <div class="row-sub mono">{uninstallPreview.preservedPaths.join(' · ')}</div>
              </div>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
              <input type="checkbox" checked={keepConfig} onChange={e => setKeepConfig((e.target as HTMLInputElement).checked)} />
              <span>保留宿主配置文件中的 MCP 引用（仅删除插件包目录）</span>
            </label>
          </>
        ) : null}
      </Drawer>
    </>
  )
}

/** 多平台插件子视图：支持无失焦实时搜索、筛选、网格/列表/表格多视图分页、一键同步及 Drawer 安全卸载预览。 */
export function AgentsSubView({ state, busy, onRunAction }: SubViewProps) {
  const [filter, setFilter] = useState<'all' | 'detected' | 'installed'>('all')
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.agents', ['grid', 'list', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref('scale.pageSize.agents', 12))
  const [uninstallPlan, setUninstallPlan] = useState<AppActionResponse['plan'] | null>(null)
  const [uninstallTarget, setUninstallTarget] = useState<string | null>(null)
  const [purgeCustom, setPurgeCustom] = useState(false)

  const q = search.trim().toLowerCase()
  const filtered = useMemo(() => state.agents.filter((a) => {
    if (filter === 'detected' && !a.detected) return false
    if (filter === 'installed' && !a.installed) return false
    if (!q) return true
    return `${a.id} ${a.displayName} ${a.globalRulePath} ${a.uiPanelLabel}`.toLowerCase().includes(q)
  }), [state.agents, filter, q])

  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])

  const openUninstall = async (agentId: string) => {
    const res = await onRunAction('uninstall_preview', { agents: [agentId] })
    if (res.plan) {
      setUninstallTarget(agentId)
      setPurgeCustom(false)
      setUninstallPlan(res.plan)
    }
  }

  const confirmUninstall = async () => {
    if (!uninstallTarget) return
    const id = uninstallTarget
    setUninstallPlan(null)
    setUninstallTarget(null)
    await onRunAction('uninstall_apply', { agents: [id], purgeCustom }, `${id} 已安全卸载`)
  }

  const statusMeta = (agent: AgentLiveStatus) => ({
    tone: agent.installed ? 'ok' : agent.detected ? 'warn' : 'neutral',
    label: agent.installed ? '已接入' : agent.detected ? '待同步' : '未检出',
  })

  return (
    <>
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div class="seg">
            {([
              ['all', `全部 (${state.agents.length})`],
              ['detected', `已检出 (${state.agents.filter(a => a.detected).length})`],
              ['installed', `已接入 (${state.agents.filter(a => a.installed).length})`],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" class="seg-btn" data-active={filter === id ? 'true' : 'false'} onClick={() => { setFilter(id); setPage(1) }}>
                {label}
              </button>
            ))}
          </div>
          <input
            class="input"
            style={{ width: '210px' }}
            placeholder="搜索宿主名称或路径…"
            value={search}
            onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }}
          />
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('sync_agents', {}, '已同步全部已检出宿主')}>
            同步已检出宿主
          </button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('sync_agents', { all: true }, '已同步全部宿主')}>
            同步全部
          </button>
        </div>
      </div>

      {state.pluginFleet ? (
        <PluginFleetCard fleet={state.pluginFleet} searchQuery={search} busy={busy} onRunAction={onRunAction} />
      ) : null}

      <div class="card" style={{ paddingBottom: '6px' }} data-testid="agents-matrix-card">
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">{`宿主平台矩阵 (${filtered.length}/${state.agents.length})`}</h3>
          <ViewModeToggle
            value={viewMode}
            onChange={m => { setViewMode(m); saveViewPref('scale.view.agents', m) }}
            testId="agents-view-toggle"
          />
        </div>

        {paged.items.length === 0 ? (
          <div class="row-sub" style={{ padding: '12px 0' }}>未找到匹配的宿主平台</div>
        ) : viewMode === 'grid' ? (
          <div class="item-grid" data-testid="agents-grid-view">
            {paged.items.map(agent => {
              const st = statusMeta(agent)
              const caps = capabilityText(agent)
              return (
                <div key={agent.id} class="item-card" data-testid={`agent-card-${agent.id}`}>
                  <div>
                    <div class="item-card-head">
                      <span class="item-card-title">{agent.displayName}</span>
                      <span class={`pill pill-${st.tone}`}>{st.label}</span>
                    </div>
                    <div class="meta-flow" style={{ marginTop: '5px' }}>{caps.join(' · ') || '基础规范'}</div>
                    <div class="item-card-desc mono" style={{ marginTop: '5px' }} title={agent.globalRulePath}>{agent.globalRulePath}</div>
                  </div>
                  <div class="item-card-foot">
                    <span class="row-sub">{agent.uiOpenHint}</span>
                    <div class="row-actions">
                      <button
                        type="button"
                        class={`btn btn-sm ${agent.installed ? 'btn-ghost' : 'btn-primary'}`}
                        disabled={busy}
                        onClick={() => void onRunAction('sync_agents', { agents: [agent.id] }, `${agent.displayName} 同步完成`)}
                      >
                        {agent.installed ? '重同步' : '接入'}
                      </button>
                      {agent.installed ? (
                        <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstall(agent.id)}>卸载</button>
                      ) : null}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        ) : viewMode === 'table' ? (
          <div class="table-wrap" data-testid="agents-table-view">
            <table class="data-table">
              <thead>
                <tr><th>宿主平台</th><th>状态</th><th>支持能力</th><th>规则路径</th><th style={{ textAlign: 'right' }}>操作</th></tr>
              </thead>
              <tbody>
                {paged.items.map(agent => {
                  const st = statusMeta(agent)
                  return (
                    <tr key={agent.id} data-testid={`agent-row-${agent.id}`}>
                      <td style={{ fontWeight: 600 }}>{agent.displayName}</td>
                      <td><span class={`pill pill-${st.tone}`}>{st.label}</span></td>
                      <td class="row-sub">{capabilityText(agent).join(' · ') || '—'}</td>
                      <td class="cell-desc mono" title={agent.globalRulePath}>{agent.globalRulePath}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                          <button type="button" class={`btn btn-sm ${agent.installed ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => void onRunAction('sync_agents', { agents: [agent.id] }, `${agent.displayName} 同步完成`)}>{agent.installed ? '重同步' : '接入'}</button>
                          {agent.installed ? <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstall(agent.id)}>卸载</button> : null}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="list" data-testid="agents-list-view">
            {paged.items.map(agent => {
              const st = statusMeta(agent)
              const caps = capabilityText(agent)
              return (
                <div key={agent.id} class="row-card" data-testid={`agent-row-${agent.id}`}>
                  <div class="row-main">
                    <div class="row-title">
                      <span>{agent.displayName}</span>
                      <span class={`pill pill-${st.tone}`}>{st.label}</span>
                      {caps.length > 0 ? <span class="row-sub">{caps.join(' · ')}</span> : null}
                    </div>
                    <div class="row-sub mono">{`${agent.globalRulePath} · ${agent.uiOpenHint}`}</div>
                  </div>
                  <div class="row-actions">
                    <button
                      type="button"
                      class={`btn btn-sm ${agent.installed ? 'btn-ghost' : 'btn-primary'}`}
                      disabled={busy}
                      onClick={() => void onRunAction('sync_agents', { agents: [agent.id] }, `${agent.displayName} 同步完成`)}
                    >
                      {agent.installed ? '重同步' : '一键接入'}
                    </button>
                    {agent.installed ? (
                      <button type="button" class="btn btn-danger btn-sm" disabled={busy} onClick={() => void openUninstall(agent.id)}>
                        卸载
                      </button>
                    ) : null}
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
          onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref('scale.pageSize.agents', String(n)) }}
          pageSizeOptions={[12, 24, 48]}
          testId="agents-pagination"
          unitLabel="个宿主"
        />
      </div>

      <Drawer
        open={Boolean(uninstallPlan)}
        title={`L3 卸载影响预览 · ${uninstallTarget ?? ''}`}
        onClose={() => setUninstallPlan(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setUninstallPlan(null)}>取消</button>
            <button type="button" class="btn btn-danger" disabled={busy} onClick={() => void confirmUninstall()}>确认卸载</button>
          </>
        )}
      >
        {uninstallPlan ? (
          <>
            <div class="row-card"><span class="row-sub">{`将移除 ${uninstallPlan.removals.length} 项文件，剥离 ${uninstallPlan.strips.length} 项配置`}</span></div>
            {uninstallPlan.removals.map(r => (
              <div key={r.path} class="row-card">
                <div class="row-main">
                  <div class="row-title mono">{r.agentId}</div>
                  <div class="row-sub">{r.path}</div>
                </div>
              </div>
            ))}
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
              <input type="checkbox" checked={purgeCustom} onChange={e => setPurgeCustom((e.target as HTMLInputElement).checked)} />
              <span>同时清理 ~/.scale/custom-standards 个人自定义规范</span>
            </label>
          </>
        ) : null}
      </Drawer>
    </>
  )
}

/** 项目工作区绑定、增量门禁扫描、版本更新策略与离线包安装子视图。 */
export function WorkspaceSubView({ state, busy, onRunAction }: SubViewProps) {
  const [wsInput, setWsInput] = useState(state.workspace.activeDir ?? state.projectDir ?? '')
  const [archivePath, setArchivePath] = useState('')
  const [sha256, setSha256] = useState('')
  const [installAll, setInstallAll] = useState(false)
  const [previewResult, setPreviewResult] = useState<AppActionResponse['offlineResult'] | null>(null)
  const [channel, setChannel] = useState<'stable' | 'beta'>(state.update.policy.channel)
  const [source, setSource] = useState<'github-release' | 'npm'>(state.update.policy.source ?? 'github-release')
  const [autoCheck, setAutoCheck] = useState(state.update.policy.autoCheck)
  const [autoApply, setAutoApply] = useState(state.update.policy.autoApply)
  const [findingView, setFindingView] = useState<ViewMode>(() => readViewPref('scale.view.ws-findings', ['list', 'table'] as const, 'list'))
  const [findingPage, setFindingPage] = useState(1)
  const [findingPageSize, setFindingPageSize] = useState(12)

  useEffect(() => {
    setWsInput(state.workspace.activeDir ?? state.projectDir ?? '')
  }, [state.workspace.activeDir, state.projectDir])

  useEffect(() => {
    setChannel(state.update.policy.channel)
    setSource(state.update.policy.source ?? 'github-release')
    setAutoCheck(state.update.policy.autoCheck)
    setAutoApply(state.update.policy.autoApply)
  }, [state.update.policy.channel, state.update.policy.source, state.update.policy.autoCheck, state.update.policy.autoApply])

  const pagedFindings = useMemo(
    () => paginateItems(state.workspace.findings, findingPage, findingPageSize),
    [state.workspace.findings, findingPage, findingPageSize],
  )

  const runOfflinePreview = async () => {
    if (!archivePath.trim()) return
    const res = await onRunAction('offline_preview', {
      archivePath: archivePath.trim(),
      ...(sha256.trim() ? { expectedSha256: sha256.trim() } : {}),
      ...(installAll ? { all: true } : {}),
    })
    if (res.offlineResult) setPreviewResult(res.offlineResult)
  }

  const runOfflineInstall = async () => {
    if (!archivePath.trim()) return
    setPreviewResult(null)
    await onRunAction('offline_install', {
      archivePath: archivePath.trim(),
      ...(sha256.trim() ? { expectedSha256: sha256.trim() } : {}),
      ...(installAll ? { all: true } : {}),
    }, '离线插件包安装完成')
  }

  return (
    <div class="list" style={{ gap: '12px' }} data-testid="workspace-subview">
      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">{`项目工作区与门禁扫描 (${state.workspace.findings.length})`}</h3>
          <div class="row-actions">
            {state.workspace.findings.length > 0 ? (
              <ViewModeToggle
                value={findingView}
                modes={['list', 'table']}
                onChange={m => { setFindingView(m); saveViewPref('scale.view.ws-findings', m) }}
                testId="ws-findings-view-toggle"
              />
            ) : null}
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('scan_workspace', {}, '已完成工作区增量门禁扫描')}>
              增量门禁扫描
            </button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input class="input" style={{ flex: 1, minWidth: '220px' }} value={wsInput} placeholder="例如 E:\project\my-project" onInput={e => setWsInput((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn btn-primary btn-sm" disabled={busy || !wsInput.trim()} onClick={() => void onRunAction('set_workspace', { projectDir: wsInput.trim() }, '工作区已绑定并扫描')}>
            绑定并扫描
          </button>
        </div>
        {state.workspace.recentDirs.length > 0 ? (
          <div class="row-actions" style={{ marginTop: '8px', flexWrap: 'wrap' }}>
            {state.workspace.recentDirs.map(dir => (
              <button
                key={dir}
                type="button"
                class={`filter-chip mono ${dir === state.workspace.activeDir ? 'active' : ''}`}
                title={dir}
                onClick={() => {
                  setWsInput(dir)
                  void onRunAction('set_workspace', { projectDir: dir }, '工作区已切换')
                }}
              >
                {dir}
              </button>
            ))}
          </div>
        ) : null}
        <div style={{ marginTop: '10px' }}>
          {state.workspace.findings.length === 0 ? (
            <div class="row-card" style={{ marginBottom: '6px' }}><span class="row-sub">当前工作区无阻断或告警项</span></div>
          ) : findingView === 'table' ? (
            <div class="table-wrap" data-testid="ws-findings-table">
              <table class="data-table">
                <thead><tr><th>级别</th><th>规则</th><th>文件</th><th>说明</th></tr></thead>
                <tbody>
                  {pagedFindings.items.map((f, idx) => (
                    <tr key={`${f.ruleId}-${idx}`}>
                      <td><span class={`pill pill-${f.severity === 'block' ? 'error' : 'warn'}`}>{f.severity === 'block' ? '阻断' : '告警'}</span></td>
                      <td class="mono">{f.ruleId}</td>
                      <td class="mono">{f.file ?? '—'}</td>
                      <td class="cell-desc">{f.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list">
              {pagedFindings.items.map((f, idx) => (
                <div key={`${f.ruleId}-${idx}`} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span class={`pill pill-${f.severity === 'block' ? 'error' : 'warn'}`}>{f.severity === 'block' ? '阻断' : '告警'}</span>
                      <span class="mono">{f.ruleId}</span>
                    </div>
                    <div class="row-sub">{`${f.message}${f.file ? ` (${f.file})` : ''}`}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {state.workspace.findings.length > 0 ? (
            <PaginationBar
              page={pagedFindings.page}
              pageSize={pagedFindings.pageSize}
              total={pagedFindings.total}
              onPageChange={setFindingPage}
              onPageSizeChange={n => { setFindingPageSize(n); setFindingPage(1) }}
              pageSizeOptions={[12, 24, 48]}
              testId="ws-findings-pagination"
              unitLabel="条发现"
            />
          ) : null}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`版本检查与更新策略 (v${state.version})`}</h3>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('check_update', { channel, source }, '已完成远程版本检查')}>
            检查更新
          </button>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select class="select" style={{ width: '140px' }} value={channel} onChange={e => setChannel((e.target as HTMLSelectElement).value as 'stable' | 'beta')}>
            <option value="stable">稳定版 (stable)</option>
            <option value="beta">测试版 (beta)</option>
          </select>
          <select class="select" style={{ width: '160px' }} value={source} onChange={e => setSource((e.target as HTMLSelectElement).value as 'github-release' | 'npm')}>
            <option value="github-release">GitHub 发布源</option>
            <option value="npm">npm 仓库</option>
          </select>
          <label style={{ display: 'flex', gap: '4px', alignItems: 'center', fontSize: '12px' }}>
            <input type="checkbox" checked={autoCheck} onChange={e => setAutoCheck((e.target as HTMLInputElement).checked)} />自动检查
          </label>
          <label style={{ display: 'flex', gap: '4px', alignItems: 'center', fontSize: '12px' }}>
            <input type="checkbox" checked={autoApply} onChange={e => setAutoApply((e.target as HTMLInputElement).checked)} />自动应用
          </label>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('save_update_policy', { channel, source, autoCheck, autoApply }, '更新策略已保存')}>
            保存策略
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">GitHub Releases / 离线 .zip 插件安装</h3></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <input class="input" value={archivePath} placeholder="本地 .zip 压缩包路径" onInput={e => setArchivePath((e.target as HTMLInputElement).value)} />
          <input class="input mono" value={sha256} placeholder="可选 SHA256 校验值" onInput={e => setSha256((e.target as HTMLInputElement).value)} />
          <div class="toolbar">
            <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12px' }}>
              <input type="checkbox" checked={installAll} onChange={e => setInstallAll((e.target as HTMLInputElement).checked)} />同时安装全部支持宿主
            </label>
            <button type="button" class="btn btn-primary btn-sm" disabled={busy || !archivePath.trim()} onClick={() => void runOfflinePreview()}>
              校验并预览安装
            </button>
          </div>
        </div>
      </div>

      <Drawer
        open={Boolean(previewResult)}
        title="离线插件包校验结果"
        onClose={() => setPreviewResult(null)}
        footer={previewResult ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setPreviewResult(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void runOfflineInstall()}>确认离线安装</button>
          </>
        ) : null}
      >
        {previewResult ? (
          <div class="list">
            <div class="row-card"><span class="row-sub">包类型</span><span class="mono">{previewResult.archiveKind}</span></div>
            <div class="row-card"><span class="row-sub">目标宿主</span><span class="mono">{previewResult.targetAgents.join(', ')}</span></div>
            <div class="row-card"><span class="row-sub">SHA256</span><span class="mono">{previewResult.sha256}</span></div>
            <div class="row-card"><span class="row-sub">校验状态</span><span class="pill pill-ok">{previewResult.checksumVerified ? '通过' : '已计算'}</span></div>
          </div>
        ) : null}
      </Drawer>
    </div>
  )
}
