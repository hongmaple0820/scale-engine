// SCALE Engine — Open Cloud Skill Market Client
// Supports 6 source kinds: maple-official, curated, skills-sh, github, well-known, registry-json.
// Includes disk caching, offline graceful fallback, supply-chain safety audit,
// and atomic multi-platform installation into writable SkillHub roots.

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { WORKFLOW_AGENT_SKILL_CATALOG } from './SkillCatalog.js'
import {
  collectSkillHubRoots,
  invalidateSkillHubCache,
  resolveWritableRootForPlatform,
  sanitizeRelativeCompanionPath,
} from './SkillHubManager.js'
import {
  fetchGitHubWithMirrors,
  fetchSkillsShWithFallback,
  fetchWithTimeout,
  validateMarketUrl,
  type FetchLike,
} from './SkillMarketFetch.js'
import { evaluateSkillInstallSafety, SKILL_REPOSITORY } from './SkillRepository.js'
import { recordSkillInstall } from './SkillLedger.js'
import { finishSkillInstallJob, startSkillInstallJob, updateSkillInstallStage } from './SkillInstallTracker.js'
import { buildSkillsLock } from './SkillsAudit.js'
import { quarantineFiles } from '../security/QuarantineManager.js'
import { scanSkillPackage, type ScannedFileEntry, type SupplyChainScanReport } from '../security/SupplyChainScanner.js'
import { recordTrustedSkill } from '../security/TrustLockStore.js'
import type { SecurityPolicyTier } from '../security/DataGuard.js'
import type {
  SkillInstallStage,
  SkillMarketAuditFinding,
  SkillMarketInstallResult,
  SkillMarketInstallState,
  SkillMarketItem,
  SkillMarketPreview,
  SkillMarketSearchResult,
  SkillMarketSourceEntry,
  SkillMarketSourceError,
  SkillMarketSourceKind,
  UnifiedInstalledSkill,
} from '../shared/skillHubTypes.js'

const MAX_SKILL_MD_BYTES = 256 * 1024
const CACHE_TTL_MS = 30 * 60 * 1000
const STRICT_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const LOCAL_DRIVE_LEAK_RE = /[A-Za-z]:[\\/](?:project|Users)\b/i

const MAPLE_OFFICIAL_CATALOG_URL =
  'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills-catalog.json'

const BUILTIN_SOURCES: readonly SkillMarketSourceEntry[] = [
  {
    id: 'maple-official',
    kind: 'maple-official',
    label: 'Maple Skills 官方精选',
    location: MAPLE_OFFICIAL_CATALOG_URL,
    enabled: true,
    builtin: true,
  },
  {
    id: 'scale-curated',
    kind: 'curated',
    label: 'SCALE 精选技能仓库',
    location: 'builtin://scale-repository',
    enabled: true,
    builtin: true,
  },
  {
    id: 'skills-sh',
    kind: 'skills-sh',
    label: 'skills.sh 开放生态',
    location: 'https://skills.sh/api/index',
    enabled: true,
    builtin: true,
  },
]

