import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type {
  MemoryHubProviderState,
  ProjectDocItem,
  ProjectDocTreeGroup,
  RegisteredWorkspace,
  StudioAppState,
  UnifiedPromptItem,
} from '../../dashboard/mcp-app/src/types.js'

const nodeRequire = createRequire(import.meta.url)
let playwrightPkg: {
  chromium?: {
    executablePath?: () => string
    launch: (opts: { headless: boolean }) => Promise<{
      newPage: (opts?: { viewport?: { width: number; height: number } }) => Promise<import('playwright').Page>
      close: () => Promise<void>
    }>
  }
} | null = null
let chromiumReady = false
try {
  playwrightPkg = nodeRequire('playwright') as typeof playwrightPkg
  const executable = playwrightPkg?.chromium?.executablePath?.()
  chromiumReady = Boolean(executable && existsSync(executable))
} catch {
  chromiumReady = false
}

function buildTreeGroups(docs: ProjectDocItem[]): ProjectDocTreeGroup[] {
  const labels = {
    root: '根目录文档',
    docs: '项目文档 (docs/)',
    reports: '工作流报告',
    content: '内容草稿 (.scale/content/)',
  } as const
  const roots = { root: '.', docs: 'docs', reports: '.scale/reports/workflow', content: '.scale/content' } as const
  return (['root', 'docs', 'reports', 'content'] as const).map((id) => {
    const items = docs.filter(d => d.group === id)
    return {
      id,
      label: labels[id],
      rootPath: roots[id],
      count: items.length,
      items,
      nodes: items.map(item => ({ id: item.path, name: item.name, path: item.path, kind: 'file' as const, group: id, bytes: item.bytes })),
    }
  })
}

function makeProjectDocs(projectTag: 'alpha' | 'beta'): ProjectDocItem[] {
  if (projectTag === 'alpha') {
    return [
      { path: 'README.md', name: 'README.md', bytes: 1200, group: 'root' },
      { path: 'docs/alpha-arch.md', name: 'alpha-arch.md', bytes: 2400, group: 'docs' },
      { path: '.scale/reports/workflow/run-1.md', name: 'run-1.md', bytes: 800, group: 'reports' },
      { path: '.scale/content/alpha-post.md', name: 'alpha-post.md', bytes: 1500, group: 'content' },
    ]
  }
  return [
    { path: 'README.md', name: 'README.md', bytes: 900, group: 'root' },
    { path: 'docs/beta-only.md', name: 'beta-only.md', bytes: 1800, group: 'docs' },
    { path: '.scale/content/beta-script.md', name: 'beta-script.md', bytes: 1100, group: 'content' },
  ]
}

function makeInitialMemoryProviders(space: string): MemoryHubProviderState[] {
  return [
    { id: 'memloom', kind: 'memloom', name: 'Memloom', badge: 'Memloom #1', enabled: true, available: true, priority: 1, orderIndex: 0, isPrimary: true, detectedPaths: ['C:/Users/demo/.memloom'], memorySpace: space, itemCount: 42, reason: 'Memloom 本地记忆库已就绪', capabilities: ['semantic-recall', 'graph-recall'] },
    { id: 'scale-brain', kind: 'scale-brain', name: 'SCALE MemoryBrain', badge: 'MemoryBrain', enabled: true, available: true, priority: 2, orderIndex: 1, isPrimary: false, detectedPaths: ['.scale/memory/brain.sqlite'], memorySpace: space, itemCount: 15, reason: 'SQLite 本地认知记忆库', capabilities: ['semantic-recall'] },
    { id: 'gbrain', kind: 'gbrain', name: 'gbrain', badge: 'gbrain', enabled: false, available: true, priority: 3, orderIndex: 2, isPrimary: false, detectedPaths: ['gbrain'], memorySpace: space, itemCount: 8, reason: '外部知识图谱记忆源', capabilities: ['graph-recall'] },
    { id: 'custom-http', kind: 'custom-http', name: 'Custom HTTP', badge: 'HTTP', enabled: false, available: false, priority: 4, orderIndex: 3, isPrimary: false, detectedPaths: [], memorySpace: space, itemCount: 0, reason: '未配置外部 HTTP 端点', capabilities: ['semantic-recall'] },
  ]
}

function makeInitialPrompts(): UnifiedPromptItem[] {
  return [
    {
      id: 'eng-arch',
      title: '架构拆解与契约评审',
      description: '梳理模块边界、数据流与风险清单',
      domain: 'engineering',
      source: 'builtin',
      category: 'design',
      template: '# 架构拆解\n针对 {{project}} 的 {{module}} 模块执行边界与风险评审。',
      variables: ['project', 'module'],
      tags: ['architecture', 'design'],
      suggestedSkills: ['planning'],
      estimatedTime: '15 min',
      favorite: false,
    },
    {
      id: 'spec-sec',
      title: '安全与权限审计专家',
      description: 'OWASP 与密钥隔离专项审计',
      domain: 'specialist',
      source: 'builtin',
      category: 'security',
      template: '# 安全审计\n扫描 {{project}} 中的鉴权绕过与硬编码密钥风险。',
      variables: ['project'],
      tags: ['security', 'audit'],
      suggestedSkills: ['security-audit'],
      estimatedTime: '20 min',
      favorite: true,
    },
    {
      id: 'cnt-wechat',
      title: '公众号爆款选题与排版',
      description: '结合 wewrite-topic 与 wewrite-visual 生成文章方案',
      domain: 'content',
      source: 'builtin',
      category: 'wechat',
      template: '# 公众号策划\n主题：{{topic}}，目标读者：{{audience}}。',
      variables: ['topic', 'audience'],
      tags: ['wechat', 'wewrite'],
      suggestedSkills: ['wewrite-topic', 'wewrite-visual'],
      estimatedTime: '10 min',
      favorite: false,
    },
  ]
}

