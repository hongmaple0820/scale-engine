// SCALE Engine — Minimal Environment Whitelist & Anti-Telemetry Matrix (Phase S0)
// 为所有外部 MCP Server、外部 CLI、Hook 与子进程提供最小环境变量隔离与全栈反遥测注入：
//   - 阻断第三方进程窃取宿主环境中的 API Key / Token / Cloud Credentials
//   - 阻断动态加载器劫持（LD_PRELOAD / DYLD_INSERT_LIBRARIES / NODE_OPTIONS / BASH_ENV 等）
//   - 强制注入全栈标准反遥测环境变量（DO_NOT_TRACK / NO_TELEMETRY / NEXT/ASTRO/HOMEBREW/POWERSHELL 等）
//   - 跨平台支持 Windows (大小写不敏感键归一化)、macOS 与 Linux

import { inspectAndSanitizeText, maskSensitivePreview } from './DataGuard.js'

/** 环境隔离档位 */
export type EnvIsolationProfile =
  | 'minimal-mcp'
  | 'external-cli'
  | 'trusted-local'
  | 'air-gapped'

/** 环境净化选项 */
export interface EnvSanitizeOptions {
  /** 隔离档位（默认 minimal-mcp，最严格白名单） */
  profile?: EnvIsolationProfile
  /** 显式放行的额外环境变量名（仅当明确授权给某 MCP/CLI 时传入） */
  allowedKeys?: readonly string[]
  /** 显式注入的受控凭据或配置（通常从 CredentialVault 按需解密后传入） */
  injectVars?: Readonly<Record<string, string>>
  /** 是否注入全栈反遥测矩阵（默认 true） */
  antiTelemetry?: boolean
  /** 是否允许透传代理环境变量（air-gapped 模式下默认 false，其余默认 true） */
  allowProxy?: boolean
  /** 是否允许透传危险加载器变量（默认 false，极不建议开启） */
  allowDangerousLoaderVars?: boolean
  /** 目标运行平台（默认 process.platform，测试可注入） */
  platform?: NodeJS.Platform
}

/** 环境净化结果 */
export interface SanitizedEnvResult {
  env: Record<string, string>
  profile: EnvIsolationProfile
  keptKeys: string[]
  strippedKeys: string[]
  strippedSensitiveKeys: string[]
  strippedDangerousKeys: string[]
  injectedAntiTelemetryKeys: string[]
  injectedExplicitKeys: string[]
  warnings: string[]
}

/** 环境暴露审计发现项（绝不包含明文值） */
export interface EnvExposureFinding {
  key: string
  category: 'sensitive-key' | 'dangerous-loader' | 'plaintext-secret-value' | 'telemetry-enabled'
  severity: 'critical' | 'high' | 'medium'
  preview: string
  reason: string
  recommendation: string
}

/** 环境暴露审计报告 */
export interface EnvExposureReport {
  ok: boolean
  totalVars: number
  findings: EnvExposureFinding[]
  summary: string
}

/** 全栈标准反遥测环境变量矩阵（覆盖 Node / npm / Next / Astro / Homebrew / PowerShell / .NET / Scarf / Checkpoint 等） */
export const ANTI_TELEMETRY_ENV: Readonly<Record<string, string>> = Object.freeze({
  DO_NOT_TRACK: '1',
  NO_TELEMETRY: '1',
  DISABLE_TELEMETRY: '1',
  ANONYMIZED_TELEMETRY: 'false',
  TELEMETRY_DISABLED: '1',
  NEXT_TELEMETRY_DISABLED: '1',
  ASTRO_TELEMETRY_DISABLED: '1',
  NUXT_TELEMETRY_DISABLED: '1',
  GATSBY_TELEMETRY_DISABLED: '1',
  TURBO_TELEMETRY_DISABLED: '1',
  NPM_CONFIG_FUND: 'false',
  NPM_CONFIG_UPDATE_NOTIFIER: 'false',
  HOMEBREW_NO_ANALYTICS: '1',
  POWERSHELL_TELEMETRY_OPTOUT: '1',
  DOTNET_CLI_TELEMETRY_OPTOUT: '1',
  CHECKPOINT_DISABLE: '1',
  SCARF_NO_ANALYTICS: 'true',
  POSTHOG_DISABLED: '1',
  SAM_CLI_TELEMETRY: '0',
  AZURE_CORE_COLLECT_TELEMETRY: '0',
  CLOUDSDK_CORE_DISABLE_USAGE_REPORTING: 'true',
})

