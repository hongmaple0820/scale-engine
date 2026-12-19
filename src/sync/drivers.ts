// SCALE Engine — Zero-Dependency Multi-Protocol Cloud Sync Drivers & Auto-Discovery
// Supports Local Cloud Folder (OneDrive/iCloud/Dropbox/Nutstore), WebDAV, S3 SigV4, and Git.

import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { CloudSyncConfig, CloudSyncProvider, DetectedCloudTarget } from '../shared/cloudSyncTypes.js'

export const SYNC_NAMESPACE = 'scale-engine-sync-v1'

export interface SyncCredentials {
  webdavUsername?: string
  webdavPassword?: string
  s3AccessKeyId?: string
  s3SecretAccessKey?: string
  gitToken?: string
  e2eePassphrase?: string
}

export interface SyncRemoteDriver {
  readonly provider: CloudSyncProvider
  testConnection(): Promise<{ ok: boolean; detail: string }>
  getObject(key: string): Promise<string | null>
  putObject(key: string, content: string): Promise<void>
  finalizePush?(message: string): Promise<void>
}

function atomicWriteUtf8(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${crypto.randomUUID().slice(0, 8)}.tmp`
  writeFileSync(tmp, content, 'utf-8')
  renameSync(tmp, filePath)
}

function safeKeySegments(key: string): string[] {
  const segs = key.split('/').filter(Boolean)
  for (const s of segs) {
    if (s === '.' || s === '..' || s.includes('\\')) {
      throw new Error(`Invalid sync object key segment: ${s}`)
    }
  }
  return segs
}

/** 1. Local Cloud Sync Folder Driver (OneDrive / iCloud / Dropbox / 坚果云 / 百度网盘同步空间) */
export class FolderSyncDriver implements SyncRemoteDriver {
  readonly provider = 'folder' as const
  private readonly rootDir: string

  constructor(folderPath: string) {
    if (!folderPath?.trim()) throw new Error('请选择或填写同步盘目录路径')
    this.rootDir = join(resolve(folderPath.trim()), SYNC_NAMESPACE)
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    mkdirSync(this.rootDir, { recursive: true })
    return { ok: true, detail: `同步目录就绪：${this.rootDir}` }
  }

  async getObject(key: string): Promise<string | null> {
    const full = join(this.rootDir, ...safeKeySegments(key))
    if (!existsSync(full)) return null
    return readFileSync(full, 'utf-8')
  }

  async putObject(key: string, content: string): Promise<void> {
    const full = join(this.rootDir, ...safeKeySegments(key))
    atomicWriteUtf8(full, content)
  }
}

/** 2. Native WebDAV Driver (坚果云 / Nextcloud / Synology NAS / Alist) */
export class WebDavSyncDriver implements SyncRemoteDriver {
  readonly provider = 'webdav' as const
  private readonly baseUrl: string
  private readonly authHeader?: string
  private readonly ensuredDirs = new Set<string>()

  constructor(endpointUrl: string, username?: string, password?: string) {
    if (!endpointUrl?.trim()) throw new Error('请填写 WebDAV 服务地址')
    this.baseUrl = `${endpointUrl.trim().replace(/\/+$/, '')}/${SYNC_NAMESPACE}`
    if (username && password) {
      this.authHeader = `Basic ${Buffer.from(`${username}:${password}`, 'utf-8').toString('base64')}`
    }
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    return { ...(extra ?? {}), ...(this.authHeader ? { Authorization: this.authHeader } : {}) }
  }

  private async ensureCollection(dirRel: string): Promise<void> {
    const parts = dirRel.split('/').filter(Boolean)
    let cur = this.baseUrl
    const mk = async (u: string) => {
      if (this.ensuredDirs.has(u)) return
      const res = await fetch(u, { method: 'MKCOL', headers: this.headers(), signal: AbortSignal.timeout(15000) })
      if (res.status === 200 || res.status === 201 || res.status === 204 || res.status === 301 || res.status === 405 || res.ok) {
        this.ensuredDirs.add(u)
        return
      }
      if (res.status === 401 || res.status === 403) {
        throw new Error(`WebDAV 鉴权失败 (HTTP ${res.status})`)
      }
    }
    await mk(`${cur}/`)
    for (const p of parts) {
      cur = `${cur}/${encodeURIComponent(p)}`
      await mk(`${cur}/`)
    }
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    const res = await fetch(`${this.baseUrl}/`, {
      method: 'PROPFIND',
      headers: this.headers({ Depth: '0' }),
      signal: AbortSignal.timeout(15000),
    })
    if (res.status === 401 || res.status === 403) {
      return { ok: false, detail: `WebDAV 鉴权失败 (HTTP ${res.status})，请核对账号与专用应用密码` }
    }
    if (res.status === 404) {
      await this.ensureCollection('')
      return { ok: true, detail: `WebDAV 已连通并初始化目录：${this.baseUrl}` }
    }
    if (res.ok || res.status === 207) {
      return { ok: true, detail: `WebDAV 已连通 (HTTP ${res.status})` }
    }
    return { ok: false, detail: `WebDAV HTTP ${res.status}: ${res.statusText}` }
  }

  async getObject(key: string): Promise<string | null> {
    const encoded = safeKeySegments(key).map(encodeURIComponent).join('/')
    const res = await fetch(`${this.baseUrl}/${encoded}`, { method: 'GET', headers: this.headers(), signal: AbortSignal.timeout(15000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`WebDAV GET ${key} 失败: HTTP ${res.status}`)
    return res.text()
  }

  async putObject(key: string, content: string): Promise<void> {
    const segs = safeKeySegments(key)
    await this.ensureCollection(segs.slice(0, -1).join('/'))
    const encoded = segs.map(encodeURIComponent).join('/')
    const res = await fetch(`${this.baseUrl}/${encoded}`, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/json; charset=utf-8' }),
      body: content,
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok && res.status !== 201 && res.status !== 204) {
      throw new Error(`WebDAV PUT ${key} 失败: HTTP ${res.status}`)
    }
  }
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf-8').digest()
}

function sha256Hex(data: string): string {
  return crypto.createHash('sha256').update(data, 'utf-8').digest('hex')
}

function encodeRfc3986Path(pathStr: string): string {
  return pathStr
    .split('/')
    .map(seg => encodeURIComponent(seg).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
    .join('/')
}

/** 3. Zero-SDK AWS S3 SigV4 Driver (Cloudflare R2 / AWS S3 / Aliyun OSS / Tencent COS / MinIO) */
export class S3SigV4SyncDriver implements SyncRemoteDriver {
  readonly provider = 's3' as const
  private readonly endpointOrigin: string
  private readonly basePathPrefix: string
  private readonly bucket: string
  private readonly region: string
  private readonly accessKeyId: string
  private readonly secretAccessKey: string

  constructor(opts: {
    endpoint: string
    bucket: string
    region?: string
    accessKeyId: string
    secretAccessKey: string
  }) {
    if (!opts.endpoint?.trim() || !opts.bucket?.trim()) {
      throw new Error('请填写 S3/R2 Endpoint 和 Bucket 名称')
    }
    if (!opts.accessKeyId || !opts.secretAccessKey) {
      throw new Error('请填写 AccessKeyId 与 SecretAccessKey')
    }
    const parsed = new URL(opts.endpoint.trim())
    this.endpointOrigin = parsed.origin
    this.basePathPrefix = parsed.pathname.replace(/\/+$/, '')
    this.bucket = opts.bucket.trim()
    this.region = opts.region?.trim() || 'auto'
    this.accessKeyId = opts.accessKeyId.trim()
    this.secretAccessKey = opts.secretAccessKey.trim()
  }

  private signRequest(method: string, objectKey: string, payload: string) {
    const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '')
    const dateStamp = amzDate.slice(0, 8)
    const rawPath = `${this.basePathPrefix}/${this.bucket}/${SYNC_NAMESPACE}/${safeKeySegments(objectKey).join('/')}`.replace(/\/{2,}/g, '/')
    const canonicalUri = encodeRfc3986Path(rawPath)
    const url = new URL(`${this.endpointOrigin}${canonicalUri}`)
    const payloadHash = sha256Hex(payload)
    const canonicalHeaders = `host:${url.host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`
    const signedHeaders = 'host;x-amz-content-sha256;x-amz-date'
    const canonicalRequest = [method, canonicalUri, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
    const credentialScope = `${dateStamp}/${this.region}/s3/aws4_request`
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, sha256Hex(canonicalRequest)].join('\n')

    const kDate = hmacSha256(`AWS4${this.secretAccessKey}`, dateStamp)
    const kRegion = hmacSha256(kDate, this.region)
    const kService = hmacSha256(kRegion, 's3')
    const kSigning = hmacSha256(kService, 'aws4_request')
    const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf-8').digest('hex')

    return {
      url: url.toString(),
      headers: {
        Authorization: `AWS4-HMAC-SHA256 Credential=${this.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        'x-amz-date': amzDate,
        'x-amz-content-sha256': payloadHash,
      } as Record<string, string>,
    }
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    const signed = this.signRequest('GET', 'remote-manifest.json', '')
    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers, signal: AbortSignal.timeout(15000) })
    if (res.ok || res.status === 404) {
      return { ok: true, detail: `S3/R2 SigV4 校验通过 (HTTP ${res.status}) · Bucket: ${this.bucket}` }
    }
    const text = await res.text().catch(() => '')
    return { ok: false, detail: `S3 HTTP ${res.status}: ${text.slice(0, 120) || res.statusText}` }
  }

  async getObject(key: string): Promise<string | null> {
    const signed = this.signRequest('GET', key, '')
    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers, signal: AbortSignal.timeout(15000) })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`S3 GET ${key} 失败: HTTP ${res.status}`)
    return res.text()
  }

  async putObject(key: string, content: string): Promise<void> {
    const signed = this.signRequest('PUT', key, content)
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: { ...signed.headers, 'Content-Type': 'application/json; charset=utf-8' },
      body: content,
      signal: AbortSignal.timeout(15000),
    })
    if (!res.ok) throw new Error(`S3 PUT ${key} 失败: HTTP ${res.status}`)
  }
}

