import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseFeishuInboundCommand } from '../../src/communication/FeishuBridge.js'
import {
  buildDailyGovernanceDigest,
  collectIntegrationsSnapshot,
  healIntegrationsReadiness,
  readImScenarios,
  saveAgentControlSessionAction,
  saveFeishuRouteAction,
  saveImScenariosAction,
  sendAgentControlMessageAction,
} from '../../src/dashboard/IntegrationsFacade.js'
import { AgentOsBridgeRegistry } from '../../src/os/AgentOsBridgeRegistry.js'

let tmpHome: string
let tmpProj: string

describe('IntegrationsFacade', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-ig-home-${suffix}-`))
    tmpProj = mkdtempSync(join(tmpdir(), `scale-ig-proj-${suffix}-`))
    mkdirSync(join(tmpHome, '.claude'), { recursive: true })
    mkdirSync(join(tmpProj, '.scale', 'integrations'), { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    if (existsSync(tmpProj)) rmSync(tmpProj, { recursive: true, force: true })
  })

  it('heals corrupted feishu config, saves control sessions, sends messages, and updates Feishu routes', () => {
    const feishuPath = join(tmpProj, '.scale', 'integrations', 'feishu-channel.json')
    writeFileSync(feishuPath, '{bad json', 'utf-8')

    const brokenSnap = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: tmpProj })
    expect(brokenSnap.checks.find(c => c.id === 'feishu-channel-config')?.status).toBe('error')

    const healed = healIntegrationsReadiness({ homeDir: tmpHome, projectDir: tmpProj })
    expect(healed.ok).toBe(true)
    expect(healed.healed).toEqual(expect.arrayContaining([
      'feishu-channel-rebuilt',
      'default-control-session-initialized',
    ]))
    expect(existsSync(`${feishuPath}.bak`)).toBe(true)

    const session = saveAgentControlSessionAction({
      homeDir: tmpHome,
      projectDir: tmpProj,
      sessionId: 'default',
      patch: { name: 'Studio Control', mode: 'interactive', platformId: 'claude-code' },
    })
    expect(session.mode).toBe('interactive')

    const msg = sendAgentControlMessageAction({
      homeDir: tmpHome,
      projectDir: tmpProj,
      sessionId: 'default',
      text: '运行一次全量检查',
      dryRun: true,
    })
    expect(msg.text).toBe('运行一次全量检查')

    const routes = saveFeishuRouteAction({
      projectDir: tmpProj,
      route: {
        enabled: true,
        agentPlatformId: 'claude-code',
        targetType: 'chat',
        targetId: 'oc_123456',
        targetLabel: '研发群',
        commandPrefix: '/scale',
      },
    })
    expect(routes.some(r => r.targetId === 'oc_123456' && r.enabled)).toBe(true)

    const after = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: tmpProj })
    expect(after.recentMessages.length).toBe(1)
    expect(after.checks.find(c => c.id === 'feishu-route-target')?.status).toBe('ok')
  })

  it('handles missing projectDir, clean initialization self-heal, route validation, and bridge status', () => {
    const noWorkspace = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: null })
    expect(noWorkspace.sessions).toEqual([])
    expect(noWorkspace.bridges).toEqual([])
    expect(noWorkspace.feishuRoutes).toEqual([])
    const configCheck = noWorkspace.checks.find(c => c.id === 'feishu-channel-config')
    expect(configCheck?.status).toBe('warn')
    expect(configCheck?.summary).toContain('未绑定业务工作区')

    expect(() => saveFeishuRouteAction({
      projectDir: tmpProj,
      route: { enabled: true, targetId: '   ', agentPlatformId: 'claude-code' },
    })).toThrow('启用飞书路由时必须填写目标群组或用户 ID')

    const cleanProj = mkdtempSync(join(tmpdir(), 'scale-ig-clean-'))
    try {
      mkdirSync(join(cleanProj, '.scale'), { recursive: true })
      const initHeal = healIntegrationsReadiness({ homeDir: tmpHome, projectDir: cleanProj })
      expect(initHeal.ok).toBe(true)
      expect(initHeal.healed).toEqual(expect.arrayContaining([
        'integrations-dir-created',
        'feishu-channel-initialized',
        'default-control-session-initialized',
      ]))

      const registry = new AgentOsBridgeRegistry({ projectDir: cleanProj })
      const reg = registry.register({
        name: 'Feishu IM Bridge',
        kind: 'im',
        endpoint: 'http://127.0.0.1:4321',
      })
      registry.heartbeat(reg.bridge.bridgeId, reg.token)
      const withBridge = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: cleanProj })
      expect(withBridge.bridges).toHaveLength(1)
      expect(withBridge.bridges[0].status).toBe('online')
      expect(withBridge.feishuReadiness.blockers).not.toContain('桥接未启动')

      writeFileSync(join(cleanProj, '.scale', 'bridges.json'), '{not-json', 'utf-8')
      const fallback = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: cleanProj })
      expect(fallback.bridges).toEqual([])
    } finally {
      rmSync(cleanProj, { recursive: true, force: true })
    }
  })

  it('manages 6 IM closed-loop scenarios, builds daily governance digest, and parses inbound intents', () => {
    const defaults = readImScenarios({ projectDir: tmpProj })
    expect(defaults.remoteCodingControl).toBe(true)
    expect(defaults.dailyGovernanceDigest).toBe(false)

    const updated = saveImScenariosAction({
      projectDir: tmpProj,
      scenarios: { dailyGovernanceDigest: true, approvalCards: false },
    })
    expect(updated.dailyGovernanceDigest).toBe(true)
    expect(updated.approvalCards).toBe(false)
    expect(updated.projectRouteIsolation).toBe(true)

    const snap = collectIntegrationsSnapshot({ homeDir: tmpHome, projectDir: tmpProj })
    expect(snap.imHub.descriptors).toHaveLength(8)
    expect(snap.imHub.descriptors.some(d => d.kind === 'qq')).toBe(true)
    expect(snap.imHub.scenarios.dailyGovernanceDigest).toBe(true)
    expect(snap.imHub.dailyDigest?.projectDir).toBeTruthy()
    expect(snap.imHub.dailyDigest?.markdown).toContain('每日治理简报')

    const digest = buildDailyGovernanceDigest(tmpProj, tmpHome)
    expect(digest.healthScore).toBeGreaterThanOrEqual(0)
    expect(digest.markdown).toContain('健康评分')

    expect(parseFeishuInboundCommand('/scale 检查单测').intent).toBe('agent-command')
    expect(parseFeishuInboundCommand('/approve apr-1 LGTM')).toMatchObject({
      intent: 'approval-callback',
      approval: { approvalId: 'apr-1', approve: true, reason: 'LGTM' },
    })
    expect(parseFeishuInboundCommand('/create image 暗黑控制台封面')).toMatchObject({
      intent: 'content-create',
      content: { track: 'image', topic: '暗黑控制台封面' },
    })
    expect(parseFeishuInboundCommand('/remember 幂等规范 | 支付接口必须携带幂等键')).toMatchObject({
      intent: 'memory-capture',
      memory: { title: '幂等规范', summary: '支付接口必须携带幂等键' },
    })
  })
})
