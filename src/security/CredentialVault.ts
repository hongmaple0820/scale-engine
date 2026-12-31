// SCALE Engine — Cross-OS Keychain-Backed Encrypted Local Credential Vault (Vault v2 / Phase S2)
// 将用户通过控制面填入的 API Key / Webhook / AppSecret 使用 AES-256-GCM + AAD 绑定加密保存在 ~/.scale/vault.enc.json：
//   - 优先使用原生 OS 主密钥保护：Windows DPAPI (CurrentUser) / macOS Keychain (security -i stdin) / Linux libsecret (secret-tool stdin)
//   - 凭据与主密钥绝不通过命令行 argv 传递，全部经 stdin/内存 Buffer 传递并在 finally 中强制 zeroBuffer 清零
//   - 无头/受限环境诚实降级至 0600 随机盐 + scrypt 派生密钥（machine-salt），并在 inspectVaultProtectionStatus 中透明汇报
//   - 100% 向后兼容读取历史 v1 条目，支持一键升级迁移至 v2 (AAD 防条目挪用)

import { spawnSync } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { zeroBuffer } from './EnvSanitizer.js'

const VAULT_FILE_NAME = 'vault.enc.json'
const SALT_FILE_NAME = '.vault.salt'
const DPAPI_KEY_FILE_NAME = '.vault.key.dpapi'
const VAULT_REF_PATTERN = /^vault:([a-zA-Z0-9._-]{1,80})$/
const ENV_REF_PATTERN = /^(?:\$([A-Z][A-Z0-9_]{1,63})|env:([A-Z][A-Z0-9_]{1,63}))$/
const ALGORITHM = 'aes-256-gcm'
const KEYCHAIN_SERVICE_NAME = 'scale-engine-vault-v2'
const SCRYPT_V2_OPTIONS = { N: 16384, r: 8, p: 1 } as const

/** 主密钥保护后端等级 */
export type VaultKeyProtectionTier =
  | 'os-dpapi'
  | 'os-keychain'
  | 'os-libsecret'
  | 'machine-salt'

/** 主密钥后端偏好策略 */
export type VaultKeyBackendPreference = 'auto' | 'os-keychain' | 'machine-salt'

/** 可注入的 OS Keychain 主密钥驱动接口（用于跨平台真机执行与零污染单测） */
export interface VaultKeychainDriver {
  readonly tier: Exclude<VaultKeyProtectionTier, 'machine-salt'>
  isAvailable(): boolean
  /** 读取已保存的 32 字节主密钥；不存在返回 null */
  loadMasterKey(homeDir: string): Buffer | null
  /** 持久化保护 32 字节主密钥 */
  saveMasterKey(homeDir: string, masterKey: Buffer): void
  /** 可选：删除主密钥条目 */
  deleteMasterKey?(homeDir: string): boolean
}

/** OS Keychain 子进程调用规格（审计/单测用：确保任何密文均走 stdin，绝不进 argv） */
export interface KeychainCommandSpec {
  file: string
  args: string[]
  stdin: string
}

interface VaultEncryptedEntry {
  iv: string
  tag: string
  ciphertext: string
  hint: string
  updatedAt: string
  entryVersion?: 1 | 2
  aad?: string
  protection?: VaultKeyProtectionTier
}

interface VaultStoreFile {
  version: 1 | 2
  protection?: VaultKeyProtectionTier
  entries: Record<string, VaultEncryptedEntry>
}

export interface VaultEntrySummary {
  key: string
  ref: string
  hint: string
  updatedAt: string
  entryVersion: 1 | 2
  protection: VaultKeyProtectionTier
}

export interface VaultOptions {
  homeDir?: string
  /** 主密钥后端选择（默认 auto：标准用户目录优先尝试 OS Keychain，受限/隔离测试环境诚实降级 machine-salt） */
  keyBackend?: VaultKeyBackendPreference
  /** 自定义可注入 Keychain 驱动（测试或企业 HSM 适配用） */
  keychainDriver?: VaultKeychainDriver
  /** 目标平台覆盖（测试用） */
  platform?: NodeJS.Platform
}