const BUNDLED_MAPLE_SKILLS: readonly SkillMarketItem[] = [
  {
    slug: 'maple-dev-playbook',
    title: 'Maple Dev Playbook',
    titleZh: '鸿枫全栈研发与发版手册',
    description: 'End-to-end engineering discipline, Windows safety rules, SemVer release defenses, and Cloudflare/GitHub deployment.',
    descriptionZh: '端到端工程规范、Windows 防坑、SemVer 发版防线与 Cloudflare/GitHub 双端部署。',
    category: 'development',
    domain: 'planning',
    version: '2.3.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/maple-dev-playbook',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/maple-dev-playbook/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['engineering', 'release', 'cloudflare', 'github', 'windows', '发版', '部署'],
    combineWith: ['open-source-release-surface', 'ops-telemetry-and-hygiene'],
  },
  {
    slug: 'open-source-release-surface',
    title: 'Open Source Release Surface',
    titleZh: '开源项目发版与门面审计',
    description: 'R1-R12 open-source docs, bilingual README, static site contract, portable subpackage hygiene, and SHA-256 release verification.',
    descriptionZh: '开源 R1-R12 双语文档、官网契约、便携子包卫生与 SHA-256 发版资产校验。',
    category: 'devops',
    domain: 'deployment',
    version: '1.3.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/open-source-release-surface',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/open-source-release-surface/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['open-source', 'release', 'docs', 'site', 'audit', '开源', '发版', '官网'],
    combineWith: ['maple-dev-playbook', 'fe-design-discipline'],
  },
  {
    slug: 'fe-design-discipline',
    title: 'Frontend Design Discipline',
    titleZh: '企业级前端设计与交互规范',
    description: 'Responsive multi-device UI, skeleton loading, anti-double-click, back-to-top/bottom, XSS/CSRF safety, and visual polish.',
    descriptionZh: '多端自适应、骨架屏、防重复点击、一键置顶置底、前端安全与视觉打磨。',
    category: 'design-ui',
    domain: 'planning',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/fe-design-discipline',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/fe-design-discipline/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['frontend', 'ui', 'ux', 'responsive', 'security', '前端', '骨架屏', '自适应'],
    combineWith: ['impeccable', 'computer-use-and-e2e'],
  },
  {
    slug: 'enterprise-backend-architect',
    title: 'Enterprise Backend Architect',
    titleZh: '企业级后端架构规范',
    description: 'Idempotency, RBAC, SQLi defense, distributed locks/transactions, multi-datasource, observability, and API contracts.',
    descriptionZh: '幂等、RBAC 鉴权、防 SQL 注入、分布式锁/事务、多数据源与接口设计。',
    category: 'development',
    domain: 'execution',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/enterprise-backend-architect',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/enterprise-backend-architect/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['backend', 'api', 'rbac', 'idempotency', 'security', '后端', '幂等', '鉴权'],
    combineWith: ['ops-telemetry-and-hygiene', 'maple-dev-playbook'],
  },
  {
    slug: 'ops-telemetry-and-hygiene',
    title: 'Ops Telemetry & Hygiene',
    titleZh: '运维统计与环境卫生',
    description: 'Web/app analytics, privacy-safe telemetry, log retention, cache cleanup, and CI/runtime hygiene.',
    descriptionZh: '网站/App 数据统计、隐私友好埋点、日志留存、缓存清理与运维卫生。',
    category: 'devops',
    domain: 'verification',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/ops-telemetry-and-hygiene',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/ops-telemetry-and-hygiene/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['ops', 'telemetry', 'analytics', 'cleanup', 'hygiene', '统计', '运维', '清理'],
    combineWith: ['open-source-release-surface', 'maple-dev-playbook'],
  },
  {
    slug: 'agentic-workflow-and-swarm',
    title: 'Agentic Workflow & Swarm',
    titleZh: '多智能体编排与协作规范',
    description: 'Parallel subagent/swarm orchestration, context budget hygiene, writer/reviewer separation, and verification loops.',
    descriptionZh: '并行子代理/Swarm 协作、上下文预算卫生、写审分离与验证闭环。',
    category: 'productivity',
    domain: 'execution',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/agentic-workflow-and-swarm',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/agentic-workflow-and-swarm/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['swarm', 'workflow', 'multi-agent', 'orchestration', '编排', '多智能体'],
    combineWith: ['maple-dev-playbook', 'multi-provider-architect'],
  },
  {
    slug: 'computer-use-and-e2e',
    title: 'Computer Use & E2E Testing',
    titleZh: '桌面控制与端到端自动化测试',
    description: 'Playwright browser E2E, Windows/macOS computer use safety boundaries, visual regression, and zero-flaky waits.',
    descriptionZh: 'Playwright 端到端测试、桌面控制安全边界、视觉回归与去死等策略。',
    category: 'debugging',
    domain: 'verification',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/computer-use-and-e2e',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/computer-use-and-e2e/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['e2e', 'playwright', 'desktop', 'computer-use', '端到端', '测试', '桌面控制'],
    combineWith: ['webapp-testing', 'fe-design-discipline'],
  },
  {
    slug: 'multi-provider-architect',
    title: 'Multi-Provider Architect',
    titleZh: '多模型供应商路由架构',
    description: 'Provider abstraction, fallback chains, quota/cost accounting, caching, and cross-model evaluation.',
    descriptionZh: '多模型供应商抽象、容错降级链、配额成本核算与跨模型评测。',
    category: 'development',
    domain: 'context',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/multi-provider-architect',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/multi-provider-architect/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['llm', 'provider', 'routing', 'fallback', 'cost', '模型', '路由'],
    combineWith: ['agentic-workflow-and-swarm', 'enterprise-backend-architect'],
  },
  {
    slug: 'promo-video-2k',
    title: 'Promo Video 2K',
    titleZh: '2K 宣传视频全流程制作',
    description: 'Product promo video scripting, voiceover sync, motion rendering, and 2K QA gate.',
    descriptionZh: '产品宣传视频脚本、配音对齐、动效渲染与 2K 质检门禁。',
    category: 'content-creation',
    domain: 'execution',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/promo-video-2k',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/promo-video-2k/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['video', 'promo', 'media', '视频', '宣传片'],
    combineWith: ['code-motion-video'],
  },
  {
    slug: 'code-motion-video',
    title: 'Code Motion Video',
    titleZh: '代码驱动动效视频',
    description: 'Deterministic HTML/Canvas/Remotion code-driven product demo animations and motion graphics.',
    descriptionZh: '确定性代码驱动产品演示动效与可视化图形动画制作。',
    category: 'content-creation',
    domain: 'execution',
    version: '1.0.0',
    author: 'hongmaple0820',
    license: 'SEE LICENSE IN LICENSE',
    sourceId: 'maple-official',
    sourceKind: 'maple-official',
    repoOrUrl: 'https://github.com/hongmaple0820/skills/tree/main/packages/agent-skills/skills/code-motion-video',
    skillMdUrl: 'https://raw.githubusercontent.com/hongmaple0820/skills/main/packages/agent-skills/skills/code-motion-video/SKILL.md',
    installCommand: 'npx @hongmaple0820/maple-skills install',
    trust: 'official',
    tags: ['motion', 'animation', 'video', 'remotion', '动效', '视频'],
    combineWith: ['promo-video-2k'],
  },
]

interface SourcesFile {
  version: 1
  disabledBuiltins: string[]
  customSources: SkillMarketSourceEntry[]
}

interface CachePayload {
  fetchedAt: number
  items: SkillMarketItem[]
}

export interface SkillMarketClientOptions {
  homeDir?: string
  fetchImpl?: FetchLike
  allowLocal?: boolean
  timeoutMs?: number
}

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf-8').digest('hex')
}

function slugifyId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

function atomicWriteJson(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

function atomicWriteText(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmpPath, content, 'utf-8')
  renameSync(tmpPath, filePath)
}