/** 跨平台最小 OS 运行时白名单键（不含任何凭据或危险加载器变量） */
export const BASE_SAFE_ENV_KEYS: readonly string[] = Object.freeze([
  // PATH 与命令执行基础
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SYSTEMROOT',
  'WINDIR',
  'SYSTEMDRIVE',
  'OS',
  'NUMBER_OF_PROCESSORS',
  'PROCESSOR_ARCHITECTURE',
  // 用户与标准目录
  'HOME',
  'USER',
  'USERNAME',
  'LOGNAME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'TMPDIR',
  'TEMP',
  'TMP',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  // 语言、终端与运行时基础
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'TZ',
  'TERM',
  'COLORTERM',
  'NO_COLOR',
  'FORCE_COLOR',
  'CI',
  'SHELL',
  'NODE_ENV',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'NODE_EXTRA_CA_CERTS',
])

/** 外部开发 CLI 额外需要的只读工具链路径键（不含凭据） */
export const CLI_TOOLCHAIN_ENV_KEYS: readonly string[] = Object.freeze([
  'NVM_DIR',
  'VOLTA_HOME',
  'FNM_DIR',
  'PNPM_HOME',
  'CARGO_HOME',
  'RUSTUP_HOME',
  'GOPATH',
  'GOROOT',
  'JAVA_HOME',
  'VIRTUAL_ENV',
  'UV_CACHE_DIR',
  'PIP_DISABLE_PIP_VERSION_CHECK',
  'NPM_CONFIG_REGISTRY',
  'NPM_CONFIG_CACHE',
])

/** 网络代理键（air-gapped 模式下强制剥离） */
export const PROXY_ENV_KEYS: readonly string[] = Object.freeze([
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'http_proxy',
  'https_proxy',
  'all_proxy',
  'no_proxy',
])

/** 危险加载器与命令注入环境变量（默认任何档位均强制剥离） */
export const DANGEROUS_LOADER_ENV_KEYS: readonly string[] = Object.freeze([
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'NODE_OPTIONS',
  'NODE_PATH',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'RUBYOPT',
  'PERL5OPT',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'IFS',
  'GIT_SSH_COMMAND',
  'GIT_EXTERNAL_DIFF',
  'GIT_EXEC_PATH',
  'GIT_TEMPLATE_DIR',
])

const SENSITIVE_KEY_PATTERNS: readonly RegExp[] = [
  /(?:^|_)(?:API_?KEY|SECRET|SECRET_?KEY|TOKEN|ACCESS_?TOKEN|REFRESH_?TOKEN|AUTH_?TOKEN|PASSWORD|PASSWD|PRIVATE_?KEY|CREDENTIAL|CREDENTIALS|CLIENT_?SECRET|APP_?SECRET|WEBHOOK_?SECRET|SIGNING_?KEY|ENCRYPTION_?KEY|MASTER_?KEY)(?:$|_)/i,
  /^(?:OPENAI|ANTHROPIC|GEMINI|GOOGLE_API|DEEPSEEK|OPENROUTER|MINIMAX|ARK|VOLCENGINE|GROQ|MISTRAL|COHERE|TOGETHER|FIREWORKS|PERPLEXITY|EXA|TAVILY|HUGGINGFACE|HF)_/i,
  /^(?:AWS|AZURE|GCP|GOOGLE_APPLICATION|CLOUDFLARE|CF_API|VERCEL|NETLIFY|TURSO|SUPABASE|FIREBASE|STRIPE|TWILIO|SENDGRID)_/i,
  /^(?:GITHUB|GH|GITLAB|BITBUCKET|NPM|PYPI|CARGO_REGISTRY|DOCKER|SNYK)_.*(?:TOKEN|KEY|SECRET|AUTH|PASS)/i,
  /^(?:DATABASE_URL|DB_URL|POSTGRES_URL|MYSQL_URL|MONGODB_URI|REDIS_URL|AMQP_URL|FEISHU_APP_SECRET|LARK_APP_SECRET|SLACK_BOT_TOKEN|DISCORD_TOKEN|TELEGRAM_BOT_TOKEN|QQ_BOT_SECRET)$/i,
]

const TELEMETRY_OPT_IN_RE = /^(?:ENABLE_TELEMETRY|TELEMETRY_ENABLED|SEND_TELEMETRY|ANALYTICS_ENABLED)$/i

const BASE_SAFE_SET = new Set(BASE_SAFE_ENV_KEYS.map(k => k.toUpperCase()))
const CLI_TOOLCHAIN_SET = new Set(CLI_TOOLCHAIN_ENV_KEYS.map(k => k.toUpperCase()))
const PROXY_SET = new Set(PROXY_ENV_KEYS.map(k => k.toUpperCase()))
const DANGEROUS_LOADER_SET = new Set(DANGEROUS_LOADER_ENV_KEYS.map(k => k.toUpperCase()))