/** 凭据库保护等级体检报告 */
export interface VaultProtectionStatus {
  platform: NodeJS.Platform
  activeBackend: VaultKeyProtectionTier
  osKeychainAvailable: boolean
  degraded: boolean
  degradedReason?: string
  vaultPath: string
  schemaVersion: 1 | 2
  entryCount: number
  v2EntryCount: number
  legacyV1EntryCount: number
}

/** 历史 v1 条目迁移至 v2 的结果 */
export interface VaultMigrationResult {
  migrated: number
  skipped: number
  failed: string[]
  activeBackend: VaultKeyProtectionTier
}

function getScaleHomeDir(homeDir: string = homedir()): string {
  return join(homeDir, '.scale')
}

function getVaultPath(homeDir: string = homedir()): string {
  return join(getScaleHomeDir(homeDir), VAULT_FILE_NAME)
}

function getSaltPath(homeDir: string = homedir()): string {
  return join(getScaleHomeDir(homeDir), SALT_FILE_NAME)
}

function getDpapiKeyPath(homeDir: string = homedir()): string {
  return join(getScaleHomeDir(homeDir), DPAPI_KEY_FILE_NAME)
}

function safeUsername(): string {
  try {
    return userInfo().username || 'scale-user'
  } catch {
    return process.env.USERNAME || process.env.USER || 'scale-user'
  }
}

function buildAccountScope(homeDir: string): string {
  const digest = createHash('sha256').update(resolve(homeDir), 'utf8').digest('hex').slice(0, 12)
  return `${safeUsername()}-${digest}`
}

