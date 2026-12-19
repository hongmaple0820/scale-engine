// SCALE Engine — Multi-IM Official Console Jump & QR Code Auto-Binding Flows
// 提供 Telegram Deep-Link 扫码自动绑定 Chat ID、Discord OAuth2 邀请二维码、Slack App Manifest 一键创建与各平台官方控制台直达引导。

import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import { resolveMaskedOrVaultSecret } from '../security/CredentialVault.js'
import {
  CHANNEL_DESCRIPTORS,
  listChannelConfigs,
  saveChannelConfig,
} from './ChannelAdapter.js'
import { generatePureTsQrMatrix, renderQrMatrixSvg } from './FeishuQrAuth.js'
import type {
  ChannelKind,
  ImOnboardingKit,
  TelegramQrBindResult,
  TelegramQrPollResult,
} from '../shared/imTypes.js'

const BIND_TTL_MS = 10 * 60 * 1000

interface TelegramBindSession {
  bindCode: string
  token: string
  botUsername: string
  projectDir: string
  scaleDir?: string
  homeDir: string
  channelId?: string
  expiresAt: number
}

const telegramBindSessions = new Map<string, TelegramBindSession>()

function pruneExpiredSessions(now = Date.now()): void {
  for (const [code, s] of telegramBindSessions.entries()) {
    if (s.expiresAt <= now) telegramBindSessions.delete(code)
  }
}

function buildSlackManifestYaml(appName = 'SCALE Engine Bot'): string {
  return [
    'display_information:',
    `  name: ${appName}`,
    '  description: SCALE Studio 研发治理巡检与交互审批通知助手',
    'features:',
    '  bot_user:',
    '    display_name: SCALE Bot',
    '    always_online: true',
    '  slash_commands:',
    '    - command: /scale',
    '      description: 查看研发健康分与触发治理任务',
    'oauth_config:',
    '  scopes:',
    '    bot:',
    '      - incoming-webhook',
    '      - chat:write',
    '      - commands',
    'settings:',
    '  org_deploy_enabled: false',
  ].join('\n')
}

function buildQrSvgSafe(url: string): string {
  const matrix = generatePureTsQrMatrix(url)
  return renderQrMatrixSvg(matrix, 176)
}

function buildWecomActionUrl(corpId: string | undefined, agentId: string | undefined, fallbackUrl: string): string {
  const cleanCorp = corpId?.trim()
  if (!cleanCorp) return fallbackUrl
  const agentPart = agentId?.trim() ? `&agentid=${encodeURIComponent(agentId.trim())}` : ''
  return `https://login.work.weixin.qq.com/wwlogin/sso/login?appid=${encodeURIComponent(cleanCorp)}${agentPart}&redirect_uri=${encodeURIComponent('http://127.0.0.1:4199/callback')}&state=scale`
}

function buildDingtalkActionUrl(appId: string | undefined, fallbackUrl: string): string {
  const cleanKey = appId?.trim()
  if (!cleanKey) return fallbackUrl
  return `https://login.dingtalk.com/oauth2/auth?response_type=code&client_id=${encodeURIComponent(cleanKey)}&scope=openid&state=scale&prompt=consent&redirect_uri=${encodeURIComponent('http://127.0.0.1:4199/callback')}`
}

/**
 * 构建指定 IM 平台的一键官方控制台跳转链接、App Manifest 或 OAuth2 授权二维码。
 */
