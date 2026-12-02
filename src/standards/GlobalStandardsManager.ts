// SCALE Engine — Global Standards Manager
// 负责三层规范（核心宪法 + 细分模块 + 用户自定义层）的加载、自定义 CRUD、以及向全平台 Agent 幂等分发同步。

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildAntigravityHooksPayload } from '../adapters/AntigravityAdapter.js'
import {
  describeAgentUiPanel,
  resolveGlobalRulePath,
  selectTargetGlobalAgents,
  type AgentUiPanelMode,
  type GlobalAgentSpec,
} from '../adapters/GlobalAgentRegistry.js'
import {
  mergeCodexMcpToml,
  mergeMcpJsonFile,
  mergeOpenCodeMcpConfig,
  scaffoldClaudePluginBundle,
  scaffoldMagpieLibraryPluginBundle,
  scaffoldOpenCodeShieldPlugin,
  scaffoldZCodePluginBundle,
  copyScaleBrandAssets,
} from '../adapters/AgentPluginManifest.js'

const MARKER_BEGIN = '<!-- SCALE-STANDARDS:BEGIN -->'
const MARKER_END = '<!-- SCALE-STANDARDS:END -->'

export type RuleSeverity = 'block' | 'warn' | 'off'

export interface CustomRuleEntry {
  id: string
  title: string
  category: string
  severity: RuleSeverity
  guidance: string
  /** 可选：用于 CraftsmanshipGate 自定义正则扫描 */
  pattern?: string
  enabled: boolean
  updatedAt: string
}

export interface StandardsOverridesFile {
  version: 1
  disabledRules: string[]
  severityOverrides: Record<string, RuleSeverity>
  customRules: CustomRuleEntry[]
}

export interface StandardsBundle {
  packageRoot: string
  constitutionPath: string
  constitutionBody: string
  modulesDir: string
  modules: Array<{ id: string; fileName: string; path: string; content: string }>
  customDir: string
  localMarkdownPath: string
  localMarkdown: string
  overridesPath: string
  overrides: StandardsOverridesFile
  projectCustomPath?: string
  projectCustomMarkdown?: string
}

export interface AgentSyncItem {
  id: string
  displayName: string
  detected: boolean
  status: 'synced' | 'planned' | 'skipped'
  rulePath: string
  hooksPath?: string
  uiPanelMode: AgentUiPanelMode
  uiOpenHint: string
  note?: string
}

export interface GlobalSyncReport {
  ok: boolean
  dryRun: boolean
  homeDir: string
  syncedCount: number
  totalSelected: number
  customRulesCount: number
  sharedSkillsDir: string
  targets: AgentSyncItem[]
}

const DEFAULT_LOCAL_MARKDOWN = `# 用户自定义工程规范（升级永不覆盖）

> 在此添加或修改你的个人/团队规范；运行 \`scale sync-global\` 或通过 Dashboard 保存后会自动同步到全部已安装 Agent。
`

const DEFAULT_OVERRIDES: StandardsOverridesFile = {
  version: 1,
  disabledRules: [],
  severityOverrides: {},
  customRules: [],
}

/**
 * 解析 scale-engine 包根目录（向上查找包含 standards/constitution.md 与 package.json 的目录）。
 */
export function resolveScalePackageRoot(): string {
  const fromHere = dirname(fileURLToPath(import.meta.url))
  const candidates = [
    resolve(fromHere, '../..'),
    resolve(fromHere, '../../..'),
    process.cwd(),
  ]
  for (const dir of candidates) {
    if (existsSync(join(dir, 'standards', 'constitution.md')) && existsSync(join(dir, 'package.json'))) {
      return dir
    }
  }
  return resolve(fromHere, '../..')
}

export function getCustomStandardsDir(homeDir: string = homedir()): string {
  return join(homeDir, '.scale', 'custom-standards')
}

/**
 * 初始化用户自定义规范目录（~/.scale/custom-standards/），若已有文件则绝不覆盖。
 */
export function ensureCustomStandardsFiles(homeDir: string = homedir()): {
  customDir: string
  localMarkdownPath: string
  overridesPath: string
} {
  const customDir = getCustomStandardsDir(homeDir)
  mkdirSync(customDir, { recursive: true })
  const localMarkdownPath = join(customDir, 'rules.local.md')
  const overridesPath = join(customDir, 'overrides.json')
  if (!existsSync(localMarkdownPath)) {
    writeFileSync(localMarkdownPath, DEFAULT_LOCAL_MARKDOWN, 'utf-8')
  }
  if (!existsSync(overridesPath)) {
    writeFileSync(overridesPath, JSON.stringify(DEFAULT_OVERRIDES, null, 2), 'utf-8')
  }
  return { customDir, localMarkdownPath, overridesPath }
}

