// SCALE Engine — Trae IDE Adapter
// 生成 .trae/settings.json + TRAE.md + .trae/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class TraeAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'trae',
      displayName: 'Trae',
      settingsPath: '.trae/settings.json',
      knowledgeDocPath: 'TRAE.md',
      skillsDir: '.trae/skills',
      installedPaths: ['.trae'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
