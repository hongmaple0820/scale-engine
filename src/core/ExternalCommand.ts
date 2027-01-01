import * as childProcess from 'node:child_process'
import { accessSync, constants as fsConstants, existsSync, realpathSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  ANTI_TELEMETRY_ENV,
  sanitizeProcessEnv,
  type EnvIsolationProfile,
} from '../security/EnvSanitizer.js'

type CommandRuntime = {
  execFileSync: typeof childProcess.execFileSync
  spawnSync: typeof childProcess.spawnSync
}

const DEFAULT_RUNTIME: CommandRuntime = {
  execFileSync: childProcess.execFileSync,
  spawnSync: childProcess.spawnSync,
}

const PATH_LOOKUP_CACHE_TTL_MS = 5_000
const pathLookupCache = new Map<string, { expiresAt: number; value: string | null }>()

/** 外部命令路径可信度状态 */
export type PathTrustStatus = 'trusted' | 'untrusted-location' | 'world-writable' | 'unresolved'

/** 外部命令 PATH 劫持校验选项 */
export interface ExternalCommandTrustOptions {
  cwd?: string
  projectDir?: string
  resolvedPath?: string | null
  homeDir?: string
  platform?: NodeJS.Platform
  /** 是否允许项目内的 node_modules/.bin 可执行垫片（默认 true） */
  allowLocalNodeBin?: boolean
  /** 显式信任的额外可执行目录列表 */
  trustedDirs?: readonly string[]
  /** 可选环境变量覆盖（默认 process.env，供 CI 托管工具缓存判定与测试注入） */
  env?: NodeJS.ProcessEnv
  /** 可选文件权限模式读取钩子（默认 statSync(path).mode，供跨平台单元测试注入） */
  statMode?: (targetPath: string) => number | null
  runtime?: CommandRuntime
}

/** 外部命令 PATH 劫持与来源可信度报告 */
export interface ExternalCommandTrustReport {
  command: string
  resolvedPath: string | null
  realPath: string | null
  trusted: boolean
  status: PathTrustStatus
  reasons: string[]
  warnings: string[]
}

/** 外部 CLI 供应链检查发现项 */
export interface CliSupplyChainFinding {
  ruleId: 'path-hijack' | 'world-writable-binary' | 'unpinned-latest' | 'unpinned-package' | 'typosquat-suspect'
  severity: 'critical' | 'high' | 'medium'
  action: 'block' | 'warn'
  message: string
  recommendation: string
}

/** 扩展同步执行选项（100% 向后兼容 ExecFileSyncOptions） */
export interface ExternalCommandSyncOptions extends childProcess.ExecFileSyncOptions {
  /** 执行前是否校验 PATH 劫持并阻断不可信位置二进制（默认 false，显式开启即拦截） */
  guardPathHijack?: boolean
  /** 可选启用 EnvSanitizer 最小环境隔离档位 */
  envProfile?: EnvIsolationProfile
  /** 配合 envProfile 使用的显式放行环境变量名 */
  allowedEnvKeys?: readonly string[]
  /** 是否注入反遥测环境变量矩阵（当设置 envProfile 时默认 true；未设置 envProfile 时仅当显式传 true 注入） */
  antiTelemetry?: boolean
  /** 显式信任的额外可执行目录（供 guardPathHijack 放行） */
  trustedDirs?: readonly string[]
}

const FLOATING_DIST_TAG_RE = /@(?:latest|next|canary|beta|alpha|rc|dev|edge)$/i
const PACKAGE_RUNNER_CMDS = new Set(['npx', 'pnpx', 'bunx', 'uvx'])
const POPULAR_CLI_PACKAGES: readonly string[] = [
  '@openai/codex',
  '@anthropic-ai/claude-code',
  '@google/gemini-cli',
  '@hongmaple0820/scale-engine',
  '@hongmaple0820/memloom',
  '@hongmaple0820/maple-skills',
  'playwright',
  'vitest',
  'typescript',
  'eslint',
  'wrangler',
  'opencode-ai',
]

