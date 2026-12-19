// SCALE Engine - Skill Installer
// Interactive skill installation with supply-chain safety gate and real execution.

import { execa } from 'execa'
import type { SkillDefinition, SkillRegistry } from './SkillRegistry.js'
import type { IEventBus } from '../core/eventBus.js'
import { logger } from '../core/logger.js'
import { parseCommandLine } from '../tools/SafeCommandRunner.js'
import { evaluateSkillInstallSafety } from './SkillRepository.js'
import type { SkillMarketClient } from './SkillMarketClient.js'
import type { SkillMarketItem } from '../shared/skillHubTypes.js'

export type InstallMethod = 'git-clone' | 'npm-install' | 'pip-install' | 'curl-download' | 'market-download' | 'manual'

export interface SkillInstallConfig {
  skillId: string
  method: InstallMethod
  sourceUrl: string
  targetPath?: string
  command?: string
  postInstall?: string[]
  verification?: string
  marketItem?: SkillMarketItem
  targetPlatformIds?: string[]
}

export interface InstallResult {
  skillId: string
  success: boolean
  installedAt?: number
  error?: string
  blocked?: boolean
  output?: string
}

export type SkillCommandRunner = (
  file: string,
  args: string[],
  options: { cwd?: string; timeoutMs: number },
) => Promise<{ exitCode: number; stdout: string; stderr: string }>

export interface SkillInstallerOptions {
  dryRun?: boolean
  cwd?: string
  timeoutMs?: number
  commandRunner?: SkillCommandRunner
  marketClient?: SkillMarketClient
}

export interface ISkillInstaller {
  checkAndPrompt(): Promise<SkillInstallConfig[]>
  install(config: SkillInstallConfig): Promise<InstallResult>
  batchInstall(configs: SkillInstallConfig[]): Promise<InstallResult[]>
  verify(skillId: string): Promise<boolean>
}

export class SkillInstaller implements ISkillInstaller {
  private registry: SkillRegistry
  private eventBus: IEventBus
  private skillDir: string
  private readonly dryRun: boolean
  private readonly cwd?: string
  private readonly timeoutMs: number
  private readonly commandRunner?: SkillCommandRunner
  private readonly marketClient?: SkillMarketClient

