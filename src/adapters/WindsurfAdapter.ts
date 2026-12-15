// SCALE Engine — Windsurf Adapter
// 生成 .windsurf/settings.json + .windsurf/rules.md + .windsurf/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class WindsurfAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'windsurf',
      displayName: 'Windsurf',
      settingsPath: '.windsurf/settings.json',
      knowledgeDocPath: '.windsurf/rules.md',
      skillsDir: '.windsurf/skills',
      installedPaths: ['.windsurf', '.windsurfrc'],
      settingsShape: 'scale-hooks',
    })
  }
}
