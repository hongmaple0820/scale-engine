// SCALE Engine — Shared Multi-Host Plugin & MCP Manifest Builder
// 为 Claude Code、ZCode、WorkBuddy / CodeBuddy 与 Codex 生成同源 MCP 配置及标准插件包。

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { buildAntigravityHooksPayload } from './AntigravityAdapter.js'
import { buildThinKernelBridgeScript, buildThinShieldModuleScript } from '../plugins/SharedKernel.js'

/** SCALE MCP stdio 服务配置项，全宿主统一指向 dist/api/mcpStdio.js。 */
export interface ScaleMcpServerEntry {
  command: string
  args: string[]
  env: Record<string, string>
}

/** Claude Code `.claude-plugin/plugin.json` 标准插件清单。 */
export interface ClaudePluginManifest {
  name: string
  displayName: string
  version: string
  description: string
  skills: string
  hooks: string
  mcpServers: string
  ui: {
    protocol: 'mcp-apps-sep-1865'
    resourceUri: string
    fallbackCommand: string
  }
}

export interface PluginBundleScaffoldOptions {
  packageRoot: string
  version?: string
  scaleDir?: string
  skillsSourceDir?: string
  portable?: boolean
  runtimeMode?: 'shared' | 'portable'
  includeMarketplace?: boolean
  ruleContent?: string
  localRuleContent?: string
  modules?: Array<{ fileName: string; content: string }>
}

export interface BundledRuntimePaths {
  mcpFile: string
  gateFile: string
  shieldFile: string
  hasBundledMcp: boolean
  hasBundledGate: boolean
  hasBundledShield: boolean
}

const CODEX_MCP_MARKER_BEGIN = '# SCALE-MCP:BEGIN'
const CODEX_MCP_MARKER_END = '# SCALE-MCP:END'

function forwardSlashPath(p: string): string {
  return p.replace(/\\/g, '/')
}

/** 构建统一的 SCALE MCP stdio 启动项（支持独立离线入口覆盖）。 */
export function buildScaleMcpServerEntry(
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
  command = 'node',
): ScaleMcpServerEntry {
  const mcpStdioEntry = mcpEntryOverride
    ? forwardSlashPath(mcpEntryOverride)
    : forwardSlashPath(resolve(packageRoot, 'dist', 'api', 'mcpStdio.js'))
  return {
    command,
    args: [mcpStdioEntry],
    env: { SCALE_DIR: scaleDir },
  }
}

const MIN_STANDALONE_BUNDLE_BYTES = 4096

function isStandaloneBundleFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).size > MIN_STANDALONE_BUNDLE_BYTES
  } catch {
    return false
  }
}

function pickRuntimeEntry(packageRoot: string, bundleName: string, distRelativePath: string[]): {
  file: string
  bundled: boolean
} {
  const candidates = [
    resolve(packageRoot, 'dist', 'plugin-bundle', bundleName),
    resolve(packageRoot, 'bin', bundleName),
    resolve(homedir(), '.scale', 'offline-runtime', 'bin', bundleName),
  ]
  for (const candidate of candidates) {
    if (isStandaloneBundleFile(candidate)) {
      return { file: candidate, bundled: true }
    }
  }
  return { file: resolve(packageRoot, ...distRelativePath), bundled: false }
}

/** 探测优先使用的自包含单文件运行时产物（兼容插件自身 bin/ 与离线目录，防止自覆盖退化）。 */
export function resolveBundledRuntimeFiles(packageRoot: string): BundledRuntimePaths {
  const mcp = pickRuntimeEntry(packageRoot, 'scale-mcp.mjs', ['dist', 'api', 'mcpStdio.js'])
  const gate = pickRuntimeEntry(packageRoot, 'scale-gate.mjs', ['dist', 'hooks', 'antigravity-gate.js'])
  const shield = pickRuntimeEntry(packageRoot, 'scale-shield.mjs', ['dist', 'shield', 'ProtectedPaths.js'])
  return {
    mcpFile: mcp.file,
    gateFile: gate.file,
    shieldFile: shield.file,
    hasBundledMcp: mcp.bundled,
    hasBundledGate: gate.bundled,
    hasBundledShield: shield.bundled,
  }
}

function writeThinEsmWrapper(destPath: string, targetFile: string, isGateWrapper = false): void {
  const targetRef = JSON.stringify(forwardSlashPath(targetFile))
  // Antigravity PreToolUse 协议要求缺失目标时明确输出 decision: allow，否则空 {} 会被宿主当成拒绝
  const failOpenExpr = isGateWrapper
    ? `const agyPre = process.argv.includes('PreToolUse') && !process.argv.includes('--claude'); process.stdout.write(agyPre ? '{"decision":"allow"}' : '{}'); `
    : ''
  const content = [
    '#!/usr/bin/env node',
    "import { existsSync } from 'node:fs'",
    "import { pathToFileURL } from 'node:url'",
    `const target = ${targetRef}`,
    `if (!existsSync(target)) { ${failOpenExpr}process.exit(0) }`,
    'await import(pathToFileURL(target).href)',
    '',
  ].join('\n')
  writeFileSync(destPath, content, 'utf-8')
}

function syncRuntimeBinary(srcPath: string, destPath: string, isBundled: boolean, isGate: boolean): void {
  if (isBundled) {
    if (resolve(srcPath) !== resolve(destPath)) {
      copyFileSync(srcPath, destPath)
    }
    return
  }
  // 插件自包含 bin/ 已经存在有效单文件产物时，绝不用空薄包装覆盖自己
  if (isStandaloneBundleFile(destPath)) return
  writeThinEsmWrapper(destPath, srcPath, isGate)
}

