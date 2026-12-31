// SCALE Engine — Global Install, Uninstall, Update & Auto-Update Lifecycle Manager
// 提供全宿主实时接入检测、最小破坏性卸载规划与执行、版本检查与自动更新策略持久化。

import { execFileSync } from 'node:child_process'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import {
  describeAgentUiPanel,
  detectGlobalAgentDir,
  resolveGlobalRulePath,
  selectTargetGlobalAgents,
  type AgentUiPanelMode,
  type GlobalAgentSpec,
} from '../adapters/GlobalAgentRegistry.js'
import {
  mergeCodexMcpToml,
  mergeMcpJsonFile,
  mergeOpenCodeMcpConfig,
  stripJsoncComments,
} from '../adapters/AgentPluginManifest.js'
import {
  resolveScalePackageRoot,
  syncGlobalStandards,
  type GlobalSyncReport,
} from './GlobalStandardsManager.js'
import { computeSha256Hex, extractZipBuffer, parseSha256Sums } from './OfflineArchive.js'
import {
  inspectAllPlatformPlugins,
  updatePlatformPlugins,
  type PluginFleetStatus,
  type PluginUpdateResult,
} from '../plugins/PluginLifecycleManager.js'
import { getPlatformPluginSpec, type PluginPlatformId } from '../plugins/PluginRegistry.js'
import { registerSharedKernel } from '../plugins/SharedKernel.js'
import { runSecurityL1AutoHeal } from '../security/SecuritySelfHeal.js'

const STANDARDS_BEGIN = '<!-- SCALE-STANDARDS:BEGIN -->'
const STANDARDS_END = '<!-- SCALE-STANDARDS:END -->'
const CODEX_MCP_BEGIN = '# SCALE-MCP:BEGIN'
const CODEX_MCP_END = '# SCALE-MCP:END'
const NPM_PACKAGE_NAME = '@hongmaple0820/scale-engine'
const DEFAULT_REGISTRY_URL = 'https://registry.npmjs.org/@hongmaple0820/scale-engine'
const DEFAULT_GITHUB_RELEASES_URL = 'https://api.github.com/repos/hongmaple0820/scale-engine/releases'

export type ScaleInstallMode = 'npm-global' | 'npm-link-dev' | 'npx-ephemeral'
export type ScaleUpdateChannel = 'stable' | 'beta'
export type ScaleUpdateSource = 'npm' | 'github-release'
export type ScaleCheckIntervalHours = 6 | 24 | 168

export interface ScaleReleaseAsset {
  name: string
  downloadUrl: string
  size?: number
}

export interface ScaleUpdatePolicy {
  version: 1
  autoCheck: boolean
  autoApply: boolean
  channel: ScaleUpdateChannel
  checkIntervalHours: ScaleCheckIntervalHours
  source?: ScaleUpdateSource
  lastCheckedAt?: string
  latestVersion?: string
  releaseUrl?: string
  lastAppliedAt?: string
  lastError?: string
}

export interface GlobalAgentCapabilities {
  rules: boolean
  hooks: boolean
  mcp: boolean
  pluginBundle: boolean
  sidecar: boolean
}

export interface GlobalAgentLiveStatus {
  id: string
  displayName: string
  detected: boolean
  detectedDir: string | null
  installed: boolean
  globalRulePath: string
  uiPanelMode: AgentUiPanelMode
  uiPanelLabel: string
  uiOpenHint: string
  capabilities: GlobalAgentCapabilities
}

export interface GlobalUninstallItem {
  agentId: string
  path: string
  action: 'remove' | 'strip'
  summary: string
}

export interface GlobalUninstallPlan {
  dryRun: boolean
  homeDir: string
  targetAgents: string[]
  removals: GlobalUninstallItem[]
  strips: GlobalUninstallItem[]
  preservedUserItems: string[]
  postCommands: string[]
  purgeCustom: boolean
}

export interface GlobalUninstallResult extends GlobalUninstallPlan {
  ok: boolean
  appliedCount: number
  errors: string[]
}

export interface ScaleUpdateCheckResult {
  ok: boolean
  currentVersion: string
  latestVersion: string | null
  channel: ScaleUpdateChannel
  source: ScaleUpdateSource
  installMode: ScaleInstallMode
  updateAvailable: boolean
  fromCache: boolean
  offline: boolean
  checkedAt: string
  releaseUrl?: string
  assets?: ScaleReleaseAsset[]
  reason?: string
  policy: ScaleUpdatePolicy
}

export interface ScaleUpdateApplyResult {
  ok: boolean
  dryRun: boolean
  applied: boolean
  blockedByDevLink: boolean
  currentVersion: string
  targetVersion: string | null
  channel: ScaleUpdateChannel
  source?: ScaleUpdateSource | 'archive'
  installMode: ScaleInstallMode
  command?: string
  syncReport?: GlobalSyncReport
  pluginUpdate?: PluginUpdateResult
  offlineResult?: OfflineArchiveInstallResult
  securityAutoHealed?: string[]
  reason?: string
}

export type OfflineArchiveKind =
  | 'all-agents'
  | 'antigravity-plugin'
  | 'claude-plugin'
  | 'zcode-plugin'
  | 'orca-plugin'
  | 'codex-plugin'
  | 'codebuddy-plugin'
  | 'workbuddy-plugin'
  | 'opencode-plugin'
  | 'magpie-plugin'
  | 'dsh-plugin'

export interface OfflineArchiveInstallResult {
  ok: boolean
  dryRun: boolean
  archivePath: string
  archiveKind: OfflineArchiveKind
  version?: string
  sha256: string
  checksumVerified: boolean
  targetAgents: string[]
  installedFiles: number
  runtimeDir?: string
  reason?: string
}

export interface LifecycleAuditEntry {
  auditId: string
  timestamp: string
  action: 'install' | 'uninstall' | 'update' | 'auto-update' | 'policy'
  target: string
  outcome: 'ok' | 'blocked' | 'error'
  detail: string
}

type UninstallOp =
  | { kind: 'remove-path'; agentId: string; path: string; summary: string }
  | { kind: 'strip-section'; agentId: string; path: string; begin: string; end: string; summary: string }
  | { kind: 'strip-line'; agentId: string; path: string; line: string; summary: string }
  | { kind: 'strip-claude-hooks'; agentId: string; path: string; marker: string; summary: string }
  | { kind: 'strip-agy-config'; agentId: string; path: string; summary: string }
  | { kind: 'strip-jsonc-mcp'; agentId: string; path: string; serverKey: string; summary: string }
  | { kind: 'strip-mcp-json'; agentId: string; path: string; serverKey: string; summary: string }

const DEFAULT_UPDATE_POLICY: ScaleUpdatePolicy = {
  version: 1,
  autoCheck: true,
  autoApply: false,
  channel: 'stable',
  checkIntervalHours: 24,
}

function readPackageVersionSafe(packageRoot: string, fallback = '0.58.0'): string {
  try {
    const raw = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf-8')) as { version?: string }
    return typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : fallback
  } catch {
    return fallback
  }
}

function readTextSafe(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    return readFileSync(filePath, 'utf-8')
  } catch {
    return null
  }
}

function parseJsonObjectSafe(raw: string | null, stripComments = false): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(stripComments ? stripJsoncComments(raw) : raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function hasObjectKey(obj: Record<string, unknown> | null, groupKey: string, itemKey: string): boolean {
  if (!obj) return false
  const group = obj[groupKey]
  return Boolean(group && typeof group === 'object' && !Array.isArray(group) && itemKey in (group as Record<string, unknown>))
}

function listCoreSkillNames(packageRoot: string): string[] {
  const dir = join(packageRoot, 'standards', 'skills')
  if (!existsSync(dir)) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && existsSync(join(dir, entry.name, 'SKILL.md')))
      .map(entry => entry.name)
  } catch {
    return []
  }
}