export function clearExternalCommandCache(): void {
  pathLookupCache.clear()
}

function isExecutableFile(candidate: string): boolean {
  try {
    if (!existsSync(candidate) || !statSync(candidate).isFile()) return false
    if (process.platform !== 'win32') {
      accessSync(candidate, fsConstants.X_OK)
    }
    return true
  } catch {
    return false
  }
}

function windowsExtensions(): string[] {
  const raw = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD'
  return raw.split(';').map(ext => ext.trim()).filter(Boolean)
}

function matchInDir(dir: string, cmd: string): string | null {
  if (process.platform === 'win32') {
    const exts = windowsExtensions()
    if (extname(cmd)) {
      const exact = join(dir, cmd)
      if (isExecutableFile(exact)) return exact
      for (const ext of exts) {
        const candidate = join(dir, `${cmd}${ext}`)
        if (isExecutableFile(candidate)) return candidate
      }
      return null
    }
    for (const ext of exts) {
      const candidate = join(dir, `${cmd}${ext}`)
      if (isExecutableFile(candidate)) return candidate
    }
    return null
  }
  const candidate = join(dir, cmd)
  return isExecutableFile(candidate) ? candidate : null
}

function resolveCommandOnPath(command: string): string | null {
  const trimmed = command.trim().replace(/^"+|"+$/g, '')
  if (!trimmed) return null

  const rawPath = process.env.PATH ?? process.env.Path ?? ''
  const rawPathExt = process.platform === 'win32' ? (process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD') : ''
  const cacheKey = `${process.platform}\0${rawPath}\0${rawPathExt}\0${trimmed}`
  const now = Date.now()
  const cached = pathLookupCache.get(cacheKey)
  if (cached && cached.expiresAt > now) {
    return cached.value
  }

  let resolved: string | null = null
  if (/[\\/]/.test(trimmed)) {
    if (isExecutableFile(trimmed)) {
      resolved = trimmed
    } else if (process.platform === 'win32' && !extname(trimmed)) {
      for (const ext of windowsExtensions()) {
        const candidate = `${trimmed}${ext}`
        if (isExecutableFile(candidate)) {
          resolved = candidate
          break
        }
      }
    }
  } else {
    for (const rawDir of rawPath.split(delimiter)) {
      const dir = rawDir.trim().replace(/^"+|"+$/g, '')
      if (!dir) continue
      const hit = matchInDir(dir, trimmed)
      if (hit) {
        resolved = hit
        break
      }
    }
  }

  if (pathLookupCache.size > 256) pathLookupCache.clear()
  pathLookupCache.set(cacheKey, { expiresAt: now + PATH_LOOKUP_CACHE_TTL_MS, value: resolved })
  return resolved
}

export function resolveExternalCommandPath(
  command: string,
  runtime: CommandRuntime = DEFAULT_RUNTIME,
): string | null {
  if (runtime === DEFAULT_RUNTIME) {
    return resolveCommandOnPath(command)
  }
  try {
    const lookup = process.platform === 'win32' ? 'where.exe' : 'which'
    const output = runtime.execFileSync(lookup, [command], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const match = String(output)
      .split(/\r?\n/)
      .map(line => line.trim())
      .find(Boolean)
    return match ?? null
  } catch {
    return null
  }
}

export function externalCommandExists(
  command: string,
  runtime: CommandRuntime = DEFAULT_RUNTIME,
): boolean {
  return Boolean(resolveExternalCommandPath(command, runtime))
}

function normalizePathForCompare(p: string, platform: NodeJS.Platform): string {
  const resolved = resolve(p)
  let real = resolved
  try {
    real = realpathSync.native(resolved)
  } catch {
    real = resolved
  }
  const unified = real.replace(/\\/g, '/').replace(/\/+$/, '')
  return platform === 'win32' ? unified.toLowerCase() : unified
}

function isInsideDir(targetPath: string, containerDir: string, platform: NodeJS.Platform): boolean {
  const target = normalizePathForCompare(targetPath, platform)
  const dir = normalizePathForCompare(containerDir, platform)
  if (!dir) return false
  if (target === dir) return true
  return target.startsWith(`${dir}/`)
}

function isGitHubActionsHostedToolCache(
  targetPath: string,
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): boolean {
  if (env.GITHUB_ACTIONS !== 'true') return false
  const candidates = new Set<string>(['/opt/hostedtoolcache'])
  const configured = env.RUNNER_TOOL_CACHE?.trim()
  if (configured && configured !== '/' && configured !== '\\') {
    candidates.add(configured)
  }
  for (const cacheRoot of candidates) {
    if (isInsideDir(targetPath, cacheRoot, platform)) return true
  }
  return false
}

/**
 * 校验外部 CLI 可执行文件路径是否存在 PATH 劫持或不可信来源风险：
 * - 拦截位于当前项目工作区（非 node_modules/.bin）中的伪造同名二进制
 * - 拦截位于系统临时目录 (/tmp, /var/tmp, %TEMP%) 或用户 Downloads 目录的可执行文件
 * - POSIX 平台拦截全局可写（mode & 0o002）的可执行文件或其父目录
 */
export function inspectExternalCommandTrust(
  command: string,
  options: ExternalCommandTrustOptions = {},
): ExternalCommandTrustReport {
  const platform = options.platform ?? process.platform
  const home = options.homeDir ?? homedir()
  const cwd = resolve(options.cwd ?? options.projectDir ?? process.cwd())
  const allowLocalNodeBin = options.allowLocalNodeBin !== false
  const resolvedPath =
    options.resolvedPath !== undefined
      ? options.resolvedPath
      : resolveExternalCommandPath(command, options.runtime ?? DEFAULT_RUNTIME)

  if (!resolvedPath) {
    return {
      command,
      resolvedPath: null,
      realPath: null,
      trusted: false,
      status: 'unresolved',
      reasons: [`未能在 PATH 中解析可执行文件 "${command}"`],
      warnings: [],
    }
  }

  let realPath = resolve(resolvedPath)
  try {
    realPath = realpathSync.native(realPath)
  } catch {
    // 虚拟路径或单元测试桩路径保留 resolve 结果
  }

  // 显式信任白名单目录直接放行
  if (options.trustedDirs?.some(dir => isInsideDir(realPath, dir, platform))) {
    return {
      command,
      resolvedPath,
      realPath,
      trusted: true,
      status: 'trusted',
      reasons: [],
      warnings: [],
    }
  }

  const reasons: string[] = []
  const warnings: string[] = []
  const normalizedReal = normalizePathForCompare(realPath, platform)

  // 1. 检测是否落入临时目录（/tmp, /private/tmp, /var/tmp, os.tmpdir()）
  const tempRoots = [tmpdir()]
  if (platform !== 'win32') {
    tempRoots.push('/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp')
  }
  const inTempDir = tempRoots.some(tmpRoot => isInsideDir(realPath, tmpRoot, platform))
  if (inTempDir) {
    reasons.push(`可执行文件 "${command}" 位于临时目录 (${realPath})，存在 PATH 劫持或临时木马风险`)
  }

  // 2. 检测是否落入用户 Downloads 目录
  const downloadsDir = join(home, 'Downloads')
  if (isInsideDir(realPath, downloadsDir, platform)) {
    reasons.push(`可执行文件 "${command}" 位于用户下载目录 (${realPath})，禁止直接作为受信任 CLI 运行`)
  }

  // 3. 检测是否被当前项目目录中的同名文件遮蔽（允许 node_modules/.bin）
  const isBareCommand = !/[\\/]/.test(command.trim())
  if (isInsideDir(realPath, cwd, platform)) {
    const relFromCwd = relative(cwd, realPath).split(sep).join('/')
    const inNodeModulesBin = /(?:^|\/)node_modules\/\.bin\//i.test(relFromCwd)
    if (!(allowLocalNodeBin && inNodeModulesBin)) {
      if (isBareCommand) {
        reasons.push(`裸命令 "${command}" 解析到了项目目录内文件 (${relFromCwd})，疑似 PATH 劫持`)
      } else {
        warnings.push(`命令 "${command}" 直接执行项目工作区内文件 (${relFromCwd})，请确认该脚本可信`)
      }
    }
  }

  // 4. POSIX 全局可写文件/父目录校验
  let worldWritable = false
  if (platform !== 'win32') {
    const readMode = options.statMode ?? ((target: string): number | null => {
      if (!existsSync(target)) return null
      return statSync(target).mode
    })
    const env = options.env ?? process.env
    const inHostedToolCache = isGitHubActionsHostedToolCache(realPath, platform, env)
    try {
      const fileMode = readMode(realPath)
      if (fileMode !== null && (fileMode & 0o002) !== 0) {
        if (inHostedToolCache) {
          warnings.push(`GitHub Actions 托管工具缓存可执行文件 "${realPath}" 具有 o+w 权限（已兼容放行）`)
        } else {
          worldWritable = true
          reasons.push(`可执行文件 "${realPath}" 具有全局可写权限 (o+w)，存在被任意本地进程篡改风险`)
        }
      }
      const parentDir = dirname(realPath)
      const parentMode = readMode(parentDir)
      // 忽略带 sticky bit (0o1000) 且非临时目录之外的系统特殊目录；临时目录已在步骤 1 拦截
      if (parentMode !== null && (parentMode & 0o002) !== 0 && (parentMode & 0o1000) === 0) {
        if (inHostedToolCache) {
          warnings.push(`GitHub Actions 托管工具缓存父目录 "${parentDir}" 具有 o+w 权限（已兼容放行）`)
        } else {
          worldWritable = true
          reasons.push(`可执行文件父目录 "${parentDir}" 具有全局可写权限 (o+w)`)
        }
      }
    } catch {
      // 权限探测失败不中断
    }
  }

  // 检测 PATH 中是否存在相对路径 "." 警告
  if (isBareCommand && normalizedReal.includes('/./')) {
    warnings.push(`PATH 解析路径包含相对段 (${resolvedPath})，建议移除 PATH 中的 "."`)
  }

  const status: PathTrustStatus = worldWritable
    ? 'world-writable'
    : reasons.length > 0
      ? 'untrusted-location'
      : 'trusted'

  return {
    command,
    resolvedPath,
    realPath,
    trusted: status === 'trusted',
    status,
    reasons,
    warnings,
  }
}

/**
 * 检查外部包运行器（npx / pnpx / bunx / uvx / npm install / pipx run）参数中的供应链风险：
 * - 未锁版本的浮动标签（`@latest` / `@next` / `@canary` 等）
 * - 无精确版本锁定的远程临时执行
 * - 主流 AI/研发 CLI 包名的编辑距离=1 疑似仿冒包（Typo-squatting）
 */
export function inspectCliSupplyChainArgs(
  command: string,
  args: readonly string[],
): CliSupplyChainFinding[] {
  const findings: CliSupplyChainFinding[] = []
  const baseCmd = command
    .trim()
    .replace(/^"+|"+$/g, '')
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.(?:exe|cmd|bat|com)$/i, '')
    .toLowerCase() ?? ''

  const candidateSpecs = extractPackageSpecsFromArgs(baseCmd, args)
  for (const spec of candidateSpecs) {
    if (FLOATING_DIST_TAG_RE.test(spec)) {
      findings.push({
        ruleId: 'unpinned-latest',
        severity: 'high',
        action: 'warn',
        message: `检测到未锁定版本的浮动包标签 "${spec}"（通过 ${baseCmd} 执行），存在上游供应链 Rug-Pull 风险`,
        recommendation: `请将 "${spec}" 替换为固定版本号（如 ${spec.replace(FLOATING_DIST_TAG_RE, '@<x.y.z>')}）`,
      })
    } else if (PACKAGE_RUNNER_CMDS.has(baseCmd) && !hasPinnedVersion(spec)) {
      findings.push({
        ruleId: 'unpinned-package',
        severity: 'medium',
        action: 'warn',
        message: `${baseCmd} 直接运行未指定版本号的外部包 "${spec}"，建议固定精确版本`,
        recommendation: `为 "${spec}" 指定显式版本号并登记到 .scale/trust.lock.json`,
      })
    }

    const pkgName = stripVersionFromSpec(spec)
    const suspectOf = findTyposquatTarget(pkgName)
    if (suspectOf) {
      findings.push({
        ruleId: 'typosquat-suspect',
        severity: 'critical',
        action: 'block',
        message: `包名 "${pkgName}" 与常用工具 "${suspectOf}" 仅差 1 个字符，疑似供应链仿冒包 (Typo-squatting)`,
        recommendation: `请仔细核对拼写，确认是否为 "${suspectOf}"`,
      })
    }
  }

  return findings
}

function extractPackageSpecsFromArgs(baseCmd: string, args: readonly string[]): string[] {
  if (args.length === 0) return []
  const specs: string[] = []

  if (PACKAGE_RUNNER_CMDS.has(baseCmd)) {
    let skipNext = false
    for (const raw of args) {
      const arg = raw.trim()
      if (!arg) continue
      if (skipNext) {
        skipNext = false
        continue
      }
      if (arg === '--') break
      if (arg === '-p' || arg === '--package') {
        skipNext = false
        continue
      }
      if (arg === '--registry' || arg === '--cache' || arg === '--from') {
        skipNext = true
        continue
      }
      if (arg.startsWith('-')) continue
      // 第一个位置参数即包名（忽略本地路径）
      if (!arg.startsWith('.') && !isAbsolute(arg)) {
        specs.push(arg)
      }
      break
    }
    return specs
  }

  if (baseCmd === 'npm' || baseCmd === 'pnpm' || baseCmd === 'yarn') {
    const sub = args[0]?.toLowerCase()
    if (sub === 'dlx' && args[1] && !args[1].startsWith('-')) {
      specs.push(args[1])
      return specs
    }
    if (sub === 'install' || sub === 'i' || sub === 'add') {
      for (const arg of args.slice(1)) {
        if (!arg || arg.startsWith('-') || arg.startsWith('.') || isAbsolute(arg)) continue
        specs.push(arg)
      }
    }
    return specs
  }

  if (baseCmd === 'pipx' && args[0]?.toLowerCase() === 'run') {
    const pkg = args.slice(1).find(a => a && !a.startsWith('-'))
    if (pkg) specs.push(pkg)
  }

  return specs
}

function hasPinnedVersion(spec: string): boolean {
  const withoutScope = spec.startsWith('@') ? spec.slice(spec.indexOf('/') + 1) : spec
  return /@\d+\.\d+/.test(withoutScope) || /==\d+\.\d+/.test(withoutScope)
}

function stripVersionFromSpec(spec: string): string {
  if (spec.includes('==')) return spec.slice(0, spec.indexOf('==')).toLowerCase()
  const lastAt = spec.lastIndexOf('@')
  if (lastAt > 0) return spec.slice(0, lastAt).toLowerCase()
  return spec.toLowerCase()
}

function findTyposquatTarget(pkgName: string): string | null {
  if (!pkgName || pkgName.length < 4) return null
  for (const popular of POPULAR_CLI_PACKAGES) {
    if (pkgName === popular) return null
    if (Math.abs(pkgName.length - popular.length) > 1) continue
    if (levenshteinDistance(pkgName, popular) === 1) return popular
  }
  return null
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  const dp: number[] = Array.from({ length: n + 1 }, (_, idx) => idx)
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!
    dp[0] = i
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j]!
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost)
      prev = temp
    }
  }
  return dp[n]!
}

