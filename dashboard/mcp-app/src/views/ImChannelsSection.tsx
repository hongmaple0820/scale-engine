import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { PaginationBar } from '../components/PaginationBar'
import { EmptyState } from '../components/StateNotice'
import { Switch } from '../components/Switch'
import { ViewModeToggle } from '../components/ViewModeToggle'
import { paginateItems, readViewPref, saveViewPref, type ViewMode } from '../utils/pagination'
import type {
  AppActionResponse,
  ChannelConfigEntry,
  ChannelDescriptor,
  ChannelKind,
  DailyGovernanceDigest,
  ImAcceptMode,
  ImGovernancePolicy,
  ImGroupTriggerMode,
  ImHubSnapshot,
  ImOutboxReceipt,
  ImScenarioConfig,
  StudioAppState,
} from '../types'
import { ImOnboardingModal } from './ImOnboardingModal'

interface ImChannelsSectionProps {
  state: StudioAppState
  imHub: ImHubSnapshot
  busy: boolean
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

const SCENARIO_ITEMS: ReadonlyArray<{ key: keyof ImScenarioConfig; label: string; desc: string }> = [
  { key: 'remoteCodingControl', label: '远程编码控制', desc: '通过 /scale 指令在 IM 群内遥控受控 Agent 队列' },
  { key: 'approvalCards', label: '审批卡片回执', desc: '媒体预算与 L3 规范进化通过 /approve /reject 交互处理' },
  { key: 'contentCreationTrigger', label: '内容创作触发', desc: '使用 /create 直接在项目隔离目录触发四轨创作' },
  { key: 'chatMemoryCapture', label: '群聊记忆捕获', desc: '通过 /remember 将决策沉淀到记忆库并可回溯检索' },
  { key: 'dailyGovernanceDigest', label: '每日治理巡检', desc: '定时汇总健康分值、Token 节省与高频门禁命中日报' },
  { key: 'projectRouteIsolation', label: '项目路由隔离', desc: '按活跃工作区绑定独立 IM 群聊与密钥凭据引用' },
]

const FEISHU_AUTH_LABELS: Record<string, string> = {
  authorized: '已授权',
  pending: '待扫码',
  expired: '已过期',
  'cli-missing': '未装 CLI',
}

const OUTBOX_STATUS_LABELS: Record<string, string> = {
  sent: '已发送',
  'dry-run': '预演',
  failed: '失败',
}

function FeishuAuthCard({
  imHub,
  chats,
  selectedChatId,
  busy,
  onStartQr,
  onRefreshChats,
  onSelectChat,
  onBindChat,
}: {
  imHub: ImHubSnapshot
  chats: Array<{ chatId: string; name: string; memberCount?: number }>
  selectedChatId: string
  busy: boolean
  onStartQr: () => void
  onRefreshChats: () => void
  onSelectChat: (id: string) => void
  onBindChat: () => void
}) {
  const auth = imHub.feishuAuth
  const isAuthed = auth.state === 'authorized'
  return (
    <div class="hero" data-testid="feishu-qr-card">
      <div class="hero-left">
        <div>
          <div class="row-title">
            <span>飞书扫码授权与群聊绑定</span>
            <span class={`pill pill-${isAuthed ? 'ok' : auth.state === 'cli-missing' ? 'error' : 'warn'}`}>{FEISHU_AUTH_LABELS[auth.state] ?? auth.state}</span>
            {auth.identity ? <span class="row-sub">{auth.identity}</span> : null}
          </div>
          <div class="row-sub" style={{ marginTop: '4px' }}>
            {auth.tenantName ? `组织: ${auth.tenantName}` : auth.cliAvailable ? 'lark-cli 已就绪，可扫码授权并拉取群聊列表' : '未检测到 lark-cli，可在下方配置其他 6 大 IM 通道'}
          </div>
        </div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-primary btn-sm" data-testid="feishu-qr-start-btn" disabled={busy} onClick={onStartQr}>
          <Icon name="zap" size={13} /><span>一键飞书扫码授权</span>
        </button>
        <button type="button" class="btn btn-ghost btn-sm" data-testid="feishu-list-chats-btn" disabled={busy} onClick={onRefreshChats}>
          拉取群聊
        </button>
        {chats.length > 0 ? (
          <>
            <select class="select" style={{ width: '190px' }} data-testid="feishu-chat-select" value={selectedChatId} onChange={e => onSelectChat((e.target as HTMLSelectElement).value)}>
              {chats.map(c => <option key={c.chatId} value={c.chatId}>{`${c.name}${c.memberCount ? ` (${c.memberCount}人)` : ''}`}</option>)}
            </select>
            <button type="button" class="btn btn-soft btn-sm" data-testid="feishu-bind-chat-btn" disabled={busy || !selectedChatId} onClick={onBindChat}>
              绑定群聊
            </button>
          </>
        ) : null}
      </div>
    </div>
  )
}

function FeishuQrModal({
  qr,
  busy,
  onPoll,
  onClose,
}: {
  qr: NonNullable<AppActionResponse['qr']> | null
  busy: boolean
  onPoll: () => void
  onClose: () => void
}) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Register synchronously on DOM commit so Escape works immediately once the modal is visible
  useLayoutEffect(() => {
    if (!qr) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [Boolean(qr)])
  if (!qr) return null
  return (
    <div class="cmd-backdrop" data-testid="feishu-qr-modal" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div class="qr-modal-card" role="dialog" aria-label="飞书扫码授权">
        <div class="card-head" style={{ marginBottom: 0 }}>
          <h3 class="card-title">飞书扫码授权</h3>
          <span class={`pill pill-${qr.state === 'authorized' ? 'ok' : 'warn'}`}>{qr.state}</span>
        </div>
        {qr.qrSvg ? <div class="qr-svg-wrap" data-testid="feishu-qr-svg" dangerouslySetInnerHTML={{ __html: qr.qrSvg }} /> : null}
        <div class="row-sub">{qr.message}</div>
        {qr.loginUrl ? (
          <a class="btn btn-ghost btn-sm" href={qr.loginUrl} target="_blank" rel="noreferrer">
            <Icon name="externalLink" size={13} /><span>打开飞书 OAuth 授权链接</span>
          </a>
        ) : null}
        <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}>关闭</button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="feishu-qr-poll-btn" disabled={busy} onClick={onPoll}>
            刷新授权状态
          </button>
        </div>
      </div>
    </div>
  )
}