/** 识别当前 CLI 的安装方式，防止覆盖开发者的 `npm link` 本地源码仓库。 */
export function detectScaleInstallMode(packageRoot: string = resolveScalePackageRoot()): ScaleInstallMode {
  const normalized = packageRoot.replace(/\\/g, '/').toLowerCase()
  if (normalized.includes('/_npx/') || normalized.includes('npx-cache')) {
    return 'npx-ephemeral'
  }
  if (existsSync(join(packageRoot, 'src')) && existsSync(join(packageRoot, 'tsconfig.json'))) {
    return 'npm-link-dev'
  }
  return 'npm-global'
}

/** 比较两个 SemVer 版本号大小：a > b 返回 1，a < b 返回 -1，相等返回 0。 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = v.trim().replace(/^v/i, '')
    const [core, pre = ''] = clean.split('-', 2)
    const nums = core.split('.').map(n => Number.parseInt(n, 10) || 0)
    return { major: nums[0] ?? 0, minor: nums[1] ?? 0, patch: nums[2] ?? 0, pre }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (pa[k] !== pb[k]) return pa[k] > pb[k] ? 1 : -1
  }
  if (!pa.pre && pb.pre) return 1
  if (pa.pre && !pb.pre) return -1
  if (pa.pre === pb.pre) return 0
  return pa.pre > pb.pre ? 1 : -1
}

/** 读取本地磁盘状态，判断单个 Agent 是否已安装及具备哪些治理能力。 */
export function inspectGlobalAgentStatus(
  spec: GlobalAgentSpec,
  homeDir: string = homedir(),
): GlobalAgentLiveStatus {
  const detectedDir = detectGlobalAgentDir(spec, homeDir)
  const globalRulePath = resolveGlobalRulePath(spec, homeDir)
  const uiPanel = describeAgentUiPanel(spec)
  const capabilities = inspectAgentCapabilities(spec, homeDir, globalRulePath)
  const installed = Object.values(capabilities).some(Boolean)

  return {
    id: spec.id,
    displayName: spec.displayName,
    detected: detectedDir !== null,
    detectedDir,
    installed,
    globalRulePath,
    uiPanelMode: uiPanel.mode,
    uiPanelLabel: uiPanel.label,
    uiOpenHint: uiPanel.openHint,
    capabilities,
  }
}

function inspectAgentCapabilities(
  spec: GlobalAgentSpec,
  homeDir: string,
  globalRulePath: string,
): GlobalAgentCapabilities {
  const caps: GlobalAgentCapabilities = { rules: false, hooks: false, mcp: false, pluginBundle: false, sidecar: false }
  switch (spec.id) {
    case 'antigravity': {
      const root = join(homeDir, spec.pluginDir ?? '.gemini/config/plugins/scale-engine')
      caps.rules = existsSync(join(root, 'rules', 'AGENTS.md'))
      caps.hooks = existsSync(join(root, 'hooks.json'))
      caps.mcp = existsSync(join(root, 'mcp_config.json'))
      caps.pluginBundle = existsSync(join(root, 'plugin.json'))
      caps.sidecar = existsSync(join(root, 'sidecars', 'dashboard', 'sidecar.json'))
      return caps
    }
    case 'claude-code': {
      const settingsText = readTextSafe(join(homeDir, '.claude', 'settings.json')) ?? ''
      const bundleDir = join(homeDir, '.claude', 'plugins', 'scale-engine')
      caps.rules = existsSync(globalRulePath)
      caps.hooks = settingsText.includes('antigravity-gate.js')
      caps.pluginBundle = existsSync(join(bundleDir, '.claude-plugin', 'plugin.json'))
      caps.mcp = existsSync(join(bundleDir, '.mcp.json'))
      return caps
    }
    case 'opencode': {
      const ocDir = join(homeDir, '.config', 'opencode')
      const ruleText = readTextSafe(globalRulePath) ?? ''
      const cfgPath = existsSync(join(ocDir, 'opencode.jsonc')) ? join(ocDir, 'opencode.jsonc') : join(ocDir, 'opencode.json')
      const cfg = parseJsonObjectSafe(readTextSafe(cfgPath), true)
      caps.rules = ruleText.includes(STANDARDS_BEGIN)
      caps.mcp = hasObjectKey(cfg, 'mcp', 'scale')
      caps.hooks = existsSync(join(ocDir, 'plugins', 'scale-shield.mjs'))
      return caps
    }
    case 'codex': {
      const ruleText = readTextSafe(globalRulePath) ?? ''
      const tomlText = readTextSafe(join(homeDir, '.codex', 'config.toml')) ?? ''
      caps.rules = ruleText.includes(STANDARDS_BEGIN)
      caps.mcp = /^\s*\[mcp_servers\.scale\]/m.test(tomlText)
      return caps
    }
    case 'zcode': {
      const bundleDir = join(homeDir, '.zcode', 'plugins', 'scale-engine')
      caps.rules = existsSync(globalRulePath)
      caps.pluginBundle = existsSync(join(bundleDir, '.zcode-plugin', 'plugin.json'))
      caps.mcp = existsSync(join(bundleDir, '.mcp.json'))
      return caps
    }
    case 'workbuddy':
    case 'codebuddy': {
      const mcpFile = join(homeDir, spec.id === 'workbuddy' ? '.workbuddy' : '.codebuddy', 'mcp.json')
      caps.rules = existsSync(globalRulePath)
      caps.mcp = hasObjectKey(parseJsonObjectSafe(readTextSafe(mcpFile)), 'mcpServers', 'scale')
      return caps
    }
    case 'magpie': {
      const bundleDir = join(homeDir, '.config', 'magpie', 'scale-engine-plugin')
      caps.rules = existsSync(globalRulePath)
      caps.pluginBundle = existsSync(join(bundleDir, '.claude-plugin', 'plugin.json'))
      caps.mcp = existsSync(join(bundleDir, '.mcp.json'))
      caps.hooks = existsSync(join(bundleDir, 'hooks', 'hooks.json'))
      return caps
    }
    default: {
      if (spec.ruleMergeMode === 'marked-section') {
        caps.rules = (readTextSafe(globalRulePath) ?? '').includes(STANDARDS_BEGIN)
      } else {
        caps.rules = existsSync(globalRulePath)
      }
      return caps
    }
  }
}

/** 查询所有受支持 Agent 在本机的真实接入状态与能力画像。 */
export function inspectAllGlobalAgents(options: { homeDir?: string; agents?: string[] } = {}): GlobalAgentLiveStatus[] {
  const homeDir = options.homeDir ?? homedir()
  const targets = selectTargetGlobalAgents({ all: true, agents: options.agents, homeDir })
  return targets.map(({ spec }) => inspectGlobalAgentStatus(spec, homeDir))
}

function buildUninstallOps(options: {
  homeDir: string
  agents?: string[]
  all?: boolean
  purgeCustom?: boolean
  packageRoot: string
}): {
  targetAgents: string[]
  ops: UninstallOp[]
  preservedUserItems: string[]
  postCommands: string[]
} {
  const { homeDir } = options
  const selected = selectTargetGlobalAgents({
    all: options.all || !options.agents?.length,
    agents: options.agents,
    homeDir,
  })
  const ops: UninstallOp[] = []
  const preservedUserItems: string[] = []
  const postCommands: string[] = []
  const coreSkills = listCoreSkillNames(options.packageRoot)

  for (const { spec } of selected) {
    collectAgentUninstallOps(spec, homeDir, coreSkills, ops, preservedUserItems, postCommands)
  }

  const customDir = join(homeDir, '.scale', 'custom-standards')
  if (options.purgeCustom) {
    if (existsSync(customDir)) {
      ops.push({ kind: 'remove-path', agentId: 'global', path: customDir, summary: '移除个人自定义规范目录 (~/.scale/custom-standards/)' })
    }
  } else if (existsSync(customDir)) {
    preservedUserItems.push(`${customDir}（保留个人自定义规范，如需一并删除请勾选或传 --purge-custom）`)
  }

  return {
    targetAgents: selected.map(s => s.spec.id),
    ops,
    preservedUserItems: Array.from(new Set(preservedUserItems)),
    postCommands: Array.from(new Set(postCommands)),
  }
}