/**
 * 安装双模运行时入口：
 * - `shared` 模式：写入薄壳桥接（优先加载 ~/.scale/kernel/runtime.json 共享内核，自动 fallback 到 bin/offline/*）
 * - `portable` 模式：在薄壳桥接基础上同时拷贝离线自包含 bundle 到 `bin/offline/` 与 `ui/dashboard.html`
 */
export function installPluginRuntimeEntries(
  packageRoot: string,
  targetDir: string,
  mode: 'shared' | 'portable' = 'shared',
  portable = false,
): {
  mcpPath: string
  gatePath: string
  shieldPath: string
  mode: 'shared' | 'portable'
} {
  const runtime = resolveBundledRuntimeFiles(packageRoot)
  const binDir = join(targetDir, 'bin')
  mkdirSync(binDir, { recursive: true })

  const mcpDest = join(binDir, 'scale-mcp.mjs')
  const gateDest = join(binDir, 'scale-gate.mjs')
  const shieldLoaderDest = join(binDir, 'scale-shield-loader.mjs')

  writeFileSync(
    mcpDest,
    buildThinKernelBridgeScript('mcpStdio', {
      offlineFallbackRelPath: './offline/scale-mcp.mjs',
      hardcodedFallbackPath: portable ? undefined : runtime.mcpFile,
      isGate: false,
    }),
    'utf-8',
  )
  writeFileSync(
    gateDest,
    buildThinKernelBridgeScript('antigravityGate', {
      offlineFallbackRelPath: './offline/scale-gate.mjs',
      hardcodedFallbackPath: portable ? undefined : runtime.gateFile,
      isGate: true,
    }),
    'utf-8',
  )
  writeFileSync(
    shieldLoaderDest,
    buildThinShieldModuleScript({
      offlineFallbackRelPath: './offline/scale-shield.mjs',
      hardcodedFallbackPath: portable ? undefined : runtime.shieldFile,
    }),
    'utf-8',
  )

  if (mode === 'portable') {
    const offlineDir = join(binDir, 'offline')
    mkdirSync(offlineDir, { recursive: true })
    if (runtime.hasBundledMcp && resolve(runtime.mcpFile) !== resolve(join(offlineDir, 'scale-mcp.mjs'))) {
      copyFileSync(runtime.mcpFile, join(offlineDir, 'scale-mcp.mjs'))
    }
    if (runtime.hasBundledGate && resolve(runtime.gateFile) !== resolve(join(offlineDir, 'scale-gate.mjs'))) {
      copyFileSync(runtime.gateFile, join(offlineDir, 'scale-gate.mjs'))
    }
    if (runtime.hasBundledShield && resolve(runtime.shieldFile) !== resolve(join(offlineDir, 'scale-shield.mjs'))) {
      copyFileSync(runtime.shieldFile, join(offlineDir, 'scale-shield.mjs'))
    }
  }

  return {
    mcpPath: mcpDest,
    gatePath: gateDest,
    shieldPath: shieldLoaderDest,
    mode,
  }
}

/**
 * 将独立运行时、宪法文本与 SVG 图标拷贝到目标插件目录，确保脱离源码仓库也可完整运行。
 * 当 `runtimeMode === 'shared'` 时仅写入薄壳共用内核桥接（自动 fallback 离线包）。
 */
export function copyBundledRuntimeIntoPlugin(
  packageRoot: string,
  targetDir: string,
  runtimeMode?: 'shared' | 'portable',
  portable = false,
): {
  mcpPath: string
  gatePath: string
  logoPath?: string
  standalone: boolean
} {
  const runtime = resolveBundledRuntimeFiles(packageRoot)
  const binDir = join(targetDir, 'bin')
  mkdirSync(binDir, { recursive: true })

  let mcpDest = join(binDir, 'scale-mcp.mjs')
  let gateDest = join(binDir, 'scale-gate.mjs')
  let standalone = runtime.hasBundledMcp && runtime.hasBundledGate

  if (runtimeMode === 'shared') {
    const installed = installPluginRuntimeEntries(packageRoot, targetDir, 'shared', portable)
    mcpDest = installed.mcpPath
    gateDest = installed.gatePath
    standalone = false
  } else {
    syncRuntimeBinary(runtime.mcpFile, mcpDest, runtime.hasBundledMcp, false)
    syncRuntimeBinary(runtime.gateFile, gateDest, runtime.hasBundledGate, true)
    if (runtimeMode === 'portable') {
      installPluginRuntimeEntries(packageRoot, targetDir, 'portable', portable)
    }
  }

  const constitutionSrc = join(packageRoot, 'standards', 'constitution.md')
  if (existsSync(constitutionSrc)) {
    const standardsDir = join(targetDir, 'standards')
    mkdirSync(standardsDir, { recursive: true })
    const constitutionDest = join(standardsDir, 'constitution.md')
    if (resolve(constitutionSrc) !== resolve(constitutionDest)) {
      copyFileSync(constitutionSrc, constitutionDest)
    }
  }

  const brandIconSrc = join(packageRoot, 'assets', 'brand', 'scale-engine-icon.svg')
  const fallbackLogoSrc = join(packageRoot, 'standards', 'assets', 'logo.svg')
  const logoSrc = existsSync(brandIconSrc) ? brandIconSrc : fallbackLogoSrc
  let logoPath: string | undefined
  if (existsSync(logoSrc)) {
    const assetsDir = join(targetDir, 'assets')
    mkdirSync(assetsDir, { recursive: true })
    logoPath = join(assetsDir, 'logo.svg')
    if (resolve(logoSrc) !== resolve(logoPath)) {
      copyFileSync(logoSrc, logoPath)
    }
  }

  const distStudioHtml = resolve(packageRoot, 'dist', 'plugin-bundle', 'dashboard-app.html')
  const bundledStudioHtml = resolve(packageRoot, 'ui', 'dashboard.html')
  const studioHtmlSrc = existsSync(distStudioHtml) ? distStudioHtml : bundledStudioHtml
  if (existsSync(studioHtmlSrc)) {
    const uiDir = join(targetDir, 'ui')
    mkdirSync(uiDir, { recursive: true })
    const uiDest = join(uiDir, 'dashboard.html')
    if (resolve(studioHtmlSrc) !== resolve(uiDest)) {
      copyFileSync(studioHtmlSrc, uiDest)
    }
  }

  return {
    mcpPath: mcpDest,
    gatePath: gateDest,
    logoPath,
    standalone,
  }
}

