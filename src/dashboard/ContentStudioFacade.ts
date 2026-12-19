// SCALE Engine — 4-Track Content Studio Facade
// 统一聚合四轨内容创作能力：Track 1 公众号 (wewrite) / Track 2 图像 / Track 3 视频与分镜 (huashu-motion) / Track 4 音乐 (Suno) 与语音 (TTS)。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  assembleTemplate,
  createJob,
  decideJobApproval,
  estimateCost,
  listProjectApprovals,
  listProjectJobs,
  listTemplates,
  projectBudgetSummary,
  runJob,
  STORYBOARD_LIMITS,
  type CostEstimate,
  type DecideJobApprovalResult,
  type ExportProfileId,
  type MediaJob,
  type MediaTemplateId,
  type PublishMetadata,
  type Storyboard,
  type TemplateDefinition,
  type TemplateSlotValues,
} from '../media/index.js'
import type { ApprovalRecord } from '../media/approvals/types.js'
import type { MediaApprovalRef } from '../media/types.js'
import {
  listProviders,
  type ProviderSummary,
} from '../media/providers/ProviderRegistry.js'
import {
  isSunoEnabled,
  SUNO_API_ID,
  SunoApiExperimentalProvider,
} from '../media/providers/music/SunoApiExperimentalProvider.js'
import {
  deleteContentModelChannel,
  discoverChannelModels,
  enhanceCreationPrompt,
  getContentStudioSettingsSnapshot,
  resolveEffectiveComfyUiConfig,
  saveContentModelChannel,
  saveContentStudioSettings,
  testContentProviderConnection,
} from '../media/config/ContentStudioConfig.js'
import {
  listBuiltInComfyTemplates,
  probeComfyUiService,
  runComfyUiWorkflow,
} from '../media/providers/comfyui/ComfyUiAdapter.js'
import {
  deleteCanvasDocument,
  deleteCustomPosePreset,
  listCanvasDocuments,
  listCustomPosePresets,
  loadCanvasDocument,
  renameCanvasDocument,
  saveCanvasDocument,
  saveCustomPosePreset,
  savePoseAsset,
} from './CanvasStore.js'
import {
  pushWechatDraftToMpBox,
  renderWechatArticleHtml,
  WECHAT_THEMES,
} from '../media/publish/WechatMpClient.js'
import type {
  ContentStudioSettingsSnapshot,
  DirectorShotItem,
  StudioDiagnosticEntry,
} from '../shared/contentStudioTypes.js'
import { DEFAULT_SKILL_ROUTING_POLICY } from '../skills/routing/SkillPolicy.js'
import { collectEditorialSnapshot } from '../media/editorial/EditorialStore.js'
import type { EditorialSnapshot } from '../shared/editorialTypes.js'

export {
  deleteCanvasDocument,
  deleteContentModelChannel,
  deleteCustomPosePreset,
  discoverChannelModels,
  enhanceCreationPrompt,
  getContentStudioSettingsSnapshot,
  listBuiltInComfyTemplates,
  listCanvasDocuments,
  listCustomPosePresets,
  loadCanvasDocument,
  probeComfyUiService,
  pushWechatDraftToMpBox,
  renderWechatArticleHtml,
  renameCanvasDocument,
  resolveEffectiveComfyUiConfig,
  runComfyUiWorkflow,
  saveCanvasDocument,
  saveContentModelChannel,
  saveContentStudioSettings,
  saveCustomPosePreset,
  savePoseAsset,
  testContentProviderConnection,
  WECHAT_THEMES,
}

/** 内容创作四轨标识（含细分的分镜/视频/语音/音乐）。 */
export type ContentTrack = 'image' | 'video' | 'storyboard' | 'speech' | 'music'

/** 技能来源根目录类型。 */
export type ContentSkillSource = 'project' | 'agents' | 'gemini'

/** 技能安装探测条目。 */
export interface ContentSkillProbe {
  id: string
  installed: boolean
  source: ContentSkillSource | null
  rootDir: string | null
  skillMdPath: string | null
}

/** 公众号草稿摘要条目。 */
export interface WechatDraftSummary {
  path: string
  name: string
  bytes: number
  updatedAt: string
  title?: string
}

/** 公众号草稿读取结果。 */
export interface WechatDraftContent {
  path: string
  name: string
  content: string
  bytes: number
  updatedAt: string
}

/** 公众号 Agent 提示词阶段。 */
export type WechatPromptStage =
  | 'topic'
  | 'write'
  | 'review'
  | 'visual'
  | 'publish'
  | 'rewrite'
  | 'stats'
  | 'style'
  | 'learn'
  | 'full'

/** 供应商安全视图（仅暴露静态环境变量名提示，永不读取或返回密钥值）。 */
export interface ContentProviderInfo extends ProviderSummary {
  envHints: string[]
}

/** 任务输出的安全预览元数据（使用 `/api/media/assets/content` 端点）。 */
export interface ContentStudioJobPreview {
  assetId: string
  kind: 'video' | 'audio' | 'image' | 'other'
  path: string
  bytes: number
  assetRef: string | null
  previewUrl: string
}

/** 独立持久化在 `.scale/content/music/*.json` 的音乐创作任务记录。 */
export interface MusicJobRecord {
  id: string
  schemaVersion: 1
  projectId: string
  track: 'music'
  status: 'pending_configuration' | 'queued'
  prompt: string
  title?: string
  lyrics?: string
  custom: boolean
  instrumental: boolean
  providerId: string
  requestedBy: string
  idempotencyKey?: string
  createdAt: string
  updatedAt: string
  sunoStatus: {
    enabled: boolean
    configured: boolean
    message: string
    experimental: true
  }
  cost: {
    estimatedCny: null
    reason: string
  }
}

/** 统一内容工坊任务视图项（覆盖媒体任务与音乐任务）。 */
export interface ContentStudioJobItem {
  id: string
  projectId: string
  track: ContentTrack | 'export'
  jobType: string
  status: string
  prompt?: string
  providerId?: string
  createdAt: string
  updatedAt: string
  cost?: {
    estimatedCny: number | null
    reservedCny: number
    actualCny?: number | null
  }
  approval?: MediaApprovalRef
  previews: ContentStudioJobPreview[]
  previewUrl: string | null
  musicMeta?: MusicJobRecord['sunoStatus']
  error?: { code: string; message: string; retryable?: boolean }
}

