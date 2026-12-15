// SCALE Engine — Phase Prompt Registry (thin adapter over unified PromptCatalog)

import { join } from 'node:path'
import { readFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { getDefaultPromptCatalog, type CatalogTemplate } from './PromptCatalog.js'

// ============================================================================
// 提示词阶段定义
// ============================================================================

/** 提示词库所属三大垂直领域。 */
export type PromptDomain = 'engineering' | 'specialist' | 'content'

/** 6阶段开发流程 */
export type VibePhase =
  | 'idea'
  | 'research'
  | 'prd'
  | 'design'
  | 'agents'
  | 'build'

export type UserLevel = 'vibe-coder' | 'developer' | 'intermediate'

/** 从提示词正文自动提取占位符变量名（支持 `{{var}}` 与 `{PascalVar}`）。 */
export function extractPromptVariables(template: string): string[] {
  const vars: string[] = []
  const seen = new Set<string>()
  const pattern = /\{\{([a-zA-Z0-9_.-]+)\}\}|\{([A-Z][a-zA-Z0-9_.-]+)\}/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(template))) {
    const key = (match[1] ?? match[2] ?? '').trim()
    if (key && !seen.has(key)) {
      seen.add(key)
      vars.push(key)
    }
  }
  return vars
}

/** 提示词模板元信息 */
export interface PromptTemplate {
  id: string
  phase: VibePhase
  name: string
  description: string
  estimatedTime: string  // 预估时间
  userLevels: UserLevel[]  // 适用用户
  dependencies: VibePhase[]  // 前置阶段
  outputFile?: string  // 输出文件名
  domain?: PromptDomain
  tags?: string[]
  suggestedSkills?: string[]
  variables?: string[]
  template: string  // 提示词模板内容
}

export interface PromptPack {
  id: string
  name: string
  description: string
  phases: VibePhase[]
  templates: PromptTemplate[]
}

function toPhaseTemplate(tpl: CatalogTemplate): PromptTemplate {
  return {
    id: tpl.id,
    phase: tpl.phase as VibePhase,
    name: tpl.title,
    description: tpl.scenario,
    estimatedTime: tpl.estimatedTime,
    userLevels: tpl.userLevels,
    dependencies: tpl.dependencies as VibePhase[],
    ...(tpl.outputFile !== undefined ? { outputFile: tpl.outputFile } : {}),
    template: tpl.body,
  }
}

const BUILTIN_PROMPTS: PromptTemplate[] = getDefaultPromptCatalog()
  .list('phase')
  .map(toPhaseTemplate)

const BUILTIN_PACKS: PromptPack[] = [
  {
    id: 'full-mvp',
    name: '完整 MVP 工作流',
    description: '从想法到 MVP 的完整 6 阶段流程',
    phases: ['idea', 'research', 'prd', 'design', 'agents', 'build'],
    templates: BUILTIN_PROMPTS,
  },
  {
    id: 'quick-prototype',
    name: '快速原型',
    description: '跳过研究，直接进入 PRD → Build',
    phases: ['prd', 'agents', 'build'],
    templates: BUILTIN_PROMPTS.filter(t => ['prd', 'agents', 'build'].includes(t.phase)),
  },
  {
    id: 'developer-path',
    name: '开发者路径',
    description: '适合有经验的开发者，跳过入门阶段',
    phases: ['research', 'prd', 'design', 'agents', 'build'],
    templates: BUILTIN_PROMPTS.filter(t => t.phase !== 'idea'),
  },
  {
    id: 'vibe-coder-path',
    name: 'Vibe Coder 路径',
    description: '面向初学者，完整引导流程',
    phases: ['idea', 'prd', 'agents', 'build'],
    templates: BUILTIN_PROMPTS.filter(t => ['idea', 'prd', 'agents', 'build'].includes(t.phase)),
  },
]

export class PhasePromptRegistry {
  private prompts = new Map<string, PromptTemplate>()
  private packs = new Map<string, PromptPack>()
  private projectDir: string

  constructor(projectDir: string = process.cwd()) {
    this.projectDir = projectDir
    this.loadBuiltin()
    this.loadCustom()
  }

  private loadBuiltin(): void {
    for (const prompt of BUILTIN_PROMPTS) {
      this.prompts.set(prompt.id, {
        ...prompt,
        domain: prompt.domain ?? 'engineering',
        tags: prompt.tags ?? ['工程全周期', prompt.phase],
        suggestedSkills: prompt.suggestedSkills ?? ['planning', 'verification'],
        variables: extractPromptVariables(prompt.template),
      })
    }
    for (const pack of BUILTIN_PACKS) {
      this.packs.set(pack.id, pack)
    }
  }

