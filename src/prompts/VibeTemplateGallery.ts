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
    domain: tpl.domain ?? (tpl.kind === 'content' ? 'content' : 'specialist'),
    tags: tpl.tags ?? [...tpl.bestFor],
    estimatedTime: tpl.estimatedTime,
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

export const VISUAL_VIBE_TEMPLATES: VisualVibeTemplate[] = [
  ...getDefaultPromptCatalog().list('vibe').map(toVisualVibeTemplate),
  ...getDefaultPromptCatalog().list('content').map(toVisualVibeTemplate),
]

export const VISUAL_VIBE_PACKS: VisualVibePack[] = getDefaultPromptCatalog()
  .listPacks('vibe')
  .map(pack => ({
    id: pack.id,
    name: pack.name,
    description: pack.description,
    templateIds: pack.templateIds,
  }))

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
  if (found && (found.kind === 'vibe' || found.kind === 'content')) {
    return toVisualVibeTemplate(found)
  }
  return undefined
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
