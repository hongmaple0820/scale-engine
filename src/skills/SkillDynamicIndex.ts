// SCALE Engine — Dynamic Bilingual Installed-Skills Search Index
// Indexes ALL enabled local skills across project/universal/agent/plugin roots
// using lightweight progressive-disclosure metadata + Okapi BM25 (ASCII + CJK bigrams)
// + empirical outcome boost from SkillOutcomeStore.

import { resolve } from 'node:path'
import { scanUnifiedSkills } from './SkillHubManager.js'
import { computeSkillOutcomeStats } from './SkillOutcomeStore.js'
import type { SkillRootScope, UnifiedInstalledSkill } from '../shared/skillHubTypes.js'

export interface DynamicSkillMatch {
  skill: UnifiedInstalledSkill
  score: number
  lexicalScore: number
  domainScore: number
  outcomeBoost: number
  matchedTerms: string[]
}

export interface SearchInstalledSkillsOptions {
  task: string
  files?: string[]
  services?: string[]
  phase?: string
  projectDir?: string
  scaleDir?: string
  homeDir?: string
  topK?: number
  installedSkills?: UnifiedInstalledSkill[]
}

const CJK_RUN_RE = /[\u4e00-\u9fff]+/g
const ASCII_TOKEN_RE = /[a-z0-9][a-z0-9_-]*/gi

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'your', 'when', 'use', 'can', 'will',
  'are', 'not', 'but', 'all', 'any', 'have', 'has', 'our', 'you', 'how', 'one', 'two', 'new', 'via',
  '一个', '这个', '那个', '我们', '进行', '使用', '支持', '以及', '需要', '可以', '完成', '当前',
])

