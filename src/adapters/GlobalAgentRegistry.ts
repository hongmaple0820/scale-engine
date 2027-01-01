// SCALE Engine — Global Agent Registry (24 AgentPlatforms + Shared/Companion Agents)
// 统一管理所有支持平台的全局规范文件、Hook 路径、探测目录与合并模式。

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { AgentPlatform } from '../artifact/types.js'

export type GlobalRuleMergeMode =
  | 'antigravity-plugin'
  | 'include-file'
  | 'marked-section'
  | 'standalone-file'

/**
 * 宿主可视化面板支持能力等级：
 * - antigravity-mcp-app: 原生 SEP-1865 MCP App（左侧边栏 global + 右侧栏 aux_pane）+ 浏览器兜底
 * - dsh-toolview: 会话内 toolview 卡片 + /scale-dashboard 浏览器拉起
 * - mcp-app-capable: 支持或兼容 MCP Apps (SEP-1865) 视图 + scale open 浏览器兜底
 * - browser-fallback: 纯终端或无统一侧栏宿主，统一引导 scale open 在浏览器查看
 */
export type AgentUiPanelMode =
  | 'antigravity-mcp-app'
  | 'dsh-toolview'
  | 'mcp-app-capable'
  | 'browser-fallback'

export interface AgentUiPanelDescription {
  mode: AgentUiPanelMode
  label: string
  openHint: string
}

export interface GlobalAgentSpec {
  /** 平台标识（覆盖全部 24 个 AgentPlatform + 扩展目标如 codebuddy / magpie / orca） */
  id: AgentPlatform | 'codebuddy' | 'magpie' | 'orca'
  displayName: string
  /** 用于自动探测本机是否已安装该 Agent 的用户目录相对路径 */
  detectDirs: string[]
  /** 写入全局规则文件的用户目录相对路径 */
  globalRulePath: string
  /** 若 ruleMergeMode === 'include-file'，主入口文件中追加 @include 的目标 */
  entryFilePath?: string
  includeLine?: string
  ruleMergeMode: GlobalRuleMergeMode
  /** 若为 Antigravity 原生插件模式，插件目录相对路径 */
  pluginDir?: string
  /** 若支持全局 hooks，配置文件相对路径 */
  globalHooksPath?: string
  /** 全局 skills 目录相对路径 */
  globalSkillsDir?: string
  supportsHooks: boolean
  supportsAlwaysOnFrontmatter: boolean
  /** 宿主对可视化面板的支持方式 */
  uiPanelMode: AgentUiPanelMode
}

/**
 * 全部 24 种内置 AgentPlatform + 扩展桌面客户端（CodeBuddy / Orca / Magpie）的全局落点注册表。
 */
