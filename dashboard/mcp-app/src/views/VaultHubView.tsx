import { useEffect, useMemo, useState } from 'preact/hooks'
import {
  VAULT_CATEGORY_LABELS,
  type VaultAiPromptBundle,
  type VaultCatalogEntryView,
  type VaultItemCategory,
} from '../../../../src/shared/vaultTypes.js'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { EmptyState } from '../components/StateNotice'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { copyContentText } from '../utils/contentStudio'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type { AppActionResponse, StudioAppState, WorkspaceDomainId } from '../types'

interface VaultHubViewProps {
  state: StudioAppState
  busy: boolean
  onNavigate: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const CATEGORIES: readonly VaultItemCategory[] = ['ssh', 'cloud', 'website', 'api-key', 'database', 'env-bundle', 'note']

interface VaultFormState {
  id?: string
  title: string
  category: VaultItemCategory
  provider: string
  hostOrUrl: string
  port: string
  username: string
  envVarName: string
  keyPathHint: string
  jumpHost: string
  region: string
  databaseName: string
  tags: string
  notes: string
  secretPlaintext: string
  secondarySecretPlaintext: string
  rotationDays: string
}

function emptyForm(category: VaultItemCategory = 'ssh'): VaultFormState {
  return {
    title: '',
    category,
    provider: '',
    hostOrUrl: '',
    port: category === 'ssh' ? '22' : category === 'database' ? '5432' : '',
    username: '',
    envVarName: '',
    keyPathHint: category === 'ssh' ? '~/.ssh/id_ed25519' : '',
    jumpHost: '',
    region: '',
    databaseName: '',
    tags: '',
    notes: '',
    secretPlaintext: '',
    secondarySecretPlaintext: '',
    rotationDays: '90',
  }
}

function formFromItem(item: VaultCatalogEntryView): VaultFormState {
  return {
    id: item.id,
    title: item.title,
    category: item.category,
    provider: item.provider ?? '',
    hostOrUrl: item.hostOrUrl ?? '',
    port: item.port ? String(item.port) : '',
    username: item.username ?? '',
    envVarName: item.envVarName ?? '',
    keyPathHint: item.keyPathHint ?? '',
    jumpHost: item.jumpHost ?? '',
    region: item.region ?? '',
    databaseName: item.databaseName ?? '',
    tags: item.tags.join(', '),
    notes: item.notes ?? '',
    secretPlaintext: '',
    secondarySecretPlaintext: '',
    rotationDays: String(item.rotationDays ?? 90),
  }
}

function secretLabelsFor(cat: VaultItemCategory): { primary: string; primaryPh: string; secondary?: string; secondaryPh?: string } {
  if (cat === 'ssh') {
    return {
      primary: '登录密码或私钥内容（AES-256-GCM 加密）',
      primaryPh: '输入 SSH 密码或粘贴 PEM 私钥（留空保留原密文）',
      secondary: '私钥口令 Passphrase（可选）',
      secondaryPh: '如密钥带密码可填此项',
    }
  }
  if (cat === 'cloud') {
    return {
      primary: 'AccessKey Secret / API Token（加密）',
      primaryPh: '输入云平台 SecretAccessKey 或 Token',
      secondary: '备用密钥 / RAM 恢复码（可选）',
      secondaryPh: '可选次级凭据',
    }
  }
  if (cat === 'database') {
    return {
      primary: '数据库密码或完整连接串（加密）',
      primaryPh: '输入数据库密码或连接 URL',
    }
  }
  if (cat === 'env-bundle') {
    return {
      primary: '.env 键值对内容（整块加密）',
      primaryPh: 'KEY_A=xxx\nKEY_B=yyy',
    }
  }
  if (cat === 'note') {
    return {
      primary: '端到端加密备忘正文',
      primaryPh: '输入恢复码、许可证序列号或机密备忘…',
    }
  }
  if (cat === 'api-key') {
    return {
      primary: 'API Key / Secret（加密）',
      primaryPh: 'sk-... / token',
    }
  }
  return {
    primary: '登录密码（加密）',
    primaryPh: '输入密码或点右侧生成强口令',
    secondary: '2FA 恢复码 / 密保（可选）',
    secondaryPh: '可选 TOTP 密钥或备用码',
  }
}

function VaultEditorDrawer({
  open,
  form,
  busy,
  hasExistingSecret,
  onChange,
  onGenerateSecret,
  onClose,
  onSubmit,
}: {
  open: boolean
  form: VaultFormState
  busy: boolean
  hasExistingSecret: boolean
  onChange: (patch: Partial<VaultFormState>) => void
  onGenerateSecret: () => void
  onClose: () => void
  onSubmit: () => void
}) {
  const labels = secretLabelsFor(form.category)
  const isMultiline = form.category === 'ssh' || form.category === 'env-bundle' || form.category === 'note'
  return (
    <Drawer
      open={open}
      title={form.id ? `编辑凭据 · ${form.title}` : '新增端到端加密凭据'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button
            type="button"
            class="btn btn-primary"
            data-testid="vault-save-submit-btn"
            disabled={busy || !form.title.trim()}
            onClick={onSubmit}
          >
            加密保存至 Vault
          </button>
        </>
      )}
    >
      <div class="field">
        <span class="field-label">场景分类</span>
        <select
          class="select"
          data-testid="vault-form-category"
          value={form.category}
          onChange={e => onChange({ category: (e.target as HTMLSelectElement).value as VaultItemCategory })}
        >
          {CATEGORIES.map(c => <option key={c} value={c}>{VAULT_CATEGORY_LABELS[c]}</option>)}
        </select>
      </div>
      <div class="field">
        <span class="field-label">凭据名称 *</span>
        <input
          class="input"
          data-testid="vault-form-title"
          placeholder="如：香港生产机 SSH / 阿里云 OSS 生产 / GitHub 主号"
          value={form.title}
          onInput={e => onChange({ title: (e.target as HTMLInputElement).value })}
        />
      </div>
      <div class="form-row">
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">{form.category === 'ssh' ? '主机 IP / 域名' : form.category === 'database' ? '数据库 Host' : '地址 / 端点 / URL'}</span>
          <input
            class="input mono"
            data-testid="vault-form-host"
            placeholder={form.category === 'ssh' ? '10.0.0.12 或 prod.example.com' : 'https://...'}
            value={form.hostOrUrl}
            onInput={e => onChange({ hostOrUrl: (e.target as HTMLInputElement).value })}
          />
        </div>
        {(form.category === 'ssh' || form.category === 'database') ? (
          <div class="field" style={{ width: '96px' }}>
            <span class="field-label">端口</span>
            <input class="input mono" value={form.port} onInput={e => onChange({ port: (e.target as HTMLInputElement).value })} />
          </div>
        ) : null}
      </div>
      <div class="form-row">
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">{form.category === 'cloud' ? 'AccessKey ID / 账号' : '用户名 / 登录账号'}</span>
          <input
            class="input mono"
            data-testid="vault-form-username"
            placeholder={form.category === 'ssh' ? 'root / ubuntu' : '账号 / AK ID'}
            value={form.username}
            onInput={e => onChange({ username: (e.target as HTMLInputElement).value })}
          />
        </div>
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">平台 / 供应商</span>
          <input
            class="input"
            placeholder="阿里云 / Cloudflare / AWS / 自建"
            value={form.provider}
            onInput={e => onChange({ provider: (e.target as HTMLInputElement).value })}
          />
        </div>
      </div>

      {form.category === 'ssh' ? (
        <div class="form-row">
          <div class="field" style={{ flex: 1 }}>
            <span class="field-label">本机私钥路径提示</span>
            <input class="input mono" value={form.keyPathHint} onInput={e => onChange({ keyPathHint: (e.target as HTMLInputElement).value })} />
          </div>
          <div class="field" style={{ flex: 1 }}>
            <span class="field-label">跳板机 ProxyJump（可选）</span>
            <input class="input mono" placeholder="bastion-host" value={form.jumpHost} onInput={e => onChange({ jumpHost: (e.target as HTMLInputElement).value })} />
          </div>
        </div>
      ) : null}

      {form.category === 'cloud' ? (
        <div class="field">
          <span class="field-label">默认区域 Region（可选）</span>
          <input class="input mono" placeholder="cn-hangzhou / auto / us-east-1" value={form.region} onInput={e => onChange({ region: (e.target as HTMLInputElement).value })} />
        </div>
      ) : null}

      {form.category === 'database' ? (
        <div class="field">
          <span class="field-label">数据库名</span>
          <input class="input mono" placeholder="postgres / scale_prod" value={form.databaseName} onInput={e => onChange({ databaseName: (e.target as HTMLInputElement).value })} />
        </div>
      ) : null}

      <div class="field">
        <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
          <span class="field-label" style={{ margin: 0 }}>{hasExistingSecret ? `${labels.primary}（已加密存库，留空保持不变）` : labels.primary}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="vault-gen-secret-btn" onClick={onGenerateSecret}>
            生成 24 位强口令
          </button>
        </div>
        {isMultiline ? (
          <textarea
            class="textarea mono"
            rows={4}
            data-testid="vault-form-secret"
            placeholder={labels.primaryPh}
            value={form.secretPlaintext}
            onInput={e => onChange({ secretPlaintext: (e.target as HTMLTextAreaElement).value })}
          />
        ) : (
          <input
            type="password"
            class="input mono"
            data-testid="vault-form-secret"
            placeholder={labels.primaryPh}
            value={form.secretPlaintext}
            onInput={e => onChange({ secretPlaintext: (e.target as HTMLInputElement).value })}
          />
        )}
      </div>

      {labels.secondary ? (
        <div class="field">
          <span class="field-label">{labels.secondary}</span>
          <input
            type="password"
            class="input mono"
            placeholder={labels.secondaryPh}
            value={form.secondarySecretPlaintext}
            onInput={e => onChange({ secondarySecretPlaintext: (e.target as HTMLInputElement).value })}
          />
        </div>
      ) : null}

      <div class="form-row">
        <div class="field" style={{ flex: 1 }}>
          <span class="field-label">AI 推荐环境变量名</span>
          <input class="input mono" placeholder="如 PROD_SSH_PASS / ALIYUN_AK" value={form.envVarName} onInput={e => onChange({ envVarName: (e.target as HTMLInputElement).value })} />
        </div>
        <div class="field" style={{ width: '124px' }}>
          <span class="field-label">轮换周期 (天)</span>
          <select class="select" value={form.rotationDays} onChange={e => onChange({ rotationDays: (e.target as HTMLSelectElement).value })}>
            <option value="30">30 天</option>
            <option value="90">90 天</option>
            <option value="180">180 天</option>
            <option value="365">365 天</option>
            <option value="0">不提醒</option>
          </select>
        </div>
      </div>

      <div class="field">
        <span class="field-label">标签（逗号分隔）</span>
        <input class="input" placeholder="prod, beijing, critical" value={form.tags} onInput={e => onChange({ tags: (e.target as HTMLInputElement).value })} />
      </div>
      <div class="field">
        <span class="field-label">非敏备注（严禁在此写明文密码）</span>
        <textarea class="textarea" rows={2} value={form.notes} onInput={e => onChange({ notes: (e.target as HTMLTextAreaElement).value })} />
      </div>
    </Drawer>
  )
}

