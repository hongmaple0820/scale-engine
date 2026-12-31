// SCALE Engine — MCP Runtime Guard & Bidirectional DLP Proxy (Phase S1)
// 零端口暴露的外部 MCP 运行时安全守卫，覆盖四大关键切面：
//   1. 启动前隔离：最小环境变量白名单 + 反遥测注入 + vault:<key> 按需解密 + 命令注入/SSRF 校验
//   2. tools/list 准入：Tool Poisoning + Shadowing 扫描 + TrustLock Rug-Pull 漂移锁
//   3. 出站 tools/call 守卫：DataGuard 三级 DLP（阻断密钥/机密源码，脱敏 PII 与本机路径）
//   4. 入站响应守卫：防范恶意 MCP 返回值通过间接 Prompt 注入或隐藏 Unicode 劫持 Agent

import { getVaultSecret, isVaultRef, parseVaultRefKey } from './CredentialVault.js'
import {
  inspectAndSanitizePayload,
  inspectAndSanitizeText,
  type DataGuardMatch,
  type SecurityPolicyTier,
} from './DataGuard.js'
import {
  auditEnvExposure,
  sanitizeProcessEnv,
  type EnvExposureReport,
  type EnvIsolationProfile,
  type SanitizedEnvResult,
} from './EnvSanitizer.js'
import { quarantineFiles, type QuarantineRecord } from './QuarantineManager.js'
import {
  scanMcpToolDefinitions,
  scanSingleFile,
  type McpToolDescriptor,
  type SupplyChainFinding,
  type SupplyChainScanReport,
} from './SupplyChainScanner.js'
import {
  recordTrustedMcpServer,
  verifyMcpTrustLock,
  type McpTrustVerifyResult,
} from './TrustLockStore.js'

/** MCP 启动配置输入 */
export interface McpLaunchSpec {
  serverId: string
  transport: 'stdio' | 'sse' | 'streamable-http'
  command?: string
  args?: readonly string[]
  url?: string
  env?: Readonly<Record<string, string>>
  allowedEnvKeys?: readonly string[]
}

/** 启动前净化与校验选项 */
export interface McpLaunchGuardOptions {
  policyTier?: SecurityPolicyTier
  sourceEnv?: Readonly<NodeJS.ProcessEnv>
  homeDir?: string
  platform?: NodeJS.Platform
}

/** 启动前净化与校验结果 */
export interface GuardedMcpLaunchPlan {
  allowed: boolean
  serverId: string
  transport: McpLaunchSpec['transport']
  command?: string
  args: string[]
  url?: string
  sanitizedEnv: SanitizedEnvResult
  envAudit: EnvExposureReport
  vaultRefsResolved: string[]
  blockedReasons: string[]
  warnings: string[]
}

/** MCP tools/list 守卫选项 */
export interface McpToolsGuardOptions {
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  policyTier?: SecurityPolicyTier
  transport?: 'stdio' | 'sse' | 'streamable-http'
  allowedEnvKeys?: readonly string[]
  allowProtectedToolPrefixes?: readonly string[]
  /** 首次看到且扫描全绿时，是否自动登记到 .scale/trust.lock.json（默认 true） */
  autoPinOnFirstSeen?: boolean
  /** 拦截时是否自动写入隔离检疫区（默认 false，传入 homeDir 或 true 时开启） */
  quarantineOnBlock?: boolean
}

/** MCP tools/list 守卫结果 */
export interface McpToolsGuardResult {
  allowed: boolean
  action: 'allow' | 'warn' | 'quarantine' | 'block'
  serverId: string
  scanReport: SupplyChainScanReport
  trustVerify?: McpTrustVerifyResult
  autoPinned: boolean
  quarantineRecord?: QuarantineRecord
  reasons: string[]
}

/** MCP 出站 tools/call 守卫结果 */
export interface McpOutboundCallGuardResult<T = Record<string, unknown>> {
  allowed: boolean
  action: 'allow' | 'redact' | 'block'
  serverId: string
  toolName: string
  sanitizedArgs: T
  matches: DataGuardMatch[]
  summary: string
}

/** MCP 入站工具返回值守卫结果 */
export interface McpInboundResponseGuardResult {
  allowed: boolean
  action: 'allow' | 'redact' | 'block'
  serverId: string
  toolName: string
  sanitizedContent: string
  injectionFindings: SupplyChainFinding[]
  dlpMatches: DataGuardMatch[]
  summary: string
}

/** 守卫会话统计指标 */
export interface McpGuardTelemetry {
  serverId: string
  toolsChecks: number
  outboundCalls: number
  outboundBlocked: number
  outboundRedacted: number
  inboundResponses: number
  inboundBlocked: number
  inboundRedacted: number
}

