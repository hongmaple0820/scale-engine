// SCALE Engine — Project Infinite Canvas & Pose Asset Store
// 将工作区画布工作流（`.scale/content/canvas/*.json`）与姿势图资产（`.scale/media/poses/*.png`）安全落盘。

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, resolve, sep } from 'node:path'
import type { CanvasDocument, CustomPosePreset } from '../shared/canvasTypes.js'

const CANVAS_SCHEMA_VERSION = 1 as const

function resolveScaleDir(projectDir: string, scaleDir?: string): string {
  if (scaleDir && isAbsolute(scaleDir)) return scaleDir
  return join(resolve(projectDir), scaleDir ?? '.scale')
}

function sanitizeCanvasId(rawId?: string): string {
  const cleaned = (rawId ?? 'default').trim().replace(/[^a-zA-Z0-9_-]/g, '_')
  return cleaned || 'default'
}

/** 创建默认示范节点工作流画布，帮助用户一键上手多节点编排。 */
export function buildStarterCanvasDocument(): CanvasDocument {
  return {
    id: 'default',
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: '主视觉到短视频协同画布',
    updatedAt: new Date().toISOString(),
    viewport: { x: 40, y: 40, zoom: 1 },
    nodes: [
      {
        id: 'n_prompt',
        kind: 'text',
        title: '核心创意脚本',
        x: 40,
        y: 80,
        width: 240,
        height: 150,
        prompt: '极简现代主义未来工坊，柔和晨光穿透雾面玻璃，聚焦多智能体协作空间',
        status: 'done',
      },
      {
        id: 'n_pose',
        kind: 'pose',
        title: '角色姿态参考',
        x: 40,
        y: 280,
        width: 240,
        height: 150,
        posePresetId: 'hero_three_quarter',
        status: 'idle',
      },
      {
        id: 'n_gen_img',
        kind: 'generate-image',
        title: 'AI 主视觉生图',
        x: 370,
        y: 160,
        width: 260,
        height: 170,
        model: 'gpt-image-1',
        aspectRatio: '16:9',
        resolution: '1K',
        status: 'idle',
      },
      {
        id: 'n_gen_vid',
        kind: 'generate-video',
        title: '首帧动态视频渲染',
        x: 720,
        y: 160,
        width: 260,
        height: 170,
        model: 'sora-2',
        aspectRatio: '16:9',
        durationSeconds: 5,
        status: 'idle',
      },
    ],
    edges: [
      { id: 'e_1', from: 'n_prompt', to: 'n_gen_img', label: '提示词输入' },
      { id: 'e_2', from: 'n_pose', to: 'n_gen_img', label: '姿态控制' },
      { id: 'e_3', from: 'n_gen_img', to: 'n_gen_vid', label: '作为首帧' },
    ],
  }
}

/** 列出当前项目下的全部持久化画布列表。 */
export function listCanvasDocuments(options: { projectDir: string; scaleDir?: string }): Array<{ id: string; title: string; updatedAt: string; nodeCount: number }> {
  const dir = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'canvas')
  if (!existsSync(dir)) return []
  const items: Array<{ id: string; title: string; updatedAt: string; nodeCount: number }> = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), 'utf-8')) as Partial<CanvasDocument>
      items.push({
        id: parsed.id || name.replace(/\.json$/, ''),
        title: parsed.title || name.replace(/\.json$/, ''),
        updatedAt: parsed.updatedAt || '',
        nodeCount: Array.isArray(parsed.nodes) ? parsed.nodes.length : 0,
      })
    } catch {
      // ignore corrupted canvas json
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 读取指定画布文档；首次初始化且尚无持久化画布时自动落地默认 starter 画布。 */
export function loadCanvasDocument(options: { projectDir: string; scaleDir?: string; canvasId?: string }): CanvasDocument {
  const id = sanitizeCanvasId(options.canvasId)
  const filePath = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'canvas', `${id}.json`)
  if (!existsSync(filePath)) {
    const starter = { ...buildStarterCanvasDocument(), id }
    if (id === 'default' && listCanvasDocuments(options).length === 0) {
      return saveCanvasDocument({ projectDir: options.projectDir, scaleDir: options.scaleDir, canvas: starter })
    }
    return starter
  }
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as CanvasDocument
    if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) return { ...buildStarterCanvasDocument(), id }
    return parsed
  } catch {
    return { ...buildStarterCanvasDocument(), id }
  }
}

/** 保存画布文档到工作区 `.scale/content/canvas/<id>.json`。 */
export function saveCanvasDocument(options: { projectDir: string; scaleDir?: string; canvas: CanvasDocument }): CanvasDocument {
  const id = sanitizeCanvasId(options.canvas.id)
  const dir = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'canvas')
  mkdirSync(dir, { recursive: true })
  const saved: CanvasDocument = {
    ...options.canvas,
    id,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
  }
  writeFileSync(join(dir, `${id}.json`), JSON.stringify(saved, null, 2), 'utf-8')
  return saved
}

