// SCALE Engine — Base-Ancestor 3-Way Merge Multi-Device Cloud Sync Engine
// Zero-config discovery + AES-256-GCM E2EE + automatic pre-pull rollback snapshots + conflict ledger.

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { getVaultSecret, setVaultSecret } from '../security/CredentialVault.js'
import {
  CLOUD_SYNC_DEFAULT_DOMAINS,
  type CloudSyncConfig,
  type CloudSyncConflictItem,
  type CloudSyncCredentialsPresence,
  type CloudSyncDiffPreview,
  type CloudSyncDomainId,
  type CloudSyncPortablePack,
  type CloudSyncProvider,
  type CloudSyncRecordMeta,
  type CloudSyncReport,
  type CloudSyncSnapshotItem,
  type CloudSyncStatusSnapshot,
} from '../shared/cloudSyncTypes.js'
import {
  applyRemoteDomainRecord,
  buildDomainCatalogWithCounts,
  collectLocalDomainRecords,
  resolveLocalPathForSyncKey,
} from './collectors.js'
import { decryptOrPassThrough, encryptSyncPayload } from './crypto.js'
import {
  createCloudSyncDriver,
  detectLocalCloudTargets,
  type SyncCredentials,
  type SyncRemoteDriver,
} from './drivers.js'

const VAULT_KEYS = {
  webdavUsername: 'sync.webdav_username',
  webdavPassword: 'sync.webdav_password',
  s3AccessKeyId: 'sync.s3_ak',
  s3SecretAccessKey: 'sync.s3_sk',
  gitToken: 'sync.git_token',
  e2eePassphrase: 'sync.e2ee_passphrase',
} as const

interface RemoteManifest {
  schemaVersion: 1
  updatedAt: string
  encrypted: boolean
  records: Record<string, CloudSyncRecordMeta>
}

interface BaseStateFile {
  version: 1
  updatedAt: string
  agreed: Record<string, { rev: number; hash: string }>
}

interface DeviceFile {
  deviceId: string
  deviceName: string
  createdAt: string
}

export interface SaveCloudSyncConfigInput {
  provider?: CloudSyncProvider
  enabled?: boolean
  endpoint?: string
  bucket?: string
  region?: string
  folderPath?: string
  remoteUrl?: string
  branch?: string
  e2eeEnabled?: boolean
  autoSyncOnChange?: boolean
  domains?: Partial<Record<CloudSyncDomainId, boolean>>
  credentials?: {
    webdavUsername?: string
    webdavPassword?: string
    s3AccessKeyId?: string
    s3SecretAccessKey?: string
    gitToken?: string
    e2eePassphrase?: string
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf-8').digest('hex')
}

function readJson<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) return fallback
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8')) as T
  } catch {
    return fallback
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8')
  renameSync(tmp, filePath)
}

