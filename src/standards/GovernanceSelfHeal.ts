// SCALE Engine — Governance Self-Heal, Workspace Resolver & Diagnostics Engine
// 统一提供真实项目工作区解析、6 项治理健康诊断与一键自愈修复能力，供 MCP App、Dashboard 与 CLI 共用。

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { evaluateIncrementalDiff, resolveGitBinary, type CraftsmanshipFinding } from '../shield/CraftsmanshipGate.js'
import {
  appendLifecycleAudit,
  inspectAllGlobalAgents,
  type GlobalAgentLiveStatus,
} from './GlobalLifecycleManager.js'
import {
  ensureCustomStandardsFiles,
  getCustomStandardsDir,
  syncGlobalStandards,
  type GlobalSyncReport,
} from './GlobalStandardsManager.js'
import { ensureEvolutionDirs, getEvolutionDir, listCandidates } from './StandardsEvolution.js'
import {
  diagnoseSecurityPosture,
  runSecurityL1AutoHeal,
  runSecuritySelfHeal,
  type SecurityPostureReport,
} from '../security/SecuritySelfHeal.js'

export interface BuiltinGateRuleMeta {
  id: string
  title: string
  stage: 'PreToolUse' | 'Stop'
  defaultSeverity: 'block' | 'warn'
}

/** 唯一内置门禁规则元数据表（Control Plane 与 MCP App 共用）。 */
export const BUILTIN_GATE_RULES: readonly BuiltinGateRuleMeta[] = [
  { id: 'resource-temp-file-in-repo', title: '禁止仓库内写入临时脚本', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'security-hardcoded-secret', title: '禁止硬编码密钥/Token/密码', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'shield-dangerous-command', title: '高危破坏性命令阻断', stage: 'PreToolUse', defaultSeverity: 'block' },
  { id: 'ui-unsolicited-hint', title: '禁止原型外多余 UI 小字及内部术语', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'ui-hardcoded-business-value', title: '禁止前端写死业务金额与名次', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-function-complexity', title: '单函数 ≤80 行与嵌套 ≤3 层控制', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-missing-doc-comment', title: '新增公共方法/导出函数须写中文注释', stage: 'Stop', defaultSeverity: 'block' },
  { id: 'code-duplicate-logic', title: '禁止大段重复代码，引导公共抽离', stage: 'Stop', defaultSeverity: 'block' },
]

export type SelfHealStatus = 'ok' | 'warn' | 'error'
export type SelfHealTier = 'L1' | 'L2' | 'L3'
export type StudioTabId = 'overview' | 'standards' | 'evolution' | 'agents' | 'workspace' | 'security'

export interface SelfHealCheckItem {
  id: string
  title: string
  tier: SelfHealTier
  status: SelfHealStatus
  summary: string
  autoHealable: boolean
  actionTab: StudioTabId
  details?: string[]
}

export interface GovernanceHealthReport {
  checkedAt: string
  score: number
  status: SelfHealStatus
  autoHealableCount: number
  autoHealedL1?: string[]
  securityPosture?: SecurityPostureReport
  checks: SelfHealCheckItem[]
}

export interface SelfHealPlanItem {
  id: string
  title: string
  tier: SelfHealTier
  status: SelfHealStatus
  summary: string
  effectSummary: string
  affectedAgents?: string[]
}

export interface SelfHealPlanPreview {
  beforeScore: number
  estimatedAfterScore: number
  currentChecks: SelfHealCheckItem[]
  planItems: SelfHealPlanItem[]
  agentsToSync: string[]
  requiresManualReview: SelfHealCheckItem[]
}

export interface SelfHealExecutionResult {
  ok: boolean
  beforeScore: number
  afterScore: number
  healedChecks: string[]
  remainingIssues: SelfHealCheckItem[]
  syncReport?: GlobalSyncReport
  securityHealedChecks?: string[]
  report: GovernanceHealthReport
}

export interface WorkspaceGovernanceSummary {
  activeDir: string | null
  recentDirs: string[]
  isPluginCwdFallback: boolean
  artifactCount: number
  eventCount: number
  gitAvailable: boolean
  findings: CraftsmanshipFinding[]
}

const PLUGIN_INSTALL_PATH_SEGMENTS = [
  '/.gemini/config/plugins/',
  '/.claude/plugins/',
  '/.zcode/plugins/',
  '/.config/magpie/scale-engine-plugin',
  '/.scale/offline-runtime',
]

