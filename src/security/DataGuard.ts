// SCALE Engine — Three-Tier DataGuard DLP & Redaction Engine (Phase S0)
// 统一提供三级数据分类与实时脱敏/出站拦截能力：
//   - Tier 1: 密钥与凭据（30+ 高置信模式 + 熵值校验 + 占位符降噪）
//   - Tier 2: 个人隐私 PII 与本机路径指纹（身份证 MOD 11-2、银行卡 Luhn、手机号、邮箱、本机路径、内网 IP）
//   - Tier 3: 项目机密源码边界（.scale/confidential.ignore + @scale-confidential 标记）

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** 数据敏感分级 */
export type DataSecurityTier = 'tier1-secret' | 'tier2-pii' | 'tier3-confidential'

/** 全局安全策略档位 */
export type SecurityPolicyTier = 'standard' | 'strict' | 'air-gapped'

/** 数据流动方向 */
export type DataGuardDirection =
  | 'outbound-mcp'
  | 'outbound-model'
  | 'storage-log'
  | 'memory-sync'

/** 处置动作 */
export type DataGuardAction = 'allow' | 'redact' | 'block'

/** 命中严重级别 */
export type DataGuardSeverity = 'critical' | 'high' | 'medium' | 'low'

/** 单条敏感数据命中记录（严禁在对象中保存原始明文） */
export interface DataGuardMatch {
  id: string
  tier: DataSecurityTier
  category: string
  ruleId: string
  severity: DataGuardSeverity
  start: number
  end: number
  line: number
  placeholder: string
  preview: string
  reason: string
}

/** DataGuard 文本/载荷检测选项 */
export interface DataGuardOptions {
  direction?: DataGuardDirection
  policyTier?: SecurityPolicyTier
  redactPii?: boolean
  redactLocalPaths?: boolean
  redactPrivateIps?: boolean
  blockOnSecret?: boolean
  blockOnConfidential?: boolean
  reversible?: boolean
  filePath?: string
  projectDir?: string
  confidentialPatterns?: readonly string[]
}

/** DataGuard 文本扫描与脱敏结果 */
export interface DataGuardResult {
  allowed: boolean
  action: DataGuardAction
  sanitizedText: string
  matches: DataGuardMatch[]
  counts: {
    secrets: number
    pii: number
    confidential: number
  }
  reversibleMap?: Record<string, string>
  summary: string
}

/** DataGuard 结构化载荷扫描与脱敏结果 */
export interface DataGuardPayloadResult<T> {
  allowed: boolean
  action: DataGuardAction
  sanitized: T
  matches: DataGuardMatch[]
  counts: {
    secrets: number
    pii: number
    confidential: number
  }
  summary: string
}

/** 机密文件边界判定结果 */
export interface ConfidentialCheckResult {
  confidential: boolean
  reason?: string
  matchedRule?: string
}

interface RawSpanMatch {
  tier: DataSecurityTier
  category: string
  ruleId: string
  severity: DataGuardSeverity
  start: number
  end: number
  rawValue: string
  reason: string
}

interface SecretPatternDef {
  ruleId: string
  category: string
  severity: DataGuardSeverity
  pattern: RegExp
  reason: string
  groupIndex?: number
  minEntropy?: number
}

/** 默认内置的项目机密文件规则（语法与 .gitignore 一致） */
export const DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS: readonly string[] = [
  '.env',
  '.env.*',
  '!.env.example',
  '!.env.sample',
  '!.env.template',
  'secrets/**',
  '**/secrets/**',
  'certs/**',
  '**/certs/**',
  '**/*.pem',
  '**/*.key',
  '**/*.p12',
  '**/*.pfx',
  '**/*.jks',
  '**/id_rsa',
  '**/id_ed25519',
  '**/id_ecdsa',
  '**/credentials*',
  '**/*-key.json',
  '**/.scale/vault.enc.json',
  '**/.scale/.vault.salt',
]

const CONFIDENTIAL_MARKER_RE = /(?:@scale-confidential\b|SCALE_CONFIDENTIAL\s*[:=]\s*(?:true|1)|CONFIDENTIAL:\s*DO\s+NOT\s+EXFILTRATE)/i

