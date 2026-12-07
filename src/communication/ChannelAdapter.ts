// SCALE Engine — Unified Multi-IM Channel Adapter & Masked Secret Store
// 提供统一的多 IM 通道适配契约（飞书、企业微信、钉钉、Telegram、Slack、微信只读）与项目级脱敏配置管理。

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { externalCommandExists } from '../core/ExternalCommand.js'
import { buildFeishuSendMessageCommand } from './FeishuChannelProvider.js'

/** 支持的多 IM 通道类型。 */
export type ChannelKind = 'feishu' | 'wecom' | 'dingtalk' | 'telegram' | 'slack' | 'wechat-readonly'

/** 通道能力声明。 */
export interface ChannelCapabilities {
  inbound: boolean
  outbound: boolean
  qrAuth: boolean
  webhook: boolean
  readOnly?: boolean
}

/** 通道元数据描述（不含任何密钥）。 */
export interface ChannelDescriptor {
  kind: ChannelKind
  displayName: string
  defaultSecretEnv?: string
  capabilities: ChannelCapabilities
}

/** 持久化在 `.scale/integrations/channels.json` 中的脱敏通道配置。 */
export interface ChannelConfigEntry {
  id: string
  kind: ChannelKind
  name: string
  enabled: boolean
  /** 仅允许环境变量引用（例如 `$WECOM_WEBHOOK_URL`），严禁存储明文密钥或完整含 Token URL。 */
  secretRef?: string
  targetId?: string
  commandPrefix?: string
  updatedAt: string
}

/** 保存通道配置时的输入结构。 */
export interface SaveChannelInput {
  id?: string
  kind: ChannelKind
  name?: string
  enabled?: boolean
  secretRef?: string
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
}

/** 测试或运行时可注入的外部依赖。 */
export interface ChannelAdapterDeps {
  commandExists?: (cmd: string) => boolean
  env?: Record<string, string | undefined>
  fetchImpl?: typeof fetch
}

/** 多 IM 通道静态注册元数据表。 */
export const CHANNEL_DESCRIPTORS: Record<ChannelKind, ChannelDescriptor> = {
  feishu: {
    kind: 'feishu',
    displayName: '飞书 / Lark',
    capabilities: { inbound: true, outbound: true, qrAuth: true, webhook: false },
  },
  wecom: {
    kind: 'wecom',
    displayName: '企业微信机器人',
    defaultSecretEnv: '$WECOM_WEBHOOK_URL',
    capabilities: { inbound: false, outbound: true, qrAuth: false, webhook: true },
  },
  dingtalk: {
    kind: 'dingtalk',
    displayName: '钉钉机器人',
    defaultSecretEnv: '$DINGTALK_WEBHOOK_URL',
    capabilities: { inbound: false, outbound: true, qrAuth: false, webhook: true },
  },
  telegram: {
    kind: 'telegram',
    displayName: 'Telegram Bot',
    defaultSecretEnv: '$TELEGRAM_BOT_TOKEN',
    capabilities: { inbound: true, outbound: true, qrAuth: false, webhook: true },
  },
  slack: {
    kind: 'slack',
    displayName: 'Slack Webhook / Bot',
    defaultSecretEnv: '$SLACK_WEBHOOK_URL',
    capabilities: { inbound: true, outbound: true, qrAuth: false, webhook: true },
  },
  'wechat-readonly': {
    kind: 'wechat-readonly',
    displayName: '微信本地只读情报',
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

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(resolve(projectDir), scaleDir ?? '.scale')
}

function getChannelsFilePath(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'integrations', 'channels.json')
}

/** 校验并规范化环境变量引用；严禁接受任何明文密钥、Token 或完整 Webhook URL。 */
export function normalizeMaskedSecretRef(raw?: string): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const match = ENV_REF_PATTERN.exec(trimmed)
  if (!match) {
    throw new Error('安全策略要求通道密钥仅保存环境变量引用（如 $WECOM_WEBHOOK_URL），严禁存储明文密钥或完整 URL')
  }
  const envName = match[1] ?? match[2]
  return `$${envName}`
}

function isSecretEnvConfigured(secretRef: string | undefined, env: Record<string, string | undefined>): boolean {
  if (!secretRef) return false
  const envName = secretRef.startsWith('$') ? secretRef.slice(1) : secretRef
  return Boolean(env[envName]?.trim())
}

