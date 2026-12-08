// SCALE Engine — OpenAI-Compatible Live Asynchronous Video Provider
// 仅当 MEDIA_FEATURE_VIDEO=live 且用户在配置中心绑定了视频模型通道 + API Key 时激活，走 submit -> poll -> cancel 链路。

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolveEffectiveVideoConfig } from '../../config/ContentStudioConfig.js'
import { MediaError } from '../../errors.js'
import { isProviderUrlAllowed } from '../image/OpenAICompatibleImageProvider.js'
import { resolveModelAlias } from '../image/MultiProtocolImageDispatcher.js'
import type {
  MediaProvider,
  ProviderCapabilities,
  ProviderConfigStatus,
  VideoPollResult,
  VideoPollStatus,
  VideoProviderRequest,
  VideoSubmitResult,
} from '../types.js'

export const LIVE_VIDEO_ID = 'live-video'

function normalizePollStatus(raw?: string): VideoPollStatus {
  const s = (raw ?? '').toLowerCase()
  if (s === 'succeeded' || s === 'completed' || s === 'done') return 'completed'
  if (s === 'failed' || s === 'error') return 'failed'
  if (s === 'cancelled' || s === 'canceled') return 'cancelled'
  if (s === 'expired') return 'expired'
  if (s === 'queued' || s === 'pending') return 'queued'
  return 'running'
}

/** OpenAI-compatible 异步视频生成适配器。 */
export const LiveVideoProvider: MediaProvider = {
  id: LIVE_VIDEO_ID,
  kind: 'video',
  enabled: true,
  getCapabilities(): ProviderCapabilities {
    const cfg = resolveEffectiveVideoConfig()
    return {
      kind: 'video',
      models: cfg.model ? [cfg.model] : [],
      async: true,
      canEstimate: false,
      canCancel: true,
      notes: 'Live async video generation channel configured via Settings Center',
    }
  },
  validateConfig(): ProviderConfigStatus {
    const cfg = resolveEffectiveVideoConfig()
    if (!cfg.configured || !cfg.baseUrl || !cfg.apiKey || !cfg.model) {
      return { ok: false, configured: false, message: '请先在配置中心绑定视频模型通道及 API Key' }
    }
    const allowed = isProviderUrlAllowed(cfg.baseUrl, cfg.allowLocal)
    if (!allowed.ok) return { ok: false, configured: false, message: allowed.reason ?? 'video base URL rejected' }
    return { ok: true, configured: true, message: `configured (${cfg.baseUrl} · ${cfg.model})` }
  },
  async submitVideo(request: VideoProviderRequest): Promise<VideoSubmitResult> {
    const cfg = resolveEffectiveVideoConfig()
    if (!cfg.configured || !cfg.baseUrl || !cfg.apiKey || !cfg.model) {
      throw new MediaError('MEDIA_PROVIDER_UNAVAILABLE', 'Live video channel is not configured', { retryable: false })
    }
    const allowed = isProviderUrlAllowed(cfg.baseUrl, cfg.allowLocal)
    if (!allowed.ok) throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', allowed.reason ?? 'base URL denied')

    const model = resolveModelAlias(request.model, cfg.videoMappings) || cfg.model
    const firstFrame = request.firstFramePath && existsSync(request.firstFramePath)
      ? `data:image/png;base64,${readFileSync(request.firstFramePath).toString('base64')}`
      : undefined
    const response = await fetch(`${cfg.baseUrl}/videos/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model,
        prompt: request.prompt,
        duration: request.durationSeconds,
        aspect_ratio: request.aspectRatio,
        resolution: request.resolution,
        ...(firstFrame ? { first_frame: firstFrame } : {}),
      }),
      signal: AbortSignal.timeout(30000),
    }).catch((error: unknown) => {
      throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `video submit failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
    })
    if (!response.ok) {
      throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `video submit responded ${response.status}`, { retryable: response.status >= 500 || response.status === 429 })
    }
    const payload = (await response.json().catch(() => null)) as { id?: string; job_id?: string; task_id?: string } | null
    const jobId = payload?.id || payload?.job_id || payload?.task_id
      || `live-${createHash('sha256').update(`${model}:${Date.now()}`).digest('hex').slice(0, 12)}`
    return { jobId, pollAfterMs: 3000, metadata: { baseUrl: cfg.baseUrl, allowLocal: cfg.allowLocal } }
  },
  async pollVideo(jobId: string): Promise<VideoPollResult> {
    const cfg = resolveEffectiveVideoConfig()
    if (!cfg.baseUrl || !cfg.apiKey) {
      throw new MediaError('MEDIA_PROVIDER_UNAVAILABLE', 'Live video channel is not configured', { retryable: false })
    }
    const res = await fetch(`${cfg.baseUrl}/videos/${encodeURIComponent(jobId)}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) {
      return { status: 'running', error: { code: 'POLL_HTTP', message: `HTTP ${res.status}`, retryable: true } }
    }
    const payload = (await res.json().catch(() => ({}))) as {
      status?: string
      progress?: number
      video_url?: string
      url?: string
      error?: { message?: string }
    }
    const status = normalizePollStatus(payload.status)
    const downloadUrl = payload.video_url || payload.url
    if (downloadUrl) {
      const allowed = isProviderUrlAllowed(downloadUrl, cfg.allowLocal)
      if (!allowed.ok) throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', `video download URL denied: ${allowed.reason}`)
    }
    return {
      status,
      ...(typeof payload.progress === 'number' ? { progress: payload.progress } : {}),
      ...(downloadUrl ? { downloadUrl, contentType: 'video/mp4' } : {}),
      ...(payload.error?.message ? { error: { code: 'PROVIDER_FAILED', message: payload.error.message } } : {}),
    }
  },
  async cancelVideo(jobId: string): Promise<void> {
    const cfg = resolveEffectiveVideoConfig()
    if (!cfg.baseUrl || !cfg.apiKey) return
    await fetch(`${cfg.baseUrl}/videos/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(8000),
    }).catch(() => undefined)
  },
}
