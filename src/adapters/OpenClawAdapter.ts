// SCALE Engine — OpenClaw Adapter
// 生成 .openclaw/settings.json + AGENTS.md + .openclaw/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class OpenClawAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'openclaw',
      displayName: 'OpenClaw',
      settingsPath: '.openclaw/settings.json',
      knowledgeDocPath: 'AGENTS.md',
      skillsDir: '.openclaw/skills',
      installedPaths: ['.openclaw'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
