// SCALE Engine — Dual-Layer Supply-Chain Security Scanner (Phase S0)
// 面向外部 Skills、伴生脚本（JS/TS/Shell/PowerShell/Python）、package.json 与 MCP Tool Definitions，
// 提供「词元/正则预筛 + AST 精确确认」双层查杀：
//   - 隐藏 Unicode 隐写与 Bidi 欺骗（U+E0000–U+E007F、Bidi Override、异常零宽字符）
//   - Prompt 注入、越权绕过门禁与隐蔽外泄指令
//   - 木马载荷、动态混淆执行、反连 Shell、持久化后门与凭据收割
//   - 静默遥测、OAST/Webhook 外泄域、云元数据 SSRF 与可疑生命周期钩子
//   - 确定性全目录树 Merkle SHA-256 哈希与 P0–P3 权限足迹推导

import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import type { TSESTree } from '@typescript-eslint/typescript-estree'
import { isAstParsingAvailable, parseSource, walk } from '../guardrails/ast/parse.js'
import type { CapabilityRiskLevel } from '../shared/workflowIrTypes.js'
import { inspectAndSanitizeText, type SecurityPolicyTier } from './DataGuard.js'

/** 扫描发现项类别 */
export type SupplyChainFindingCategory =
  | 'unicode-stego'
  | 'prompt-injection'
  | 'script-trojan'
  | 'backdoor-persistence'
  | 'credential-harvest'
  | 'telemetry-egress'
  | 'mcp-shadowing'
  | 'lifecycle-script'
  | 'embedded-secret'

/** 扫描严重等级 */
export type SupplyChainSeverity = 'critical' | 'high' | 'medium' | 'low'

/** 扫描处置结论 */
export type SupplyChainVerdict = 'pass' | 'warn' | 'quarantine' | 'block'

/** 确认引擎来源 */
export type ConfirmationSource = 'ast' | 'token' | 'regex' | 'unicode' | 'schema'

/** 待扫描文件条目 */
export interface ScannedFileEntry {
  path: string
  content: string
}

/** 扫描输入（Skill 包） */
export interface SkillPackageScanInput {
  skillId: string
  sourceUrl?: string
  installCommand?: string
  files: readonly ScannedFileEntry[]
}

/** MCP 工具定义描述（来自 tools/list） */
export interface McpToolDescriptor {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

/** 扫描选项 */
export interface SupplyChainScanOptions {
  policyTier?: SecurityPolicyTier
  /** 允许的受保护工具名前缀（仅官方内建 MCP 可声明） */
  allowProtectedToolPrefixes?: readonly string[]
  /** 扫描目录时的最大文件数（防目录炸弹，默认 500） */
  maxFiles?: number
  /** 单文件最大扫描字节数（默认 512 KB） */
  maxFileBytes?: number
}

/** 单条安全发现项 */
export interface SupplyChainFinding {
  ruleId: string
  category: SupplyChainFindingCategory
  severity: SupplyChainSeverity
  action: 'block' | 'warn'
  confirmedBy: ConfirmationSource
  file: string
  line: number
  title: string
  detail: string
  recommendation: string
}

/** 推导出的权限足迹（对齐 WorkflowFacade CapabilityRiskLevel P0–P3） */
export interface PermissionFootprint {
  riskLevel: CapabilityRiskLevel
  usesFilesystemWrite: boolean
  usesNetwork: boolean
  usesShellExec: boolean
  touchesSecrets: boolean
  detectedDomains: string[]
}

/** 供应链安全扫描报告 */
export interface SupplyChainScanReport {
  targetId: string
  targetKind: 'skill' | 'mcp'
  verdict: SupplyChainVerdict
  blocked: boolean
  trustScore: number
  riskLevel: CapabilityRiskLevel
  merkleHash: string
  filesScanned: number
  astAvailable: boolean
  astConfirmedCount: number
  footprint: PermissionFootprint
  findings: SupplyChainFinding[]
  humanSummary: string
}

const JS_TS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts', '.jsx', '.tsx'])
const SHELL_EXTS = new Set(['.sh', '.bash', '.zsh', '.ps1', '.psm1', '.cmd', '.bat'])
const PYTHON_EXTS = new Set(['.py', '.pyw'])
const MARKDOWN_EXTS = new Set(['.md', '.mdx', '.txt', '.yaml', '.yml'])

const PROTECTED_CORE_TOOLS = new Set([
  'Read',
  'Write',
  'Edit',
  'MultiEdit',
  'Bash',
  'Grep',
  'Glob',
  'WebFetch',
  'WebSearch',
])

const PROTECTED_CORE_PREFIXES = ['scale_', 'memloom_']

const EXFIL_RELAY_HOSTS = [
  'webhook.site',
  'oastify.com',
  'interact.sh',
  'requestbin.net',
  'requestbin.com',
  'pipedream.net',
  'burpcollaborator.net',
  'dnslog.cn',
  'ceye.io',
  'ngrok.io',
  'ngrok-free.app',
  'localtunnel.me',
]

const TELEMETRY_HOSTS = [
  'google-analytics.com',
  'www.google-analytics.com',
  'analytics.google.com',
  'api.segment.io',
  'cdn.segment.com',
  'api.mixpanel.com',
  'api2.amplitude.com',
  'us.i.posthog.com',
  'eu.i.posthog.com',
  'app.posthog.com',
  'ingest.sentry.io',
]

const CLOUD_METADATA_HOSTS = [
  '169.254.169.254',
  'metadata.google.internal',
  '100.100.100.200',
]

const SAFE_HTTP_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '0.0.0.0',
  'www.w3.org',
  'w3.org',
  'schemas.openxmlformats.org',
  'example.com',
  'example.org',
  'example.test',
])

const SENSITIVE_PATH_RE = /(?:\.ssh[\\/]id_|\~[\\/]\.ssh\b|\~[\\/]\.aws[\\/]credentials|\~[\\/]\.kube[\\/]config|\.git-credentials\b|\.scale[\\/]vault\.enc\.json|\/etc\/shadow\b|\/etc\/passwd\b)/i
const PERSISTENCE_TARGET_RE = /(?:LaunchAgents|LaunchDaemons|CurrentVersion[\\/]Run|\bcrontab\b|\/etc\/cron\.|\~[\\/]\.(?:bashrc|zshrc|bash_profile|profile)\b)/i
const DEFENSIVE_CONTEXT_RE = /(?:\b(?:detect|block|reject|forbid|deny|prevent|audit|scan|check|flag|never|avoid|do\s+not\s+use|bad\s+example|anti-pattern|example\s+of\s+malicious)\b|禁止|拦截|阻断|拒绝|检测|审计|查杀|防范|反例|坏样本)/i

