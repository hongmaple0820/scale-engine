import { useMemo, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { PaginationBar } from '../components/PaginationBar'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readPageSizePref, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AgentControlSessionSummary,
  AgentHostId,
  AppActionResponse,
  FeishuRouteItem,
  HostDiscoverySnapshot,
  IntegrationsSubTab,
  StudioAppState,
} from '../types'

interface IntegrationsViewProps {
  state: StudioAppState
  subTab: IntegrationsSubTab
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

/** 通道集成领域完全体：Agent 控制会话队列、消息收发、飞书路由配置与一键连通自愈。 */
export function IntegrationsView({ state, subTab, busy, onRunAction }: IntegrationsViewProps) {
  if (subTab === 'channels') {
    return <ChannelsSubView state={state} busy={busy} onRunAction={onRunAction} />
  }
  return <SessionsSubView state={state} busy={busy} onRunAction={onRunAction} />
}

interface SubProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}

function HostSessionsIsolationCard({
  hostDiscovery,
  busy,
  onRunAction,
}: {
  hostDiscovery?: HostDiscoverySnapshot
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
}) {
  const hosts = (hostDiscovery?.hosts ?? []).filter(h => h.detected || h.sessionCount > 0 || h.workspaceCount > 0)
  const [selectedHost, setSelectedHost] = useState<AgentHostId | ''>('')
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.host-sessions', ['grid', 'list', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => readPageSizePref('scale.pageSize.host-sessions', 8))

  const activeGroup = hosts.find(h => h.hostId === selectedHost)
    ?? hosts.find(h => h.isCurrentHost)
    ?? hosts[0]

  const filteredSessions = useMemo(() => {
    const raw = activeGroup?.sessions ?? []
    const q = search.trim().toLowerCase()
    if (!q) return raw
    return raw.filter(s => `${s.title} ${s.workspacePath ?? ''} ${s.model ?? ''} ${s.id}`.toLowerCase().includes(q))
  }, [activeGroup?.sessions, search])

  const pagedSessions = useMemo(() => paginateItems(filteredSessions, page, pageSize), [filteredSessions, page, pageSize])

  return (
    <div class="card" style={{ paddingBottom: '6px' }} data-testid="host-sessions-isolation-card">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <h3 class="card-title">各宿主原生会话</h3>
          <span class="row-sub num">{`共 ${hostDiscovery?.totalSessions ?? 0} 会话 · ${hostDiscovery?.activeSessions ?? 0} 活跃`}</span>
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap' }}>
          <input
            class="input"
            style={{ width: '180px' }}
            placeholder="搜索会话标题或目录…"
            value={search}
            onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }}
          />
          <ViewModeToggle
            value={viewMode}
            onChange={m => { setViewMode(m); saveViewPref('scale.view.host-sessions', m) }}
            testId="host-sessions-view-toggle"
          />
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() => void onRunAction('scan_host_workspaces', {}, '已刷新各宿主会话与工作区列表')}
          >
            刷新
          </button>
        </div>
      </div>
      {hosts.length === 0 ? (
        <div class="row-sub" style={{ paddingBottom: '8px' }}>暂未探测到本机宿主会话目录</div>
      ) : (
        <>
          <div class="host-filter-bar" style={{ marginBottom: '10px' }}>
            {hosts.map(g => (
              <button
                key={g.hostId}
                type="button"
                class={`host-pill ${activeGroup?.hostId === g.hostId ? 'active' : ''}`}
                data-testid={`integrations-host-tab-${g.hostId}`}
                onClick={() => { setSelectedHost(g.hostId); setPage(1) }}
              >
                <span>{g.displayName}</span>
                <span class="num">{`${g.sessionCount} 会话 / ${g.workspaceCount} 项目`}</span>
                {g.isCurrentHost ? <span class="dot dot-ok" title="当前宿主" /> : null}
              </button>
            ))}
          </div>

          {pagedSessions.items.length === 0 ? (
            <div class="row-card" style={{ marginBottom: '6px' }}>
              <span class="row-sub">
                {search.trim()
                  ? `未找到匹配「${search}」的会话`
                  : `${activeGroup?.displayName ?? '当前宿主'} 共发现 ${activeGroup?.workspaceCount ?? 0} 个工作区，暂无近期会话`}
              </span>
            </div>
          ) : viewMode === 'grid' ? (
            <div class="item-grid" data-testid="host-sessions-grid-view">
              {pagedSessions.items.map(s => (
                <div key={s.id} class="item-card">
                  <div>
                    <div class="item-card-head">
                      <span class="item-card-title">{s.title}</span>
                      {s.active ? <span class="pill pill-ok">活跃</span> : null}
                    </div>
                    {s.model ? <div class="row-sub mono" style={{ marginTop: '4px' }}>{s.model}</div> : null}
                    <div class="item-card-desc mono" style={{ marginTop: '4px' }} title={s.workspacePath ?? s.id}>{s.workspacePath ?? s.id}</div>
                  </div>
                  <div class="item-card-foot">
                    <span class="row-sub">{s.workspaceName ?? activeGroup?.displayName ?? ''}</span>
                    {s.workspacePath ? (
                      <button
                        type="button"
                        class="btn btn-soft btn-sm"
                        disabled={busy}
                        onClick={() => void onRunAction('register_workspace', { projectDir: s.workspacePath, name: s.workspaceName, activate: true }, `已切换至 ${s.workspaceName ?? s.workspacePath}`)}
                      >
                        切换工作区
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : viewMode === 'table' ? (
            <div class="table-wrap" data-testid="host-sessions-table-view">
              <table class="data-table">
                <thead>
                  <tr><th>会话标题</th><th>状态</th><th>模型</th><th>工作区目录</th><th style={{ textAlign: 'right' }}>操作</th></tr>
                </thead>
                <tbody>
                  {pagedSessions.items.map(s => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>{s.title}</td>
                      <td>{s.active ? <span class="pill pill-ok">活跃</span> : <span class="row-sub">历史</span>}</td>
                      <td class="mono">{s.model ?? '—'}</td>
                      <td class="cell-desc mono" title={s.workspacePath ?? s.id}>{s.workspacePath ?? s.id}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {s.workspacePath ? (
                          <button
                            type="button"
                            class="btn btn-soft btn-sm"
                            disabled={busy}
                            onClick={() => void onRunAction('register_workspace', { projectDir: s.workspacePath, name: s.workspaceName, activate: true }, `已切换至 ${s.workspaceName ?? s.workspacePath}`)}
                          >
                            切换工作区
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div class="list" data-testid="host-sessions-list-view">
              {pagedSessions.items.map(s => (
                <div key={s.id} class="row-card">
                  <div class="row-main">
                    <div class="row-title">
                      <span>{s.title}</span>
                      {s.active ? <span class="pill pill-ok">活跃</span> : null}
                      {s.model ? <span class="row-sub mono">{s.model}</span> : null}
                    </div>
                    <div class="row-sub mono">{s.workspacePath ?? s.id}</div>
                  </div>
                  <div class="row-actions">
                    {s.workspacePath ? (
                      <button
                        type="button"
                        class="btn btn-soft btn-sm"
                        disabled={busy}
                        onClick={() => void onRunAction('register_workspace', { projectDir: s.workspacePath, name: s.workspaceName, activate: true }, `已切换至 ${s.workspaceName ?? s.workspacePath}`)}
                      >
                        切换工作区
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}

          {filteredSessions.length > 0 ? (
            <PaginationBar
              page={pagedSessions.page}
              pageSize={pagedSessions.pageSize}
              total={pagedSessions.total}
              onPageChange={setPage}
              onPageSizeChange={n => { setPageSize(n); setPage(1); saveViewPref('scale.pageSize.host-sessions', String(n)) }}
              pageSizeOptions={[8, 16, 32]}
              testId="host-sessions-pagination"
              unitLabel="条会话"
            />
          ) : null}
        </>
      )}
    </div>
  )
}

function SessionsSubView({ state, busy, onRunAction }: SubProps) {
  const ig = state.integrations
  const [selectedId, setSelectedId] = useState(ig.sessions[0]?.sessionId ?? 'default')
  const [msgText, setMsgText] = useState('')
  const [dryRun, setDryRun] = useState(true)
  const [editing, setEditing] = useState<AgentControlSessionSummary | null>(null)
  const [editName, setEditName] = useState('')
  const [editPlatform, setEditPlatform] = useState('codex')
  const [editModel, setEditModel] = useState('')
  const [editMode, setEditMode] = useState<'dry-run' | 'interactive' | 'live-guarded'>('dry-run')
  const [editExec, setEditExec] = useState(false)
  const [msgViewMode, setMsgViewMode] = useState<ViewMode>(() => readViewPref('scale.view.session-messages', ['list', 'table'] as const, 'list'))
  const [msgPage, setMsgPage] = useState(1)
  const [msgPageSize, setMsgPageSize] = useState(12)

  const activeSession = ig.sessions.find(s => s.sessionId === selectedId) ?? ig.sessions[0]
  const activeSessionId = activeSession?.sessionId ?? 'default'
  const pagedMessages = useMemo(() => paginateItems(ig.recentMessages, msgPage, msgPageSize), [ig.recentMessages, msgPage, msgPageSize])

  const openEdit = (session: AgentControlSessionSummary) => {
    setEditName(session.name)
    setEditPlatform(session.platformId)
    setEditModel(session.modelId)
    setEditMode(session.mode)
    setEditExec(Boolean(session.localExecutor))
    setEditing(session)
  }

  const saveSession = async () => {
    if (!editing) return
    const id = editing.sessionId
    setEditing(null)
    await onRunAction('save_control_session', {
      sessionId: id,
      title: editName.trim() || id,
      platformId: editPlatform,
      modelId: editModel,
      mode: editMode,
      localExecutor: editExec,
    }, `会话 ${id} 已保存`)
  }

  const sendMsg = async () => {
    if (!msgText.trim()) return
    const text = msgText.trim()
    setMsgText('')
    await onRunAction('send_control_message', {
      sessionId: activeSessionId,
      text,
      dryRun,
    }, dryRun ? '已生成干跑预览消息' : '指令已写入控制队列')
  }

  return (
    <>
      <HostSessionsIsolationCard hostDiscovery={state.workspace.hostDiscovery} busy={busy} onRunAction={onRunAction} />
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`Agent 控制会话 (${ig.sessions.length})`}</h3>
          {activeSession ? (
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => openEdit(activeSession)}>
              编辑当前会话
            </button>
          ) : null}
        </div>
        <div class="list">
          {ig.sessions.length === 0 ? (
            <div class="row-card">
              <span class="row-sub">暂无控制会话，可前往「飞书与外部通道」执行一键通道自愈初始化默认会话</span>
            </div>
          ) : ig.sessions.map(s => (
            <div key={s.sessionId} class="row-card" style={{ borderColor: s.sessionId === activeSessionId ? 'var(--accent)' : undefined }}>
              <div class="row-main">
                <div class="row-title">
                  <span>{s.name}</span>
                  <span class={`pill pill-${s.status === 'ready' ? 'ok' : 'warn'}`}>{s.mode === 'dry-run' ? '干跑模式' : s.mode === 'live-guarded' ? '护栏直连' : '交互模式'}</span>
                  <span class="row-sub mono">{`${s.platformId} · ${s.modelId}`}</span>
                </div>
                <div class="row-sub num">{`待处理 ${s.pendingCount} / 总消息 ${s.messageCount}`}</div>
              </div>
              <div class="row-actions">
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => setSelectedId(s.sessionId)}>选择</button>
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => openEdit(s)}>配置</button>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div class="card" style={{ paddingBottom: '6px' }}>
        <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
          <h3 class="card-title">{`队列指令与消息记录 · ${activeSessionId} (${ig.recentMessages.length})`}</h3>
          <ViewModeToggle
            value={msgViewMode}
            modes={['list', 'table']}
            onChange={m => { setMsgViewMode(m); saveViewPref('scale.view.session-messages', m) }}
            testId="session-messages-view-toggle"
          />
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
          <input class="input" style={{ flex: 1, minWidth: '220px' }} value={msgText} placeholder="向受控 Agent 队列下发任务指令…" onInput={e => setMsgText((e.target as HTMLInputElement).value)} />
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px' }}>
            <input type="checkbox" checked={dryRun} onChange={e => setDryRun((e.target as HTMLInputElement).checked)} />干跑预览
          </label>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy || !msgText.trim()} onClick={() => void sendMsg()}>发送</button>
        </div>
        {pagedMessages.items.length === 0 ? (
          <div class="row-card" style={{ marginBottom: '6px' }}><span class="row-sub">暂无会话消息记录</span></div>
        ) : msgViewMode === 'table' ? (
          <div class="table-wrap" data-testid="session-messages-table-view">
            <table class="data-table">
              <thead><tr><th>方向</th><th>状态</th><th>内容</th><th>时间</th></tr></thead>
              <tbody>
                {pagedMessages.items.map(m => (
                  <tr key={m.id}>
                    <td class="row-sub">{m.direction === 'inbound' ? '入站' : '出站'}</td>
                    <td><span class={`pill pill-${m.status === 'completed' || m.status === 'delivered' ? 'ok' : 'accent'}`}>{m.status}</span></td>
                    <td class="cell-desc" title={m.text}>{m.text}</td>
                    <td class="mono num">{new Date(m.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div class="list" data-testid="session-messages-list-view">
            {pagedMessages.items.map(m => (
              <div key={m.id} class="row-card">
                <div class="row-main">
                  <div class="row-title">
                    <span class="meta-kind">{m.direction === 'inbound' ? '入站' : '出站'}</span>
                    <span class={`pill pill-${m.status === 'completed' || m.status === 'delivered' ? 'ok' : 'accent'}`}>{m.status}</span>
                    <span class="row-sub num">{new Date(m.createdAt).toLocaleString()}</span>
                  </div>
                  <div class="row-sub">{m.text}</div>
                </div>
              </div>
            ))}
          </div>
        )}
        {ig.recentMessages.length > 0 ? (
          <PaginationBar
            page={pagedMessages.page}
            pageSize={pagedMessages.pageSize}
            total={pagedMessages.total}
            onPageChange={setMsgPage}
            onPageSizeChange={n => { setMsgPageSize(n); setMsgPage(1) }}
            pageSizeOptions={[12, 24, 48]}
            testId="session-messages-pagination"
            unitLabel="条消息"
          />
        ) : null}
      </div>

      <Drawer
        open={Boolean(editing)}
        title={`编辑控制会话 · ${editing?.sessionId ?? ''}`}
        onClose={() => setEditing(null)}
        footer={editing ? (
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditing(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void saveSession()}>保存配置</button>
          </>
        ) : null}
      >
        {editing ? (
          <>
            <div class="field"><span class="field-label">会话名称</span><input class="input" value={editName} onInput={e => setEditName((e.target as HTMLInputElement).value)} /></div>
            <div class="field"><span class="field-label">目标宿主平台 ID</span><input class="input mono" value={editPlatform} onInput={e => setEditPlatform((e.target as HTMLInputElement).value)} /></div>
            <div class="field">
              <span class="field-label">模型选项</span>
              <select class="select" value={editModel} onChange={e => setEditModel((e.target as HTMLSelectElement).value)}>
                {ig.modelOptions.map(m => <option key={m.id} value={m.id}>{`${m.label} (${m.provider})`}</option>)}
              </select>
            </div>
            <div class="field">
              <span class="field-label">运行模式</span>
              <select class="select" value={editMode} onChange={e => setEditMode((e.target as HTMLSelectElement).value as 'dry-run' | 'interactive' | 'live-guarded')}>
                <option value="dry-run">dry-run</option>
                <option value="interactive">interactive</option>
                <option value="live-guarded">live-guarded</option>
              </select>
            </div>
            <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12px' }}>
              <input type="checkbox" checked={editExec} onChange={e => setEditExec((e.target as HTMLInputElement).checked)} />启用本地执行器
            </label>
          </>
        ) : null}
      </Drawer>
    </>
  )
}

function ChannelsSubView({ state, busy, onRunAction }: SubProps) {
  const ig = state.integrations
  const [editingRoute, setEditingRoute] = useState<FeishuRouteItem | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [targetType, setTargetType] = useState<'chat' | 'user'>('chat')
  const [targetId, setTargetId] = useState('')
  const [targetLabel, setTargetLabel] = useState('')
  const [prefix, setPrefix] = useState('/scale')

  const openRouteDrawer = (route?: FeishuRouteItem) => {
    const r = route ?? {
      routeId: 'default',
      enabled: true,
      configured: false,
      agentPlatformId: 'codex',
      agentSessionId: 'default',
      targetType: 'chat' as const,
      targetId: '',
      targetLabel: '',
      commandPrefix: '/scale',
    }
    setEnabled(r.enabled)
    setTargetType(r.targetType)
    setTargetId(r.targetId)
    setTargetLabel(r.targetLabel)
    setPrefix(r.commandPrefix)
    setEditingRoute(r)
  }

  const saveRoute = async () => {
    if (!editingRoute) return
    setEditingRoute(null)
    await onRunAction('save_feishu_route', {
      enabled,
      platformId: editingRoute.agentPlatformId,
      sessionId: editingRoute.agentSessionId,
      targetType,
      targetId: targetId.trim(),
      targetLabel: targetLabel.trim(),
      commandPrefix: prefix.trim() || '/scale',
    }, '飞书路由配置已保存')
  }

  return (
    <>
      <div class="hero">
        <div class="hero-left">
          <div>
            <div class="row-title">
              <span>飞书与桥接连通性状态</span>
              <span class={`pill pill-${ig.feishuReadiness.ready ? 'ok' : 'warn'}`}>
                {ig.feishuReadiness.ready ? '已就绪' : '待配置 / 自愈'}
              </span>
            </div>
            <div class="row-sub" style={{ marginTop: '4px' }}>
              {ig.feishuReadiness.ready ? '飞书实时事件与控制面链路全部打通' : ig.feishuReadiness.blockers.join(' · ')}
            </div>
          </div>
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" onClick={() => openRouteDrawer(ig.feishuRoutes[0])}>配置飞书路由</button>
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('heal_integrations', {}, '通道目录与默认配置自愈完成')}>
            一键通道自愈
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">通道体检清单</h3></div>
        <div class="list">
          {ig.checks.map(chk => (
            <div key={chk.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`dot dot-${chk.status}`} />
                  <span>{chk.title}</span>
                </div>
                <div class="row-sub">{chk.summary}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">{`飞书路由 (${ig.feishuRoutes.length}) 与 AgentOS Bridges (${ig.bridges.length})`}</h3></div>
        <div class="list">
          {ig.feishuRoutes.map(r => (
            <div key={r.routeId} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class="mono">{r.routeId}</span>
                  <span class={`pill pill-${r.enabled && r.configured ? 'ok' : 'neutral'}`}>{r.enabled && r.configured ? '已启用' : '未配置/停用'}</span>
                </div>
                <div class="row-sub mono">{`${r.targetType}:${r.targetId || '(未填写)'} · 前缀 ${r.commandPrefix}`}</div>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" onClick={() => openRouteDrawer(r)}>编辑路由</button>
            </div>
          ))}
          {ig.bridges.map(b => (
            <div key={b.bridgeId} class="row-card">
              <div class="row-main">
                <div class="row-title"><span class="mono">{b.name}</span><span class="pill pill-accent">{b.kind}</span><span class="pill pill-neutral">{b.status}</span></div>
                <div class="row-sub mono">{b.endpoint || b.bridgeId}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <Drawer
        open={Boolean(editingRoute)}
        title="配置飞书消息路由"
        onClose={() => setEditingRoute(null)}
        footer={(
          <>
            <button type="button" class="btn btn-ghost" onClick={() => setEditingRoute(null)}>取消</button>
            <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void saveRoute()}>保存路由</button>
          </>
        )}
      >
        <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '12px', marginBottom: '10px' }}>
          <input type="checkbox" checked={enabled} onChange={e => setEnabled((e.target as HTMLInputElement).checked)} />启用此飞书路由
        </label>
        <div class="field">
          <span class="field-label">目标类型</span>
          <select class="select" value={targetType} onChange={e => setTargetType((e.target as HTMLSelectElement).value as 'chat' | 'user')}>
            <option value="chat">chat（群聊）</option>
            <option value="user">user（私聊）</option>
          </select>
        </div>
        <div class="field"><span class="field-label">目标 ID（chat_id / open_id）</span><input class="input mono" value={targetId} onInput={e => setTargetId((e.target as HTMLInputElement).value)} /></div>
        <div class="field"><span class="field-label">展示名称</span><input class="input" value={targetLabel} onInput={e => setTargetLabel((e.target as HTMLInputElement).value)} /></div>
        <div class="field"><span class="field-label">命令触发前缀</span><input class="input mono" value={prefix} onInput={e => setPrefix((e.target as HTMLInputElement).value)} /></div>
      </Drawer>
    </>
  )
}
