import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  contentStudioConfigPath,
  deleteContentModelChannel,
  discoverChannelModels,
  enhanceCreationPrompt,
  getContentStudioSettingsSnapshot,
  resolveEffectiveEmbeddingConfig,
  resolveEffectiveImageConfig,
  resolveEffectiveLlmConfig,
  saveContentModelChannel,
  saveContentStudioSettings,
  testContentProviderConnection,
} from '../../src/media/config/ContentStudioConfig.js'
import {
  CONTENT_PROVIDER_PRESETS,
  CREATION_PROMPT_TEMPLATES,
  describeImageModel,
  describeVideoModel,
  INSPIRATION_CASES,
} from '../../src/shared/contentPresetsData.js'
import { approvalThresholdCny, dailyBudgetCny } from '../../src/media/approvals/policy.js'
import { pushWechatDraftToMpBox, renderWechatArticleHtml } from '../../src/media/publish/WechatMpClient.js'
import {
  buildDirectorStoryboardPlan,
  convertDirectorShotsToStoryboard,
} from '../../src/dashboard/ContentStudioFacade.js'
import { validateStoryboard } from '../../src/media/index.js'

const SAVED_KEYS = [
  'SCALE_HOME',
  'MEDIA_OPENAI_API_KEY',
  'MEDIA_OPENAI_BASE_URL',
  'MEDIA_OPENAI_IMAGE_MODEL',
  'MEDIA_DAILY_BUDGET_CNY',
  'MEDIA_APPROVAL_THRESHOLD_CNY',
  'WECHAT_APP_ID',
  'WECHAT_APP_SECRET',
] as const