function atomicWritePrivateFile(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomUUID().slice(0, 8)}`
  writeFileSync(tmpPath, content, { encoding: 'utf-8', mode: 0o600 })
  renameSync(tmpPath, filePath)
}

/**
 * 构造跨平台原生 Keychain/DPAPI/libsecret 子进程调用规格。
 * 硬安全契约：所有密钥字节或敏感载荷一律通过 `stdin` 传递，绝不写入 `args`（防止 `ps`/`wmic` 泄露）。
 */
export function buildKeychainCommandSpec(
  platform: NodeJS.Platform,
  action: 'store' | 'load' | 'delete',
  account: string,
  secretBase64 = '',
): KeychainCommandSpec | null {
  if (platform === 'win32') {
    if (action === 'store') {
      return {
        file: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String(([Console]::In.ReadToEnd()).Trim()); $p=[System.Security.Cryptography.ProtectedData]::Protect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($p))',
        ],
        stdin: secretBase64,
      }
    }
    if (action === 'load') {
      return {
        file: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String(([Console]::In.ReadToEnd()).Trim()); $u=[System.Security.Cryptography.ProtectedData]::Unprotect($b,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($u))',
        ],
        stdin: secretBase64,
      }
    }
    return null
  }

  if (platform === 'darwin') {
    if (action === 'store') {
      // 使用 security -i 交互 stdin 通道写入密码，避免明文出现在进程命令行 argv 中
      const safeAcct = account.replace(/[^a-zA-Z0-9._-]/g, '_')
      const safeSecret = secretBase64.replace(/[^A-Za-z0-9+/=]/g, '')
      return {
        file: '/usr/bin/security',
        args: ['-i'],
        stdin: `add-generic-password -U -s ${KEYCHAIN_SERVICE_NAME} -a ${safeAcct} -w ${safeSecret}\n`,
      }
    }
    if (action === 'load') {
      return {
        file: '/usr/bin/security',
        args: ['find-generic-password', '-s', KEYCHAIN_SERVICE_NAME, '-a', account, '-w'],
        stdin: '',
      }
    }
    return {
      file: '/usr/bin/security',
      args: ['delete-generic-password', '-s', KEYCHAIN_SERVICE_NAME, '-a', account],
      stdin: '',
    }
  }

  if (platform === 'linux') {
    if (action === 'store') {
      return {
        file: 'secret-tool',
        args: ['store', '--label=SCALE Engine Vault Master Key', 'service', KEYCHAIN_SERVICE_NAME, 'account', account],
        stdin: `${secretBase64}\n`,
      }
    }
    if (action === 'load') {
      return {
        file: 'secret-tool',
        args: ['lookup', 'service', KEYCHAIN_SERVICE_NAME, 'account', account],
        stdin: '',
      }
    }
    return {
      file: 'secret-tool',
      args: ['clear', 'service', KEYCHAIN_SERVICE_NAME, 'account', account],
      stdin: '',
    }
  }

  return null
}

function createWindowsDpapiDriver(): VaultKeychainDriver {
  return {
    tier: 'os-dpapi',
    isAvailable(): boolean {
      const probe = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Write-Output ok'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 4_000,
        windowsHide: true,
      })
      return probe.status === 0 && (probe.stdout ?? '').trim() === 'ok'
    },
    loadMasterKey(homeDir: string): Buffer | null {
      const keyFile = getDpapiKeyPath(homeDir)
      if (!existsSync(keyFile)) return null
      const wrappedB64 = readFileSync(keyFile, 'utf-8').trim()
      if (!wrappedB64) return null
      const spec = buildKeychainCommandSpec('win32', 'load', buildAccountScope(homeDir), wrappedB64)
      if (!spec) return null
      const res = spawnSync(spec.file, spec.args, {
        input: spec.stdin,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 8_000,
        windowsHide: true,
      })
      if (res.status !== 0 || !res.stdout?.trim()) return null
      const raw = Buffer.from(res.stdout.trim(), 'base64')
      if (raw.length !== 32) {
        zeroBuffer(raw)
        return null
      }
      return raw
    },
    saveMasterKey(homeDir: string, masterKey: Buffer): void {
      const spec = buildKeychainCommandSpec('win32', 'store', buildAccountScope(homeDir), masterKey.toString('base64'))
      if (!spec) throw new Error('DPAPI command spec unavailable')
      const res = spawnSync(spec.file, spec.args, {
        input: spec.stdin,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 8_000,
        windowsHide: true,
      })
      if (res.status !== 0 || !res.stdout?.trim()) {
        throw new Error(`Windows DPAPI 保护失败: ${res.stderr?.trim() || 'unknown error'}`)
      }
      atomicWritePrivateFile(getDpapiKeyPath(homeDir), `${res.stdout.trim()}\n`)
    },
    deleteMasterKey(homeDir: string): boolean {
      const keyFile = getDpapiKeyPath(homeDir)
      if (!existsSync(keyFile)) return false
      rmSync(keyFile, { force: true })
      return true
    },
  }
}

function createMacKeychainDriver(): VaultKeychainDriver {
  return {
    tier: 'os-keychain',
    isAvailable(): boolean {
      if (!existsSync('/usr/bin/security')) return false
      const probe = spawnSync('/usr/bin/security', ['default-keychain'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3_000,
      })
      return probe.status === 0
    },
    loadMasterKey(homeDir: string): Buffer | null {
      const spec = buildKeychainCommandSpec('darwin', 'load', buildAccountScope(homeDir))
      if (!spec) return null
      const res = spawnSync(spec.file, spec.args, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5_000,
      })
      if (res.status !== 0 || !res.stdout?.trim()) return null
      const raw = Buffer.from(res.stdout.trim(), 'base64')
      if (raw.length !== 32) {
        zeroBuffer(raw)
        return null
      }
      return raw
    },
    saveMasterKey(homeDir: string, masterKey: Buffer): void {
      const spec = buildKeychainCommandSpec('darwin', 'store', buildAccountScope(homeDir), masterKey.toString('base64'))
      if (!spec) throw new Error('macOS Keychain command spec unavailable')
      const res = spawnSync(spec.file, spec.args, {
        input: spec.stdin,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 5_000,
      })
      if (res.status !== 0) {
        throw new Error(`macOS Keychain 写入失败: ${res.stderr?.trim() || 'unknown error'}`)
      }
    },
    deleteMasterKey(homeDir: string): boolean {
      const spec = buildKeychainCommandSpec('darwin', 'delete', buildAccountScope(homeDir))
      if (!spec) return false
      const res = spawnSync(spec.file, spec.args, {
        encoding: 'utf-8',
        stdio: ['ignore', 'ignore', 'ignore'],
        timeout: 5_000,
      })
      return res.status === 0
    },
  }
}

function createLinuxLibsecretDriver(): VaultKeychainDriver {
  return {
    tier: 'os-libsecret',
    isAvailable(): boolean {
      const probe = spawnSync('secret-tool', ['--version'], {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3_000,
      })
      return probe.status === 0 && Boolean(process.env.DBUS_SESSION_BUS_ADDRESS)
    },
    loadMasterKey(homeDir: string): Buffer | null {
      const spec = buildKeychainCommandSpec('linux', 'load', buildAccountScope(homeDir))
      if (!spec) return null
      const res = spawnSync(spec.file, spec.args, {
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 5_000,
      })
      if (res.status !== 0 || !res.stdout?.trim()) return null
      const raw = Buffer.from(res.stdout.trim(), 'base64')
      if (raw.length !== 32) {
        zeroBuffer(raw)
        return null
      }
      return raw
    },
    saveMasterKey(homeDir: string, masterKey: Buffer): void {
      const spec = buildKeychainCommandSpec('linux', 'store', buildAccountScope(homeDir), masterKey.toString('base64'))
      if (!spec) throw new Error('Linux libsecret command spec unavailable')
      const res = spawnSync(spec.file, spec.args, {
        input: spec.stdin,
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 5_000,
      })
      if (res.status !== 0) {
        throw new Error(`Linux libsecret 写入失败: ${res.stderr?.trim() || 'unknown error'}`)
      }
    },
    deleteMasterKey(homeDir: string): boolean {
      const spec = buildKeychainCommandSpec('linux', 'delete', buildAccountScope(homeDir))
      if (!spec) return false
      const res = spawnSync(spec.file, spec.args, {
        encoding: 'utf-8',
        stdio: ['ignore', 'ignore', 'ignore'],
        timeout: 5_000,
      })
      return res.status === 0
    },
  }
}

function resolveDefaultOsDriver(platform: NodeJS.Platform): VaultKeychainDriver | null {
  if (platform === 'win32') return createWindowsDpapiDriver()
  if (platform === 'darwin') return createMacKeychainDriver()
  if (platform === 'linux') return createLinuxLibsecretDriver()
  return null
}

function getOrCreateSalt(homeDir: string = homedir()): Buffer {
  const saltPath = getSaltPath(homeDir)
  if (existsSync(saltPath)) {
    const raw = readFileSync(saltPath, 'utf-8').trim()
    if (raw.length >= 32) {
      return Buffer.from(raw, 'hex')
    }
  }
  const salt = randomBytes(32)
  atomicWritePrivateFile(saltPath, salt.toString('hex'))
  return salt
}

function deriveLegacyMachineKey(homeDir: string): Buffer {
  const salt = getOrCreateSalt(homeDir)
  try {
    const seed = `${hostname()}::${safeUsername()}::scale-vault-v1`
    return scryptSync(seed, salt, 32)
  } finally {
    zeroBuffer(salt)
  }
}

function deriveV2MachineSaltKey(homeDir: string): Buffer {
  const salt = getOrCreateSalt(homeDir)
  try {
    const seed = `${hostname()}::${safeUsername()}::scale-vault-v2::${resolve(homeDir)}`
    return scryptSync(seed, salt, 32, SCRYPT_V2_OPTIONS)
  } finally {
    zeroBuffer(salt)
  }
}

interface ResolvedMasterKey {
  key: Buffer
  protection: VaultKeyProtectionTier
  degraded: boolean
  degradedReason?: string
}

function shouldAttemptOsKeychain(homeDir: string, options: VaultOptions): {
  attempt: boolean
  skipReason?: string
} {
  if (options.keychainDriver) return { attempt: true }

  const envBackend = process.env.SCALE_VAULT_KEY_BACKEND?.trim().toLowerCase()
  const pref: VaultKeyBackendPreference = options.keyBackend
    ?? (envBackend === 'machine-salt' || envBackend === 'os-keychain' ? envBackend : 'auto')

  if (pref === 'machine-salt') {
    return { attempt: false, skipReason: '已显式配置为 machine-salt 本地盐派生模式' }
  }
  if (pref === 'os-keychain') {
    return { attempt: true }
  }

  // auto 模式：测试环境或隔离临时目录不污染真实宿主系统 Keychain，诚实降级为 machine-salt
  if (process.env.VITEST || resolve(homeDir) !== resolve(homedir())) {
    return { attempt: false, skipReason: '隔离目录或测试沙箱环境自动使用 machine-salt（不触碰宿主系统 Keychain）' }
  }
  return { attempt: true }
}

function resolveMasterKeyForWrite(homeDir: string, options: VaultOptions): ResolvedMasterKey {
  const platform = options.platform ?? process.platform
  const decision = shouldAttemptOsKeychain(homeDir, options)

  if (decision.attempt) {
    const driver = options.keychainDriver ?? resolveDefaultOsDriver(platform)
    if (driver) {
      try {
        if (driver.isAvailable()) {
          const existing = driver.loadMasterKey(homeDir)
          if (existing && existing.length === 32) {
            return { key: existing, protection: driver.tier, degraded: false }
          }
          if (existing) zeroBuffer(existing)
          const generated = randomBytes(32)
          try {
            driver.saveMasterKey(homeDir, generated)
            return { key: generated, protection: driver.tier, degraded: false }
          } catch (saveErr) {
            zeroBuffer(generated)
            return {
              key: deriveV2MachineSaltKey(homeDir),
              protection: 'machine-salt',
              degraded: true,
              degradedReason: `OS Keychain (${driver.tier}) 写入失败，已诚实降级至 machine-salt: ${saveErr instanceof Error ? saveErr.message : String(saveErr)}`,
            }
          }
        }
        return {
          key: deriveV2MachineSaltKey(homeDir),
          protection: 'machine-salt',
          degraded: true,
          degradedReason: `当前环境 OS Keychain (${driver.tier}) 不可用，已诚实降级至 0600 随机盐 + scrypt (machine-salt)`,
        }
      } catch (err) {
        return {
          key: deriveV2MachineSaltKey(homeDir),
          protection: 'machine-salt',
          degraded: true,
          degradedReason: `OS Keychain (${driver.tier}) 探测异常，已诚实降级至 machine-salt: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }
    return {
      key: deriveV2MachineSaltKey(homeDir),
      protection: 'machine-salt',
      degraded: true,
      degradedReason: `平台 ${platform} 无内置原生 Keychain 驱动，已诚实降级至 machine-salt`,
    }
  }

  return {
    key: deriveV2MachineSaltKey(homeDir),
    protection: 'machine-salt',
    degraded: true,
    degradedReason: decision.skipReason,
  }
}

