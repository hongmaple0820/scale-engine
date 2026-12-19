// SCALE Engine — Skill Distillation, Self-Evolution, Classification, Merge & Split Engine
// 默认 0-Token 本地确定性运行；受 learning-distillation.json 开关与 Token 预算硬门禁保护。

import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import yaml from 'js-yaml'
import type { Instinct } from '../cortex/InstinctExtractor.js'
import { InstinctStore } from '../cortex/InstinctStore.js'
import { proposeSkillPromotion, sanitizeLocalPaths, writeSkillPromotionBundle } from '../cortex/SkillPromoter.js'
import { computeSkillOutcomeStats } from '../skills/SkillOutcomeStore.js'
import type {
  SkillCategoryAssignment,
  SkillDistillationApplyResult,
  SkillDistillationPlan,
  SkillEvolutionProposal,
  SkillGenerationCandidate,
  SkillMergeProposal,
  SkillSplitPart,
  SkillSplitProposal,
  SkillTaxonomyCategory,
} from '../shared/learningDistillationTypes.js'
import {
  evaluateTokenGate,
  readDailyTokenUsage,
  readLearningDistillationConfig,
} from './LearningDistillationConfig.js'
import { createLearningStore, type LearningEntry } from './SessionLearnings.js'

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'when', 'use', 'this', 'that', 'from', 'into',
  'your', 'should', 'must', 'have', 'will', 'not', 'are', 'was', 'were', 'can',
  'all', 'any', 'run', 'check', 'using', 'before', 'after', 'only', 'also',
  'how', 'what', 'why', 'where', 'which', 'skill', 'rules', 'rule', 'guide',
])

const TAXONOMY_KEYWORDS: Record<Exclude<SkillTaxonomyCategory, 'general'>, string[]> = {
  architecture: ['arch', 'architecture', 'design', 'module', 'boundary', 'ddd', 'microservice', 'monorepo', 'refactor', '架构', '重构', '解耦', '模块化', '分层'],
  'frontend-ui': ['react', 'vue', 'preact', 'css', 'html', 'ui', 'ux', 'frontend', 'tailwind', 'canvas', 'svg', 'component', 'layout', '前端', '界面', '组件', '样式', '布局', '交互'],
  'backend-api': ['api', 'rest', 'graphql', 'http', 'server', 'backend', 'hono', 'express', 'spring', 'route', 'controller', 'service', '接口', '后端', '服务', '路由', '鉴权'],
  'testing-qa': ['test', 'vitest', 'jest', 'playwright', 'e2e', 'qa', 'assert', 'coverage', 'mock', 'fixture', 'bug', 'debug', '测试', '断言', '覆盖率', '回归', '排障', '验收'],
  'security-governance': ['security', 'secret', 'token', 'vuln', 'shield', 'gate', 'policy', 'audit', 'governance', 'compliance', 'permission', 'auth', '安全', '门禁', '拦截', '治理', '审计', '合规', '权限', '脱敏'],
  'devops-release': ['deploy', 'ci', 'cd', 'release', 'docker', 'build', 'publish', 'npm', 'github', 'cloudflare', 'pages', 'git', 'version', '发布', '部署', '构建', '打包', '流水线', '容器', '版本'],
  'prompt-workflow': ['prompt', 'template', 'workflow', 'agent', 'swarm', 'orchestr', 'skill', 'pstack', 'align', 'sharpen', '提示词', '工作流', '编排', '智能体', '协同', '模板'],
  'data-memory': ['memory', 'memloom', 'db', 'sql', 'sqlite', 'postgres', 'vector', 'bm25', 'cache', 'index', 'schema', 'migration', '记忆', '数据库', '向量', '缓存', '检索', '索引', '迁移'],
  'content-media': ['media', 'video', 'audio', 'image', 'ffmpeg', 'wechat', 'article', 'editorial', 'comfyui', 'storyboard', 'render', '视频', '音频', '生图', '公众号', '文章', '分镜', '自媒体', '创作'],
}

interface LocalSkillRecord {
  slug: string
  name: string
  description: string
  version: string
  tags: string[]
  dir: string
  skillMdPath: string
  rawContent: string
  body: string
  lineCount: number
  sourceRoot: 'distilled' | 'project'
}

export interface PlanSkillDistillationOptions {
  homeDir?: string
  projectDir: string
  scaleDir?: string
  forcePreview?: boolean
}