export function readOverridesFile(homeDir: string = homedir()): StandardsOverridesFile {
  const { overridesPath } = ensureCustomStandardsFiles(homeDir)
  try {
    const raw = JSON.parse(readFileSync(overridesPath, 'utf-8')) as Partial<StandardsOverridesFile>
    return {
      version: 1,
      disabledRules: Array.isArray(raw.disabledRules) ? raw.disabledRules.map(String) : [],
      severityOverrides: raw.severityOverrides && typeof raw.severityOverrides === 'object'
        ? { ...raw.severityOverrides }
        : {},
      customRules: Array.isArray(raw.customRules) ? raw.customRules : [],
    }
  } catch {
    return { ...DEFAULT_OVERRIDES, disabledRules: [], severityOverrides: {}, customRules: [] }
  }
}

export function writeOverridesFile(data: StandardsOverridesFile, homeDir: string = homedir()): string {
  const { overridesPath } = ensureCustomStandardsFiles(homeDir)
  writeFileSync(overridesPath, JSON.stringify(data, null, 2), 'utf-8')
  return overridesPath
}

/**
 * 读取三层完整规范集合：核心宪法 + 6 大细分模块 + 用户自定义层（+ 可选项目覆盖）。
 */
export function loadStandardsBundle(options: {
  homeDir?: string
  projectDir?: string
  packageRoot?: string
} = {}): StandardsBundle {
  const homeDir = options.homeDir ?? homedir()
  const packageRoot = options.packageRoot ?? resolveScalePackageRoot()
  const constitutionPath = join(packageRoot, 'standards', 'constitution.md')
  const modulesDir = join(packageRoot, 'standards', 'modules')

  const rawConstitution = existsSync(constitutionPath)
    ? readFileSync(constitutionPath, 'utf-8')
    : '# SCALE 工程宪法\n'
  const constitutionBody = stripFrontmatter(rawConstitution).trim()

  const modules: StandardsBundle['modules'] = []
  if (existsSync(modulesDir)) {
    for (const fileName of readdirSync(modulesDir).filter(f => f.endsWith('.md')).sort()) {
      const fullPath = join(modulesDir, fileName)
      modules.push({
        id: fileName.replace(/\.md$/, ''),
        fileName,
        path: fullPath,
        content: readFileSync(fullPath, 'utf-8'),
      })
    }
  }

  const { customDir, localMarkdownPath, overridesPath } = ensureCustomStandardsFiles(homeDir)
  const localMarkdown = readFileSync(localMarkdownPath, 'utf-8')
  const overrides = readOverridesFile(homeDir)

  let projectCustomPath: string | undefined
  let projectCustomMarkdown: string | undefined
  if (options.projectDir) {
    const candidate = join(options.projectDir, '.scale', 'custom-standards.md')
    if (existsSync(candidate)) {
      projectCustomPath = candidate
      projectCustomMarkdown = readFileSync(candidate, 'utf-8')
    }
  }

  return {
    packageRoot,
    constitutionPath,
    constitutionBody,
    modulesDir,
    modules,
    customDir,
    localMarkdownPath,
    localMarkdown,
    overridesPath,
    overrides,
    projectCustomPath,
    projectCustomMarkdown,
  }
}

/**
 * 渲染适用于所有 Agent 的精炼宪法正文（控制在 5KB 以内以保护规则上下文预算）。
 */
export function renderAgentRuleContent(
  bundle: StandardsBundle,
  options: { withAlwaysOnFrontmatter?: boolean; compactModuleRef?: string } = {},
): string {
  const header = options.withAlwaysOnFrontmatter ? '---\ntrigger: always_on\n---\n' : ''
  const moduleHint = options.compactModuleRef
    ? `\n> 细分规范模块目录：\`${options.compactModuleRef}\`；用户自定义层：\`${bundle.localMarkdownPath}\`\n`
    : ''
  return `${header}${bundle.constitutionBody}\n${moduleHint}`
}

/**
 * 渲染用户自定义规范文件（用于 Antigravity AGENTS.local.md 等独立承载用户规则）。
 */
