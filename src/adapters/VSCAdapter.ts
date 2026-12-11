// SCALE Engine — Visual Studio Code (VSC) Adapter
// 生成 .vscode/scale.json + VSC.md + .vscode/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class VSCAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'vsc',
      displayName: 'VSC',
      settingsPath: '.vscode/scale.json',
      knowledgeDocPath: 'VSC.md',
      skillsDir: '.vscode/skills',
      installedPaths: ['.vscode/scale.json'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