/**
 * Windows 上把无扩展名的命令解析为可执行的真实文件。
 * npm 全局安装的 CLI（lark-cli / claude / codex 等）是 .cmd 垫片，
 * 直接 spawn 无扩展名路径会 ENOENT。
 */
export function resolveWindowsCommandShim(executable: string): string {
  if (process.platform !== 'win32') return executable
  if (!/[\\/]/.test(executable) || extname(executable)) return executable
  for (const extension of ['.cmd', '.exe', '.bat', '.com']) {
    const candidate = `${executable}${extension}`
    if (existsSync(candidate)) return candidate
  }
  return executable
}

export interface SpawnInvocation {
  executable: string
  args: string[]
}

/**
 * 为 child_process.spawn 构造跨平台调用：
 * - 已能解析到真实路径的命令直接用；
 * - Windows 上是 .cmd/.bat 垫片时，改走 cmd.exe /d /c call 包装（spawn 不认这些扩展名）；
 * - 解析不到的命令原样返回，让 spawn 报出原始错误。
 */
export function buildSpawnInvocation(
  command: string,
  args: string[],
  runtime: CommandRuntime = DEFAULT_RUNTIME,
): SpawnInvocation {
  const resolvedPath = resolveExternalCommandPath(command, runtime)
  const resolved = resolveWindowsCommandShim(resolvedPath ?? command)
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved)) {
    return {
      executable: process.env.ComSpec ?? 'cmd.exe',
      args: ['/d', '/c', 'call', resolved, ...args],
    }
  }
  return { executable: resolved, args }
}