export function renderCustomRulesMarkdown(bundle: StandardsBundle, withAlwaysOnFrontmatter: boolean): string {
  const prefix = withAlwaysOnFrontmatter ? '---\ntrigger: always_on\n---\n' : ''
  const activeCustom = bundle.overrides.customRules.filter(rule => rule.enabled)
  const structuredSection = activeCustom.length > 0
    ? `\n## 结构化自定义规则（overrides.json）\n${activeCustom
        .map(r => `- **[${r.id}]（${r.severity} · ${r.category}）${r.title}**：${r.guidance}`)
        .join('\n')}\n`
    : ''
  const disabledSection = bundle.overrides.disabledRules.length > 0
    ? `\n> 已关闭的内置规则：${bundle.overrides.disabledRules.join(', ')}\n`
    : ''

  return `${prefix}${bundle.localMarkdown.trim()}\n${structuredSection}${disabledSection}`
}

/**
 * 幂等合并标记段 <!-- SCALE-STANDARDS:BEGIN --> ... <!-- SCALE-STANDARDS:END -->，绝不破坏用户现有规则。
 */
export function mergeMarkedSection(existing: string, section: string): string {
  const block = `${MARKER_BEGIN}\n${section.trim()}\n${MARKER_END}`
  const start = existing.indexOf(MARKER_BEGIN)
  const end = existing.indexOf(MARKER_END)
  if (start >= 0 && end > start) {
    return `${existing.slice(0, start)}${block}${existing.slice(end + MARKER_END.length)}`
  }
  const trimmed = existing.trimEnd()
  return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`
}

/**
 * 把全局核心规范、自定义规则、Antigravity 插件（rules+hooks+skills）与共享 skills 同步到全部目标 Agent。
 */
export function syncGlobalStandards(options: {
  all?: boolean
  agents?: string[]
  dryRun?: boolean
  homeDir?: string
  packageRoot?: string
} = {}): GlobalSyncReport {
  const homeDir = options.homeDir ?? homedir()
  const dryRun = Boolean(options.dryRun)
  const bundle = loadStandardsBundle({ homeDir, packageRoot: options.packageRoot })
  const targets = selectTargetGlobalAgents({ all: options.all, agents: options.agents, homeDir })

  const sharedSkillsDir = join(homeDir, '.agents', 'skills')
  if (!dryRun) {
    syncCoreSkillsToDir(bundle.packageRoot, sharedSkillsDir)
  }

  const results: AgentSyncItem[] = []
  for (const { spec, detectedDir } of targets) {
    const rulePath = resolveGlobalRulePath(spec, homeDir)
    if (dryRun) {
      const uiPanel = describeAgentUiPanel(spec)
      results.push({
        id: spec.id,
        displayName: spec.displayName,
        detected: detectedDir !== null,
        status: 'planned',
        rulePath,
        hooksPath: spec.globalHooksPath ? join(homeDir, spec.globalHooksPath) : undefined,
        uiPanelMode: uiPanel.mode,
        uiOpenHint: uiPanel.openHint,
      })
      continue
    }

    const synced = applyTargetSync(spec, bundle, homeDir, detectedDir !== null)
    results.push(synced)
  }

  return {
    ok: true,
    dryRun,
    homeDir,
    syncedCount: results.filter(r => r.status === 'synced').length,
    totalSelected: results.length,
    customRulesCount: bundle.overrides.customRules.filter(r => r.enabled).length,
    sharedSkillsDir,
    targets: results,
  }
}

function applyTargetSync(
  spec: GlobalAgentSpec,
  bundle: StandardsBundle,
  homeDir: string,
  detected: boolean,
): AgentSyncItem {
  const rulePath = resolveGlobalRulePath(spec, homeDir)
  mkdirSync(dirname(rulePath), { recursive: true })

  if (spec.ruleMergeMode === 'antigravity-plugin' && spec.pluginDir) {
    return syncAntigravityPlugin(spec, bundle, homeDir, detected)
  }

  const customTail = renderCustomRulesMarkdown(bundle, false)
  const fullContent = `${renderAgentRuleContent(bundle, {
    withAlwaysOnFrontmatter: spec.supportsAlwaysOnFrontmatter,
    compactModuleRef: bundle.modulesDir,
  })}\n${customTail}`

  let hooksPath: string | undefined
  let note: string | undefined

  if (spec.ruleMergeMode === 'include-file' && spec.entryFilePath && spec.includeLine) {
    writeFileSync(rulePath, fullContent, 'utf-8')
    const entryPath = join(homeDir, spec.entryFilePath)
    mkdirSync(dirname(entryPath), { recursive: true })
    const existingEntry = existsSync(entryPath) ? readFileSync(entryPath, 'utf-8') : ''
    if (!existingEntry.includes(spec.includeLine)) {
      const nextEntry = existingEntry.trimEnd().length > 0
        ? `${existingEntry.trimEnd()}\n${spec.includeLine}\n`
        : `${spec.includeLine}\n`
      writeFileSync(entryPath, nextEntry, 'utf-8')
    }
    if (spec.id === 'claude-code' && spec.globalHooksPath) {
      hooksPath = join(homeDir, spec.globalHooksPath)
      mergeClaudeGlobalHooks(hooksPath, bundle.packageRoot)
      scaffoldClaudePluginBundle(join(homeDir, '.claude', 'plugins', 'scale-engine'), {
        packageRoot: bundle.packageRoot,
        version: readPackageVersion(bundle.packageRoot),
        skillsSourceDir: join(bundle.packageRoot, 'standards', 'skills'),
      })
      note = '已同步 Claude Code 规则、Hooks 与 .claude-plugin/plugin.json 插件包'
    }
  } else if (spec.ruleMergeMode === 'marked-section') {
    const existing = existsSync(rulePath) ? readFileSync(rulePath, 'utf-8') : ''
    const merged = mergeMarkedSection(existing, fullContent)
    writeFileSync(rulePath, merged, 'utf-8')
  } else {
    writeFileSync(rulePath, fullContent, 'utf-8')
  }

  if (spec.globalSkillsDir) {
    syncCoreSkillsToDir(bundle.packageRoot, join(homeDir, spec.globalSkillsDir))
  }
  // Keep brand resources available to every selected host, including those without native icon metadata.
  copyScaleBrandAssets(bundle.packageRoot, join(homeDir, '.scale', 'agent-assets', spec.id))
  const uiPanel = describeAgentUiPanel(spec)
  if (spec.id === 'deepseek-tui') {
    note = '规则已写入 .dsh/rules；DSH 运行时建议同时安装 @hongmaple0820/dsh-scale 插件以获得 pre-execute 拦截与 /scale-dashboard'
  } else if (spec.id === 'zcode') {
    scaffoldZCodePluginBundle(join(homeDir, '.zcode', 'plugins', 'scale-engine'), {
      packageRoot: bundle.packageRoot,
      version: readPackageVersion(bundle.packageRoot),
      skillsSourceDir: join(bundle.packageRoot, 'standards', 'skills'),
    })
    note = '已同步 ZCode 规则/Skills 与 .zcode-plugin/plugin.json 插件包（含 MCP App 与浏览器兜底引导）'
  } else if (spec.id === 'workbuddy' || spec.id === 'codebuddy') {
    const mcpDir = spec.id === 'workbuddy' ? '.workbuddy' : '.codebuddy'
    mergeMcpJsonFile(join(homeDir, mcpDir, 'mcp.json'), bundle.packageRoot)
    note = '已同步规则/Skills 与 mcp.json（支持 MCP App 对话内嵌面板与 scale open 浏览器兜底）'
  } else if (spec.id === 'codex') {
    const codexConfigPath = join(homeDir, '.codex', 'config.toml')
    mkdirSync(dirname(codexConfigPath), { recursive: true })
    const existingToml = existsSync(codexConfigPath) ? readFileSync(codexConfigPath, 'utf-8') : ''
    writeFileSync(codexConfigPath, mergeCodexMcpToml(existingToml, bundle.packageRoot), 'utf-8')
    note = '已同步 Codex 规则/Skills 与 config.toml [mcp_servers.scale]'
  } else if (spec.id === 'opencode') {
    const opencodeDir = join(homeDir, '.config', 'opencode')
    const mcpMerged = mergeOpenCodeMcpConfig(opencodeDir, bundle.packageRoot)
    hooksPath = scaffoldOpenCodeShieldPlugin(join(opencodeDir, 'plugins'), bundle.packageRoot)
    note = mcpMerged.updated
      ? '已同步 OpenCode 规则/Skills、opencode.json(c) mcp.scale 与 plugins/scale-shield.mjs 拦截插件'
      : '已同步 OpenCode 规则/Skills 与 plugins/scale-shield.mjs（opencode.jsonc 保留原样）'
  } else if (spec.id === 'magpie') {
    scaffoldMagpieLibraryPluginBundle(join(homeDir, '.config', 'magpie', 'scale-engine-plugin'), {
      packageRoot: bundle.packageRoot,
      version: readPackageVersion(bundle.packageRoot),
      skillsSourceDir: join(bundle.packageRoot, 'standards', 'skills'),
    })
    note = '已生成 Magpie Library 插件包（不直写 library.json）；运行 magpie library plugin import 即可在 Magpie 统一分发'
  }

  return {
    id: spec.id,
    displayName: spec.displayName,
    detected,
    status: 'synced',
    rulePath,
    hooksPath,
    uiPanelMode: uiPanel.mode,
    uiOpenHint: uiPanel.openHint,
    note,
  }
}

/**
 * 参照 agy-fast 组装 Antigravity 原生插件目录：~/.gemini/config/plugins/scale-engine/
 */
function syncAntigravityPlugin(
  spec: GlobalAgentSpec,
  bundle: StandardsBundle,
  homeDir: string,
  detected: boolean,
): AgentSyncItem {
  const pluginRoot = join(homeDir, spec.pluginDir!)
  const rulesDir = join(pluginRoot, 'rules')
  const standardsCopyDir = join(pluginRoot, 'standards', 'modules')
  const skillsDir = join(pluginRoot, 'skills')
  const scriptsDir = join(pluginRoot, 'scripts')
  const sidecarDir = join(pluginRoot, 'sidecars', 'dashboard')

  mkdirSync(rulesDir, { recursive: true })
  mkdirSync(standardsCopyDir, { recursive: true })
  mkdirSync(skillsDir, { recursive: true })
  mkdirSync(scriptsDir, { recursive: true })
  mkdirSync(sidecarDir, { recursive: true })

  // 1. plugin.json
  const version = readPackageVersion(bundle.packageRoot)
  writeFileSync(join(pluginRoot, 'plugin.json'), JSON.stringify({
    name: 'scale-engine',
    displayName: 'SCALE Engine Standards',
    version,
    description: 'Executable engineering standards, craftsmanship gates, and reviewable self-evolution.',
    license: 'MIT',
  }, null, 2), 'utf-8')

  // 2. rules/AGENTS.md (always_on 核心宪法, <= 5KB) & rules/AGENTS.local.md (用户自定义规则)
  const rulePath = join(rulesDir, 'AGENTS.md')
  writeFileSync(
    rulePath,
    renderAgentRuleContent(bundle, {
      withAlwaysOnFrontmatter: true,
      compactModuleRef: standardsCopyDir,
    }),
    'utf-8',
  )
  const localRulePath = join(rulesDir, 'AGENTS.local.md')
  writeFileSync(localRulePath, renderCustomRulesMarkdown(bundle, true), 'utf-8')

  // 3. 同步细分模块副本到插件目录，便于跨工作区快速 read_file
  for (const mod of bundle.modules) {
    writeFileSync(join(standardsCopyDir, mod.fileName), mod.content, 'utf-8')
  }

  // 4. 同步轻量 hook 入口脚本 + 生成 Antigravity hooks.json
  const gateBootstrapPath = join(scriptsDir, 'antigravity-gate.mjs')
  writeFileSync(gateBootstrapPath, buildAntigravityPluginHookScript(bundle.packageRoot), 'utf-8')

  const hooksPath = join(pluginRoot, 'hooks.json')
  const hooksJson = {
    'scale-engine-governance': buildAntigravityHooksPayload(
      event => `node "${gateBootstrapPath.replace(/\\/g, '/')}" --event ${event}`,
    ),
  }
  writeFileSync(hooksPath, JSON.stringify(hooksJson, null, 2), 'utf-8')

  // 5. 同步核心 skills
  syncCoreSkillsToDir(bundle.packageRoot, skillsDir)

  // 6. 装配 Sidecar Web UI 面板（~/.gemini/config/plugins/scale-engine/sidecars/dashboard/）
  writeFileSync(
    join(sidecarDir, 'package.json'),
    JSON.stringify({
      name: 'scale-dashboard-sidecar',
      version,
      type: 'module',
      private: true,
    }, null, 2),
    'utf-8',
  )
  writeFileSync(
    join(sidecarDir, 'sidecar.json'),
    JSON.stringify({
      command: 'node',
      args: ['main.mjs'],
      restart_policy: 'on-failure',
      display_name: 'SCALE Dashboard',
      description: 'SCALE Engine 治理控制台：工作流阶段、Shield 拦截、高风险操作确认与 Shadow Replay 证据视图。',
      has_web_ui: true,
      agent_permissions: {
        allows_user_interactions: false,
      },
      ui_config: {
        display_name: 'SCALE Dashboard',
        views: [
          {
            path: '/',
            entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
            title: 'SCALE Dashboard',
          },
        ],
      },
    }, null, 2),
    'utf-8',
  )
  writeFileSync(
    join(sidecarDir, 'main.mjs'),
    buildAntigravityDashboardSidecarScript(bundle.packageRoot),
    'utf-8',
  )

  // Keep the same logo assets beside the Antigravity plugin bundle.
  copyScaleBrandAssets(bundle.packageRoot, join(pluginDir, 'scale-engine'))

  // 7. 幂等启用 Antigravity config.json 中的插件与 Sidecar（尊重显式 enabled: false）
  ensureAntigravitySidecarEnabled(homeDir)

  const uiPanel = describeAgentUiPanel(spec)
  return {
    id: spec.id,
    displayName: spec.displayName,
    detected,
    status: 'synced',
    rulePath,
    hooksPath,
    uiPanelMode: uiPanel.mode,
    uiOpenHint: uiPanel.openHint,
    note: '已装配 Antigravity 原生插件（always_on 宪法 + 自定义规则 + 4 阶段 Hooks + 按需 Skills + Sidecar Dashboard 面板）',
  }
}

function readPackageVersion(packageRoot: string, fallback = '0.58.0'): string {
  const pkgPath = join(packageRoot, 'package.json')
  try {
    if (existsSync(pkgPath)) {
      return String((JSON.parse(readFileSync(pkgPath, 'utf-8')) as { version?: string }).version ?? fallback)
    }
  } catch {
    // keep fallback version
  }
  return fallback
}

function buildAntigravityPluginHookScript(packageRoot: string): string {
  const distGate = resolve(packageRoot, 'dist', 'hooks', 'antigravity-gate.js').replace(/\\/g, '/')
  return `#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const target = ${JSON.stringify(distGate)}
if (!existsSync(target)) {
  process.stdout.write('{}')
  process.exit(0)
}
try {
  await import(pathToFileURL(target).href)
} catch {
  process.stdout.write('{}')
}
`
}

/** 生成 Antigravity Sidecar 后端入口：拉起本地 SCALE Dashboard 并向 Sidecar AUX_PANE 宿主页嵌入完整控制台。 */
function buildAntigravityDashboardSidecarScript(packageRoot: string): string {
  const defaultProjectDir = resolve(packageRoot).replace(/\\/g, '/')
  const distDashboardServer = resolve(packageRoot, 'dist', 'dashboard', 'DashboardServer.js').replace(/\\/g, '/')
  const distHttpConfig = resolve(packageRoot, 'dist', 'api', 'DashboardHttpConfig.js').replace(/\\/g, '/')
  return `#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const DEFAULT_PROJECT_DIR = ${JSON.stringify(defaultProjectDir)}
const DIST_DASHBOARD_SERVER = ${JSON.stringify(distDashboardServer)}
const DIST_HTTP_CONFIG = ${JSON.stringify(distHttpConfig)}

const isSmoke = process.argv.includes('--smoke')

function renderHostHtml(dashboardUrl) {
  const safeUrl = String(dashboardUrl).replace(/"/g, '&quot;')
  return \`<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SCALE Dashboard</title>
  <script src="/preload.js"></script>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0f1117; }
    iframe { border: 0; width: 100vw; height: 100vh; display: block; }
  </style>
</head>
<body>
  <iframe src="\${safeUrl}" allow="clipboard-read; clipboard-write"></iframe>
</body>
</html>\`
}

async function main() {
  if (!existsSync(DIST_DASHBOARD_SERVER) || !existsSync(DIST_HTTP_CONFIG)) {
    throw new Error(\`SCALE Dashboard build artifacts not found under \${DEFAULT_PROJECT_DIR}/dist\`)
  }

  let app = null
  if (!isSmoke) {
    try {
      const sdk = await import('sidecar_sdk')
      const SidecarApp = sdk.SidecarApp ?? sdk.default?.SidecarApp
      if (typeof SidecarApp === 'function') {
        app = new SidecarApp()
      }
    } catch {
      app = null
    }
  }

  const [{ DashboardServer }, { resolveDashboardLaunchPlan }] = await Promise.all([
    import(pathToFileURL(DIST_DASHBOARD_SERVER).href),
    import(pathToFileURL(DIST_HTTP_CONFIG).href),
  ])

  const projectDir = process.env.SCALE_DASHBOARD_PROJECT_DIR || app?.config?.workspaceRoot || app?.config?.projectDir || DEFAULT_PROJECT_DIR
  const plan = await resolveDashboardLaunchPlan({
    ...process.env,
    SCALE_DASHBOARD_HOST: process.env.SCALE_DASHBOARD_HOST || '127.0.0.1',
    SCALE_DASHBOARD_PORT: process.env.SCALE_DASHBOARD_PORT || '3847',
    SCALE_DASHBOARD_AUTO_PORT: process.env.SCALE_DASHBOARD_AUTO_PORT || '1',
    SCALE_DASHBOARD_PROJECT_DIR: projectDir,
  }, projectDir)

  const project = plan.projects[0]
  if (!project) {
    throw new Error('No dashboard project resolved from launch plan')
  }

  const server = new DashboardServer({
    port: project.port,
    host: project.host,
    projectDir: project.projectDir,
    scaleDir: project.scaleDir,
    projectName: project.name,
    projectUrl: project.url,
    currentProjectId: project.id,
    projects: plan.projects,
  })
  await server.start()

  const shutdown = () => {
    try { server.stop() } catch { /* ignore */ }
    process.exit(0)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)

  if (isSmoke) {
    try {
      const res = await fetch(\`\${project.url}/api/health\`)
      if (!res.ok) {
        throw new Error(\`Dashboard health check failed with status \${res.status}\`)
      }
      process.stdout.write(JSON.stringify({
        ok: true,
        dashboardUrl: project.url,
        projectDir: project.projectDir,
        healthStatus: res.status,
      }) + '\\n')
    } finally {
      server.stop()
    }
    process.exit(0)
  }

  if (app) {
    app.page('/', () => renderHostHtml(project.url))
    app.api('/api/health', () => ({ ok: true, dashboardUrl: project.url, projectDir: project.projectDir }), 'GET')
    app.run()
    return
  }

  process.stdout.write(\`SCALE Dashboard sidecar running at \${project.url}\\n\`)
  await new Promise(() => { /* keep alive until signal */ })
}

main().catch((err) => {
  process.stderr.write(\`[scale-dashboard-sidecar] \${err instanceof Error ? err.stack || err.message : String(err)}\\n\`)
  process.exit(1)
})
`
}

/** 幂等启用 Antigravity ~/.gemini/config/config.json 中的 scale-engine 插件与 Dashboard Sidecar。 */
function ensureAntigravitySidecarEnabled(homeDir: string): void {
  const configDir = join(homeDir, '.gemini', 'config')
  const configPath = join(configDir, 'config.json')
  mkdirSync(configDir, { recursive: true })

  let existing: Record<string, unknown> = {}
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, 'utf-8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      existing = { ...(parsed as Record<string, unknown>) }
    } catch {
      return // 解析失败绝不覆盖用户原有 ~/.gemini/config/config.json
    }
  }

  const plugins = (existing.plugins && typeof existing.plugins === 'object' && !Array.isArray(existing.plugins))
    ? { ...(existing.plugins as Record<string, unknown>) }
    : {}
  const prevPlugin = (plugins['scale-engine'] && typeof plugins['scale-engine'] === 'object' && !Array.isArray(plugins['scale-engine']))
    ? (plugins['scale-engine'] as Record<string, unknown>)
    : {}
  plugins['scale-engine'] = {
    ...prevPlugin,
    enabled: prevPlugin.enabled === false ? false : true,
  }

  const sidecars = (existing.sidecars && typeof existing.sidecars === 'object' && !Array.isArray(existing.sidecars))
    ? { ...(existing.sidecars as Record<string, unknown>) }
    : {}
  const prevSidecar = (sidecars['scale-engine/dashboard'] && typeof sidecars['scale-engine/dashboard'] === 'object' && !Array.isArray(sidecars['scale-engine/dashboard']))
    ? (sidecars['scale-engine/dashboard'] as Record<string, unknown>)
    : {}
  sidecars['scale-engine/dashboard'] = {
    ...prevSidecar,
    enabled: prevSidecar.enabled === false ? false : true,
    schemaVersion: typeof prevSidecar.schemaVersion === 'number' ? prevSidecar.schemaVersion : 1,
  }

  writeFileSync(configPath, JSON.stringify({ ...existing, plugins, sidecars }, null, 2), 'utf-8')
}