describe('ContentStudioConfig & WechatMpClient', () => {
  let tmpRoot = ''
  let homeDir = ''
  let projectDir = ''
  const savedEnv: Record<string, string | undefined> = {}

  beforeEach(() => {
    for (const k of SAVED_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    tmpRoot = mkdtempSync(join(tmpdir(), 'scale-cs-cfg-'))
    homeDir = join(tmpRoot, 'home')
    projectDir = join(tmpRoot, 'proj')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(projectDir, { recursive: true })
    process.env.SCALE_HOME = homeDir
  })

  afterEach(() => {
    for (const k of SAVED_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
    if (tmpRoot && existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('encrypts secrets into CredentialVault, leaves zero plaintext in JSON, and overrides media policy dynamically', async () => {
    const sampleApi = ['test', 'provider', 'value', '987654'].join('-')
    const sampleWx = ['wx', 'demo', 'value', 'abcdef'].join('-')

    const snap = saveContentStudioSettings({
      image: {
        baseUrl: 'https://relay.example.com/v1/',
        model: 'gpt-image-2',
        secretPlaintext: sampleApi,
      },
      budget: {
        dailyBudgetCny: 88,
        approvalMode: 'threshold',
        approvalThresholdCny: 12,
      },
      wechat: {
        appId: 'wx-demo-appid-01',
        defaultAuthor: '工程团队',
        defaultTheme: 'tech-minimal',
        secretPlaintext: sampleWx,
      },
    }, { homeDir })

    expect(snap.image.baseUrl).toBe('https://relay.example.com/v1')
    expect(snap.image.model).toBe('gpt-image-2')
    expect(snap.image.secretConfigured).toBe(true)
    expect(snap.image.secretRef).toBe('vault:content.openai_api')
    expect(snap.wechat.secretConfigured).toBe(true)
    expect(dailyBudgetCny()).toBe(88)
    expect(approvalThresholdCny(undefined)).toBe(12)

    const rawJson = readFileSync(contentStudioConfigPath(homeDir), 'utf-8')
    expect(rawJson).not.toContain(sampleApi)
    expect(rawJson).not.toContain(sampleWx)

    const resolved = resolveEffectiveImageConfig(homeDir)
    expect(resolved.apiKey).toBe(sampleApi)

    // Environment variables always win when explicitly provided
    process.env.MEDIA_OPENAI_IMAGE_MODEL = 'env-override-model'
    expect(getContentStudioSettingsSnapshot(homeDir).image.model).toBe('env-override-model')

    // Rejects insecure remote HTTP URL unless loopback + allowLocal
    expect(() => saveContentStudioSettings({ image: { baseUrl: 'http://remote.example.com/v1' } }, { homeDir })).toThrow()

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }))
    const probe = await testContentProviderConnection({
      target: 'image',
      homeDir,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(probe.ok).toBe(true)
    expect(probe.status).toBe(200)
  })

  it('compiles WeChat inline HTML across themes and enforces explicit confirm before draft/add upload', async () => {
    const md = [
      '# 工程治理实战指南',
      '',
      '> 核心准则：小步验证，不猜测。',
      '',
      '访问 [官网文档](https://example.com/docs) 并检查 `npm run typecheck`。',
      '',
      '| 阶段 | 门禁 |',
      '| --- | --- |',
      '| M | verify |',
      '',
      '<script>alert(1)</script>',
    ].join('\n')

    const formatted = renderWechatArticleHtml({
      markdown: md,
      author: 'SCALE Lab',
      theme: 'editorial',
    })
    expect(formatted.title).toBe('工程治理实战指南')
    expect(formatted.html).toContain('style="')
    expect(formatted.html).not.toContain('<script>')
    expect(formatted.html).toContain('参考资料')
    expect(formatted.html).toContain('https://example.com/docs')

    // Dry-run by default even if appId is configured
    const dryRes = await pushWechatDraftToMpBox({
      projectDir,
      markdown: md,
      thumbMediaId: 'thumb-123',
      homeDir,
    })
    expect(dryRes.ok).toBe(true)
    expect(dryRes.dryRun).toBe(true)

    saveContentStudioSettings({
      wechat: {
        appId: 'wx-live-app',
        secretPlaintext: ['wx', 'cred', 'secret', '001'].join('-'),
      },
    }, { homeDir })

    const coverRel = '.scale/content/wechat/cover.png'
    mkdirSync(join(projectDir, '.scale', 'content', 'wechat'), { recursive: true })
    writeFileSync(join(projectDir, coverRel), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

    const fetchLive = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('stable_token')) {
        return new Response(JSON.stringify({ access_token: 'tok-live-999', expires_in: 7200 }), { status: 200 })
      }
      if (url.includes('material/add_material')) {
        return new Response(JSON.stringify({ media_id: 'thumb-uploaded-888' }), { status: 200 })
      }
      if (url.includes('draft/add')) {
        return new Response(JSON.stringify({ media_id: 'draft-media-777' }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    })

    const pushOk = await pushWechatDraftToMpBox({
      projectDir,
      markdown: md,
      coverImagePath: coverRel,
      dryRun: false,
      confirmPush: true,
      homeDir,
      fetchImpl: fetchLive as unknown as typeof fetch,
    })
    expect(pushOk.ok).toBe(true)
    expect(pushOk.dryRun).toBe(false)
    expect(pushOk.mediaId).toBe('draft-media-777')
    expect(fetchLive).toHaveBeenCalledTimes(3)

    // Graceful guidance on errcode 40164 (IP whitelist)
    const fetch40164 = vi.fn(async () => new Response(JSON.stringify({ errcode: 40164, errmsg: 'invalid ip' }), { status: 200 }))
    const pushErr = await pushWechatDraftToMpBox({
      projectDir,
      markdown: md,
      thumbMediaId: 'thumb-1',
      dryRun: false,
      confirmPush: true,
      homeDir,
      fetchImpl: fetch40164 as unknown as typeof fetch,
    })
    expect(pushErr.ok).toBe(false)
    expect(pushErr.errorCode).toBe(40164)
    expect(pushErr.message).toContain('白名单')
  })

  it('builds 4-shot Director storyboard plans valid under STORYBOARD_LIMITS', () => {
    const shots = buildDirectorStoryboardPlan({
      idea: 'SCALE Studio 30 秒产品演示',
      aspectRatio: '16:9',
      durationSeconds: 16,
      style: '科技感',
    })
    expect(shots).toHaveLength(4)
    const storyboard = convertDirectorShotsToStoryboard(shots, { title: '演示片', aspectRatio: '16:9' })
    const valid = validateStoryboard(storyboard)
    expect(valid.ok).toBe(true)
  })

  it('provides 15 full-modality provider presets, capability specs, multi-channel CRUD, /models discovery, and prompt enhance', async () => {
    expect(CONTENT_PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(15)
    expect(CONTENT_PROVIDER_PRESETS.some(p => p.id === 'anthropic' && p.modalities.includes('llm'))).toBe(true)
    expect(CONTENT_PROVIDER_PRESETS.some(p => p.id === 'ollama-local' && p.modalities.includes('embedding'))).toBe(true)
    expect(CREATION_PROMPT_TEMPLATES.length).toBeGreaterThanOrEqual(8)
    expect(INSPIRATION_CASES.length).toBeGreaterThanOrEqual(4)

    const imagenSpec = describeImageModel('imagen-3.0-generate-002')
    expect(imagenSpec.resolutions).toContain('4K')
    expect(imagenSpec.aspectRatios).toContain('21:9')

    const veoSpec = describeVideoModel('veo-2.0-generate-001')
    expect(veoSpec.supportsFirstLastFrame).toBe(true)
    expect(veoSpec.durations).toContain(15)

    const sampleKey = ['ch', 'demo', 'key', '12345'].join('-')
    const added = saveContentModelChannel({
      id: 'sf-cn',
      name: '硅基流动',
      presetId: 'siliconflow',
      modalities: ['llm', 'image', 'video', 'audio', 'embedding'],
      baseUrl: 'https://api.siliconflow.cn/v1',
      llmModel: 'deepseek-ai/DeepSeek-V3',
      model: 'Kwai-Kolors/Kolors',
      embeddingModel: 'BAAI/bge-m3',
      secretPlaintext: sampleKey,
      activateModalities: ['llm', 'image', 'embedding'],
    }, { homeDir })
    expect(added.channels.some(c => c.id === 'sf-cn' && c.secretConfigured)).toBe(true)
    expect(added.activeLlmChannelId).toBe('sf-cn')
    expect(added.activeImageChannelId).toBe('sf-cn')
    expect(added.activeEmbeddingChannelId).toBe('sf-cn')
    expect(resolveEffectiveLlmConfig(homeDir).model).toBe('deepseek-ai/DeepSeek-V3')
    expect(resolveEffectiveEmbeddingConfig(homeDir).model).toBe('BAAI/bge-m3')

    saveContentModelChannel({
      id: 'claude-main',
      name: 'Anthropic Claude',
      presetId: 'anthropic',
      protocol: 'anthropic-messages',
      modalities: ['llm'],
      baseUrl: 'https://api.anthropic.com/v1',
      llmModel: 'claude-sonnet-4-6',
      model: '',
      secretPlaintext: 'sk-ant-demo-key-99999',
      activateModalities: ['llm'],
    }, { homeDir })
    let capturedHeaders: Record<string, string> = {}
    const antTest = await testContentProviderConnection({
      target: 'llm',
      channelId: 'claude-main',
      homeDir,
      fetchImpl: (async (_u: string | URL, init?: RequestInit) => {
        capturedHeaders = (init?.headers ?? {}) as Record<string, string>
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
      }) as unknown as typeof fetch,
    })
    expect(antTest.ok).toBe(true)
    expect(capturedHeaders['x-api-key']).toBe('sk-ant-demo-key-99999')
    expect(capturedHeaders['anthropic-version']).toBe('2023-06-01')

    const fetchModels = vi.fn(async () => new Response(JSON.stringify({
      data: [{ id: 'Kwai-Kolors/Kolors' }, { id: 'black-forest-labs/FLUX.1-dev' }],
    }), { status: 200 }))
    const discovered = await discoverChannelModels({
      channelId: 'sf-cn',
      homeDir,
      fetchImpl: fetchModels as unknown as typeof fetch,
    })
    expect(discovered.ok).toBe(true)
    expect(discovered.models).toEqual(['Kwai-Kolors/Kolors', 'black-forest-labs/FLUX.1-dev'])

    const enhanced = enhanceCreationPrompt({ prompt: '科技感城市夜景', track: 'image', aspectRatio: '16:9' })
    expect(enhanced.enhancedPrompt).toContain('科技感城市夜景')
    expect(enhanced.addedElements.length).toBeGreaterThan(0)

    const afterDelete = deleteContentModelChannel('sf-cn', { homeDir })
    expect(afterDelete.channels.some(c => c.id === 'sf-cn')).toBe(false)
  })
})