  private loadCustom(): void {
    this.loadPromptsFromDir(join(this.projectDir, '.scale', 'prompts'), 'project')
    this.loadPromptsFromDir(join(homedir(), '.claude', 'prompts'), 'global')
  }

  private loadPromptsFromDir(dir: string, source: 'project' | 'global'): void {
    if (!existsSync(dir)) return
    try {
      const files = readdirSync(dir).filter(f => f.endsWith('.md'))
      for (const file of files) {
        try {
          const content = readFileSync(join(dir, file), 'utf-8')
          const id = `${source}:${file.replace(/\.md$/, '')}`
          const nameMatch = content.match(/^#\s+(.+)$/m)
          this.prompts.set(id, {
            id,
            phase: 'build',
            name: nameMatch?.[1] ?? file.replace(/\.md$/, ''),
            description: `Custom prompt from ${source}: ${file}`,
            estimatedTime: 'varies',
            userLevels: ['vibe-coder', 'developer', 'intermediate'],
            dependencies: [],
            domain: 'engineering',
            tags: ['custom', source],
            suggestedSkills: [],
            variables: extractPromptVariables(content),
            template: content,
          })
        } catch {
          // skip unreadable file
        }
      }
    } catch {
      // skip unreadable dir
    }
  }

  getPrompt(id: string): PromptTemplate | undefined {
    return this.prompts.get(id)
  }

  getPromptByPhase(phase: VibePhase): PromptTemplate[] {
    return BUILTIN_PROMPTS.filter(p => p.phase === phase)
  }

  getPack(id: string): PromptPack | undefined {
    return this.packs.get(id)
  }

  listPrompts(): PromptTemplate[] {
    return Array.from(this.prompts.values())
  }

  listPacks(): PromptPack[] {
    return Array.from(this.packs.values())
  }

  getNextPrompt(currentPhase: VibePhase): PromptTemplate | undefined {
    const phaseOrder: VibePhase[] = ['idea', 'research', 'prd', 'design', 'agents', 'build']
    const currentIndex = phaseOrder.indexOf(currentPhase)
    if (currentIndex === -1 || currentIndex === phaseOrder.length - 1) return undefined
    const nextPhase = phaseOrder[currentIndex + 1]
    return this.getPromptByPhase(nextPhase)[0]
  }

  generatePrompt(
    promptId: string,
    context: {
      appName?: string
      userLevel?: UserLevel
      previousOutputs?: Record<VibePhase, string>
    },
  ): string {
    const prompt = this.prompts.get(promptId)
    if (!prompt) return ''

    const catalog = getDefaultPromptCatalog()
    let template = catalog.get(promptId)
      ? catalog.render(promptId, { appName: context.appName, cwd: this.projectDir })
      : prompt.template

    if (context.appName) {
      template = template.replace(/\{AppName\}/g, context.appName)
    }

    if (prompt.dependencies.length > 0 && context.previousOutputs) {
      const deps = prompt.dependencies
        .map(phase => context.previousOutputs?.[phase])
        .filter(Boolean)
        .join('\n\n')
      if (deps) {
        template = `\`\`\`前置阶段输出\`\`\`\n${deps}\n\n---\n\n${template}`
      }
    }

    return template
  }

  exportPrompt(promptId: string, outputPath: string): void {
    const prompt = this.prompts.get(promptId)
    if (!prompt) return
    const dir = join(outputPath, '..')
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
    writeFileSync(outputPath, prompt.template, 'utf-8')
  }

  generateIndexMd(): string {
    const lines = [
      '# SCALE Engine 提示词模板库\n\n',
      '> 基于 pstack 紧凑合约的阶段提示词\n\n',
      '## 可用提示词组合包\n\n',
    ]

    for (const pack of this.listPacks()) {
      lines.push(`### ${pack.name}\n\n`)
      lines.push(`**描述:** ${pack.description}\n\n`)
      lines.push(`**阶段:** ${pack.phases.join(' → ')}\n\n`)
      lines.push(`**使用:** \`scale vibe --pack ${pack.id}\`\n\n`)
    }

    lines.push('## 单阶段提示词\n\n')
    for (const prompt of this.listPrompts()) {
      lines.push(`| ${prompt.phase} | ${prompt.name} | ${prompt.estimatedTime} | \`scale vibe --phase ${prompt.phase}\` |\n`)
    }

    return lines.join('')
  }
}

export { BUILTIN_PROMPTS, BUILTIN_PACKS }
export type { PromptTemplate as PhasePromptTemplate }
