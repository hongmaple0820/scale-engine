// SCALE Engine — Unified Multi-IM Channel Adapter, Vault Integration, Governance & Outbox
// 提供 7 大 IM 通道统一适配契约（飞书、企微、钉钉、Telegram、Slack、Discord、微信只读）、加密凭据绑定、准入策略与投递回执队列。

import { createHmac, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { externalCommandExists } from '../core/ExternalCommand.js'
import {
  isVaultRef,
  resolveMaskedOrVaultSecret,
  setVaultSecret,
} from '../security/CredentialVault.js'
import { buildFeishuSendMessageCommand } from './FeishuChannelProvider.js'
import { dispatchQqBotMessage } from './QqBotClient.js'
import type { ChannelAuthMode, ChannelCapabilities, ChannelConfigEntry, ChannelDescriptor, ChannelKind, ImAcceptMode, ImGovernancePolicy, ImGroupTriggerMode, ImOutboxReceipt, QqTransportMode } from '../shared/imTypes.js'

export type { ChannelAuthMode, ChannelCapabilities, ChannelConfigEntry, ChannelDescriptor, ChannelKind, ImAcceptMode, ImGovernancePolicy, ImGroupTriggerMode, ImOutboxReceipt, QqTransportMode }

/** 保存通道配置时的输入结构。 */
export interface SaveChannelInput {
  id?: string
  kind: ChannelKind
  name?: string
  enabled?: boolean
  secretRef?: string
  secretPlaintext?: string
  signSecretRef?: string
  signSecretPlaintext?: string
  appId?: string
  qqTransportMode?: QqTransportMode
  qqSandbox?: boolean
  botUsername?: string
  homeDir?: string
  targetId?: string
  commandPrefix?: string
}

/** 通道健康探测结果。 */
export interface ChannelHealthResult {
  channelId: string
  kind: ChannelKind
  name: string
  enabled: boolean
  healthy: boolean
  status: 'ready' | 'needs-config' | 'disabled' | 'readonly' | 'unavailable'
  secretRef?: string
  secretConfigured: boolean
  capabilities: ChannelCapabilities
  summary: string
}

/** 通道测试消息投递输入。 */
export interface ChannelDispatchInput {
  text: string
  dryRun?: boolean
  targetId?: string
}

/** 通道测试消息投递结果。 */
export interface ChannelDispatchResult {
  ok: boolean
  channelId: string
  kind: ChannelKind
  dryRun: boolean
  dispatched: boolean
  previewPayload?: Record<string, unknown>
  blockedReason?: string
  summary: string
  receipt?: ImOutboxReceipt
}

/** 测试或运行时可注入的外部依赖。 */
export interface ChannelAdapterDeps {
  commandExists?: (cmd: string) => boolean
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
  homeDir?: string
}

/** 多 IM 通道静态注册元数据表。 */
export const CHANNEL_DESCRIPTORS: Record<ChannelKind, ChannelDescriptor> = {
  feishu: {
    kind: 'feishu',
    name: '飞书 / Lark',
    displayName: '飞书 / Lark',
    description: '支持一键扫码 OAuth 授权、自动拉取群聊绑定、双向指令遥控与交互审批卡片。',
    authMode: 'qr-oauth',
    setupSteps: [
      '点击「一键飞书扫码授权」使用飞书客户端扫码确认身份',
      '点击「拉取群聊」选择需要接收研发简报与审批卡片的群组',
      '在下方「6 大闭环场景」启用远程控制或每日治理巡检',
    ],
    supportsOutbound: true,
    supportsInboundCommands: true,
    consoleUrl: 'https://open.feishu.cn/app',
    consoleLabel: '打开飞书开放平台',
    docsUrl: 'https://open.feishu.cn/document/home/index',
    supportsQrBind: true,
    capabilities: { inbound: true, outbound: true, qrAuth: true, webhook: false },
  },
  qq: {
    kind: 'qq',
    name: 'QQ 官方机器人 (API v2)',
    displayName: 'QQ 官方机器人',
    description: '基于 QQ 开放平台 API v2（getAppAccessToken），支持 WebSocket 免公网网关与 Webhook Ed25519 回调双模接入。',
    authMode: 'qq-bot-v2',
    setupSteps: [
      '扫码或一键打开 QQ 开放平台 (q.qq.com) 创建机器人，获取 AppID 与 AppSecret',
      '配置 IP 白名单并选择 WebSocket（本机推荐免公网）或 Webhook（Ed25519 验签回调）模式',
      '填入 AppID 与 AppSecret（自动加密入本机 Vault，或设 $QQ_BOT_SECRET）并执行连通校验',
    ],
    supportsOutbound: true,
    supportsInboundCommands: true,
    defaultSecretEnv: '$QQ_BOT_SECRET',
    requiredSecretEnvHint: '$QQ_BOT_SECRET',
    consoleUrl: 'https://q.qq.com/',
    consoleLabel: '打开 QQ 开放平台',
    docsUrl: 'https://bot.q.qq.com/wiki/develop/api-v2/',
    supportsQrBind: true,
    capabilities: { inbound: true, outbound: true, qrAuth: true, webhook: true },
  },
  wecom: {
    kind: 'wecom',
    name: '企业微信机器人',
    displayName: '企业微信机器人',
    description: '通过群机器人 Webhook 推送 Markdown 构建日报、门禁告警与发布回执（支持仅填 Key）。',
    authMode: 'webhook',
    setupSteps: [
      '在企业微信群添加自定义机器人并复制完整 Webhook 地址或仅复制 key 参数',
      '粘贴地址/Key（系统自动加密入 Vault），或配置 $WECOM_WEBHOOK_URL',
      '点击「连通测试」确认消息可正常送达或完成演练',
    ],
    supportsOutbound: true,
    supportsInboundCommands: false,
    defaultSecretEnv: '$WECOM_WEBHOOK_URL',
    requiredSecretEnvHint: '$WECOM_WEBHOOK_URL',
    consoleUrl: 'https://work.weixin.qq.com/wework_admin/frame',
    consoleLabel: '打开企业微信管理后台',
    docsUrl: 'https://developer.work.weixin.qq.com/document/path/91770',
    supportsQrBind: true,
    capabilities: { inbound: false, outbound: true, qrAuth: true, webhook: true },
  },
  dingtalk: {
    kind: 'dingtalk',
    name: '钉钉机器人',
    displayName: '钉钉机器人',
    description: '支持钉钉群自定义 Webhook 与 SEC... HMAC-SHA256 自动加签推送。',
    authMode: 'webhook',
    setupSteps: [
      '在钉钉群「群设置 → 机器人」添加自定义机器人并开启加签或关键词 SCALE',
      '粘贴 Webhook 地址及可选 SEC... 加签密钥（自动加密存入本机 Vault）',
      '点击「连通测试」验证加签与推送回执',
    ],
    supportsOutbound: true,
    supportsInboundCommands: false,
    defaultSecretEnv: '$DINGTALK_WEBHOOK_URL',
    requiredSecretEnvHint: '$DINGTALK_WEBHOOK_URL',
    consoleUrl: 'https://open-dev.dingtalk.com/fe/app',
    consoleLabel: '打开钉钉开发者后台',
    docsUrl: 'https://open.dingtalk.com/document/robots/custom-robot-access',
    supportsQrBind: true,
    supportsSignSecret: true,
    capabilities: { inbound: false, outbound: true, qrAuth: true, webhook: true },
  },
  telegram: {
    kind: 'telegram',
    name: 'Telegram Bot',
    displayName: 'Telegram Bot',
    description: '支持 Bot Token 验证、二维码 Deep-Link 扫码自动绑定 Chat ID 与双向指令控制。',
    authMode: 'bot-token',
    setupSteps: [
      '点击「打开 @BotFather」创建机器人并取得 Bot Token',
      '使用「扫码自动绑定」扫描生成的二维码并点击 Start 自动回填 Chat ID',
      '保存配置后发送测试消息确认送达',
    ],
    supportsOutbound: true,
    supportsInboundCommands: true,
    defaultSecretEnv: '$TELEGRAM_BOT_TOKEN',
    requiredSecretEnvHint: '$TELEGRAM_BOT_TOKEN',
    consoleUrl: 'https://t.me/BotFather',
    consoleLabel: '打开 @BotFather',
    docsUrl: 'https://core.telegram.org/bots/api',
    supportsQrBind: true,
    capabilities: { inbound: true, outbound: true, qrAuth: true, webhook: true },
  },
  slack: {
    kind: 'slack',
    name: 'Slack Webhook / Bot',
    displayName: 'Slack Webhook / Bot',
    description: '支持 App Manifest 一键创建 Slack 应用、二维码直达与频道 Webhook 推送。',
    authMode: 'webhook',
    setupSteps: [
      '点击「一键 Manifest 建应用」直达 Slack 后台创建并安装至工作区',
      '复制 Incoming Webhook URL 粘贴保存（自动加密存入 Vault）或配置 $SLACK_WEBHOOK_URL',
      '指定默认频道名与命令前缀后执行连通测试',
    ],
    supportsOutbound: true,
    supportsInboundCommands: true,
    defaultSecretEnv: '$SLACK_WEBHOOK_URL',
    requiredSecretEnvHint: '$SLACK_WEBHOOK_URL',
    consoleUrl: 'https://api.slack.com/apps',
    consoleLabel: '打开 Slack App 控制台',
    docsUrl: 'https://api.slack.com/messaging/webhooks',
    supportsQrBind: true,
    capabilities: { inbound: true, outbound: true, qrAuth: false, webhook: true },
  },
  discord: {
    kind: 'discord',
    name: 'Discord Webhook / Bot',
    displayName: 'Discord Webhook / Bot',
    description: '支持 OAuth2 授权邀请链接与二维码一键拉机器人入群，或频道 Webhook 直连推送。',
    authMode: 'webhook',
    setupSteps: [
      '打开 Discord 开发者后台创建应用，填入 Application ID 即可一键生成授权邀请链接与二维码',
      '或复制频道 Webhook URL 粘贴保存（自动加密存入 Vault）或设 $DISCORD_WEBHOOK_URL',
      '保存并执行连通测试验证消息回执',
    ],
    supportsOutbound: true,
    supportsInboundCommands: true,
    defaultSecretEnv: '$DISCORD_WEBHOOK_URL',
    requiredSecretEnvHint: '$DISCORD_WEBHOOK_URL',
    consoleUrl: 'https://discord.com/developers/applications',
    consoleLabel: '打开 Discord 开发者后台',
    docsUrl: 'https://discord.com/developers/docs/resources/webhook',
    supportsQrBind: true,
    capabilities: { inbound: true, outbound: true, qrAuth: false, webhook: true },
  },
  'wechat-readonly': {
    kind: 'wechat-readonly',
    name: '微信本地只读情报',
    displayName: '微信本地只读情报',
    description: '仅限本地只读检索微信聊天记录与商单沉淀（rion-wechat-cli），严禁自动外发消息。',
    authMode: 'local-readonly',
    setupSteps: [
      '确保本机已配置 wechat-cli 本地只读密钥（严格离线）',
      '仅用于检索历史聊天与提炼知识，外发能力在引擎层永久锁定禁用',
    ],
    supportsOutbound: false,
    supportsInboundCommands: true,
    consoleUrl: 'https://github.com/anthropics',
    consoleLabel: '查看本地工具要求',
    docsUrl: 'https://github.com/anthropics',
    capabilities: { inbound: true, outbound: false, qrAuth: false, webhook: false, readOnly: true },
  },
}

/** 全部受支持的通道类型列表。 */
export const CHANNEL_KINDS: readonly ChannelKind[] = Object.keys(CHANNEL_DESCRIPTORS) as ChannelKind[]

/** 统一多 IM 通道适配器契约。 */
export interface IChannelAdapter {
  readonly kind: ChannelKind
  readonly displayName: string
  readonly capabilities: ChannelCapabilities
  probeHealth(config: ChannelConfigEntry): Promise<ChannelHealthResult>
  dispatchTestMessage(config: ChannelConfigEntry, input: ChannelDispatchInput): Promise<ChannelDispatchResult>
}

interface ChannelsStoreFile {
  version: 1
  channels: ChannelConfigEntry[]
}

const ENV_REF_PATTERN = /^(?:\$([A-Z][A-Z0-9_]{1,63})|env:([A-Z][A-Z0-9_]{1,63}))$/
const MAX_OUTBOX_RECEIPTS = 40
const WECOM_KEY_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TELEGRAM_TOKEN_PATTERN = /^\d{5,}:[A-Za-z0-9_-]{20,}$/
const DINGTALK_SEC_PATTERN = /^SEC[A-Za-z0-9]{16,}$/

/** 规范化企业微信机器人输入：若仅提供裸 UUID Key 则自动补全标准 Webhook URL。 */
export function normalizeWecomWebhookInput(raw: string): string {
  const trimmed = raw.trim()
  if (WECOM_KEY_UUID_PATTERN.test(trimmed)) {
    return `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${trimmed}`
  }
  return trimmed
}

/** 按钉钉开放平台官方文档计算 HMAC-SHA256 timestamp + sign 参数并拼接至 Webhook URL。 */
export function signDingtalkWebhookUrl(baseUrl: string, secret: string, timestampMs: number = Date.now()): string {
  const stringToSign = `${timestampMs}\n${secret}`
  const sign = createHmac('sha256', secret).update(stringToSign, 'utf-8').digest('base64')
  const sep = baseUrl.includes('?') ? '&' : '?'
  return `${baseUrl}${sep}timestamp=${timestampMs}&sign=${encodeURIComponent(sign)}`
}

function isRecognizedAutoVaultSecret(kind: ChannelKind, raw: string): boolean {
  const trimmed = raw.trim()
  if (/^https:\/\//i.test(trimmed)) return true
  if (kind === 'wecom' && WECOM_KEY_UUID_PATTERN.test(trimmed)) return true
  if (kind === 'telegram' && TELEGRAM_TOKEN_PATTERN.test(trimmed)) return true
  if (kind === 'dingtalk' && DINGTALK_SEC_PATTERN.test(trimmed)) return true
  return false
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(resolve(projectDir), scaleDir ?? '.scale')
}

function getChannelsFilePath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'integrations', 'channels.json')
}

