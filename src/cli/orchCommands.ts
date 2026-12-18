import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineCommand } from 'citty'
import { OrchestratorDaemon } from '../orchestrator/OrchestratorDaemon.js'
import { PolicyLoader } from '../orchestrator/PolicyLoader.js'
import { runStableHashPrecheck } from '../orchestrator/StableHashPrecheck.js'
import {
  auditRepoGovernanceContract,
  auditSwarmContract,
  formatSwarmContractReport,
  type CombinedOrchAuditReport,
  type SwarmContractSpec,
} from '../orchestrator/SwarmContractAudit.js'
import { logger } from '../core/logger.js'

// ---------------------------------------------------------------------------
// scale orch start
// ---------------------------------------------------------------------------

export const orchStartCommand = defineCommand({
  meta: {
    name: 'start',
    description: 'Start the SCALE Orchestrator daemon for autonomous issue processing',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    foreground: { type: 'boolean', default: false, description: 'Run in foreground (blocking)' },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const daemon = new OrchestratorDaemon(projectDir)

    console.log('SCALE Orchestrator — Starting daemon\n')

    const result = await daemon.start()
    if (!result.success) {
      console.log(`  ${result.reason ?? 'Failed to start'}`)
      return
    }

    console.log(`  PID: ${result.pid}`)
    console.log(`  Config: SCALE_POLICY.md`)
    console.log(`  Poll interval: 30s`)
    console.log(`  Max parallel: 3`)
    console.log()

    if (args.foreground) {
      console.log('  Running in foreground. Press Ctrl+C to stop.\n')
      // Keep alive in foreground
      await new Promise(() => {}) // never resolve — wait for SIGINT
    } else {
      console.log('  Daemon running in background.')
      console.log('  Use: scale orch status | scale orch stop | scale orch log\n')
    }
  },
})

// ---------------------------------------------------------------------------
// scale orch stop
// ---------------------------------------------------------------------------

export const orchStopCommand = defineCommand({
  meta: {
    name: 'stop',
    description: 'Stop the SCALE Orchestrator daemon gracefully',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const daemon = new OrchestratorDaemon(projectDir)

    console.log('Stopping SCALE Orchestrator...')
    const result = await daemon.stop()
    console.log(result.success ? '  Daemon stopped' : '  Daemon was not running')
  },
})

// ---------------------------------------------------------------------------
// scale orch status
// ---------------------------------------------------------------------------

export const orchStatusCommand = defineCommand({
  meta: {
    name: 'status',
    description: 'Show SCALE Orchestrator daemon status and active workspaces',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const daemon = new OrchestratorDaemon(projectDir)
    const status = daemon.status()

    if (args.json) {
      console.log(JSON.stringify(status, null, 2))
      return
    }

    console.log('SCALE Orchestrator Status\n')
    console.log(`  Running:    ${status.running ? '✅ Yes' : '❌ No'}`)
    if (status.pid) console.log(`  PID:        ${status.pid}`)
    if (status.startedAt) console.log(`  Started:    ${status.startedAt}`)
    if (status.uptime) console.log(`  Uptime:     ${Math.round(status.uptime / 60000)} minutes`)
    console.log(`  Policy:     ${status.policyPath} (hash: ${status.policyHash})`)
    console.log(`  Workspaces: ${status.activeWorkspaces} active`)
    console.log(`  Dispatched: ${status.totalDispatched} total`)

    if (status.activeIssues.length > 0) {
      console.log('\n  Active issues:')
      for (const id of status.activeIssues) {
        console.log(`    → #${id}`)
      }
    }

    console.log()
  },
})

// ---------------------------------------------------------------------------
// scale orch log
// ---------------------------------------------------------------------------

export const orchLogCommand = defineCommand({
  meta: {
    name: 'log',
    description: 'Show recent SCALE Orchestrator daemon log entries',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    lines: { type: 'string', default: '50', description: 'Number of recent log lines' },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const daemon = new OrchestratorDaemon(projectDir)
    const lines = parseInt(String(args.lines ?? 50), 10) || 50

    console.log('SCALE Orchestrator Log\n')
    console.log(daemon.readLog(lines))
    console.log()
  },
})

