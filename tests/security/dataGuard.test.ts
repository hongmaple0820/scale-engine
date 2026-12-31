import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeRmSync } from '../helpers/fs.js'
import {
  computeShannonEntropy,
  inspectAndSanitizePayload,
  inspectAndSanitizeText,
  isConfidentialSource,
  isValidChineseIdCard,
  isValidLuhnCard,
  restoreRedactedText,
} from '../../src/security/DataGuard.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

// 运行时拼接测试密钥样本，避免触发静态源码密钥扫描器误报
function buildSampleSecrets() {
  return {
    openai: ['sk', 'proj', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6'].join('-'),
    anthropic: ['sk', 'ant', 'api03', 'Zx9Yv8Wu7Ts6Rq5Po4Nm3Lk2Ji1Hg0'].join('-'),
    aws: ['AKIA', 'IOSFODNN7EXAMPLE'].join(''),
    github: ['ghp', '1234567890AbCdEfGhIjKlMnOpQrStUvWxYz'].join('_'),
    pem: [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEA7V5fakeKeyMaterialForUnitTestOnly1234567890abcd',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n'),
    dbUri: `postgres://admin:${['S3cr3tP4ss', '9876'].join('')}@db.prod.internal:5432/app`,
    jwt: [
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
      'eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IlNjYWxlVGVzdCJ9',
      'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
    ].join('.'),
  }
}

// 生成通过 ISO 7064 MOD 11-2 校验位的合成身份证号（非真实个人数据）
function buildValidSyntheticCnId(prefix17 = '11010519900307001'): string {
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const checkChars = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2']
  let sum = 0
  for (let i = 0; i < 17; i += 1) sum += Number(prefix17[i]) * weights[i]!
  return `${prefix17}${checkChars[sum % 11]}`
}

// 生成通过 Luhn 校验位的合成卡号（非真实银行卡）
function buildValidSyntheticLuhnCard(prefix18 = '622202100112345678'): string {
  for (let d = 0; d <= 9; d += 1) {
    const candidate = `${prefix18}${d}`
    if (isValidLuhnCard(candidate)) return candidate
  }
  throw new Error('Failed to build synthetic Luhn card')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    safeRmSync(tempDirs.pop()!)
  }
})

describe('DataGuard > Tier 1 密钥识别与占位符降噪', () => {
  it('拦截各类高置信密钥并在 outbound-mcp 下默认阻断，同时绝不回显原始明文', () => {
    const s = buildSampleSecrets()
    const corpus = [
      `OPENAI=${s.openai}`,
      `CLAUDE=${s.anthropic}`,
      `AWS=${s.aws}`,
      `GH=${s.github}`,
      s.pem,
      `DATABASE_URL=${s.dbUri}`,
      `Authorization: Bearer ${s.jwt}`,
    ].join('\n')

    const res = inspectAndSanitizeText(corpus, { direction: 'outbound-mcp' })
    expect(res.allowed).toBe(false)
    expect(res.action).toBe('block')
    expect(res.counts.secrets).toBeGreaterThanOrEqual(7)

    // 脱敏文本与 matches 预览中均不得残留任何完整原始密钥
    for (const raw of [s.openai, s.anthropic, s.aws, s.github, s.jwt]) {
      expect(res.sanitizedText).not.toContain(raw)
      for (const m of res.matches) {
        expect(m.preview).not.toContain(raw)
      }
    }
  })

  it('在 storage-log 与 memory-sync 方向下仅脱敏不阻断，保障日志与记忆闭环可用', () => {
    const s = buildSampleSecrets()
    const logRes = inspectAndSanitizeText(`apiKey="${s.openai}"`, { direction: 'storage-log' })
    expect(logRes.allowed).toBe(true)
    expect(logRes.action).toBe('redact')
    expect(logRes.sanitizedText).not.toContain(s.openai)
    expect(logRes.sanitizedText).toContain('[REDACTED:')

    const memRes = inspectAndSanitizeText(`token=${s.github}`, { direction: 'memory-sync' })
    expect(memRes.allowed).toBe(true)
    expect(memRes.action).toBe('redact')
    expect(memRes.sanitizedText).not.toContain(s.github)
  })

  it('正确放行 vault 引用、环境变量占位符与低熵示例值（零误报）', () => {
    const benign = [
      'api_key = "vault:openai_default"',
      'token = "env:GITHUB_TOKEN"',
      'secret = "${MY_SECRET}"',
      'password = "your_password_here"',
      'api_key = "sk-xxxxxxxxxxxxxxxxxxxxxxxxxxxx"',
      'client_secret = "example_placeholder_value"',
    ].join('\n')

    const res = inspectAndSanitizeText(benign, { direction: 'outbound-mcp' })
    expect(res.allowed).toBe(true)
    expect(res.action).toBe('allow')
    expect(res.counts.secrets).toBe(0)
    expect(computeShannonEntropy('aaaaaaaaaa')).toBe(0)
    expect(computeShannonEntropy('A1b2C3d4E5f6G7h8')).toBeGreaterThan(3.5)
  })
})