/** 内容工坊项目级全量快照。 */
export interface ContentStudioSnapshot {
  generatedAt: string
  wechat: {
    installedSkills: ContentSkillProbe[]
    missingSkills: string[]
    totalSkills: number
    drafts: WechatDraftSummary[]
  }
  motionSkills: ContentSkillProbe[]
  providers: ContentProviderInfo[]
  templates: readonly TemplateDefinition[]
  budget: {
    day: string
    budgetCny: number
    spentCny: number
    remainingCny: number
  }
  approvals: ApprovalRecord[]
  jobs: ContentStudioJobItem[]
  settings: ContentStudioSettingsSnapshot
  diagnostics: StudioDiagnosticEntry[]
  editorial?: EditorialSnapshot
}

/** 内容成本估算请求参数。 */
export interface EstimateContentCostOptions {
  track: ContentTrack | 'export'
  prompt?: string
  providerId?: string
  size?: string
  durationSeconds?: number
  text?: string
  storyboard?: Storyboard
  templateId?: MediaTemplateId
  templateSlots?: TemplateSlotValues
  publish?: PublishMetadata
}

/** 创建内容创作任务请求参数。 */
export interface CreateContentJobOptions {
  projectDir: string
  scaleDir?: string
  projectId?: string
  track: ContentTrack
  prompt: string
  providerId?: string
  model?: string
  size?: string
  durationSeconds?: number
  aspectRatio?: '16:9' | '9:16' | '1:1'
  resolution?: '480p' | '720p' | '1080p'
  voice?: string
  format?: 'mp3' | 'wav'
  storyboard?: Storyboard
  templateId?: MediaTemplateId
  templateSlots?: TemplateSlotValues
  title?: string
  lyrics?: string
  custom?: boolean
  instrumental?: boolean
  requestedBy?: string
  idempotencyKey?: string
  autoRun?: boolean
  compareModels?: string[]
  referenceImages?: string[]
  firstFrameImage?: string
  lastFrameImage?: string
}

/** 创建内容创作任务返回结果。 */
export interface CreateContentJobResult {
  track: ContentTrack
  deduplicated: boolean
  job: ContentStudioJobItem
  jobs?: ContentStudioJobItem[]
  mediaJob?: MediaJob
  musicJob?: MusicJobRecord
}

/** 媒体/审批决策参数。 */
export interface DecideContentApprovalOptions {
  projectDir: string
  projectId?: string
  approvalId: string
  approve: boolean
  decidedBy?: string
  reason?: string
}

/** 导出多规格发布包请求参数。 */
export interface ExportContentPackageOptions {
  projectDir: string
  projectId?: string
  sourceTaskId: string
  profiles?: ExportProfileId[]
  coverAtSec?: number
  subtitles?: 'none' | 'srt' | 'burn'
  publish?: PublishMetadata
  requestedBy?: string
  idempotencyKey?: string
}

/** 公众号 Agent Prompt 构建参数。 */
export interface BuildWechatAgentPromptOptions {
  stage: WechatPromptStage
  topic: string
  audience?: string
  style?: string
  referenceUrl?: string
  draftPath?: string
}

/** 媒体 Agent Prompt 构建参数。 */
export interface BuildMediaAgentPromptOptions {
  track: ContentTrack | 'export'
  prompt: string
  style?: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  durationSeconds?: number
  templateId?: MediaTemplateId
  voice?: string
  lyrics?: string
}

/** 结构化 Agent 提示词构建结果。 */
export interface ContentAgentPromptResult {
  skill: string
  stage: string
  prompt: string
  checklist: string[]
  constraints: string[]
}

const WECHAT_DRAFT_EXTENSIONS = ['.md', '.markdown', '.txt', '.json'] as const
const VALID_TRACKS: readonly ContentTrack[] = ['image', 'video', 'storyboard', 'speech', 'music']
const VALID_WECHAT_STAGES: readonly WechatPromptStage[] = [
  'topic',
  'write',
  'review',
  'visual',
  'publish',
  'rewrite',
  'stats',
  'style',
  'learn',
  'full',
]

const PROVIDER_ENV_HINTS: Readonly<Record<string, string[]>> = {
  mock: [],
  'openai-compatible': ['MEDIA_OPENAI_API_KEY', 'MEDIA_OPENAI_BASE_URL', 'MEDIA_OPENAI_IMAGE_MODEL'],
  'suno-api': ['MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS', 'MEDIA_SUNO_BASE_URL'],
  'mock-video': ['MEDIA_FEATURE_VIDEO'],
  'mock-speech': ['MEDIA_FEATURE_SPEECH'],
  'openai-speech': [
    'MEDIA_FEATURE_SPEECH',
    'MEDIA_SPEECH_API_KEY',
    'MEDIA_SPEECH_BASE_URL',
    'MEDIA_SPEECH_MODEL',
    'MEDIA_SPEECH_VOICE',
  ],
}

const WECHAT_STAGE_META: Readonly<Record<WechatPromptStage, { skill: string; label: string }>> = {
  topic: { skill: 'wewrite-topic', label: '选题灵感与角度拆解' },
  write: { skill: 'wewrite-write', label: '公众号长文撰写' },
  review: { skill: 'wewrite-review', label: '事实核查与文案审校' },
  visual: { skill: 'wewrite-visual', label: '封面图与文中配图策划' },
  publish: { skill: 'wewrite-publish', label: '公众号排版与草稿箱同步（需人工显式确认）' },
  rewrite: { skill: 'wewrite-rewrite', label: '一稿多发与多平台改写' },
  stats: { skill: 'wewrite-stats', label: '阅读与互动数据复盘' },
  style: { skill: 'wewrite-style', label: '历史文章风格提炼' },
  learn: { skill: 'wewrite-learn', label: '爆款方法论沉淀' },
  full: { skill: 'wewrite', label: '公众号全流程创作' },
}

function resolveScaleRoot(projectDir: string, scaleDir?: string): string {
  const absProject = resolve(projectDir)
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(absProject, scaleDir ?? '.scale')
}

function requireProjectDir(projectDir: string): string {
  const trimmed = typeof projectDir === 'string' ? projectDir.trim() : ''
  if (!trimmed) throw new Error('projectDir is required')
  return resolve(trimmed)
}

