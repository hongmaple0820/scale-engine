import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { KnowledgeMemoryItem, StudioAppState } from '../../dashboard/mcp-app/src/types.js'
import { buildLaunchArgs, closeBrowserBounded, closeServerBounded, resolvePlaywrightChromium } from './playwrightTestHelper.js'

const { playwrightPkg, chromiumReady, executablePath } = resolvePlaywrightChromium()

function buildInitialState(): StudioAppState {
  const nodes: KnowledgeMemoryItem[] = Array.from({ length: 25 }, (_, i) => {
    const idx = i + 1
    const status = idx === 2 ? 'stale' : idx === 3 ? 'pending' : 'approved'
    const title = idx === 18 ? '支付网关幂等拦截规范' : `记忆节点 #${idx}`
    return {
      id: `node-${idx}`,
      type: idx % 2 === 0 ? 'decision' : 'pitfall',
      layer: 'project',
      title,
      summary: `Summary for memory item #${idx}`,
      status,
      confidence: 0.88,
      updatedAt: '2026-12-06T10:00:00.000Z',
    }
  })

  return {
    version: '0.58.0',
    projectDir: 'f:/demo',
    scaleDir: 'f:/demo/.scale',
    artifactCount: 0,
    eventCount: 0,
    dashboardUrl: 'http://127.0.0.1:4321',
    installMode: 'npm-link-dev',
    workspace: {
      activeDir: 'f:/demo',
      recentDirs: ['f:/demo'],
      isPluginCwdFallback: false,
      artifactCount: 0,
      eventCount: 0,
      gitAvailable: true,
      findings: [],
    },
    health: {
      checkedAt: '2026-12-06T12:00:00.000Z',
      score: 94,
      status: 'ok',
      autoHealableCount: 0,
      checks: [],
    },
    standards: {
      customRulesCount: 0,
      enabledCustomRulesCount: 0,
      disabledRulesCount: 0,
      pendingCandidatesCount: 0,
      modulesCount: 0,
      constitution: { path: 'AGENTS.md', bytes: 120, content: '# Constitution' },
      modules: [],
      builtinGates: [],
      custom: {
        dir: 'f:/demo/.scale',
        localMarkdownPath: 'rules.local.md',
        localMarkdown: '',
        disabledRules: [],
        customRules: [],
      },
    },
    evolution: { candidates: [], audits: [] },
    agents: [],
    update: {
      policy: {
        version: 1,
        autoCheck: false,
        autoApply: false,
        channel: 'stable',
        checkIntervalHours: 24,
      },
      recentAudits: [],
    },
    commandCenter: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      observations: [
        {
          id: 'obs-fail-1',
          timestamp: '2026-12-06T11:30:00.000Z',
          ruleId: 'security-hardcoded-secret',
          category: 'security',
          summary: 'TASK-FAIL-1 blocked: 检测到硬编码密钥字面量',
          evidenceRef: 'TASK-FAIL-1',
        },
        {
          id: 'obs-run-2',
          timestamp: '2026-12-06T11:45:00.000Z',
          ruleId: 'ui-unsolicited-hint',
          category: 'ui-ux',
          summary: 'TASK-RUN-2 blocked: 检测到未授权表单说明小字',
          evidenceRef: 'TASK-RUN-2',
        },
      ],
      totalObservations: 2,
      ruleHitSummary: [],
      observationTrend: [
        { date: '2026-12-01', count: 1 },
        { date: '2026-12-02', count: 3 },
        { date: '2026-12-03', count: 0 },
        { date: '2026-12-04', count: 2 },
        { date: '2026-12-05', count: 1 },
        { date: '2026-12-06', count: 2 },
      ],
      metrics: {
        sinceDays: 7,
        taskMetrics: {
          total: 0,
          firstPassRate: 1,
          averageFixIterations: 0,
          recentTasks: 0,
          recentFirstPassRate: 1,
        },
        gateFailures: { total: 0, failed: 0, byGate: {} },
        commandRuns: {
          total: 0,
          passed: 0,
          failed: 0,
          rawEstimatedTokens: 0,
          compressedEstimatedTokens: 0,
          savedEstimatedTokens: 0,
        },
        modelUsage: {
          totalRecords: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalTokens: 0,
          cacheSavingsTokens: 0,
          estimatedCostUsd: 0,
        },
      },
    },
    workflow: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      artifacts: [],
      tasks: [
        {
          taskId: 'TASK-FAIL-1',
          name: '修复鉴权回调',
          objective: '排查回调校验拦截',
          level: 'L',
          status: 'blocked',
          files: ['src/auth.ts'],
          updatedAt: '2026-12-06T11:30:00.000Z',
        },
        {
          taskId: 'TASK-RUN-2',
          name: '重构设置页表单',
          objective: '验证交互规范联动',
          level: 'M',
          status: 'running',
          files: ['src/Form.tsx'],
          updatedAt: '2026-12-06T11:40:00.000Z',
        },
      ],
      taskCounts: { total: 2, running: 1, completed: 0, blocked: 1 },
      coordination: {
        activeSessions: 0,
        activeTasks: [],
        fileOverlaps: [],
        conflicts: [],
        recommendations: [],
      },
      topology: { source: 'empty', nodes: [], edges: [], totalNodes: 0, totalEdges: 0 },
    },
    integrations: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      sessions: [],
      recentMessages: [],
      modelOptions: [],
      feishuRoutes: [],
      feishuCliAvailable: false,
      feishuReadiness: { ready: false, blockers: [] },
      bridges: [],
      checks: [],
    },
    knowledge: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      memory: {
        available: true,
        totalNodes: nodes.length,
        nodes,
        providers: [{ id: 'sqlite', available: true, summary: 'local sqlite' }],
      },
      documents: [
        { path: 'README.md', name: 'README.md', bytes: 2048, group: 'root' },
        { path: 'docs/architecture.md', name: 'architecture.md', bytes: 4096, group: 'docs' },
        { path: 'docs/guide.md', name: 'guide.md', bytes: 1024, group: 'docs' },
      ],
      prompts: {
        templates: [
          { id: 'tpl-plan', phase: 'PLAN', name: '架构拆解模板', description: '用于设计阶段拆解模块与边界' },
          { id: 'tpl-verify', phase: 'VERIFY', name: '门禁验收模板', description: '用于交付前校验测试与构建' },
        ],
        vibeTemplatesCount: 3,
        vibePacksCount: 1,
      },
      media: {
        jobsCount: 1,
        templatesCount: 2,
        providers: [{ id: 'mock', enabled: true }],
        jobs: [{ id: 'job-1', type: 'generate_image', status: 'succeeded' }],
      },
    },
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  const raw = Buffer.concat(chunks).toString('utf-8')
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
}