function mergeClaudeGlobalHooks(settingsPath: string, packageRoot: string): void {
  mkdirSync(dirname(settingsPath), { recursive: true })
  let existing: Record<string, unknown> = {}
  if (existsSync(settingsPath)) {
    try {
      existing = JSON.parse(readFileSync(settingsPath, 'utf-8')) as Record<string, unknown>
    } catch {
      return // 解析失败绝不破坏用户原有 ~/.claude/settings.json
    }
  }
  const distGate = resolve(packageRoot, 'dist', 'hooks', 'antigravity-gate.js').replace(/\\/g, '/')
  const hooks = (existing.hooks && typeof existing.hooks === 'object' ? { ...(existing.hooks as Record<string, unknown>) } : {}) as Record<string, unknown[]>
  const marker = 'antigravity-gate.js'

  const ensureEventHook = (eventName: string, matcher: string, cmd: string) => {
    const list = Array.isArray(hooks[eventName]) ? [...hooks[eventName]] : []
    const already = list.some(item => JSON.stringify(item).includes(marker))
    if (!already) {
      list.push({
        matcher,
        hooks: [{ type: 'command', command: cmd, timeout: 8 }],
      })
    }
    hooks[eventName] = list
  }

  ensureEventHook('PreToolUse', 'Bash|Edit|Write', `node "${distGate}" --event PreToolUse --claude`)
  ensureEventHook('Stop', '', `node "${distGate}" --event Stop --claude`)

  writeFileSync(settingsPath, JSON.stringify({ ...existing, hooks }, null, 2), 'utf-8')
}

