import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  deleteCanvasDocument,
  deleteCustomPosePreset,
  listCanvasDocuments,
  listCustomPosePresets,
  loadCanvasDocument,
  renameCanvasDocument,
  saveCanvasDocument,
  saveCustomPosePreset,
  savePoseAsset,
} from '../../src/dashboard/CanvasStore.js'
import { readProjectDocumentAction, readRawProjectFileBuffer } from '../../src/dashboard/KnowledgeStudioFacade.js'
import {
  applyComfyTemplateBindings,
  extractComfyTemplateFields,
  listBuiltInComfyTemplates,
  probeComfyUiService,
  runComfyUiWorkflow,
  validateComfyBaseUrl,
} from '../../src/media/providers/comfyui/ComfyUiAdapter.js'
import {
  dispatchMultiProtocolImage,
  resolveModelAlias,
  resolveProtocolPreference,
} from '../../src/media/providers/image/MultiProtocolImageDispatcher.js'

const TEMP_DIRS: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-v5-test-'))
  TEMP_DIRS.push(dir)
  return dir
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) {
    const dir = TEMP_DIRS.pop()!
    try { rmSync(dir, { recursive: true, force: true }) } catch { /* ignore cleanup error */ }
  }
})

describe('MultiProtocolImageDispatcher & model alias resolution', () => {
  it('resolves alias mappings and auto-detects protocol from baseUrl and model', () => {
    const mappings = [
      { alias: 'fast-paint', upstream: 'gemini-2.5-flash-image-preview' },
      { alias: 'qwen-pro', upstream: 'qwen-image-plus' },
    ]
    expect(resolveModelAlias('fast-paint', mappings)).toBe('gemini-2.5-flash-image-preview')
    expect(resolveModelAlias('dall-e-3', mappings)).toBe('dall-e-3')
    expect(resolveProtocolPreference('auto', 'https://generativelanguage.googleapis.com/v1beta', 'imagen-3')).toBe('google-native')
    expect(resolveProtocolPreference('auto', 'https://dashscope.aliyuncs.com/api/v1', 'qwen-image-plus')).toBe('qwen-draw')
    expect(resolveProtocolPreference('auto', 'https://proxy.example.com/v1', 'gemini-2.5-flash-image')).toBe('chat-completions')
    expect(resolveProtocolPreference('auto', 'https://api.openai.com/v1', 'gpt-image-1')).toBe('images')
  })

  it('dispatches images, chat-completions, google-native and qwen-draw protocols cleanly', async () => {
    const pngBytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
    const pngB64 = pngBytes.toString('base64')

    const imgRes = await dispatchMultiProtocolImage({
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'test-key-placeholder',
      model: 'gpt-image-1',
      protocol: 'images',
      request: { prompt: 'hello', size: '1024x1024' },
      validateUrl: () => ({ ok: true }),
      fetchImpl: (async () => new Response(JSON.stringify({ data: [{ b64_json: pngB64 }] }), { status: 200 })) as typeof fetch,
    })
    expect(imgRes.artifacts[0]?.data.equals(pngBytes)).toBe(true)

    const chatRes = await dispatchMultiProtocolImage({
      baseUrl: 'https://proxy.example.com/v1',
      apiKey: 'test-key-placeholder',
      model: 'alias-chat',
      protocol: 'chat-completions',
      modelMappings: [{ alias: 'alias-chat', upstream: 'gemini-2.5-flash-image-preview' }],
      request: { prompt: 'hello', size: '1024x1024' },
      validateUrl: () => ({ ok: true }),
      fetchImpl: (async () => new Response(JSON.stringify({
        choices: [{ message: { content: `![img](data:image/png;base64,${pngB64})` } }],
      }), { status: 200 })) as typeof fetch,
    })
    expect(chatRes.model).toBe('gemini-2.5-flash-image-preview')
    expect(chatRes.artifacts[0]?.data.equals(pngBytes)).toBe(true)

    const googleRes = await dispatchMultiProtocolImage({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      apiKey: 'test-key-placeholder',
      model: 'gemini-2.5-flash-image',
      protocol: 'google-native',
      request: { prompt: 'hello', size: '1024x1024' },
      validateUrl: () => ({ ok: true }),
      fetchImpl: (async (url) => {
        expect(String(url)).toContain('/v1beta/models/gemini-2.5-flash-image:generateContent')
        return new Response(JSON.stringify({
          candidates: [{ content: { parts: [{ inlineData: { data: pngB64, mimeType: 'image/png' } }] } }],
        }), { status: 200 })
      }) as typeof fetch,
    })
    expect(googleRes.artifacts[0]?.data.equals(pngBytes)).toBe(true)

    const qwenRes = await dispatchMultiProtocolImage({
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: 'test-key-placeholder',
      model: 'qwen-image-plus',
      protocol: 'qwen-draw',
      request: { prompt: 'hello', size: '1024x1024' },
      validateUrl: () => ({ ok: true }),
      fetchImpl: (async () => new Response(JSON.stringify({
        output: { results: [{ b64_image: pngB64 }] },
      }), { status: 200 })) as typeof fetch,
    })
    expect(qwenRes.artifacts[0]?.data.equals(pngBytes)).toBe(true)
  })
})

