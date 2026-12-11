// SCALE Engine — Doubao CLI / Code Agent Adapter
// 生成 .doubao/settings.json + .doubao/rules.md + .doubao/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class DoubaoAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'doubao',
      displayName: 'Doubao',
      settingsPath: '.doubao/settings.json',
      knowledgeDocPath: '.doubao/rules.md',
      skillsDir: '.doubao/skills',
      installedPaths: ['.doubao'],
      settingsShape: 'scale-hooks',
    })
  }
}