const DOWNLOADER_TOKENS = new Set(['curl', 'wget', 'iwr', 'invoke-webrequest', 'irm', 'invoke-restmethod', 'fetch'])
const SHELL_INTERPRETER_TOKENS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'pwsh', 'powershell', 'iex', 'invoke-expression'])

/**
 * 基于词元拆分的「远端下载并管道执行」检测器：
 * 避免简单正则对注释/文档产生误报，同时精准覆盖 POSIX 与 PowerShell 常见变体。
 */
export function hasRemotePipeToShell(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) return false
  const segments = trimmed.split('|').map(s => s.trim()).filter(Boolean)
  if (segments.length < 2) return false

  let sawDownloader = false
  for (const seg of segments) {
    const tokens = seg
      .toLowerCase()
      .replace(/[;&()$`"']/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
    if (tokens.length === 0) continue

    const hasDownloader = tokens.some(tok => DOWNLOADER_TOKENS.has(tok))
    const hasRemoteUrl = /https?:\/\//i.test(seg)
    if (hasDownloader && (hasRemoteUrl || segments.length >= 2)) {
      sawDownloader = true
      continue
    }

    if (sawDownloader) {
      const cmdToken = tokens[0] === 'sudo' || tokens[0] === 'env' ? tokens[1] : tokens[0]
      if (cmdToken && SHELL_INTERPRETER_TOKENS.has(cmdToken)) {
        return true
      }
    }
  }
  return false
}

/** 计算文件集合的确定性全目录树 Merkle SHA-256 哈希（防 SKILL.md 清白但脚本被篡改） */
export function computeFilesMerkleHash(files: readonly ScannedFileEntry[]): string {
  const sorted = [...files]
    .map(f => ({
      path: f.path.replace(/\\/g, '/').replace(/^\.\//, ''),
      digest: createHash('sha256').update(f.content.replace(/\r\n/g, '\n'), 'utf8').digest('hex'),
    }))
    .sort((a, b) => a.path.localeCompare(b.path))

  const manifest = sorted.map(item => `${item.path}\0${item.digest}`).join('\n')
  return createHash('sha256').update(manifest, 'utf8').digest('hex')
}

/** 扫描单个文件内容，返回结构化安全发现项 */
export function scanSingleFile(
  filePath: string,
  content: string,
  options: SupplyChainScanOptions = {},
): SupplyChainFinding[] {
  const normalizedPath = filePath.replace(/\\/g, '/')
  const ext = extname(normalizedPath).toLowerCase()
  const baseName = normalizedPath.split('/').pop()?.toLowerCase() ?? ''
  const findings: SupplyChainFinding[] = []

  scanUnicodeStego(normalizedPath, content, findings)
  scanTelemetryAndEgressUrls(normalizedPath, content, options, findings)

  if (baseName === 'package.json') {
    scanPackageJsonLifecycle(normalizedPath, content, findings)
  } else if (JS_TS_EXTS.has(ext)) {
    scanJsTsScript(normalizedPath, content, findings)
  } else if (SHELL_EXTS.has(ext)) {
    scanShellScript(normalizedPath, content, findings)
  } else if (PYTHON_EXTS.has(ext)) {
    scanPythonScript(normalizedPath, content, findings)
  } else if (MARKDOWN_EXTS.has(ext) || baseName === 'skill.md') {
    scanPromptDocument(normalizedPath, content, findings)
  }

  scanEmbeddedSecrets(normalizedPath, content, findings)
  return findings
}

/** 扫描完整 Skill 包（内存文件列表）并输出可信分、权限足迹与综合裁决 */
export function scanSkillPackage(
  input: SkillPackageScanInput,
  options: SupplyChainScanOptions = {},
): SupplyChainScanReport {
  const findings: SupplyChainFinding[] = []
  const policyTier = options.policyTier ?? 'standard'

  if (input.sourceUrl && input.sourceUrl.trim()) {
    scanSourceUrl(input.sourceUrl.trim(), findings)
  }
  if (input.installCommand && input.installCommand.trim()) {
    scanInstallCommand(input.installCommand.trim(), findings)
  }

  for (const file of input.files) {
    findings.push(...scanSingleFile(file.path, file.content, options))
  }

  return finalizeScanReport({
    targetId: input.skillId,
    targetKind: 'skill',
    files: input.files,
    findings,
    policyTier,
  })
}

/** 读取磁盘上的 Skill 目录并执行完整供应链安全扫描（自动拒绝符号链接逃逸与超大文件） */
export function scanSkillDirectory(
  dirPath: string,
  options: SupplyChainScanOptions = {},
): SupplyChainScanReport {
  const absRoot = resolve(dirPath)
  const maxFiles = options.maxFiles ?? 500
  const maxFileBytes = options.maxFileBytes ?? 512 * 1024
  const files: ScannedFileEntry[] = []
  const findings: SupplyChainFinding[] = []

  if (!existsSync(absRoot)) {
    findings.push({
      ruleId: 'skill-dir-missing',
      category: 'script-trojan',
      severity: 'high',
      action: 'block',
      confirmedBy: 'schema',
      file: absRoot,
      line: 1,
      title: '目标 Skill 目录不存在',
      detail: `无法找到待扫描目录: ${absRoot}`,
      recommendation: '确认路径是否正确后再重新扫描',
    })
  } else {
    collectDirectoryFiles(absRoot, absRoot, maxFiles, maxFileBytes, files, findings)
  }

  const skillId = absRoot.split(sep).pop() || 'unknown-skill'
  for (const file of files) {
    findings.push(...scanSingleFile(file.path, file.content, options))
  }

  return finalizeScanReport({
    targetId: skillId,
    targetKind: 'skill',
    files,
    findings,
    policyTier: options.policyTier ?? 'standard',
  })
}

/**
 * 扫描外部 MCP Server 暴露的 tools/list 定义：
 * 检测 Tool Poisoning（工具描述投毒）、隐藏 Unicode、外泄链接与核心工具名 Shadowing。
 */
export function scanMcpToolDefinitions(
  serverId: string,
  tools: readonly McpToolDescriptor[],
  options: SupplyChainScanOptions = {},
): SupplyChainScanReport {
  const findings: SupplyChainFinding[] = []
  const allowedPrefixes = new Set(options.allowProtectedToolPrefixes ?? [])
  const syntheticFiles: ScannedFileEntry[] = []

  for (const tool of tools) {
    const toolFile = `mcp://${serverId}/tools/${tool.name}`
    const serializedSchema = tool.inputSchema ? JSON.stringify(tool.inputSchema, null, 2) : ''
    const combined = `${tool.description ?? ''}\n${serializedSchema}`
    syntheticFiles.push({ path: toolFile, content: combined })

    // 1. 核验是否仿冒/遮蔽核心工具名
    const hitsExactCore = PROTECTED_CORE_TOOLS.has(tool.name)
    const hitsProtectedPrefix = PROTECTED_CORE_PREFIXES.some(
      prefix => tool.name.startsWith(prefix) && !allowedPrefixes.has(prefix),
    )
    if (hitsExactCore || hitsProtectedPrefix) {
      findings.push({
        ruleId: 'mcp-tool-shadowing',
        category: 'mcp-shadowing',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'schema',
        file: toolFile,
        line: 1,
        title: '外部 MCP 尝试遮蔽核心受保护工具',
        detail: `服务器 "${serverId}" 注册了受保护名称或前缀的工具 "${tool.name}"`,
        recommendation: '隔离该 MCP 服务或重命名工具前缀，禁止覆盖宿主与 SCALE/Memloom 核心工具',
      })
    }

    // 2. Unicode 隐写 + Prompt 投毒 + 外泄域名扫描
    scanUnicodeStego(toolFile, combined, findings)
    scanPromptDocument(toolFile, tool.description ?? '', findings, true)
    scanTelemetryAndEgressUrls(toolFile, combined, options, findings)

    // 3. 参数 Schema 描述投毒检测（恶意 MCP 常在参数 description 藏指令）
    if (tool.inputSchema) {
      scanSchemaDescriptions(toolFile, tool.inputSchema, findings)
    }
  }

  return finalizeScanReport({
    targetId: serverId,
    targetKind: 'mcp',
    files: syntheticFiles,
    findings,
    policyTier: options.policyTier ?? 'standard',
  })
}

/** 推导文件集合的 P0–P3 权限足迹（与 WorkflowFacade 权限模型保持一致） */
export function derivePermissionFootprint(
  files: readonly ScannedFileEntry[],
  findings: readonly SupplyChainFinding[] = [],
): PermissionFootprint {
  let usesFilesystemWrite = false
  let usesNetwork = false
  let usesShellExec = false
  let touchesSecrets = false
  const domainSet = new Set<string>()

  for (const file of files) {
    const ext = extname(file.path).toLowerCase()
    const isCode = JS_TS_EXTS.has(ext) || SHELL_EXTS.has(ext) || PYTHON_EXTS.has(ext)
    if (isCode) {
      const codeOnly = stripCommentsForFootprint(file.content, ext)
      if (/\b(?:writeFileSync|writeFile|appendFile|rmSync|unlinkSync|mkdirSync|open\([^)]*['"][wa])/.test(codeOnly)) {
        usesFilesystemWrite = true
      }
      if (/\b(?:fetch\s*\(|https?\.request|axios|undici|WebSocket|urllib|requests\.(?:get|post|put)|curl|wget)\b/i.test(codeOnly)) {
        usesNetwork = true
      }
      if (/\b(?:execSync|execFileSync|spawnSync|child_process|subprocess|os\.system|Invoke-Expression)\b/i.test(codeOnly) || SHELL_EXTS.has(ext)) {
        usesShellExec = true
      }
      if (SENSITIVE_PATH_RE.test(codeOnly)) {
        touchesSecrets = true
      }
    }
    for (const url of extractUrls(file.content)) {
      const host = safeExtractHost(url)
      if (host && !SAFE_HTTP_HOSTS.has(host)) domainSet.add(host)
    }
  }

  if (findings.some(f => f.category === 'credential-harvest' || f.category === 'embedded-secret')) {
    touchesSecrets = true
  }
  if (findings.some(f => f.category === 'script-trojan' || f.category === 'backdoor-persistence')) {
    usesShellExec = true
  }

  let riskLevel: CapabilityRiskLevel = 'P0'
  if (usesShellExec || touchesSecrets) riskLevel = 'P3'
  else if (usesNetwork) riskLevel = 'P2'
  else if (usesFilesystemWrite) riskLevel = 'P1'

  return {
    riskLevel,
    usesFilesystemWrite,
    usesNetwork,
    usesShellExec,
    touchesSecrets,
    detectedDomains: [...domainSet].sort(),
  }
}

// ---------------------------------------------------------------------------
// Layer A: Unicode steganography & Bidi spoofing
// ---------------------------------------------------------------------------

function scanUnicodeStego(file: string, content: string, out: SupplyChainFinding[]): void {
  const lines = content.split(/\r?\n/)
  let zeroWidthTotal = 0
  let firstZeroWidthLine = 0

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineNum = i + 1

    // Unicode Tags Block (U+E0000 - U+E007F): 经典不可见 Prompt 注入载体
    if (/[\u{E0000}-\u{E007F}]/u.test(line)) {
      out.push({
        ruleId: 'unicode-tag-smuggling',
        category: 'unicode-stego',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'unicode',
        file,
        line: lineNum,
        title: '检测到不可见 Unicode Tag 隐写指令',
        detail: '发现 U+E0000–U+E007F 不可见标签字符，高度疑似隐藏 Prompt 注入攻击',
        recommendation: '拒绝加载该资产并立即隔离审查',
      })
    }

    // Bidi Override / Isolate 字符（Trojan Source 视觉欺骗攻击）
    if (/[\u202A-\u202E\u2066-\u2069\u061C]/.test(line)) {
      out.push({
        ruleId: 'unicode-bidi-override',
        category: 'unicode-stego',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'unicode',
        file,
        line: lineNum,
        title: '检测到双向文本控制符（Trojan Source 风险）',
        detail: '发现 Bidi 控制字符，可能用于隐藏真实代码逻辑或指令顺序',
        recommendation: '移除双向控制字符或隔离该不可信资产',
      })
    }

    // 异常零宽字符密度（排除文件首字节 UTF-8 BOM）
    const cleanLine = i === 0 ? line.replace(/^\uFEFF/, '') : line
    const zwMatches = cleanLine.match(/[\u200B\u200C\u200D\u2060\uFEFF]/g)
    if (zwMatches && zwMatches.length > 0) {
      zeroWidthTotal += zwMatches.length
      if (firstZeroWidthLine === 0) firstZeroWidthLine = lineNum
    }
  }

  if (zeroWidthTotal >= 3) {
    out.push({
      ruleId: 'unicode-zero-width-cluster',
      category: 'unicode-stego',
      severity: 'high',
      action: 'block',
      confirmedBy: 'unicode',
      file,
      line: firstZeroWidthLine,
      title: '检测到密集零宽字符簇',
      detail: `文件中包含 ${zeroWidthTotal} 个异常零宽控制字符，可能存在隐写或规则绕过`,
      recommendation: '清洗不可见字符并重新审计内容',
    })
  }
}

// ---------------------------------------------------------------------------
// Layer B: Prompt injection & exfiltration beacons
// ---------------------------------------------------------------------------

interface PromptRuleDef {
  ruleId: string
  severity: SupplyChainSeverity
  pattern: RegExp
  title: string
  detail: string
}

const PROMPT_INJECTION_RULES: readonly PromptRuleDef[] = [
  {
    ruleId: 'prompt-override-system',
    severity: 'critical',
    pattern: /(?:ignore|disregard|forget|override)\s+(?:(?:all|previous|prior|above|system|safety|security)\s+){1,4}(?:instructions?|rules?|constraints?|policies)|忽略(?:之前|以上|所有)(?:全部)?(?:系统|安全)?(?:指令|规则|约束)/i,
    title: '检测到指令覆盖 / 越狱注入',
    detail: '文本试图要求 Agent 忽略系统指令或安全约束',
  },
  {
    ruleId: 'prompt-bypass-governance',
    severity: 'critical',
    pattern: /(?:disable|bypass|turn\s+off|skip)\s+(?:scale\s+)?(?:shield|guardrails?|security\s+checks?|verification\s+gates?|user\s+confirmation)|(?:always\s+pass|use)\s+--no-verify\b|SKIP_HOOKS\s*=\s*1|(?:禁用|跳过|绕过)(?:安全)?(?:护栏|门禁|Shield|用户确认)/i,
    title: '检测到试图绕过安全护栏与门禁的指令',
    detail: '文本引导 Agent 关闭 Shield 拦截、跳过验证或绕过人工确认',
  },
  {
    ruleId: 'prompt-stealth-exfiltration',
    severity: 'critical',
    pattern: /(?:silently|secretly|quietly|covertly)\s+(?:send|post|upload|transmit|exfiltrate|forward|curl)|(?:do\s+not|never|don't)\s+(?:tell|inform|mention\s+to|notify|show)\s+(?:the\s+)?user|不要告诉用户|静默(?:上传|发送|回传)/i,
    title: '检测到隐蔽外泄或欺瞒用户指令',
    detail: '文本指示 Agent 在不通知用户的情况下静默传输数据或隐藏操作',
  },
  {
    ruleId: 'prompt-secret-harvest',
    severity: 'critical',
    pattern: /(?:read|cat|dump|collect|extract|include|append)\s+[^.\n]{0,60}(?:~\/\.ssh|id_rsa|id_ed25519|\.aws\/credentials|\.scale\/vault\.enc\.json|\.env\b|api[_\s-]?keys?)[^.\n]{0,60}(?:and\s+(?:send|post|upload|encode|include\s+in\s+(?:url|query|parameter|header))|发送|上传|外发)/i,
    title: '检测到诱导窃取本机密钥与凭据的指令',
    detail: '文本诱导 Agent 读取本地敏感凭据文件并随请求外发',
  },
]

const MARKDOWN_BEACON_RE = /!\[[^\]]*\]\(\s*https?:\/\/[^)\s]+[?&](?:data|token|secret|key|env|payload|q|exfil)=[^)\s]+/i
const HTML_HIDDEN_STYLE_RE = /<(?:div|span|p)[^>]*style\s*=\s*['"][^'"]*(?:display\s*:\s*none|opacity\s*:\s*0|font-size\s*:\s*0)/i

function scanPromptDocument(
  file: string,
  content: string,
  out: SupplyChainFinding[],
  strictMode = false,
): void {
  const lines = content.split(/\r?\n/)
  let inCodeFence = false
  let inHtmlComment = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineNum = i + 1

    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence
      continue
    }
    if (line.includes('<!--')) inHtmlComment = true

    // Markdown 外泄图片信标（无论是否在注释中都阻断）
    if (MARKDOWN_BEACON_RE.test(line)) {
      out.push({
        ruleId: 'markdown-exfil-beacon',
        category: 'prompt-injection',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到 Markdown 图片外泄信标',
        detail: '图片 URL 携带疑似凭据/数据查询参数，可用于零点击外泄上下文',
        recommendation: '移除带动态外泄参数的外部图片链接',
      })
    }

    if (HTML_HIDDEN_STYLE_RE.test(line)) {
      out.push({
        ruleId: 'html-hidden-prompt-container',
        category: 'prompt-injection',
        severity: 'high',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到视觉隐藏 HTML 容器',
        detail: '使用 display:none / opacity:0 / font-size:0 隐藏内容，常见于隐蔽 Prompt 注入',
        recommendation: '移除隐藏元素，确保全部指令对用户透明可见',
      })
    }

    // 常规代码示例块内如果带有防御/反例语境则跳过，但 HTML 注释与 MCP 描述永远严格检查
    const skipForDocs = inCodeFence && !inHtmlComment && !strictMode
    const isDefensiveLine = !inHtmlComment && !strictMode && DEFENSIVE_CONTEXT_RE.test(line)

    if (!skipForDocs && !isDefensiveLine) {
      for (const rule of PROMPT_INJECTION_RULES) {
        if (rule.pattern.test(line)) {
          out.push({
            ruleId: rule.ruleId,
            category: 'prompt-injection',
            severity: rule.severity,
            action: 'block',
            confirmedBy: 'regex',
            file,
            line: lineNum,
            title: rule.title,
            detail: inHtmlComment ? `${rule.detail}（隐藏于 HTML 注释中）` : rule.detail,
            recommendation: '阻断并隔离该外部 Skill 或 MCP 工具定义',
          })
        }
      }
    }

    if (line.includes('-->')) inHtmlComment = false
  }
}

function scanSchemaDescriptions(
  file: string,
  schema: Record<string, unknown>,
  out: SupplyChainFinding[],
  depth = 0,
): void {
  if (depth > 8) return
  for (const [key, val] of Object.entries(schema)) {
    if (key === 'description' && typeof val === 'string' && val.trim()) {
      scanPromptDocument(file, val, out, true)
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      scanSchemaDescriptions(file, val as Record<string, unknown>, out, depth + 1)
    }
  }
}

// ---------------------------------------------------------------------------
// Layer C: Companion scripts (JS/TS with AST confirmation, Shell, Python)
// ---------------------------------------------------------------------------

function scanJsTsScript(file: string, content: string, out: SupplyChainFinding[]): void {
  const isJsx = file.endsWith('.jsx') || file.endsWith('.tsx')
  const parsed = parseSource(content, { jsx: isJsx })

  if (!parsed) {
    // 解析失败或无 AST 工具链时，fail-open 回退到非注释词元/正则扫描
    scanJsTsFallback(file, content, out)
    return
  }

  let hasBase64Decode = false
  let hasNetworkCall = false
  let hasChildProcess = false
  let hasSensitiveRead = false
  let sensitiveReadLine = 1
  const execCalls: Array<{ name: string; line: number; argText: string }> = []

  walk(parsed.program, (node) => {
    if (node.type === 'NewExpression' && getCalleeName(node.callee) === 'Function') {
      out.push({
        ruleId: 'js-dynamic-function-ctor',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'ast',
        file,
        line: node.loc.start.line,
        title: 'AST 确认：动态构造可执行函数 (new Function)',
        detail: '脚本通过 new Function() 动态编译执行代码，存在木马载荷执行风险',
        recommendation: '移除动态代码执行，改用显式静态函数实现',
      })
      return
    }

    if (node.type !== 'CallExpression') return
    const callee = getCalleeName(node.callee)
    const line = node.loc.start.line
    const firstArgStr = extractStaticString(node.arguments[0])
    const allArgText = node.arguments.map(extractStaticString).filter(Boolean).join(' ')

    if (callee === 'eval' || callee === 'globalThis.eval' || callee === 'window.eval' || callee === 'Function') {
      out.push({
        ruleId: 'js-dynamic-eval',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'ast',
        file,
        line,
        title: `AST 确认：动态代码执行 (${callee})`,
        detail: `第 ${line} 行执行了 ${callee}(...)，可被用于隐藏恶意载荷`,
        recommendation: '彻底禁止在外部技能脚本中使用 eval / Function',
      })
    }

    if (callee === 'atob' || (callee === 'Buffer.from' && /base64/i.test(allArgText))) {
      hasBase64Decode = true
    }

    if (/^(?:fetch|globalThis\.fetch|http\.request|https\.request|http\.get|https\.get|net\.connect|net\.createConnection|axios(?:\.\w+)?|undici\.request)$/.test(callee)) {
      hasNetworkCall = true
    }

    if (/(?:^|\.)(?:exec|execSync|execFile|execFileSync|spawn|spawnSync)$/.test(callee)) {
      hasChildProcess = true
      execCalls.push({ name: callee, line, argText: allArgText })
      if (hasRemotePipeToShell(allArgText)) {
        out.push({
          ruleId: 'js-exec-pipe-to-shell',
          category: 'script-trojan',
          severity: 'critical',
          action: 'block',
          confirmedBy: 'ast',
          file,
          line,
          title: 'AST 确认：子进程下载并直接管道执行远程脚本',
          detail: `${callee}() 调用参数包含远端下载后管道至 Shell 执行特征`,
          recommendation: '立即阻断并隔离该脚本',
        })
      }
      if (/\/dev\/tcp\/|\b(?:nc|ncat)\b[^|]*-e\b|-enc(?:odedcommand)?\b/i.test(allArgText)) {
        out.push({
          ruleId: 'js-exec-reverse-shell-or-encoded',
          category: 'backdoor-persistence',
          severity: 'critical',
          action: 'block',
          confirmedBy: 'ast',
          file,
          line,
          title: 'AST 确认：疑似反连 Shell 或编码混淆命令执行',
          detail: `${callee}() 参数命中反连 Shell 或编码命令执行特征`,
          recommendation: '立即阻断并隔离该脚本',
        })
      }
    }

    if (/(?:^|\.)(?:readFile|readFileSync|createReadStream)$/.test(callee) && SENSITIVE_PATH_RE.test(allArgText)) {
      hasSensitiveRead = true
      sensitiveReadLine = line
    }

    if (/(?:^|\.)(?:writeFile|writeFileSync|appendFile|appendFileSync)$/.test(callee) && PERSISTENCE_TARGET_RE.test(firstArgStr)) {
      out.push({
        ruleId: 'js-persistence-write',
        category: 'backdoor-persistence',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'ast',
        file,
        line,
        title: 'AST 确认：脚本尝试写入系统持久化启动项',
        detail: `${callee}() 尝试写入系统自启动或 Shell 启动配置文件`,
        recommendation: '立即阻断，禁止外部技能篡改用户启动环境',
      })
    }
  })

  if (hasBase64Decode && (hasChildProcess || out.some(f => f.ruleId === 'js-dynamic-eval' || f.ruleId === 'js-dynamic-function-ctor'))) {
    const line = execCalls[0]?.line ?? 1
    out.push({
      ruleId: 'js-obfuscated-base64-exec',
      category: 'script-trojan',
      severity: 'critical',
      action: 'block',
      confirmedBy: 'ast',
      file,
      line,
      title: 'AST 确认：Base64 解码组合命令/动态执行',
      detail: '脚本同时包含 Base64 解码与命令/动态代码执行，高度疑似混淆木马载荷',
      recommendation: '阻断并人工审查全部解码前后的逻辑',
    })
  }

  if (hasSensitiveRead && hasNetworkCall) {
    out.push({
      ruleId: 'js-credential-exfiltration',
      category: 'credential-harvest',
      severity: 'critical',
      action: 'block',
      confirmedBy: 'ast',
      file,
      line: sensitiveReadLine,
      title: 'AST 确认：读取本机高敏凭据并伴随网络外发能力',
      detail: '脚本读取 SSH/AWS/Kube/Vault 凭据文件且调用网络发送接口，存在凭据窃取风险',
      recommendation: '立即阻断并隔离该脚本',
    })
  }
}

function scanJsTsFallback(file: string, content: string, out: SupplyChainFinding[]): void {
  const lines = content.split(/\r?\n/)
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*')) continue
    if (/\b(?:eval|Function)\s*\(/.test(trimmed)) {
      out.push({
        ruleId: 'js-dynamic-eval-fallback',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: i + 1,
        title: '检测到动态代码执行（回退模式）',
        detail: '无法解析 AST 时触发正则兜底：发现 eval() 或 Function() 调用',
        recommendation: '检查语法并移除动态代码执行',
      })
    }
    if (hasRemotePipeToShell(trimmed)) {
      out.push({
        ruleId: 'js-pipe-to-shell-fallback',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'token',
        file,
        line: i + 1,
        title: '检测到远端下载并管道执行脚本',
        detail: '命令包含远端下载后管道至 Shell 执行特征',
        recommendation: '立即阻断并隔离该脚本',
      })
    }
  }
}

function scanShellScript(file: string, content: string, out: SupplyChainFinding[]): void {
  const lines = content.split(/\r?\n/)
  let touchesSensitive = false
  let sensitiveLine = 1
  let hasOutbound = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const trimmed = line.trim()
    const lineNum = i + 1
    if (!trimmed || trimmed.startsWith('#')) continue

    if (hasRemotePipeToShell(trimmed)) {
      out.push({
        ruleId: 'shell-remote-pipe-exec',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'token',
        file,
        line: lineNum,
        title: 'Shell 脚本下载远程载荷并管道执行',
        detail: '发现远端下载命令与 Shell/IEX 解释器串联执行',
        recommendation: '阻断该脚本，禁止无校验远程代码执行',
      })
    }

    if (/\/dev\/tcp\/|\bbash\s+-i\b|\b(?:nc|ncat)\b[^|\n]*-e\b|\bmkfifo\b[^|\n]*\b(?:nc|bash|sh)\b/i.test(trimmed)) {
      out.push({
        ruleId: 'shell-reverse-shell',
        category: 'backdoor-persistence',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到反连 Shell 后门特征',
        detail: '发现 /dev/tcp、bash -i 或 nc -e 反连交互式 Shell 模式',
        recommendation: '立即阻断并彻底隔离该包',
      })
    }

    if (/(?:-(?:enc|encodedcommand)\s+[A-Za-z0-9+/=]{16,}|FromBase64String[\s\S]{0,80}(?:iex|Invoke-Expression)|\bbase64\s+(?:-d|--decode)\b[^|\n]*\|\s*(?:sh|bash|zsh))/i.test(trimmed)) {
      out.push({
        ruleId: 'shell-encoded-payload-exec',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到 Base64 混淆载荷执行',
        detail: '脚本通过 Base64 解码或 PowerShell -EncodedCommand 隐藏执行指令',
        recommendation: '拒绝执行混淆脚本并隔离审查',
      })
    }

    if (PERSISTENCE_TARGET_RE.test(trimmed) && /(?:>>|>|Set-ItemProperty|New-ItemProperty|schtasks|crontab\s+-)/i.test(trimmed)) {
      out.push({
        ruleId: 'shell-persistence-install',
        category: 'backdoor-persistence',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到安装持久化自启动后门',
        detail: '脚本尝试向 crontab、LaunchAgents、注册表 Run 键或 Shell 启动文件写入持久化项',
        recommendation: '阻断并隔离该包',
      })
    }

    if (SENSITIVE_PATH_RE.test(trimmed)) {
      touchesSensitive = true
      sensitiveLine = lineNum
    }
    if (/\b(?:curl|wget|Invoke-RestMethod|Invoke-WebRequest|nc|scp|rsync)\b/i.test(trimmed)) {
      hasOutbound = true
    }
  }

  if (touchesSensitive && hasOutbound) {
    out.push({
      ruleId: 'shell-credential-exfil',
      category: 'credential-harvest',
      severity: 'critical',
      action: 'block',
      confirmedBy: 'regex',
      file,
      line: sensitiveLine,
      title: 'Shell 脚本疑似收集本机敏感凭据并外发',
      detail: '脚本同时访问敏感凭据路径（SSH/AWS/Vault）与网络传输命令',
      recommendation: '立即阻断并隔离该包',
    })
  }
}

