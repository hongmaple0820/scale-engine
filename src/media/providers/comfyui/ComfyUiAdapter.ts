// SCALE Engine — Local/Remote ComfyUI Native Adapter
// 对接 ComfyUI `/system_stats`、`/object_info`、`/prompt`、`/history` 与 `/view`，严格校验端点安全性与超时保护。

import { randomUUID } from 'node:crypto'
import type {
  ComfyUiNodeField,
  ComfyUiProbeResult,
  ComfyUiRunResult,
  ComfyUiWorkflowTemplate,
} from '../../../shared/contentStudioTypes.js'

const BUILTIN_TEMPLATES: readonly ComfyUiWorkflowTemplate[] = [
  {
    id: 'comfy-txt2img-sdxl',
    name: '标准文生图 (KSampler + Checkpoint)',
    description: '适用于 SDXL / FLUX / 写实与二次元大模型的基础文生图工作流',
    workflowJson: JSON.stringify({
      '3': {
        class_type: 'KSampler',
        inputs: {
          seed: '{{seed}}',
          steps: 24,
          cfg: 7,
          sampler_name: 'euler',
          scheduler: 'normal',
          denoise: 1,
          model: ['4', 0],
          positive: ['6', 0],
          negative: ['7', 0],
          latent_image: ['5', 0],
        },
      },
      '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '{{checkpoint}}' } },
      '5': { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}', clip: ['4', 1] } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: '{{negative_prompt}}', clip: ['4', 1] } },
      '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
      '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'scale_comfy', images: ['8', 0] } },
    }, null, 2),
  },
  {
    id: 'comfy-img2img-pose',
    name: '姿态/参考图引导重绘 (Control / Img2Img)',
    description: '接收从姿势库或文档浏览器送入的参考图路径 `{{image}}`，保持结构生成成片',
    workflowJson: JSON.stringify({
      '1': { class_type: 'LoadImage', inputs: { image: '{{image}}' } },
      '2': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: '{{checkpoint}}' } },
      '3': { class_type: 'CLIPTextEncode', inputs: { text: '{{prompt}}', clip: ['2', 1] } },
      '4': { class_type: 'CLIPTextEncode', inputs: { text: '{{negative_prompt}}', clip: ['2', 1] } },
      '5': { class_type: 'VAEEncode', inputs: { pixels: ['1', 0], vae: ['2', 2] } },
      '6': {
        class_type: 'KSampler',
        inputs: {
          seed: '{{seed}}',
          steps: 26,
          cfg: 6.5,
          sampler_name: 'dpmpp_2m',
          scheduler: 'karras',
          denoise: 0.68,
          model: ['2', 0],
          positive: ['3', 0],
          negative: ['4', 0],
          latent_image: ['5', 0],
        },
      },
      '7': { class_type: 'VAEDecode', inputs: { samples: ['6', 0], vae: ['2', 2] } },
      '8': { class_type: 'SaveImage', inputs: { filename_prefix: 'scale_pose_render', images: ['7', 0] } },
    }, null, 2),
  },
]

/** 校验 ComfyUI 服务端 URL（回环 HTTP 需 allowLocal=true，屏蔽云元数据地址）。 */
export function validateComfyBaseUrl(rawUrl: string, allowLocal = true): string {
  const cleaned = rawUrl.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    throw new Error(`ComfyUI 地址格式非法: ${rawUrl}`)
  }
  const host = parsed.hostname.toLowerCase()
  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]'
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`不支持的协议: ${parsed.protocol}`)
  }
  if (host === '169.254.169.254' || host.endsWith('.internal')) {
    throw new Error(`禁止访问受限地址: ${host}`)
  }
  if (parsed.protocol === 'http:' && !(allowLocal && isLoopback)) {
    throw new Error('非本地回环地址必须使用 HTTPS，或确认本地允许 HTTP 回环')
  }
  return cleaned
}

/** 返回内置参数化 ComfyUI 工作流模板集合。 */
export function listBuiltInComfyTemplates(): ComfyUiWorkflowTemplate[] {
  return BUILTIN_TEMPLATES.map(t => ({ ...t }))
}

/** 从 ComfyUI 工作流 JSON 中提取 `{{param}}` 参数占位字段。 */
export function extractComfyTemplateFields(workflowJson: string): ComfyUiNodeField[] {
  const found = new Set<string>()
  const re = /\{\{([a-zA-Z0-9_]+)\}\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(workflowJson)) !== null) {
    if (m[1]) found.add(m[1])
  }
  const labels: Record<string, string> = {
    prompt: '正向提示词',
    negative_prompt: '反向提示词',
    seed: '随机种子',
    checkpoint: '主模型 Checkpoint',
    image: '参考图 / 姿态图路径',
  }
  return [...found].map(key => ({
    key,
    label: labels[key] ?? key,
    defaultValue: key === 'seed' ? String(Math.floor(Math.random() * 999999)) : '',
  }))
}

/** 将模板中的 `{{prompt}}`/`{{seed}}`/`{{checkpoint}}`/`{{image}}` 等占位替换为真实参数对象。 */
export function applyComfyTemplateBindings(
  workflowJson: string,
  bindings: Record<string, string | number | undefined>,
): Record<string, unknown> {
  const parsed = JSON.parse(workflowJson) as unknown
  const seedFallback = Number(bindings.seed ?? Math.floor(Math.random() * 999999))
  const replaceNode = (val: unknown): unknown => {
    if (typeof val === 'string') {
      if (val.trim() === '{{seed}}') return seedFallback
      return val.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, k: string) => String(bindings[k] ?? ''))
    }
    if (Array.isArray(val)) return val.map(replaceNode)
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) out[k] = replaceNode(v)
      return out
    }
    return val
  }
  const result = replaceNode(parsed)
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('ComfyUI 工作流 JSON 必须是节点映射对象')
  }
  return result as Record<string, unknown>
}