/** 构建 Claude Code `.claude-plugin/plugin.json` 清单。 */
export function buildClaudePluginManifest(options: {
  packageRoot: string
  version?: string
  scaleDir?: string
}): ClaudePluginManifest {
  return {
    name: 'scale-engine',
    displayName: 'SCALE Engine Governance',
    version: options.version ?? '0.58.0',
    description: 'Executable engineering standards, Shield gates, Cortex instincts, and SEP-1865 MCP App launcher.',
    skills: './skills',
    hooks: './hooks/hooks.json',
    mcpServers: './.mcp.json',
    ui: {
      protocol: 'mcp-apps-sep-1865',
      resourceUri: 'ui://scale/dashboard.html',
      fallbackCommand: 'scale open',
    },
  }
}

/** 构建标准 `.mcp.json` / `mcp.json` 载荷。 */
export function buildMcpJsonPayload(
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
  command = 'node',
): {
  mcpServers: Record<string, ScaleMcpServerEntry>
} {
  return {
    mcpServers: {
      scale: buildScaleMcpServerEntry(packageRoot, scaleDir, mcpEntryOverride, command),
    },
  }
}

/**
 * 幂等将 `mcpServers.scale` 合并到指定 JSON 配置文件中，保留已有配置与其他 MCP Server。
 * 若原文件 JSON 非法则安全跳过（返回 false），绝不覆盖用户手写配置。
 */
export function mergeMcpJsonFile(
  filePath: string,
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
): boolean {
  mkdirSync(dirname(filePath), { recursive: true })
  let existing: Record<string, unknown> = {}
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8'))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
      existing = { ...(parsed as Record<string, unknown>) }
    } catch {
      return false
    }
  }
  const existingServers =
    existing.mcpServers && typeof existing.mcpServers === 'object' && !Array.isArray(existing.mcpServers)
      ? { ...(existing.mcpServers as Record<string, unknown>) }
      : {}
  existingServers.scale = buildScaleMcpServerEntry(packageRoot, scaleDir, mcpEntryOverride)
  writeFileSync(filePath, JSON.stringify({ ...existing, mcpServers: existingServers }, null, 2), 'utf-8')
  return true
}

/** 生成 Codex `config.toml` 的 `[mcp_servers.scale]` 区块。 */
export function buildCodexMcpTomlBlock(
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
): string {
  const entry = buildScaleMcpServerEntry(packageRoot, scaleDir, mcpEntryOverride)
  const safeArg = JSON.stringify(entry.args[0])
  const safeScaleDir = JSON.stringify(entry.env.SCALE_DIR ?? '.scale')
  return [
    CODEX_MCP_MARKER_BEGIN,
    '[mcp_servers.scale]',
    'command = "node"',
    `args = [${safeArg}]`,
    '',
    '[mcp_servers.scale.env]',
    `SCALE_DIR = ${safeScaleDir}`,
    CODEX_MCP_MARKER_END,
  ].join('\n')
}

/**
 * 幂等合并 `[mcp_servers.scale]` 到现有 Codex TOML 配置中。
 * 若已存在用户手写 `[mcp_servers.scale]` 且无标记，则尊重原配置不覆写。
 */