function resolveKeyForEntryRead(
  homeDir: string,
  entry: VaultEncryptedEntry,
  options: VaultOptions,
): Buffer | null {
  if (!entry.entryVersion || entry.entryVersion === 1) {
    return deriveLegacyMachineKey(homeDir)
  }
  const protection = entry.protection ?? 'machine-salt'
  if (protection === 'machine-salt') {
    return deriveV2MachineSaltKey(homeDir)
  }
  const platform = options.platform ?? process.platform
  const driver = options.keychainDriver ?? resolveDefaultOsDriver(platform)
  if (!driver || driver.tier !== protection) return null
  try {
    return driver.loadMasterKey(homeDir)
  } catch {
    return null
  }
}

function buildEntryAad(safeKey: string, protection: VaultKeyProtectionTier): string {
  return `scale-vault-v2:${safeKey}:${protection}`
}

function readVaultFile(homeDir: string = homedir()): VaultStoreFile {
  const vaultPath = getVaultPath(homeDir)
  if (!existsSync(vaultPath)) return { version: 2, entries: {} }
  try {
    const parsed = JSON.parse(readFileSync(vaultPath, 'utf-8')) as Partial<VaultStoreFile>
    const entries = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {}
    const version: 1 | 2 = parsed.version === 2 ? 2 : 1
    return {
      version,
      ...(parsed.protection ? { protection: parsed.protection } : {}),
      entries,
    }
  } catch {
    return { version: 2, entries: {} }
  }
}

