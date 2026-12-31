// SCALE Engine — Unified Trust Lock Store (.scale/trust.lock.json) (Phase S1)
// 统一锁定外部 Skills 全目录树 Merkle 哈希、MCP Server tools/list 定义哈希与外部 CLI 指纹，
// 防范静默篡改与 MCP Rug-Pull（首次接入安全、运行期上游偷偷篡改工具描述注入指令）。

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import type { CapabilityRiskLevel } from '../shared/workflowIrTypes.js'
import type { SecurityPolicyTier } from './DataGuard.js'
import {
  computeFilesMerkleHash,
  type McpToolDescriptor,
  type ScannedFileEntry,
} from './SupplyChainScanner.js'

/** 单个受信任 Skill 的锁定条目 */
export interface TrustedSkillLockEntry {
  id: string
  merkleHash: string
  skillMdSha256: string
  riskLevel: CapabilityRiskLevel
  trustScore: number
  filesCount: number
  sourceUrl?: string
  approvedAt: string
  approvedBy: 'auto-scan' | 'user-approved'
}

/** 单个受信任 MCP 服务器的锁定条目 */
export interface TrustedMcpLockEntry {
  serverId: string
  toolsSchemaHash: string
  toolDigests: Record<string, string>
  toolNames: string[]
  riskLevel: CapabilityRiskLevel
  trustScore: number
  transport: 'stdio' | 'sse' | 'streamable-http'
  allowedEnvKeys: string[]
  approvedAt: string
  approvedBy: 'auto-scan' | 'user-approved'
}

/** 单个受信任外部 CLI 工具的锁定条目 */
export interface TrustedCliLockEntry {
  command: string
  resolvedPath: string
  version?: string
  binarySha256?: string
  approvedAt: string
}

/** `.scale/trust.lock.json` 文件契约（Schema v1） */
export interface TrustLockFile {
  schemaVersion: 1
  updatedAt: string
  policyTier: SecurityPolicyTier
  skills: Record<string, TrustedSkillLockEntry>
  mcpServers: Record<string, TrustedMcpLockEntry>
  cliTools: Record<string, TrustedCliLockEntry>
}

/** Skill 完整性核验结果 */
export interface SkillTrustVerifyResult {
  status: 'trusted' | 'unregistered' | 'drifted'
  skillId: string
  expectedHash?: string
  actualHash: string
  reason: string
}

/** MCP Rug-Pull 漂移核验结果 */
export interface McpTrustVerifyResult {
  status: 'trusted' | 'unregistered' | 'rug-pull-drift'
  serverId: string
  expectedHash?: string
  actualHash: string
  addedTools: string[]
  removedTools: string[]
  changedTools: string[]
  reason: string
}

const TRUST_LOCK_FILENAME = 'trust.lock.json'

/** 解析 `.scale/trust.lock.json` 路径 */
export function getTrustLockPath(projectDir: string, scaleDir = '.scale'): string {
  const root = isAbsolute(scaleDir) ? scaleDir : join(resolve(projectDir), scaleDir)
  return join(root, TRUST_LOCK_FILENAME)
}

/** 构造空 TrustLock 对象 */
export function createEmptyTrustLock(policyTier: SecurityPolicyTier = 'standard'): TrustLockFile {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    policyTier,
    skills: {},
    mcpServers: {},
    cliTools: {},
  }
}

/** 读取 `.scale/trust.lock.json`（缺失或损坏时安全回退为空锁对象） */
export function readTrustLock(projectDir: string, scaleDir = '.scale'): TrustLockFile {
  const lockPath = getTrustLockPath(projectDir, scaleDir)
  if (!existsSync(lockPath)) return createEmptyTrustLock()
  try {
    const raw = JSON.parse(readFileSync(lockPath, 'utf-8').replace(/^\uFEFF/, '')) as Partial<TrustLockFile>
    if (raw.schemaVersion !== 1) return createEmptyTrustLock()
    return {
      schemaVersion: 1,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      policyTier: raw.policyTier === 'strict' || raw.policyTier === 'air-gapped' ? raw.policyTier : 'standard',
      skills: raw.skills && typeof raw.skills === 'object' ? { ...raw.skills } : {},
      mcpServers: raw.mcpServers && typeof raw.mcpServers === 'object' ? { ...raw.mcpServers } : {},
      cliTools: raw.cliTools && typeof raw.cliTools === 'object' ? { ...raw.cliTools } : {},
    }
  } catch {
    return createEmptyTrustLock()
  }
}