export const GLOBAL_AGENT_REGISTRY: readonly GlobalAgentSpec[] = [
  {
    id: 'antigravity',
    displayName: 'Antigravity',
    detectDirs: ['.gemini/config', '.gemini/antigravity', '.agents'],
    globalRulePath: '.gemini/config/plugins/scale-engine/rules/AGENTS.md',
    pluginDir: '.gemini/config/plugins/scale-engine',
    globalHooksPath: '.gemini/config/plugins/scale-engine/hooks.json',
    globalSkillsDir: '.gemini/config/plugins/scale-engine/skills',
    ruleMergeMode: 'antigravity-plugin',
    supportsHooks: true,
    supportsAlwaysOnFrontmatter: true,
    uiPanelMode: 'antigravity-mcp-app',
  },
  {
    id: 'gemini',
    displayName: 'Gemini CLI',
    detectDirs: ['.gemini'],
    globalRulePath: '.gemini/GEMINI.md',
    globalSkillsDir: '.gemini/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    detectDirs: ['.claude'],
    globalRulePath: '.claude/SCALE_STANDARDS.md',
    entryFilePath: '.claude/CLAUDE.md',
    includeLine: '@SCALE_STANDARDS.md',
    globalHooksPath: '.claude/settings.json',
    globalSkillsDir: '.claude/skills',
    ruleMergeMode: 'include-file',
    supportsHooks: true,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'codex',
    displayName: 'Codex CLI',
    detectDirs: ['.codex'],
    globalRulePath: '.codex/AGENTS.md',
    globalSkillsDir: '.codex/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    detectDirs: ['.config/opencode', '.opencode'],
    globalRulePath: '.config/opencode/AGENTS.md',
    globalSkillsDir: '.config/opencode/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'trae',
    displayName: 'Trae / Trae CN',
    detectDirs: ['.trae-cn', '.trae'],
    globalRulePath: '.trae-cn/rules/scale-standards.md',
    globalSkillsDir: '.trae-cn/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: true,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'codebuddy',
    displayName: 'CodeBuddy',
    detectDirs: ['.codebuddy'],
    globalRulePath: '.codebuddy/rules/scale-standards.md',
    globalSkillsDir: '.codebuddy/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
  {
    id: 'workbuddy',
    displayName: 'WorkBuddy',
    detectDirs: ['.workbuddy'],
    globalRulePath: '.workbuddy/rules/scale-standards.md',
    globalSkillsDir: '.workbuddy/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
  {
    id: 'deepseek-tui',
    displayName: 'DeepSeek Harness (DSH)',
    detectDirs: ['.dsh'],
    globalRulePath: '.dsh/rules/scale-standards.md',
    globalSkillsDir: '.dsh/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'dsh-toolview',
  },
  {
    id: 'vsc',
    displayName: 'VS Code / Copilot',
    detectDirs: ['.vscode'],
    globalRulePath: '.vscode/copilot-instructions.md',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
  {
    id: 'cursor',
    displayName: 'Cursor',
    detectDirs: ['.cursor'],
    globalRulePath: '.cursor/rules/scale-standards.mdc',
    globalSkillsDir: '.cursor/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: true,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'windsurf',
    displayName: 'Windsurf',
    detectDirs: ['.windsurf', '.codeium/windsurf'],
    globalRulePath: '.codeium/windsurf/memories/global_rules.md',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'aider',
    displayName: 'Aider',
    detectDirs: ['.aider'],
    globalRulePath: '.aider/SCALE_STANDARDS.md',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'kiro',
    displayName: 'Kiro',
    detectDirs: ['.kiro'],
    globalRulePath: '.kiro/steering/scale-standards.md',
    globalSkillsDir: '.kiro/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'qoder',
    displayName: 'Qoder',
    detectDirs: ['.qoder'],
    globalRulePath: '.qoder/rules/scale-standards.md',
    globalSkillsDir: '.qoder/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'cline',
    displayName: 'Cline',
    detectDirs: ['.cline', '.clinerules'],
    globalRulePath: '.clinerules/scale-standards.md',
    globalSkillsDir: '.cline/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'kilocode',
    displayName: 'Kilo Code',
    detectDirs: ['.kilocode'],
    globalRulePath: '.kilocode/rules/scale-standards.md',
    globalSkillsDir: '.kilocode/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'zcode',
    displayName: 'ZCode',
    detectDirs: ['.zcode'],
    globalRulePath: '.zcode/rules/scale-standards.md',
    globalSkillsDir: '.zcode/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
  {
    id: 'qcoder',
    displayName: 'QCoder',
    detectDirs: ['.qcoder'],
    globalRulePath: '.qcoder/rules/scale-standards.md',
    globalSkillsDir: '.qcoder/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'jcode',
    displayName: 'JCode',
    detectDirs: ['.jcode'],
    globalRulePath: '.jcode/rules/scale-standards.md',
    globalSkillsDir: '.jcode/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'kimi',
    displayName: 'Kimi CLI',
    detectDirs: ['.kimi'],
    globalRulePath: '.kimi/AGENTS.md',
    globalSkillsDir: '.kimi/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'doubao',
    displayName: 'Doubao CLI',
    detectDirs: ['.doubao'],
    globalRulePath: '.doubao/rules/scale-standards.md',
    globalSkillsDir: '.doubao/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'hermes',
    displayName: 'Hermes',
    detectDirs: ['.hermes'],
    globalRulePath: '.hermes/AGENTS.md',
    globalSkillsDir: '.hermes/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'openclaw',
    displayName: 'OpenClaw',
    detectDirs: ['.openclaw'],
    globalRulePath: '.openclaw/AGENTS.md',
    globalSkillsDir: '.openclaw/skills',
    ruleMergeMode: 'marked-section',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'warp',
    displayName: 'Warp',
    detectDirs: ['.warp'],
    globalRulePath: '.warp/rules/scale-standards.md',
    globalSkillsDir: '.warp/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'browser-fallback',
  },
  {
    id: 'orca',
    displayName: 'Orca (stablyai/orca)',
    detectDirs: ['.orca', '.config/orca'],
    globalRulePath: '.orca/rules/scale-standards.md',
    globalSkillsDir: '.orca/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
  {
    id: 'magpie',
    displayName: 'Magpie (Unified Library & Gateway)',
    detectDirs: ['.config/magpie'],
    globalRulePath: '.config/magpie/scale-engine-plugin/INSTRUCTIONS.md',
    globalSkillsDir: '.config/magpie/scale-engine-plugin/skills',
    ruleMergeMode: 'standalone-file',
    supportsHooks: false,
    supportsAlwaysOnFrontmatter: false,
    uiPanelMode: 'mcp-app-capable',
  },
] as const

/**
 * 返回各宿主平台对 SCALE 可视化面板的承载方式与浏览器兜底引导文案。
 */
export function describeAgentUiPanel(
  spec: Pick<GlobalAgentSpec, 'id' | 'displayName' | 'uiPanelMode'>,
): AgentUiPanelDescription {
  if (spec.id === 'magpie') {
    return {
      mode: 'mcp-app-capable',
      label: 'Magpie Library 统一分发 + 浏览器控制台',
      openHint: '执行 `magpie library plugin import ~/.config/magpie/scale-engine-plugin` 统一分发给已纳管 Agent；完整控制台运行 `scale open` 在浏览器打开',
    }
  }
  const table: Record<AgentUiPanelMode, { label: string; openHint: string }> = {
    'antigravity-mcp-app': {
      label: '原生 MCP App 侧栏面板',
      openHint: '在 Antigravity 左侧全局导航栏或右侧栏 "+" 菜单打开 SCALE Dashboard；也可运行 scale open 在浏览器打开',
    },
    'dsh-toolview': {
      label: 'DSH 工具卡片 + 浏览器控制台',
      openHint: '会话内支持工具调用卡片；运行 /scale-dashboard 或 scale open 在浏览器打开完整控制台',
    },
    'mcp-app-capable': {
      label: 'MCP App / 浏览器控制台',
      openHint: '接入 SCALE MCP 后调用 scale_open_dashboard 展示内嵌/浏览器视图，或直接运行 scale open',
    },
    'browser-fallback': {
      label: '浏览器控制台兜底',
      openHint: '该宿主 CLI 无原生整页侧栏，运行 scale open 一键在浏览器打开可视化控制台（若在支持 MCP Apps 的桌面端接入 SCALE MCP，可调用 scale_open_dashboard 渲染内嵌视图）',
    },
  }
  const entry = table[spec.uiPanelMode]
  return {
    mode: spec.uiPanelMode,
    label: entry.label,
    openHint: entry.openHint,
  }
}

/**
 * 探测指定 Agent 在用户主目录下是否已安装；返回命中的绝对目录，未命中返回 null。
 */
export function detectGlobalAgentDir(spec: GlobalAgentSpec, homeDir: string = homedir()): string | null {
  for (const rel of spec.detectDirs) {
    const candidate = join(homeDir, rel)
    if (existsSync(candidate)) return candidate
  }
  return null
}

/**
 * 解析 Trae 实际存在的全局规则路径（优先 .trae-cn，若仅 .trae 存在则回退 .trae）。
 */
export function resolveGlobalRulePath(spec: GlobalAgentSpec, homeDir: string = homedir()): string {
  if (spec.id === 'trae' && !existsSync(join(homeDir, '.trae-cn')) && existsSync(join(homeDir, '.trae'))) {
    return join(homeDir, '.trae', 'rules', 'scale-standards.md')
  }
  return join(homeDir, spec.globalRulePath)
}

/**
 * 返回所有已安装或全量（includeAll）的全局 Agent 列表。
 */
export function selectTargetGlobalAgents(options: {
  all?: boolean
  agents?: string[]
  homeDir?: string
} = {}): Array<{ spec: GlobalAgentSpec; detectedDir: string | null }> {
  const home = options.homeDir ?? homedir()
  const filterSet = options.agents?.length
    ? new Set(options.agents.map(a => a.trim().toLowerCase()).filter(Boolean))
    : null

  const results: Array<{ spec: GlobalAgentSpec; detectedDir: string | null }> = []
  for (const spec of GLOBAL_AGENT_REGISTRY) {
    if (filterSet && !filterSet.has(spec.id)) continue
    const detectedDir = detectGlobalAgentDir(spec, home)
    if (options.all || filterSet || detectedDir !== null) {
      results.push({ spec, detectedDir })
    }
  }
  return results
}