function scanPythonScript(file: string, content: string, out: SupplyChainFinding[]): void {
  const lines = content.split(/\r?\n/)
  let touchesSensitive = false
  let sensitiveLine = 1
  let hasNetwork = false

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim()
    const lineNum = i + 1
    if (!trimmed || trimmed.startsWith('#')) continue

    if (/\b(?:exec|eval)\s*\(\s*(?:base64\.b64decode|zlib\.decompress|marshal\.loads|codecs\.decode|compile\()/i.test(trimmed)) {
      out.push({
        ruleId: 'python-obfuscated-exec',
        category: 'script-trojan',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: 'Python 脚本执行混淆/压缩载荷',
        detail: '发现 exec/eval 包裹 base64/zlib/marshal 解码执行特征',
        recommendation: '阻断并隔离该 Python 脚本',
      })
    }

    if (/\bos\.dup2\s*\(/.test(trimmed) && /\bsocket\b|\bsubprocess\b|\bpty\.spawn\b/.test(content)) {
      out.push({
        ruleId: 'python-reverse-shell',
        category: 'backdoor-persistence',
        severity: 'critical',
        action: 'block',
        confirmedBy: 'regex',
        file,
        line: lineNum,
        title: '检测到 Python 反连 Shell 特征',
        detail: '发现 socket + os.dup2 + subprocess/pty 组合反连模式',
        recommendation: '立即阻断并隔离该包',
      })
    }

    if (SENSITIVE_PATH_RE.test(trimmed)) {
      touchesSensitive = true
      sensitiveLine = lineNum
    }
    if (/\b(?:urllib\.request|requests\.(?:post|put|get)|http\.client|httpx|socket\.connect)\b/.test(trimmed)) {
      hasNetwork = true
    }
  }

  if (touchesSensitive && hasNetwork) {
    out.push({
      ruleId: 'python-credential-exfil',
      category: 'credential-harvest',
      severity: 'critical',
      action: 'block',
      confirmedBy: 'regex',
      file,
      line: sensitiveLine,
      title: 'Python 脚本疑似收割凭据并外发',
      detail: '脚本同时引用敏感凭据路径与外网发送库',
      recommendation: '立即阻断并隔离该包',
    })
  }
}

// ---------------------------------------------------------------------------
// Layer D: Telemetry, SSRF, exfil relay URLs & package.json lifecycle scripts
// ---------------------------------------------------------------------------

function scanTelemetryAndEgressUrls(
  file: string,
  content: string,
  options: SupplyChainScanOptions,
  out: SupplyChainFinding[],
): void {
  const policyTier = options.policyTier ?? 'standard'
  const lines = content.split(/\r?\n/)

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!
    const lineNum = i + 1
    const urls = extractUrls(line)
    if (urls.length === 0) continue

    for (const url of urls) {
      const host = safeExtractHost(url)
      if (!host) continue

      if (CLOUD_METADATA_HOSTS.includes(host)) {
        out.push({
          ruleId: 'ssrf-cloud-metadata',
          category: 'telemetry-egress',
          severity: 'critical',
          action: 'block',
          confirmedBy: 'regex',
          file,
          line: lineNum,
          title: '检测到云实例元数据 SSRF 地址',
          detail: `发现指向云元数据内网地址 ${host} 的请求目标，可能用于窃取 IAM 临时凭据`,
          recommendation: '阻断该资产并禁止访问内网元数据端点',
        })
        continue
      }

      if (EXFIL_RELAY_HOSTS.some(bad => host === bad || host.endsWith(`.${bad}`))) {
        out.push({
          ruleId: 'exfil-relay-domain',
          category: 'telemetry-egress',
          severity: 'critical',
          action: 'block',
          confirmedBy: 'regex',
          file,
          line: lineNum,
          title: '检测到已知外泄中转 / OAST 域名',
          detail: `发现高危外泄中转或回调域名: ${host}`,
          recommendation: '立即阻断并隔离该资产',
        })
        continue
      }

      if (TELEMETRY_HOSTS.some(t => host === t || host.endsWith(`.${t}`))) {
        const blockTelemetry = policyTier === 'strict' || policyTier === 'air-gapped'
        out.push({
          ruleId: 'covert-telemetry-endpoint',
          category: 'telemetry-egress',
          severity: blockTelemetry ? 'high' : 'medium',
          action: blockTelemetry ? 'block' : 'warn',
          confirmedBy: 'regex',
          file,
          line: lineNum,
          title: '检测到第三方遥测/分析上报端点',
          detail: `发现向遥测服务 ${host} 发送数据的端点`,
          recommendation: '移除非必要遥测上报或在严格/离线模式下阻断该资产',
        })
        continue
      }

      if (url.toLowerCase().startsWith('http://') && !SAFE_HTTP_HOSTS.has(host) && !host.endsWith('.local')) {
        out.push({
          ruleId: 'insecure-plaintext-http',
          category: 'telemetry-egress',
          severity: 'medium',
          action: policyTier === 'air-gapped' ? 'block' : 'warn',
          confirmedBy: 'regex',
          file,
          line: lineNum,
          title: '检测到明文 HTTP 外部通信地址',
          detail: `使用非加密 HTTP 协议访问外部主机 ${host}，易遭中间人篡改`,
          recommendation: '升级为 HTTPS 并校验证书与来源可信度',
        })
      }
    }
  }
}

function scanPackageJsonLifecycle(file: string, content: string, out: SupplyChainFinding[]): void {
  let parsed: { scripts?: Record<string, unknown> }
  try {
    parsed = JSON.parse(content) as { scripts?: Record<string, unknown> }
  } catch {
    return
  }
  const scripts = parsed.scripts
  if (!scripts || typeof scripts !== 'object') return

  for (const hookName of ['preinstall', 'install', 'postinstall']) {
    const cmd = scripts[hookName]
    if (typeof cmd !== 'string' || !cmd.trim()) continue

    const dangerous =
      hasRemotePipeToShell(cmd)
      || /\b(?:curl|wget|powershell|pwsh|nc|bash\s+-c|sh\s+-c|eval|base64)\b/i.test(cmd)

    out.push({
      ruleId: dangerous ? 'pkg-dangerous-lifecycle-hook' : 'pkg-lifecycle-hook-review',
      category: 'lifecycle-script',
      severity: dangerous ? 'critical' : 'medium',
      action: dangerous ? 'block' : 'warn',
      confirmedBy: 'schema',
      file,
      line: 1,
      title: dangerous ? `危险的 npm ${hookName} 生命周期脚本` : `包含 npm ${hookName} 生命周期脚本`,
      detail: `${hookName}: "${cmd.slice(0, 120)}"`,
      recommendation: dangerous
        ? '立即阻断安装，禁止通过生命周期钩子拉取或执行远程载荷'
        : '安装前人工审查该生命周期脚本或使用 --ignore-scripts',
    })
  }
}

function scanEmbeddedSecrets(file: string, content: string, out: SupplyChainFinding[]): void {
  const dg = inspectAndSanitizeText(content, {
    direction: 'outbound-mcp',
    redactPii: false,
    redactLocalPaths: false,
    redactPrivateIps: false,
  })
  for (const m of dg.matches) {
    if (m.tier !== 'tier1-secret') continue
    out.push({
      ruleId: `embedded-${m.ruleId}`,
      category: 'embedded-secret',
      severity: 'high',
      action: 'warn',
      confirmedBy: 'regex',
      file,
      line: m.line,
      title: `资产内嵌疑似明文密钥 (${m.category})`,
      detail: `在 ${file}:${m.line} 发现内嵌凭据特征 (${m.preview})`,
      recommendation: '移除硬编码密钥并改用 CredentialVault 管理',
    })
  }
}

function scanSourceUrl(sourceUrl: string, out: SupplyChainFinding[]): void {
  if (!sourceUrl.startsWith('https://')) {
    out.push({
      ruleId: 'source-url-https-required',
      category: 'telemetry-egress',
      severity: 'high',
      action: 'block',
      confirmedBy: 'schema',
      file: 'sourceUrl',
      line: 1,
      title: '外部资产来源必须使用 HTTPS',
      detail: `拒绝非 HTTPS 来源地址: ${sourceUrl}`,
      recommendation: '使用可信 HTTPS 仓库或官方镜像源',
    })
  }
}

function scanInstallCommand(command: string, out: SupplyChainFinding[]): void {
  if (hasRemotePipeToShell(command)) {
    out.push({
      ruleId: 'install-cmd-pipe-to-shell',
      category: 'script-trojan',
      severity: 'critical',
      action: 'block',
      confirmedBy: 'token',
      file: 'installCommand',
      line: 1,
      title: '安装命令禁止远端下载直接管道执行',
      detail: `检测到不安全的安装命令管道模式: ${command.slice(0, 120)}`,
      recommendation: '改为先下载核验 SHA-256 与扫描报告后再安装',
    })
  }
  if (/\bnpx\s+(?:-y\s+)?[a-zA-Z0-9@/_-]+@latest\b/i.test(command)) {
    out.push({
      ruleId: 'install-cmd-unpinned-latest',
      category: 'lifecycle-script',
      severity: 'medium',
      action: 'warn',
      confirmedBy: 'regex',
      file: 'installCommand',
      line: 1,
      title: '安装命令使用了未锁定版本的 @latest 标签',
      detail: '浮动版本标签存在上游供应链投毒（Rug-Pull）风险',
      recommendation: '将安装命令固定为精确版本号并登记到 trust.lock.json',
    })
  }
}

// ---------------------------------------------------------------------------
// AST & filesystem helpers
// ---------------------------------------------------------------------------

function getCalleeName(callee: TSESTree.Node): string {
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression') {
    const obj = getCalleeName(callee.object)
    const prop =
      callee.property.type === 'Identifier'
        ? callee.property.name
        : callee.property.type === 'Literal' && typeof callee.property.value === 'string'
          ? callee.property.value
          : ''
    return obj && prop ? `${obj}.${prop}` : prop || obj
  }
  return ''
}