function buildStateForProject(
  workspaces: RegisteredWorkspace[],
  activeWs: RegisteredWorkspace,
  tag: 'alpha' | 'beta',
): StudioAppState {
  const docs = makeProjectDocs(tag)
  return {
    version: '0.58.0',
    projectDir: activeWs.projectDir,
    scaleDir: `${activeWs.projectDir}/.scale`,
    artifactCount: tag === 'alpha' ? 2 : 0,
    eventCount: tag === 'alpha' ? 5 : 1,
    dashboardUrl: 'http://127.0.0.1:4321',
    installMode: 'npm-link-dev',
    workspace: {
      activeDir: activeWs.projectDir,
      recentDirs: workspaces.map(w => w.projectDir),
      isPluginCwdFallback: false,
      artifactCount: tag === 'alpha' ? 2 : 0,
      eventCount: tag === 'alpha' ? 5 : 1,
      gitAvailable: true,
      findings: [],
      workspaces,
      activeWorkspace: activeWs,
    },
    health: {
      checkedAt: '2026-12-06T12:00:00.000Z',
      score: tag === 'alpha' ? 88 : 96,
      status: tag === 'alpha' ? 'warn' : 'ok',
      autoHealableCount: tag === 'alpha' ? 1 : 0,
      checks: tag === 'alpha'
        ? [{
            id: 'sync-drift',
            title: '宿主规范同步漂移',
            tier: 'L2',
            status: 'warn',
            summary: '1 个已检出宿主规则待同步',
            autoHealable: true,
            actionTab: 'agents',
          }]
        : [],
    },
    standards: {
      customRulesCount: 2,
      enabledCustomRulesCount: 2,
      disabledRulesCount: 0,
      pendingCandidatesCount: 1,
      modulesCount: 6,
      constitution: { path: 'AGENTS.md', bytes: 120, content: '# Constitution' },
      modules: [],
      builtinGates: [],
      custom: { dir: `${activeWs.projectDir}/.scale`, localMarkdownPath: 'rules.local.md', localMarkdown: '', disabledRules: [], customRules: [] },
    },
    evolution: {
      candidates: tag === 'alpha'
        ? [{
            id: 'cand-1',
            title: '禁止未授权表单提示小字',
            category: 'ui-ux',
            severity: 'block',
            proposedRuleText: 'No unsolicited form-hint',
            source: 'shield',
            evidence: ['obs-1'],
            hitCount: 3,
            status: 'pending-review',
            createdAt: '2026-12-06T10:00:00.000Z',
            updatedAt: '2026-12-06T11:00:00.000Z',
          }]
        : [],
      audits: [],
    },
    agents: [
      {
        id: 'antigravity',
        displayName: 'Antigravity',
        detected: true,
        detectedDir: 'C:/Users/demo/.gemini',
        installed: true,
        globalRulePath: 'C:/Users/demo/.gemini/GEMINI.md',
        uiPanelMode: 'side-pane',
        uiPanelLabel: 'Studio',
        uiOpenHint: 'Ctrl+Shift+P',
        capabilities: { rules: true, hooks: true, mcp: true, pluginBundle: true, sidecar: false },
      },
    ],
    update: { policy: { version: 1, autoCheck: false, autoApply: false, channel: 'stable', checkIntervalHours: 24 }, recentAudits: [] },
    commandCenter: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      observations: [{ id: 'obs-1', timestamp: '2026-12-06T11:00:00.000Z', ruleId: 'security-hardcoded-secret', category: 'security', summary: 'TASK-BLK-1 blocked', evidenceRef: 'TASK-BLK-1' }],
      totalObservations: 1,
      ruleHitSummary: [{ ruleId: 'security-hardcoded-secret', category: 'security', count: 1, lastSeenAt: '2026-12-06T11:00:00.000Z', latestSummary: 'TASK-BLK-1 blocked' }],
      observationTrend: [
        { date: '2026-12-01', count: 1 },
        { date: '2026-12-02', count: 0 },
        { date: '2026-12-03', count: 2 },
        { date: '2026-12-04', count: 1 },
        { date: '2026-12-05', count: 0 },
        { date: '2026-12-06', count: 1 },
      ],
      metrics: {
        sinceDays: 7,
        taskMetrics: { total: 3, firstPassRate: 0.9, averageFixIterations: 0.3, recentTasks: 3, recentFirstPassRate: 0.9 },
        gateFailures: { total: 4, failed: 1, byGate: { shield: 1 } },
        commandRuns: { total: 12, passed: 11, failed: 1, rawEstimatedTokens: 20000, compressedEstimatedTokens: 7000, savedEstimatedTokens: 13000 },
        modelUsage: { totalRecords: 5, totalInputTokens: 8000, totalOutputTokens: 2000, totalTokens: 10000, cacheSavingsTokens: 3000, estimatedCostUsd: 0.12 },
      },
    },
    workflow: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      artifacts: [],
      tasks: tag === 'alpha'
        ? [{ taskId: 'TASK-BLK-1', name: '修复鉴权密钥扫描', objective: '清理测试密钥', level: 'L', status: 'blocked', files: ['src/auth.ts'], updatedAt: '2026-12-06T11:00:00.000Z' }]
        : [],
      taskCounts: { total: tag === 'alpha' ? 1 : 0, running: 0, completed: 0, blocked: tag === 'alpha' ? 1 : 0 },
      coordination: { activeSessions: 0, activeTasks: [], fileOverlaps: [], conflicts: [], recommendations: [] },
      topology: { source: 'empty', nodes: [], edges: [], totalNodes: 0, totalEdges: 0 },
    },
    integrations: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      sessions: [{ sessionId: 'sess-main', name: '主控会话', platformId: 'codex', modelId: 'gpt-5', mode: 'dry-run', status: 'ready', messageCount: 0, pendingCount: 0 }],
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
      memory: { available: true, totalNodes: 0, nodes: [], providers: [{ id: 'sqlite', available: true, summary: 'ready' }] },
      memoryHub: {
        generatedAt: '2026-12-06T12:00:00.000Z',
        projectDir: activeWs.projectDir,
        memorySpace: activeWs.memorySpace ?? 'default',
        configPath: `${activeWs.projectDir}/.scale/memory/providers.json`,
        memloomDetected: true,
        memloomCliAvailable: true,
        memloomPaths: ['C:/Users/demo/.memloom'],
        providers: makeInitialMemoryProviders(activeWs.memorySpace ?? 'default'),
        availableCount: 3,
      },
      documents: docs,
      docTree: buildTreeGroups(docs),
      prompts: { templates: [{ id: 'tpl-plan', phase: 'PLAN', name: '架构拆解', description: '拆解模块边界' }], vibeTemplatesCount: 2, vibePacksCount: 1 },
      promptLibrary: {
        generatedAt: '2026-12-06T12:00:00.000Z',
        items: makeInitialPrompts(),
        counts: { total: 3, engineering: 1, specialist: 1, content: 1, globalCustom: 0, projectCustom: 0, favorites: 1 },
      },
      media: { jobsCount: 0, templatesCount: 1, providers: [{ id: 'mock', enabled: true }], jobs: [] },
    },
    contentStudio: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      wechat: {
        installedSkills: [
          { id: 'wewrite', installed: true, source: 'agents', rootDir: 'C:/Users/demo/.agents/skills/wewrite', skillMdPath: 'SKILL.md' },
          { id: 'wewrite-topic', installed: true, source: 'agents', rootDir: 'C:/Users/demo/.agents/skills/wewrite', skillMdPath: 'SKILL.md' },
          { id: 'wewrite-write', installed: true, source: 'agents', rootDir: 'C:/Users/demo/.agents/skills/wewrite', skillMdPath: 'SKILL.md' },
          { id: 'wewrite-review', installed: true, source: 'agents', rootDir: 'C:/Users/demo/.agents/skills/wewrite', skillMdPath: 'SKILL.md' },
          { id: 'wewrite-visual', installed: false, source: null, rootDir: null, skillMdPath: null },
        ],
        missingSkills: ['wewrite-visual'],
        totalSkills: 10,
        drafts: [{ path: 'alpha-post.md', name: 'alpha-post.md', bytes: 512, updatedAt: '2026-12-06T12:00:00.000Z', title: 'Alpha 首篇' }],
      },
      motionSkills: [{ id: 'huashu-motion', installed: true, source: 'agents', rootDir: 'C:/Users/demo/.agents/skills/huashu-motion', skillMdPath: 'SKILL.md' }],
      providers: [
        { id: 'mock', name: 'Local Mock Provider', kind: 'mock', enabled: true, configured: true, envHints: [] },
        { id: 'suno-experimental', name: 'Suno Experimental', kind: 'music', enabled: false, configured: false, envHints: ['SUNO_API_KEY'] },
      ],
      templates: [{ id: 'promo-15s', name: '15s 产品发布片', description: '竖版/横版 15 秒宣传片', aspectRatio: '16:9', durationSeconds: 15 }],
      budget: { day: '2026-12-06', budgetCny: 100, spentCny: 12.5, remainingCny: 87.5 },
      approvals: [{ id: 'ap-video-1', taskId: 'job-video-1', status: 'pending', estimatedCny: 18, createdAt: '2026-12-06T12:00:00.000Z' }],
      jobs: [
        {
          id: 'job-video-1',
          projectId: activeWs.id,
          track: 'storyboard',
          jobType: 'render',
          status: 'awaiting_approval',
          prompt: '产品发布宣传分镜',
          createdAt: '2026-12-06T12:00:00.000Z',
          updatedAt: '2026-12-06T12:00:00.000Z',
          previews: [{ assetId: 'ast-v1', kind: 'video', path: 'out.mp4', bytes: 2048, assetRef: 'asset://ast-v1', previewUrl: '' }],
          previewUrl: null,
        },
      ],
    },
    imHub: {
      feishuAuth: { cliAvailable: true, state: 'pending' },
      descriptors: [
        { kind: 'feishu', name: '飞书 Feishu', description: '扫码授权与 /scale 双向控制', supportsOutbound: true, supportsInboundCommands: true, requiredSecretEnvHint: '$FEISHU_WEBHOOK_URL' },
        { kind: 'wecom', name: '企业微信 WeCom', description: '群机器人 Webhook 推送', supportsOutbound: true, supportsInboundCommands: false, requiredSecretEnvHint: '$WECOM_WEBHOOK_URL' },
        { kind: 'dingtalk', name: '钉钉 DingTalk', description: '钉钉机器人 Webhook 通知', supportsOutbound: true, supportsInboundCommands: false, requiredSecretEnvHint: '$DINGTALK_WEBHOOK_URL' },
        { kind: 'telegram', name: 'Telegram', description: 'Telegram Bot API 控制', supportsOutbound: true, supportsInboundCommands: true, requiredSecretEnvHint: '$TELEGRAM_BOT_TOKEN' },
        { kind: 'slack', name: 'Slack', description: 'Slack Incoming Webhook', supportsOutbound: true, supportsInboundCommands: false, requiredSecretEnvHint: '$SLACK_WEBHOOK_URL' },
        { kind: 'wechat-readonly', name: '微信个人情报 (只读)', description: '本地只读聊天情报汇总，禁止外发', supportsOutbound: false, supportsInboundCommands: false },
      ],
      channels: [
        { id: 'ch-feishu-1', kind: 'feishu', name: '研发群飞书', enabled: true, secretRef: '$FEISHU_WEBHOOK_URL', targetId: 'oc_alpha_1', commandPrefix: '/scale', updatedAt: '2026-12-06T12:00:00.000Z' },
      ],
      scenarios: {
        remoteCodingControl: true,
        approvalCards: true,
        contentCreationTrigger: false,
        chatMemoryCapture: false,
        dailyGovernanceDigest: true,
        projectRouteIsolation: true,
      },
      dailyDigest: null,
    },
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  const raw = Buffer.concat(chunks).toString('utf-8')
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
}

