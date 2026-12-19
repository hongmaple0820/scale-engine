// SCALE Engine — Shared Content Studio Contract Types
// 单一数据源：供后端 ContentStudioConfig / WechatMpClient / ContentStudioFacade 与前端 Studio 共用，零 Node 运行时依赖。

import type {
  ContentProviderPreset,
  CreationPromptTemplate,
  InspirationCase,
  ModelCapabilitySpec,
  ModelModality,
} from './contentPresetsData.js'

export type {
  ContentProviderPreset,
  CreationPromptTemplate,
  InspirationCase,
  ModelCapabilitySpec,
  ModelModality,
}

/** 公众号排版预设主题标识（完整对齐 wewrite-publish / ai-social-media 14 套官方主题 + 兼容旧标识）。 */
export type WechatThemeId =
  | 'magpie-editorial'
  | 'professional-clean'
  | 'gallery-weekly'
  | 'warm-magazine'
  | 'ink-solemn'
  | 'tech-mono'
  | 'soft-cotton'
  | 'maple-accent'
  | 'amber-latte'
  | 'matcha-green'
  | 'sakura-pink'
  | 'midnight-dark'
  | 'newsprint'
  | 'notebook-paper'
  | 'editorial'
  | 'tech-minimal'
  | 'dark-accent'
  | 'minimal-ink'
  | 'card-note'

export interface WechatThemeMeta {
  id: WechatThemeId
  label: string
  desc: string
  accent: string
  bg: string
}

export const WECHAT_THEME_CATALOG: readonly WechatThemeMeta[] = [
  { id: 'magpie-editorial', label: '喜鹊编辑部', desc: '黑底胶囊章标 · 枫红点缀引号卡（编辑部默认）', accent: '#b3432b', bg: '#ffffff' },
  { id: 'professional-clean', label: '极简商务 (wewrite)', desc: '黑字白底 · 28px 加粗大标题配细线底边', accent: '#111111', bg: '#ffffff' },
  { id: 'gallery-weekly', label: '画报周刊', desc: '衬线大标题 · 米白底大间距杂志感', accent: '#6d4c3d', bg: '#faf7f0' },
  { id: 'warm-magazine', label: '暖色杂志', desc: '米白衬底 · 赭红标题与左侧引用线', accent: '#8a3d2b', bg: '#fdfbf7' },
  { id: 'ink-solemn', label: '墨色严肃', desc: '居中大标题 · 16px 正文 1.9 行距长文', accent: '#2f2f2f', bg: '#fbfaf8' },
  { id: 'tech-mono', label: '科技等宽', desc: '色块小节标题 · 等宽强调与深色代码区', accent: '#0f766e', bg: '#ffffff' },
  { id: 'soft-cotton', label: '柔和棉纸', desc: '2.0 行高大段距 · 灰绿呼吸感版式', accent: '#6b7f6e', bg: '#faf9f4' },
  { id: 'maple-accent', label: '枫点强调', desc: '品牌枫红点亮标题与编号 · 白底深灰正文', accent: '#b3432b', bg: '#ffffff' },
  { id: 'amber-latte', label: '琥珀拿铁', desc: '奶咖衬底 · 琥珀标题与暖棕代码块', accent: '#9a6b2f', bg: '#f7f1e8' },
  { id: 'matcha-green', label: '抹茶绿', desc: '茶白底 · 深茶绿标题与圆角卡片引用', accent: '#3f5c46', bg: '#f4f6f0' },
  { id: 'sakura-pink', label: '樱粉信笺', desc: '樱粉纸底 · 绛红标题与柔粉引用卡', accent: '#a04a52', bg: '#fbf3f1' },
  { id: 'midnight-dark', label: '暗夜模式', desc: '墨黑衬底 · 暖白正文与琥珀标题', accent: '#d9a441', bg: '#1b1c22' },
  { id: 'newsprint', label: '报纸风', desc: '衬线标题 · 黑白灰报纸长文专栏', accent: '#26241f', bg: '#f6f4ef' },
  { id: 'notebook-paper', label: '手账风', desc: '格线纸感 · 蓝黑圆珠笔标题与便签引用', accent: '#2c3a50', bg: '#fdfcf8' },
]

/** 供应商请求协议偏好（兼容全模态主流云端与本地网关协议）。 */
export type ChannelProtocolPreference =
  | 'auto'
  | 'openai-chat'
  | 'anthropic-messages'
  | 'images'
  | 'chat-completions'
  | 'google-native'
  | 'qwen-draw'
  | 'comfyui'

/** 模型别名映射条目（左侧工作台别名 -> 右侧供应商上游模型 ID）。 */
export interface ModelMapping {
  alias: string
  upstream: string
  kind?: ModelModality
}

/** ComfyUI 工作流节点字段定义。 */
export interface ComfyUiNodeField {
  key: string
  label: string
  defaultValue: string
}

/** 参数化 ComfyUI 工作流模板。 */
export interface ComfyUiWorkflowTemplate {
  id: string
  name: string
  description: string
  workflowJson: string
}

/** ComfyUI 连通性探测与模型枚举结果。 */
export interface ComfyUiProbeResult {
  ok: boolean
  baseUrl: string
  version?: string
  gpuName?: string
  checkpoints: string[]
  loras: string[]
  latencyMs?: number
  message: string
}

/** ComfyUI 执行结果。 */
export interface ComfyUiRunResult {
  ok: boolean
  baseUrl: string
  promptId?: string
  status: 'queued' | 'completed' | 'error'
  outputUrls: string[]
  message: string
}

/** 内容创作与全模态多通道供应商脱敏配置（永不输出明文密钥）。 */
export interface ContentModelChannelView {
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
  secretRef?: string
  secretPlaintext?: string
  activateFor?: 'image' | 'video' | 'both'
  activateModalities?: ModelModality[]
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
  activeLlmChannelId?: string
  activeImageChannelId?: string
  activeVideoChannelId?: string
  activeAudioChannelId?: string
  activeEmbeddingChannelId?: string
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
  comfyui?: {
    baseUrl: string
    allowLocal: boolean
    defaultCheckpoint?: string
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
    secretPlaintext?: string
  }
}

/** 供应商连通性探测结果。 */
export interface ContentProviderTestResult {
  ok: boolean
  target: 'llm' | 'image' | 'video' | 'audio' | 'embedding' | 'speech' | 'music' | 'wechat'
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
