// SCALE Engine — Kiro IDE Adapter
// 生成 .kiro/settings.json + .kiro/rules/SCALE.md + .kiro/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class KiroAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'kiro',
      displayName: 'Kiro',
      settingsPath: '.kiro/settings.json',
      knowledgeDocPath: '.kiro/rules/SCALE.md',
      skillsDir: '.kiro/skills',
      extraDirs: ['.kiro/rules'],
      installedPaths: ['.kiro'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