function isExistingDir(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

/** 判断路径是否落在 Agent 插件安装目录下，避免将插件自身目录误认作业务工作区。 */
export function isPluginInstallPath(dir: string): boolean {
  const norm = `${resolve(dir).replace(/\\/g, '/').toLowerCase()}/`
  return PLUGIN_INSTALL_PATH_SEGMENTS.some(seg => norm.includes(seg) || norm.endsWith(`${seg}/`))
}

/**
 * 判断路径是否属于插件安装目录、用户家目录或文件系统根目录。
 * 这类目录即便存在全局 `~/.scale`，也不应被识别为业务项目工作区，避免触发全盘/家目录扫描超时。
 */
export function isNonProjectSystemPath(dir: string, homeDir: string = homedir()): boolean {
  const resolved = resolve(dir)
  if (isPluginInstallPath(resolved)) return true
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  if (norm(resolved) === norm(resolve(homeDir))) return true
  if (norm(resolved) === norm(parse(resolved).root)) return true
  return false
}

function getRecentWorkspacesPath(homeDir: string): string {
  return join(homeDir, '.scale', 'recent-workspaces.json')
}

/** 读取最近使用过的真实业务项目工作区列表（自动过滤失效目录与插件目录）。 */
export function readRecentWorkspaces(homeDir: string = homedir()): string[] {
  const filePath = getRecentWorkspacesPath(homeDir)
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { workspaces?: unknown[] }
    if (!Array.isArray(parsed.workspaces)) return []
    const valid: string[] = []
    const seen = new Set<string>()
    for (const item of parsed.workspaces) {
      if (typeof item !== 'string' || !item.trim()) continue
      const resolved = resolve(item)
      if (!isExistingDir(resolved) || isNonProjectSystemPath(resolved, homeDir)) continue
      const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved
      if (!seen.has(key)) {
        seen.add(key)
        valid.push(resolved)
      }
    }
    return valid
  } catch {
    return []
  }
}

/** 将真实项目目录置顶写入最近工作区记录（最多保留 12 条）。 */
export function rememberWorkspaceDir(dir: string, homeDir: string = homedir()): string[] {
  const resolved = resolve(dir)
  if (!isExistingDir(resolved)) {
    throw new Error(`工作区目录不存在: ${resolved}`)
  }
  if (isPluginInstallPath(resolved)) {
    throw new Error(`不可将插件安装目录设为工作区: ${resolved}`)
  }
  if (isNonProjectSystemPath(resolved, homeDir)) {
    throw new Error(`不可将用户家目录或系统根目录设为工作区: ${resolved}`)
  }
  const current = readRecentWorkspaces(homeDir).filter(
    item => item.toLowerCase() !== resolved.toLowerCase(),
  )
  const next = [resolved, ...current].slice(0, 12)
  const filePath = getRecentWorkspacesPath(homeDir)
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, JSON.stringify({ version: 1, workspaces: next }, null, 2), 'utf-8')
  return next
}

/** 解析当前有效业务工作区：跳过插件安装目录并自动回落到最近使用工作区。 */
export function resolveActiveWorkspaceDir(candidateDir?: string, homeDir: string = homedir()): string | null {
  const recent = readRecentWorkspaces(homeDir)
  if (candidateDir && candidateDir.trim()) {
    const resolved = resolve(candidateDir)
    if (isExistingDir(resolved) && !isNonProjectSystemPath(resolved, homeDir)) {
      const hasMarker = existsSync(join(resolved, '.git')) || existsSync(join(resolved, '.scale'))
      const known = recent.some(item => item.toLowerCase() === resolved.toLowerCase())
      if (hasMarker || known) return resolved
    }
  }
  return recent[0] ?? null
}

function countDirJsonFiles(dirPath: string): number {
  if (!existsSync(dirPath)) return 0
  try {
    return readdirSync(dirPath).filter(name => name.endsWith('.json') || name.endsWith('.jsonl')).length
  } catch {
    return 0
  }
}

