// SCALE Engine — Shared Content Studio Contract Types
// 单一数据源：供后端 ContentStudioConfig / WechatMpClient / ContentStudioFacade 与前端 Studio 共用，零 Node 运行时依赖。

import type {
  ContentProviderPreset,
  CreationPromptTemplate,
  InspirationCase,
  ModelCapabilitySpec,
} from './contentPresetsData.js'

export type {
  ContentProviderPreset,
  CreationPromptTemplate,
  InspirationCase,
  ModelCapabilitySpec,
}

/** 公众号排版预设主题标识。 */
export type WechatThemeId = 'editorial' | 'tech-minimal' | 'warm-magazine' | 'dark-accent'

/** 内容创作多通道供应商脱敏配置（参考 dsh-imagegen-video 多通道架构，永不输出明文密钥）。 */
export interface ContentModelChannelView {
  id: string
  name: string
  presetId?: string
  baseUrl: string
  model: string
  videoModel?: string
  allowLocal: boolean
  enabled: boolean
  discoveredModels?: string[]
  secretRef?: string
  secretHint?: string
  secretConfigured: boolean
}

/** 新增/更新多模型供应商通道请求参数。 */
export interface SaveContentModelChannelInput {
  id?: string
  name: string
  presetId?: string
  baseUrl: string
  model: string
  videoModel?: string
  allowLocal?: boolean
  enabled?: boolean
  secretRef?: string
  secretPlaintext?: string
  activateFor?: 'image' | 'video' | 'both'
}

/** 从供应商 `/models` 拉取可用模型列表的结果。 */
export interface DiscoverModelsResult {
  ok: boolean
  channelId?: string
  baseUrl: string
  models: string[]
  latencyMs?: number
  message: string
}

/** 创作台运行时诊断日志条目。 */
export interface StudioDiagnosticEntry {
  id: string
  timestamp: string
  scope: 'provider' | 'job' | 'wechat' | 'budget'
  level: 'info' | 'warn' | 'error'
  summary: string
  detail?: string
  latencyMs?: number
}

/** 图像/语音/视频/音乐/预算/公众号全量脱敏配置快照（永不返回明文密钥）。 */
export interface ContentStudioSettingsSnapshot {
  configPath: string
  channels: ContentModelChannelView[]
  activeImageChannelId?: string
  activeVideoChannelId?: string
  image: {
    baseUrl: string
    model: string
    allowLocal: boolean
    secretRef?: string
    secretHint?: string
    secretConfigured: boolean
    envOverridden: boolean
  }
  speech: {
    mode: 'off' | 'mock' | 'live'
    baseUrl: string
    model: string
    voice: string
    secretRef?: string
    secretHint?: string
    secretConfigured: boolean
    envOverridden: boolean
  }
  video: {
    mode: 'off' | 'mock' | 'live'
    envOverridden: boolean
  }
  music: {
    experimentalEnabled: boolean
    sunoBaseUrl: string
    envOverridden: boolean
  }
  budget: {
    dailyBudgetCny: number
    approvalMode: 'off' | 'threshold' | 'always'
    approvalThresholdCny: number
    envOverridden: boolean
  }
  wechat: {
    appId: string
    defaultAuthor: string
    defaultTheme: WechatThemeId
    secretRef?: string
    secretHint?: string
    secretConfigured: boolean
  }
  updatedAt?: string
}

/** 保存内容创作配置时的输入结构（支持 Vault 加密明文入库或 `$ENV_VAR` 引用）。 */
export interface SaveContentStudioSettingsInput {
  activeImageChannelId?: string
  activeVideoChannelId?: string
  channel?: SaveContentModelChannelInput
  image?: {
    baseUrl?: string
    model?: string
    allowLocal?: boolean
    secretRef?: string
    secretPlaintext?: string
  }
  speech?: {
    mode?: 'off' | 'mock' | 'live'
    baseUrl?: string
    model?: string
    voice?: string
    secretRef?: string
    secretPlaintext?: string
  }
  video?: {
    mode?: 'off' | 'mock' | 'live'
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
    secretPlaintext?: string
  }
}

/** 供应商连通性探测结果。 */
export interface ContentProviderTestResult {
  ok: boolean
  target: 'image' | 'speech' | 'music' | 'wechat'
  latencyMs?: number
  status?: number
  message: string
}

/** 公众号富文本排版预览输出。 */
export interface WechatFormattedArticle {
  title: string
  author: string
  digest: string
  theme: WechatThemeId
  html: string
  wordCount: number
  readingMinutes: number
  missingFields: string[]
}

/** 微信公众号草稿箱推送结果。 */
export interface WechatDraftPushResult {
  ok: boolean
  dryRun: boolean
  mediaId?: string
  preview: WechatFormattedArticle
  errorCode?: number
  message: string
}

/** 视频导演分镜预规划单镜条目。 */
export interface DirectorShotItem {
  id: string
  title: string
  shotType: 'establishing' | 'medium' | 'closeup' | 'demo' | 'cta'
  cameraMove: 'static' | 'pan-left' | 'zoom-in' | 'dolly'
  durationSec: number
  visualPrompt: string
  narration: string
}