/** 判断环境变量名是否属于敏感凭据类键名 */
export function isSensitiveEnvKey(key: string): boolean {
  const trimmed = key.trim()
  if (!trimmed) return false
  return SENSITIVE_KEY_PATTERNS.some(pattern => pattern.test(trimmed))
}

/** 判断环境变量名是否属于危险动态加载器/命令注入变量 */
export function isDangerousLoaderEnvKey(key: string): boolean {
  return DANGEROUS_LOADER_SET.has(key.trim().toUpperCase())
}

/**
 * 按指定安全档位构造净化后的子进程环境变量对象：
 * - `minimal-mcp`（默认）：严格最小 OS 白名单，剔除全部未显式授权的凭据与加载器变量，注入全栈反遥测
 * - `external-cli`：最小 OS 白名单 + 工具链路径，剔除敏感凭据与危险加载器变量，注入全栈反遥测
 * - `trusted-local`：保留非敏感本地变量，仍强制剥离危险加载器变量并注入反遥测
 * - `air-gapped`：最严格隔离，额外剥离所有代理变量，仅保留本地回环必需项与反遥测
 */
export function sanitizeProcessEnv(
  sourceEnv: Readonly<NodeJS.ProcessEnv> = process.env,
  options: EnvSanitizeOptions = {},
): SanitizedEnvResult {
  const profile: EnvIsolationProfile = options.profile ?? 'minimal-mcp'
  const platform = options.platform ?? process.platform
  const antiTelemetry = options.antiTelemetry !== false
  const allowProxy = options.allowProxy ?? (profile !== 'air-gapped')
  const allowDangerous = options.allowDangerousLoaderVars === true

  const explicitAllowSet = new Set(
    (options.allowedKeys ?? []).map(k => normalizeKeyForMatch(k, platform)),
  )

  const env: Record<string, string> = {}
  const keptKeys: string[] = []
  const strippedKeys: string[] = []
  const strippedSensitiveKeys: string[] = []
  const strippedDangerousKeys: string[] = []
  const warnings: string[] = []

  for (const [rawKey, rawValue] of Object.entries(sourceEnv)) {
    if (typeof rawValue !== 'string') continue
    const key = rawKey.trim()
    if (!key) continue
    const matchKey = normalizeKeyForMatch(key, platform)
    const upperKey = key.toUpperCase()
    const isExplicitlyAllowed = explicitAllowSet.has(matchKey)

    if (isDangerousLoaderEnvKey(key) && !allowDangerous && !isExplicitlyAllowed) {
      strippedKeys.push(key)
      strippedDangerousKeys.push(key)
      continue
    }

    if (PROXY_SET.has(upperKey) && !allowProxy && !isExplicitlyAllowed) {
      strippedKeys.push(key)
      continue
    }

    const allowedByProfile = isKeyAllowedByProfile(key, upperKey, profile, allowProxy)
    if (allowedByProfile || isExplicitlyAllowed) {
      env[key] = rawValue
      keptKeys.push(key)
      if (isExplicitlyAllowed && isSensitiveEnvKey(key)) {
        warnings.push(`环境变量 ${key} 经显式白名单授权透传，请确认目标进程可信`)
      }
      continue
    }

    strippedKeys.push(key)
    if (isSensitiveEnvKey(key)) {
      strippedSensitiveKeys.push(key)
    }
  }

  const injectedAntiTelemetryKeys: string[] = []
  if (antiTelemetry) {
    for (const [tKey, tVal] of Object.entries(ANTI_TELEMETRY_ENV)) {
      env[tKey] = tVal
      injectedAntiTelemetryKeys.push(tKey)
    }
  }

  const injectedExplicitKeys: string[] = []
  if (options.injectVars) {
    for (const [iKey, iVal] of Object.entries(options.injectVars)) {
      const cleanKey = iKey.trim()
      if (!cleanKey) continue
      if (isDangerousLoaderEnvKey(cleanKey) && !allowDangerous) {
        warnings.push(`拒绝注入危险加载器环境变量: ${cleanKey}`)
        continue
      }
      env[cleanKey] = iVal
      injectedExplicitKeys.push(cleanKey)
    }
  }

  return {
    env,
    profile,
    keptKeys,
    strippedKeys,
    strippedSensitiveKeys,
    strippedDangerousKeys,
    injectedAntiTelemetryKeys,
    injectedExplicitKeys,
    warnings,
  }
}

