// SCALE Engine — Content Studio Persistent Configuration & Vault Credential Resolver
// 持久化非敏供应商/预算/公众号设置至 `~/.scale/content-studio.json`，敏感凭据统一加密存入本机 CredentialVault。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  isVaultRef,
  maskSecret,
  resolveMaskedOrVaultSecret,
  setVaultSecret,
} from '../../security/CredentialVault.js'
import type {
  ChannelProtocolPreference,
  ContentModelChannelView,
  ContentProviderTestResult,
  ContentStudioSettingsSnapshot,
  DiscoverModelsResult,
  ModelMapping,
  ModelModality,
  SaveContentModelChannelInput,
  SaveContentStudioSettingsInput,
  WechatThemeId,
} from '../../shared/contentStudioTypes.js'

const VALID_WECHAT_THEMES: readonly WechatThemeId[] = [
  'magpie-editorial',
  'professional-clean',
  'gallery-weekly',
  'warm-magazine',
  'ink-solemn',
  'tech-mono',
  'soft-cotton',
  'maple-accent',
  'amber-latte',
  'matcha-green',
  'sakura-pink',
  'midnight-dark',
  'newsprint',
  'notebook-paper',
  'editorial',
  'tech-minimal',
  'dark-accent',
  'minimal-ink',
  'card-note',
]

const VAULT_SLOTS = {
  image: 'content.openai_api',
  speech: 'content.speech_api',
  wechat: 'content.wechat_mp_cred',
} as const

interface RawContentModelChannel {
  id: string
  name: string
  presetId?: string
  protocol?: ChannelProtocolPreference
  modalities?: ModelModality[]
  baseUrl: string
  llmModel?: string
  model: string
  videoModel?: string
  audioModel?: string
  embeddingModel?: string
  llmModels?: ModelMapping[]
  models?: ModelMapping[]
  videoModels?: ModelMapping[]
  audioModels?: ModelMapping[]
  embeddingModels?: ModelMapping[]
  allowLocal?: boolean
  enabled?: boolean
  discoveredModels?: string[]
  secretRef?: string
  secretHint?: string
}

interface RawContentStudioConfigFile {
  schemaVersion: 1
  updatedAt?: string
  activeLlmChannelId?: string
  activeImageChannelId?: string
  activeVideoChannelId?: string
  activeAudioChannelId?: string
  activeEmbeddingChannelId?: string
  channels?: RawContentModelChannel[]
  image?: {
    baseUrl?: string
    model?: string
    allowLocal?: boolean
    secretRef?: string
    secretHint?: string
  }
  speech?: {
    mode?: 'off' | 'mock' | 'live'
    baseUrl?: string
    model?: string
    voice?: string
    secretRef?: string
    secretHint?: string
  }
  video?: {
    mode?: 'off' | 'mock' | 'live'
  }
  comfyui?: {
    baseUrl?: string
    allowLocal?: boolean
    defaultCheckpoint?: string
  }
  music?: {
    experimentalEnabled?: boolean
    sunoBaseUrl?: string
  }
  budget?: {
    dailyBudgetCny?: number
    approvalMode?: 'off' | 'threshold' | 'always'
    approvalThresholdCny?: number
  }
  wechat?: {
    appId?: string
    defaultAuthor?: string
    defaultTheme?: WechatThemeId
    secretRef?: string
    secretHint?: string
  }
}

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

/** 返回内容工坊全局配置文件路径（`~/.scale/content-studio.json`）。 */
export function contentStudioConfigPath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'content-studio.json')
}