export function buildChannelOnboardingKit(
  kind: ChannelKind,
  options: { appId?: string; agentId?: string; botUsername?: string; bindCode?: string; appName?: string } = {},
): ImOnboardingKit {
  const desc = CHANNEL_DESCRIPTORS[kind]
  const consoleUrl = desc.consoleUrl ?? 'https://open.feishu.cn/app'
  const consoleLabel = desc.consoleLabel ?? `打开 ${desc.displayName} 控制台`

  if (kind === 'feishu') {
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: 'feishu-qr',
      consoleUrl,
      consoleLabel,
      docsUrl: desc.docsUrl,
      guideSteps: desc.setupSteps,
    }
  }

  if (kind === 'qq') {
    const cleanAppId = options.appId?.trim()
    const actionUrl = cleanAppId
      ? `https://q.qq.com/qqbot/openclaw/login.html?appid=${encodeURIComponent(cleanAppId)}`
      : 'https://q.qq.com/'
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: 'qq-bot-v2',
      consoleUrl: 'https://q.qq.com/',
      consoleLabel: '打开 QQ 开放平台管理端',
      docsUrl: desc.docsUrl,
      actionUrl,
      qrSvg: buildQrSvgSafe('https://q.qq.com/'),
      guideSteps: desc.setupSteps,
    }
  }

  if (kind === 'telegram') {
    const cleanUser = options.botUsername?.trim().replace(/^@/, '')
    const code = options.bindCode?.trim() || 'scale_bind'
    const actionUrl = cleanUser
      ? `https://t.me/${encodeURIComponent(cleanUser)}?start=${encodeURIComponent(code)}`
      : 'https://t.me/BotFather'
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: 'telegram-deeplink',
      consoleUrl: 'https://t.me/BotFather',
      consoleLabel: '打开 @BotFather 创建 Bot',
      docsUrl: desc.docsUrl,
      actionUrl,
      qrSvg: buildQrSvgSafe(actionUrl),
      guideSteps: desc.setupSteps,
    }
  }

  if (kind === 'discord') {
    const cleanAppId = options.appId?.trim()
    const actionUrl = cleanAppId
      ? `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(cleanAppId)}&permissions=2048&scope=bot%20applications.commands`
      : consoleUrl
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: 'discord-oauth',
      consoleUrl,
      consoleLabel,
      docsUrl: desc.docsUrl,
      actionUrl,
      qrSvg: buildQrSvgSafe(actionUrl),
      guideSteps: desc.setupSteps,
    }
  }

  if (kind === 'slack') {
    const manifestYaml = buildSlackManifestYaml(options.appName)
    const actionUrl = `https://api.slack.com/apps?new_app=1&manifest_yaml=${encodeURIComponent(manifestYaml)}`
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: 'slack-manifest',
      consoleUrl,
      consoleLabel,
      docsUrl: desc.docsUrl,
      actionUrl,
      qrSvg: buildQrSvgSafe(actionUrl),
      manifestYaml,
      guideSteps: desc.setupSteps,
    }
  }

  if (kind === 'dingtalk' || kind === 'wecom') {
    const actionUrl = kind === 'wecom'
      ? buildWecomActionUrl(options.appId, options.agentId, consoleUrl)
      : buildDingtalkActionUrl(options.appId, consoleUrl)
    return {
      kind,
      displayName: desc.displayName,
      autoBindMode: kind === 'dingtalk' ? 'webhook-signed' : 'webhook-url',
      consoleUrl,
      consoleLabel,
      docsUrl: desc.docsUrl,
      actionUrl,
      qrSvg: buildQrSvgSafe(actionUrl),
      guideSteps: desc.setupSteps,
    }
  }

  return {
    kind,
    displayName: desc.displayName,
    autoBindMode: 'local-readonly',
    consoleUrl,
    consoleLabel,
    docsUrl: desc.docsUrl,
    guideSteps: desc.setupSteps,
  }
}

function resolveTelegramToken(options: {
  projectDir: string
  scaleDir?: string
  homeDir: string
  channelId?: string
  botToken?: string
  env?: NodeJS.ProcessEnv
}): string | undefined {
  const direct = options.botToken?.trim()
  if (direct && !direct.startsWith('$') && !direct.startsWith('vault:')) return direct
  if (direct) return resolveMaskedOrVaultSecret(direct, { homeDir: options.homeDir, env: options.env })
  const channels = listChannelConfigs({ projectDir: options.projectDir, scaleDir: options.scaleDir })
  const tg = channels.find(c => (options.channelId ? c.id === options.channelId : c.kind === 'telegram'))
  const ref = tg?.secretRef ?? '$TELEGRAM_BOT_TOKEN'
  return resolveMaskedOrVaultSecret(ref, { homeDir: options.homeDir, env: options.env })
}

/**
 * 发起 Telegram Deep-Link 扫码自动绑定：验证 Bot Token (`getMe`)，生成一次性绑定码与二维码。
 */