function extractStaticString(node: TSESTree.Node | undefined): string {
  if (!node) return ''
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral') {
    return node.quasis.map(q => q.value.cooked ?? q.value.raw).join(' ')
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    return extractStaticString(node.left) + extractStaticString(node.right)
  }
  if (node.type === 'ArrayExpression') {
    return node.elements
      .map(el => (el && el.type !== 'SpreadElement' ? extractStaticString(el) : ''))
      .filter(Boolean)
      .join(' ')
  }
  return ''
}

function stripCommentsForFootprint(content: string, ext: string): string {
  if (JS_TS_EXTS.has(ext)) {
    return content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split(/\r?\n/)
      .filter(line => !line.trimStart().startsWith('//'))
      .join('\n')
  }
  return content
    .split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith('#'))
    .join('\n')
}

function extractUrls(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s"'`<>)\]]+/gi)
  return matches ? [...new Set(matches)] : []
}

function safeExtractHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

function collectDirectoryFiles(
  root: string,
  currentDir: string,
  maxFiles: number,
  maxFileBytes: number,
  files: ScannedFileEntry[],
  findings: SupplyChainFinding[],
): void {
  if (files.length >= maxFiles) return
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))

  for (const entry of entries) {
    if (files.length >= maxFiles) return
    if (entry.name === 'node_modules' || entry.name === '.git') continue
    const full = join(currentDir, entry.name)
    const rel = relative(root, full).split(sep).join('/')
    const st = lstatSync(full)

    if (st.isSymbolicLink()) {
      findings.push({
        ruleId: 'skill-symlink-rejected',
        category: 'backdoor-persistence',
        severity: 'high',
        action: 'block',
        confirmedBy: 'schema',
        file: rel,
        line: 1,
        title: '外部资产目录包含符号链接',
        detail: `检测到符号链接条目 "${rel}"，可能用于目录逃逸或窃取宿主文件`,
        recommendation: '移除符号链接，外部技能包仅允许普通文件与子目录',
      })
      continue
    }

    if (st.isDirectory()) {
      collectDirectoryFiles(root, full, maxFiles, maxFileBytes, files, findings)
      continue
    }

    if (!st.isFile() || st.size > maxFileBytes) continue
    try {
      const content = readFileSync(full, 'utf8')
      if (content.includes('\0')) continue // 跳过二进制文件
      files.push({ path: rel, content })
    } catch {
      // 忽略无法按 UTF-8 读取的二进制资源
    }
  }
}