function parseProjectId(projectId?: string): string {
  const normalized = (projectId ?? 'default').trim()
  if (!/^[\w-]{1,64}$/.test(normalized)) {
    throw new Error(`illegal projectId: ${String(projectId)}`)
  }
  return normalized
}

function isDirectoryOrSymlink(targetPath: string): boolean {
  try {
    return statSync(targetPath).isDirectory()
  } catch {
    return false
  }
}

function skillRootsOf(projectDir: string, scaleDir?: string, homeDir?: string): Array<{ source: ContentSkillSource; dir: string }> {
  const home = homeDir ?? homedir()
  const scaleRoot = resolveScaleRoot(projectDir, scaleDir)
  return [
    { source: 'project', dir: join(scaleRoot, 'skills') },
    { source: 'agents', dir: join(home, '.agents', 'skills') },
    { source: 'gemini', dir: join(home, '.gemini', 'config', 'skills') },
  ]
}

function probeSkillSet(
  skillIds: readonly string[],
  roots: Array<{ source: ContentSkillSource; dir: string }>,
): ContentSkillProbe[] {
  return skillIds.map(id => {
    for (const root of roots) {
      const candidate = join(root.dir, id)
      if (!isDirectoryOrSymlink(candidate)) continue
      const skillMdCandidate = join(candidate, 'SKILL.md')
      return {
        id,
        installed: true,
        source: root.source,
        rootDir: root.dir,
        skillMdPath: existsSync(skillMdCandidate) ? skillMdCandidate : null,
      }
    }
    return { id, installed: false, source: null, rootDir: null, skillMdPath: null }
  })
}

function wechatDraftsRoot(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'content', 'wechat')
}

function musicJobsRoot(projectDir: string, scaleDir?: string): string {
  return join(resolveScaleRoot(projectDir, scaleDir), 'content', 'music')
}

function resolveSafeWechatDraftPath(projectDir: string, draftPath: string, scaleDir?: string): {
  absPath: string
  relNorm: string
} {
  const cleaned = typeof draftPath === 'string' ? draftPath.trim().replace(/\\/g, '/') : ''
  if (!cleaned || isAbsolute(cleaned) || /^[a-zA-Z]:/.test(cleaned) || cleaned.includes('\0')) {
    throw new Error(`非法的公众号草稿路径: ${String(draftPath)}`)
  }
  const segments = cleaned.split('/')
  if (segments.some(seg => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`非法的公众号草稿路径: ${draftPath}`)
  }
  const lower = cleaned.toLowerCase()
  if (lower.startsWith('.env') || lower.includes('/.env') || lower.includes('secrets/')) {
    throw new Error('安全策略禁止读写敏感文件')
  }
  const ext = extname(lower)
  if (!WECHAT_DRAFT_EXTENSIONS.includes(ext as (typeof WECHAT_DRAFT_EXTENSIONS)[number])) {
    throw new Error(`公众号草稿仅支持 ${WECHAT_DRAFT_EXTENSIONS.join(' / ')} 后缀`)
  }
  const baseDir = resolve(wechatDraftsRoot(projectDir, scaleDir))
  const absTarget = resolve(baseDir, cleaned)
  const rel = relative(baseDir, absTarget)
  if (!rel || rel.startsWith('..') || isAbsolute(rel) || !absTarget.startsWith(`${baseDir}${sep}`)) {
    throw new Error('草稿路径超出 .scale/content/wechat/ 隔离目录范围')
  }
  return { absPath: absTarget, relNorm: cleaned }
}