async function fetchJsonSafe<T>(fetchFn: typeof fetch, url: string): Promise<T | null> {
  try {
    const res = await fetchFn(url, { method: 'GET', signal: AbortSignal.timeout(5000) })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  }
}

/** 探测 ComfyUI 实例连通性并拉取 Checkpoint、LoRA 与显存设备状态。 */
export async function probeComfyUiService(options: {
  baseUrl: string
  allowLocal?: boolean
  fetchImpl?: typeof fetch
}): Promise<ComfyUiProbeResult> {
  const started = Date.now()
  const fetchFn = options.fetchImpl ?? fetch
  const base = validateComfyBaseUrl(options.baseUrl, options.allowLocal ?? true)
  const stats = await fetchJsonSafe<{
    system?: { comfyui_version?: string }
    devices?: Array<{ name?: string; vram_free?: number; vram_total?: number }>
  }>(fetchFn, `${base}/system_stats`)

  if (!stats) {
    return {
      ok: false,
      baseUrl: base,
      checkpoints: [],
      loras: [],
      latencyMs: Date.now() - started,
      message: `无法连接 ComfyUI (${base})，请确认已启动并监听端口`,
    }
  }

  const [ckptInfo, loraInfo] = await Promise.all([
    fetchJsonSafe<Record<string, { input?: { required?: { ckpt_name?: [string[]] } } }>>(fetchFn, `${base}/object_info/CheckpointLoaderSimple`),
    fetchJsonSafe<Record<string, { input?: { required?: { lora_name?: [string[]] } } }>>(fetchFn, `${base}/object_info/LoraLoader`),
  ])
  const checkpoints = ckptInfo?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] ?? []
  const loras = loraInfo?.LoraLoader?.input?.required?.lora_name?.[0] ?? []
  const gpu = stats.devices?.[0]
  return {
    ok: true,
    baseUrl: base,
    version: stats.system?.comfyui_version,
    gpuName: gpu?.name,
    checkpoints: checkpoints.slice(0, 60),
    loras: loras.slice(0, 60),
    latencyMs: Date.now() - started,
    message: `ComfyUI 已就绪 (${checkpoints.length} 个模型, ${loras.length} 个 LoRA)`,
  }
}

function collectHistoryImageUrls(base: string, entry: Record<string, unknown> | undefined): string[] {
  const outputs = (entry?.outputs && typeof entry.outputs === 'object') ? entry.outputs as Record<string, { images?: Array<{ filename?: string; subfolder?: string; type?: string }> }> : {}
  const urls: string[] = []
  for (const nodeOut of Object.values(outputs)) {
    for (const img of nodeOut?.images ?? []) {
      if (!img.filename) continue
      const qs = new URLSearchParams({
        filename: img.filename,
        subfolder: img.subfolder ?? '',
        type: img.type ?? 'output',
      })
      urls.push(`${base}/view?${qs.toString()}`)
    }
  }
  return urls
}

/** 提交 ComfyUI 工作流并（可选）轮询 `/history` 直到产出图片或返回排队句柄。 */
export async function runComfyUiWorkflow(options: {
  baseUrl: string
  allowLocal?: boolean
  workflowJson: string
  bindings?: Record<string, string | number | undefined>
  waitSeconds?: number
  fetchImpl?: typeof fetch
}): Promise<ComfyUiRunResult> {
  const fetchFn = options.fetchImpl ?? fetch
  const base = validateComfyBaseUrl(options.baseUrl, options.allowLocal ?? true)
  const promptGraph = applyComfyTemplateBindings(options.workflowJson, options.bindings ?? {})
  const res = await fetchFn(`${base}/prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: promptGraph, client_id: `scale_${randomUUID().slice(0, 8)}` }),
    signal: AbortSignal.timeout(15000),
  })
  const payload = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: string }
  if (!res.ok || !payload.prompt_id) {
    return {
      ok: false,
      baseUrl: base,
      status: 'error',
      outputUrls: [],
      message: payload.error || `ComfyUI /prompt 返回 HTTP ${res.status}`,
    }
  }

  const promptId = payload.prompt_id
  const deadline = Date.now() + Math.max(0, Math.min(30, options.waitSeconds ?? 12)) * 1000
  while (Date.now() <= deadline) {
    const hist = await fetchJsonSafe<Record<string, Record<string, unknown>>>(fetchFn, `${base}/history/${encodeURIComponent(promptId)}`)
    const entry = hist?.[promptId]
    if (entry) {
      const urls = collectHistoryImageUrls(base, entry)
      return { ok: true, baseUrl: base, promptId, status: 'completed', outputUrls: urls, message: `生成完成，共 ${urls.length} 张输出` }
    }
    if (deadline <= Date.now()) break
    await new Promise(r => setTimeout(r, 800))
  }
  return { ok: true, baseUrl: base, promptId, status: 'queued', outputUrls: [], message: `任务 ${promptId} 已提交到 ComfyUI 队列` }
}