function writeVaultFile(homeDir: string, store: VaultStoreFile): void {
  const vaultPath = getVaultPath(homeDir)
  const payload: VaultStoreFile = {
    version: store.version,
    ...(store.protection ? { protection: store.protection } : {}),
    entries: store.entries,
  }
  atomicWritePrivateFile(vaultPath, JSON.stringify(payload, null, 2))
}

function normalizeVaultKeyName(key: string): string {
  const cleaned = key.trim().replace(/[^a-zA-Z0-9._-]/g, '_')
  if (!cleaned || cleaned.length > 80) {
    throw new Error('凭据标识 key 必须为 1–80 个安全字符')
  }
  return cleaned
}

/** 判断字符串是否为合法的加密凭据库引用 (`vault:<key>`)。 */
export function isVaultRef(ref?: string): boolean {
  if (typeof ref !== 'string') return false
  return VAULT_REF_PATTERN.test(ref.trim())
}

/** 解析 `vault:<key>` 中的凭据键名；格式不合法时返回 null。 */
export function parseVaultRefKey(ref: string): string | null {
  const match = VAULT_REF_PATTERN.exec(ref.trim())
  return match ? match[1] : null
}

/** 生成用于界面回显的脱敏掩码（不暴露中间内容）。 */
export function maskSecret(plaintext: string): string {
  const value = plaintext.trim()
  if (value.length <= 8) return '****'
  return `${value.slice(0, 3)}***${value.slice(-4)}`
}

