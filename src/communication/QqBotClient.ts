// SCALE Engine — Official QQ Bot Open Platform API v2 Client (bot.qq.com)
// Implements getAppAccessToken, WebSocket Gateway probe (/gateway/bot), Group/C2C/Guild v2 messaging,
// and Ed25519 Webhook callback validation/signature verification (zero external dependencies).

import { createHash, createPrivateKey, createPublicKey, sign as cryptoSign, verify as cryptoVerify } from 'node:crypto'

export const QQ_TOKEN_ENDPOINT = 'https://bots.qq.com/app/getAppAccessToken'
export const QQ_API_PROD_BASE = 'https://api.sgroup.qq.com'
export const QQ_API_SANDBOX_BASE = 'https://sandbox.api.sgroup.qq.com'

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')

interface CachedQqToken {
  accessToken: string
  expiresAtMs: number
}

const tokenCache = new Map<string, CachedQqToken>()

/** 清除 QQ AccessToken 内存缓存（主要用于单测隔离）。 */
export function clearQqTokenCache(): void {
  tokenCache.clear()
}

export function resolveQqApiBase(sandbox?: boolean): string {
  return sandbox ? QQ_API_SANDBOX_BASE : QQ_API_PROD_BASE
}

/**
 * 按 QQ 开放平台 API v2 文档调用 `POST https://bots.qq.com/app/getAppAccessToken` 获取 `QQBot` 访问凭证。
 * 自动做内存 TTL 缓存（到期前 60 秒提前刷新）。
 */
