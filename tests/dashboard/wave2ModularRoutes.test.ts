import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DashboardServer } from '../../src/dashboard/DashboardServer.js'
import { createJob } from '../../src/media/index.js'
import { evaluateSkillGate } from '../../src/skills/routing/SkillGate.js'
import { SkillExecutor } from '../../src/skills/SkillExecutor.js'
import { DEFAULT_POLICY, type OrchestratorPolicy } from '../../src/orchestrator/PolicyLoader.js'
import { MockTrackerAdapter, type TrackerIssue } from '../../src/orchestrator/TrackerAdapter.js'
import { WorkspaceManager } from '../../src/orchestrator/WorkspaceManager.js'
import { ReconciliationLoop } from '../../src/orchestrator/ReconciliationLoop.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) safeRmSync(dir)
})

describe('Wave 2: Modular DashboardServer & Execution Loop', () => {
  it('serves Prompt Studio pstack endpoints (catalog, align, reframe, sharpen, bro, arena, dispatch)', async () => {
    const projectDir = makeTempDir('scale-w2-prompts-')
    const scaleDir = join(projectDir, '.scale')
    const server = new DashboardServer({ projectDir, scaleDir })
    const app = server.getApp()

    const catalogRes = await app.request('/api/prompts/catalog')
    expect(catalogRes.status).toBe(200)
    const catalogBody = await catalogRes.json() as { templates: Array<{ id: string }> }
    expect(catalogBody.templates.length).toBeGreaterThanOrEqual(20)

    const alignRes = await app.request('/api/prompts/align', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawPrompt: '把界面做流畅一点' }),
    })
    expect(alignRes.status).toBe(200)
    const alignBody = await alignRes.json() as { result: { restatement: { goal: string }; nextQuestion: { id: string } | null } }
    expect(alignBody.result.restatement.goal).toContain('把界面做流畅一点')
    expect(alignBody.result.nextQuestion).not.toBeNull()

    const reframeRes = await app.request('/api/prompts/reframe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawPrompt: 'SQLite 查询太慢' }),
    })
    expect(reframeRes.status).toBe(200)
    const reframeBody = await reframeRes.json() as { result: { detectedDomain: string; terms: unknown[] } }
    expect(reframeBody.result.detectedDomain).toBe('database')
    expect(reframeBody.result.terms.length).toBeGreaterThanOrEqual(8)

    const sharpenRes = await app.request('/api/prompts/sharpen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rawPrompt: '用最小补丁改一下登录，顺便改样式，再改缓存，还有重构 CLI' }),
    })
    expect(sharpenRes.status).toBe(200)
    const sharpenBody = await sharpenRes.json() as { result: { sprawlDetected: boolean; antiPatchWarnings: string[] } }
    expect(sharpenBody.result.sprawlDetected).toBe(true)
    expect(sharpenBody.result.antiPatchWarnings.length).toBeGreaterThan(0)

    const broRes = await app.request('/api/prompts/bro')
    expect(broRes.status).toBe(200)
    const broBody = await broRes.json() as { summary: { decisionsNeeded: unknown[] } }
    expect(broBody.summary.decisionsNeeded.length).toBeGreaterThan(0)

    const dispatchRes = await app.request('/api/prompts/dispatch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Wave 2 Dispatch Task', prompt: 'Deliver aligned task', dispatchToSession: true, sessionId: 'default-agent' }),
    })
    expect(dispatchRes.status).toBe(201)
    const dispatchBody = await dispatchRes.json() as { ok: boolean; task: { taskId: string }; dispatchedMessage: { id: string } }
    expect(dispatchBody.ok).toBe(true)
    expect(dispatchBody.task.taskId).toBeTruthy()
    expect(dispatchBody.dispatchedMessage.id).toBeTruthy()
  })

  it('exposes Cortex endpoints (instincts, metrics, evolve, approve, promote, reject, inject-preview)', async () => {
    const projectDir = makeTempDir('scale-w2-cortex-')
    const scaleDir = join(projectDir, '.scale')
    mkdirSync(join(scaleDir, 'observations'), { recursive: true })
    const obsRows = Array.from({ length: 5 }, (_, i) => JSON.stringify({
      timestamp: new Date().toISOString(),
      sessionId: `s-${i}`,
      gateName: 'typecheck',
      gateStatus: 'FAIL',
      errorPattern: 'TS2322 type mismatch',
      filePaths: ['src/foo.ts'],
      rootCause: 'Missing interface field',
      resolution: 'Add field to DTO',
      tokensUsed: 100,
      modelUsed: 'test',
    })).join('\n') + '\n'
    writeFileSync(join(scaleDir, 'observations', '2026-12-11.jsonl'), obsRows, 'utf-8')

    const server = new DashboardServer({ projectDir, scaleDir })
    const app = server.getApp()

    const evolveRes = await app.request('/api/cortex/evolve', { method: 'POST' })
    expect(evolveRes.status).toBe(200)
    const evolveBody = await evolveRes.json() as { extractedCount: number; savedCount: number }
    expect(evolveBody.extractedCount).toBeGreaterThanOrEqual(1)
    expect(evolveBody.savedCount).toBeGreaterThanOrEqual(1)

    const listRes = await app.request('/api/cortex/instincts')
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json() as { instincts: Array<{ id: string; confidence: number }> }
    expect(listBody.instincts.length).toBeGreaterThanOrEqual(1)
    const id = listBody.instincts[0].id

    const approveRes = await app.request(`/api/cortex/instincts/${id}/approve`, { method: 'POST' })
    expect(approveRes.status).toBe(200)

    const promoteRes = await app.request(`/api/cortex/instincts/${id}/promote`, { method: 'POST' })
    expect(promoteRes.status).toBe(200)
    const promoteBody = await promoteRes.json() as { promotedRule: { id: string } }
    expect(promoteBody.promotedRule.id).toBe(`cortex-${id}`)

    const metricsRes = await app.request('/api/cortex/metrics?days=30')
    expect(metricsRes.status).toBe(200)

    const injectRes = await app.request('/api/cortex/inject-preview')
    expect(injectRes.status).toBe(200)

    const rejectRes = await app.request(`/api/cortex/instincts/${id}/reject`, { method: 'POST' })
    expect(rejectRes.status).toBe(200)
  })

  it('streams media assets with Accept-Ranges and 206 Partial Content', async () => {
    const projectDir = makeTempDir('scale-w2-media-range-')
    const { job, taskDir } = createJob({
      root: projectDir,
      projectId: 'range-demo',
      type: 'generate_image',
      imageRequest: { prompt: 'range check', size: '1024x1024', providerId: 'mock' },
      requestedBy: 'test',
      idempotencyKey: 'range-1',
    })
    const payload = Buffer.from('0123456789abcdef', 'utf-8')
    writeFileSync(join(taskDir, 'sample.png'), payload)

    const server = new DashboardServer({ projectDir, scaleDir: join(projectDir, '.scale') })
    const app = server.getApp()

    const partial = await app.request(`/api/media/assets/content?project=range-demo&taskId=${job.id}&path=sample.png`, {
      headers: { Range: 'bytes=0-3' },
    })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('accept-ranges')).toBe('bytes')
    expect(partial.headers.get('content-range')).toBe(`bytes 0-3/${payload.length}`)
    expect(await partial.text()).toBe('0123')

    const badRange = await app.request(`/api/media/assets/content?project=range-demo&taskId=${job.id}&path=sample.png`, {
      headers: { Range: 'bytes=999-1200' },
    })
    expect(badRange.status).toBe(416)
  })

  it('does not deadlock browser shell when authToken is configured, while protecting /api/* and unlocking via cookie login', async () => {
    const projectDir = makeTempDir('scale-w2-auth-')
    const token = 'super-secret-dashboard-token-0123456789abcdef'
    const server = new DashboardServer({
      projectDir,
      scaleDir: join(projectDir, '.scale'),
      authToken: token,
    })
    const app = server.getApp()

    const unauthApi = await app.request('/api/health')
    expect(unauthApi.status).toBe(401)

    const rootRes = await app.request('/')
    if (rootRes.status === 200) {
      const html = await rootRes.text()
      expect(html).toContain('"authRequired":true')
      expect(html).not.toContain(token)
    }

    const badLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: 'wrong-token' }),
    })
    expect(badLogin.status).toBe(401)

    const goodLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
    expect(goodLogin.status).toBe(200)
    const setCookie = goodLogin.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('scale_dashboard_token=')

    const authedWithCookie = await app.request('/api/health', {
      headers: { Cookie: setCookie.split(';')[0]! },
    })
    expect(authedWithCookie.status).toBe(200)
  })

  it('enforces real SkillGate proof and real SkillExecutor checks', async () => {
    const dir = makeTempDir('scale-w2-skill-gate-')
    const artifactsDir = join(dir, 'task')
    mkdirSync(artifactsDir, { recursive: true })
    writeFileSync(join(artifactsDir, 'skill-plan.md'), '# Skill Plan\n\n## Detected Intents\n- ui\n\n## Required Skills\n- frontend-design\n', 'utf-8')
    writeFileSync(join(artifactsDir, 'skill-evidence.md'), '# Skill Evidence\n\n- frontend-design: skipped\n', 'utf-8')

    const bareSkipped = evaluateSkillGate({
      projectDir: dir,
      artifactsDir,
      level: 'M',
      requiredArtifacts: ['skill-plan.md', 'skill-evidence.md'],
      requiredSkills: ['frontend-design'],
      mode: 'block',
    })
    expect(bareSkipped.blocked).toBe(true)

    writeFileSync(join(artifactsDir, 'skill-evidence.md'), '# Skill Evidence\n\n- frontend-design: waived: CLI-only backend change without UI surface\n', 'utf-8')
    const waived = evaluateSkillGate({
      projectDir: dir,
      artifactsDir,
      level: 'M',
      requiredArtifacts: ['skill-plan.md', 'skill-evidence.md'],
      requiredSkills: ['frontend-design'],
      mode: 'block',
    })
    expect(waived.blocked).toBe(false)

    const executor = new SkillExecutor({ get: () => undefined } as never, { emit: () => {} } as never)
    const tddEmpty = await executor.executeBuiltinFunction('tdd_check', { projectDir: dir })
    expect((tddEmpty.output as { hasTest: boolean }).hasTest).toBe(false)
    const verifyEmpty = await executor.executeBuiltinFunction('verify_status', { projectDir: dir })
    expect((verifyEmpty.output as { verified: boolean }).verified).toBe(false)
  })

  it('ReconciliationLoop dispatches workerRunner and reconciles exit codes to Released or RetryQueued', async () => {
    const dir = makeTempDir('scale-w2-orch-')
    const wsRoot = join(dir, 'ws')
    mkdirSync(wsRoot, { recursive: true })
    const policy: OrchestratorPolicy = {
      ...DEFAULT_POLICY,
      filePath: 'SCALE_POLICY.md',
      lastModified: Date.now(),
      hash: 'test',
      polling: { ...DEFAULT_POLICY.polling, maxParallelWorkspaces: 2, maxAttempts: 2 },
      workspace: { ...DEFAULT_POLICY.workspace, root: wsRoot },
    }
    const issue: TrackerIssue = {
      id: '42',
      title: 'Worker run',
      description: 'Execute worker',
      state: 'open',
      labels: [],
      priority: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      blockedBy: [],
    }
    const tracker = new MockTrackerAdapter([issue])
    const wm = new WorkspaceManager(policy)
    // Stub create so tmpdir without git repo still creates workspace cleanly
    wm.create = (issueId: string) => {
      const p = join(wsRoot, issueId)
      mkdirSync(p, { recursive: true })
      return { success: true, path: p, branch: `orch/${issueId}` }
    }

    let exitCode = 0
    const loop = new ReconciliationLoop(tracker, wm, policy, () => ({
      pid: 99999,
      command: 'mock-worker',
      completion: Promise.resolve({ exitCode }),
    }))

    const tick1 = await loop.tick()
    expect(tick1.dispatched).toBe(1)
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(loop.getDispatchRecords()[0]?.state).toBe('Released')
    expect(issue.state).toBe('resolved')

    // Failure case queues retry
    const issueFail: TrackerIssue = { ...issue, id: '43', state: 'open' }
    const trackerFail = new MockTrackerAdapter([issueFail])
    const loopFail = new ReconciliationLoop(trackerFail, wm, policy, () => ({
      pid: 88888,
      command: 'mock-fail',
      completion: Promise.resolve({ exitCode: 1 }),
    }))
    await loopFail.tick()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(loopFail.getDispatchRecords()[0]?.state).toBe('RetryQueued')
  })
})