/**
 * 体检当前凭据库的主密钥保护等级、OS Keychain 可用性与 v1/v2 条目分布。
 */
export function inspectVaultProtectionStatus(options: VaultOptions = {}): VaultProtectionStatus {
  const homeDir = options.homeDir ?? homedir()
  const platform = options.platform ?? process.platform
  const store = readVaultFile(homeDir)
  const entries = Object.values(store.entries)
  const v2EntryCount = entries.filter(e => e.entryVersion === 2).length
  const legacyV1EntryCount = entries.length - v2EntryCount

  const decision = shouldAttemptOsKeychain(homeDir, options)
  const driver = options.keychainDriver ?? resolveDefaultOsDriver(platform)
  let osKeychainAvailable = false
  let activeBackend: VaultKeyProtectionTier = 'machine-salt'
  let degraded = true
  let degradedReason: string | undefined = decision.skipReason

  if (decision.attempt && driver) {
    try {
      osKeychainAvailable = driver.isAvailable()
      if (osKeychainAvailable) {
        activeBackend = driver.tier
        degraded = false
        degradedReason = undefined
      } else {
        degradedReason = `当前环境 OS Keychain (${driver.tier}) 不可用，已诚实降级至 machine-salt`
      }
    } catch (err) {
      degradedReason = `OS Keychain (${driver.tier}) 探测异常: ${err instanceof Error ? err.message : String(err)}`
    }
  } else if (decision.attempt && !driver) {
    degradedReason = `平台 ${platform} 无内置原生 Keychain 驱动，已诚实降级至 machine-salt`
  }

  return {
    platform,
    activeBackend,
    osKeychainAvailable,
    degraded,
    ...(degradedReason ? { degradedReason } : {}),
    vaultPath: getVaultPath(homeDir),
    schemaVersion: store.version,
    entryCount: entries.length,
    v2EntryCount,
    legacyV1EntryCount,
  }
}

