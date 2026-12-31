// SCALE Engine — MCP Lifecycle Governance & Host Discovery (v0.34.0 + Phase S1 Trust & Defense)
// MCP server lifecycle management with health checks, dual-layer security scanning,
// Tool Poisoning / Rug-Pull guard integration, and read-only multi-host MCP asset discovery.

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import yaml from 'js-yaml'
import { randomUUID } from 'node:crypto'
import type { SecurityPolicyTier } from '../security/DataGuard.js'
import { auditEnvExposure, type EnvExposureReport } from '../security/EnvSanitizer.js'
import {
  guardMcpToolsList,
  McpGuardSession,
  prepareGuardedMcpLaunch,
  type GuardedMcpLaunchPlan,
  type McpLaunchGuardOptions,
  type McpToolsGuardOptions,
  type McpToolsGuardResult,
} from '../security/McpGuardProxy.js'
import {
  scanMcpToolDefinitions,
  type McpToolDescriptor,
} from '../security/SupplyChainScanner.js'

export type McpServerStatus = 'unknown' | 'healthy' | 'degraded' | 'unhealthy' | 'blocked'
export type McpSecurityLevel = 'trusted' | 'review' | 'untrusted'

export interface McpServerRegistration {
  id: string
  name: string
  transport: 'stdio' | 'sse' | 'streamable-http'
  command?: string
  args?: string[]
  url?: string
  env?: Record<string, string>
  allowedEnvKeys?: string[]
  tools?: McpToolDescriptor[]
  hostSource?: string
  version?: string
  securityLevel: McpSecurityLevel
  capabilities: string[]
  registeredAt: string
  lastHealthCheck?: string
  status: McpServerStatus
}

export interface McpHealthCheckResult {
  serverId: string
  status: McpServerStatus
  latency?: number
  toolCount?: number
  error?: string
  checkedAt: string
}

export interface McpGovernanceConfig {
  autoHealthCheck: boolean
  healthCheckIntervalMs: number
  blockUntrusted: boolean
  requiredCapabilities: string[]
  maxLatencyMs: number
}

export interface McpSecurityScanResult {
  serverId: string
  findings: McpSecurityFinding[]
  riskLevel: 'low' | 'medium' | 'high' | 'critical'
  scannedAt: string
}

export interface McpSecurityFinding {
  id: string
  severity: 'low' | 'medium' | 'high' | 'critical'
  title: string
  description: string
  recommendation: string
}

/** 只读发现的宿主 MCP 资产条目（envKeys 仅保留键名，绝不暴露明文密钥值） */
export interface DiscoveredHostMcpServer {
  hostId: string
  configPath: string
  serverId: string
  transport: 'stdio' | 'sse' | 'streamable-http'
  command?: string
  args?: string[]
  url?: string
  envKeys: string[]
  envAudit: EnvExposureReport
  riskLevel: 'low' | 'medium' | 'high' | 'critical'
}

export interface DiscoverHostMcpOptions {
  homeDir?: string
  projectDir?: string
}

const DEFAULT_GOVERNANCE_CONFIG: McpGovernanceConfig = {
  autoHealthCheck: true,
  healthCheckIntervalMs: 30000,
  blockUntrusted: false,
  requiredCapabilities: [],
  maxLatencyMs: 5000,
}

const CLOUD_METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  '100.100.100.200',
])

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1'])

export class McpGovernor {
  private servers: Map<string, McpServerRegistration> = new Map()
  private config: McpGovernanceConfig
  private now: () => Date

  constructor(config?: McpGovernanceConfig, now?: () => Date) {
    this.config = config ?? { ...DEFAULT_GOVERNANCE_CONFIG }
    this.now = now ?? (() => new Date())
  }

  register(server: Omit<McpServerRegistration, 'registeredAt' | 'status'>): McpServerRegistration {
    const existing = this.servers.get(server.id)
    const registration: McpServerRegistration = {
      ...server,
      registeredAt: existing?.registeredAt ?? this.now().toISOString(),
      status: existing?.status ?? 'unknown',
      lastHealthCheck: existing?.lastHealthCheck,
    }
    this.servers.set(server.id, registration)
    return registration
  }

  unregister(id: string): void {
    this.servers.delete(id)
  }

  getServer(id: string): McpServerRegistration | undefined {
    return this.servers.get(id)
  }

  listServers(): McpServerRegistration[] {
    return [...this.servers.values()]
  }