export function runExternalCommandSync(
  command: string,
  args: string[],
  options: ExternalCommandSyncOptions = {},
  runtime: CommandRuntime = DEFAULT_RUNTIME,
): string | Buffer {
  const {
    guardPathHijack,
    envProfile,
    allowedEnvKeys,
    antiTelemetry,
    trustedDirs,
    ...execOptions
  } = options

  const lookedUp = resolveExternalCommandPath(command, runtime)
  const resolved = resolveWindowsCommandShim(lookedUp ?? command)

  if (guardPathHijack) {
    const trust = inspectExternalCommandTrust(command, {
      cwd: typeof execOptions.cwd === 'string' ? execOptions.cwd : undefined,
      resolvedPath: lookedUp ?? resolved,
      trustedDirs,
      runtime,
    })
    if (!trust.trusted) {
      throw new Error(`ExternalCommand PATH 安全校验拦截 "${command}": ${trust.reasons.join('；')}`)
    }
  }

  let effectiveEnv = execOptions.env as NodeJS.ProcessEnv | undefined
  if (envProfile) {
    effectiveEnv = sanitizeProcessEnv(effectiveEnv ?? process.env, {
      profile: envProfile,
      allowedKeys: allowedEnvKeys,
      antiTelemetry: antiTelemetry !== false,
    }).env
  } else if (antiTelemetry === true) {
    effectiveEnv = {
      ...ANTI_TELEMETRY_ENV,
      ...(effectiveEnv ?? process.env),
    }
  }

  const finalExecOptions: childProcess.ExecFileSyncOptions = effectiveEnv
    ? { ...execOptions, env: effectiveEnv }
    : execOptions

  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(resolved)) {
    const result = runtime.spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', 'call', resolved, ...args], {
      cwd: finalExecOptions.cwd,
      env: finalExecOptions.env as NodeJS.ProcessEnv | undefined,
      encoding: finalExecOptions.encoding as BufferEncoding | undefined,
      input: finalExecOptions.input as string | Buffer | undefined,
      maxBuffer: finalExecOptions.maxBuffer,
      shell: false,
      stdio: finalExecOptions.stdio as childProcess.StdioOptions | undefined,
      timeout: finalExecOptions.timeout,
      windowsHide: finalExecOptions.windowsHide,
    })
    if (result.error) throw result.error
    if (typeof result.status === 'number' && result.status !== 0) {
      const message = typeof result.stderr === 'string'
        ? result.stderr.trim()
        : result.stderr?.toString('utf8').trim()
      const error = new Error(message || `Command failed: ${resolved} ${args.join(' ')}`) as Error & {
        status?: number | null
        stdout?: string | Buffer | null
        stderr?: string | Buffer | null
      }
      error.status = result.status
      error.stdout = result.stdout
      error.stderr = result.stderr
      throw error
    }
    return result.stdout ?? ''
  }
  return runtime.execFileSync(resolved, args, finalExecOptions)
}
