// SCALE Engine — Multi-Protocol Image Generation Dispatcher
// 借鉴 dsh-imagegen-video 四协议分发器，支持 auto / images / chat-completions / google-native / qwen-draw 协议与模型别名映射。

import type { ChannelProtocolPreference, ModelMapping } from '../../../shared/contentStudioTypes.js'
import { MediaError } from '../../errors.js'
import type { ImageGenerationRequest, ImageGenerationResult, ProviderArtifact } from '../types.js'

export type ResolvedImageProtocol = Exclude<ChannelProtocolPreference, 'auto' | 'comfyui'>

/** 根据 `models` 映射表将用户配置的别名解析为上游真实模型 ID。 */
export function resolveModelAlias(model: string | undefined, mappings?: readonly ModelMapping[]): string | undefined {
  const trimmed = model?.trim()
  if (!trimmed || !mappings || mappings.length === 0) return trimmed
  const matched = mappings.find(m => m.alias.trim() === trimmed && m.upstream.trim().length > 0)
  return matched ? matched.upstream.trim() : trimmed
}

/** 自动推断图像请求应采用的后端协议类型。 */
export function resolveProtocolPreference(
  preference: ChannelProtocolPreference | undefined,
  baseUrl: string,
  model: string,
): ResolvedImageProtocol {
  if (preference && preference !== 'auto' && preference !== 'comfyui') return preference
  const lowerUrl = baseUrl.toLowerCase()
  const lowerModel = model.toLowerCase()
  if (lowerUrl.includes('generativelanguage.googleapis.com') && !lowerUrl.endsWith('/openai')) {
    return 'google-native'
  }
  if (lowerUrl.includes('dashscope') && (lowerModel.startsWith('wanx') || lowerModel.startsWith('qwen-image')) && !lowerUrl.includes('compatible-mode')) {
    return 'qwen-draw'
  }
  if (lowerModel.includes('gemini-') && lowerModel.includes('image')) {
    return lowerUrl.includes('generativelanguage.googleapis.com') ? 'google-native' : 'chat-completions'
  }
  return 'images'
}

async function downloadImageArtifact(
  url: string,
  fetchFn: typeof fetch,
  validateUrl: (raw: string) => { ok: boolean; reason?: string },
): Promise<ProviderArtifact> {
  const allowed = validateUrl(url)
  if (!allowed.ok) throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', `provider returned a denied URL: ${allowed.reason}`)
  const res = await fetchFn(url, { signal: AbortSignal.timeout(120000) }).catch((error: unknown) => {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `image download failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
  })
  if (!res.ok) throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `image download responded ${res.status}`, { retryable: true })
  return {
    filename: 'generated.png',
    data: Buffer.from(await res.arrayBuffer()),
    contentType: res.headers.get('content-type') ?? 'image/png',
  }
}

function parseDataUri(dataUri: string): ProviderArtifact | null {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUri.trim())
  if (!m) return null
  const ext = m[1].includes('png') ? 'png' : m[1].includes('webp') ? 'webp' : 'jpg'
  return { filename: `generated.${ext}`, data: Buffer.from(m[2], 'base64'), contentType: m[1] }
}

async function runImagesProtocol(
  baseUrl: string,
  apiKey: string,
  model: string,
  request: ImageGenerationRequest,
  fetchFn: typeof fetch,
  validateUrl: (raw: string) => { ok: boolean; reason?: string },
): Promise<ImageGenerationResult> {
  const response = await fetchFn(`${baseUrl}/images/generations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, prompt: request.prompt, size: request.size, n: 1 }),
    signal: AbortSignal.timeout(300000),
  }).catch((error: unknown) => {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `image generation request failed: ${error instanceof Error ? error.message : String(error)}`, { retryable: true })
  })
  if (!response.ok) {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `provider responded ${response.status}`, { retryable: response.status === 429 || response.status >= 500 })
  }
  const payload = (await response.json().catch(() => null)) as { data?: Array<{ b64_json?: string; url?: string }>; usage?: Record<string, unknown> } | null
  const first = payload?.data?.[0]
  if (!first) throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', 'provider response has no image data')
  if (first.b64_json) {
    return { artifacts: [{ filename: 'generated.png', data: Buffer.from(first.b64_json, 'base64'), contentType: 'image/png' }], model, usage: payload?.usage }
  }
  if (first.url) {
    return { artifacts: [await downloadImageArtifact(first.url, fetchFn, validateUrl)], model, usage: payload?.usage }
  }
  throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', 'provider response has neither b64_json nor url')
}