function extractMarkdownTitle(filePath: string): string | undefined {
  if (!filePath.toLowerCase().endsWith('.md') && !filePath.toLowerCase().endsWith('.markdown')) return undefined
  try {
    const firstLines = readFileSync(filePath, 'utf-8').split(/\r?\n/, 10)
    const heading = firstLines.find(line => /^#\s+/.test(line.trim()))
    return heading ? heading.trim().replace(/^#\s+/, '').slice(0, 120) : undefined
  } catch {
    return undefined
  }
}

function walkWechatDraftFiles(
  baseDir: string,
  currentDir: string,
  out: WechatDraftSummary[],
  depth = 0,
): void {
  if (!existsSync(currentDir) || depth > 4 || out.length >= 100) return
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (out.length >= 100) break
    if (entry.name.startsWith('.')) continue
    const abs = join(currentDir, entry.name)
    if (entry.isDirectory()) {
      walkWechatDraftFiles(baseDir, abs, out, depth + 1)
      continue
    }
    if (!entry.isFile()) continue
    const ext = extname(entry.name).toLowerCase()
    if (!WECHAT_DRAFT_EXTENSIONS.includes(ext as (typeof WECHAT_DRAFT_EXTENSIONS)[number])) continue
    const st = statSync(abs)
    const title = extractMarkdownTitle(abs)
    out.push({
      path: relative(baseDir, abs).replace(/\\/g, '/'),
      name: entry.name,
      bytes: st.size,
      updatedAt: st.mtime.toISOString(),
      ...(title ? { title } : {}),
    })
  }
}

/**
 * 列出当前项目 `.scale/content/wechat/` 下的公众号草稿文件（仅读，不产生目录副作用）。
 */
export function listWechatDrafts(options: { projectDir: string; scaleDir?: string }): WechatDraftSummary[] {
  const absProject = requireProjectDir(options.projectDir)
  const baseDir = wechatDraftsRoot(absProject, options.scaleDir)
  if (!existsSync(baseDir)) return []
  const drafts: WechatDraftSummary[] = []
  walkWechatDraftFiles(baseDir, baseDir, drafts)
  return drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/**
 * 安全读取当前项目 `.scale/content/wechat/` 下的公众号草稿内容。
 */
export function readWechatDraftAction(options: {
  projectDir: string
  scaleDir?: string
  draftPath: string
}): WechatDraftContent {
  const absProject = requireProjectDir(options.projectDir)
  const { absPath, relNorm } = resolveSafeWechatDraftPath(absProject, options.draftPath, options.scaleDir)
  if (!existsSync(absPath) || !statSync(absPath).isFile()) {
    throw new Error(`公众号草稿不存在: ${relNorm}`)
  }
  const content = readFileSync(absPath, 'utf-8')
  const st = statSync(absPath)
  return {
    path: relNorm,
    name: basename(absPath),
    content,
    bytes: Buffer.byteLength(content, 'utf-8'),
    updatedAt: st.mtime.toISOString(),
  }
}

/**
 * 安全保存公众号草稿到当前项目 `.scale/content/wechat/`（严格拦截路径穿越与非法后缀）。
 */
export function saveWechatDraftAction(options: {
  projectDir: string
  scaleDir?: string
  draftPath: string
  content: string
}): { ok: true; path: string; bytes: number; updatedAt: string } {
  const absProject = requireProjectDir(options.projectDir)
  if (typeof options.content !== 'string') {
    throw new Error('content must be a string')
  }
  const { absPath, relNorm } = resolveSafeWechatDraftPath(absProject, options.draftPath, options.scaleDir)
  mkdirSync(resolve(absPath, '..'), { recursive: true })
  writeFileSync(absPath, options.content, 'utf-8')
  const st = statSync(absPath)
  return {
    ok: true,
    path: relNorm,
    bytes: Buffer.byteLength(options.content, 'utf-8'),
    updatedAt: st.mtime.toISOString(),
  }
}

/**
 * 安全删除当前项目 `.scale/content/wechat/` 下的单个草稿文件（禁止路径穿越）。
 */
export function deleteWechatDraftAction(options: {
  projectDir: string
  scaleDir?: string
  draftPath: string
}): { ok: true; deleted: boolean; path: string } {
  const absProject = requireProjectDir(options.projectDir)
  const { absPath, relNorm } = resolveSafeWechatDraftPath(absProject, options.draftPath, options.scaleDir)
  if (!existsSync(absPath)) {
    return { ok: true, deleted: false, path: relNorm }
  }
  rmSync(absPath, { force: true })
  return { ok: true, deleted: true, path: relNorm }
}

/**
 * 构建 Track 1 公众号（wewrite）结构化 Agent 执行提示词。
 */
export function buildWechatAgentPromptAction(options: BuildWechatAgentPromptOptions): ContentAgentPromptResult {
  if (!VALID_WECHAT_STAGES.includes(options.stage)) {
    throw new Error(`unsupported wechat stage: ${String(options.stage)}`)
  }
  const topic = typeof options.topic === 'string' ? options.topic.trim() : ''
  if (!topic) throw new Error('topic is required')

  const meta = WECHAT_STAGE_META[options.stage]
  const lines = [
    `请使用技能 \`${meta.skill}\` 执行微信公众号创作阶段【${meta.label}】。`,
    `- 主题/选题：${topic}`,
  ]
  if (options.audience?.trim()) lines.push(`- 目标读者：${options.audience.trim()}`)
  if (options.style?.trim()) lines.push(`- 风格调性：${options.style.trim()}`)
  if (options.referenceUrl?.trim()) lines.push(`- 参考资料：${options.referenceUrl.trim()}`)
  if (options.draftPath?.trim()) lines.push(`- 草稿输出路径：.scale/content/wechat/${options.draftPath.trim()}`)

  const checklist = [
    '仅在当前项目 .scale/content/wechat/ 目录读写草稿（task-dir-isolation）',
    '输出结构化标题、摘要、正文与配图建议',
  ]
  const constraints = [
    '严禁未经人工显式确认自动发布或推送公众号草稿箱（publish-explicit-opt-in）',
    '严禁在文案或产物中写入任何密钥或本地凭证',
  ]
  if (options.stage === 'publish' || options.stage === 'full') {
    checklist.push('发布前再次核对封面尺寸、排版兼容性与人工发布确认')
  }

  return {
    skill: meta.skill,
    stage: options.stage,
    prompt: `${lines.join('\n')}\n\n执行清单：\n- ${checklist.join('\n- ')}`,
    checklist,
    constraints,
  }
}

/**
 * 构建 Tracks 2–4（图像 / 视频 / 分镜 / 语音 / 音乐 / 导出）结构化 Agent 执行提示词。
 */
export function buildMediaAgentPromptAction(options: BuildMediaAgentPromptOptions): ContentAgentPromptResult {
  const promptText = typeof options.prompt === 'string' ? options.prompt.trim() : ''
  if (!promptText) throw new Error('prompt is required')

  const skillByTrack: Record<ContentTrack | 'export', string> = {
    image: 'scale-media',
    video: 'huashu-motion',
    storyboard: 'huashu-motion',
    speech: 'scale-media',
    music: 'scale-media',
    export: 'scale-media',
  }
  const skill = skillByTrack[options.track]
  if (!skill) throw new Error(`unsupported media track: ${String(options.track)}`)

  const lines = [
    `请使用技能 \`${skill}\` 执行四轨内容创作任务（track=${options.track}）。`,
    `- 创作指令：${promptText}`,
  ]
  if (options.style?.trim()) lines.push(`- 视觉/声音风格：${options.style.trim()}`)
  if (options.aspectRatio) lines.push(`- 画幅比例：${options.aspectRatio}`)
  if (options.durationSeconds !== undefined) lines.push(`- 目标时长：${options.durationSeconds} 秒`)
  if (options.templateId) lines.push(`- 分镜模板：${options.templateId}`)
  if (options.voice?.trim()) lines.push(`- 音色参数：${options.voice.trim()}`)
  if (options.lyrics?.trim()) lines.push(`- 歌词参考：${options.lyrics.trim()}`)

  const checklist = [
    '先执行成本预估（estimateContentCostAction）确认预估费用与审批门禁',
    '所有素材路径与任务状态隔离在当前项目目录内',
  ]
  const constraints = [
    '分镜文本必须遵守 STORYBOARD_LIMITS 白名单字体（如 sans-serif）与画布上限',
    '外部付费 Provider 缺省未配置密钥时严禁伪造外部调用结果',
  ]

  return {
    skill,
    stage: options.track,
    prompt: `${lines.join('\n')}\n\n执行清单：\n- ${checklist.join('\n- ')}`,
    checklist,
    constraints,
  }
}

function buildDefaultStoryboard(prompt: string, title?: string): Storyboard {
  const defaultFont = STORYBOARD_LIMITS.fontWhitelist.find(font => font === 'sans-serif') ?? 'sans-serif'
  const cleanTitle = (title?.trim() || prompt).slice(0, 80)
  return {
    schemaVersion: STORYBOARD_LIMITS.schemaVersion,
    title: cleanTitle,
    canvas: { width: 1280, height: 720, fps: 24, background: '#0f172a' },
    scenes: [
      {
        id: 'scene-1',
        durationMs: 3000,
        narrationText: prompt.slice(0, STORYBOARD_LIMITS.maxNarrationTextLength),
        elements: [
          {
            type: 'text',
            x: 'center',
            y: 320,
            content: prompt.slice(0, STORYBOARD_LIMITS.maxTextLength),
            fontFamily: defaultFont,
            fontSize: 36,
            color: '#f8fafc',
          },
        ],
      },
    ],
  }
}

function resolveStoryboardForTrack(options: {
  prompt?: string
  title?: string
  storyboard?: Storyboard
  templateId?: MediaTemplateId
  templateSlots?: TemplateSlotValues
}): Storyboard {
  if (options.storyboard) return options.storyboard
  if (options.templateId) {
    return assembleTemplate(
      options.templateId,
      options.templateSlots ?? {},
      options.title ? { title: options.title } : {},
    )
  }
  return buildDefaultStoryboard(options.prompt?.trim() || 'Untitled Storyboard', options.title)
}

/**
 * 基于一句话创作创意生成 4 镜结构化导演分镜规划（供前端可视编辑并一键转渲染）。
 */
export function buildDirectorStoryboardPlan(options: {
  idea: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  durationSeconds?: number
  style?: string
}): DirectorShotItem[] {
  const cleanIdea = options.idea.trim() || '核心产品价值演示'
  const totalSec = Math.max(8, Math.min(90, Math.round(options.durationSeconds ?? 20)))
  const perShot = Math.max(2, Math.round(totalSec / 4))
  const styleHint = options.style?.trim() ? `（${options.style.trim()}）` : ''
  const ratio = options.aspectRatio ?? '16:9'
  return [
    {
      id: 'shot-1',
      title: '1. 开场定调',
      shotType: 'establishing',
      cameraMove: 'zoom-in',
      durationSec: perShot,
      visualPrompt: `${ratio} 宽景开场，展示主题「${cleanIdea}」核心视觉锚点${styleHint}`,
      narration: `聚焦核心问题：${cleanIdea}`,
    },
    {
      id: 'shot-2',
      title: '2. 痛点与场景',
      shotType: 'medium',
      cameraMove: 'pan-left',
      durationSec: perShot,
      visualPrompt: `中景切换真实使用场景与对比反差${styleHint}`,
      narration: '传统流程耗时复杂，关键卡点往往被忽略。',
    },
    {
      id: 'shot-3',
      title: '3. 核心能力演示',
      shotType: 'demo',
      cameraMove: 'dolly',
      durationSec: perShot,
      visualPrompt: `特写关键界面与自动化执行过程，突出结果质感${styleHint}`,
      narration: `通过一站式工作流自动完成关键步骤，效率显著提升。`,
    },
    {
      id: 'shot-4',
      title: '4. 收束与行动',
      shotType: 'cta',
      cameraMove: 'static',
      durationSec: Math.max(2, totalSec - perShot * 3),
      visualPrompt: `简洁品牌收尾画面与核心标语落版${styleHint}`,
      narration: '立即开启标准化高质交付闭环。',
    },
  ]
}

/**
 * 将编辑后的导演分镜列表转换为符合 `STORYBOARD_LIMITS` 校验白名单的正式 `Storyboard`。
 */
export function convertDirectorShotsToStoryboard(
  shots: DirectorShotItem[],
  options: { title?: string; aspectRatio?: '16:9' | '9:16' | '1:1' } = {},
): Storyboard {
  const canvasDims = options.aspectRatio === '9:16'
    ? { width: 720, height: 1280 }
    : options.aspectRatio === '1:1'
      ? { width: 1080, height: 1080 }
      : { width: 1280, height: 720 }
  const defaultFont = STORYBOARD_LIMITS.fontWhitelist.find(font => font === 'sans-serif') ?? 'sans-serif'
  const validShots = shots.slice(0, STORYBOARD_LIMITS.maxScenes)
  let remainingMs: number = STORYBOARD_LIMITS.maxTotalDurationMs

  const scenes = validShots.map((shot, idx) => {
    const desiredMs = Math.max(1000, Math.min(STORYBOARD_LIMITS.maxDurationPerSceneMs, Math.round((shot.durationSec || 3) * 1000)))
    const durationMs = Math.max(1000, Math.min(desiredMs, remainingMs))
    remainingMs = Math.max(1000, remainingMs - durationMs)
    const headline = (shot.title || `镜头 ${idx + 1}`).slice(0, STORYBOARD_LIMITS.maxTextLength)
    const visual = (shot.visualPrompt || shot.title || 'Scene').slice(0, STORYBOARD_LIMITS.maxTextLength)
    return {
      id: `shot-${idx + 1}`,
      durationMs,
      narrationText: (shot.narration || visual).slice(0, STORYBOARD_LIMITS.maxNarrationTextLength),
      elements: [
        {
          type: 'text' as const,
          x: 'center' as const,
          y: Math.round(canvasDims.height * 0.38),
          content: headline,
          fontFamily: defaultFont,
          fontSize: 40,
          color: '#f8fafc',
        },
        {
          type: 'text' as const,
          x: 'center' as const,
          y: Math.round(canvasDims.height * 0.56),
          content: visual,
          fontFamily: defaultFont,
          fontSize: 24,
          color: '#cbd5e1',
        },
      ],
    }
  })

  return {
    schemaVersion: STORYBOARD_LIMITS.schemaVersion,
    title: (options.title?.trim() || validShots[0]?.title || 'Director Storyboard').slice(0, 80),
    canvas: { ...canvasDims, fps: 24, background: '#0f172a' },
    scenes: scenes.length > 0 ? scenes : buildDefaultStoryboard(options.title || 'Director Storyboard').scenes,
  }
}

/**
 * 估算四轨内容创作任务的成本（复用 `src/media` 静态价格表与 fail-closed 策略）。
 */
export function estimateContentCostAction(options: EstimateContentCostOptions): CostEstimate {
  if (options.track === 'music') {
    return {
      actionId: 'content.music',
      estimatedCny: null,
      breakdown: [
        {
          item: 'content.music',
          pricingKey: 'suno-api:music',
          unit: 'export',
          quantity: 1,
          unitPriceCny: null,
          subtotalCny: null,
        },
      ],
      reason: 'suno-api pricing is unconfirmed (fail-closed)',
    }
  }
  if (options.track === 'image') {
    return estimateCost('media.generate_image', {
      imageRequest: {
        providerId: options.providerId?.trim() || 'mock',
        prompt: options.prompt ?? '',
        size: options.size ?? '1024x1024',
      },
    })
  }
  if (options.track === 'video') {
    return estimateCost('media.generate_video', {
      videoRequest: {
        providerId: options.providerId?.trim() || 'mock-video',
        durationSeconds: options.durationSeconds ?? 5,
        prompt: options.prompt ?? '',
      },
    })
  }
  if (options.track === 'speech') {
    return estimateCost('media.generate_speech', {
      speechRequest: {
        providerId: options.providerId?.trim() || 'mock-speech',
        text: options.text ?? options.prompt ?? '',
      },
    })
  }
  if (options.track === 'storyboard') {
    return estimateCost('media.render_storyboard', {
      storyboard: resolveStoryboardForTrack(options),
    })
  }
  if (options.track === 'export') {
    const actionId = options.publish ? 'media.publish_prepare' : 'media.export'
    return estimateCost(actionId, { exportRequest: options.publish ? { publish: options.publish } : {} })
  }
  throw new Error(`unsupported track for cost estimate: ${String(options.track)}`)
}

function buildAssetPreviewMeta(job: MediaJob, projectId: string): ContentStudioJobPreview[] {
  return job.outputs.map(output => {
    const querySuffix = projectId !== 'default' ? `&project=${encodeURIComponent(projectId)}` : ''
    if (output.path.startsWith('assets/')) {
      const assetRef = `asset://${job.id}/${output.path}`
      return {
        assetId: output.id,
        kind: output.kind,
        path: output.path,
        bytes: output.bytes,
        assetRef,
        previewUrl: `/api/media/assets/content?ref=${encodeURIComponent(assetRef)}${querySuffix}`,
      }
    }
    return {
      assetId: output.id,
      kind: output.kind,
      path: output.path,
      bytes: output.bytes,
      assetRef: null,
      previewUrl: `/api/media/assets/content?taskId=${encodeURIComponent(job.id)}&path=${encodeURIComponent(output.path)}${querySuffix}`,
    }
  })
}

function readJobMeta(projectDir: string, projectId: string, job: MediaJob): { prompt?: string; providerId?: string } {
  const taskDir = join(resolve(projectDir), 'media', 'projects', projectId, 'tasks', job.id)
  const fileMap: Partial<Record<MediaJob['type'], string>> = {
    generate_image: job.input.imageRequestFile,
    generate_video: job.input.videoRequestFile,
    generate_speech: job.input.speechRequestFile,
    render: job.input.storyboardFile,
  }
  const rel = fileMap[job.type]
  if (!rel) return {}
  try {
    const parsed = JSON.parse(readFileSync(join(taskDir, rel), 'utf-8')) as Record<string, unknown>
    const prompt =
      typeof parsed.prompt === 'string'
        ? parsed.prompt
        : typeof parsed.text === 'string'
          ? parsed.text
          : typeof parsed.title === 'string'
            ? parsed.title
            : undefined
    const providerId = typeof parsed.providerId === 'string' ? parsed.providerId : undefined
    return { ...(prompt ? { prompt } : {}), ...(providerId ? { providerId } : {}) }
  } catch {
    return {}
  }
}

function trackForMediaJobType(type: MediaJob['type']): ContentTrack | 'export' {
  switch (type) {
    case 'generate_image': return 'image'
    case 'generate_video': return 'video'
    case 'generate_speech': return 'speech'
    case 'render': return 'storyboard'
    case 'export': return 'export'
  }
}

function toMediaJobView(projectDir: string, projectId: string, job: MediaJob): ContentStudioJobItem {
  const previews = buildAssetPreviewMeta(job, projectId)
  const meta = readJobMeta(projectDir, projectId, job)
  return {
    id: job.id,
    projectId: job.projectId,
    track: trackForMediaJobType(job.type),
    jobType: job.type,
    status: job.status,
    ...(meta.prompt ? { prompt: meta.prompt } : {}),
    ...(meta.providerId ? { providerId: meta.providerId } : {}),
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    ...(job.cost ? { cost: job.cost } : {}),
    ...(job.approval ? { approval: job.approval } : {}),
    previews,
    previewUrl: previews[0]?.previewUrl ?? null,
    ...(job.error ? { error: job.error } : {}),
  }
}

function toMusicJobView(record: MusicJobRecord): ContentStudioJobItem {
  return {
    id: record.id,
    projectId: record.projectId,
    track: 'music',
    jobType: 'generate_music',
    status: record.status,
    prompt: record.prompt,
    providerId: record.providerId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    cost: { estimatedCny: null, reservedCny: 0 },
    previews: [],
    previewUrl: null,
    musicMeta: record.sunoStatus,
  }
}

function listMusicJobs(projectDir: string, scaleDir?: string, projectId?: string): MusicJobRecord[] {
  const dir = musicJobsRoot(projectDir, scaleDir)
  if (!existsSync(dir)) return []
  const records: MusicJobRecord[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(dir, entry.name), 'utf-8')) as MusicJobRecord
      if (parsed.track !== 'music' || !parsed.id) continue
      if (projectId && parsed.projectId !== projectId) continue
      records.push(parsed)
    } catch {
      // skip corrupted music job snapshot
    }
  }
  return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function createMusicJobRecord(options: CreateContentJobOptions, projectDir: string, projectId: string): {
  musicJob: MusicJobRecord
  deduplicated: boolean
} {
  if (options.idempotencyKey) {
    const existing = listMusicJobs(projectDir, options.scaleDir, projectId).find(
      item => item.idempotencyKey === options.idempotencyKey,
    )
    if (existing) return { musicJob: existing, deduplicated: true }
  }

  const sunoConfig = SunoApiExperimentalProvider.validateConfig()
  const enabled = isSunoEnabled()
  const now = new Date().toISOString()
  const id = `music-${now.slice(0, 10)}-${randomUUID().slice(0, 8)}`
  const musicJob: MusicJobRecord = {
    id,
    schemaVersion: 1,
    projectId,
    track: 'music',
    status: enabled && sunoConfig.configured ? 'queued' : 'pending_configuration',
    prompt: options.prompt.trim(),
    ...(options.title?.trim() ? { title: options.title.trim() } : {}),
    ...(options.lyrics?.trim() ? { lyrics: options.lyrics.trim() } : {}),
    custom: options.custom === true,
    instrumental: options.instrumental === true,
    providerId: SUNO_API_ID,
    requestedBy: options.requestedBy ?? 'content-studio',
    ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
    createdAt: now,
    updatedAt: now,
    sunoStatus: {
      enabled,
      configured: sunoConfig.configured,
      message: sunoConfig.message,
      experimental: true,
    },
    cost: {
      estimatedCny: null,
      reason: enabled && sunoConfig.configured ? 'suno-api experimental job queued' : sunoConfig.message,
    },
  }

  const dir = musicJobsRoot(projectDir, options.scaleDir)
  mkdirSync(dir, { recursive: true })
  const targetPath = join(dir, `${id}.json`)
  const tmpPath = join(dir, `${id}.${randomUUID().slice(0, 8)}.tmp`)
  writeFileSync(tmpPath, JSON.stringify(musicJob, null, 2), 'utf-8')
  renameSync(tmpPath, targetPath)
  return { musicJob, deduplicated: false }
}

