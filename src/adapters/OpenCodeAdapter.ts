// SCALE Engine — OpenCode Adapter
// 生成 ~/.config/opencode/hooks.json + AGENTS.md + skills/
// OpenCode: https://github.com/opencode-ai/opencode

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'
import {
  buildOpenCodeMcpServerEntry,
  buildOpenCodeShieldPluginScript,
  type OpenCodeMcpServerEntry,
} from './AgentPluginManifest.js'

export class OpenCodeAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'opencode',
      displayName: 'OpenCode',
      settingsPath: '.config/opencode/hooks.json',
      knowledgeDocPath: 'AGENTS.md',
      skillsDir: '.config/opencode/skills',
      settingsShape: 'legacy-lowercase-hooks',
      settingsPathResolver: () => join(homedir(), '.config', 'opencode', 'hooks.json'),
      skillsDirResolver: () => join(homedir(), '.config', 'opencode', 'skills'),
    })
  }

  override isInstalled(): boolean {
    return existsSync(join(homedir(), '.config', 'opencode'))
  }

  /** 构建 OpenCode `opencode.json(c)` 使用的 `mcp.scale` 配置条目。 */
  buildMcpEntry(packageRoot: string): OpenCodeMcpServerEntry {
    return buildOpenCodeMcpServerEntry(packageRoot, this.scaleDir)
  }

  /** 构建 OpenCode 原生 Shield 插件脚本（`tool.execute.before` 拦截）。 */
  buildShieldPluginScript(packageRoot: string): string {
    return buildOpenCodeShieldPluginScript(packageRoot)
  }
}
