// SCALE Engine — QCoder / Qwen Code Adapter
// 生成 .qwen/settings.json + QWEN.md + .qwen/skills/

import { GenericProjectAgentAdapter } from './GenericProjectAgentAdapter.js'

export class QCoderAdapter extends GenericProjectAgentAdapter {
  constructor() {
    super({
      agentType: 'qcoder',
      displayName: 'QCoder / Qwen Code',
      settingsPath: '.qwen/settings.json',
      knowledgeDocPath: 'QWEN.md',
      skillsDir: '.qwen/skills',
      installedPaths: ['.qwen'],
      settingsShape: 'legacy-lowercase-hooks',
    })
  }
}
