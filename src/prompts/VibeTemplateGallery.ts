import type { PromptDomain } from './PhasePromptRegistry.js'
import {
  getDefaultPromptCatalog,
  type CatalogTemplate,
} from './PromptCatalog.js'

export type VisualVibeTemplatePhase =
  | 'product'
  | 'research'
  | 'design'
  | 'architecture'
  | 'implementation'
  | 'verification'

export interface VisualVibeTemplate {
  id: string
  title: string
  phase: VisualVibeTemplatePhase
  domain?: PromptDomain
  tags?: string[]
  estimatedTime?: string
  role: string
  scenario: string
  bestFor: string[]
  scaleWorkflow: string[]
  suggestedSkills: string[]
  suggestedTools: string[]
  outputs: string[]
  coachingQuestions: string[]
  methodologyReferences?: string[]
  copyPrompt: string
}

export interface VibeTemplateRenderContext {
  appName?: string
  scenario?: string
  userRole?: string
  cwd?: string
}

export interface VisualVibePack {
  id: string
  name: string
  description: string
  templateIds: string[]
}

const DEFAULT_CONTEXT: Required<Omit<VibeTemplateRenderContext, 'cwd'>> = {
  appName: '你的项目',
  scenario: '请描述本次要解决的问题、目标用户和期望产出',
  userRole: '项目负责人',
}

function toVisualVibeTemplate(tpl: CatalogTemplate): VisualVibeTemplate {
  const phase: VisualVibeTemplatePhase = (
    tpl.phase === 'product'
    || tpl.phase === 'research'
    || tpl.phase === 'design'
    || tpl.phase === 'architecture'
    || tpl.phase === 'implementation'
    || tpl.phase === 'verification'
  )
    ? tpl.phase
    : 'implementation'

  return {
    id: tpl.id,
    title: tpl.title,
    phase,
    role: tpl.role,
    scenario: tpl.scenario,
    bestFor: tpl.bestFor,
    scaleWorkflow: tpl.scaleWorkflow,
    suggestedSkills: tpl.suggestedSkills,
    suggestedTools: tpl.suggestedTools,
    outputs: tpl.outputs,
    coachingQuestions: tpl.coachingQuestions,
    ...(tpl.methodologyReferences ? { methodologyReferences: tpl.methodologyReferences } : {}),
    copyPrompt: tpl.body,
  }
}