/** 端到端加密凭据与密钥保险库（#vault）：全场景凭据治理 + 零明文 AI 提示词 + 15s 自动遮罩查看 + 云端 E2EE 漫游。 */
export function VaultHubView({ state, busy, onNavigate, onRunAction, onToast }: VaultHubViewProps) {
  const hub = state.vaultHub
  const items = hub?.items ?? []
  const defaultSession = state.integrations.sessions[0]

  const [category, setCategory] = useState<'all' | VaultItemCategory>('all')
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.vault', ['grid', 'table'] as const, 'grid'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)

  const [editorOpen, setEditorOpen] = useState(false)
  const [form, setForm] = useState<VaultFormState>(() => emptyForm('ssh'))
  const [hasExistingSecret, setHasExistingSecret] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<VaultCatalogEntryView | null>(null)

  const [aiBundle, setAiBundle] = useState<VaultAiPromptBundle | null>(null)
  const [taskGoal, setTaskGoal] = useState('')

  const [revealState, setRevealState] = useState<{
    id: string
    title: string
    secret: string | null
    secondarySecret: string | null
    secondsLeft: number
  } | null>(null)

  useEffect(() => {
    if (!revealState) return
    if (revealState.secondsLeft <= 0) {
      setRevealState(null)
      return
    }
    const timer = window.setTimeout(() => {
      setRevealState(prev => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null))
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [revealState])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter(it => {
      if (category !== 'all' && it.category !== category) return false
      if (!q) return true
      return `${it.title} ${it.provider ?? ''} ${it.hostOrUrl ?? ''} ${it.username ?? ''} ${it.envVarName ?? ''} ${it.tags.join(' ')}`.toLowerCase().includes(q)
    })
  }, [items, category, search])
  const paged = useMemo(() => paginateItems(filtered, page, pageSize), [filtered, page, pageSize])

  const openCreate = (presetCat?: VaultItemCategory) => {
    setForm(emptyForm(presetCat ?? (category === 'all' ? 'ssh' : category)))
    setHasExistingSecret(false)
    setEditorOpen(true)
  }

  const openEdit = (item: VaultCatalogEntryView) => {
    setForm(formFromItem(item))
    setHasExistingSecret(item.hasSecret)
    setEditorOpen(true)
  }

  const handleGenerateSecret = async () => {
    const res = await onRunAction('vault_generate_secret', { length: 24, includeSymbols: true })
    if (typeof res.generatedSecret === 'string') {
      setForm(prev => ({ ...prev, secretPlaintext: res.generatedSecret as string }))
      onToast('已生成 24 位密码学强口令', 'ok')
    }
  }

  const handleSave = async () => {
    const res = await onRunAction('vault_save_item', {
      ...(form.id ? { id: form.id } : {}),
      title: form.title.trim(),
      category: form.category,
      provider: form.provider.trim(),
      hostOrUrl: form.hostOrUrl.trim(),
      port: Number(form.port) || undefined,
      username: form.username.trim(),
      envVarName: form.envVarName.trim(),
      keyPathHint: form.keyPathHint.trim(),
      jumpHost: form.jumpHost.trim(),
      region: form.region.trim(),
      databaseName: form.databaseName.trim(),
      tags: form.tags,
      notes: form.notes.trim(),
      rotationDays: Number(form.rotationDays),
      ...(form.secretPlaintext.trim() ? { secretPlaintext: form.secretPlaintext.trim() } : {}),
      ...(form.secondarySecretPlaintext.trim() ? { secondarySecretPlaintext: form.secondarySecretPlaintext.trim() } : {}),
    }, `已 AES-256-GCM 加密保存「${form.title.trim()}」`)
    if (res.ok !== false) setEditorOpen(false)
  }

  const handleOpenAiPrompt = async (item: VaultCatalogEntryView, customGoal?: string) => {
    const res = await onRunAction('vault_build_ai_prompt', {
      id: item.id,
      ...(customGoal?.trim() ? { taskGoal: customGoal.trim() } : {}),
    })
    if (res.vaultPrompt) {
      setAiBundle(res.vaultPrompt as VaultAiPromptBundle)
      if (customGoal === undefined) setTaskGoal('')
    }
  }

  const handleReveal = async (item: VaultCatalogEntryView) => {
    const res = await onRunAction('vault_reveal_secret', { id: item.id })
    const rev = res.vaultRevealed as { id: string; secret: string | null; secondarySecret: string | null } | undefined
    if (rev) {
      setRevealState({
        id: item.id,
        title: item.title,
        secret: rev.secret,
        secondarySecret: rev.secondarySecret,
        secondsLeft: 15,
      })
    }
  }

  const syncReady = Boolean(state.cloudSync?.config.enabled && state.cloudSync?.config.e2eeEnabled && state.cloudSync?.config.domains.encryptedVault)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="vault-hub-view">
      {/* KPI Summary Strip */}
      <div class="kpi-grid">
        <div class="kpi">
          <span class="kpi-label">端到端加密凭据</span>
          <span class="kpi-val">{String(hub?.total ?? 0)}</span>
          <span class="row-sub">本机 AES-256-GCM 加密</span>
        </div>
        <div class="kpi">
          <span class="kpi-label">待轮换 / 弱口令</span>
          <span class="kpi-val">{`${hub?.rotationDueCount ?? 0} / ${hub?.weakCount ?? 0}`}</span>
          <span class="row-sub">安全巡检实时计算</span>
        </div>
        <div class="kpi" style={{ cursor: 'pointer' }} onClick={() => onNavigate('settings', 'sync')}>
          <span class="kpi-label">多端 E2EE 云同步</span>
          <span class="kpi-val" style={{ fontSize: '18px', color: syncReady ? 'var(--ok)' : 'var(--ink-2)' }}>
            {syncReady ? '已开启漫游' : '仅本机加密'}
          </span>
          <span class="row-sub">{syncReady ? '修改自动 E2EE 同步' : '点此去云同步开启 Vault 域'}</span>
        </div>
      </div>

      {/* Category Filter + Search + Actions */}
      <div class="toolbar" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div class="seg" data-testid="vault-category-filter">
          <button type="button" class="seg-btn" data-active={category === 'all' ? 'true' : 'false'} onClick={() => { setCategory('all'); setPage(1) }}>
            {`全部 (${items.length})`}
          </button>
          {CATEGORIES.map(c => (
            <button key={c} type="button" class="seg-btn" data-active={category === c ? 'true' : 'false'} onClick={() => { setCategory(c); setPage(1) }}>
              {`${VAULT_CATEGORY_LABELS[c].split(' ')[0]} (${hub?.byCategory[c] ?? 0})`}
            </button>
          ))}
        </div>
        <div class="row-actions" style={{ flexWrap: 'wrap', gap: '6px' }}>
          <input
            class="input"
            style={{ width: '190px' }}
            data-testid="vault-search-input"
            placeholder="搜索主机、账号、平台或标签…"
            value={search}
            onInput={e => { setSearch((e.target as HTMLInputElement).value); setPage(1) }}
          />
          <ViewModeToggle
            value={viewMode}
            modes={['grid', 'table']}
            onChange={m => { setViewMode(m); saveViewPref('scale.view.vault', m) }}
            testId="vault-view-toggle"
          />
          <button type="button" class="btn btn-primary btn-sm" data-testid="vault-add-btn" onClick={() => openCreate()}>
            <Icon name="plus" size={13} /><span>新增凭据</span>
          </button>
        </div>
      </div>

      {/* 15s Auto-Masking Temporary Secret Reveal Bar */}
      {revealState ? (
        <div class="card vault-reveal-bar" data-testid="vault-reveal-bar">
          <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div class="row-title">
              <Icon name="lock" size={14} />
              <strong>{`临时解密 · ${revealState.title}`}</strong>
              <span class="pill pill-warn num">{`${revealState.secondsLeft}s 后自动遮罩`}</span>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" onClick={() => setRevealState(null)}>立即隐藏</button>
          </div>
          <div class="vault-reveal-grid">
            <div class="row-actions" style={{ justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <code class="mono" style={{ wordBreak: 'break-all', fontSize: '12.5px' }}>{revealState.secret || '（未设置主凭据）'}</code>
              {revealState.secret ? (
                <button type="button" class="btn btn-soft btn-sm" onClick={() => void copyContentText(revealState.secret!).then(() => onToast('已复制主凭据到剪贴板', 'ok'))}>
                  <Icon name="copy" size={12} /><span>复制主凭据</span>
                </button>
              ) : null}
            </div>
            {revealState.secondarySecret ? (
              <div class="row-actions" style={{ justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', borderTop: '1px solid var(--line-2)', paddingTop: '6px' }}>
                <code class="mono" style={{ wordBreak: 'break-all', fontSize: '12.5px' }}>{revealState.secondarySecret}</code>
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => void copyContentText(revealState.secondarySecret!).then(() => onToast('已复制次级凭据', 'ok'))}>
                  复制次级
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Vault Items List */}
      {paged.items.length === 0 ? (
        <EmptyState
          icon="lock"
          title="尚未录入加密凭据"
          description="集中管理 SSH 主机、阿里云/AWS/CF 云产品、网站账号、数据库连接与 .env 密钥。所有明文在本地 AES-256-GCM 加密，给 AI 复制零明文安全提示词。"
          actionLabel="新增第一条凭据"
          onAction={() => openCreate('ssh')}
        />
      ) : viewMode === 'table' ? (
        <div class="card" style={{ paddingBottom: '6px' }}>
          <div class="table-wrap" data-testid="vault-table-view">
            <table class="data-table">
              <thead>
                <tr><th>名称</th><th>分类</th><th>主机 / 账号</th><th>加密引用</th><th>状态</th><th style={{ textAlign: 'right' }}>操作</th></tr>
              </thead>
              <tbody>
                {paged.items.map(it => (
                  <tr key={it.id}>
                    <td style={{ fontWeight: 600 }}>{it.title}</td>
                    <td class="row-sub">{VAULT_CATEGORY_LABELS[it.category]}</td>
                    <td class="mono">{[it.username, it.hostOrUrl].filter(Boolean).join('@') || '—'}</td>
                    <td class="mono">{it.secretHint ?? '未设密文'}</td>
                    <td>
                      {it.rotationDue ? <span class="pill pill-warn">待轮换</span>
                        : it.strength === 'weak' ? <span class="pill pill-error">弱口令</span>
                          : <span class="pill pill-ok">安全</span>}
                    </td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <div class="row-actions" style={{ justifyContent: 'flex-end', gap: '4px' }}>
                        <button type="button" class="btn btn-soft btn-sm" onClick={() => void handleOpenAiPrompt(it)}>AI 提示词</button>
                        {it.hasSecret ? <button type="button" class="btn btn-ghost btn-sm" onClick={() => void handleReveal(it)}>查看</button> : null}
                        <button type="button" class="btn btn-ghost btn-sm" onClick={() => openEdit(it)}>编辑</button>
                        <button type="button" class="btn btn-danger btn-sm" onClick={() => setDeleteTarget(it)}>删除</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <PaginationBar page={paged.page} pageSize={paged.pageSize} total={paged.total} onPageChange={setPage} onPageSizeChange={n => { setPageSize(n); setPage(1) }} testId="vault-pagination" unitLabel="条凭据" />
        </div>
      ) : (
        <>
          <div class="item-grid" data-testid="vault-grid-view">
            {paged.items.map(it => (
              <div key={it.id} class="item-card" data-testid={`vault-card-${it.id}`}>
                <div class="row-actions" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ minWidth: 0 }}>
                    <span class="meta-kind">{VAULT_CATEGORY_LABELS[it.category]}</span>
                    <h4 style={{ margin: '4px 0 0', fontSize: '14px', fontWeight: 650 }}>{it.title}</h4>
                  </div>
                  {it.rotationDue ? (
                    <span class="pill pill-warn">待轮换</span>
                  ) : it.strength === 'weak' ? (
                    <span class="pill pill-error">弱口令</span>
                  ) : (
                    <span class="pill pill-ok">{it.hasSecret ? '已加密' : '仅元数据'}</span>
                  )}
                </div>
                <div class="vault-card-meta mono">
                  {it.hostOrUrl ? <div title={it.hostOrUrl}>{`${it.hostOrUrl}${it.port ? `:${it.port}` : ''}`}</div> : null}
                  {it.username ? <div>{`账号: ${it.username}`}</div> : null}
                  {it.secretHint ? <div>{`密文: ${it.secretHint}`}</div> : null}
                  {it.envVarName ? <div>{`ENV: $${it.envVarName}`}</div> : null}
                </div>
                <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 'auto', paddingTop: '8px', borderTop: '1px solid var(--line-2)' }}>
                  <button
                    type="button"
                    class="btn btn-soft btn-sm"
                    data-testid={`vault-ai-btn-${it.id}`}
                    disabled={busy}
                    onClick={() => void handleOpenAiPrompt(it)}
                  >
                    <Icon name="sparkles" size={12} /><span>零明文 AI 提示词</span>
                  </button>
                  <div class="row-actions" style={{ gap: '4px' }}>
                    {it.hasSecret ? (
                      <button type="button" class="btn btn-ghost btn-sm" data-testid={`vault-reveal-btn-${it.id}`} disabled={busy} onClick={() => void handleReveal(it)}>
                        查看
                      </button>
                    ) : null}
                    <button type="button" class="btn btn-ghost btn-sm" onClick={() => openEdit(it)}>编辑</button>
                    <button type="button" class="btn btn-ghost btn-sm" title="删除" onClick={() => setDeleteTarget(it)}>
                      <Icon name="trash" size={12} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          {filtered.length > pageSize ? (
            <PaginationBar page={paged.page} pageSize={paged.pageSize} total={paged.total} onPageChange={setPage} onPageSizeChange={n => { setPageSize(n); setPage(1) }} testId="vault-pagination" unitLabel="条凭据" />
          ) : null}
        </>
      )}

      {/* Create / Edit Drawer */}
      <VaultEditorDrawer
        open={editorOpen}
        form={form}
        busy={busy}
        hasExistingSecret={hasExistingSecret}
        onChange={patch => setForm(prev => ({ ...prev, ...patch }))}
        onGenerateSecret={() => void handleGenerateSecret()}
        onClose={() => setEditorOpen(false)}
        onSubmit={() => void handleSave()}
      />

      {/* Zero-Secret AI Prompt Drawer */}
      <Drawer
        open={Boolean(aiBundle)}
        title={aiBundle ? `零明文 AI 提示词 · ${aiBundle.title}` : ''}
        onClose={() => setAiBundle(null)}
        footer={aiBundle ? (
          <>
            <button
              type="button"
              class="btn btn-soft btn-sm"
              data-testid="vault-copy-ai-prompt-btn"
              onClick={() => void copyContentText(aiBundle.aiPrompt).then(() => onToast('已复制零明文 AI 提示词', 'ok'))}
            >
              <Icon name="copy" size={12} /><span>复制 AI 提示词</span>
            </button>
            {defaultSession ? (
              <button
                type="button"
                class="btn btn-primary btn-sm"
                disabled={busy}
                onClick={() => void onRunAction(
                  'send_control_message',
                  { sessionId: defaultSession.sessionId, text: aiBundle.aiPrompt, dryRun: defaultSession.mode === 'dry-run' },
                  `已安全派发零明文任务至 ${defaultSession.name}`,
                )}
              >
                <Icon name="play" size={12} /><span>派发给 Agent</span>
              </button>
            ) : null}
          </>
        ) : null}
      >
        {aiBundle ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }} data-testid="vault-ai-prompt-drawer">
            <div class="row-actions" style={{ gap: '6px' }}>
              <input
                class="input"
                style={{ flex: 1 }}
                placeholder="输入你要让 AI 执行的具体任务（如：检查 Nginx 日志并重启服务）…"
                value={taskGoal}
                onInput={e => setTaskGoal((e.target as HTMLInputElement).value)}
              />
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onClick={() => {
                  const found = items.find(i => i.id === aiBundle.itemId)
                  if (found) void handleOpenAiPrompt(found, taskGoal)
                }}
              >
                刷新提示词
              </button>
            </div>
            <div>
              <div class="field-label" style={{ marginBottom: '4px' }}>发给 AI 的安全提示词（零明文密码）</div>
              <pre class="prompt-code-box" data-testid="vault-ai-prompt-text">{aiBundle.aiPrompt}</pre>
            </div>
            <div>
              <div class="row-actions" style={{ justifyContent: 'space-between', marginBottom: '4px' }}>
                <span class="field-label" style={{ margin: 0 }}>命令行 / SSH Config / 环境变量片段</span>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  onClick={() => void copyContentText(aiBundle.cliSnippet).then(() => onToast('已复制命令片段', 'ok'))}
                >
                  复制片段
                </button>
              </div>
              <pre class="prompt-code-box">{aiBundle.cliSnippet}</pre>
            </div>
            <div class="card" style={{ padding: '10px 12px', background: 'var(--surface-0)' }}>
              {aiBundle.safetyNotes.map((n, idx) => <div key={idx} class="row-sub">{`• ${n}`}</div>)}
            </div>
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="永久删除加密凭据"
        message={`确认删除「${deleteTarget?.title ?? ''}」及其在本地加密库中的密文？此操作不可撤销。`}
        confirmLabel="确认删除"
        danger
        busy={busy}
        testId="vault-delete-confirm"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return
          const target = deleteTarget
          setDeleteTarget(null)
          void onRunAction('vault_delete_item', { id: target.id }, `已删除凭据「${target.title}」`)
        }}
      />
    </div>
  )
}