function snippet(text: string, max = 380): string {
  const clean = text.trim()
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

function isPlainJsonObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function deepEqualJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function mergeJsonObjectThreeWay(
  base: Record<string, unknown>,
  local: Record<string, unknown>,
  remote: Record<string, unknown>,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const keys = new Set([...Object.keys(base), ...Object.keys(local), ...Object.keys(remote)])
  const merged: Record<string, unknown> = {}
  for (const k of keys) {
    const inBase = Object.prototype.hasOwnProperty.call(base, k)
    const inLocal = Object.prototype.hasOwnProperty.call(local, k)
    const inRemote = Object.prototype.hasOwnProperty.call(remote, k)
    const bVal = base[k]
    const lVal = local[k]
    const rVal = remote[k]

    const localSameAsBase = inLocal === inBase && (!inLocal || deepEqualJson(lVal, bVal))
    const remoteSameAsBase = inRemote === inBase && (!inRemote || deepEqualJson(rVal, bVal))

    if (localSameAsBase && !remoteSameAsBase) {
      if (inRemote) merged[k] = rVal
      continue
    }
    if (remoteSameAsBase && !localSameAsBase) {
      if (inLocal) merged[k] = lVal
      continue
    }
    if (inLocal === inRemote && (!inLocal || deepEqualJson(lVal, rVal))) {
      if (inLocal) merged[k] = lVal
      continue
    }
    if (inLocal && inRemote && isPlainJsonObject(lVal) && isPlainJsonObject(rVal)) {
      const subBase = isPlainJsonObject(bVal) ? bVal : {}
      const sub = mergeJsonObjectThreeWay(subBase, lVal, rVal)
      if (!sub.ok) return { ok: false }
      merged[k] = sub.value
      continue
    }
    return { ok: false }
  }
  return { ok: true, value: merged }
}

/**
 * 针对 JSON 配置记录的字段级三方合并（Base-Ancestor 3-Way JSON Merge）：
 * 当两台设备修改了同一 JSON 文件的不同键时自动无冲突合并，修改同一键产生不同值时安全回退冲突账本。
 */
export function tryThreeWayJsonMerge(
  baseContent: string | null,
  localContent: string,
  remoteContent: string,
): { merged: true; content: string } | { merged: false } {
  if (!baseContent) return { merged: false }
  try {
    const baseObj = JSON.parse(baseContent) as unknown
    const localObj = JSON.parse(localContent) as unknown
    const remoteObj = JSON.parse(remoteContent) as unknown
    if (!isPlainJsonObject(baseObj) || !isPlainJsonObject(localObj) || !isPlainJsonObject(remoteObj)) {
      return { merged: false }
    }
    const res = mergeJsonObjectThreeWay(baseObj, localObj, remoteObj)
    if (!res.ok) return { merged: false }
    return { merged: true, content: `${JSON.stringify(res.value, null, 2)}\n` }
  } catch {
    return { merged: false }
  }
}

const activeSyncLocks = new Set<string>()
const STALE_LOCK_MS = 60_000

export class CloudSyncEngine {
  readonly homeDir: string
  readonly syncHome: string
  readonly configPath: string
  readonly basePath: string
  readonly baseCacheDir: string
  readonly lockPath: string
  readonly conflictsPath: string
  readonly lastReportPath: string
  readonly devicePath: string
  readonly snapshotsDir: string

  constructor(homeDir: string) {
    this.homeDir = homeDir
    this.syncHome = join(homeDir, '.scale', 'sync')
    this.configPath = join(homeDir, '.scale', 'cloud-sync.json')
    this.basePath = join(this.syncHome, 'base.json')
    this.baseCacheDir = join(this.syncHome, 'base-cache')
    this.lockPath = join(this.syncHome, '.sync.lock')
    this.conflictsPath = join(this.syncHome, 'conflicts.json')
    this.lastReportPath = join(this.syncHome, 'last-report.json')
    this.devicePath = join(this.syncHome, 'device.json')
    this.snapshotsDir = join(this.syncHome, 'snapshots')
  }

  private baseCacheFileFor(key: string): string {
    return join(this.baseCacheDir, `${sha256(key)}.base`)
  }

  private readBaseSnapshot(key: string): string | null {
    const fp = this.baseCacheFileFor(key)
    if (!existsSync(fp)) return null
    try { return readFileSync(fp, 'utf-8') } catch { return null }
  }

  private writeBaseSnapshot(key: string, content: string): void {
    try {
      mkdirSync(this.baseCacheDir, { recursive: true })
      const fp = this.baseCacheFileFor(key)
      const tmp = `${fp}.${randomUUID().slice(0, 6)}.tmp`
      writeFileSync(tmp, content, 'utf-8')
      renameSync(tmp, fp)
    } catch { /* non-fatal cache write */ }
  }

  private acquireLock(): void {
    if (activeSyncLocks.has(this.lockPath)) {
      throw new Error('云同步任务正在执行中，请等待本次同步完成后再试')
    }
    mkdirSync(this.syncHome, { recursive: true })
    if (existsSync(this.lockPath)) {
      try {
        const st = statSync(this.lockPath)
        const raw = JSON.parse(readFileSync(this.lockPath, 'utf-8')) as { pid?: number }
        let alive = false
        if (typeof raw.pid === 'number' && raw.pid > 0) {
          try { process.kill(raw.pid, 0); alive = true } catch { alive = false }
        }
        if (alive && Date.now() - st.mtimeMs < STALE_LOCK_MS) {
          throw new Error(`另一进程 (PID ${raw.pid}) 正在执行云同步，已拦截并发写入冲突`)
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('并发写入冲突')) throw err
      }
      rmSync(this.lockPath, { force: true })
    }
    writeFileSync(this.lockPath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }), { flag: 'wx' })
    activeSyncLocks.add(this.lockPath)
  }

  private releaseLock(): void {
    activeSyncLocks.delete(this.lockPath)
    try { rmSync(this.lockPath, { force: true }) } catch { /* ignore */ }
  }

  getDevice(): DeviceFile {
    const existing = readJson<Partial<DeviceFile>>(this.devicePath, {})
    if (existing.deviceId && existing.deviceName) {
      return existing as DeviceFile
    }
    const created: DeviceFile = {
      deviceId: `dev_${randomUUID().slice(0, 12)}`,
      deviceName: hostname() || 'scale-device',
      createdAt: new Date().toISOString(),
    }
    writeJsonAtomic(this.devicePath, created)
    return created
  }

  getConfig(): CloudSyncConfig {
    const raw = readJson<Partial<CloudSyncConfig>>(this.configPath, {})
    return {
      schemaVersion: 1,
      provider: raw.provider && ['none', 'folder', 'webdav', 's3', 'git'].includes(raw.provider) ? raw.provider : 'none',
      enabled: Boolean(raw.enabled && raw.provider && raw.provider !== 'none'),
      endpoint: raw.endpoint,
      bucket: raw.bucket,
      region: raw.region ?? 'auto',
      folderPath: raw.folderPath,
      remoteUrl: raw.remoteUrl,
      branch: raw.branch ?? 'main',
      e2eeEnabled: raw.e2eeEnabled !== false,
      autoSyncOnChange: Boolean(raw.autoSyncOnChange),
      domains: { ...CLOUD_SYNC_DEFAULT_DOMAINS, ...(raw.domains ?? {}) },
      deviceId: raw.deviceId,
      deviceName: raw.deviceName,
      lastSyncedAt: raw.lastSyncedAt,
      lastSyncSummary: raw.lastSyncSummary,
    }
  }

  readCredentials(): SyncCredentials {
    const h = { homeDir: this.homeDir }
    return {
      webdavUsername: getVaultSecret(VAULT_KEYS.webdavUsername, h) ?? undefined,
      webdavPassword: getVaultSecret(VAULT_KEYS.webdavPassword, h) ?? undefined,
      s3AccessKeyId: getVaultSecret(VAULT_KEYS.s3AccessKeyId, h) ?? undefined,
      s3SecretAccessKey: getVaultSecret(VAULT_KEYS.s3SecretAccessKey, h) ?? undefined,
      gitToken: getVaultSecret(VAULT_KEYS.gitToken, h) ?? undefined,
      e2eePassphrase: getVaultSecret(VAULT_KEYS.e2eePassphrase, h) ?? undefined,
    }
  }

  getCredentialsPresence(): CloudSyncCredentialsPresence {
    const c = this.readCredentials()
    return {
      hasWebdavCredentials: Boolean(c.webdavUsername && c.webdavPassword),
      hasS3Credentials: Boolean(c.s3AccessKeyId && c.s3SecretAccessKey),
      hasGitToken: Boolean(c.gitToken),
      hasE2eePassphrase: Boolean(c.e2eePassphrase),
    }
  }

  saveConfig(input: SaveCloudSyncConfigInput): CloudSyncConfig {
    const current = this.getConfig()
    const device = this.getDevice()
    const nextProvider = input.provider ?? current.provider
    const nextDomains = { ...current.domains, ...(input.domains ?? {}) }
    const nextE2ee = input.e2eeEnabled ?? current.e2eeEnabled

    if (input.credentials) {
      const h = { homeDir: this.homeDir }
      for (const [field, vaultKey] of Object.entries(VAULT_KEYS) as Array<[keyof typeof VAULT_KEYS, string]>) {
        const val = input.credentials[field]
        if (typeof val === 'string' && val.trim()) {
          setVaultSecret(vaultKey, val.trim(), h)
        }
      }
    }

    const updated: CloudSyncConfig = {
      ...current,
      provider: nextProvider,
      enabled: input.enabled ?? (nextProvider !== 'none'),
      endpoint: input.endpoint !== undefined ? input.endpoint.trim() || undefined : current.endpoint,
      bucket: input.bucket !== undefined ? input.bucket.trim() || undefined : current.bucket,
      region: input.region !== undefined ? input.region.trim() || 'auto' : current.region,
      folderPath: input.folderPath !== undefined ? input.folderPath.trim() || undefined : current.folderPath,
      remoteUrl: input.remoteUrl !== undefined ? input.remoteUrl.trim() || undefined : current.remoteUrl,
      branch: input.branch !== undefined ? input.branch.trim() || 'main' : current.branch,
      e2eeEnabled: nextE2ee,
      autoSyncOnChange: input.autoSyncOnChange ?? current.autoSyncOnChange,
      domains: nextDomains,
      deviceId: device.deviceId,
      deviceName: device.deviceName,
    }
    writeJsonAtomic(this.configPath, updated)
    return updated
  }

  listConflicts(): CloudSyncConflictItem[] {
    const raw = readJson<CloudSyncConflictItem[]>(this.conflictsPath, [])
    return Array.isArray(raw) ? raw : []
  }

  private saveConflicts(items: CloudSyncConflictItem[]): void {
    writeJsonAtomic(this.conflictsPath, items)
  }

  listSnapshots(): CloudSyncSnapshotItem[] {
    if (!existsSync(this.snapshotsDir)) return []
    const items: CloudSyncSnapshotItem[] = []
    for (const id of readdirSync(this.snapshotsDir)) {
      const meta = readJson<CloudSyncSnapshotItem | null>(join(this.snapshotsDir, id, 'manifest.json'), null)
      if (meta?.id) items.push(meta)
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 15)
  }

  private createSnapshot(label: string, projectDir?: string | null, scaleDir?: string): string {
    const id = `snap_${new Date().toISOString().replace(/[:.]/g, '-')}_${randomUUID().slice(0, 5)}`
    const dir = join(this.snapshotsDir, id)
    const allEnabled: Record<CloudSyncDomainId, boolean> = {
      standards: true, prompts: true, skillsManifest: true, contentStudio: true,
      memoryHub: true, editorialDrafts: true, encryptedVault: false,
    }
    const records = collectLocalDomainRecords({
      homeDir: this.homeDir,
      projectDir,
      scaleDir,
      enabledDomains: allEnabled,
      includeVaultPlaintext: false,
    })
    let totalBytes = 0
    for (const r of records) totalBytes += r.bytes
    const meta: CloudSyncSnapshotItem = {
      id,
      label,
      createdAt: new Date().toISOString(),
      fileCount: records.length,
      totalBytes,
    }
    writeJsonAtomic(join(dir, 'manifest.json'), meta)
    writeJsonAtomic(join(dir, 'records.json'), records)
    return id
  }

  restoreSnapshot(snapshotId: string, projectDir?: string | null, scaleDir?: string): { ok: boolean; restored: number; error?: string } {
    if (!snapshotId || snapshotId.includes('..') || snapshotId.includes('/') || snapshotId.includes('\\')) {
      return { ok: false, restored: 0, error: '无效的快照 ID' }
    }
    const file = join(this.snapshotsDir, snapshotId, 'records.json')
    if (!existsSync(file)) return { ok: false, restored: 0, error: '未找到对应本地快照' }
    const records = readJson<Array<{ key: string; content: string }>>(file, [])
    let restored = 0
    for (const r of records) {
      if (applyRemoteDomainRecord(r.key, r.content, { homeDir: this.homeDir, projectDir, scaleDir })) {
        restored += 1
      }
    }
    return { ok: true, restored }
  }

  getStatusSnapshot(projectDir?: string | null, scaleDir?: string): CloudSyncStatusSnapshot {
    const device = this.getDevice()
    const lastReport = readJson<CloudSyncReport | undefined>(this.lastReportPath, undefined)
    return {
      config: this.getConfig(),
      credentials: this.getCredentialsPresence(),
      domains: buildDomainCatalogWithCounts({ homeDir: this.homeDir, projectDir, scaleDir }),
      detectedTargets: detectLocalCloudTargets(this.homeDir),
      pendingConflicts: this.listConflicts(),
      snapshots: this.listSnapshots(),
      lastReport,
      deviceId: device.deviceId,
      deviceName: device.deviceName,
    }
  }

  async testConnection(customDriver?: SyncRemoteDriver): Promise<{ ok: boolean; detail: string }> {
    try {
      const driver = customDriver ?? createCloudSyncDriver(this.syncHome, this.getConfig(), this.readCredentials())
      return await driver.testConnection()
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) }
    }
  }

  private async fetchManifest(driver: SyncRemoteDriver, passphrase?: string): Promise<RemoteManifest> {
    const raw = await driver.getObject('remote-manifest.json')
    if (!raw) return { schemaVersion: 1, updatedAt: new Date().toISOString(), encrypted: Boolean(passphrase), records: {} }
    const plain = decryptOrPassThrough(raw, passphrase)
    const parsed = JSON.parse(plain) as Partial<RemoteManifest>
    return {
      schemaVersion: 1,
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      encrypted: Boolean(parsed.encrypted),
      records: parsed.records && typeof parsed.records === 'object' ? parsed.records : {},
    }
  }

  async checkRemoteDiff(options: { projectDir?: string | null; scaleDir?: string; driver?: SyncRemoteDriver } = {}): Promise<CloudSyncDiffPreview> {
    const cfg = this.getConfig()
    const creds = this.readCredentials()
    try {
      const driver = options.driver ?? createCloudSyncDriver(this.syncHome, cfg, creds)
      const manifest = await this.fetchManifest(driver, creds.e2eePassphrase)
      const base = readJson<BaseStateFile>(this.basePath, { version: 1, updatedAt: '', agreed: {} })
      const localRecords = collectLocalDomainRecords({
        homeDir: this.homeDir,
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        enabledDomains: cfg.domains,
        includeVaultPlaintext: Boolean(cfg.domains.encryptedVault && cfg.e2eeEnabled && creds.e2eePassphrase),
      })
      const localMap = new Map(localRecords.map(r => [r.key, { rec: r, hash: sha256(r.content) }]))

      let remoteOnlyCount = 0
      let localOnlyCount = 0
      let fastForwardPullCount = 0
      let fastForwardPushCount = 0
      const conflicts: CloudSyncDiffPreview['conflicts'] = []

      for (const [key, rMeta] of Object.entries(manifest.records)) {
        if (!cfg.domains[rMeta.domain]) continue
        const local = localMap.get(key)
        if (!local) {
          if (!rMeta.deleted) remoteOnlyCount += 1
          continue
        }
        if (local.hash === rMeta.hash) continue
        const agreed = base.agreed[key]
        const localChanged = !agreed || local.hash !== agreed.hash
        const remoteChanged = !agreed || rMeta.hash !== agreed.hash
        if (localChanged && remoteChanged) {
          conflicts.push({ key, domain: rMeta.domain, localRev: agreed?.rev ?? 0, remoteRev: rMeta.rev })
        } else if (remoteChanged) {
          fastForwardPullCount += 1
        } else if (localChanged) {
          fastForwardPushCount += 1
        }
      }

      for (const key of localMap.keys()) {
        if (!manifest.records[key]) localOnlyCount += 1
      }

      return {
        ok: true,
        provider: driver.provider,
        remoteOnlyCount,
        localOnlyCount,
        fastForwardPullCount,
        fastForwardPushCount,
        trueConflictsCount: conflicts.length,
        conflicts,
      }
    } catch (err) {
      return {
        ok: false,
        provider: cfg.provider,
        remoteOnlyCount: 0,
        localOnlyCount: 0,
        fastForwardPullCount: 0,
        fastForwardPushCount: 0,
        trueConflictsCount: 0,
        conflicts: [],
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async syncNow(options: {
    direction?: 'both' | 'push' | 'pull'
    projectDir?: string | null
    scaleDir?: string
    driver?: SyncRemoteDriver
  } = {}): Promise<CloudSyncReport> {
    this.acquireLock()
    try {
      return await this.syncNowLocked(options)
    } finally {
      this.releaseLock()
    }
  }

  private async syncNowLocked(options: {
    direction?: 'both' | 'push' | 'pull'
    projectDir?: string | null
    scaleDir?: string
    driver?: SyncRemoteDriver
  }): Promise<CloudSyncReport> {
    const startMs = Date.now()
    const direction = options.direction ?? 'both'
    const cfg = this.getConfig()
    const creds = this.readCredentials()
    const device = this.getDevice()
    const e2ee = Boolean(cfg.e2eeEnabled)
    const passphrase = creds.e2eePassphrase

    if (e2ee && !passphrase) {
      throw new Error('已开启 E2EE 端到端加密，请先填写并保存同步主口令（或临时关闭 E2EE）')
    }
    if (cfg.domains.encryptedVault && !e2ee) {
      throw new Error('同步 API 密钥凭据库 (Vault) 时必须开启 E2EE 端到端加密')
    }

    const driver = options.driver ?? createCloudSyncDriver(this.syncHome, cfg, creds)
    const manifest = await this.fetchManifest(driver, passphrase)
    const base = readJson<BaseStateFile>(this.basePath, { version: 1, updatedAt: '', agreed: {} })
    const localRecords = collectLocalDomainRecords({
      homeDir: this.homeDir,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      enabledDomains: cfg.domains,
      includeVaultPlaintext: Boolean(cfg.domains.encryptedVault && e2ee && passphrase),
    })
    const localMap = new Map(localRecords.map(r => [r.key, { rec: r, hash: sha256(r.content) }]))

    const conflicts = this.listConflicts()
    let pulled = 0
    let pushed = 0
    let skipped = 0
    let conflictsCount = 0
    let snapshotId: string | undefined

    // 1. Pull phase with Base-Ancestor 3-way merge
    if (direction === 'both' || direction === 'pull') {
      for (const [key, rMeta] of Object.entries(manifest.records)) {
        if (!cfg.domains[rMeta.domain] || rMeta.deleted) continue
        const local = localMap.get(key)
        if (local && local.hash === rMeta.hash) {
          base.agreed[key] = { rev: rMeta.rev, hash: rMeta.hash }
          continue
        }
        const agreed = base.agreed[key]
        const localChanged = local ? (!agreed || local.hash !== agreed.hash) : false
        const remoteChanged = !agreed || rMeta.hash !== agreed.hash
        if (local && !remoteChanged && localChanged) continue

        const rawRemote = await driver.getObject(`records/${key}`)
        if (!rawRemote) { skipped += 1; continue }
        const remoteContent = decryptOrPassThrough(rawRemote, passphrase)

        if (local && localChanged && remoteChanged) {
          // Attempt lossless field-level 3-way merge for JSON configuration records before flagging a conflict
          if (key.toLowerCase().endsWith('.json')) {
            const jsonMerge = tryThreeWayJsonMerge(this.readBaseSnapshot(key), local.rec.content, remoteContent)
            if (jsonMerge.merged) {
              if (!snapshotId) {
                snapshotId = this.createSnapshot('同步前自动备份', options.projectDir, options.scaleDir)
              }
              if (applyRemoteDomainRecord(key, jsonMerge.content, { homeDir: this.homeDir, projectDir: options.projectDir, scaleDir: options.scaleDir })) {
                const mergedHash = sha256(jsonMerge.content)
                pulled += 1
                // Keep base.agreed pointing to remote hash so Push phase automatically uploads the merged result
                base.agreed[key] = { rev: rMeta.rev, hash: rMeta.hash }
                localMap.set(key, {
                  rec: { key, domain: rMeta.domain, content: jsonMerge.content, bytes: Buffer.byteLength(jsonMerge.content, 'utf-8') },
                  hash: mergedHash,
                })
                continue
              }
            }
          }

          const conflictId = `cnf_${sha256(`${key}:${rMeta.hash}`).slice(0, 10)}`
          if (!conflicts.some(c => c.id === conflictId)) {
            conflicts.push({
              id: conflictId,
              key,
              domain: rMeta.domain,
              detectedAt: new Date().toISOString(),
              remoteDevice: rMeta.updatedByDevice,
              localPreview: snippet(local.rec.content),
              remotePreview: snippet(remoteContent),
              localHash: local.hash,
              remoteHash: rMeta.hash,
              remoteRev: rMeta.rev,
              remoteContent,
            })
          }
          conflictsCount += 1
          continue
        }

        if (!snapshotId) {
          snapshotId = this.createSnapshot('同步前自动备份', options.projectDir, options.scaleDir)
        }
        if (applyRemoteDomainRecord(key, remoteContent, { homeDir: this.homeDir, projectDir: options.projectDir, scaleDir: options.scaleDir })) {
          pulled += 1
          base.agreed[key] = { rev: rMeta.rev, hash: rMeta.hash }
          this.writeBaseSnapshot(key, remoteContent)
          localMap.set(key, {
            rec: { key, domain: rMeta.domain, content: remoteContent, bytes: Buffer.byteLength(remoteContent, 'utf-8') },
            hash: rMeta.hash,
          })
        } else {
          skipped += 1
        }
      }
    }

    // 2. Push phase
    if (direction === 'both' || direction === 'push') {
      const conflictedKeys = new Set(conflicts.map(c => c.key))
      for (const [key, localEntry] of localMap.entries()) {
        if (conflictedKeys.has(key)) continue
        const rMeta = manifest.records[key]
        if (rMeta && rMeta.hash === localEntry.hash) {
          base.agreed[key] = { rev: rMeta.rev, hash: rMeta.hash }
          continue
        }
        if (rMeta && direction === 'both') {
          const agreed = base.agreed[key]
          const localChanged = !agreed || localEntry.hash !== agreed.hash
          if (!localChanged) continue
        }
        const payload = e2ee && passphrase ? encryptSyncPayload(localEntry.rec.content, passphrase) : localEntry.rec.content
        await driver.putObject(`records/${key}`, payload)
        const nextRev = (rMeta?.rev ?? 0) + 1
        manifest.records[key] = {
          key,
          domain: localEntry.rec.domain,
          hash: localEntry.hash,
          rev: nextRev,
          updatedAt: new Date().toISOString(),
          updatedByDevice: device.deviceName,
          bytes: localEntry.rec.bytes,
        }
        base.agreed[key] = { rev: nextRev, hash: localEntry.hash }
        this.writeBaseSnapshot(key, localEntry.rec.content)
        pushed += 1
      }

      if (pushed > 0) {
        manifest.updatedAt = new Date().toISOString()
        manifest.encrypted = e2ee
        const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
        const manifestPayload = e2ee && passphrase ? encryptSyncPayload(manifestText, passphrase) : manifestText
        await driver.putObject('remote-manifest.json', manifestPayload)
        if (driver.finalizePush) {
          await driver.finalizePush(`scale-sync: pushed ${pushed} item(s) from ${device.deviceName}`)
        }
      }
    }

    base.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.basePath, base)
    this.saveConflicts(conflicts)

    const syncedAt = new Date().toISOString()
    const summaryMessage = conflictsCount > 0
      ? `同步完成：拉取 ${pulled} · 推送 ${pushed} · 发现 ${conflictsCount} 项冲突待确认`
      : `同步完成：拉取 ${pulled} · 推送 ${pushed}${skipped > 0 ? ` · 跳过 ${skipped}` : ''}`

    const report: CloudSyncReport = {
      ok: true,
      provider: driver.provider,
      direction,
      encrypted: e2ee,
      pulled,
      pushed,
      skipped,
      conflictsCount,
      snapshotId,
      syncedAt,
      durationMs: Date.now() - startMs,
      summaryMessage,
    }
    writeJsonAtomic(this.lastReportPath, report)
    writeJsonAtomic(this.configPath, { ...cfg, lastSyncedAt: syncedAt, lastSyncSummary: summaryMessage })
    return report
  }

  resolveConflict(
    conflictId: string,
    resolution: 'keep-local' | 'use-remote' | 'keep-both',
    options: { projectDir?: string | null; scaleDir?: string } = {},
  ): { ok: boolean; remaining: number; error?: string } {
    const conflicts = this.listConflicts()
    const target = conflicts.find(c => c.id === conflictId)
    if (!target) return { ok: false, remaining: conflicts.length, error: '冲突项不存在或已处理' }

    const base = readJson<BaseStateFile>(this.basePath, { version: 1, updatedAt: '', agreed: {} })
    if (resolution === 'use-remote') {
      this.createSnapshot('冲突采用远端前备份', options.projectDir, options.scaleDir)
      applyRemoteDomainRecord(target.key, target.remoteContent, { homeDir: this.homeDir, projectDir: options.projectDir, scaleDir: options.scaleDir })
      base.agreed[target.key] = { rev: target.remoteRev, hash: target.remoteHash }
    } else if (resolution === 'keep-both') {
      applyRemoteDomainRecord(target.key, target.remoteContent, {
        homeDir: this.homeDir,
        projectDir: options.projectDir,
        scaleDir: options.scaleDir,
        suffix: `remote-${target.remoteDevice.replace(/[^a-zA-Z0-9_-]/g, '') || 'copy'}`,
      })
      base.agreed[target.key] = { rev: target.remoteRev, hash: target.localHash }
    } else {
      const localPath = resolveLocalPathForSyncKey(target.key, this.homeDir, options.projectDir, options.scaleDir)
      if (localPath && existsSync(localPath)) {
        const localHash = sha256(readFileSync(localPath, 'utf-8'))
        base.agreed[target.key] = { rev: target.remoteRev, hash: localHash }
      }
    }
    base.updatedAt = new Date().toISOString()
    writeJsonAtomic(this.basePath, base)
    const next = conflicts.filter(c => c.id !== conflictId)
    this.saveConflicts(next)
    return { ok: true, remaining: next.length }
  }

  exportPortablePack(options: {
    projectDir?: string | null
    scaleDir?: string
    passphrase?: string
    domains?: Partial<Record<CloudSyncDomainId, boolean>>
  } = {}): CloudSyncPortablePack {
    const cfg = this.getConfig()
    const device = this.getDevice()
    const enabledDomains = { ...cfg.domains, ...(options.domains ?? {}) }
    const effectivePass = options.passphrase?.trim() || this.readCredentials().e2eePassphrase
    const records = collectLocalDomainRecords({
      homeDir: this.homeDir,
      projectDir: options.projectDir,
      scaleDir: options.scaleDir,
      enabledDomains,
      includeVaultPlaintext: Boolean(enabledDomains.encryptedVault && effectivePass),
    })
    const raw = JSON.stringify({ records }, null, 2)
    const encrypted = Boolean(effectivePass)
    return {
      format: 'scale-sync-pack',
      version: 1,
      exportedAt: new Date().toISOString(),
      deviceName: device.deviceName,
      encrypted,
      payload: encrypted && effectivePass ? encryptSyncPayload(raw, effectivePass) : raw,
    }
  }

  importPortablePack(
    pack: CloudSyncPortablePack,
    options: { projectDir?: string | null; scaleDir?: string; passphrase?: string } = {},
  ): { ok: boolean; imported: number; snapshotId: string; error?: string } {
    if (!pack || pack.format !== 'scale-sync-pack' || typeof pack.payload !== 'string') {
      return { ok: false, imported: 0, snapshotId: '', error: '迁移包格式不正确，请选择有效的 scale-sync-pack JSON' }
    }
    const effectivePass = options.passphrase?.trim() || this.readCredentials().e2eePassphrase
    const plain = pack.encrypted ? decryptOrPassThrough(pack.payload, effectivePass) : pack.payload
    const parsed = JSON.parse(plain) as { records?: Array<{ key: string; content: string }> }
    if (!Array.isArray(parsed.records)) {
      return { ok: false, imported: 0, snapshotId: '', error: '迁移包缺少 records 清单' }
    }
    const snapshotId = this.createSnapshot('导入迁移包前备份', options.projectDir, options.scaleDir)
    let imported = 0
    for (const r of parsed.records) {
      if (applyRemoteDomainRecord(r.key, r.content, { homeDir: this.homeDir, projectDir: options.projectDir, scaleDir: options.scaleDir })) {
        imported += 1
      }
    }
    return { ok: true, imported, snapshotId }
  }
}