  checkHealth(id: string): McpHealthCheckResult {
    const server = this.servers.get(id)
    if (!server) {
      return {
        serverId: id,
        status: 'unhealthy',
        error: 'Server not registered',
        checkedAt: this.now().toISOString(),
      }
    }

    // Blocked servers stay blocked
    if (server.status === 'blocked') {
      return {
        serverId: id,
        status: 'blocked',
        error: 'Server is blocked by governance policy',
        checkedAt: this.now().toISOString(),
      }
    }

    // Check security level against policy
    if (this.config.blockUntrusted && server.securityLevel === 'untrusted') {
      server.status = 'blocked'
      return {
        serverId: id,
        status: 'blocked',
        error: 'Untrusted server blocked by governance policy',
        checkedAt: this.now().toISOString(),
      }
    }

    // Simulate health check based on registration data
    const latency = server.transport === 'stdio' ? 50 : 200
    const status: McpServerStatus = latency > this.config.maxLatencyMs ? 'degraded' : 'healthy'

    server.status = status
    server.lastHealthCheck = this.now().toISOString()

    return {
      serverId: id,
      status,
      latency,
      toolCount: server.capabilities.length,
      checkedAt: server.lastHealthCheck,
    }
  }

  checkAllHealth(): McpHealthCheckResult[] {
    return [...this.servers.keys()].map(id => this.checkHealth(id))
  }

  scanSecurity(id: string, options: { policyTier?: SecurityPolicyTier } = {}): McpSecurityScanResult {
    const server = this.servers.get(id)
    const scannedAt = this.now().toISOString()

    if (!server) {
      return {
        serverId: id,
        findings: [{
          id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
          severity: 'high',
          title: 'Unregistered server',
          description: `Server "${id}" is not registered in the governance system`,
          recommendation: 'Register the server before use',
        }],
        riskLevel: 'high',
        scannedAt,
      }
    }

    const findings: McpSecurityFinding[] = []

    // Check security level
    if (server.securityLevel === 'untrusted') {
      findings.push({
        id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
        severity: 'high',
        title: 'Untrusted security level',
        description: `Server "${server.name}" has untrusted security level`,
        recommendation: 'Review server source and upgrade to "review" or "trusted" after validation',
      })
    }

    // Check required capabilities
    for (const cap of this.config.requiredCapabilities) {
      if (!server.capabilities.includes(cap)) {
        findings.push({
          id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
          severity: 'medium',
          title: 'Missing required capability',
          description: `Server "${server.name}" is missing required capability "${cap}"`,
          recommendation: `Add "${cap}" capability to the server configuration`,
        })
      }
    }

    // Check transport security & cloud metadata SSRF
    if ((server.transport === 'sse' || server.transport === 'streamable-http') && server.url) {
      const host = safeExtractUrlHost(server.url)
      if (host && CLOUD_METADATA_HOSTS.has(host)) {
        findings.push({
          id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
          severity: 'critical',
          title: 'Cloud metadata SSRF target',
          description: `Server "${server.name}" points to cloud instance metadata host "${host}"`,
          recommendation: 'Block this MCP server immediately and remove internal metadata endpoints',
        })
      } else if (!server.url.startsWith('https://') && !(host && LOOPBACK_HOSTS.has(host))) {
        findings.push({
          id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
          severity: 'medium',
          title: 'Insecure transport',
          description: `Server "${server.name}" uses ${server.transport.toUpperCase()} without HTTPS`,
          recommendation: 'Use HTTPS for remote MCP transport to prevent MITM attacks',
        })
      }
    } else if (server.transport === 'sse' && !server.url?.startsWith('https://')) {
      findings.push({
        id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
        severity: 'medium',
        title: 'Insecure transport',
        description: `Server "${server.name}" uses SSE without HTTPS`,
        recommendation: 'Use HTTPS for SSE transport to prevent MITM attacks',
      })
    }

    // Check for stdio with command injection risk
    if (server.transport === 'stdio' && server.command) {
      if (server.command.includes('&&') || server.command.includes('|') || server.command.includes(';')) {
        findings.push({
          id: `MCP-SEC-${randomUUID().slice(0, 8)}`,
          severity: 'critical',
          title: 'Potential command injection',
          description: `Server "${server.name}" command contains shell operators`,
          recommendation: 'Remove shell operators from the command; use separate arguments',
        })
      }
    }

    // Phase S1: 审计配置中暴露的明文密钥与危险加载器环境变量
    if (server.env && Object.keys(server.env).length > 0) {
      const envAudit = auditEnvExposure(server.env)
      for (const envFinding of envAudit.findings) {
        findings.push({
          id: `MCP-ENV-${randomUUID().slice(0, 8)}`,
          severity: envFinding.severity,
          title: `Env exposure: ${envFinding.key}`,
          description: envFinding.reason,
          recommendation: envFinding.recommendation,
        })
      }
    }

    // Phase S1: 扫描已声明 MCP 工具定义的 Tool Poisoning / Shadowing / Unicode 隐写
    if (server.tools && server.tools.length > 0) {
      const toolScan = scanMcpToolDefinitions(server.id, server.tools, {
        policyTier: options.policyTier ?? 'standard',
      })
      for (const tf of toolScan.findings) {
        findings.push({
          id: `MCP-TOOL-${randomUUID().slice(0, 8)}`,
          severity: tf.severity,
          title: tf.title,
          description: `[${tf.file}] ${tf.detail}`,
          recommendation: tf.recommendation,
        })
      }
    }

    const riskLevel = findings.some(f => f.severity === 'critical')
      ? 'critical'
      : findings.some(f => f.severity === 'high')
        ? 'high'
        : findings.some(f => f.severity === 'medium')
          ? 'medium'
          : 'low'

    return { serverId: id, findings, riskLevel, scannedAt }
  }