/** 重命名指定画布文档并立即持久化。 */
export function renameCanvasDocument(options: {
  projectDir: string
  scaleDir?: string
  canvasId: string
  title: string
}): CanvasDocument {
  const cleanedTitle = options.title.trim()
  if (!cleanedTitle) throw new Error('画布名称不能为空')
  const current = loadCanvasDocument({ projectDir: options.projectDir, scaleDir: options.scaleDir, canvasId: options.canvasId })
  return saveCanvasDocument({ projectDir: options.projectDir, scaleDir: options.scaleDir, canvas: { ...current, title: cleanedTitle } })
}

/** 删除指定持久化画布（保护最后一个画布不被误删）。 */
export function deleteCanvasDocument(options: {
  projectDir: string
  scaleDir?: string
  canvasId: string
}): { deleted: boolean; remaining: Array<{ id: string; title: string; updatedAt: string; nodeCount: number }> } {
  const id = sanitizeCanvasId(options.canvasId)
  const dir = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'canvas')
  const target = join(dir, `${id}.json`)
  const listBefore = listCanvasDocuments(options)
  if (listBefore.length <= 1 && existsSync(target)) {
    throw new Error('至少保留一个画布工程，无法删除最后一个画布')
  }
  let deleted = false
  if (existsSync(target)) {
    rmSync(target, { force: true })
    deleted = true
  }
  return { deleted, remaining: listCanvasDocuments(options) }
}

/** 列出当前工作区用户自定义 3D 姿势预设。 */
export function listCustomPosePresets(options: { projectDir: string; scaleDir?: string }): CustomPosePreset[] {
  const filePath = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'poses', 'presets.json')
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown
    return Array.isArray(parsed) ? (parsed as CustomPosePreset[]) : []
  } catch {
    return []
  }
}

/** 保存或更新自定义 3D 姿势预设至工作区 `.scale/content/poses/presets.json`。 */
export function saveCustomPosePreset(options: {
  projectDir: string
  scaleDir?: string
  name: string
  category?: string
  params: Record<string, number>
  id?: string
}): CustomPosePreset[] {
  const name = options.name.trim()
  if (!name) throw new Error('姿势名称不能为空')
  const dir = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'poses')
  mkdirSync(dir, { recursive: true })
  const list = listCustomPosePresets(options)
  const id = options.id?.trim() || `custom_${Date.now().toString(36)}`
  const entry: CustomPosePreset = {
    id,
    name,
    category: options.category?.trim() || '自定义姿势',
    createdAt: new Date().toISOString(),
    params: { ...options.params },
  }
  const next = [...list.filter(p => p.id !== id), entry]
  writeFileSync(join(dir, 'presets.json'), JSON.stringify(next, null, 2), 'utf-8')
  return next
}

/** 删除指定自定义 3D 姿势预设。 */
export function deleteCustomPosePreset(options: {
  projectDir: string
  scaleDir?: string
  presetId: string
}): CustomPosePreset[] {
  const dir = join(resolveScaleDir(options.projectDir, options.scaleDir), 'content', 'poses')
  const next = listCustomPosePresets(options).filter(p => p.id !== options.presetId.trim())
  if (existsSync(dir)) {
    writeFileSync(join(dir, 'presets.json'), JSON.stringify(next, null, 2), 'utf-8')
  }
  return next
}

/** 将姿势编辑器导出的 PNG Base64 写入工作区 `.scale/media/poses/` 并返回相对路径。 */
export function savePoseAsset(options: {
  projectDir: string
  scaleDir?: string
  dataUri: string
  label?: string
}): { path: string; bytes: number } {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(options.dataUri.trim())
  if (!match) throw new Error('姿势资产仅支持标准 PNG Base64 Data URI')
  const absRoot = resolve(options.projectDir)
  const scaleRoot = resolveScaleDir(absRoot, options.scaleDir)
  const posesDir = join(scaleRoot, 'media', 'poses')
  mkdirSync(posesDir, { recursive: true })
  const slug = sanitizeCanvasId(options.label || 'pose').toLowerCase().slice(0, 24)
  const filename = `${slug}-${Date.now()}.png`
  const absTarget = resolve(posesDir, filename)
  if (!absTarget.startsWith(absRoot.endsWith(sep) ? absRoot : `${absRoot}${sep}`)) {
    throw new Error('姿势存储路径越界')
  }
  const buf = Buffer.from(match[1], 'base64')
  writeFileSync(absTarget, buf)
  const rel = absTarget.slice(absRoot.length + 1).replace(/\\/g, '/')
  return { path: rel, bytes: buf.length }
}