export interface ApplySkillDistillationOptions extends PlanSkillDistillationOptions {
  plan?: SkillDistillationPlan
  dryRun?: boolean
  includeGenerate?: boolean
  includeEvolve?: boolean
  includeMerge?: boolean
  includeSplit?: boolean
  includeClassify?: boolean
  allowWhenDisabled?: boolean
}

function resolveScaleAbs(projectDir: string, scaleDir?: string): string {
  const dir = scaleDir?.trim() || '.scale'
  return isAbsolute(dir) ? dir : join(resolve(projectDir), dir)
}

/** 提取中英文混合归一化词项（英文词 + CJK 2-gram），用于零依赖相似度计算。 */
export function extractNormalizedTokens(text: string): Set<string> {
  const tokens = new Set<string>()
  const normalized = sanitizeLocalPaths(text).toLowerCase()
  const latinMatches = normalized.match(/[a-z0-9]{2,}/g) ?? []
  for (const word of latinMatches) {
    if (!STOP_WORDS.has(word)) tokens.add(word)
  }
  const cjkRuns = normalized.match(/[\u4e00-\u9fff]{2,}/g) ?? []
  for (const run of cjkRuns) {
    if (run.length === 2) {
      tokens.add(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.add(run.slice(i, i + 2))
    }
  }
  return tokens
}

/** 计算两段文本的混合 Jaccard + Sorensen-Dice 词法相似度（0-1）。 */
export function computeTextSimilarity(a: string, b: string): number {
  const setA = extractNormalizedTokens(a)
  const setB = extractNormalizedTokens(b)
  if (setA.size === 0 || setB.size === 0) return 0
  let intersection = 0
  const smaller = setA.size <= setB.size ? setA : setB
  const larger = setA.size <= setB.size ? setB : setA
  for (const token of smaller) {
    if (larger.has(token)) intersection += 1
  }
  if (intersection === 0) return 0
  const jaccard = intersection / (setA.size + setB.size - intersection)
  const dice = (2 * intersection) / (setA.size + setB.size)
  return Number(((jaccard + dice) / 2).toFixed(4))
}

/** 基于中英文加权词典自动将 Skill 归入十大领域。 */
export function classifySkillTaxonomy(input: {
  name: string
  description: string
  body?: string
  tags?: string[]
}): { category: SkillTaxonomyCategory; confidence: number; suggestedTags: string[] } {
  const weightedText = [
    input.name,
    input.name,
    (input.tags ?? []).join(' '),
    (input.tags ?? []).join(' '),
    input.description,
    (input.body ?? '').slice(0, 1200),
  ].join(' ').toLowerCase()

  let bestCategory: SkillTaxonomyCategory = 'general'
  let bestScore = 0
  let totalScore = 0
  const matchedTags = new Set<string>(input.tags ?? [])

  for (const [category, keywords] of Object.entries(TAXONOMY_KEYWORDS) as Array<[Exclude<SkillTaxonomyCategory, 'general'>, string[]]>) {
    let score = 0
    for (const kw of keywords) {
      if (weightedText.includes(kw)) {
        score += kw.length >= 4 ? 2 : 1
        if (matchedTags.size < 6) matchedTags.add(kw)
      }
    }
    totalScore += score
    if (score > bestScore) {
      bestScore = score
      bestCategory = category
    }
  }

  const confidence = totalScore === 0
    ? 0.35
    : Number(Math.min(0.98, Math.max(0.45, bestScore / Math.max(bestScore, totalScore * 0.6))).toFixed(2))
  matchedTags.add(bestCategory)

  return {
    category: bestScore > 0 ? bestCategory : 'general',
    confidence,
    suggestedTags: Array.from(matchedTags).slice(0, 6),
  }
}

function parseSkillHeader(raw: string, fallbackSlug: string): {
  name: string
  description: string
  version: string
  tags: string[]
  body: string
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw.trim())
  if (!match) {
    return { name: fallbackSlug, description: '', version: '0.1.0', tags: [], body: raw }
  }
  const body = match[2] ?? ''
  try {
    const parsed = yaml.load(match[1] ?? '') as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') {
      return { name: fallbackSlug, description: '', version: '0.1.0', tags: [], body }
    }
    const meta = (parsed.metadata && typeof parsed.metadata === 'object' ? parsed.metadata : {}) as Record<string, unknown>
    const rawVersion = meta.version ?? parsed.version ?? '0.1.0'
    const rawTags = Array.isArray(parsed.tags)
      ? parsed.tags
      : Array.isArray(meta.tags)
        ? meta.tags
        : []
    return {
      name: String(parsed.name ?? fallbackSlug).trim() || fallbackSlug,
      description: String(parsed.description ?? '').trim(),
      version: String(rawVersion).replace(/^"|"$/g, '').trim() || '0.1.0',
      tags: rawTags.map(String).map(s => s.trim()).filter(Boolean),
      body,
    }
  } catch {
    return { name: fallbackSlug, description: '', version: '0.1.0', tags: [], body }
  }
}