function getGovernanceFilePath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'integrations', 'im-governance.json')
}

function getOutboxFilePath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'integrations', 'im-outbox.json')
}

/** 校验并规范化凭据引用：支持 `$ENV_VAR`、`env:ENV_VAR` 或本机加密凭据库 `vault:<key>`，严禁明文入库。 */
export function normalizeMaskedSecretRef(raw?: string): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (isVaultRef(trimmed)) return trimmed
  const match = ENV_REF_PATTERN.exec(trimmed)
  if (!match) {
    throw new Error('安全策略要求通道密钥仅保存环境变量引用（如 $WECOM_WEBHOOK_URL）或本机加密凭据库引用（vault:<key>），严禁存储明文密钥或完整 URL')
  }
  const envName = match[1] ?? match[2]
  return `$${envName}`
}

function readChannelsFile(projectDir: string, scaleDir?: string): ChannelsStoreFile {
  const filePath = getChannelsFilePath(projectDir, scaleDir)
  if (!existsSync(filePath)) return { version: 1, channels: [] }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<ChannelsStoreFile>
    if (!Array.isArray(parsed.channels)) return { version: 1, channels: [] }
    const valid = parsed.channels.filter(
      (c): c is ChannelConfigEntry => Boolean(c && typeof c.id === 'string' && c.kind in CHANNEL_DESCRIPTORS),
    )
    return { version: 1, channels: valid }
  } catch {
    return { version: 1, channels: [] }
  }
}

