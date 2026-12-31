// SCALE Engine — Security Quarantine Manager (Phase S1)
// 为被 SupplyChainScanner 或 TrustLock 拦截的外部 Skill / MCP / CLI 提供安全隔离检疫区：
//   - 默认落盘于 ~/.scale/quarantine/<kind>/<quarantineId>/（不污染任何宿主活动目录）
//   - 严格拦截路径穿越与符号链接逃逸，写入隔离元数据 quarantine.meta.json
//   - 支持列表审计、人工复核后原子释放、单项清除与过期自动清理

import { randomUUID } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { CapabilityRiskLevel } from '../shared/workflowIrTypes.js'
import type {
  ScannedFileEntry,
  SupplyChainFinding,
  SupplyChainScanReport,
  SupplyChainVerdict,
} from './SupplyChainScanner.js'

/** 隔离资产类别 */
export type QuarantineAssetKind = 'skill' | 'mcp' | 'cli'

/** 隔离记录元数据（不包含任何解密凭据） */
export interface QuarantineRecord {
  quarantineId: string
  kind: QuarantineAssetKind
  assetId: string
  quarantinedAt: string
  reason: string
  sourceUrl?: string
  originalPath?: string
  quarantineDir: string
  payloadDir: string
  merkleHash: string
  verdict: SupplyChainVerdict
  trustScore: number
  riskLevel: CapabilityRiskLevel
  filesCount: number
  findings: SupplyChainFinding[]
}

/** 将内存文件集合写入检疫区的参数 */
export interface QuarantineFilesInput {
  kind: QuarantineAssetKind
  assetId: string
  files: readonly ScannedFileEntry[]
  report: SupplyChainScanReport
  reason?: string
  sourceUrl?: string
  originalPath?: string
  homeDir?: string
}

/** 将磁盘目录转入检疫区的参数 */
export interface QuarantineDirectoryInput {
  kind: QuarantineAssetKind
  assetId: string
  sourceDir: string
  report: SupplyChainScanReport
  reason?: string
  removeSource?: boolean
  homeDir?: string
}

/** 人工审核后从检疫区释放的结果 */
export interface QuarantineReleaseResult {
  ok: boolean
  quarantineId: string
  targetDir: string
  filesRestored: number
  error?: string
}

const META_FILE_NAME = 'quarantine.meta.json'
const PAYLOAD_DIR_NAME = 'payload'
const MAX_DIR_FILES = 500
const MAX_FILE_BYTES = 1024 * 1024

/** 返回隔离检疫根目录（默认 ~/.scale/quarantine） */
export function getQuarantineRoot(homeDir: string = homedir()): string {
  return join(homeDir, '.scale', 'quarantine')
}

/** 清洗资产标识为安全目录段名 */
function sanitizeAssetSlug(assetId: string): string {
  const cleaned = assetId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return cleaned || 'unknown-asset'
}

/** 校验并归一化检疫区内的相对文件路径，严格阻断目录穿越 */
function sanitizeQuarantineRelPath(relPath: string): string | null {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\.\//, '').trim()
  if (!normalized || isAbsolute(normalized) || /^[a-zA-Z]:/.test(normalized)) return null
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.includes('\0')) return null
  }
  return segments.join('/')
}