/**
 * 使用 OS Keychain 保护主密钥（或诚实降级的 machine-salt）与 AES-256-GCM + AAD 绑定加密保存一条凭据到全局 `~/.scale/vault.enc.json`。
 * 所有临时密钥与明文 Buffer 均在 finally 中强制清零。
 */
export function setVaultSecret(
  key: string,
  plaintext: string,
  options: VaultOptions = {},
): { ref: string; hint: string; updatedAt: string; protection: VaultKeyProtectionTier } {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = normalizeVaultKeyName(key)
  const cleanValue = plaintext.trim()
  if (!cleanValue) throw new Error('凭据内容不能为空')

  const resolved = resolveMasterKeyForWrite(homeDir, options)
  const plainBuf = Buffer.from(cleanValue, 'utf-8')
  const iv = randomBytes(12)
  const aad = buildEntryAad(safeKey, resolved.protection)
  let encrypted: Buffer | null = null
  let tag: Buffer | null = null

  try {
    const cipher = createCipheriv(ALGORITHM, resolved.key, iv)
    cipher.setAAD(Buffer.from(aad, 'utf-8'))
    encrypted = Buffer.concat([cipher.update(plainBuf), cipher.final()])
    tag = cipher.getAuthTag()
  } finally {
    zeroBuffer(resolved.key)
    zeroBuffer(plainBuf)
  }

  const updatedAt = new Date().toISOString()
  const hint = maskSecret(cleanValue)

  const store = readVaultFile(homeDir)
  store.version = 2
  store.protection = resolved.protection
  store.entries[safeKey] = {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    hint,
    updatedAt,
    entryVersion: 2,
    aad,
    protection: resolved.protection,
  }
  writeVaultFile(homeDir, store)
  return { ref: `vault:${safeKey}`, hint, updatedAt, protection: resolved.protection }
}

/**
 * 读取并解密指定 key 的本机凭据为 Buffer（调用方须在 finally 中调用 zeroBuffer 清零）。
 * 100% 兼容历史 v1 条目，并对 v2 条目严格校验 AAD 防条目替换攻击。
 */
export function getVaultSecretBuffer(key: string, options: VaultOptions = {}): Buffer | null {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = key.startsWith('vault:') ? parseVaultRefKey(key) : normalizeVaultKeyName(key)
  if (!safeKey) return null

  const store = readVaultFile(homeDir)
  const entry = store.entries[safeKey]
  if (!entry) return null

  const keyBuf = resolveKeyForEntryRead(homeDir, entry, options)
  if (!keyBuf) return null

  try {
    const decipher = createDecipheriv(ALGORITHM, keyBuf, Buffer.from(entry.iv, 'base64'))
    if (entry.entryVersion === 2) {
      const expectedAad = buildEntryAad(safeKey, entry.protection ?? 'machine-salt')
      // 若磁盘上的 entry.aad 与当前条目键名不符，强制用 expectedAad 校验以拦截条目挪用篡改
      decipher.setAAD(Buffer.from(expectedAad, 'utf-8'))
    }
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'))
    return Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, 'base64')),
      decipher.final(),
    ])
  } catch {
    return null
  } finally {
    zeroBuffer(keyBuf)
  }
}

/**
 * 读取并解密指定 key 的本机凭据；不存在或校验失败时返回 null（中间 Buffer 立即清零）。
 */
export function getVaultSecret(key: string, options: VaultOptions = {}): string | null {
  const buf = getVaultSecretBuffer(key, options)
  if (!buf) return null
  try {
    return buf.toString('utf-8')
  } finally {
    zeroBuffer(buf)
  }
}