function writeChannelsFile(projectDir: string, scaleDir: string | undefined, data: ChannelsStoreFile): void {
  const filePath = getChannelsFilePath(projectDir, scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, channels: data.channels }, null, 2), 'utf-8')
}

/** 列出当前项目已配置的全部通道条目（仅含脱敏 env/vault 引用与掩码提示）。 */
export function listChannelConfigs(options: { projectDir: string; scaleDir?: string }): ChannelConfigEntry[] {
  return readChannelsFile(options.projectDir, options.scaleDir).channels
}

/**
 * 保存或更新项目级通道配置到 `.scale/integrations/channels.json`（支持本机加密 Vault 存储或 `$ENV_VAR` 引用）。
 */
export function saveChannelConfig(options: {
  projectDir: string
  scaleDir?: string
  channel: SaveChannelInput
}): ChannelConfigEntry {
  const { kind } = options.channel
  if (!(kind in CHANNEL_DESCRIPTORS)) throw new Error(`不支持的通道类型: ${String(kind)}`)
  const descriptor = CHANNEL_DESCRIPTORS[kind]
  const id = options.channel.id?.trim() || `${kind}-default`
  const current = readChannelsFile(options.projectDir, options.scaleDir).channels
  const existing = current.find(c => c.id === id)

  const plain = options.channel.secretPlaintext?.trim()
  const rawRef = options.channel.secretRef?.trim()
  let maskedRef: string | undefined
  let secretHint = existing?.secretHint

  if (plain) {
    const normalizedPlain = kind === 'wecom' ? normalizeWecomWebhookInput(plain) : plain
    const stored = setVaultSecret(`channel_${id}`, normalizedPlain, { homeDir: options.channel.homeDir ?? homedir() })
    maskedRef = stored.ref
    secretHint = stored.hint
  } else if (rawRef && isRecognizedAutoVaultSecret(kind, rawRef)) {
    const normalizedPlain = kind === 'wecom' ? normalizeWecomWebhookInput(rawRef) : rawRef
    const stored = setVaultSecret(`channel_${id}`, normalizedPlain, { homeDir: options.channel.homeDir ?? homedir() })
    maskedRef = stored.ref
    secretHint = stored.hint
  } else {
    maskedRef = normalizeMaskedSecretRef(options.channel.secretRef) ?? existing?.secretRef ?? descriptor.defaultSecretEnv
  }

  let signSecretRef = existing?.signSecretRef
  let signSecretHint = existing?.signSecretHint
  const signPlain = options.channel.signSecretPlaintext?.trim()
  const rawSignRef = options.channel.signSecretRef?.trim()
  if (signPlain) {
    const storedSign = setVaultSecret(`channel_${id}_sign`, signPlain, { homeDir: options.channel.homeDir ?? homedir() })
    signSecretRef = storedSign.ref
    signSecretHint = storedSign.hint
  } else if (rawSignRef && DINGTALK_SEC_PATTERN.test(rawSignRef)) {
    const storedSign = setVaultSecret(`channel_${id}_sign`, rawSignRef, { homeDir: options.channel.homeDir ?? homedir() })
    signSecretRef = storedSign.ref
    signSecretHint = storedSign.hint
  } else if (options.channel.signSecretRef !== undefined) {
    signSecretRef = normalizeMaskedSecretRef(options.channel.signSecretRef)
  }

  const entry: ChannelConfigEntry = {
    id,
    kind,
    name: options.channel.name?.trim() || descriptor.displayName,
    enabled: options.channel.enabled !== false,
    ...(maskedRef ? { secretRef: maskedRef } : {}),
    ...(secretHint ? { secretHint } : {}),
    ...(signSecretRef ? { signSecretRef } : {}),
    ...(signSecretHint ? { signSecretHint } : {}),
    ...(options.channel.appId?.trim() || existing?.appId ? { appId: options.channel.appId?.trim() || existing?.appId } : {}),
    ...(options.channel.qqTransportMode || existing?.qqTransportMode ? { qqTransportMode: options.channel.qqTransportMode ?? existing?.qqTransportMode } : {}),
    ...(options.channel.qqSandbox !== undefined ? { qqSandbox: options.channel.qqSandbox } : existing?.qqSandbox !== undefined ? { qqSandbox: existing.qqSandbox } : {}),
    ...(options.channel.botUsername?.trim() || existing?.botUsername ? { botUsername: options.channel.botUsername?.trim() || existing?.botUsername } : {}),
    ...(options.channel.targetId?.trim() ? { targetId: options.channel.targetId.trim() } : existing?.targetId ? { targetId: existing.targetId } : {}),
    ...(options.channel.commandPrefix?.trim() ? { commandPrefix: options.channel.commandPrefix.trim() } : {}),
    updatedAt: new Date().toISOString(),
  }
  const next = existing ? current.map(c => (c.id === id ? entry : c)) : [...current, entry]
  writeChannelsFile(options.projectDir, options.scaleDir, { version: 1, channels: next })
  return entry
}