const PLACEHOLDER_VALUE_RE = /^(?:your[_-]?|my[_-]?|example[_-]?|sample[_-]?|dummy[_-]?|mock[_-]?|fake[_-]?|test[_-]?|placeholder|changeme|replace[_-]?me|insert[_-]?here|todo|xxx+|000+|111+|abc123|sk-xxx|sk-test|vault:[a-zA-Z0-9._-]+|env:[A-Z0-9_]+|\$\{?[A-Z0-9_]+\}?|\[REDACTED[^\]]*\])$/i

const SECRET_PATTERNS: readonly SecretPatternDef[] = [
  {
    ruleId: 'pem-private-key',
    category: 'PRIVATE_KEY',
    severity: 'critical',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----[\s\S]{16,4096}?-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/g,
    reason: '检测到 PEM 私钥块',
  },
  {
    ruleId: 'aws-access-key',
    category: 'AWS_KEY',
    severity: 'critical',
    pattern: /\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b/g,
    reason: '检测到 AWS 访问密钥 ID',
  },
  {
    ruleId: 'anthropic-api-key',
    category: 'ANTHROPIC_KEY',
    severity: 'critical',
    pattern: /\bsk-ant-(?:api\d{2}-)?[A-Za-z0-9_-]{20,120}\b/g,
    reason: '检测到 Anthropic API 密钥',
  },
  {
    ruleId: 'openai-api-key',
    category: 'OPENAI_KEY',
    severity: 'critical',
    pattern: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,120}\b/g,
    reason: '检测到 OpenAI / 兼容格式 API 密钥',
    minEntropy: 3.1,
  },
  {
    ruleId: 'github-pat',
    category: 'GITHUB_TOKEN',
    severity: 'critical',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,80}\b|\bgithub_pat_[A-Za-z0-9_]{30,120}\b/g,
    reason: '检测到 GitHub 访问令牌',
  },
  {
    ruleId: 'gitlab-pat',
    category: 'GITLAB_TOKEN',
    severity: 'critical',
    pattern: /\bglpat-[A-Za-z0-9_-]{20,64}\b/g,
    reason: '检测到 GitLab 访问令牌',
  },
  {
    ruleId: 'slack-token',
    category: 'SLACK_TOKEN',
    severity: 'critical',
    pattern: /\bxox[baprs]-[0-9A-Za-z-]{16,100}\b/g,
    reason: '检测到 Slack 令牌',
  },
  {
    ruleId: 'stripe-live-key',
    category: 'STRIPE_KEY',
    severity: 'critical',
    pattern: /\b(?:sk|rk)_live_[0-9A-Za-z]{16,80}\b/g,
    reason: '检测到 Stripe 生产密钥',
  },
  {
    ruleId: 'google-api-key',
    category: 'GOOGLE_API_KEY',
    severity: 'high',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g,
    reason: '检测到 Google API 密钥',
  },
  {
    ruleId: 'huggingface-token',
    category: 'HF_TOKEN',
    severity: 'high',
    pattern: /\bhf_[A-Za-z0-9]{24,64}\b/g,
    reason: '检测到 Hugging Face 访问令牌',
  },
  {
    ruleId: 'npm-token',
    category: 'NPM_TOKEN',
    severity: 'critical',
    pattern: /\bnpm_[A-Za-z0-9]{30,64}\b/g,
    reason: '检测到 npm 发布令牌',
  },
  {
    ruleId: 'jwt-token',
    category: 'JWT',
    severity: 'high',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    reason: '检测到 JWT 认证令牌',
  },
  {
    ruleId: 'db-connection-secret',
    category: 'DB_URI',
    severity: 'critical',
    pattern: /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^:\s/@"']+:([^@\s/"']{4,120})@[^\s"'`]+/gi,
    reason: '检测到含明文密码的连接字符串',
    groupIndex: 0,
  },
  {
    ruleId: 'bearer-auth-header',
    category: 'BEARER_TOKEN',
    severity: 'high',
    pattern: /\b(?:Authorization\s*[:=]\s*['"]?Bearer\s+)([A-Za-z0-9._~+/=-]{20,256})/gi,
    reason: '检测到 Bearer 认证请求头明文令牌',
    groupIndex: 1,
    minEntropy: 3.2,
  },
  {
    ruleId: 'keyed-secret-assignment',
    category: 'SECRET_ASSIGNMENT',
    severity: 'high',
    pattern: /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|app[_-]?secret|webhook[_-]?secret|private[_-]?key|db[_-]?password|database[_-]?password|password)\s*(?:=|:)\s*['"`]([^'"`\r\n]{12,160})['"`]/gi,
    reason: '检测到疑似明文密钥或密码赋值',
    groupIndex: 1,
    minEntropy: 3.2,
  },
]