export async function startTelegramQrBinding(options: {
  projectDir: string
  scaleDir?: string
  homeDir?: string
  channelId?: string
  botToken?: string
  fetchImpl?: typeof fetch
  env?: NodeJS.ProcessEnv
}): Promise<TelegramQrBindResult> {
  pruneExpiredSessions()
  const homeDir = options.homeDir ?? homedir()
  const fetchFn = options.fetchImpl ?? fetch
  const token = resolveTelegramToken({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir,
    channelId: options.channelId,
    botToken: options.botToken,
    env: options.env,
  })
  if (!token) {
    return { ok: false, message: '请先输入 Telegram Bot Token（将自动加密存入本机 Vault）' }
  }

  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/getMe`, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
    })
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      result?: { username?: string; first_name?: string }
      description?: string
    }
    if (!res.ok || !payload.ok || !payload.result?.username) {
      return { ok: false, message: `Telegram getMe 鉴权失败: ${payload.description ?? `HTTP ${res.status}`}` }
    }
    const botUsername = payload.result.username
    const bindCode = `scale_${randomBytes(4).toString('hex')}`
    const deepLinkUrl = `https://t.me/${encodeURIComponent(botUsername)}?start=${bindCode}`

    saveChannelConfig({
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      channel: {
        id: options.channelId || 'telegram-default',
        kind: 'telegram',
        botUsername,
        homeDir,
        ...(options.botToken?.trim() && !options.botToken.trim().startsWith('$') && !options.botToken.trim().startsWith('vault:')
          ? { secretPlaintext: options.botToken.trim() }
          : {}),
      },
    })

    telegramBindSessions.set(bindCode, {
      bindCode,
      token,
      botUsername,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      homeDir,
      channelId: options.channelId || 'telegram-default',
      expiresAt: Date.now() + BIND_TTL_MS,
    })

    return {
      ok: true,
      bindCode,
      botUsername,
      deepLinkUrl,
      qrSvg: buildQrSvgSafe(deepLinkUrl),
      expiresInSeconds: BIND_TTL_MS / 1000,
      message: `已连接 @${botUsername}，请用手机 Telegram 扫码并在对话中点击 Start 自动绑定`,
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}

interface TelegramUpdateItem {
  message?: {
    text?: string
    chat?: { id?: number | string; title?: string; username?: string; first_name?: string }
  }
}

/**
 * 轮询 Telegram `getUpdates` 检测一次性 `/start scale_<code>` 消息并自动回填 `chat_id` 至通道配置。
 */
export async function pollTelegramQrBinding(options: {
  bindCode: string
  projectDir?: string
  fetchImpl?: typeof fetch
}): Promise<TelegramQrPollResult> {
  pruneExpiredSessions()
  const session = telegramBindSessions.get(options.bindCode)
  if (!session) {
    return { ok: false, state: 'expired', message: '绑定码已过期或不存在，请重新生成二维码' }
  }
  const fetchFn = options.fetchImpl ?? fetch
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${session.token}/getUpdates?limit=30`, {
      method: 'GET',
      signal: AbortSignal.timeout(8000),
    })
    const payload = (await res.json().catch(() => ({}))) as {
      ok?: boolean
      result?: TelegramUpdateItem[]
      description?: string
    }
    if (!res.ok || !payload.ok) {
      return { ok: false, state: 'error', message: `轮询 getUpdates 失败: ${payload.description ?? `HTTP ${res.status}`}` }
    }
    for (const upd of payload.result ?? []) {
      const text = upd.message?.text?.trim() ?? ''
      const chat = upd.message?.chat
      if (!text.includes(session.bindCode) || chat?.id === undefined) continue
      const chatId = String(chat.id)
      const chatTitle = chat.title || chat.username || chat.first_name || chatId
      saveChannelConfig({
        projectDir: options.projectDir || session.projectDir,
        scaleDir: session.scaleDir,
        channel: {
          id: session.channelId || 'telegram-default',
          kind: 'telegram',
          enabled: true,
          targetId: chatId,
          botUsername: session.botUsername,
          homeDir: session.homeDir,
        },
      })
      telegramBindSessions.delete(session.bindCode)
      return {
        ok: true,
        state: 'bound',
        chatId,
        chatTitle,
        botUsername: session.botUsername,
        message: `自动绑定成功！Chat ID ${chatId} (${chatTitle}) 已保存`,
      }
    }
    return {
      ok: true,
      state: 'pending',
      botUsername: session.botUsername,
      message: `等待你在 Telegram @${session.botUsername} 中点击 Start…`,
    }
  } catch (error) {
    return { ok: false, state: 'error', message: error instanceof Error ? error.message : String(error) }
  }
}