/** 只读采集当前有效工作区的制品/事件数量、Git 可用性与增量门禁问题。 */
export function inspectWorkspaceGovernance(
  projectDir: string | null,
  options: { homeDir?: string; scanDiff?: boolean } = {},
): WorkspaceGovernanceSummary {
  const homeDir = options.homeDir ?? homedir()
  const recentDirs = readRecentWorkspaces(homeDir)
  const gitAvailable = resolveGitBinary() !== null

  if (!projectDir || !isExistingDir(projectDir) || isNonProjectSystemPath(projectDir, homeDir)) {
    return {
      activeDir: null,
      recentDirs,
      isPluginCwdFallback: Boolean(projectDir && isPluginInstallPath(projectDir)),
      artifactCount: 0,
      eventCount: 0,
      gitAvailable,
      findings: [],
    }
  }

  const scaleRoot = join(projectDir, '.scale')
  const artifactCount = countDirJsonFiles(join(scaleRoot, 'artifacts'))
  const eventCount = countDirJsonFiles(join(scaleRoot, 'events'))
  const findings = options.scanDiff === false ? [] : evaluateIncrementalDiff(projectDir, { homeDir })

  return {
    activeDir: projectDir,
    recentDirs,
    isPluginCwdFallback: false,
    artifactCount,
    eventCount,
    gitAvailable,
    findings,
  }
}

function checkCustomStandardsIntegrity(homeDir: string): SelfHealCheckItem {
  const dir = getCustomStandardsDir(homeDir)
  const localMd = join(dir, 'rules.local.md')
  const overridesPath = join(dir, 'overrides.json')
  const missing: string[] = []
  if (!existsSync(localMd)) missing.push('rules.local.md')
  if (!existsSync(overridesPath)) missing.push('overrides.json')

  let parseError = false
  if (existsSync(overridesPath)) {
    try {
      const parsed = JSON.parse(readFileSync(overridesPath, 'utf-8')) as { customRules?: unknown }
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.customRules)) {
        parseError = true
      }
    } catch {
      parseError = true
    }
  }

  if (missing.length === 0 && !parseError) {
    return {
      id: 'custom-standards-integrity',
      title: '自定义规范目录与配置完好',
      tier: 'L1',
      status: 'ok',
      summary: `${dir} 配置解析正常`,
      autoHealable: true,
      actionTab: 'standards',
    }
  }

  const details = [
    ...(missing.length ? [`缺失文件: ${missing.join(', ')}`] : []),
    ...(parseError ? ['overrides.json 结构损坏，可自动备份并重建默认结构'] : []),
  ]
  return {
    id: 'custom-standards-integrity',
    title: '自定义规范目录与配置完好',
    tier: 'L1',
    status: parseError ? 'error' : 'warn',
    summary: details.join('；'),
    autoHealable: true,
    actionTab: 'standards',
    details,
  }
}

function checkEvolutionDirsIntegrity(homeDir: string): SelfHealCheckItem {
  const dir = getEvolutionDir(homeDir)
  const candidatesDir = join(dir, 'candidates')
  const snapshotsDir = join(dir, 'snapshots')
  const ok = existsSync(candidatesDir) && existsSync(snapshotsDir)
  return ok
    ? {
        id: 'evolution-dirs-integrity',
        title: '规范进化与快照目录就绪',
        tier: 'L1',
        status: 'ok',
        summary: `${dir} 目录结构完整`,
        autoHealable: true,
        actionTab: 'evolution',
      }
    : {
        id: 'evolution-dirs-integrity',
        title: '规范进化与快照目录就绪',
        tier: 'L1',
        status: 'warn',
        summary: '缺少 ~/.scale/evolution 候选或快照目录',
        autoHealable: true,
        actionTab: 'evolution',
      }
}

function checkDetectedAgentsSynced(agents: GlobalAgentLiveStatus[]): SelfHealCheckItem {
  const detected = agents.filter(a => a.detected)
  const pending = detected.filter(a => !a.installed)
  if (pending.length === 0) {
    return {
      id: 'detected-agents-synced',
      title: '已检出宿主规范同步完整',
      tier: 'L2',
      status: 'ok',
      summary: `已检出 ${detected.length} 个宿主，全部处于已接入状态`,
      autoHealable: true,
      actionTab: 'agents',
    }
  }
  return {
    id: 'detected-agents-synced',
    title: '已检出宿主规范同步完整',
    tier: 'L2',
    status: 'warn',
    summary: `${pending.length} 个已检出宿主尚未接入: ${pending.map(a => a.displayName).join('、')}`,
    autoHealable: true,
    actionTab: 'agents',
    details: pending.map(a => a.id),
  }
}

