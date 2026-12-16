import { afterEach, describe, expect, it } from 'vitest'
import { SENSITIVE_LOG_PATHS, resolveLogLevel, shouldUsePrettyTransport } from '../../src/core/logger.js'

const originalLogLevel = process.env.SCALE_LOG_LEVEL
const originalNodeEnv = process.env.NODE_ENV
const originalVitest = process.env.VITEST
const originalCi = process.env.CI
const originalLogPlain = process.env.SCALE_LOG_PLAIN
const originalStandaloneBundle = process.env.SCALE_STANDALONE_BUNDLE

function restoreEnvVar(key: string, value: string | undefined): void {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

afterEach(() => {
  restoreEnvVar('SCALE_LOG_LEVEL', originalLogLevel)
  restoreEnvVar('NODE_ENV', originalNodeEnv)
  restoreEnvVar('VITEST', originalVitest)
  restoreEnvVar('CI', originalCi)
  restoreEnvVar('SCALE_LOG_PLAIN', originalLogPlain)
  restoreEnvVar('SCALE_STANDALONE_BUNDLE', originalStandaloneBundle)
})

describe('logger', () => {
  it('honors explicit SCALE_LOG_LEVEL', () => {
    process.env.SCALE_LOG_LEVEL = 'debug'
    process.env.NODE_ENV = 'test'

    expect(resolveLogLevel()).toBe('debug')
  })

  it('silences logs during tests by default', () => {
    delete process.env.SCALE_LOG_LEVEL
    process.env.NODE_ENV = 'test'

    expect(resolveLogLevel()).toBe('silent')
  })

  it('keeps normal CLI output quiet unless verbose logging is requested', () => {
    delete process.env.SCALE_LOG_LEVEL
    delete process.env.NODE_ENV
    delete process.env.VITEST

    expect(resolveLogLevel()).toBe('warn')
  })

  it('redacts common secret-bearing fields', () => {
    expect(SENSITIVE_LOG_PATHS).toEqual(expect.arrayContaining([
      'password',
      '*.token',
      'headers.authorization',
      '*.headers.cookie',
      'privateKey',
    ]))
  })

  it('disables pino-pretty worker transport in tests, silent mode, CI, production, and plain flags', () => {
    delete process.env.SCALE_LOG_LEVEL
    delete process.env.NODE_ENV
    delete process.env.VITEST
    delete process.env.CI
    delete process.env.SCALE_LOG_PLAIN
    delete process.env.SCALE_STANDALONE_BUNDLE

    expect(shouldUsePrettyTransport('warn')).toBe(true)
    expect(shouldUsePrettyTransport('silent')).toBe(false)

    process.env.VITEST = 'true'
    process.env.SCALE_LOG_LEVEL = 'debug'
    expect(shouldUsePrettyTransport('debug')).toBe(false)

    delete process.env.VITEST
    process.env.NODE_ENV = 'test'
    expect(shouldUsePrettyTransport('debug')).toBe(false)

    process.env.NODE_ENV = 'production'
    expect(shouldUsePrettyTransport('warn')).toBe(false)

    delete process.env.NODE_ENV
    process.env.CI = 'true'
    expect(shouldUsePrettyTransport('warn')).toBe(false)

    delete process.env.CI
    process.env.SCALE_LOG_PLAIN = '1'
    expect(shouldUsePrettyTransport('warn')).toBe(false)

    delete process.env.SCALE_LOG_PLAIN
    process.env.SCALE_STANDALONE_BUNDLE = '1'
    expect(shouldUsePrettyTransport('warn')).toBe(false)
  })
})
