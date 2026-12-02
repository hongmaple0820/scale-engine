// SCALE Engine — SecretLeakDetector 项目级单条规则配置加载与解析

import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

/** SecretLeakDetector 内置规则 ID */
export type SecretLeakRuleId =
  | 'aws-access-key'
  | 'private-key'
  | 'openai-api-key'
  | 'github-pat'
  | 'keyed-credential'
  | 'hardcoded-password'
  | 'generic-quoted-high-entropy'

/** 单条规则或全局密钥检测的严重等级 */
export type SecretLeakSeverity = 'block' | 'warn' | 'off'

/** 单条规则的项目级覆写配置 */
export interface SecretLeakRuleOverride {
  enabled?: boolean
  severity?: SecretLeakSeverity
}

/** `.scale/guardrails.json` 中 `secretLeak` 字段结构 */
export interface SecretLeakProjectConfig {
  mode?: SecretLeakSeverity
  rules?: Partial<Record<SecretLeakRuleId, SecretLeakRuleOverride>>
}

const VALID_SEVERITIES = new Set<SecretLeakSeverity>(['block', 'warn', 'off'])

function normalizeSeverity(value: unknown): SecretLeakSeverity | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = value.trim().toLowerCase() as SecretLeakSeverity
  return VALID_SEVERITIES.has(normalized) ? normalized : undefined
}

/**
 * 从项目 `<scaleDir>/guardrails.json` 加载 `secretLeak` 规则配置。
 * 文件缺失或格式无效时安全回退为空配置，不影响默认高置信拦截。
 */
export function loadSecretLeakConfig(
  projectDir = process.env.SCALE_PROJECT_DIR ?? process.cwd(),
  scaleDir = process.env.SCALE_DIR ?? '.scale',
): SecretLeakProjectConfig {
  const root = isAbsolute(scaleDir) ? scaleDir : join(resolve(projectDir), scaleDir)
  const configPath = join(root, 'guardrails.json')
  if (!existsSync(configPath)) return {}
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '')) as {
      secretLeak?: { mode?: unknown; rules?: Record<string, unknown> }
    }
    const section = raw?.secretLeak
    if (!section || typeof section !== 'object' || Array.isArray(section)) return {}
    const mode = normalizeSeverity(section.mode)
    const rules: Partial<Record<SecretLeakRuleId, SecretLeakRuleOverride>> = {}
    if (section.rules && typeof section.rules === 'object' && !Array.isArray(section.rules)) {
      for (const [ruleId, entry] of Object.entries(section.rules)) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
        const candidate = entry as { enabled?: unknown; severity?: unknown }
        const override: SecretLeakRuleOverride = {}
        if (typeof candidate.enabled === 'boolean') override.enabled = candidate.enabled
        const severity = normalizeSeverity(candidate.severity)
        if (severity) override.severity = severity
        if (override.enabled !== undefined || override.severity !== undefined) {
          rules[ruleId as SecretLeakRuleId] = override
        }
      }
    }
    return {
      ...(mode ? { mode } : {}),
      ...(Object.keys(rules).length > 0 ? { rules } : {}),
    }
  } catch {
    return {}
  }
}

/**
 * 计算单条密钥规则的最终生效严重等级。
 * 优先级：`SCALE_SECRET_LEAK_MODE` 环境变量 > 项目配置 `mode` > 默认 `block`；
 * 单条规则禁用或 `severity: 'off'` 直接关闭，全局 `warn` 模式会对规则级 `block` 降级。
 */
export function resolveSecretLeakRuleSeverity(
  ruleId: SecretLeakRuleId,
  defaultSeverity: 'block' | 'warn',
  projectConfig: SecretLeakProjectConfig,
  envMode = process.env.SCALE_SECRET_LEAK_MODE,
): SecretLeakSeverity {
  const effectiveMode = normalizeSeverity(envMode) ?? projectConfig.mode ?? 'block'
  if (effectiveMode === 'off') return 'off'

  const override = projectConfig.rules?.[ruleId]
  if (override?.enabled === false || override?.severity === 'off') return 'off'

  const resolved = override?.severity ?? defaultSeverity
  if (effectiveMode === 'warn' && resolved === 'block') return 'warn'
  return resolved
}
