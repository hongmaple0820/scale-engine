// SCALE Engine — Standards & Evolution Dashboard Control Plane
// 提供三层规范总览、23 种 Agent 全局同步状态、自定义规则 CRUD / 开关、进化候选审核与一键回滚 API。

import type { Context, Hono } from 'hono'
import { writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { logger } from '../core/logger.js'
import { selectTargetGlobalAgents } from '../adapters/GlobalAgentRegistry.js'
import { SCALE_ENGINE_VERSION } from '../version.js'
import {
  addOrUpdateCustomRule,
  deleteCustomRule,
  loadStandardsBundle,
  setRuleEnabled,
  syncGlobalStandards,
  type RuleSeverity,
} from '../standards/GlobalStandardsManager.js'
import {
  appendLifecycleAudit,
  applyScaleEngineUpdate,
  checkScaleEngineUpdate,
  detectScaleInstallMode,
  executeGlobalAgentUninstall,
  inspectGlobalAgentStatus,
  installFromOfflineArchive,
  planGlobalAgentUninstall,
  readLifecycleAuditLog,
  readUpdatePolicy,
  saveUpdatePolicy,
  type ScaleCheckIntervalHours,
  type ScaleUpdateChannel,
  type ScaleUpdateSource,
} from '../standards/GlobalLifecycleManager.js'
import {
  inspectAllPlatformPlugins,
  installDetectedOrAllPlugins,
  installPlatformPlugin,
  uninstallPlatformPlugin,
  updatePlatformPlugins,
  type PluginRuntimeMode,
} from '../plugins/PluginLifecycleManager.js'
import { normalizePluginPlatform } from '../plugins/PluginRegistry.js'
import {
  listCandidates,
  proposeStandardCandidate,
  readEvolutionAuditLog,
  reviewCandidate,
  rollbackStandardsByAuditId,
  type ReviewDecision,
} from '../standards/StandardsEvolution.js'
import {
  BUILTIN_GATE_RULES,
  diagnoseGovernanceHealth,
  previewSelfHealPlan,
  runGovernanceSelfHeal,
} from '../standards/GovernanceSelfHeal.js'
import {
  collectCommandCenterSnapshot,
  promoteObservationToCandidate,
} from './CommandCenterFacade.js'
import {
  collectWorkflowSnapshot,
  createAgentOsTaskAction,
  mutateAgentOsTaskAction,
} from './WorkflowFacade.js'
import {
  buildDailyGovernanceDigest,
  collectIntegrationsSnapshot,
  healIntegrationsReadiness,
  saveAgentControlSessionAction,
  saveFeishuRouteAction,
  saveImScenariosAction,
  sendAgentControlMessageAction,
  type ImScenarioConfig,
} from './IntegrationsFacade.js'
import * as KnowledgeStudio from './KnowledgeStudioFacade.js'
import * as ContentStudio from './ContentStudioFacade.js'
import type { ContentTrack, WechatPromptStage } from './ContentStudioFacade.js'
import type { ExportProfileId, MediaTemplateId, TemplateSlotValues } from '../media/index.js'
import {
  CHANNEL_KINDS,
  listChannelConfigs,
  retryImOutboxReceipt,
  saveChannelConfig,
  saveImGovernancePolicy,
  sendChannelTestMessage,
  type ChannelKind,
  type ImGovernancePolicy,
} from '../communication/ChannelAdapter.js'
import { openSafeExternalUrl } from '../core/ExternalUrlOpener.js'
import { scanHostDiscovery } from './HostWorkspaceScanner.js'
import { listFeishuChats, pollFeishuAuthStatus, startFeishuQrLogin } from '../communication/FeishuQrAuth.js'
import { buildChannelOnboardingKit, pollTelegramQrBinding, startTelegramQrBinding } from '../communication/ImOnboardingFlows.js'
import { buildUnifiedPromptLibrary } from '../prompts/CustomPromptStore.js'
import { inspectMemoryHub } from '../memory/MemoryProviders.js'
import type { IFSM } from '../artifact/fsm.js'
import type { IArtifactStore } from '../artifact/store.js'
import { collectScaleAppState, executeScaleAppAction, getScaleAppStateRevision } from '../api/mcpAppDashboard.js'
import { analyzeContextDiet } from './ContextDietAnalyzer.js'
import { deleteStudioPlaybook, listStudioPlaybooks, saveStudioPlaybook } from './PlaybookRegistry.js'
import type { SaveContentModelChannelInput, SaveContentStudioSettingsInput, WechatThemeId } from '../shared/contentStudioTypes.js'
import type { StudioPlaybookItem } from '../shared/studioOverviewTypes.js'
import * as WorkspaceReg from './WorkspaceRegistry.js'

export interface StandardsApiOptions {
  projectDir: string
  scaleDir?: string
  homeDir?: string
  store?: IArtifactStore
  fsm?: IFSM
}

function registerWorkspaceRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.get('/api/studio/workspaces', (c) => {
    const workspaces = WorkspaceReg.listRegisteredWorkspaces({ homeDir })
    const hostDiscovery = scanHostDiscovery({
      homeDir,
      registeredDirs: workspaces.map(w => w.projectDir),
      currentProjectDir: options.projectDir,
    })
    return c.json({
      ok: true,
      workspaces,
      activeWorkspace: WorkspaceReg.getActiveRegisteredWorkspace({ homeDir }),
      discoveredWorkspaces: hostDiscovery.allWorkspaces,
      hostDiscovery,
    })
  })

  app.get('/api/studio/workspaces/discover', (c) => {
    const workspaces = WorkspaceReg.listRegisteredWorkspaces({ homeDir })
    const hostDiscovery = scanHostDiscovery({
      homeDir,
      registeredDirs: workspaces.map(w => w.projectDir),
      currentProjectDir: options.projectDir,
    })
    return c.json({
      ok: true,
      discoveredWorkspaces: hostDiscovery.allWorkspaces,
      hostDiscovery,
    })
  })

  app.post('/api/studio/external/open', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { url?: string }
    if (!body.url?.trim()) return c.json({ ok: false, error: 'url is required' }, 400)
    try {
      const external = await openSafeExternalUrl(body.url)
      return c.json({ ok: external.ok, external })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/workspaces', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    try {
      const workspace = WorkspaceReg.registerWorkspace({
        projectDir: typeof body.projectDir === 'string' ? body.projectDir : '',
        name: typeof body.name === 'string' ? body.name : undefined,
        alias: typeof body.alias === 'string' ? body.alias : undefined,
        memorySpace: typeof body.memorySpace === 'string' ? body.memorySpace : undefined,
        defaultAgent: typeof body.defaultAgent === 'string' ? body.defaultAgent : undefined,
        defaultChannelId: typeof body.defaultChannelId === 'string' ? body.defaultChannelId : undefined,
        pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
        activate: body.activate === true,
        homeDir,
      })
      return c.json({
        ok: true,
        workspace,
        workspaces: WorkspaceReg.listRegisteredWorkspaces({ homeDir }),
        activeWorkspace: WorkspaceReg.getActiveRegisteredWorkspace({ homeDir }),
      }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/workspaces/switch', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { workspaceId?: string; id?: string; projectDir?: string }
    const target = body.workspaceId?.trim() || body.id?.trim() || body.projectDir?.trim()
    if (!target) return c.json({ ok: false, error: 'workspaceId or projectDir is required' }, 400)
    try {
      const workspace = WorkspaceReg.setActiveRegisteredWorkspace(target, { homeDir })
      const artifacts = options.store ? await options.store.query({ limit: 10000 }) : undefined
      return c.json({
        ok: true,
        workspace,
        workspaces: WorkspaceReg.listRegisteredWorkspaces({ homeDir }),
        activeWorkspace: workspace,
        state: collectScaleAppState({
          homeDir,
          projectDir: options.projectDir,
          workspaceDir: workspace?.projectDir ?? '',
          scaleDir: options.scaleDir,
          artifacts,
          fsm: options.fsm,
        }),
      })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  registerWorkspaceItemRoutes(app, homeDir)
}

function registerWorkspaceItemRoutes(app: Hono, homeDir: string): void {
  app.patch('/api/studio/workspaces/:id', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    try {
      const workspace = WorkspaceReg.updateWorkspaceMetadata(c.req.param('id'), {
        ...(typeof body.name === 'string' ? { name: body.name } : {}),
        ...(typeof body.alias === 'string' ? { alias: body.alias } : {}),
        ...(typeof body.memorySpace === 'string' ? { memorySpace: body.memorySpace } : {}),
        ...(typeof body.defaultAgent === 'string' ? { defaultAgent: body.defaultAgent } : {}),
        ...(typeof body.defaultChannelId === 'string' ? { defaultChannelId: body.defaultChannelId } : {}),
        ...(typeof body.pinned === 'boolean' ? { pinned: body.pinned } : {}),
      }, { homeDir })
      return c.json({
        ok: true,
        workspace,
        workspaces: WorkspaceReg.listRegisteredWorkspaces({ homeDir }),
        activeWorkspace: WorkspaceReg.getActiveRegisteredWorkspace({ homeDir }),
      })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 404)
    }
  })

  app.delete('/api/studio/workspaces/:id', (c) => {
    const res = WorkspaceReg.removeRegisteredWorkspace(c.req.param('id'), { homeDir })
    if (!res.removed) return c.json({ ok: false, error: 'Workspace not found' }, 404)
    return c.json({ ok: true, ...res })
  })
}

function registerMemoryHubRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.get('/api/studio/memory/hub', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(inspectMemoryHub({ projectDir, scaleDir: options.scaleDir, homeDir }))
  })

  app.post('/api/studio/memory/providers/toggle', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; providerId?: string; enabled?: boolean; endpoint?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.providerId?.trim() || typeof body.enabled !== 'boolean') {
      return c.json({ ok: false, error: 'providerId and boolean enabled are required' }, 400)
    }
    try {
      return c.json({
        ok: true,
        memoryHub: KnowledgeStudio.toggleMemoryProviderAction({
          projectDir,
          scaleDir: options.scaleDir,
          homeDir,
          providerId: body.providerId.trim(),
          enabled: body.enabled,
          endpoint: body.endpoint,
        }),
      })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/memory/providers/reorder', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; providerId?: string; direction?: 'up' | 'down'; order?: string[] }
    const projectDir = body.projectDir?.trim() || options.projectDir
    return c.json({
      ok: true,
      memoryHub: KnowledgeStudio.reorderMemoryProvidersAction({
        projectDir,
        scaleDir: options.scaleDir,
        homeDir,
        providerId: body.providerId,
        direction: body.direction,
        order: Array.isArray(body.order) ? body.order.map(String) : undefined,
      }),
    })
  })

  app.post('/api/studio/memory/space', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; memorySpace?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.memorySpace?.trim()) {
      return c.json({ ok: false, error: 'projectDir and memorySpace are required' }, 400)
    }
    const memoryHub = KnowledgeStudio.bindMemorySpaceAction({ projectDir, scaleDir: options.scaleDir, homeDir, memorySpace: body.memorySpace })
    return c.json({ ok: true, memoryHub })
  })

  app.post('/api/studio/memory/recall', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; query?: string; memorySpace?: string; providerId?: string; limit?: number }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.query?.trim()) return c.json({ ok: false, error: 'query is required' }, 400)
    const recallReport = await KnowledgeStudio.testMemoryRecallAction({
      projectDir,
      scaleDir: options.scaleDir,
      homeDir,
      query: body.query,
      memorySpace: body.memorySpace,
      providerId: body.providerId,
      limit: body.limit,
    })
    return c.json({ ok: true, recallReport })
  })

  app.post('/api/studio/memory/memloom/launch', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    const launch = KnowledgeStudio.launchMemloomStudioAction({ projectDir, homeDir })
    return c.json({ ok: launch.ok, launch })
  })
}

function registerPromptLibraryRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.get('/api/studio/prompts', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(buildUnifiedPromptLibrary({ homeDir, projectDir, scaleDir: options.scaleDir }))
  })

  app.post('/api/studio/prompts/custom', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const projectDir = typeof body.projectDir === 'string' && body.projectDir.trim() ? body.projectDir.trim() : options.projectDir
    try {
      const prompt = KnowledgeStudio.saveCustomPromptAction({
        id: typeof body.id === 'string' ? body.id : undefined,
        title: typeof body.title === 'string' ? body.title : '',
        description: typeof body.description === 'string' ? body.description : undefined,
        domain: body.domain === 'specialist' || body.domain === 'content' ? body.domain : 'engineering',
        scope: body.scope === 'project' ? 'project' : 'global',
        template: typeof body.template === 'string' ? body.template : '',
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        suggestedSkills: Array.isArray(body.suggestedSkills) ? body.suggestedSkills.map(String) : undefined,
        estimatedTime: typeof body.estimatedTime === 'string' ? body.estimatedTime : undefined,
        favorite: typeof body.favorite === 'boolean' ? body.favorite : undefined,
        homeDir,
        projectDir,
        scaleDir: options.scaleDir,
      })
      return c.json({ ok: true, prompt }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/studio/prompts/custom/:id', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const scope = c.req.query('scope') === 'project' || c.req.query('scope') === 'global'
      ? (c.req.query('scope') as 'project' | 'global')
      : undefined
    const res = KnowledgeStudio.deleteCustomPromptAction({ id: c.req.param('id'), scope, homeDir, projectDir, scaleDir: options.scaleDir })
    if (!res.removed) return c.json({ ok: false, error: 'Prompt not found' }, 404)
    return c.json({ ok: true, ...res })
  })

  app.post('/api/studio/prompts/fork', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; builtinId?: string; scope?: 'global' | 'project'; title?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.builtinId?.trim()) return c.json({ ok: false, error: 'builtinId is required' }, 400)
    try {
      const prompt = KnowledgeStudio.forkBuiltinPromptAction({
        builtinId: body.builtinId,
        scope: body.scope === 'project' ? 'project' : 'global',
        title: body.title,
        homeDir,
        projectDir,
        scaleDir: options.scaleDir,
      })
      return c.json({ ok: true, prompt }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/prompts/favorite', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { promptId?: string; favorite?: boolean }
    if (!body.promptId?.trim()) return c.json({ ok: false, error: 'promptId is required' }, 400)
    return c.json({ ok: true, ...KnowledgeStudio.togglePromptFavoriteAction({ promptId: body.promptId, favorite: body.favorite, homeDir }) })
  })
}

function registerContentStudioRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.get('/api/studio/content/snapshot', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(ContentStudio.collectContentStudioSnapshot({ projectDir, scaleDir: options.scaleDir, homeDir }))
  })

  app.get('/api/studio/content/wechat/draft', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const draftPath = c.req.query('draftPath') || c.req.query('path') || ''
    try {
      return c.json({ ok: true, draft: ContentStudio.readWechatDraftAction({ projectDir, scaleDir: options.scaleDir, draftPath }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.put('/api/studio/content/wechat/draft', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; draftPath?: string; path?: string; content?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    const draftPath = body.draftPath?.trim() || body.path?.trim() || ''
    if (!draftPath || typeof body.content !== 'string') return c.json({ ok: false, error: 'draftPath and content are required' }, 400)
    try {
      return c.json({ ok: true, draft: ContentStudio.saveWechatDraftAction({ projectDir, scaleDir: options.scaleDir, draftPath, content: body.content }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/content/wechat/prompt', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { stage?: WechatPromptStage; topic?: string; audience?: string; style?: string; referenceUrl?: string; draftPath?: string }
    if (!body.topic?.trim()) return c.json({ ok: false, error: 'topic is required' }, 400)
    return c.json({
      ok: true,
      promptResult: ContentStudio.buildWechatAgentPromptAction({
        stage: body.stage ?? 'full',
        topic: body.topic,
        audience: body.audience,
        style: body.style,
        referenceUrl: body.referenceUrl,
        draftPath: body.draftPath,
      }),
    })
  })

  registerContentMediaRoutes(app, options, homeDir)
}

function registerContentMediaRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.post('/api/studio/content/config', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as SaveContentStudioSettingsInput
    try {
      return c.json({ ok: true, settings: ContentStudio.saveContentStudioSettings(body, { homeDir }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/content/channels', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as SaveContentModelChannelInput
    try {
      const settings = ContentStudio.saveContentModelChannel(body, { homeDir })
      return c.json({ ok: true, settings })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/studio/content/channels/:id', (c) => {
    const id = c.req.param('id')
    const settings = ContentStudio.deleteContentModelChannel(id, { homeDir })
    return c.json({ ok: true, settings })
  })

  app.post('/api/studio/content/models/discover', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { channelId?: string; baseUrl?: string; secretPlaintext?: string; allowLocal?: boolean }
    const discoveredModels = await ContentStudio.discoverChannelModels({ ...body, homeDir })
    return c.json({ ok: discoveredModels.ok, discoveredModels })
  })

  app.post('/api/studio/content/prompt/enhance', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { prompt?: string; track?: 'image' | 'video'; aspectRatio?: string; style?: string }
    try {
      const enhancedPrompt = ContentStudio.enhanceCreationPrompt({
        prompt: body.prompt ?? '',
        track: body.track === 'video' ? 'video' : 'image',
        aspectRatio: body.aspectRatio,
        style: body.style,
      })
      return c.json({ ok: true, enhancedPrompt })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/content/config/test', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { target?: 'image' | 'speech' | 'music' | 'wechat' }
    const target = body.target === 'speech' || body.target === 'music' || body.target === 'wechat' ? body.target : 'image'
    const providerTest = await ContentStudio.testContentProviderConnection({ target, homeDir })
    return c.json({ ok: providerTest.ok, providerTest })
  })

  app.post('/api/studio/content/wechat/preview', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { markdown?: string; title?: string; author?: string; digest?: string; theme?: WechatThemeId }
    const wechatPreview = ContentStudio.renderWechatArticleHtml({
      markdown: body.markdown ?? '',
      title: body.title,
      author: body.author,
      digest: body.digest,
      theme: body.theme,
    })
    return c.json({ ok: true, wechatPreview })
  })

  app.post('/api/studio/content/wechat/push', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string; markdown?: string; title?: string; author?: string; digest?: string; theme?: WechatThemeId
      thumbMediaId?: string; coverImagePath?: string; contentSourceUrl?: string; needOpenComment?: boolean; dryRun?: boolean; confirmPush?: boolean
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    const wechatPush = await ContentStudio.pushWechatDraftToMpBox({
      projectDir,
      markdown: body.markdown ?? '',
      title: body.title,
      author: body.author,
      digest: body.digest,
      theme: body.theme,
      thumbMediaId: body.thumbMediaId,
      coverImagePath: body.coverImagePath,
      contentSourceUrl: body.contentSourceUrl,
      needOpenComment: body.needOpenComment === true,
      dryRun: body.dryRun === false ? false : true,
      confirmPush: body.confirmPush === true,
      homeDir,
    })
    return c.json({ ok: wechatPush.ok, wechatPush, wechatPreview: wechatPush.preview }, wechatPush.ok ? 200 : 400)
  })

  app.post('/api/studio/content/director/plan', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { idea?: string; aspectRatio?: '16:9' | '9:16' | '1:1'; durationSeconds?: number; style?: string }
    const directorShots = ContentStudio.buildDirectorStoryboardPlan({
      idea: body.idea ?? '',
      aspectRatio: body.aspectRatio,
      durationSeconds: body.durationSeconds,
      style: body.style,
    })
    return c.json({ ok: true, directorShots })
  })
  app.post('/api/studio/content/media/prompt', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { track?: ContentTrack | 'export'; prompt?: string; style?: string; aspectRatio?: '16:9' | '9:16' | '1:1'; durationSeconds?: number; templateId?: MediaTemplateId; voice?: string; lyrics?: string }
    if (!body.prompt?.trim()) return c.json({ ok: false, error: 'prompt is required' }, 400)
    return c.json({ ok: true, promptResult: ContentStudio.buildMediaAgentPromptAction({ ...body, track: body.track ?? 'image', prompt: body.prompt }) })
  })

  app.post('/api/studio/content/estimate', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const track = (typeof body.track === 'string' ? body.track : 'image') as ContentTrack | 'export'
    return c.json({
      ok: true,
      estimate: ContentStudio.estimateContentCostAction({
        track,
        prompt: typeof body.prompt === 'string' ? body.prompt : undefined,
        providerId: typeof body.providerId === 'string' ? body.providerId : undefined,
        size: typeof body.size === 'string' ? body.size : undefined,
        durationSeconds: typeof body.durationSeconds === 'number' ? body.durationSeconds : undefined,
        text: typeof body.text === 'string' ? body.text : undefined,
        templateId: typeof body.templateId === 'string' ? (body.templateId as MediaTemplateId) : undefined,
        templateSlots: (body.templateSlots && typeof body.templateSlots === 'object') ? (body.templateSlots as TemplateSlotValues) : undefined,
      }),
    })
  })

  app.post('/api/studio/content/jobs', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const projectDir = typeof body.projectDir === 'string' && body.projectDir.trim() ? body.projectDir.trim() : options.projectDir
    try {
      const result = ContentStudio.createContentJobAction({
        ...(body as unknown as ContentStudio.CreateContentJobOptions),
        projectDir,
        scaleDir: options.scaleDir,
      })
      return c.json({ ok: true, result, job: result.job, deduplicated: result.deduplicated }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/content/approvals', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; approvalId?: string; approve?: boolean; decidedBy?: string; reason?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.approvalId?.trim() || typeof body.approve !== 'boolean') {
      return c.json({ ok: false, error: 'approvalId and boolean approve are required' }, 400)
    }
    const decision = ContentStudio.decideContentApprovalAction({ projectDir, approvalId: body.approvalId, approve: body.approve, decidedBy: body.decidedBy, reason: body.reason })
    return c.json({ ok: true, decision })
  })

  app.post('/api/studio/content/export', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; sourceTaskId?: string; profiles?: ExportProfileId[]; coverAtSec?: number; subtitles?: 'none' | 'srt' | 'burn' }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.sourceTaskId?.trim()) return c.json({ ok: false, error: 'sourceTaskId is required' }, 400)
    try {
      const result = ContentStudio.exportContentPackageAction({ projectDir, sourceTaskId: body.sourceTaskId, profiles: body.profiles, coverAtSec: body.coverAtSec, subtitles: body.subtitles })
      return c.json({ ok: true, result, job: result.job }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/content/canvas', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const canvasId = c.req.query('id') || 'default'
    return c.json({
      ok: true,
      canvas: ContentStudio.loadCanvasDocument({ projectDir, scaleDir: options.scaleDir, canvasId }),
      canvasList: ContentStudio.listCanvasDocuments({ projectDir, scaleDir: options.scaleDir }),
    })
  })

  app.post('/api/studio/content/canvas', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; canvas?: import('../shared/canvasTypes.js').CanvasDocument }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.canvas) return c.json({ ok: false, error: 'canvas payload is required' }, 400)
    const canvas = ContentStudio.saveCanvasDocument({ projectDir, scaleDir: options.scaleDir, canvas: body.canvas })
    return c.json({ ok: true, canvas, canvasList: ContentStudio.listCanvasDocuments({ projectDir, scaleDir: options.scaleDir }) })
  })

  app.delete('/api/studio/content/canvas/:id', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    try {
      const res = ContentStudio.deleteCanvasDocument({ projectDir, scaleDir: options.scaleDir, canvasId: c.req.param('id') })
      return c.json({ ok: true, deleted: res.deleted, canvasList: res.remaining })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/content/pose/presets', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json({ ok: true, customPoses: ContentStudio.listCustomPosePresets({ projectDir, scaleDir: options.scaleDir }) })
  })

  app.post('/api/studio/content/pose/presets', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; id?: string; name?: string; category?: string; params?: Record<string, number> }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.name?.trim() || !body.params) return c.json({ ok: false, error: 'name and params are required' }, 400)
    const customPoses = ContentStudio.saveCustomPosePreset({ projectDir, scaleDir: options.scaleDir, id: body.id, name: body.name, category: body.category, params: body.params })
    return c.json({ ok: true, customPoses }, 201)
  })

  app.delete('/api/studio/content/pose/presets/:id', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const customPoses = ContentStudio.deleteCustomPosePreset({ projectDir, scaleDir: options.scaleDir, presetId: c.req.param('id') })
    return c.json({ ok: true, customPoses })
  })

  app.post('/api/studio/content/pose/save', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; dataUri?: string; label?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.dataUri) return c.json({ ok: false, error: 'dataUri is required' }, 400)
    try {
      const asset = ContentStudio.savePoseAsset({ projectDir, scaleDir: options.scaleDir, dataUri: body.dataUri, label: body.label })
      return c.json({ ok: true, asset }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/content/comfyui/templates', (c) => {
    return c.json({ ok: true, templates: ContentStudio.listBuiltInComfyTemplates() })
  })

  app.post('/api/studio/content/comfyui/probe', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { baseUrl?: string; allowLocal?: boolean }
    const cfg = ContentStudio.resolveEffectiveComfyUiConfig(homeDir)
    const probe = await ContentStudio.probeComfyUiService({ baseUrl: body.baseUrl?.trim() || cfg.baseUrl, allowLocal: body.allowLocal ?? cfg.allowLocal })
    return c.json({ ok: probe.ok, comfyProbe: probe })
  })

  app.post('/api/studio/content/comfyui/run', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { baseUrl?: string; allowLocal?: boolean; workflowJson?: string; bindings?: Record<string, string | number | undefined>; waitSeconds?: number }
    if (!body.workflowJson?.trim()) return c.json({ ok: false, error: 'workflowJson is required' }, 400)
    const cfg = ContentStudio.resolveEffectiveComfyUiConfig(homeDir)
    try {
      const comfyRun = await ContentStudio.runComfyUiWorkflow({
        baseUrl: body.baseUrl?.trim() || cfg.baseUrl,
        allowLocal: body.allowLocal ?? cfg.allowLocal,
        workflowJson: body.workflowJson,
        bindings: body.bindings,
        waitSeconds: body.waitSeconds,
      })
      return c.json({ ok: comfyRun.ok, comfyRun })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })
}

