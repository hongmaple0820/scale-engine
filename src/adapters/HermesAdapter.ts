// SCALE Engine — Hermes Adapter
// 生成 .hermes/settings.json + .hermes.md + .hermes/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class HermesAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'hermes',
      displayName: 'Hermes',
      settingsPath: '.hermes/settings.json',
      knowledgeDocPath: '.hermes.md',
      skillsDir: '.hermes/skills',
      installedPaths: ['.hermes'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
