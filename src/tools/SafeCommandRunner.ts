// SCALE Engine — Safe Command Runner (Phase S2 Supply-Chain & Env Isolation)
// 无 Shell 元字符注入执行器，统一接入：
//   - PATH 劫持校验（ExternalCommand.inspectExternalCommandTrust）
//   - 外部包运行器未锁版本 @latest 告警与 Typo-squatting 拦截
//   - 全栈反遥测环境变量注入与按需最小环境隔离（EnvSanitizer）
//   - 可选输出脱敏（DataGuard storage-log 模式）

import { execa, type Options } from 'execa'
import {
  inspectCliSupplyChainArgs,
  inspectExternalCommandTrust,
  type CliSupplyChainFinding,
  type ExternalCommandTrustReport,
} from '../core/ExternalCommand.js'
import { inspectAndSanitizeText, type SecurityPolicyTier } from '../security/DataGuard.js'
import {
  ANTI_TELEMETRY_ENV,
  sanitizeProcessEnv,
  type EnvIsolationProfile,
} from '../security/EnvSanitizer.js'

const SHELL_META = new Set(['|', '&', ';', '<', '>', '`', '$', '(', ')'])

export interface ParsedCommand {
  file: string
  args: string[]
}

/** 命令执行前安全预检报告 */
export interface SafeCommandSecurityAudit {
  allowed: boolean
  policyTier: SecurityPolicyTier
  parsed: ParsedCommand | null
  pathTrust: ExternalCommandTrustReport | null
  findings: CliSupplyChainFinding[]
  blockedReasons: string[]
  warnings: string[]
  antiTelemetryApplied: boolean
  envProfileApplied?: EnvIsolationProfile
}

export interface SafeCommandResult {
  exitCode: number
  stdout: string
  stderr: string
  warnings?: string[]
  securityAudit?: SafeCommandSecurityAudit
}

export interface SafeCommandOptions {
  cwd?: string
  timeout?: number
  allowShell?: boolean
  allowShellFromEnv?: boolean
  env?: NodeJS.ProcessEnv
  extendEnv?: boolean
  /** 安全策略档位（默认 standard；strict / air-gapped 自动启用更严格的隔离与阻断） */
  policyTier?: SecurityPolicyTier
  /** 最小环境变量隔离档位（strict 默认 external-cli，air-gapped 默认 air-gapped） */
  envProfile?: EnvIsolationProfile
  /** 配合 envProfile 使用的显式放行环境变量名 */
  allowedEnvKeys?: readonly string[]
  /** 配合 envProfile 使用的按需注入变量 */
  injectEnvVars?: Readonly<Record<string, string>>
  /** 是否注入全栈反遥测矩阵（默认 true） */
  antiTelemetry?: boolean
  /** 是否执行 PATH 劫持校验（默认 true） */
  checkPathHijack?: boolean
  /** 命中 PATH 劫持时是否阻断执行（strict/air-gapped 默认 true，standard 默认仅告警） */
  blockOnPathHijack?: boolean
  /** 命中未锁定 @latest 时是否阻断执行（strict/air-gapped 默认 true，standard 默认告警） */
  blockOnUnpinnedLatest?: boolean
  /** 显式信任的额外可执行目录列表 */
  trustedBinaryDirs?: readonly string[]
  /** 覆盖命令解析路径（单测用） */
  resolvedBinaryPathOverride?: string | null
  /** 是否对 stdout/stderr 应用 DataGuard 脱敏（默认 false，保持原始工具输出契约） */
  redactOutput?: boolean
}

export function parseCommandLine(command: string): ParsedCommand {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index]

    if (quote) {
      if (char === quote) {
        quote = null
      } else if (quote === '"' && char === '\\' && index + 1 < command.length) {
        index += 1
        current += command[index]
      } else {
        current += char
      }
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      continue
    }

    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }

    if (char === '\\' && index + 1 < command.length) {
      index += 1
      current += command[index]
      continue
    }

    if (SHELL_META.has(char)) {
      throw new Error(`Shell metacharacter "${char}" is not allowed in verification commands. Use package scripts or set SCALE_ALLOW_SHELL_COMMANDS=1 for a trusted local run.`)
    }

    current += char
  }

  if (quote) throw new Error('Unterminated quote in command')
  if (current) tokens.push(current)
  if (tokens.length === 0) throw new Error('Command is empty')

  return { file: tokens[0], args: tokens.slice(1) }
}

/**
 * 在不真正启动子进程的前提下对命令执行完整供应链与 PATH 劫持预检：
 * - 校验可执行文件 PATH 劫持 / 不可信目录 / 全局可写权限
 * - 校验 npx / uvx / bunx / pnpx / npm install 中的 `@latest` 浮动标签与疑似 Typo-squatting
 */
