import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { RuntimeEvidenceLedger } from '../../runtime/RuntimeEvidenceLedger.js'
import { auditRepoRules } from '../../prompts/RulesAuditor.js'
import type { DashboardRouteContext } from './types.js'

const WHITELISTED_VERIFY_PROFILES: Record<string, { cmd: string; args: string[]; label: string }> = {
  typecheck: { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'typecheck'], label: 'TypeScript Typecheck' },
  lint: { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'lint', '--', '--quiet'], label: 'ESLint' },
  'docs-health': { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'docs:health'], label: 'Docs Health Gate' },
  'learning-health': { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', 'learning:health'], label: 'Learning Health Gate' },
  'test-prompts': { cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx', args: ['vitest', 'run', 'tests/prompts', '--reporter=dot'], label: 'Prompt Tests' },
}

async function runCommandAsync(cmd: string, args: string[], cwd: string, timeoutMs = 60_000): Promise<{
  exitCode: number
  durationMs: number
  stdout: string
  stderr: string
}> {
  const startedAt = Date.now()
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    const child = spawn(cmd, args, {
      cwd,
      shell: process.platform === 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
    }, timeoutMs)
    child.stdout?.on('data', chunk => {
      if (stdout.length < 16000) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', chunk => {
      if (stderr.length < 8000) stderr += chunk.toString('utf8')
    })
    child.on('error', err => {
      clearTimeout(timer)
      resolve({ exitCode: 1, durationMs: Date.now() - startedAt, stdout, stderr: `${stderr}\n${err.message}` })
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ exitCode: code ?? 1, durationMs: Date.now() - startedAt, stdout, stderr })
    })
  })
}

export function registerEvidenceRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  app.get('/api/evidence/summary', (c) => {
    const ledger = new RuntimeEvidenceLedger({
      projectDir: ctx.getProjectDir(),
      scaleDir: ctx.getScaleDir(),
    })
    const records = ledger.list ? ledger.list().slice(0, 50) : []
    const passed = records.filter(r => r.status === 'passed').length
    const failed = records.filter(r => r.status === 'failed').length
    return c.json({
      ok: true,
      project: ctx.getCurrentProject(),
      total: records.length,
      passed,
      failed,
      records,
    })
  })

  app.post('/api/evidence/verify', async (c) => {
    const body = await c.req.json<Record<string, unknown>>().catch((): Record<string, unknown> => ({}))
    const profileKey = String(body.profile ?? 'rules-audit').trim()

    if (profileKey === 'rules-audit') {
      const report = auditRepoRules(ctx.getProjectDir())
      return c.json({
        ok: report.withinBudget,
        profile: 'rules-audit',
        exitCode: report.withinBudget ? 0 : 1,
        durationMs: 1,
        stdout: JSON.stringify(report, null, 2),
        stderr: '',
      })
    }

    const spec = WHITELISTED_VERIFY_PROFILES[profileKey]
    if (!spec) {
      return c.json({
        error: `Unknown verification profile "${profileKey}". Allowed: rules-audit, ${Object.keys(WHITELISTED_VERIFY_PROFILES).join(', ')}`,
      }, 400)
    }

    const result = await runCommandAsync(spec.cmd, spec.args, ctx.getProjectDir())
    return c.json({
      ok: result.exitCode === 0,
      profile: profileKey,
      label: spec.label,
      ...result,
    })
  })

  app.get('/api/evidence/golden', (c) => {
    const goldenPath = join(ctx.getProjectDir(), 'evals', 'golden', 'artifact-contracts.json')
    if (!existsSync(goldenPath)) {
      return c.json({ ok: true, available: false, contracts: [] })
    }
    try {
      const parsed = JSON.parse(readFileSync(goldenPath, 'utf-8')) as unknown
      return c.json({ ok: true, available: true, golden: parsed })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 500)
    }
  })

  app.get('/api/evidence/screenshots', (c) => {
    const dir = join(ctx.getScaleDir(), 'evidence')
    if (!existsSync(dir)) return c.json({ ok: true, files: [] })
    const files = readdirSync(dir)
      .filter(f => /\.(png|jpg|jpeg|webp)$/i.test(f))
      .slice(0, 30)
    return c.json({ ok: true, files })
  })
}