/** 原子写入 UTF-8 文本文件 */
function atomicWriteFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`
  writeFileSync(tmpPath, content, { encoding: 'utf-8', mode: 0o600 })
  renameSync(tmpPath, filePath)
}

/**
 * 将内存中的外部资产文件写入隔离检疫区并记录完整扫描取证元数据。
 */
export function quarantineFiles(input: QuarantineFilesInput): QuarantineRecord {
  const root = getQuarantineRoot(input.homeDir)
  const slug = sanitizeAssetSlug(input.assetId)
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const quarantineId = `${input.kind}-${slug}-${stamp}-${randomUUID().slice(0, 6)}`
  const quarantineDir = join(root, input.kind, quarantineId)
  const payloadDir = join(quarantineDir, PAYLOAD_DIR_NAME)

  mkdirSync(payloadDir, { recursive: true })

  let writtenCount = 0
  for (const file of input.files) {
    const safeRel = sanitizeQuarantineRelPath(file.path)
    if (!safeRel) continue
    const target = resolve(payloadDir, safeRel)
    const relCheck = relative(payloadDir, target)
    if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) continue
    atomicWriteFile(target, file.content)
    writtenCount += 1
  }

  const record: QuarantineRecord = {
    quarantineId,
    kind: input.kind,
    assetId: input.assetId,
    quarantinedAt: new Date().toISOString(),
    reason: input.reason ?? input.report.humanSummary,
    ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
    ...(input.originalPath ? { originalPath: input.originalPath } : {}),
    quarantineDir,
    payloadDir,
    merkleHash: input.report.merkleHash,
    verdict: input.report.verdict,
    trustScore: input.report.trustScore,
    riskLevel: input.report.riskLevel,
    filesCount: writtenCount,
    findings: input.report.findings,
  }

  atomicWriteFile(join(quarantineDir, META_FILE_NAME), `${JSON.stringify(record, null, 2)}\n`)
  return record
}

/**
 * 将磁盘上已存在的不可信/漂移目录复制（可选移出原目录）至隔离检疫区。
 * 自动跳过符号链接，防止目录逃逸。
 */
export function quarantineDirectory(input: QuarantineDirectoryInput): QuarantineRecord {
  const absSource = resolve(input.sourceDir)
  const collected: ScannedFileEntry[] = []

  if (existsSync(absSource)) {
    collectPlainFiles(absSource, absSource, collected)
  }

  const record = quarantineFiles({
    kind: input.kind,
    assetId: input.assetId,
    files: collected,
    report: input.report,
    reason: input.reason,
    originalPath: absSource,
    homeDir: input.homeDir,
  })

  if (input.removeSource && existsSync(absSource)) {
    rmSync(absSource, { recursive: true, force: true })
  }
  return record
}

/** 列出检疫区内的所有隔离记录（按时间倒序） */
export function listQuarantineRecords(
  options: { kind?: QuarantineAssetKind; homeDir?: string } = {},
): QuarantineRecord[] {
  const root = getQuarantineRoot(options.homeDir)
  if (!existsSync(root)) return []

  const kinds: QuarantineAssetKind[] = options.kind ? [options.kind] : ['skill', 'mcp', 'cli']
  const records: QuarantineRecord[] = []

  for (const kind of kinds) {
    const kindDir = join(root, kind)
    if (!existsSync(kindDir)) continue
    let entries: string[]
    try {
      entries = readdirSync(kindDir)
    } catch {
      continue
    }
    for (const entryName of entries) {
      const metaPath = join(kindDir, entryName, META_FILE_NAME)
      if (!existsSync(metaPath)) continue
      try {
        const parsed = JSON.parse(readFileSync(metaPath, 'utf-8')) as QuarantineRecord
        if (parsed && typeof parsed.quarantineId === 'string') {
          records.push(parsed)
        }
      } catch {
        // 忽略损坏的元数据文件，不中断其他记录展示
      }
    }
  }

  return records.sort((a, b) => b.quarantinedAt.localeCompare(a.quarantinedAt))
}

/** 按 quarantineId 查找单条隔离记录 */
export function getQuarantineRecord(
  quarantineId: string,
  options: { homeDir?: string } = {},
): QuarantineRecord | null {
  const target = quarantineId.trim()
  if (!target || target.includes('/') || target.includes('\\') || target.includes('..')) return null
  const all = listQuarantineRecords({ homeDir: options.homeDir })
  return all.find(r => r.quarantineId === target) ?? null
}

/**
 * 人工审查确认后，将隔离记录中的载荷文件释放到指定目标目录，并清理该隔离目录。
 */
export function releaseQuarantineRecord(
  quarantineId: string,
  options: { targetDir: string; overwrite?: boolean; keepRecord?: boolean; homeDir?: string },
): QuarantineReleaseResult {
  const record = getQuarantineRecord(quarantineId, { homeDir: options.homeDir })
  const absTarget = resolve(options.targetDir)
  if (!record) {
    return {
      ok: false,
      quarantineId,
      targetDir: absTarget,
      filesRestored: 0,
      error: `未找到隔离记录: ${quarantineId}`,
    }
  }
  if (!existsSync(record.payloadDir)) {
    return {
      ok: false,
      quarantineId,
      targetDir: absTarget,
      filesRestored: 0,
      error: `隔离载荷目录缺失: ${record.payloadDir}`,
    }
  }
  if (existsSync(absTarget) && !options.overwrite) {
    return {
      ok: false,
      quarantineId,
      targetDir: absTarget,
      filesRestored: 0,
      error: `目标目录已存在（传入 overwrite=true 允许覆盖）: ${absTarget}`,
    }
  }

  const files: ScannedFileEntry[] = []
  collectPlainFiles(record.payloadDir, record.payloadDir, files)
  mkdirSync(absTarget, { recursive: true })

  let restored = 0
  for (const file of files) {
    const safeRel = sanitizeQuarantineRelPath(file.path)
    if (!safeRel) continue
    const dest = resolve(absTarget, safeRel)
    const relCheck = relative(absTarget, dest)
    if (!relCheck || relCheck.startsWith('..') || isAbsolute(relCheck)) continue
    atomicWriteFile(dest, file.content)
    restored += 1
  }

  if (!options.keepRecord) {
    rmSync(record.quarantineDir, { recursive: true, force: true })
  }

  return {
    ok: true,
    quarantineId,
    targetDir: absTarget,
    filesRestored: restored,
  }
}

/** 永久删除单条隔离记录及其载荷 */
export function purgeQuarantineRecord(
  quarantineId: string,
  options: { homeDir?: string } = {},
): boolean {
  const record = getQuarantineRecord(quarantineId, { homeDir: options.homeDir })
  if (!record) return false
  rmSync(record.quarantineDir, { recursive: true, force: true })
  return true
}

/** 清理超过保留天数的过期隔离记录（供 L1 静默自愈调用） */
export function pruneExpiredQuarantine(
  maxAgeDays = 30,
  options: { homeDir?: string; nowMs?: number } = {},
): number {
  const nowMs = options.nowMs ?? Date.now()
  const maxAgeMs = Math.max(1, maxAgeDays) * 24 * 60 * 60 * 1000
  const records = listQuarantineRecords({ homeDir: options.homeDir })
  let pruned = 0
  for (const record of records) {
    const ts = Date.parse(record.quarantinedAt)
    if (!Number.isFinite(ts)) continue
    if (nowMs - ts > maxAgeMs) {
      rmSync(record.quarantineDir, { recursive: true, force: true })
      pruned += 1
    }
  }
  return pruned
}

function collectPlainFiles(rootDir: string, currentDir: string, out: ScannedFileEntry[]): void {
  if (out.length >= MAX_DIR_FILES) return
  const entries = readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (out.length >= MAX_DIR_FILES) return
    if (entry.name === '.git' || entry.name === 'node_modules') continue
    const full = join(currentDir, entry.name)
    const st = lstatSync(full)
    if (st.isSymbolicLink()) continue
    if (st.isDirectory()) {
      collectPlainFiles(rootDir, full, out)
      continue
    }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) continue
    const rel = relative(rootDir, full).split(sep).join('/')
    try {
      const content = readFileSync(full, 'utf8')
      if (content.includes('\0')) continue
      out.push({ path: rel, content })
    } catch {
      // 跳过无法读取的文件
    }
  }
}