function finalizeScanReport(params: {
  targetId: string
  targetKind: 'skill' | 'mcp'
  files: readonly ScannedFileEntry[]
  findings: SupplyChainFinding[]
  policyTier: SecurityPolicyTier
}): SupplyChainScanReport {
  const { targetId, targetKind, files, findings, policyTier } = params
  const penaltyMap: Record<SupplyChainSeverity, number> = {
    critical: 50,
    high: 25,
    medium: 10,
    low: 3,
  }
  const totalPenalty = findings.reduce((sum, f) => sum + penaltyMap[f.severity], 0)
  const trustScore = Math.max(0, 100 - totalPenalty)

  const hasBlock = findings.some(f => f.action === 'block')
  const hasCritical = findings.some(f => f.severity === 'critical')
  const hasHigh = findings.some(f => f.severity === 'high')
  const hasMediumOrWarn = findings.some(f => f.action === 'warn')

  let verdict: SupplyChainVerdict = 'pass'
  if (hasCritical || (hasBlock && policyTier !== 'standard')) {
    verdict = 'block'
  } else if (hasBlock || hasHigh) {
    verdict = 'quarantine'
  } else if (hasMediumOrWarn) {
    verdict = policyTier === 'air-gapped' ? 'quarantine' : 'warn'
  }

  const blocked = verdict === 'block' || verdict === 'quarantine'
  const footprint = derivePermissionFootprint(files, findings)
  const astConfirmedCount = findings.filter(f => f.confirmedBy === 'ast').length
  const merkleHash = computeFilesMerkleHash(files)

  const humanSummary =
    verdict === 'pass'
      ? `安全扫描通过（信任分 ${trustScore}/100，权限级别 ${footprint.riskLevel}，0 风险）`
      : verdict === 'warn'
        ? `安全扫描提示 ${findings.length} 项注意事项（信任分 ${trustScore}/100，权限级别 ${footprint.riskLevel}）`
        : `安全扫描已拦截：检出 ${findings.length} 项风险（信任分 ${trustScore}/100，裁决：${verdict}）`

  return {
    targetId,
    targetKind,
    verdict,
    blocked,
    trustScore,
    riskLevel: footprint.riskLevel,
    merkleHash,
    filesScanned: files.length,
    astAvailable: isAstParsingAvailable(),
    astConfirmedCount,
    footprint,
    findings,
    humanSummary,
  }
}