function checkAntigravityPluginIntegrity(homeDir: string, agents: GlobalAgentLiveStatus[]): SelfHealCheckItem {
  const agy = agents.find(a => a.id === 'antigravity')
  if (!agy?.detected) {
    return {
      id: 'antigravity-plugin-integrity',
      title: 'Antigravity 原生插件完整性',
      tier: 'L2',
      status: 'ok',
      summary: '未检出 Antigravity 目录（跳过）',
      autoHealable: false,
      actionTab: 'agents',
    }
  }
  const root = join(homeDir, '.gemini', 'config', 'plugins', 'scale-engine')
  const required = [
    'plugin.json',
    'mcp_config.json',
    'hooks.json',
    'bin/scale-mcp.mjs',
    'bin/scale-gate.mjs',
    'ui/dashboard.html',
    'assets/logo.svg',
  ]
  const missing = required.filter(rel => !existsSync(join(root, rel)))
  const staleSidecarFile = existsSync(join(root, 'sidecars', 'dashboard', 'sidecar.json'))
  if (missing.length === 0 && !staleSidecarFile) {
    return {
      id: 'antigravity-plugin-integrity',
      title: 'Antigravity 原生插件完整性',
      tier: 'L2',
      status: 'ok',
      summary: '原生插件、独立 MCP App HTML 与运行时文件齐全',
      autoHealable: true,
      actionTab: 'agents',
    }
  }
  const details = [
    ...(missing.length ? [`缺失文件: ${missing.join(', ')}`] : []),
    ...(staleSidecarFile ? ['存在遗留 sidecars/dashboard/sidecar.json'] : []),
  ]
  return {
    id: 'antigravity-plugin-integrity',
    title: 'Antigravity 原生插件完整性',
    tier: 'L2',
    status: missing.some(m => m.includes('mcp_config') || m.includes('bin/')) ? 'error' : 'warn',
    summary: details.join('；'),
    autoHealable: true,
    actionTab: 'agents',
    details,
  }
}

function checkPendingEvolution(homeDir: string): SelfHealCheckItem {
  const candidatesDir = join(getEvolutionDir(homeDir), 'candidates')
  const pending = existsSync(candidatesDir)
    ? listCandidates({ homeDir, status: 'pending-review' })
    : []
  if (pending.length === 0) {
    return {
      id: 'pending-evolution-candidates',
      title: '进化候选待审核队列',
      tier: 'L3',
      status: 'ok',
      summary: '暂无待人工审核的进化规范',
      autoHealable: false,
      actionTab: 'evolution',
    }
  }
  return {
    id: 'pending-evolution-candidates',
    title: '进化候选待审核队列',
    tier: 'L3',
    status: 'warn',
    summary: `有 ${pending.length} 条进化规范候选等待审核`,
    autoHealable: false,
    actionTab: 'evolution',
    details: pending.slice(0, 5).map(c => c.title),
  }
}

function checkWorkspaceGateStatus(workspace: WorkspaceGovernanceSummary): SelfHealCheckItem {
  if (!workspace.activeDir) {
    return {
      id: 'workspace-gate-status',
      title: '工作区绑定与门禁扫描',
      tier: 'L3',
      status: 'warn',
      summary: '尚未绑定业务项目目录，可在「项目与发布」选择工作区路径',
      autoHealable: false,
      actionTab: 'workspace',
    }
  }
  const blockCount = workspace.findings.filter(f => f.severity === 'block').length
  if (blockCount > 0) {
    return {
      id: 'workspace-gate-status',
      title: '工作区绑定与门禁扫描',
      tier: 'L3',
      status: 'warn',
      summary: `${workspace.activeDir} 存在 ${blockCount} 项门禁阻断发现`,
      autoHealable: false,
      actionTab: 'workspace',
      details: workspace.findings.slice(0, 5).map(f => `${f.ruleId}${f.file ? ` (${f.file})` : ''}`),
    }
  }
  return {
    id: 'workspace-gate-status',
    title: '工作区绑定与门禁扫描',
    tier: 'L3',
    status: 'ok',
    summary: `${workspace.activeDir} 增量门禁通过`,
    autoHealable: false,
    actionTab: 'workspace',
  }
}

function computeScorePenalty(item: SelfHealCheckItem): number {
  if (item.status === 'error') return 22
  if (item.status === 'warn') return 10
  return 0
}

