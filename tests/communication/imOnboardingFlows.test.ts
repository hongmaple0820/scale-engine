import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  describeWechatReadonlyChannel,
  normalizeWecomWebhookInput,
  saveChannelConfig,
  sendChannelTestMessage,
  signDingtalkWebhookUrl,
} from '../../src/communication/ChannelAdapter.js'
import {
  buildChannelOnboardingKit,
  pollTelegramQrBinding,
  startTelegramQrBinding,
} from '../../src/communication/ImOnboardingFlows.js'
import { getVaultSecret } from '../../src/security/CredentialVault.js'

let tmpRoot: string
let homeDir: string
let projectDir: string

describe('IM Onboarding Flows, QR Auto-Bind, Signing & Vault Auto-Encrypt', () => {
  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), `scale-im-onboard-${Date.now()}-`))
    homeDir = join(tmpRoot, 'home')
    projectDir = join(tmpRoot, 'proj')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(join(projectDir, '.scale'), { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpRoot)) rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('generates console links, Discord OAuth2 QR, and Slack App Manifest one-click URL + QR', () => {
    const discordKit = buildChannelOnboardingKit('discord', { appId: '1234567890' })
    expect(discordKit.autoBindMode).toBe('discord-oauth')
    expect(discordKit.actionUrl).toContain('https://discord.com/oauth2/authorize?client_id=1234567890')
    expect(discordKit.qrSvg).toContain('<svg')

    const slackKit = buildChannelOnboardingKit('slack', { appName: 'SCALE Demo' })
    expect(slackKit.autoBindMode).toBe('slack-manifest')
    expect(slackKit.actionUrl).toContain('https://api.slack.com/apps?new_app=1&manifest_yaml=')
    expect(slackKit.manifestYaml).toContain('SCALE Demo')
    expect(slackKit.qrSvg).toContain('<svg')

    const feishuKit = buildChannelOnboardingKit('feishu')
    expect(feishuKit.consoleUrl).toBe('https://open.feishu.cn/app')
  })

  it('starts Telegram Deep-Link QR binding via getMe and auto-saves chat_id via getUpdates poll', async () => {
    const fakeToken = '777888999:AAFakeTelegramBotToken_1234567890'
    let capturedCode = ''

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.includes('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'scale_demo_bot', first_name: 'SCALE Bot' } }), { status: 200 })
      }
      if (url.includes('/getUpdates')) {
        return new Response(JSON.stringify({
          ok: true,
          result: [
            { message: { text: `/start ${capturedCode}`, chat: { id: -100998877, title: 'SCALE Ops Group' } } },
          ],
        }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    })

    const startRes = await startTelegramQrBinding({
      projectDir,
      homeDir,
      botToken: fakeToken,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(startRes.ok).toBe(true)
    expect(startRes.botUsername).toBe('scale_demo_bot')
    expect(startRes.deepLinkUrl).toContain('https://t.me/scale_demo_bot?start=scale_')
    expect(startRes.qrSvg).toContain('<svg')
    capturedCode = startRes.bindCode!

    const pollRes = await pollTelegramQrBinding({
      bindCode: capturedCode,
      projectDir,
      fetchImpl: fetchMock as unknown as typeof fetch,
    })
    expect(pollRes.ok).toBe(true)
    expect(pollRes.state).toBe('bound')
    expect(pollRes.chatId).toBe('-100998877')
    expect(getVaultSecret('channel_telegram-default', { homeDir })).toBe(fakeToken)
  })

  it('normalizes WeCom bare UUID keys, auto-vaults HTTPS URLs, and signs DingTalk HMAC-SHA256 webhooks', async () => {
    const bareUuid = '11111111-2222-3333-4444-555555555555'
    expect(normalizeWecomWebhookInput(bareUuid)).toBe(`https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${bareUuid}`)

    const wecomEntry = saveChannelConfig({
      projectDir,
      channel: { id: 'wecom-auto', kind: 'wecom', secretRef: bareUuid, homeDir },
    })
    expect(wecomEntry.secretRef).toBe('vault:channel_wecom-auto')
    expect(getVaultSecret('channel_wecom-auto', { homeDir })).toBe(
      `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=${bareUuid}`,
    )

    const signed = signDingtalkWebhookUrl('https://oapi.dingtalk.com/robot/send?access_token=abc', 'SECtestsecret1234567890', 1700000000000)
    expect(signed).toContain('&timestamp=1700000000000&sign=')

    saveChannelConfig({
      projectDir,
      channel: {
        id: 'ding-signed',
        kind: 'dingtalk',
        secretPlaintext: 'https://oapi.dingtalk.com/robot/send?access_token=demo123',
        signSecretPlaintext: 'SECdemoSigningKey123456789',
        homeDir,
      },
    })
    let postedUrl = ''
    const fetchDispatch = vi.fn(async (input: string | URL) => {
      postedUrl = String(input)
      return new Response('{"errcode":0}', { status: 200 })
    })
    const dispatched = await sendChannelTestMessage({
      projectDir,
      channelId: 'ding-signed',
      text: 'SCALE signed test',
      dryRun: false,
      deps: { homeDir, fetchImpl: fetchDispatch as unknown as typeof fetch },
    })
    expect(dispatched.ok).toBe(true)
    expect(postedUrl).toContain('timestamp=')
    expect(postedUrl).toContain('sign=')
  })

  it('detects WeChat CLI installed in ~/.codex/bin/rion-wechat-cli.cmd', () => {
    const codexBin = join(homeDir, '.codex', 'bin')
    mkdirSync(codexBin, { recursive: true })
    writeFileSync(join(codexBin, 'rion-wechat-cli.cmd'), '@echo off\n', 'utf-8')

    const info = describeWechatReadonlyChannel({ homeDir, commandExists: () => false })
    expect(info.healthy).toBe(true)
    expect(info.status).toBe('readonly')
    expect(info.summary).toContain('rion-wechat-cli.cmd')
  })
})