export function auditSafeCommand(
  command: string,
  options: SafeCommandOptions = {},
): SafeCommandSecurityAudit {
  const policyTier: SecurityPolicyTier = options.policyTier ?? 'standard'
  const isStrict = policyTier === 'strict' || policyTier === 'air-gapped'
  const allowShell = Boolean(
    options.allowShell || (options.allowShellFromEnv !== false && process.env.SCALE_ALLOW_SHELL_COMMANDS === '1'),
  )

  let parsed: ParsedCommand | null = null
  if (!allowShell) {
    parsed = parseCommandLine(command)
  } else {
    const simpleTokens = command.trim().split(/\s+/).filter(Boolean)
    if (simpleTokens.length > 0) {
      parsed = { file: simpleTokens[0]!, args: simpleTokens.slice(1) }
    }
  }

  const findings: CliSupplyChainFinding[] = []
  const blockedReasons: string[] = []
  const warnings: string[] = []
  let pathTrust: ExternalCommandTrustReport | null = null

  if (parsed && options.checkPathHijack !== false) {
    pathTrust = inspectExternalCommandTrust(parsed.file, {
      cwd: options.cwd,
      resolvedPath: options.resolvedBinaryPathOverride,
      trustedDirs: options.trustedBinaryDirs,
    })

    if (pathTrust.status === 'untrusted-location' || pathTrust.status === 'world-writable') {
      const ruleId = pathTrust.status === 'world-writable' ? 'world-writable-binary' : 'path-hijack'
      const shouldBlock = options.blockOnPathHijack ?? isStrict
      const detail = pathTrust.reasons.join('；')
      findings.push({
        ruleId,
        severity: 'critical',
        action: shouldBlock ? 'block' : 'warn',
        message: detail,
        recommendation: '检查 PATH 顺序，移除临时目录、下载目录或项目内同名伪造可执行文件',
      })
      if (shouldBlock) {
        blockedReasons.push(`PATH 安全防线拦截 "${parsed.file}": ${detail}`)
      } else {
        warnings.push(`[PATH 告警] ${detail}`)
      }
    }
    warnings.push(...pathTrust.warnings)
  }

  if (parsed) {
    const cliFindings = inspectCliSupplyChainArgs(parsed.file, parsed.args)
    for (const finding of cliFindings) {
      findings.push(finding)
      if (finding.ruleId === 'typosquat-suspect') {
        blockedReasons.push(finding.message)
      } else if (finding.ruleId === 'unpinned-latest') {
        const shouldBlockLatest = options.blockOnUnpinnedLatest ?? isStrict
        if (shouldBlockLatest) {
          finding.action = 'block'
          blockedReasons.push(finding.message)
        } else {
          warnings.push(`[供应链告警] ${finding.message}`)
        }
      } else {
        warnings.push(`[供应链提示] ${finding.message}`)
      }
    }
  }

  const resolvedEnvProfile = resolveEffectiveEnvProfile(options)
  return {
    allowed: blockedReasons.length === 0,
    policyTier,
    parsed,
    pathTrust,
    findings,
    blockedReasons,
    warnings,
    antiTelemetryApplied: options.antiTelemetry !== false,
    ...(resolvedEnvProfile ? { envProfileApplied: resolvedEnvProfile } : {}),
  }
}

export async function runSafeCommand(command: string, options: SafeCommandOptions = {}): Promise<SafeCommandResult> {
  const allowShell = Boolean(
    options.allowShell || (options.allowShellFromEnv !== false && process.env.SCALE_ALLOW_SHELL_COMMANDS === '1'),
  )
  const securityAudit = auditSafeCommand(command, options)
  if (!securityAudit.allowed) {
    throw new Error(`SafeCommandRunner 安全策略拦截: ${securityAudit.blockedReasons.join('；')}`)
  }

  const { env, extendEnv } = buildGuardedExecutionEnv(options, securityAudit.envProfileApplied)
  const execaOptions: Options = {
    cwd: options.cwd,
    env,
    extendEnv,
    timeout: options.timeout,
    reject: false,
  }

  const result = allowShell
    ? await execa(command, { ...execaOptions, shell: true })
    : await runWithoutShell(securityAudit.parsed ?? parseCommandLine(command), execaOptions)

  let stdout = commandOutputToString(result.stdout)
  let stderr = commandOutputToString(result.stderr)

  if (options.redactOutput) {
    stdout = inspectAndSanitizeText(stdout, { direction: 'storage-log', policyTier: securityAudit.policyTier }).sanitizedText
    stderr = inspectAndSanitizeText(stderr, { direction: 'storage-log', policyTier: securityAudit.policyTier }).sanitizedText
  }

  return {
    exitCode: result.exitCode ?? 1,
    stdout,
    stderr,
    ...(securityAudit.warnings.length > 0 ? { warnings: securityAudit.warnings } : {}),
    securityAudit,
  }
}

function resolveEffectiveEnvProfile(options: SafeCommandOptions): EnvIsolationProfile | undefined {
  if (options.envProfile) return options.envProfile
  if (options.policyTier === 'air-gapped') return 'air-gapped'
  if (options.policyTier === 'strict') return 'external-cli'
  return undefined
}

function buildGuardedExecutionEnv(
  options: SafeCommandOptions,
  envProfile?: EnvIsolationProfile,
): { env: NodeJS.ProcessEnv | undefined; extendEnv: boolean | undefined } {
  const antiTelemetry = options.antiTelemetry !== false

  if (envProfile) {
    const baseSource: NodeJS.ProcessEnv =
      options.extendEnv === false && options.env
        ? options.env
        : { ...process.env, ...(options.env ?? {}) }

    const sanitized = sanitizeProcessEnv(baseSource, {
      profile: envProfile,
      allowedKeys: options.allowedEnvKeys,
      injectVars: options.injectEnvVars,
      antiTelemetry,
    })
    return { env: sanitized.env, extendEnv: false }
  }

  if (antiTelemetry) {
    const mergedEnv: NodeJS.ProcessEnv = {
      ...ANTI_TELEMETRY_ENV,
      ...(options.env ?? {}),
    }
    return { env: mergedEnv, extendEnv: options.extendEnv }
  }

  return { env: options.env, extendEnv: options.extendEnv }
}

function commandOutputToString(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  if (value instanceof Uint8Array) return new TextDecoder().decode(value)
  return String(value)
}

async function runWithoutShell(parsed: ParsedCommand, options: Options) {
  return execa(parsed.file, parsed.args, {
    ...options,
    shell: false,
  })
}