describe('DataGuard > Tier 2 PII 隐私与本机路径指纹脱敏', () => {
  it('精准校验身份证 MOD 11-2 与银行卡 Luhn 校验位，拒绝误判普通长数字', () => {
    const validId = buildValidSyntheticCnId()
    const invalidId = `${validId.slice(0, 17)}${validId[17] === '0' ? '1' : '0'}`
    expect(isValidChineseIdCard(validId)).toBe(true)
    expect(isValidChineseIdCard(invalidId)).toBe(false)

    // Luhn 有效合成卡号 vs Luhn 无效订单号
    const validCard = buildValidSyntheticLuhnCard()
    const invalidCard = `${validCard.slice(0, -1)}${(Number(validCard.slice(-1)) + 1) % 10}`
    expect(isValidLuhnCard(validCard)).toBe(true)
    expect(isValidLuhnCard(invalidCard)).toBe(false)
    expect(isValidLuhnCard('1111111111111111')).toBe(false)

    const text = [
      `联系手机 13812345678`,
      `证件 ${validId}，非证件 ${invalidId}`,
      `卡号 ${validCard}，订单 ${invalidCard}`,
      `邮箱 alice.zhang@corp-real.cn，示例 demo@example.com`,
      `路径 /Users/alice/workspace/secret.ts 与内网 192.168.10.25，回环 127.0.0.1`,
    ].join('\n')

    const res = inspectAndSanitizeText(text, {
      direction: 'outbound-model',
      policyTier: 'standard',
      reversible: true,
    })

    expect(res.allowed).toBe(true)
    expect(res.action).toBe('redact')
    expect(res.counts.pii).toBe(6)
    expect(res.sanitizedText).not.toContain('13812345678')
    expect(res.sanitizedText).not.toContain(validId)
    expect(res.sanitizedText).toContain(invalidId)
    expect(res.sanitizedText).not.toContain(validCard)
    expect(res.sanitizedText).toContain(invalidCard)
    expect(res.sanitizedText).not.toContain('alice.zhang@corp-real.cn')
    expect(res.sanitizedText).toContain('demo@example.com')
    expect(res.sanitizedText).not.toContain('/Users/alice/workspace/secret.ts')
    expect(res.sanitizedText).not.toContain('192.168.10.25')
    expect(res.sanitizedText).toContain('127.0.0.1')

    // 可逆占位符仅恢复 PII，不恢复 Tier 1 密钥
    expect(res.reversibleMap).toBeDefined()
    const restored = restoreRedactedText(res.sanitizedText, res.reversibleMap!)
    expect(restored).toBe(text)
  })

  it('air-gapped 离线模式下对出站 PII 也执行阻断', () => {
    const res = inspectAndSanitizeText('联系手机号 13900001234', {
      direction: 'outbound-mcp',
      policyTier: 'air-gapped',
    })
    expect(res.allowed).toBe(false)
    expect(res.action).toBe('block')
    expect(res.counts.pii).toBe(1)
  })
})

describe('DataGuard > Tier 3 项目机密源码边界与结构化载荷脱敏', () => {
  it('按 .scale/confidential.ignore 规则与 !取反规则精准判定机密源码', () => {
    const dir = makeTempDir('scale-dg-')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    writeFileSync(
      join(dir, '.scale', 'confidential.ignore'),
      ['# 核心算法目录', 'src/pricing/**', '!src/pricing/publicTypes.ts'].join('\n'),
      'utf8',
    )

    expect(isConfidentialSource('.env', undefined, { projectDir: dir }).confidential).toBe(true)
    expect(isConfidentialSource('.env.example', undefined, { projectDir: dir }).confidential).toBe(false)
    expect(isConfidentialSource('src/pricing/engine.ts', undefined, { projectDir: dir }).confidential).toBe(true)
    expect(isConfidentialSource('src/pricing/publicTypes.ts', undefined, { projectDir: dir }).confidential).toBe(false)
    expect(
      isConfidentialSource('src/utils/helper.ts', '// @scale-confidential\nexport const x = 1', { projectDir: dir })
        .confidential,
    ).toBe(true)

    const blocked = inspectAndSanitizeText('export const margin = 0.42', {
      direction: 'outbound-mcp',
      filePath: 'src/pricing/engine.ts',
      projectDir: dir,
    })
    expect(blocked.allowed).toBe(false)
    expect(blocked.action).toBe('block')
    expect(blocked.sanitizedText).toBe('[BLOCKED:CONFIDENTIAL_SOURCE]')
  })

  it('递归脱敏嵌套 MCP 参数对象并防循环引用与原型链污染', () => {
    const s = buildSampleSecrets()
    const nested: Record<string, unknown> = {
      query: 'debug user 13800138000',
      headers: { auth: `Bearer ${s.openai}` },
      list: ['/home/dev/app/src/index.ts', 42, true],
    }
    nested.self = nested
    const raw = JSON.parse('{"__proto__":{"polluted":true},"note":"ok"}') as Record<string, unknown>
    nested.unsafe = raw

    const result = inspectAndSanitizePayload(nested, { direction: 'outbound-mcp' })
    expect(result.allowed).toBe(false)
    expect(result.action).toBe('block')
    expect(result.counts.secrets).toBeGreaterThanOrEqual(1)
    expect(result.counts.pii).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(result.sanitized)).not.toContain(s.openai)
    expect(JSON.stringify(result.sanitized)).not.toContain('13800138000')
    expect((result.sanitized as Record<string, unknown>).self).toBe('[TRUNCATED:CIRCULAR]')
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })
})
