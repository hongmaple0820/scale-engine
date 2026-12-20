import { defineCommand } from 'citty'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { UserFlow } from '../capabilities/BrowserQACapability.js'
import { BrowserDaemon } from '../qa/BrowserDaemon.js'
import { auditE2eAciDirectory, formatE2eAciReport } from '../qa/E2eAciAudit.js'
import {
  createFailureEvidenceBundle,
  validateFailureEvidenceBundle,
  type FailureEvidencePlatform,
} from '../qa/FailureEvidenceBundle.js'
import {
  auditReplayCache,
  detectTesterArmyE2eRuntime,
  pruneReplayCache,
  scaffoldHybridE2eSpec,
} from '../qa/HybridE2eReplay.js'
import { diagnoseOsControlReadiness } from '../capabilities/OsPlatformProfile.js'
import { logger } from '../core/logger.js'

function isBoolFlag(value: unknown): boolean {
  return value === true || value === 'true' || value === '1'
}

function writeLine(text: string): void {
  process.stdout.write(`${text}\n`)
}

async function loadQAEngine() {
  const { BrowserQACapability } = await import('../capabilities/BrowserQACapability.js')
  const { EventBus } = await import('../core/eventBus.js')
  const eventBus = new EventBus()
  return new BrowserQACapability(eventBus)
}

export const qaE2eCommand = defineCommand({
  meta: { name: 'e2e', description: 'Run browser E2E test flow' },
  args: {
    url: { type: 'string', description: 'Base URL (default: http://localhost:3000)' },
    flow: { type: 'string', description: 'Flow file path (.scale/qa/flows/*.json)' },
    'save-domain-skill': { type: 'boolean', description: 'Save successful selectors as domain skill' },
  },
  async run({ args }) {
    const baseUrl = (args.url as string) ?? 'http://localhost:3000'
    const flowDir = join(process.cwd(), '.scale', 'qa', 'flows')
    const flowPath = (args.flow as string) ?? join(flowDir, 'default.json')

    const engine = await loadQAEngine()
    let flow: UserFlow

    if (existsSync(flowPath)) {
      flow = JSON.parse(readFileSync(flowPath, 'utf-8')) as UserFlow
    } else {
      // Generate a default quick-smoke flow
      flow = {
        name: 'Quick Smoke',
        steps: [
          { action: 'navigate', value: baseUrl },
          { action: 'wait', target: 'body' },
          { action: 'screenshot' },
        ],
      }
      if (!existsSync(flowDir)) mkdirSync(flowDir, { recursive: true })
    }

    // Try Playwright direct mode first
    const report = await engine.runWithPlaywright(flow)
    writeLine(JSON.stringify(report, null, 2))
    logger.info({ passed: report.passed, steps: report.steps?.length ?? 0 }, 'QA E2E complete')
  },
})

export const qaDaemonCommand = defineCommand({
  meta: { name: 'daemon', description: 'Manage persistent browser daemon' },
  args: {
    action: { type: 'positional', required: true, description: 'start|stop|status' },
  },
  async run({ args }) {
    const daemon = new BrowserDaemon()
    const action = args.action as string

    switch (action) {
      case 'start': {
        const r = await daemon.start()
        writeLine(`Daemon started (PID ${r.pid})`)
        // Keep alive
        process.on('SIGINT', () => { void daemon.stop(); process.exit(0) })
        process.on('SIGTERM', () => { void daemon.stop(); process.exit(0) })
        break
      }
      case 'stop': {
        await daemon.stop()
        writeLine('Daemon stopped')
        break
      }
      case 'status': {
        const s = daemon.status()
        writeLine(s.running ? `Running (PID ${s.pid})` : 'Not running')
        break
      }
      default:
        writeLine('Usage: scale qa daemon <start|stop|status>')
    }
  },
})

