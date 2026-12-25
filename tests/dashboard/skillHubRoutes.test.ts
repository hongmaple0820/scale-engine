import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleSkillHubAppAction } from '../../src/dashboard/SkillHubAppActions.js'
import { registerSkillRoutes } from '../../src/dashboard/routes/skills.js'
import { invalidateSkillHubCache } from '../../src/skills/SkillHubManager.js'
import { safeRmSync } from '../helpers/fs.js'

describe('SkillHub AppActions & REST Routes', () => {
  let root: string
  let homeDir: string
  let projectDir: string
  let prevScaleHome: string | undefined

  beforeEach(() => {
    invalidateSkillHubCache()
    root = mkdtempSync(join(tmpdir(), 'scale-skill-routes-'))
    homeDir = join(root, 'home')
    projectDir = join(root, 'project')
    mkdirSync(join(projectDir, '.scale', 'skills', 'demo-skill'), { recursive: true })
    writeFileSync(
      join(projectDir, '.scale', 'skills', 'demo-skill', 'SKILL.md'),
      '---\nname: demo-skill\ndescription: Demo skill for REST and AppAction tests\ntags: [demo, api]\n---\n# Demo',
      'utf-8',
    )
    prevScaleHome = process.env.SCALE_HOME
    process.env.SCALE_HOME = homeDir
  })

  afterEach(() => {
    invalidateSkillHubCache()
    if (prevScaleHome === undefined) delete process.env.SCALE_HOME
    else process.env.SCALE_HOME = prevScaleHome
    safeRmSync(root)
  })

  it('handles skill_hub_*, skill_market_search (offline), skill_compose, and skill_outcome_record actions', async () => {
    const ctx = { homeDir, projectDir, scaleDir: '.scale' }

    const hub = await handleSkillHubAppAction('skill_hub_refresh', {}, ctx)
    expect(hub?.ok).toBe(true)
    expect((hub?.skillHub as { totalSkills: number }).totalSkills).toBe(1)

    const market = await handleSkillHubAppAction('skill_market_search', { query: 'maple', offlineOnly: true }, ctx)
    expect(market?.ok).toBe(true)
    expect((market?.marketSearch as { total: number }).total).toBeGreaterThan(0)

    const composed = await handleSkillHubAppAction('skill_compose', { task: '使用 demo-skill 完成 API 测试', level: 'M' }, ctx)
    expect(composed?.ok).toBe(true)
    const wf = composed?.composedWorkflow as { nodes: Array<{ skillId: string }> }
    expect(wf.nodes.some(n => n.skillId === 'demo-skill')).toBe(true)

    const recorded = await handleSkillHubAppAction('skill_outcome_record', {
      domain: 'api',
      skillIds: ['demo-skill'],
      success: true,
      gatePassed: true,
    }, ctx)
    expect(recorded?.ok).toBe(true)
  })

  it('serves /api/skills/hub, /api/skills/market/search, /api/skills/compose, and /api/skills/outcomes', async () => {
    const app = new Hono()
    registerSkillRoutes({
      app,
      getProjectDir: () => projectDir,
      getScaleDir: () => join(projectDir, '.scale'),
      getCurrentProject: () => ({ id: 'demo', name: 'demo', projectDir } as never),
      getAgentControlPlane: () => ({} as never),
      invalidateCaches: () => {},
    })

    const hubResp = await app.request('/api/skills/hub?refresh=1')
    expect(hubResp.status).toBe(200)
    const hubJson = (await hubResp.json()) as { totalSkills: number }
    expect(hubJson.totalSkills).toBeGreaterThanOrEqual(1)

    const marketResp = await app.request('/api/skills/market/search?q=release&offline=1')
    expect(marketResp.status).toBe(200)
    const marketJson = (await marketResp.json()) as { ok: boolean; total: number }
    expect(marketJson.ok).toBe(true)
    expect(marketJson.total).toBeGreaterThan(0)

    const composeResp = await app.request('/api/skills/compose', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'demo-skill API workflow', level: 'M' }),
    })
    expect(composeResp.status).toBe(200)
    const composeJson = (await composeResp.json()) as { ok: boolean; workflow: { nodes: Array<{ skillId: string }> } }
    expect(composeJson.ok).toBe(true)
    expect(composeJson.workflow.nodes.some(n => n.skillId === 'demo-skill')).toBe(true)

    const outPost = await app.request('/api/skills/outcomes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ domain: 'api', skillIds: ['demo-skill'], success: true, gatePassed: true }),
    })
    expect(outPost.status).toBe(200)

    const outGet = await app.request('/api/skills/outcomes')
    expect(outGet.status).toBe(200)
    const outJson = (await outGet.json()) as { totalRecords: number }
    expect(outJson.totalRecords).toBe(1)
  })
})