/** 删除项目内指定 ID 的通道配置。 */
export function removeChannelConfig(options: {
  projectDir: string
  scaleDir?: string
  id: string
}): { removed: boolean; channels: ChannelConfigEntry[] } {
  const current = readChannelsFile(options.projectDir, options.scaleDir).channels
  const next = current.filter(c => c.id !== options.id.trim())
  const removed = next.length !== current.length
  if (removed) writeChannelsFile(options.projectDir, options.scaleDir, { version: 1, channels: next })
  return { removed, channels: next }
}

/** 读取项目级 IM 准入与渐进托管策略（默认 `observe` 演练模式 + 仅群内 `@机器人` 触发）。 */
export function readImGovernancePolicy(options: { projectDir: string; scaleDir?: string }): ImGovernancePolicy {
  const filePath = getGovernanceFilePath(options.projectDir, options.scaleDir)
  const fallback: ImGovernancePolicy = {
    acceptMode: 'observe',
    groupTrigger: 'mention-only',
    allowedSenders: [],
    updatedAt: new Date().toISOString(),
  }
  if (!existsSync(filePath)) return fallback
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<ImGovernancePolicy>
    const acceptMode: ImAcceptMode = parsed.acceptMode === 'off' || parsed.acceptMode === 'auto' ? parsed.acceptMode : 'observe'
    const groupTrigger: ImGroupTriggerMode = parsed.groupTrigger === 'all-messages' ? 'all-messages' : 'mention-only'
    const allowedSenders = Array.isArray(parsed.allowedSenders)
      ? parsed.allowedSenders.map(s => String(s).trim()).filter(Boolean).slice(0, 60)
      : []
    return {
      acceptMode,
      groupTrigger,
      allowedSenders,
      updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt ? parsed.updatedAt : fallback.updatedAt,
    }
  } catch {
    return fallback
  }
}

