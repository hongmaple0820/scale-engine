// SCALE Engine — Playbooks Registry (Builtin Scenarios + User Custom Workflows)
// 管理内置高频闭环剧本与用户自定义 `~/.scale/playbooks.json` 工作流模板。

import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { StudioPlaybookItem } from '../shared/studioOverviewTypes.js'

const BUILTIN_PLAYBOOKS: readonly StudioPlaybookItem[] = [
  {
    id: 'delivery',
    title: '研发交付闭环',
    summary: '项目分区文档树、Artifact 状态机、AgentOS 队列与 Shield 防线。',
    icon: 'layers',
    domain: 'delivery',
    subTab: 'documents',
    steps: ['核对 docs/ 与 PRD', '创建 AgentOS 任务', '运行门禁 verify'],
    promptTemplate: '在项目 {{projectDir}} 执行研发交付闭环：检查 docs/ 与 .scale/ 规范文档，推进 AgentOS 任务并运行验证门禁。',
    builtin: true,
  },
  {
    id: 'memory',
    title: '全局记忆沉淀',
    summary: '跨供应商检索记忆节点，沉淀踩坑与架构决策为长期资产。',
    icon: 'book',
    domain: 'memory-prompts',
    subTab: 'memory',
    steps: ['检索关联记忆', '提炼关键决策', '同步跨 Agent 视图'],
    promptTemplate: '梳理项目 {{projectDir}} 近期架构决策与踩坑，调用记忆引擎沉淀并关联锚点文件。',
    builtin: true,
  },
  {
    id: 'prompts',
    title: 'Prompt 结构化工坊',
    summary: '将零散需求提炼为带边界约束与验收标准的工程化 Prompt。',
    icon: 'sparkles',
    domain: 'memory-prompts',
    subTab: 'prompts',
    steps: ['选定阶段模板', '注入边界条件', '复制到对话启动'],
    promptTemplate: '针对项目 {{projectDir}} 待开发需求，使用 SCALE 模板生成结构化工程 Prompt 与验收标准。',
    builtin: true,
  },
  {
    id: 'content',
    title: '内容与多媒体工坊',
    summary: '公众号排版推草稿箱、AI 生图灯箱与导演分镜预规划。',
    icon: 'palette',
    domain: 'content',
    subTab: 'wechat',
    steps: ['配置模型与预算', '排版或规划分镜', '显式确认推送/导出'],
    promptTemplate: '为项目 {{projectDir}} 规划内容发布物料：在 .scale/content/wechat/ 编写草稿并规划配套配图/分镜。',
    builtin: true,
  },
  {
    id: 'governance',
    title: '通道协同与宿主同步',
    summary: '管理 7 大 IM 通道、渐进托管策略、L3 进化审核与多宿主同步。',
    icon: 'sliders',
    domain: 'channels-governance',
    subTab: 'channels',
    steps: ['检视 IM 托管策略', '审核进化候选', 'sync-global 全宿主同步'],
    promptTemplate: '检查项目 {{projectDir}} 的规范同步覆盖率、待审进化候选及多 IM 通道连通状态。',
    builtin: true,
  },
  {
    id: 'token-diet',
    title: 'Context Diet 瘦身体检',
    summary: '审计规则文件与常驻 MCP Schema 开销，降低每轮静态 Token 消耗。',
    icon: 'zap',
    domain: 'home',
    subTab: 'overview',
    steps: ['扫描静态体积', '裁剪冗余示例', '按需加载高耗时 MCP'],
    promptTemplate: '请针对 {{projectDir}} 执行 Context Diet 审计：压缩超标规则文档体积并清理低频常驻 MCP。',
    builtin: true,
  },
]

const BUILTIN_IDS = new Set(BUILTIN_PLAYBOOKS.map(p => p.id))

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

/** 返回自定义 Playbook 全局存储路径（`~/.scale/playbooks.json`）。 */
export function playbooksStorePath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'playbooks.json')
}

function readCustomPlaybooks(homeDir?: string): StudioPlaybookItem[] {
  const filePath = playbooksStorePath(homeDir)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { playbooks?: StudioPlaybookItem[] }
    if (!Array.isArray(parsed.playbooks)) return []
    return parsed.playbooks
      .filter(p => p && typeof p.id === 'string' && !BUILTIN_IDS.has(p.id))
      .map(p => ({ ...p, builtin: false }))
  } catch {
    return []
  }
}

function writeCustomPlaybooks(homeDir: string | undefined, items: StudioPlaybookItem[]): void {
  const filePath = playbooksStorePath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, JSON.stringify({ schemaVersion: 1, playbooks: items }, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

/**
 * 列出内置 6 大场景剧本及用户自定义工作流剧本。
 */
export function listStudioPlaybooks(options: { homeDir?: string } = {}): StudioPlaybookItem[] {
  const custom = readCustomPlaybooks(options.homeDir)
  return [...BUILTIN_PLAYBOOKS, ...custom]
}

/**
 * 新增或更新用户自定义 Playbook（禁止覆写内置 Playbook ID）。
 */
export function saveStudioPlaybook(options: {
  homeDir?: string
  id?: string
  title: string
  summary?: string
  icon?: StudioPlaybookItem['icon']
  domain?: StudioPlaybookItem['domain']
  subTab?: string
  steps?: string[]
  promptTemplate: string
}): { playbook: StudioPlaybookItem; playbooks: StudioPlaybookItem[] } {
  const title = options.title.trim()
  const promptTemplate = options.promptTemplate.trim()
  if (!title || !promptTemplate) {
    throw new Error('剧本名称与提示词模板不能为空')
  }
  const id = options.id?.trim() || `custom-${randomUUID().slice(0, 8)}`
  if (BUILTIN_IDS.has(id)) {
    throw new Error(`内置剧本 ${id} 不允许覆盖修改，请另存为新剧本`)
  }
  const existing = readCustomPlaybooks(options.homeDir)
  const playbook: StudioPlaybookItem = {
    id,
    title: title.slice(0, 60),
    summary: (options.summary?.trim() || '自定义高效工作流剧本').slice(0, 140),
    icon: options.icon ?? 'zap',
    domain: options.domain ?? 'delivery',
    subTab: options.subTab?.trim() || 'documents',
    steps: (options.steps ?? []).map(s => s.trim()).filter(Boolean).slice(0, 6),
    promptTemplate,
    builtin: false,
    updatedAt: new Date().toISOString(),
  }
  const idx = existing.findIndex(item => item.id === id)
  if (idx >= 0) existing[idx] = playbook
  else existing.unshift(playbook)
  writeCustomPlaybooks(options.homeDir, existing)
  return { playbook, playbooks: listStudioPlaybooks(options) }
}

/**
 * 删除用户自定义 Playbook（内置 Playbook 受保护禁止删除）。
 */
export function deleteStudioPlaybook(options: { homeDir?: string; id: string }): {
  deleted: boolean
  playbooks: StudioPlaybookItem[]
} {
  const id = options.id.trim()
  if (!id) throw new Error('playbook id is required')
  if (BUILTIN_IDS.has(id)) {
    throw new Error(`内置剧本 ${id} 受保护不可删除`)
  }
  const existing = readCustomPlaybooks(options.homeDir)
  const filtered = existing.filter(item => item.id !== id)
  if (filtered.length !== existing.length) {
    writeCustomPlaybooks(options.homeDir, filtered)
    return { deleted: true, playbooks: listStudioPlaybooks(options) }
  }
  return { deleted: false, playbooks: listStudioPlaybooks(options) }
}
