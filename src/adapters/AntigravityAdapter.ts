// SCALE Engine - Antigravity Adapter

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { logger } from '../core/logger.js'
import type { AdapterConfig, InitResult, SettingsJson } from './ClaudeCodeAdapter.js'
import { renderAgentFullWorkflowGuidance } from './AgentKnowledgeDoc.js'
import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export interface AntigravityHookCommand {
  type: 'command'
  command: string
  timeout?: number
}

export interface AntigravityMatcherGroup {
  matcher: string
  hooks: AntigravityHookCommand[]
}

export interface AntigravityHookSet {
  SessionStart?: AntigravityHookCommand[]
  PreToolUse?: AntigravityMatcherGroup[]
  PostToolUse?: AntigravityMatcherGroup[]
  PreInvocation?: AntigravityHookCommand[]
  Stop?: AntigravityHookCommand[]
}

export type AntigravityHooksFile = Record<string, AntigravityHookSet>

const ANTIGRAVITY_HOOK_KEY = 'scale-engine-governance'

/**
 * 生成符合 Antigravity hooks.json 官方契约的钩子配置。
 * SessionStart / PreInvocation / Stop 为扁平数组；PreToolUse / PostToolUse 为 matcher + hooks 分组。
 */
export function buildAntigravityHooksPayload(
  commandForEvent: (event: 'SessionStart' | 'PreToolUse' | 'PostToolUse' | 'PreInvocation' | 'Stop') => string,
): AntigravityHookSet {
  return {
    SessionStart: [
      {
        type: 'command',
        command: commandForEvent('SessionStart'),
        timeout: 15,
      },
    ],
    PreToolUse: [
      {
        matcher: 'run_command|edit_file|write_file|mcp_agy-fast_fast_apply_edits',
        hooks: [
          {
            type: 'command',
            command: commandForEvent('PreToolUse'),
            timeout: 15,
          },
        ],
      },
    ],
    PostToolUse: [
      {
        matcher: 'edit_file|write_file|mcp_agy-fast_fast_apply_edits',
        hooks: [
          {
            type: 'command',
            command: commandForEvent('PostToolUse'),
            timeout: 20,
          },
        ],
      },
    ],
    PreInvocation: [
      {
        type: 'command',
        command: commandForEvent('PreInvocation'),
        timeout: 15,
      },
    ],
    Stop: [
      {
        type: 'command',
        command: commandForEvent('Stop'),
        timeout: 20,
      },
    ],
  }
}