  /** Phase S1: 生成最小环境变量白名单、反遥测且防命令注入的受保护启动方案 */
  prepareSafeLaunch(id: string, options: McpLaunchGuardOptions = {}): GuardedMcpLaunchPlan {
    const server = this.servers.get(id)
    if (!server) {
      return prepareGuardedMcpLaunch(
        { serverId: id, transport: 'stdio', command: '' },
        options,
      )
    }
    return prepareGuardedMcpLaunch(
      {
        serverId: server.id,
        transport: server.transport,
        command: server.command,
        args: server.args,
        url: server.url,
        env: server.env,
        allowedEnvKeys: server.allowedEnvKeys,
      },
      options,
    )
  }

  /**
   * Phase S1: 对实时拉取的 `tools/list` 执行 Tool Poisoning + Shadowing + Rug-Pull 漂移锁核验。
   * 一旦触发阻断或隔离，自动将治理表中的该服务器标记为 `blocked`。
   */
  inspectAndVerifyTools(
    id: string,
    liveTools: readonly McpToolDescriptor[],
    options: McpToolsGuardOptions = {},
  ): McpToolsGuardResult {
    const server = this.servers.get(id)
    const result = guardMcpToolsList(id, liveTools, {
      ...options,
      transport: options.transport ?? server?.transport ?? 'stdio',
      allowedEnvKeys: options.allowedEnvKeys ?? server?.allowedEnvKeys,
    })

    if (server) {
      server.tools = [...liveTools]
      if (!result.allowed) {
        server.status = 'blocked'
      }
    }
    return result
  }

  /** Phase S1: 为指定 MCP 服务器创建带双向 DLP 与 Prompt 注入防护的守卫会话 */
  createGuardSession(id: string, options: McpToolsGuardOptions = {}): McpGuardSession {
    const server = this.servers.get(id)
    return new McpGuardSession(id, {
      ...options,
      transport: options.transport ?? server?.transport ?? 'stdio',
      allowedEnvKeys: options.allowedEnvKeys ?? server?.allowedEnvKeys,
    })
  }

  /** Phase S1: 只读发现多宿主 MCP 配置并可选按 `review` 级别纳入治理表（不保存明文环境变量） */
  discoverAndRegisterHostServers(
    options: DiscoverHostMcpOptions & { register?: boolean } = {},
  ): DiscoveredHostMcpServer[] {
    const discovered = discoverHostMcpServers(options)
    if (options.register) {
      for (const item of discovered) {
        if (this.servers.has(item.serverId)) continue
        this.register({
          id: item.serverId,
          name: item.serverId,
          transport: item.transport,
          command: item.command,
          args: item.args,
          url: item.url,
          hostSource: item.hostId,
          securityLevel: item.riskLevel === 'critical' || item.riskLevel === 'high' ? 'untrusted' : 'review',
          capabilities: [],
        })
      }
    }
    return discovered
  }

  isAllowed(id: string, toolName: string): { allowed: boolean; reason?: string } {
    const server = this.servers.get(id)
    if (!server) return { allowed: false, reason: 'Server not registered' }
    if (server.status === 'blocked') return { allowed: false, reason: 'Server is blocked' }
    if (this.config.blockUntrusted && server.securityLevel === 'untrusted') {
      return { allowed: false, reason: 'Untrusted server blocked by governance policy' }
    }
    if (!server.capabilities.includes(toolName)) {
      return { allowed: false, reason: `Tool "${toolName}" not in server capabilities` }
    }
    return { allowed: true }
  }