function buildMediaCreatePayload(options: CreateContentJobOptions, prompt: string): Parameters<typeof createJob>[0] {
  const base = {
    root: requireProjectDir(options.projectDir),
    projectId: parseProjectId(options.projectId),
    requestedBy: options.requestedBy ?? 'content-studio',
    idempotencyKey: options.idempotencyKey,
  }
  switch (options.track) {
    case 'image':
      return {
        ...base,
        type: 'generate_image',
        imageRequest: {
          prompt,
          size: options.size?.trim() || '1024x1024',
          providerId: options.providerId?.trim() || 'mock',
          ...(options.model?.trim() ? { model: options.model.trim() } : {}),
        },
      }
    case 'video':
      return {
        ...base,
        type: 'generate_video',
        videoRequest: {
          prompt,
          durationSeconds: options.durationSeconds ?? 5,
          aspectRatio: options.aspectRatio ?? '16:9',
          resolution: options.resolution ?? '720p',
          providerId: options.providerId?.trim() || 'mock-video',
          ...(options.model?.trim() ? { model: options.model.trim() } : {}),
        },
      }
    case 'speech':
      return {
        ...base,
        type: 'generate_speech',
        speechRequest: {
          text: prompt,
          providerId: options.providerId?.trim() || 'mock-speech',
          voice: options.voice?.trim() || 'alloy',
          format: options.format ?? 'mp3',
          ...(options.model?.trim() ? { model: options.model.trim() } : {}),
        },
      }
    case 'storyboard':
      return {
        ...base,
        type: 'render',
        storyboard: resolveStoryboardForTrack({
          prompt,
          title: options.title,
          storyboard: options.storyboard,
          templateId: options.templateId,
          templateSlots: options.templateSlots,
        }),
      }
    default:
      throw new Error(`unsupported media track: ${String(options.track)}`)
  }
}