/**
 * 在受控作用域内以 Buffer 形式使用解密后的凭据，回调结束或抛异常时保证立即清零敏感内存。
 */
export async function withVaultSecret<T>(
  key: string,
  fn: (secretBuf: Buffer) => Promise<T> | T,
  options: VaultOptions = {},
): Promise<T | null> {
  const buf = getVaultSecretBuffer(key, options)
  if (!buf) return null
  try {
    return await fn(buf)
  } finally {
    zeroBuffer(buf)
  }
}

/**
 * 将历史 v1 条目平滑升级重加密为 v2（带 AAD 绑定与当前最高可用保护等级）。
 */
export function migrateLegacyVaultEntries(options: VaultOptions = {}): VaultMigrationResult {
  const homeDir = options.homeDir ?? homedir()
  const store = readVaultFile(homeDir)
  const status = inspectVaultProtectionStatus(options)
  let migrated = 0
  let skipped = 0
  const failed: string[] = []

  for (const [entryKey, entry] of Object.entries(store.entries)) {
    if (entry.entryVersion === 2 && entry.protection === status.activeBackend) {
      skipped += 1
      continue
    }
    const plainBuf = getVaultSecretBuffer(entryKey, options)
    if (!plainBuf) {
      failed.push(entryKey)
      continue
    }
    try {
      setVaultSecret(entryKey, plainBuf.toString('utf-8'), options)
      migrated += 1
    } catch {
      failed.push(entryKey)
    } finally {
      zeroBuffer(plainBuf)
    }
  }

  return { migrated, skipped, failed, activeBackend: status.activeBackend }
}

/** 判断指定 key 是否在全局加密凭据库中存在（无需解密全量内容）。 */
export function hasVaultSecret(key: string, options: VaultOptions = {}): boolean {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = key.startsWith('vault:') ? parseVaultRefKey(key) : key.trim()
  if (!safeKey) return false
  const store = readVaultFile(homeDir)
  return Boolean(store.entries[safeKey])
}

/** 从全局加密凭据库删除指定 key。 */
export function deleteVaultSecret(key: string, options: VaultOptions = {}): boolean {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = key.startsWith('vault:') ? parseVaultRefKey(key) : key.trim()
  if (!safeKey) return false
  const store = readVaultFile(homeDir)
  if (!(safeKey in store.entries)) return false
  delete store.entries[safeKey]
  writeVaultFile(homeDir, store)
  return true
}

/** 列出全局加密凭据库中的所有条目摘要（仅含脱敏掩码、版本与保护等级，绝不返回明文）。 */
export function listVaultKeys(options: VaultOptions = {}): VaultEntrySummary[] {
  const homeDir = options.homeDir ?? homedir()
  const store = readVaultFile(homeDir)
  return Object.entries(store.entries)
    .map(([key, entry]) => ({
      key,
      ref: `vault:${key}`,
      hint: entry.hint,
      updatedAt: entry.updatedAt,
      entryVersion: (entry.entryVersion === 2 ? 2 : 1) as 1 | 2,
      protection: entry.protection ?? 'machine-salt',
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/**
 * 统一解析 `vault:<key>` 加密凭据或 `$ENV_VAR` / `env:ENV_VAR` 环境变量引用，返回实际值或 undefined。
 */
export function resolveMaskedOrVaultSecret(
  ref: string | undefined,
  options: VaultOptions & { env?: Record<string, string | undefined> } = {},
): string | undefined {
  if (!ref || !ref.trim()) return undefined
  const trimmed = ref.trim()
  const vaultKey = parseVaultRefKey(trimmed)
  if (vaultKey) {
    return getVaultSecret(vaultKey, options) ?? undefined
  }
  const envMatch = ENV_REF_PATTERN.exec(trimmed)
  if (envMatch) {
    const envName = envMatch[1] ?? envMatch[2]
    const val = (options.env ?? process.env)[envName]?.trim()
    return val || undefined
  }
  return undefined
}
