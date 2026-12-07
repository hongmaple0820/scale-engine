import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHANNEL_KINDS,
  describeWechatReadonlyChannel,
  listChannelConfigs,
  listImOutboxReceipts,
  normalizeMaskedSecretRef,
  probeAllChannels,
  readImGovernancePolicy,
  removeChannelConfig,
  retryImOutboxReceipt,
  saveChannelConfig,
  saveImGovernancePolicy,
  sendChannelTestMessage,
} from '../../src/communication/ChannelAdapter.js'
import {
  generatePureTsQrMatrix,
  listFeishuChats,
  pollFeishuAuthStatus,
  renderQrMatrixSvg,
  startFeishuQrLogin,
} from '../../src/communication/FeishuQrAuth.js'

let projA: string
let projB: string

describe('ChannelAdapter & FeishuQrAuth', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    projA = mkdtempSync(join(tmpdir(), `scale-chan-projA-${suffix}-`))
    projB = mkdtempSync(join(tmpdir(), `scale-chan-projB-${suffix}-`))
    mkdirSync(join(projA, '.scale'), { recursive: true })
    mkdirSync(join(projB, '.scale'), { recursive: true })
  })

  afterEach(() => {
    for (const dir of [projA, projB]) {
      if (existsSync(dir)) rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persists per-project masked env-ref channel configs, blocks plaintext secrets, and isolates projects', async () => {
    expect(CHANNEL_KINDS).toEqual(['feishu', 'wecom', 'dingtalk', 'telegram', 'slack', 'discord', 'wechat-readonly'])
    expect(normalizeMaskedSecretRef('env:WECOM_WEBHOOK_URL')).toBe('$WECOM_WEBHOOK_URL')
    expect(() => normalizeMaskedSecretRef('https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=plaintext123')).toThrow('环境变量引用')
    expect(() => saveChannelConfig({
      projectDir: projA,
      channel: { kind: 'dingtalk', secretRef: 'raw-secret-token-value' },
    })).toThrow('环境变量引用')

    const wecom = saveChannelConfig({
      projectDir: projA,
      channel: { id: 'wecom-ops', kind: 'wecom', name: 'Ops WeCom', secretRef: '$WECOM_WEBHOOK_URL' },
    })
    expect(wecom.secretRef).toBe('$WECOM_WEBHOOK_URL')
    expect(listChannelConfigs({ projectDir: projA })).toHaveLength(1)
    expect(listChannelConfigs({ projectDir: projB })).toEqual([])

    const rawFile = readFileSync(join(projA, '.scale', 'integrations', 'channels.json'), 'utf-8')
    expect(rawFile).toContain('$WECOM_WEBHOOK_URL')

    saveChannelConfig({
      projectDir: projA,
      channel: { id: 'feishu-main', kind: 'feishu', targetId: 'oc_123456' },
    })
    saveChannelConfig({
      projectDir: projA,
      channel: { id: 'tg-ops', kind: 'telegram', secretRef: '$TELEGRAM_BOT_TOKEN', targetId: '10001' },
    })
    saveChannelConfig({
      projectDir: projA,
      channel: { id: 'dingtalk-ops', kind: 'dingtalk', secretRef: '$DINGTALK_WEBHOOK_URL' },
    })

    const fakeEnv = {
      WECOM_WEBHOOK_URL: 'https://example.invalid/wecom-hook-secret-xyz',
      TELEGRAM_BOT_TOKEN: '999999:FAKE_TOKEN_SECRET',
    }
    const statuses = await probeAllChannels({
      projectDir: projA,
      deps: {
        commandExists: cmd => cmd === 'lark-cli',
        env: fakeEnv,
      },
    })
    expect(statuses.find(s => s.channelId === 'wecom-ops')?.healthy).toBe(true)
    expect(statuses.find(s => s.channelId === 'feishu-main')?.healthy).toBe(true)
    expect(statuses.find(s => s.channelId === 'tg-ops')?.healthy).toBe(true)
    expect(statuses.find(s => s.channelId === 'dingtalk-ops')?.status).toBe('needs-config')
    expect(statuses.find(s => s.kind === 'slack')?.status).toBe('disabled')
    expect(statuses.find(s => s.kind === 'wechat-readonly')?.status).toBe('readonly')
    // Never leak resolved env secret values
    expect(JSON.stringify(statuses)).not.toContain('wecom-hook-secret-xyz')
    expect(JSON.stringify(statuses)).not.toContain('FAKE_TOKEN_SECRET')

    const dryWecom = await sendChannelTestMessage({
      projectDir: projA,
      channelId: 'wecom-ops',
      text: 'Hello Studio',
      dryRun: true,
      deps: { env: fakeEnv },
    })
    expect(dryWecom.ok).toBe(true)
    expect(dryWecom.dispatched).toBe(false)
    expect(dryWecom.previewPayload).toEqual({ msgtype: 'markdown', markdown: { content: 'Hello Studio' } })

    const fetchMock = vi.fn(async () => new Response('{"errcode":0}', { status: 200 }))
    const liveWecom = await sendChannelTestMessage({
      projectDir: projA,
      channelId: 'wecom-ops',
      text: 'Live Test',
      dryRun: false,
      deps: { env: fakeEnv, fetchImpl: fetchMock as unknown as typeof fetch },
    })
    expect(liveWecom.ok).toBe(true)
    expect(liveWecom.dispatched).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const readonlyBlocked = await sendChannelTestMessage({
      projectDir: projA,
      channelId: 'wechat-readonly-default',
      text: 'Should block',
      dryRun: false,
    })
    expect(readonlyBlocked.ok).toBe(false)
    expect(readonlyBlocked.blockedReason).toContain('禁止自动外发')

    const wechatDesc = describeWechatReadonlyChannel({ commandExists: cmd => cmd === 'rion-wechat-cli' })
    expect(wechatDesc.healthy).toBe(true)
    expect(wechatDesc.capabilities.outbound).toBe(false)

    const removed = removeChannelConfig({ projectDir: projA, id: 'wecom-ops' })
    expect(removed.removed).toBe(true)
    expect(removed.channels.some(c => c.id === 'wecom-ops')).toBe(false)
  })

  it('generates pure-TS SVG QR and handles Feishu QR login, 5000ms status polling, and chat discovery', async () => {
    const missing = await startFeishuQrLogin({ commandExists: () => false })
    expect(missing.ok).toBe(false)
    expect(missing.state).toBe('cli-missing')

    const matrix = generatePureTsQrMatrix('https://open.feishu.cn/connect/qr?state=abc')
    expect(matrix).toHaveLength(25)
    expect(matrix[0].slice(0, 7)).toEqual([1, 1, 1, 1, 1, 1, 1])
    const svg = renderQrMatrixSvg(matrix)
    expect(svg).toContain('<svg')
    expect(svg).toContain('<rect')

    const qrRes = await startFeishuQrLogin({
      commandExists: () => true,
      runCommand: async () => ({
        stdout: 'Please open https://accounts.feishu.cn/oauth/qr?ticket=t123 in browser or scan QR',
        stderr: '',
        exitCode: 0,
      }),
    })
    expect(qrRes.ok).toBe(true)
    expect(qrRes.state).toBe('pending')
    expect(qrRes.loginUrl).toBe('https://accounts.feishu.cn/oauth/qr?ticket=t123')
    expect(qrRes.qrSvg).toContain('<svg')

    const expiredLogin = await startFeishuQrLogin({
      commandExists: () => true,
      runCommand: async () => ({ stdout: '', stderr: 'timed out', exitCode: 1, timedOut: true }),
    })
    expect(expiredLogin.state).toBe('expired')

    const runSpy = vi.fn(async () => ({
      stdout: JSON.stringify({ authenticated: true, user: 'ou_dev_01', tenant: 'ScaleOrg' }),
      stderr: '',
      exitCode: 0,
    }))
    const statusOk = await pollFeishuAuthStatus({ commandExists: () => true, runCommand: runSpy })
    expect(runSpy).toHaveBeenCalledWith('lark-cli', ['auth', 'status', '--json'], 5000)
    expect(statusOk.ok).toBe(true)
    expect(statusOk.state).toBe('authorized')
    expect(statusOk.identity).toBe('ou_dev_01')

    const statusExpired = await pollFeishuAuthStatus({
      commandExists: () => true,
      runCommand: async () => ({ stdout: JSON.stringify({ status: 'expired' }), stderr: '', exitCode: 1 }),
    })
    expect(statusExpired.state).toBe('expired')

    const chatsRes = await listFeishuChats({
      commandExists: () => true,
      runCommand: async () => ({
        stdout: JSON.stringify({
          data: {
            items: [
              { chat_id: 'oc_alpha', name: 'SCALE 研发群', user_count: 12 },
              { chatId: 'oc_beta', name: '内容审校群', memberCount: 5 },
            ],
          },
        }),
        stderr: '',
        exitCode: 0,
      }),
    })
    expect(chatsRes.ok).toBe(true)
    expect(chatsRes.chats).toEqual([
      { chatId: 'oc_alpha', name: 'SCALE 研发群', memberCount: 12 },
      { chatId: 'oc_beta', name: '内容审校群', memberCount: 5 },
    ])

    const chatsMissing = await listFeishuChats({ commandExists: () => false })
    expect(chatsMissing.state).toBe('cli-missing')
    expect(chatsMissing.chats).toEqual([])
  })

  it('encrypts secrets into CredentialVault, supports Discord, tracks Outbox receipts, and persists IM governance', async () => {
    const tmpHome = mkdtempSync(join(tmpdir(), `scale-chan-vault-${Date.now()}-`))
    try {
      const sampleHook = 'https://example.invalid/discord-hook-01'
      const saved = saveChannelConfig({
        projectDir: projA,
        channel: {
          id: 'discord-dev',
          kind: 'discord',
          name: 'Dev Discord',
          secretPlaintext: sampleHook,
          homeDir: tmpHome,
        },
      })
      expect(saved.secretRef).toBe('vault:channel_discord-dev')
      expect(saved.secretHint).toContain('***')
      const rawChannels = readFileSync(join(projA, '.scale', 'integrations', 'channels.json'), 'utf-8')
      expect(rawChannels).not.toContain(sampleHook)

      const statuses = await probeAllChannels({ projectDir: projA, deps: { homeDir: tmpHome } })
      const discordStatus = statuses.find(s => s.channelId === 'discord-dev')
      expect(discordStatus?.healthy).toBe(true)
      expect(discordStatus?.secretConfigured).toBe(true)

      const fetchMock = vi.fn(async () => new Response(null, { status: 204 }))
      const dispatch = await sendChannelTestMessage({
        projectDir: projA,
        channelId: 'discord-dev',
        text: 'Vault Live Ping',
        dryRun: false,
        deps: { homeDir: tmpHome, fetchImpl: fetchMock as unknown as typeof fetch },
      })
      expect(dispatch.dispatched).toBe(true)
      expect(fetchMock).toHaveBeenCalledTimes(1)

      const receipts = listImOutboxReceipts({ projectDir: projA })
      expect(receipts.length).toBeGreaterThanOrEqual(1)
      expect(receipts[0].status).toBe('sent')

      const retried = await retryImOutboxReceipt({
        projectDir: projA,
        receiptId: receipts[0].id,
        dryRun: true,
        deps: { homeDir: tmpHome },
      })
      expect(retried.receipt.attempts).toBe(2)

      expect(readImGovernancePolicy({ projectDir: projA }).acceptMode).toBe('observe')
      const updatedGov = saveImGovernancePolicy({
        projectDir: projA,
        policy: { acceptMode: 'auto', groupTrigger: 'all-messages', allowedSenders: ['ou_alice', 'ou_bob'] },
      })
      expect(updatedGov.acceptMode).toBe('auto')
      expect(updatedGov.allowedSenders).toEqual(['ou_alice', 'ou_bob'])
    } finally {
      if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    }
  })
})
