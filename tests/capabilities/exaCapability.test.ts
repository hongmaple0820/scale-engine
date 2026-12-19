import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventBus } from '../../src/core/eventBus.js'
import { CapabilityRegistry } from '../../src/capabilities/CapabilityRegistry.js'
import { SkillRegistry } from '../../src/skills/SkillRegistry.js'
import { SkillExecutor } from '../../src/skills/SkillExecutor.js'
import { skillsInvoker } from '../../src/capabilities/InstalledSkillsIntegration.js'

describe('Exa capability integration', () => {
  let originalKey: string | undefined
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    originalKey = process.env.EXA_API_KEY
    process.env.EXA_API_KEY = 'test-exa-key'
    fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.exa.ai/search')
      expect(init?.method).toBe('POST')
      expect((init?.headers as Record<string, string>)['x-api-key']).toBe('test-exa-key')
      return new Response(
        JSON.stringify({
          results: [
            {
              title: 'SCALE Engine Docs',
              url: 'https://github.com/hongmaple0820/scale-engine',
              highlights: ['Executable AI agent governance engine.'],
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (originalKey === undefined) {
      delete process.env.EXA_API_KEY
    } else {
      process.env.EXA_API_KEY = originalKey
    }
  })

  it('registers exa capability in the capability registry', async () => {
    const bus = new EventBus()
    const registry = new CapabilityRegistry(bus)

    const exa = registry.getExa()
    expect(exa).toBeDefined()
    expect(registry.getAll().some(cap => cap.category === 'exa')).toBe(true)

    const result = await exa!.webSearch('scale engine', { numResults: 2 })
    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.data).toEqual([
      {
        title: 'SCALE Engine Docs',
        url: 'https://github.com/hongmaple0820/scale-engine',
        snippet: 'Executable AI agent governance engine.',
        publishedDate: undefined,
        author: undefined,
      },
    ])
  })

  it('routes web_search_exa through SkillExecutor', async () => {
    const bus = new EventBus()
    const skillRegistry = new SkillRegistry(bus)
    const capabilityRegistry = new CapabilityRegistry(bus)
    const executor = new SkillExecutor(skillRegistry, bus, capabilityRegistry)

    const result = await executor.executeMCPTool('web_search_exa', { query: 'scale engine', numResults: 3 })

    expect(result.success).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const output = result.output as { success?: boolean; data?: Array<{ title: string; url: string }> }
    expect(output.success).toBe(true)
    expect(Array.isArray(output.data)).toBe(true)
    expect(output.data?.[0]?.title).toBe('SCALE Engine Docs')
  })

  it('registers installed-skill builtin wrappers', async () => {
    const bus = new EventBus()
    const skillRegistry = new SkillRegistry(bus)
    const executor = new SkillExecutor(skillRegistry, bus)
    const originalWhoami = skillsInvoker.vercelWhoami
    skillsInvoker.vercelWhoami = async () => ({
      success: true,
      output: 'test-user',
      durationMs: 1,
      skillId: 'deploy-to-vercel'
    })

    try {
      const result = await executor.executeBuiltinFunction('vercel_whoami', {})
      expect(result.success).toBe(true)
      expect(result.output).toMatchObject({ output: 'test-user' })
    } finally {
      skillsInvoker.vercelWhoami = originalWhoami
    }
  })
})