function buildCuratedItems(): SkillMarketItem[] {
  const bySlug = new Map<string, SkillMarketItem>()
  for (const entry of SKILL_REPOSITORY) {
    bySlug.set(entry.id, {
      slug: entry.id,
      title: entry.name,
      description: entry.description,
      category: entry.category,
      domain: entry.category,
      license: entry.attribution.license,
      sourceId: 'scale-curated',
      sourceKind: 'curated',
      repoOrUrl: entry.sourceUrl,
      ...(entry.skillMdUrl ? { skillMdUrl: entry.skillMdUrl } : {}),
      installCommand: entry.installCommand,
      trust: entry.trust,
      tags: [entry.category, ...entry.orchestration.requiredEvidence].slice(0, 12),
      combineWith: entry.orchestration.combineWith,
    })
  }
  for (const entry of WORKFLOW_AGENT_SKILL_CATALOG) {
    if (!bySlug.has(entry.id)) {
      bySlug.set(entry.id, {
        slug: entry.id,
        title: entry.name,
        description: entry.description,
        domain: entry.definition.domain,
        sourceId: 'scale-curated',
        sourceKind: 'curated',
        repoOrUrl: entry.source,
        installCommand: entry.installCommand,
        trust: entry.trust,
        tags: [entry.definition.domain],
      })
    }
  }
  return Array.from(bySlug.values())
}

function normalizeRemoteItem(raw: Record<string, unknown>, source: SkillMarketSourceEntry): SkillMarketItem | null {
  const slugCandidate = String(raw.slug ?? raw.id ?? raw.name ?? '').trim()
  const slug = slugifyId(slugCandidate)
  if (!slug || !STRICT_SLUG_RE.test(slug)) return null
  const title = String(raw.title ?? raw.name ?? slug).trim()
  const description = String(raw.description ?? raw.summary ?? '').trim()
  const repoOrUrl = String(raw.repoOrUrl ?? raw.repository ?? raw.sourceUrl ?? raw.url ?? source.location).trim()
  const skillMdUrl = typeof raw.skillMdUrl === 'string' && raw.skillMdUrl.trim()
    ? raw.skillMdUrl.trim()
    : typeof raw.rawUrl === 'string' && raw.rawUrl.trim()
      ? raw.rawUrl.trim()
      : undefined
  const tags = Array.isArray(raw.tags) ? raw.tags.map(String).filter(Boolean).slice(0, 16) : []
  const combineWith = Array.isArray(raw.combineWith) ? raw.combineWith.map(String).filter(Boolean) : undefined
  const trustRaw = String(raw.trust ?? '').toLowerCase()
  const trust: SkillMarketItem['trust'] =
    trustRaw === 'official' || source.kind === 'maple-official'
      ? 'official'
      : trustRaw === 'ecosystem'
        ? 'ecosystem'
        : 'community'

  return {
    slug,
    title,
    titleZh: typeof raw.titleZh === 'string' ? raw.titleZh : undefined,
    description,
    descriptionZh: typeof raw.descriptionZh === 'string' ? raw.descriptionZh : undefined,
    category: typeof raw.category === 'string' ? raw.category : undefined,
    domain: typeof raw.domain === 'string' ? raw.domain : undefined,
    version: typeof raw.version === 'string' ? raw.version : undefined,
    author: typeof raw.author === 'string' ? raw.author : undefined,
    license: typeof raw.license === 'string' ? raw.license : undefined,
    sourceId: source.id,
    sourceKind: source.kind,
    repoOrUrl,
    skillMdUrl,
    installCommand: typeof raw.installCommand === 'string' ? raw.installCommand : undefined,
    sha256: typeof raw.sha256 === 'string' ? raw.sha256 : undefined,
    trust,
    tags,
    combineWith,
  }
}

function extractArrayFromRegistryPayload(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) {
    return payload.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>
    for (const key of ['skills', 'items', 'entries', 'catalog']) {
      const value = obj[key]
      if (Array.isArray(value)) {
        return value.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object')
      }
    }
  }
  return []
}

