import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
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
import { buildLaunchArgs, closeBrowserBounded, closeServerBounded, resolvePlaywrightChromium } from './playwrightTestHelper.js'

const { playwrightPkg, chromiumReady, executablePath } = resolvePlaywrightChromium()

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
      discoveredWorkspaces: [
        { projectDir: 'f:/discovered-app', name: 'discovered-app', sources: ['trae', 'claude-code'], hasGit: true, hasScale: false, registered: false },
      ],
      hostDiscovery: {
        currentHostId: 'antigravity',
        scannedAt: '2026-12-07T12:00:00.000Z',
        hosts: [
          {
            hostId: 'antigravity',
            displayName: 'Antigravity',
            kind: 'agent-platform',
            detected: true,
            isCurrentHost: true,
            workspaceCount: 1,
            sessionCount: 1,
            activeSessionCount: 1,
            workspaces: [{ projectDir: 'f:/alpha', name: 'Alpha', sources: ['antigravity'], hasGit: true, hasScale: true, registered: true }],
            sessions: [{ id: 'agy-s1', hostId: 'antigravity', title: 'Antigravity 修复会话', workspacePath: 'f:/alpha', workspaceName: 'Alpha', active: true, updatedAt: '2026-12-07T12:00:00.000Z' }],
          },
          {
            hostId: 'dsh',
            displayName: 'DSH / Claude Desktop',
            kind: 'agent-platform',
            detected: true,
            isCurrentHost: false,
            workspaceCount: 1,
            sessionCount: 1,
            activeSessionCount: 0,
            workspaces: [{ projectDir: 'f:/discovered-app', name: 'discovered-app', sources: ['dsh'], hasGit: true, hasScale: false, registered: false }],
            sessions: [{ id: 'dsh-s1', hostId: 'dsh', title: 'DSH 原型评审', workspacePath: 'f:/discovered-app', workspaceName: 'discovered-app', active: false, model: 'claude-4', updatedAt: '2026-12-07T11:00:00.000Z' }],
          },
        ],
        allWorkspaces: [
          { projectDir: 'f:/discovered-app', name: 'discovered-app', sources: ['trae', 'claude-code'], hasGit: true, hasScale: false, registered: false },
        ],
        totalSessions: 2,
        activeSessions: 1,
      },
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
      settings: {
        configPath: '~/.scale/content-studio.json',
        channels: [
          { id: 'default', name: 'OpenAI 官方', presetId: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', videoModel: 'sora-2', allowLocal: false, enabled: true, secretConfigured: false },
        ],
        activeImageChannelId: 'default',
        activeVideoChannelId: 'default',
        image: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-image-1', allowLocal: false, secretConfigured: false, envOverridden: false },
        speech: { mode: 'off', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy', secretConfigured: false, envOverridden: false },
        video: { mode: 'off', envOverridden: false },
        music: { experimentalEnabled: false, sunoBaseUrl: '', envOverridden: false },
        budget: { dailyBudgetCny: 100, approvalMode: 'threshold', approvalThresholdCny: 5, envOverridden: false },
        wechat: { appId: '', defaultAuthor: 'SCALE Team', defaultTheme: 'editorial', secretConfigured: false },
      },
      diagnostics: [
        { id: 'diag-1', timestamp: '2026-12-07T12:00:00.000Z', scope: 'provider', level: 'info', summary: 'OpenAI 通道就绪', latencyMs: 112 },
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
        { kind: 'discord', name: 'Discord Webhook / Bot', description: 'Discord 频道通知与指令同步', supportsOutbound: true, supportsInboundCommands: true, requiredSecretEnvHint: '$DISCORD_WEBHOOK_URL' },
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
      governance: {
        acceptMode: 'observe',
        groupTrigger: 'mention-only',
        allowedSenders: ['ou_maple'],
        updatedAt: '2026-12-06T12:00:00.000Z',
      },
      outbox: [
        {
          id: 'outbox-1',
          channelId: 'ch-feishu-1',
          kind: 'feishu',
          targetId: 'oc_alpha_1',
          text: 'Init Ping',
          status: 'dry-run',
          attempts: 1,
          summary: '飞书预演投递成功',
          createdAt: '2026-12-06T12:00:00.000Z',
          updatedAt: '2026-12-06T12:00:00.000Z',
        },
      ],
      dailyDigest: null,
    },
    contextDiet: {
      generatedAt: '2026-12-06T12:00:00.000Z',
      grade: 'moderate',
      estimatedStaticTokens: 5400,
      savedTokens7d: 8900,
      cacheSavedTokens7d: 3200,
      totalFilesScanned: 4,
      items: [
        { id: 'r1', label: 'AGENTS.md', category: 'project-rules', path: 'AGENTS.md', bytes: 6400, estimatedTokens: 2100, status: 'warn', tip: '体积偏大（≥1200 tokens）' },
      ],
      recommendations: [
        { id: 'rec1', title: '精简 AGENTS.md（预计省 ~900 tokens/轮）', savingEstimateTokens: 900, actionPrompt: '压缩 AGENTS.md 示例' },
      ],
    },
    playbooks: [
      { id: 'delivery', title: '研发交付闭环', summary: '项目分区文档树、Artifact 状态机、AgentOS 队列与 Shield 防线。', icon: 'layers', domain: 'delivery', subTab: 'documents', steps: ['核对文档', '运行 verify'], promptTemplate: '在 {{projectDir}} 执行闭环', builtin: true },
      { id: 'memory', title: '记忆沉淀与防线', summary: '多源记忆检索与知识沉淀。', icon: 'book', domain: 'memory-prompts', subTab: 'memory', steps: ['检索记忆'], promptTemplate: '梳理 {{projectDir}} 记忆', builtin: true },
      { id: 'prompts', title: 'Prompt 结构化工坊', summary: '结构化工程 Prompt 生成。', icon: 'sparkles', domain: 'memory-prompts', subTab: 'prompts', steps: ['选模板'], promptTemplate: '生成 {{projectDir}} Prompt', builtin: true },
      { id: 'content', title: '内容与多媒体工坊', summary: '公众号推草稿箱与导演分镜。', icon: 'palette', domain: 'content', subTab: 'wechat', steps: ['排版推稿'], promptTemplate: '规划 {{projectDir}} 物料', builtin: true },
      { id: 'governance', title: '通道协同与宿主同步', summary: '多 IM 通道与多宿主同步。', icon: 'sliders', domain: 'channels-governance', subTab: 'agents', steps: ['同步规则'], promptTemplate: '检查 {{projectDir}} 通道', builtin: true },
    ],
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
  const expectRecordedAction = (predicate: (a: Record<string, unknown>) => boolean) =>
    expect.poll(() => recordedActions.some(predicate), { timeout: 5000, interval: 25 }).toBe(true)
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
      if (req.method === 'GET' && url.startsWith('/api/studio/knowledge/document/raw')) {
        res.writeHead(200, { 'Content-Type': 'image/png' })
        res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'))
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
          if (docPath.endsWith('.png')) {
            res.end(JSON.stringify({
              ok: true,
              action,
              document: {
                path: docPath,
                kind: 'image',
                mimeType: 'image/png',
                editable: false,
                content: '',
                dataUri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
                bytes: 68,
              },
            }))
            return
          }
          res.end(JSON.stringify({
            ok: true,
            action,
            document: {
              path: docPath,
              kind: 'markdown',
              editable: true,
              content: `# ${docPath}\n\n## Section One\n\n- **Project**: ${state.workspace.activeWorkspace?.name}\n\n## Section Two\n\n| Key | Value |\n| --- | --- |\n| Mode | v3 |\n\n\`\`\`mermaid\nflowchart LR\n  A[Start] --> B[End]\n\`\`\``,
              bytes: 164,
            },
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
          res.end(JSON.stringify({ ok: true, action, job: state.contentStudio.jobs[0], state }))
          return
        }
        if (action === 'save_content_config' && state.contentStudio?.settings) {
          const img = (body.image as Record<string, unknown> | undefined) ?? {}
          const bud = (body.budget as Record<string, unknown> | undefined) ?? {}
          state.contentStudio.settings.image.model = String(img.model || state.contentStudio.settings.image.model)
          state.contentStudio.settings.budget.dailyBudgetCny = Number(bud.dailyBudgetCny ?? state.contentStudio.settings.budget.dailyBudgetCny)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, settings: state.contentStudio.settings, state }))
          return
        }
        if (action === 'test_content_provider') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, providerTest: { ok: true, target: String(body.target || 'image'), status: 200, message: '连通正常 (HTTP 200)' } }))
          return
        }
        if (action === 'preview_wechat_html' || action === 'push_wechat_draft') {
          const md = String(body.markdown || '')
          const theme = (String(body.theme || 'editorial') as 'editorial')
          const preview = {
            title: String(body.title || 'Alpha 首篇'),
            author: String(body.author || 'SCALE Team'),
            digest: '摘要预览',
            theme,
            html: `<section data-theme="${theme}"><h1>${String(body.title || 'Alpha 首篇')}</h1><p>${md.length} chars · <strong>正文</strong></p></section>`,
            wordCount: 42,
            readingMinutes: 1,
            missingFields: body.thumbMediaId ? [] : ['封面 media_id'],
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, wechatPreview: preview, wechatPush: { ok: true, dryRun: true, preview, message: '已完成公众号排版与字段预演校验' } }))
          return
        }
        if (action === 'plan_director_storyboard') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            directorShots: [
              { id: 'shot-1', title: '1. 开场定调', shotType: 'establishing', cameraMove: 'zoom-in', durationSec: 4, visualPrompt: '主视觉开场', narration: '开场旁白' },
              { id: 'shot-2', title: '2. 痛点场景', shotType: 'medium', cameraMove: 'pan-left', durationSec: 4, visualPrompt: '场景痛点', narration: '痛点说明' },
              { id: 'shot-3', title: '3. 核心演示', shotType: 'demo', cameraMove: 'dolly', durationSec: 4, visualPrompt: '工作流演示', narration: '演示旁白' },
              { id: 'shot-4', title: '4. 收束落版', shotType: 'cta', cameraMove: 'static', durationSec: 4, visualPrompt: '品牌标语', narration: '立即体验' },
            ],
          }))
          return
        }
        if (action === 'analyze_context_diet' && state.contextDiet) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, contextDiet: state.contextDiet, state }))
          return
        }
        if (action === 'save_playbook' && state.playbooks) {
          const pb = {
            id: `custom-${state.playbooks.length + 1}`,
            title: String(body.title || '自定义剧本'),
            summary: String(body.summary || '自定义工作流'),
            icon: 'zap' as const,
            domain: 'delivery' as const,
            subTab: 'documents',
            steps: Array.isArray(body.steps) ? body.steps.map(String) : ['执行'],
            promptTemplate: String(body.promptTemplate || ''),
            builtin: false,
          }
          state.playbooks.push(pb)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, playbook: pb, playbooks: state.playbooks, state }))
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
            secretRef: body.secretPlaintext ? `vault:channel_${kind}` : typeof body.secretRef === 'string' ? body.secretRef : undefined,
            secretHint: body.secretPlaintext ? 'https://***hook' : undefined,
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
        if (action === 'save_im_governance' && state.imHub) {
          const patch = (body.policy ?? {}) as Partial<NonNullable<typeof state.imHub.governance>>
          state.imHub.governance = {
            acceptMode: patch.acceptMode ?? 'observe',
            groupTrigger: patch.groupTrigger ?? 'mention-only',
            allowedSenders: patch.allowedSenders ?? [],
            updatedAt: '2026-12-06T12:26:00.000Z',
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, governance: state.imHub.governance, state }))
          return
        }
        if (action === 'retry_im_outbox' && state.imHub?.outbox) {
          const rec = state.imHub.outbox.find(r => r.id === body.receiptId)
          if (rec) rec.attempts += 1
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, receipt: rec, state }))
          return
        }
        if (action === 'test_im_channel') {
          const rec = {
            id: `out_${Date.now()}`,
            channelId: String(body.channelId || 'wecom-default'),
            kind: 'wecom' as const,
            text: String(body.text || '测试消息'),
            status: body.dryRun === false ? ('sent' as const) : ('dry-run' as const),
            attempts: 1,
            createdAt: '2026-12-08T10:00:00.000Z',
            summary: body.dryRun === false ? '测试消息已送达' : 'dry-run 测试消息已生成',
          }
          state.imHub?.outbox.unshift(rec)
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, dispatch: { ok: true, dryRun: body.dryRun !== false, message: rec.summary, summary: rec.summary }, receipt: rec, state }))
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
        if (action === 'get_im_onboarding_kit') {
          const kitKind = String(body.kind || 'slack')
          const docsUrl = kitKind === 'wecom'
            ? 'https://developer.work.weixin.qq.com/document/path/91770'
            : 'https://api.slack.com/messaging/webhooks'
          const actionUrl = kitKind === 'wecom'
            ? 'https://login.work.weixin.qq.com/wwlogin/sso/login?appid=wwCorpDemo'
            : 'https://api.slack.com/apps?new_app=1&manifest_yaml=demo'
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            onboardingKit: {
              kind: kitKind,
              displayName: kitKind,
              autoBindMode: kitKind === 'wecom' ? 'webhook-url' : 'slack-manifest',
              consoleUrl: kitKind === 'wecom' ? 'https://work.weixin.qq.com/wework_admin/frame' : 'https://api.slack.com/apps',
              consoleLabel: `打开 ${kitKind} 控制台`,
              docsUrl,
              actionUrl,
              qrSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21" fill="#fff"/><rect x="2" y="2" width="7" height="7" fill="#000"/></svg>',
              guideSteps: ['打开官方后台', '保存凭据并测试'],
            },
          }))
          return
        }
        if (action === 'save_content_channel' && state.contentStudio?.settings) {
          const chId = String(body.id || 'siliconflow')
          state.contentStudio.settings.channels = [
            ...(state.contentStudio.settings.channels ?? []),
            { id: chId, name: String(body.name || chId), presetId: String(body.presetId || ''), baseUrl: String(body.baseUrl || ''), model: String(body.model || 'FLUX.1'), allowLocal: false, enabled: true, secretConfigured: true },
          ]
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, settings: state.contentStudio.settings, state }))
          return
        }
        if (action === 'discover_content_models') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            discoveredModels: { ok: true, baseUrl: String(body.baseUrl || ''), models: ['FLUX.1-dev', 'Kolors'], message: '成功获取 2 个可用模型' },
            state,
          }))
          return
        }
        if (action === 'enhance_content_prompt') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            enhancedPrompt: { enhancedPrompt: `${String(body.prompt || '')}，柔和棚拍主光`, addedElements: ['专业打光'] },
          }))
          return
        }
        if (action === 'open_external_url') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, external: { ok: true, url: String(body.url || ''), opened: true, message: '已在浏览器打开' } }))
          return
        }
        if (action === 'load_canvas' || action === 'save_canvas' || action === 'rename_canvas' || action === 'delete_canvas') {
          const canvas = (body.canvas as Record<string, unknown> | undefined) ?? {
            id: String(body.canvasId || 'default'),
            schemaVersion: 1,
            title: String(body.title || '主视觉到短视频协同画布'),
            updatedAt: '2026-12-08T00:00:00.000Z',
            nodes: [
              { id: 'n_prompt', kind: 'text', title: '核心创意脚本', x: 40, y: 80, width: 240, height: 150, prompt: 'Test prompt', status: 'done' },
              { id: 'n_gen_img', kind: 'generate-image', title: 'AI 主视觉生图', x: 350, y: 120, width: 250, height: 160, prompt: 'Hero banner', status: 'idle' },
            ],
            edges: [{ id: 'e_1', from: 'n_prompt', to: 'n_gen_img' }],
          }
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            canvas,
            canvasList: [{ id: String(canvas.id || 'default'), title: String(canvas.title || '画布'), updatedAt: '2026-12-08T00:00:00.000Z', nodeCount: 2 }],
          }))
          return
        }
        if (action === 'list_pose_presets' || action === 'save_pose_preset' || action === 'delete_pose_preset') {
          const customPoses = action === 'save_pose_preset'
            ? [{ id: 'custom_1', name: String(body.name || '测试姿势'), category: '自定义姿势', createdAt: '2026-12-08T00:00:00.000Z', params: (body.params as Record<string, number>) ?? {} }]
            : []
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, customPoses }))
          return
        }
        if (action === 'save_pose_asset') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, action, asset: { path: '.scale/media/poses/hero-1.png', bytes: 128 } }))
          return
        }
        if (action === 'list_comfyui_templates') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            comfyTemplates: [
              {
                id: 'comfy-img2img-pose',
                name: '姿态引导重绘',
                description: 'ControlNet / Img2Img',
                workflowJson: JSON.stringify({ '1': { inputs: { image: '{{image}}', ckpt_name: '{{checkpoint}}', text: '{{prompt}}' } } }),
              },
            ],
          }))
          return
        }
        if (action === 'probe_comfyui') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            comfyProbe: { ok: true, baseUrl: 'http://127.0.0.1:8188', gpuName: 'RTX 4090', checkpoints: ['flux1-dev.safetensors'], loras: ['detail.safetensors'], message: 'ComfyUI 已就绪' },
          }))
          return
        }
        if (action === 'run_comfyui') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({
            ok: true,
            action,
            comfyRun: { ok: true, baseUrl: 'http://127.0.0.1:8188', promptId: 'p-1', status: 'completed', outputUrls: ['/api/studio/knowledge/document/raw?path=out.png'], message: '生成完成，共 1 张输出' },
          }))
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
    browser = await playwrightPkg!.chromium!.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: buildLaunchArgs(executablePath),
    })
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
    page.on('pageerror', err => pageErrors.push(err.message))
    await page.addInitScript(() => { window.localStorage.setItem('scale.studio.onboarding.v1', 'dismissed') })
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
  }, 60000)

  afterAll(async () => {
    try { await page?.close() } catch { /* ignore */ }
    await closeBrowserBounded(browser, 5_000)
    await closeServerBounded(server, 5_000)
  }, 30000)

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
    await page.getByTestId('context-diet-card').waitFor({ state: 'visible' })
    await page.getByTestId('workflow-trace-card').waitFor({ state: 'visible' })

    // Create a custom Playbook via UI drawer
    await page.getByTestId('playbook-create-btn').click()
    await page.getByTestId('playbook-title-input').fill('发版冒烟剧本')
    await page.getByTestId('playbook-save-btn').click()
    await page.getByTestId('launch-card-custom-6').getByText('发版冒烟剧本').waitFor({ state: 'visible' })
    await expectRecordedAction(a => a.action === 'save_playbook')

    if (shotDir) {
      await page.evaluate(() => {
        const el = document.querySelector('main.content')
        if (el) el.scrollTop = 0
      })
      await page.screenshot({ path: join(shotDir, 'm1-light-home-launchpad.png') })
    }

    await page.getByTestId('launch-dispatch-delivery').click()
    await expectRecordedAction(a => a.action === 'send_control_message')

    await page.getByTestId('home-heal-preview-btn').click()
    await page.getByTestId('confirm-self-heal-btn').waitFor({ state: 'visible' })
    await page.locator('.drawer-panel:not([data-state="exiting"]) .drawer-head button', { hasText: '关闭' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.drawer-backdrop').length === 0, { timeout: 5_000 })

    // 3. Partitioned Doc Tree & Split Markdown Editor in Alpha workspace
    await page.getByTestId('launch-open-delivery').click()
    await page.getByTestId('partitioned-doc-tree').waitFor({ state: 'visible' })
    for (const part of ['root', 'docs', 'reports', 'content']) {
      await page.getByTestId(`doc-group-${part}`).waitFor({ state: 'visible' })
    }
    await page.locator('[data-testid="doc-tree-node"][data-doc-path=".scale/content/alpha-post.md"]').click()
    await page.getByTestId('doc-editor-textarea').waitFor({ state: 'visible' })
    await page.getByTestId('doc-preview-pane').waitFor({ state: 'visible' })
    await page.getByTestId('preview-toc').waitFor({ state: 'visible' })
    expect(await page.getByTestId('doc-preview-pane').textContent()).toContain('Project Alpha')
    expect(await page.locator('[data-testid="doc-preview-pane"] .mm-svg').count()).toBeGreaterThanOrEqual(1)
    expect(await page.locator('[data-testid="doc-preview-pane"] .md-table').count()).toBeGreaterThanOrEqual(1)
    await page.getByTestId('doc-editor-textarea').fill('# Alpha Content\n\n- **Verified** split preview')
    await page.waitForFunction(() => document.querySelector('[data-testid="doc-preview-pane"] strong')?.textContent === 'Verified')
    await page.getByTestId('doc-save-btn').click()
    await expectRecordedAction(a => a.action === 'save_document' && a.docPath === '.scale/content/alpha-post.md')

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

    // 5. Switch Workspace via WorkspaceSwitcher & verify host discovery + strict doc isolation
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('workspace-switcher-menu').waitFor({ state: 'visible' })
    await page.getByTestId('workspace-discovered-list').waitFor({ state: 'visible' })
    await page.locator('[data-testid="workspace-option-btn"][data-project-dir="f:/beta"]').click()
    await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/beta-only.md"]').waitFor({ state: 'visible' })
    expect(await page.locator('[data-testid="doc-tree-node"][data-doc-path="docs/alpha-arch.md"]').count()).toBe(0)
    await expectRecordedAction(a => a.action === 'switch_workspace' && a.projectDir === 'f:/beta')

    // 6. Register new workspace via topbar switcher
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('workspace-register-input').fill('f:/gamma')
    await page.getByTestId('workspace-register-btn').click()
    await expectRecordedAction(a => a.action === 'register_workspace' && a.projectDir === 'f:/gamma')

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
    await page.getByText(/全局记忆引擎/).waitFor({ state: 'visible' })

    await page.getByTestId('memory-recall-input').fill('鉴权幂等')
    await page.getByTestId('memory-recall-btn').click()
    await page.getByTestId('recall-result-item').first().waitFor({ state: 'visible' })
    expect(await page.getByTestId('recall-result-item').first().textContent()).toContain('Memloom #1')
    await expectRecordedAction(a => a.action === 'test_memory_recall' && a.query === '鉴权幂等')

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm2-light-memory-hub.png') })
    }

    // 2. Prompt Library Workbench: 3 domains, search, {{var}} live interpolation, copy, dispatch, fork, custom CRUD
    await page.locator('.subtab', { hasText: '提示词工坊' }).click()
    await page.getByTestId('prompt-scope-content').click()
    await page.getByTestId('prompt-item-cnt-wechat').waitFor({ state: 'visible' })
    await page.getByTestId('prompt-scope-all').click()

    await page.getByTestId('prompt-item-eng-arch').click()
    await page.getByTestId('prompt-var-project').fill('scale-engine')
    await page.getByTestId('prompt-var-module').fill('MemoryHub')
    await page.waitForFunction(() => document.querySelector('[data-testid="prompt-rendered-preview"]')?.textContent?.includes('scale-engine'))
    await page.getByTestId('prompt-dispatch-btn').click()
    await expectRecordedAction(a => a.action === 'send_control_message' && String(a.text).includes('MemoryHub'))

    await page.getByTestId('prompt-fav-eng-arch').click()
    await page.getByTestId('prompt-fork-btn').click()
    await expectRecordedAction(a => a.action === 'fork_builtin_prompt' && a.builtinId === 'eng-arch')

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
    await page.getByTestId('prompt-delete-confirm-ok').click()
    await expectRecordedAction(a => a.action === 'delete_custom_prompt')
    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders M3 4-Track Content Studio (WeChat, Image, Video/Storyboard, Music/TTS)', async () => {
    const shotDir = process.env.SCALE_V2_SCREENSHOT_DIR?.trim()
    if (shotDir) mkdirSync(shotDir, { recursive: true })
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0

    await page.getByTestId('theme-btn-light').click()
    await page.goto(`${baseUrl}/#image`, { waitUntil: 'networkidle' })

    // 1. Readiness strip + Editable Content Config Drawer (test connection + save config)
    await page.getByTestId('content-readiness-bar').waitFor({ state: 'visible' })
    await page.getByTestId('content-config-btn').click()
    await page.getByTestId('content-image-model').fill('gpt-image-2')
    await page.getByTestId('content-test-provider-btn').click()
    await page.getByTestId('content-provider-test-result').waitFor({ state: 'visible' })
    await page.getByTestId('content-save-config-btn').click()
    await expectRecordedAction(a => a.action === 'save_content_config')
    await page.locator('.drawer-panel:not([data-state="exiting"]) .drawer-head button', { hasText: '关闭' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.drawer-backdrop').length === 0, { timeout: 5_000 })

    // 2. Track 1: WeChat 5-stage wizard + 14-theme preview + phone toggle + draft push drawer
    await page.goto(`${baseUrl}/#content`, { waitUntil: 'networkidle' })
    await page.getByTestId('desk-insp-wizard').click()
    await page.getByTestId('wechat-stage-write').click()
    await page.getByTestId('wechat-topic-input').fill('AI Agent 治理实践')
    await page.getByTestId('wechat-build-prompt-btn').click()
    await page.getByTestId('wechat-prompt-preview').waitFor({ state: 'visible' })
    await page.getByTestId('wechat-dispatch-prompt-btn').click()
    await expectRecordedAction(a => a.action === 'send_control_message')

    await page.getByTestId('desk-insp-preview').click()
    await page.getByTestId('wechat-draft-item').first().click()
    await page.waitForFunction(() => document.querySelector('[data-testid="wechat-draft-preview"] strong')?.textContent === '正文')
    await page.getByTestId('wechat-theme-select').selectOption('tech-mono')
    await expectRecordedAction(a => a.action === 'preview_wechat_html')
    await page.getByTestId('wechat-phone-toggle').click()
    await page.getByTestId('wechat-save-draft-btn').click()
    await expectRecordedAction(a => a.action === 'save_wechat_draft')
    await page.getByTestId('wechat-push-open-btn').click()
    await page.getByTestId('wechat-push-dryrun-btn').click()
    await page.getByTestId('wechat-push-result').waitFor({ state: 'visible' })
    await page.locator('.drawer-panel:not([data-state="exiting"]) .drawer-head button', { hasText: '关闭' }).first().click()
    await page.waitForFunction(() => document.querySelectorAll('.drawer-backdrop').length === 0, { timeout: 5_000 })

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm3-light-content-wechat.png') })
    }

    // 3. Track 2: AI Image + Cost Estimate + Generate + Asset Gallery & Lightbox
    await page.getByTestId('nav-item-media-hub').click()
    await page.locator('.subtab', { hasText: 'AI 生图' }).click()
    await page.getByTestId('image-prompt-input').fill('SCALE Studio 架构封面')
    await page.getByTestId('image-estimate-btn').click()
    await page.getByTestId('image-estimate-pill').waitFor({ state: 'visible' })
    expect(await page.getByTestId('image-estimate-pill').textContent()).toContain('0.42')
    await page.getByTestId('image-create-btn').click()
    await page.getByText('SCALE Studio 架构封面').first().waitFor({ state: 'visible' })
    await page.getByTestId('media-lightbox-open').first().click()
    await page.getByTestId('media-lightbox').waitFor({ state: 'visible' })
    await page.getByTestId('media-lightbox-close').click()
    await page.getByTestId('copy-asset-ref-btn').first().click()

    // 4. Track 3: Video & Storyboard + Director Pre-Plan + Approval + Export Package
    await page.locator('.subtab', { hasText: '视频与分镜' }).click()
    await page.getByTestId('video-prompt-input').fill('30 秒发布片')
    await page.getByTestId('director-plan-btn').click()
    await page.getByTestId('director-shot-card').first().waitFor({ state: 'visible' })
    await page.getByTestId('video-approvals-card').waitFor({ state: 'visible' })
    await page.getByTestId('approval-approve-btn').click()
    await expectRecordedAction(a => a.action === 'decide_content_approval' && a.approve === true)
    await page.getByTestId('video-export-btn').first().click()
    await expectRecordedAction(a => a.action === 'export_content_package')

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
    await expectRecordedAction(a => a.action === 'create_content_job' && a.track === 'music')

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
    await expectRecordedAction(a => a.action === 'save_im_channel' && a.targetId === 'oc_alpha_1')

    // 2. Multi-IM Matrix (7 channels, clear descriptions) + configure WeCom with $ENV_VAR masked ref & Vault option
    await page.getByTestId('im-channels-matrix').waitFor({ state: 'visible' })
    await page.getByTestId('im-channel-card-wechat-readonly').getByText('只读情报').waitFor({ state: 'visible' })
    await page.getByTestId('im-channel-card-discord').waitFor({ state: 'visible' })
    await page.getByTestId('im-channel-config-wecom').click()
    await page.getByTestId('im-secret-vault-input').waitFor({ state: 'visible' })
    await page.getByTestId('im-cred-mode-env').click()
    await page.getByTestId('im-secret-ref-input').fill('$WECOM_WEBHOOK_URL')
    await page.getByTestId('im-channel-save-btn').click()
    await expectRecordedAction(a => a.action === 'save_im_channel' && a.kind === 'wecom' && a.secretRef === '$WECOM_WEBHOOK_URL')

    // 3. IM Governance (off/observe/auto) + 6 IM closed-loop scenarios + Daily Digest preview + Outbox receipts
    await page.getByTestId('im-scenarios-board').waitFor({ state: 'visible' })
    await page.getByTestId('im-accept-auto').click()
    await page.getByTestId('im-governance-save-btn').click()
    await expectRecordedAction(a => a.action === 'save_im_governance')
    await page.getByTestId('im-scenario-contentCreationTrigger').click()
    await expectRecordedAction(a => a.action === 'save_im_scenarios')
    await page.getByTestId('preview-digest-btn').click()
    await page.getByTestId('digest-preview-card').waitFor({ state: 'visible' })
    expect(await page.getByTestId('digest-preview-card').textContent()).toContain('SCALE 每日巡检日报')
    await page.getByTestId('im-outbox-panel').waitFor({ state: 'visible' })
    await page.getByTestId('im-outbox-retry-outbox-1').click()
    await expectRecordedAction(a => a.action === 'retry_im_outbox' && a.receiptId === 'outbox-1')

    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm4-light-channels-qr.png') })
    }

    // 4. Governance & Hosts sub-tab in Dark theme + full 5-domain navigation + backward-compatible hashes
    await page.getByTestId('theme-btn-dark').click()
    await page.getByTestId('nav-item-agents').click()
    await page.getByText('Antigravity').first().waitFor({ state: 'visible' })
    if (shotDir) {
      await page.evaluate(() => { const el = document.querySelector('main.content'); if (el) el.scrollTop = 0 })
      await page.screenshot({ path: join(shotDir, 'm4-dark-governance.png') })
    }

    for (const hash of ['#overview', '#documents', '#agentos', '#monitoring', '#knowledge', '#prompts', '#content', '#standards', '#evolution', '#workspace']) {
      await page.evaluate((h) => { window.location.hash = h }, hash)
      await page.waitForFunction((expected) => window.location.hash === expected, hash)
      await page.locator('main.content').waitFor({ state: 'visible' })
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
    }
    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders Studio v4 host isolation filter, session picker modal, IM QR onboarding & 3-column Content Workbench', async () => {
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0
    await page.goto(`${baseUrl}/#overview`, { waitUntil: 'networkidle' })

    // 1. Host filter pills + SessionPickerModal
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('host-filter-dsh').click()
    await page.getByTestId('open-session-picker-btn').click()
    await page.getByTestId('session-picker-modal').waitFor({ state: 'visible' })
    await page.getByTestId('session-host-tab-dsh').click()
    await page.getByText('DSH 原型评审').waitFor({ state: 'visible' })
    await page.locator('[data-testid="session-picker-modal"] button').first().click()

    // 2. IM QR Onboarding Modal (default subtab '飞书与外部通道') & Host isolated sessions card ('Agent 控制队列')
    await page.goto(`${baseUrl}/#integrations`, { waitUntil: 'networkidle' })
    await page.getByTestId('im-channel-guide-slack').click()
    await page.getByTestId('im-onboarding-modal-slack').waitFor({ state: 'visible' })
    await page.getByTestId('im-onboarding-qr-box').waitFor({ state: 'visible' })
    await page.getByTestId('im-modal-console-btn-slack').click()
    await expectRecordedAction(a => a.action === 'open_external_url')
    await page.locator('[data-testid="im-onboarding-modal-slack"] button').first().click()
    await page.locator('.subtab', { hasText: '控制队列' }).click()
    await page.getByTestId('host-sessions-isolation-card').waitFor({ state: 'visible' })

    // 3. Content Studio v4: presets + 3-column workbench + templates + inspiration + diagnostics
    await page.goto(`${baseUrl}/#image`, { waitUntil: 'networkidle' })
    await page.getByTestId('content-config-btn').click()
    await page.getByTestId('content-preset-grid').waitFor({ state: 'visible' })
    await page.getByTestId('preset-chip-siliconflow').click()
    await page.getByTestId('content-save-channel-btn').click()
    await expectRecordedAction(a => a.action === 'save_content_channel')
    await page.locator('.drawer-panel:not([data-state="exiting"]) .drawer-head button', { hasText: '关闭' }).click()
    await page.waitForFunction(() => document.querySelectorAll('.drawer-backdrop').length === 0, { timeout: 5_000 })

    await page.getByTestId('image-workbench-grid').waitFor({ state: 'visible' })
    await page.getByTestId('studio-param-pills').waitFor({ state: 'visible' })
    await page.getByTestId('inspiration-wall').waitFor({ state: 'visible' })
    await page.getByTestId('studio-history-rail').waitFor({ state: 'visible' })
    await page.getByTestId('inspiration-card-insp-1').click()
    await page.getByTestId('image-enhance-btn').click()
    await expectRecordedAction(a => a.action === 'enhance_content_prompt')

    await page.getByTestId('content-diagnostics-btn').click()
    await page.getByTestId('content-diagnostics-drawer').waitFor({ state: 'visible' })
    expect(pageErrors).toEqual([])
  }, 60000)

  it('renders Studio v5 Explorer gallery, Pose Studio, Infinite Canvas, ComfyUI, Dual Code-Video & Settings Center', async () => {
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    const heroDoc = { path: 'assets/hero.png', name: 'hero.png', bytes: 2048, group: 'content' as const, kind: 'image' as const }
    state.knowledge.documents.push(heroDoc)
    state.knowledge.docTree?.[0]?.items.push(heroDoc)
    recordedActions.length = 0

    // 1. Quiet Home & Explorer Asset Gallery + Dispatch to Canvas
    await page.goto(`${baseUrl}/#documents`, { waitUntil: 'networkidle' })
    await page.reload({ waitUntil: 'networkidle' })
    await page.getByTestId('explorer-view-toggle').getByText('媒体资产画廊').click()
    await page.getByTestId('asset-gallery-grid').waitFor({ state: 'visible' })
    await page.locator('[data-testid="asset-gallery-grid"] button').first().click()
    await page.getByTestId('asset-dispatch-canvas').click()
    await page.getByTestId('canvas-workspace-view').waitFor({ state: 'visible' })

    // 2. Infinite Node Canvas save & topological run
    await page.getByTestId('canvas-save-btn').click()
    await expectRecordedAction(a => a.action === 'save_canvas')
    await page.getByTestId('canvas-run-workflow-btn').click()
    await expectRecordedAction(a => a.action === 'create_content_job')

    // 3. Pose Studio presets -> Save & Send to ComfyUI via Asset Bus
    await page.goto(`${baseUrl}/#pose`, { waitUntil: 'networkidle' })
    await page.getByTestId('pose-studio-view').waitFor({ state: 'visible' })
    await page.getByTestId('pose-preset-hero_three_quarter').click()
    await page.getByTestId('pose-send-comfy-btn').click()
    await page.getByTestId('comfyui-studio-view').waitFor({ state: 'visible' })
    expect(await page.getByTestId('comfyui-field-image').inputValue()).toContain('.scale/media/poses/hero-1.png')

    // 4. ComfyUI Probe & Workflow Run
    await page.getByTestId('comfyui-probe-btn').click()
    await expectRecordedAction(a => a.action === 'probe_comfyui')
    await page.getByTestId('comfyui-run-btn').click()
    await expectRecordedAction(a => a.action === 'run_comfyui')

    // 5. Dual Code-to-Video (huashu-motion + huashu-art-motion)
    await page.goto(`${baseUrl}/#video`, { waitUntil: 'networkidle' })
    await page.getByTestId('video-mode-code').click()
    await page.getByTestId('code-video-track-view').waitFor({ state: 'visible' })
    await page.getByTestId('codevideo-track-art').click()
    await page.getByTestId('codevideo-render-btn').click()
    await expectRecordedAction(a => a.action === 'create_content_job' && a.track === 'storyboard')

    // 6. Unified Settings Center: Protocol & Dual Image/Video Model Mappings
    await page.goto(`${baseUrl}/#settings`, { waitUntil: 'networkidle' })
    await page.getByTestId('settings-providers-panel').waitFor({ state: 'visible' })
    await page.getByTestId('channel-protocol-select').selectOption('google-native')
    await page.getByTestId('mapping-tab-video').click()
    await page.getByTestId('video-mapping-add-btn').click()
    await page.getByTestId('settings-save-channel-btn').click()
    await expectRecordedAction(a => a.action === 'save_content_channel')
    expect(pageErrors).toEqual([])
  }, 60000)

  it('verifies Studio v6 multi-canvas rename/create, custom pose save, WeCom QR/receipt, host filter, and Alt+1..4 shortcuts', async () => {
    state = buildStateForProject(workspaces, wsAlpha, 'alpha')
    recordedActions.length = 0

    // 1. Home view & Alt+2..4..1 global keyboard shortcuts (skipping inputs)
    await page.goto(`${baseUrl}/#home`, { waitUntil: 'networkidle' })
    await page.getByTestId('context-diet-card').waitFor({ state: 'visible' })
    await page.keyboard.press('Alt+2')
    await page.getByTestId('partitioned-doc-tree').waitFor({ state: 'visible' })
    await page.keyboard.press('Alt+3')
    await page.locator('[data-testid="editorial-desk-view"], [data-testid="content-readiness-bar"]').first().waitFor({ state: 'visible' })
    await page.keyboard.press('Alt+4')
    await page.getByTestId('settings-providers-panel').waitFor({ state: 'visible' })
    await page.keyboard.press('Alt+1')
    await page.getByTestId('home-score-hero').waitFor({ state: 'visible' })

    // 2. Host filter shows workspaces including registered ones with badge
    await page.getByTestId('workspace-switcher-btn').click()
    await page.getByTestId('host-filter-antigravity').click()
    await page.getByTestId('workspace-discovered-list').getByText('Alpha', { exact: true }).waitFor({ state: 'visible' })
    await page.getByTestId('workspace-discovered-list').getByText('已注册', { exact: true }).waitFor({ state: 'visible' })
    await page.getByTestId('workspace-switcher-btn').click()

    // 3. Multi-canvas create & rename
    await page.goto(`${baseUrl}/#canvas`, { waitUntil: 'networkidle' })
    await page.getByTestId('canvas-workspace-view').waitFor({ state: 'visible' })
    await page.getByTestId('canvas-title-input').fill('Studio v6 重命名画布')
    await page.getByTestId('canvas-rename-btn').click()
    await expectRecordedAction(a => a.action === 'rename_canvas')
    await page.getByTestId('canvas-new-btn').click()
    await expectRecordedAction(a => a.action === 'save_canvas')

    // Typing Alt+2 inside canvas input should NOT navigate away from Canvas
    await page.getByTestId('canvas-title-input').focus()
    await page.keyboard.press('Alt+2')
    await page.getByTestId('canvas-workspace-view').waitFor({ state: 'visible' })

    // 4. Custom pose save
    await page.goto(`${baseUrl}/#pose`, { waitUntil: 'networkidle' })
    await page.getByTestId('pose-custom-name-input').fill('侧身回眸')
    await page.getByTestId('pose-save-custom-btn').click()
    await expectRecordedAction(a => a.action === 'save_pose_preset')
    await page.getByTestId('pose-preset-custom_1').waitFor({ state: 'visible' })

    // 5. WeCom onboarding modal: docs jump, QR, and inline dry-run receipt
    await page.goto(`${baseUrl}/#integrations`, { waitUntil: 'networkidle' })
    await page.getByTestId('im-channel-guide-wecom').click()
    await page.getByTestId('im-onboarding-modal-wecom').waitFor({ state: 'visible' })
    await page.getByTestId('im-modal-docs-btn-wecom').waitFor({ state: 'visible' })
    await page.getByTestId('im-onboarding-qr-box').waitFor({ state: 'visible' })
    await page.getByTestId('quick-webhook-wecom').fill('https://example.invalid/wecom-hook-demo')
    await page.getByTestId('quick-save-dryrun-wecom').click()
    await page.getByTestId('im-modal-receipt').waitFor({ state: 'visible' })
    expect(pageErrors).toEqual([])
  }, 60000)
})
