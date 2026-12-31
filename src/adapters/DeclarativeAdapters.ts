// SCALE Engine — Declarative Project Agent Adapters (Phase 2 Convergence)
// 将 16 个纯配置壳 Adapter 收敛到单一声明式注册表，100% 保留具名类导出与类型签名兼容性。

import type { IAgentAdapter } from './ClaudeCodeAdapter.js'
import {
  GenericProjectAgentAdapter,
  type GenericProjectAgentOptions,
} from './GenericProjectAgentAdapter.js'
import { buildMcpJsonPayload, type ScaleMcpServerEntry } from './AgentPluginManifest.js'

export type DeclarativeAgentPlatform =
  | 'cline'
  | 'cursor'
  | 'doubao'
  | 'gemini'
  | 'hermes'
  | 'jcode'
  | 'kilocode'
  | 'kimi'
  | 'kiro'
  | 'openclaw'
  | 'qcoder'
  | 'qoder'
  | 'trae'
  | 'vsc'
  | 'warp'
  | 'windsurf'
  | 'workbuddy'

export const DECLARATIVE_ADAPTER_SPECS: Record<DeclarativeAgentPlatform, GenericProjectAgentOptions> = {
  cline: {
    agentType: 'cline',
    displayName: 'Cline',
    settingsPath: '.cline/settings.json',
    knowledgeDocPath: '.clinerules/SCALE.md',
    skillsDir: '.cline/skills',
    extraDirs: ['.clinerules'],
    installedPaths: ['.cline/settings.json', '.clinerules'],
    notes: [
      'Cline project guidance is kept in .clinerules so it can coexist with user-owned AGENTS.md files.',
      'Use SCALE verification evidence before accepting Cline-generated completion claims.',
    ],
  },
  cursor: {
    agentType: 'cursor',
    displayName: 'Cursor',
    settingsPath: '.cursor/settings.json',
    knowledgeDocPath: '.cursorrules',
    skillsDir: '.cursor/skills',
    installedPaths: ['.cursor'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  doubao: {
    agentType: 'doubao',
    displayName: 'Doubao',
    settingsPath: '.doubao/settings.json',
    knowledgeDocPath: '.doubao/rules.md',
    skillsDir: '.doubao/skills',
    installedPaths: ['.doubao'],
    settingsShape: 'scale-hooks',
  },
  gemini: {
    agentType: 'gemini',
    displayName: 'Gemini',
    settingsPath: '.gemini/settings.json',
    knowledgeDocPath: 'GEMINI.md',
    skillsDir: '.gemini/skills',
    installedPaths: ['.gemini'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  hermes: {
    agentType: 'hermes',
    displayName: 'Hermes',
    settingsPath: '.hermes/settings.json',
    knowledgeDocPath: '.hermes.md',
    skillsDir: '.hermes/skills',
    installedPaths: ['.hermes'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  jcode: {
    agentType: 'jcode',
    displayName: 'JCode',
    settingsPath: '.jcode/settings.json',
    knowledgeDocPath: 'JCODE.md',
    skillsDir: '.jcode/skills',
    installedPaths: ['.jcode/settings.json', 'JCODE.md'],
    notes: [
      'JCode is treated as a project-local agent surface because no stable public hook contract is assumed.',
      'The adapter records SCALE rules and conservative command boundaries without claiming native hook execution.',
    ],
  },
  kilocode: {
    agentType: 'kilocode',
    displayName: 'Kilo Code',
    settingsPath: '.kilocode/settings.json',
    knowledgeDocPath: 'AGENTS.md',
    skillsDir: '.kilocode/skills',
    extraDirs: ['.kilocode/rules'],
    installedPaths: ['.kilocode/settings.json', 'AGENTS.md'],
    notes: [
      'Kilo Code can read AGENTS.md style project instructions; SCALE creates it only when absent.',
      'Platform-local metadata is kept under .kilocode/ to avoid overwriting unrelated agent configuration.',
    ],
  },
  kimi: {
    agentType: 'kimi',
    displayName: 'Kimi',
    settingsPath: '.kimi/settings.json',
    knowledgeDocPath: '.kimi/rules.md',
    skillsDir: '.kimi/skills',
    installedPaths: ['.kimi'],
    settingsShape: 'scale-hooks',
  },
  kiro: {
    agentType: 'kiro',
    displayName: 'Kiro',
    settingsPath: '.kiro/settings.json',
    knowledgeDocPath: '.kiro/rules/SCALE.md',
    skillsDir: '.kiro/skills',
    extraDirs: ['.kiro/rules'],
    installedPaths: ['.kiro'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  openclaw: {
    agentType: 'openclaw',
    displayName: 'OpenClaw',
    settingsPath: '.openclaw/settings.json',
    knowledgeDocPath: 'AGENTS.md',
    skillsDir: '.openclaw/skills',
    installedPaths: ['.openclaw'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  qcoder: {
    agentType: 'qcoder',
    displayName: 'QCoder / Qwen Code',
    settingsPath: '.qwen/settings.json',
    knowledgeDocPath: 'QWEN.md',
    skillsDir: '.qwen/skills',
    installedPaths: ['.qwen'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  qoder: {
    agentType: 'qoder',
    displayName: 'Qoder',
    settingsPath: '.qoder/settings.json',
    knowledgeDocPath: '.qoder/rules/SCALE.md',
    skillsDir: '.qoder/skills',
    extraDirs: ['.qoder/rules'],
    installedPaths: ['.qoder/settings.json', '.qoder/rules'],
    settingsShape: 'qoder-hooks',
    notes: [
      'Qoder rules are kept under .qoder/rules for project-scoped guidance.',
      'Qoder hook entries use PreToolUse, PostToolUse, and Stop style sections.',
    ],
  },
  trae: {
    agentType: 'trae',
    displayName: 'Trae',
    settingsPath: '.trae/settings.json',
    knowledgeDocPath: 'TRAE.md',
    skillsDir: '.trae/skills',
    installedPaths: ['.trae'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  vsc: {
    agentType: 'vsc',
    displayName: 'VSC',
    settingsPath: '.vscode/scale.json',
    knowledgeDocPath: 'VSC.md',
    skillsDir: '.vscode/skills',
    installedPaths: ['.vscode/scale.json'],
    settingsShape: 'legacy-lowercase-hooks',
  },
  warp: {
    agentType: 'warp',
    displayName: 'Warp',
    settingsPath: '.warp/settings.json',
    knowledgeDocPath: 'AGENTS.md',
    skillsDir: '.warp/skills',
    extraDirs: ['.warp/rules'],
    installedPaths: ['.warp/settings.json', '.warp/rules'],
    notes: [
      'Warp reads project-level AGENTS.md and .warp/rules guidance cleanly without clobbering user terminal profiles.',
      'Project-local SCALE metadata stays isolated under .warp/ for zero global terminal pollution.',
    ],
  },
  windsurf: {
    agentType: 'windsurf',
    displayName: 'Windsurf',
    settingsPath: '.windsurf/settings.json',
    knowledgeDocPath: '.windsurf/rules.md',
    skillsDir: '.windsurf/skills',
    installedPaths: ['.windsurf', '.windsurfrc'],
    settingsShape: 'scale-hooks',
  },
  workbuddy: {
    agentType: 'workbuddy',
    displayName: 'WorkBuddy',
    settingsPath: '.workbuddy/settings.json',
    knowledgeDocPath: 'WORKBUDDY.md',
    skillsDir: '.workbuddy/skills',
    installedPaths: ['.workbuddy'],
    settingsShape: 'legacy-lowercase-hooks',
  },
}

export class ClineAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.cline) }
}

export class CursorAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.cursor) }
}

export class DoubaoAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.doubao) }
}

export class GeminiAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.gemini) }
}

export class HermesAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.hermes) }
}

