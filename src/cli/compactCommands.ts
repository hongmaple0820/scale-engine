import { defineCommand } from 'citty'
import { join, resolve } from 'node:path'
import { PROJECT_DIR, SCALE_DIR, isTruthyFlag } from './engineBootstrap.js'
import { runAndCompactCommand } from '../tools/CommandOutputCompressor.js'

export const compactCommand = defineCommand({
  meta: {
    name: 'compact',
    description: 'Run a command, persist raw logs to disk, and emit a <=25-line high-signal summary',
  },
  args: {
    cmd: { type: 'string', required: true, description: 'Command to execute and compress' },
    cwd: { type: 'string', default: PROJECT_DIR, description: 'Working directory' },
    'max-lines': { type: 'string', default: '25', description: 'Maximum compressed summary lines' },
    'max-chars': { type: 'string', default: '2500', description: 'Maximum compressed characters' },
    'log-dir': { type: 'string', description: 'Directory for raw uncompressed logs (default: <scaleDir>/evidence/logs)' },
    timeout: { type: 'string', default: '180000', description: 'Command timeout in ms' },
    json: { type: 'boolean', default: false, description: 'Emit structured JSON output' },
  },
  async run({ args }) {
    const cwd = resolve(String(args.cwd ?? PROJECT_DIR))
    const maxLines = Math.max(5, Number.parseInt(String(args['max-lines'] ?? '25'), 10) || 25)
    const maxChars = Math.max(300, Number.parseInt(String(args['max-chars'] ?? '2500'), 10) || 2500)
    const timeoutMs = Math.max(1000, Number.parseInt(String(args.timeout ?? '180000'), 10) || 180_000)
    const persistRawLogDir = args['log-dir']
      ? resolve(cwd, String(args['log-dir']))
      : join(resolve(cwd, SCALE_DIR), 'evidence', 'logs')

    const result = await runAndCompactCommand(String(args.cmd), {
      cwd,
      timeoutMs,
      maxLines,
      maxChars,
      preset: 'compact',
      persistRawLogDir,
    })

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log(`[compact] ${result.compression.summary} (exit=${result.exitCode}, ${result.durationMs}ms, saved=${result.compression.savedEstimatedTokens} tokens)`)
      console.log(result.compression.compressedOutput)
      if (result.compression.rawLogPath) {
        console.log(`\n[raw log] ${result.compression.rawLogPath}`)
      }
    }

    if (result.exitCode !== 0) process.exitCode = result.exitCode
  },
})
