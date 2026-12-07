// SCALE Engine — Context Diet Token Footprint Analyzer
// 只读扫描项目规范、全局规则、项目技能与 MCP Server 注册开销，定位隐形上下文膨胀并给出可复制瘦身指令。

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import type {
  ContextDietGrade,
  ContextDietItem,
  ContextDietRecommendation,
  ContextDietReport,
} from '../shared/studioOverviewTypes.js'

const PROJECT_RULE_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.cursorrules'] as const
const TOKENS_PER_MCP_SERVER = 350

/**
 * 中英文混合文本 Token 估算（汉字按 ~1.5 tokens，ASCII 词元按字符/3.8 估算）。
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjkCount = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) cjkCount += 1
  }
  const nonCjkLen = text.length - cjkCount
  return Math.max(1, Math.round(cjkCount * 1.5 + nonCjkLen / 3.8))
}

function classifyItemStatus(tokens: number): { status: ContextDietItem['status']; tip: string } {
  if (tokens >= 2500) {
    return { status: 'bloated', tip: '单文件超过 2500 tokens，每次新会话都会全量注入，建议拆分为按需模块或技能' }
  }
  if (tokens >= 1200) {
    return { status: 'warn', tip: '体积偏大（≥1200 tokens），可精简冗余示例或改为按场景引用' }
  }
  return { status: 'ok', tip: '体积精简健康' }
}

function inspectTextFile(
  absPath: string,
  displayPath: string,
  label: string,
  category: ContextDietItem['category'],
): ContextDietItem | null {
  if (!existsSync(absPath)) return null
  try {
    const st = statSync(absPath)
    if (!st.isFile()) return null
    const content = readFileSync(absPath, 'utf-8')
    const estimatedTokens = estimateTextTokens(content)
    const { status, tip } = classifyItemStatus(estimatedTokens)
    return {
      id: `${category}:${displayPath}`,
      label,
      category,
      path: displayPath,
      bytes: st.size,
      estimatedTokens,
      status,
      tip,
    }
  } catch {
    return null
  }
}

function scanRuleDirectory(dirPath: string, rootDir: string, category: ContextDietItem['category']): ContextDietItem[] {
  if (!existsSync(dirPath)) return []
  const items: ContextDietItem[] = []
  try {
    for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue
      const abs = join(dirPath, entry.name)
      const rel = relative(rootDir, abs).replace(/\\/g, '/')
      const item = inspectTextFile(abs, rel, entry.name, category)
      if (item) items.push(item)
    }
  } catch {
    return items
  }
  return items
}

function scanSkillMarkdowns(skillsDir: string, rootDir: string): ContextDietItem[] {
  if (!existsSync(skillsDir)) return []
  const items: ContextDietItem[] = []
  try {
    for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const abs = join(skillsDir, entry.name, 'SKILL.md')
      const rel = relative(rootDir, abs).replace(/\\/g, '/')
      const item = inspectTextFile(abs, rel, `Skill: ${entry.name}`, 'skills')
      if (item) items.push(item)
    }
  } catch {
    return items
  }
  return items
}

function scanMcpConfigItem(absPath: string, displayPath: string, label: string): ContextDietItem | null {
  if (!existsSync(absPath)) return null
  try {
    const raw = readFileSync(absPath, 'utf-8')
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, { disabled?: boolean }> }
    const servers = Object.entries(parsed.mcpServers ?? {}).filter(([, cfg]) => !cfg?.disabled)
    if (servers.length === 0) return null
    const estimatedTokens = servers.length * TOKENS_PER_MCP_SERVER
    const status: ContextDietItem['status'] = servers.length >= 8 ? 'bloated' : servers.length >= 4 ? 'warn' : 'ok'
    const tip = status === 'ok'
      ? `已挂载 ${servers.length} 个常驻 MCP（~${estimatedTokens} tokens schema 开销）`
      : `挂载了 ${servers.length} 个 MCP Server，工具 schema 常驻占用 ~${estimatedTokens} tokens，建议关闭低频 MCP`
    return {
      id: `mcp:${displayPath}`,
      label,
      category: 'mcp',
      path: displayPath,
      bytes: Buffer.byteLength(raw, 'utf-8'),
      estimatedTokens,
      status,
      tip,
    }
  } catch {
    return null
  }
}

function buildDietRecommendations(items: ContextDietItem[], projectDir: string | null): ContextDietRecommendation[] {
  const recs: ContextDietRecommendation[] = []
  const targetDir = projectDir ?? '.'
  for (const item of items) {
    if (item.category !== 'mcp' && item.status !== 'ok') {
      const saveEst = Math.round(item.estimatedTokens * 0.45)
      recs.push({
        id: `trim-${item.id}`,
        title: `精简 ${item.label}（预计省 ~${saveEst} tokens/轮）`,
        savingEstimateTokens: saveEst,
        actionPrompt: `请对 ${targetDir} 中的 \`${item.path}\` 进行 Context Diet 瘦身：保留不可违背的红线与验证命令，将详细示例迁移至按需文档或 skill，目标压缩体积 40% 以上且不丢失契约约束。`,
      })
    } else if (item.category === 'mcp' && item.status !== 'ok') {
      const saveEst = Math.round(item.estimatedTokens * 0.4)
      recs.push({
        id: `mcp-${item.id}`,
        title: `收敛冗余 MCP 工具 Schema（预计省 ~${saveEst} tokens/轮）`,
        savingEstimateTokens: saveEst,
        actionPrompt: `请审计 \`${item.path}\` 中常驻 MCP Server 列表，列出近 14 天未使用的工具建议禁用或延迟加载，以降低每轮对话系统上下文占用。`,
      })
    }
  }
  return recs.slice(0, 6)
}

/**
 * 分析当前工作区与全局宿主配置造成的静态上下文 Token 占用与瘦身机会（纯只读、零密钥暴露）。
 */