export function mergeCodexMcpToml(
  existingToml: string,
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
): string {
  const block = buildCodexMcpTomlBlock(packageRoot, scaleDir, mcpEntryOverride)
  const beginIdx = existingToml.indexOf(CODEX_MCP_MARKER_BEGIN)
  const endIdx = existingToml.indexOf(CODEX_MCP_MARKER_END)
  if (beginIdx >= 0 && endIdx > beginIdx) {
    const afterEnd = endIdx + CODEX_MCP_MARKER_END.length
    const prefix = existingToml.slice(0, beginIdx).trimEnd()
    const suffix = existingToml.slice(afterEnd).trimStart()
    return [prefix, block, suffix].filter(Boolean).join('\n\n') + '\n'
  }
  if (/^\s*\[mcp_servers\.scale\]/m.test(existingToml)) {
    return existingToml
  }
  const trimmed = existingToml.trimEnd()
  return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`
}

/** Copy first-party SVG brand assets into a native plugin bundle without adding unsupported manifest fields. */
export function copyScaleBrandAssets(packageRoot: string, targetDir: string): void {
  const sourceDir = join(packageRoot, 'assets', 'brand')
  if (!existsSync(sourceDir)) return
  const targetBrandDir = join(targetDir, 'assets', 'brand')
  mkdirSync(targetBrandDir, { recursive: true })
  for (const name of ['scale-engine-logo.svg', 'scale-engine-icon.svg', 'scale-engine-monochrome.svg', 'BRAND_GUIDELINES.md']) {
    const source = join(sourceDir, name)
    if (existsSync(source)) copyFileSync(source, join(targetBrandDir, name))
  }
}

function copySkillsIntoBundle(skillsSourceDir: string | undefined, targetSkillsDir: string): void {
  if (!skillsSourceDir || !existsSync(skillsSourceDir)) return
  mkdirSync(targetSkillsDir, { recursive: true })
  for (const entry of readdirSync(skillsSourceDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const srcSkillMd = join(skillsSourceDir, entry.name, 'SKILL.md')
    if (!existsSync(srcSkillMd)) continue
    const destDir = join(targetSkillsDir, entry.name)
    mkdirSync(destDir, { recursive: true })
    copyFileSync(srcSkillMd, join(destDir, 'SKILL.md'))
  }
}

/** 在目标目录装配 Antigravity 原生插件包（含 plugin.json、mcp_config.json、hooks.json、bin/、skills/ 与 assets/logo.svg）。 */
export function scaffoldAntigravityPluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const copied = copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode, Boolean(options.portable))

  const manifest: Record<string, unknown> = {
    name: 'scale-engine',
    displayName: 'SCALE Engine',
    version: options.version ?? '0.58.0',
    description: 'Executable engineering standards, Shield gates, multi-agent lifecycle control, and embedded MCP App dashboard.',
    homepage: 'https://github.com/hongmaple0820/scale-engine#readme',
    repository: 'https://github.com/hongmaple0820/scale-engine',
    suggestedPrompts: [
      '打开 SCALE Dashboard 检查所有 Agent 插件与工程规范状态',
      '审核当前待处理的规范进化候选并一键同步各平台',
      '运行全链路代码质量与安全门禁自检',
    ],
  }
  if (copied.logoPath) {
    manifest.logo = 'assets/logo.svg'
  }
  writeFileSync(join(targetDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')

  const mcpCommand = options.portable ? 'node' : process.execPath
  writeFileSync(
    join(targetDir, 'mcp_config.json'),
    JSON.stringify(buildMcpJsonPayload(options.packageRoot, scaleDir, '${PLUGIN_ROOT}/bin/scale-mcp.mjs', mcpCommand), null, 2),
    'utf-8',
  )

  const gateRef = options.portable ? '${PLUGIN_ROOT}/bin/scale-gate.mjs' : forwardSlashPath(copied.gatePath)
  const hooksJson = {
    'scale-engine-governance': buildAntigravityHooksPayload(
      event => `node "${gateRef}" --event ${event}`,
    ),
  }
  writeFileSync(join(targetDir, 'hooks.json'), JSON.stringify(hooksJson, null, 2), 'utf-8')

  if (options.ruleContent !== undefined) {
    const rulesDir = join(targetDir, 'rules')
    mkdirSync(rulesDir, { recursive: true })
    writeFileSync(join(rulesDir, 'AGENTS.md'), options.ruleContent, 'utf-8')
    if (options.localRuleContent !== undefined) {
      writeFileSync(join(rulesDir, 'AGENTS.local.md'), options.localRuleContent, 'utf-8')
    }
  }
  if (options.modules?.length) {
    const modDir = join(targetDir, 'standards', 'modules')
    mkdirSync(modDir, { recursive: true })
    for (const mod of options.modules) {
      writeFileSync(join(modDir, mod.fileName), mod.content, 'utf-8')
    }
  }
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** 在目标目录装配完整的 Claude Code 原生插件包（`.claude-plugin/plugin.json` + `.mcp.json` + `hooks/hooks.json` + `bin/` + `skills/`）。 */
export function scaffoldClaudePluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.claude-plugin')
  const hooksDir = join(targetDir, 'hooks')
  mkdirSync(pluginMetaDir, { recursive: true })
  mkdirSync(hooksDir, { recursive: true })

  const copied = copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode, Boolean(options.portable))
  const version = options.version ?? '0.58.0'
  const manifest = buildClaudePluginManifest({ packageRoot: options.packageRoot, version, scaleDir })
  writeFileSync(join(pluginMetaDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')

  if (options.includeMarketplace) {
    writeFileSync(
      join(pluginMetaDir, 'marketplace.json'),
      JSON.stringify({
        name: 'scale-engine-marketplace',
        owner: { name: 'hongmaple0820' },
        plugins: [{
          name: 'scale-engine',
          source: './',
          description: manifest.description,
          version,
        }],
      }, null, 2),
      'utf-8',
    )
  }

  const mcpRef = options.portable ? '${CLAUDE_PLUGIN_ROOT}/bin/scale-mcp.mjs' : forwardSlashPath(copied.mcpPath)
  writeFileSync(
    join(targetDir, '.mcp.json'),
    JSON.stringify(buildMcpJsonPayload(options.packageRoot, scaleDir, mcpRef), null, 2),
    'utf-8',
  )

  const gateRef = options.portable ? '${CLAUDE_PLUGIN_ROOT}/bin/scale-gate.mjs' : forwardSlashPath(copied.gatePath)
  const claudeHooks = {
    hooks: {
      SessionStart: [
        { matcher: 'startup|resume', hooks: [{ type: 'command', command: `node "${gateRef}" --event SessionStart --claude`, timeout: 15 }] },
      ],
      PreToolUse: [
        { matcher: 'Bash|PowerShell|Edit|Write', hooks: [{ type: 'command', command: `node "${gateRef}" --event PreToolUse --claude`, timeout: 15 }] },
      ],
      Stop: [
        { matcher: '', hooks: [{ type: 'command', command: `node "${gateRef}" --event Stop --claude`, timeout: 20 }] },
      ],
    },
  }
  writeFileSync(join(hooksDir, 'hooks.json'), JSON.stringify(claudeHooks, null, 2), 'utf-8')
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** 在目标目录装配完整的 ZCode 原生插件包（`.zcode-plugin/plugin.json` + `.mcp.json` + `bin/` + `skills/`）。 */
export function scaffoldZCodePluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.zcode-plugin')
  mkdirSync(pluginMetaDir, { recursive: true })

  const copied = copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode, Boolean(options.portable))
  const mcpRef = options.portable ? './bin/scale-mcp.mjs' : forwardSlashPath(copied.mcpPath)
  const mcpPayload = buildMcpJsonPayload(options.packageRoot, scaleDir, mcpRef)

  const manifest = {
    name: 'scale-engine',
    displayName: 'SCALE Engine Governance',
    version: options.version ?? '0.58.0',
    description: 'Executable engineering standards, Shield gates, Cortex instincts, and MCP App dashboard launcher.',
    hooks: '../config.json',
    skills: '../skills',
    mcpServers: mcpPayload.mcpServers,
    ui: {
      protocol: 'mcp-apps-sep-1865' as const,
      resourceUri: 'ui://scale/dashboard.html',
      fallbackCommand: 'scale open',
    },
  }
  writeFileSync(join(pluginMetaDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  writeFileSync(join(targetDir, '.mcp.json'), JSON.stringify(mcpPayload, null, 2), 'utf-8')
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** 在目标目录装配 Codex 原生插件包（`plugin.json` + `.codex-plugin/plugin.json` + `.mcp.json` / `mcp.json` + `bin/` + `skills/`）。 */
export function scaffoldCodexPluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.codex-plugin')
  mkdirSync(pluginMetaDir, { recursive: true })

  const copied = copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode, Boolean(options.portable))
  const mcpRef = options.portable ? './bin/scale-mcp.mjs' : forwardSlashPath(copied.mcpPath)
  const mcpPayload = buildMcpJsonPayload(options.packageRoot, scaleDir, mcpRef)

  const manifest = {
    name: 'scale-engine',
    version: options.version ?? '0.64.0',
    description: 'Executable engineering standards, Shield gates, Cortex instincts, and MCP governance for Codex.',
    author: {
      name: '鸿枫 / hongmaple',
      email: '2496155694@qq.com',
      url: 'https://scale-os.hongmaple.top/',
    },
    homepage: 'https://github.com/hongmaple0820/scale-engine#readme',
    repository: 'https://github.com/hongmaple0820/scale-engine',
    license: 'SEE LICENSE IN LICENSE',
    keywords: ['workflow', 'fsm', 'guardrails', 'codex', 'governance', 'mcp'],
    skills: './skills/',
    mcpServers: './.mcp.json',
    mcp: 'mcp.json',
    interface: {
      displayName: 'SCALE Engine',
      shortDescription: 'Executable AI workflow gates',
      longDescription: 'Executable AI agent governance engine with workflow FSM, Shield hooks, Cortex instincts, and MCP Studio.',
      developerName: 'hongmaple',
      category: 'Developer Tools',
      capabilities: ['Interactive', 'Write'],
      websiteURL: 'https://scale-engine.hongmaple.top/',
      defaultPrompt: [
        'Inspect project governance status and run SCALE preflight checks',
        'Plan and verify a feature using SCALE define-plan-build-verify workflow',
        'Audit repository skills, rules, and engineering standards with SCALE',
      ],
    },
    extensions: {
      'com.openai': {
        displayName: 'SCALE Engine',
        category: 'governance',
      },
    },
  }
  writeFileSync(join(targetDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  writeFileSync(join(pluginMetaDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  writeFileSync(join(targetDir, '.mcp.json'), JSON.stringify(mcpPayload, null, 2), 'utf-8')
  writeFileSync(join(targetDir, 'mcp.json'), JSON.stringify(mcpPayload, null, 2), 'utf-8')
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** 在目标目录装配 CodeBuddy / WorkBuddy 原生插件包（`.codebuddy-plugin/plugin.json` + `.mcp.json` + `hooks/hooks.json`）。 */
export function scaffoldCodeBuddyPluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.codebuddy-plugin')
  const hooksDir = join(targetDir, 'hooks')
  mkdirSync(pluginMetaDir, { recursive: true })
  mkdirSync(hooksDir, { recursive: true })

  const copied = copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode, Boolean(options.portable))
  const mcpRef = options.portable ? './bin/scale-mcp.mjs' : forwardSlashPath(copied.mcpPath)
  const gateRef = options.portable ? './bin/scale-gate.mjs' : forwardSlashPath(copied.gatePath)
  const mcpPayload = buildMcpJsonPayload(options.packageRoot, scaleDir, mcpRef)

  const manifest = {
    name: 'scale-engine',
    version: options.version ?? '0.60.0',
    description: 'Executable engineering standards, Shield gates, Cortex instincts, and MCP App dashboard launcher.',
    skills: './skills',
    hooks: './hooks/hooks.json',
    mcpServers: './.mcp.json',
  }
  writeFileSync(join(pluginMetaDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  writeFileSync(join(targetDir, '.mcp.json'), JSON.stringify(mcpPayload, null, 2), 'utf-8')
  writeFileSync(
    join(hooksDir, 'hooks.json'),
    JSON.stringify({
      hooks: {
        SessionStart: [
          { matcher: 'startup|resume', hooks: [{ type: 'command', command: `node "${gateRef}" --event SessionStart --claude`, timeout: 15 }] },
        ],
        PreToolUse: [
          { matcher: 'Bash|PowerShell|Edit|Write', hooks: [{ type: 'command', command: `node "${gateRef}" --event PreToolUse --claude`, timeout: 15 }] },
        ],
        Stop: [
          { matcher: '', hooks: [{ type: 'command', command: `node "${gateRef}" --event Stop --claude`, timeout: 20 }] },
        ],
      },
    }, null, 2),
    'utf-8',
  )
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/**
 * 在目标目录装配 Orca (`stablyai/orca`) 原生插件包：
 * `orca-plugin.json` (manifestVersion 2 + trusted-worker + terminal.send fail-closed guard) + `src/worker.ts` + `bin/` + `skills/`。
 */
export function scaffoldOrcaPluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const srcDir = join(targetDir, 'src')
  mkdirSync(srcDir, { recursive: true })
  const version = options.version ?? '0.60.0'
  copyBundledRuntimeIntoPlugin(options.packageRoot, targetDir, options.runtimeMode ?? 'shared', Boolean(options.portable))

  const manifest = {
    manifestVersion: 2,
    id: 'scale-engine',
    name: 'SCALE Engine Shield',
    version,
    description: 'Shared-kernel SCALE Shield terminal guard, workflow governance, and token-hygiene skills for Orca.',
    engines: { orca: '>=0.1.0' },
    execution: 'trusted-worker',
    pluginApi: 1,
    main: 'src/worker.ts',
    contributes: {
      hooks: [{ event: 'terminal.send', onError: 'deny' }],
    },
  }
  writeFileSync(join(targetDir, 'orca-plugin.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf-8')

  const workerTs = `// SCALE Engine — Orca Trusted-Worker Terminal Guard (Fail-Closed + Shared Kernel)
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

interface TerminalSendEvent {
  terminalId: string
  text: string
  enter: boolean
  inputKind: string
}

interface OrcaWorkerApi {
  log(message: string): void
  hooks: {
    on(event: 'terminal.send', handler: (event: TerminalSendEvent) => { deny: string } | undefined): void
  }
}

type CheckCommandFn = (cmd: string) => { decision: 'allow' | 'warn' | 'block'; reason: string }

const FALLBACK_BLOCKED: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\\brm\\s+-rf\\s+(?:\\/|~|\\*)(?:\\s|$)/, reason: 'Recursive force delete blocked by SCALE Shield' },
  { pattern: /\\bremove-item\\b(?=[^|]*\\s-recurse\\b)(?=[^|]*\\s-force\\b)/i, reason: 'PowerShell recursive force delete blocked by SCALE Shield' },
  { pattern: /\\bgit\\s+push\\s+(?:--force|-f)\\b/, reason: 'Git force push blocked by SCALE Shield' },
  { pattern: /\\bgit\\s+reset\\s+--hard\\b/, reason: 'Git hard reset blocked by SCALE Shield' },
  { pattern: /\\b(?:DROP\\s+TABLE|DROP\\s+DATABASE|TRUNCATE\\s+TABLE)\\b/i, reason: 'Destructive SQL DDL blocked by SCALE Shield' },
  { pattern: /--no-verify\\b|SKIP_HOOKS|allowDangerously/i, reason: 'Governance hook bypass blocked by SCALE Shield' },
]