const MAX_DIAGNOSTICS = 30
const diagnosticsRingBuffer: StudioDiagnosticEntry[] = []

/** 记录内容创作台运行时诊断事件（保留最近 30 条，不含明文凭据）。 */
export function recordStudioDiagnostic(entry: Omit<StudioDiagnosticEntry, 'id' | 'timestamp'>): StudioDiagnosticEntry {
  const full: StudioDiagnosticEntry = {
    id: `diag_${randomUUID().slice(0, 8)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  }
  diagnosticsRingBuffer.unshift(full)
  if (diagnosticsRingBuffer.length > MAX_DIAGNOSTICS) {
    diagnosticsRingBuffer.length = MAX_DIAGNOSTICS
  }
  return full
}

/** 获取最近的内容创作台诊断事件列表。 */
export function listStudioDiagnostics(): StudioDiagnosticEntry[] {
  return [...diagnosticsRingBuffer]
}

function buildEffectivePromptWithRefs(options: CreateContentJobOptions, prompt: string): string {
  const notes: string[] = []
  if (options.referenceImages && options.referenceImages.length > 0) {
    notes.push(`参考图 ${options.referenceImages.length} 张`)
  }
  if (options.firstFrameImage) notes.push('含首帧约束')
  if (options.lastFrameImage) notes.push('含尾帧约束')
  return notes.length > 0 ? `${prompt} [${notes.join(' · ')}]` : prompt
}

function runCompareModelJobs(
  options: CreateContentJobOptions,
  effectivePrompt: string,
  absProject: string,
  projectId: string,
): ContentStudioJobItem[] {
  const models = [...new Set((options.compareModels ?? []).map(m => m.trim()).filter(Boolean))].slice(0, 3)
  return models.map((model, idx) => {
    const created = createJob(buildMediaCreatePayload({
      ...options,
      model,
      ...(options.idempotencyKey ? { idempotencyKey: `${options.idempotencyKey}:m${idx}` } : {}),
    }, effectivePrompt))
    if (options.autoRun && created.job.status === 'created') {
      void runJob({ root: absProject, projectId, taskId: created.job.id, expectedStatus: 'created' }).catch(() => undefined)
    }
    return toMediaJobView(absProject, projectId, created.job)
  })
}

/**
 * 创建四轨内容创作任务（支持 `image` / `video` / `storyboard` / `speech` / `music` 以及多模型并行对比）。
 * - `storyboard` 默认采用 `STORYBOARD_LIMITS.fontWhitelist` 中的 `'sans-serif'`；
 * - `music` 持久化结构化 `.scale/content/music/*.json` 并记录 Suno 可用状态，未配置密钥时绝不伪造外部调用。
 */
export function createContentJobAction(options: CreateContentJobOptions): CreateContentJobResult {
  if (!VALID_TRACKS.includes(options.track)) {
    throw new Error(`unsupported track: ${String(options.track)}`)
  }
  const absProject = requireProjectDir(options.projectDir)
  const projectId = parseProjectId(options.projectId)
  const rawPrompt = typeof options.prompt === 'string' ? options.prompt.trim() : ''
  if (!rawPrompt) throw new Error('prompt is required')
  const prompt = buildEffectivePromptWithRefs(options, rawPrompt)

  if (options.track === 'music') {
    const { musicJob, deduplicated } = createMusicJobRecord(options, absProject, projectId)
    recordStudioDiagnostic({ scope: 'job', level: 'info', summary: `创建音乐任务 ${musicJob.id}`, detail: prompt.slice(0, 80) })
    return {
      track: 'music',
      deduplicated,
      job: toMusicJobView(musicJob),
      musicJob,
    }
  }

  if ((options.track === 'image' || options.track === 'video') && (options.compareModels?.length ?? 0) >= 2) {
    const jobs = runCompareModelJobs(options, prompt, absProject, projectId)
    recordStudioDiagnostic({ scope: 'job', level: 'info', summary: `多模型对比创建 ${jobs.length} 个任务`, detail: options.compareModels?.join(', ') })
    return { track: options.track, deduplicated: false, job: jobs[0], jobs }
  }

  const created = createJob(buildMediaCreatePayload(options, prompt))
  if (options.autoRun && created.job.status === 'created') {
    void runJob({ root: absProject, projectId, taskId: created.job.id, expectedStatus: 'created' }).catch(() => undefined)
  }
  recordStudioDiagnostic({ scope: 'job', level: 'info', summary: `创建 ${options.track} 任务 ${created.job.id}`, detail: options.model ?? options.providerId })
  return {
    track: options.track,
    deduplicated: created.deduplicated,
    job: toMediaJobView(absProject, projectId, created.job),
    mediaJob: created.job,
  }
}

/**
 * 审批或拒绝待确认的内容创作花费任务（复用 `src/media` 审批账本与状态机）。
 */
export function decideContentApprovalAction(options: DecideContentApprovalOptions): DecideJobApprovalResult {
  const absProject = requireProjectDir(options.projectDir)
  const projectId = parseProjectId(options.projectId)
  const approvalId = typeof options.approvalId === 'string' ? options.approvalId.trim() : ''
  if (!approvalId) throw new Error('approvalId is required')
  return decideJobApproval({
    root: absProject,
    projectId,
    approvalId,
    approve: options.approve,
    decidedBy: options.decidedBy?.trim() || 'content-studio',
    ...(options.reason?.trim() ? { reason: options.reason.trim() } : {}),
  })
}

/**
 * 基于已成功的分镜渲染任务创建多规格导出/发布打包任务。
 */
export function exportContentPackageAction(options: ExportContentPackageOptions): {
  job: ContentStudioJobItem
  mediaJob: MediaJob
  deduplicated: boolean
} {
  const absProject = requireProjectDir(options.projectDir)
  const projectId = parseProjectId(options.projectId)
  const sourceTaskId = typeof options.sourceTaskId === 'string' ? options.sourceTaskId.trim() : ''
  if (!sourceTaskId) throw new Error('sourceTaskId is required')

  const created = createJob({
    root: absProject,
    projectId,
    type: 'export',
    exportRequest: {
      sourceTaskId,
      ...(options.profiles ? { profiles: options.profiles } : {}),
      ...(options.coverAtSec !== undefined ? { coverAtSec: options.coverAtSec } : {}),
      ...(options.subtitles ? { subtitles: options.subtitles } : {}),
      ...(options.publish ? { publish: options.publish } : {}),
    },
    requestedBy: options.requestedBy ?? 'content-studio',
    idempotencyKey: options.idempotencyKey,
  })
  return {
    deduplicated: created.deduplicated,
    job: toMediaJobView(absProject, projectId, created.job),
    mediaJob: created.job,
  }
}

function collectSafeProviders(): ContentProviderInfo[] {
  return listProviders().map(provider => ({
    ...provider,
    enabled: provider.id === SUNO_API_ID ? isSunoEnabled() : provider.enabled,
    envHints: [...(PROVIDER_ENV_HINTS[provider.id] ?? [])],
  }))
}

/**
 * 采集四轨内容创作工坊的项目隔离全量快照（仅读，不读取或返回任何密钥明文）。
 */
export function collectContentStudioSnapshot(options: {
  projectDir: string
  scaleDir?: string
  projectId?: string
  homeDir?: string
}): ContentStudioSnapshot {
  const absProject = requireProjectDir(options.projectDir)
  const projectId = parseProjectId(options.projectId)
  const roots = skillRootsOf(absProject, options.scaleDir, options.homeDir)

  const wechatSkillIds = DEFAULT_SKILL_ROUTING_POLICY.domains.wechatContent?.recommendedSkills ?? []
  const wechatProbes = probeSkillSet(wechatSkillIds, roots)
  const installedSkills = wechatProbes.filter(item => item.installed)
  const missingSkills = wechatProbes.filter(item => !item.installed).map(item => item.id)

  const motionSkillIds = DEFAULT_SKILL_ROUTING_POLICY.domains.motionVideo?.recommendedSkills ?? []
  const motionSkills = probeSkillSet(motionSkillIds, roots)

  const mediaJobs = existsSync(absProject)
    ? listProjectJobs(absProject, projectId).map(job => toMediaJobView(absProject, projectId, job))
    : []
  const musicJobs = existsSync(absProject)
    ? listMusicJobs(absProject, options.scaleDir, projectId).map(toMusicJobView)
    : []
  const jobs = [...mediaJobs, ...musicJobs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const budgetRaw = projectBudgetSummary(absProject, projectId)
  const approvals = existsSync(absProject) ? listProjectApprovals(absProject, projectId) : []

  return {
    generatedAt: new Date().toISOString(),
    wechat: {
      installedSkills,
      missingSkills,
      totalSkills: wechatSkillIds.length,
      drafts: existsSync(absProject) ? listWechatDrafts({ projectDir: absProject, scaleDir: options.scaleDir }) : [],
    },
    motionSkills,
    providers: collectSafeProviders(),
    templates: listTemplates(),
    budget: {
      day: budgetRaw.day,
      budgetCny: budgetRaw.budgetCny,
      spentCny: budgetRaw.spentCny,
      remainingCny: Math.max(0, budgetRaw.budgetCny - budgetRaw.spentCny),
    },
    approvals,
    jobs,
    settings: getContentStudioSettingsSnapshot(options.homeDir),
    diagnostics: listStudioDiagnostics(),
    editorial: existsSync(absProject) ? collectEditorialSnapshot(absProject, options.scaleDir) : undefined,
  }
}