function loadLocalSkills(projectDir: string, scaleAbs: string, outDirRel: string): LocalSkillRecord[] {
  const roots: Array<{ dir: string; sourceRoot: 'distilled' | 'project' }> = [
    { dir: resolve(projectDir, outDirRel), sourceRoot: 'distilled' },
    { dir: join(scaleAbs, 'skills'), sourceRoot: 'project' },
  ]
  const seenDirs = new Set<string>()
  const records: LocalSkillRecord[] = []

  for (const root of roots) {
    if (!existsSync(root.dir) || !statSync(root.dir).isDirectory()) continue
    const entries = readdirSync(root.dir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const skillDir = join(root.dir, entry.name)
      const norm = skillDir.toLowerCase()
      if (seenDirs.has(norm)) continue
      const skillMdPath = join(skillDir, 'SKILL.md')
      if (!existsSync(skillMdPath)) continue
      seenDirs.add(norm)
      const rawContent = readFileSync(skillMdPath, 'utf-8')
      const header = parseSkillHeader(rawContent, entry.name)
      records.push({
        slug: entry.name,
        name: header.name,
        description: header.description,
        version: header.version,
        tags: header.tags,
        dir: skillDir,
        skillMdPath,
        rawContent,
        body: header.body,
        lineCount: rawContent.split(/\r?\n/).length,
        sourceRoot: root.sourceRoot,
      })
    }
  }
  return records.sort((a, b) => a.slug.localeCompare(b.slug))
}

function bumpMinorVersion(version: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(.*)$/.exec(version.trim())
  if (!match) return '0.2.0'
  return `${match[1]}.${Number(match[2]) + 1}.0${match[4] ?? ''}`
}