/** 保存项目级 IM 准入与渐进托管策略到 `.scale/integrations/im-governance.json`。 */
export function saveImGovernancePolicy(options: {
  projectDir: string
  scaleDir?: string
  policy: Partial<ImGovernancePolicy>
}): ImGovernancePolicy {
  const current = readImGovernancePolicy(options)
  const acceptMode: ImAcceptMode =
    options.policy.acceptMode === 'off' || options.policy.acceptMode === 'observe' || options.policy.acceptMode === 'auto'
      ? options.policy.acceptMode
      : current.acceptMode
  const groupTrigger: ImGroupTriggerMode =
    options.policy.groupTrigger === 'mention-only' || options.policy.groupTrigger === 'all-messages'
      ? options.policy.groupTrigger
      : current.groupTrigger
  const allowedSenders = Array.isArray(options.policy.allowedSenders)
    ? Array.from(new Set(options.policy.allowedSenders.map(s => s.trim()).filter(Boolean))).slice(0, 60)
    : current.allowedSenders
  const next: ImGovernancePolicy = {
    acceptMode,
    groupTrigger,
    allowedSenders,
    updatedAt: new Date().toISOString(),
  }
  const filePath = getGovernanceFilePath(options.projectDir, options.scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, ...next }, null, 2), 'utf-8')
  return next
}

/** 列出当前项目 Outbox 投递回执记录（按时间倒序，最多 40 条）。 */
export function listImOutboxReceipts(options: { projectDir: string; scaleDir?: string }): ImOutboxReceipt[] {
  const filePath = getOutboxFilePath(options.projectDir, options.scaleDir)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { receipts?: unknown[] }
    if (!Array.isArray(parsed.receipts)) return []
    return parsed.receipts
      .filter((r): r is ImOutboxReceipt => Boolean(r && typeof r === 'object' && typeof (r as ImOutboxReceipt).id === 'string'))
      .slice(0, MAX_OUTBOX_RECEIPTS)
  } catch {
    return []
  }
}

/** 追加一条 IM Outbox 投递回执记录（自动裁剪保留最近 40 条）。 */
export function appendImOutboxReceipt(
  options: { projectDir: string; scaleDir?: string },
  input: Omit<ImOutboxReceipt, 'id' | 'createdAt' | 'updatedAt'>,
): ImOutboxReceipt {
  const now = new Date().toISOString()
  const entry: ImOutboxReceipt = {
    id: `outbox-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`,
    ...input,
    createdAt: now,
    updatedAt: now,
  }
  const current = listImOutboxReceipts(options)
  const next = [entry, ...current].slice(0, MAX_OUTBOX_RECEIPTS)
  const filePath = getOutboxFilePath(options.projectDir, options.scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, receipts: next }, null, 2), 'utf-8')
  return entry
}

/** 重试指定 Outbox 投递回执，并原地刷新投递次数、状态与摘要。 */
export async function retryImOutboxReceipt(options: {
  projectDir: string
  scaleDir?: string
  receiptId: string
  dryRun?: boolean
  deps?: ChannelAdapterDeps
}): Promise<{ receipt: ImOutboxReceipt; dispatch: ChannelDispatchResult }> {
  const current = listImOutboxReceipts(options)
  const idx = current.findIndex(r => r.id === options.receiptId.trim())
  if (idx < 0) throw new Error(`未找到投递记录: ${options.receiptId}`)
  const prev = current[idx]
  const configured = listChannelConfigs(options)
  const matched = configured.find(c => c.id === prev.channelId || c.kind === prev.kind)
  const desc = CHANNEL_DESCRIPTORS[prev.kind]
  const targetChannel: ChannelConfigEntry = matched ?? {
    id: prev.channelId,
    kind: prev.kind,
    name: desc.displayName,
    enabled: true,
    updatedAt: '',
  }
  const dispatch = await getChannelAdapter(targetChannel.kind, options.deps).dispatchTestMessage(targetChannel, {
    text: prev.text,
    dryRun: options.dryRun,
    targetId: prev.targetId,
  })
  const updated: ImOutboxReceipt = {
    ...prev,
    status: dispatch.dispatched ? 'sent' : dispatch.dryRun && dispatch.ok ? 'dry-run' : 'failed',
    attempts: prev.attempts + 1,
    summary: dispatch.summary,
    ...(dispatch.blockedReason ? { error: dispatch.blockedReason } : {}),
    updatedAt: new Date().toISOString(),
  }
  const next = current.map((r, i) => (i === idx ? updated : r))
  const filePath = getOutboxFilePath(options.projectDir, options.scaleDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, receipts: next }, null, 2), 'utf-8')
  return { receipt: updated, dispatch }
}