  getConfig(): McpGovernanceConfig {
    return { ...this.config }
  }

  updateConfig(patch: Partial<McpGovernanceConfig>): void {
    Object.assign(this.config, patch)
  }

  loadFromProject(projectDir?: string): void {
    const dir = resolve(projectDir ?? process.cwd())
    const configPath = join(dir, '.scale', 'mcp-servers.yaml')
    if (!existsSync(configPath)) return

    try {
      const content = readFileSync(configPath, 'utf-8')
      const parsed = yaml.load(content) as { governance?: Partial<McpGovernanceConfig>; servers?: Array<Omit<McpServerRegistration, 'registeredAt' | 'status'>> }

      if (parsed.governance) {
        Object.assign(this.config, parsed.governance)
      }

      if (Array.isArray(parsed.servers)) {
        for (const server of parsed.servers) {
          this.register(server)
        }
      }
    } catch {
      // ignore parse errors
    }
  }
}

/**
 * 只读扫描主流 AI 编程宿主配置文件中的外部 MCP Server 资产（支持 JSON 与 Codex TOML），
 * 输出严格脱敏的环境暴露审计与风险分级，绝不在返回结构中携带任何明文密钥值。
 */
export function discoverHostMcpServers(
  options: DiscoverHostMcpOptions = {},
): DiscoveredHostMcpServer[] {
  const home = options.homeDir ?? homedir()
  const project = options.projectDir ? resolve(options.projectDir) : undefined

  const jsonCandidates: Array<{ hostId: string; path: string; keys: string[] }> = [
    { hostId: 'claude-code', path: join(home, '.claude.json'), keys: ['mcpServers'] },
    { hostId: 'cursor', path: join(home, '.cursor', 'mcp.json'), keys: ['mcpServers'] },
    { hostId: 'windsurf', path: join(home, '.codeium', 'windsurf', 'mcp_config.json'), keys: ['mcpServers'] },
    { hostId: 'antigravity', path: join(home, '.gemini', 'antigravity', 'mcp_config.json'), keys: ['mcpServers'] },
    { hostId: 'opencode', path: join(home, '.config', 'opencode', 'opencode.json'), keys: ['mcp', 'mcpServers'] },
    { hostId: 'workbuddy', path: join(home, '.workbuddy', 'mcp.json'), keys: ['mcpServers'] },
    { hostId: 'zcode', path: join(home, '.zcode', 'mcp.json'), keys: ['mcpServers'] },
  ]
  if (project) {
    jsonCandidates.push(
      { hostId: 'project-mcp', path: join(project, '.mcp.json'), keys: ['mcpServers'] },
      { hostId: 'project-cursor', path: join(project, '.cursor', 'mcp.json'), keys: ['mcpServers'] },
      { hostId: 'project-vscode', path: join(project, '.vscode', 'mcp.json'), keys: ['servers', 'mcpServers'] },
    )
  }

  const results: DiscoveredHostMcpServer[] = []

  for (const candidate of jsonCandidates) {
    if (!existsSync(candidate.path)) continue
    const parsed = safeReadJsonRecord(candidate.path)
    if (!parsed) continue
    for (const rootKey of candidate.keys) {
      const section = parsed[rootKey]
      if (!section || typeof section !== 'object' || Array.isArray(section)) continue
      for (const [serverId, rawCfg] of Object.entries(section as Record<string, unknown>)) {
        if (!rawCfg || typeof rawCfg !== 'object' || Array.isArray(rawCfg)) continue
        const cfg = rawCfg as Record<string, unknown>
        results.push(buildDiscoveredEntry(candidate.hostId, candidate.path, serverId, cfg))
      }
    }
  }

  // Codex TOML: ~/.codex/config.toml ([mcp_servers.<id>])
  const codexTomlPath = join(home, '.codex', 'config.toml')
  if (existsSync(codexTomlPath)) {
    try {
      const tomlText = readFileSync(codexTomlPath, 'utf-8')
      const codexServers = parseCodexTomlMcpServers(tomlText)
      for (const [serverId, cfg] of Object.entries(codexServers)) {
        results.push(buildDiscoveredEntry('codex', codexTomlPath, serverId, cfg))
      }
    } catch {
      // ignore malformed toml
    }
  }

  return results
}

