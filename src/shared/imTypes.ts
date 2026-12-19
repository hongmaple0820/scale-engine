// SCALE Engine — Shared Multi-IM Contract Types
// 单一数据源：供后端 ChannelAdapter / ImOnboardingFlows 与前端 MCP App Studio 共用，零 Node 运行时依赖。

/** 支持的多 IM 通道类型（8 大主流平台，含 QQ 官方机器人 API v2）。 */
export type ChannelKind = 'feishu' | 'qq' | 'wecom' | 'dingtalk' | 'telegram' | 'slack' | 'discord' | 'wechat-readonly'

/** QQ 官方机器人事件接入模式（WebSocket 网关免公网 IP / Webhook Ed25519 回调）。 */
export type QqTransportMode = 'websocket' | 'webhook'

/** IM 通道接入鉴权方式。 */
export type ChannelAuthMode = 'qr-oauth' | 'qq-bot-v2' | 'webhook' | 'bot-token' | 'local-readonly'

/** IM 自动化托管模式（渐进托管：关闭 / 仅观察 / 自动执行）。 */
export type ImAcceptMode = 'off' | 'observe' | 'auto'

/** 群聊触发策略。 */
export type ImGroupTriggerMode = 'mention-only' | 'all-messages'

/** IM 一键引导与自动绑定模式。 */
export type ImOnboardingMode =
  | 'feishu-qr'
  | 'qq-bot-v2'
  | 'telegram-deeplink'
  | 'discord-oauth'
  | 'slack-manifest'
  | 'webhook-signed'
  | 'webhook-url'
  | 'local-readonly'

/** 通道能力声明。 */
export interface ChannelCapabilities {
  inbound: boolean
  outbound: boolean
  qrAuth: boolean
  webhook: boolean
  readOnly?: boolean
}

/** 通道元数据描述（统一供后端适配与前端 UI 渲染，不含任何明文密钥）。 */
export interface ChannelDescriptor {
  kind: ChannelKind
  name: string
  displayName: string
  description: string
  authMode: ChannelAuthMode
  setupSteps: string[]
  supportsOutbound: boolean
  supportsInboundCommands: boolean
  defaultSecretEnv?: string
  requiredSecretEnvHint?: string
  consoleUrl?: string
  consoleLabel?: string
  docsUrl?: string
  supportsQrBind?: boolean
  supportsSignSecret?: boolean
  capabilities: ChannelCapabilities
}

/** 持久化在 `.scale/integrations/channels.json` 中的脱敏通道配置。 */
export interface ChannelConfigEntry {
  id: string
  kind: ChannelKind
  name: string
  enabled: boolean
  /** 允许 `$ENV_VAR` 引用或本机加密凭据引用 (`vault:<key>`)，严禁存储明文密钥或完整含 Token URL。 */
  secretRef?: string
  secretHint?: string
  /** 钉钉自定义机器人 HMAC-SHA256 加签密钥引用（仅存 $ENV_VAR 或 vault:<key>）。 */
  signSecretRef?: string
  signSecretHint?: string
  /** Discord Application Client ID 或 QQ 机器人 AppID（非敏感公开 ID）。 */
  appId?: string
  /** QQ 官方机器人接入模式（websocket 免公网 IP / webhook Ed25519 验签回调）。 */
  qqTransportMode?: QqTransportMode
  /** QQ 官方机器人是否启用沙箱环境 (`sandbox.api.sgroup.qq.com`)。 */
  qqSandbox?: boolean
  /** Telegram Bot 用户名（非敏感公开用户名，用于生成扫码绑定深链）。 */
  botUsername?: string
  targetId?: string
  commandPrefix?: string
  updatedAt: string
}

/** 各 IM 平台一键跳转控制台与扫码引导载荷。 */
export interface ImOnboardingKit {
  kind: ChannelKind
  displayName: string
  autoBindMode: ImOnboardingMode
  consoleUrl: string
  consoleLabel: string
  docsUrl?: string
  actionUrl?: string
  qrSvg?: string
  manifestYaml?: string
  guideSteps: string[]
}

/** Telegram 扫码一键绑定发起结果。 */
export interface TelegramQrBindResult {
  ok: boolean
  bindCode?: string
  botUsername?: string
  deepLinkUrl?: string
  qrSvg?: string
  expiresInSeconds?: number
  message: string
}

/** Telegram 扫码绑定状态轮询结果。 */
export interface TelegramQrPollResult {
  ok: boolean
  state: 'pending' | 'bound' | 'expired' | 'error'
  chatId?: string
  chatTitle?: string
  botUsername?: string
  message: string
}

/** 项目级 IM 准入与托管策略（持久化到 `.scale/integrations/im-governance.json`）。 */
export interface ImGovernancePolicy {
  acceptMode: ImAcceptMode
  groupTrigger: ImGroupTriggerMode
  allowedSenders: string[]
  updatedAt: string
}

/** Outbox 投递回执记录（持久化到 `.scale/integrations/im-outbox.json`）。 */
export interface ImOutboxReceipt {
  id: string
  channelId: string
  kind: ChannelKind
  targetId?: string
  text: string
  status: 'sent' | 'dry-run' | 'failed'
  attempts: number
  summary: string
  error?: string
  createdAt: string
  updatedAt: string
}