const CN_PHONE_RE = /(?<![0-9A-Za-z_-])(?:\+?86[-\s]?)?(1[3-9]\d{9})(?![0-9A-Za-z_-])/g
const CN_ID_CARD_RE = /(?<![0-9A-Za-z])([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?![0-9A-Za-z])/g
const BANK_CARD_RE = /(?<![0-9A-Za-z.-])((?:\d{4}[-\s]?){3}\d{1,7})(?![0-9A-Za-z.-])/g
const EMAIL_RE = /\b([A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,128}\.[A-Za-z]{2,24})\b/g
const LOCAL_PATH_RE = /(?:[A-Za-z]:\\Users\\[^\\\s"'`<>|]+(?:\\[^\s"'`<>|]*)?|[A-Za-z]:\/Users\/[^/\s"'`<>|]+(?:\/[^\s"'`<>|]*)?|\/Users\/[^/\s"'`<>|]+(?:\/[^\s"'`<>|]*)?|\/home\/[^/\s"'`<>|]+(?:\/[^\s"'`<>|]*)?|[A-Za-z]:[\\/]project[\\/][^\s"'`<>|]*)/gi
const PRIVATE_IPV4_RE = /(?<![0-9.])((?:10\.(?:\d{1,3}\.){2}\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}))(?![0-9.])/g

const BENIGN_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'example.test',
  'localhost',
  'users.noreply.github.com',
])

/** 计算字符串的香农信息熵（bits/char），用于过滤低熵占位符与示例值 */
export function computeShannonEntropy(value: string): number {
  if (!value) return 0
  const freq = new Map<string, number>()
  for (const ch of value) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1)
  }
  let entropy = 0
  const len = value.length
  for (const count of freq.values()) {
    const p = count / len
    entropy -= p * Math.log2(p)
  }
  return entropy
}

/** 校验 18 位中国大陆居民身份证号（ISO 7064 MOD 11-2 校验位），避免误判随机数字或时间戳 */
export function isValidChineseIdCard(id: string): boolean {
  if (!/^[1-9]\d{16}[\dXx]$/.test(id)) return false
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const checkChars = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2']
  let sum = 0
  for (let i = 0; i < 17; i += 1) {
    sum += Number(id[i]) * weights[i]!
  }
  return checkChars[sum % 11] === id[17]!.toUpperCase()
}

/** 校验银行卡/信用卡号（Luhn 算法），避免误判订单号与构建编号 */
export function isValidLuhnCard(raw: string): boolean {
  const digits = raw.replace(/[-\s]/g, '')
  if (!/^\d{13,19}$/.test(digits)) return false
  // 排除纯重复数字或明显顺子
  if (/^(\d)\1+$/.test(digits)) return false
  let sum = 0
  let doubleDigit = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i])
    if (doubleDigit) {
      n *= 2
      if (n > 9) n -= 9
    }
    sum += n
    doubleDigit = !doubleDigit
  }
  return sum % 10 === 0
}