function updateFrontmatterVersion(raw: string, nextVersion: string): string {
  if (/^\s*version:\s*["']?[^"'\r\n]+["']?/m.test(raw)) {
    return raw.replace(/^(\s*version:\s*)(["']?)[^"'\r\n]+\2/m, `$1"${nextVersion}"`)
  }
  return raw.replace(/^---\r?\n/, `---\nmetadata:\n  version: "${nextVersion}"\n`)
}

function buildSyntheticInstinctsFromLearnings(learnings: LearningEntry[], minObservations: number): Instinct[] {
  const clusters: Array<{ lead: LearningEntry; members: LearningEntry[] }> = []
  for (const entry of learnings) {
    const key = `${entry.title} ${entry.tags.join(' ')}`
    const found = clusters.find(c => computeTextSimilarity(`${c.lead.title} ${c.lead.tags.join(' ')}`, key) >= 0.55)
    if (found) found.members.push(entry)
    else clusters.push({ lead: entry, members: [entry] })
  }
  const results: Instinct[] = []
  for (const cluster of clusters) {
    if (cluster.members.length < minObservations) continue
    const hash = createHash('sha256').update(cluster.lead.title).digest('hex').slice(0, 8)
    const confidence = Number(Math.min(0.95, 0.65 + cluster.members.length * 0.08).toFixed(2))
    results.push({
      id: `learning-${hash}`,
      trigger: sanitizeLocalPaths(cluster.lead.title),
      confidence,
      domain: cluster.lead.category === 'failure' ? 'testing' : 'general',
      source: 'session-learnings',
      scope: 'project',
      action: cluster.members
        .slice(0, 5)
        .map(m => `- ${sanitizeLocalPaths(m.detail).trim()}`)
        .join('\n'),
      evidence: cluster.members.map(m => `[${m.ts}] ${sanitizeLocalPaths(m.title)}`),
      observations: cluster.members.length,
      createdAt: cluster.lead.ts,
      updatedAt: cluster.members[cluster.members.length - 1]?.ts ?? cluster.lead.ts,
      appliedCount: 0,
      hitRate: 0,
    })
  }
  return results
}

function buildEvolutionProposal(
  skill: LocalSkillRecord,
  matchedInstincts: Instinct[],
  similarity: number,
  failureRate?: number,
): SkillEvolutionProposal {
  const nextVersion = bumpMinorVersion(skill.version)
  const bulletLines = matchedInstincts
    .flatMap(inst => sanitizeLocalPaths(inst.action).split(/\r?\n/))
    .map(l => l.trim())
    .filter(l => l && !skill.rawContent.includes(l))
  const uniqueBullets = Array.from(new Set(bulletLines)).slice(0, 8)
  if (failureRate !== undefined && failureRate >= 0.3 && uniqueBullets.length === 0) {
    uniqueBullets.push(`- [护栏增强] 近期实证失败率 ${(failureRate * 100).toFixed(0)}%，执行前请补充前置断言与回滚校验。`)
  }
  const patchLines = [
    '',
    `## 进化增补（v${nextVersion}）`,
    '',
    ...(uniqueBullets.length > 0 ? uniqueBullets : [`- 增补观测证据（来源 ${matchedInstincts.map(i => i.id).join(', ')}）。`]),
    '',
  ]
  const patchSection = patchLines.join('\n')
  const updatedSkillMd = `${updateFrontmatterVersion(skill.rawContent.trimEnd(), nextVersion)}\n${patchSection}`
  const evidenceLines = matchedInstincts.flatMap(i => (i.evidence ?? []).map(e => `- ${sanitizeLocalPaths(e)}`))
  const updatedEvidenceMd = [
    `# ${skill.slug} — Evolved Evidence (v${nextVersion})`,
    '',
    ...(evidenceLines.length > 0 ? evidenceLines : ['- Triggered by outcome failure-rate guardrail.']),
    '',
  ].join('\n')
  const reasonParts: string[] = []
  if (matchedInstincts.length > 0) reasonParts.push(`命中 ${matchedInstincts.length} 条高置信本能/学习`)
  if (failureRate !== undefined && failureRate >= 0.3) reasonParts.push(`实证失败率 ${(failureRate * 100).toFixed(0)}%`)

  return {
    slug: skill.slug,
    dir: skill.dir,
    skillMdPath: skill.skillMdPath,
    currentVersion: skill.version,
    nextVersion,
    similarity,
    reason: reasonParts.join('，') || '增量证据演化',
    sourceIds: matchedInstincts.map(i => i.id),
    patchSection,
    updatedSkillMd,
    updatedEvidenceMd,
    ...(failureRate !== undefined ? { failureRate } : {}),
  }
}

function buildMergeProposals(skills: LocalSkillRecord[], threshold: number): SkillMergeProposal[] {
  const parent = skills.map((_, i) => i)
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x]!)))
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }
  const pairScores = new Map<string, number>()

  for (let i = 0; i < skills.length; i += 1) {
    for (let j = i + 1; j < skills.length; j += 1) {
      const a = skills[i]!
      const b = skills[j]!
      const sim = computeTextSimilarity(
        `${a.name} ${a.description} ${a.tags.join(' ')} ${a.body.slice(0, 600)}`,
        `${b.name} ${b.description} ${b.tags.join(' ')} ${b.body.slice(0, 600)}`,
      )
      if (sim >= threshold) {
        union(i, j)
        pairScores.set(`${i}:${j}`, sim)
      }
    }
  }

  const groups = new Map<number, LocalSkillRecord[]>()
  for (let i = 0; i < skills.length; i += 1) {
    const root = find(i)
    const list = groups.get(root) ?? []
    list.push(skills[i]!)
    groups.set(root, list)
  }

  const proposals: SkillMergeProposal[] = []
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const sorted = [...group].sort((a, b) => b.lineCount - a.lineCount)
    const lead = sorted[0]!
    let maxSim = threshold
    for (const [key, val] of pairScores.entries()) {
      const [ia, ib] = key.split(':').map(Number)
      if (group.includes(skills[ia!]!) && group.includes(skills[ib!]!)) {
        maxSim = Math.max(maxSim, val)
      }
    }
    const mergedTags = Array.from(new Set(group.flatMap(g => g.tags))).slice(0, 8)
    const taxonomy = classifySkillTaxonomy({
      name: lead.name,
      description: group.map(g => g.description).join(' '),
      body: group.map(g => g.body).join('\n'),
      tags: mergedTags,
    })
    const ruleLines = Array.from(new Set(
      group
        .flatMap(g => g.body.split(/\r?\n/))
        .map(line => line.trim())
        .filter(line => line.startsWith('- ') || line.startsWith('* ') || /^\d+\.\s/.test(line)),
    ))
    const targetSlug = lead.slug.endsWith('-merged') ? lead.slug : `${lead.slug}-merged`
    const desc = sanitizeLocalPaths(group.map(g => g.description).filter(Boolean).join(' / ')).slice(0, 400)
    const mergedSkillMd = [
      '---',
      `name: ${targetSlug}`,
      `description: ${JSON.stringify(desc || `Merged procedural skill from ${group.map(g => g.slug).join(', ')}.`)}`,
      'license: SEE LICENSE IN LICENSE',
      'metadata:',
      '  version: "1.0.0"',
      `  category: ${taxonomy.category}`,
      `  mergedFrom: ${JSON.stringify(group.map(g => g.slug))}`,
      '  standard: agentskills.io/v1',
      '---',
      '',
      `# ${targetSlug}`,
      '',
      `由以下相似技能自动去重合并：${group.map(g => `\`${g.slug}\``).join('、')}（相似度 ${maxSim.toFixed(2)}）。`,
      '',
      '## 合并规程',
      '',
      ...(ruleLines.length > 0 ? ruleLines : group.map(g => `### ${g.slug}\n\n${g.body.trim()}`)),
      '',
    ].join('\n')

    proposals.push({
      targetSlug,
      targetCategory: taxonomy.category,
      mergedFrom: group.map(g => g.slug),
      sourceDirs: group.map(g => g.dir),
      similarity: maxSim,
      reason: `词法相似度 ${maxSim.toFixed(2)} >= 合并阈值 ${threshold}`,
      mergedSkillMd,
      mergedTags: taxonomy.suggestedTags,
    })
  }
  return proposals
}