function validateHttpEndpoint(rawUrl: string, allowLocal = false): void {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`无效的服务地址 URL: ${rawUrl}`)
  }
  const host = parsed.hostname.toLowerCase()
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
  if (parsed.protocol === 'http:' && !(allowLocal && isLoopback)) {
    throw new Error('非本地地址必须使用 HTTPS；本机 HTTP 需开启允许本地服务开关')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议: ${parsed.protocol}`)
  }
  if (host === '169.254.169.254' || host.endsWith('.internal') || host === 'metadata.google.internal') {
    throw new Error(`禁止访问受限内网元数据主机: ${host}`)
  }
}

/** 读取本地非敏内容创作配置文件（文件不存在时返回默认骨架）。 */
export function loadRawContentStudioConfig(homeDir?: string): RawContentStudioConfigFile {
  const filePath = contentStudioConfigPath(homeDir)
  if (!existsSync(filePath)) return { schemaVersion: 1 }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<RawContentStudioConfigFile>
    return { schemaVersion: 1, ...parsed }
  } catch {
    return { schemaVersion: 1 }
  }
}

function writeRawConfig(filePath: string, data: RawContentStudioConfigFile): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

function normalizeCredentialRef(
  refInput: string | undefined,
  plaintextInput: string | undefined,
  vaultKey: string,
  prevRef: string | undefined,
  prevHint: string | undefined,
  homeDir?: string,
): { secretRef?: string; secretHint?: string } {
  const plain = plaintextInput?.trim()
  if (plain) {
    setVaultSecret(vaultKey, plain, { homeDir })
    return { secretRef: `vault:${vaultKey}`, secretHint: maskSecret(plain) }
  }
  if (refInput === undefined) {
    return { ...(prevRef ? { secretRef: prevRef } : {}), ...(prevHint ? { secretHint: prevHint } : {}) }
  }
  const trimmed = refInput.trim()
  if (!trimmed) return {}
  if (trimmed.startsWith('$') && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(trimmed)) {
    return { secretRef: trimmed, secretHint: trimmed }
  }
  if (isVaultRef(trimmed)) {
    return { secretRef: trimmed, secretHint: prevHint ?? trimmed }
  }
  throw new Error('凭据引用必须为 $ENV_VAR 格式或 vault:<key>，明文凭据请通过输入框加密写入本机 Vault')
}

function mergeImageSection(
  prev: RawContentStudioConfigFile['image'],
  next: SaveContentStudioSettingsInput['image'],
  homeDir?: string,
): RawContentStudioConfigFile['image'] {
  if (!next) return prev
  const allowLocal = next.allowLocal ?? prev?.allowLocal ?? false
  const baseUrl = next.baseUrl !== undefined ? next.baseUrl.trim().replace(/\/+$/, '') : prev?.baseUrl
  if (baseUrl) validateHttpEndpoint(baseUrl, allowLocal)
  const model = next.model !== undefined ? next.model.trim() : prev?.model
  const cred = normalizeCredentialRef(
    next.secretRef,
    next.secretPlaintext,
    VAULT_SLOTS.image,
    prev?.secretRef,
    prev?.secretHint,
    homeDir,
  )
  return {
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    allowLocal,
    ...cred,
  }
}

function mergeSpeechSection(
  prev: RawContentStudioConfigFile['speech'],
  next: SaveContentStudioSettingsInput['speech'],
  allowLocalImage: boolean,
  homeDir?: string,
): RawContentStudioConfigFile['speech'] {
  if (!next) return prev
  const mode = next.mode === 'mock' || next.mode === 'live' || next.mode === 'off' ? next.mode : (prev?.mode ?? 'off')
  const baseUrl = next.baseUrl !== undefined ? next.baseUrl.trim().replace(/\/+$/, '') : prev?.baseUrl
  if (baseUrl) validateHttpEndpoint(baseUrl, allowLocalImage)
  const model = next.model !== undefined ? next.model.trim() : prev?.model
  const voice = next.voice !== undefined ? next.voice.trim() : prev?.voice
  const cred = normalizeCredentialRef(
    next.secretRef,
    next.secretPlaintext,
    VAULT_SLOTS.speech,
    prev?.secretRef,
    prev?.secretHint,
    homeDir,
  )
  return {
    mode,
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(voice ? { voice } : {}),
    ...cred,
  }
}

function mergeWechatSection(
  prev: RawContentStudioConfigFile['wechat'],
  next: SaveContentStudioSettingsInput['wechat'],
  homeDir?: string,
): RawContentStudioConfigFile['wechat'] {
  if (!next) return prev
  const appId = next.appId !== undefined ? next.appId.trim() : prev?.appId
  const defaultAuthor = next.defaultAuthor !== undefined ? next.defaultAuthor.trim() : prev?.defaultAuthor
  const defaultTheme = next.defaultTheme && VALID_WECHAT_THEMES.includes(next.defaultTheme)
    ? next.defaultTheme
    : (prev?.defaultTheme ?? 'editorial')
  const cred = normalizeCredentialRef(
    next.secretRef,
    next.secretPlaintext,
    VAULT_SLOTS.wechat,
    prev?.secretRef,
    prev?.secretHint,
    homeDir,
  )
  return {
    ...(appId ? { appId } : {}),
    ...(defaultAuthor ? { defaultAuthor } : {}),
    defaultTheme,
    ...cred,
  }
}

/**
 * 保存内容创作配置并生成脱敏快照；敏感凭据通过 CredentialVault AES-256-GCM 加密持久化。
 */
export function saveContentStudioSettings(
  input: SaveContentStudioSettingsInput,
  options: { homeDir?: string; env?: NodeJS.ProcessEnv } = {},
): ContentStudioSettingsSnapshot {
  if (input.channel) {
    saveContentModelChannel(input.channel, options)
  }
  const prev = loadRawContentStudioConfig(options.homeDir)
  const nextImage = mergeImageSection(prev.image, input.image, options.homeDir)
  const nextSpeech = mergeSpeechSection(prev.speech, input.speech, nextImage?.allowLocal ?? false, options.homeDir)
  const nextVideoMode = input.video?.mode && ['off', 'mock', 'live'].includes(input.video.mode)
    ? input.video.mode
    : (prev.video?.mode ?? 'off')
  const sunoBaseUrl = input.music?.sunoBaseUrl !== undefined
    ? input.music.sunoBaseUrl.trim().replace(/\/+$/, '')
    : prev.music?.sunoBaseUrl
  if (sunoBaseUrl) validateHttpEndpoint(sunoBaseUrl, true)

  const dailyBudgetCny = typeof input.budget?.dailyBudgetCny === 'number' && Number.isFinite(input.budget.dailyBudgetCny)
    ? Math.max(0, input.budget.dailyBudgetCny)
    : prev.budget?.dailyBudgetCny
  const approvalThresholdCny = typeof input.budget?.approvalThresholdCny === 'number' && Number.isFinite(input.budget.approvalThresholdCny)
    ? Math.max(0, input.budget.approvalThresholdCny)
    : prev.budget?.approvalThresholdCny
  const approvalMode = input.budget?.approvalMode && ['off', 'threshold', 'always'].includes(input.budget.approvalMode)
    ? input.budget.approvalMode
    : prev.budget?.approvalMode

  const nextComfyBase = input.comfyui?.baseUrl !== undefined
    ? input.comfyui.baseUrl.trim().replace(/\/+$/, '')
    : prev.comfyui?.baseUrl
  if (nextComfyBase) validateHttpEndpoint(nextComfyBase, input.comfyui?.allowLocal ?? prev.comfyui?.allowLocal ?? true)

  const next: RawContentStudioConfigFile = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    ...(input.activeImageChannelId ?? prev.activeImageChannelId
      ? { activeImageChannelId: input.activeImageChannelId ?? prev.activeImageChannelId }
      : {}),
    ...(input.activeVideoChannelId ?? prev.activeVideoChannelId
      ? { activeVideoChannelId: input.activeVideoChannelId ?? prev.activeVideoChannelId }
      : {}),
    ...(prev.channels ? { channels: prev.channels } : {}),
    image: nextImage,
    speech: nextSpeech,
    video: { mode: nextVideoMode },
    comfyui: {
      ...(nextComfyBase ? { baseUrl: nextComfyBase } : {}),
      allowLocal: input.comfyui?.allowLocal ?? prev.comfyui?.allowLocal ?? true,
      ...(input.comfyui?.defaultCheckpoint ?? prev.comfyui?.defaultCheckpoint
        ? { defaultCheckpoint: (input.comfyui?.defaultCheckpoint ?? prev.comfyui?.defaultCheckpoint)?.trim() }
        : {}),
    },
    music: {
      experimentalEnabled: input.music?.experimentalEnabled ?? prev.music?.experimentalEnabled ?? false,
      ...(sunoBaseUrl ? { sunoBaseUrl } : {}),
    },
    budget: {
      ...(dailyBudgetCny !== undefined ? { dailyBudgetCny } : {}),
      ...(approvalMode ? { approvalMode } : {}),
      ...(approvalThresholdCny !== undefined ? { approvalThresholdCny } : {}),
    },
    wechat: mergeWechatSection(prev.wechat, input.wechat, options.homeDir),
  }

  writeRawConfig(contentStudioConfigPath(options.homeDir), next)
  return getContentStudioSettingsSnapshot(options.homeDir, options.env)
}

function isCredentialConfigured(
  ref: string | undefined,
  envFallback: string | undefined,
  homeDir?: string,
  env?: NodeJS.ProcessEnv,
): boolean {
  if (envFallback?.trim()) return true
  if (!ref) return false
  return Boolean(resolveMaskedOrVaultSecret(ref, { homeDir, env }))
}

function inferChannelModalities(ch: RawContentModelChannel): ModelModality[] {
  if (Array.isArray(ch.modalities) && ch.modalities.length > 0) return ch.modalities
  const out: ModelModality[] = []
  if (ch.llmModel || ch.llmModels?.length) out.push('llm')
  if (ch.model || ch.models?.length) out.push('image')
  if (ch.videoModel || ch.videoModels?.length) out.push('video')
  if (ch.audioModel || ch.audioModels?.length) out.push('audio')
  if (ch.embeddingModel || ch.embeddingModels?.length) out.push('embedding')
  return out.length > 0 ? out : ['image']
}

function toChannelView(
  ch: RawContentModelChannel,
  homeDir: string | undefined,
  env: NodeJS.ProcessEnv,
): ContentModelChannelView {
  return {
    id: ch.id,
    name: ch.name,
    ...(ch.presetId ? { presetId: ch.presetId } : {}),
    ...(ch.protocol ? { protocol: ch.protocol } : {}),
    modalities: inferChannelModalities(ch),
    baseUrl: ch.baseUrl,
    ...(ch.llmModel ? { llmModel: ch.llmModel } : {}),
    model: ch.model,
    ...(ch.videoModel ? { videoModel: ch.videoModel } : {}),
    ...(ch.audioModel ? { audioModel: ch.audioModel } : {}),
    ...(ch.embeddingModel ? { embeddingModel: ch.embeddingModel } : {}),
    ...(ch.llmModels?.length ? { llmModels: ch.llmModels } : {}),
    ...(ch.models?.length ? { models: ch.models } : {}),
    ...(ch.videoModels?.length ? { videoModels: ch.videoModels } : {}),
    ...(ch.audioModels?.length ? { audioModels: ch.audioModels } : {}),
    ...(ch.embeddingModels?.length ? { embeddingModels: ch.embeddingModels } : {}),
    allowLocal: Boolean(ch.allowLocal),
    enabled: ch.enabled !== false,
    ...(ch.discoveredModels?.length ? { discoveredModels: ch.discoveredModels } : {}),
    ...(ch.secretRef ? { secretRef: ch.secretRef } : {}),
    ...(ch.secretHint ? { secretHint: ch.secretHint } : {}),
    secretConfigured: isCredentialConfigured(ch.secretRef, undefined, homeDir, env),
  }
}

/**
 * 读取脱敏后的内容创作设置快照（永不返回明文凭据）。
 */
export function getContentStudioSettingsSnapshot(
  homeDir?: string,
  env: NodeJS.ProcessEnv = process.env,
): ContentStudioSettingsSnapshot {
  const raw = loadRawContentStudioConfig(homeDir)
  const imageEnvKey = env.MEDIA_OPENAI_API_KEY?.trim()
  const speechEnvKey = env.MEDIA_SPEECH_API_KEY?.trim() || imageEnvKey
  const imageRef = raw.image?.secretRef ?? (imageEnvKey ? '$MEDIA_OPENAI_API_KEY' : undefined)
  const speechRef = raw.speech?.secretRef ?? (env.MEDIA_SPEECH_API_KEY?.trim() ? '$MEDIA_SPEECH_API_KEY' : undefined)
  const wxRef = raw.wechat?.secretRef ?? (env.WECHAT_APP_SECRET?.trim() ? '$WECHAT_APP_SECRET' : undefined)

  const envVideoMode = env.MEDIA_FEATURE_VIDEO?.trim().toLowerCase()
  const videoMode = (envVideoMode === 'mock' || envVideoMode === 'live' || envVideoMode === 'off')
    ? envVideoMode
    : (raw.video?.mode ?? 'off')

  const envSpeechMode = env.MEDIA_FEATURE_SPEECH?.trim().toLowerCase()
  const speechMode = (envSpeechMode === 'mock' || envSpeechMode === 'live' || envSpeechMode === 'off')
    ? envSpeechMode
    : (raw.speech?.mode ?? 'off')

  const envBudget = env.MEDIA_DAILY_BUDGET_CNY?.trim()
  const envApprovalMode = env.MEDIA_APPROVAL_MODE?.trim().toLowerCase()
  const envThreshold = env.MEDIA_APPROVAL_THRESHOLD_CNY?.trim()

  const imageBaseUrl = env.MEDIA_OPENAI_BASE_URL?.trim() || raw.image?.baseUrl || 'https://api.openai.com/v1'
  const imageModel = env.MEDIA_OPENAI_IMAGE_MODEL?.trim() || raw.image?.model || 'gpt-image-1'
  const imageAllowLocal = env.MEDIA_PROVIDER_ALLOW_LOCAL === '1' || raw.image?.allowLocal === true
  const imageConfigured = isCredentialConfigured(imageRef, imageEnvKey, homeDir, env)

  const storedChannels = buildChannelsSnapshot(
    raw,
    { baseUrl: imageBaseUrl, model: imageModel, allowLocal: imageAllowLocal, ref: imageRef, configured: imageConfigured },
    homeDir,
    env,
  )

  return {
    configPath: contentStudioConfigPath(homeDir),
    channels: storedChannels,
    activeLlmChannelId: raw.activeLlmChannelId ?? storedChannels.find(c => c.modalities?.includes('llm'))?.id,
    activeImageChannelId: raw.activeImageChannelId ?? storedChannels[0]?.id,
    activeVideoChannelId: raw.activeVideoChannelId ?? storedChannels[0]?.id,
    activeAudioChannelId: raw.activeAudioChannelId ?? storedChannels.find(c => c.modalities?.includes('audio'))?.id,
    activeEmbeddingChannelId: raw.activeEmbeddingChannelId ?? storedChannels.find(c => c.modalities?.includes('embedding'))?.id,
    image: {
      baseUrl: imageBaseUrl,
      model: imageModel,
      allowLocal: imageAllowLocal,
      ...(imageRef ? { secretRef: imageRef } : {}),
      ...(raw.image?.secretHint ? { secretHint: raw.image.secretHint } : {}),
      secretConfigured: imageConfigured,
      envOverridden: Boolean(imageEnvKey || env.MEDIA_OPENAI_BASE_URL?.trim() || env.MEDIA_OPENAI_IMAGE_MODEL?.trim()),
    },
    speech: {
      mode: speechMode,
      baseUrl: env.MEDIA_SPEECH_BASE_URL?.trim() || raw.speech?.baseUrl || raw.image?.baseUrl || 'https://api.openai.com/v1',
      model: env.MEDIA_SPEECH_MODEL?.trim() || raw.speech?.model || 'gpt-4o-mini-tts',
      voice: env.MEDIA_SPEECH_VOICE?.trim() || raw.speech?.voice || 'alloy',
      ...(speechRef ? { secretRef: speechRef } : {}),
      ...(raw.speech?.secretHint ? { secretHint: raw.speech.secretHint } : {}),
      secretConfigured: isCredentialConfigured(speechRef, speechEnvKey, homeDir, env),
      envOverridden: Boolean(env.MEDIA_FEATURE_SPEECH?.trim() || env.MEDIA_SPEECH_API_KEY?.trim()),
    },
    video: {
      mode: videoMode,
      envOverridden: Boolean(env.MEDIA_FEATURE_VIDEO?.trim()),
    },
    comfyui: {
      baseUrl: env.COMFYUI_BASE_URL?.trim() || raw.comfyui?.baseUrl || 'http://127.0.0.1:8188',
      allowLocal: raw.comfyui?.allowLocal ?? true,
      ...(raw.comfyui?.defaultCheckpoint ? { defaultCheckpoint: raw.comfyui.defaultCheckpoint } : {}),
    },
    music: {
      experimentalEnabled: (env.MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS ?? '').split(',').map(s => s.trim()).includes('suno-api') || raw.music?.experimentalEnabled === true,
      sunoBaseUrl: env.MEDIA_SUNO_BASE_URL?.trim() || raw.music?.sunoBaseUrl || '',
      envOverridden: Boolean(env.MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS?.trim() || env.MEDIA_SUNO_BASE_URL?.trim()),
    },
    budget: {
      dailyBudgetCny: envBudget && Number.isFinite(Number(envBudget)) ? Number(envBudget) : (raw.budget?.dailyBudgetCny ?? 50),
      approvalMode: (envApprovalMode === 'off' || envApprovalMode === 'always' || envApprovalMode === 'threshold')
        ? envApprovalMode
        : (raw.budget?.approvalMode ?? 'threshold'),
      approvalThresholdCny: envThreshold && Number.isFinite(Number(envThreshold)) ? Number(envThreshold) : (raw.budget?.approvalThresholdCny ?? 5),
      envOverridden: Boolean(envBudget || envApprovalMode || envThreshold),
    },
    wechat: {
      appId: env.WECHAT_APP_ID?.trim() || raw.wechat?.appId || '',
      defaultAuthor: raw.wechat?.defaultAuthor || '',
      defaultTheme: raw.wechat?.defaultTheme ?? 'editorial',
      ...(wxRef ? { secretRef: wxRef } : {}),
      ...(raw.wechat?.secretHint ? { secretHint: raw.wechat.secretHint } : {}),
      secretConfigured: isCredentialConfigured(wxRef, env.WECHAT_APP_SECRET, homeDir, env),
    },
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  }
}

/** 运行时解析生图配置（环境变量优先，其次当前激活通道与兼容 `image` 段）。 */
export function resolveEffectiveImageConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  baseUrl: string
  model: string
  apiKey?: string
  allowLocal: boolean
  protocol?: ChannelProtocolPreference
  modelMappings?: ModelMapping[]
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const activeCh = (raw.channels ?? []).find(c => c.id === raw.activeImageChannelId) ?? (raw.channels ?? [])[0]
  const baseUrl = (env.MEDIA_OPENAI_BASE_URL?.trim() || activeCh?.baseUrl || raw.image?.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = env.MEDIA_OPENAI_IMAGE_MODEL?.trim() || activeCh?.model || raw.image?.model || 'gpt-image-1'
  const apiKey = env.MEDIA_OPENAI_API_KEY?.trim()
    || resolveMaskedOrVaultSecret(activeCh?.secretRef ?? raw.image?.secretRef, { homeDir, env })
    || resolveMaskedOrVaultSecret(raw.image?.secretRef, { homeDir, env })
  const allowLocal = env.MEDIA_PROVIDER_ALLOW_LOCAL === '1' || activeCh?.allowLocal === true || raw.image?.allowLocal === true
  return {
    baseUrl,
    model,
    ...(apiKey ? { apiKey } : {}),
    allowLocal,
    ...(activeCh?.protocol ? { protocol: activeCh.protocol } : {}),
    ...(activeCh?.models?.length ? { modelMappings: activeCh.models } : {}),
  }
}

/** 运行时解析已配置的在线视频通道（仅当视频模型与密钥均就绪时 `configured=true`）。 */
export function resolveEffectiveVideoConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  configured: boolean
  baseUrl?: string
  model?: string
  apiKey?: string
  allowLocal: boolean
  videoMappings?: ModelMapping[]
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const activeCh = (raw.channels ?? []).find(c => c.id === raw.activeVideoChannelId)
    ?? (raw.channels ?? []).find(c => Boolean(c.videoModel || c.videoModels?.length))
  const model = activeCh?.videoModel?.trim() || activeCh?.videoModels?.[0]?.upstream?.trim()
  const baseUrl = activeCh?.baseUrl?.trim().replace(/\/+$/, '')
  const apiKey = resolveMaskedOrVaultSecret(activeCh?.secretRef, { homeDir, env }) || env.MEDIA_OPENAI_API_KEY?.trim()
  const allowLocal = Boolean(activeCh?.allowLocal)
  const configured = Boolean(baseUrl && model && apiKey)
  return {
    configured,
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(apiKey ? { apiKey } : {}),
    allowLocal,
    ...(activeCh?.videoModels?.length ? { videoMappings: activeCh.videoModels } : {}),
  }
}

/** 运行时解析 ComfyUI 本地/远端引擎配置。 */
export function resolveEffectiveComfyUiConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  baseUrl: string
  allowLocal: boolean
  defaultCheckpoint?: string
} {
  const raw = loadRawContentStudioConfig(homeDir)
  return {
    baseUrl: (env.COMFYUI_BASE_URL?.trim() || raw.comfyui?.baseUrl || 'http://127.0.0.1:8188').replace(/\/+$/, ''),
    allowLocal: raw.comfyui?.allowLocal ?? true,
    ...(raw.comfyui?.defaultCheckpoint ? { defaultCheckpoint: raw.comfyui.defaultCheckpoint } : {}),
  }
}

/** 运行时解析语音配置（环境变量优先于持久化配置）。 */
export function resolveEffectiveSpeechConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  mode: 'off' | 'mock' | 'live'
  baseUrl: string
  model: string
  voice: string
  apiKey?: string
  allowLocal: boolean
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const rawMode = env.MEDIA_FEATURE_SPEECH?.trim().toLowerCase()
  const mode = (rawMode === 'mock' || rawMode === 'live' || rawMode === 'off') ? rawMode : (raw.speech?.mode ?? 'off')
  const img = resolveEffectiveImageConfig(homeDir, env)
  const baseUrl = (env.MEDIA_SPEECH_BASE_URL?.trim() || raw.speech?.baseUrl || img.baseUrl).replace(/\/+$/, '')
  const model = env.MEDIA_SPEECH_MODEL?.trim() || raw.speech?.model || 'gpt-4o-mini-tts'
  const voice = env.MEDIA_SPEECH_VOICE?.trim() || raw.speech?.voice || 'alloy'
  const apiKey = env.MEDIA_SPEECH_API_KEY?.trim()
    || resolveMaskedOrVaultSecret(raw.speech?.secretRef, { homeDir, env })
    || img.apiKey
  return { mode, baseUrl, model, voice, ...(apiKey ? { apiKey } : {}), allowLocal: img.allowLocal }
}

/** 运行时解析视频功能模式（环境变量优先于持久化配置）。 */
export function resolveEffectiveVideoMode(homeDir?: string, env: NodeJS.ProcessEnv = process.env): 'off' | 'mock' | 'live' {
  const rawMode = env.MEDIA_FEATURE_VIDEO?.trim().toLowerCase()
  if (rawMode === 'mock' || rawMode === 'live' || rawMode === 'off') return rawMode
  return loadRawContentStudioConfig(homeDir).video?.mode ?? 'off'
}

/** 运行时解析实验性 Suno 音乐配置（环境变量优先于持久化配置）。 */
export function resolveEffectiveMusicConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  experimentalEnabled: boolean
  sunoBaseUrl?: string
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const envEnabled = (env.MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS ?? '').split(',').map(s => s.trim()).includes('suno-api')
  const experimentalEnabled = envEnabled || raw.music?.experimentalEnabled === true
  const sunoBaseUrl = (env.MEDIA_SUNO_BASE_URL?.trim() || raw.music?.sunoBaseUrl || '').replace(/\/+$/, '') || undefined
  return { experimentalEnabled, ...(sunoBaseUrl ? { sunoBaseUrl } : {}) }
}

/** 运行时解析预算与审批门禁配置（持久化层回落值）。 */
export function resolveEffectiveBudgetPolicy(homeDir?: string): {
  dailyBudgetCny?: number
  approvalMode?: 'off' | 'threshold' | 'always'
  approvalThresholdCny?: number
} {
  const raw = loadRawContentStudioConfig(homeDir)
  return {
    dailyBudgetCny: raw.budget?.dailyBudgetCny,
    approvalMode: raw.budget?.approvalMode,
    approvalThresholdCny: raw.budget?.approvalThresholdCny,
  }
}

/** 运行时解析微信公众号 AppID 与 AppSecret（加密库或环境变量）。 */
export function resolveEffectiveWechatConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  appId?: string
  appSecret?: string
  defaultAuthor: string
  defaultTheme: WechatThemeId
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const appId = env.WECHAT_APP_ID?.trim() || raw.wechat?.appId?.trim() || undefined
  const appSecret = env.WECHAT_APP_SECRET?.trim() || resolveMaskedOrVaultSecret(raw.wechat?.secretRef, { homeDir, env })
  return {
    ...(appId ? { appId } : {}),
    ...(appSecret ? { appSecret } : {}),
    defaultAuthor: raw.wechat?.defaultAuthor || '',
    defaultTheme: raw.wechat?.defaultTheme ?? 'editorial',
  }
}

/** 运行时解析已配置的大语言/多模态对话通道。 */
export function resolveEffectiveLlmConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  configured: boolean
  baseUrl?: string
  model?: string
  apiKey?: string
  protocol?: ChannelProtocolPreference
  allowLocal: boolean
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const activeCh = (raw.channels ?? []).find(c => c.id === raw.activeLlmChannelId)
    ?? (raw.channels ?? []).find(c => Boolean(c.llmModel || c.llmModels?.length || c.modalities?.includes('llm')))
  const model = activeCh?.llmModel?.trim() || activeCh?.llmModels?.[0]?.upstream?.trim()
  const baseUrl = activeCh?.baseUrl?.trim().replace(/\/+$/, '')
  const apiKey = resolveMaskedOrVaultSecret(activeCh?.secretRef, { homeDir, env }) || env.OPENAI_API_KEY?.trim()
  const allowLocal = Boolean(activeCh?.allowLocal)
  return {
    configured: Boolean(baseUrl && model && (apiKey || allowLocal)),
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(apiKey ? { apiKey } : {}),
    ...(activeCh?.protocol ? { protocol: activeCh.protocol } : {}),
    allowLocal,
  }
}

/** 运行时解析已配置的向量 / Embedding 通道。 */
export function resolveEffectiveEmbeddingConfig(homeDir?: string, env: NodeJS.ProcessEnv = process.env): {
  configured: boolean
  baseUrl?: string
  model?: string
  apiKey?: string
  allowLocal: boolean
} {
  const raw = loadRawContentStudioConfig(homeDir)
  const activeCh = (raw.channels ?? []).find(c => c.id === raw.activeEmbeddingChannelId)
    ?? (raw.channels ?? []).find(c => Boolean(c.embeddingModel || c.embeddingModels?.length || c.modalities?.includes('embedding')))
  const model = activeCh?.embeddingModel?.trim() || activeCh?.embeddingModels?.[0]?.upstream?.trim()
  const baseUrl = activeCh?.baseUrl?.trim().replace(/\/+$/, '')
  const apiKey = resolveMaskedOrVaultSecret(activeCh?.secretRef, { homeDir, env }) || env.OPENAI_API_KEY?.trim()
  const allowLocal = Boolean(activeCh?.allowLocal)
  return {
    configured: Boolean(baseUrl && model && (apiKey || allowLocal)),
    ...(baseUrl ? { baseUrl } : {}),
    ...(model ? { model } : {}),
    ...(apiKey ? { apiKey } : {}),
    allowLocal,
  }
}

/**
 * 主动探测外部供应商连通性（支持全模态通道、Anthropic Messages、OpenAI 兼容接口、Suno 与微信公众平台）。
 */
export async function testContentProviderConnection(options: {
  target: 'llm' | 'image' | 'video' | 'audio' | 'embedding' | 'speech' | 'music' | 'wechat'
  channelId?: string
  homeDir?: string
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<ContentProviderTestResult> {
  const fetchFn = options.fetchImpl ?? fetch
  const started = Date.now()
  try {
    if (options.channelId) {
      const raw = loadRawContentStudioConfig(options.homeDir)
      const ch = (raw.channels ?? []).find(c => c.id === options.channelId)
      if (!ch) return { ok: false, target: options.target === 'wechat' ? 'wechat' : 'image', message: `未找到模型通道: ${options.channelId}` }
      const baseUrl = ch.baseUrl.trim().replace(/\/+$/, '')
      const allowLocal = Boolean(ch.allowLocal)
      validateHttpEndpoint(baseUrl, allowLocal)
      const apiKey = resolveMaskedOrVaultSecret(ch.secretRef, { homeDir: options.homeDir, env: options.env })
      if (!apiKey && !allowLocal) {
        return { ok: false, target: 'image', message: `通道「${ch.name}」尚未配置 API Key` }
      }
      const headers: Record<string, string> = {}
      if (ch.protocol === 'anthropic-messages') {
        if (apiKey) headers['x-api-key'] = apiKey
        headers['anthropic-version'] = '2023-06-01'
      } else if (apiKey) {
        headers.authorization = `Bearer ${apiKey}`
      }
      const res = await fetchFn(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      })
      return {
        ok: res.ok,
        target: 'image',
        status: res.status,
        latencyMs: Date.now() - started,
        message: res.ok ? `通道「${ch.name}」连通正常 (${baseUrl}, HTTP ${res.status})` : `通道「${ch.name}」返回 HTTP ${res.status}`,
      }
    }

    if (options.target === 'llm' || options.target === 'embedding' || options.target === 'image' || options.target === 'video' || options.target === 'audio' || options.target === 'speech') {
      const cfg = options.target === 'llm'
        ? resolveEffectiveLlmConfig(options.homeDir, options.env)
        : options.target === 'embedding'
          ? resolveEffectiveEmbeddingConfig(options.homeDir, options.env)
          : options.target === 'speech' || options.target === 'audio'
            ? resolveEffectiveSpeechConfig(options.homeDir, options.env)
            : resolveEffectiveImageConfig(options.homeDir, options.env)
      const baseUrl = cfg.baseUrl ?? 'https://api.openai.com/v1'
      validateHttpEndpoint(baseUrl, cfg.allowLocal)
      if (!cfg.apiKey && !cfg.allowLocal) {
        return { ok: false, target: options.target === 'speech' ? 'speech' : 'image', message: '尚未配置 API Key，请先填写密钥或 $ENV_VAR 引用' }
      }
      const headers: Record<string, string> = {}
      if ('protocol' in cfg && cfg.protocol === 'anthropic-messages') {
        if (cfg.apiKey) headers['x-api-key'] = cfg.apiKey
        headers['anthropic-version'] = '2023-06-01'
      } else if (cfg.apiKey) {
        headers.authorization = `Bearer ${cfg.apiKey}`
      }
      const res = await fetchFn(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(8000),
      })
      return {
        ok: res.ok,
        target: options.target === 'speech' ? 'speech' : 'image',
        status: res.status,
        latencyMs: Date.now() - started,
        message: res.ok ? `连通正常 (${baseUrl}, HTTP ${res.status})` : `服务端返回 HTTP ${res.status}`,
      }
    }

    if (options.target === 'music') {
      const music = resolveEffectiveMusicConfig(options.homeDir, options.env)
      if (!music.experimentalEnabled || !music.sunoBaseUrl) {
        return { ok: false, target: 'music', message: '请先开启实验性音乐适配器并填写 Suno Base URL' }
      }
      validateHttpEndpoint(music.sunoBaseUrl, true)
      const res = await fetchFn(`${music.sunoBaseUrl}/api/get_limit`, { method: 'GET', signal: AbortSignal.timeout(8000) })
      return {
        ok: res.ok,
        target: 'music',
        status: res.status,
        latencyMs: Date.now() - started,
        message: res.ok ? `Suno 服务可达 (HTTP ${res.status})` : `Suno 服务返回 HTTP ${res.status}`,
      }
    }

    const wx = resolveEffectiveWechatConfig(options.homeDir, options.env)
    if (!wx.appId || !wx.appSecret) {
      return { ok: false, target: 'wechat', message: '请先填写公众号 AppID 与 AppSecret' }
    }
    const res = await fetchFn('https://api.weixin.qq.com/cgi-bin/stable_token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credential', appid: wx.appId, secret: wx.appSecret }),
      signal: AbortSignal.timeout(8000),
    })
    const payload = (await res.json().catch(() => ({}))) as { access_token?: string; errcode?: number; errmsg?: string }
    const ok = Boolean(res.ok && payload.access_token)
    return {
      ok,
      target: 'wechat',
      status: res.status,
      latencyMs: Date.now() - started,
      message: ok
        ? '微信公众号鉴权通过，已就绪推送草稿箱'
        : `微信鉴权失败 (${payload.errcode ?? res.status}): ${payload.errmsg ?? '请检查 AppID / AppSecret 或 IP 白名单'}`,
    }
  } catch (error) {
    return {
      ok: false,
      target: options.target,
      latencyMs: Date.now() - started,
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

function buildChannelsSnapshot(
  raw: RawContentStudioConfigFile,
  fallback: { baseUrl: string; model: string; allowLocal: boolean; ref?: string; configured: boolean },
  homeDir: string | undefined,
  env: NodeJS.ProcessEnv,
): ContentModelChannelView[] {
  const stored = (raw.channels ?? []).map(c => toChannelView(c, homeDir, env))
  if (stored.length > 0) return stored
  return [{
    id: 'default',
    name: '默认生图/多模态通道',
    baseUrl: fallback.baseUrl,
    model: fallback.model,
    allowLocal: fallback.allowLocal,
    enabled: true,
    ...(fallback.ref ? { secretRef: fallback.ref } : {}),
    ...(raw.image?.secretHint ? { secretHint: raw.image.secretHint } : {}),
    secretConfigured: fallback.configured,
  }]
}

/**
 * 新增或更新多模型供应商通道，并同步激活态通道至兼容字段 `image`。
 */
export function saveContentModelChannel(
  input: SaveContentModelChannelInput,
  options: { homeDir?: string; env?: NodeJS.ProcessEnv } = {},
): ContentStudioSettingsSnapshot {
  const prev = loadRawContentStudioConfig(options.homeDir)
  const channels = [...(prev.channels ?? [])]
  const id = input.id?.trim() || `ch_${randomUUID().slice(0, 8)}`
  const allowLocal = Boolean(input.allowLocal)
  const baseUrl = input.baseUrl.trim().replace(/\/+$/, '')
  if (!baseUrl) throw new Error('Base URL 不能为空')
  validateHttpEndpoint(baseUrl, allowLocal)

  const existing = channels.find(c => c.id === id)
  const cred = normalizeCredentialRef(
    input.secretRef,
    input.secretPlaintext,
    `content.channel.${id}`,
    existing?.secretRef,
    existing?.secretHint,
    options.homeDir,
  )
  const cleanMap = (rows?: ModelMapping[]) => rows?.filter(m => m.alias.trim() && m.upstream.trim())
  const nextEntry: RawContentModelChannel = {
    id,
    name: input.name.trim() || id,
    ...(input.presetId?.trim() ? { presetId: input.presetId.trim() } : existing?.presetId ? { presetId: existing.presetId } : {}),
    ...(input.protocol ? { protocol: input.protocol } : existing?.protocol ? { protocol: existing.protocol } : {}),
    ...(input.modalities?.length ? { modalities: [...new Set(input.modalities)] } : existing?.modalities?.length ? { modalities: existing.modalities } : {}),
    baseUrl,
    ...(input.llmModel !== undefined ? (input.llmModel.trim() ? { llmModel: input.llmModel.trim() } : {}) : existing?.llmModel ? { llmModel: existing.llmModel } : {}),
    model: input.model.trim(),
    ...(input.videoModel !== undefined ? (input.videoModel.trim() ? { videoModel: input.videoModel.trim() } : {}) : existing?.videoModel ? { videoModel: existing.videoModel } : {}),
    ...(input.audioModel !== undefined ? (input.audioModel.trim() ? { audioModel: input.audioModel.trim() } : {}) : existing?.audioModel ? { audioModel: existing.audioModel } : {}),
    ...(input.embeddingModel !== undefined ? (input.embeddingModel.trim() ? { embeddingModel: input.embeddingModel.trim() } : {}) : existing?.embeddingModel ? { embeddingModel: existing.embeddingModel } : {}),
    ...(input.llmModels !== undefined ? { llmModels: cleanMap(input.llmModels) } : existing?.llmModels ? { llmModels: existing.llmModels } : {}),
    ...(input.models !== undefined ? { models: cleanMap(input.models) } : existing?.models ? { models: existing.models } : {}),
    ...(input.videoModels !== undefined ? { videoModels: cleanMap(input.videoModels) } : existing?.videoModels ? { videoModels: existing.videoModels } : {}),
    ...(input.audioModels !== undefined ? { audioModels: cleanMap(input.audioModels) } : existing?.audioModels ? { audioModels: existing.audioModels } : {}),
    ...(input.embeddingModels !== undefined ? { embeddingModels: cleanMap(input.embeddingModels) } : existing?.embeddingModels ? { embeddingModels: existing.embeddingModels } : {}),
    allowLocal,
    enabled: input.enabled !== false,
    ...(existing?.discoveredModels ? { discoveredModels: existing.discoveredModels } : {}),
    ...cred,
  }
  const nextChannels = existing ? channels.map(c => (c.id === id ? nextEntry : c)) : [...channels, nextEntry]
  const actSet = new Set<ModelModality>(input.activateModalities ?? [])
  if (input.activateFor === 'image' || input.activateFor === 'both') actSet.add('image')
  if (input.activateFor === 'video' || input.activateFor === 'both') actSet.add('video')
  const activateLlm = actSet.has('llm') || (!prev.activeLlmChannelId && Boolean(nextEntry.llmModel))
  const activateImg = actSet.has('image') || (!prev.activeImageChannelId && Boolean(nextEntry.model))
  const activateVid = actSet.has('video') || (!prev.activeVideoChannelId && Boolean(nextEntry.videoModel))
  const activateAudio = actSet.has('audio') || (!prev.activeAudioChannelId && Boolean(nextEntry.audioModel))
  const activateEmbed = actSet.has('embedding') || (!prev.activeEmbeddingChannelId && Boolean(nextEntry.embeddingModel))

  const next: RawContentStudioConfigFile = {
    ...prev,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    channels: nextChannels,
    activeLlmChannelId: activateLlm ? id : prev.activeLlmChannelId,
    activeImageChannelId: activateImg ? id : prev.activeImageChannelId,
    activeVideoChannelId: activateVid ? id : prev.activeVideoChannelId,
    activeAudioChannelId: activateAudio ? id : prev.activeAudioChannelId,
    activeEmbeddingChannelId: activateEmbed ? id : prev.activeEmbeddingChannelId,
    ...(activateImg && nextEntry.model ? { image: { baseUrl: nextEntry.baseUrl, model: nextEntry.model, allowLocal, ...cred } } : {}),
  }
  writeRawConfig(contentStudioConfigPath(options.homeDir), next)
  return getContentStudioSettingsSnapshot(options.homeDir, options.env)
}

/**
 * 删除指定的多模型供应商通道（自动重选受影响的各模态默认通道）。
 */
export function deleteContentModelChannel(
  channelId: string,
  options: { homeDir?: string; env?: NodeJS.ProcessEnv } = {},
): ContentStudioSettingsSnapshot {
  const prev = loadRawContentStudioConfig(options.homeDir)
  const nextChannels = (prev.channels ?? []).filter(c => c.id !== channelId.trim())
  const next: RawContentStudioConfigFile = {
    ...prev,
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    channels: nextChannels,
    activeLlmChannelId: prev.activeLlmChannelId === channelId ? nextChannels.find(c => inferChannelModalities(c).includes('llm'))?.id : prev.activeLlmChannelId,
    activeImageChannelId: prev.activeImageChannelId === channelId ? nextChannels[0]?.id : prev.activeImageChannelId,
    activeVideoChannelId: prev.activeVideoChannelId === channelId ? nextChannels[0]?.id : prev.activeVideoChannelId,
    activeAudioChannelId: prev.activeAudioChannelId === channelId ? nextChannels.find(c => inferChannelModalities(c).includes('audio'))?.id : prev.activeAudioChannelId,
    activeEmbeddingChannelId: prev.activeEmbeddingChannelId === channelId ? nextChannels.find(c => inferChannelModalities(c).includes('embedding'))?.id : prev.activeEmbeddingChannelId,
  }
  writeRawConfig(contentStudioConfigPath(options.homeDir), next)
  return getContentStudioSettingsSnapshot(options.homeDir, options.env)
}

/**
 * 调用供应商 `/models`（兼容 OpenAI `data[]` 与 Gemini `models[]` 格式）拉取可用模型并缓存到通道。
 */
export async function discoverChannelModels(options: {
  channelId?: string
  baseUrl?: string
  secretPlaintext?: string
  allowLocal?: boolean
  homeDir?: string
  env?: NodeJS.ProcessEnv
  fetchImpl?: typeof fetch
}): Promise<DiscoverModelsResult> {
  const env = options.env ?? process.env
  const raw = loadRawContentStudioConfig(options.homeDir)
  const ch = (raw.channels ?? []).find(c => c.id === options.channelId) ?? (raw.channels ?? [])[0]
  const baseUrl = (options.baseUrl?.trim() || ch?.baseUrl || resolveEffectiveImageConfig(options.homeDir, env).baseUrl).replace(/\/+$/, '')
  const allowLocal = options.allowLocal ?? ch?.allowLocal ?? raw.image?.allowLocal ?? false
  const fetchFn = options.fetchImpl ?? fetch
  const started = Date.now()
  try {
    validateHttpEndpoint(baseUrl, allowLocal)
    const apiKey = options.secretPlaintext?.trim()
      || resolveMaskedOrVaultSecret(ch?.secretRef ?? raw.image?.secretRef, { homeDir: options.homeDir, env })
      || resolveEffectiveImageConfig(options.homeDir, env).apiKey
    if (!apiKey) {
      return { ok: false, channelId: ch?.id, baseUrl, models: [], message: '请先配置 API Key 或选择预设后填入密钥' }
    }
    const res = await fetchFn(`${baseUrl}/models`, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(8000),
    })
    const payload = (await res.json().catch(() => ({}))) as {
      data?: Array<{ id?: string }>
      models?: Array<{ name?: string; id?: string }>
    }
    const list = [
      ...(payload.data ?? []).map(m => m.id).filter((id): id is string => Boolean(id)),
      ...(payload.models ?? []).map(m => m.id ?? m.name?.replace(/^models\//, '')).filter((id): id is string => Boolean(id)),
    ]
    const models = [...new Set(list)].slice(0, 60)
    if (res.ok && ch) {
      const nextChannels = (raw.channels ?? []).map(c => (c.id === ch.id ? { ...c, discoveredModels: models } : c))
      writeRawConfig(contentStudioConfigPath(options.homeDir), { ...raw, channels: nextChannels, updatedAt: new Date().toISOString() })
    }
    return {
      ok: res.ok,
      channelId: ch?.id,
      baseUrl,
      models,
      latencyMs: Date.now() - started,
      message: res.ok ? `成功获取 ${models.length} 个可用模型` : `拉取模型列表失败 (HTTP ${res.status})`,
    }
  } catch (error) {
    return { ok: false, channelId: ch?.id, baseUrl, models: [], latencyMs: Date.now() - started, message: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * 智能提示词润色：自动补全主体光影、构图景别、材质纹理与画面安全约束（支持中文与英文创意描述）。
 */
export function enhanceCreationPrompt(options: {
  prompt: string
  track: 'image' | 'video'
  aspectRatio?: string
  style?: string
}): { enhancedPrompt: string; addedElements: string[] } {
  const base = options.prompt.trim()
  if (!base) throw new Error('请输入原始画面描述后再点击 AI 润色')
  const added: string[] = []
  const extras: string[] = []
  if (options.track === 'video') {
    if (!/镜|camera|shot|pan|dolly|zoom/i.test(base)) { extras.push('电影级稳定推进运镜'); added.push('运镜节奏') }
    if (!/光|lighting|fps|帧/i.test(base)) { extras.push('柔和戏剧光影层次，24fps 电影级运动连贯性'); added.push('光影帧率') }
    if (options.aspectRatio) { extras.push(`${options.aspectRatio} 构图视场`); added.push('构图比例') }
  } else {
    if (!/光|light|shadow|照/i.test(base)) { extras.push('柔和棚拍主光搭配细腻轮廓反光'); added.push('专业打光') }
    if (!/构图|景深|视角|lens|mm/i.test(base)) { extras.push('清晰前景层次与自然空气感景深'); added.push('景深构图') }
    if (options.style) { extras.push(options.style); added.push('风格融合') }
    extras.push('无杂乱文字与畸变水印')
  }
  return { enhancedPrompt: `${base}，${extras.join('，')}`, addedElements: added }
}