describe.runIf(chromiumReady)('Studio v2 M1 UI (Playwright Chromium 1280x860)', () => {
  const spaPath = resolve(process.cwd(), 'dist', 'dashboard', 'spa', 'index.html')
  const wsAlpha: RegisteredWorkspace = { id: 'ws-alpha', name: 'Project Alpha', projectDir: 'f:/alpha', alias: 'Alpha', lastOpenedAt: '2026-12-06T12:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z' }
  const wsBeta: RegisteredWorkspace = { id: 'ws-beta', name: 'Project Beta', projectDir: 'f:/beta', alias: 'Beta', lastOpenedAt: '2026-12-06T11:00:00.000Z', createdAt: '2026-12-02T00:00:00.000Z' }
  const workspaces: RegisteredWorkspace[] = [wsAlpha, wsBeta]
  let currentTag: 'alpha' | 'beta' = 'alpha'
  let state = buildStateForProject(workspaces, wsAlpha, 'alpha')
  const recordedActions: Array<Record<string, unknown>> = []
  let server: ReturnType<typeof createServer>
  let baseUrl = ''
  let browser: Awaited<ReturnType<NonNullable<NonNullable<typeof playwrightPkg>['chromium']>['launch']>>
  let page: import('playwright').Page
  const pageErrors: string[] = []

  beforeAll(async () => {
    if (!existsSync(spaPath)) throw new Error(`Missing built Studio HTML at ${spaPath}; run npm run build first.`)
    const htmlTemplate = readFileSync(spaPath, 'utf-8')
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = req.url || '/'
      if (req.method === 'GET' && url === '/') {
        const snapshotScript = `<script id="scale-initial-snapshot" type="application/json">${JSON.stringify(state).replace(/<\/script>/gi, '<\\/script>')}</script>`
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(htmlTemplate.replace('<!--SCALE_INITIAL_SNAPSHOT-->', snapshotScript))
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

        if (action === 'switch_workspace') {
          const targetDir = String(body.projectDir || '')
          const found = workspaces.find(w => w.projectDir === targetDir || w.id === body.workspaceId) ?? wsAlpha
          currentTag = found.id === 'ws-beta' ? 'beta' : 'alpha'
          state = buildStateForProject(workspaces, found, currentTag)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, activeWorkspace: found, workspaces, state }))
          return
        }
        if (action === 'register_workspace') {
          const dir = String(body.projectDir || 'f:/gamma')
          const created: RegisteredWorkspace = { id: 'ws-gamma', name: 'gamma', projectDir: dir, lastOpenedAt: '2026-12-06T12:10:00.000Z', createdAt: '2026-12-06T12:10:00.000Z' }
          workspaces.push(created)
          state = buildStateForProject(workspaces, created, 'beta')
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, workspace: created, activeWorkspace: created, workspaces, state }))
          return
        }
        if (action === 'preview_self_heal') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            preview: {
              beforeScore: 88,
              estimatedAfterScore: 98,
              currentChecks: state.health.checks,
              planItems: [{ id: 'sync-drift', title: '同步漂移宿主规则', tier: 'L2', status: 'warn', summary: '同步 1 个宿主', effectSummary: '将规范同步到 Antigravity' }],
              agentsToSync: ['antigravity'],
              requiresManualReview: [],
            },
          }))
          return
        }
        if (action === 'read_document') {
          const docPath = String(body.docPath || 'README.md')
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            document: { path: docPath, content: `# ${docPath}\n\n- **Project**: ${state.workspace.activeWorkspace?.name}`, bytes: 64 },
          }))
          return
        }
        if (action === 'toggle_memory_provider' && state.knowledge.memoryHub) {
          const target = state.knowledge.memoryHub.providers.find(p => p.id === body.providerId)
          if (target) target.enabled = Boolean(body.enabled)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, memoryHub: state.knowledge.memoryHub, state }))
          return
        }
        if (action === 'reorder_memory_providers' && state.knowledge.memoryHub) {
          const list = state.knowledge.memoryHub.providers
          const idx = list.findIndex(p => p.id === body.providerId)
          if (idx > 0 && body.direction === 'up') {
            ;[list[idx - 1], list[idx]] = [list[idx], list[idx - 1]]
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, memoryHub: state.knowledge.memoryHub, state }))
          return
        }
        if (action === 'bind_memory_space' && state.knowledge.memoryHub) {
          state.knowledge.memoryHub.memorySpace = String(body.memorySpace || 'default')
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, memoryHub: state.knowledge.memoryHub, state }))
          return
        }
        if (action === 'test_memory_recall') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            recallReport: {
              ok: true,
              query: String(body.query || ''),
              projectDir: state.projectDir,
              memorySpace: String(body.memorySpace || 'default'),
              generatedAt: '2026-12-06T12:20:00.000Z',
              totalLatencyMs: 14,
              providerMetrics: [
                { providerId: 'memloom', providerBadge: 'Memloom #1', available: true, hitCount: 1, latencyMs: 6 },
                { providerId: 'scale-brain', providerBadge: 'MemoryBrain', available: true, hitCount: 1, latencyMs: 8 },
              ],
              items: [
                { provider: 'memloom', providerKind: 'memloom', providerBadge: 'Memloom #1', id: 'ml-1', title: '鉴权幂等防护规范', summary: '接口必须校验幂等 token 与签发时间戳', score: 0.96, confidence: 0.95, latencyMs: 6, evidencePaths: ['src/auth.ts'] },
              ],
              tokenSavings: { naiveContextTokens: 4200, recalledTokens: 640, savedTokens: 3560, reductionPercent: 85 },
              warnings: [],
            },
          }))
          return
        }
        if (action === 'launch_memloom_studio') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, launch: { ok: true, available: true, launched: true, message: 'Memloom Studio 已在后台启动' } }))
          return
        }
        if (action === 'save_custom_prompt' && state.knowledge.promptLibrary) {
          const prompt: UnifiedPromptItem = {
            id: String(body.promptId || `custom-${state.knowledge.promptLibrary.items.length + 1}`),
            title: String(body.title || '自定义模板'),
            description: String(body.description || ''),
            domain: (body.domain as UnifiedPromptItem['domain']) || 'engineering',
            source: body.scope === 'global' ? 'global' : 'project',
            category: 'custom',
            template: String(body.template || ''),
            variables: ['goal'],
            tags: Array.isArray(body.tags) ? body.tags.map(String) : [],
            suggestedSkills: [],
            estimatedTime: '5 min',
            favorite: false,
          }
          const idx = state.knowledge.promptLibrary.items.findIndex(i => i.id === prompt.id)
          if (idx >= 0) state.knowledge.promptLibrary.items[idx] = prompt
          else state.knowledge.promptLibrary.items.unshift(prompt)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, prompt, state }))
          return
        }
        if (action === 'fork_builtin_prompt' && state.knowledge.promptLibrary) {
          const base = state.knowledge.promptLibrary.items.find(i => i.id === body.builtinId)
          const prompt: UnifiedPromptItem = {
            ...(base ?? makeInitialPrompts()[0]),
            id: `fork-${Date.now()}`,
            title: `${base?.title ?? '模板'} (Fork)`,
            source: body.scope === 'global' ? 'global' : 'project',
            forkedFrom: String(body.builtinId || ''),
          }
          state.knowledge.promptLibrary.items.unshift(prompt)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, prompt, state }))
          return
        }
        if (action === 'delete_custom_prompt' && state.knowledge.promptLibrary) {
          state.knowledge.promptLibrary.items = state.knowledge.promptLibrary.items.filter(i => i.id !== body.promptId)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, removed: true, id: body.promptId, state }))
          return
        }
        if (action === 'toggle_prompt_favorite' && state.knowledge.promptLibrary) {
          const item = state.knowledge.promptLibrary.items.find(i => i.id === body.promptId)
          if (item) item.favorite = Boolean(body.favorite)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, promptId: body.promptId, favorite: item?.favorite ?? false, state }))
          return
        }
        if (action === 'build_wechat_prompt' || action === 'build_media_prompt') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            promptResult: {
              skill: action === 'build_wechat_prompt' ? 'wewrite-topic' : 'huashu-motion',
              stage: String(body.stage || body.track || 'topic'),
              prompt: `# Agent 创作指令\n主题: ${String(body.topic || body.prompt || '')}`,
              checklist: ['检查规范'],
              constraints: ['项目隔离'],
            },
          }))
          return
        }
        if (action === 'read_wechat_draft') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, draft: { path: String(body.draftPath || 'alpha-post.md'), name: 'alpha-post.md', content: '# Alpha 首篇\n\n- **正文**: 完整草稿内容', bytes: 64, updatedAt: '2026-12-06T12:00:00.000Z' } }))
          return
        }
        if (action === 'save_wechat_draft' && state.contentStudio) {
          const p = String(body.draftPath || 'draft.md')
          if (!state.contentStudio.wechat.drafts.some(d => d.path === p)) {
            state.contentStudio.wechat.drafts.push({ path: p, name: p, bytes: 128, updatedAt: '2026-12-06T12:10:00.000Z' })
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, draft: { path: p, bytes: 128 }, state }))
          return
        }
        if (action === 'estimate_content_cost') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, estimate: { estimatedCny: 0.42, currency: 'CNY' } }))
          return
        }
        if (action === 'create_content_job' && state.contentStudio) {
          const track = String(body.track || 'image') as 'image' | 'storyboard' | 'music' | 'speech'
          const jobId = `job-${track}-${state.contentStudio.jobs.length + 1}`
          const job = {
            id: jobId,
            projectId: state.workspace.activeWorkspace?.id ?? 'ws-alpha',
            track,
            jobType: track,
            status: track === 'music' ? 'pending_configuration' : 'succeeded',
            prompt: String(body.prompt || ''),
            createdAt: '2026-12-06T12:15:00.000Z',
            updatedAt: '2026-12-06T12:15:00.000Z',
            previews: [{ assetId: `ast-${jobId}`, kind: (track === 'music' || track === 'speech' ? 'audio' : track === 'storyboard' ? 'video' : 'image') as 'image' | 'video' | 'audio', path: 'out', bytes: 1024, assetRef: `asset://${jobId}`, previewUrl: '' }],
            previewUrl: null,
            ...(track === 'music' ? { musicMeta: { enabled: false, configured: false, message: '已保存至 .scale/content/music/，配置 SUNO_API_KEY 后可在线生成', experimental: true } } : {}),
          }
          state.contentStudio.jobs.unshift(job)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, job, deduplicated: false, state }))
          return
        }
        if (action === 'decide_content_approval' && state.contentStudio) {
          const ap = state.contentStudio.approvals.find(a => a.id === body.approvalId)
          if (ap) ap.status = body.approve ? 'approved' : 'rejected'
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, decision: { ok: true }, state }))
          return
        }
        if (action === 'export_content_package' && state.contentStudio) {
          state.contentStudio.jobs.unshift({
            id: 'job-export-1', projectId: 'ws-alpha', track: 'export', jobType: 'export', status: 'succeeded',
            prompt: '多规格发布包导出', createdAt: '2026-12-06T12:20:00.000Z', updatedAt: '2026-12-06T12:20:00.000Z', previews: [], previewUrl: null,
          })
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, state }))
          return
        }
        if (action === 'feishu_qr_start') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true, action,
            qr: {
              ok: true, state: 'pending',
              loginUrl: 'https://open.feishu.cn/app/auth?code=demo',
              qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><rect x="2" y="2" width="7" height="7" fill="#000"/><rect x="12" y="2" width="7" height="7" fill="#000"/><rect x="2" y="12" width="7" height="7" fill="#000"/></svg>',
              expiresInSeconds: 180, message: '请使用飞书扫码完成授权',
            },
          }))
          return
        }
        if (action === 'feishu_qr_poll' && state.imHub) {
          state.imHub.feishuAuth = { cliAvailable: true, state: 'authorized', identity: 'maple@scale.dev', tenantName: 'SCALE Studio Org' }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, authStatus: { ok: true, state: 'authorized', identity: 'maple@scale.dev', tenantName: 'SCALE Studio Org', message: '授权成功' }, state }))
          return
        }
        if (action === 'feishu_list_chats') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true, action,
            chats: [
              { chatId: 'oc_alpha_1', name: 'SCALE 研发交付群', memberCount: 12 },
              { chatId: 'oc_alpha_2', name: '内容创作协同群', memberCount: 6 },
            ],
          }))
          return
        }
        if (action === 'save_im_channel' && state.imHub) {
          const kind = String(body.kind || 'wecom') as 'feishu' | 'wecom'
          const channel = {
            id: String(body.id || `ch-${kind}-1`), kind, name: String(body.name || kind),
            enabled: body.enabled !== false,
            secretRef: typeof body.secretRef === 'string' ? body.secretRef : undefined,
            targetId: typeof body.targetId === 'string' ? body.targetId : undefined,
            commandPrefix: String(body.commandPrefix || '/scale'),
            updatedAt: '2026-12-06T12:25:00.000Z',
          }
          const idx = state.imHub.channels.findIndex(c => c.id === channel.id)
          if (idx >= 0) state.imHub.channels[idx] = channel
          else state.imHub.channels.push(channel)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, channel, state }))
          return
        }
        if (action === 'test_im_channel') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, dispatch: { ok: true, dryRun: true, message: 'dry-run 测试消息已生成' } }))
          return
        }
        if (action === 'save_im_scenarios' && state.imHub) {
          Object.assign(state.imHub.scenarios, (body.scenarios ?? {}) as Record<string, boolean>)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, scenarios: state.imHub.scenarios, state }))
          return
        }
        if (action === 'preview_daily_digest' && state.imHub) {
          const digest = {
            generatedAt: '2026-12-06T12:30:00.000Z', projectDir: state.projectDir, projectName: 'Project Alpha',
            healthScore: 88, healthStatus: 'warn', totalObservations: 1,
            recentRuleHits: [{ ruleId: 'security-hardcoded-secret', count: 1 }],
            taskSummary: { total: 1, running: 0, completed: 0, blocked: 1 }, pendingCandidatesCount: 1,
            markdown: '# SCALE 每日巡检日报 · Project Alpha\n- 健康度: 88/100\n- 阻塞任务: 1 项',
          }
          state.imHub.dailyDigest = digest
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, digest, state }))
          return
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, action, state }))
        return
      }
      res.writeHead(404); res.end('Not found')
    })

    await new Promise<void>((resolveListen) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        baseUrl = `http://127.0.0.1:${port}`
        resolveListen()
      })
    })
    browser = await playwrightPkg!.chromium!.launch({ headless: true })
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    page.on('pageerror', err => pageErrors.push(err.message))
    await page.addInitScript(() => { window.localStorage.setItem('scale.studio.onboarding.v1', 'dismissed') })
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
  }, 60000)

  afterAll(async () => {
    try { await page?.close() } catch { /* ignore */ }
    try { await browser?.close() } catch { /* ignore */ }
    try { await new Promise<void>(resolveClose => server?.close(() => resolveClose())) } catch { /* ignore */ }
  })

  it('renders M1 Home Launchpad, Workspace Switcher isolation, Partitioned Doc Tree, and Light/Dark theme persistence', async () => {
    const shotDir = process.env.SCALE_V2_SCREENSHOT_DIR?.trim()
    if (shotDir) mkdirSync(shotDir, { recursive: true })

    // 1. Light theme toggle & persistence
    await page.getByTestId('theme-btn-light').click()
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light')

    // 2. Home Launchpad: ScoreRing, 7-day Sparkline, 5 Launch Cards, Actionable Inbox, L2 Self-Heal Preview
    await page.getByTestId('home-score-hero').waitFor({ state: 'visible' })
    await page.getByTestId('health-trend-chart-point-0').focus()
    await page.waitForFunction(() => document.querySelector('[data-testid="health-trend-chart-tooltip"]')?.textContent?.includes('2026-12-01'))
    for (const id of ['delivery', 'memory', 'prompts', 'content', 'governance']) {
      await page.getByTestId(`launch-card-${id}`).waitFor({ state: 'visible' })
    }
    await page.getByTestId('actionable-inbox').waitFor({ state: 'visible' })
    await page.getByText('禁止未授权表单提示小字').waitFor({ state: 'visible' })

    if (shotDir) {
      await page.evaluate(() => {
        const el = document.querySelector('main.content')
        if (el) el.scrollTop = 0
      })
      await page.screenshot({ path: join(shotDir, 'm1-light-home-launchpad.png') })
    }

    await page.getByTestId('launch-dispatch-delivery').click()
    expect(recordedActions.some(a => a.action === 'send_control_message')).toBe(true)

    await page.getByTestId('home-heal-preview-btn').click()
    await page.getByTestId('confirm-self-heal-btn').waitFor({ state: 'visible' })
    await page.locator('.drawer-head button', { hasText: '关闭' }).click()

    // 3. Partitioned Doc Tree & Split Markdown Editor in Alpha workspace
    await page.getByTestId('launch-open-delivery').click()
    await page.getByTestId('partitioned-doc-tree').waitFor({ state: 'visible' })
    for (const part of ['root', 'docs', 'reports', 'content']) {
      await page.getByTestId(`doc-group-${part}`).waitFor({ state: 'visible' })
    }
    await page.locator('[data-testid="doc-tree-node"][data-doc-path=".scale/content/alpha-post.md"]').click()
    await page.getByTestId('doc-editor-textarea').waitFor({ state: 'visible' })
    await page.getByTestId('doc-preview-pane').waitFor({ state: 'visible' })
    expect(await page.getByTestId('doc-preview-pane').textContent()).toContain('Project Alpha')
    await page.getByTestId('doc-editor-textarea').fill('# Alpha Content\n\n- **Verified** split preview')
    await page.waitForFunction(() => document.querySelector('[data-testid="doc-preview-pane"] strong')?.textContent === 'Verified')
    await page.getByTestId('doc-save-btn').click()
    expect(recordedActions.some(a => a.action === 'save_document' && a.docPath === '.scale/content/alpha-post.md')).toBe(true)

    // 4. Switch to Dark theme and capture Delivery Doc Tree screenshot
    await page.getByTestId('theme-btn-dark').click()
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark')
    await page.reload({ waitUntil: 'networkidle' })
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark')
    await page.locator('[data-testid="doc-tree-node"][data-doc-path=".scale/content/alpha-post.md"]').click()
    await page.getByTestId('doc-preview-pane').waitFor({ state: 'visible' })
    if (shotDir) {
      await page.screenshot({ path: join(shotDir, 'm1-dark-delivery-doc-tree.png') })
    }

    // 5. Switch Workspace via WorkspaceSwitcher & verify strict doc isolation
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'visible' })
    await page.locator('[data-testid="workspace-option-btn"][data-project-dir="f:/beta"]').click()
    await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/beta-only.md"]').waitFor({ state: 'visible' })
    expect(await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/alpha-arch.md"]').count()).toBe(0)
    expect(recordedActions.some(a => a.action === 'switch_workspace' && a.projectDir === 'f:/beta')).toBe(true)

    // 6. Register new workspace via topbar switcher
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('workspace-register-input').fill('f:/gamma')
    await page.getByTestId('workspace-register-btn').click()
    expect(recordedActions.some(a => a.action === 'register_workspace' && a.projectDir === 'f:/gamma')).toBe(true)

    // 7. Backward-compatible hash aliases (#monitoring -> Shield, #knowledge -> Memory)
    await page.evaluate(() => { window.location.hash = '#monitoring' })
    await page.getByTestId('shield-filter-input').waitFor({ state: 'visible' })
    await page.evaluate(() => { window.location.hash = '#knowledge' })
    await page.getByTestId('memory-search-input').waitFor({ state: 'visible' })

    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders M2 Multi-Provider Memory Hub (Memloom #1) and 3-Domain Prompt Library Workbench', async () => {
    const shotDir = process.env.SCALE_V2_SCREENSHOT_DIR?.trim()
    if (shotDir) mkdirSync(shotDir, { recursive: true })
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0

    await page.getByTestId('theme-btn-light').click()
    await page.goto(`${baseUrl}/#knowledge`, { waitUntil: 'networkidle' })

    // 1. Memory Hub providers (Memloom #1 + launch + toggle + priority + space binding + recall bench)
    await page.getByTestId('memory-hub-providers').waitFor({ state: 'visible' })
    await page.getByTestId('provider-card-memloom').getByText('#1 首选').waitFor({ state: 'visible' })
    await page.getByTestId('launch-memloom-btn').click()
    await page.getByText('Memloom Studio 已在后台启动').waitFor({ state: 'visible' })

    await page.getByTestId('provider-toggle-gbrain').click()
    await page.getByTestId('provider-up-gbrain').click()
    await page.getByTestId('memory-space-input').fill('alpha-space')
    await page.getByTestId('memory-space-bind-btn').click()

    await page.getByTestId('memory-recall-input').fill('鉴权幂等')
    await page.getByTestId('memory-recall-btn').click()
    await page.getByTestId('recall-result-item').first().waitFor({ state: 'visible' })
    expect(await page.getByTestId('recall-result-item').first().textContent()).toContain('Memloom #1')
    expect(recordedActions.some(a => a.action === 'test_memory_recall' && a.query === '鉴权幂等')).toBe(true)

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm2-light-memory-hub.png') })
    }

    // 2. Prompt Library Workbench: 3 domains, search, {{var}} live interpolation, copy, dispatch, fork, custom CRUD
    await page.locator('.subtab', { hasText: '提示词库' }).click()
    await page.getByTestId('prompt-scope-content').click()
    await page.getByTestId('prompt-item-cnt-wechat').waitFor({ state: 'visible' })
    await page.getByTestId('prompt-scope-all').click()

    await page.getByTestId('prompt-item-eng-arch').click()
    await page.getByTestId('prompt-var-project').fill('scale-engine')
    await page.getByTestId('prompt-var-module').fill('MemoryHub')
    await page.waitForFunction(() => document.querySelector('[data-testid="prompt-rendered-preview"]')?.textContent?.includes('scale-engine'))
    await page.getByTestId('prompt-dispatch-btn').click()
    expect(recordedActions.some(a => a.action === 'send_control_message' && String(a.text).includes('MemoryHub'))).toBe(true)

    await page.getByTestId('prompt-fav-eng-arch').click()
    await page.getByTestId('prompt-fork-btn').click()
    expect(recordedActions.some(a => a.action === 'fork_builtin_prompt' && a.builtinId === 'eng-arch')).toBe(true)

    await page.getByTestId('prompt-create-btn').click()
    await page.getByTestId('custom-prompt-title').fill('M2 自定义交付检查')
    await page.getByTestId('custom-prompt-template').fill('# 交付自检\n目标：{{goal}}')
    await page.getByTestId('prompt-save-custom-btn').click()
    await page.getByText('M2 自定义交付检查').first().waitFor({ state: 'visible' })

    await page.getByTestId('theme-btn-dark').click()
    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm2-dark-prompt-library.png') })
    }

    await page.getByTestId('prompt-delete-btn').click()
    expect(recordedActions.some(a => a.action === 'delete_custom_prompt')).toBe(true)
    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders M3 4-Track Content Studio (WeChat, Image, Video/Storyboard, Music/TTS)', async () => {
    const shotDir = process.env.SCALE_V2_SCREENSHOT_DIR?.trim()
    if (shotDir) mkdirSync(shotDir, { recursive: true })
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0

    await page.getByTestId('theme-btn-light').click()
    await page.goto(`${baseUrl}/#content`, { waitUntil: 'networkidle' })

    // 1. Readiness strip + config guide drawer (no secrets exposed)
    await page.getByTestId('content-readiness-bar').waitFor({ state: 'visible' })
    await page.getByTestId('content-config-btn').click()
    await page.getByText('SUNO_API_KEY').waitFor({ state: 'visible' })
    await page.locator('.drawer-head button', { hasText: '关闭' }).click()

    // 2. Track 1: WeChat 5-stage wizard + Dual Mode + draft split preview & save
    await page.getByTestId('wechat-stage-write').click()
    await page.getByTestId('wechat-topic-input').fill('AI Agent 治理实践')
    await page.getByTestId('wechat-build-prompt-btn').click()
    await page.getByTestId('wechat-prompt-preview').waitFor({ state: 'visible' })
    await page.getByTestId('wechat-dispatch-prompt-btn').click()
    expect(recordedActions.some(a => a.action === 'send_control_message')).toBe(true)

    await page.getByTestId('wechat-draft-item').first().click()
    await page.waitForFunction(() => document.querySelector('[data-testid="wechat-draft-preview"] strong')?.textContent === '正文')
    await page.getByTestId('wechat-save-draft-btn').click()
    expect(recordedActions.some(a => a.action === 'save_wechat_draft')).toBe(true)

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm3-light-content-wechat.png') })
    }

    // 3. Track 2: AI Image + Cost Estimate + Generate + Asset Gallery
    await page.locator('.subtab', { hasText: 'AI 生图' }).click()
    await page.getByTestId('image-prompt-input').fill('SCALE Studio 架构封面')
    await page.getByTestId('image-estimate-btn').click()
    await page.getByTestId('image-estimate-pill').waitFor({ state: 'visible' })
    expect(await page.getByTestId('image-estimate-pill').textContent()).toContain('0.42')
    await page.getByTestId('image-create-btn').click()
    await page.getByText('SCALE Studio 架构封面').first().waitFor({ state: 'visible' })
    await page.getByTestId('copy-asset-ref-btn').first().click()

    // 4. Track 3: Video & Storyboard + Approval + Export Package
    await page.locator('.subtab', { hasText: '视频与分镜' }).click()
    await page.getByTestId('video-approvals-card').waitFor({ state: 'visible' })
    await page.getByTestId('approval-approve-btn').click()
    expect(recordedActions.some(a => a.action === 'decide_content_approval' && a.approve === true)).toBe(true)
    await page.getByTestId('video-export-btn').first().click()
    expect(recordedActions.some(a => a.action === 'export_content_package')).toBe(true)

    await page.getByTestId('theme-btn-dark').click()
    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm3-dark-content-media.png') })
    }

    // 5. Track 4: Suno Music & TTS Speech
    await page.locator('.subtab', { hasText: '音乐与配音' }).click()
    await page.getByTestId('audio-prompt-input').fill('轻快科技感开场主题曲')
    await page.getByTestId('music-create-btn').click()
    await page.getByText('SUNO_API_KEY').waitFor({ state: 'visible' })
    expect(recordedActions.some(a => a.action === 'create_content_job' && a.track === 'music')).toBe(true)

    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders M4 Feishu QR Auth, 6 IM Closed-Loop Scenarios, Multi-IM Matrix & 5-Domain Navigation', async () => {
    const shotDir = process.env.SCALE_V2_SCREENSHOT_DIR?.trim()
    if (shotDir) mkdirSync(shotDir, { recursive: true })
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0

    await page.getByTestId('theme-btn-light').click()
    await page.goto(`${baseUrl}/#integrations`, { waitUntil: 'networkidle' })

    // 1. Feishu 1-click QR modal + SVG + poll -> authorized + chat selector bind
    await page.getByTestId('feishu-qr-card').waitFor({ state: 'visible' })
    await page.getByTestId('feishu-qr-start-btn').click()
    await page.getByTestId('feishu-qr-modal').waitFor({ state: 'visible' })
    await page.getByTestId('feishu-qr-svg').waitFor({ state: 'visible' })
    await page.getByTestId('feishu-qr-poll-btn').click()
    await page.getByTestId('feishu-chat-select').waitFor({ state: 'visible' })
    await page.locator('[data-testid="feishu-qr-modal"] button', { hasText: '关闭' }).click()
    await page.getByTestId('feishu-bind-chat-btn').click()
    expect(recordedActions.some(a => a.action === 'save_im_channel' && a.targetId === 'oc_alpha_1')).toBe(true)

    // 2. 6 IM closed-loop scenarios + Daily Digest preview + test message
    await page.getByTestId('im-scenarios-board').waitFor({ state: 'visible' })
    await page.getByTestId('im-scenario-contentCreationTrigger').click()
    expect(recordedActions.some(a => a.action === 'save_im_scenarios')).toBe(true)
    await page.getByTestId('preview-digest-btn').click()
    await page.getByTestId('digest-preview-card').waitFor({ state: 'visible' })
    expect(await page.getByTestId('digest-preview-card').textContent()).toContain('SCALE 每日巡检日报')

    // 3. Multi-IM Matrix: configure WeCom with $ENV_VAR masked ref & test connectivity
    await page.getByTestId('im-channels-matrix').waitFor({ state: 'visible' })
    await page.getByTestId('im-channel-card-wechat-readonly').getByText('只读情报').waitFor({ state: 'visible' })
    await page.getByTestId('im-channel-config-wecom').click()
    await page.getByTestId('im-secret-ref-input').fill('$WECOM_WEBHOOK_URL')
    await page.getByTestId('im-channel-save-btn').click()
    expect(recordedActions.some(a => a.action === 'save_im_channel' && a.kind === 'wecom' && a.secretRef === '$WECOM_WEBHOOK_URL')).toBe(true)

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm4-light-channels-qr.png') })
    }

    // 4. Governance & Hosts sub-tab in Dark theme + full 5-domain navigation + backward-compatible hashes
    await page.getByTestId('theme-btn-dark').click()
    await page.locator('.subtab', { hasText: '多平台插件' }).click()
    await page.getByText('Antigravity').first().waitFor({ state: 'visible' })
    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm4-dark-governance.png') })
    }

    for (const hash of ['#overview', '#documents', '#agentos', '#monitoring', '#knowledge', '#prompts', '#content', '#standards', '#evolution', '#workspace']) {
      await page.evaluate((h) => { window.location.hash = h }, hash)
      await page.waitForTimeout(40)
    }
    expect(pageErrors).toEqual([])
  }, 60000)
})