function registerImHubRoutes(app: Hono, options: StandardsApiOptions, homeDir: string): void {
  app.post('/api/studio/im/feishu/qr/start', async (c) => {
    const qr = await startFeishuQrLogin()
    return c.json({ ok: qr.ok, qr })
  })

  app.get('/api/studio/im/feishu/qr/status', async (c) => {
    const authStatus = await pollFeishuAuthStatus()
    return c.json({ ok: authStatus.ok, authStatus })
  })

  app.get('/api/studio/im/feishu/chats', async (c) => {
    const chatList = await listFeishuChats()
    return c.json({ ok: chatList.ok, chats: chatList.chats, chatList })
  })

  app.post('/api/studio/im/onboarding', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { kind?: ChannelKind; appId?: string; botUsername?: string; bindCode?: string; appName?: string }
    if (!body.kind || !CHANNEL_KINDS.includes(body.kind)) {
      return c.json({ ok: false, error: 'valid channel kind is required' }, 400)
    }
    return c.json({
      ok: true,
      onboardingKit: buildChannelOnboardingKit(body.kind, {
        appId: body.appId,
        botUsername: body.botUsername,
        bindCode: body.bindCode,
        appName: body.appName,
      }),
    })
  })

  app.post('/api/studio/im/telegram/qr/start', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; channelId?: string; botToken?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    const telegramQr = await startTelegramQrBinding({
      projectDir,
      scaleDir: options.scaleDir,
      homeDir,
      channelId: body.channelId,
      botToken: body.botToken,
    })
    return c.json({ ok: telegramQr.ok, telegramQr }, telegramQr.ok ? 200 : 400)
  })

  app.post('/api/studio/im/telegram/qr/poll', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { bindCode?: string; projectDir?: string }
    if (!body.bindCode?.trim()) return c.json({ ok: false, error: 'bindCode is required' }, 400)
    const telegramPoll = await pollTelegramQrBinding({ bindCode: body.bindCode.trim(), projectDir: body.projectDir })
    return c.json({ ok: telegramPoll.ok, telegramPoll }, telegramPoll.ok ? 200 : 400)
  })

  app.get('/api/studio/im/channels', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json({ ok: true, channels: listChannelConfigs({ projectDir, scaleDir: options.scaleDir }) })
  })

  app.post('/api/studio/im/channels', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const projectDir = typeof body.projectDir === 'string' && body.projectDir.trim() ? body.projectDir.trim() : options.projectDir
    const kind = typeof body.kind === 'string' ? (body.kind as ChannelKind) : undefined
    if (!projectDir || !kind || !CHANNEL_KINDS.includes(kind)) {
      return c.json({ ok: false, error: 'projectDir and valid channel kind are required' }, 400)
    }
    try {
      const channel = saveChannelConfig({
        projectDir,
        scaleDir: options.scaleDir,
        channel: {
          id: typeof body.id === 'string' ? body.id : undefined,
          kind,
          name: typeof body.name === 'string' ? body.name : undefined,
          enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
          secretRef: typeof body.secretRef === 'string' ? body.secretRef : undefined,
          secretPlaintext: typeof body.secretPlaintext === 'string' ? body.secretPlaintext : undefined,
          signSecretRef: typeof body.signSecretRef === 'string' ? body.signSecretRef : undefined,
          signSecretPlaintext: typeof body.signSecretPlaintext === 'string' ? body.signSecretPlaintext : undefined,
          appId: typeof body.appId === 'string' ? body.appId : undefined,
          qqTransportMode: body.qqTransportMode === 'webhook' ? 'webhook' : body.qqTransportMode === 'websocket' ? 'websocket' : undefined,
          qqSandbox: typeof body.qqSandbox === 'boolean' ? body.qqSandbox : undefined,
          botUsername: typeof body.botUsername === 'string' ? body.botUsername : undefined,
          homeDir,
          targetId: typeof body.targetId === 'string' ? body.targetId : undefined,
          commandPrefix: typeof body.commandPrefix === 'string' ? body.commandPrefix : undefined,
        },
      })
      return c.json({ ok: true, channel }, 201)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/im/channels/test', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; channelId?: string; text?: string; dryRun?: boolean }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.channelId?.trim()) return c.json({ ok: false, error: 'projectDir and channelId are required' }, 400)
    const dispatch = await sendChannelTestMessage({ projectDir, scaleDir: options.scaleDir, channelId: body.channelId, text: body.text?.trim() || 'SCALE Studio 测试消息', dryRun: body.dryRun !== false, deps: { homeDir } })
    return c.json({ ok: dispatch.ok, dispatch })
  })

  app.post('/api/studio/im/governance', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; policy?: Partial<ImGovernancePolicy> } & Partial<ImGovernancePolicy>
    const projectDir = body.projectDir?.trim() || options.projectDir
    const governance = saveImGovernancePolicy({ projectDir, scaleDir: options.scaleDir, policy: body.policy ?? body })
    return c.json({ ok: true, governance })
  })

  app.post('/api/studio/im/outbox/retry', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; receiptId?: string; dryRun?: boolean }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.receiptId?.trim()) return c.json({ ok: false, error: 'projectDir and receiptId are required' }, 400)
    const retried = await retryImOutboxReceipt({ projectDir, scaleDir: options.scaleDir, receiptId: body.receiptId, dryRun: body.dryRun !== false, deps: { homeDir } })
    return c.json({ ok: retried.dispatch.ok, ...retried })
  })

  app.post('/api/studio/im/scenarios', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; scenarios?: Partial<ImScenarioConfig> }
    const projectDir = body.projectDir?.trim() || options.projectDir
    const scenarios = saveImScenariosAction({ projectDir, scaleDir: options.scaleDir, scenarios: body.scenarios ?? (body as Partial<ImScenarioConfig>) })
    return c.json({ ok: true, scenarios })
  })

  app.get('/api/studio/im/digest', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json({ ok: true, digest: buildDailyGovernanceDigest(projectDir, homeDir, options.scaleDir) })
  })
}

