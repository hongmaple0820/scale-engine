import { useEffect, useState } from 'preact/hooks'
import { Drawer } from '../components/Drawer'
import { Icon } from '../components/Icon'
import { Switch } from '../components/Switch'
import type {
  AppActionResponse,
  ChannelConfigEntry,
  ChannelDescriptor,
  ChannelKind,
  DailyGovernanceDigest,
  ImHubSnapshot,
  ImScenarioConfig,
  StudioAppState,
} from '../types'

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
  { key: 'chatMemoryCapture', label: '群聊记忆捕获', desc: '通过 /remember 将决策沉淀到当前项目 MemoryBrain' },
  { key: 'dailyGovernanceDigest', label: '每日治理巡检', desc: '定时汇总健康分值、高频命中与任务统计日报' },
  { key: 'projectRouteIsolation', label: '项目路由隔离', desc: '按活跃工作区绑定独立 IM 群聊与密钥环境变量引用' },
]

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
            <span>飞书开放平台一键扫码授权</span>
            <span class={`pill pill-${isAuthed ? 'ok' : auth.state === 'cli-missing' ? 'error' : 'warn'}`}>{auth.state}</span>
            {auth.identity ? <span class="pill pill-accent">{auth.identity}</span> : null}
          </div>
          <div class="row-sub" style={{ marginTop: '4px' }}>
            {auth.tenantName ? `组织: ${auth.tenantName}` : auth.cliAvailable ? 'lark-cli 已就绪，可扫码授权并拉取群聊列表' : '未检测到 lark-cli'}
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

function ImScenariosPanel({
  scenarios,
  digest,
  busy,
  onToggle,
  onPreviewDigest,
  onTestSend,
}: {
  scenarios: ImScenarioConfig
  digest: DailyGovernanceDigest | null
  busy: boolean
  onToggle: (key: keyof ImScenarioConfig) => void
  onPreviewDigest: () => void
  onTestSend: () => void
}) {
  return (
    <div class="card" data-testid="im-scenarios-board">
      <div class="card-head">
        <h3 class="card-title">6 大 IM 闭环场景开关</h3>
        <div class="row-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-testid="preview-digest-btn" disabled={busy} onClick={onPreviewDigest}>
            预览今日巡检日报
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="im-test-send-btn" disabled={busy} onClick={onTestSend}>
            一键发送测试消息
          </button>
        </div>
      </div>
      <div class="scenario-grid">
        {SCENARIO_ITEMS.map(item => (
          <div key={item.key} class="scenario-card">
            <div class="row-main" style={{ minWidth: 0 }}>
              <div class="row-title">{item.label}</div>
              <div class="row-sub">{item.desc}</div>
            </div>
            <Switch checked={Boolean(scenarios[item.key])} disabled={busy} testId={`im-scenario-${item.key}`} onChange={() => onToggle(item.key)} />
          </div>
        ))}
      </div>
      {digest ? (
        <pre class="prompt-code-box" style={{ marginTop: '12px' }} data-testid="digest-preview-card">{digest.markdown}</pre>
      ) : null}
    </div>
  )
}

