import { describe, it, expect, afterEach } from 'vitest'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { auditSessionTokens, renderSessionTokenAudit } from '../../src/runtime/SessionTokenAuditor.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('SessionTokenAuditor', () => {
  it('scans Claude Code, Codex, and SCALE ledger metadata without leaking prompts and detects >=200k snowball', () => {
    const base = makeTempDir('scale-token-audit-')
    const claudeDir = join(base, 'claude', 'projA')
    const codexDir = join(base, 'codex', '2026', '12')
    const scaleUsage = join(base, 'scale', 'usage.jsonl')
    mkdirSync(claudeDir, { recursive: true })
    mkdirSync(codexDir, { recursive: true })
    mkdirSync(join(base, 'scale'), { recursive: true })

    const nowMs = Date.parse('2026-12-15T12:00:00.000Z')
    const recentIso = '2026-12-15T11:00:00.000Z'
    const staleIso = '2026-12-10T11:00:00.000Z'

    writeFileSync(
      join(claudeDir, 'session-1.jsonl'),
      [
        JSON.stringify({
          timestamp: recentIso,
          message: {
            model: 'claude-sonnet-4',
            content: 'TOP_SECRET_PROMPT_SHOULD_NEVER_APPEAR',
            usage: {
              input_tokens: 15000,
              output_tokens: 1200,
              cache_read_input_tokens: 195000,
              cache_creation_input_tokens: 5000,
            },
          },
        }),
        'not-valid-json-line',
        JSON.stringify({
          timestamp: staleIso,
          message: {
            model: 'claude-sonnet-4',
            usage: { input_tokens: 999999, output_tokens: 100 },
          },
        }),
      ].join('\n'),
    )

    writeFileSync(
      join(codexDir, 'rollout-1.jsonl'),
      JSON.stringify({
        timestamp: recentIso,
        payload: {
          info: {
            model: 'gpt-5-codex',
            last_token_usage: {
              input_tokens: 4000,
              output_tokens: 500,
              cached_input_tokens: 6000,
            },
          },
        },
      }),
    )

    writeFileSync(
      scaleUsage,
      JSON.stringify({
        timestamp: recentIso,
        provider: 'anthropic',
        model: 'gemini-4-neon',
        inputTokens: 2000,
        outputTokens: 300,
        cacheReadInputTokens: 1000,
      }),
    )

    const report = auditSessionTokens({
      hours: 48,
      contextWarnK: 200,
      nowMs,
      roots: {
        claudeProjectsDir: join(base, 'claude'),
        codexSessionsDir: join(base, 'codex'),
        scaleUsageFile: scaleUsage,
      },
    })

    expect(report.totalCalls).toBe(3)
    expect(report.byHarness.map(h => h.harness).sort()).toEqual(['claude-code', 'codex', 'scale-ledger'])
    expect(report.highContextCalls).toBe(1)
    expect(report.highContextCallPct).toBeCloseTo(33.3, 1)
    expect(report.recommendations.some(r => r.includes('>= 200k context'))).toBe(true)

    const serialized = JSON.stringify(report) + '\n' + renderSessionTokenAudit(report)
    expect(serialized).not.toContain('TOP_SECRET_PROMPT_SHOULD_NEVER_APPEAR')
  })
})