async function runChatCompletionsProtocol(
  baseUrl: string,
  apiKey: string,
  model: string,
  request: ImageGenerationRequest,
  fetchFn: typeof fetch,
  validateUrl: (raw: string) => { ok: boolean; reason?: string },
): Promise<ImageGenerationResult> {
  const response = await fetchFn(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: `Generate a high-quality image (${request.size}) for:\n${request.prompt}` }],
    }),
    signal: AbortSignal.timeout(300000),
  })
  if (!response.ok) {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `chat-completions responded ${response.status}`, { retryable: response.status >= 500 })
  }
  const payload = (await response.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: unknown; images?: Array<{ image_url?: { url?: string } }> } }>
    usage?: Record<string, unknown>
  } | null
  const msg = payload?.choices?.[0]?.message
  const imgUrl = msg?.images?.[0]?.image_url?.url
  if (imgUrl) {
    const inline = parseDataUri(imgUrl)
    return { artifacts: [inline ?? await downloadImageArtifact(imgUrl, fetchFn, validateUrl)], model, usage: payload?.usage }
  }
  const text = typeof msg?.content === 'string' ? msg.content : ''
  const dataMatch = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]+/.exec(text)
  if (dataMatch) {
    const art = parseDataUri(dataMatch[0])
    if (art) return { artifacts: [art], model, usage: payload?.usage }
  }
  const mdUrlMatch = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/.exec(text)
  if (mdUrlMatch?.[1]) {
    return { artifacts: [await downloadImageArtifact(mdUrlMatch[1], fetchFn, validateUrl)], model, usage: payload?.usage }
  }
  throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', 'chat-completions response contained no image payload')
}

async function runGoogleNativeProtocol(
  baseUrl: string,
  apiKey: string,
  model: string,
  request: ImageGenerationRequest,
  fetchFn: typeof fetch,
): Promise<ImageGenerationResult> {
  const nativeBase = baseUrl.replace(/\/openai\/?$/, '')
  const response = await fetchFn(`${nativeBase}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${request.prompt} (size ${request.size})` }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    }),
    signal: AbortSignal.timeout(300000),
  })
  if (!response.ok) {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `google-native responded ${response.status}`, { retryable: response.status >= 500 })
  }
  const payload = (await response.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> } }>
  } | null
  const parts = payload?.candidates?.[0]?.content?.parts ?? []
  const imgPart = parts.find(p => p.inlineData?.data)
  if (!imgPart?.inlineData?.data) {
    throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', 'google-native response contained no inlineData image')
  }
  return {
    artifacts: [{ filename: 'gemini.png', data: Buffer.from(imgPart.inlineData.data, 'base64'), contentType: imgPart.inlineData.mimeType || 'image/png' }],
    model,
  }
}

async function runQwenDrawProtocol(
  baseUrl: string,
  apiKey: string,
  model: string,
  request: ImageGenerationRequest,
  fetchFn: typeof fetch,
  validateUrl: (raw: string) => { ok: boolean; reason?: string },
): Promise<ImageGenerationResult> {
  const dashBase = baseUrl.replace(/\/compatible-mode\/v1\/?$/, '/api/v1')
  const response = await fetchFn(`${dashBase}/services/aigc/text2image/image-synthesis`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model, input: { prompt: request.prompt }, parameters: { size: request.size.replace('x', '*') } }),
    signal: AbortSignal.timeout(300000),
  })
  if (!response.ok) {
    throw new MediaError('MEDIA_PROVIDER_REQUEST_FAILED', `qwen-draw responded ${response.status}`, { retryable: response.status >= 500 })
  }
  const payload = (await response.json().catch(() => null)) as { output?: { results?: Array<{ url?: string; b64_image?: string }> } } | null
  const first = payload?.output?.results?.[0]
  if (first?.b64_image) {
    return { artifacts: [{ filename: 'qwen.png', data: Buffer.from(first.b64_image, 'base64'), contentType: 'image/png' }], model }
  }
  if (first?.url) {
    return { artifacts: [await downloadImageArtifact(first.url, fetchFn, validateUrl)], model }
  }
  throw new MediaError('MEDIA_PROVIDER_RESPONSE_INVALID', 'qwen-draw response contained no image result')
}

/** 统一按协议调度生图请求并标准化二进制产物输出。 */
export async function dispatchMultiProtocolImage(options: {
  baseUrl: string
  apiKey: string
  model: string
  protocol?: ChannelProtocolPreference
  modelMappings?: readonly ModelMapping[]
  request: ImageGenerationRequest
  validateUrl: (raw: string) => { ok: boolean; reason?: string }
  fetchImpl?: typeof fetch
}): Promise<ImageGenerationResult> {
  const fetchFn = options.fetchImpl ?? fetch
  const resolvedModel = resolveModelAlias(options.request.model, options.modelMappings) || resolveModelAlias(options.model, options.modelMappings) || options.model
  const proto = resolveProtocolPreference(options.protocol, options.baseUrl, resolvedModel)
  if (proto === 'chat-completions') {
    return runChatCompletionsProtocol(options.baseUrl, options.apiKey, resolvedModel, options.request, fetchFn, options.validateUrl)
  }
  if (proto === 'google-native') {
    return runGoogleNativeProtocol(options.baseUrl, options.apiKey, resolvedModel, options.request, fetchFn)
  }
  if (proto === 'qwen-draw') {
    return runQwenDrawProtocol(options.baseUrl, options.apiKey, resolvedModel, options.request, fetchFn, options.validateUrl)
  }
  return runImagesProtocol(options.baseUrl, options.apiKey, resolvedModel, options.request, fetchFn, options.validateUrl)
}