function MultiImMatrixPanel({
  descriptors,
  channels,
  busy,
  onConfigure,
  onTest,
}: {
  descriptors: ChannelDescriptor[]
  channels: ChannelConfigEntry[]
  busy: boolean
  onConfigure: (desc: ChannelDescriptor, existing?: ChannelConfigEntry) => void
  onTest: (ch: ChannelConfigEntry) => void
}) {
  return (
    <div class="card" data-testid="im-channels-matrix">
      <div class="card-head"><h3 class="card-title">多平台 IM 通道矩阵</h3></div>
      <div class="channel-grid">
        {descriptors.map(desc => {
          const cfg = channels.find(c => c.kind === desc.kind)
          const isReadonly = desc.kind === 'wechat-readonly'
          return (
            <div key={desc.kind} class="channel-card" data-testid={`im-channel-card-${desc.kind}`}>
              <div>
                <div class="row-actions" style={{ justifyContent: 'space-between' }}>
                  <span class="row-title">{desc.name}</span>
                  <span class={`pill pill-${cfg?.enabled ? 'ok' : isReadonly ? 'accent' : 'neutral'}`}>
                    {isReadonly ? '只读情报' : cfg?.enabled ? '已启用' : '未配置'}
                  </span>
                </div>
                <div class="row-sub" style={{ marginTop: '6px' }}>{desc.description}</div>
                {cfg?.secretRef ? <div class="mono" style={{ marginTop: '4px' }}>{`引用: ${cfg.secretRef}`}</div> : null}
              </div>
              <div class="row-actions">
                {!isReadonly ? (
                  <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-channel-config-${desc.kind}`} onClick={() => onConfigure(desc, cfg)}>
                    配置
                  </button>
                ) : null}
                {cfg ? (
                  <button type="button" class="btn btn-soft btn-sm" data-testid={`im-channel-test-${cfg.id}`} disabled={busy} onClick={() => onTest(cfg)}>
                    连通测试
                  </button>
                ) : null}
              </div>
            </div>
          )
        })}
      </div>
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
  onSave: (payload: Record<string, unknown>) => void
}) {
  const [name, setName] = useState(target?.existing?.name ?? target?.desc.name ?? '')
  const [enabled, setEnabled] = useState(target?.existing?.enabled ?? true)
  const [secretRef, setSecretRef] = useState(target?.existing?.secretRef ?? target?.desc.requiredSecretEnvHint ?? '')
  const [targetId, setTargetId] = useState(target?.existing?.targetId ?? '')
  const [prefix, setPrefix] = useState(target?.existing?.commandPrefix ?? '/scale')
  const validSecret = !secretRef.trim() || /^\$[A-Z][A-Z0-9_]*$/.test(secretRef.trim())

  return (
    <Drawer
      open={Boolean(target)}
      title={`配置通道 · ${target?.desc.name ?? ''}`}
      onClose={onClose}
      footer={target ? (
        <>
          <button type="button" class="btn btn-ghost" onClick={onClose}>取消</button>
          <button
            type="button" class="btn btn-primary" data-testid="im-channel-save-btn" disabled={busy || !validSecret}
            onClick={() => onSave({
              ...(target.existing?.id ? { id: target.existing.id } : {}),
              kind: target.desc.kind, name: name.trim() || target.desc.name, enabled,
              ...(secretRef.trim() ? { secretRef: secretRef.trim() } : {}),
              ...(targetId.trim() ? { targetId: targetId.trim() } : {}),
              commandPrefix: prefix.trim() || '/scale',
            })}
          >
            保存配置
          </button>
        </>
      ) : null}
    >
      {target ? (
        <>
          <div class="field"><span class="field-label">通道名称</span><input class="input" value={name} onInput={e => setName((e.target as HTMLInputElement).value)} /></div>
          <div class="field">
            <span class="field-label">密钥环境变量引用（仅接受 $ENV_VAR）</span>
            <input class="input mono" data-testid="im-secret-ref-input" placeholder="$WECOM_WEBHOOK_URL" value={secretRef} onInput={e => setSecretRef((e.target as HTMLInputElement).value)} />
          </div>
          <div class="field"><span class="field-label">目标群组 / 会话 ID</span><input class="input mono" value={targetId} onInput={e => setTargetId((e.target as HTMLInputElement).value)} /></div>
          <div class="field"><span class="field-label">触发前缀</span><input class="input mono" value={prefix} onInput={e => setPrefix((e.target as HTMLInputElement).value)} /></div>
          <Switch checked={enabled} label="启用该通道" onChange={() => setEnabled(v => !v)} />
        </>
      ) : null}
    </Drawer>
  )
}

/** 飞书扫码授权、6 大 IM 闭环场景开关与多平台 IM 矩阵交互区。 */
export function ImChannelsSection({ state, imHub, busy, onRunAction, onToast }: ImChannelsSectionProps) {
  const [qr, setQr] = useState<NonNullable<AppActionResponse['qr']> | null>(null)
  const [chats, setChats] = useState<Array<{ chatId: string; name: string; memberCount?: number }>>([])
  const [selectedChatId, setSelectedChatId] = useState('')
  const [digest, setDigest] = useState<DailyGovernanceDigest | null>(imHub.dailyDigest)
  const [configTarget, setConfigTarget] = useState<{ desc: ChannelDescriptor; existing?: ChannelConfigEntry } | null>(null)

  useEffect(() => { setDigest(imHub.dailyDigest) }, [imHub.dailyDigest])

  const loadChats = async () => {
    const res = await onRunAction('feishu_list_chats', {})
    if (res.chats?.length) {
      setChats(res.chats)
      if (!selectedChatId) setSelectedChatId(res.chats[0].chatId)
    }
  }

  const startQr = async () => {
    const res = await onRunAction('feishu_qr_start', {})
    if (res.qr) setQr(res.qr)
  }

  const pollQr = async () => {
    const res = await onRunAction('feishu_qr_poll', {})
    if (!res.authStatus) return
    setQr(prev => (prev ? { ...prev, state: res.authStatus!.state, message: res.authStatus!.message } : null))
    if (res.authStatus.state === 'authorized') {
      onToast(`飞书授权成功${res.authStatus.identity ? ` (${res.authStatus.identity})` : ''}`, 'ok')
      void loadChats()
    }
  }

  const testChannel = async (ch: ChannelConfigEntry) => {
    const res = await onRunAction('test_im_channel', { channelId: ch.id, dryRun: true })
    if (res.dispatch?.message) onToast(res.dispatch.message, res.dispatch.ok ? 'ok' : 'error')
  }

  const defaultChannel = imHub.channels[0]
  return (
    <>
      <FeishuAuthCard
        imHub={imHub} chats={chats} selectedChatId={selectedChatId} busy={busy}
        onStartQr={() => void startQr()} onRefreshChats={() => void loadChats()}
        onSelectChat={setSelectedChatId}
        onBindChat={() => selectedChatId && void onRunAction('save_im_channel', { kind: 'feishu' as ChannelKind, targetId: selectedChatId, enabled: true }, '已绑定飞书群聊至当前项目')}
      />
      <ImScenariosPanel
        scenarios={imHub.scenarios} digest={digest} busy={busy}
        onToggle={k => void onRunAction('save_im_scenarios', { scenarios: { [k]: !imHub.scenarios[k] } }, 'IM 场景策略已更新')}
        onPreviewDigest={() => void onRunAction('preview_daily_digest', {}).then(r => { if (r.digest) setDigest(r.digest) })}
        onTestSend={() => defaultChannel
          ? void testChannel(defaultChannel)
          : void onRunAction('test_im_channel', { channelId: 'feishu-default', dryRun: true }, '已生成 dry-run 测试消息')}
      />
      <MultiImMatrixPanel
        descriptors={imHub.descriptors} channels={imHub.channels} busy={busy}
        onConfigure={(desc, existing) => setConfigTarget({ desc, existing })}
        onTest={ch => void testChannel(ch)}
      />
      <FeishuQrModal qr={qr} busy={busy} onPoll={() => void pollQr()} onClose={() => setQr(null)} />
      {configTarget ? (
        <ChannelConfigDrawer
          key={configTarget.desc.kind} target={configTarget} busy={busy} onClose={() => setConfigTarget(null)}
          onSave={p => { setConfigTarget(null); void onRunAction('save_im_channel', p, 'IM 通道配置已保存') }}
        />
      ) : null}
    </>
  )
}