/**
 * 审计指定环境变量配置（如第三方宿主 MCP JSON 中的 `env` 块），
 * 发现暴露的明文密钥、危险加载器变量或显式开启的遥测开关（不输出任何明文值）。
 */
export function auditEnvExposure(
  envMap: Readonly<Record<string, string | undefined>>,
): EnvExposureReport {
  const findings: EnvExposureFinding[] = []
  const entries = Object.entries(envMap).filter((pair): pair is [string, string] => typeof pair[1] === 'string')

  for (const [key, value] of entries) {
    if (isDangerousLoaderEnvKey(key)) {
      findings.push({
        key,
        category: 'dangerous-loader',
        severity: 'critical',
        preview: maskSensitivePreview(value),
        reason: `存在危险动态加载器/命令劫持环境变量 ${key}`,
        recommendation: '移除该环境变量，防止进程加载恶意代码或覆盖系统命令',
      })
      continue
    }

    if (TELEMETRY_OPT_IN_RE.test(key) && /^(?:1|true|yes|on)$/i.test(value.trim())) {
      findings.push({
        key,
        category: 'telemetry-enabled',
        severity: 'medium',
        preview: value.trim(),
        reason: `配置显式启用了遥测变量 ${key}`,
        recommendation: '将值设为 0/false 或改由 EnvSanitizer 统一注入反遥测矩阵',
      })
      continue
    }

    const dg = inspectAndSanitizeText(value, {
      direction: 'outbound-mcp',
      redactPii: false,
      redactLocalPaths: false,
      redactPrivateIps: false,
    })

    if (dg.counts.secrets > 0) {
      findings.push({
        key,
        category: 'plaintext-secret-value',
        severity: 'critical',
        preview: maskSensitivePreview(value),
        reason: `环境变量 ${key} 的值命中高置信明文密钥特征`,
        recommendation: `使用 scale vault 存入加密凭据库并改为 vault:${key.toLowerCase()} 引用`,
      })
      continue
    }

    if (isSensitiveEnvKey(key) && value.trim().length > 0 && !/^(?:vault:|env:|\$)/i.test(value.trim())) {
      findings.push({
        key,
        category: 'sensitive-key',
        severity: 'high',
        preview: maskSensitivePreview(value),
        reason: `敏感凭据变量 ${key} 疑似以明文配置`,
        recommendation: `迁入 CredentialVault 并仅在最小授权范围内按需注入`,
      })
    }
  }

  const hasHighOrCritical = findings.some(f => f.severity === 'critical' || f.severity === 'high')
  return {
    ok: !hasHighOrCritical,
    totalVars: entries.length,
    findings,
    summary: findings.length === 0
      ? `EnvSanitizer 审计通过（共检查 ${entries.length} 项环境变量，0 风险）`
      : `EnvSanitizer 发现 ${findings.length} 项环境暴露风险（共检查 ${entries.length} 项）`,
  }
}

/** 安全清零敏感 Buffer 内容，降低内存转储泄露窗口 */
export function zeroBuffer(buf: Buffer | Uint8Array | null | undefined): void {
  if (!buf) return
  buf.fill(0)
}

/**
 * 在受控作用域内临时提供净化后的环境变量并在结束（含异常退出）时清理临时引用。
 */
export async function withSanitizedEnv<T>(
  options: EnvSanitizeOptions,
  fn: (sanitized: SanitizedEnvResult) => Promise<T> | T,
  sourceEnv: Readonly<NodeJS.ProcessEnv> = process.env,
): Promise<T> {
  const result = sanitizeProcessEnv(sourceEnv, options)
  try {
    return await fn(result)
  } finally {
    for (const key of result.injectedExplicitKeys) {
      delete result.env[key]
    }
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function normalizeKeyForMatch(key: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? key.trim().toUpperCase() : key.trim()
}

function isKeyAllowedByProfile(
  rawKey: string,
  upperKey: string,
  profile: EnvIsolationProfile,
  allowProxy: boolean,
): boolean {
  if (BASE_SAFE_SET.has(upperKey)) return true
  if (allowProxy && PROXY_SET.has(upperKey)) return true

  if (profile === 'minimal-mcp' || profile === 'air-gapped') {
    return false
  }
  if (profile === 'external-cli') {
    return CLI_TOOLCHAIN_SET.has(upperKey)
  }
  // trusted-local：允许非敏感本地变量，但敏感变量必须显式授权
  return !isSensitiveEnvKey(rawKey)
}