function ImChannelCard({
  desc,
  cfg,
  busy,
  onConfigure,
  onGuide,
  onOpenConsole,
  onTest,
}: {
  desc: ChannelDescriptor
  cfg?: ChannelConfigEntry
  busy: boolean
  onConfigure: (desc: ChannelDescriptor, existing?: ChannelConfigEntry) => void
  onGuide: (desc: ChannelDescriptor, existing?: ChannelConfigEntry) => void
  onOpenConsole: (url: string, label: string) => void
  onTest: (ch: ChannelConfigEntry, dryRun: boolean) => void
}) {
  const isReadonly = desc.kind === 'wechat-readonly' || desc.capabilities?.readOnly
  const label = desc.displayName ?? desc.name
  const inbound = desc.supportsInboundCommands || desc.capabilities?.inbound
  const outbound = desc.supportsOutbound || desc.capabilities?.outbound

  const capabilities = [
    inbound ? '入站指令' : '',
    outbound ? '主动推送' : '',
    desc.supportsQrBind ? '扫码引导' : '',
    desc.supportsSignSecret ? '加签校验' : '',
  ].filter(Boolean)

  return (
    <div class="channel-card" data-testid={`im-channel-card-${desc.kind}`}>
      <div>
        <div class="row-actions" style={{ justifyContent: 'space-between' }}>
          <span class="row-title">{label}</span>
          <span class={`pill pill-${cfg?.enabled ? 'ok' : isReadonly ? 'accent' : 'neutral'}`}>
            {isReadonly ? '只读情报' : cfg?.enabled ? '已启用' : '待配置'}
          </span>
        </div>
        <div class="row-sub" style={{ marginTop: '6px' }}>{desc.description}</div>
        {capabilities.length > 0 ? (
          <div class="meta-flow" style={{ marginTop: '5px' }}>{capabilities.join(' · ')}</div>
        ) : null}
        {cfg?.secretRef ? (
          <div class="mono" style={{ marginTop: '5px' }}>{cfg.secretHint ? `凭据: ${cfg.secretHint}` : `引用: ${cfg.secretRef}`}</div>
        ) : null}
      </div>
      <div class="row-actions" style={{ flexWrap: 'wrap' }}>
        {!isReadonly ? (
          <button type="button" class="btn btn-soft btn-sm" data-testid={`im-channel-guide-${desc.kind}`} disabled={busy} onClick={() => onGuide(desc, cfg)}>扫码 / 引导</button>
        ) : null}
        {!isReadonly ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-channel-config-${desc.kind}`} onClick={() => onConfigure(desc, cfg)}>配置接入</button>
        ) : null}
        {desc.consoleUrl && !isReadonly ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-channel-console-${desc.kind}`} onClick={() => onOpenConsole(desc.consoleUrl!, desc.consoleLabel ?? label)}>控制台</button>
        ) : null}
        {desc.docsUrl ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-channel-docs-${desc.kind}`} onClick={() => onOpenConsole(desc.docsUrl!, `${label} 官方文档`)}>文档</button>
        ) : null}
        {cfg ? (
          <button type="button" class="btn btn-soft btn-sm" data-testid={`im-channel-test-${cfg.id}`} disabled={busy} onClick={() => onTest(cfg, true)}>连通测试</button>
        ) : null}
        {cfg && !isReadonly ? (
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-channel-live-${cfg.id}`} disabled={busy} onClick={() => onTest(cfg, false)}>实发</button>
        ) : null}
      </div>
    </div>
  )
}

