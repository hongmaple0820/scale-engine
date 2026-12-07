// SCALE Engine — Machine-Derived Encrypted Local Credential Vault
// 将用户通过控制面填入的 API Key / Webhook / AppSecret 使用本机派生密钥（AES-256-GCM）加密保存在 ~/.scale/vault.enc.json，严禁明文落入项目仓库。

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { dirname, join } from 'node:path'

const VAULT_FILE_NAME = 'vault.enc.json'
const SALT_FILE_NAME = '.vault.salt'
const VAULT_REF_PATTERN = /^vault:([a-zA-Z0-9._-]{1,80})$/
const ENV_REF_PATTERN = /^(?:\$([A-Z][A-Z0-9_]{1,63})|env:([A-Z][A-Z0-9_]{1,63}))$/
const ALGORITHM = 'aes-256-gcm'

interface VaultEncryptedEntry {
  iv: string
  tag: string
  ciphertext: string
  hint: string
  updatedAt: string
}

interface VaultStoreFile {
  version: 1
  entries: Record<string, VaultEncryptedEntry>
}

export interface VaultEntrySummary {
  key: string
  ref: string
  hint: string
  updatedAt: string
}

export interface VaultOptions {
  homeDir?: string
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

function safeUsername(): string {
  try {
    return userInfo().username || 'scale-user'
  } catch {
    return process.env.USERNAME || process.env.USER || 'scale-user'
  }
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
  mkdirSync(dirname(saltPath), { recursive: true })
  writeFileSync(saltPath, salt.toString('hex'), { encoding: 'utf-8', mode: 0o600 })
  return salt
}

function deriveMachineKey(homeDir: string = homedir()): Buffer {
  const salt = getOrCreateSalt(homeDir)
  const seed = `${hostname()}::${safeUsername()}::scale-vault-v1`
  return scryptSync(seed, salt, 32)
}

function readVaultFile(homeDir: string = homedir()): VaultStoreFile {
  const vaultPath = getVaultPath(homeDir)
  if (!existsSync(vaultPath)) return { version: 1, entries: {} }
  try {
    const parsed = JSON.parse(readFileSync(vaultPath, 'utf-8')) as Partial<VaultStoreFile>
    const entries = parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {}
    return { version: 1, entries }
  } catch {
    return { version: 1, entries: {} }
  }
}

function writeVaultFile(homeDir: string, store: VaultStoreFile): void {
  const vaultPath = getVaultPath(homeDir)
  mkdirSync(dirname(vaultPath), { recursive: true })
  writeFileSync(vaultPath, JSON.stringify({ version: 1, entries: store.entries }, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  })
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
 * 使用本机派生密钥加密保存一条凭据到全局 `~/.scale/vault.enc.json`。
 */
export function setVaultSecret(
  key: string,
  plaintext: string,
  options: VaultOptions = {},
): { ref: string; hint: string; updatedAt: string } {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = normalizeVaultKeyName(key)
  const cleanValue = plaintext.trim()
  if (!cleanValue) throw new Error('凭据内容不能为空')

  const derived = deriveMachineKey(homeDir)
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALGORITHM, derived, iv)
  const encrypted = Buffer.concat([cipher.update(cleanValue, 'utf-8'), cipher.final()])
  const tag = cipher.getAuthTag()
  const updatedAt = new Date().toISOString()
  const hint = maskSecret(cleanValue)

  const store = readVaultFile(homeDir)
  store.entries[safeKey] = {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    hint,
    updatedAt,
  }
  writeVaultFile(homeDir, store)
  return { ref: `vault:${safeKey}`, hint, updatedAt }
}

/**
 * 读取并解密指定 key 的本机凭据；不存在或校验失败时返回 null。
 */
export function getVaultSecret(key: string, options: VaultOptions = {}): string | null {
  const homeDir = options.homeDir ?? homedir()
  const safeKey = key.startsWith('vault:') ? parseVaultRefKey(key) : normalizeVaultKeyName(key)
  if (!safeKey) return null

  const store = readVaultFile(homeDir)
  const entry = store.entries[safeKey]
  if (!entry) return null

  try {
    const derived = deriveMachineKey(homeDir)
    const decipher = createDecipheriv(ALGORITHM, derived, Buffer.from(entry.iv, 'base64'))
    decipher.setAuthTag(Buffer.from(entry.tag, 'base64'))
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(entry.ciphertext, 'base64')),
      decipher.final(),
    ])
    return decrypted.toString('utf-8')
  } catch {
    return null
  }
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

/** 列出全局加密凭据库中的所有条目摘要（仅含脱敏掩码与更新时间，绝不返回明文）。 */
export function listVaultKeys(options: VaultOptions = {}): VaultEntrySummary[] {
  const homeDir = options.homeDir ?? homedir()
  const store = readVaultFile(homeDir)
  return Object.entries(store.entries)
    .map(([key, entry]) => ({
      key,
      ref: `vault:${key}`,
      hint: entry.hint,
      updatedAt: entry.updatedAt,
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