export const qaAuditCommand = defineCommand({
  meta: { name: 'audit', description: 'Audit E2E, Playwright, and CUA scripts against ACI quality gates' },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Directory to audit (default: cwd)' },
    strict: { type: 'boolean', default: false, description: 'Fail on warnings as well as errors' },
    'allow-empty': { type: 'boolean', default: false, description: 'Pass when no E2E/ACI scripts are found' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  run({ args }) {
    const targetDir = resolve(String(args.dir ?? process.cwd()))
    const strict = isBoolFlag(args.strict)
    const allowEmpty = isBoolFlag(args['allow-empty'])
    const jsonMode = isBoolFlag(args.json)

    const report = auditE2eAciDirectory(targetDir, { strict, allowEmpty })
    if (jsonMode) {
      writeLine(JSON.stringify(report, null, 2))
    } else {
      writeLine(formatE2eAciReport(report))
    }
    process.exitCode = report.ok ? 0 : 1
  },
})

const VALID_PLATFORMS = new Set<FailureEvidencePlatform>(['browser', 'win32', 'darwin', 'linux'])

export const qaEvidenceCommand = defineCommand({
  meta: { name: 'evidence', description: 'Scaffold or validate a QA failure evidence bundle' },
  args: {
    validate: { type: 'string', description: 'Validate an existing failure evidence bundle directory' },
    scaffold: { type: 'string', description: 'Scaffold a new failure evidence bundle directory' },
    target: { type: 'string', default: 'http://localhost:3000', description: 'Target URL or app identifier (for --scaffold)' },
    step: { type: 'string', default: 'unknown-step', description: 'Failed step name (for --scaffold)' },
    error: { type: 'string', default: 'QA check failed', description: 'Failure error message (for --scaffold)' },
    platform: { type: 'string', default: 'browser', description: 'Platform: browser|win32|darwin|linux (for --scaffold)' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  run({ args }) {
    const jsonMode = isBoolFlag(args.json)
    const validateDir = typeof args.validate === 'string' && args.validate.trim().length > 0
      ? args.validate.trim()
      : undefined
    const scaffoldDir = typeof args.scaffold === 'string' && args.scaffold.trim().length > 0
      ? args.scaffold.trim()
      : undefined

    if (validateDir && scaffoldDir) {
      const msg = 'Specify either --validate <bundleDir> or --scaffold <outputDir>, not both.'
      writeLine(jsonMode ? JSON.stringify({ ok: false, error: msg }, null, 2) : msg)
      process.exitCode = 1
      return
    }

    if (validateDir) {
      const result = validateFailureEvidenceBundle(validateDir)
      if (jsonMode) {
        writeLine(JSON.stringify(result, null, 2))
      } else {
        writeLine(`Evidence Bundle Validation: ${result.ok ? 'PASS' : 'FAIL'} (${result.bundleDir})`)
        for (const err of result.errors) writeLine(`  [ERROR] ${err}`)
        for (const warn of result.warnings) writeLine(`  [WARN] ${warn}`)
      }
      process.exitCode = result.ok ? 0 : 1
      return
    }

    if (scaffoldDir) {
      const rawPlatform = String(args.platform ?? 'browser').trim()
      if (!VALID_PLATFORMS.has(rawPlatform as FailureEvidencePlatform)) {
        const msg = `Invalid --platform "${rawPlatform}". Expected one of: browser, win32, darwin, linux.`
        writeLine(jsonMode ? JSON.stringify({ ok: false, error: msg }, null, 2) : msg)
        process.exitCode = 1
        return
      }
      const bundle = createFailureEvidenceBundle(scaffoldDir, {
        target: String(args.target ?? 'http://localhost:3000'),
        failedStep: String(args.step ?? 'unknown-step'),
        error: String(args.error ?? 'QA check failed'),
        platform: rawPlatform as FailureEvidencePlatform,
      })
      const payload = { ok: true, ...bundle }
      if (jsonMode) {
        writeLine(JSON.stringify(payload, null, 2))
      } else {
        writeLine(`Evidence bundle scaffolded at ${bundle.bundleDir}`)
        writeLine(`Manifest: ${bundle.manifestPath}`)
      }
      process.exitCode = 0
      return
    }

    const usage = 'Usage: scale qa evidence --validate <bundleDir> | --scaffold <outputDir> [--target <url>] [--step <name>] [--error <msg>] [--platform <browser|win32|darwin|linux>] [--json]'
    writeLine(jsonMode ? JSON.stringify({ ok: false, error: usage }, null, 2) : usage)
    process.exitCode = 1
  },
})

export const qaHybridCommand = defineCommand({
  meta: {
    name: 'hybrid',
    description: 'Hybrid AI E2E (TesterArmy e2e + SCALE record-and-replay) runtime check, cache audit & scaffolding',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project root directory (default: cwd)' },
    scaffold: { type: 'string', description: 'Output directory to scaffold a hybrid AI + deterministic E2E spec' },
    engine: { type: 'string', default: 'scale-replay', description: 'Spec engine template: web|mobile|scale-replay' },
    flow: { type: 'string', default: 'workspace-upgrade', description: 'Flow name for --scaffold' },
    url: { type: 'string', default: '/settings/billing', description: 'Entry URL/path for --scaffold' },
    'audit-cache': { type: 'boolean', default: false, description: 'Audit .scale/qa/replay-cache/ hit/heal telemetry' },
    'prune-cache': { type: 'boolean', default: false, description: 'Clear cached replay traces under .scale/qa/replay-cache/' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const jsonMode = isBoolFlag(args.json)

    if (isBoolFlag(args['prune-cache'])) {
      const pruned = pruneReplayCache(projectDir)
      writeLine(jsonMode ? JSON.stringify({ ok: true, ...pruned }, null, 2) : `Pruned ${pruned.removedFiles} replay cache file(s) from ${pruned.cacheDir}`)
      return
    }

    if (typeof args.scaffold === 'string' && args.scaffold.trim()) {
      const rawEngine = String(args.engine ?? 'scale-replay').trim().toLowerCase()
      const engine = rawEngine === 'web' || rawEngine === 'mobile' ? rawEngine : 'scale-replay'
      const created = scaffoldHybridE2eSpec({
        outputDir: resolve(projectDir, args.scaffold.trim()),
        engine,
        flowName: String(args.flow ?? 'workspace-upgrade'),
        entryUrl: String(args.url ?? '/settings/billing'),
      })
      writeLine(jsonMode ? JSON.stringify({ ok: true, filePath: created.filePath, engine: created.engine }, null, 2) : `Scaffolded hybrid E2E spec (${created.engine}): ${created.filePath}`)
      return
    }

    if (isBoolFlag(args['audit-cache'])) {
      const summary = auditReplayCache(projectDir)
      writeLine(jsonMode ? JSON.stringify({ ok: true, ...summary }, null, 2) : `Replay Cache (${summary.cacheDir}): ${summary.flowFiles} flow(s), ${summary.totalCachedSteps} cached step(s), ${summary.totalHits} replay hit(s), ${summary.totalHeals} self-heal(s), ${summary.staleCount} stale`)
      return
    }

    const status = detectTesterArmyE2eRuntime({ projectDir })
    if (jsonMode) {
      writeLine(JSON.stringify(status, null, 2))
    } else {
      writeLine(`Hybrid AI E2E Readiness (${status.hostOs}${status.isWsl ? '/WSL' : ''}, Node ${status.nodeVersion})`)
      writeLine(`  e2e CLI: ${status.e2eCliInstalled ? 'installed' : 'not installed'} | Playwright: ${status.playwrightAvailable ? 'available' : 'missing'}`)
      writeLine(`  Mobile Engines: iOS Simulator=${status.mobileEngines.iosSimulatorReady ? 'ready' : 'unavailable'}, Android ADB=${status.mobileEngines.androidAdbReady ? 'ready' : 'unavailable'}`)
      writeLine(`  Replay Cache: ${status.replayCache.flowFiles} flow(s), ${status.replayCache.totalCachedSteps} cached step(s), ${status.replayCache.totalHits} hit(s), ${status.replayCache.totalHeals} heal(s)`)
      for (const w of status.warnings) writeLine(`  [WARN] ${w}`)
      for (const r of status.recommendations) writeLine(`  [NEXT] ${r}`)
    }
  },
})

export const qaOsReadinessCommand = defineCommand({
  meta: {
    name: 'os-readiness',
    description: 'Diagnose cross-OS desktop control & workflow adaptation readiness (Windows / macOS / Linux)',
  },
  args: {
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  run({ args }) {
    const report = diagnoseOsControlReadiness()
    if (isBoolFlag(args.json)) {
      writeLine(JSON.stringify(report, null, 2))
      return
    }
    writeLine(`OS Control Readiness: ${report.ready ? 'READY' : 'NEEDS SETUP'} (${report.profile.label} / ${report.displayServer})`)
    writeLine(`  Recommended Bridge: ${report.recommendedBridge}`)
    writeLine(`  Available Backends: ${report.availableBackends.length > 0 ? report.availableBackends.join(', ') : '(none)'}`)
    for (const m of report.missingPrereqs) writeLine(`  [MISSING] ${m}`)
    for (const a of report.nextActions) writeLine(`  [NEXT] ${a}`)
  },
})

export const qaCommand = defineCommand({
  meta: { name: 'qa', description: 'Browser QA — E2E, hybrid AI replay, OS readiness, daemon management, ACI audit & evidence' },
  subCommands: {
    e2e: qaE2eCommand,
    hybrid: qaHybridCommand,
    'os-readiness': qaOsReadinessCommand,
    daemon: qaDaemonCommand,
    audit: qaAuditCommand,
    evidence: qaEvidenceCommand,
  },
})