function syncCoreSkillsToDir(packageRoot: string, targetSkillsDir: string): void {
  const sourceSkillsDir = join(packageRoot, 'standards', 'skills')
  if (!existsSync(sourceSkillsDir)) return
  mkdirSync(targetSkillsDir, { recursive: true })
  for (const entry of readdirSync(sourceSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const srcSkillMd = join(sourceSkillsDir, entry.name, 'SKILL.md')
    if (!existsSync(srcSkillMd)) continue
    const destDir = join(targetSkillsDir, entry.name)
    mkdirSync(destDir, { recursive: true })
    copyFileSync(srcSkillMd, join(destDir, 'SKILL.md'))
  }
}

export function addOrUpdateCustomRule(
  input: Omit<CustomRuleEntry, 'updatedAt'>,
  options: { homeDir?: string; sync?: boolean } = {},
): { overrides: StandardsOverridesFile; syncReport?: GlobalSyncReport } {
  const homeDir = options.homeDir ?? homedir()
  const overrides = readOverridesFile(homeDir)
  const nextRule: CustomRuleEntry = {
    ...input,
    updatedAt: new Date().toISOString(),
  }
  const idx = overrides.customRules.findIndex(r => r.id === input.id)
  if (idx >= 0) {
    overrides.customRules[idx] = nextRule
  } else {
    overrides.customRules.push(nextRule)
  }
  writeOverridesFile(overrides, homeDir)
  const syncReport = options.sync === false ? undefined : syncGlobalStandards({ homeDir })
  return { overrides, syncReport }
}

export function deleteCustomRule(
  ruleId: string,
  options: { homeDir?: string; sync?: boolean } = {},
): { removed: boolean; overrides: StandardsOverridesFile; syncReport?: GlobalSyncReport } {
  const homeDir = options.homeDir ?? homedir()
  const overrides = readOverridesFile(homeDir)
  const before = overrides.customRules.length
  overrides.customRules = overrides.customRules.filter(r => r.id !== ruleId)
  const removed = overrides.customRules.length !== before
  if (removed) writeOverridesFile(overrides, homeDir)
  const syncReport = removed && options.sync !== false ? syncGlobalStandards({ homeDir }) : undefined
  return { removed, overrides, syncReport }
}

export function setRuleEnabled(
  ruleId: string,
  enabled: boolean,
  options: { homeDir?: string; sync?: boolean } = {},
): { overrides: StandardsOverridesFile; syncReport?: GlobalSyncReport } {
  const homeDir = options.homeDir ?? homedir()
  const overrides = readOverridesFile(homeDir)
  const custom = overrides.customRules.find(r => r.id === ruleId)
  if (custom) {
    custom.enabled = enabled
    custom.updatedAt = new Date().toISOString()
  }
  if (enabled) {
    overrides.disabledRules = overrides.disabledRules.filter(id => id !== ruleId)
  } else if (!overrides.disabledRules.includes(ruleId)) {
    overrides.disabledRules.push(ruleId)
  }
  writeOverridesFile(overrides, homeDir)
  const syncReport = options.sync === false ? undefined : syncGlobalStandards({ homeDir })
  return { overrides, syncReport }
}

function stripFrontmatter(md: string): string {
  if (!md.startsWith('---')) return md
  const end = md.indexOf('\n---', 3)
  if (end < 0) return md
  return md.slice(end + 4)
}