function MultiImMatrixPanel({
  descriptors,
  channels,
  busy,
  onConfigure,
  onGuide,
  onOpenConsole,
  onTest,
}: {
  descriptors: ChannelDescriptor[]
  channels: ChannelConfigEntry[]
  busy: boolean
  onConfigure: (desc: ChannelDescriptor, existing?: ChannelConfigEntry) => void
  onGuide: (desc: ChannelDescriptor, existing?: ChannelConfigEntry) => void
  onOpenConsole: (url: string, label: string) => void
  onTest: (ch: ChannelConfigEntry, dryRun: boolean) => void
}) {
  return (
    <div class="card" data-testid="im-channels-matrix">
      <div class="card-head">
        <h3 class="card-title">{`多平台 IM 通道 (${descriptors.length} 个渠道)`}</h3>
        <span class="row-sub">密钥加密保存于本机，不写入项目仓库</span>
      </div>
      <div class="channel-grid">
        {descriptors.map(desc => (
          <ImChannelCard
            key={desc.kind}
            desc={desc}
            cfg={channels.find(c => c.kind === desc.kind)}
            busy={busy}
            onConfigure={onConfigure}
            onGuide={onGuide}
            onOpenConsole={onOpenConsole}
            onTest={onTest}
          />
        ))}
      </div>
    </div>
  )
}

