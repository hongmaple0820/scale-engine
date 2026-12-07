#!/usr/bin/env node
// SCALE Engine — Antigravity / Claude Hook Standalone Entrypoint
// 读取 stdin JSON，运行 CraftsmanshipGate 并向 stdout 输出标准 JSON。任何未捕获异常均 fail-open 输出 {}，避免卡死会话。

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  runCraftsmanshipHook,
  type CraftsmanshipEvent,
  type CraftsmanshipHookPayload,
} from '../shield/CraftsmanshipGate.js'

function parseArgs(argv: string[]): { event: CraftsmanshipEvent; claude: boolean } {
  let event: CraftsmanshipEvent = 'PreToolUse'
  let claude = false
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--event' && argv[i + 1]) {
      const candidate = argv[i + 1] as CraftsmanshipEvent
      if (['SessionStart', 'PreToolUse', 'PostToolUse', 'PreInvocation', 'Stop'].includes(candidate)) {
        event = candidate
      }
      i += 1
    } else if (argv[i] === '--claude') {
      claude = true
    }
  }
  return { event, claude }
}

function readStdinSync(): string {
  try {
    return readFileSync(0, 'utf-8')
  } catch {
    return ''
  }
}

function main(): void {
  const { event, claude } = parseArgs(process.argv.slice(2))
  const raw = readStdinSync().trim()
  let payload: CraftsmanshipHookPayload = {}
  if (raw) {
    try {
      payload = JSON.parse(raw) as CraftsmanshipHookPayload
    } catch {
      payload = {}
    }
  }
  const result = runCraftsmanshipHook(event, payload, { claudeStyle: claude })
  process.stdout.write(JSON.stringify(result))
}

try {
  main()
} catch (error) {
  try {
    const logDir = join(homedir(), '.scale', 'hook-state')
    mkdirSync(logDir, { recursive: true })
    appendFileSync(
      join(logDir, 'hook-errors.log'),
      `[${new Date().toISOString()}] ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
      'utf-8',
    )
  } catch {
    // ignore logging failure
  }
  const { event, claude } = parseArgs(process.argv.slice(2))
  process.stdout.write(event === 'PreToolUse' && !claude ? '{"decision":"allow"}' : '{}')
}