function readSecretEnvValue(secretRef: string | undefined, env: Record<string, string | undefined>): string | undefined {
  if (!secretRef) return undefined
  const envName = secretRef.startsWith('$') ? secretRef.slice(1) : secretRef
  const val = env[envName]?.trim()
  return val || undefined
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

/** 列出当前项目已配置的全部通道条目（仅含脱敏 env 引用）。 */
export function listChannelConfigs(options: { projectDir: string; scaleDir?: string }): ChannelConfigEntry[] {
  return readChannelsFile(options.projectDir, options.scaleDir).channels
}

/** 保存或更新项目级通道配置到 `.scale/integrations/channels.json`（强制拦截明文密钥）。 */
export function saveChannelConfig(options: {
  projectDir: string
  scaleDir?: string
  channel: SaveChannelInput
}): ChannelConfigEntry {
  const { kind } = options.channel
  if (!(kind in CHANNEL_DESCRIPTORS)) throw new Error(`不支持的通道类型: ${String(kind)}`)
  const descriptor = CHANNEL_DESCRIPTORS[kind]
  const id = options.channel.id?.trim() || `${kind}-default`
  const maskedRef = normalizeMaskedSecretRef(options.channel.secretRef) ?? descriptor.defaultSecretEnv
  const current = readChannelsFile(options.projectDir, options.scaleDir).channels
  const entry: ChannelConfigEntry = {
    id,
    kind,
    name: options.channel.name?.trim() || descriptor.displayName,
    enabled: options.channel.enabled !== false,
    ...(maskedRef ? { secretRef: maskedRef } : {}),
    ...(options.channel.targetId?.trim() ? { targetId: options.channel.targetId.trim() } : {}),
    ...(options.channel.commandPrefix?.trim() ? { commandPrefix: options.channel.commandPrefix.trim() } : {}),
    updatedAt: new Date().toISOString(),
  }
  const idx = current.findIndex(c => c.id === id)
  const next = idx >= 0 ? current.map((c, i) => (i === idx ? entry : c)) : [...current, entry]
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

/** 返回微信本地只读情报通道描述符（禁止自动外发）。 */
export function describeWechatReadonlyChannel(deps: ChannelAdapterDeps = {}): ChannelHealthResult {
  const commandExists = deps.commandExists ?? externalCommandExists
  const cliReady = commandExists('rion-wechat-cli')
  const desc = CHANNEL_DESCRIPTORS['wechat-readonly']
  return {
    channelId: 'wechat-readonly-default',
    kind: 'wechat-readonly',
    name: desc.displayName,
    enabled: true,
    healthy: cliReady,
    status: 'readonly',
    secretConfigured: false,
    capabilities: desc.capabilities,
    summary: cliReady
      ? '微信本地只读通道已就绪（仅支持本地检索与草稿生成，禁止自动外发）'
      : '微信本地只读通道未检测到 rion-wechat-cli（外发默认禁用）',
  }
}

function buildWebhookTestPayload(kind: ChannelKind, text: string, targetId?: string): Record<string, unknown> {
  if (kind === 'wecom') return { msgtype: 'markdown', markdown: { content: text } }
  if (kind === 'dingtalk') return { msgtype: 'markdown', markdown: { title: 'SCALE Studio', text } }
  if (kind === 'telegram') return { chat_id: targetId ?? '', text, parse_mode: 'Markdown' }
  return { text, ...(targetId ? { channel: targetId } : {}) }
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

function createWebhookAdapter(kind: Exclude<ChannelKind, 'feishu' | 'wechat-readonly'>, deps: ChannelAdapterDeps): IChannelAdapter {
  const env = deps.env ?? process.env
  const fetchImpl = deps.fetchImpl ?? fetch
  const desc = CHANNEL_DESCRIPTORS[kind]
  return {
    kind,
    displayName: desc.displayName,
    capabilities: desc.capabilities,
    async probeHealth(config): Promise<ChannelHealthResult> {
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const configured = isSecretEnvConfigured(secretRef, env)
      const needsTarget = kind === 'telegram' && !config.targetId?.trim()
      const healthy = config.enabled && configured && !needsTarget
      const status = !config.enabled ? 'disabled' : healthy ? 'ready' : 'needs-config'
      const summary = !config.enabled
        ? `${desc.displayName} 已停用`
        : !configured
          ? `请在运行环境中设置 ${secretRef ?? '密钥环境变量'}`
          : needsTarget
            ? '需配置 Telegram chat_id'
            : `${desc.displayName} 凭据引用 ${secretRef} 已就绪`
      return { channelId: config.id, kind, name: config.name, enabled: config.enabled, healthy, status, secretRef, secretConfigured: configured, capabilities: desc.capabilities, summary }
    },
    async dispatchTestMessage(config, input): Promise<ChannelDispatchResult> {
      const dryRun = input.dryRun !== false
      const secretRef = config.secretRef ?? desc.defaultSecretEnv
      const payload = buildWebhookTestPayload(kind, input.text, input.targetId ?? config.targetId)
      if (dryRun) {
        return { ok: true, channelId: config.id, kind, dryRun: true, dispatched: false, previewPayload: payload, summary: `${desc.displayName} 测试消息预演完成（未发送外部请求）` }
      }
      const secretVal = readSecretEnvValue(secretRef, env)
      if (!secretVal || !/^https?:\/\//i.test(secretVal)) {
        return { ok: false, channelId: config.id, kind, dryRun: false, dispatched: false, blockedReason: `环境变量 ${secretRef ?? ''} 未配置有效 Webhook URL`, summary: '实发中止：缺少有效环境变量地址' }
      }
      const res = await fetchImpl(secretVal, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000) })
      return { ok: res.ok, channelId: config.id, kind, dryRun: false, dispatched: res.ok, summary: res.ok ? `${desc.displayName} 测试消息已送达` : `Webhook 返回 HTTP ${res.status}` }
    },
  }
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

/** 向指定通道发送测试消息（默认 dryRun=true，严格隔离明文密钥）。 */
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
  if (!matched) {
    const fallbackKind = CHANNEL_KINDS.find(k => `${k}-default` === options.channelId || k === options.channelId)
    if (!fallbackKind) throw new Error(`未找到通道配置: ${options.channelId}`)
    const desc = CHANNEL_DESCRIPTORS[fallbackKind]
    return getChannelAdapter(fallbackKind, options.deps).dispatchTestMessage(
      { id: options.channelId, kind: fallbackKind, name: desc.displayName, enabled: true, updatedAt: '' },
      { text: options.text, dryRun: options.dryRun },
    )
  }
  return getChannelAdapter(matched.kind, options.deps).dispatchTestMessage(matched, {
    text: options.text,
    dryRun: options.dryRun,
  })
}