function resolveWechatReadonlyBinary(deps: ChannelAdapterDeps = {}): { ready: boolean; detectedPath?: string } {
  const env = deps.env ?? process.env
  const home = deps.homeDir ?? homedir()
  const commandExists = deps.commandExists ?? externalCommandExists
  const explicit = env.RION_WECHAT_CLI_BIN?.trim()
  if (explicit && existsSync(explicit)) return { ready: true, detectedPath: explicit }
  const knownPaths = [
    join(home, '.codex', 'bin', 'rion-wechat-cli.cmd'),
    join(home, '.codex', 'bin', 'rion-wechat-cli'),
    join(home, '.codex', 'skills', 'wechat-cli', 'scripts', 'reader.sh'),
    join(home, '.gemini', 'config', 'skills', 'wechat-cli', 'scripts', 'reader.sh'),
  ]
  for (const p of knownPaths) {
    if (existsSync(p)) return { ready: true, detectedPath: p }
  }
  return { ready: commandExists('rion-wechat-cli') }
}

/** 返回微信本地只读情报通道描述符（禁止自动外发）。 */
export function describeWechatReadonlyChannel(deps: ChannelAdapterDeps = {}): ChannelHealthResult {
  const probe = resolveWechatReadonlyBinary(deps)
  const desc = CHANNEL_DESCRIPTORS['wechat-readonly']
  return {
    channelId: 'wechat-readonly-default',
    kind: 'wechat-readonly',
    name: desc.displayName,
    enabled: true,
    healthy: probe.ready,
    status: 'readonly',
    secretConfigured: false,
    capabilities: desc.capabilities,
    summary: probe.ready
      ? `微信本地只读通道已就绪${probe.detectedPath ? ` (${probe.detectedPath})` : ''}（禁止自动外发）`
      : '微信本地只读通道未检测到 rion-wechat-cli（外发默认禁用）',
  }
}

function buildWebhookTestPayload(kind: ChannelKind, text: string, targetId?: string): Record<string, unknown> {
  if (kind === 'wecom') return { msgtype: 'markdown', markdown: { content: text } }
  if (kind === 'dingtalk') return { msgtype: 'markdown', markdown: { title: 'SCALE Studio', text } }
  if (kind === 'telegram') return { chat_id: targetId ?? '', text, parse_mode: 'Markdown' }
  if (kind === 'discord') return { content: text }
  return { text, ...(targetId ? { channel: targetId } : {}) }
}

