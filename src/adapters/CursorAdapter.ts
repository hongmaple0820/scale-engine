// SCALE Engine — Cursor Adapter
// 生成 .cursor/settings.json + .cursorrules + .cursor/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class CursorAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'cursor',
      displayName: 'Cursor',
      settingsPath: '.cursor/settings.json',
      knowledgeDocPath: '.cursorrules',
      skillsDir: '.cursor/skills',
      installedPaths: ['.cursor'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