export class JCodeAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.jcode) }
}

export class KiloCodeAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.kilocode) }
}

export class KimiAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.kimi) }
}

export class KiroAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.kiro) }
}

export class OpenClawAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.openclaw) }
}

export class QCoderAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.qcoder) }
}

export class QoderAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.qoder) }
}

export class TraeAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.trae) }
}

export class VSCAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.vsc) }
}

export class WarpAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.warp) }
}

export class WindsurfAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.windsurf) }
}

export class WorkBuddyAdapter extends GenericProjectAgentAdapter {
  constructor() { super(DECLARATIVE_ADAPTER_SPECS.workbuddy) }

  /** Build `.mcp.json` / WorkBuddy MCP server configuration block */
  buildMcpConfig(packageRoot: string): { mcpServers: Record<string, ScaleMcpServerEntry> } {
    return buildMcpJsonPayload(packageRoot, this.scaleDir)
  }
}

export const DECLARATIVE_ADAPTER_MAP: Record<DeclarativeAgentPlatform, new () => IAgentAdapter> = {
  cline: ClineAdapter,
  cursor: CursorAdapter,
  doubao: DoubaoAdapter,
  gemini: GeminiAdapter,
  hermes: HermesAdapter,
  jcode: JCodeAdapter,
  kilocode: KiloCodeAdapter,
  kimi: KimiAdapter,
  kiro: KiroAdapter,
  openclaw: OpenClawAdapter,
  qcoder: QCoderAdapter,
  qoder: QoderAdapter,
  trae: TraeAdapter,
  vsc: VSCAdapter,
  warp: WarpAdapter,
  windsurf: WindsurfAdapter,
  workbuddy: WorkBuddyAdapter,
}