describe('ComfyUiAdapter templates, probe and workflow run', () => {
  it('validates SSRF rules and extracts/applies template placeholders', async () => {
    expect(() => validateComfyBaseUrl('http://169.254.169.254/latest', true)).toThrow(/禁止/)
    expect(() => validateComfyBaseUrl('http://example.com:8188', false)).toThrow(/HTTPS/)
    expect(validateComfyBaseUrl('http://127.0.0.1:8188/', true)).toBe('http://127.0.0.1:8188')

    const tpls = listBuiltInComfyTemplates()
    expect(tpls.length).toBeGreaterThanOrEqual(2)
    const fields = extractComfyTemplateFields(tpls[0].workflowJson)
    expect(fields.map(f => f.key)).toEqual(expect.arrayContaining(['seed', 'checkpoint', 'prompt', 'negative_prompt']))

    const bound = applyComfyTemplateBindings(tpls[0].workflowJson, {
      prompt: 'cyberpunk studio',
      negative_prompt: 'watermark',
      seed: 42,
      checkpoint: 'flux1-dev.safetensors',
    })
    expect((bound['3'] as { inputs: { seed: unknown } }).inputs.seed).toBe(42)
    expect((bound['6'] as { inputs: { text: string } }).inputs.text).toBe('cyberpunk studio')

    const mockFetch = (async (url) => {
      const s = String(url)
      if (s.endsWith('/system_stats')) {
        return new Response(JSON.stringify({ system: { comfyui_version: '0.3.20' }, devices: [{ name: 'RTX 4090' }] }), { status: 200 })
      }
      if (s.includes('CheckpointLoaderSimple')) {
        return new Response(JSON.stringify({ CheckpointLoaderSimple: { input: { required: { ckpt_name: [['flux1-dev.safetensors', 'sdxl_base.safetensors']] } } } }), { status: 200 })
      }
      if (s.includes('LoraLoader')) {
        return new Response(JSON.stringify({ LoraLoader: { input: { required: { lora_name: [['detail_slider.safetensors']] } } } }), { status: 200 })
      }
      if (s.endsWith('/prompt')) {
        return new Response(JSON.stringify({ prompt_id: 'pid-99' }), { status: 200 })
      }
      if (s.includes('/history/pid-99')) {
        return new Response(JSON.stringify({
          'pid-99': { outputs: { '9': { images: [{ filename: 'out_001.png', subfolder: '', type: 'output' }] } } },
        }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch

    const probe = await probeComfyUiService({ baseUrl: 'http://127.0.0.1:8188', allowLocal: true, fetchImpl: mockFetch })
    expect(probe.ok).toBe(true)
    expect(probe.checkpoints).toContain('flux1-dev.safetensors')
    expect(probe.loras).toContain('detail_slider.safetensors')

    const run = await runComfyUiWorkflow({
      baseUrl: 'http://127.0.0.1:8188',
      allowLocal: true,
      workflowJson: tpls[0].workflowJson,
      bindings: { prompt: 'robot', checkpoint: 'flux1-dev.safetensors', seed: 7 },
      waitSeconds: 2,
      fetchImpl: mockFetch,
    })
    expect(run.ok).toBe(true)
    expect(run.status).toBe('completed')
    expect(run.outputUrls[0]).toContain('filename=out_001.png')
  })
})

describe('CanvasStore & KnowledgeStudioFacade explorer enhancements', () => {
  it('persists canvas workflows, pose PNGs, and resolves markdown relative inlineImages + raw buffer', () => {
    const dir = makeTempDir()
    const starter = loadCanvasDocument({ projectDir: dir, canvasId: 'default' })
    expect(starter.nodes.length).toBeGreaterThanOrEqual(3)

    const savedCanvas = saveCanvasDocument({
      projectDir: dir,
      canvas: { ...starter, title: 'Studio v5 Smoke Canvas' },
    })
    expect(loadCanvasDocument({ projectDir: dir, canvasId: savedCanvas.id }).title).toBe('Studio v5 Smoke Canvas')

    const pngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
    const savedPose = savePoseAsset({ projectDir: dir, dataUri: `data:image/png;base64,${pngB64}`, label: 'hero' })
    expect(savedPose.path).toMatch(/^\.scale\/media\/poses\/hero-\d+\.png$/)
    const rawPose = readRawProjectFileBuffer({ projectDir: dir, relPath: savedPose.path })
    expect(rawPose.mimeType).toBe('image/png')
    expect(rawPose.bytes).toBeGreaterThan(10)

    mkdirSync(join(dir, 'docs', 'img'), { recursive: true })
    writeFileSync(join(dir, 'docs', 'img', 'arch.png'), Buffer.from(pngB64, 'base64'))
    writeFileSync(join(dir, 'docs', 'guide.md'), '# Guide\n\n![arch](./img/arch.png)\n', 'utf-8')
    const doc = readProjectDocumentAction({ projectDir: dir, relPath: 'docs/guide.md' })
    expect(doc.inlineImages?.['./img/arch.png']).toMatch(/^data:image\/png;base64,/)
  })

  it('supports multi-canvas rename/delete and custom pose preset CRUD in CanvasStore', () => {
    const dir = makeTempDir()
    const first = saveCanvasDocument({
      projectDir: dir,
      canvas: { id: 'default', schemaVersion: 1, title: '主画布', updatedAt: '', nodes: [], edges: [] },
    })
    saveCanvasDocument({
      projectDir: dir,
      canvas: { id: 'canvas-extra', schemaVersion: 1, title: '第二画布', updatedAt: '', nodes: [], edges: [] },
    })
    const renamed = renameCanvasDocument({ projectDir: dir, canvasId: 'canvas-extra', title: '分镜实验画布' })
    expect(renamed.title).toBe('分镜实验画布')
    expect(listCanvasDocuments({ projectDir: dir }).some(c => c.id === 'canvas-extra' && c.title === '分镜实验画布')).toBe(true)

    const del = deleteCanvasDocument({ projectDir: dir, canvasId: 'canvas-extra' })
    expect(del.deleted).toBe(true)
    expect(del.remaining.map(c => c.id)).toEqual([first.id])
    expect(() => deleteCanvasDocument({ projectDir: dir, canvasId: first.id })).toThrow(/至少保留一个画布工程/)

    const presetsAfterAdd = saveCustomPosePreset({
      projectDir: dir,
      id: 'custom_walk',
      name: '回眸步姿',
      params: { yaw: 24, pitch: -8, torsoTilt: 5, headTurn: -18, leftArmLift: 20, rightArmLift: -15, leftLegLift: 30, rightLegLift: -12 },
    })
    expect(presetsAfterAdd.map(p => p.name)).toContain('回眸步姿')
    expect(listCustomPosePresets({ projectDir: dir })).toHaveLength(1)

    const presetsAfterDel = deleteCustomPosePreset({ projectDir: dir, presetId: 'custom_walk' })
    expect(presetsAfterDel).toHaveLength(0)
  })
})