describe.runIf(chromiumReady)('KnowledgeView UI (Playwright Chromium)', () => {
  const spaPath = resolve(process.cwd(), 'dist', 'dashboard', 'spa', 'index.html')
  let state = buildInitialState()
  const recordedActions: Array<Record<string, unknown>> = []
  let server: ReturnType<typeof createServer>
  let baseUrl = ''
  let browser: Awaited<ReturnType<NonNullable<NonNullable<typeof playwrightPkg>['chromium']>['launch']>>
  let page: import('playwright').Page
  const pageErrors: string[] = []

  beforeAll(async () => {
    if (!existsSync(spaPath)) {
      throw new Error(`Missing built Studio HTML at ${spaPath}; run npm run build first.`)
    }
    const htmlTemplate = readFileSync(spaPath, 'utf-8')

    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url || '/'
      if (req.method === 'GET' && url === '/') {
        const snapshotScript = `<script id="scale-initial-snapshot" type="application/json">${JSON.stringify(state).replace(/<\/script>/gi, '<\\/script>')}</script>`
        const html = htmlTemplate.replace('<!--SCALE_INITIAL_SNAPSHOT-->', snapshotScript)
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html)
        return
      }
      if (req.method === 'GET' && url === '/api/app/state') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(state))
        return
      }
      if (req.method === 'POST' && url === '/api/app/action') {
        const body = await readJsonBody(req)
        recordedActions.push(body)
        const action = String(body.action || '')

        if (action === 'add_memory_node') {
          const title = String(body.title || '')
          const guidance = String(body.guidance || '')
          const created: KnowledgeMemoryItem = {
            id: `node-${state.knowledge.memory.nodes.length + 1}`,
            type: 'decision',
            layer: 'project',
            title,
            summary: guidance,
            status: 'pending',
            confidence: 0.95,
            updatedAt: '2026-12-06T12:10:00.000Z',
          }
          state.knowledge.memory.nodes.unshift(created)
          state.knowledge.memory.totalNodes = state.knowledge.memory.nodes.length
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, node: created, state }))
          return
        }

        if (action === 'review_memory_node') {
          const nodeId = String(body.nodeId || '')
          const memAct = String(body.memoryAction || 'approve')
          const target = state.knowledge.memory.nodes.find(n => n.id === nodeId)
          if (target) {
            target.status = memAct === 'approve' ? 'approved' : memAct === 'reject' ? 'rejected' : 'stale'
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, state }))
          return
        }

        if (action === 'read_document') {
          const docPath = String(body.docPath || 'README.md')
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            document: { path: docPath, content: '# Architecture Overview\n\nUnified Studio', bytes: 42 },
          }))
          return
        }

        if (action === 'save_document') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, state }))
          return
        }

        if (action === 'optimize_prompt') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            optimization: {
              optimizedPrompt: '# 优化后工程 Prompt\n1. 对齐接口契约\n2. 补齐单测断言',
              language: String(body.language || 'zh'),
              intent: { type: 'feature-delivery', summary: '功能交付' },
              quality: { score: 88, missingInfo: [], improvements: [] },
            },
          }))
          return
        }

        if (action === 'pstack_bro') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            broSummary: {
              generatedAt: '2026-12-17T10:00:00.000Z',
              branch: 'master',
              dirtyFilesCount: 2,
              dirtySample: ['src/prompts/PromptCatalog.ts'],
              activeTasks: [],
              activeSessionsCount: 1,
              pendingMessagesCount: 0,
              blockers: [],
              decisionsNeeded: [
                {
                  id: 'ready-next-slice',
                  title: '当前无阻塞，继续推进闭环',
                  context: '分支 master 状态正常',
                  optionA: '进入 /sharpen 聚焦核心瓶颈',
                  optionB: '运行 rules audit 检查预算',
                  recommended: 'A',
                },
              ],
              headline: '✅ 状态正常 · 分支 master · 1 在线会话',
              plainTextSummary: '# /bro 30秒拍板摘要\n状态正常',
            },
          }))
          return
        }

        if (action === 'pstack_rules_audit') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            rulesAudit: {
              cwd: 'f:/demo',
              tokenBudget: 1500,
              residentRuleTokens: 1428,
              withinBudget: true,
              residentFiles: [{ path: 'GEMINI.md', bytes: 553, tokens: 192, kind: 'resident' }],
              duplicateSkills: [],
              stackMismatches: [],
              shieldCandidates: [{ sourcePath: 'GEMINI.md', ruleSummary: 'Secret gate', targetGate: 'shield-policy' }],
              recommendations: [],
            },
            shieldSnippets: [
              { id: 's1', targetGate: 'shield-policy', summary: 'Secret gate', snippet: 'action: block' },
            ],
          }))
          return
        }

        if (action === 'pstack_align') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            alignResult: {
              originalPrompt: String(body.rawPrompt || ''),
              language: 'zh',
              restatement: {
                goal: '目标：优化工作台交互与闭环。',
                coreContradiction: '核心矛盾：缺少实证边界。',
                nonGoals: '非目标：不改无关模块。',
              },
              ambiguity: { score: 0.4, blocked: false, requiresQuestioning: true, shouldProceed: true },
              answeredCount: Object.keys((body.answers as Record<string, string>) || {}).length,
              remainingCount: 1,
              questionIndex: 1,
              totalQuestions: 2,
              progressPct: 0,
              readyToDispatch: false,
              nextQuestion: {
                id: 'scope-depth',
                dimension: 'goalClarity',
                question: '这次改造优先采用哪种交付深度？',
                defaultOptionId: 'root-cause',
                options: [
                  { id: 'root-cause', label: '根因重构并打通闭环 (Recommended)', explanation: '完整闭环', recommended: true },
                ],
              },
              decisions: [],
              proofContract: {
                goal: '优化工作台',
                nonGoals: [],
                domainAnchors: [],
                verificationCommands: ['npm test'],
                baselineMetrics: [],
                screenshotTargets: [],
                redlines: [],
              },
              alignedPrompt: '## 对齐摘要\n- 目标：优化工作台交互与闭环。',
            },
          }))
          return
        }

        if (action === 'pstack_reframe') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            reframeResult: {
              originalPrompt: String(body.rawPrompt || ''),
              detectedDomain: 'frontend-motion',
              language: 'zh',
              terms: [
                {
                  term: 'Spring Physics (Stiffness / Damping)',
                  plainExplanation: '用物理弹簧驱动位移',
                  architecturalImpact: 'high',
                  whenToUse: '弹窗与交互动效',
                  tradeoff: '需调参',
                },
              ],
              reframedPrompt: '## 领域升维规格 (frontend-motion)\n- Spring Physics',
            },
          }))
          return
        }

        if (action === 'create_media_task') {
          const jobId = `job-studio-${state.knowledge.media.jobs.length + 1}`
          const job = {
            id: jobId,
            type: String(body.mediaType || 'generate_image'),
            status: 'created',
            taskId: jobId,
            updatedAt: '2026-12-06T12:20:00.000Z',
          }
          state.knowledge.media.jobs.unshift(job)
          state.knowledge.media.jobsCount = state.knowledge.media.jobs.length
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, job, deduplicated: false, state }))
          return
        }

        if (action === 'mutate_agentos_task') {
          const taskId = String(body.taskId || '')
          const op = String(body.operation || '')
          const outcome = String(body.outcome || 'complete')
          const target = state.workflow.tasks.find(t => t.taskId === taskId)
          if (target && op === 'complete') {
            target.status = outcome === 'blocked' ? 'blocked' : 'completed'
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, state }))
          return
        }

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, action, state }))
        return
      }

      res.writeHead(404)
      res.end('Not found')
    })

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        baseUrl = `http://127.0.0.1:${port}`
        resolveListen()
      })
    })

    browser = await playwrightPkg!.chromium!.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: buildLaunchArgs(executablePath),
    })
    page = await browser.newPage()
    page.on('pageerror', err => pageErrors.push(err.message))
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
  }, 60000)

  afterAll(async () => {
    try { await page?.close() } catch { /* ignore */ }
    await closeBrowserBounded(browser, 5_000)
    await closeServerBounded(server, 5_000)
  }, 30000)

  it('supports onboarding, interactive trend chart, AgentOS->Shield jump, MemoryBrain, Documents, Prompts, and Media task creation', async () => {
    state = buildInitialState()
    recordedActions.length = 0

    // 0a. Quiet-by-default onboarding guide stays closed on initial load, opens via trigger, supports demo jump + next + skip + persistence across reload
    expect(await page.getByTestId('onboarding-guide').count()).toBe(0)
    await page.getByTestId('onboarding-reopen-btn').click()
    await page.getByTestId('onboarding-guide').waitFor({ state: 'visible' })
    await page.getByTestId('onboarding-demo-btn').click()
    await page.getByTestId('onboarding-next-btn').click()
    await page.getByTestId('onboarding-skip-btn').click()
    await page.getByTestId('onboarding-guide').waitFor({ state: 'detached' })
    await page.reload({ waitUntil: 'networkidle' })
    expect(await page.getByTestId('onboarding-guide').count()).toBe(0)
    await page.getByTestId('onboarding-reopen-btn').click()
    await page.getByTestId('onboarding-guide').waitFor({ state: 'visible' })
    await page.getByTestId('onboarding-skip-btn').click()
    await page.getByTestId('onboarding-guide').waitFor({ state: 'detached' })

    // 0b. Interactive 7-day health score sparkline updates readout on hover/focus
    await page.getByTestId('health-trend-chart-point-0').focus()
    await page.waitForFunction(
      () => document.querySelector('[data-testid="health-trend-chart-tooltip"]')?.textContent?.includes('2026-12-01'),
    )

    // 0c. AgentOS blocked task jumps directly to Shield observation stream & filters by taskId
    await page.locator('.nav-btn', { hasText: '文档与产物' }).click()
    await page.locator('.subtab', { hasText: 'AgentOS' }).click()
    await page.getByTestId('task-jump-shield').first().click()
    await page.getByTestId('shield-filter-input').waitFor({ state: 'visible' })
    expect(await page.getByTestId('shield-filter-input').inputValue()).toBe('TASK-FAIL-1')
    await page.getByText('检测到硬编码密钥字面量').waitFor({ state: 'visible' })

    // 0d. Completing a running AgentOS task with outcome=blocked auto-jumps to Shield
    await page.locator('.nav-btn', { hasText: '文档与产物' }).click()
    await page.locator('.subtab', { hasText: 'AgentOS' }).click()
    await page.locator('.row-card', { hasText: 'TASK-RUN-2' }).locator('button', { hasText: '完成' }).click()
    await page.locator('.drawer-panel select.select').selectOption('blocked')
    await page.locator('.drawer-panel button', { hasText: '确认提交' }).click()
    await page.getByTestId('shield-filter-input').waitFor({ state: 'visible' })
    expect(await page.getByTestId('shield-filter-input').inputValue()).toBe('TASK-RUN-2')

    // 1. Navigate to 文档与产物 -> 多源记忆 subtab
    await page.locator('.nav-btn', { hasText: '文档与产物' }).click()
    await page.locator('.subtab', { hasText: '多源记忆' }).click()
    await page.getByTestId('memory-page-info').waitFor({ state: 'visible' })
    expect((await page.getByTestId('memory-page-info').textContent())?.trim()).toBe('第 1/3 页 · 显示 1-10 / 共 25 条')
    expect(await page.getByText('记忆节点 #1', { exact: true }).isVisible()).toBe(true)

    // 2. Paginate to page 2 and assert item #11 is shown
    await page.getByTestId('memory-next-page').click()
    await page.getByText('记忆节点 #11', { exact: true }).waitFor({ state: 'visible' })
    expect((await page.getByTestId('memory-page-info').textContent())?.trim()).toBe('第 2/3 页 · 显示 11-20 / 共 25 条')

    // 3. Search narrows results and resets page to 1
    await page.getByTestId('memory-search-input').fill('支付网关')
    await page.getByText('支付网关幂等拦截规范').waitFor({ state: 'visible' })
    expect((await page.getByTestId('memory-page-info').textContent())?.trim()).toBe('第 1/1 页 · 显示 1-1 / 共 1 条')

    // 4. Clear search & filter by stale status
    await page.getByTestId('memory-search-input').fill('')
    await page.getByTestId('memory-status-filter').selectOption('stale')
    await page.getByText('记忆节点 #2', { exact: true }).waitFor({ state: 'visible' })
    expect((await page.getByTestId('memory-page-info').textContent())?.trim()).toBe('第 1/1 页 · 显示 1-1 / 共 1 条')

    // 5. Reset status filter and switch page size to 20
    await page.getByTestId('memory-status-filter').selectOption('all')
    await page.getByTestId('memory-page-size').selectOption('20')
    await page.waitForFunction(
      () => document.querySelector('[data-testid="memory-page-info"]')?.textContent?.includes('显示 1-20 / 共 25 条'),
    )

    // 6. Add memory node via Drawer
    await page.getByRole('button', { name: '+ 新增记忆节点' }).click()
    await page.locator('.drawer-panel input.input').fill('新增测试记忆规范')
    await page.locator('.drawer-panel textarea.textarea').fill('所有前端搜索必须走纯函数测试')
    await page.locator('.drawer-panel button', { hasText: '保存节点' }).click()
    await page.getByText('新增测试记忆规范').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'add_memory_node' && a.title === '新增测试记忆规范')).toBe(true)

    // 7. Approve first visible memory node (newly added node starts as pending)
    await page.locator('.row-card button', { hasText: '采纳' }).first().click()
    await page.getByText('节点已采纳').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'review_memory_node' && a.memoryAction === 'approve')).toBe(true)

    // 8. Documents sub-tab in 文档与产物: filter, open split editor, and save document
    await page.locator('.nav-btn', { hasText: '文档与产物' }).click()
    await page.locator('.subtab', { hasText: '文件与资产' }).click()
    await page.getByTestId('doc-tree-filter').fill('architecture')
    await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/architecture.md"]').waitFor({ state: 'visible' })
    await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/architecture.md"]').click()
    await page.getByTestId('doc-editor-textarea').waitFor({ state: 'visible' })
    expect(await page.getByTestId('doc-editor-textarea').inputValue()).toContain('Architecture Overview')
    await page.getByTestId('doc-editor-textarea').fill('# Architecture Overview\n\nUpdated via Studio')
    await page.getByTestId('doc-save-btn').click()
    await page.getByText('文档 docs/architecture.md 已保存').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'read_document' && a.docPath === 'docs/architecture.md')).toBe(true)
    expect(recordedActions.some(a => a.action === 'save_document' && a.docPath === 'docs/architecture.md')).toBe(true)

    // 9. Prompts sub-tab: optimize prompt, /bro, rules audit, align & reframe workbench
    await page.locator('.nav-btn', { hasText: '文档与产物' }).click()
    await page.locator('.subtab', { hasText: 'Prompt 工坊' }).click()
    await page.locator('textarea[placeholder*="输入原始需求"]').fill('重构 MemoryBrain 列表并补齐端到端测试')
    await page.getByRole('button', { name: '结构化优化' }).click()
    await page.getByText('88/100').waitFor({ state: 'visible' })
    expect(await page.getByText(/优化后工程 Prompt/).isVisible()).toBe(true)
    expect(recordedActions.some(a => a.action === 'optimize_prompt')).toBe(true)

    await page.getByTestId('pstack-bro-btn').click()
    await page.getByTestId('pstack-bro-panel').waitFor({ state: 'visible' })
    await page.getByTestId('pstack-rules-audit-btn').click()
    await page.getByTestId('pstack-rules-panel').waitFor({ state: 'visible' })
    await page.getByTestId('pstack-tab-align').click()
    await page.getByRole('button', { name: '复述与采访' }).click()
    await page.getByTestId('pstack-align-output').waitFor({ state: 'visible' })
    await page.getByTestId('pstack-tab-reframe').click()
    await page.getByRole('button', { name: '术语升维', exact: true }).click()
    await page.getByTestId('pstack-reframe-output').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'pstack_bro')).toBe(true)
    expect(recordedActions.some(a => a.action === 'pstack_rules_audit')).toBe(true)
    expect(recordedActions.some(a => a.action === 'pstack_align')).toBe(true)
    expect(recordedActions.some(a => a.action === 'pstack_reframe')).toBe(true)

    // 10. Media sub-tab in 创作中心: create a new media task from Studio
    await page.locator('.nav-btn', { hasText: '创作中心' }).click()
    await page.getByTestId('media-create-btn').click()
    await page.getByTestId('media-prompt-input').fill('生成 SCALE Studio 产品封面图')
    await page.getByTestId('media-submit-btn').click()
    await page.getByText('job-studio-2').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'create_media_task' && a.prompt === '生成 SCALE Studio 产品封面图')).toBe(true)

    expect(pageErrors).toEqual([])
  }, 60000)
})