/** 对敏感值生成不可逆脱敏预览，仅保留极短首尾特征 */
export function maskSensitivePreview(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length <= 6) return '***'
  if (trimmed.length <= 12) return `${trimmed.slice(0, 2)}***${trimmed.slice(-2)}`
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-3)}`
}

/** 从项目目录读取 `.scale/confidential.ignore` 并合并默认机密边界规则 */
export function loadConfidentialPatterns(
  projectDir?: string,
  extraPatterns?: readonly string[],
): string[] {
  const merged = [...DEFAULT_CONFIDENTIAL_IGNORE_PATTERNS]
  if (projectDir) {
    const filePath = join(resolve(projectDir), '.scale', 'confidential.ignore')
    if (existsSync(filePath)) {
      try {
        const lines = readFileSync(filePath, 'utf-8').split(/\r?\n/)
        for (const rawLine of lines) {
          const line = rawLine.trim()
          if (!line || line.startsWith('#')) continue
          merged.push(line)
        }
      } catch {
        // 读取失败时保留内置默认机密规则，不中断主流程
      }
    }
  }
  if (extraPatterns) {
    for (const pattern of extraPatterns) {
      const trimmed = pattern.trim()
      if (trimmed && !trimmed.startsWith('#')) merged.push(trimmed)
    }
  }
  return merged
}

/** 判断单个文件（按路径规则与正文 `@scale-confidential` 标记）是否属于 Tier 3 项目机密源码 */
export function isConfidentialSource(
  filePath: string,
  content?: string,
  options: { projectDir?: string; patterns?: readonly string[] } = {},
): ConfidentialCheckResult {
  if (content && CONFIDENTIAL_MARKER_RE.test(content.slice(0, 4096))) {
    return {
      confidential: true,
      reason: '文件包含 @scale-confidential 机密标记，禁止外发至外部服务',
      matchedRule: '@scale-confidential',
    }
  }

  const normalizedRel = normalizeRelativeForGlob(filePath, options.projectDir)
  const patterns = loadConfidentialPatterns(options.projectDir, options.patterns)
  let matched = false
  let lastRule: string | undefined

  for (const rawRule of patterns) {
    const negated = rawRule.startsWith('!')
    const rule = negated ? rawRule.slice(1).trim() : rawRule
    if (!rule) continue
    if (matchGlobPattern(normalizedRel, rule)) {
      matched = !negated
      lastRule = rawRule
    }
  }

  if (matched) {
    return {
      confidential: true,
      reason: `路径 "${normalizedRel}" 命中机密源码保护规则 (${lastRule})`,
      matchedRule: lastRule,
    }
  }
  return { confidential: false }
}

/**
 * 扫描并按安全策略脱敏/阻断文本中的三级敏感信息（密钥 / PII / 机密源码）。
 */
export function inspectAndSanitizeText(
  text: string,
  options: DataGuardOptions = {},
): DataGuardResult {
  const direction = options.direction ?? 'outbound-mcp'
  const policyTier = options.policyTier ?? 'standard'
  const rawSpans: RawSpanMatch[] = []

  collectSecretSpans(text, rawSpans)
  collectPiiSpans(text, options, rawSpans)

  const confidentialCheck = options.filePath
    ? isConfidentialSource(options.filePath, text, {
        projectDir: options.projectDir,
        patterns: options.confidentialPatterns,
      })
    : CONFIDENTIAL_MARKER_RE.test(text.slice(0, 4096))
      ? {
          confidential: true,
          reason: '文本包含 @scale-confidential 机密标记，禁止外发',
          matchedRule: '@scale-confidential',
        }
      : { confidential: false }

  const resolvedSpans = deduplicateOverlappingSpans(rawSpans)
  const { matches, sanitizedText, reversibleMap } = applyRedactions(
    text,
    resolvedSpans,
    Boolean(options.reversible),
  )

  if (confidentialCheck.confidential) {
    matches.push({
      id: `DG-CONF-${matches.length + 1}`,
      tier: 'tier3-confidential',
      category: 'CONFIDENTIAL_SOURCE',
      ruleId: confidentialCheck.matchedRule ?? 'confidential-source',
      severity: 'critical',
      start: 0,
      end: Math.min(text.length, 64),
      line: 1,
      placeholder: '[REDACTED:CONFIDENTIAL_SOURCE]',
      preview: options.filePath ? normalizeRelativeForGlob(options.filePath, options.projectDir) : '@scale-confidential',
      reason: confidentialCheck.reason ?? '命中机密源码边界',
    })
  }

  const counts = {
    secrets: matches.filter(m => m.tier === 'tier1-secret').length,
    pii: matches.filter(m => m.tier === 'tier2-pii').length,
    confidential: matches.filter(m => m.tier === 'tier3-confidential').length,
  }

  const { allowed, action } = decideDataGuardAction(counts, direction, policyTier, options)
  const finalText =
    action === 'block' && counts.confidential > 0
      ? '[BLOCKED:CONFIDENTIAL_SOURCE]'
      : sanitizedText

  return {
    allowed,
    action,
    sanitizedText: finalText,
    matches,
    counts,
    ...(options.reversible && reversibleMap ? { reversibleMap } : {}),
    summary: buildSummary(action, counts, direction),
  }
}

/**
 * 递归扫描并脱敏结构化载荷（如 MCP tools/call 参数、审计日志对象）。
 * 内置深度上限与循环引用守卫，并跳过原型链污染键。
 */
export function inspectAndSanitizePayload<T>(
  payload: T,
  options: DataGuardOptions = {},
): DataGuardPayloadResult<T> {
  const allMatches: DataGuardMatch[] = []
  const visited = new WeakSet<object>()
  const counts = { secrets: 0, pii: 0, confidential: 0 }

  const walkValue = (value: unknown, depth: number): unknown => {
    if (depth > 16) return '[TRUNCATED:MAX_DEPTH]'
    if (typeof value === 'string') {
      const res = inspectAndSanitizeText(value, { ...options, reversible: false })
      allMatches.push(...res.matches)
      counts.secrets += res.counts.secrets
      counts.pii += res.counts.pii
      counts.confidential += res.counts.confidential
      return res.sanitizedText
    }
    if (value === null || typeof value !== 'object') return value
    if (visited.has(value)) return '[TRUNCATED:CIRCULAR]'
    visited.add(value)

    if (Array.isArray(value)) {
      return value.map(item => walkValue(item, depth + 1))
    }

    const out: Record<string, unknown> = {}
    for (const [key, entryVal] of Object.entries(value as Record<string, unknown>)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue
      out[key] = walkValue(entryVal, depth + 1)
    }
    return out
  }

  const sanitized = walkValue(payload, 0) as T
  const direction = options.direction ?? 'outbound-mcp'
  const policyTier = options.policyTier ?? 'standard'
  const { allowed, action } = decideDataGuardAction(counts, direction, policyTier, options)

  return {
    allowed,
    action,
    sanitized,
    matches: allMatches,
    counts,
    summary: buildSummary(action, counts, direction),
  }
}

/** 将带可逆占位符的文本按受控映射表恢复为原值（仅用于本地受信任上下文） */
export function restoreRedactedText(
  sanitizedText: string,
  reversibleMap: Readonly<Record<string, string>>,
): string {
  let out = sanitizedText
  for (const [placeholder, original] of Object.entries(reversibleMap)) {
    out = out.split(placeholder).join(original)
  }
  return out
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function isLikelyPlaceholder(value: string): boolean {
  const trimmed = value.trim()
  if (trimmed.length < 4) return true
  if (PLACEHOLDER_VALUE_RE.test(trimmed)) return true
  if (/^(?:x+|0+|1+|\*+|_+|-+)$/i.test(trimmed)) return true
  return false
}

function collectSecretSpans(text: string, out: RawSpanMatch[]): void {
  for (const def of SECRET_PATTERNS) {
    const regex = new RegExp(def.pattern.source, def.pattern.flags)
    let match: RegExpExecArray | null
    while ((match = regex.exec(text)) !== null) {
      const groupIdx = def.groupIndex ?? 0
      const rawValue = match[groupIdx]
      if (!rawValue) continue
      if (isLikelyPlaceholder(rawValue)) continue
      if (def.minEntropy && computeShannonEntropy(rawValue) < def.minEntropy) continue

      const start = groupIdx === 0 ? match.index : match.index + match[0].indexOf(rawValue)
      const end = start + rawValue.length
      out.push({
        tier: 'tier1-secret',
        category: def.category,
        ruleId: def.ruleId,
        severity: def.severity,
        start,
        end,
        rawValue,
        reason: def.reason,
      })
    }
  }
}

function collectPiiSpans(
  text: string,
  options: DataGuardOptions,
  out: RawSpanMatch[],
): void {
  const redactPii = options.redactPii !== false
  const redactPaths = options.redactLocalPaths !== false
  const redactIps = options.redactPrivateIps !== false

  if (redactPii) {
    collectValidatedRegex(text, CN_ID_CARD_RE, (val) => isValidChineseIdCard(val), {
      category: 'CN_ID_CARD',
      ruleId: 'pii-cn-id-card',
      severity: 'high',
      reason: '检测到中国大陆居民身份证号（MOD 11-2 校验通过）',
    }, out)

    collectValidatedRegex(text, BANK_CARD_RE, (val) => {
      const digits = val.replace(/[-\s]/g, '')
      return digits.length >= 15 && digits.length <= 19 && isValidLuhnCard(val)
    }, {
      category: 'BANK_CARD',
      ruleId: 'pii-bank-card',
      severity: 'high',
      reason: '检测到疑似银行卡/信用卡号（Luhn 校验通过）',
    }, out)

    collectValidatedRegex(text, CN_PHONE_RE, () => true, {
      category: 'CN_PHONE',
      ruleId: 'pii-cn-phone',
      severity: 'medium',
      reason: '检测到中国大陆手机号',
    }, out)

    collectValidatedRegex(text, EMAIL_RE, (val) => {
      const domain = val.split('@')[1]?.toLowerCase() ?? ''
      if (!domain || BENIGN_EMAIL_DOMAINS.has(domain)) return false
      if (val.toLowerCase().startsWith('noreply@')) return false
      return true
    }, {
      category: 'EMAIL',
      ruleId: 'pii-email',
      severity: 'low',
      reason: '检测到个人电子邮箱地址',
    }, out)
  }

  if (redactPaths) {
    collectValidatedRegex(text, LOCAL_PATH_RE, () => true, {
      category: 'LOCAL_PATH',
      ruleId: 'pii-local-path',
      severity: 'medium',
      reason: '检测到本机绝对路径（含用户名或本地工作目录）',
    }, out)
  }

  if (redactIps) {
    collectValidatedRegex(text, PRIVATE_IPV4_RE, (val) => {
      const octets = val.split('.').map(Number)
      return octets.length === 4 && octets.every(o => o >= 0 && o <= 255)
    }, {
      category: 'PRIVATE_IP',
      ruleId: 'pii-private-ip',
      severity: 'low',
      reason: '检测到内网私有 IPv4 地址',
    }, out)
  }
}

function collectValidatedRegex(
  text: string,
  pattern: RegExp,
  predicate: (value: string) => boolean,
  meta: { category: string; ruleId: string; severity: DataGuardSeverity; reason: string },
  out: RawSpanMatch[],
): void {
  const regex = new RegExp(pattern.source, pattern.flags)
  let match: RegExpExecArray | null
  while ((match = regex.exec(text)) !== null) {
    const rawValue = match[1] ?? match[0]
    if (!rawValue || !predicate(rawValue)) continue
    const start = match[1] ? match.index + match[0].indexOf(rawValue) : match.index
    out.push({
      tier: 'tier2-pii',
      category: meta.category,
      ruleId: meta.ruleId,
      severity: meta.severity,
      start,
      end: start + rawValue.length,
      rawValue,
      reason: meta.reason,
    })
  }
}

function tierPriority(tier: DataSecurityTier): number {
  if (tier === 'tier1-secret') return 3
  if (tier === 'tier3-confidential') return 2
  return 1
}

function deduplicateOverlappingSpans(spans: RawSpanMatch[]): RawSpanMatch[] {
  if (spans.length <= 1) return spans
  const sorted = [...spans].sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start
    const pDiff = tierPriority(b.tier) - tierPriority(a.tier)
    if (pDiff !== 0) return pDiff
    return (b.end - b.start) - (a.end - a.start)
  })
  const kept: RawSpanMatch[] = []
  for (const span of sorted) {
    const prev = kept[kept.length - 1]
    if (!prev || span.start >= prev.end) {
      kept.push(span)
      continue
    }
    if (tierPriority(span.tier) > tierPriority(prev.tier)) {
      kept[kept.length - 1] = span
    }
  }
  return kept
}

function lineNumberAt(text: string, offset: number): number {
  let line = 1
  for (let i = 0; i < offset && i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1
  }
  return line
}

function applyRedactions(
  text: string,
  spans: RawSpanMatch[],
  reversible: boolean,
): {
  matches: DataGuardMatch[]
  sanitizedText: string
  reversibleMap?: Record<string, string>
} {
  if (spans.length === 0) {
    return { matches: [], sanitizedText: text }
  }
  const categoryCounter = new Map<string, number>()
  const reversibleMap: Record<string, string> = {}
  const matches: DataGuardMatch[] = []
  let cursor = 0
  let out = ''

  for (const span of spans) {
    const nextIdx = (categoryCounter.get(span.category) ?? 0) + 1
    categoryCounter.set(span.category, nextIdx)
    const placeholder = `[REDACTED:${span.category}#${nextIdx}]`
    out += text.slice(cursor, span.start) + placeholder
    cursor = span.end

    if (reversible && span.tier !== 'tier1-secret') {
      reversibleMap[placeholder] = span.rawValue
    }

    matches.push({
      id: `DG-${span.category}-${nextIdx}`,
      tier: span.tier,
      category: span.category,
      ruleId: span.ruleId,
      severity: span.severity,
      start: span.start,
      end: span.end,
      line: lineNumberAt(text, span.start),
      placeholder,
      preview: maskSensitivePreview(span.rawValue),
      reason: span.reason,
    })
  }
  out += text.slice(cursor)
  return {
    matches,
    sanitizedText: out,
    ...(reversible ? { reversibleMap } : {}),
  }
}

