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
  clearQqTokenCache,
  dispatchQqBotMessage,
  fetchQqAccessToken,
  probeQqBotGateway,
  signQqWebhookValidation,
  verifyQqWebhookSignature,
} from '../../src/communication/QqBotClient.js'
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
    expect(CHANNEL_KINDS).toEqual(['feishu', 'qq', 'wecom', 'dingtalk', 'telegram', 'slack', 'discord', 'wechat-readonly'])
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

  it('supports official QQ Bot API v2 auth, gateway probe, messaging, Ed25519 webhook verification, and Slack/Telegram edge guards', async () => {
    clearQqTokenCache()
    const tmpHome = mkdtempSync(join(tmpdir(), `scale-chan-qq-${Date.now()}-`))
    try {
      const botSecret = 'qq-bot-secret-2026'
      const signed = signQqWebhookValidation(botSecret, 'plain_tok_123', '1735000000')
      expect(signed.plain_token).toBe('plain_tok_123')
      expect(signed.signature).toMatch(/^[0-9a-f]{128}$/)
      expect(verifyQqWebhookSignature(botSecret, '1735000000', 'plain_tok_123', signed.signature)).toBe(true)
      expect(verifyQqWebhookSignature(botSecret, '1735000000', 'tampered', signed.signature)).toBe(false)

      let tokenCalls = 0
      const qqFetch = vi.fn(async (input: string | URL) => {
        const url = String(input)
        if (url.includes('getAppAccessToken')) {
          tokenCalls += 1
          return new Response(JSON.stringify({ access_token: 'qq_tok_abc', expires_in: 7200 }), { status: 200 })
        }
        if (url.includes('/gateway/bot')) {
          return new Response(JSON.stringify({ url: 'wss://api.sgroup.qq.com/websocket', shards: 1 }), { status: 200 })
        }
        if (url.includes('/v2/groups/grp_001/messages') || url.includes('/v2/users/usr_001/messages')) {
          return new Response(JSON.stringify({ id: 'qq_msg_99' }), { status: 200 })
        }
        return new Response('not found', { status: 404 })
      })

      const t1 = await fetchQqAccessToken({ appId: '102030', clientSecret: botSecret, fetchImpl: qqFetch as unknown as typeof fetch })
      const t2 = await fetchQqAccessToken({ appId: '102030', clientSecret: botSecret, fetchImpl: qqFetch as unknown as typeof fetch })
      expect(t1.ok).toBe(true)
      expect(t2.accessToken).toBe('qq_tok_abc')
      expect(tokenCalls).toBe(1)

      const gw = await probeQqBotGateway({ appId: '102030', clientSecret: botSecret, sandbox: true, fetchImpl: qqFetch as unknown as typeof fetch })
      expect(gw.ok).toBe(true)
      expect(gw.gatewayUrl).toContain('wss://')

      const c2c = await dispatchQqBotMessage({
        appId: '102030',
        clientSecret: botSecret,
        targetId: 'user:usr_001',
        text: 'hello qq',
        dryRun: false,
        fetchImpl: qqFetch as unknown as typeof fetch,
      })
      expect(c2c.ok).toBe(true)
      expect(c2c.dispatched).toBe(true)

      const savedQq = saveChannelConfig({
        projectDir: projA,
        channel: {
          id: 'qq-main',
          kind: 'qq',
          name: 'QQ 研发群',
          appId: '102030',
          secretPlaintext: botSecret,
          qqTransportMode: 'websocket',
          qqSandbox: false,
          targetId: 'grp_001',
          homeDir: tmpHome,
        },
      })
      expect(savedQq.secretRef).toBe('vault:channel_qq-main')
      expect(savedQq.qqTransportMode).toBe('websocket')

      const statuses = await probeAllChannels({ projectDir: projA, deps: { homeDir: tmpHome } })
      expect(statuses.find(s => s.channelId === 'qq-main')?.healthy).toBe(true)

      const sentQq = await sendChannelTestMessage({
        projectDir: projA,
        channelId: 'qq-main',
        text: 'QQ Group Live Ping',
        dryRun: false,
        deps: { homeDir: tmpHome, fetchImpl: qqFetch as unknown as typeof fetch },
      })
      expect(sentQq.ok).toBe(true)
      expect(sentQq.dispatched).toBe(true)

      saveChannelConfig({
        projectDir: projA,
        channel: { id: 'slack-err', kind: 'slack', secretPlaintext: 'https://hooks.slack.com/services/T0/B0/XX', homeDir: tmpHome },
      })
      const slackFail = await sendChannelTestMessage({
        projectDir: projA,
        channelId: 'slack-err',
        text: 'test',
        dryRun: false,
        deps: { homeDir: tmpHome, fetchImpl: (async () => new Response('invalid_payload', { status: 400 })) as unknown as typeof fetch },
      })
      expect(slackFail.ok).toBe(false)
      expect(slackFail.blockedReason).toContain('invalid_payload')

      saveChannelConfig({
        projectDir: projA,
        channel: { id: 'tg-notarget', kind: 'telegram', secretPlaintext: '123456:AAFakeTelegramBotToken_9876543210', homeDir: tmpHome },
      })
      const tgNoTarget = await sendChannelTestMessage({
        projectDir: projA,
        channelId: 'tg-notarget',
        text: 'test',
        dryRun: false,
        deps: { homeDir: tmpHome },
      })
      expect(tgNoTarget.ok).toBe(false)
      expect(tgNoTarget.blockedReason).toContain('chat_id')
    } finally {
      if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    }
  })
})