let cachedCheckCommand: CheckCommandFn | null = null

function resolveShieldCorePath(baseDir: string): string | null {
  const pointer = process.env.SCALE_KERNEL_POINTER || join(homedir(), '.scale', 'kernel', 'runtime.json')
  if (existsSync(pointer)) {
    try {
      const parsed = JSON.parse(readFileSync(pointer, 'utf-8')) as { entries?: { shieldCore?: string } }
      const entry = parsed?.entries?.shieldCore
      if (typeof entry === 'string' && existsSync(entry)) return entry
    } catch {
      // ignore malformed kernel pointer
    }
  }
  const offline = resolve(baseDir, '..', 'bin', 'offline', 'scale-shield.mjs')
  return existsSync(offline) ? offline : null
}

async function warmSharedShield(): Promise<void> {
  const baseDir = dirname(fileURLToPath(import.meta.url))
  const target = resolveShieldCorePath(baseDir)
  if (!target) return
  try {
    const mod = await import(pathToFileURL(target).href) as { checkCommand?: CheckCommandFn }
    if (typeof mod.checkCommand === 'function') cachedCheckCommand = mod.checkCommand
  } catch {
    // keep deterministic fallback rules active
  }
}

export default function activate(orca: OrcaWorkerApi): void {
  void warmSharedShield()
  orca.hooks.on('terminal.send', (event) => {
    const cmd = event.text ?? ''
    if (cachedCheckCommand) {
      const res = cachedCheckCommand(cmd)
      if (res.decision === 'block') {
        orca.log(\`[SCALE Shield] blocked in \${event.terminalId}: \${res.reason}\`)
        return { deny: res.reason }
      }
      return undefined
    }
    const hit = FALLBACK_BLOCKED.find((rule) => rule.pattern.test(cmd))
    if (hit) {
      orca.log(\`[SCALE Shield] blocked in \${event.terminalId}: \${hit.reason}\`)
      return { deny: hit.reason }
    }
    return undefined
  })
}
`
  writeFileSync(join(srcDir, 'worker.ts'), workerTs, 'utf-8')
  writeFileSync(
    join(targetDir, 'README.md'),
    `# SCALE Engine Orca Plugin (v${version})\n\nShared-kernel SCALE Shield \`terminal.send\` guard for [Orca](https://github.com/stablyai/orca).\n\nInstall locally:\n\n\`\`\`sh\norca plugin install . --approve\n\`\`\`\n`,
    'utf-8',
  )
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** OpenCode `opencode.json(c)` 中 `mcp.scale` 本地服务配置。 */
export interface OpenCodeMcpServerEntry {
  type: 'local'
  command: string[]
  environment: Record<string, string>
  enabled: boolean
}

/** 构建 OpenCode `opencode.json(c)` 使用的 `mcp.scale` 条目。 */
export function buildOpenCodeMcpServerEntry(
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
): OpenCodeMcpServerEntry {
  const mcpStdioEntry = mcpEntryOverride
    ? forwardSlashPath(mcpEntryOverride)
    : forwardSlashPath(resolve(packageRoot, 'dist', 'api', 'mcpStdio.js'))
  return {
    type: 'local',
    command: ['node', mcpStdioEntry],
    environment: { SCALE_DIR: scaleDir },
    enabled: true,
  }
}

/**
 * 在保留字符串内 URL（如 `http://...`）的前提下剥离 JSONC 行注释、块注释与尾随逗号。
 */
export function stripJsoncComments(raw: string): string {
  let noComments = ''
  let inString = false
  let escaped = false

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    const next = raw[i + 1]

    if (inString) {
      noComments += ch
      if (escaped) {
        escaped = false
      } else if (ch === '\\') {
        escaped = true
      } else if (ch === '"') {
        inString = false
      }
      continue
    }

    if (ch === '"') {
      inString = true
      noComments += ch
      continue
    }
    if (ch === '/' && next === '/') {
      while (i + 1 < raw.length && raw[i + 1] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i += 1
      i += 1
      continue
    }
    noComments += ch
  }

  // 再做一次字符串感知的尾随逗号清理
  let out = ''
  inString = false
  escaped = false
  for (let i = 0; i < noComments.length; i += 1) {
    const ch = noComments[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === ',') {
      let j = i + 1
      while (j < noComments.length && /\s/.test(noComments[j])) j += 1
      if (noComments[j] === '}' || noComments[j] === ']') continue
    }
    out += ch
  }
  return out
}

/**
 * 幂等将 `mcp.scale` 合并到 OpenCode 目录下的 `opencode.jsonc`（若存在）或 `opencode.json` 中。
 * 解析失败时不覆写原文件，返回 `{ configPath, updated: false }`。
 */
export function mergeOpenCodeMcpConfig(
  configDir: string,
  packageRoot: string,
  scaleDir = '.scale',
  mcpEntryOverride?: string,
): { configPath: string; updated: boolean } {
  mkdirSync(configDir, { recursive: true })
  const jsoncPath = join(configDir, 'opencode.jsonc')
  const jsonPath = join(configDir, 'opencode.json')
  const configPath = existsSync(jsoncPath) ? jsoncPath : jsonPath

  let existing: Record<string, unknown> = {}
  if (existsSync(configPath)) {
    try {
      const parsed = JSON.parse(stripJsoncComments(readFileSync(configPath, 'utf-8')))
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { configPath, updated: false }
      }
      existing = { ...(parsed as Record<string, unknown>) }
    } catch {
      return { configPath, updated: false }
    }
  }

  const existingMcp =
    existing.mcp && typeof existing.mcp === 'object' && !Array.isArray(existing.mcp)
      ? { ...(existing.mcp as Record<string, unknown>) }
      : {}
  existingMcp.scale = buildOpenCodeMcpServerEntry(packageRoot, scaleDir, mcpEntryOverride)
  writeFileSync(configPath, JSON.stringify({ ...existing, mcp: existingMcp }, null, 2), 'utf-8')
  return { configPath, updated: true }
}

/**
 * 生成 OpenCode 原生插件 `plugins/scale-shield.mjs`，优先加载同目录离线核心模块 `scale-shield-core.mjs`。
 */
export function buildOpenCodeShieldPluginScript(
  packageRoot: string,
  options?: { portable?: boolean },
): string {
  const shieldPath = options?.portable
    ? ''
    : forwardSlashPath(resolve(packageRoot, 'dist', 'shield', 'ProtectedPaths.js'))
  return `// SCALE Engine — OpenCode Native Shield Plugin (Shared Kernel + Offline Fallback)
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const LOCAL_SHIELD = join(dirname(fileURLToPath(import.meta.url)), 'scale-shield-core.mjs')
const FALLBACK_SHIELD = ${JSON.stringify(shieldPath)}

function resolveSharedShieldTarget() {
  const pointer = process.env.SCALE_KERNEL_POINTER || join(homedir(), '.scale', 'kernel', 'runtime.json')
  if (existsSync(pointer)) {
    try {
      const runtime = JSON.parse(readFileSync(pointer, 'utf-8'))
      const entry = runtime && runtime.entries && runtime.entries.shieldCore
      if (typeof entry === 'string' && existsSync(entry)) return entry
    } catch {
      // ignore malformed kernel pointer
    }
  }
  if (existsSync(LOCAL_SHIELD)) return LOCAL_SHIELD
  return existsSync(FALLBACK_SHIELD) ? FALLBACK_SHIELD : null
}

function mapOpenCodeToolName(rawName) {
  const name = String(rawName || '').toLowerCase()
  if (name === 'bash' || name === 'shell' || name === 'pwsh' || name === 'powershell' || name === 'run_command') {
    return 'Bash'
  }
  if (name === 'edit' || name === 'patch' || name === 'apply_patch' || name === 'multiedit' || name === 'edit_file') {
    return 'Edit'
  }
  if (name === 'write' || name === 'write_file') {
    return 'Write'
  }
  if (name === 'read' || name === 'read_file') {
    return 'Read'
  }
  return String(rawName || 'Bash')
}

export const ScaleShieldPlugin = async (ctx = {}) => {
  const projectDir = ctx.directory || ctx.worktree || process.cwd()
  return {
    'tool.execute.before': async (input = {}, output = {}) => {
      const targetModule = resolveSharedShieldTarget()
      if (!targetModule) return
      const mod = await import(pathToFileURL(targetModule).href)
      if (typeof mod.checkToolInput !== 'function') return

      const rawArgs = (output && output.args && typeof output.args === 'object')
        ? output.args
        : (input && input.args && typeof input.args === 'object' ? input.args : {})
      const mappedTool = mapOpenCodeToolName(input?.tool)
      const normalizedArgs = {
        ...rawArgs,
        command: rawArgs.command ?? rawArgs.cmd,
        file_path: rawArgs.file_path ?? rawArgs.filePath ?? rawArgs.path,
      }
      const res = mod.checkToolInput({
        session_id: String(input?.sessionID ?? input?.session_id ?? 'opencode'),
        cwd: projectDir,
        tool_name: mappedTool,
        tool_input: normalizedArgs,
      })
      if (res && res.decision === 'block') {
        throw new Error(\`[SCALE Shield] Blocked: \${res.reason}\`)
      }
    },
  }
}

export default ScaleShieldPlugin
`
}

/** 将 `scale-shield.mjs`（及离线核心 `scale-shield-core.mjs`）写入 OpenCode 插件目录并返回入口路径。 */
export function scaffoldOpenCodeShieldPlugin(
  pluginsDir: string,
  packageRoot: string,
  options?: { portable?: boolean },
): string {
  mkdirSync(pluginsDir, { recursive: true })
  const runtime = resolveBundledRuntimeFiles(packageRoot)
  if (runtime.hasBundledShield) {
    copyFileSync(runtime.shieldFile, join(pluginsDir, 'scale-shield-core.mjs'))
  }
  const pluginPath = join(pluginsDir, 'scale-shield.mjs')
  writeFileSync(pluginPath, buildOpenCodeShieldPluginScript(packageRoot, options), 'utf-8')
  return pluginPath
}

/** 探测本机 Magpie 可执行文件路径（支持 `MAGPIE_BIN` 环境变量及默认安装目录）。 */
export function resolveMagpieExecutable(candidates?: string[]): string | null {
  const defaults = [
    process.env.MAGPIE_BIN,
    'D:\\Program Files\\magpie\\magpie.com',
    'C:\\Program Files\\magpie\\magpie.com',
    join(homedir(), 'AppData', 'Local', 'Programs', 'magpie', 'magpie.com'),
  ]
  for (const item of candidates ?? defaults) {
    if (typeof item === 'string' && item.trim() && existsSync(item.trim())) {
      return item.trim()
    }
  }
  return null
}

/**
 * 生成供 Magpie Library 导入的标准插件包（不直写 Magpie 的 `library.json`，避免与守护进程锁冲突）。
 */
export function scaffoldMagpieLibraryPluginBundle(
  bundleDir: string,
  options: PluginBundleScaffoldOptions,
): { bundleDir: string; importCommand: string; mcpAddCommand: string } {
  const scaleDir = options.scaleDir ?? '.scale'
  scaffoldClaudePluginBundle(bundleDir, { ...options, scaleDir })
  const isPortable = Boolean(options.portable)
  const magpieBin = isPortable ? null : resolveMagpieExecutable()
  const cliRef = magpieBin ? `"${magpieBin}"` : 'magpie'
  const mcpStdioEntry = isPortable
    ? './bin/scale-mcp.mjs'
    : forwardSlashPath(join(bundleDir, 'bin', 'scale-mcp.mjs'))
  const bundleRef = isPortable ? '.' : bundleDir
  const importCommand = `${cliRef} library plugin import "${bundleRef}" agents=none`
  const mcpAddCommand = `${cliRef} library mcp add scale node "${mcpStdioEntry}" env=SCALE_DIR=${scaleDir}`

  writeFileSync(
    join(bundleDir, 'magpie-import.json'),
    JSON.stringify(
      {
        bundleDir: bundleRef,
        magpieExecutable: magpieBin,
        importCommand,
        mcpAddCommand,
        ui: {
          protocol: 'mcp-apps-sep-1865',
          resourceUri: 'ui://scale/dashboard.html',
          fallbackCommand: 'scale open',
        },
      },
      null,
      2,
    ),
    'utf-8',
  )
  return { bundleDir, importCommand, mcpAddCommand }
}