function resolveDispatchTargetUrl(kind: ChannelKind, secretVal: string, signSecret?: string): string | null {
  if (kind === 'telegram' && !/^https?:\/\//i.test(secretVal)) {
    return `https://api.telegram.org/bot${secretVal}/sendMessage`
  }
  const baseUrl = kind === 'wecom' ? normalizeWecomWebhookInput(secretVal) : secretVal
  if (!/^https?:\/\//i.test(baseUrl)) return null
  if (kind === 'dingtalk' && signSecret) {
    return signDingtalkWebhookUrl(baseUrl, signSecret)
  }
  return baseUrl
}

function createFeishuAdapter(deps: ChannelAdapterDeps): IChannelAdapter {
  const commandExists = deps.commandExists ?? externalCommandExists
  const desc = CHANNEL_DESCRIPTORS.feishu
  return {
    kind: 'feishu',
    displayName: desc.displayName,
    capabilities: desc.capabilities,
    async probeHealth(config): Promise<ChannelHealthResult> {
      const cliReady = commandExists('lark-cli')
      const hasTarget = Boolean(config.targetId?.trim())
      const healthy = config.enabled && cliReady && hasTarget
      const status = !config.enabled ? 'disabled' : !cliReady ? 'unavailable' : hasTarget ? 'ready' : 'needs-config'
      const summary = !config.enabled ? '飞书通道已停用' : !cliReady ? '未检测到 lark-cli，请先安装或扫码授权' : hasTarget ? `已绑定飞书会话 ${config.targetId}` : '请先扫码或选择飞书目标会话'
      return { channelId: config.id, kind: 'feishu', name: config.name, enabled: config.enabled, healthy, status, secretConfigured: cliReady, capabilities: desc.capabilities, summary }
    },
    async dispatchTestMessage(config, input): Promise<ChannelDispatchResult> {
      const targetId = input.targetId?.trim() || config.targetId?.trim()
      if (!targetId) {
        return { ok: false, channelId: config.id, kind: 'feishu', dryRun: input.dryRun !== false, dispatched: false, blockedReason: '缺少飞书 targetId', summary: '请先绑定飞书群或用户 ID' }
      }
      const plan = buildFeishuSendMessageCommand({ chatId: targetId, text: input.text, dryRun: input.dryRun !== false })
      return {
        ok: true,
        channelId: config.id,
        kind: 'feishu',
        dryRun: input.dryRun !== false,
        dispatched: false,
        previewPayload: { command: plan.command, args: plan.args },
        summary: `已生成飞书${input.dryRun === false ? '实发' : '预演'}指令: ${plan.command} ${plan.args.slice(0, 3).join(' ')}`,
      }
    },
  }
}

function createQqAdapter(deps: ChannelAdapterDeps): IChannelAdapter {
  const env = deps.env ?? process.env
  const homeDir = deps.homeDir ?? homedir()
  const fetchImpl = deps.fetchImpl ?? fetch
  const desc = CHANNEL_DESCRIPTORS.qq
  return {
    kind: 'qq',
    displayName: desc.displayName,
    capabilities: desc.capabilities,
    async probeHealth(config): Promise<ChannelHealthResult> {
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const hasSecret = Boolean(resolveMaskedOrVaultSecret(secretRef, { homeDir, env }))
      const hasAppId = Boolean(config.appId?.trim() || env.QQ_BOT_APP_ID?.trim())
      const healthy = config.enabled && hasAppId && hasSecret
      const status = !config.enabled ? 'disabled' : healthy ? 'ready' : 'needs-config'
      const modeLabel = (config.qqTransportMode ?? 'websocket') === 'webhook' ? 'Webhook' : 'WebSocket'
      const summary = !config.enabled
        ? 'QQ 官方机器人已停用'
        : !hasAppId
          ? '请先填写 QQ 机器人 AppID'
          : !hasSecret
            ? `未检测到 AppSecret，请填写加密保存或配置 ${secretRef ?? '$QQ_BOT_SECRET'}`
            : `QQ 官方机器人 (${modeLabel}${config.qqSandbox ? ' · 沙箱' : ''}) 凭据已就绪`
      return {
        channelId: config.id,
        kind: 'qq',
        name: config.name,
        enabled: config.enabled,
        healthy,
        status,
        secretRef,
        secretConfigured: hasSecret,
        capabilities: desc.capabilities,
        summary,
      }
    },
    async dispatchTestMessage(config, input): Promise<ChannelDispatchResult> {
      const dryRun = input.dryRun !== false
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const appId = config.appId?.trim() || env.QQ_BOT_APP_ID?.trim() || ''
      const clientSecret = resolveMaskedOrVaultSecret(secretRef, { homeDir, env }) || ''
      if (!dryRun && (!appId || !clientSecret)) {
        return {
          ok: false,
          channelId: config.id,
          kind: 'qq',
          dryRun: false,
          dispatched: false,
          blockedReason: '缺少 QQ 机器人 AppID 或 AppSecret',
          summary: '实发中止：请先填写 QQ 开放平台 AppID 与 AppSecret',
        }
      }
      const res = await dispatchQqBotMessage({
        appId: appId || 'preview-app-id',
        clientSecret,
        targetId: input.targetId ?? config.targetId,
        text: input.text,
        sandbox: Boolean(config.qqSandbox),
        transportMode: config.qqTransportMode ?? 'websocket',
        dryRun,
        fetchImpl,
      })
      return {
        ok: res.ok,
        channelId: config.id,
        kind: 'qq',
        dryRun,
        dispatched: res.dispatched,
        previewPayload: res.previewPayload,
        ...(res.error ? { blockedReason: res.error } : {}),
        summary: res.summary,
      }
    },
  }
}

function createWebhookAdapter(kind: Exclude<ChannelKind, 'feishu' | 'qq' | 'wechat-readonly'>, deps: ChannelAdapterDeps): IChannelAdapter {
  const env = deps.env ?? process.env
  const homeDir = deps.homeDir ?? homedir()
  const fetchImpl = deps.fetchImpl ?? fetch
  const desc = CHANNEL_DESCRIPTORS[kind]
  return {
    kind,
    displayName: desc.displayName,
    capabilities: desc.capabilities,
    async probeHealth(config): Promise<ChannelHealthResult> {
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const configured = Boolean(resolveMaskedOrVaultSecret(secretRef, { homeDir, env }))
      const needsTarget = kind === 'telegram' && !config.targetId?.trim()
      const healthy = config.enabled && configured && !needsTarget
      const status = !config.enabled ? 'disabled' : healthy ? 'ready' : 'needs-config'
      const refDesc = isVaultRef(secretRef) ? `本机加密凭据库 (${config.secretHint ?? secretRef})` : `环境变量 ${secretRef ?? '密钥'}`
      const summary = !config.enabled
        ? `${desc.displayName} 已停用`
        : !configured
          ? `未检测到有效凭据，请编辑填写或设置 ${secretRef ?? '密钥环境变量'}`
          : needsTarget
            ? '需配置 Telegram chat_id'
            : `${desc.displayName} ${refDesc} 已就绪`
      return { channelId: config.id, kind, name: config.name, enabled: config.enabled, healthy, status, secretRef, secretConfigured: configured, capabilities: desc.capabilities, summary }
    },
    async dispatchTestMessage(config, input): Promise<ChannelDispatchResult> {
      const dryRun = input.dryRun !== false
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const payload = buildWebhookTestPayload(kind, input.text, input.targetId ?? config.targetId)
      if (dryRun) {
        return { ok: true, channelId: config.id, kind, dryRun: true, dispatched: false, previewPayload: payload, summary: `${desc.displayName} 测试消息预演完成（未发送外部请求）` }
      }
      if (kind === 'telegram' && !(input.targetId?.trim() || config.targetId?.trim())) {
        return { ok: false, channelId: config.id, kind, dryRun: false, dispatched: false, blockedReason: '缺少 Telegram chat_id', summary: '实发中止：请先通过扫码绑定或手动填写 Telegram Chat ID' }
      }
      const secretVal = resolveMaskedOrVaultSecret(secretRef, { homeDir, env })
      const signSecret = resolveMaskedOrVaultSecret(config.signSecretRef, { homeDir, env })
      const targetUrl = secretVal ? resolveDispatchTargetUrl(kind, secretVal, signSecret) : null
      if (!targetUrl) {
        return { ok: false, channelId: config.id, kind, dryRun: false, dispatched: false, blockedReason: `凭据 ${secretRef ?? ''} 未解析出有效地址`, summary: '实发中止：缺少有效凭据或 Webhook 地址' }
      }
      try {
        const res = await fetchImpl(targetUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000) })
        const rawText = await res.text().catch(() => '')
        let body: Record<string, unknown> | null = null
        if (rawText.trim().startsWith('{')) {
          try { body = JSON.parse(rawText) as Record<string, unknown> } catch { body = null }
        }
        const check = evaluateWebhookResponse(res, body, rawText)
        return {
          ok: check.ok,
          channelId: config.id,
          kind,
          dryRun: false,
          dispatched: check.ok,
          ...(check.error ? { blockedReason: check.error } : {}),
          summary: check.ok ? `${desc.displayName} 测试消息已送达` : `${desc.displayName} 发送失败: ${check.error}`,
        }
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        return { ok: false, channelId: config.id, kind, dryRun: false, dispatched: false, blockedReason: reason, summary: `${desc.displayName} 请求异常: ${reason}` }
      }
    },
  }
}