export class AntigravityAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'antigravity',
      displayName: 'Antigravity',
      settingsPath: '.agents/hooks.json',
      knowledgeDocPath: '.agents/rules/SCALE.md',
      skillsDir: '.agents/skills',
      extraDirs: ['.agents/rules'],
      installedPaths: ['.agents/hooks.json', '.agents/rules'],
      settingsShape: 'qoder-hooks',
      notes: [
        'Antigravity workspace hooks are configured through .agents/hooks.json using SessionStart/PreToolUse/PostToolUse/PreInvocation/Stop.',
        'Antigravity guidance uses trigger: always_on in .agents/rules/SCALE.md and leaves shared AGENTS.md untouched.',
      ],
    })
  }

  /**
   * 兼容 IAgentAdapter 接口：返回标准 SettingsJson 结构，实际落盘使用 generateAntigravityHooksFile()。
   */
  override generateSettings(): SettingsJson {
    return {
      hooks: {
        PreToolUse: [
          {
            matcher: 'run_command|edit_file|write_file|mcp_agy-fast_fast_apply_edits',
            command: '',
            hooks: [
              {
                matcher: '',
                type: 'command',
                command: 'scale gate craftsmanship --event PreToolUse --hook-safe',
                timeout: 5,
              },
            ],
          },
        ],
        PostToolUse: [
          {
            matcher: 'edit_file|write_file|mcp_agy-fast_fast_apply_edits',
            command: '',
            hooks: [
              {
                matcher: '',
                type: 'command',
                command: 'scale gate craftsmanship --event PostToolUse --hook-safe',
                timeout: 8,
              },
            ],
          },
        ],
        Stop: [
          {
            matcher: '',
            command: '',
            hooks: [
              {
                matcher: '',
                type: 'command',
                command: 'scale gate craftsmanship --event Stop --hook-safe',
                timeout: 8,
              },
            ],
          },
        ],
      },
      permissions: { allow: ['scale:*'] },
    }
  }

  /**
   * 生成真实可被 Antigravity 识别的 hooks.json 对象（顶层为具名 hook key）。
   */
  generateAntigravityHooksFile(): AntigravityHooksFile {
    return {
      [ANTIGRAVITY_HOOK_KEY]: buildAntigravityHooksPayload(
        event => `scale gate craftsmanship --event ${event} --hook-safe`,
      ),
    }
  }

  /**
   * 幂等合并已有 .agents/hooks.json，不覆盖用户其他具名钩子。
   */
  mergeAntigravityHooks(existing: Record<string, unknown>): AntigravityHooksFile {
    const generated = this.generateAntigravityHooksFile()
    return {
      ...(existing as AntigravityHooksFile),
      [ANTIGRAVITY_HOOK_KEY]: generated[ANTIGRAVITY_HOOK_KEY],
    }
  }

  override generateKnowledgeDoc(projectName: string, techStack: string[] = []): string {
    const stackLine = techStack.length > 0
      ? `\n## Tech Stack\n${techStack.map(t => `- ${t}`).join('\n')}\n`
      : ''
    return `---
trigger: always_on
---
# ${projectName}

## SCALE Engine Integration (Antigravity)

- 本项目已启用 SCALE 工程规范与质量门禁（Antigravity 常驻规则）。
- 核心红线：忠实原型与用户需求（不擅自增减功能或多余 \`form-hint\` 小字）、简单与复用优先（先搜再写、二次复用即抽公共、禁止前端写死业务值）、全链路一致、中文有效注释（说明「为什么」与业务口径）、临时脚本只写 scratch 目录禁落仓库。
- 常用命令：\`scale standards scan\` / \`scale standards review\` / \`scale sync-global\` / \`scale doctor\`。
${stackLine}
${renderAgentFullWorkflowGuidance()}
`
  }

  override async init(config: AdapterConfig): Promise<InitResult> {
    this.projectDir = config.projectDir
    this.scaleDir = config.scaleDir ?? join(config.projectDir, '.scale')
    const created: string[] = []
    const skipped: string[] = []

    for (const dir of ['events', 'artifacts', 'rules', 'hooks', 'checkpoints']) {
      const fullDir = join(this.scaleDir, dir)
      if (!existsSync(fullDir)) {
        mkdirSync(fullDir, { recursive: true })
        created.push(fullDir)
      } else {
        skipped.push(fullDir)
      }
    }

    const settingsPath = this.getSettingsPath()
    mkdirSync(dirname(settingsPath), { recursive: true })
    if (existsSync(settingsPath)) {
      let existing: Record<string, unknown> = {}
      try {
        existing = JSON.parse(readFileSync(settingsPath, 'utf-8')) as Record<string, unknown>
      } catch {
        existing = {}
      }
      writeFileSync(settingsPath, JSON.stringify(this.mergeAntigravityHooks(existing), null, 2), 'utf-8')
      skipped.push(`${settingsPath} (merged)`)
    } else {
      writeFileSync(settingsPath, JSON.stringify(this.generateAntigravityHooksFile(), null, 2), 'utf-8')
      created.push(settingsPath)
    }

    for (const dir of [this.getSkillsDir(), ...(this.options.extraDirs ?? []).map(d => join(this.projectDir, d))]) {
      if (!existsSync(dir)) {
        mkdirSync(dir, { recursive: true })
        created.push(dir)
      } else {
        skipped.push(dir)
      }
    }

    const knowledgeDocPath = this.getKnowledgeDocPath()
    mkdirSync(dirname(knowledgeDocPath), { recursive: true })
    if (!existsSync(knowledgeDocPath)) {
      const projectName = config.projectDir.split(/[/\\]/).pop() ?? 'Project'
      writeFileSync(knowledgeDocPath, this.generateKnowledgeDoc(projectName), 'utf-8')
      created.push(knowledgeDocPath)
    } else {
      skipped.push(knowledgeDocPath)
    }

    const gitignorePath = join(this.scaleDir, '.gitignore')
    if (!existsSync(gitignorePath)) {
      writeFileSync(gitignorePath, '*.db\n*.db-journal\nevents/\ncheckpoints/\nevidence/\nstate/\nhooks/*.sh\n', 'utf-8')
      created.push(gitignorePath)
    }

    logger.info({ created: created.length, skipped: skipped.length }, 'SCALE init (antigravity) completed')

    return {
      settingsPath,
      knowledgeDocPath,
      scaleDir: this.scaleDir,
      created,
      skipped,
    }
  }
}
