// OpenAI-compatible image generation adapter (v3 plan §8). Speaks
// POST {baseUrl}/images/generations with a bearer key from the environment —
// the key never enters the repo, task dirs, or evidence. SSRF guard: HTTPS
// only, loopback HTTP requires explicit opt-in, cloud-metadata hosts always
// denied.

import { MediaError } from '../../errors.js'
import { resolveEffectiveImageConfig } from '../../config/ContentStudioConfig.js'
import type { ImageGenerationRequest, ImageGenerationResult, MediaProvider, ProviderCapabilities, ProviderConfigStatus } from '../types.js'
import { dispatchMultiProtocolImage } from './MultiProtocolImageDispatcher.js'

export const OPENAI_COMPATIBLE_ID = 'openai-compatible'

/** 返回图像供应商接口基础 URL。 */
export function resolveProviderBaseUrl(): string | undefined {
  return resolveEffectiveImageConfig().baseUrl
}

/** 校验外部供应商 HTTP/HTTPS 端点安全性（默认仅允许 HTTPS，本地回环需显式允许）。 */
export function isProviderUrlAllowed(rawUrl: string, allowLocalOverride?: boolean): { ok: boolean; reason?: string } {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { ok: false, reason: `provider URL is not a valid URL: ${rawUrl}` }
  }
  const host = parsed.hostname.toLowerCase()
  const allowLocal = allowLocalOverride ?? resolveEffectiveImageConfig().allowLocal
  const localAllowed = allowLocal && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]')
  if (parsed.protocol === 'http:' && !localAllowed) {
    return { ok: false, reason: 'provider URL must use HTTPS (loopback HTTP needs MEDIA_PROVIDER_ALLOW_LOCAL=1)' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: `unsupported provider protocol: ${parsed.protocol}` }
  }
  if (host === '169.254.169.254' || host.endsWith('.internal') || host === 'metadata.google.internal') {
    return { ok: false, reason: `provider host is denied: ${host}` }
  }
  return { ok: true }
}

function apiKey(): string | undefined {
  return resolveEffectiveImageConfig().apiKey
}

export const OpenAICompatibleImageProvider: MediaProvider = {
  id: OPENAI_COMPATIBLE_ID,
  kind: 'image',
  enabled: true,
  getCapabilities(): ProviderCapabilities {
    return {
      kind: 'image',
      models: [resolveEffectiveImageConfig().model],
      async: false,
      canEstimate: false,
      canCancel: false,
      notes: 'OpenAI-compatible /images/generations; key via MEDIA_OPENAI_API_KEY, base via MEDIA_OPENAI_BASE_URL',
    }
  },
  validateConfig(): ProviderConfigStatus {
    const base = resolveProviderBaseUrl()
    if (!base) return { ok: false, configured: false, message: 'no base URL' }
    const allowed = isProviderUrlAllowed(base)
    if (!allowed.ok) return { ok: false, configured: false, message: allowed.reason ?? 'provider URL rejected' }
    if (!apiKey()) return { ok: false, configured: false, message: 'MEDIA_OPENAI_API_KEY is not set' }
    return { ok: true, configured: true, message: `configured (${base})` }
  },
  async generateImage(request: ImageGenerationRequest): Promise<ImageGenerationResult> {
    const cfg = resolveEffectiveImageConfig()
    const base = cfg.baseUrl
    const allowed = isProviderUrlAllowed(base ?? '')
    if (!base || !allowed.ok) {
      throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', allowed.reason ?? 'provider base URL missing')
    }
    const key = cfg.apiKey
    if (!key) throw new MediaError('MEDIA_PROVIDER_UNAVAILABLE', 'MEDIA_OPENAI_API_KEY is not set', { retryable: false })

    const model = request.model?.trim() || cfg.model
    return dispatchMultiProtocolImage({
      baseUrl: base,
      apiKey: key,
      model,
      protocol: cfg.protocol,
      modelMappings: cfg.modelMappings,
      request,
      validateUrl: rawUrl => isProviderUrlAllowed(rawUrl, cfg.allowLocal),
    })
  },
}