const CONTENT_VIBE_TEMPLATES: VisualVibeTemplate[] = [
  {
    id: 'content-wechat-topic',
    title: '公众号爆款选题策划',
    phase: 'research',
    domain: 'content',
    tags: ['公众号', '选题', 'wewrite-topic', '爆款'],
    estimatedTime: '10-15 min',
    role: 'WeChat Content Strategist',
    scenario: '围绕目标受众与热点切入点生成高打开率公众号选题矩阵',
    bestFor: ['公众号选题', '爆款切入点', '受众洞察', '内容日历'],
    scaleWorkflow: ['explore', 'plan', 'verify'],
    suggestedSkills: ['wewrite-topic', 'wewrite'],
    suggestedTools: ['wewrite-topic', 'web-search'],
    outputs: ['.scale/content/wechat/topic-matrix.md'],
    coachingQuestions: [
      '这篇文章的核心目标读者是谁，他们在为什么痛点焦虑？',
      '准备用反常识观点、实操复盘还是案例拆解切入？',
    ],
    copyPrompt: `请作为资深公众号内容策略主编，为 {{appName}} 策划可落地的爆款选题方案。

选题方向：{{topic}}
目标受众：{{audience}}
切入角度：{{angle}}

请按 SCALE 工作流执行：
1. explore：拆解目标受众痛点、同类高阅读文章共性与传播触发点。
2. plan：输出 5 个差异化选题（含主副标题备选、情绪钩子、核心论据结构与配图方向）。
3. verify：逐条自检标题真实性，杜绝标题党与空洞套话，给出首推选题及落地大纲。

必须主动使用 skills/MCP/CLI：
- 优先调用 wewrite-topic / wewrite 技能完成选题矩阵与结构化输出，并将定稿写入 .scale/content/wechat/ 目录。

安全边界：
- 不允许编造虚假数据、虚构人物背书或绝对化违规宣传词。
- 不允许在未验证信源的情况下引用统计数字。

成功标准：
- 产出至少 5 个可直接开写的公众号选题及 3 段式大纲。
- 每个标题均具备明确受众、具体收益与可验证论据支撑。`,
  },
  {
    id: 'content-wechat-write-visual',
    title: '公众号深度写作与视觉排版',
    phase: 'implementation',
    domain: 'content',
    tags: ['公众号', '写作排版', 'wewrite-write', 'wewrite-visual'],
    estimatedTime: '20-30 min',
    role: 'Editorial Lead & Visual Editor',
    scenario: '完成公众号深度正文撰稿、金句提炼、配图槽位与微信排版渲染',
    bestFor: ['公众号写作', '排版美化', '审校发布'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['wewrite-write', 'wewrite-visual', 'wewrite-review'],
    suggestedTools: ['wewrite-write', 'wewrite-visual', 'wewrite-review'],
    outputs: ['.scale/content/wechat/article-draft.md'],
    coachingQuestions: [
      '文章希望采用克制专业、故事叙述还是清单教程语气？',
      '封面图与正文配图需要哪种统一视觉风格？',
    ],
    copyPrompt: `请作为公众号主笔与视觉排版编辑，完成 {{appName}} 的深度文章写作与视觉排版。

文章主题：{{topic}}
文风定位：{{style}}
草稿路径：{{draftPath}}

请按 SCALE 工作流执行：
1. explore：梳理核心论点、真实案例与读者阅读节奏断点。
2. plan：确定开篇钩子、小标题层级、信息卡片与配图插槽位置。
3. build：撰写完整 Markdown 正文，输出封面与正文配图提示词，并执行视觉排版建议。
4. verify：按 wewrite-review checklist 校验事实准确性、错别字与移动端断行体验。

必须主动使用 skills/MCP/CLI：
- 联动使用 wewrite-write、wewrite-visual 与 wewrite-review 技能，保存终稿到 {{draftPath}}。

安全边界：
- 不允许抄袭洗稿、堆砌废话套词或引入敏感违规内容。
- 不允许在草稿中写入任何密钥或内部私有配置路径。

成功标准：
- 产出结构清晰、可直接导入公众号草稿箱的 Markdown 完整成稿。
- 附带封面与插图生成提示词及排版审校通过结论。`,
  },
  {
    id: 'content-ai-image-prompt',
    title: 'AI 生图视觉提示词工程',
    phase: 'design',
    domain: 'content',
    tags: ['AI生图', '视觉设计', 'Midjourney', 'Flux'],
    estimatedTime: '5-10 min',
    role: 'Visual Concept Artist',
    scenario: '将业务场景转译为高精度构图、光影、材质与风格控制提示词',
    bestFor: ['产品主视觉', '公众号封面', 'UI 配图', '海报设计'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['impeccable', 'awesome-design-md'],
    suggestedTools: ['create_media_task', 'ContentStudioFacade'],
    outputs: ['.scale/content/image-prompts.md'],
    coachingQuestions: [
      '画面主体、视角景别和期望传递的情绪是什么？',
      '目标输出比例（16:9 / 1:1 / 9:16）与品牌主色调是什么？',
    ],
    copyPrompt: `请作为资深视觉概念设计师，为 {{appName}} 编写高精度 AI 生图提示词工程方案。

画面主题：{{subject}}
视觉风格：{{visualStyle}}
画幅比例：{{aspectRatio}}

请按 SCALE 工作流执行：
1. explore：明确构图主次、主体动作、材质细节与光影色温。
2. plan：设计正反提示词结构（Subject + Composition + Lighting + Palette + Camera/Render + Negative Prompt）。
3. build：输出可直接用于生图工具的中英文双语提示词及 3 组可控变体参数。
4. verify：检查画面是否存在文字乱码风险、畸变风险与风格冲突。

必须主动使用 skills/MCP/CLI：
- 结合 impeccable / awesome-design-md 视觉规范，并通过 Media 工坊执行生图验证。

安全边界：
- 不允许生成侵权品牌 Logo、未授权真人肖像或低俗暴力视觉元素。
- 不允许跳过画幅与负向约束直接输出模糊关键词堆砌。

成功标准：
- 产出包含构图、光影、配色与负向约束的完整生图提示词卡片。
- 可直接复制或派发给 Studio 图像轨生成高一致度样图。`,
  },
  {
    id: 'content-storyboard-motion-video',
    title: '分镜脚本与动态宣传片编排',
    phase: 'architecture',
    domain: 'content',
    tags: ['视频分镜', 'huashu-motion', '宣传片', '动效'],
    estimatedTime: '15-25 min',
    role: 'Motion Director & Storyboard Lead',
    scenario: '编排多镜头时间轴、旁白字幕、转场动效与 Remotion/Motion 视频规格',
    bestFor: ['产品发布片', '功能演示视频', '短视频分镜'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['huashu-motion', 'huashu-art-motion'],
    suggestedTools: ['huashu-motion', 'create_media_task'],
    outputs: ['.scale/content/storyboard.md'],
    coachingQuestions: [
      '成片总时长与目标投放渠道（横屏官网 / 竖屏短视频）是什么？',
      '前 3 秒必须抓住观众的核心画面或痛点句是什么？',
    ],
    copyPrompt: `请作为 Motion 导演与分镜架构师，为 {{productName}} 设计可执行分镜脚本与动态渲染规格。

产品名称：{{productName}}
目标时长：{{durationSec}} 秒
核心传达：{{keyMessage}}

请按 SCALE 工作流执行：
1. explore：拆解产品核心卖点、视觉资产与节奏转折点。
2. plan：按时间轴输出逐镜脚本（镜号、时长、画面描述、字幕文案、运镜动效、音效/BGM 提示）。
3. build：生成结构化 Storyboard JSON 与文字元素样式规范（统一 sans-serif 字体安全白名单）。
4. verify：核对总时长预算、字号可读性与每镜信息密度是否过载。

必须主动使用 skills/MCP/CLI：
- 优先调用 huashu-motion / huashu-art-motion 技能或 Studio 视频轨工具完成分镜渲染。

安全边界：
- 不允许出现超出画布边界的排版或不可控第三方字体依赖。
- 不允许未校对时间轴总和就直接进入渲染阶段。

成功标准：
- 产出完整逐镜脚本与可直接驱动渲染任务的 Storyboard 结构。
- 每镜时长、字幕与转场节奏严丝合缝。`,
  },
  {
    id: 'content-suno-music-lyrics',
    title: 'Suno 原创音乐词曲提示词',
    phase: 'implementation',
    domain: 'content',
    tags: ['Suno', '音乐词曲', 'BGM', '音频'],
    estimatedTime: '10-15 min',
    role: 'Music Producer & Lyricist',
    scenario: '生成适配 Suno 的流派标签、结构化歌词段落与配器情绪提示词',
    bestFor: ['产品主题曲', '视频配乐', '品牌 BGM'],
    scaleWorkflow: ['explore', 'plan', 'build', 'verify'],
    suggestedSkills: ['huashu-motion'],
    suggestedTools: ['ContentStudioFacade'],
    outputs: ['.scale/content/music-brief.md'],
    coachingQuestions: [
      '音乐用于人声主题曲还是纯器乐背景配乐（Instrumental）？',
      '期望的曲风流派、BPM 节奏感与情绪起伏是什么？',
    ],
    copyPrompt: `请作为音乐制作人与词曲作者，为 {{appName}} 创作适配 Suno 的音乐词曲提示词方案。

创作主题：{{theme}}
曲风流派：{{genre}}
情绪氛围：{{mood}}

请按 SCALE 工作流执行：
1. explore：确定使用场景、目标节奏（BPM）、主奏乐器与人声声线定位。
2. plan：设计 Style of Music 英文风格标签串（Genre + Tempo + Instruments + Vocal + Mix）与歌曲段落结构（[Intro]/[Verse]/[Chorus]/[Bridge]/[Outro]）。
3. build：输出完整可复制的 Style 标签与带结构标记的歌词/器乐脚本。
4. verify：检查标签字符长度限制、韵脚自然度以及与画面剪辑点的匹配度。

必须主动使用 skills/MCP/CLI：
- 结合 huashu-motion 与 Studio 音乐轨创建本地结构化任务草稿并跟踪状态。

安全边界：
- 不允许直接模仿或指定受版权保护的具体艺人姓名。
- 不允许在提示词或导出配置中暴露外部付费 API 密钥。

成功标准：
- 产出可直接在 Suno / Studio 音乐轨使用的 Style 标签与分段歌词脚本。
- 情绪起伏与目标场景契合且无版权敏感词。`,
  },
]

const CONTENT_VIBE_PACKS: VisualVibePack[] = [
  {
    id: 'content-creation-suite',
    name: '四轨内容创作全链路',
    description: '覆盖公众号选题/写作排版、AI 生图、视频分镜与 Suno 音乐词曲的内容创作套件。',
    templateIds: [
      'content-wechat-topic',
      'content-wechat-write-visual',
      'content-ai-image-prompt',
      'content-storyboard-motion-video',
      'content-suno-music-lyrics',
    ],
  },
]

export const VISUAL_VIBE_TEMPLATES: VisualVibeTemplate[] = [
  ...getDefaultPromptCatalog().list('vibe').map(toVisualVibeTemplate),
  ...CONTENT_VIBE_TEMPLATES,
]

export const VISUAL_VIBE_PACKS: VisualVibePack[] = [
  ...getDefaultPromptCatalog()
    .listPacks('vibe')
    .map(pack => ({
      id: pack.id,
      name: pack.name,
      description: pack.description,
      templateIds: pack.templateIds,
    })),
  ...CONTENT_VIBE_PACKS,
]

export function listVisualVibeTemplates(): VisualVibeTemplate[] {
  return VISUAL_VIBE_TEMPLATES.map(template => ({
    ...template,
    domain: template.domain ?? 'specialist',
    tags: template.tags ?? [...template.bestFor],
    estimatedTime: template.estimatedTime ?? '15-20 min',
  }))
}

export function listVisualVibePacks(): VisualVibePack[] {
  return [...VISUAL_VIBE_PACKS]
}

export function getVisualVibeTemplate(id: string): VisualVibeTemplate | undefined {
  const found = getDefaultPromptCatalog().get(id)
  if (found && found.kind === 'vibe') return toVisualVibeTemplate(found)
  return CONTENT_VIBE_TEMPLATES.find(template => template.id === id)
}

export function renderCopyablePromptCard(id: string, context: VibeTemplateRenderContext = {}): string {
  const template = getVisualVibeTemplate(id)
  if (!template) return ''
  const resolved = resolveContext(context)
  const catalogItem = getDefaultPromptCatalog().get(id)
  const prompt = catalogItem
    ? getDefaultPromptCatalog().render(id, {
        appName: resolved.appName,
        scenario: resolved.scenario,
        userRole: resolved.userRole,
        cwd: context.cwd,
      })
    : template.copyPrompt
        .replace(/\{\{appName\}\}/g, resolved.appName)
        .replace(/\{\{scenario\}\}/g, resolved.scenario)
        .replace(/\{\{userRole\}\}/g, resolved.userRole)
  return [
    `## ${template.title}`,
    '',
    `- ID: \`${template.id}\``,
    `- 角色: ${template.role}`,
    `- 场景: ${template.scenario}`,
    `- SCALE 阶段: ${template.scaleWorkflow.join(' -> ')}`,
    `- 推荐 Skills: ${template.suggestedSkills.join(', ')}`,
    `- 推荐工具: ${template.suggestedTools.join(', ')}`,
    `- 预期产物: ${template.outputs.join(', ')}`,
    ...(template.methodologyReferences?.length
      ? [`- 方法论依据: ${template.methodologyReferences.join('; ')}`]
      : []),
    '',
    '### 引导问题',
    ...template.coachingQuestions.map(question => `- ${question}`),
    '',
    '### 复制使用',
    '',
    '```text',
    prompt,
    '```',
    '',
  ].join('\n')
}

export function renderVisualVibeTemplateIndex(context: VibeTemplateRenderContext = {}): string {
  const resolved = resolveContext(context)
  const lines = [
    '# SCALE Vibe Coding 可视化提示词模板',
    '',
    `项目: ${resolved.appName}`,
    '',
    '这组模板把目标对齐、专业术语升维和 SCALE 的实证闭环合在一起：先对齐目标，再编排 skills/MCP/CLI，再产出可验证证据。',
    '',
    '## 使用方式',
    '',
    '- 查看模板: `scale vibe-index`',
    '- 复制单个模板: `scale vibe --template <template-id> --app "项目名"`',
    '- 保存到文件: `scale vibe --template <template-id> --output docs/prompts/<name>.md`',
    '',
    '## 组合包',
    '',
    '| Pack ID | 名称 | 说明 | 模板 |',
    '| --- | --- | --- | --- |',
  ]

  for (const pack of VISUAL_VIBE_PACKS) {
    lines.push(`| \`${pack.id}\` | ${pack.name} | ${pack.description} | ${pack.templateIds.map(id => `\`${id}\``).join(', ')} |`)
  }

  lines.push(
    '',
    '## 模板总览',
    '',
    '| Template ID | 标题 | 角色 | 阶段 | 推荐 Skills |',
    '| --- | --- | --- | --- | --- |',
  )

  for (const template of VISUAL_VIBE_TEMPLATES) {
    lines.push(`| \`${template.id}\` | ${template.title} | ${template.role} | ${template.phase} | ${template.suggestedSkills.join(', ')} |`)
  }

  lines.push('', '## 复制区', '')
  for (const template of VISUAL_VIBE_TEMPLATES) {
    lines.push(renderCopyablePromptCard(template.id, { ...resolved, cwd: context.cwd }))
  }
  return lines.join('\n')
}

function resolveContext(context: VibeTemplateRenderContext): Required<Omit<VibeTemplateRenderContext, 'cwd'>> {
  return {
    appName: context.appName?.trim() || DEFAULT_CONTEXT.appName,
    scenario: context.scenario?.trim() || DEFAULT_CONTEXT.scenario,
    userRole: context.userRole?.trim() || DEFAULT_CONTEXT.userRole,
  }
}
