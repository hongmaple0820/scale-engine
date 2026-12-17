import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildUnifiedPromptLibrary,
  deleteCustomPrompt,
  forkBuiltinPrompt,
  listCustomPrompts,
  listPromptFavorites,
  saveCustomPrompt,
  togglePromptFavorite,
} from '../../src/prompts/CustomPromptStore.js'
import { extractPromptVariables } from '../../src/prompts/PhasePromptRegistry.js'

let tmpHome: string
let projA: string
let projB: string

describe('CustomPromptStore & 3-Domain Prompt Library', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-prompt-home-${suffix}-`))
    projA = mkdtempSync(join(tmpdir(), `scale-prompt-projA-${suffix}-`))
    projB = mkdtempSync(join(tmpdir(), `scale-prompt-projB-${suffix}-`))
    mkdirSync(join(projA, '.scale'), { recursive: true })
    mkdirSync(join(projB, '.scale'), { recursive: true })
  })

  afterEach(() => {
    for (const dir of [tmpHome, projA, projB]) {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exposes full structured 3-domain templates with auto-extracted variables', () => {
    expect(extractPromptVariables('Hello {{topic}} for {{audience}} in {AppName}')).toEqual([
      'topic',
      'audience',
      'AppName',
    ])

    const lib = buildUnifiedPromptLibrary({ homeDir: tmpHome, projectDir: projA })
    expect(lib.counts.engineering).toBeGreaterThanOrEqual(6)
    expect(lib.counts.specialist).toBeGreaterThanOrEqual(9)
    expect(lib.counts.content).toBeGreaterThanOrEqual(5)
    expect(lib.counts.pstack).toBeGreaterThanOrEqual(7)
    expect(lib.items.some(i => i.id === 'pstack-align' && i.domain === 'pstack')).toBe(true)

    const wechatTopic = lib.items.find(i => i.id === 'content-wechat-topic')
    expect(wechatTopic).toBeDefined()
    expect(wechatTopic?.domain).toBe('content')
    expect(wechatTopic?.variables).toEqual(expect.arrayContaining(['appName', 'topic', 'audience', 'angle']))
    expect(wechatTopic?.suggestedSkills).toContain('wewrite-topic')
    expect(wechatTopic?.template.length).toBeGreaterThan(100)
  })

  it('supports global and project-isolated CRUD, favorites, and forking builtin prompts', () => {
    const globalPrompt = saveCustomPrompt({
      title: '全局重构 Checklist',
      domain: 'engineering',
      scope: 'global',
      template: '请针对 {{module}} 执行重构，确保函数 <= 80 行。',
      tags: ['refactor', 'clean'],
      homeDir: tmpHome,
    })
    expect(globalPrompt.scope).toBe('global')
    expect(globalPrompt.variables).toEqual(['module'])

    const projAPrompt = saveCustomPrompt({
      title: 'ProjA 专属投放文案',
      domain: 'content',
      scope: 'project',
      template: '为 {{product}} 生成 {{channel}} 渠道文案。',
      homeDir: tmpHome,
      projectDir: projA,
    })
    expect(projAPrompt.scope).toBe('project')

    // Project B should see global custom prompt, NOT Project A's custom prompt
    const listB = listCustomPrompts({ homeDir: tmpHome, projectDir: projB })
    expect(listB.some(p => p.id === globalPrompt.id)).toBe(true)
    expect(listB.some(p => p.id === projAPrompt.id)).toBe(false)

    // Fork builtin content template into Project A
    const forked = forkBuiltinPrompt({
      builtinId: 'content-suno-music-lyrics',
      scope: 'project',
      title: '品牌主题曲定制版',
      homeDir: tmpHome,
      projectDir: projA,
    })
    expect(forked.forkedFrom).toBe('content-suno-music-lyrics')
    expect(forked.domain).toBe('content')

    const forkedPstack = forkBuiltinPrompt({
      builtinId: 'pstack-align',
      scope: 'project',
      homeDir: tmpHome,
      projectDir: projA,
    })
    expect(forkedPstack.forkedFrom).toBe('pstack-align')
    expect(forkedPstack.domain).toBe('pstack')

    // Favorite toggle works for both builtin and custom
    const fav1 = togglePromptFavorite({ promptId: 'content-wechat-topic', homeDir: tmpHome })
    expect(fav1.favorite).toBe(true)
    expect(listPromptFavorites({ homeDir: tmpHome })).toContain('content-wechat-topic')

    const libA = buildUnifiedPromptLibrary({ homeDir: tmpHome, projectDir: projA })
    expect(libA.counts.globalCustom).toBe(1)
    expect(libA.counts.projectCustom).toBe(3)
    expect(libA.counts.favorites).toBe(1)

    // Update existing global prompt
    const updated = saveCustomPrompt({
      id: globalPrompt.id,
      title: '全局重构 Checklist v2',
      domain: 'specialist',
      scope: 'global',
      template: '请针对 {{module}} 和 {{targetFile}} 执行审计。',
      homeDir: tmpHome,
    })
    expect(updated.id).toBe(globalPrompt.id)
    expect(updated.variables).toEqual(['module', 'targetFile'])

    // Delete project prompt
    const delRes = deleteCustomPrompt({ id: projAPrompt.id, scope: 'project', homeDir: tmpHome, projectDir: projA })
    expect(delRes.removed).toBe(true)
    expect(listCustomPrompts({ homeDir: tmpHome, projectDir: projA, scope: 'project' }).some(p => p.id === projAPrompt.id)).toBe(false)
  })
})
