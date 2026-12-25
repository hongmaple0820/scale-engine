import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildMediaAgentPromptAction,
  buildWechatAgentPromptAction,
  collectContentStudioSnapshot,
  createContentJobAction,
  decideContentApprovalAction,
  estimateContentCostAction,
  exportContentPackageAction,
  listWechatDrafts,
  readWechatDraftAction,
  saveWechatDraftAction,
} from '../../src/dashboard/ContentStudioFacade.js'
import { readJobStoryboard, runJob, STORYBOARD_LIMITS } from '../../src/media/index.js'
import { safeRmSync } from '../helpers/fs.js'

const SAVED_ENV_KEYS = [
  'MEDIA_FEATURE_VIDEO',
  'MEDIA_FEATURE_SPEECH',
  'MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS',
  'MEDIA_SUNO_BASE_URL',
  'MEDIA_OPENAI_API_KEY',
  'MEDIA_SPEECH_API_KEY',
] as const

let savedEnv: Record<string, string | undefined> = {}
let tmpRoot: string
let projectA: string
let projectB: string
let homeDir: string

function createSkillDir(baseDir: string, skillId: string, withSkillMd = true): void {
  const dir = join(baseDir, skillId)
  mkdirSync(dir, { recursive: true })
  if (withSkillMd) {
    writeFileSync(join(dir, 'SKILL.md'), `# ${skillId}\n`, 'utf-8')
  }
}