const FILE_EXT_AFFINITY: Array<{ pattern: RegExp; terms: string[] }> = [
  { pattern: /\.(tsx|jsx|vue|svelte|css|scss|html)$/i, terms: ['frontend', 'ui', 'ux', 'design', 'responsive', '前端', '界面'] },
  { pattern: /\.(spec|test)\.(ts|tsx|js|jsx|mjs)$/i, terms: ['test', 'testing', 'e2e', 'playwright', '测试', '验证'] },
  { pattern: /\.(yml|yaml|toml)$/i, terms: ['ci', 'workflow', 'release', 'deploy', '发版', '部署'] },
  { pattern: /(?:^|\/)(docs|site)\//i, terms: ['docs', 'documentation', 'site', 'readme', '开源', '官网', '文档'] },
  { pattern: /(?:^|\/)(api|server|controllers?|services?|routes?)\//i, terms: ['backend', 'api', 'server', 'security', '后端', '接口'] },
]

export function tokenizeBilingual(input: string): string[] {
  const tokens: string[] = []
  const text = (input || '').toLowerCase()

  const asciiMatches = text.match(ASCII_TOKEN_RE) ?? []
  for (const raw of asciiMatches) {
    if (raw.length >= 2 && !STOP_WORDS.has(raw)) {
      tokens.push(raw)
      if (raw.includes('-') || raw.includes('_')) {
        for (const part of raw.split(/[-_]+/)) {
          if (part.length >= 2 && !STOP_WORDS.has(part)) tokens.push(part)
        }
      }
    }
  }

  const cjkRuns = text.match(CJK_RUN_RE) ?? []
  for (const run of cjkRuns) {
    if (run.length === 1) continue
    if (run.length === 2 && !STOP_WORDS.has(run)) {
      tokens.push(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const bigram = run.slice(i, i + 2)
      if (!STOP_WORDS.has(bigram)) tokens.push(bigram)
    }
  }

  return tokens
}

function scopePriority(scope: SkillRootScope): number {
  if (scope === 'project') return 0
  if (scope === 'universal') return 1
  if (scope === 'agent') return 2
  return 3
}

function deduplicateEnabledSkills(skills: UnifiedInstalledSkill[]): UnifiedInstalledSkill[] {
  const bySlug = new Map<string, UnifiedInstalledSkill>()
  for (const skill of skills) {
    if (!skill.enabled) continue
    const key = skill.slug.toLowerCase()
    const existing = bySlug.get(key)
    if (!existing || scopePriority(skill.scope) < scopePriority(existing.scope)) {
      bySlug.set(key, skill)
    }
  }
  return Array.from(bySlug.values())
}

interface IndexedDoc {
  skill: UnifiedInstalledSkill
  termFreq: Map<string, number>
  docLen: number
}

function buildWeightedTermFreq(skill: UnifiedInstalledSkill): { termFreq: Map<string, number>; docLen: number } {
  const freq = new Map<string, number>()
  const addWeighted = (text: string, weight: number) => {
    for (const token of tokenizeBilingual(text)) {
      freq.set(token, (freq.get(token) ?? 0) + weight)
    }
  }
  addWeighted(`${skill.slug} ${skill.name}`, 3)
  addWeighted(`${skill.domain ?? ''} ${skill.tags.join(' ')}`, 2)
  addWeighted(skill.description, 1)

  let docLen = 0
  for (const count of freq.values()) docLen += count
  return { termFreq: freq, docLen: Math.max(1, docLen) }
}

function expandQueryTerms(options: SearchInstalledSkillsOptions): { queryTerms: string[]; affinityTerms: Set<string> } {
  const rawQuery = [options.task, options.phase ?? '', ...(options.services ?? [])].join(' ')
  const queryTerms = tokenizeBilingual(rawQuery)
  const affinityTerms = new Set<string>()
  for (const file of options.files ?? []) {
    for (const rule of FILE_EXT_AFFINITY) {
      if (rule.pattern.test(file)) {
        for (const t of rule.terms) affinityTerms.add(t)
      }
    }
  }
  return { queryTerms: Array.from(new Set(queryTerms)), affinityTerms }
}

export function searchInstalledSkills(options: SearchInstalledSkillsOptions): {
  matches: DynamicSkillMatch[]
  totalCandidatesScanned: number
} {
  const rawSkills = options.installedSkills ?? scanUnifiedSkills({
    projectDir: options.projectDir,
    scaleDir: options.scaleDir,
    homeDir: options.homeDir,
  }).skills
  const deduped = deduplicateEnabledSkills(rawSkills)
  if (deduped.length === 0) {
    return { matches: [], totalCandidatesScanned: 0 }
  }

  const { queryTerms, affinityTerms } = expandQueryTerms(options)
  if (queryTerms.length === 0 && affinityTerms.size === 0) {
    return { matches: [], totalCandidatesScanned: deduped.length }
  }

  const docs: IndexedDoc[] = deduped.map(skill => {
    const { termFreq, docLen } = buildWeightedTermFreq(skill)
    return { skill, termFreq, docLen }
  })

  const docCount = docs.length
  const avgDocLen = docs.reduce((sum, d) => sum + d.docLen, 0) / Math.max(1, docCount)
  const df = new Map<string, number>()
  const allTerms = Array.from(new Set([...queryTerms, ...affinityTerms]))
  for (const term of allTerms) {
    let count = 0
    for (const doc of docs) {
      if ((doc.termFreq.get(term) ?? 0) > 0) count += 1
    }
    if (count > 0) df.set(term, count)
  }

  const scaleAbs = options.projectDir
    ? resolve(options.projectDir, options.scaleDir ?? '.scale')
    : undefined
  const outcomeStats = scaleAbs ? computeSkillOutcomeStats(scaleAbs) : null

  const k1 = 1.2
  const b = 0.75
  const scored: DynamicSkillMatch[] = []

  for (const doc of docs) {
    let bm25 = 0
    let affinityHits = 0
    const matchedTerms: string[] = []

    for (const term of queryTerms) {
      const tf = doc.termFreq.get(term) ?? 0
      if (tf <= 0) continue
      const docFreq = df.get(term) ?? 0
      const idf = Math.log(1 + (docCount - docFreq + 0.5) / (docFreq + 0.5))
      const denom = tf + k1 * (1 - b + b * (doc.docLen / avgDocLen))
      bm25 += idf * ((tf * (k1 + 1)) / denom)
      matchedTerms.push(term)
    }

    for (const term of affinityTerms) {
      if ((doc.termFreq.get(term) ?? 0) > 0) {
        affinityHits += 1
        if (!matchedTerms.includes(term)) matchedTerms.push(term)
      }
    }

    if (bm25 <= 0 && affinityHits <= 0) continue

    const lexicalScore = Number(Math.min(1, bm25 / Math.max(4, queryTerms.length * 1.1)).toFixed(4))
    const domainScore = Number(Math.min(0.4, affinityHits * 0.12 + (doc.skill.scope === 'project' ? 0.08 : 0)).toFixed(4))
    const outcomeBoost = outcomeStats?.bySkillId.get(doc.skill.slug)?.outcomeBoost ?? 0
    const score = Number(Math.max(0, lexicalScore + domainScore + outcomeBoost).toFixed(4))

    scored.push({
      skill: doc.skill,
      score,
      lexicalScore,
      domainScore,
      outcomeBoost,
      matchedTerms: matchedTerms.slice(0, 8),
    })
  }

  scored.sort((a, b) => b.score - a.score || b.lexicalScore - a.lexicalScore || a.skill.slug.localeCompare(b.skill.slug))
  const topK = Math.max(1, Math.min(50, options.topK ?? 10))
  return {
    matches: scored.slice(0, topK),
    totalCandidatesScanned: deduped.length,
  }
}