  private INSTALL_CONFIGS: Map<string, SkillInstallConfig> = new Map([
    ['agent-browser', { skillId: 'agent-browser', method: 'manual', sourceUrl: 'https://github.com/vercel-labs/agent-browser' }],
    ['mcp-chrome-devtools', { skillId: 'mcp-chrome-devtools', method: 'manual', sourceUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp' }],
    ['codex-cli', { skillId: 'codex-cli', method: 'manual', sourceUrl: 'https://github.com/openai/codex' }],
    ['gemini-cli', { skillId: 'gemini-cli', method: 'manual', sourceUrl: 'https://github.com/google-gemini/gemini-cli' }],
    ['opencode-cli', { skillId: 'opencode-cli', method: 'manual', sourceUrl: 'https://github.com/sst/opencode' }],
    ['cua', { skillId: 'cua', method: 'pip-install', sourceUrl: 'https://github.com/trycua/cua', command: 'scale setup --pack external-cli --apply --yes', verification: 'python -c "import cua"' }],
    ['fireworks-tech-graph', { skillId: 'fireworks-tech-graph', method: 'git-clone', sourceUrl: 'https://github.com/yizhiyanhua-ai/fireworks-tech-graph', targetPath: '~/.claude/skills/fireworks-tech-graph' }],
    ['excalidraw-diagram-generator', { skillId: 'excalidraw-diagram-generator', method: 'git-clone', sourceUrl: 'https://github.com/github/awesome-copilot', targetPath: '~/.claude/skills/excalidraw-diagram-generator', postInstall: ['cp -r skills/excalidraw-diagram-generator ~/.claude/skills/'] }],
    ['architecture-diagram-generator', { skillId: 'architecture-diagram-generator', method: 'git-clone', sourceUrl: 'https://github.com/Cocoon-AI/architecture-diagram-generator', targetPath: '~/.claude/skills/architecture-diagram-generator' }],
    ['impeccable', { skillId: 'impeccable', method: 'npm-install', sourceUrl: 'https://github.com/pbakaus/impeccable', command: 'npx -y impeccable skills install --yes', verification: 'npx -y impeccable skills check' }],
    ['taste-skill', { skillId: 'taste-skill', method: 'npm-install', sourceUrl: 'https://github.com/LeonxlnX/taste-skill', command: 'npx -y skills add LeonxlnX/taste-skill --yes', verification: 'npx -y skills list | grep taste-skill' }],
    ['liteparse', { skillId: 'liteparse', method: 'npm-install', sourceUrl: 'https://github.com/run-llama/llamaparse-agent-skills', command: 'npx -y skills add run-llama/llamaparse-agent-skills --skill liteparse --yes', verification: 'lit --version' }],
    ['d2-diagram', { skillId: 'd2-diagram', method: 'manual', sourceUrl: 'https://github.com/terrastruct/d2', command: 'Install D2 from https://d2lang.com, then verify with d2 --version', verification: 'd2 --version' }],
    ['opensquilla', { skillId: 'opensquilla', method: 'npm-install', sourceUrl: 'https://github.com/opensquilla/opensquilla', command: 'npx -y skills add opensquilla/opensquilla --yes', verification: 'npx -y skills list | grep opensquilla' }],
    ['hyperframes', { skillId: 'hyperframes', method: 'npm-install', sourceUrl: 'https://github.com/heygen-com/hyperframes', command: 'npm install -g @heygen/hyperframes' }],
    ['guizang-ppt-skill', { skillId: 'guizang-ppt-skill', method: 'git-clone', sourceUrl: 'https://github.com/op7418/guizang-ppt-skill', targetPath: '~/.claude/skills/guizang-ppt-skill' }],
    ['qiushi-skill', { skillId: 'qiushi-skill', method: 'npm-install', sourceUrl: 'https://github.com/HughYau/qiushi-skill', command: 'npx qiushi-skill install --target claude-code --scope user', verification: 'test -d ~/.claude/skills/qiushi-skill || test -f ~/.claude/skills/arming-thought/SKILL.md' }],
    ['pua', { skillId: 'pua', method: 'git-clone', sourceUrl: 'https://github.com/tanweai/pua', targetPath: '~/.claude/skills/pua' }],
    ['nuwa-skill', { skillId: 'nuwa-skill', method: 'git-clone', sourceUrl: 'https://github.com/alchaincyf/nuwa-skill', targetPath: '~/.claude/skills/nuwa-skill' }],
    ['agency-agents-zh', { skillId: 'agency-agents-zh', method: 'git-clone', sourceUrl: 'https://github.com/jnMetaCode/agency-agents-zh', targetPath: '~/.claude/skills/agency-agents-zh' }],
    ['opengame', { skillId: 'opengame', method: 'npm-install', sourceUrl: 'https://github.com/nexu-io/opengame/tree/skills', command: 'npx -y skills add https://github.com/nexu-io/opengame/tree/skills --skill opengame --yes', verification: 'npx -y skills list' }],
    ['reverse-engineer-anything', { skillId: 'reverse-engineer-anything', method: 'npm-install', sourceUrl: 'https://github.com/morluto/rea', command: 'npx -y skills add https://github.com/morluto/rea --skill reverse-engineer-anything --yes', verification: 'npx -y skills list' }],
  ])

  constructor(
    registry: SkillRegistry,
    eventBus: IEventBus,
    skillDir = '~/.claude/skills',
    options: SkillInstallerOptions = {},
  ) {
    this.registry = registry
    this.eventBus = eventBus
    this.skillDir = skillDir
    this.dryRun = options.dryRun ?? false
    this.cwd = options.cwd
    this.timeoutMs = options.timeoutMs ?? 60_000
    this.commandRunner = options.commandRunner
    this.marketClient = options.marketClient
  }

  async checkAndPrompt(): Promise<SkillInstallConfig[]> {
    const allSkills = this.registry.listAll()
    const notInstalled = allSkills.filter(s => !s.installed)
    const configs: SkillInstallConfig[] = []

    for (const skill of notInstalled) {
      const config = this.INSTALL_CONFIGS.get(skill.id)
      if (config) configs.push(config)
      else configs.push(this.generateDefaultConfig(skill))
    }

    if (configs.length > 0) {
      this.eventBus.emit('skills.install-prompt', { count: configs.length, skills: configs.map(c => c.skillId) })
    }

    return configs
  }

  async install(config: SkillInstallConfig): Promise<InstallResult> {
    this.eventBus.emit('skill.install-started', { skillId: config.skillId })
    const safety = evaluateSkillInstallSafety({
      sourceUrl: config.sourceUrl,
      installCommand: config.command,
    })
    if (safety.blocked) {
      const reason = `Blocked by skill install safety policy: ${safety.findings.filter(f => f.severity === 'block').map(f => f.rule).join(', ')}`
      this.eventBus.emit('skill.install-failed', { skillId: config.skillId, blocked: true, error: reason, findings: safety.findings })
      return { skillId: config.skillId, success: false, blocked: true, error: reason }
    }

    try {
      let lastOutput = ''
      switch (config.method) {
        case 'git-clone': lastOutput = await this.gitClone(config); break
        case 'npm-install': lastOutput = await this.npmInstall(config); break
        case 'pip-install': lastOutput = await this.pipInstall(config); break
        case 'market-download': lastOutput = await this.marketDownload(config); break
        case 'manual': lastOutput = `Manual install required: ${config.command || config.sourceUrl}`; break
        default: lastOutput = await this.executeCommand(config.command ?? ''); break
      }
      if (config.postInstall) for (const cmd of config.postInstall) lastOutput = await this.executeCommand(cmd)
      if (config.verification && config.method !== 'manual') await this.executeCommand(config.verification)
      this.registry.setInstalled(config.skillId, true)
      const result: InstallResult = { skillId: config.skillId, success: true, installedAt: Date.now(), output: lastOutput }
      this.eventBus.emit('skill.installed', result)
      return result
    } catch (error) {
      const result: InstallResult = { skillId: config.skillId, success: false, error: String(error) }
      this.eventBus.emit('skill.install-failed', result)
      return result
    }
  }

  async batchInstall(configs: SkillInstallConfig[]): Promise<InstallResult[]> {
    const results: InstallResult[] = []
    for (const config of configs) results.push(await this.install(config))
    return results
  }

  async verify(skillId: string): Promise<boolean> {
    const skill = this.registry.get(skillId)
    if (!skill) return false
    const config = this.INSTALL_CONFIGS.get(skillId)
    if (!config?.verification) return skill.installed
    try { await this.executeCommand(config.verification); return true } catch { return false }
  }

  private async gitClone(config: SkillInstallConfig): Promise<string> {
    const targetPath = config.targetPath || `${this.skillDir}/${config.skillId}`
    return await this.executeCommand(`git clone --depth 1 ${config.sourceUrl} ${targetPath}`)
  }

  private async npmInstall(config: SkillInstallConfig): Promise<string> {
    if (!config.command) throw new Error('npm-install requires command')
    return await this.executeCommand(config.command)
  }

  private async pipInstall(config: SkillInstallConfig): Promise<string> {
    if (!config.command) throw new Error('pip-install requires command')
    return await this.executeCommand(config.command)
  }

  private async marketDownload(config: SkillInstallConfig): Promise<string> {
    if (!this.marketClient) throw new Error('market-download requires SkillInstallerOptions.marketClient')
    if (!config.marketItem) throw new Error('market-download requires config.marketItem')
    const res = await this.marketClient.installFromMarket({
      item: config.marketItem,
      targetPlatformIds: config.targetPlatformIds ?? ['universal'],
      projectDir: this.cwd,
      overwrite: true,
    })
    if (!res.ok) {
      throw new Error(res.error || `Market install failed for ${config.skillId}`)
    }
    return `Installed ${res.slug} -> ${res.installedTargets.map(t => t.skillMdPath).join(', ')}`
  }

  private async executeCommand(cmd: string): Promise<string> {
    const trimmed = cmd.trim()
    if (!trimmed) return ''
    logger.info({ command: trimmed, dryRun: this.dryRun }, 'Executing install command')
    if (this.dryRun) {
      return `[dry-run] ${trimmed}`
    }
    const parsed = parseCommandLine(trimmed)
    const run = this.commandRunner
      ? await this.commandRunner(parsed.file, parsed.args, { cwd: this.cwd, timeoutMs: this.timeoutMs })
      : await execa(parsed.file, parsed.args, {
          cwd: this.cwd,
          timeout: this.timeoutMs,
          shell: false,
          windowsHide: true,
          reject: false,
        }).then(r => ({
          exitCode: r.exitCode ?? 1,
          stdout: r.stdout ?? '',
          stderr: r.stderr ?? '',
        }))

    if (run.exitCode !== 0) {
      const detail = (run.stderr || run.stdout || '').trim().slice(0, 300)
      throw new Error(`Command failed (exit=${run.exitCode}): ${trimmed}${detail ? ` — ${detail}` : ''}`)
    }
    return run.stdout.trim()
  }

  private generateDefaultConfig(skill: SkillDefinition): SkillInstallConfig {
    const source = skill.source || ''
    if (source.includes('github.com')) return { skillId: skill.id, method: 'git-clone', sourceUrl: source, targetPath: `${this.skillDir}/${skill.id}` }
    if (source.includes('npm')) return { skillId: skill.id, method: 'npm-install', sourceUrl: source, command: `npm install -g ${skill.id}` }
    return { skillId: skill.id, method: 'manual', sourceUrl: source }
  }
}
