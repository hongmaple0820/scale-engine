// SCALE Engine — WorkBuddy Adapter
// 生成 .workbuddy/settings.json + WORKBUDDY.md + .workbuddy/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'
import { buildMcpJsonPayload, type ScaleMcpServerEntry } from './AgentPluginManifest.js'

export class WorkBuddyAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'workbuddy',
      displayName: 'WorkBuddy',
      settingsPath: '.workbuddy/settings.json',
      knowledgeDocPath: 'WORKBUDDY.md',
      skillsDir: '.workbuddy/skills',
      installedPaths: ['.workbuddy'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }

  /** Build `.mcp.json` / WorkBuddy MCP server configuration block */
  buildMcpConfig(packageRoot: string): { mcpServers: Record<string, ScaleMcpServerEntry> } {
    return buildMcpJsonPayload(packageRoot, this.scaleDir)
  }
}