/** 原子写入 `.scale/trust.lock.json`（排序键确保 git diff 确定性） */
export function writeTrustLock(
  projectDir: string,
  lock: TrustLockFile,
  scaleDir = '.scale',
): string {
  const lockPath = getTrustLockPath(projectDir, scaleDir)
  mkdirSync(dirname(lockPath), { recursive: true })
  const normalized: TrustLockFile = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    policyTier: lock.policyTier,
    skills: sortRecordKeys(lock.skills),
    mcpServers: sortRecordKeys(lock.mcpServers),
    cliTools: sortRecordKeys(lock.cliTools),
  }
  const tmpPath = `${lockPath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`
  writeFileSync(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf-8')
  renameSync(tmpPath, lockPath)
  return lockPath
}

/** 对单个 MCP 工具定义计算规范化 SHA-256 指纹 */
export function computeSingleMcpToolDigest(tool: McpToolDescriptor): string {
  const canonical = stableStringify({
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: tool.inputSchema ?? null,
  })
  return createHash('sha256').update(canonical, 'utf8').digest('hex')
}

/** 计算 MCP 服务器完整 `tools/list` 的确定性 Schema 哈希与逐工具摘要映射 */
export function computeMcpToolsSchemaFingerprint(tools: readonly McpToolDescriptor[]): {
  toolsSchemaHash: string
  toolDigests: Record<string, string>
  toolNames: string[]
} {
  const sorted = [...tools].sort((a, b) => a.name.localeCompare(b.name))
  const toolDigests: Record<string, string> = {}
  const toolNames: string[] = []
  const lines: string[] = []

  for (const tool of sorted) {
    const digest = computeSingleMcpToolDigest(tool)
    toolDigests[tool.name] = digest
    toolNames.push(tool.name)
    lines.push(`${tool.name}\0${digest}`)
  }

  const toolsSchemaHash = createHash('sha256').update(lines.join('\n'), 'utf8').digest('hex')
  return { toolsSchemaHash, toolDigests, toolNames }
}

/** 登记或刷新受信任 Skill 的全树 Merkle 锁 */
export function recordTrustedSkill(
  projectDir: string,
  input: {
    id: string
    files: readonly ScannedFileEntry[]
    riskLevel: CapabilityRiskLevel
    trustScore: number
    sourceUrl?: string
    approvedBy?: 'auto-scan' | 'user-approved'
  },
  options: { scaleDir?: string } = {},
): TrustedSkillLockEntry {
  const lock = readTrustLock(projectDir, options.scaleDir)
  const merkleHash = computeFilesMerkleHash(input.files)
  const skillMdFile = input.files.find(f => f.path.replace(/\\/g, '/').toLowerCase() === 'skill.md')
  const skillMdSha256 = createHash('sha256')
    .update((skillMdFile?.content ?? '').replace(/\r\n/g, '\n'), 'utf8')
    .digest('hex')

  const entry: TrustedSkillLockEntry = {
    id: input.id,
    merkleHash,
    skillMdSha256,
    riskLevel: input.riskLevel,
    trustScore: input.trustScore,
    filesCount: input.files.length,
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    approvedAt: new Date().toISOString(),
    approvedBy: input.approvedBy ?? 'auto-scan',
  }

  lock.skills[input.id] = entry
  writeTrustLock(projectDir, lock, options.scaleDir)
  return entry
}

/** 核验 Skill 当前文件树是否与 `.scale/trust.lock.json` 一致 */
export function verifySkillTrustLock(
  projectDir: string,
  input: { id: string; files: readonly ScannedFileEntry[] },
  options: { scaleDir?: string } = {},
): SkillTrustVerifyResult {
  const lock = readTrustLock(projectDir, options.scaleDir)
  const actualHash = computeFilesMerkleHash(input.files)
  const pinned = lock.skills[input.id]

  if (!pinned) {
    return {
      status: 'unregistered',
      skillId: input.id,
      actualHash,
      reason: `Skill "${input.id}" 尚未在 trust.lock.json 中登记基线`,
    }
  }
  if (pinned.merkleHash !== actualHash) {
    return {
      status: 'drifted',
      skillId: input.id,
      expectedHash: pinned.merkleHash,
      actualHash,
      reason: `Skill "${input.id}" 文件树哈希发生漂移（可能被篡改或未经过安全更新流程）`,
    }
  }
  return {
    status: 'trusted',
    skillId: input.id,
    expectedHash: pinned.merkleHash,
    actualHash,
    reason: `Skill "${input.id}" 全树 Merkle 哈希校验通过`,
  }
}