export function analyzeContextDiet(options: {
  projectDir?: string | null
  scaleDir?: string
  homeDir?: string
  savedTokens7d?: number
  cacheSavedTokens7d?: number
} = {}): ContextDietReport {
  const home = resolve(options.homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
  const absProject = options.projectDir?.trim() ? resolve(options.projectDir.trim()) : null
  const scaleRoot = absProject ? join(absProject, options.scaleDir ?? '.scale') : null
  const items: ContextDietItem[] = []

  if (absProject && existsSync(absProject)) {
    for (const file of PROJECT_RULE_FILES) {
      const found = inspectTextFile(join(absProject, file), file, file, 'project-rules')
      if (found) items.push(found)
    }
    items.push(...scanRuleDirectory(join(absProject, '.agents', 'rules'), absProject, 'project-rules'))
    if (scaleRoot) {
      items.push(...scanSkillMarkdowns(join(scaleRoot, 'skills'), absProject))
    }
    const projMcp = scanMcpConfigItem(join(absProject, '.mcp.json'), '.mcp.json', '项目 .mcp.json')
    if (projMcp) items.push(projMcp)
    const agentsMcp = scanMcpConfigItem(join(absProject, '.agents', 'mcp_config.json'), '.agents/mcp_config.json', '项目 .agents/mcp_config.json')
    if (agentsMcp) items.push(agentsMcp)
  }

  const globalLocal = inspectTextFile(
    join(home, '.scale', 'custom-standards', 'rules.local.md'),
    '~/.scale/custom-standards/rules.local.md',
    '全局自定义规则 rules.local.md',
    'global-rules',
  )
  if (globalLocal) items.push(globalLocal)

  const agyMcp = scanMcpConfigItem(
    join(home, '.gemini', 'antigravity', 'mcp_config.json'),
    '~/.gemini/antigravity/mcp_config.json',
    'Antigravity 全局 MCP 配置',
  )
  if (agyMcp) items.push(agyMcp)

  items.sort((a, b) => b.estimatedTokens - a.estimatedTokens)
  const estimatedStaticTokens = items.reduce((sum, item) => sum + item.estimatedTokens, 0)
  const grade: ContextDietGrade = estimatedStaticTokens < 4500 ? 'lean' : estimatedStaticTokens <= 11000 ? 'moderate' : 'bloated'

  return {
    generatedAt: new Date().toISOString(),
    grade,
    estimatedStaticTokens,
    savedTokens7d: options.savedTokens7d ?? 0,
    cacheSavedTokens7d: options.cacheSavedTokens7d ?? 0,
    totalFilesScanned: items.length,
    items: items.slice(0, 20),
    recommendations: buildDietRecommendations(items, absProject),
  }
}