function ImGovernanceAndScenariosPanel({
  scenarios,
  governance,
  digest,
  busy,
  onToggleScenario,
  onSaveGovernance,
  onPreviewDigest,
  onTestSend,
}: {
  scenarios: ImScenarioConfig
  governance?: ImGovernancePolicy
  digest: DailyGovernanceDigest | null
  busy: boolean
  onToggleScenario: (key: keyof ImScenarioConfig) => void
  onSaveGovernance: (policy: Partial<ImGovernancePolicy>) => void
  onPreviewDigest: () => void
  onTestSend: () => void
}) {
  const [acceptMode, setAcceptMode] = useState<ImAcceptMode>(governance?.acceptMode ?? 'observe')
  const [groupTrigger, setGroupTrigger] = useState<ImGroupTriggerMode>(governance?.groupTrigger ?? 'mention-only')
  const [sendersText, setSendersText] = useState((governance?.allowedSenders ?? []).join(', '))

  useEffect(() => {
    if (!governance) return
    setAcceptMode(governance.acceptMode)
    setGroupTrigger(governance.groupTrigger)
    setSendersText(governance.allowedSenders.join(', '))
  }, [governance?.acceptMode, governance?.groupTrigger, governance?.updatedAt])

  const acceptLabels: ReadonlyArray<[ImAcceptMode, string]> = [
    ['off', '关闭 (off)'],
    ['observe', '演练记录 (observe)'],
    ['auto', '自动接单 (auto)'],
  ]

  return (
    <div class="card" data-testid="im-scenarios-board">
      <div class="card-head">
        <h3 class="card-title">准入治理与自动化场景</h3>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-testid="preview-digest-btn" disabled={busy} onClick={onPreviewDigest}>
            预览今日巡检日报
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="im-test-send-btn" disabled={busy} onClick={onTestSend}>
            一键发送测试消息
          </button>
        </div>
      </div>

      <div class="im-gov-strip" data-testid="im-governance-panel">
        <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
          <div class="row-actions">
            <span class="field-label">自动化托管等级：</span>
            <div class="seg">
              {acceptLabels.map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  class="seg-btn"
                  data-testid={`im-accept-${mode}`}
                  data-active={acceptMode === mode ? 'true' : 'false'}
                  onClick={() => setAcceptMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div class="row-actions">
            <Switch
              checked={groupTrigger === 'all-messages'}
              label={groupTrigger === 'all-messages' ? '群内全量消息触发' : '群内仅 @机器人 触发'}
              testId="im-group-trigger-switch"
              onChange={() => setGroupTrigger(m => (m === 'all-messages' ? 'mention-only' : 'all-messages'))}
            />
          </div>
        </div>
        <div class="row-actions" style={{ marginTop: '8px' }}>
          <input
            class="input"
            style={{ flex: 1 }}
            data-testid="im-allowed-senders-input"
            placeholder="允许派发任务的白名单账号（逗号分隔，例如 ou_alice, @maple）"
            value={sendersText}
            onInput={e => setSendersText((e.target as HTMLInputElement).value)}
          />
          <button
            type="button"
            class="btn btn-soft btn-sm"
            data-testid="im-governance-save-btn"
            disabled={busy}
            onClick={() => onSaveGovernance({
              acceptMode,
              groupTrigger,
              allowedSenders: sendersText.split(/[,，]/).map(s => s.trim()).filter(Boolean),
            })}
          >
            保存准入策略
          </button>
        </div>
      </div>

      <div class="scenario-grid" style={{ marginTop: '12px' }}>
        {SCENARIO_ITEMS.map(item => (
          <div key={item.key} class="scenario-card">
            <div class="row-main" style={{ minWidth: 0 }}>
              <div class="row-title">{item.label}</div>
              <div class="row-sub">{item.desc}</div>
            </div>
            <Switch checked={Boolean(scenarios[item.key])} disabled={busy} testId={`im-scenario-${item.key}`} onChange={() => onToggleScenario(item.key)} />
          </div>
        ))}
      </div>
      {digest ? (
        <pre class="prompt-code-box" style={{ marginTop: '12px' }} data-testid="digest-preview-card">{digest.markdown}</pre>
      ) : null}
    </div>
  )
}

function OutboxReceiptRow({ rec, busy, onRetry }: { rec: ImOutboxReceipt; busy: boolean; onRetry: (receiptId: string, dryRun: boolean) => void }) {
  const ts = rec.createdAt ? new Date(rec.createdAt).toLocaleString() : ''
  return (
    <div class="row-card" data-testid="im-outbox-row">
      <div class="row-main">
        <div class="row-title">
          <span class="meta-kind">{rec.kind}</span>
          <span class={`pill pill-${rec.status === 'sent' ? 'ok' : rec.status === 'dry-run' ? 'neutral' : 'error'}`}>{OUTBOX_STATUS_LABELS[rec.status] ?? rec.status}</span>
          <span>{rec.summary}</span>
          <span class="row-sub num">{`第 ${rec.attempts} 次${ts ? ` · ${ts}` : ''}`}</span>
        </div>
        <div class="row-sub mono">{rec.error ? `${rec.text} · 失败: ${rec.error}` : rec.text}</div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-outbox-retry-${rec.id}`} disabled={busy} onClick={() => onRetry(rec.id, true)}>
          预演重试
        </button>
        <button type="button" class="btn btn-soft btn-sm" data-testid={`im-outbox-live-retry-${rec.id}`} disabled={busy} onClick={() => onRetry(rec.id, false)}>
          实发重试
        </button>
      </div>
    </div>
  )
}

function OutboxReceiptsPanel({
  receipts,
  busy,
  onRetry,
}: {
  receipts: ImOutboxReceipt[]
  busy: boolean
  onRetry: (receiptId: string, dryRun: boolean) => void
}) {
  const [viewMode, setViewMode] = useState<ViewMode>(() => readViewPref('scale.view.im-outbox', ['list', 'table'] as const, 'list'))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(12)
  const paged = useMemo(() => paginateItems(receipts, page, pageSize), [receipts, page, pageSize])

  return (
    <div class="card" style={{ paddingBottom: '6px' }} data-testid="im-outbox-panel">
      <div class="card-head" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <h3 class="card-title">{`投递回执与重试队列 (${receipts.length})`}</h3>
        {receipts.length > 0 ? (
          <ViewModeToggle
            value={viewMode}
            modes={['list', 'table']}
            onChange={m => { setViewMode(m); saveViewPref('scale.view.im-outbox', m) }}
            testId="im-outbox-view-toggle"
          />
        ) : null}
      </div>
      {receipts.length === 0 ? (
        <EmptyState icon="send" title="暂无投递回执记录" description="在上方 IM 通道执行连通测试或实发后，将在此记录每次回执与重试状态。" />
      ) : viewMode === 'table' ? (
        <div class="table-wrap" data-testid="im-outbox-table">
          <table class="data-table">
            <thead><tr><th>渠道</th><th>状态</th><th>摘要与内容</th><th>次数</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
            <tbody>
              {paged.items.map(rec => (
                <tr key={rec.id} data-testid="im-outbox-row">
                  <td class="mono">{rec.kind}</td>
                  <td><span class={`pill pill-${rec.status === 'sent' ? 'ok' : rec.status === 'dry-run' ? 'neutral' : 'error'}`}>{OUTBOX_STATUS_LABELS[rec.status] ?? rec.status}</span></td>
                  <td class="cell-desc" title={rec.error ? `${rec.text} · ${rec.error}` : rec.text}>{`${rec.summary} · ${rec.text}`}</td>
                  <td class="mono num">{rec.attempts}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
                      <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-outbox-retry-${rec.id}`} disabled={busy} onClick={() => onRetry(rec.id, true)}>预演</button>
                      <button type="button" class="btn btn-soft btn-sm" data-testid={`im-outbox-live-retry-${rec.id}`} disabled={busy} onClick={() => onRetry(rec.id, false)}>实发</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div class="list">
          {paged.items.map(rec => (
            <OutboxReceiptRow key={rec.id} rec={rec} busy={busy} onRetry={onRetry} />
          ))}
        </div>
      )}
      {receipts.length > 0 ? (
        <PaginationBar
          page={paged.page}
          pageSize={paged.pageSize}
          total={paged.total}
          onPageChange={setPage}
          onPageSizeChange={n => { setPageSize(n); setPage(1) }}
          pageSizeOptions={[12, 24, 48]}
          testId="im-outbox-pagination"
          unitLabel="条回执"
        />
      ) : null}
    </div>
  )
}

