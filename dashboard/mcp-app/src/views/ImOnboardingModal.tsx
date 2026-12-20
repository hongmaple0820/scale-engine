import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import type {
  AppActionResponse,
  ChannelConfigEntry,
  ChannelDescriptor,
  ImOnboardingKit,
  ImOutboxReceipt,
  TelegramQrBindResult,
  TelegramQrPollResult,
} from '../types'

interface ImOnboardingModalProps {
  target: { desc: ChannelDescriptor; existing?: ChannelConfigEntry } | null
  busy: boolean
  onClose: () => void
  onRunAction: (action: string, params: Record<string, unknown>, okMessage?: string) => Promise<AppActionResponse>
  onToast: (text: string, tone?: 'ok' | 'error') => void
}

function QrBox({ svg, caption }: { svg?: string; caption: string }) {
  if (!svg) return null
  return (
    <div class="im-qr-box" data-testid="im-onboarding-qr-box">
      <div class="im-qr-svg" dangerouslySetInnerHTML={{ __html: svg }} />
      <div class="row-sub" style={{ textAlign: 'center', marginTop: '6px' }}>{caption}</div>
    </div>
  )
}

function TelegramGuideBody({
  existing,
  busy,
  onRunAction,
  onToast,
  onBound,
}: {
  existing?: ChannelConfigEntry
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
  onToast: ImOnboardingModalProps['onToast']
  onBound: () => void
}) {
  const [tokenInput, setTokenInput] = useState('')
  const [tgQr, setTgQr] = useState<TelegramQrBindResult | null>(null)
  const [pollState, setPollState] = useState<TelegramQrPollResult | null>(null)

  const handleStart = async () => {
    const res = await onRunAction('telegram_qr_start', {
      ...(existing?.id ? { channelId: existing.id } : {}),
      ...(tokenInput.trim() ? { botToken: tokenInput.trim() } : {}),
    })
    if (res.telegramQr) {
      setTgQr(res.telegramQr)
      setPollState(null)
      onToast(res.telegramQr.message, res.telegramQr.ok ? 'ok' : 'error')
    }
  }

  const handlePoll = async () => {
    if (!tgQr?.bindCode) return
    const res = await onRunAction('telegram_qr_poll', { bindCode: tgQr.bindCode })
    if (res.telegramPoll) {
      setPollState(res.telegramPoll)
      if (res.telegramPoll.state === 'bound') {
        onToast(res.telegramPoll.message, 'ok')
        onBound()
      }
    }
  }

  return (
    <div class="im-onboard-section">
      <div class="field">
        <span class="field-label">
          {existing?.secretHint ? `Bot Token（已存 ${existing.secretHint}，留空沿用或粘贴新 Token）` : '1. 粘贴 Bot Token（将自动加密写入本机 Vault）'}
        </span>
        <div class="row-actions">
          <input
            type="password"
            class="input mono"
            style={{ flex: 1 }}
            data-testid="tg-onboard-token-input"
            placeholder="例如 123456:ABC-DEF..."
            value={tokenInput}
            onInput={e => setTokenInput((e.target as HTMLInputElement).value)}
          />
          <button type="button" class="btn btn-primary btn-sm" data-testid="tg-qr-generate-btn" disabled={busy} onClick={() => void handleStart()}>
            验证并生成绑定码
          </button>
        </div>
      </div>
      {tgQr?.ok ? (
        <div class="im-onboard-qr-row">
          <QrBox svg={tgQr.qrSvg} caption={`使用手机 Telegram 扫码打开 @${tgQr.botUsername}`} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div class="row-title">{`一次性绑定码: ${tgQr.bindCode}`}</div>
            <div class="row-sub">在 Telegram 对话点击 Start 后，点击右侧检测即可自动回填 Chat ID。</div>
            <div class="row-actions">
              {tgQr.deepLinkUrl ? (
                <button type="button" class="btn btn-ghost btn-sm" onClick={() => void onRunAction('open_external_url', { url: tgQr.deepLinkUrl }, '已在浏览器中打开 Telegram Deep-Link')}>
                  打开 t.me 深链
                </button>
              ) : null}
              <button type="button" class="btn btn-soft btn-sm" data-testid="tg-qr-poll-btn" disabled={busy} onClick={() => void handlePoll()}>
                检测绑定状态
              </button>
            </div>
            {pollState ? <div class={`pill pill-${pollState.state === 'bound' ? 'ok' : 'accent'}`}>{pollState.message}</div> : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function DiscordOrSlackGuideBody({
  kind,
  kit,
  existing,
  busy,
  onRunAction,
  onRefreshKit,
}: {
  kind: 'discord' | 'slack'
  kit: ImOnboardingKit | null
  existing?: ChannelConfigEntry
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
  onRefreshKit: (appId?: string) => void
}) {
  const [appId, setAppId] = useState(existing?.appId ?? '')
  const [webhookInput, setWebhookInput] = useState('')
  const targetUrl = kit?.actionUrl ?? kit?.consoleUrl

  return (
    <div class="im-onboard-section">
      {kind === 'discord' ? (
        <div class="field">
          <span class="field-label">Discord Application Client ID（生成 OAuth2 邀请二维码）</span>
          <div class="row-actions">
            <input
              class="input mono"
              style={{ flex: 1 }}
              data-testid="discord-appid-input"
              placeholder="输入 Discord Application ID"
              value={appId}
              onInput={e => setAppId((e.target as HTMLInputElement).value)}
            />
            <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onRefreshKit(appId.trim())}>
              生成授权二维码
            </button>
          </div>
        </div>
      ) : null}
      {kit?.qrSvg ? (
        <div class="im-onboard-qr-row">
          <QrBox svg={kit.qrSvg} caption={kind === 'slack' ? '扫码或一键打开 Slack Manifest 创建应用' : '扫码或一键跳转 Discord OAuth2 授权'} />
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {targetUrl ? (
              <button type="button" class="btn btn-primary btn-sm" data-testid={`im-onboard-jump-${kind}`} onClick={() => void onRunAction('open_external_url', { url: targetUrl }, '已打开官方授权页面')}>
                {kind === 'slack' ? '一键 App Manifest 创建 Slack 应用' : '一键打开 Discord OAuth2 授权'}
              </button>
            ) : null}
            <div class="field">
              <span class="field-label">复制生成的 Webhook URL 并自动加密存入本机 Vault</span>
              <div class="row-actions">
                <input
                  type="password"
                  class="input mono"
                  style={{ flex: 1 }}
                  placeholder="https://..."
                  value={webhookInput}
                  onInput={e => setWebhookInput((e.target as HTMLInputElement).value)}
                />
                <button
                  type="button"
                  class="btn btn-soft btn-sm"
                  disabled={busy || !webhookInput.trim()}
                  onClick={() => void onRunAction('save_im_channel', {
                    kind,
                    ...(appId.trim() ? { appId: appId.trim() } : {}),
                    secretPlaintext: webhookInput.trim(),
                    enabled: true,
                  }, 'Webhook 已加密保存')}
                >
                  保存并加密
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function WebhookQrPanel({
  kind,
  kit,
  busy,
  onRunAction,
  onRefreshKit,
}: {
  kind: 'dingtalk' | 'wecom'
  kit: ImOnboardingKit | null
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
  onRefreshKit: (appId?: string, agentId?: string) => void
}) {
  const [appId, setAppId] = useState('')
  const [agentId, setAgentId] = useState('')
  const jumpUrl = kit?.actionUrl ?? kit?.consoleUrl
  return (
    <div class="im-onboard-qr-row">
      <QrBox svg={kit?.qrSvg} caption={kind === 'wecom' ? '微信/企微扫码授权或管理后台' : '钉钉扫码授权或开发者后台'} />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div class="row-actions">
          <input
            class="input mono"
            style={{ flex: 1 }}
            data-testid={`im-qr-appid-${kind}`}
            placeholder={kind === 'wecom' ? '可选 CorpID（生成企微 SSO 二维码）' : '可选钉钉 AppKey（生成 OAuth2 二维码）'}
            value={appId}
            onInput={e => setAppId((e.target as HTMLInputElement).value)}
          />
          {kind === 'wecom' ? (
            <input
              class="input mono"
              style={{ width: '115px' }}
              data-testid="im-qr-agentid-wecom"
              placeholder="AgentID"
              value={agentId}
              onInput={e => setAgentId((e.target as HTMLInputElement).value)}
            />
          ) : null}
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => onRefreshKit(appId.trim(), agentId.trim())}>
            刷新二维码
          </button>
        </div>
        {jumpUrl ? (
          <button type="button" class="btn btn-soft btn-sm" data-testid={`im-onboard-jump-${kind}`} onClick={() => void onRunAction('open_external_url', { url: jumpUrl }, '已打开官方授权/控制台页面')}>
            {kind === 'wecom' ? '一键打开企业微信 SSO / 控制台' : '一键打开钉钉 OAuth2 / 开发者后台'}
          </button>
        ) : null}
      </div>
    </div>
  )
}

function WebhookQuickSaveBox({
  kind,
  kit,
  existing,
  busy,
  onRunAction,
  onRefreshKit,
}: {
  kind: 'dingtalk' | 'wecom'
  kit: ImOnboardingKit | null
  existing?: ChannelConfigEntry
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
  onRefreshKit: (appId?: string, agentId?: string) => void
}) {
  const [webhookOrKey, setWebhookOrKey] = useState('')
  const [signSec, setSignSec] = useState('')
  const [receipt, setReceipt] = useState<ImOutboxReceipt | null>(null)
  const [confirmingLive, setConfirmingLive] = useState(false)

  const handleSaveAndTest = async (mode: 'save' | 'dry' | 'live') => {
    setConfirmingLive(false)
    let channelId = existing?.id
    if (webhookOrKey.trim()) {
      const saved = await onRunAction('save_im_channel', {
        kind,
        ...(existing?.id ? { id: existing.id } : {}),
        secretPlaintext: webhookOrKey.trim(),
        ...(signSec.trim() ? { signSecretPlaintext: signSec.trim() } : {}),
        enabled: true,
      }, 'Webhook 凭据已加密保存至 Vault')
      channelId = saved.channel?.id ?? channelId
    }
    if (mode === 'save' || !channelId) return
    const tested = await onRunAction('test_im_channel', { channelId, dryRun: mode === 'dry', text: `SCALE Studio ${kind} 连通性验收` })
    if (tested.receipt) setReceipt(tested.receipt)
  }

  return (
    <div class="im-onboard-section">
      <WebhookQrPanel kind={kind} kit={kit} busy={busy} onRunAction={onRunAction} onRefreshKit={onRefreshKit} />
      <div class="field">
        <span class="field-label">{kind === 'wecom' ? '企业微信 Webhook URL 或仅 Key' : '钉钉机器人 Webhook URL'}</span>
        <input class="input mono" data-testid={`quick-webhook-${kind}`} placeholder={kind === 'wecom' ? 'https://qyapi.weixin.qq.com/... 或 仅填 key' : 'https://oapi.dingtalk.com/robot/send?access_token=...'} value={webhookOrKey} onInput={e => setWebhookOrKey((e.target as HTMLInputElement).value)} />
      </div>
      {kind === 'dingtalk' ? (
        <div class="field">
          <span class="field-label">加签密钥（可选，SEC... 开头，加密存入本机 Vault）</span>
          <input type="password" class="input mono" data-testid="quick-dingtalk-sign" placeholder="SEC..." value={signSec} onInput={e => setSignSec((e.target as HTMLInputElement).value)} />
        </div>
      ) : null}
      {confirmingLive ? (
        <div class="row-actions" data-testid="quick-live-confirm-bar" style={{ justifyContent: 'flex-end', padding: '6px 8px', border: '1px solid var(--line-1)', borderRadius: '8px', background: 'var(--surface-0)' }}>
          <span class="row-sub">确认向真实群聊外发测试消息？</span>
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`quick-cancel-live-${kind}`} disabled={busy} onClick={() => setConfirmingLive(false)}>取消</button>
          <button type="button" class="btn btn-danger btn-sm" data-testid={`quick-confirm-live-${kind}`} disabled={busy} onClick={() => void handleSaveAndTest('live')}>确认实发</button>
        </div>
      ) : (
        <div class="row-actions" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" class="btn btn-ghost btn-sm" data-testid={`quick-save-dryrun-${kind}`} disabled={busy || (!webhookOrKey.trim() && !existing?.id)} onClick={() => void handleSaveAndTest('dry')}>
            保存并预演
          </button>
          <button type="button" class="btn btn-soft btn-sm" data-testid={`quick-save-live-${kind}`} disabled={busy || (!webhookOrKey.trim() && !existing?.id)} onClick={() => setConfirmingLive(true)}>
            保存并实发
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid={`quick-save-webhook-${kind}`} disabled={busy || !webhookOrKey.trim()} onClick={() => void handleSaveAndTest('save')}>
            加密保存至本机 Vault
          </button>
        </div>
      )}
      {receipt ? (
        <div class="row-actions" data-testid="im-modal-receipt">
          <span class={`pill pill-${receipt.status === 'sent' ? 'ok' : receipt.status === 'failed' ? 'error' : 'neutral'}`}>{receipt.status}</span>
          <span class="row-sub">{receipt.error ? `${receipt.summary} · ${receipt.error}` : receipt.summary}</span>
        </div>
      ) : null}
    </div>
  )
}

function QqBotGuideBody({
  kit,
  existing,
  busy,
  onRunAction,
}: {
  kit: ImOnboardingKit | null
  existing?: ChannelConfigEntry
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
}) {
  const [appId, setAppId] = useState(existing?.appId ?? '')
  const [appSecret, setAppSecret] = useState('')
  const [transportMode, setTransportMode] = useState<'websocket' | 'webhook'>(existing?.qqTransportMode ?? 'websocket')
  const [sandbox, setSandbox] = useState(Boolean(existing?.qqSandbox))
  const [targetId, setTargetId] = useState(existing?.targetId ?? '')
  const [receipt, setReceipt] = useState<ImOutboxReceipt | null>(null)
  const [confirmLive, setConfirmLive] = useState(false)

  const handleSaveAndCheck = async (mode: 'save' | 'dry' | 'live') => {
    setConfirmLive(false)
    let channelId = existing?.id
    if (appId.trim() || appSecret.trim()) {
      const saved = await onRunAction('save_im_channel', {
        kind: 'qq',
        ...(existing?.id ? { id: existing.id } : {}),
        appId: appId.trim(),
        ...(appSecret.trim() ? { secretPlaintext: appSecret.trim() } : {}),
        qqTransportMode: transportMode,
        qqSandbox: sandbox,
        ...(targetId.trim() ? { targetId: targetId.trim() } : {}),
        enabled: true,
      }, 'QQ 机器人配置已加密保存')
      channelId = saved.channel?.id ?? channelId
    }
    if (mode === 'save' || !channelId) return
    const res = await onRunAction('test_im_channel', {
      channelId,
      dryRun: mode === 'dry',
      text: 'SCALE Studio QQ API v2 连通验收',
    })
    if (res.receipt) setReceipt(res.receipt)
  }

  return (
    <div class="im-onboard-section" data-testid="qq-onboard-section">
      <div class="im-onboard-qr-row">
        <QrBox svg={kit?.qrSvg} caption="手机 QQ 扫码访问 QQ 开放平台 (q.qq.com)" />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div class="field" style={{ marginBottom: 0 }}>
            <span class="field-label">1. QQ 机器人 AppID</span>
            <input class="input mono" data-testid="qq-onboard-appid" placeholder="在开发管理 → 开发设置获取 AppID" value={appId} onInput={e => setAppId((e.target as HTMLInputElement).value)} />
          </div>
          <div class="field" style={{ marginBottom: 0 }}>
            <span class="field-label">{existing?.secretHint ? `2. AppSecret（已加密存储 ${existing.secretHint}，留空沿用）` : '2. AppSecret（加密存入本机 Vault）'}</span>
            <input type="password" class="input mono" data-testid="qq-onboard-secret" placeholder="输入 QQ 机器人 AppSecret" value={appSecret} onInput={e => setAppSecret((e.target as HTMLInputElement).value)} />
          </div>
          <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
            <div class="seg">
              <button type="button" class="seg-btn" data-active={transportMode === 'websocket' ? 'true' : 'false'} onClick={() => setTransportMode('websocket')}>WebSocket 网关</button>
              <button type="button" class="seg-btn" data-active={transportMode === 'webhook' ? 'true' : 'false'} onClick={() => setTransportMode('webhook')}>Webhook 回调</button>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}>
              <input type="checkbox" checked={sandbox} onChange={e => setSandbox((e.target as HTMLInputElement).checked)} />
              <span>沙箱环境</span>
            </label>
          </div>
          <div class="field" style={{ marginBottom: 0 }}>
            <span class="field-label">3. 目标群/用户 OpenID（可选：留空则实测鉴权与 Gateway 连通）</span>
            <input class="input mono" placeholder="group_openid 或 user:<openid> 或 channel:<id>" value={targetId} onInput={e => setTargetId((e.target as HTMLInputElement).value)} />
          </div>
        </div>
      </div>

      {confirmLive ? (
        <div class="row-actions" style={{ justifyContent: 'flex-end', padding: '6px 8px', border: '1px solid var(--line-1)', borderRadius: '8px', background: 'var(--surface-0)' }}>
          <span class="row-sub">确认调用 QQ 官方 API v2 进行实时鉴权/发消息测试？</span>
          <button type="button" class="btn btn-ghost btn-sm" disabled={busy} onClick={() => setConfirmLive(false)}>取消</button>
          <button type="button" class="btn btn-danger btn-sm" data-testid="qq-confirm-live-btn" disabled={busy} onClick={() => void handleSaveAndCheck('live')}>确认实测</button>
        </div>
      ) : (
        <div class="row-actions" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button type="button" class="btn btn-ghost btn-sm" data-testid="qq-save-dry-btn" disabled={busy || (!appId.trim() && !existing?.id)} onClick={() => void handleSaveAndCheck('dry')}>
            保存并预演
          </button>
          <button type="button" class="btn btn-soft btn-sm" data-testid="qq-save-live-btn" disabled={busy || (!appId.trim() && !existing?.id)} onClick={() => setConfirmLive(true)}>
            实时鉴权/网关探测
          </button>
          <button type="button" class="btn btn-primary btn-sm" data-testid="qq-save-btn" disabled={busy || !appId.trim()} onClick={() => void handleSaveAndCheck('save')}>
            加密保存配置
          </button>
        </div>
      )}
      {receipt ? (
        <div class="row-actions" data-testid="im-modal-receipt">
          <span class={`pill pill-${receipt.status === 'sent' ? 'ok' : receipt.status === 'failed' ? 'error' : 'neutral'}`}>{receipt.status}</span>
          <span class="row-sub">{receipt.error ? `${receipt.summary} · ${receipt.error}` : receipt.summary}</span>
        </div>
      ) : null}
    </div>
  )
}

/** Multi-IM 一键跳转控制台、官方文档、扫码绑定与内联测试回执弹窗。 */
export function ImOnboardingModal({
  target,
  busy,
  onClose,
  onRunAction,
  onToast,
}: ImOnboardingModalProps) {
  const [kit, setKit] = useState<ImOnboardingKit | null>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const loadKit = async (appId?: string, agentId?: string) => {
    if (!target) return
    const res = await onRunAction('get_im_onboarding_kit', {
      kind: target.desc.kind,
      ...(appId ?? target.existing?.appId ? { appId: appId ?? target.existing?.appId } : {}),
      ...(agentId ? { agentId } : {}),
      ...(target.existing?.botUsername ? { botUsername: target.existing.botUsername } : {}),
    })
    if (res.onboardingKit) setKit(res.onboardingKit)
  }

  useEffect(() => {
    setKit(null)
    if (target) void loadKit()
  }, [target?.desc.kind])

  // Register synchronously on DOM commit so Escape works immediately once the modal is visible
  useLayoutEffect(() => {
    if (!target) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [Boolean(target)])

  if (!target) return null
  const kind = target.desc.kind
  const consoleUrl = kit?.consoleUrl ?? target.desc.consoleUrl
  const docsUrl = kit?.docsUrl ?? target.desc.docsUrl
  const consoleLabel = kit?.consoleLabel ?? target.desc.consoleLabel ?? `打开 ${target.desc.displayName} 控制台`

  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div class="modal-card modal-wide" data-testid={`im-onboarding-modal-${kind}`} onClick={e => e.stopPropagation()}>
        <div class="drawer-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Icon name="externalLink" size={16} />
            <strong>{`${target.desc.displayName} · 一键控制台跳转与扫码引导`}</strong>
          </div>
          <button type="button" class="btn btn-ghost btn-sm" onClick={onClose}><Icon name="x" size={14} /></button>
        </div>

        <div class="row-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span class="pill pill-accent">{target.desc.authMode ?? 'webhook'}</span>
          <div class="row-actions">
            {docsUrl ? (
              <button type="button" class="btn btn-ghost btn-sm" data-testid={`im-modal-docs-btn-${kind}`} onClick={() => void onRunAction('open_external_url', { url: docsUrl }, '已在浏览器打开官方接入文档')}>
                官方文档
              </button>
            ) : null}
            {consoleUrl ? (
              <button type="button" class="btn btn-soft btn-sm" data-testid={`im-modal-console-btn-${kind}`} onClick={() => void onRunAction('open_external_url', { url: consoleUrl }, `已在系统浏览器中打开 ${consoleLabel}`)}>
                <Icon name="externalLink" size={13} />
                <span>{consoleLabel}</span>
              </button>
            ) : null}
          </div>
        </div>

        <ol style={{ margin: '2px 0', paddingLeft: '18px', fontSize: '12px', color: 'var(--ink-2)' }}>
          {(kit?.guideSteps ?? target.desc.setupSteps ?? []).map((s, i) => <li key={i}>{s}</li>)}
        </ol>

        {kind === 'qq' ? <QqBotGuideBody kit={kit} existing={target.existing} busy={busy} onRunAction={onRunAction} /> : null}
        {kind === 'telegram' ? <TelegramGuideBody existing={target.existing} busy={busy} onRunAction={onRunAction} onToast={onToast} onBound={onClose} /> : null}
        {kind === 'discord' || kind === 'slack' ? <DiscordOrSlackGuideBody kind={kind} kit={kit} existing={target.existing} busy={busy} onRunAction={onRunAction} onRefreshKit={id => void loadKit(id)} /> : null}
        {kind === 'dingtalk' || kind === 'wecom' ? <WebhookQuickSaveBox kind={kind} kit={kit} existing={target.existing} busy={busy} onRunAction={onRunAction} onRefreshKit={(id, ag) => void loadKit(id, ag)} /> : null}
      </div>
    </div>
  )
}