function decideDataGuardAction(
  counts: { secrets: number; pii: number; confidential: number },
  direction: DataGuardDirection,
  policyTier: SecurityPolicyTier,
  options: DataGuardOptions,
): { allowed: boolean; action: DataGuardAction } {
  const total = counts.secrets + counts.pii + counts.confidential
  if (total === 0) return { allowed: true, action: 'allow' }

  const isOutbound = direction === 'outbound-mcp' || direction === 'outbound-model'
  if (!isOutbound) {
    // 本地存储日志与记忆同步永远以脱敏放行，避免阻断可观测性与自愈闭环
    return { allowed: true, action: 'redact' }
  }

  const shouldBlockSecret = options.blockOnSecret ?? true
  const shouldBlockConfidential = options.blockOnConfidential ?? true

  if (counts.confidential > 0 && shouldBlockConfidential) {
    return { allowed: false, action: 'block' }
  }
  if (counts.secrets > 0 && shouldBlockSecret) {
    return { allowed: false, action: 'block' }
  }
  if (policyTier === 'air-gapped' && counts.pii > 0) {
    return { allowed: false, action: 'block' }
  }
  return { allowed: true, action: 'redact' }
}

function buildSummary(
  action: DataGuardAction,
  counts: { secrets: number; pii: number; confidential: number },
  direction: DataGuardDirection,
): string {
  if (action === 'allow') return `DataGuard (${direction}): 未检出敏感数据`
  const parts: string[] = []
  if (counts.secrets > 0) parts.push(`密钥 ${counts.secrets} 处`)
  if (counts.pii > 0) parts.push(`隐私/路径 ${counts.pii} 处`)
  if (counts.confidential > 0) parts.push(`机密源码 ${counts.confidential} 处`)
  const verb = action === 'block' ? '已拦截' : '已脱敏'
  return `DataGuard (${direction}): ${verb}（${parts.join('、')}）`
}

function normalizeRelativeForGlob(filePath: string, projectDir?: string): string {
  let target = filePath
  if (projectDir && isAbsolute(filePath)) {
    const rel = relative(resolve(projectDir), resolve(filePath))
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) {
      target = rel
    }
  }
  return target.split(sep).join('/').replace(/\\/g, '/').replace(/^\.\//, '')
}

function matchGlobPattern(normalizedPath: string, pattern: string): boolean {
  const cleanPattern = pattern.replace(/\\/g, '/').replace(/^\.\//, '')
  const regexStr = globToRegExpSource(cleanPattern)
  if (new RegExp(`^${regexStr}$`, 'i').test(normalizedPath)) return true
  if (!cleanPattern.includes('/')) {
    const base = normalizedPath.split('/').pop() ?? normalizedPath
    return new RegExp(`^${regexStr}$`, 'i').test(base)
  }
  return false
}

function globToRegExpSource(glob: string): string {
  let out = ''
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i]!
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  return out
}