function ChannelConfigDrawer({
  target,
  busy,
  onClose,
  onSave,
}: {
  target: { desc: ChannelDescriptor; existing?: ChannelConfigEntry } | null
  busy: boolean
  onClose: () => void
  onSave: (payload: Record<string, unknown>, testAfterSave: boolean) => void
}) {
  const [name, setName] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [credMode, setCredMode] = useState<'vault' | 'env'>('vault')
  const [secretPlaintext, setSecretPlaintext] = useState('')
  const [secretRef, setSecretRef] = useState('')
  const [targetId, setTargetId] = useState('')
  const [prefix, setPrefix] = useState('/scale')
  const [signPlain, setSignPlain] = useState('')
  const [appId, setAppId] = useState('')
  const [qqTransportMode, setQqTransportMode] = useState<'websocket' | 'webhook'>('websocket')
  const [qqSandbox, setQqSandbox] = useState(false)

  useEffect(() => {
    if (!target) return
    const existing = target.existing
    const defaultEnv = target.desc.requiredSecretEnvHint ?? target.desc.defaultSecretEnv ?? ''
    setName(existing?.name ?? target.desc.displayName ?? target.desc.name)
    setEnabled(existing?.enabled ?? true)
    setCredMode(existing?.secretRef?.startsWith('$') ? 'env' : 'vault')
    setSecretPlaintext('')
    setSecretRef(existing?.secretRef?.startsWith('$') ? existing.secretRef : defaultEnv)
    setTargetId(existing?.targetId ?? '')
    setPrefix(existing?.commandPrefix ?? '/scale')
    setSignPlain('')
    setAppId(existing?.appId ?? '')
    setQqTransportMode(existing?.qqTransportMode ?? 'websocket')
    setQqSandbox(Boolean(existing?.qqSandbox))
  }, [target])

  const validEnvRef = credMode !== 'env' || !secretRef.trim() || /^\$[A-Z][A-Z0-9_]*$/.test(secretRef.trim())
  const buildPayload = () => ({
    ...(target?.existing?.id ? { id: target.existing.id } : {}),
    kind: target!.desc.kind,
    name: name.trim() || target!.desc.displayName || target!.desc.name,
    enabled,
    ...(credMode === 'vault' && secretPlaintext.trim() ? { secretPlaintext: secretPlaintext.trim() } : {}),
    ...(credMode === 'env' && secretRef.trim() ? { secretRef: secretRef.trim() } : {}),
    ...(target!.desc.kind === 'dingtalk' && signPlain.trim() ? { signSecretPlaintext: signPlain.trim() } : {}),
    ...((target!.desc.kind === 'discord' || target!.desc.kind === 'qq') && appId.trim() ? { appId: appId.trim() } : {}),
    ...(target!.desc.kind === 'qq' ? { qqTransportMode, qqSandbox } : {}),
    ...(targetId.trim() ? { targetId: targetId.trim() } : {}),
    commandPrefix: prefix.trim() || '/scale',
  })

  return (
    <Drawer
      open={Boolean(target)}
      title={`配置通道 · ${target?.desc.displayName ?? target?.desc.name ?? ''}`}
      onClose={onClose}
      footer={target ? (
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button type="button" class="btn btn-soft" disabled={busy || !validEnvRef} onClick={() => onSave(buildPayload(), true)}>
            保存并测试连通
          </button>
          <button type="button" class="btn btn-primary" data-testid="im-channel-save-btn" disabled={busy || !validEnvRef} onClick={() => onSave(buildPayload(), false)}>
            保存配置
          </button>
        </>
      ) : null}
    >
      {target ? (
        <>
          {target.desc.setupSteps && target.desc.setupSteps.length > 0 ? (
            <div class="card" style={{ padding: '10px 12px', background: 'var(--surface-0)' }}>
              <div class="field-label" style={{ marginBottom: '4px' }}>三步接入向导</div>
              <ol style={{ margin: 0, paddingLeft: '18px', color: 'var(--ink-2)', fontSize: '12px' }}>
                {target.desc.setupSteps.map((s, idx) => <li key={idx}>{s}</li>)}
              </ol>
            </div>
          ) : null}
          <div class="field"><span class="field-label">通道名称</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></div>
          <div class="field">
            <span class="field-label">凭据存储模式</span>
            <div class="seg" style={{ width: 'fit-content' }}>
              <button type="button" class="seg-btn" data-testid="im-cred-mode-vault" data-active={credMode === 'vault' ? 'true' : 'false'} onClick={() => setCredMode('vault')}>
                本机加密存储
              </button>
              <button type="button" class="seg-btn" data-testid="im-cred-mode-env" data-active={credMode === 'env' ? 'true' : 'false'} onClick={() => setCredMode('env')}>
                环境变量引用 ($ENV_VAR)
              </button>
            </div>
          </div>
          {credMode === 'vault' ? (
            <div class="field">
              <span class="field-label">
                {target.existing?.secretHint ? `Webhook URL / Token（已加密存储：${target.existing.secretHint}，留空保持不变）` : 'Webhook URL / Bot Token（加密存入本机 Vault）'}
              </span>
              <input
                type="password"
                class="input mono"
                data-testid="im-secret-vault-input"
                placeholder="输入 Webhook 地址或 Bot Token（明文绝不入项目仓库）"
                value={secretPlaintext}
                onInput={e => setSecretPlaintext((e.target as HTMLInputElement).value)}
              />
            </div>
          ) : (
            <div class="field">
              <span class="field-label">环境变量引用（仅接受 $ENV_VAR）</span>
              <input class="input mono" data-testid="im-secret-ref-input" placeholder="$WECOM_WEBHOOK_URL" value={secretRef} onInput={e => setSecretRef((e.target as HTMLInputElement).value)} />
            </div>
          )}
          <div class="field"><span class="field-label">目标群组 / 会话 ID</span><input class="input mono" value={targetId} onInput={e => setTargetId((e.target as HTMLInputElement).value)} /></div>
          {target.desc.kind === 'dingtalk' ? (
            <div class="field">
              <span class="field-label">{target.existing?.signSecretHint ? `钉钉加签密钥（已存 ${target.existing.signSecretHint}，留空保持不变）` : '钉钉加签密钥（可选，SEC... 加密入 Vault）'}</span>
              <input type="password" class="input mono" placeholder="SEC..." value={signPlain} onInput={e => setSignPlain((e.target as HTMLInputElement).value)} />
            </div>
          ) : null}
          {target.desc.kind === 'qq' ? (
            <>
              <div class="field">
                <span class="field-label">QQ 机器人 AppID（必填）</span>
                <input class="input mono" data-testid="im-qq-appid-input" placeholder="例如 102030405" value={appId} onInput={e => setAppId((e.target as HTMLInputElement).value)} />
              </div>
              <div class="field">
                <span class="field-label">事件接入模式（API v2）</span>
                <div class="seg" style={{ width: 'fit-content' }}>
                  <button type="button" class="seg-btn" data-active={qqTransportMode === 'websocket' ? 'true' : 'false'} onClick={() => setQqTransportMode('websocket')}>
                    WebSocket 网关（免公网）
                  </button>
                  <button type="button" class="seg-btn" data-active={qqTransportMode === 'webhook' ? 'true' : 'false'} onClick={() => setQqTransportMode('webhook')}>
                    Webhook（Ed25519 验签）
                  </button>
                </div>
              </div>
              <Switch checked={qqSandbox} label="使用 QQ 开放平台沙箱环境 (sandbox.api.sgroup.qq.com)" onChange={() => setQqSandbox(v => !v)} />
            </>
          ) : null}
          {target.desc.kind === 'discord' ? (
            <div class="field"><span class="field-label">Discord Application Client ID</span><input class="input mono" placeholder="用于一键邀请 Bot" value={appId} onInput={e => setAppId((e.target as HTMLInputElement).value)} /></div>
          ) : null}
          <div class="field"><span class="field-label">指令触发前缀</span><input class="input mono" value={prefix} onInput={e => setPrefix((e.target as HTMLInputElement).value)} /></div>
          <Switch checked={enabled} label="启用该通道" onChange={() => setEnabled(v => !v)} />
        </>
      ) : null}
    </Drawer>
  )
}