function githubRepoToTreeAndRaw(location: string): { owner: string; repo: string; ref: string; treeApi: string; rawBase: string } | null {
  const shortMatch = location.trim().match(/^([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)$/)
  if (shortMatch) {
    const [, owner, repo] = shortMatch
    const ref = 'main'
    return {
      owner,
      repo,
      ref,
      treeApi: `https://api.github.com/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`,
      rawBase: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}`,
    }
  }
  const urlMatch = location.trim().match(/^https:\/\/github\.com\/([^/]+)\/([^/#?]+)(?:\/tree\/([^/]+))?/i)
  if (!urlMatch) return null
  const [, owner, repoRaw, refRaw] = urlMatch
  const repo = repoRaw.replace(/\.git$/i, '')
  const ref = refRaw || 'main'
  return {
    owner,
    repo,
    ref,
    treeApi: `https://api.github.com/repos/${owner}/${repo}/git/trees/${ref}?recursive=1`,
    rawBase: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}`,
  }
}

export function reconcileInstallState(
  items: SkillMarketItem[],
  installedSkills: UnifiedInstalledSkill[],
): SkillMarketItem[] {
  const bySlug = new Map<string, UnifiedInstalledSkill[]>()
  for (const skill of installedSkills) {
    const key = skill.slug.toLowerCase()
    const bucket = bySlug.get(key)
    if (bucket) bucket.push(skill)
    else bySlug.set(key, [skill])
  }

  return items.map(item => {
    const matches = bySlug.get(item.slug.toLowerCase())
    if (!matches || matches.length === 0) {
      return { ...item, installState: 'available' as SkillMarketInstallState, installedPlatforms: [] }
    }
    const platforms = Array.from(new Set(matches.map(m => m.platformId)))
    const hashes = new Set(matches.map(m => m.sha256))
    const primarySha = matches[0]?.sha256
    let state: SkillMarketInstallState = 'installed'
    if (hashes.size > 1) {
      state = 'conflict'
    } else if (item.sha256 && primarySha && item.sha256 !== primarySha) {
      state = 'update'
    }
    return {
      ...item,
      installState: state,
      installedPlatforms: platforms,
      installedSha256: primarySha,
    }
  })
}

export class SkillMarketClient {
  private readonly home: string
  private readonly fetchImpl?: FetchLike
  private readonly allowLocal: boolean
  private readonly timeoutMs: number

  constructor(options: SkillMarketClientOptions = {}) {
    this.home = resolveHome(options.homeDir)
    this.fetchImpl = options.fetchImpl
    this.allowLocal = Boolean(options.allowLocal)
    this.timeoutMs = options.timeoutMs ?? 8000
  }

  private sourcesPath(): string {
    return join(this.home, '.scale', 'skill-market-sources.json')
  }

  private cacheFilePath(sourceId: string): string {
    return join(this.home, '.scale', 'cache', 'skill-market', `${slugifyId(sourceId) || 'source'}.json`)
  }

  private readSourcesConfig(): SourcesFile {
    const filePath = this.sourcesPath()
    if (!existsSync(filePath)) {
      return { version: 1, disabledBuiltins: [], customSources: [] }
    }
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Partial<SourcesFile>
      return {
        version: 1,
        disabledBuiltins: Array.isArray(parsed.disabledBuiltins) ? parsed.disabledBuiltins.map(String) : [],
        customSources: Array.isArray(parsed.customSources) ? parsed.customSources : [],
      }
    } catch {
      return { version: 1, disabledBuiltins: [], customSources: [] }
    }
  }

  private writeSourcesConfig(config: SourcesFile): void {
    atomicWriteJson(this.sourcesPath(), config)
  }

  listSources(): SkillMarketSourceEntry[] {
    const cfg = this.readSourcesConfig()
    const disabled = new Set(cfg.disabledBuiltins)
    const builtins = BUILTIN_SOURCES.map(source => ({
      ...source,
      enabled: !disabled.has(source.id),
    }))
    return [...builtins, ...cfg.customSources]
  }

  addSource(input: { kind: SkillMarketSourceKind; label: string; location: string; id?: string }): SkillMarketSourceEntry {
    const allowedKinds: SkillMarketSourceKind[] = ['github', 'well-known', 'registry-json']
    if (!allowedKinds.includes(input.kind)) {
      throw new Error(`Unsupported custom source kind: ${input.kind}. Allowed: ${allowedKinds.join(', ')}`)
    }
    const location = input.location.trim()
    if (!location) throw new Error('Source location is required.')
    if (input.kind === 'github') {
      if (!githubRepoToTreeAndRaw(location)) {
        throw new Error(`Invalid GitHub source location: ${location}. Expected owner/repo or https://github.com/owner/repo`)
      }
    } else {
      validateMarketUrl(location, { allowLocal: this.allowLocal })
    }

    const id = slugifyId(input.id || `${input.kind}-${input.label}`)
    if (!id || BUILTIN_SOURCES.some(b => b.id === id)) {
      throw new Error(`Invalid or reserved source id: ${id}`)
    }
    const cfg = this.readSourcesConfig()
    const entry: SkillMarketSourceEntry = {
      id,
      kind: input.kind,
      label: input.label.trim() || id,
      location,
      enabled: true,
      builtin: false,
    }
    cfg.customSources = [...cfg.customSources.filter(s => s.id !== id), entry]
    this.writeSourcesConfig(cfg)
    return entry
  }

  toggleSource(id: string, enabled: boolean): SkillMarketSourceEntry[] {
    const cfg = this.readSourcesConfig()
    if (BUILTIN_SOURCES.some(b => b.id === id)) {
      const set = new Set(cfg.disabledBuiltins)
      if (enabled) set.delete(id)
      else set.add(id)
      cfg.disabledBuiltins = Array.from(set)
      this.writeSourcesConfig(cfg)
      return this.listSources()
    }
    const target = cfg.customSources.find(s => s.id === id)
    if (!target) throw new Error(`Market source not found: ${id}`)
    target.enabled = enabled
    this.writeSourcesConfig(cfg)
    return this.listSources()
  }

  removeSource(id: string): SkillMarketSourceEntry[] {
    if (BUILTIN_SOURCES.some(b => b.id === id)) {
      throw new Error(`Cannot remove builtin market source "${id}"; disable it instead.`)
    }
    const cfg = this.readSourcesConfig()
    const before = cfg.customSources.length
    cfg.customSources = cfg.customSources.filter(s => s.id !== id)
    if (cfg.customSources.length === before) {
      throw new Error(`Market source not found: ${id}`)
    }
    this.writeSourcesConfig(cfg)
    return this.listSources()
  }

  private readCache(sourceId: string): CachePayload | null {
    const filePath = this.cacheFilePath(sourceId)
    if (!existsSync(filePath)) return null
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as CachePayload
      if (parsed && Array.isArray(parsed.items) && typeof parsed.fetchedAt === 'number') {
        return parsed
      }
      return null
    } catch {
      return null
    }
  }

  private writeCache(sourceId: string, items: SkillMarketItem[]): void {
    atomicWriteJson(this.cacheFilePath(sourceId), { fetchedAt: Date.now(), items })
  }

  private async fetchSourceItems(
    source: SkillMarketSourceEntry,
    options: { offlineOnly: boolean; forceRefresh: boolean },
  ): Promise<{ items: SkillMarketItem[]; fromCache: boolean; error?: string }> {
    if (source.kind === 'curated') {
      return { items: buildCuratedItems(), fromCache: true }
    }

    const cached = this.readCache(source.id)
    const cacheFresh = cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS
    if (options.offlineOnly) {
      if (cached) return { items: cached.items, fromCache: true }
      if (source.kind === 'maple-official') return { items: [...BUNDLED_MAPLE_SKILLS], fromCache: true }
      return { items: [], fromCache: true }
    }
    if (!options.forceRefresh && cacheFresh) {
      return { items: cached.items, fromCache: true }
    }

    const fetchOpts = { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs, allowLocal: this.allowLocal }
    try {
      let items: SkillMarketItem[] = []
      if (source.kind === 'maple-official') {
        const resp = await fetchGitHubWithMirrors(source.location, fetchOpts)
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const payload = (await resp.json()) as unknown
        items = extractArrayFromRegistryPayload(payload)
          .map(row => normalizeRemoteItem(row, source))
          .filter((x): x is SkillMarketItem => x !== null)
        if (items.length === 0) items = [...BUNDLED_MAPLE_SKILLS]
      } else if (source.kind === 'skills-sh') {
        const resp = await fetchSkillsShWithFallback(fetchOpts)
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const payload = (await resp.json()) as unknown
        items = extractArrayFromRegistryPayload(payload)
          .map(row => normalizeRemoteItem(row, source))
          .filter((x): x is SkillMarketItem => x !== null)
      } else if (source.kind === 'github') {
        const parsedRepo = githubRepoToTreeAndRaw(source.location)
        if (!parsedRepo) throw new Error(`Invalid GitHub location: ${source.location}`)
        const resp = await fetchWithTimeout(parsedRepo.treeApi, fetchOpts)
        if (!resp.ok) throw new Error(`GitHub tree HTTP ${resp.status}`)
        const payload = (await resp.json()) as { tree?: Array<{ path?: string; type?: string }> }
        const skillPaths = (payload.tree ?? [])
          .filter(node => node.type === 'blob' && typeof node.path === 'string' && /(?:^|\/)SKILL\.md$/i.test(node.path))
          .map(node => node.path!)
        items = skillPaths.slice(0, 100).map(relPath => {
          const segments = relPath.split('/')
          const rawSlug = segments.length >= 2 ? segments[segments.length - 2]! : parsedRepo.repo
          const slug = slugifyId(rawSlug) || slugifyId(parsedRepo.repo)
          return {
            slug,
            title: slug,
            description: `Discovered in GitHub repository ${parsedRepo.owner}/${parsedRepo.repo} (${relPath}).`,
            sourceId: source.id,
            sourceKind: 'github' as const,
            repoOrUrl: `https://github.com/${parsedRepo.owner}/${parsedRepo.repo}/blob/${parsedRepo.ref}/${relPath}`,
            skillMdUrl: `${parsedRepo.rawBase}/${relPath}`,
            trust: 'community' as const,
            tags: ['github', parsedRepo.owner.toLowerCase(), parsedRepo.repo.toLowerCase()],
          }
        })
      } else if (source.kind === 'well-known' || source.kind === 'registry-json') {
        const resp = await fetchWithTimeout(source.location, fetchOpts)
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
        const payload = (await resp.json()) as unknown
        items = extractArrayFromRegistryPayload(payload)
          .map(row => normalizeRemoteItem(row, source))
          .filter((x): x is SkillMarketItem => x !== null)
      }

      this.writeCache(source.id, items)
      return { items, fromCache: false }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (cached) {
        return { items: cached.items, fromCache: true, error: `${message} (using stale cache)` }
      }
      if (source.kind === 'maple-official') {
        return { items: [...BUNDLED_MAPLE_SKILLS], fromCache: true, error: `${message} (using bundled catalog)` }
      }
      return { items: [], fromCache: false, error: message }
    }
  }

  async search(options: {
    query?: string
    category?: string
    sourceId?: string
    offlineOnly?: boolean
    forceRefresh?: boolean
    installedSkills?: UnifiedInstalledSkill[]
    limit?: number
  } = {}): Promise<SkillMarketSearchResult> {
    const query = (options.query ?? '').trim()
    const category = (options.category ?? '').trim().toLowerCase()
    const offlineOnly = Boolean(options.offlineOnly)
    const forceRefresh = Boolean(options.forceRefresh)
    const sources = this.listSources()
    const activeSources = sources.filter(s => s.enabled && (!options.sourceId || s.id === options.sourceId))

    const allItems: SkillMarketItem[] = []
    const errors: SkillMarketSourceError[] = []
    let anyFromCache = false

    for (const source of activeSources) {
      const res = await this.fetchSourceItems(source, { offlineOnly, forceRefresh })
      allItems.push(...res.items)
      if (res.fromCache) anyFromCache = true
      if (res.error) errors.push({ sourceId: source.id, label: source.label, error: res.error })
    }

    // Deduplicate by slug, preferring maple-official > curated > others
    const priority = (k: SkillMarketSourceKind): number =>
      k === 'maple-official' ? 0 : k === 'curated' ? 1 : k === 'well-known' ? 2 : 3
    const bySlug = new Map<string, SkillMarketItem>()
    for (const item of allItems) {
      const existing = bySlug.get(item.slug)
      if (!existing || priority(item.sourceKind) < priority(existing.sourceKind)) {
        bySlug.set(item.slug, item)
      }
    }

    let filtered = Array.from(bySlug.values())
    if (category && category !== 'all') {
      filtered = filtered.filter(item =>
        (item.category ?? '').toLowerCase() === category
        || (item.domain ?? '').toLowerCase() === category
        || item.tags.some(t => t.toLowerCase() === category),
      )
    }
    if (query) {
      const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
      filtered = filtered.filter(item => {
        const haystack = [
          item.slug,
          item.title,
          item.titleZh ?? '',
          item.description,
          item.descriptionZh ?? '',
          item.category ?? '',
          item.domain ?? '',
          ...item.tags,
        ].join(' ').toLowerCase()
        return tokens.every(token => haystack.includes(token))
      })
    }

    const reconciled = options.installedSkills
      ? reconcileInstallState(filtered, options.installedSkills)
      : filtered
    const limit = Math.max(1, Math.min(200, options.limit ?? 80))

    return {
      ok: true,
      query,
      total: reconciled.length,
      items: reconciled.slice(0, limit),
      sources,
      errors,
      fromCache: anyFromCache,
      offlineOnly,
      generatedAt: new Date().toISOString(),
    }
  }

  async previewSkill(
    item: SkillMarketItem,
    options: {
      skillMarkdownOverride?: string
      installedSkills?: UnifiedInstalledSkill[]
      offlineOnly?: boolean
      companionFiles?: Array<{ relPath: string; content: string }>
      policyTier?: SecurityPolicyTier
    } = {},
  ): Promise<SkillMarketPreview> {
    let skillMarkdown = options.skillMarkdownOverride ?? ''
    if (!skillMarkdown && item.skillMdUrl && !options.offlineOnly) {
      const fetchOpts = { fetchImpl: this.fetchImpl, timeoutMs: this.timeoutMs, allowLocal: this.allowLocal }
      const resp = item.skillMdUrl.includes('raw.githubusercontent.com')
        ? await fetchGitHubWithMirrors(item.skillMdUrl, fetchOpts)
        : await fetchWithTimeout(item.skillMdUrl, fetchOpts)
      if (!resp.ok) {
        throw new Error(`Failed to fetch SKILL.md (HTTP ${resp.status}): ${item.skillMdUrl}`)
      }
      skillMarkdown = await resp.text()
    }
    if (!skillMarkdown) {
      skillMarkdown = [
        '---',
        `name: ${item.slug}`,
        `description: ${JSON.stringify(item.description || item.title)}`,
        `license: ${item.license || 'SEE LICENSE IN LICENSE'}`,
        '---',
        '',
        `# ${item.titleZh || item.title}`,
        '',
        item.descriptionZh || item.description,
        '',
        `> Source: ${item.repoOrUrl}`,
        item.installCommand ? `> Upstream Install: \`${item.installCommand}\`` : '',
      ].filter(Boolean).join('\n')
    }

    const sizeBytes = Buffer.byteLength(skillMarkdown, 'utf-8')
    if (sizeBytes > MAX_SKILL_MD_BYTES) {
      throw new Error(`SKILL.md exceeds max allowed size (${sizeBytes} > ${MAX_SKILL_MD_BYTES} bytes).`)
    }

    const packageFiles: ScannedFileEntry[] = [
      { path: 'SKILL.md', content: skillMarkdown },
      ...(options.companionFiles ?? [])
        .map(extra => {
          const safeRel = sanitizeRelativeCompanionPath(extra.relPath)
          return safeRel ? { path: safeRel, content: extra.content } : null
        })
        .filter((f): f is ScannedFileEntry => f !== null),
    ]

    const safety = evaluateSkillInstallSafety({
      sourceUrl: item.repoOrUrl,
      installCommand: item.installCommand,
      files: packageFiles,
    })
    const supplyChainReport: SupplyChainScanReport = scanSkillPackage(
      {
        skillId: item.slug,
        sourceUrl: item.repoOrUrl,
        installCommand: item.installCommand,
        files: packageFiles,
      },
      { policyTier: options.policyTier ?? 'standard' },
    )

    const findings: SkillMarketAuditFinding[] = [...safety.findings]
    const seenRules = new Set(findings.map(f => `${f.rule}:${f.severity}`))
    for (const scFinding of supplyChainReport.findings) {
      const severity: SkillMarketAuditFinding['severity'] = scFinding.action === 'block' ? 'block' : 'warn'
      const key = `${scFinding.ruleId}:${severity}`
      if (seenRules.has(key)) continue
      seenRules.add(key)
      findings.push({
        rule: scFinding.ruleId,
        severity,
        message: `[${scFinding.file}:${scFinding.line}] ${scFinding.title}：${scFinding.detail}`,
      })
    }
    const lineCount = skillMarkdown.split(/\r?\n/).length

    if (!skillMarkdown.trimStart().startsWith('---')) {
      findings.push({ rule: 'frontmatter-present', severity: 'warn', message: 'SKILL.md 缺少 YAML Frontmatter 元数据头。' })
    }
    if (lineCount > 160) {
      findings.push({ rule: 'line-budget', severity: 'warn', message: `SKILL.md 共 ${lineCount} 行，建议控制在 160 行以内以节省上下文预算。` })
    }
    if (LOCAL_DRIVE_LEAK_RE.test(skillMarkdown)) {
      findings.push({ rule: 'no-local-path-leak', severity: 'warn', message: '检测到可能的本机绝对路径硬编码，请安装后审查。' })
    }

    const blocked = findings.some(f => f.severity === 'block') || supplyChainReport.blocked
    const risk: SkillMarketPreview['risk'] = blocked
      ? 'blocked'
      : findings.some(f => f.severity === 'warn')
        ? safety.risk === 'high' ? 'high' : 'medium'
        : 'low'

    const verifiedSha256 = sha256Hex(skillMarkdown)
    let installState: SkillMarketInstallState = 'available'
    let existingSha256: string | undefined
    if (options.installedSkills) {
      const match = options.installedSkills.find(s => s.slug.toLowerCase() === item.slug.toLowerCase())
      if (match) {
        existingSha256 = match.sha256
        installState = match.sha256 === verifiedSha256 ? 'installed' : 'update'
      }
    }

    return {
      item,
      skillMarkdown,
      verifiedSha256,
      merkleHash: supplyChainReport.merkleHash,
      trustScore: supplyChainReport.trustScore,
      riskLevel: supplyChainReport.riskLevel,
      sizeBytes,
      lineCount,
      blocked,
      risk,
      findings,
      requiredChecks: safety.requiredChecks,
      installState,
      existingSha256,
    }
  }

  async installFromMarket(options: {
    item: SkillMarketItem
    targetPlatformIds: string[]
    projectDir?: string
    scaleDir?: string
    overwrite?: boolean
    updateLock?: boolean
    policyTier?: SecurityPolicyTier
    quarantineOnBlock?: boolean
    skillMarkdownOverride?: string
    companionFiles?: Array<{ relPath: string; content: string }>
    offlineOnly?: boolean
  }): Promise<SkillMarketInstallResult> {
    const startedMs = Date.now()
    const slug = options.item.slug.trim().toLowerCase()
    const stages: NonNullable<SkillMarketInstallResult['stages']> = []
    if (!STRICT_SLUG_RE.test(slug)) {
      const error = `Invalid skill slug "${options.item.slug}". Must match ${STRICT_SLUG_RE.source}`
      return {
        ok: false,
        slug: options.item.slug,
        installedTargets: [],
        skippedTargets: [],
        error,
        summaryMessage: `安装失败：技能标识不合法 (${options.item.slug})`,
        stages: [{ id: 'fetch', label: '拉取与校验', status: 'failed', durationMs: Date.now() - startedMs, detail: error }],
        totalDurationMs: Date.now() - startedMs,
      }
    }

    const job = startSkillInstallJob({
      slug,
      sourceId: options.item.sourceId,
      targetPlatformIds: options.targetPlatformIds,
    })

    const fetchStart = Date.now()
    let preview: SkillMarketPreview
    try {
      preview = await this.previewSkill(options.item, {
        skillMarkdownOverride: options.skillMarkdownOverride,
        companionFiles: options.companionFiles,
        policyTier: options.policyTier,
        offlineOnly: options.offlineOnly,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const dur = Date.now() - fetchStart
      stages.push({ id: 'fetch', label: '拉取与校验', status: 'failed', durationMs: dur, detail: message })
      const totalDurationMs = Date.now() - startedMs
      const summaryMessage = `拉取 ${slug} 失败：${message}`
      finishSkillInstallJob(job.jobId, { status: 'failed', durationMs: totalDurationMs, summaryMessage, error: message, stages, installedCount: 0, skippedCount: 0 })
      return {
        ok: false,
        slug,
        installedTargets: [],
        skippedTargets: [],
        error: message,
        summaryMessage,
        stages,
        totalDurationMs,
        jobId: job.jobId,
      }
    }
    const fetchStage: SkillInstallStage = {
      id: 'fetch',
      label: '拉取与校验',
      status: 'done',
      durationMs: Date.now() - fetchStart,
      detail: `${preview.lineCount} 行 · SHA-256 ${preview.verifiedSha256.slice(0, 10)}…`,
    }
    stages.push(fetchStage)
    updateSkillInstallStage(job.jobId, fetchStage, {
      progressPct: 40,
      summaryMessage: `拉取校验通过，正在静态安全审计 ${slug}…`,
      nextStageId: 'audit',
    })

    const auditStart = Date.now()
    const packageFiles: ScannedFileEntry[] = [
      { path: 'SKILL.md', content: preview.skillMarkdown },
      ...(options.companionFiles ?? [])
        .map(extra => {
          const safeRel = sanitizeRelativeCompanionPath(extra.relPath)
          return safeRel ? { path: safeRel, content: extra.content } : null
        })
        .filter((f): f is ScannedFileEntry => f !== null),
    ]
    if (preview.blocked) {
      const blockedRules = preview.findings.filter(f => f.severity === 'block').map(f => f.rule).join(', ')
      let quarantineId: string | undefined
      if (options.quarantineOnBlock !== false) {
        const scReport = scanSkillPackage(
          {
            skillId: slug,
            sourceUrl: options.item.repoOrUrl,
            installCommand: options.item.installCommand,
            files: packageFiles,
          },
          { policyTier: options.policyTier ?? 'standard' },
        )
        const qRecord = quarantineFiles({
          kind: 'skill',
          assetId: slug,
          files: packageFiles,
          report: scReport,
          reason: `Blocked by skill safety policy: ${blockedRules || scReport.humanSummary}`,
          sourceUrl: options.item.repoOrUrl,
          homeDir: this.home,
        })
        quarantineId = qRecord.quarantineId
      }
      const error = `Blocked by skill safety policy: ${blockedRules}`
      stages.push({
        id: 'audit',
        label: '安全审计',
        status: 'failed',
        durationMs: Date.now() - auditStart,
        detail: quarantineId ? `已转入隔离检疫区 (${quarantineId}) · 阻断规则: ${blockedRules}` : `阻断规则: ${blockedRules}`,
      })
      stages.push({ id: 'write', label: '写入平台', status: 'skipped', durationMs: 0, detail: '审计未通过，已中止写入' })
      stages.push({ id: 'ledger', label: '账本更新', status: 'skipped', durationMs: 0, detail: '未安装' })
      const totalDurationMs = Date.now() - startedMs
      const summaryMessage = `安全策略已阻断 ${slug}（${blockedRules}）`
      finishSkillInstallJob(job.jobId, { status: 'failed', durationMs: totalDurationMs, summaryMessage, error, stages, installedCount: 0, skippedCount: 0 })
      return {
        ok: false,
        slug,
        installedTargets: [],
        skippedTargets: [],
        blocked: true,
        risk: 'blocked',
        trustScore: preview.trustScore,
        merkleHash: preview.merkleHash,
        ...(quarantineId ? { quarantineId } : {}),
        findings: preview.findings,
        error,
        summaryMessage,
        stages,
        totalDurationMs,
        jobId: job.jobId,
      }
    }
    const auditStage: SkillInstallStage = {
      id: 'audit',
      label: '安全审计',
      status: 'done',
      durationMs: Date.now() - auditStart,
      detail: preview.findings.length === 0 ? '通过全部静态安全检查' : `风险等级 ${preview.risk}（${preview.findings.length} 条提醒）`,
    }
    stages.push(auditStage)
    updateSkillInstallStage(job.jobId, auditStage, {
      progressPct: 68,
      summaryMessage: `安全审计通过，正在写入 ${options.targetPlatformIds.length} 个目标平台…`,
      nextStageId: 'write',
    })

    const writeStart = Date.now()
    const roots = collectSkillHubRoots({
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      homeDir: this.home,
    })
    const installedTargets: SkillMarketInstallResult['installedTargets'] = []
    const skippedTargets: SkillMarketInstallResult['skippedTargets'] = []

    for (const platformId of options.targetPlatformIds) {
      const targetRoot = resolveWritableRootForPlatform(platformId, roots)
      if (!targetRoot) {
        skippedTargets.push({ platformId, reason: 'Target platform root not found or read-only' })
        continue
      }
      const targetDir = join(targetRoot.rootDir, slug)
      const skillMdPath = join(targetDir, 'SKILL.md')
      if (existsSync(skillMdPath) && !options.overwrite) {
        skippedTargets.push({ platformId, reason: 'Already installed (pass overwrite=true to update)' })
        continue
      }
      atomicWriteText(skillMdPath, preview.skillMarkdown)
      if (options.companionFiles) {
        for (const extra of options.companionFiles) {
          const safeRel = sanitizeRelativeCompanionPath(extra.relPath)
          if (!safeRel) continue
          atomicWriteText(join(targetDir, safeRel), extra.content)
        }
      }
      installedTargets.push({
        platformId: targetRoot.platformId,
        rootDir: targetRoot.rootDir,
        skillMdPath,
        sha256: preview.verifiedSha256,
      })
    }

    const writeDetail = installedTargets.length > 0
      ? `写入 ${installedTargets.length} 个平台${skippedTargets.length > 0 ? `，跳过 ${skippedTargets.length} 个` : ''}`
      : `全部跳过（${skippedTargets.length} 个平台）`
    const writeStage: SkillInstallStage = {
      id: 'write',
      label: '写入平台',
      status: installedTargets.length > 0 ? 'done' : 'skipped',
      durationMs: Date.now() - writeStart,
      detail: writeDetail,
    }
    stages.push(writeStage)
    updateSkillInstallStage(job.jobId, writeStage, {
      progressPct: 90,
      summaryMessage: `${writeDetail}，正在更新溯源账本…`,
      nextStageId: 'ledger',
    })

    const ledgerStart = Date.now()
    let lockUpdated = false
    let trustLockUpdated = false
    if (installedTargets.length > 0) {
      invalidateSkillHubCache()
      recordSkillInstall({
        slug,
        sourceId: options.item.sourceId,
        sourceKind: options.item.sourceKind,
        repoOrUrl: options.item.repoOrUrl,
        skillMdUrl: options.item.skillMdUrl,
        installedVersion: options.item.version,
        installedSha256: preview.verifiedSha256,
        platforms: installedTargets.map(t => t.platformId),
        homeDir: this.home,
      })
      if (options.projectDir) {
        recordTrustedSkill(
          resolve(options.projectDir),
          {
            id: slug,
            files: packageFiles,
            riskLevel: preview.riskLevel ?? 'P0',
            trustScore: preview.trustScore ?? 100,
            sourceUrl: options.item.repoOrUrl,
            approvedBy: 'auto-scan',
          },
          { scaleDir: options.scaleDir },
        )
        trustLockUpdated = true
      }
      if (
        options.updateLock
        && options.projectDir
        && installedTargets.some(t => t.platformId === 'project')
        && existsSync(join(resolve(options.projectDir), options.scaleDir ?? '.scale', 'skills.lock.json'))
      ) {
        buildSkillsLock(resolve(options.projectDir), { includeGlobalRoots: true, write: true })
        lockUpdated = true
      }
      stages.push({
        id: 'ledger',
        label: '账本更新',
        status: 'done',
        durationMs: Date.now() - ledgerStart,
        detail: lockUpdated
          ? '已更新溯源账本、skills.lock.json 与 trust.lock.json'
          : trustLockUpdated
            ? '已记录溯源账本与 trust.lock.json'
            : '已记录溯源账本',
      })
    } else {
      stages.push({
        id: 'ledger',
        label: '账本更新',
        status: 'skipped',
        durationMs: 0,
        detail: '无新写入目标',
      })
    }

    const totalDurationMs = Date.now() - startedMs
    const ok = installedTargets.length > 0
    const skippedReasonText = skippedTargets
      .map(s => `${s.platformId}: ${s.reason.includes('Already installed') ? '已存在同名技能（勾选覆盖可更新）' : s.reason}`)
      .join('；')
    const error = !ok
      ? (skippedReasonText ? `未写入任何平台（${skippedReasonText}）` : '未找到可写入的目标平台目录')
      : undefined
    const summaryMessage = ok
      ? `已安全安装 ${slug} 到 ${installedTargets.length} 个平台${skippedTargets.length > 0 ? `（跳过 ${skippedTargets.length} 个）` : ''}`
      : (error ?? `安装 ${slug} 未完成`)

    finishSkillInstallJob(job.jobId, {
      status: ok ? (skippedTargets.length > 0 ? 'warning' : 'succeeded') : 'warning',
      durationMs: totalDurationMs,
      summaryMessage,
      error,
      stages,
      installedCount: installedTargets.length,
      skippedCount: skippedTargets.length,
    })

    return {
      ok,
      slug,
      installedTargets,
      skippedTargets,
      blocked: false,
      risk: preview.risk,
      trustScore: preview.trustScore,
      merkleHash: preview.merkleHash,
      trustLockUpdated,
      findings: preview.findings,
      lockUpdated,
      ...(error ? { error } : {}),
      stages,
      totalDurationMs,
      summaryMessage,
      jobId: job.jobId,
    }
  }
}