function splitMarkdownIntoSections(body: string): Array<{ title: string; content: string }> {
  const lines = body.split(/\r?\n/)
  const sections: Array<{ title: string; content: string }> = []
  let currentTitle = 'overview'
  let buffer: string[] = []
  for (const line of lines) {
    const heading = /^##\s+(.+)$/.exec(line)
    if (heading) {
      if (buffer.join('\n').trim()) {
        sections.push({ title: currentTitle, content: buffer.join('\n').trim() })
      }
      currentTitle = heading[1]!.trim()
      buffer = [line]
    } else {
      buffer.push(line)
    }
  }
  if (buffer.join('\n').trim()) {
    sections.push({ title: currentTitle, content: buffer.join('\n').trim() })
  }
  return sections.filter(s => s.content.length > 0)
}

function slugifyPart(title: string, idx: number): string {
  const latin = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 18)
  if (latin.length >= 2) return latin
  return `part-${idx + 1}`
}

function buildSplitProposals(skills: LocalSkillRecord[], maxLinesBeforeSplit: number): SkillSplitProposal[] {
  const proposals: SkillSplitProposal[] = []
  for (const skill of skills) {
    if (skill.lineCount < maxLinesBeforeSplit) continue
    const sections = splitMarkdownIntoSections(skill.body).filter(s => s.title !== 'overview')
    if (sections.length < 2) continue
    const chosen = sections.slice(0, 4)
    const parts: SkillSplitPart[] = chosen.map((sec, idx) => {
      const partSlug = `${skill.slug}-${slugifyPart(sec.title, idx)}`
      const md = [
        '---',
        `name: ${partSlug}`,
        `description: ${JSON.stringify(`Split sub-skill from ${skill.slug}: ${sec.title}`.slice(0, 300))}`,
        'license: SEE LICENSE IN LICENSE',
        'metadata:',
        '  version: "0.1.0"',
        `  splitFrom: ${skill.slug}`,
        '  standard: agentskills.io/v1',
        '---',
        '',
        `# ${partSlug}`,
        '',
        sec.content,
        '',
      ].join('\n')
      return {
        slug: partSlug,
        title: sec.title,
        lineCount: md.split(/\r?\n/).length,
        skillMd: md,
      }
    })
    const indexSkillMd = [
      '---',
      `name: ${skill.slug}`,
      `description: ${JSON.stringify(`${skill.description || skill.slug} (router index for split sub-skills)`.slice(0, 400))}`,
      'license: SEE LICENSE IN LICENSE',
      'metadata:',
      `  version: "${bumpMinorVersion(skill.version)}"`,
      '  splitRouter: true',
      '  standard: agentskills.io/v1',
      '---',
      '',
      `# ${skill.slug} (索引路由)`,
      '',
      `原技能共 ${skill.lineCount} 行，已按独立职责拆分为以下子技能：`,
      '',
      ...parts.map(p => `- \`${p.slug}\` — ${p.title} (${p.lineCount} 行)`),
      '',
    ].join('\n')

    proposals.push({
      sourceSlug: skill.slug,
      sourceDir: skill.dir,
      lineCount: skill.lineCount,
      reason: `行数 ${skill.lineCount} >= 阈值 ${maxLinesBeforeSplit} 且包含 ${sections.length} 个独立章节`,
      indexSkillMd,
      parts,
    })
  }
  return proposals
}

