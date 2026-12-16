// SCALE Engine - Logger
import pino from 'pino'

export const SENSITIVE_LOG_PATHS = [
  'password',
  '*.password',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
  'refreshToken',
  '*.refreshToken',
  'secret',
  '*.secret',
  'apiKey',
  '*.apiKey',
  'privateKey',
  '*.privateKey',
  'authorization',
  '*.authorization',
  'headers.authorization',
  '*.headers.authorization',
  'cookie',
  '*.cookie',
  'headers.cookie',
  '*.headers.cookie',
  'set-cookie',
  '*.set-cookie',
]

export function resolveLogLevel(): string {
  if (process.env.SCALE_LOG_LEVEL) return process.env.SCALE_LOG_LEVEL
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return 'silent'
  if (process.argv.includes('--json')) return 'silent'
  return 'warn'
}

export function shouldUsePrettyTransport(level: string = resolveLogLevel()): boolean {
  if (level === 'silent') return false
  if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test') return false
  if (process.env.VITEST) return false
  if (process.env.CI && process.env.CI !== '0' && process.env.CI !== 'false') return false
  if (process.env.SCALE_STANDALONE_BUNDLE === '1' || process.env.SCALE_LOG_PLAIN === '1') return false
  return true
}

const resolvedLogLevel = resolveLogLevel()
const usePrettyTransport = shouldUsePrettyTransport(resolvedLogLevel)

export const logger = pino(
  {
    level: resolvedLogLevel,
    redact: {
      paths: SENSITIVE_LOG_PATHS,
      censor: '[REDACTED]',
    },
    ...(usePrettyTransport
      ? {
          transport: {
            target: 'pino-pretty',
            options: { colorize: true, translateTime: 'HH:MM:ss.l' },
          },
        }
      : {}),
  },
  usePrettyTransport ? undefined : pino.destination(2),
)

export type Logger = typeof logger
