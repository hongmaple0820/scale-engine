import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { runSafeCommand, type SafeCommandResult } from '../tools/SafeCommandRunner.js'

export type PrecheckAction =
  | 'changed'
  | 'unchanged'
  | 'remind'
  | 'alert-error'
  | 'skip-error-cooldown'

export interface PrecheckState {
  lastHash: string | null
  lastErrorHash: string | null
  lastChangedAtMs: number
  lastRemindedAtMs: number
  lastRunAtMs: number
  lastErrorAtMs: number | null
  lastExitCode: number
  consecutiveUnchanged: number
}

export interface StableHashPrecheckOptions {
  command: string
  stateFile: string
  cwd?: string
  cooldownSec?: number
  remindSec?: number
  timeoutMs?: number
  nowMs?: number
  allowShell?: boolean
  runner?: (command: string, options: { cwd: string; timeoutMs: number; allowShell?: boolean }) => Promise<SafeCommandResult>
}

export interface StableHashPrecheckResult {
  action: PrecheckAction
  exitCode: 0 | 1 | 10
  shouldWakeAgent: boolean
  probeExitCode: number
  stableHash: string
  stateFile: string
  consecutiveUnchanged: number
  reason: string
}

export function normalizeVolatileOutput(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\b/g, '<TS>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\b(ts|timestamp|time|epoch|updatedAt|checkedAt)\s*([=:])\s*\d{10,13}\b/gi, '$1$2<EPOCH>')
    .replace(/\b\d+(?:\.\d+)?\s*(?:ms|s)\b/g, '<DUR>')
    .split('\n')
    .map(line => line.trimEnd())
    .join('\n')
    .trim()
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function loadState(statePath: string): PrecheckState | null {
  if (!existsSync(statePath)) return null
  try {
    const parsed = JSON.parse(readFileSync(statePath, 'utf-8')) as Partial<PrecheckState>
    if (typeof parsed !== 'object' || parsed === null) return null
    return {
      lastHash: typeof parsed.lastHash === 'string' ? parsed.lastHash : null,
      lastErrorHash: typeof parsed.lastErrorHash === 'string' ? parsed.lastErrorHash : null,
      lastChangedAtMs: typeof parsed.lastChangedAtMs === 'number' ? parsed.lastChangedAtMs : 0,
      lastRemindedAtMs: typeof parsed.lastRemindedAtMs === 'number' ? parsed.lastRemindedAtMs : 0,
      lastRunAtMs: typeof parsed.lastRunAtMs === 'number' ? parsed.lastRunAtMs : 0,
      lastErrorAtMs: typeof parsed.lastErrorAtMs === 'number' ? parsed.lastErrorAtMs : null,
      lastExitCode: typeof parsed.lastExitCode === 'number' ? parsed.lastExitCode : 0,
      consecutiveUnchanged: typeof parsed.consecutiveUnchanged === 'number' ? parsed.consecutiveUnchanged : 0,
    }
  } catch {
    return null
  }
}

function saveState(statePath: string, state: PrecheckState): void {
  mkdirSync(dirname(statePath), { recursive: true })
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8')
}

export async function runStableHashPrecheck(
  options: StableHashPrecheckOptions,
): Promise<StableHashPrecheckResult> {
  const cwd = resolve(options.cwd ?? process.cwd())
  const statePath = resolve(cwd, options.stateFile)
  const cooldownMs = Math.max(0, options.cooldownSec ?? 7200) * 1000
  const remindMs = Math.max(60, options.remindSec ?? 86400) * 1000
  const timeoutMs = Math.max(1000, options.timeoutMs ?? 30_000)
  const nowMs = options.nowMs ?? Date.now()

  const run = options.runner ?? (async (cmd, opts) =>
    runSafeCommand(cmd, { cwd: opts.cwd, timeout: opts.timeoutMs, allowShell: opts.allowShell })
  )

  const probeResult = await run(options.command, { cwd, timeoutMs, allowShell: options.allowShell })
  const combined = `${probeResult.stdout}\n${probeResult.stderr}`.trim()
  const normalized = normalizeVolatileOutput(combined)
  const stableHash = sha256(`${probeResult.exitCode}\n${normalized}`)
  const prev = loadState(statePath)

  if (probeResult.exitCode !== 0) {
    const sameError = prev?.lastErrorHash === stableHash
    const withinCooldown = prev?.lastErrorAtMs !== null && prev?.lastErrorAtMs !== undefined &&
      (nowMs - prev.lastErrorAtMs) < cooldownMs

    if (sameError && withinCooldown) {
      const nextState: PrecheckState = {
        ...(prev!),
        lastRunAtMs: nowMs,
        lastExitCode: probeResult.exitCode,
      }
      saveState(statePath, nextState)
      return {
        action: 'skip-error-cooldown',
        exitCode: 10,
        shouldWakeAgent: false,
        probeExitCode: probeResult.exitCode,
        stableHash,
        stateFile: statePath.replace(/\\/g, '/'),
        consecutiveUnchanged: nextState.consecutiveUnchanged,
        reason: `Identical probe error suppressed within ${Math.round(cooldownMs / 1000)}s cooldown.`,
      }
    }

    const nextState: PrecheckState = {
      lastHash: prev?.lastHash ?? null,
      lastErrorHash: stableHash,
      lastChangedAtMs: prev?.lastChangedAtMs ?? nowMs,
      lastRemindedAtMs: prev?.lastRemindedAtMs ?? nowMs,
      lastRunAtMs: nowMs,
      lastErrorAtMs: nowMs,
      lastExitCode: probeResult.exitCode,
      consecutiveUnchanged: prev?.consecutiveUnchanged ?? 0,
    }
    saveState(statePath, nextState)
    return {
      action: 'alert-error',
      exitCode: 1,
      shouldWakeAgent: true,
      probeExitCode: probeResult.exitCode,
      stableHash,
      stateFile: statePath.replace(/\\/g, '/'),
      consecutiveUnchanged: nextState.consecutiveUnchanged,
      reason: `Probe failed (exit=${probeResult.exitCode}); waking agent to handle new or expired-cooldown error.`,
    }
  }

  if (!prev || prev.lastHash !== stableHash) {
    const nextState: PrecheckState = {
      lastHash: stableHash,
      lastErrorHash: null,
      lastChangedAtMs: nowMs,
      lastRemindedAtMs: nowMs,
      lastRunAtMs: nowMs,
      lastErrorAtMs: null,
      lastExitCode: 0,
      consecutiveUnchanged: 0,
    }
    saveState(statePath, nextState)
    return {
      action: 'changed',
      exitCode: 0,
      shouldWakeAgent: true,
      probeExitCode: 0,
      stableHash,
      stateFile: statePath.replace(/\\/g, '/'),
      consecutiveUnchanged: 0,
      reason: prev ? 'Stable probe state changed; waking agent.' : 'Initial baseline recorded; waking agent.',
    }
  }

  const sinceReminderMs = nowMs - prev.lastRemindedAtMs
  if (sinceReminderMs >= remindMs) {
    const nextState: PrecheckState = {
      ...prev,
      lastErrorHash: null,
      lastErrorAtMs: null,
      lastRemindedAtMs: nowMs,
      lastRunAtMs: nowMs,
      lastExitCode: 0,
      consecutiveUnchanged: prev.consecutiveUnchanged + 1,
    }
    saveState(statePath, nextState)
    return {
      action: 'remind',
      exitCode: 0,
      shouldWakeAgent: true,
      probeExitCode: 0,
      stableHash,
      stateFile: statePath.replace(/\\/g, '/'),
      consecutiveUnchanged: nextState.consecutiveUnchanged,
      reason: `State unchanged but ${Math.round(remindMs / 1000)}s reminder interval elapsed; waking agent.`,
    }
  }

  const nextState: PrecheckState = {
    ...prev,
    lastErrorHash: null,
    lastErrorAtMs: null,
    lastRunAtMs: nowMs,
    lastExitCode: 0,
    consecutiveUnchanged: prev.consecutiveUnchanged + 1,
  }
  saveState(statePath, nextState)
  return {
    action: 'unchanged',
    exitCode: 10,
    shouldWakeAgent: false,
    probeExitCode: 0,
    stableHash,
    stateFile: statePath.replace(/\\/g, '/'),
    consecutiveUnchanged: nextState.consecutiveUnchanged,
    reason: 'Probe state unchanged (0-token skip, exit 10).',
  }
}
