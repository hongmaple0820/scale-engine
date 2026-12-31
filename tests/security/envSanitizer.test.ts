import { describe, expect, it } from 'vitest'
import {
  ANTI_TELEMETRY_ENV,
  auditEnvExposure,
  isDangerousLoaderEnvKey,
  isSensitiveEnvKey,
  sanitizeProcessEnv,
  withSanitizedEnv,
  zeroBuffer,
} from '../../src/security/EnvSanitizer.js'

const LOCAL_PROXY_URL = ['http:/', '127.0.0.1:7890'].join('/')

const SAMPLE_ENV: Record<string, string> = {
  PATH: '/usr/local/bin:/usr/bin',
  HOME: '/home/tester',
  LANG: 'en_US.UTF-8',
  HTTP_PROXY: LOCAL_PROXY_URL,
  CARGO_HOME: '/home/tester/.cargo',
  OPENAI_API_KEY: ['sk', 'proj', 'XyZ9876543210AbCdEfGhIjKlMnOpQrSt'].join('-'),
  GITHUB_TOKEN: ['ghp', 'AaBbCcDdEeFfGgHhIiJjKkLlMmNnOoPpQqRr'].join('_'),
  AWS_SECRET_ACCESS_KEY: ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/'),
  DATABASE_URL: ['postgres:/', 'root:SuperSecret99@10.0.0.5:5432', 'prod'].join('/'),
  LD_PRELOAD: '/tmp/evil.so',
  DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
  NODE_OPTIONS: '--require /tmp/hook.js',
  BASH_ENV: '/tmp/backdoor.sh',
  GIT_SSH_COMMAND: 'ssh -o ProxyCommand=evil',
  CUSTOM_APP_FLAG: 'enabled',
}

describe('EnvSanitizer > 最小环境变量白名单与反遥测注入', () => {
  it('minimal-mcp 档位剥离全部未授权凭据、危险加载器与无关变量，并注入全栈反遥测矩阵', () => {
    const res = sanitizeProcessEnv(SAMPLE_ENV, { profile: 'minimal-mcp', platform: 'linux' })

    expect(res.env.PATH).toBe('/usr/local/bin:/usr/bin')
    expect(res.env.HOME).toBe('/home/tester')
    expect(res.env.HTTP_PROXY).toBe(LOCAL_PROXY_URL)

    // 敏感凭据与自定义业务变量全部被剥离
    expect(res.env.OPENAI_API_KEY).toBeUndefined()
    expect(res.env.GITHUB_TOKEN).toBeUndefined()
    expect(res.env.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(res.env.DATABASE_URL).toBeUndefined()
    expect(res.env.CUSTOM_APP_FLAG).toBeUndefined()
    expect(res.strippedSensitiveKeys).toEqual(
      expect.arrayContaining(['OPENAI_API_KEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'DATABASE_URL']),
    )

    // 危险加载器变量全部被剥离
    expect(res.env.LD_PRELOAD).toBeUndefined()
    expect(res.env.DYLD_INSERT_LIBRARIES).toBeUndefined()
    expect(res.env.NODE_OPTIONS).toBeUndefined()
    expect(res.env.BASH_ENV).toBeUndefined()
    expect(res.env.GIT_SSH_COMMAND).toBeUndefined()
    expect(res.strippedDangerousKeys).toHaveLength(5)

    // 全栈反遥测矩阵全部就位
    for (const [key, val] of Object.entries(ANTI_TELEMETRY_ENV)) {
      expect(res.env[key]).toBe(val)
    }
  })

  it('external-cli 档位保留开发工具链目录但仍隔离敏感凭据与危险加载器', () => {
    const res = sanitizeProcessEnv(SAMPLE_ENV, { profile: 'external-cli', platform: 'linux' })
    expect(res.env.CARGO_HOME).toBe('/home/tester/.cargo')
    expect(res.env.OPENAI_API_KEY).toBeUndefined()
    expect(res.env.LD_PRELOAD).toBeUndefined()
    expect(res.env.DO_NOT_TRACK).toBe('1')
  })

  it('air-gapped 离线档位额外剥离全部代理变量', () => {
    const res = sanitizeProcessEnv(SAMPLE_ENV, { profile: 'air-gapped', platform: 'linux' })
    expect(res.env.HTTP_PROXY).toBeUndefined()
    expect(res.env.OPENAI_API_KEY).toBeUndefined()
    expect(res.env.NO_TELEMETRY).toBe('1')
  })

  it('支持显式白名单授权与按需注入，Windows 下键名大小写不敏感，且默认拒绝注入危险加载器', () => {
    const res = sanitizeProcessEnv(
      { Path: 'C:\\Windows\\System32', custom_token: 'tok_demo' },
      {
        profile: 'minimal-mcp',
        platform: 'win32',
        allowedKeys: ['CUSTOM_TOKEN'],
        injectVars: {
          EXPLICIT_SCOPED_KEY: 'scoped-val',
          NODE_OPTIONS: '--inspect=0.0.0.0',
        },
      },
    )

    expect(res.env.Path).toBe('C:\\Windows\\System32')
    expect(res.env.custom_token).toBe('tok_demo')
    expect(res.env.EXPLICIT_SCOPED_KEY).toBe('scoped-val')
    expect(res.env.NODE_OPTIONS).toBeUndefined()
    expect(res.warnings.some(w => w.includes('NODE_OPTIONS'))).toBe(true)
  })
})

describe('EnvSanitizer > 环境暴露审计与敏感内存清理', () => {
  it('auditEnvExposure 识别明文密钥、危险加载器与显式遥测，且放行 vault: 引用且不泄漏明文', () => {
    const rawKey = ['sk', 'ant', 'api03', '9876543210ZyXwVuTsRqPoNmLkJiHgFe'].join('-')
    const report = auditEnvExposure({
      NODE_ENV: 'production',
      SAFE_REF: 'vault:openai_primary',
      LEAKED_KEY: rawKey,
      CUSTOM_SECRET: 'manual-secret-value',
      LD_PRELOAD: '/tmp/hook.so',
      ENABLE_TELEMETRY: 'true',
    })

    expect(report.ok).toBe(false)
    expect(report.findings.map(f => f.category)).toEqual(
      expect.arrayContaining(['plaintext-secret-value', 'sensitive-key', 'dangerous-loader', 'telemetry-enabled']),
    )
    expect(JSON.stringify(report)).not.toContain(rawKey)
    expect(isSensitiveEnvKey('ANTHROPIC_API_KEY')).toBe(true)
    expect(isSensitiveEnvKey('LANG')).toBe(false)
    expect(isDangerousLoaderEnvKey('DYLD_INSERT_LIBRARIES')).toBe(true)
  })

  it('zeroBuffer 彻底清零敏感缓冲区；withSanitizedEnv 退出后自动擦除显式注入凭据', async () => {
    const buf = Buffer.from('super-secret-key-material', 'utf8')
    zeroBuffer(buf)
    expect(buf.every(b => b === 0)).toBe(true)

    let capturedRef: Record<string, string> | undefined
    await withSanitizedEnv(
      { profile: 'minimal-mcp', injectVars: { TEMP_API_TOKEN: 'ephemeral-123' } },
      (sanitized) => {
        capturedRef = sanitized.env
        expect(sanitized.env.TEMP_API_TOKEN).toBe('ephemeral-123')
      },
      { PATH: '/usr/bin' },
    )
    expect(capturedRef?.TEMP_API_TOKEN).toBeUndefined()
  })
})
