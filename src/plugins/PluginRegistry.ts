// SCALE Engine — Declarative 10-Platform Plugin Registry
// Covers: Antigravity (agy), ZCode, Orca (stablyai/orca), Claude Code, Codex,
// CodeBuddy, WorkBuddy, DeepSeek Harness (DSH), OpenCode, and Magpie.

import { existsSync } from 'node:fs'
import { join } from 'node:path'

export type PluginPlatformId =
  | 'antigravity'
  | 'zcode'
  | 'orca'
  | 'claude-code'
  | 'codex'
  | 'codebuddy'
  | 'workbuddy'
  | 'dsh'
  | 'opencode'
  | 'magpie'

export type PluginDistributionKind = 'directory-zip' | 'npm-and-zip'

export interface PlatformPluginSpec {
  id: PluginPlatformId
  aliases: string[]
  displayName: string
  distributionKind: PluginDistributionKind
  npmPackageName?: string
  bundleDirName: string
  assetPrefix: string
  detectDirs: string[]
  defaultInstallDir: (homeDir: string) => string
  manifestRelPath: string
  driftCheckFiles: string[]
  restartRequired: boolean
  connectHint: string
}

export const PLATFORM_PLUGIN_SPECS: readonly PlatformPluginSpec[] = [
  {
    id: 'antigravity',
    aliases: ['agy'],
    displayName: 'Google Antigravity',
    distributionKind: 'directory-zip',
    bundleDirName: 'antigravity',
    assetPrefix: 'scale-engine-antigravity',
    detectDirs: ['.gemini/config', '.gemini/antigravity', '.agents'],
    defaultInstallDir: home => join(home, '.gemini', 'config', 'plugins', 'scale-engine'),
    manifestRelPath: 'plugin.json',
    driftCheckFiles: ['plugin.json', 'mcp_config.json', 'hooks.json', 'bin/scale-mcp.mjs', 'bin/scale-gate.mjs'],
    restartRequired: false,
    connectHint: 'Open Antigravity Plugins or invoke SCALE MCP tools directly.',
  },
  {
    id: 'zcode',
    aliases: [],
    displayName: 'ZCode (Z.ai)',
    distributionKind: 'directory-zip',
    bundleDirName: 'zcode',
    assetPrefix: 'scale-engine-zcode',
    detectDirs: ['.zcode'],
    defaultInstallDir: home => join(home, '.zcode', 'plugins', 'scale-engine'),
    manifestRelPath: '.zcode-plugin/plugin.json',
    driftCheckFiles: ['.zcode-plugin/plugin.json', '.mcp.json', 'bin/scale-mcp.mjs'],
    restartRequired: true,
    connectHint: 'Restart ZCode to load the updated .zcode-plugin/plugin.json & MCP Studio surface.',
  },
  {
    id: 'orca',
    aliases: ['stably-orca'],
    displayName: 'Orca (stablyai/orca)',
    distributionKind: 'directory-zip',
    bundleDirName: 'orca',
    assetPrefix: 'scale-engine-orca',
    detectDirs: ['.orca', '.config/orca'],
    defaultInstallDir: home => join(home, '.orca', 'plugins', 'scale-engine'),
    manifestRelPath: 'orca-plugin.json',
    driftCheckFiles: ['orca-plugin.json', 'src/worker.ts', 'bin/scale-shield-loader.mjs'],
    restartRequired: false,
    connectHint: 'Run `orca plugin install <pluginDir> --approve` (or load via Orca Plugins UI) to activate the terminal.send Shield guard.',
  },
  {
    id: 'claude-code',
    aliases: ['claude'],
    displayName: 'Claude Code',
    distributionKind: 'directory-zip',
    bundleDirName: 'claude-code',
    assetPrefix: 'scale-engine-claude-code',
    detectDirs: ['.claude'],
    defaultInstallDir: home => join(home, '.claude', 'plugins', 'scale-engine'),
    manifestRelPath: '.claude-plugin/plugin.json',
    driftCheckFiles: ['.claude-plugin/plugin.json', '.mcp.json', 'hooks/hooks.json', 'bin/scale-mcp.mjs', 'bin/scale-gate.mjs'],
    restartRequired: false,
    connectHint: 'Enable via `claude plugin install <pluginDir>` or restart your Claude Code session.',
  },
  {
    id: 'codex',
    aliases: ['openai-codex'],
    displayName: 'OpenAI Codex',
    distributionKind: 'directory-zip',
    bundleDirName: 'codex',
    assetPrefix: 'scale-engine-codex',
    detectDirs: ['.codex'],
    defaultInstallDir: home => join(home, '.codex', 'plugins', 'scale-engine'),
    manifestRelPath: '.codex-plugin/plugin.json',
    driftCheckFiles: ['.codex-plugin/plugin.json', 'mcp.json', 'bin/scale-mcp.mjs'],
    restartRequired: true,
    connectHint: 'Restart Codex CLI/App; [mcp_servers.scale] is wired in ~/.codex/config.toml.',
  },
  {
    id: 'codebuddy',
    aliases: [],
    displayName: 'CodeBuddy',
    distributionKind: 'directory-zip',
    bundleDirName: 'codebuddy',
    assetPrefix: 'scale-engine-codebuddy',
    detectDirs: ['.codebuddy'],
    defaultInstallDir: home => join(home, '.codebuddy', 'plugins', 'scale-engine'),
    manifestRelPath: '.codebuddy-plugin/plugin.json',
    driftCheckFiles: ['.codebuddy-plugin/plugin.json', '.mcp.json', 'hooks/hooks.json', 'bin/scale-mcp.mjs'],
    restartRequired: true,
    connectHint: 'Restart CodeBuddy to reload .codebuddy-plugin/plugin.json.',
  },
  {
    id: 'workbuddy',
    aliases: [],
    displayName: 'WorkBuddy',
    distributionKind: 'directory-zip',
    bundleDirName: 'workbuddy',
    assetPrefix: 'scale-engine-workbuddy',
    detectDirs: ['.workbuddy'],
    defaultInstallDir: home => join(home, '.workbuddy', 'plugins', 'scale-engine'),
    manifestRelPath: '.codebuddy-plugin/plugin.json',
    driftCheckFiles: ['.codebuddy-plugin/plugin.json', '.mcp.json', 'hooks/hooks.json', 'bin/scale-mcp.mjs'],
    restartRequired: true,
    connectHint: 'Restart WorkBuddy to reload .codebuddy-plugin/plugin.json.',
  },
  {
    id: 'dsh',
    aliases: ['deepseek-harness', 'deepseek-tui'],
    displayName: 'DeepSeek Harness (DSH)',
    distributionKind: 'npm-and-zip',
    npmPackageName: '@hongmaple0820/dsh-scale',
    bundleDirName: 'dsh',
    assetPrefix: 'scale-engine-dsh',
    detectDirs: ['.dsh'],
    defaultInstallDir: home => join(home, '.dsh', 'plugins', 'dsh-scale'),
    manifestRelPath: 'package.json',
    driftCheckFiles: ['package.json', 'cordis.patch.yml'],
    restartRequired: true,
    connectHint: 'Install/enable `@hongmaple0820/dsh-scale` in DSH (`dsh plugin add @hongmaple0820/dsh-scale`).',
  },
  {
    id: 'opencode',
    aliases: [],
    displayName: 'OpenCode',
    distributionKind: 'npm-and-zip',
    npmPackageName: '@hongmaple0820/opencode-scale',
    bundleDirName: 'opencode',
    assetPrefix: 'scale-engine-opencode',
    detectDirs: ['.config/opencode', '.opencode'],
    defaultInstallDir: home => join(home, '.config', 'opencode', 'plugins', 'scale-engine'),
    manifestRelPath: 'package.json',
    driftCheckFiles: ['package.json', 'index.mjs', 'scale-shield.mjs'],
    restartRequired: true,
    connectHint: 'Restart OpenCode; `mcp.scale` is merged into opencode.json(c) and Shield hooks into plugins/scale-shield.mjs.',
  },
  {
    id: 'magpie',
    aliases: [],
    displayName: 'Magpie (Library & Tools)',
    distributionKind: 'npm-and-zip',
    npmPackageName: '@hongmaple0820/magpie-scale',
    bundleDirName: 'magpie',
    assetPrefix: 'scale-engine-magpie',
    detectDirs: ['.config/magpie'],
    defaultInstallDir: home => join(home, '.config', 'magpie', 'scale-engine-plugin'),
    manifestRelPath: '.claude-plugin/plugin.json',
    driftCheckFiles: ['.claude-plugin/plugin.json', 'magpie-import.json', 'bin/scale-mcp.mjs'],
    restartRequired: false,
    connectHint: 'Import into Magpie via `magpie library plugin import <pluginDir>` or install `@hongmaple0820/magpie-scale`.',
  },
] as const

export function normalizePluginPlatform(raw: string): PluginPlatformId {
  const clean = raw.trim().toLowerCase()
  for (const spec of PLATFORM_PLUGIN_SPECS) {
    if (spec.id === clean || spec.aliases.includes(clean)) {
      return spec.id
    }
  }
  const supported = PLATFORM_PLUGIN_SPECS.map(s => s.id).join(', ')
  throw new Error(`Unsupported plugin platform "${raw}". Supported: ${supported}.`)
}

export function getPlatformPluginSpec(id: PluginPlatformId): PlatformPluginSpec {
  const spec = PLATFORM_PLUGIN_SPECS.find(item => item.id === id)
  if (!spec) {
    throw new Error(`Unknown plugin platform: ${id}`)
  }
  return spec
}

export function isPlatformDetected(spec: PlatformPluginSpec, homeDir: string): boolean {
  return spec.detectDirs.some(rel => existsSync(join(homeDir, rel)))
}