export const orchPrecheckCommand = defineCommand({
  meta: {
    name: 'precheck',
    description: '0-token stable-hash gate for recurring probes (exit 10 when unchanged, 0 to wake agent)',
  },
  args: {
    cmd: { type: 'string', required: true, description: 'Deterministic probe command to run' },
    'state-file': { type: 'string', required: true, description: 'Path to persistent hash state JSON' },
    dir: { type: 'string', default: process.cwd(), description: 'Working directory' },
    'cooldown-sec': { type: 'string', default: '7200', description: 'Error suppression cooldown in seconds' },
    'remind-sec': { type: 'string', default: '86400', description: 'Periodic reminder interval in seconds' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const result = await runStableHashPrecheck({
      command: String(args.cmd),
      stateFile: String(args['state-file']),
      cwd: String(args.dir ?? process.cwd()),
      cooldownSec: Number.parseInt(String(args['cooldown-sec'] ?? '7200'), 10) || 7200,
      remindSec: Number.parseInt(String(args['remind-sec'] ?? '86400'), 10) || 86400,
    })

    if (args.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      console.log(`[orch precheck] action=${result.action} wake=${result.shouldWakeAgent} exit=${result.exitCode} — ${result.reason}`)
    }
    process.exitCode = result.exitCode
  },
})

// ---------------------------------------------------------------------------
// scale orch audit
// ---------------------------------------------------------------------------

export const orchAuditCommand = defineCommand({
  meta: {
    name: 'audit',
    description: 'Audit repository governance and Anti-MAST multi-agent swarm contracts',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    contract: { type: 'string', description: 'Optional path to swarm contract JSON file' },
    'max-tokens': { type: 'string', default: '1500', description: 'Max always-on token budget' },
    strict: { type: 'boolean', default: false, description: 'Treat warnings as errors' },
    json: { type: 'boolean', default: false, description: 'Output JSON report' },
  },
  async run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const parsedMaxTokens = Number.parseInt(String(args['max-tokens'] ?? '1500'), 10)
    const maxTokens = Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0 ? parsedMaxTokens : 1500
    const strict = Boolean(args.strict)

    const repoReport = auditRepoGovernanceContract(projectDir, { maxTokens, strict })
    const contractArg = typeof args.contract === 'string' && args.contract.trim().length > 0
      ? args.contract.trim()
      : undefined

    if (!contractArg) {
      if (args.json) {
        console.log(JSON.stringify(repoReport, null, 2))
      } else {
        console.log(formatSwarmContractReport(repoReport))
      }
      process.exitCode = repoReport.ok ? 0 : 1
      return
    }

    const contractPath = resolve(projectDir, contractArg)
    let swarmReport
    if (!existsSync(contractPath)) {
      swarmReport = {
        ok: false,
        strict,
        laneCount: 0,
        handoffCount: 0,
        findings: [
          {
            ruleId: 'contract-file-readable',
            severity: 'error' as const,
            file: contractPath,
            message: `Swarm contract file not found: ${contractPath}`,
          },
        ],
        errors: 1,
        warnings: 0,
      }
    } else {
      try {
        const parsed = JSON.parse(readFileSync(contractPath, 'utf-8')) as SwarmContractSpec
        swarmReport = auditSwarmContract(parsed, { strict })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        swarmReport = {
          ok: false,
          strict,
          laneCount: 0,
          handoffCount: 0,
          findings: [
            {
              ruleId: 'contract-file-readable',
              severity: 'error' as const,
              file: contractPath,
              message: `Invalid swarm contract JSON: ${message}`,
            },
          ],
          errors: 1,
          warnings: 0,
        }
      }
    }

    const combined: CombinedOrchAuditReport = {
      ok: repoReport.ok && swarmReport.ok,
      projectDir,
      strict,
      repo: repoReport,
      swarm: swarmReport,
    }

    if (args.json) {
      console.log(JSON.stringify(combined, null, 2))
    } else {
      console.log(formatSwarmContractReport(combined))
    }
    process.exitCode = combined.ok ? 0 : 1
  },
})

// ---------------------------------------------------------------------------
// scale orch (parent)
// ---------------------------------------------------------------------------

export const orchCommand = defineCommand({
  meta: {
    name: 'orch',
    description: 'SCALE Orchestrator — Declarative daemon-based orchestration',
  },
  subCommands: {
    start: orchStartCommand,
    stop: orchStopCommand,
    status: orchStatusCommand,
    log: orchLogCommand,
    precheck: orchPrecheckCommand,
    audit: orchAuditCommand,
  },
})