describe('ContentStudioFacade', () => {
  beforeEach(() => {
    savedEnv = {}
    for (const key of SAVED_ENV_KEYS) {
      savedEnv[key] = process.env[key]
      delete process.env[key]
    }
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpRoot = mkdtempSync(join(tmpdir(), `scale-content-studio-${suffix}-`))
    projectA = join(tmpRoot, 'project-a')
    projectB = join(tmpRoot, 'project-b')
    homeDir = join(tmpRoot, 'home')
    mkdirSync(projectA, { recursive: true })
    mkdirSync(projectB, { recursive: true })
    mkdirSync(homeDir, { recursive: true })
  })

  afterEach(() => {
    for (const key of SAVED_ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    if (existsSync(tmpRoot)) {
      safeRmSync(tmpRoot)
    }
  })

  it('probes all 10 wechatContent skills and motionVideo skills across project, agents, and gemini roots', () => {
    createSkillDir(join(projectA, '.scale', 'skills'), 'wewrite')
    createSkillDir(join(homeDir, '.agents', 'skills'), 'wewrite-topic')
    createSkillDir(join(homeDir, '.agents', 'skills'), 'wewrite-write')
    createSkillDir(join(homeDir, '.gemini', 'config', 'skills'), 'wewrite-review')
    createSkillDir(join(homeDir, '.agents', 'skills'), 'huashu-motion')

    const snap = collectContentStudioSnapshot({ projectDir: projectA, homeDir })

    expect(snap.wechat.totalSkills).toBe(10)
    expect(snap.wechat.installedSkills.map(s => s.id)).toEqual([
      'wewrite',
      'wewrite-topic',
      'wewrite-write',
      'wewrite-review',
    ])
    expect(snap.wechat.installedSkills[0]?.source).toBe('project')
    expect(snap.wechat.installedSkills[1]?.source).toBe('agents')
    expect(snap.wechat.installedSkills[3]?.source).toBe('gemini')
    expect(snap.wechat.missingSkills).toEqual([
      'wewrite-visual',
      'wewrite-publish',
      'wewrite-rewrite',
      'wewrite-stats',
      'wewrite-style',
      'wewrite-learn',
    ])

    const huashu = snap.motionSkills.find(s => s.id === 'huashu-motion')
    expect(huashu?.installed).toBe(true)
    expect(huashu?.source).toBe('agents')
    expect(snap.motionSkills.find(s => s.id === 'huashu-art-motion')?.installed).toBe(false)
  })

  it('manages project-isolated WeChat drafts and blocks path traversal and invalid extensions', () => {
    expect(listWechatDrafts({ projectDir: projectA })).toEqual([])
    expect(existsSync(join(projectA, '.scale', 'content', 'wechat'))).toBe(false)

    const saved = saveWechatDraftAction({
      projectDir: projectA,
      draftPath: '2026-12/launch-article.md',
      content: '# 发布指南\n\n正文内容',
    })
    expect(saved.ok).toBe(true)
    expect(saved.path).toBe('2026-12/launch-article.md')

    const draftsA = listWechatDrafts({ projectDir: projectA })
    expect(draftsA).toHaveLength(1)
    expect(draftsA[0]?.title).toBe('发布指南')
    expect(listWechatDrafts({ projectDir: projectB })).toEqual([])

    const readBack = readWechatDraftAction({
      projectDir: projectA,
      draftPath: '2026-12/launch-article.md',
    })
    expect(readBack.content).toContain('正文内容')

    expect(() => readWechatDraftAction({ projectDir: projectA, draftPath: '../secret.md' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: 'sub/../../evil.md', content: 'x' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: '/abs/draft.md', content: 'x' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: 'C:\\temp\\evil.md', content: 'x' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: '.env', content: 'x' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: 'secrets/token.md', content: 'x' })).toThrow()
    expect(() => saveWechatDraftAction({ projectDir: projectA, draftPath: 'script.ts', content: 'x' })).toThrow()
    expect(() => readWechatDraftAction({ projectDir: projectA, draftPath: 'missing.md' })).toThrow('不存在')
  })

  it('builds structured WeChat and Media agent prompts and rejects invalid inputs', () => {
    const wechatPrompt = buildWechatAgentPromptAction({
      stage: 'publish',
      topic: 'AI 工程治理实战',
      audience: '研发团队负责人',
      style: '深度技术专栏',
      referenceUrl: 'https://example.com/ref',
      draftPath: '2026-12/ai-gov.md',
    })
    expect(wechatPrompt.skill).toBe('wewrite-publish')
    expect(wechatPrompt.prompt).toContain('AI 工程治理实战')
    expect(wechatPrompt.prompt).toContain('.scale/content/wechat/2026-12/ai-gov.md')
    expect(wechatPrompt.constraints.some(c => c.includes('publish-explicit-opt-in'))).toBe(true)

    const motionPrompt = buildMediaAgentPromptAction({
      track: 'storyboard',
      prompt: '制作 15 秒产品宣传片分镜',
      aspectRatio: '16:9',
      durationSeconds: 15,
      templateId: 'product-showcase',
    })
    expect(motionPrompt.skill).toBe('huashu-motion')
    expect(motionPrompt.prompt).toContain('16:9')
    expect(motionPrompt.prompt).toContain('product-showcase')

    const musicPrompt = buildMediaAgentPromptAction({
      track: 'music',
      prompt: '科技感电子背景音乐',
      lyrics: '未来已来',
    })
    expect(musicPrompt.skill).toBe('scale-media')
    expect(musicPrompt.prompt).toContain('未来已来')

    expect(() => buildWechatAgentPromptAction({ stage: 'unknown' as never, topic: 'x' })).toThrow('unsupported wechat stage')
    expect(() => buildWechatAgentPromptAction({ stage: 'topic', topic: '  ' })).toThrow('topic is required')
    expect(() => buildMediaAgentPromptAction({ track: 'image', prompt: '' })).toThrow('prompt is required')
  })

  it('estimates content costs deterministically across all 4 tracks with fail-closed pricing', () => {
    const mockImg = estimateContentCostAction({ track: 'image', providerId: 'mock', prompt: 'hero banner' })
    expect(mockImg.estimatedCny).toBe(0)

    const paidImg = estimateContentCostAction({ track: 'image', providerId: 'openai-compatible', prompt: 'hero' })
    expect(paidImg.estimatedCny).toBeNull()

    const boardCost = estimateContentCostAction({ track: 'storyboard', prompt: 'Intro scene' })
    expect(boardCost.estimatedCny).toBe(0)

    const videoCost = estimateContentCostAction({ track: 'video', providerId: 'mock-video', durationSeconds: 6 })
    expect(videoCost.estimatedCny).toBe(0)

    const speechCost = estimateContentCostAction({ track: 'speech', providerId: 'mock-speech', text: 'hello world' })
    expect(speechCost.estimatedCny).toBe(0)

    const musicCost = estimateContentCostAction({ track: 'music', prompt: 'ambient synth' })
    expect(musicCost.estimatedCny).toBeNull()
    expect(musicCost.reason).toContain('fail-closed')

    expect(() => estimateContentCostAction({ track: 'invalid' as never })).toThrow('unsupported track')
  })

  it('creates image, video, storyboard (using sans-serif whitelist), speech, and music jobs with strict project isolation', async () => {
    // Track 2: Image + real run + /api/media/assets/content?ref=... enrichment
    const imgCreated = createContentJobAction({
      projectDir: projectA,
      track: 'image',
      prompt: 'Minimalist studio icon',
      idempotencyKey: 'img-key-1',
    })
    expect(imgCreated.track).toBe('image')
    expect(imgCreated.deduplicated).toBe(false)
    const imgDup = createContentJobAction({
      projectDir: projectA,
      track: 'image',
      prompt: 'Minimalist studio icon',
      idempotencyKey: 'img-key-1',
    })
    expect(imgDup.deduplicated).toBe(true)
    expect(imgDup.job.id).toBe(imgCreated.job.id)

    const imgDone = await runJob({ root: projectA, taskId: imgCreated.job.id })
    expect(imgDone.status).toBe('succeeded')

    // Track 3a: Storyboard with STORYBOARD_LIMITS.fontWhitelist 'sans-serif'
    const sbCreated = createContentJobAction({
      projectDir: projectA,
      track: 'storyboard',
      prompt: 'Product Launch Teaser',
    })
    const sbDoc = readJobStoryboard(projectA, 'default', sbCreated.job.id)
    const firstEl = sbDoc.scenes[0]?.elements[0]
    expect(firstEl?.type).toBe('text')
    if (firstEl?.type === 'text') {
      expect(firstEl.fontFamily).toBe('sans-serif')
      expect(STORYBOARD_LIMITS.fontWhitelist).toContain(firstEl.fontFamily)
    }

    // Track 3b: Video (disabled fails closed, mock succeeds)
    expect(() =>
      createContentJobAction({ projectDir: projectA, track: 'video', prompt: 'Slow pan shot' }),
    ).toThrow(/MEDIA_FEATURE_VIDEO=mock/)
    process.env.MEDIA_FEATURE_VIDEO = 'mock'
    const vidCreated = createContentJobAction({
      projectDir: projectA,
      track: 'video',
      prompt: 'Slow pan shot',
      durationSeconds: 4,
    })
    expect(vidCreated.job.track).toBe('video')

    // Track 4a: Speech (disabled fails closed, mock succeeds)
    expect(() =>
      createContentJobAction({ projectDir: projectA, track: 'speech', prompt: '欢迎使用 SCALE' }),
    ).toThrow(/MEDIA_FEATURE_SPEECH=mock/)
    process.env.MEDIA_FEATURE_SPEECH = 'mock'
    const speechCreated = createContentJobAction({
      projectDir: projectA,
      track: 'speech',
      prompt: '欢迎使用 SCALE',
      format: 'wav',
    })
    expect(speechCreated.job.track).toBe('speech')

    // Track 4b: Music (Suno absent -> pending_configuration; enabled+base -> queued, never fakes audio)
    const musicOff = createContentJobAction({
      projectDir: projectA,
      track: 'music',
      prompt: 'Lo-fi coding beat',
      idempotencyKey: 'music-1',
    })
    expect(musicOff.musicJob?.status).toBe('pending_configuration')
    expect(musicOff.musicJob?.sunoStatus.enabled).toBe(false)
    const musicFile = join(projectA, '.scale', 'content', 'music', `${musicOff.job.id}.json`)
    expect(existsSync(musicFile)).toBe(true)
    expect(JSON.parse(readFileSync(musicFile, 'utf-8')).status).toBe('pending_configuration')

    process.env.MEDIA_ENABLE_EXPERIMENTAL_PROVIDERS = 'suno-api'
    process.env.MEDIA_SUNO_BASE_URL = 'https://suno.example.test'
    const musicOn = createContentJobAction({
      projectDir: projectA,
      track: 'music',
      prompt: 'Epic synthwave',
    })
    expect(musicOn.musicJob?.status).toBe('queued')
    expect(musicOn.musicJob?.sunoStatus.configured).toBe(true)

    // Snapshot & secret safety check & preview URL & project isolation
    const runtimeSecretSentinel = ['test', 'runtime', 'sentinel', Date.now()].join('-')
    process.env.MEDIA_OPENAI_API_KEY = runtimeSecretSentinel
    process.env.MEDIA_SPEECH_API_KEY = runtimeSecretSentinel

    const snapA = collectContentStudioSnapshot({ projectDir: projectA, homeDir })
    const snapB = collectContentStudioSnapshot({ projectDir: projectB, homeDir })

    expect(snapA.templates.length).toBeGreaterThanOrEqual(3)
    expect(snapA.jobs.some(j => j.id === imgCreated.job.id)).toBe(true)
    expect(snapA.jobs.some(j => j.id === musicOff.job.id)).toBe(true)
    expect(snapB.jobs).toEqual([])

    const enrichedImg = snapA.jobs.find(j => j.id === imgCreated.job.id)
    expect(enrichedImg?.previewUrl).toContain('/api/media/assets/content?ref=')
    expect(enrichedImg?.previews[0]?.assetRef).toMatch(/^asset:\/\//)

    const openaiProvider = snapA.providers.find(p => p.id === 'openai-compatible')
    expect(openaiProvider?.envHints).toContain('MEDIA_OPENAI_API_KEY')
    expect(JSON.stringify(snapA)).not.toContain(runtimeSecretSentinel)
  })

  it('handles approval decisions and export package preflight/creation cleanly', () => {
    const awaiting = createContentJobAction({
      projectDir: projectA,
      track: 'image',
      providerId: 'openai-compatible',
      prompt: 'Paid provider artwork requiring approval',
    })
    expect(awaiting.job.status).toBe('awaiting_approval')
    expect(awaiting.job.approval?.id).toBeTruthy()

    const approved = decideContentApprovalAction({
      projectDir: projectA,
      approvalId: awaiting.job.approval!.id,
      approve: true,
      reason: 'Budget checked',
    })
    expect(approved.approval.status).toBe('approved')
    expect(approved.job?.status).toBe('created')

    const awaitingReject = createContentJobAction({
      projectDir: projectA,
      track: 'image',
      providerId: 'openai-compatible',
      prompt: 'Second artwork to reject',
    })
    const rejected = decideContentApprovalAction({
      projectDir: projectA,
      approvalId: awaitingReject.job.approval!.id,
      approve: false,
      reason: 'Not needed',
    })
    expect(rejected.approval.status).toBe('rejected')
    expect(rejected.job?.status).toBe('cancelled')

    expect(() =>
      decideContentApprovalAction({ projectDir: projectA, approvalId: ' ', approve: true }),
    ).toThrow('approvalId is required')

    // Export error path: missing/non-succeeded render source
    expect(() =>
      exportContentPackageAction({ projectDir: projectA, sourceTaskId: 'job-non-existent' }),
    ).toThrow()

    // Export happy path: mark a render task snapshot succeeded + output/final.mp4
    const sb = createContentJobAction({
      projectDir: projectA,
      track: 'storyboard',
      prompt: 'Exportable film',
    })
    const sbTaskDir = join(projectA, 'media', 'projects', 'default', 'tasks', sb.job.id)
    mkdirSync(join(sbTaskDir, 'output'), { recursive: true })
    writeFileSync(join(sbTaskDir, 'output', 'final.mp4'), 'synthetic-mp4', 'utf-8')
    const snapJson = JSON.parse(readFileSync(join(sbTaskDir, 'task.json'), 'utf-8')) as Record<string, unknown>
    snapJson.status = 'succeeded'
    writeFileSync(join(sbTaskDir, 'task.json'), JSON.stringify(snapJson), 'utf-8')

    const exported = exportContentPackageAction({
      projectDir: projectA,
      sourceTaskId: sb.job.id,
      profiles: ['16x9-1080p'],
      publish: { title: '发布包标题', tags: ['scale'] },
    })
    expect(exported.job.track).toBe('export')
    expect(exported.job.status).toBe('created')
    expect(exported.mediaJob?.input.exportRequestFile).toBe('export-request.json')
  })

  it('rejects empty projectDir, empty prompt, and unknown tracks', () => {
    expect(() => collectContentStudioSnapshot({ projectDir: '  ' })).toThrow('projectDir is required')
    expect(() => createContentJobAction({ projectDir: projectA, track: 'image', prompt: '  ' })).toThrow('prompt is required')
    expect(() => createContentJobAction({ projectDir: projectA, track: 'podcast' as never, prompt: 'hi' })).toThrow('unsupported track')
    expect(() => exportContentPackageAction({ projectDir: projectA, sourceTaskId: ' ' })).toThrow('sourceTaskId is required')
  })
})
