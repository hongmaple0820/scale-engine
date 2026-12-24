import { useEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import {
  CLOUD_SYNC_DEFAULT_DOMAINS,
  CLOUD_SYNC_DOMAIN_CATALOG,
  type AppActionResponse,
  type CloudSyncDiffPreview,
  type CloudSyncDomainId,
  type CloudSyncPortablePack,
  type CloudSyncProvider,
  type CloudSyncStatusSnapshot,
  type StudioAppState,
} from '../types'

interface CloudSyncViewProps {
  state: StudioAppState
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function buildFallbackSnapshot(): CloudSyncStatusSnapshot {
  return {
    config: {
      schemaVersion: 1,
      provider: 'none',
      enabled: false,
      e2eeEnabled: true,
      autoSyncOnChange: false,
      domains: { ...CLOUD_SYNC_DEFAULT_DOMAINS },
    },
    credentials: {
      hasWebdavCredentials: false,
      hasS3Credentials: false,
      hasGitToken: false,
      hasE2eePassphrase: false,
    },
    domains: CLOUD_SYNC_DOMAIN_CATALOG.map(d => ({ ...d, itemCount: 0 })),
    detectedTargets: [],
    pendingConflicts: [],
    snapshots: [],
    deviceId: 'local',
    deviceName: '本机',
  }
}

const PROVIDER_LABELS: Record<CloudSyncProvider, string> = {
  none: '未启用',
  folder: '本地同步盘 (OneDrive / iCloud / 坚果云)',
  webdav: 'WebDAV (坚果云 / Nextcloud / NAS)',
  s3: 'S3 / Cloudflare R2 / OSS 对象存储',
  git: 'Git 私有仓库 (GitHub / Gitee)',
}

/** Zero-Config Multi-Device Cloud Sync View (inspired by Memloom). */
export function CloudSyncView({ state, busy, onRunAction, onToast }: CloudSyncViewProps) {
  const snap = state.cloudSync ?? buildFallbackSnapshot()
  const cfg = snap.config

  const [provider, setProvider] = useState<CloudSyncProvider>(cfg.provider)
  const [folderPath, setFolderPath] = useState(cfg.folderPath ?? '')
  const [endpoint, setEndpoint] = useState(cfg.endpoint ?? '')
  const [bucket, setBucket] = useState(cfg.bucket ?? '')
  const [region, setRegion] = useState(cfg.region ?? 'auto')
  const [remoteUrl, setRemoteUrl] = useState(cfg.remoteUrl ?? '')
  const [branch, setBranch] = useState(cfg.branch ?? 'main')
  const [e2eeEnabled, setE2eeEnabled] = useState(cfg.e2eeEnabled)
  const [autoSyncOnChange, setAutoSyncOnChange] = useState(Boolean(cfg.autoSyncOnChange))
  const [domains, setDomains] = useState<Record<CloudSyncDomainId, boolean>>({ ...CLOUD_SYNC_DEFAULT_DOMAINS, ...cfg.domains })
  const [credUser, setCredUser] = useState('')
  const [credPass, setCredPass] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [diffPreview, setDiffPreview] = useState<CloudSyncDiffPreview | null>(null)
  const [packText, setPackText] = useState('')
  const [packOpen, setPackOpen] = useState(false)
  const [runningKey, setRunningKey] = useState<string | null>(null)
  const dirtyRef = useRef(false)

  useEffect(() => {
    if (dirtyRef.current) return
    setProvider(cfg.provider)
    setFolderPath(cfg.folderPath ?? '')
    setEndpoint(cfg.endpoint ?? '')
    setBucket(cfg.bucket ?? '')
    setRegion(cfg.region ?? 'auto')
    setRemoteUrl(cfg.remoteUrl ?? '')
    setBranch(cfg.branch ?? 'main')
    setE2eeEnabled(cfg.e2eeEnabled)
    setAutoSyncOnChange(Boolean(cfg.autoSyncOnChange))
    setDomains({ ...CLOUD_SYNC_DEFAULT_DOMAINS, ...cfg.domains })
  }, [
    cfg.provider,
    cfg.folderPath,
    cfg.endpoint,
    cfg.bucket,
    cfg.region,
    cfg.remoteUrl,
    cfg.branch,
    cfg.e2eeEnabled,
    cfg.autoSyncOnChange,
    cfg.lastSyncedAt,
  ])

  const runLocal = async (key: string, fn: () => Promise<void>) => {
    setRunningKey(key)
    try { await fn() } finally { setRunningKey(null) }
  }

  const handleSave = () => void runLocal('save', async () => {
    const credentials: Record<string, string> = {}
    if (provider === 'webdav') {
      if (credUser.trim()) credentials.webdavUsername = credUser.trim()
      if (credPass.trim()) credentials.webdavPassword = credPass.trim()
    } else if (provider === 's3') {
      if (credUser.trim()) credentials.s3AccessKeyId = credUser.trim()
      if (credPass.trim()) credentials.s3SecretAccessKey = credPass.trim()
    } else if (provider === 'git' && credPass.trim()) {
      credentials.gitToken = credPass.trim()
    }
    if (passphrase.trim()) credentials.e2eePassphrase = passphrase.trim()

    const res = await onRunAction('cloud_sync_save_config', {
      config: {
        provider,
        enabled: provider !== 'none',
        folderPath: provider === 'folder' ? folderPath.trim() : undefined,
        endpoint: provider === 'webdav' || provider === 's3' ? endpoint.trim() : undefined,
        bucket: provider === 's3' ? bucket.trim() : undefined,
        region: provider === 's3' ? region.trim() || 'auto' : undefined,
        remoteUrl: provider === 'git' ? remoteUrl.trim() : undefined,
        branch: provider === 'git' ? branch.trim() || 'main' : undefined,
        e2eeEnabled,
        autoSyncOnChange,
        domains,
        ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
      },
    }, '云同步配置已保存（凭据已加密入本机 Vault）')
    if (res.ok !== false) {
      dirtyRef.current = false
      setCredUser('')
      setCredPass('')
      setPassphrase('')
    }
  })

  const handleQuickSetup = (targetId: string) => void runLocal(`quick-${targetId}`, async () => {
    const res = await onRunAction('cloud_sync_quick_setup', { targetId }, '已一键启用云同步并完成连通校验')
    const nextCfg = res.cloudSync?.config
    if (nextCfg) {
      dirtyRef.current = false
      setProvider(nextCfg.provider)
      if (nextCfg.folderPath) setFolderPath(nextCfg.folderPath)
      if (nextCfg.endpoint) setEndpoint(nextCfg.endpoint)
      if (nextCfg.bucket) setBucket(nextCfg.bucket)
      if (nextCfg.remoteUrl) setRemoteUrl(nextCfg.remoteUrl)
      if (nextCfg.branch) setBranch(nextCfg.branch)
    }
  })

  const handleTest = () => void runLocal('test', async () => {
    const res = await onRunAction('cloud_sync_test', {})
    const tr = res.testResult as { ok?: boolean; detail?: string } | undefined
    onToast(tr?.detail || res.error || (res.ok ? '连接正常' : '连接失败'), res.ok ? 'ok' : 'error')
  })

  const handleDiff = () => void runLocal('diff', async () => {
    const res = await onRunAction('cloud_sync_check_diff', {})
    const dp = res.diffPreview as CloudSyncDiffPreview | undefined
    if (dp) {
      setDiffPreview(dp)
      if (dp.ok) {
        onToast(`差异预览：远端新增 ${dp.remoteOnlyCount} · 本地新增 ${dp.localOnlyCount} · 冲突 ${dp.trueConflictsCount}`)
      }
    }
  })

  const handleSync = (direction: 'both' | 'push' | 'pull') => void runLocal(`sync-${direction}`, async () => {
    const res = await onRunAction('cloud_sync_run', { direction })
    const rep = res.syncReport as { summaryMessage?: string; conflictsCount?: number } | undefined
    if (rep?.summaryMessage) {
      onToast(rep.summaryMessage, (rep.conflictsCount ?? 0) > 0 ? 'ok' : 'ok')
    }
    setDiffPreview(null)
  })

  const handleExportPack = () => void runLocal('export', async () => {
    const res = await onRunAction('cloud_sync_export_pack', {})
    const pack = res.pack as CloudSyncPortablePack | undefined
    if (pack) {
      const json = JSON.stringify(pack, null, 2)
      setPackText(json)
      setPackOpen(true)
      try {
        const blob = new Blob([json], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = `scale-sync-pack-${new Date().toISOString().slice(0, 10)}.json`
        a.click()
        URL.revokeObjectURL(url)
      } catch { /* clipboard/textarea fallback ready */ }
      onToast(pack.encrypted ? '已导出端到端加密迁移包' : '已导出离线迁移包')
    }
  })

  const handleImportPack = () => void runLocal('import', async () => {
    try {
      const parsed = JSON.parse(packText.trim()) as CloudSyncPortablePack
      const res = await onRunAction('cloud_sync_import_pack', { pack: parsed, passphrase: passphrase.trim() || undefined })
      const ir = res.importResult as { ok?: boolean; imported?: number } | undefined
      if (ir?.ok) {
        onToast(`已导入 ${ir.imported ?? 0} 项配置（已自动创建回滚快照）`)
        setPackText('')
      }
    } catch {
      onToast('迁移包 JSON 格式无效，请检查内容', 'error')
    }
  })

  const enabledDomainCount = Object.values(domains).filter(Boolean).length

  return (
    <div data-testid="cloud-sync-view" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div class="card">
        <div class="card-head">
          <div>
            <div class="row-title">
              <Icon name={cfg.enabled ? 'cloud' : 'cloudOff'} size={16} />
              <h3 class="card-title">多设备零配置云同步</h3>
              <span class={`pill ${cfg.enabled ? 'pill-ok' : 'pill-neutral'}`}>
                {cfg.enabled ? `已启用 · ${cfg.provider.toUpperCase()}` : '未启用'}
              </span>
              {cfg.e2eeEnabled ? (
                <span class="pill pill-accent">
                  <Icon name="lock" size={11} /><span> E2EE 端到端加密</span>
                </span>
              ) : null}
            </div>
            <div class="row-sub" style={{ marginTop: '3px' }}>
              {`当前设备: ${snap.deviceName} (${snap.deviceId}) · 上次同步: ${cfg.lastSyncedAt ? cfg.lastSyncedAt.slice(0, 19).replace('T', ' ') : '尚未同步'}${cfg.lastSyncSummary ? ` · ${cfg.lastSyncSummary}` : ''}`}
            </div>
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <button type="button" class="btn btn-soft btn-sm" data-testid="sync-export-pack-btn" disabled={busy || Boolean(runningKey)} onClick={handleExportPack}>
              <Icon name="download" size={12} /><span>导出迁移包</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setPackOpen(v => !v)}>
              <Icon name="upload" size={12} /><span>{packOpen ? '收起迁移包' : '导入迁移包'}</span>
            </button>
          </div>
        </div>

        {snap.detectedTargets.length > 0 ? (
          <div style={{ marginTop: '8px' }}>
            <div class="field-label" style={{ marginBottom: '6px' }}>自动发现</div>
            <div class="sync-quick-grid">
              {snap.detectedTargets.map(target => (
                <div key={target.id} class="sync-domain-card">
                  <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                    <strong style={{ fontSize: '12.5px' }}>{target.label}</strong>
                    <span class="pill pill-accent">{target.source === 'memloom-reuse' ? '复用' : '推荐'}</span>
                  </div>
                  <div class="row-sub" style={{ wordBreak: 'break-all' }}>{target.detail}</div>
                  <button
                    type="button"
                    class="btn btn-primary btn-sm"
                    disabled={Boolean(runningKey)}
                    onClick={() => handleQuickSetup(target.id)}
                  >
                    {runningKey === `quick-${target.id}` ? '配置中…' : '一键启用'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">{`同步范围 (${enabledDomainCount}/${snap.domains.length} 项已选)`}</h3>
          <span class="meta-kind">轻量配置 + E2EE Vault</span>
        </div>
        <div class="sync-domain-grid">
          {snap.domains.map(d => {
            const on = Boolean(domains[d.id])
            return (
              <div key={d.id} class={`sync-domain-card ${on ? 'enabled' : ''}`} data-testid={`sync-domain-${d.id}`}>
                <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                  <div class="row-title" style={{ fontSize: '12.5px' }}>
                    <span>{d.label}</span>
                    {d.requiresE2ee ? <span class="pill pill-warn">需 E2EE</span> : null}
                  </div>
                  <Switch
                    checked={on}
                    label=""
                    onChange={() => {
                      dirtyRef.current = true
                      setDomains(prev => {
                        const nextVal = !prev[d.id]
                        if (d.requiresE2ee && nextVal && !e2eeEnabled) setE2eeEnabled(true)
                        return { ...prev, [d.id]: nextVal }
                      })
                    }}
                  />
                </div>
                <div class="row-sub">{d.description}</div>
                <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                  <span class="pill pill-neutral">{d.scopeHint === 'global' ? '全局' : d.scopeHint === 'project' ? '当前项目' : '加密凭据库'}</span>
                  <span class="mono num">{`${d.itemCount} 项`}</span>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">云端通道与端到端加密</h3>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => { dirtyRef.current = true; setProvider('webdav'); setEndpoint('https://dav.jianguoyun.com/dav/') }}>坚果云预设</button>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => { dirtyRef.current = true; setProvider('s3'); setRegion('auto') }}>Cloudflare R2 预设</button>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => { dirtyRef.current = true; setProvider('git'); setBranch('main') }}>Git 私有仓预设</button>
          </div>
        </div>

        <div class="settings-form-grid">
          <div class="field-group">
            <label class="field-label">同步方式</label>
            <select class="select" data-testid="sync-provider-select" value={provider} onChange={e => { dirtyRef.current = true; setProvider((e.target as HTMLSelectElement).value as CloudSyncProvider) }}>
              {(Object.keys(PROVIDER_LABELS) as CloudSyncProvider[]).map(p => (
                <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>
              ))}
            </select>
          </div>

          {provider === 'folder' ? (
            <div class="field-group">
              <label class="field-label">同步盘目录路径（自动创建 scale-engine-sync-v1/）</label>
              <input class="input mono" data-testid="sync-folder-input" placeholder="如：C:\\Users\\you\\OneDrive" value={folderPath} onInput={e => { dirtyRef.current = true; setFolderPath((e.target as HTMLInputElement).value) }} />
            </div>
          ) : null}

          {(provider === 'webdav' || provider === 's3') ? (
            <div class="field-group">
              <label class="field-label">{provider === 's3' ? 'S3 / R2 Endpoint URL' : 'WebDAV 服务地址'}</label>
              <input class="input mono" value={endpoint} placeholder={provider === 's3' ? 'https://<account>.r2.cloudflarestorage.com' : 'https://dav.jianguoyun.com/dav/'} onInput={e => { dirtyRef.current = true; setEndpoint((e.target as HTMLInputElement).value) }} />
            </div>
          ) : null}

          {provider === 's3' ? (
            <>
              <div class="field-group">
                <label class="field-label">Bucket 名称</label>
                <input class="input mono" value={bucket} onInput={e => { dirtyRef.current = true; setBucket((e.target as HTMLInputElement).value) }} />
              </div>
              <div class="field-group">
                <label class="field-label">Region</label>
                <input class="input mono" value={region} onInput={e => { dirtyRef.current = true; setRegion((e.target as HTMLInputElement).value) }} />
              </div>
            </>
          ) : null}

          {provider === 'git' ? (
            <>
              <div class="field-group">
                <label class="field-label">Git 私有仓库 URL 或本地裸仓路径</label>
                <input class="input mono" value={remoteUrl} placeholder="https://github.com/you/scale-sync-private.git" onInput={e => { dirtyRef.current = true; setRemoteUrl((e.target as HTMLInputElement).value) }} />
              </div>
              <div class="field-group">
                <label class="field-label">分支名称</label>
                <input class="input mono" value={branch} onInput={e => { dirtyRef.current = true; setBranch((e.target as HTMLInputElement).value) }} />
              </div>
            </>
          ) : null}

          {(provider === 'webdav' || provider === 's3') ? (
            <>
              <div class="field-group">
                <label class="field-label">{provider === 's3' ? 'Access Key ID' : 'WebDAV 账号'}</label>
                <input class="input mono" value={credUser} placeholder={provider === 's3' ? (snap.credentials.hasS3Credentials ? '已加密保存（留空保留）' : '输入 AK') : (snap.credentials.hasWebdavCredentials ? '已加密保存（留空保留）' : '输入账号')} onInput={e => setCredUser((e.target as HTMLInputElement).value)} />
              </div>
              <div class="field-group">
                <label class="field-label">{provider === 's3' ? 'Secret Access Key' : 'WebDAV 应用密码'}</label>
                <input class="input mono" type="password" value={credPass} placeholder="留空保留已保存凭据" onInput={e => setCredPass((e.target as HTMLInputElement).value)} />
              </div>
            </>
          ) : null}

          {provider === 'git' ? (
            <div class="field-group">
              <label class="field-label">Git Token（可选，用于 HTTPS 私有仓）</label>
              <input class="input mono" type="password" value={credPass} placeholder={snap.credentials.hasGitToken ? '已加密保存（留空保留）' : 'ghp_...'} onInput={e => setCredPass((e.target as HTMLInputElement).value)} />
            </div>
          ) : null}

          <div class="field-group">
            <label class="field-label">E2EE 同步主口令（多设备填写同一口令即可自动加解密）</label>
            <input class="input mono" type="password" data-testid="sync-passphrase-input" value={passphrase} placeholder={snap.credentials.hasE2eePassphrase ? '已设置主口令（留空保留）' : '输入同步主口令'} onInput={e => setPassphrase((e.target as HTMLInputElement).value)} />
          </div>
        </div>

        <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: '12px' }}>
          <div class="row-actions" style={{ flexWrap: 'wrap', gap: '14px' }}>
            <Switch checked={e2eeEnabled} label="启用 AES-256-GCM 端到端加密 (E2EE)" onChange={() => { dirtyRef.current = true; setE2eeEnabled(v => !v) }} />
            <Switch
              checked={autoSyncOnChange}
              label="变更自动同步（防抖 2.5s 静默多端同步）"
              testId="sync-autosync-toggle"
              onChange={() => {
                const next = !autoSyncOnChange
                setAutoSyncOnChange(next)
                if (cfg.enabled) {
                  void onRunAction('cloud_sync_save_config', { config: { autoSyncOnChange: next } }, next ? '已开启变更自动云同步' : '已关闭自动云同步')
                } else {
                  dirtyRef.current = true
                }
              }}
            />
          </div>
          <div class="row-actions" style={{ flexWrap: 'wrap' }}>
            <button type="button" class="btn btn-primary btn-sm" data-testid="sync-save-btn" disabled={Boolean(runningKey)} onClick={handleSave}>
              {runningKey === 'save' ? '保存中…' : '保存配置'}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="sync-test-btn" disabled={Boolean(runningKey) || provider === 'none'} onClick={handleTest}>
              {runningKey === 'test' ? '测试中…' : '测试连接'}
            </button>
            <button type="button" class="btn btn-ghost btn-sm" data-testid="sync-diff-btn" disabled={Boolean(runningKey) || provider === 'none'} onClick={handleDiff}>
              {runningKey === 'diff' ? '比对中…' : '检查远端差异'}
            </button>
            <button type="button" class="btn btn-soft btn-sm" data-testid="sync-run-both-btn" disabled={Boolean(runningKey) || provider === 'none'} onClick={() => handleSync('both')}>
              <Icon name="cloud" size={12} /><span>{runningKey === 'sync-both' ? '同步中…' : '双向同步'}</span>
            </button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={Boolean(runningKey) || provider === 'none'} onClick={() => handleSync('push')}>仅推送</button>
            <button type="button" class="btn btn-ghost btn-sm" disabled={Boolean(runningKey) || provider === 'none'} onClick={() => handleSync('pull')}>仅拉取</button>
          </div>
        </div>

        {diffPreview ? (
          <div class="gate-strip" data-testid="sync-diff-summary">
            <div><span class="row-sub">远端新增</span><div class="kpi-val" style={{ fontSize: '18px' }}>{String(diffPreview.remoteOnlyCount)}</div></div>
            <div><span class="row-sub">本地新增</span><div class="kpi-val" style={{ fontSize: '18px' }}>{String(diffPreview.localOnlyCount)}</div></div>
            <div><span class="row-sub">可快进拉取</span><div class="kpi-val" style={{ fontSize: '18px' }}>{String(diffPreview.fastForwardPullCount)}</div></div>
            <div><span class="row-sub">待推送更新</span><div class="kpi-val" style={{ fontSize: '18px' }}>{String(diffPreview.fastForwardPushCount)}</div></div>
            <div><span class="row-sub">三方冲突</span><div class="kpi-val" style={{ fontSize: '18px', color: diffPreview.trueConflictsCount > 0 ? 'var(--warn)' : 'var(--ok)' }}>{String(diffPreview.trueConflictsCount)}</div></div>
          </div>
        ) : null}
      </div>

      {packOpen ? (
        <div class="card" data-testid="sync-pack-panel">
          <div class="card-head">
            <h3 class="card-title">离线迁移包 (导入 / 导出 JSON)</h3>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setPackOpen(false)}>关闭</button>
          </div>
          <textarea class="textarea mono" rows={6} placeholder="粘贴 scale-sync-pack JSON 内容后点击导入…" value={packText} onInput={e => setPackText((e.target as HTMLTextAreaElement).value)} />
          <div class="row-actions" style={{ justifyContent: 'flex-end', marginTop: '8px' }}>
            <button type="button" class="btn btn-primary btn-sm" disabled={!packText.trim() || Boolean(runningKey)} onClick={handleImportPack}>导入迁移包</button>
          </div>
        </div>
      ) : null}

      {snap.pendingConflicts.length > 0 ? (
        <div class="card" data-testid="sync-conflicts-panel">
          <div class="card-head">
            <h3 class="card-title">{`待处理冲突 (${snap.pendingConflicts.length})`}</h3>
            <span class="pill pill-warn">双端离线同时修改 · 未静默覆盖</span>
          </div>
          <div class="list">
            {snap.pendingConflicts.map(c => (
              <div key={c.id} class="row-card" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                  <div class="row-title">
                    <span class="pill pill-warn">{c.domain}</span>
                    <span class="mono">{c.key}</span>
                    <span class="row-sub">{`远端设备: ${c.remoteDevice}`}</span>
                  </div>
                  <div class="row-actions">
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => void onRunAction('cloud_sync_resolve_conflict', { conflictId: c.id, resolution: 'keep-local' }, '已保留本地版本')}>保留本地</button>
                    <button type="button" class="btn btn-soft btn-sm" onClick={() => void onRunAction('cloud_sync_resolve_conflict', { conflictId: c.id, resolution: 'keep-both' }, '已另存远端副本，保留双方内容')}>保留两者</button>
                    <button type="button" class="btn btn-primary btn-sm" onClick={() => void onRunAction('cloud_sync_resolve_conflict', { conflictId: c.id, resolution: 'use-remote' }, '已采用远端版本（本地已备份快照）')}>采用远端</button>
                  </div>
                </div>
                <div class="sync-conflict-diff">
                  <div>
                    <div class="field-label" style={{ marginBottom: '4px' }}>本地版本预览</div>
                    <pre class="sync-conflict-pane mono">{c.localPreview}</pre>
                  </div>
                  <div>
                    <div class="field-label" style={{ marginBottom: '4px' }}>远端版本预览</div>
                    <pre class="sync-conflict-pane mono">{c.remotePreview}</pre>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div class="card" data-testid="sync-snapshots-panel">
        <div class="card-head">
          <h3 class="card-title">{`本地回滚快照 (${snap.snapshots.length})`}</h3>
          <span class="row-sub">每次拉取或导入前自动创建快照，随时可一键回滚</span>
        </div>
        {snap.snapshots.length === 0 ? (
          <div class="row-sub">暂无本地回滚快照。执行同步拉取或导入迁移包时会自动备份。</div>
        ) : (
          <div class="list">
            {snap.snapshots.map(bk => (
              <div key={bk.id} class="row-card" data-testid={`sync-snapshot-${bk.id}`}>
                <div class="row-main">
                  <div class="row-title">
                    <strong>{bk.label}</strong>
                    <span class="pill pill-neutral num">{`${bk.fileCount} 项`}</span>
                    <span class="mono num">{formatBytes(bk.totalBytes)}</span>
                  </div>
                  <div class="row-sub mono">{bk.createdAt.slice(0, 19).replace('T', ' ')}</div>
                </div>
                <button
                  type="button"
                  class="btn btn-soft btn-sm"
                  disabled={busy || Boolean(runningKey)}
                  onClick={() => void onRunAction('cloud_sync_restore_snapshot', { snapshotId: bk.id }, `已从快照恢复 ${bk.fileCount} 项配置`)}
                >
                  回滚恢复
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
