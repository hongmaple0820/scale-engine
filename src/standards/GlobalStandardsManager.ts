// SCALE Engine — Global Standards Manager
// 负责三层规范（核心宪法 + 细分模块 + 用户自定义层）的加载、自定义 CRUD、以及向全平台 Agent 幂等分发同步。

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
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
  scaffoldAntigravityPluginBundle,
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

## 称呼与协作约定
- Agent 称呼：SCALE 主程助手
- 用户称呼：老板
- 沟通风格：结论前置、直接干练、给出文件行号与真实命令输出证据。
`

const DEFAULT_OVERRIDES: StandardsOverridesFile = {
  version: 1,
  disabledRules: [],
  severityOverrides: {},
  customRules: [],
}

/**
 * 解析 scale-engine 包根目录（兼容源码仓、npm 安装包与插件内 `bin/` 自包含运行目录）。
 */
export function resolveScalePackageRoot(): string {
  const fromHere = dirname(fileURLToPath(import.meta.url))
  const withPkgCandidates = [
    resolve(fromHere, '../..'),
    resolve(fromHere, '../../..'),
    resolve(fromHere, '..'),
    process.cwd(),
  ]
  for (const dir of withPkgCandidates) {
    if (existsSync(join(dir, 'standards', 'constitution.md')) && existsSync(join(dir, 'package.json'))) {
      return dir
    }
  }
  const standaloneCandidates = [
    resolve(fromHere, '..'),
    resolve(fromHere, '../..'),
    join(homedir(), '.scale', 'offline-runtime'),
    process.cwd(),
  ]
  for (const dir of standaloneCandidates) {
    if (existsSync(join(dir, 'standards', 'constitution.md'))) {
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
 * 组装 Antigravity 原生 MCP App 插件目录：~/.gemini/config/plugins/scale-engine/
 */
function syncAntigravityPlugin(
  spec: GlobalAgentSpec,
  bundle: StandardsBundle,
  homeDir: string,
  detected: boolean,
): AgentSyncItem {
  const pluginRoot = join(homeDir, spec.pluginDir!)
  const rulePath = join(pluginRoot, 'rules', 'AGENTS.md')
  const hooksPath = join(pluginRoot, 'hooks.json')
  const standardsCopyDir = join(pluginRoot, 'standards', 'modules')

  scaffoldAntigravityPluginBundle(pluginRoot, {
    packageRoot: bundle.packageRoot,
    version: readPackageVersion(bundle.packageRoot),
    skillsSourceDir: join(bundle.packageRoot, 'standards', 'skills'),
    ruleContent: renderAgentRuleContent(bundle, {
      withAlwaysOnFrontmatter: true,
      compactModuleRef: standardsCopyDir,
    }),
    localRuleContent: renderCustomRulesMarkdown(bundle, true),
    modules: bundle.modules.map(mod => ({ fileName: mod.fileName, content: mod.content })),
  })

  ensureAntigravityPluginEnabled(homeDir)
  copyScaleBrandAssets(bundle.packageRoot, pluginRoot)

  // 清理旧版冗余 Sidecar 目录；Windows 下若旧进程尚在运行导致目录锁定，安全降级仅移除清单与注册项
  const legacySidecarDir = join(pluginRoot, 'sidecars')
  if (existsSync(legacySidecarDir)) {
    try {
      rmSync(legacySidecarDir, { recursive: true, force: true })
    } catch {
      try {
        rmSync(join(legacySidecarDir, 'dashboard', 'sidecar.json'), { force: true })
      } catch {
        // ignore if locked by running Antigravity session until next restart
      }
    }
  }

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
    note: '已装配 Antigravity 原生插件（always_on 宪法 + mcp_config.json + global/aux_pane MCP App 面板 + 4 阶段 Hooks + 按需 Skills）',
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

/** 幂等启用 Antigravity ~/.gemini/config/config.json 中的 scale-engine 插件并清理遗留 sidecar 注册。 */
function ensureAntigravityPluginEnabled(homeDir: string): void {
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
    : undefined
  if (sidecars) delete sidecars['scale-engine/dashboard']

  writeFileSync(
    configPath,
    JSON.stringify({ ...existing, plugins, ...(sidecars ? { sidecars } : {}) }, null, 2),
    'utf-8',
  )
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