/** 4. Git Repository Sync Driver (GitHub / Gitee / GitLab / Local bare repo) */
export class GitSyncDriver implements SyncRemoteDriver {
  readonly provider = 'git' as const
  private readonly workDir: string
  private readonly remoteUrl: string
  private readonly branch: string
  private prepared = false

  constructor(syncHome: string, remoteUrl: string, branch = 'main', gitToken?: string) {
    if (!remoteUrl?.trim()) throw new Error('请填写 Git 私有仓库 URL 或本地裸仓路径')
    this.workDir = join(syncHome, 'git-mirror')
    this.branch = branch.trim() || 'main'
    const trimmed = remoteUrl.trim()
    this.remoteUrl = gitToken && /^https:\/\//i.test(trimmed) && !trimmed.includes('@')
      ? trimmed.replace(/^https:\/\//i, `https://oauth2:${encodeURIComponent(gitToken)}@`)
      : trimmed
  }

  private runGit(args: string[]): string {
    return execFileSync('git', args, { cwd: this.workDir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  }

  private ensureRepo(): void {
    if (this.prepared) return
    mkdirSync(this.workDir, { recursive: true })
    if (!existsSync(join(this.workDir, '.git'))) {
      this.runGit(['init', '-b', this.branch])
      this.runGit(['config', 'user.name', 'SCALE Sync'])
      this.runGit(['config', 'user.email', 'scale-sync@local'])
      this.runGit(['remote', 'add', 'origin', this.remoteUrl])
    } else {
      try { this.runGit(['remote', 'set-url', 'origin', this.remoteUrl]) } catch { /* ignore */ }
    }
    try {
      this.runGit(['fetch', 'origin', this.branch])
      this.runGit(['reset', '--hard', `origin/${this.branch}`])
    } catch {
      // remote may be empty on initial push
    }
    this.prepared = true
  }

  async testConnection(): Promise<{ ok: boolean; detail: string }> {
    try {
      const out = execFileSync('git', ['ls-remote', this.remoteUrl], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      return { ok: true, detail: `Git 远端可达 (${out.split('\n').filter(Boolean).length} refs)` }
    } catch (err) {
      const redacted = String(err).replace(/https:\/\/[^@\s]+@/gi, 'https://***@')
      return { ok: false, detail: `Git 远端不可达：${redacted.slice(0, 140)}` }
    }
  }

  async getObject(key: string): Promise<string | null> {
    this.ensureRepo()
    const full = join(this.workDir, SYNC_NAMESPACE, ...safeKeySegments(key))
    if (!existsSync(full)) return null
    return readFileSync(full, 'utf-8')
  }

  async putObject(key: string, content: string): Promise<void> {
    this.ensureRepo()
    const full = join(this.workDir, SYNC_NAMESPACE, ...safeKeySegments(key))
    atomicWriteUtf8(full, content)
  }

  async finalizePush(message: string): Promise<void> {
    this.ensureRepo()
    this.runGit(['add', '-A'])
    if (!this.runGit(['status', '--porcelain'])) return
    this.runGit(['commit', '-m', message])
    this.runGit(['push', '-u', 'origin', `HEAD:${this.branch}`])
  }
}

export function createCloudSyncDriver(
  syncHome: string,
  cfg: CloudSyncConfig,
  creds: SyncCredentials,
): SyncRemoteDriver {
  switch (cfg.provider) {
    case 'folder':
      return new FolderSyncDriver(cfg.folderPath || cfg.endpoint || '')
    case 'webdav':
      return new WebDavSyncDriver(cfg.endpoint || '', creds.webdavUsername, creds.webdavPassword)
    case 's3':
      return new S3SigV4SyncDriver({
        endpoint: cfg.endpoint || '',
        bucket: cfg.bucket || '',
        region: cfg.region || 'auto',
        accessKeyId: creds.s3AccessKeyId || '',
        secretAccessKey: creds.s3SecretAccessKey || '',
      })
    case 'git':
      return new GitSyncDriver(syncHome, cfg.remoteUrl || cfg.endpoint || '', cfg.branch || 'main', creds.gitToken)
    default:
      throw new Error('尚未配置云同步方式，请先选择同步盘、WebDAV、S3/R2 或 Git 仓库')
  }
}

/** Auto-detect local cloud drive folders (OneDrive / iCloud / Dropbox / 坚果云) for zero-config onboarding. */
export function detectLocalCloudTargets(homeDir: string): DetectedCloudTarget[] {
  const candidates: Array<{ id: string; label: string; dir: string }> = []
  const envOneDrive = process.env.OneDrive?.trim()
  if (envOneDrive) candidates.push({ id: 'drive-onedrive-env', label: 'OneDrive (自动检测)', dir: envOneDrive })
  candidates.push(
    { id: 'drive-onedrive', label: 'OneDrive', dir: join(homeDir, 'OneDrive') },
    { id: 'drive-dropbox', label: 'Dropbox', dir: join(homeDir, 'Dropbox') },
    { id: 'drive-icloud-win', label: 'iCloud Drive', dir: join(homeDir, 'iCloudDrive') },
    { id: 'drive-icloud-mac', label: 'iCloud Drive', dir: join(homeDir, 'Library', 'Mobile Documents', 'com~apple~CloudDocs') },
    { id: 'drive-nutstore', label: '坚果云本地同步盘', dir: join(homeDir, 'Nutstore Files') },
    { id: 'drive-jianguoyun', label: '坚果云', dir: join(homeDir, '坚果云') },
  )

  const seen = new Set<string>()
  const targets: DetectedCloudTarget[] = []
  for (const c of candidates) {
    const resolved = resolve(c.dir)
    const norm = resolved.toLowerCase()
    if (seen.has(norm) || !existsSync(resolved)) continue
    seen.add(norm)
    targets.push({
      id: c.id,
      provider: 'folder',
      label: c.label,
      detail: `使用 ${resolved}/${SYNC_NAMESPACE}`,
      folderPath: resolved,
      source: 'local-cloud-drive',
    })
  }

  // Zero-config reuse: check existing Memloom sync configuration (uses isolated scale-engine-sync-v1/ namespace)
  const memloomSettingsPath = join(homeDir, '.memloom', 'settings.json')
  if (existsSync(memloomSettingsPath)) {
    try {
      const parsed = JSON.parse(readFileSync(memloomSettingsPath, 'utf-8')) as {
        sync?: { provider?: string; endpoint?: string; bucket?: string; region?: string; folderPath?: string; remoteUrl?: string; branch?: string }
      }
      const ms = parsed.sync
      if (ms?.provider && ms.provider !== 'none' && ['folder', 'webdav', 's3', 'git'].includes(ms.provider)) {
        const provider = ms.provider as CloudSyncProvider
        const loc = ms.folderPath || ms.endpoint || ms.remoteUrl || ''
        if (loc) {
          targets.unshift({
            id: 'memloom-reuse',
            provider,
            label: `复用 Memloom (${provider.toUpperCase()})`,
            detail: `独立命名空间 ${SYNC_NAMESPACE}，零冲突共用云端`,
            ...(ms.folderPath ? { folderPath: ms.folderPath } : {}),
            ...(ms.endpoint ? { endpoint: ms.endpoint } : {}),
            ...(ms.bucket ? { bucket: ms.bucket } : {}),
            ...(ms.remoteUrl ? { remoteUrl: ms.remoteUrl } : {}),
            ...(ms.branch ? { branch: ms.branch } : {}),
            source: 'memloom-reuse',
          })
        }
      }
    } catch {
      // ignore invalid memloom config
    }
  }
  return targets
}
