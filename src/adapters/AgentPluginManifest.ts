// SCALE Engine — Shared Multi-Host Plugin & MCP Manifest Builder
// 为 Claude Code、ZCode、WorkBuddy / CodeBuddy 与 Codex 生成同源 MCP 配置及标准插件包。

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
}

const CODEX_MCP_MARKER_BEGIN = '# SCALE-MCP:BEGIN'
const CODEX_MCP_MARKER_END = '# SCALE-MCP:END'

function forwardSlashPath(p: string): string {
  return p.replace(/\\/g, '/')
}

/** 构建统一的 SCALE MCP stdio 启动项。 */
export function buildScaleMcpServerEntry(packageRoot: string, scaleDir = '.scale'): ScaleMcpServerEntry {
  const mcpStdioEntry = forwardSlashPath(resolve(packageRoot, 'dist', 'api', 'mcpStdio.js'))
  return {
    command: 'node',
    args: [mcpStdioEntry],
    env: { SCALE_DIR: scaleDir },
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
export function buildMcpJsonPayload(packageRoot: string, scaleDir = '.scale'): {
  mcpServers: Record<string, ScaleMcpServerEntry>
} {
  return {
    mcpServers: {
      scale: buildScaleMcpServerEntry(packageRoot, scaleDir),
    },
  }
}

/**
 * 幂等将 `mcpServers.scale` 合并到指定 JSON 配置文件中，保留已有配置与其他 MCP Server。
 * 若原文件 JSON 非法则安全跳过（返回 false），绝不覆盖用户手写配置。
 */
export function mergeMcpJsonFile(filePath: string, packageRoot: string, scaleDir = '.scale'): boolean {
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
  existingServers.scale = buildScaleMcpServerEntry(packageRoot, scaleDir)
  writeFileSync(filePath, JSON.stringify({ ...existing, mcpServers: existingServers }, null, 2), 'utf-8')
  return true
}

/** 生成 Codex `config.toml` 的 `[mcp_servers.scale]` 区块。 */
export function buildCodexMcpTomlBlock(packageRoot: string, scaleDir = '.scale'): string {
  const entry = buildScaleMcpServerEntry(packageRoot, scaleDir)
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
export function mergeCodexMcpToml(existingToml: string, packageRoot: string, scaleDir = '.scale'): string {
  const block = buildCodexMcpTomlBlock(packageRoot, scaleDir)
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

/** 在目标目录装配完整的 Claude Code 原生插件包（`.claude-plugin/plugin.json` + `.mcp.json` + `hooks/hooks.json` + `skills/`）。 */
export function scaffoldClaudePluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.claude-plugin')
  const hooksDir = join(targetDir, 'hooks')
  mkdirSync(pluginMetaDir, { recursive: true })
  mkdirSync(hooksDir, { recursive: true })

  writeFileSync(
    join(pluginMetaDir, 'plugin.json'),
    JSON.stringify(buildClaudePluginManifest({ packageRoot: options.packageRoot, version: options.version, scaleDir }), null, 2),
    'utf-8',
  )
  writeFileSync(
    join(targetDir, '.mcp.json'),
    JSON.stringify(buildMcpJsonPayload(options.packageRoot, scaleDir), null, 2),
    'utf-8',
  )

  const gateEntry = forwardSlashPath(resolve(options.packageRoot, 'dist', 'hooks', 'antigravity-gate.js'))
  const claudeHooks = {
    hooks: {
      SessionStart: [
        { matcher: 'startup|resume', hooks: [{ type: 'command', command: `node "${gateEntry}" --event SessionStart --claude`, timeout: 8 }] },
      ],
      PreToolUse: [
        { matcher: 'Bash|PowerShell|Edit|Write', hooks: [{ type: 'command', command: `node "${gateEntry}" --event PreToolUse --claude`, timeout: 8 }] },
      ],
      Stop: [
        { matcher: '', hooks: [{ type: 'command', command: `node "${gateEntry}" --event Stop --claude`, timeout: 8 }] },
      ],
    },
  }
  writeFileSync(join(hooksDir, 'hooks.json'), JSON.stringify(claudeHooks, null, 2), 'utf-8')
  copySkillsIntoBundle(options.skillsSourceDir, join(targetDir, 'skills'))
  copyScaleBrandAssets(options.packageRoot, targetDir)
}

/** 在目标目录装配完整的 ZCode 原生插件包（`.zcode-plugin/plugin.json` + `.mcp.json` + `skills/`）。 */
export function scaffoldZCodePluginBundle(targetDir: string, options: PluginBundleScaffoldOptions): void {
  const scaleDir = options.scaleDir ?? '.scale'
  const pluginMetaDir = join(targetDir, '.zcode-plugin')
  mkdirSync(pluginMetaDir, { recursive: true })

  const manifest = {
    name: 'scale-engine',
    displayName: 'SCALE Engine Governance',
    version: options.version ?? '0.58.0',
    description: 'Executable engineering standards, Shield gates, Cortex instincts, and MCP App dashboard launcher.',
    hooks: '../config.json',
    skills: '../skills',
    mcpServers: buildMcpJsonPayload(options.packageRoot, scaleDir).mcpServers,
    ui: {
      protocol: 'mcp-apps-sep-1865' as const,
      resourceUri: 'ui://scale/dashboard.html',
      fallbackCommand: 'scale open',
    },
  }
  writeFileSync(join(pluginMetaDir, 'plugin.json'), JSON.stringify(manifest, null, 2), 'utf-8')
  writeFileSync(
    join(targetDir, '.mcp.json'),
    JSON.stringify(buildMcpJsonPayload(options.packageRoot, scaleDir), null, 2),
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
export function buildOpenCodeMcpServerEntry(packageRoot: string, scaleDir = '.scale'): OpenCodeMcpServerEntry {
  const mcpStdioEntry = forwardSlashPath(resolve(packageRoot, 'dist', 'api', 'mcpStdio.js'))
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
  existingMcp.scale = buildOpenCodeMcpServerEntry(packageRoot, scaleDir)
  writeFileSync(configPath, JSON.stringify({ ...existing, mcp: existingMcp }, null, 2), 'utf-8')
  return { configPath, updated: true }
}

/**
 * 生成 OpenCode 原生插件 `plugins/scale-shield.mjs`，将 `tool.execute.before` 桥接到 SCALE Shield。
 */
export function buildOpenCodeShieldPluginScript(packageRoot: string): string {
  const shieldPath = forwardSlashPath(resolve(packageRoot, 'dist', 'shield', 'ProtectedPaths.js'))
  return `// SCALE Engine — OpenCode Native Shield Plugin
import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const SHIELD_MODULE = ${JSON.stringify(shieldPath)}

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
      if (!existsSync(SHIELD_MODULE)) return
      const mod = await import(pathToFileURL(SHIELD_MODULE).href)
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

/** 将 `scale-shield.mjs` 写入 OpenCode 插件目录并返回文件路径。 */
export function scaffoldOpenCodeShieldPlugin(pluginsDir: string, packageRoot: string): string {
  mkdirSync(pluginsDir, { recursive: true })
  const pluginPath = join(pluginsDir, 'scale-shield.mjs')
  writeFileSync(pluginPath, buildOpenCodeShieldPluginScript(packageRoot), 'utf-8')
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
  const magpieBin = resolveMagpieExecutable()
  const cliRef = magpieBin ? `"${magpieBin}"` : 'magpie'
  const mcpStdioEntry = forwardSlashPath(resolve(options.packageRoot, 'dist', 'api', 'mcpStdio.js'))
  const importCommand = `${cliRef} library plugin import "${bundleDir}" agents=none`
  const mcpAddCommand = `${cliRef} library mcp add scale node "${mcpStdioEntry}" env=SCALE_DIR=${scaleDir}`

  writeFileSync(
    join(bundleDir, 'magpie-import.json'),
    JSON.stringify(
      {
        bundleDir,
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