function collectAgentUninstallOps(
  spec: GlobalAgentSpec,
  homeDir: string,
  coreSkills: string[],
  ops: UninstallOp[],
  preservedUserItems: string[],
  postCommands: string[],
): void {
  const rulePath = resolveGlobalRulePath(spec, homeDir)

  if (spec.id === 'antigravity') {
    const pluginRoot = join(homeDir, spec.pluginDir ?? '.gemini/config/plugins/scale-engine')
    if (existsSync(pluginRoot)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: pluginRoot, summary: '移除 Antigravity SCALE 原生插件与 Sidecar 目录' })
    }
    const agyCfg = join(homeDir, '.gemini', 'config', 'config.json')
    if (existsSync(agyCfg)) {
      ops.push({ kind: 'strip-agy-config', agentId: spec.id, path: agyCfg, summary: '从 config.json 清理 scale-engine 插件与 Sidecar 注册（保留其他插件）' })
      preservedUserItems.push(`${agyCfg} 中的其他插件与用户设置`)
    }
    return
  }

  if (spec.id === 'claude-code') {
    if (existsSync(rulePath)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: rulePath, summary: '移除 SCALE_STANDARDS.md' })
    }
    const entryPath = join(homeDir, spec.entryFilePath ?? '.claude/CLAUDE.md')
    if ((readTextSafe(entryPath) ?? '').includes(spec.includeLine ?? '@SCALE_STANDARDS.md')) {
      ops.push({ kind: 'strip-line', agentId: spec.id, path: entryPath, line: spec.includeLine ?? '@SCALE_STANDARDS.md', summary: '从 CLAUDE.md 摘除 @SCALE_STANDARDS.md 引用' })
      preservedUserItems.push(`${entryPath} 的其余个人指令`)
    }
    const settingsPath = join(homeDir, '.claude', 'settings.json')
    if ((readTextSafe(settingsPath) ?? '').includes('antigravity-gate.js')) {
      ops.push({ kind: 'strip-claude-hooks', agentId: spec.id, path: settingsPath, marker: 'antigravity-gate.js', summary: '从 settings.json 摘除 SCALE Hook 条目（保留其他权限与 Hooks）' })
      preservedUserItems.push(`${settingsPath} 的权限与其他 Hooks`)
    }
    const bundleDir = join(homeDir, '.claude', 'plugins', 'scale-engine')
    if (existsSync(bundleDir)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: bundleDir, summary: '移除 Claude Code .claude-plugin 插件包' })
    }
  } else if (spec.ruleMergeMode === 'marked-section') {
    if ((readTextSafe(rulePath) ?? '').includes(STANDARDS_BEGIN)) {
      ops.push({ kind: 'strip-section', agentId: spec.id, path: rulePath, begin: STANDARDS_BEGIN, end: STANDARDS_END, summary: '从规则文件摘除 SCALE-STANDARDS 段落（保留原有规则）' })
      preservedUserItems.push(`${rulePath} 的用户自有规则`)
    }
  } else if (spec.id === 'magpie') {
    const bundleDir = join(homeDir, '.config', 'magpie', 'scale-engine-plugin')
    if (existsSync(bundleDir)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: bundleDir, summary: '移除 Magpie 导入插件包目录（不直接修改 library.json）' })
      postCommands.push('magpie library plugin rm scale-engine')
      preservedUserItems.push('~/.config/magpie/library.json（如要从 Library 移除请运行上方命令）')
    }
  } else if (existsSync(rulePath)) {
    ops.push({ kind: 'remove-path', agentId: spec.id, path: rulePath, summary: '移除 SCALE 独立规则文件' })
  }

  if (spec.id === 'opencode') {
    const ocDir = join(homeDir, '.config', 'opencode')
    const ocCfg = existsSync(join(ocDir, 'opencode.jsonc')) ? join(ocDir, 'opencode.jsonc') : join(ocDir, 'opencode.json')
    if (hasObjectKey(parseJsonObjectSafe(readTextSafe(ocCfg), true), 'mcp', 'scale')) {
      ops.push({ kind: 'strip-jsonc-mcp', agentId: spec.id, path: ocCfg, serverKey: 'scale', summary: '从 opencode.json(c) 移除 mcp.scale（保留其他 MCP）' })
      preservedUserItems.push(`${ocCfg} 中的其他 MCP 服务`)
    }
    const ocPlugin = join(ocDir, 'plugins', 'scale-shield.mjs')
    if (existsSync(ocPlugin)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: ocPlugin, summary: '移除 OpenCode Shield 拦截插件' })
    }
    const ocManagedPlugin = getPlatformPluginSpec('opencode').defaultInstallDir(homeDir)
    if (existsSync(ocManagedPlugin)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: ocManagedPlugin, summary: '移除 OpenCode SCALE 插件目录' })
    }
  } else if (spec.id === 'codex') {
    const tomlPath = join(homeDir, '.codex', 'config.toml')
    if ((readTextSafe(tomlPath) ?? '').includes(CODEX_MCP_BEGIN)) {
      ops.push({ kind: 'strip-section', agentId: spec.id, path: tomlPath, begin: CODEX_MCP_BEGIN, end: CODEX_MCP_END, summary: '从 Codex config.toml 摘除 [mcp_servers.scale] 区块' })
      preservedUserItems.push(`${tomlPath} 的模型与其余配置`)
    }
    const codexManagedPlugin = getPlatformPluginSpec('codex').defaultInstallDir(homeDir)
    if (existsSync(codexManagedPlugin)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: codexManagedPlugin, summary: '移除 Codex .codex-plugin 插件包' })
    }
  } else if (spec.id === 'zcode') {
    const bundleDir = join(homeDir, '.zcode', 'plugins', 'scale-engine')
    if (existsSync(bundleDir)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: bundleDir, summary: '移除 ZCode .zcode-plugin 插件包' })
    }
  } else if (spec.id === 'workbuddy' || spec.id === 'codebuddy') {
    const mcpPath = join(homeDir, spec.id === 'workbuddy' ? '.workbuddy' : '.codebuddy', 'mcp.json')
    if (hasObjectKey(parseJsonObjectSafe(readTextSafe(mcpPath)), 'mcpServers', 'scale')) {
      ops.push({ kind: 'strip-mcp-json', agentId: spec.id, path: mcpPath, serverKey: 'scale', summary: '从 mcp.json 摘除 mcpServers.scale（保留其他 MCP）' })
      preservedUserItems.push(`${mcpPath} 中的其他 MCP 服务`)
    }
    const buddyManagedPlugin = getPlatformPluginSpec(spec.id).defaultInstallDir(homeDir)
    if (existsSync(buddyManagedPlugin)) {
      ops.push({ kind: 'remove-path', agentId: spec.id, path: buddyManagedPlugin, summary: `移除 ${spec.displayName} .codebuddy-plugin 插件包` })
    }
  }

  if (spec.globalSkillsDir && spec.id !== 'magpie') {
    for (const skill of coreSkills) {
      const skillDir = join(homeDir, spec.globalSkillsDir, skill)
      if (existsSync(skillDir)) {
        ops.push({ kind: 'remove-path', agentId: spec.id, path: skillDir, summary: `移除核心 Skill (${skill})` })
      }
    }
  }
}

