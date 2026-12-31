import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  SecurityAssetRow,
  SecurityCenterAssetKind,
  SecurityCenterPolicyTier,
  SecurityCenterSnapshot,
  SecurityCenterSubTab,
  SecurityDlpPreviewResult,
  SecurityExportReportResult,
  SecurityHealPreviewView,
  StudioAppState,
  WorkspaceDomainId,
} from '../types'

interface SecurityCenterViewProps {
  state: StudioAppState
  busy: boolean
  onNavigate?: (domain: WorkspaceDomainId, subTab?: string) => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const TIER_OPTIONS: ReadonlyArray<{ id: SecurityCenterPolicyTier; label: string; hint: string }> = [
  { id: 'standard', label: '标准守护', hint: '日常零打扰，阻断木马/密钥外泄' },
  { id: 'strict', label: '企业严格', hint: '阻断未锁版本、明文配置与静默遥测' },
  { id: 'air-gapped', label: '离线零出网', hint: '仅允许本地回环模型与离线资产' },
]

const STATUS_PILL_CLASS: Record<SecurityAssetRow['status'], string> = {
  verified: 'pill-ok',
  review: 'pill-neutral',
  drifted: 'pill-warn',
  quarantined: 'pill-error',
}

const CHECK_STATUS_PILL: Record<'ok' | 'warn' | 'error', { cls: string; label: string }> = {
  ok: { cls: 'pill-ok', label: '正常' },
  warn: { cls: 'pill-warn', label: '可优化' },
  error: { cls: 'pill-error', label: '高危' },
}

const KIND_LABELS: Record<SecurityCenterAssetKind, string> = {
  skill: 'Skill',
  mcp: 'MCP',
  cli: 'CLI',
}

function formatTimeShort(iso?: string): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function ScoreRing({ score, status }: { score: number; status: 'ok' | 'warn' | 'error' }) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)))
  const radius = 26
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - clamped / 100)
  const strokeColor = status === 'error' ? 'var(--danger)' : status === 'warn' ? 'var(--warn)' : 'var(--ok)'

  return (
    <div class="sec-ring" data-testid="security-score-ring" aria-label={`安全健康分 ${clamped}`}>
      <svg width="64" height="64" viewBox="0 0 64 64">
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--line-1)" stroke-width="5" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          fill="none"
          stroke={strokeColor}
          stroke-width="5"
          stroke-linecap="round"
          stroke-dasharray={String(circumference)}
          stroke-dashoffset={String(dashOffset)}
          transform="rotate(-90 32 32)"
        />
      </svg>
      <span class="sec-ring-val num">{clamped}</span>
    </div>
  )
}