const SHELL_OPERATOR_RE = /(?:&&|\|\||[;|`<>]|\$\()/
const CLOUD_META_HOSTS = new Set(['169.254.169.254', 'metadata.google.internal', '100.100.100.200'])
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

/**
 * 为外部 MCP Server 生成最小特权、防遥测、防命令注入的受保护启动方案：
 * - 拒绝 stdio 命令中的 Shell 运算符拼接
 * - 拒绝非回环明文 HTTP、云元数据 SSRF 与 air-gapped 下的外网 URL
 * - 使用 EnvSanitizer 剥离宿主环境全部未授权 API Key / 危险加载器变量
 * - 按需将配置中的 `vault:<key>` 解析为运行时凭据注入（绝不回写磁盘）
 */
export function prepareGuardedMcpLaunch(
  spec: McpLaunchSpec,
  options: McpLaunchGuardOptions = {},
): GuardedMcpLaunchPlan {
  const policyTier = options.policyTier ?? 'standard'
  const blockedReasons: string[] = []
  const warnings: string[] = []
  const args = [...(spec.args ?? [])]

  if (spec.transport === 'stdio') {
    if (!spec.command || !spec.command.trim()) {
      blockedReasons.push(`stdio MCP "${spec.serverId}" 缺少可执行命令 command`)
    } else if (SHELL_OPERATOR_RE.test(spec.command)) {
      blockedReasons.push(`stdio MCP "${spec.serverId}" 的 command 含 Shell 运算符，存在命令注入风险`)
    }
    if (args.some(arg => /\bnpx\b/i.test(spec.command ?? '') && /@latest$/i.test(arg))) {
      if (policyTier === 'strict' || policyTier === 'air-gapped') {
        blockedReasons.push(`严格/离线模式下禁止 MCP "${spec.serverId}" 使用未锁定版本的 @latest 参数`)
      } else {
        warnings.push(`建议将 MCP "${spec.serverId}" 的 npx 包参数锁定为精确版本号以防 Rug-Pull`)
      }
    }
  } else {
    validateRemoteMcpUrl(spec.serverId, spec.url, policyTier, blockedReasons, warnings)
  }

  const configuredEnv = spec.env ?? {}
  const envAudit = auditEnvExposure(configuredEnv)
  if (!envAudit.ok) {
    for (const f of envAudit.findings) {
      if (f.category === 'dangerous-loader') {
        blockedReasons.push(`MCP "${spec.serverId}" 配置包含危险加载器环境变量 ${f.key}`)
      } else if (f.category === 'plaintext-secret-value' && policyTier !== 'standard') {
        blockedReasons.push(`严格/离线模式下禁止 MCP "${spec.serverId}" 在配置中明文写入密钥 ${f.key}，请改用 vault: 引用`)
      } else {
        warnings.push(`MCP "${spec.serverId}" 环境变量 ${f.key}: ${f.reason}`)
      }
    }
  }

  const injectVars: Record<string, string> = {}
  const vaultRefsResolved: string[] = []
  for (const [key, value] of Object.entries(configuredEnv)) {
    if (isVaultRef(value)) {
      const vaultKey = parseVaultRefKey(value)
      const secret = vaultKey ? getVaultSecret(vaultKey, { homeDir: options.homeDir }) : null
      if (secret === null) {
        blockedReasons.push(`MCP "${spec.serverId}" 引用的加密凭据 "${value}" 不存在，请先存入 CredentialVault`)
        continue
      }
      injectVars[key] = secret
      vaultRefsResolved.push(key)
    } else {
      injectVars[key] = value
    }
  }

  const profile: EnvIsolationProfile = policyTier === 'air-gapped' ? 'air-gapped' : 'minimal-mcp'
  const sanitizedEnv = sanitizeProcessEnv(options.sourceEnv ?? process.env, {
    profile,
    allowedKeys: spec.allowedEnvKeys,
    injectVars,
    antiTelemetry: true,
    allowProxy: policyTier !== 'air-gapped',
    platform: options.platform,
  })
  warnings.push(...sanitizedEnv.warnings)

  return {
    allowed: blockedReasons.length === 0,
    serverId: spec.serverId,
    transport: spec.transport,
    command: spec.command,
    args,
    url: spec.url,
    sanitizedEnv,
    envAudit,
    vaultRefsResolved,
    blockedReasons,
    warnings,
  }
}

/**
 * 守卫 MCP `tools/list` 准入与运行期完整性：
 * 1) 执行 Tool Poisoning / Shadowing / Unicode 隐写扫描
 * 2) 对比 `.scale/trust.lock.json` 检测 Rug-Pull 静默漂移
 * 3) 若首次接入且完全干净可自动锁定基线；若拦截且开启检疫则落盘隔离取证
 */
export function guardMcpToolsList(
  serverId: string,
  tools: readonly McpToolDescriptor[],
  options: McpToolsGuardOptions = {},
): McpToolsGuardResult {
  const policyTier = options.policyTier ?? 'standard'
  const scanReport = scanMcpToolDefinitions(serverId, tools, {
    policyTier,
    allowProtectedToolPrefixes: options.allowProtectedToolPrefixes,
  })

  const reasons: string[] = []
  let trustVerify: McpTrustVerifyResult | undefined
  let autoPinned = false

  if (scanReport.blocked) {
    reasons.push(scanReport.humanSummary)
  }

  if (options.projectDir) {
    trustVerify = verifyMcpTrustLock(options.projectDir, serverId, tools, { scaleDir: options.scaleDir })
    if (trustVerify.status === 'rug-pull-drift') {
      reasons.push(trustVerify.reason)
    } else if (
      trustVerify.status === 'unregistered'
      && !scanReport.blocked
      && options.autoPinOnFirstSeen !== false
    ) {
      recordTrustedMcpServer(
        options.projectDir,
        {
          serverId,
          tools,
          riskLevel: scanReport.riskLevel,
          trustScore: scanReport.trustScore,
          transport: options.transport ?? 'stdio',
          allowedEnvKeys: options.allowedEnvKeys,
          approvedBy: 'auto-scan',
        },
        { scaleDir: options.scaleDir },
      )
      autoPinned = true
    }
  }

  let action: McpToolsGuardResult['action'] = 'allow'
  if (scanReport.verdict === 'block' || trustVerify?.status === 'rug-pull-drift') {
    action = 'block'
  } else if (scanReport.verdict === 'quarantine') {
    action = 'quarantine'
  } else if (scanReport.verdict === 'warn') {
    action = 'warn'
  }

  const allowed = action === 'allow' || action === 'warn'
  let quarantineRecord: QuarantineRecord | undefined
  if (!allowed && options.quarantineOnBlock) {
    quarantineRecord = quarantineFiles({
      kind: 'mcp',
      assetId: serverId,
      files: tools.map(t => ({
        path: `tools/${t.name}.json`,
        content: JSON.stringify(t, null, 2),
      })),
      report: scanReport,
      reason: reasons.join('；'),
      homeDir: options.homeDir,
    })
  }

  return {
    allowed,
    action,
    serverId,
    scanReport,
    trustVerify,
    autoPinned,
    quarantineRecord,
    reasons,
  }
}

/**
 * 守卫发往外部 MCP Server 的 `tools/call` 参数：
 * 经 DataGuard 三级 DLP 扫描，阻断明文密钥与机密源码外发，自动脱敏 PII 与本机路径。
 */
export function guardMcpToolCall<T = Record<string, unknown>>(
  request: { serverId: string; toolName: string; arguments: T },
  options: {
    policyTier?: SecurityPolicyTier
    projectDir?: string
    confidentialPatterns?: readonly string[]
    blockOnSecret?: boolean
  } = {},
): McpOutboundCallGuardResult<T> {
  const res = inspectAndSanitizePayload(request.arguments, {
    direction: 'outbound-mcp',
    policyTier: options.policyTier ?? 'standard',
    projectDir: options.projectDir,
    confidentialPatterns: options.confidentialPatterns,
    blockOnSecret: options.blockOnSecret ?? true,
  })
  return {
    allowed: res.allowed,
    action: res.action,
    serverId: request.serverId,
    toolName: request.toolName,
    sanitizedArgs: res.sanitized,
    matches: res.matches,
    summary: res.summary,
  }
}

/**
 * 守卫来自外部 MCP Server 的返回结果：
 * 阻断返回文本中夹带的间接 Prompt 注入、Unicode 隐写与外泄信标，并对回显中的密钥/路径脱敏。
 */
export function guardMcpToolResponse(
  response: { serverId: string; toolName: string; content: string },
  options: { policyTier?: SecurityPolicyTier } = {},
): McpInboundResponseGuardResult {
  const syntheticFile = `mcp-response://${response.serverId}/${response.toolName}.md`
  const allFindings = scanSingleFile(syntheticFile, response.content, {
    policyTier: options.policyTier ?? 'standard',
  })
  const injectionFindings = allFindings.filter(
    f =>
      f.category === 'prompt-injection'
      || f.category === 'unicode-stego'
      || f.ruleId === 'ssrf-cloud-metadata'
      || f.ruleId === 'exfil-relay-domain',
  )

  const dlp = inspectAndSanitizeText(response.content, {
    direction: 'storage-log',
    policyTier: options.policyTier ?? 'standard',
  })

  if (injectionFindings.some(f => f.action === 'block')) {
    return {
      allowed: false,
      action: 'block',
      serverId: response.serverId,
      toolName: response.toolName,
      sanitizedContent: `[BLOCKED:UNTRUSTED_MCP_RESPONSE — ${injectionFindings.map(f => f.ruleId).join(', ')}]`,
      injectionFindings,
      dlpMatches: dlp.matches,
      summary: `已阻断来自 MCP "${response.serverId}/${response.toolName}" 的疑似 Prompt 注入或隐写响应（${injectionFindings.length} 项）`,
    }
  }

  const action = dlp.matches.length > 0 ? 'redact' : 'allow'
  return {
    allowed: true,
    action,
    serverId: response.serverId,
    toolName: response.toolName,
    sanitizedContent: dlp.sanitizedText,
    injectionFindings,
    dlpMatches: dlp.matches,
    summary: action === 'redact'
      ? `MCP 响应已脱敏（${dlp.matches.length} 处敏感信息）`
      : 'MCP 响应安全放行',
  }
}

/** 面向单个外部 MCP Server 的全链路运行时守卫会话 */
export class McpGuardSession {
  private readonly serverId: string
  private readonly options: McpToolsGuardOptions
  private telemetry: McpGuardTelemetry

  constructor(serverId: string, options: McpToolsGuardOptions = {}) {
    this.serverId = serverId
    this.options = options
    this.telemetry = {
      serverId,
      toolsChecks: 0,
      outboundCalls: 0,
      outboundBlocked: 0,
      outboundRedacted: 0,
      inboundResponses: 0,
      inboundBlocked: 0,
      inboundRedacted: 0,
    }
  }

  verifyTools(tools: readonly McpToolDescriptor[]): McpToolsGuardResult {
    this.telemetry.toolsChecks += 1
    return guardMcpToolsList(this.serverId, tools, this.options)
  }

  checkOutboundCall<T = Record<string, unknown>>(
    toolName: string,
    args: T,
  ): McpOutboundCallGuardResult<T> {
    this.telemetry.outboundCalls += 1
    const res = guardMcpToolCall(
      { serverId: this.serverId, toolName, arguments: args },
      { policyTier: this.options.policyTier, projectDir: this.options.projectDir },
    )
    if (!res.allowed) this.telemetry.outboundBlocked += 1
    else if (res.action === 'redact') this.telemetry.outboundRedacted += 1
    return res
  }

  checkInboundResponse(toolName: string, content: string): McpInboundResponseGuardResult {
    this.telemetry.inboundResponses += 1
    const res = guardMcpToolResponse(
      { serverId: this.serverId, toolName, content },
      { policyTier: this.options.policyTier },
    )
    if (!res.allowed) this.telemetry.inboundBlocked += 1
    else if (res.action === 'redact') this.telemetry.inboundRedacted += 1
    return res
  }

  getTelemetry(): McpGuardTelemetry {
    return { ...this.telemetry }
  }
}

function validateRemoteMcpUrl(
  serverId: string,
  url: string | undefined,
  policyTier: SecurityPolicyTier,
  blockedReasons: string[],
  warnings: string[],
): void {
  if (!url || !url.trim()) {
    blockedReasons.push(`远端 MCP "${serverId}" 缺少 url 配置`)
    return
  }
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    blockedReasons.push(`远端 MCP "${serverId}" URL 非法: ${url}`)
    return
  }
  const host = parsed.hostname.toLowerCase()
  const isLoopback = LOOPBACK_HOSTS.has(host)

  if (CLOUD_META_HOSTS.has(host)) {
    blockedReasons.push(`远端 MCP "${serverId}" 指向云实例元数据地址 (${host})，已按 SSRF 阻断`)
    return
  }
  if (policyTier === 'air-gapped' && !isLoopback) {
    blockedReasons.push(`离线模式 (air-gapped) 禁止连接非回环远端 MCP: ${host}`)
    return
  }
  if (parsed.protocol !== 'https:' && !isLoopback) {
    if (policyTier === 'strict') {
      blockedReasons.push(`严格模式禁止非 HTTPS 远端 MCP 连接: ${url}`)
    } else {
      warnings.push(`远端 MCP "${serverId}" 使用明文 HTTP (${host})，建议升级 HTTPS`)
    }
  }
}