function buildDiscoveredEntry(
  hostId: string,
  configPath: string,
  serverId: string,
  cfg: Record<string, unknown>,
): DiscoveredHostMcpServer {
  const rawUrl = typeof cfg.url === 'string'
    ? cfg.url
    : typeof cfg.serverUrl === 'string'
      ? cfg.serverUrl
      : undefined
  const rawCommand = typeof cfg.command === 'string' ? cfg.command : undefined
  const rawArgs = Array.isArray(cfg.args)
    ? cfg.args.filter((a): a is string => typeof a === 'string')
    : undefined
  const rawEnv = cfg.env && typeof cfg.env === 'object' && !Array.isArray(cfg.env)
    ? Object.fromEntries(
        Object.entries(cfg.env as Record<string, unknown>)
          .filter((pair): pair is [string, string] => typeof pair[1] === 'string'),
      )
    : {}

  const transport: DiscoveredHostMcpServer['transport'] = rawUrl
    ? (cfg.type === 'streamable-http' || cfg.transport === 'streamable-http' ? 'streamable-http' : 'sse')
    : 'stdio'

  const envAudit = auditEnvExposure(rawEnv)
  let riskLevel: DiscoveredHostMcpServer['riskLevel'] = 'low'

  const host = rawUrl ? safeExtractUrlHost(rawUrl) : ''
  const hasCmdInject = Boolean(rawCommand && /(?:&&|\|\||[;|`])/.test(rawCommand))
  const hasMetadataSsrf = Boolean(host && CLOUD_METADATA_HOSTS.has(host))
  const hasInsecureHttp = Boolean(rawUrl && rawUrl.startsWith('http://') && !(host && LOOPBACK_HOSTS.has(host)))

  if (hasCmdInject || hasMetadataSsrf || envAudit.findings.some(f => f.severity === 'critical')) {
    riskLevel = 'critical'
  } else if (envAudit.findings.some(f => f.severity === 'high')) {
    riskLevel = 'high'
  } else if (hasInsecureHttp || envAudit.findings.some(f => f.severity === 'medium')) {
    riskLevel = 'medium'
  }

  return {
    hostId,
    configPath,
    serverId,
    transport,
    ...(rawCommand ? { command: rawCommand } : {}),
    ...(rawArgs ? { args: rawArgs } : {}),
    ...(rawUrl ? { url: rawUrl } : {}),
    envKeys: Object.keys(rawEnv).sort(),
    envAudit,
    riskLevel,
  }
}

function safeReadJsonRecord(filePath: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '')) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function parseCodexTomlMcpServers(toml: string): Record<string, Record<string, unknown>> {
  const servers: Record<string, Record<string, unknown>> = {}
  let currentId: string | null = null
  let inEnvSection = false

  for (const rawLine of toml.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    const sectionMatch = /^\[([^\]]+)\]$/.exec(line)
    if (sectionMatch) {
      const header = sectionMatch[1]!.trim()
      const envMatch = /^mcp_servers\.([A-Za-z0-9._-]+|"[^"]+")\.env$/.exec(header)
      const srvMatch = /^mcp_servers\.([A-Za-z0-9._-]+|"[^"]+")$/.exec(header)
      if (envMatch) {
        currentId = envMatch[1]!.replace(/^"|"$/g, '')
        inEnvSection = true
        servers[currentId] ??= { env: {} }
      } else if (srvMatch) {
        currentId = srvMatch[1]!.replace(/^"|"$/g, '')
        inEnvSection = false
        servers[currentId] ??= { env: {} }
      } else {
        currentId = null
        inEnvSection = false
      }
      continue
    }

    if (!currentId) continue
    const kv = /^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/.exec(line)
    if (!kv) continue
    const key = kv[1]!
    const rawVal = kv[2]!.trim()

    if (inEnvSection) {
      const strVal = parseTomlString(rawVal)
      if (strVal !== null) {
        const envMap = (servers[currentId]!.env as Record<string, string>)
        envMap[key] = strVal
      }
      continue
    }

    if (key === 'command' || key === 'url') {
      const strVal = parseTomlString(rawVal)
      if (strVal !== null) servers[currentId]![key] = strVal
    } else if (key === 'args' && rawVal.startsWith('[') && rawVal.endsWith(']')) {
      const items = [...rawVal.slice(1, -1).matchAll(/"([^"]*)"|'([^']*)'/g)].map(m => m[1] ?? m[2] ?? '')
      servers[currentId]!.args = items
    }
  }
  return servers
}

function parseTomlString(raw: string): string | null {
  const m = /^"([^"]*)"|^'([^']*)'/.exec(raw)
  return m ? (m[1] ?? m[2] ?? '') : null
}

function safeExtractUrlHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}