/** Unified Studio `#security` 安全守护中心：面向用户极简、底层 5 层纵深防护闭环。 */
export function SecurityCenterView({
  state,
  busy,
  onNavigate,
  onRunAction,
  onToast,
}: SecurityCenterViewProps) {
  const snapshot: SecurityCenterSnapshot | undefined = state.securityCenter
  const [subTab, setSubTab] = useState<SecurityCenterSubTab>('assets')
  const [assetFilter, setAssetFilter] = useState<'all' | SecurityCenterAssetKind | 'quarantined'>('all')
  const [selectedAsset, setSelectedAsset] = useState<SecurityAssetRow | null>(null)
  const [showTechEvidence, setShowTechEvidence] = useState(false)

  // Heal preview & confirmation dialog state
  const [healConfirmOpen, setHealConfirmOpen] = useState(false)
  const [healPreview, setHealPreview] = useState<SecurityHealPreviewView | null>(null)
  const [allowL3Quarantine, setAllowL3Quarantine] = useState(false)

  // Quarantine purge confirm dialog
  const [purgeTargetId, setPurgeTargetId] = useState<string | null>(null)

  // Privacy tab: confidential.ignore editor with dirty guard
  const [ignoreDraft, setIgnoreDraft] = useState(snapshot?.confidentialIgnoreText ?? '')
  const dirtyIgnoreRef = useRef(false)
  useEffect(() => {
    if (!dirtyIgnoreRef.current && snapshot?.confidentialIgnoreText !== undefined) {
      setIgnoreDraft(snapshot.confidentialIgnoreText)
    }
  }, [snapshot?.confidentialIgnoreText])

  // Privacy tab: live DLP sandbox
  const [dlpInput, setDlpInput] = useState('联系客户 13812345678，本地路径 /Users/demo/project/app.ts')
  const [dlpDirection, setDlpDirection] = useState<'outbound-mcp' | 'outbound-model' | 'storage-log'>('outbound-mcp')
  const [dlpResult, setDlpResult] = useState<SecurityDlpPreviewResult | null>(null)

  // Audit tab: export preview drawer
  const [exportPreview, setExportPreview] = useState<SecurityExportReportResult | null>(null)

  // Trigger initial scan automatically if snapshot wasn't hydrated
  useEffect(() => {
    if (!snapshot) {
      void onRunAction('security_scan', {})
    }
  }, [Boolean(snapshot)])

  const filteredAssets = useMemo(() => {
    if (!snapshot) return []
    if (assetFilter === 'all') return snapshot.assets
    if (assetFilter === 'quarantined') return snapshot.assets.filter(a => a.status === 'quarantined')
    return snapshot.assets.filter(a => a.kind === assetFilter)
  }, [snapshot, assetFilter])

  if (!snapshot) {
    return (
      <div class="card" data-testid="security-loading-card">
        <div class="row-title">
          <Icon name="shield" size={16} />
          <span>正在加载安全守护态势…</span>
        </div>
      </div>
    )
  }

  const handleTierSwitch = (tier: SecurityCenterPolicyTier) => {
    if (tier === snapshot.policy.tier) return
    void onRunAction('security_update_policy', { tier }, `安全档位已切换为 ${TIER_OPTIONS.find(t => t.id === tier)?.label ?? tier}`)
  }

  const handleOpenHealPreview = async () => {
    const res = await onRunAction('security_heal_preview', {})
    if (res.securityHealPreview) {
      setHealPreview(res.securityHealPreview)
      setAllowL3Quarantine(false)
      setHealConfirmOpen(true)
    }
  }

  const handleApplyHeal = async () => {
    const res = await onRunAction(
      'security_heal_apply',
      { allowL3Quarantine },
      '安全自愈已完成',
    )
    setHealConfirmOpen(false)
    setHealPreview(null)
    if (res.securityHealResult?.summary) {
      onToast(res.securityHealResult.summary, res.securityHealResult.ok ? 'ok' : 'error')
    }
  }

  const handleDlpPreview = async () => {
    const res = await onRunAction('security_dlp_preview', {
      text: dlpInput,
      direction: dlpDirection,
      policyTier: snapshot.policy.tier,
    })
    if (res.dlpPreview) setDlpResult(res.dlpPreview)
  }

  const handleSaveIgnore = async () => {
    const res = await onRunAction('security_save_confidential_ignore', { content: ignoreDraft }, '已保存机密源码边界规则')
    if (res.ok !== false) dirtyIgnoreRef.current = false
  }

  const handleExportAudit = async (format: 'md' | 'json') => {
    const res = await onRunAction('security_audit_export', { format })
    if (res.securityExport) setExportPreview(res.securityExport)
  }

  const handleCopyExport = () => {
    if (!exportPreview) return
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(exportPreview.content).then(() => onToast('已复制脱敏审计报告到剪贴板', 'ok'))
    }
  }

  const handleConfirmPurgeQuarantine = async () => {
    if (!purgeTargetId) return
    const qId = purgeTargetId
    setPurgeTargetId(null)
    const res = await onRunAction('security_quarantine_manage', { operation: 'purge', quarantineId: qId }, '已永久清除隔离记录')
    if (res.ok !== false && selectedAsset?.quarantineId === qId) {
      setSelectedAsset(null)
    }
  }

  return (
    <div class="sec-root" data-testid="security-center-view">
      {/* 1. 顶部一屏总览：3 秒读懂安全态势 */}
      <section class="card sec-hero" data-testid="security-hero-banner">
        <div class="sec-hero-left">
          <ScoreRing score={snapshot.score} status={snapshot.status} />
          <div class="sec-hero-copy">
            <div class="row-title" style={{ fontSize: '15px' }}>
              <Icon name="shield" size={16} />
              <span>安全守护中心</span>
              <span class={`pill ${CHECK_STATUS_PILL[snapshot.status].cls}`} data-testid="security-status-pill">
                {CHECK_STATUS_PILL[snapshot.status].label}
              </span>
            </div>
            <div class="row-sub" data-testid="security-summary-text">{snapshot.summary}</div>
            <div class="row-actions" style={{ marginTop: '6px' }}>
              <button
                type="button"
                class="btn btn-soft btn-sm"
                data-testid="security-rescan-btn"
                disabled={busy}
                onClick={() => void onRunAction('security_scan', {}, '已完成全盘安全体检')}
              >
                <Icon name="refresh" size={13} />
                <span>立即全盘体检</span>
              </button>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid="security-heal-btn"
                disabled={busy}
                onClick={() => void handleOpenHealPreview()}
              >
                <Icon name="zap" size={13} />
                <span>{`一键自愈 (${snapshot.autoHealableCount + snapshot.blockingCount})`}</span>
              </button>
              {onNavigate ? (
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  onClick={() => onNavigate('settings', 'vault')}
                >
                  <Icon name="lock" size={13} />
                  <span>凭据保险库</span>
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <div class="sec-hero-kpis">
          <div class="kpi sec-kpi-card" data-testid="security-kpi-assets">
            <div class="kpi-top">
              <span class="kpi-label">受守护资产</span>
              <Icon name="boxes" size={14} />
            </div>
            <div class="kpi-val num">{snapshot.assetCounts.total}</div>
            <div class="row-sub">{`Skill ${snapshot.assetCounts.skills} · MCP ${snapshot.assetCounts.mcp} · CLI ${snapshot.assetCounts.cli}`}</div>
          </div>

          <div class="kpi sec-kpi-card" data-testid="security-kpi-blocked">
            <div class="kpi-top">
              <span class="kpi-label">近 7 日拦截 / 隔离</span>
              <Icon name="lock" size={14} />
            </div>
            <div class="kpi-val num">{snapshot.recentBlockedCount7d}</div>
            <div class="row-sub mono">{`Vault: ${snapshot.vault.activeBackend}`}</div>
          </div>

          <div class="kpi sec-kpi-card" data-testid="security-kpi-tier">
            <div class="kpi-top">
              <span class="kpi-label">安全档位</span>
              <Icon name="sliders" size={14} />
            </div>
            <div class="seg sec-tier-seg" role="group" aria-label="安全档位切换">
              {TIER_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  class="seg-btn"
                  data-testid={`security-tier-${opt.id}`}
                  data-active={snapshot.policy.tier === opt.id ? 'true' : 'false'}
                  disabled={busy}
                  title={opt.hint}
                  onClick={() => handleTierSwitch(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <div class="row-sub">{TIER_OPTIONS.find(t => t.id === snapshot.policy.tier)?.hint}</div>
          </div>
        </div>
      </section>

      {/* 2. 三标签主导航 */}
      <div class="seg sec-subtabs" data-testid="security-tabs" role="tablist" aria-label="安全中心视图切换">
        <button
          type="button"
          role="tab"
          class="seg-btn"
          data-testid="security-tab-assets"
          data-active={subTab === 'assets' ? 'true' : 'false'}
          onClick={() => setSubTab('assets')}
        >
          {`外部资产体检 (${snapshot.assetCounts.total})`}
        </button>
        <button
          type="button"
          role="tab"
          class="seg-btn"
          data-testid="security-tab-privacy"
          data-active={subTab === 'privacy' ? 'true' : 'false'}
          onClick={() => setSubTab('privacy')}
        >
          隐私与脱敏规则
        </button>
        <button
          type="button"
          role="tab"
          class="seg-btn"
          data-testid="security-tab-audit"
          data-active={subTab === 'audit' ? 'true' : 'false'}
          onClick={() => setSubTab('audit')}
        >
          {`拦截与自愈日志 (${snapshot.recentAudits.length})`}
        </button>
      </div>

      {/* 3A. 外部资产体检 & 六维安全检查 */}
      {subTab === 'assets' ? (
        <div class="sec-stack" data-testid="security-panel-assets">
          <div class="card">
            <div class="card-head">
              <h3 class="card-title">六维安全态势检查（L1 静默 / L2 一键 / L3 应急）</h3>
              <span class="row-sub">{`可自动修复 ${snapshot.autoHealableCount} 项 · 阻断 ${snapshot.blockingCount} 项`}</span>
            </div>
            <div class="sec-checks-grid">
              {snapshot.checks.map(chk => (
                <div key={chk.id} class="sec-check-item" data-status={chk.status}>
                  <div class="row-title" style={{ justifyContent: 'space-between' }}>
                    <span>{chk.title}</span>
                    <div class="row-actions" style={{ gap: '4px' }}>
                      <span class="pill pill-neutral">{chk.tier}</span>
                      <span class={`pill ${CHECK_STATUS_PILL[chk.status].cls}`}>{CHECK_STATUS_PILL[chk.status].label}</span>
                    </div>
                  </div>
                  <div class="row-sub">{chk.summary}</div>
                </div>
              ))}
            </div>
          </div>

          <div class="card">
            <div class="card-head">
              <h3 class="card-title">外部资产台账（Skills / MCP / CLI / 检疫区）</h3>
              <div class="row-actions">
                <div class="seg" role="group" aria-label="按资产类型筛选">
                  {([
                    ['all', '全部'],
                    ['skill', 'Skills'],
                    ['mcp', 'MCP'],
                    ['cli', 'CLI'],
                    ['quarantined', `检疫 (${snapshot.assetCounts.quarantined})`],
                  ] as const).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      class="seg-btn"
                      data-testid={`security-filter-${id}`}
                      data-active={assetFilter === id ? 'true' : 'false'}
                      onClick={() => setAssetFilter(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredAssets.length === 0 ? (
              <div class="row-sub" style={{ padding: '16px 4px' }}>
                当前筛选下暂无已登记的外部资产。安装外部 Skill 或接入宿主 MCP 后会自动纳入零信任台账。
              </div>
            ) : (
              <div class="sec-asset-list">
                {filteredAssets.map(asset => (
                  <button
                    key={asset.id}
                    type="button"
                    class="row-card sec-asset-row"
                    data-testid={`security-asset-${asset.id}`}
                    onClick={() => {
                      setShowTechEvidence(false)
                      setSelectedAsset(asset)
                    }}
                  >
                    <div class="row-main" style={{ textAlign: 'left' }}>
                      <div class="row-title">
                        <span>{asset.name}</span>
                        <span class="row-sub mono">{`${KIND_LABELS[asset.kind]} · ${asset.sourceLabel}`}</span>
                      </div>
                      <div class="row-sub">{asset.summary}</div>
                    </div>
                    {/* 严格遵守单卡 <= 3 胶囊原则：来源信任、权限等级、当前状态 */}
                    <div class="row-actions">
                      <span class="pill pill-neutral">{asset.trustLabel}</span>
                      <span class="pill pill-accent">{asset.riskLevel}</span>
                      <span class={`pill ${STATUS_PILL_CLASS[asset.status]}`}>{asset.statusLabel}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* 3B. 隐私与脱敏规则 */}
      {subTab === 'privacy' ? (
        <div class="sec-stack" data-testid="security-panel-privacy">
          <div class="card">
            <div class="card-head">
              <h3 class="card-title">主动防护开关</h3>
              <span class="row-sub">{`Vault 主密钥保护：${snapshot.vault.activeBackend}${snapshot.vault.degraded ? '（已诚实降级）' : ''}`}</span>
            </div>
            <div class="sec-switch-list">
              <div class="row-card">
                <div class="row-main">
                  <div class="row-title">全栈反遥测矩阵（DO_NOT_TRACK / NO_TELEMETRY）</div>
                  <div class="row-sub">所有外部 MCP、CLI 与子进程自动注入 21 项反遥测开关，阻断静默使用数据上报。</div>
                </div>
                <Switch
                  checked={snapshot.policy.antiTelemetry}
                  disabled={busy}
                  testId="security-switch-antitelemetry"
                  onChange={() => void onRunAction('security_update_policy', { antiTelemetry: !snapshot.policy.antiTelemetry }, '已更新反遥测策略')}
                />
              </div>
              <div class="row-card">
                <div class="row-main">
                  <div class="row-title">L1 静默安全自愈（零破坏性）</div>
                  <div class="row-sub">启动与更新时自动维持 .git/info/exclude 零污染托管段、凭据文件 0600 权限与过期检疫清理。</div>
                </div>
                <Switch
                  checked={snapshot.policy.autoHealL1}
                  disabled={busy}
                  testId="security-switch-autol1"
                  onChange={() => void onRunAction('security_update_policy', { autoHealL1: !snapshot.policy.autoHealL1 }, '已更新 L1 自动自愈策略')}
                />
              </div>
            </div>
          </div>

          <div class="card" data-testid="security-dlp-sandbox">
            <div class="card-head">
              <h3 class="card-title">实时出站脱敏演练（DataGuard 三级 DLP）</h3>
              <div class="row-actions">
                <select
                  class="select"
                  style={{ width: 'auto', padding: '4px 8px', fontSize: '12px' }}
                  value={dlpDirection}
                  onChange={e => setDlpDirection((e.target as HTMLSelectElement).value as typeof dlpDirection)}
                >
                  <option value="outbound-mcp">出站至外部 MCP</option>
                  <option value="outbound-model">出站至远端模型</option>
                  <option value="storage-log">本地日志 / 记忆落盘</option>
                </select>
                <button
                  type="button"
                  class="btn btn-primary btn-sm"
                  data-testid="security-dlp-run-btn"
                  disabled={busy}
                  onClick={() => void handleDlpPreview()}
                >
                  立即演练脱敏
                </button>
              </div>
            </div>
            <textarea
              class="textarea"
              data-testid="security-dlp-input"
              rows={3}
              value={dlpInput}
              onInput={e => setDlpInput((e.target as HTMLTextAreaElement).value)}
              placeholder="粘贴一段含 API Key、手机号、身份证、银行卡或本机路径的文本测试出站防护效果…"
            />
            {dlpResult ? (
              <div class="sec-dlp-result" data-testid="security-dlp-output">
                <div class="row-title" style={{ justifyContent: 'space-between' }}>
                  <span>{dlpResult.summary}</span>
                  <span class={`pill ${dlpResult.action === 'block' ? 'pill-error' : dlpResult.action === 'redact' ? 'pill-warn' : 'pill-ok'}`}>
                    {dlpResult.action === 'block' ? '已阻断' : dlpResult.action === 'redact' ? '已脱敏放行' : '安全放行'}
                  </span>
                </div>
                <pre class="ld-preview-pre">{dlpResult.sanitizedText}</pre>
              </div>
            ) : null}
          </div>

          <div class="card" data-testid="security-confidential-editor">
            <div class="card-head">
              <h3 class="card-title">项目机密源码边界（.scale/confidential.ignore）</h3>
              <button
                type="button"
                class="btn btn-primary btn-sm"
                data-testid="security-save-ignore-btn"
                disabled={busy}
                onClick={() => void handleSaveIgnore()}
              >
                保存边界规则
              </button>
            </div>
            <div class="row-sub" style={{ marginBottom: '8px' }}>
              语法与 .gitignore 相同（支持 ! 取反），命中规则的文件禁止外发至外部 MCP 或云端技能。
            </div>
            <textarea
              class="textarea"
              data-testid="security-ignore-textarea"
              rows={6}
              value={ignoreDraft}
              onInput={e => {
                dirtyIgnoreRef.current = true
                setIgnoreDraft((e.target as HTMLTextAreaElement).value)
              }}
            />
          </div>
        </div>
      ) : null}

      {/* 3C. 拦截与自愈日志 */}
      {subTab === 'audit' ? (
        <div class="sec-stack" data-testid="security-panel-audit">
          <div class="card">
            <div class="card-head">
              <div class="row-title">
                <span>链式防篡改审计轨迹</span>
                <span class={`pill ${snapshot.auditChain.intact ? 'pill-ok' : 'pill-error'}`} data-testid="security-audit-chain-pill">
                  {snapshot.auditChain.intact ? `哈希链完整 (${snapshot.auditChain.count})` : '审计链异常'}
                </span>
              </div>
              <div class="row-actions">
                <button
                  type="button"
                  class="btn btn-soft btn-sm"
                  data-testid="security-export-md-btn"
                  disabled={busy}
                  onClick={() => void handleExportAudit('md')}
                >
                  <Icon name="download" size={13} />
                  <span>导出 Markdown</span>
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm"
                  data-testid="security-export-json-btn"
                  disabled={busy}
                  onClick={() => void handleExportAudit('json')}
                >
                  <span>导出 JSON</span>
                </button>
              </div>
            </div>

            {snapshot.recentAudits.length === 0 ? (
              <div class="row-sub" style={{ padding: '14px 4px' }}>
                尚无安全审计事件。切换策略档位、执行一键自愈或触发隔离操作后将自动写入脱敏链式日志。
              </div>
            ) : (
              <div class="sec-asset-list">
                {snapshot.recentAudits.map(ev => (
                  <div key={`${ev.seq}-${ev.entryHash}`} class="row-card">
                    <div class="row-main">
                      <div class="row-title">
                        <span class="mono">{`#${ev.seq}`}</span>
                        <span>{ev.action}</span>
                        <span class="row-sub">{formatTimeShort(ev.timestamp)}</span>
                      </div>
                      <div class="row-sub mono">{ev.detail}</div>
                    </div>
                    <div class="row-actions">
                      <span class="pill pill-neutral">{ev.actor}</span>
                      <span class={`pill ${ev.outcome === 'ok' ? 'pill-ok' : ev.outcome === 'warn' ? 'pill-warn' : 'pill-error'}`}>
                        {ev.outcome}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* 资产详情侧滑抽屉（usePresence 可打断进退场） */}
      <Drawer
        open={Boolean(selectedAsset)}
        title={selectedAsset ? `${KIND_LABELS[selectedAsset.kind]} · ${selectedAsset.name}` : '资产详情'}
        onClose={() => setSelectedAsset(null)}
        footer={selectedAsset?.quarantineId ? (
          <button
            type="button"
            class="btn btn-danger btn-sm"
            data-testid="security-drawer-purge-btn"
            disabled={busy}
            onClick={() => setPurgeTargetId(selectedAsset.quarantineId!)}
          >
            永久清除隔离记录
          </button>
        ) : undefined}
      >
        {selectedAsset ? (
          <div class="sec-stack" data-testid="security-asset-drawer-body">
            <div class="row-actions">
              <span class="pill pill-neutral">{selectedAsset.trustLabel}</span>
              <span class="pill pill-accent">{selectedAsset.riskLevel}</span>
              <span class={`pill ${STATUS_PILL_CLASS[selectedAsset.status]}`}>{selectedAsset.statusLabel}</span>
            </div>
            <div class="row-sub" style={{ fontSize: '13px', color: 'var(--ink-1)', lineHeight: 1.55 }}>
              {selectedAsset.summary}
            </div>
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              style={{ width: 'fit-content' }}
              data-testid="security-toggle-evidence-btn"
              onClick={() => setShowTechEvidence(v => !v)}
            >
              {showTechEvidence ? '收起技术证据' : '查看技术证据'}
            </button>
            {showTechEvidence ? (
              <pre class="ld-preview-pre">{selectedAsset.detailLines.join('\n') || '无额外技术证据'}</pre>
            ) : null}
          </div>
        ) : null}
      </Drawer>

      {/* 脱敏报告导出预览抽屉 */}
      <Drawer
        open={Boolean(exportPreview)}
        title={exportPreview ? `脱敏审计报告 · ${exportPreview.filename}` : '导出报告'}
        onClose={() => setExportPreview(null)}
        footer={exportPreview ? (
          <button type="button" class="btn btn-primary btn-sm" onClick={handleCopyExport}>
            <Icon name="copy" size={13} />
            <span>复制报告全文</span>
          </button>
        ) : undefined}
      >
        {exportPreview ? (
          <pre class="ld-preview-pre" data-testid="security-export-preview">{exportPreview.content}</pre>
        ) : null}
      </Drawer>

      {/* 一键安全自愈二次确认弹窗（usePresence 驱动） */}
      <ConfirmDialog
        open={healConfirmOpen}
        testId="security-heal-confirm"
        title="确认执行安全一键自愈"
        message={
          healPreview
            ? `预计评分 ${healPreview.beforeScore} → ${healPreview.estimatedAfterScore}，将执行 ${healPreview.planItems.length} 项 L1/L2 自愈${healPreview.planItems.some(p => p.backupRequired) ? '（修改 MCP 配置前自动创建回滚备份）' : ''}${healPreview.l3EmergencyItems.length > 0 ? `；另检出 ${healPreview.l3EmergencyItems.length} 项 L3 高危项。` : '。'}`
            : '将按最小破坏原则自动补齐安全策略、升级凭据库并迁移明文密钥。'
        }
        confirmLabel={allowL3Quarantine ? '执行自愈并隔离 L3 高危项' : '执行 L1/L2 一键自愈'}
        busy={busy}
        onConfirm={() => void handleApplyHeal()}
        onCancel={() => setHealConfirmOpen(false)}
      />

      {/* 检疫区永久清除确认弹窗 */}
      <ConfirmDialog
        open={Boolean(purgeTargetId)}
        testId="security-purge-confirm"
        title="确认永久清除隔离记录？"
        message={`将永久删除隔离记录 ${purgeTargetId ?? ''} 及其取证载荷，此操作不可撤销。`}
        confirmLabel="确认永久清除"
        danger
        busy={busy}
        onConfirm={() => void handleConfirmPurgeQuarantine()}
        onCancel={() => setPurgeTargetId(null)}
      />
    </div>
  )
}