function evaluateWebhookResponse(res: Response, body: Record<string, unknown> | null, rawText = ''): { ok: boolean; error?: string } {
  if (!res.ok) {
    const desc = typeof body?.errmsg === 'string'
      ? body.errmsg
      : typeof body?.description === 'string'
        ? body.description
        : typeof body?.message === 'string'
          ? body.message
          : rawText.trim()
            ? rawText.trim().slice(0, 140)
            : `HTTP ${res.status}`
    return { ok: false, error: desc }
  }
  if (body && typeof body.errcode === 'number' && body.errcode !== 0) {
    return { ok: false, error: `errcode ${body.errcode}: ${String(body.errmsg ?? '平台拒绝请求')}` }
  }
  if (body && body.ok === false) {
    return { ok: false, error: String(body.description ?? body.error ?? '平台返回 ok=false') }
  }
  return { ok: true }
}

function createWechatReadonlyAdapter(deps: ChannelAdapterDeps): IChannelAdapter {
  const desc = CHANNEL_DESCRIPTORS['wechat-readonly']
  return {
    kind: 'wechat-readonly',
    displayName: desc.displayName,
    capabilities: desc.capabilities,
    async probeHealth(config): Promise<ChannelHealthResult> {
      return { ...describeWechatReadonlyChannel(deps), channelId: config.id, name: config.name, enabled: config.enabled }
    },
    async dispatchTestMessage(config, input): Promise<ChannelDispatchResult> {
      return {
        ok: false,
        channelId: config.id,
        kind: 'wechat-readonly',
        dryRun: input.dryRun !== false,
        dispatched: false,
        blockedReason: 'wechat-readonly 通道仅支持本地只读检索，禁止自动外发消息',
        summary: '只读通道已安全拦截外发请求',
      }
    },
  }
}

/** 按通道类型获取统一通道适配器实例。 */
export function getChannelAdapter(kind: ChannelKind, deps: ChannelAdapterDeps = {}): IChannelAdapter {
  if (kind === 'feishu') return createFeishuAdapter(deps)
  if (kind === 'qq') return createQqAdapter(deps)
  if (kind === 'wechat-readonly') return createWechatReadonlyAdapter(deps)
  return createWebhookAdapter(kind, deps)
}

/** 探测项目下全部已配置及默认可用多 IM 通道健康状态。 */
export async function probeAllChannels(options: {
  projectDir: string
  scaleDir?: string
  deps?: ChannelAdapterDeps
}): Promise<ChannelHealthResult[]> {
  const configured = listChannelConfigs({ projectDir: options.projectDir, scaleDir: options.scaleDir })
  const byKind = new Set(configured.map(c => c.kind))
  const entries: ChannelConfigEntry[] = [...configured]
  for (const kind of CHANNEL_KINDS) {
    if (byKind.has(kind)) continue
    const desc = CHANNEL_DESCRIPTORS[kind]
    entries.push({
      id: `${kind}-default`,
      kind,
      name: desc.displayName,
      enabled: kind === 'feishu' || kind === 'wechat-readonly',
      ...(desc.defaultSecretEnv ? { secretRef: desc.defaultSecretEnv } : {}),
      updatedAt: '',
    })
  }
  return Promise.all(entries.map(entry => getChannelAdapter(entry.kind, options.deps).probeHealth(entry)))
}

/** 向指定通道发送测试消息（默认 dryRun=true），并自动记录 Outbox 投递回执。 */
export async function sendChannelTestMessage(options: {
  projectDir: string
  scaleDir?: string
  channelId: string
  text: string
  dryRun?: boolean
  deps?: ChannelAdapterDeps
}): Promise<ChannelDispatchResult> {
  if (!options.text.trim()) throw new Error('测试消息内容不能为空')
  const configured = listChannelConfigs({ projectDir: options.projectDir, scaleDir: options.scaleDir })
  const matched = configured.find(c => c.id === options.channelId || c.kind === options.channelId)
  const fallbackKind = !matched ? CHANNEL_KINDS.find(k => `${k}-default` === options.channelId || k === options.channelId) : undefined
  if (!matched && !fallbackKind) {
    throw new Error(`未找到通道配置: ${options.channelId}`)
  }
  const target: ChannelConfigEntry = matched ?? {
    id: options.channelId,
    kind: fallbackKind!,
    name: CHANNEL_DESCRIPTORS[fallbackKind!].displayName,
    enabled: true,
    updatedAt: '',
  }
  const dispatch = await getChannelAdapter(target.kind, options.deps).dispatchTestMessage(target, {
    text: options.text,
    dryRun: options.dryRun,
  })
  const receipt = appendImOutboxReceipt({ projectDir: options.projectDir, scaleDir: options.scaleDir }, {
    channelId: target.id,
    kind: target.kind,
    targetId: target.targetId,
    text: options.text.trim(),
    status: dispatch.dispatched ? 'sent' : dispatch.dryRun && dispatch.ok ? 'dry-run' : 'failed',
    attempts: 1,
    summary: dispatch.summary,
    ...(dispatch.blockedReason ? { error: dispatch.blockedReason } : {}),
  })
  return { ...dispatch, receipt }
}
