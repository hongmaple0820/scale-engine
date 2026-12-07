import { useEffect, useState } from 'preact/hooks'
import { Icon } from '../components/Icon'
import type {
  AppActionResponse,
  ChannelConfigEntry,
  ChannelDescriptor,
  ImOnboardingKit,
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

function WebhookQuickSaveBox({
  kind,
  busy,
  onRunAction,
}: {
  kind: 'dingtalk' | 'wecom'
  busy: boolean
  onRunAction: ImOnboardingModalProps['onRunAction']
}) {
  const [webhookOrKey, setWebhookOrKey] = useState('')
  const [signSec, setSignSec] = useState('')
  return (
    <div class="im-onboard-section">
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
      <div class="row-actions" style={{ justifyContent: 'flex-end' }}>
        <button
          type="button"
          class="btn btn-primary btn-sm"
          data-testid={`quick-save-webhook-${kind}`}
          disabled={busy || !webhookOrKey.trim()}
          onClick={() => void onRunAction('save_im_channel', {
            kind,
            secretPlaintext: webhookOrKey.trim(),
            ...(signSec.trim() ? { signSecretPlaintext: signSec.trim() } : {}),
            enabled: true,
          }, 'Webhook 凭据已加密保存至 Vault')}
        >
          加密保存至本机 Vault
        </button>
      </div>
    </div>
  )
}

/** Multi-IM 一键跳转控制台与扫码绑定引导弹窗。 */
export function ImOnboardingModal({
  target,
  busy,
  onClose,
  onRunAction,
  onToast,
}: ImOnboardingModalProps) {
  const [kit, setKit] = useState<ImOnboardingKit | null>(null)

  const loadKit = async (appId?: string) => {
    if (!target) return
    const res = await onRunAction('get_im_onboarding_kit', {
      kind: target.desc.kind,
      ...(appId ?? target.existing?.appId ? { appId: appId ?? target.existing?.appId } : {}),
      ...(target.existing?.botUsername ? { botUsername: target.existing.botUsername } : {}),
    })
    if (res.onboardingKit) setKit(res.onboardingKit)
  }

  useEffect(() => {
    setKit(null)
    if (target) void loadKit()
  }, [target?.desc.kind])

  if (!target) return null
  const kind = target.desc.kind
  const consoleUrl = kit?.consoleUrl ?? target.desc.consoleUrl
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
          {consoleUrl ? (
            <button
              type="button"
              class="btn btn-soft btn-sm"
              data-testid={`im-modal-console-btn-${kind}`}
              onClick={() => void onRunAction('open_external_url', { url: consoleUrl }, `已在系统浏览器中打开 ${consoleLabel}`)}
            >
              <Icon name="externalLink" size={13} />
              <span>{consoleLabel}</span>
            </button>
          ) : null}
        </div>

        <ol style={{ margin: '2px 0', paddingLeft: '18px', fontSize: '12px', color: 'var(--ink-2)' }}>
          {(kit?.guideSteps ?? target.desc.setupSteps ?? []).map((s, i) => <li key={i}>{s}</li>)}
        </ol>

        {kind === 'telegram' ? (
          <TelegramGuideBody existing={target.existing} busy={busy} onRunAction={onRunAction} onToast={onToast} onBound={onClose} />
        ) : null}
        {kind === 'discord' || kind === 'slack' ? (
          <DiscordOrSlackGuideBody kind={kind} kit={kit} existing={target.existing} busy={busy} onRunAction={onRunAction} onRefreshKit={id => void loadKit(id)} />
        ) : null}
        {kind === 'dingtalk' || kind === 'wecom' ? (
          <WebhookQuickSaveBox kind={kind} busy={busy} onRunAction={onRunAction} />
        ) : null}
      </div>
    </div>
  )
}