/** 预览全局 Agent 卸载影响范围（只读，不修改磁盘）。 */
export function planGlobalAgentUninstall(options: {
  homeDir?: string
  agents?: string[]
  all?: boolean
  purgeCustom?: boolean
  packageRoot?: string
} = {}): GlobalUninstallPlan {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const built = buildUninstallOps({
    homeDir,
    agents: options.agents,
    all: options.all,
    purgeCustom: Boolean(options.purgeCustom),
    packageRoot,
  })
  const removals: GlobalUninstallItem[] = []
  const strips: GlobalUninstallItem[] = []
  for (const op of built.ops) {
    const item: GlobalUninstallItem = {
      agentId: op.agentId,
      path: op.path,
      action: op.kind === 'remove-path' ? 'remove' : 'strip',
      summary: op.summary,
    }
    if (item.action === 'remove') removals.push(item)
    else strips.push(item)
  }
  return {
    dryRun: true,
    homeDir,
    targetAgents: built.targetAgents,
    removals,
    strips,
    preservedUserItems: built.preservedUserItems,
    postCommands: built.postCommands,
    purgeCustom: Boolean(options.purgeCustom),
  }
}

/** 执行全局 Agent 卸载（默认 dry-run，需 `dryRun: false` 才实际写入/删除）。 */
export function executeGlobalAgentUninstall(options: {
  homeDir?: string
  agents?: string[]
  all?: boolean
  purgeCustom?: boolean
  dryRun?: boolean
  packageRoot?: string
} = {}): GlobalUninstallResult {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const dryRun = options.dryRun !== false
  const plan = planGlobalAgentUninstall({ ...options, homeDir, packageRoot })
  if (dryRun) {
    return { ...plan, ok: true, dryRun: true, appliedCount: 0, errors: [] }
  }

  const built = buildUninstallOps({
    homeDir,
    agents: options.agents,
    all: options.all,
    purgeCustom: Boolean(options.purgeCustom),
    packageRoot,
  })
  const errors: string[] = []
  let appliedCount = 0

  for (const op of built.ops) {
    try {
      applySingleUninstallOp(op)
      appliedCount += 1
    } catch (err) {
      errors.push(`${op.path}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  appendLifecycleAudit(homeDir, {
    action: 'uninstall',
    target: built.targetAgents.join(','),
    outcome: errors.length === 0 ? 'ok' : 'error',
    detail: `removed=${plan.removals.length}, stripped=${plan.strips.length}, errors=${errors.length}`,
  })

  return {
    ...plan,
    dryRun: false,
    ok: errors.length === 0,
    appliedCount,
    errors,
  }
}

function stripMarkedSection(text: string, begin: string, end: string): string {
  const b = text.indexOf(begin)
  if (b < 0) return text
  const e = text.indexOf(end, b)
  const stop = e < 0 ? text.length : e + end.length
  const prefix = text.slice(0, b).replace(/\r?\n\s*$/, '\n\n')
  const suffix = text.slice(stop).replace(/^\r?\n+/, '')
  return (prefix + suffix).replace(/\n{3,}/g, '\n\n').trimEnd() + '\n'
}

function applySingleUninstallOp(op: UninstallOp): void {
  if (op.kind === 'remove-path') {
    rmSync(op.path, { recursive: true, force: true })
    return
  }
  const raw = readTextSafe(op.path)
  if (raw === null) return

  if (op.kind === 'strip-section') {
    writeFileSync(op.path, stripMarkedSection(raw, op.begin, op.end), 'utf-8')
    return
  }
  if (op.kind === 'strip-line') {
    const next = raw.split(/\r?\n/).filter(line => line.trim() !== op.line.trim()).join('\n')
    writeFileSync(op.path, next.endsWith('\n') ? next : `${next}\n`, 'utf-8')
    return
  }
  if (op.kind === 'strip-claude-hooks') {
    const parsed = parseJsonObjectSafe(raw)
    if (!parsed || !parsed.hooks || typeof parsed.hooks !== 'object') return
    const hooks = { ...(parsed.hooks as Record<string, unknown[]>) }
    for (const ev of Object.keys(hooks)) {
      if (!Array.isArray(hooks[ev])) continue
      hooks[ev] = hooks[ev].filter(item => !JSON.stringify(item).includes(op.marker))
    }
    writeFileSync(op.path, JSON.stringify({ ...parsed, hooks }, null, 2), 'utf-8')
    return
  }
  if (op.kind === 'strip-agy-config') {
    const parsed = parseJsonObjectSafe(raw)
    if (!parsed) return
    const plugins = parsed.plugins && typeof parsed.plugins === 'object' ? { ...(parsed.plugins as Record<string, unknown>) } : undefined
    const sidecars = parsed.sidecars && typeof parsed.sidecars === 'object' ? { ...(parsed.sidecars as Record<string, unknown>) } : undefined
    if (plugins) delete plugins['scale-engine']
    if (sidecars) delete sidecars['scale-engine/dashboard']
    writeFileSync(op.path, JSON.stringify({ ...parsed, ...(plugins ? { plugins } : {}), ...(sidecars ? { sidecars } : {}) }, null, 2), 'utf-8')
    return
  }
  const stripComments = op.kind === 'strip-jsonc-mcp'
  const groupKey = op.kind === 'strip-jsonc-mcp' ? 'mcp' : 'mcpServers'
  const parsed = parseJsonObjectSafe(raw, stripComments)
  if (!parsed || !parsed[groupKey] || typeof parsed[groupKey] !== 'object') return
  const group = { ...(parsed[groupKey] as Record<string, unknown>) }
  delete group[op.serverKey]
  writeFileSync(op.path, JSON.stringify({ ...parsed, [groupKey]: group }, null, 2), 'utf-8')
}

function getUpdatePolicyPath(homeDir: string): string {
  return join(homeDir, '.scale', 'update-policy.json')
}

function getLifecycleAuditPath(homeDir: string): string {
  return join(homeDir, '.scale', 'lifecycle-audit.jsonl')
}

/** 读取自动更新策略配置文件（不存在或损坏时安全回落默认值）。 */
export function readUpdatePolicy(homeDir: string = homedir()): ScaleUpdatePolicy {
  const parsed = parseJsonObjectSafe(readTextSafe(getUpdatePolicyPath(homeDir)))
  if (!parsed) return { ...DEFAULT_UPDATE_POLICY }
  const interval = parsed.checkIntervalHours
  const validInterval: ScaleCheckIntervalHours = interval === 6 || interval === 24 || interval === 168 ? interval : 24
  const validSource: ScaleUpdateSource = parsed.source === 'github-release' ? 'github-release' : 'npm'
  return {
    version: 1,
    autoCheck: parsed.autoCheck !== false,
    autoApply: parsed.autoApply === true,
    channel: parsed.channel === 'beta' ? 'beta' : 'stable',
    checkIntervalHours: validInterval,
    source: validSource,
    ...(typeof parsed.lastCheckedAt === 'string' ? { lastCheckedAt: parsed.lastCheckedAt } : {}),
    ...(typeof parsed.latestVersion === 'string' ? { latestVersion: parsed.latestVersion } : {}),
    ...(typeof parsed.releaseUrl === 'string' ? { releaseUrl: parsed.releaseUrl } : {}),
    ...(typeof parsed.lastAppliedAt === 'string' ? { lastAppliedAt: parsed.lastAppliedAt } : {}),
    ...(typeof parsed.lastError === 'string' ? { lastError: parsed.lastError } : {}),
  }
}

/** 保存自动更新策略配置文件并返回保存后的完整策略。 */
export function saveUpdatePolicy(
  patch: Partial<ScaleUpdatePolicy>,
  homeDir: string = homedir(),
): ScaleUpdatePolicy {
  const current = readUpdatePolicy(homeDir)
  const interval = patch.checkIntervalHours
  const nextSource: ScaleUpdateSource =
    patch.source === 'github-release' || patch.source === 'npm'
      ? patch.source
      : (current.source ?? 'npm')
  const next: ScaleUpdatePolicy = {
    ...current,
    ...patch,
    version: 1,
    channel: patch.channel === 'beta' || patch.channel === 'stable' ? patch.channel : current.channel,
    checkIntervalHours: interval === 6 || interval === 24 || interval === 168 ? interval : current.checkIntervalHours,
    source: nextSource,
  }
  const filePath = getUpdatePolicyPath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf-8')
  appendLifecycleAudit(homeDir, {
    action: 'policy',
    target: 'update-policy',
    outcome: 'ok',
    detail: `source=${nextSource}, autoCheck=${next.autoCheck}, autoApply=${next.autoApply}, channel=${next.channel}, interval=${next.checkIntervalHours}h`,
  })
  return next
}

async function fetchNpmRegistryLatest(
  fetcher: typeof fetch,
  url: string,
  channel: ScaleUpdateChannel,
): Promise<{ latestVersion: string | null; releaseUrl?: string; assets?: ScaleReleaseAsset[] }> {
  const res = await fetcher(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { 'dist-tags'?: Record<string, string> }
  const tags = body['dist-tags'] ?? {}
  const latestVersion = (channel === 'beta' ? (tags.beta ?? tags.latest) : tags.latest) ?? null
  return { latestVersion }
}

async function fetchGithubReleaseLatest(
  fetcher: typeof fetch,
  url: string,
  channel: ScaleUpdateChannel,
): Promise<{ latestVersion: string | null; releaseUrl?: string; assets?: ScaleReleaseAsset[] }> {
  const res = await fetcher(url, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'scale-engine-updater' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`GitHub Releases HTTP ${res.status}`)
  const releases = (await res.json()) as Array<{
    tag_name?: string
    prerelease?: boolean
    draft?: boolean
    html_url?: string
    assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>
  }>
  const list = Array.isArray(releases) ? releases.filter(r => !r.draft && (channel === 'beta' || !r.prerelease)) : []
  const picked = list[0]
  if (!picked?.tag_name) return { latestVersion: null }
  const latestVersion = picked.tag_name.trim().replace(/^v/i, '')
  const assets: ScaleReleaseAsset[] = (picked.assets ?? [])
    .filter(a => typeof a.name === 'string' && typeof a.browser_download_url === 'string')
    .map(a => ({ name: String(a.name), downloadUrl: String(a.browser_download_url), size: a.size }))
  return { latestVersion, releaseUrl: picked.html_url, assets }
}

/** 检查 npm Registry 或 GitHub Releases 是否有可用更新（带缓存与离线降级）。 */
export async function checkScaleEngineUpdate(options: {
  homeDir?: string
  packageRoot?: string
  channel?: ScaleUpdateChannel
  source?: ScaleUpdateSource
  force?: boolean
  fetchImpl?: typeof fetch
  registryUrl?: string
  githubReleasesUrl?: string
} = {}): Promise<ScaleUpdateCheckResult> {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const currentVersion = readPackageVersionSafe(packageRoot)
  const installMode = detectScaleInstallMode(packageRoot)
  const policy = readUpdatePolicy(homeDir)
  const channel: ScaleUpdateChannel = options.channel ?? policy.channel
  const source: ScaleUpdateSource = options.source ?? policy.source ?? 'npm'

  if (!options.force && policy.lastCheckedAt && policy.latestVersion && (policy.source ?? 'npm') === source) {
    const elapsedMs = Date.now() - Date.parse(policy.lastCheckedAt)
    const maxAgeMs = policy.checkIntervalHours * 3600 * 1000
    if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < maxAgeMs) {
      return {
        ok: true,
        currentVersion,
        latestVersion: policy.latestVersion,
        channel,
        source,
        installMode,
        updateAvailable: compareSemver(policy.latestVersion, currentVersion) > 0,
        fromCache: true,
        offline: false,
        checkedAt: policy.lastCheckedAt,
        releaseUrl: policy.releaseUrl,
        policy,
      }
    }
  }

  const nowIso = new Date().toISOString()
  const fetcher = options.fetchImpl ?? globalThis.fetch
  try {
    const fetched = source === 'github-release'
      ? await fetchGithubReleaseLatest(fetcher, options.githubReleasesUrl ?? DEFAULT_GITHUB_RELEASES_URL, channel)
      : await fetchNpmRegistryLatest(fetcher, options.registryUrl ?? DEFAULT_REGISTRY_URL, channel)
    const updatedPolicy = savePolicyInternal(homeDir, {
      ...policy,
      channel,
      source,
      lastCheckedAt: nowIso,
      latestVersion: fetched.latestVersion ?? undefined,
      releaseUrl: fetched.releaseUrl,
      lastError: undefined,
    })
    return {
      ok: true,
      currentVersion,
      latestVersion: fetched.latestVersion,
      channel,
      source,
      installMode,
      updateAvailable: Boolean(fetched.latestVersion && compareSemver(fetched.latestVersion, currentVersion) > 0),
      fromCache: false,
      offline: false,
      checkedAt: nowIso,
      releaseUrl: fetched.releaseUrl,
      assets: fetched.assets,
      policy: updatedPolicy,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const updatedPolicy = savePolicyInternal(homeDir, { ...policy, source, lastCheckedAt: nowIso, lastError: reason })
    return {
      ok: false,
      currentVersion,
      latestVersion: policy.latestVersion ?? null,
      channel,
      source,
      installMode,
      updateAvailable: false,
      fromCache: false,
      offline: true,
      checkedAt: nowIso,
      reason: `无法连接 ${source === 'github-release' ? 'GitHub Releases' : 'npm Registry'} (${reason})，已保留当前本地版本信息`,
      policy: updatedPolicy,
    }
  }
}

function savePolicyInternal(homeDir: string, policy: ScaleUpdatePolicy): ScaleUpdatePolicy {
  const filePath = getUpdatePolicyPath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify(policy, null, 2), 'utf-8')
  return policy
}

function verifyOfflineArchiveChecksum(
  archivePath: string,
  buf: Buffer,
  expectedSha256?: string,
): { sha256: string; checksumVerified: boolean; mismatchError?: string } {
  const sha256 = computeSha256Hex(buf)
  let expected = expectedSha256?.trim().toLowerCase()
  if (!expected) {
    const siblingSumsPath = join(dirname(archivePath), 'SHA256SUMS.txt')
    const siblingText = readTextSafe(siblingSumsPath)
    if (siblingText) expected = parseSha256Sums(siblingText).get(basename(archivePath))
  }
  if (!expected) return { sha256, checksumVerified: false }
  if (expected !== sha256) {
    return {
      sha256,
      checksumVerified: false,
      mismatchError: `SHA-256 校验失败：期望 ${expected}，实际 ${sha256}`,
    }
  }
  return { sha256, checksumVerified: true }
}

function detectOfflineBundleKind(entries: Array<{ name: string; data: Buffer }>, archivePath?: string): OfflineArchiveKind {
  const names = new Set(entries.map(e => e.name))
  if (names.has('manifest.json') && entries.some(e => e.name.startsWith('plugins/antigravity/'))) {
    return 'all-agents'
  }
  if (names.has('orca-plugin.json')) return 'orca-plugin'
  if (names.has('.codex-plugin/plugin.json')) return 'codex-plugin'
  if (names.has('.codebuddy-plugin/plugin.json')) {
    return basename(archivePath ?? '').toLowerCase().includes('workbuddy') ? 'workbuddy-plugin' : 'codebuddy-plugin'
  }
  if (names.has('magpie-import.json')) return 'magpie-plugin'
  if (names.has('.claude-plugin/plugin.json')) return 'claude-plugin'
  if (names.has('.zcode-plugin/plugin.json')) return 'zcode-plugin'
  if (names.has('cordis.patch.yml')) return 'dsh-plugin'
  if (names.has('scale-shield.mjs')) return 'opencode-plugin'
  if (names.has('plugin.json') && names.has('mcp_config.json')) return 'antigravity-plugin'
  throw new Error('无法识别的离线插件包结构：缺少 plugin.json、orca-plugin.json、package.json 或 manifest.json')
}

function offlineKindToPlatformId(kind: Exclude<OfflineArchiveKind, 'all-agents'>): PluginPlatformId {
  switch (kind) {
    case 'antigravity-plugin': return 'antigravity'
    case 'claude-plugin': return 'claude-code'
    case 'zcode-plugin': return 'zcode'
    case 'orca-plugin': return 'orca'
    case 'codex-plugin': return 'codex'
    case 'codebuddy-plugin': return 'codebuddy'
    case 'workbuddy-plugin': return 'workbuddy'
    case 'opencode-plugin': return 'opencode'
    case 'magpie-plugin': return 'magpie'
    case 'dsh-plugin': return 'dsh'
  }
}

function writeExtractedSubtree(
  entries: Array<{ name: string; data: Buffer }>,
  prefix: string,
  targetDir: string,
): number {
  let count = 0
  for (const item of entries) {
    if (prefix && !item.name.startsWith(prefix)) continue
    const rel = prefix ? item.name.slice(prefix.length) : item.name
    if (!rel) continue
    const dest = join(targetDir, rel)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, item.data)
    count += 1
  }
  return count
}

function enableAntigravityOfflinePlugin(homeDir: string): void {
  const configDir = join(homeDir, '.gemini', 'config')
  const configPath = join(configDir, 'config.json')
  mkdirSync(configDir, { recursive: true })
  const existing = parseJsonObjectSafe(readTextSafe(configPath)) ?? {}
  const plugins = existing.plugins && typeof existing.plugins === 'object' ? { ...(existing.plugins as Record<string, unknown>) } : {}
  const prev = plugins['scale-engine'] && typeof plugins['scale-engine'] === 'object' ? (plugins['scale-engine'] as Record<string, unknown>) : {}
  plugins['scale-engine'] = { ...prev, enabled: prev.enabled === false ? false : true }
  const sidecars = existing.sidecars && typeof existing.sidecars === 'object' ? { ...(existing.sidecars as Record<string, unknown>) } : undefined
  if (sidecars) delete sidecars['scale-engine/dashboard']
  writeFileSync(configPath, JSON.stringify({ ...existing, plugins, ...(sidecars ? { sidecars } : {}) }, null, 2), 'utf-8')
}

function cleanupLegacySidecarsDir(pluginRoot: string): void {
  const legacyDir = join(pluginRoot, 'sidecars')
  if (!existsSync(legacyDir)) return
  try {
    rmSync(legacyDir, { recursive: true, force: true })
  } catch {
    try {
      rmSync(join(legacyDir, 'dashboard', 'sidecar.json'), { force: true })
    } catch {
      // Windows 下旧 Sidecar 进程锁定目录时跳过目录删除，待宿主重启后生效
    }
  }
}

function installSingleOfflineAgentFromAllBundle(
  agentId: string,
  entries: Array<{ name: string; data: Buffer }>,
  homeDir: string,
  runtimeDir: string,
): number {
  const mcpEntry = join(runtimeDir, 'bin', 'scale-mcp.mjs').replace(/\\/g, '/')
  if (agentId === 'antigravity') {
    const dir = join(homeDir, '.gemini', 'config', 'plugins', 'scale-engine')
    const written = writeExtractedSubtree(entries, 'plugins/antigravity/', dir)
    cleanupLegacySidecarsDir(dir)
    enableAntigravityOfflinePlugin(homeDir)
    return written
  }
  if (agentId === 'claude-code') return writeExtractedSubtree(entries, 'plugins/claude-code/', join(homeDir, '.claude', 'plugins', 'scale-engine'))
  if (agentId === 'zcode') return writeExtractedSubtree(entries, 'plugins/zcode/', join(homeDir, '.zcode', 'plugins', 'scale-engine'))
  if (agentId === 'opencode') {
    const ocDir = join(homeDir, '.config', 'opencode')
    const written = writeExtractedSubtree(entries, 'plugins/opencode/', ocDir)
    mergeOpenCodeMcpConfig(ocDir, runtimeDir, '.scale', mcpEntry)
    return written
  }
  if (agentId === 'magpie') return writeExtractedSubtree(entries, 'plugins/magpie/', join(homeDir, '.config', 'magpie', 'scale-engine-plugin'))
  if (agentId === 'codex') {
    const tomlPath = join(homeDir, '.codex', 'config.toml')
    mkdirSync(dirname(tomlPath), { recursive: true })
    const existing = readTextSafe(tomlPath) ?? ''
    writeFileSync(tomlPath, mergeCodexMcpToml(existing, runtimeDir, '.scale', mcpEntry), 'utf-8')
    return 1
  }
  if (agentId === 'workbuddy' || agentId === 'codebuddy') {
    const dir = agentId === 'workbuddy' ? '.workbuddy' : '.codebuddy'
    mergeMcpJsonFile(join(homeDir, dir, 'mcp.json'), runtimeDir, '.scale', mcpEntry)
    return 1
  }
  return 0
}

/**
 * 从 GitHub Releases 下载或本地获取的离线 ZIP 压缩包直接安装/升级多平台原生插件（含 SHA-256 校验）。
 */
export function installFromOfflineArchive(options: {
  archivePath: string
  expectedSha256?: string
  homeDir?: string
  agents?: string[]
  all?: boolean
  dryRun?: boolean
}): OfflineArchiveInstallResult {
  const homeDir = options.homeDir ?? homedir()
  const dryRun = Boolean(options.dryRun)
  if (!existsSync(options.archivePath)) {
    throw new Error(`离线压缩包不存在: ${options.archivePath}`)
  }

  const rawBuf = readFileSync(options.archivePath)
  const check = verifyOfflineArchiveChecksum(options.archivePath, rawBuf, options.expectedSha256)
  if (check.mismatchError) {
    throw new Error(check.mismatchError)
  }

  const entries = extractZipBuffer(rawBuf)
  const archiveKind = detectOfflineBundleKind(entries, options.archivePath)
  const manifestEntry = entries.find(
    e =>
      e.name === 'manifest.json'
      || e.name === 'orca-plugin.json'
      || e.name === 'package.json'
      || e.name.endsWith('plugin.json'),
  )
  const parsedMeta = parseJsonObjectSafe(manifestEntry?.data.toString('utf-8') ?? null)
  const version = typeof parsedMeta?.version === 'string' ? parsedMeta.version : undefined

  const targetAgents = resolveOfflineTargetAgents(archiveKind, homeDir, options.agents, options.all)
  const runtimeDir = join(homeDir, '.scale', 'offline-runtime')
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      archivePath: options.archivePath,
      archiveKind,
      version,
      sha256: check.sha256,
      checksumVerified: check.checksumVerified,
      targetAgents,
      installedFiles: 0,
      runtimeDir,
    }
  }

  let installedFiles = 0
  if (archiveKind === 'all-agents') {
    installedFiles += writeExtractedSubtree(entries, 'bin/', join(runtimeDir, 'bin'))
    installedFiles += writeExtractedSubtree(entries, 'standards/', join(runtimeDir, 'standards'))
    writeFileSync(join(runtimeDir, 'package.json'), JSON.stringify({ name: '@hongmaple0820/scale-engine', version: version ?? '0.58.0' }, null, 2), 'utf-8')
    try {
      registerSharedKernel({ homeDir, packageRoot: runtimeDir })
    } catch {
      // ignore if offline runtime lacks full bin entries
    }
    for (const agentId of targetAgents) {
      installedFiles += installSingleOfflineAgentFromAllBundle(agentId, entries, homeDir, runtimeDir)
    }
  } else {
    const dest = resolveStandaloneOfflineDest(archiveKind, homeDir)
    installedFiles += writeExtractedSubtree(entries, '', dest)
    if (archiveKind === 'antigravity-plugin') {
      cleanupLegacySidecarsDir(dest)
      enableAntigravityOfflinePlugin(homeDir)
    }
  }

  appendLifecycleAudit(homeDir, {
    action: 'install',
    target: `offline:${archiveKind}`,
    outcome: 'ok',
    detail: `agents=${targetAgents.join(',')}, files=${installedFiles}, verified=${check.checksumVerified}`,
  })
  return {
    ok: true,
    dryRun: false,
    archivePath: options.archivePath,
    archiveKind,
    version,
    sha256: check.sha256,
    checksumVerified: check.checksumVerified,
    targetAgents,
    installedFiles,
    runtimeDir: archiveKind === 'all-agents' ? runtimeDir : undefined,
  }
}

function resolveOfflineTargetAgents(
  kind: OfflineArchiveKind,
  homeDir: string,
  agents?: string[],
  all?: boolean,
): string[] {
  if (kind !== 'all-agents') return [offlineKindToPlatformId(kind)]
  const supported = new Set(['antigravity', 'claude-code', 'zcode', 'opencode', 'magpie', 'codex', 'workbuddy', 'codebuddy'])
  return selectTargetGlobalAgents({ all, agents, homeDir })
    .map(item => item.spec.id)
    .filter(id => supported.has(id))
}

function resolveStandaloneOfflineDest(kind: Exclude<OfflineArchiveKind, 'all-agents'>, homeDir: string): string {
  return getPlatformPluginSpec(offlineKindToPlatformId(kind)).defaultInstallDir(homeDir)
}

function buildUpdateFailureResult(params: {
  currentVersion: string
  targetVersion: string | null
  channel: ScaleUpdateChannel
  source: ScaleUpdateSource | 'archive'
  installMode: ScaleInstallMode
  reason: string
  command?: string
}): ScaleUpdateApplyResult {
  return {
    ok: false,
    dryRun: false,
    applied: false,
    blockedByDevLink: false,
    currentVersion: params.currentVersion,
    targetVersion: params.targetVersion,
    channel: params.channel,
    source: params.source,
    installMode: params.installMode,
    command: params.command,
    reason: params.reason,
  }
}

/** 执行 SCALE Engine 升级（支持 npm / GitHub Releases / 本地离线包）并同步已接入 Agent。 */
export async function applyScaleEngineUpdate(options: {
  homeDir?: string
  packageRoot?: string
  channel?: ScaleUpdateChannel
  source?: ScaleUpdateSource | 'archive'
  archivePath?: string
  expectedSha256?: string
  dryRun?: boolean
  fetchImpl?: typeof fetch
  execImpl?: ExecUpdateRunner
  registryUrl?: string
  githubReleasesUrl?: string
} = {}): Promise<ScaleUpdateApplyResult> {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const installMode = detectScaleInstallMode(packageRoot)
  const policy = readUpdatePolicy(homeDir)
  const requestedSource: ScaleUpdateSource | 'archive' =
    options.archivePath || options.source === 'archive' ? 'archive' : (options.source ?? policy.source ?? 'npm')

  if (requestedSource === 'archive') {
    if (!options.archivePath) {
      return {
        ok: false,
        dryRun: Boolean(options.dryRun ?? true),
        applied: false,
        blockedByDevLink: false,
        currentVersion: readPackageVersionSafe(packageRoot),
        targetVersion: null,
        channel: options.channel ?? policy.channel,
        source: 'archive',
        installMode,
        reason: '使用离线包更新时必须提供 archivePath',
      }
    }
    const offlineRes = installFromOfflineArchive({
      archivePath: options.archivePath,
      expectedSha256: options.expectedSha256,
      homeDir,
      dryRun: options.dryRun !== false,
    })
    let securityAutoHealed: string[] | undefined
    if (!offlineRes.dryRun && offlineRes.ok) {
      try {
        const healed = runSecurityL1AutoHeal({ homeDir })
        if (healed.length > 0) securityAutoHealed = healed
      } catch {
        // 安全 L1 静默自愈不阻断离线升级结果
      }
    }
    return {
      ok: offlineRes.ok,
      dryRun: offlineRes.dryRun,
      applied: !offlineRes.dryRun,
      blockedByDevLink: false,
      currentVersion: readPackageVersionSafe(packageRoot),
      targetVersion: offlineRes.version ?? null,
      channel: options.channel ?? policy.channel,
      source: 'archive',
      installMode,
      offlineResult: offlineRes,
      ...(securityAutoHealed ? { securityAutoHealed } : {}),
      reason: offlineRes.dryRun ? `可从离线包 (${offlineRes.archiveKind}) 更新 ${offlineRes.targetAgents.join(', ')}` : undefined,
    }
  }

  const check = await checkScaleEngineUpdate({
    homeDir,
    packageRoot,
    channel: options.channel,
    source: requestedSource,
    force: true,
    fetchImpl: options.fetchImpl,
    registryUrl: options.registryUrl,
    githubReleasesUrl: options.githubReleasesUrl,
  })
  const targetVersion = check.latestVersion
  const command = requestedSource === 'github-release'
    ? check.assets?.find(a => a.name.endsWith('all-agents-offline.zip'))?.downloadUrl ?? check.releaseUrl
    : (targetVersion ? `npm install -g ${NPM_PACKAGE_NAME}@${targetVersion}` : undefined)

  if (requestedSource === 'npm' && installMode === 'npm-link-dev') {
    appendLifecycleAudit(homeDir, {
      action: 'update',
      target: `${check.currentVersion} -> ${targetVersion ?? '?'}`,
      outcome: 'blocked',
      detail: 'blocked to protect npm-link-dev local repository',
    })
    return {
      ok: false,
      dryRun: Boolean(options.dryRun ?? true),
      applied: false,
      blockedByDevLink: true,
      currentVersion: check.currentVersion,
      targetVersion,
      channel: check.channel,
      source: requestedSource,
      installMode,
      command,
      reason: '当前处于本地源码链接模式（npm-link-dev），已保护性阻止 npm install -g 覆盖。请拉取源码后运行 npm run build，并执行同步刷新各 Agent。',
    }
  }

  if (options.dryRun !== false) {
    return {
      ok: true,
      dryRun: true,
      applied: false,
      blockedByDevLink: false,
      currentVersion: check.currentVersion,
      targetVersion,
      channel: check.channel,
      source: requestedSource,
      installMode,
      command,
      reason: check.updateAvailable
        ? `可从 ${check.currentVersion} 更新至 ${targetVersion}（来源：${requestedSource}），更新后将自动同步已检测 Agent`
        : '当前已是最新版本',
    }
  }

  if (!targetVersion || !check.updateAvailable) {
    return {
      ok: true,
      dryRun: false,
      applied: false,
      blockedByDevLink: false,
      currentVersion: check.currentVersion,
      targetVersion,
      channel: check.channel,
      source: requestedSource,
      installMode,
      reason: check.offline ? check.reason : '当前已是最新版本，无需升级',
    }
  }

  if (requestedSource === 'github-release') {
    return applyGithubReleaseOfflineUpdate(check, homeDir, options.fetchImpl ?? globalThis.fetch)
  }

  const runExec: ExecUpdateRunner = options.execImpl ?? ((cmd, args) => {
    execFileSync(cmd, args, { stdio: 'inherit' })
  })
  try {
    runExec(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '-g', `${NPM_PACKAGE_NAME}@${targetVersion}`])
    const syncReport = syncGlobalStandards({ homeDir })
    let pluginUpdate: PluginUpdateResult | undefined
    try {
      pluginUpdate = updatePlatformPlugins({ homeDir, packageRoot, apply: true })
    } catch {
      // 保留标准同步成功结果，避免单个插件更新失败阻断主升级流程
    }
    let securityAutoHealed: string[] | undefined
    try {
      const healed = runSecurityL1AutoHeal({ homeDir })
      if (healed.length > 0) securityAutoHealed = healed
    } catch {
      // 安全 L1 静默自愈不阻断主升级流程
    }
    savePolicyInternal(homeDir, { ...readUpdatePolicy(homeDir), lastAppliedAt: new Date().toISOString(), latestVersion: targetVersion })
    appendLifecycleAudit(homeDir, {
      action: 'update',
      target: `${check.currentVersion} -> ${targetVersion}`,
      outcome: 'ok',
      detail: `source=npm, synced=${syncReport.syncedCount}/${syncReport.totalSelected}${pluginUpdate ? `, pluginsUpdated=${pluginUpdate.updatedCount}` : ''}${securityAutoHealed ? `, securityL1=${securityAutoHealed.join(',')}` : ''}`,
    })
    return {
      ok: true,
      dryRun: false,
      applied: true,
      blockedByDevLink: false,
      currentVersion: check.currentVersion,
      targetVersion,
      channel: check.channel,
      source: 'npm',
      installMode,
      command,
      syncReport,
      ...(pluginUpdate ? { pluginUpdate } : {}),
      ...(securityAutoHealed ? { securityAutoHealed } : {}),
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    appendLifecycleAudit(homeDir, {
      action: 'update',
      target: `${check.currentVersion} -> ${targetVersion}`,
      outcome: 'error',
      detail: reason,
    })
    return buildUpdateFailureResult({
      currentVersion: check.currentVersion,
      targetVersion,
      channel: check.channel,
      source: 'npm',
      installMode,
      command,
      reason,
    })
  }
}

export type ExecUpdateRunner = (command: string, args: string[]) => void

async function applyGithubReleaseOfflineUpdate(
  check: ScaleUpdateCheckResult,
  homeDir: string,
  fetcher: typeof fetch,
): Promise<ScaleUpdateApplyResult> {
  const bundleAsset = check.assets?.find(a => a.name.endsWith('all-agents-offline.zip'))
  if (!bundleAsset) {
    return buildUpdateFailureResult({
      currentVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      channel: check.channel,
      source: 'github-release',
      installMode: check.installMode,
      reason: 'GitHub Release 中未附带 all-agents-offline.zip 离线包',
    })
  }
  const tmpDir = join(tmpdir(), `scale-gh-release-${Date.now()}`)
  mkdirSync(tmpDir, { recursive: true })
  const zipPath = join(tmpDir, bundleAsset.name)
  try {
    let expectedSha: string | undefined
    const sumAsset = check.assets?.find(a => a.name === 'SHA256SUMS.txt')
    if (sumAsset) {
      const sumRes = await fetcher(sumAsset.downloadUrl, { signal: AbortSignal.timeout(8000) })
      if (sumRes.ok) expectedSha = parseSha256Sums(await sumRes.text()).get(bundleAsset.name)
    }
    const zipRes = await fetcher(bundleAsset.downloadUrl, { signal: AbortSignal.timeout(30000) })
    if (!zipRes.ok) throw new Error(`下载离线包失败: HTTP ${zipRes.status}`)
    writeFileSync(zipPath, Buffer.from(await zipRes.arrayBuffer()))

    const offlineRes = installFromOfflineArchive({ archivePath: zipPath, expectedSha256: expectedSha, homeDir, dryRun: false })
    let securityAutoHealed: string[] | undefined
    try {
      const healed = runSecurityL1AutoHeal({ homeDir })
      if (healed.length > 0) securityAutoHealed = healed
    } catch {
      // 安全 L1 静默自愈不阻断离线升级结果
    }
    savePolicyInternal(homeDir, { ...readUpdatePolicy(homeDir), lastAppliedAt: new Date().toISOString(), latestVersion: check.latestVersion ?? undefined })
    return {
      ok: offlineRes.ok,
      dryRun: false,
      applied: true,
      blockedByDevLink: false,
      currentVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      channel: check.channel,
      source: 'github-release',
      installMode: check.installMode,
      command: bundleAsset.downloadUrl,
      offlineResult: offlineRes,
      ...(securityAutoHealed ? { securityAutoHealed } : {}),
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return buildUpdateFailureResult({
      currentVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      channel: check.channel,
      source: 'github-release',
      installMode: check.installMode,
      reason,
    })
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

/** 按策略执行后台自动检查，仅在全局安装模式且开启 `autoApply` 时自动升级并同步。 */
export async function maybeRunAutoUpdate(options: {
  homeDir?: string
  packageRoot?: string
  fetchImpl?: typeof fetch
  execImpl?: ExecUpdateRunner
  registryUrl?: string
} = {}): Promise<{ triggered: boolean; check?: ScaleUpdateCheckResult; apply?: ScaleUpdateApplyResult }> {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const policy = readUpdatePolicy(homeDir)
  if (!policy.autoCheck) return { triggered: false }

  const check = await checkScaleEngineUpdate({
    homeDir,
    packageRoot,
    channel: policy.channel,
    fetchImpl: options.fetchImpl,
    registryUrl: options.registryUrl,
  })
  if (!policy.autoApply || check.installMode !== 'npm-global' || !check.updateAvailable) {
    return { triggered: true, check }
  }
  const apply = await applyScaleEngineUpdate({
    homeDir,
    packageRoot,
    channel: policy.channel,
    dryRun: false,
    fetchImpl: options.fetchImpl,
    execImpl: options.execImpl,
    registryUrl: options.registryUrl,
  })
  return { triggered: true, check, apply }
}

/** 追加一条全局生命周期操作审计日志到 `~/.scale/lifecycle-audit.jsonl`。 */
export function appendLifecycleAudit(
  homeDir: string,
  entry: Omit<LifecycleAuditEntry, 'auditId' | 'timestamp'>,
): LifecycleAuditEntry {
  const full: LifecycleAuditEntry = {
    auditId: `life-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  }
  const path = getLifecycleAuditPath(homeDir)
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, `${JSON.stringify(full)}\n`, 'utf-8')
  return full
}

/** 读取全局生命周期操作审计日志（最新在前）。 */
export function readLifecycleAuditLog(homeDir: string = homedir()): LifecycleAuditEntry[] {
  const raw = readTextSafe(getLifecycleAuditPath(homeDir))
  if (!raw) return []
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try { return JSON.parse(line) as LifecycleAuditEntry } catch { return null }
    })
    .filter((entry): entry is LifecycleAuditEntry => entry !== null)
    .reverse()
}

/** 查询 10 大平台共享内核插件矩阵与漂移状态。 */
export function inspectGlobalPluginFleet(options: {
  homeDir?: string
  packageRoot?: string
} = {}): PluginFleetStatus {
  return inspectAllPlatformPlugins(options)
}