/** Multi-IM 协同枢纽 4 段式视图：飞书扫码、7 平台矩阵（含加密 Vault）、准入托管策略、Outbox 回执队列。 */
export function ImChannelsSection({ imHub, busy, onRunAction, onToast }: ImChannelsSectionProps) {
  const [qr, setQr] = useState<NonNullable<AppActionResponse['qr']> | null>(null)
  const [chats, setChats] = useState<Array<{ chatId: string; name: string; memberCount?: number }>>([])
  const [selectedChatId, setSelectedChatId] = useState('')
  const [digest, setDigest] = useState<DailyGovernanceDigest | null>(imHub.dailyDigest)
  const [configTarget, setConfigTarget] = useState<{ desc: ChannelDescriptor; existing?: ChannelConfigEntry } | null>(null)
  const [guideTarget, setGuideTarget] = useState<{ desc: ChannelDescriptor; existing?: ChannelConfigEntry } | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<{ title: string; message: string; onConfirm: () => Promise<void> | void } | null>(null)

  useEffect(() => { setDigest(imHub.dailyDigest) }, [imHub.dailyDigest])

  const loadChats = async () => {
    const res = await onRunAction('feishu_list_chats', {})
    if (!res.chats?.length) return
    setChats(res.chats)
    if (!selectedChatId) setSelectedChatId(res.chats[0].chatId)
  }

  const pollQr = async () => {
    const res = await onRunAction('feishu_qr_poll', {})
    if (!res.authStatus) return
    setQr(prev => (prev ? { ...prev, state: res.authStatus!.state, message: res.authStatus!.message } : null))
    if (res.authStatus.state !== 'authorized') return
    onToast(`飞书授权成功${res.authStatus.identity ? ` (${res.authStatus.identity})` : ''}`, 'ok')
    void loadChats()
  }

  const runChannelTest = async (ch: ChannelConfigEntry, dryRun: boolean) => {
    const res = await onRunAction('test_im_channel', { channelId: ch.id, dryRun })
    const msg = res.dispatch?.summary ?? res.dispatch?.message
    if (msg) onToast(msg, res.dispatch?.ok ? 'ok' : 'error')
  }

  const testChannel = (ch: ChannelConfigEntry, dryRun = true) => {
    if (dryRun) { void runChannelTest(ch, true); return }
    setPendingConfirm({
      title: '确认发送真实 IM 测试消息',
      message: `将向「${ch.name} (${ch.kind})」外部群聊真实推送测试消息，并写入 Outbox 回执。`,
      onConfirm: () => void runChannelTest(ch, false),
    })
  }

  const retryOutbox = (receiptId: string, dryRun: boolean) => {
    const exec = () => void onRunAction('retry_im_outbox', { receiptId, dryRun }, dryRun ? 'Outbox 已完成预演重试' : 'Outbox 已重新实发投递')
    if (dryRun) { exec(); return }
    setPendingConfirm({
      title: '确认重新真实投递',
      message: '将通过外部 Webhook / Bot 接口重新实发该条 Outbox 消息，是否继续？',
      onConfirm: exec,
    })
  }

  const saveAndMaybeTest = async (payload: Record<string, unknown>, testAfterSave: boolean) => {
    setConfigTarget(null)
    const saved = await onRunAction('save_im_channel', payload, 'IM 通道配置已安全保存')
    if (testAfterSave && saved.channel?.id) await runChannelTest(saved.channel, true)
  }

  const defaultChannel = imHub.channels[0]
  return (
    <>
      <FeishuAuthCard
        imHub={imHub} chats={chats} selectedChatId={selectedChatId} busy={busy}
        onStartQr={() => void onRunAction('feishu_qr_start', {}).then(r => { if (r.qr) setQr(r.qr) })}
        onRefreshChats={() => void loadChats()} onSelectChat={setSelectedChatId}
        onBindChat={() => selectedChatId && void onRunAction('save_im_channel', { kind: 'feishu' as ChannelKind, targetId: selectedChatId, enabled: true }, '已绑定飞书群聊至当前项目')}
      />
      <MultiImMatrixPanel
        descriptors={imHub.descriptors} channels={imHub.channels} busy={busy}
        onConfigure={(desc, existing) => setConfigTarget({ desc, existing })}
        onGuide={(desc, existing) => setGuideTarget({ desc, existing })}
        onOpenConsole={(url, label) => void onRunAction('open_external_url', { url }, `已在浏览器打开 ${label}`)}
        onTest={testChannel}
      />
      <ImGovernanceAndScenariosPanel
        scenarios={imHub.scenarios} governance={imHub.governance} digest={digest} busy={busy}
        onToggleScenario={k => void onRunAction('save_im_scenarios', { scenarios: { [k]: !imHub.scenarios[k] } }, 'IM 场景策略已更新')}
        onSaveGovernance={policy => void onRunAction('save_im_governance', { policy }, 'IM 准入与托管策略已保存')}
        onPreviewDigest={() => void onRunAction('preview_daily_digest', {}).then(r => { if (r.digest) setDigest(r.digest) })}
        onTestSend={() => defaultChannel ? testChannel(defaultChannel, true) : void onRunAction('test_im_channel', { channelId: 'feishu-default', dryRun: true }, '已生成 dry-run 测试消息')}
      />
      <OutboxReceiptsPanel receipts={imHub.outbox ?? []} busy={busy} onRetry={retryOutbox} />
      <FeishuQrModal qr={qr} busy={busy} onPoll={() => void pollQr()} onClose={() => setQr(null)} />
      <ChannelConfigDrawer key={configTarget?.desc.kind ?? 'closed'} target={configTarget} busy={busy} onClose={() => setConfigTarget(null)} onSave={(p, t) => void saveAndMaybeTest(p, t)} />
      <ImOnboardingModal target={guideTarget} busy={busy} onClose={() => setGuideTarget(null)} onRunAction={onRunAction} onToast={onToast} />
      <ConfirmDialog
        open={Boolean(pendingConfirm)}
        title={pendingConfirm?.title ?? ''}
        message={pendingConfirm?.message ?? ''}
        confirmLabel="确认发送"
        danger
        busy={busy}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => { const fn = pendingConfirm?.onConfirm; setPendingConfirm(null); if (fn) void fn() }}
      />
    </>
  )
}