async function readJsonBody<T>(c: Context): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    return { ok: true, data: (await c.req.json()) as T }
  } catch {
    return { ok: false }
  }
}

function isNotFoundError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /not found|does not exist|unknown/i.test(message)
}

/**
 * 在 Dashboard Hono 实例上挂载 /api/standards/* 路由。
 */
export function registerStandardsApi(app: Hono, options: StandardsApiOptions): void {
  const homeDir = options.homeDir ?? homedir()
  registerWorkspaceRoutes(app, options, homeDir)
  registerMemoryHubRoutes(app, options, homeDir)
  registerPromptLibraryRoutes(app, options, homeDir)
  registerContentStudioRoutes(app, options, homeDir)
  registerImHubRoutes(app, options, homeDir)

  app.get('/api/standards/overview', (c) => {
    const bundle = loadStandardsBundle({ projectDir: options.projectDir, homeDir })
    const allAgents = selectTargetGlobalAgents({ all: true, homeDir })
    const candidates = listCandidates({ homeDir })
    const audits = readEvolutionAuditLog(homeDir).slice(0, 20)
    const disabledSet = new Set(bundle.overrides.disabledRules)

    return c.json({
      constitution: {
        path: bundle.constitutionPath,
        bytes: Buffer.byteLength(bundle.constitutionBody, 'utf-8'),
        content: bundle.constitutionBody,
      },
      modules: bundle.modules.map(m => ({
        id: m.id,
        fileName: m.fileName,
        path: m.path,
        bytes: Buffer.byteLength(m.content, 'utf-8'),
        content: m.content,
      })),
      custom: {
        dir: bundle.customDir,
        localMarkdownPath: bundle.localMarkdownPath,
        localMarkdown: bundle.localMarkdown,
        overridesPath: bundle.overridesPath,
        disabledRules: bundle.overrides.disabledRules,
        customRules: bundle.overrides.customRules,
      },
      builtinGates: BUILTIN_GATE_RULES.map(rule => ({
        ...rule,
        enabled: !disabledSet.has(rule.id),
        severity: bundle.overrides.severityOverrides[rule.id] ?? rule.defaultSeverity,
      })),
      agents: allAgents.map(({ spec }) => ({
        ...inspectGlobalAgentStatus(spec, homeDir),
        ruleMergeMode: spec.ruleMergeMode,
        supportsHooks: spec.supportsHooks,
      })),
      lifecycle: {
        currentVersion: SCALE_ENGINE_VERSION,
        installMode: detectScaleInstallMode(),
        updatePolicy: readUpdatePolicy(homeDir),
        recentAudits: readLifecycleAuditLog(homeDir).slice(0, 15),
      },
      candidates,
      audits,
    })
  })

  app.get('/api/standards/custom', (c) => {
    const bundle = loadStandardsBundle({ projectDir: options.projectDir, homeDir })
    return c.json({
      localMarkdownPath: bundle.localMarkdownPath,
      localMarkdown: bundle.localMarkdown,
      overrides: bundle.overrides,
    })
  })

  app.post('/api/standards/custom/markdown', async (c) => {
    const parsed = await readJsonBody<{ content?: string }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    if (typeof body.content !== 'string') {
      return c.json({ error: 'content must be a string' }, 400)
    }
    const bundle = loadStandardsBundle({ projectDir: options.projectDir, homeDir })
    writeFileSync(bundle.localMarkdownPath, body.content, 'utf-8')
    const syncReport = syncGlobalStandards({ homeDir })
    return c.json({ ok: true, syncReport })
  })

  app.post('/api/standards/custom', async (c) => {
    const parsed = await readJsonBody<{
      id?: string
      title?: string
      category?: string
      severity?: RuleSeverity
      guidance?: string
      pattern?: string
      enabled?: boolean
    }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    if (!body.id?.trim() || !body.title?.trim() || !body.guidance?.trim()) {
      return c.json({ error: 'id, title, and guidance are required' }, 400)
    }
    const severity: RuleSeverity =
      body.severity && ['block', 'warn', 'off'].includes(body.severity) ? body.severity : 'block'
    const result = addOrUpdateCustomRule({
      id: body.id.trim(),
      title: body.title.trim(),
      category: (body.category ?? 'custom').trim() || 'custom',
      severity,
      guidance: body.guidance.trim(),
      pattern: body.pattern?.trim() || undefined,
      enabled: body.enabled ?? true,
    }, { homeDir })
    return c.json({ ok: true, ...result })
  })

  app.patch('/api/standards/custom/:id', async (c) => {
    const ruleId = c.req.param('id')
    const parsed = await readJsonBody<{
      title?: string
      category?: string
      severity?: RuleSeverity
      guidance?: string
      pattern?: string
      enabled?: boolean
    }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    const bundle = loadStandardsBundle({ projectDir: options.projectDir, homeDir })
    const existing = bundle.overrides.customRules.find(r => r.id === ruleId)
    if (!existing) return c.json({ error: `Rule "${ruleId}" not found` }, 404)

    const result = addOrUpdateCustomRule({
      id: existing.id,
      title: body.title?.trim() || existing.title,
      category: body.category?.trim() || existing.category,
      severity: body.severity && ['block', 'warn', 'off'].includes(body.severity) ? body.severity : existing.severity,
      guidance: body.guidance?.trim() || existing.guidance,
      pattern: typeof body.pattern === 'string' ? (body.pattern.trim() || undefined) : existing.pattern,
      enabled: typeof body.enabled === 'boolean' ? body.enabled : existing.enabled,
    }, { homeDir })
    return c.json({ ok: true, ...result })
  })

  app.delete('/api/standards/custom/:id', (c) => {
    const ruleId = c.req.param('id')
    const result = deleteCustomRule(ruleId, { homeDir })
    if (!result.removed) return c.json({ error: `Rule "${ruleId}" not found` }, 404)
    return c.json({ ok: true, ...result })
  })

  app.post('/api/standards/toggle', async (c) => {
    const parsed = await readJsonBody<{ id?: string; enabled?: boolean }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    if (!body.id || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'id and boolean enabled are required' }, 400)
    }
    const result = setRuleEnabled(body.id, body.enabled, { homeDir })
    return c.json({ ok: true, ...result })
  })

  app.post('/api/standards/sync', async (c) => {
    let body: { all?: boolean; agents?: string[] } = {}
    try {
      body = (await c.req.json()) as { all?: boolean; agents?: string[] }
    } catch {
      body = {}
    }
    const report = syncGlobalStandards({
      homeDir,
      all: Boolean(body.all),
      agents: Array.isArray(body.agents) && body.agents.length > 0 ? body.agents : undefined,
    })
    return c.json(report)
  })

  app.get('/api/standards/candidates', (c) => {
    const status = c.req.query('status')
    const items = listCandidates({ homeDir, status: status ? (status as never) : undefined })
    return c.json({ candidates: items, audits: readEvolutionAuditLog(homeDir).slice(0, 20) })
  })

  app.post('/api/standards/candidates/propose', async (c) => {
    const parsed = await readJsonBody<{
      title?: string
      category?: string
      severity?: RuleSeverity
      proposedRuleText?: string
      pattern?: string
      evidence?: string[]
    }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    if (!body.title?.trim() || !body.proposedRuleText?.trim()) {
      return c.json({ error: 'title and proposedRuleText are required' }, 400)
    }
    const candidate = proposeStandardCandidate({
      title: body.title.trim(),
      category: body.category?.trim() || 'custom',
      severity: body.severity === 'warn' ? 'warn' : 'block',
      proposedRuleText: body.proposedRuleText.trim(),
      pattern: body.pattern?.trim() || undefined,
      evidence: Array.isArray(body.evidence) ? body.evidence : [],
    }, { homeDir })
    return c.json({ ok: true, candidate })
  })

  app.post('/api/standards/candidates/:id/review', async (c) => {
    const id = c.req.param('id')
    const parsed = await readJsonBody<{
      decision?: ReviewDecision
      editedText?: string
      rationale?: string
      reviewer?: string
    }>(c)
    if (!parsed.ok) return c.json({ error: 'Invalid JSON request body' }, 400)
    const body = parsed.data
    if (!body.decision || !['approve', 'edit-approve', 'shadow', 'reject'].includes(body.decision)) {
      return c.json({ error: 'Valid decision (approve|edit-approve|shadow|reject) is required' }, 400)
    }
    try {
      const result = reviewCandidate(id, {
        decision: body.decision,
        editedText: body.editedText,
        rationale: body.rationale?.trim() || 'Dashboard review',
        reviewer: body.reviewer?.trim() || 'dashboard-user',
      }, { homeDir })
      return c.json({ ok: true, ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (isNotFoundError(error)) return c.json({ error: message }, 404)
      logger.error({ error, id }, 'Failed to review standards evolution candidate')
      return c.json({ error: message }, 500)
    }
  })

  app.post('/api/standards/rollback/:auditId', (c) => {
    const auditId = c.req.param('auditId')
    try {
      const result = rollbackStandardsByAuditId(auditId, { homeDir, reviewer: 'dashboard-user' })
      return c.json({ ok: true, ...result })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (isNotFoundError(error)) return c.json({ error: message }, 404)
      logger.error({ error, auditId }, 'Failed to rollback standards audit snapshot')
      return c.json({ error: message }, 500)
    }
  })

  app.post('/api/standards/agents/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { agents?: string[]; all?: boolean }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const report = syncGlobalStandards({
      homeDir,
      all: Boolean(body.all),
      agents,
    })
    appendLifecycleAudit(homeDir, {
      action: 'install',
      target: agents ? agents.join(',') : (body.all ? 'all' : 'detected'),
      outcome: 'ok',
      detail: `synced=${report.syncedCount}/${report.totalSelected}`,
    })
    return c.json(report)
  })

  app.post('/api/standards/agents/uninstall-preview', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      agents?: string[]
      all?: boolean
      purgeCustom?: boolean
    }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const plan = planGlobalAgentUninstall({
      homeDir,
      agents,
      all: Boolean(body.all),
      purgeCustom: Boolean(body.purgeCustom),
    })
    return c.json(plan)
  })

  app.post('/api/standards/agents/uninstall', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      agents?: string[]
      all?: boolean
      purgeCustom?: boolean
    }
    const agents = Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined
    const result = executeGlobalAgentUninstall({
      homeDir,
      agents,
      all: Boolean(body.all),
      purgeCustom: Boolean(body.purgeCustom),
      dryRun: false,
    })
    return c.json(result, result.ok ? 200 : 500)
  })

  app.get('/api/standards/update/status', (c) => {
    return c.json({
      currentVersion: SCALE_ENGINE_VERSION,
      installMode: detectScaleInstallMode(),
      updatePolicy: readUpdatePolicy(homeDir),
      recentAudits: readLifecycleAuditLog(homeDir).slice(0, 15),
    })
  })

  app.post('/api/standards/update/check', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource
      force?: boolean
    }
    const channel: ScaleUpdateChannel | undefined =
      body.channel === 'beta' || body.channel === 'stable' ? body.channel : undefined
    const source: ScaleUpdateSource | undefined =
      body.source === 'github-release' || body.source === 'npm' ? body.source : undefined
    const result = await checkScaleEngineUpdate({ homeDir, channel, source, force: body.force !== false })
    return c.json(result)
  })

  app.post('/api/standards/update/policy', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      autoCheck?: boolean
      autoApply?: boolean
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource
      checkIntervalHours?: ScaleCheckIntervalHours
    }
    const updated = saveUpdatePolicy({
      ...(typeof body.autoCheck === 'boolean' ? { autoCheck: body.autoCheck } : {}),
      ...(typeof body.autoApply === 'boolean' ? { autoApply: body.autoApply } : {}),
      ...(body.channel === 'beta' || body.channel === 'stable' ? { channel: body.channel } : {}),
      ...(body.source === 'github-release' || body.source === 'npm' ? { source: body.source } : {}),
      ...(body.checkIntervalHours === 6 || body.checkIntervalHours === 24 || body.checkIntervalHours === 168
        ? { checkIntervalHours: body.checkIntervalHours }
        : {}),
    }, homeDir)
    return c.json({ ok: true, updatePolicy: updated })
  })

  app.post('/api/standards/update/apply', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      channel?: ScaleUpdateChannel
      source?: ScaleUpdateSource | 'archive'
      archivePath?: string
      expectedSha256?: string
      dryRun?: boolean
    }
    const channel: ScaleUpdateChannel | undefined =
      body.channel === 'beta' || body.channel === 'stable' ? body.channel : undefined
    const source: ScaleUpdateSource | 'archive' | undefined =
      body.source === 'github-release' || body.source === 'npm' || body.source === 'archive'
        ? body.source
        : undefined
    const result = await applyScaleEngineUpdate({
      homeDir,
      channel,
      source,
      archivePath: typeof body.archivePath === 'string' && body.archivePath.trim() ? body.archivePath.trim() : undefined,
      expectedSha256: typeof body.expectedSha256 === 'string' && body.expectedSha256.trim() ? body.expectedSha256.trim() : undefined,
      dryRun: body.dryRun === true,
    })
    return c.json(result, result.ok || result.blockedByDevLink ? 200 : 500)
  })

  app.post('/api/standards/offline/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      archivePath?: string
      expectedSha256?: string
      agents?: string[]
      all?: boolean
      dryRun?: boolean
    }
    if (typeof body.archivePath !== 'string' || !body.archivePath.trim()) {
      return c.json({ error: 'archivePath is required' }, 400)
    }
    try {
      const result = installFromOfflineArchive({
        archivePath: body.archivePath.trim(),
        expectedSha256: typeof body.expectedSha256 === 'string' && body.expectedSha256.trim() ? body.expectedSha256.trim() : undefined,
        agents: Array.isArray(body.agents) && body.agents.length > 0 ? body.agents.map(String) : undefined,
        all: Boolean(body.all),
        dryRun: body.dryRun === true,
        homeDir,
      })
      return c.json(result)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/standards/plugins/status', (c) => {
    return c.json(inspectAllPlatformPlugins({ homeDir }))
  })

  app.post('/api/standards/plugins/install', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      platform?: string
      platforms?: string[]
      all?: boolean
      mode?: string
      connectHost?: boolean
      fromZip?: string
      apply?: boolean
    }
    try {
      const mode: PluginRuntimeMode = body.mode === 'portable' ? 'portable' : 'shared'
      const apply = body.apply !== false
      const connectHost = body.connectHost !== false
      if (typeof body.platform === 'string' && body.platform.trim()) {
        const platform = normalizePluginPlatform(body.platform)
        const result = installPlatformPlugin(platform, {
          homeDir,
          mode,
          connectHost,
          fromZip: typeof body.fromZip === 'string' && body.fromZip.trim() ? body.fromZip.trim() : undefined,
          apply,
        })
        if (apply) {
          appendLifecycleAudit(homeDir, {
            action: 'install',
            target: `plugin:${platform}`,
            outcome: 'ok',
            detail: `mode=${mode}, source=${result.source}`,
          })
        }
        return c.json({ ok: true, result, fleet: inspectAllPlatformPlugins({ homeDir }) })
      }
      const platforms = Array.isArray(body.platforms) && body.platforms.length > 0
        ? body.platforms.map(s => normalizePluginPlatform(String(s)))
        : undefined
      const result = installDetectedOrAllPlugins({
        homeDir,
        all: Boolean(body.all),
        platforms,
        mode,
        connectHost,
        apply,
      })
      if (apply) {
        appendLifecycleAudit(homeDir, {
          action: 'install',
          target: `plugins:${result.targets.join(',') || 'none'}`,
          outcome: 'ok',
          detail: `mode=${mode}, count=${result.results.length}`,
        })
      }
      return c.json({ ok: true, result, fleet: inspectAllPlatformPlugins({ homeDir }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/standards/plugins/update', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      platforms?: string[]
      mode?: string
      force?: boolean
      apply?: boolean
    }
    try {
      const mode: PluginRuntimeMode | undefined =
        body.mode === 'portable' ? 'portable' : body.mode === 'shared' ? 'shared' : undefined
      const platforms = Array.isArray(body.platforms) && body.platforms.length > 0
        ? body.platforms.map(s => normalizePluginPlatform(String(s)))
        : undefined
      const apply = body.apply !== false
      const result = updatePlatformPlugins({
        homeDir,
        platforms,
        mode,
        force: Boolean(body.force),
        apply,
      })
      if (apply) {
        appendLifecycleAudit(homeDir, {
          action: 'update',
          target: `plugins:${platforms?.join(',') ?? 'all'}`,
          outcome: 'ok',
          detail: `updated=${result.updatedCount}, kernel=${result.kernelVersion}`,
        })
      }
      return c.json({ ok: true, result, fleet: inspectAllPlatformPlugins({ homeDir }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/standards/plugins/uninstall-preview', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      platform?: string
      keepConfig?: boolean
      purgeKernel?: boolean
    }
    if (typeof body.platform !== 'string' || !body.platform.trim()) {
      return c.json({ ok: false, error: 'platform is required' }, 400)
    }
    try {
      const platform = normalizePluginPlatform(body.platform)
      const result = uninstallPlatformPlugin(platform, {
        homeDir,
        keepConfig: Boolean(body.keepConfig),
        purgeKernel: Boolean(body.purgeKernel),
        apply: false,
      })
      return c.json(result)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/standards/plugins/uninstall', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      platform?: string
      keepConfig?: boolean
      purgeKernel?: boolean
    }
    if (typeof body.platform !== 'string' || !body.platform.trim()) {
      return c.json({ ok: false, error: 'platform is required' }, 400)
    }
    try {
      const platform = normalizePluginPlatform(body.platform)
      const result = uninstallPlatformPlugin(platform, {
        homeDir,
        keepConfig: Boolean(body.keepConfig),
        purgeKernel: Boolean(body.purgeKernel),
        apply: true,
      })
      appendLifecycleAudit(homeDir, {
        action: 'uninstall',
        target: `plugin:${platform}`,
        outcome: 'ok',
        detail: `removed=${result.removed}, hostDisconnected=${result.hostDisconnected}`,
      })
      return c.json({ ok: true, result, fleet: inspectAllPlatformPlugins({ homeDir }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/standards/health', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(diagnoseGovernanceHealth({ homeDir, projectDir }))
  })

  app.post('/api/standards/self-heal/preview', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { checkIds?: string[]; projectDir?: string }
    return c.json(previewSelfHealPlan({
      homeDir,
      projectDir: body.projectDir?.trim() || options.projectDir,
      checkIds: Array.isArray(body.checkIds) ? body.checkIds.map(String) : undefined,
    }))
  })

  app.post('/api/standards/self-heal', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { checkIds?: string[]; projectDir?: string }
    const result = runGovernanceSelfHeal({
      homeDir,
      projectDir: body.projectDir?.trim() || options.projectDir,
      checkIds: Array.isArray(body.checkIds) ? body.checkIds.map(String) : undefined,
    })
    return c.json(result)
  })

  app.get('/api/command-center/snapshot', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const sinceDays = Number(c.req.query('sinceDays') ?? 7) || 7
    return c.json(collectCommandCenterSnapshot({ homeDir, projectDir, sinceDays }))
  })

  app.post('/api/command-center/promote-observation', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      ruleId?: string
      message?: string
      category?: string
      severity?: string
      file?: string
      evidenceRef?: string
    }
    if (!body.ruleId?.trim() || !body.message?.trim()) {
      return c.json({ error: 'ruleId and message are required' }, 400)
    }
    const sev = body.severity === 'warn' || body.severity === 'off' ? body.severity : 'block'
    const candidate = promoteObservationToCandidate({
      homeDir,
      ruleId: body.ruleId,
      message: body.message,
      category: body.category,
      severity: sev,
      file: body.file,
      evidenceRef: body.evidenceRef,
    })
    return c.json({ ok: true, candidate })
  })

  app.get('/api/studio/context-diet', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json({ ok: true, contextDiet: analyzeContextDiet({ projectDir, scaleDir: options.scaleDir, homeDir }) })
  })

  app.get('/api/studio/playbooks', (c) => {
    return c.json({ ok: true, playbooks: listStudioPlaybooks({ homeDir }) })
  })

  app.post('/api/studio/playbooks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: string; title?: string; summary?: string; domain?: StudioPlaybookItem['domain']; subTab?: string; steps?: string[]; promptTemplate?: string
    }
    try {
      const saved = saveStudioPlaybook({
        homeDir,
        id: body.id,
        title: body.title ?? '',
        summary: body.summary,
        domain: body.domain,
        subTab: body.subTab,
        steps: body.steps,
        promptTemplate: body.promptTemplate ?? '',
      })
      return c.json({ ok: true, ...saved })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.delete('/api/studio/playbooks/:id', (c) => {
    try {
      return c.json({ ok: true, ...deleteStudioPlaybook({ homeDir, id: c.req.param('id') }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/workflow/snapshot', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(collectWorkflowSnapshot({ projectDir }))
  })

  app.post('/api/studio/workflow/tasks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string
      name?: string
      objective?: string
      level?: 'S' | 'M' | 'L' | 'CRITICAL'
      files?: string[]
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.name?.trim()) {
      return c.json({ error: 'projectDir and name are required' }, 400)
    }
    const result = createAgentOsTaskAction({
      projectDir,
      name: body.name,
      objective: body.objective,
      level: body.level,
      files: Array.isArray(body.files) ? body.files.map(String) : undefined,
    })
    return c.json({ ok: true, ...result }, 201)
  })

  app.post('/api/studio/workflow/tasks/:taskId/:operation', async (c) => {
    const op = c.req.param('operation')
    if (op !== 'start' && op !== 'checkpoint' && op !== 'complete') {
      return c.json({ error: 'operation must be start, checkpoint, or complete' }, 400)
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string
      summary?: string
      outcome?: 'complete' | 'partial' | 'blocked' | 'cancelled'
      agent?: string
      validation?: string[]
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir) return c.json({ error: 'projectDir is required' }, 400)
    const result = mutateAgentOsTaskAction({
      projectDir,
      taskId: c.req.param('taskId'),
      operation: op,
      summary: body.summary,
      outcome: body.outcome,
      agent: body.agent,
      validation: Array.isArray(body.validation) ? body.validation : undefined,
    })
    return c.json({ ok: true, ...result })
  })

  app.get('/api/studio/integrations/snapshot', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(collectIntegrationsSnapshot({ homeDir, projectDir }))
  })

  app.post('/api/studio/integrations/sessions/:sessionId', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const projectDir = typeof body.projectDir === 'string' && body.projectDir.trim()
      ? body.projectDir.trim()
      : options.projectDir
    if (!projectDir) return c.json({ error: 'projectDir is required' }, 400)
    const session = saveAgentControlSessionAction({
      homeDir,
      projectDir,
      sessionId: c.req.param('sessionId'),
      patch: body,
    })
    return c.json({ ok: true, session })
  })

  app.post('/api/studio/integrations/messages', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string
      sessionId?: string
      text?: string
      dryRun?: boolean
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.text?.trim()) {
      return c.json({ error: 'projectDir and text are required' }, 400)
    }
    const message = sendAgentControlMessageAction({
      homeDir,
      projectDir,
      sessionId: body.sessionId ?? 'default',
      text: body.text,
      dryRun: body.dryRun,
    })
    return c.json({ ok: true, message })
  })

  app.put('/api/studio/integrations/feishu-route', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    const projectDir = typeof body.projectDir === 'string' && body.projectDir.trim()
      ? body.projectDir.trim()
      : options.projectDir
    if (!projectDir) return c.json({ error: 'projectDir is required' }, 400)
    const routes = saveFeishuRouteAction({ projectDir, route: body })
    return c.json({ ok: true, routes })
  })

  app.post('/api/studio/integrations/heal', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir) return c.json({ error: 'projectDir is required' }, 400)
    return c.json(healIntegrationsReadiness({ homeDir, projectDir }))
  })

  app.get('/api/app/state', async (c) => {
    const queryDir = c.req.query('projectDir')?.trim() || undefined
    const slim = c.req.query('slim') === '1' || c.req.query('slim') === 'true'
    const artifacts = options.store ? await options.store.query({ limit: 10000 }) : undefined
    const state = collectScaleAppState({
      homeDir,
      projectDir: options.projectDir,
      workspaceDir: queryDir,
      scaleDir: options.scaleDir,
      slim,
      artifacts,
      fsm: options.fsm,
    })
    const etag = `W/"${getScaleAppStateRevision()}-${slim ? 's' : 'f'}-${state.artifactCount}-${state.skillHub?.totalSkills ?? 0}-${state.projectDir.length}"`
    if (c.req.header('if-none-match') === etag) {
      return c.body(null, 304, { ETag: etag, 'Cache-Control': 'no-cache' })
    }
    return c.json(state, 200, { ETag: etag, 'Cache-Control': 'no-cache' })
  })

  app.post('/api/app/action', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
    try {
      const result = await executeScaleAppAction(body, {
        homeDir,
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        store: options.store,
        fsm: options.fsm,
      })
      return c.json(result)
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/knowledge/snapshot', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    return c.json(KnowledgeStudio.collectKnowledgeStudioSnapshot({ projectDir, scaleDir: options.scaleDir, homeDir }))
  })

  app.get('/api/studio/knowledge/doc', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const relPath = c.req.query('path') || ''
    try {
      return c.json(KnowledgeStudio.readProjectDocumentAction({ projectDir, relPath }))
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.get('/api/studio/knowledge/document/raw', (c) => {
    const projectDir = c.req.query('projectDir') || options.projectDir
    const relPath = c.req.query('path') || ''
    const download = c.req.query('download') === '1'
    try {
      const raw = KnowledgeStudio.readRawProjectFileBuffer({ projectDir, relPath })
      const fileName = raw.path.split('/').pop() || 'file'
      const safeHeaderName = fileName.replace(/["\\\r\n]/g, '_')
      return c.body(new Uint8Array(raw.buffer), 200, {
        'Content-Type': raw.mimeType,
        'Cache-Control': 'no-store',
        ...(download
          ? { 'Content-Disposition': `attachment; filename="${safeHeaderName}"; filename*=UTF-8''${encodeURIComponent(fileName)}` }
          : {}),
      })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.put('/api/studio/knowledge/doc', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; path?: string; content?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.path || typeof body.content !== 'string') {
      return c.json({ error: 'path and content are required' }, 400)
    }
    try {
      return c.json(KnowledgeStudio.saveProjectDocumentAction({ projectDir, relPath: body.path, content: body.content }))
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })

  app.post('/api/studio/knowledge/memory/add', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { projectDir?: string; title?: string; summary?: string }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.title?.trim() || !body.summary?.trim()) {
      return c.json({ error: 'title and summary are required' }, 400)
    }
    const node = KnowledgeStudio.addMemoryNodeAction({ projectDir, scaleDir: options.scaleDir, title: body.title, summary: body.summary })
    return c.json({ ok: true, node }, 201)
  })

  app.post('/api/studio/knowledge/memory/review', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string
      nodeId?: string
      action?: 'approve' | 'reject' | 'stale' | 'restore'
      reason?: string
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!body.nodeId?.trim() || !body.action) return c.json({ error: 'nodeId and action are required' }, 400)
    const review = KnowledgeStudio.reviewMemoryNodeAction({
      projectDir,
      scaleDir: options.scaleDir,
      nodeId: body.nodeId,
      action: body.action,
      reason: body.reason,
    })
    return c.json({ ok: true, review })
  })

  app.post('/api/studio/knowledge/prompts/optimize', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      rawPrompt?: string
      title?: string
      language?: 'zh' | 'en' | 'auto'
    }
    if (!body.rawPrompt?.trim()) return c.json({ error: 'rawPrompt is required' }, 400)
    return c.json({
      ok: true,
      result: KnowledgeStudio.optimizeStudioPromptAction({ rawPrompt: body.rawPrompt, title: body.title, language: body.language }),
    })
  })

  app.post('/api/studio/knowledge/media/tasks', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      projectDir?: string
      mediaType?: 'generate_image' | 'render'
      prompt?: string
      size?: string
      providerId?: string
    }
    const projectDir = body.projectDir?.trim() || options.projectDir
    if (!projectDir || !body.prompt?.trim()) {
      return c.json({ error: 'projectDir and prompt are required' }, 400)
    }
    try {
      const res = KnowledgeStudio.createStudioMediaJobAction({
        projectDir,
        mediaType: body.mediaType === 'render' ? 'render' : 'generate_image',
        prompt: body.prompt,
        size: body.size,
        providerId: body.providerId,
      })
      return c.json({ ok: true, ...res }, 201)
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })
}