export async function fetchQqAccessToken(options: {
  appId: string
  clientSecret: string
  fetchImpl?: typeof fetch
  nowMs?: number
}): Promise<{ ok: boolean; accessToken?: string; expiresIn?: number; error?: string }> {
  const appId = options.appId.trim()
  const clientSecret = options.clientSecret.trim()
  if (!appId || !clientSecret) {
    return { ok: false, error: '缺少 QQ 机器人 AppID 或 AppSecret' }
  }

  const now = options.nowMs ?? Date.now()
  const cacheKey = `${appId}:${createHash('sha256').update(clientSecret).digest('hex').slice(0, 12)}`
  const cached = tokenCache.get(cacheKey)
  if (cached && cached.expiresAtMs > now + 60_000) {
    return { ok: true, accessToken: cached.accessToken, expiresIn: Math.floor((cached.expiresAtMs - now) / 1000) }
  }

  const fetchFn = options.fetchImpl ?? fetch
  try {
    const res = await fetchFn(QQ_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ appId, clientSecret }),
      signal: AbortSignal.timeout(8000),
    })
    const raw = await res.text()
    let parsed: { access_token?: string; expires_in?: number | string; message?: string; code?: number } = {}
    try { parsed = JSON.parse(raw) as typeof parsed } catch { /* plain text error */ }

    const token = typeof parsed.access_token === 'string' ? parsed.access_token.trim() : ''
    const expiresSec = Number(parsed.expires_in) || 7200
    if (!res.ok || !token) {
      return {
        ok: false,
        error: parsed.message
          ? `QQ 鉴权失败 (${parsed.code ?? res.status}): ${parsed.message}`
          : `QQ 鉴权失败 (HTTP ${res.status}): ${raw.slice(0, 120) || '请核对 AppID / AppSecret 与 IP 白名单'}`,
      }
    }
    tokenCache.set(cacheKey, { accessToken: token, expiresAtMs: now + expiresSec * 1000 })
    return { ok: true, accessToken: token, expiresIn: expiresSec }
  } catch (err) {
    return { ok: false, error: `请求 QQ getAppAccessToken 异常: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/**
 * 探测 QQ 官方 WebSocket Gateway 接入点（`GET /gateway/bot`），验证 AppID/AppSecret 与沙箱配置是否有效。
 */
export async function probeQqBotGateway(options: {
  appId: string
  clientSecret: string
  sandbox?: boolean
  fetchImpl?: typeof fetch
}): Promise<{ ok: boolean; gatewayUrl?: string; shards?: number; message: string }> {
  const tokenRes = await fetchQqAccessToken(options)
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return { ok: false, message: tokenRes.error ?? 'QQ 鉴权失败' }
  }
  const fetchFn = options.fetchImpl ?? fetch
  const apiBase = resolveQqApiBase(options.sandbox)
  try {
    const res = await fetchFn(`${apiBase}/gateway/bot`, {
      method: 'GET',
      headers: { Authorization: `QQBot ${tokenRes.accessToken}` },
      signal: AbortSignal.timeout(8000),
    })
    const raw = await res.text()
    let parsed: { url?: string; shards?: number; message?: string; code?: number } = {}
    try { parsed = JSON.parse(raw) as typeof parsed } catch { /* ignore */ }
    if (!res.ok || !parsed.url) {
      return {
        ok: false,
        message: parsed.message
          ? `QQ Gateway 探测失败 (${parsed.code ?? res.status}): ${parsed.message}`
          : `QQ Gateway 探测失败 (HTTP ${res.status})`,
      }
    }
    return {
      ok: true,
      gatewayUrl: parsed.url,
      shards: parsed.shards ?? 1,
      message: `QQ 官方网关就绪 (${parsed.url}, shards=${parsed.shards ?? 1}${options.sandbox ? ', 沙箱' : ''})`,
    }
  } catch (err) {
    return { ok: false, message: `QQ Gateway 请求异常: ${err instanceof Error ? err.message : String(err)}` }
  }
}

export function resolveQqMessageRoute(targetId: string, sandbox?: boolean): {
  endpoint: string
  routeKind: 'group' | 'c2c' | 'channel'
  payloadForText: (text: string) => Record<string, unknown>
} {
  const apiBase = resolveQqApiBase(sandbox)
  const trimmed = targetId.trim()
  if (/^(?:user|c2c):/i.test(trimmed)) {
    const openid = trimmed.replace(/^(?:user|c2c):/i, '').trim()
    return {
      endpoint: `${apiBase}/v2/users/${encodeURIComponent(openid)}/messages`,
      routeKind: 'c2c',
      payloadForText: text => ({ content: text, msg_type: 0, msg_seq: 1 }),
    }
  }
  if (/^channel:/i.test(trimmed)) {
    const channelId = trimmed.replace(/^channel:/i, '').trim()
    return {
      endpoint: `${apiBase}/channels/${encodeURIComponent(channelId)}/messages`,
      routeKind: 'channel',
      payloadForText: text => ({ content: text }),
    }
  }
  const groupOpenId = trimmed.replace(/^group:/i, '').trim()
  return {
    endpoint: `${apiBase}/v2/groups/${encodeURIComponent(groupOpenId)}/messages`,
    routeKind: 'group',
    payloadForText: text => ({ content: text, msg_type: 0, msg_seq: 1 }),
  }
}

/**
 * 发送 QQ 机器人 API v2 消息（支持群聊 group_openid、私聊 user:<openid>、频道 channel:<id>）。
 */
export async function dispatchQqBotMessage(options: {
  appId: string
  clientSecret: string
  targetId?: string
  text: string
  sandbox?: boolean
  transportMode?: 'websocket' | 'webhook'
  dryRun?: boolean
  fetchImpl?: typeof fetch
}): Promise<{
  ok: boolean
  dispatched: boolean
  previewPayload: Record<string, unknown>
  error?: string
  summary: string
}> {
  const dryRun = options.dryRun !== false
  const target = options.targetId?.trim() || ''
  const route = target ? resolveQqMessageRoute(target, options.sandbox) : null
  const previewPayload: Record<string, unknown> = {
    protocol: 'qq-bot-api-v2',
    transportMode: options.transportMode ?? 'websocket',
    sandbox: Boolean(options.sandbox),
    tokenEndpoint: QQ_TOKEN_ENDPOINT,
    endpoint: route ? route.endpoint : `${resolveQqApiBase(options.sandbox)}/gateway/bot`,
    authHeader: 'Authorization: QQBot <access_token>',
    body: route ? route.payloadForText(options.text) : { action: 'probe_gateway' },
  }

  if (dryRun) {
    return {
      ok: true,
      dispatched: false,
      previewPayload,
      summary: `QQ 机器人 API v2 (${options.transportMode ?? 'websocket'}) 预演通过（未发送外部请求）`,
    }
  }

  if (!target) {
    const gw = await probeQqBotGateway({
      appId: options.appId,
      clientSecret: options.clientSecret,
      sandbox: options.sandbox,
      fetchImpl: options.fetchImpl,
    })
    return {
      ok: gw.ok,
      dispatched: false,
      previewPayload: { ...previewPayload, gatewayUrl: gw.gatewayUrl, shards: gw.shards },
      ...(gw.ok ? {} : { error: gw.message }),
      summary: gw.ok ? `${gw.message}（未填群/用户 OpenID，已完成实时鉴权与网关连通校验）` : gw.message,
    }
  }

  const tokenRes = await fetchQqAccessToken({
    appId: options.appId,
    clientSecret: options.clientSecret,
    fetchImpl: options.fetchImpl,
  })
  if (!tokenRes.ok || !tokenRes.accessToken) {
    return {
      ok: false,
      dispatched: false,
      previewPayload,
      error: tokenRes.error,
      summary: tokenRes.error ?? 'QQ 鉴权失败',
    }
  }

  const fetchFn = options.fetchImpl ?? fetch
  try {
    const res = await fetchFn(route!.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Authorization: `QQBot ${tokenRes.accessToken}`,
      },
      body: JSON.stringify(route!.payloadForText(options.text)),
      signal: AbortSignal.timeout(8000),
    })
    const raw = await res.text()
    let parsed: { id?: string; code?: number; message?: string } = {}
    try { parsed = JSON.parse(raw) as typeof parsed } catch { /* ignore */ }
    if (!res.ok || (typeof parsed.code === 'number' && parsed.code !== 0)) {
      const errMsg = parsed.message ? `QQ API 错误 (${parsed.code ?? res.status}): ${parsed.message}` : `QQ API HTTP ${res.status}: ${raw.slice(0, 120)}`
      return { ok: false, dispatched: false, previewPayload, error: errMsg, summary: errMsg }
    }
    return {
      ok: true,
      dispatched: true,
      previewPayload: { ...previewPayload, messageId: parsed.id },
      summary: `QQ 机器人消息已送达${parsed.id ? ` (id=${parsed.id})` : ''}`,
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    return { ok: false, dispatched: false, previewPayload, error: reason, summary: `QQ 发送异常: ${reason}` }
  }
}

function deriveQqEd25519Seed(botSecret: string): Buffer {
  let seed = botSecret
  while (Buffer.byteLength(seed, 'utf-8') < 32) {
    seed += botSecret
  }
  return Buffer.from(seed, 'utf-8').subarray(0, 32)
}

/**
 * QQ 官方 Webhook 回调地址验证（op: 13）Ed25519 签名生成（严格遵循 QQ 机器人开放平台 Webhook 规范）。
 */
export function signQqWebhookValidation(
  botSecret: string,
  plainToken: string,
  eventTs: string,
): { plain_token: string; signature: string } {
  const seed = deriveQqEd25519Seed(botSecret)
  const privKey = createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: 'der',
    type: 'pkcs8',
  })
  const sig = cryptoSign(null, Buffer.from(`${eventTs}${plainToken}`, 'utf-8'), privKey)
  return { plain_token: plainToken, signature: sig.toString('hex') }
}

/**
 * 校验 QQ 官方 Webhook 请求头 `X-Signature-Ed25519` + `X-Signature-Timestamp`。
 */
export function verifyQqWebhookSignature(
  botSecret: string,
  timestamp: string,
  rawBody: string,
  signatureHex: string,
): boolean {
  try {
    const seed = deriveQqEd25519Seed(botSecret)
    const privKey = createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
      format: 'der',
      type: 'pkcs8',
    })
    const pubKey = createPublicKey(privKey)
    return cryptoVerify(null, Buffer.from(`${timestamp}${rawBody}`, 'utf-8'), pubKey, Buffer.from(signatureHex, 'hex'))
  } catch {
    return false
  }
}
