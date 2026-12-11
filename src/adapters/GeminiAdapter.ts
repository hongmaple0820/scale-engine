// SCALE Engine — Gemini CLI Adapter
// 生成 .gemini/settings.json + GEMINI.md + .gemini/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class GeminiAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'gemini',
      displayName: 'Gemini',
      settingsPath: '.gemini/settings.json',
      knowledgeDocPath: 'GEMINI.md',
      skillsDir: '.gemini/skills',
      installedPaths: ['.gemini'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