/** 登记或刷新受信任 MCP 服务器的工具定义锁（防 Rug-Pull 基线） */
export function recordTrustedMcpServer(
  projectDir: string,
  input: {
    serverId: string
    tools: readonly McpToolDescriptor[]
    riskLevel: CapabilityRiskLevel
    trustScore: number
    transport: 'stdio' | 'sse' | 'streamable-http'
    allowedEnvKeys?: readonly string[]
    approvedBy?: 'auto-scan' | 'user-approved'
  },
  options: { scaleDir?: string } = {},
): TrustedMcpLockEntry {
  const lock = readTrustLock(projectDir, options.scaleDir)
  const fp = computeMcpToolsSchemaFingerprint(input.tools)

  const entry: TrustedMcpLockEntry = {
    serverId: input.serverId,
    toolsSchemaHash: fp.toolsSchemaHash,
    toolDigests: fp.toolDigests,
    toolNames: fp.toolNames,
    riskLevel: input.riskLevel,
    trustScore: input.trustScore,
    transport: input.transport,
    allowedEnvKeys: [...new Set(input.allowedEnvKeys ?? [])].sort(),
    approvedAt: new Date().toISOString(),
    approvedBy: input.approvedBy ?? 'auto-scan',
  }

  lock.mcpServers[input.serverId] = entry
  writeTrustLock(projectDir, lock, options.scaleDir)
  return entry
}

/** 核验实时 MCP `tools/list` 是否发生 Rug-Pull 静默篡改，并返回精确工具级 Diff */
export function verifyMcpTrustLock(
  projectDir: string,
  serverId: string,
  liveTools: readonly McpToolDescriptor[],
  options: { scaleDir?: string } = {},
): McpTrustVerifyResult {
  const lock = readTrustLock(projectDir, options.scaleDir)
  const fp = computeMcpToolsSchemaFingerprint(liveTools)
  const pinned = lock.mcpServers[serverId]

  if (!pinned) {
    return {
      status: 'unregistered',
      serverId,
      actualHash: fp.toolsSchemaHash,
      addedTools: fp.toolNames,
      removedTools: [],
      changedTools: [],
      reason: `MCP 服务器 "${serverId}" 尚未在 trust.lock.json 中建立工具定义基线`,
    }
  }

  if (pinned.toolsSchemaHash === fp.toolsSchemaHash) {
    return {
      status: 'trusted',
      serverId,
      expectedHash: pinned.toolsSchemaHash,
      actualHash: fp.toolsSchemaHash,
      addedTools: [],
      removedTools: [],
      changedTools: [],
      reason: `MCP 服务器 "${serverId}" 工具定义指纹一致（共 ${fp.toolNames.length} 个工具）`,
    }
  }

  const prevDigests = pinned.toolDigests ?? {}
  const addedTools: string[] = []
  const removedTools: string[] = []
  const changedTools: string[] = []

  for (const [name, digest] of Object.entries(fp.toolDigests)) {
    if (!(name in prevDigests)) {
      addedTools.push(name)
    } else if (prevDigests[name] !== digest) {
      changedTools.push(name)
    }
  }
  for (const oldName of Object.keys(prevDigests)) {
    if (!(oldName in fp.toolDigests)) {
      removedTools.push(oldName)
    }
  }

  const parts: string[] = []
  if (changedTools.length > 0) parts.push(`篡改工具: ${changedTools.join(', ')}`)
  if (addedTools.length > 0) parts.push(`新增工具: ${addedTools.join(', ')}`)
  if (removedTools.length > 0) parts.push(`移除工具: ${removedTools.join(', ')}`)

  return {
    status: 'rug-pull-drift',
    serverId,
    expectedHash: pinned.toolsSchemaHash,
    actualHash: fp.toolsSchemaHash,
    addedTools: addedTools.sort(),
    removedTools: removedTools.sort(),
    changedTools: changedTools.sort(),
    reason: `检测到 MCP "${serverId}" 工具定义漂移（疑似 Rug-Pull）：${parts.join('；') || 'Schema 哈希变化'}`,
  }
}

/** 登记受信任外部 CLI 工具基线 */
export function recordTrustedCliTool(
  projectDir: string,
  entry: Omit<TrustedCliLockEntry, 'approvedAt'>,
  options: { scaleDir?: string } = {},
): TrustedCliLockEntry {
  const lock = readTrustLock(projectDir, options.scaleDir)
  const next: TrustedCliLockEntry = {
    ...entry,
    approvedAt: new Date().toISOString(),
  }
  lock.cliTools[entry.command] = next
  writeTrustLock(projectDir, lock, options.scaleDir)
  return next
}

function sortRecordKeys<T>(record: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {}
  for (const key of Object.keys(record).sort()) {
    out[key] = record[key]!
  }
  return out
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map(item => stableStringify(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map(k => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}
