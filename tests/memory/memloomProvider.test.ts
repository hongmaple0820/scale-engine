import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { safeRmSync } from '../helpers/fs.js'
import { MemoryBrain } from '../../src/memory/MemoryBrain.js'
import {
  bindProjectMemorySpace,
  inspectMemoryHub,
  launchMemloomStudioAction,
  recallAcrossMemoryProviders,
  reorderMemoryHubProviders,
  toggleMemoryHubProvider,
} from '../../src/memory/MemoryProviders.js'

let tmpHome: string
let tmpProjA: string
let tmpProjB: string

describe('Memloom & Memory Hub Multi-Provider', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-memloom-home-${suffix}-`))
    tmpProjA = mkdtempSync(join(tmpdir(), `scale-memloom-projA-${suffix}-`))
    tmpProjB = mkdtempSync(join(tmpdir(), `scale-memloom-projB-${suffix}-`))
    mkdirSync(join(tmpProjA, '.scale'), { recursive: true })
    mkdirSync(join(tmpProjB, '.scale'), { recursive: true })
  })

  afterEach(() => {
    for (const dir of [tmpHome, tmpProjA, tmpProjB]) {
      if (existsSync(dir)) safeRmSync(dir)
    }
  })

  it('detects Memloom as #1 provider, reads pure-file facts/docs read-only, and recalls across providers with latency and token savings', async () => {
    mkdirSync(join(tmpProjA, '.mnemon', 'runtime'), { recursive: true })
    mkdirSync(join(tmpProjA, '.mnemon', 'spaces'), { recursive: true })
    writeFileSync(
      join(tmpProjA, '.mnemon', 'runtime', 'memories.json'),
      JSON.stringify({
        memories: [
          {
            id: 'mem-1',
            title: 'OAuth 回调必须校验证书签名与 state 参数',
            summary: '所有第三方 OAuth 登录回调必须通过服务端 Redis state 校验',
            score: 0.94,
          },
        ],
      }),
      'utf-8',
    )
    writeFileSync(
      join(tmpProjA, '.mnemon', 'spaces', 'alpha-space.json'),
      JSON.stringify([
        {
          id: 'mem-space-1',
          title: 'Alpha Space 支付幂等规范',
          content: '支付创建订单必须携带幂等键并落地数据库唯一索引',
        },
      ]),
      'utf-8',
    )
    mkdirSync(join(tmpHome, '.memloom'), { recursive: true })
    writeFileSync(
      join(tmpHome, '.memloom', 'MEMORY.md'),
      '# Memloom Global\n\n## 前端样式约束\n禁止在表单下擅自添加 prototype 之外的提示小字。\n',
      'utf-8',
    )

    const brain = new MemoryBrain({ projectDir: tmpProjA })
    try {
      brain.addNode({
        type: 'decision',
        title: '支付回调验签与幂等',
        summary: '服务端回调验签后写入幂等流水表',
        source: 'manual',
      })
    } finally {
      brain.close()
    }

    const hub = inspectMemoryHub({ projectDir: tmpProjA, homeDir: tmpHome, memorySpace: 'alpha-space' })
    expect(hub.memloomDetected).toBe(true)
    expect(hub.providers[0].id).toBe('memloom')
    expect(hub.providers[0].isPrimary).toBe(true)
    expect(hub.providers[0].available).toBe(true)
    expect(hub.providers[0].itemCount).toBeGreaterThanOrEqual(3)

    const prevKey = process.env.MEM0_API_KEY
    process.env.MEM0_API_KEY = 'super-secret-do-not-expose-value-123456'
    try {
      const hubWithEnv = inspectMemoryHub({ projectDir: tmpProjA, homeDir: tmpHome })
      const mem0 = hubWithEnv.providers.find(p => p.id === 'mem0')
      expect(mem0?.apiKeyEnv).toBe('MEM0_API_KEY')
      expect(mem0?.apiKeyConfigured).toBe(true)
      expect(JSON.stringify(hubWithEnv)).not.toContain('super-secret-do-not-expose-value-123456')
    } finally {
      if (prevKey === undefined) delete process.env.MEM0_API_KEY
      else process.env.MEM0_API_KEY = prevKey
    }

    const recall = await recallAcrossMemoryProviders({
      projectDir: tmpProjA,
      homeDir: tmpHome,
      memorySpace: 'alpha-space',
      query: '支付 幂等',
      limit: 6,
    })
    expect(recall.ok).toBe(true)
    expect(recall.totalLatencyMs).toBeGreaterThanOrEqual(1)
    expect(recall.items.some(i => i.provider === 'memloom' && i.providerBadge === 'Memloom')).toBe(true)
    expect(recall.items.some(i => i.provider === 'scale-brain' && i.providerBadge === 'MemoryBrain')).toBe(true)
    expect(recall.tokenSavings.naiveContextTokens).toBeGreaterThanOrEqual(recall.tokenSavings.recalledTokens)
    expect(recall.providerMetrics.some(m => m.providerId === 'memloom' && m.hitCount >= 1)).toBe(true)
  })

  it('supports toggling, reordering, per-project space binding, and safe launch probe', () => {
    mkdirSync(join(tmpProjA, '.mnemon'), { recursive: true })
    const bound = bindProjectMemorySpace({ projectDir: tmpProjA, homeDir: tmpHome, memorySpace: 'proj-a-space' })
    expect(bound.memorySpace).toBe('proj-a-space')

    const otherHub = inspectMemoryHub({ projectDir: tmpProjB, homeDir: tmpHome })
    expect(otherHub.memorySpace).toBe('proj-a-space')

    const isolatedHub = inspectMemoryHub({ projectDir: tmpProjB, homeDir: tmpProjB })
    expect(isolatedHub.memorySpace).not.toBe('proj-a-space')

    const toggled = toggleMemoryHubProvider({
      projectDir: tmpProjA,
      homeDir: tmpHome,
      providerId: 'memloom',
      enabled: false,
    })
    expect(toggled.providers.find(p => p.id === 'memloom')?.enabled).toBe(false)

    const reordered = reorderMemoryHubProviders({
      projectDir: tmpProjA,
      homeDir: tmpHome,
      providerId: 'scale-brain',
      direction: 'up',
    })
    expect(reordered.providers[0].id).toBe('scale-brain')
    expect(reordered.providers[0].isPrimary).toBe(true)

    const launch = launchMemloomStudioAction({ projectDir: tmpProjA, homeDir: tmpHome })
    expect(launch.available).toBe(true)
    expect(launch.detectedPaths.length).toBeGreaterThanOrEqual(1)
  })
})