function backupDirToTrash(sourceDir: string, trashRoot: string, slug: string): string {
  mkdirSync(trashRoot, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = join(trashRoot, `${stamp}-${slug}`)
  cpSync(sourceDir, backupPath, { recursive: true })
  return backupPath
}

function writeSkillFolder(rootDir: string, slug: string, skillMd: string, evidenceMd?: string): string {
  const targetDir = join(rootDir, slug)
  mkdirSync(targetDir, { recursive: true })
  writeFileSync(join(targetDir, 'SKILL.md'), skillMd, 'utf-8')
  if (evidenceMd) {
    mkdirSync(join(targetDir, 'references'), { recursive: true })
    writeFileSync(join(targetDir, 'references', 'evidence.md'), evidenceMd, 'utf-8')
  }
  return targetDir
}

/** 预演 Skills 自动生成、自进化、分类、相似合并与过大划分方案（默认 0-Token 本地运行）。 */
export function planSkillDistillation(options: PlanSkillDistillationOptions): SkillDistillationPlan {
  const projectDir = resolve(options.projectDir)
  const scaleAbs = resolveScaleAbs(projectDir, options.scaleDir)
  const config = readLearningDistillationConfig({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const dailyUsage = readDailyTokenUsage({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })
  const tokenGate = evaluateTokenGate(config, 'allowLlmSynthesis', 0, dailyUsage.usedTokens)

  if (!config.skillDistillation.enabled && !options.forcePreview) {
    return {
      generatedAt: new Date().toISOString(),
      enabled: false,
      skippedReason: 'skillDistillation.enabled is false',
      tokenGate,
      scannedSkillsCount: 0,
      scannedInstinctsCount: 0,
      scannedLearningsCount: 0,
      categoryCounts: {},
      assignments: [],
      generations: [],
      evolutions: [],
      merges: [],
      splits: [],
    }
  }

  const sc = config.skillDistillation
  const skills = loadLocalSkills(projectDir, scaleAbs, sc.outDir)
  const instincts = new InstinctStore(join(scaleAbs, 'instincts'), { createDirs: false }).loadAll()
  const learnings = createLearningStore({ storePath: join(scaleAbs, 'learnings') }).search({ limit: 200 })
  const outcomeStats = new Map(computeSkillOutcomeStats(scaleAbs).skills.map(s => [s.skillId, s]))
  const syntheticInstincts = buildSyntheticInstinctsFromLearnings(learnings, sc.minObservations)
  const combinedInstincts = [...instincts, ...syntheticInstincts]

  const assignments: SkillCategoryAssignment[] = skills.map(skill => {
    const cls = classifySkillTaxonomy(skill)
    return {
      slug: skill.slug,
      name: skill.name,
      dir: skill.dir,
      skillMdPath: skill.skillMdPath,
      category: cls.category,
      confidence: cls.confidence,
      suggestedTags: cls.suggestedTags,
      lineCount: skill.lineCount,
      version: skill.version,
    }
  })

  const categoryCounts: Record<string, number> = {}
  for (const a of assignments) {
    categoryCounts[a.category] = (categoryCounts[a.category] ?? 0) + 1
  }

  const generations: SkillGenerationCandidate[] = []
  const matchedBySkill = new Map<string, { skill: LocalSkillRecord; instincts: Instinct[]; maxSim: number }>()

  for (const inst of combinedInstincts) {
    if (inst.confidence < sc.minConfidence || inst.observations < sc.minObservations) continue
    const instText = `${inst.domain} ${inst.trigger} ${inst.action}`
    let bestMatch: { skill: LocalSkillRecord; sim: number } | null = null
    for (const skill of skills) {
      const sim = computeTextSimilarity(instText, `${skill.name} ${skill.description} ${skill.body.slice(0, 600)}`)
      if (sim >= sc.similarityMergeThreshold && (!bestMatch || sim > bestMatch.sim)) {
        bestMatch = { skill, sim }
      }
    }
    if (bestMatch) {
      const prev = matchedBySkill.get(bestMatch.skill.slug) ?? {
        skill: bestMatch.skill,
        instincts: [],
        maxSim: bestMatch.sim,
      }
      prev.instincts.push(inst)
      prev.maxSim = Math.max(prev.maxSim, bestMatch.sim)
      matchedBySkill.set(bestMatch.skill.slug, prev)
      continue
    }
    const proposal = proposeSkillPromotion(inst, { minConfidence: sc.minConfidence, minObservations: sc.minObservations })
    if (!proposal) continue
    const cls = classifySkillTaxonomy({ name: proposal.skillId, description: inst.trigger, body: inst.action })
    generations.push({
      skillId: proposal.skillId,
      sourceIds: [inst.id],
      sourceKind: inst.source === 'session-learnings' ? 'learning' : 'instinct',
      domain: proposal.domain,
      category: cls.category,
      confidence: proposal.confidence,
      observations: proposal.observations,
      triggerSummary: sanitizeLocalPaths(inst.trigger),
      skillMd: proposal.skillMd,
      evidenceMd: proposal.evidenceMd,
      triggersJson: proposal.triggersJson,
    })
  }

  const evolutions: SkillEvolutionProposal[] = []
  for (const entry of matchedBySkill.values()) {
    const stat = outcomeStats.get(entry.skill.slug)
    const failCount = stat ? Math.max(0, stat.runs - stat.successes) : 0
    const failRate = stat && stat.runs > 0 ? failCount / stat.runs : undefined
    evolutions.push(buildEvolutionProposal(entry.skill, entry.instincts, entry.maxSim, failRate))
  }
  for (const skill of skills) {
    if (matchedBySkill.has(skill.slug)) continue
    const stat = outcomeStats.get(skill.slug)
    const failCount = stat ? Math.max(0, stat.runs - stat.successes) : 0
    if (stat && failCount >= 2 && stat.runs > 0 && failCount / stat.runs >= 0.4) {
      evolutions.push(buildEvolutionProposal(skill, [], 1, failCount / stat.runs))
    }
  }

  const merges = buildMergeProposals(skills, sc.similarityMergeThreshold)
  const splits = buildSplitProposals(skills, sc.maxLinesBeforeSplit)

  return {
    generatedAt: new Date().toISOString(),
    enabled: config.skillDistillation.enabled,
    tokenGate,
    scannedSkillsCount: skills.length,
    scannedInstinctsCount: instincts.length,
    scannedLearningsCount: learnings.length,
    categoryCounts,
    assignments,
    generations,
    evolutions,
    merges,
    splits,
  }
}

/** 执行 Skills 沉淀方案（先备份到 .trash 再修改，确保可回滚；默认受开关门禁保护）。 */
export function applySkillDistillation(options: ApplySkillDistillationOptions): SkillDistillationApplyResult {
  const projectDir = resolve(options.projectDir)
  const scaleAbs = resolveScaleAbs(projectDir, options.scaleDir)
  const config = readLearningDistillationConfig({ homeDir: options.homeDir, projectDir, scaleDir: options.scaleDir })

  if (!config.skillDistillation.enabled && !options.allowWhenDisabled) {
    return {
      ok: false,
      dryRun: Boolean(options.dryRun),
      blockedReason: 'skillDistillation.enabled is false; enable it before applying changes.',
      generated: [],
      evolved: [],
      merged: [],
      split: [],
      backedUpDirs: [],
      tokensUsed: 0,
    }
  }

  const plan = options.plan ?? planSkillDistillation({ ...options, forcePreview: true })
  const outRoot = resolve(projectDir, config.skillDistillation.outDir)
  const trashRoot = join(outRoot, '.trash')
  const dryRun = Boolean(options.dryRun)
  const doGen = options.includeGenerate !== false
  const doEvo = options.includeEvolve !== false
  const doMerge = options.includeMerge !== false
  const doSplit = options.includeSplit !== false
  const doClassify = options.includeClassify !== false

  const generated: string[] = []
  const evolved: string[] = []
  const merged: string[] = []
  const split: string[] = []
  const backedUpDirs: string[] = []

  if (doGen) {
    for (const cand of plan.generations) {
      if (!dryRun) {
        writeSkillPromotionBundle({
          skillId: cand.skillId,
          instinctId: cand.sourceIds[0] ?? cand.skillId,
          domain: cand.domain,
          confidence: cand.confidence,
          observations: cand.observations,
          skillMd: cand.skillMd,
          evidenceMd: cand.evidenceMd,
          triggersJson: cand.triggersJson,
        }, outRoot, { overwrite: false })
      }
      generated.push(cand.skillId)
    }
  }

  if (doEvo) {
    for (const evo of plan.evolutions) {
      if (!dryRun && existsSync(evo.dir)) {
        backedUpDirs.push(backupDirToTrash(evo.dir, trashRoot, evo.slug))
        writeFileSync(evo.skillMdPath, evo.updatedSkillMd, 'utf-8')
        mkdirSync(join(evo.dir, 'references'), { recursive: true })
        writeFileSync(join(evo.dir, 'references', 'evidence.md'), evo.updatedEvidenceMd, 'utf-8')
      }
      evolved.push(evo.slug)
    }
  }

  if (doMerge) {
    for (const merge of plan.merges) {
      if (!dryRun) {
        writeSkillFolder(outRoot, merge.targetSlug, merge.mergedSkillMd)
        for (let i = 0; i < merge.sourceDirs.length; i += 1) {
          const srcDir = merge.sourceDirs[i]!
          const srcSlug = merge.mergedFrom[i] ?? 'merged-src'
          if (srcDir !== join(outRoot, merge.targetSlug) && existsSync(srcDir)) {
            backedUpDirs.push(backupDirToTrash(srcDir, trashRoot, srcSlug))
            rmSync(srcDir, { recursive: true, force: true })
          }
        }
      }
      merged.push(merge.targetSlug)
    }
  }

  if (doSplit) {
    for (const sp of plan.splits) {
      if (!dryRun && existsSync(sp.sourceDir)) {
        backedUpDirs.push(backupDirToTrash(sp.sourceDir, trashRoot, sp.sourceSlug))
        writeFileSync(join(sp.sourceDir, 'SKILL.md'), sp.indexSkillMd, 'utf-8')
        for (const part of sp.parts) {
          writeSkillFolder(outRoot, part.slug, part.skillMd)
        }
      }
      split.push(sp.sourceSlug)
    }
  }

  let taxonomyIndexPath: string | undefined
  if (doClassify && !dryRun) {
    mkdirSync(outRoot, { recursive: true })
    taxonomyIndexPath = join(outRoot, 'taxonomy-index.json')
    writeFileSync(taxonomyIndexPath, `${JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      categoryCounts: plan.categoryCounts,
      assignments: plan.assignments.map(a => ({
        slug: a.slug,
        category: a.category,
        confidence: a.confidence,
        suggestedTags: a.suggestedTags,
        version: a.version,
        lineCount: a.lineCount,
      })),
      lastApply: { generated, evolved, merged, split },
    }, null, 2)}\n`, 'utf-8')
  }

  return {
    ok: true,
    dryRun,
    generated,
    evolved,
    merged,
    split,
    backedUpDirs,
    taxonomyIndexPath,
    tokensUsed: 0,
  }
}

/** 读取上次 Skills 分类索引（供 Studio 概览面板快速展示）。 */
export function readSkillTaxonomyIndexSummary(projectDir: string, scaleDir?: string): {
  updatedAt?: string
  totalAssignments: number
  categoryCounts: Record<string, number>
} {
  const scaleAbs = resolveScaleAbs(projectDir, scaleDir)
  const indexPath = join(scaleAbs, 'distilled-skills', 'taxonomy-index.json')
  if (!existsSync(indexPath)) return { totalAssignments: 0, categoryCounts: {} }
  try {
    const parsed = JSON.parse(readFileSync(indexPath, 'utf-8')) as {
      updatedAt?: string
      assignments?: unknown[]
      categoryCounts?: Record<string, number>
    }
    return {
      updatedAt: parsed.updatedAt,
      totalAssignments: Array.isArray(parsed.assignments) ? parsed.assignments.length : 0,
      categoryCounts: parsed.categoryCounts && typeof parsed.categoryCounts === 'object' ? parsed.categoryCounts : {},
    }
  } catch {
    return { totalAssignments: 0, categoryCounts: {} }
  }
}