function repairSingleL1Check(itemId: string, homeDir: string): boolean {
  if (itemId === 'custom-standards-integrity') {
    const overridesPath = join(getCustomStandardsDir(homeDir), 'overrides.json')
    if (existsSync(overridesPath)) {
      try {
        const parsed = JSON.parse(readFileSync(overridesPath, 'utf-8')) as { customRules?: unknown }
        if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.customRules)) {
          copyFileSync(overridesPath, `${overridesPath}.bak`)
          writeFileSync(overridesPath, JSON.stringify({ version: 1, disabledRules: [], severityOverrides: {}, customRules: [] }, null, 2), 'utf-8')
        }
      } catch {
        copyFileSync(overridesPath, `${overridesPath}.bak`)
        writeFileSync(overridesPath, JSON.stringify({ version: 1, disabledRules: [], severityOverrides: {}, customRules: [] }, null, 2), 'utf-8')
      }
    }
    ensureCustomStandardsFiles(homeDir)
    return true
  }
  if (itemId === 'evolution-dirs-integrity') {
    ensureEvolutionDirs(homeDir)
    return true
  }
  return false
}

/**
 * 自动修复 L1 安全幂等项（缺失目录或损坏 overrides.json 备份恢复），并记录生命周期审计日志。
 */
export function runSafeL1AutoHeal(options: {
  homeDir?: string
  projectDir?: string | null
} = {}): string[] {
  const homeDir = options.homeDir ?? homedir()
  const l1Checks = [
    checkCustomStandardsIntegrity(homeDir),
    checkEvolutionDirsIntegrity(homeDir),
  ]
  const healed: string[] = []
  for (const item of l1Checks) {
    if (item.status !== 'ok' && repairSingleL1Check(item.id, homeDir)) {
      healed.push(item.id)
    }
  }
  if (healed.length > 0) {
    appendLifecycleAudit(homeDir, {
      action: 'install',
      target: 'self-heal-l1',
      outcome: 'ok',
      detail: `autoHealedL1=${healed.join(',')}`,
    })
  }
  try {
    const secL1 = runSecurityL1AutoHeal({ homeDir, projectDir: options.projectDir })
    for (const secId of secL1) {
      healed.push(`security:${secId}`)
    }
  } catch {
    // 安全 L1 静默自愈不阻断既有治理自愈流程
  }
  return healed
}

/** 运行 6 项真实治理健康检查并返回综合评分（0-100）、安全态势摘要与分级自愈清单。 */
export function diagnoseGovernanceHealth(options: {
  homeDir?: string
  projectDir?: string | null
  scanWorkspaceDiff?: boolean
  autoHealL1?: boolean
  includeSecurityPosture?: boolean
} = {}): GovernanceHealthReport {
  const homeDir = options.homeDir ?? homedir()
  const activeDir = resolveActiveWorkspaceDir(options.projectDir ?? undefined, homeDir)
  const autoHealedL1 = options.autoHealL1
    ? runSafeL1AutoHeal({ homeDir, projectDir: activeDir })
    : undefined
  const agents = inspectAllGlobalAgents({ homeDir })
  const workspace = inspectWorkspaceGovernance(activeDir, {
    homeDir,
    scanDiff: options.scanWorkspaceDiff ?? false,
  })

  let securityPosture: SecurityPostureReport | undefined
  if (options.includeSecurityPosture !== false) {
    try {
      securityPosture = diagnoseSecurityPosture({
        homeDir,
        projectDir: activeDir,
        autoHealL1: false,
        includeHostMcp: true,
      })
    } catch {
      // 安全体检失败时保留既有治理报告
    }
  }

  const checks: SelfHealCheckItem[] = [
    checkCustomStandardsIntegrity(homeDir),
    checkEvolutionDirsIntegrity(homeDir),
    checkDetectedAgentsSynced(agents),
    checkAntigravityPluginIntegrity(homeDir, agents),
    checkPendingEvolution(homeDir),
    checkWorkspaceGateStatus(workspace),
  ]

  const penalty = checks.reduce((sum, item) => sum + computeScorePenalty(item), 0)
  const score = Math.max(0, 100 - penalty)
  const status: SelfHealStatus = checks.some(c => c.status === 'error')
    ? 'error'
    : checks.some(c => c.status === 'warn')
      ? 'warn'
      : 'ok'

  return {
    checkedAt: new Date().toISOString(),
    score,
    status,
    autoHealableCount: checks.filter(c => c.status !== 'ok' && c.autoHealable).length,
    ...(autoHealedL1?.length ? { autoHealedL1 } : {}),
    ...(securityPosture ? { securityPosture } : {}),
    checks,
  }
}

/**
 * 零写入预览待自愈项，返回按 L1/L2/L3 分级的受影响宿主列表与预期修复分值。
 */
