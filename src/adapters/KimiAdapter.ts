// SCALE Engine — Kimi CLI / Code Agent Adapter
// 生成 .kimi/settings.json + .kimi/rules.md + .kimi/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class KimiAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'kimi',
      displayName: 'Kimi',
      settingsPath: '.kimi/settings.json',
      knowledgeDocPath: '.kimi/rules.md',
      skillsDir: '.kimi/skills',
      installedPaths: ['.kimi'],
      settingsShape: 'scale-hooks',
    })
  }
}
