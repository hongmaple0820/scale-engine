import { useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import type { AgentLiveStatus, AppActionResponse, StudioAppState } from '../types'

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

/** 多平台插件子视图：支持无失焦实时搜索、筛选、一键同步及 Drawer 安全卸载预览。 */
export function AgentsSubView({ state, busy, onRunAction }: SubViewProps) {
  const [filter, setFilter] = useState<'all' | 'detected' | 'installed'>('all')
  const [search, setSearch] = useState('')
  const [uninstallPlan, setUninstallPlan] = useState<AppActionResponse['plan'] | null>(null)
  const [uninstallTarget, setUninstallTarget] = useState<string | null>(null)
  const [purgeCustom, setPurgeCustom] = useState(false)

  const q = search.trim().toLowerCase()
  const filtered = state.agents.filter((a) => {
    if (filter === 'detected' && !a.detected) return false
    if (filter === 'installed' && !a.installed) return false
    if (!q) return true
    return `${a.id} ${a.displayName} ${a.globalRulePath} ${a.uiPanelLabel}`.toLowerCase().includes(q)
  })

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

  return (
    <>
      <div class="toolbar">
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div class="seg">
            {([
              ['all', '全部'],
              ['detected', '已检出'],
              ['installed', '已接入'],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" class="seg-btn" data-active={filter === id ? 'true' : 'false'} onClick={() => setFilter(id)}>
                {label}
              </button>
            ))}
          </div>
          <input
            class="input"
            style={{ width: '210px' }}
            placeholder="搜索宿主名称或路径…"
            value={search}
            onInput={e => setSearch((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="row-actions">
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('sync_agents', {}, '已同步全部已检出宿主')}>
            同步已检出宿主
          </button>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('sync_agents', { all: true }, '已同步 23 类宿主')}>
            同步全部 23 宿主
          </button>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`宿主平台矩阵 (${filtered.length}/${state.agents.length})`}</h3>
        </div>
        <div class="list">
          {filtered.map(agent => (
            <div key={agent.id} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span>{agent.displayName}</span>
                  <span class={`pill pill-${agent.installed ? 'ok' : agent.detected ? 'warn' : 'neutral'}`}>
                    {agent.installed ? '已接入' : agent.detected ? '已检出未同步' : '未检出'}
                  </span>
                  {capabilityText(agent).map(tag => <span key={tag} class="pill pill-accent">{tag}</span>)}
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
          ))}
        </div>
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
    <div class="list" style={{ gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">业务项目工作区与增量扫描</h3>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('scan_workspace', {}, '已完成工作区增量门禁扫描')}>
            增量门禁扫描
          </button>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <input class="input" style={{ flex: 1, minWidth: '220px' }} value={wsInput} placeholder="例如 F:\\maple\\my-project" onInput={e => setWsInput((e.target as HTMLInputElement).value)} />
          <button type="button" class="btn btn-primary btn-sm" disabled={busy} onClick={() => void onRunAction('set_workspace', { projectDir: wsInput.trim() }, '工作区已绑定并扫描')}>
            绑定并扫描
          </button>
        </div>
        {state.workspace.recentDirs.length > 0 ? (
          <div class="row-actions" style={{ marginTop: '8px' }}>
            {state.workspace.recentDirs.map(dir => (
              <button
                key={dir}
                type="button"
                class={`btn btn-sm ${dir === state.workspace.activeDir ? 'btn-primary' : 'btn-ghost'}`}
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
        <div class="list" style={{ marginTop: '10px' }}>
          {state.workspace.findings.length === 0 ? (
            <div class="row-card"><span class="row-sub">当前工作区增量门禁无阻断或告警</span></div>
          ) : state.workspace.findings.map((f, idx) => (
            <div key={`${f.ruleId}-${idx}`} class="row-card">
              <div class="row-main">
                <div class="row-title">
                  <span class={`pill pill-${f.severity === 'block' ? 'error' : 'warn'}`}>{f.severity}</span>
                  <span class="mono">{f.ruleId}</span>
                </div>
                <div class="row-sub">{`${f.message}${f.file ? ` (${f.file})` : ''}`}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`版本检查与更新策略 (v${state.version} · ${state.installMode})`}</h3>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRunAction('check_update', { channel, source }, '已完成远程版本检查')}>
            立即检查更新
          </button>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          <select class="select" style={{ width: '130px' }} value={channel} onChange={e => setChannel((e.target as HTMLSelectElement).value as 'stable' | 'beta')}>
            <option value="stable">stable</option>
            <option value="beta">beta</option>
          </select>
          <select class="select" style={{ width: '160px' }} value={source} onChange={e => setSource((e.target as HTMLSelectElement).value as 'github-release' | 'npm')}>
            <option value="github-release">github-release</option>
            <option value="npm">npm</option>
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