export function previewSelfHealPlan(options: {
  homeDir?: string
  projectDir?: string | null
  checkIds?: string[]
} = {}): SelfHealPlanPreview {
  const homeDir = options.homeDir ?? homedir()
  const report = diagnoseGovernanceHealth({ homeDir, projectDir: options.projectDir })
  const filterSet = options.checkIds?.length ? new Set(options.checkIds) : null
  const planItems: SelfHealPlanItem[] = []
  const agentsToSync = new Set<string>()
  let recoveredPenalty = 0

  for (const item of report.checks) {
    if (item.status === 'ok' || !item.autoHealable) continue
    if (filterSet && !filterSet.has(item.id)) continue

    let affectedAgents: string[] | undefined
    let effectSummary = '自动补齐目录与默认配置结构'
    if (item.id === 'detected-agents-synced') {
      affectedAgents = item.details ?? []
      for (const id of affectedAgents) agentsToSync.add(id)
      effectSummary = `重同步遗漏宿主: ${affectedAgents.join(', ') || '已检出宿主'}`
    } else if (item.id === 'antigravity-plugin-integrity') {
      affectedAgents = ['antigravity']
      agentsToSync.add('antigravity')
      effectSummary = '补全 Antigravity 原生插件配置、脚本与独立 Studio HTML，清理遗留 sidecar'
    }
    recoveredPenalty += computeScorePenalty(item)
    planItems.push({
      id: item.id,
      title: item.title,
      tier: item.tier,
      status: item.status,
      summary: item.summary,
      effectSummary,
      ...(affectedAgents ? { affectedAgents } : {}),
    })
  }

  return {
    beforeScore: report.score,
    estimatedAfterScore: Math.min(100, report.score + recoveredPenalty),
    currentChecks: report.checks,
    planItems,
    agentsToSync: Array.from(agentsToSync),
    requiresManualReview: report.checks.filter(c => c.tier === 'L3' && c.status !== 'ok'),
  }
}

/**
 * 执行治理体系一键自愈：修复损坏配置、补齐目录结构、自动重同步遗漏宿主并刷新 Antigravity 插件资产。
 */
export function runGovernanceSelfHeal(options: {
  homeDir?: string
  projectDir?: string | null
  checkIds?: string[]
  includeSecurityHeal?: boolean
  allowL3Quarantine?: boolean
} = {}): SelfHealExecutionResult {
  const homeDir = options.homeDir ?? homedir()
  const before = diagnoseGovernanceHealth({ homeDir, projectDir: options.projectDir })
  const filterSet = options.checkIds?.length ? new Set(options.checkIds) : null
  const healedChecks: string[] = []
  const agentsToSync = new Set<string>()

  for (const item of before.checks) {
    if (item.status === 'ok' || !item.autoHealable) continue
    if (filterSet && !filterSet.has(item.id)) continue

    if (repairSingleL1Check(item.id, homeDir)) {
      healedChecks.push(item.id)
    } else if (item.id === 'detected-agents-synced') {
      for (const id of item.details ?? []) agentsToSync.add(id)
      healedChecks.push(item.id)
    } else if (item.id === 'antigravity-plugin-integrity') {
      agentsToSync.add('antigravity')
      healedChecks.push(item.id)
    }
  }

  let syncReport: GlobalSyncReport | undefined
  if (agentsToSync.size > 0) {
    syncReport = syncGlobalStandards({ homeDir, agents: Array.from(agentsToSync) })
  }

  let securityHealedChecks: string[] | undefined
  if (options.includeSecurityHeal && !filterSet) {
    try {
      const secHeal = runSecuritySelfHeal({
        homeDir,
        projectDir: options.projectDir,
        allowL3Quarantine: options.allowL3Quarantine,
      })
      securityHealedChecks = secHeal.healedChecks
    } catch {
      // 安全自愈异常不回滚已完成的治理修复
    }
  }

  const after = diagnoseGovernanceHealth({ homeDir, projectDir: options.projectDir })
  appendLifecycleAudit(homeDir, {
    action: 'install',
    target: 'self-heal',
    outcome: 'ok',
    detail: `score=${before.score}->${after.score}, healed=${healedChecks.join(',') || 'none'}${securityHealedChecks?.length ? `, securityHealed=${securityHealedChecks.join(',')}` : ''}`,
  })

  return {
    ok: true,
    beforeScore: before.score,
    afterScore: after.score,
    healedChecks,
    remainingIssues: after.checks.filter(c => c.status !== 'ok'),
    syncReport,
    ...(securityHealedChecks ? { securityHealedChecks } : {}),
    report: after,
  }
}
