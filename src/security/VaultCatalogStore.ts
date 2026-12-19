// SCALE Engine — Encrypted Credential Vault Hub Catalog & Zero-Secret AI Prompt Builder
// 非敏感元数据存入 ~/.scale/vault-catalog.json；全部密码/私钥/SecretKey 经 CredentialVault (AES-256-GCM) 加密落盘；支持 CloudSync E2EE 漫游。

import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  deleteVaultSecret,
  getVaultSecret,
  hasVaultSecret,
  setVaultSecret,
} from './CredentialVault.js'
import type {
  SaveVaultCatalogInput,
  VaultAiPromptBundle,
  VaultCatalogEntryView,
  VaultHubSnapshot,
  VaultItemCategory,
  VaultSecretStrength,
} from '../shared/vaultTypes.js'

const VALID_CATEGORIES: readonly VaultItemCategory[] = [
  'ssh',
  'cloud',
  'website',
  'api-key',
  'database',
  'env-bundle',
  'note',
]

interface StoredVaultCatalogItem {
  id: string
  title: string
  category: VaultItemCategory
  provider?: string
  hostOrUrl?: string
  port?: number
  username?: string
  envVarName?: string
  keyPathHint?: string
  jumpHost?: string
  region?: string
  databaseName?: string
  projectScope?: string
  tags: string[]
  notes?: string
  secretRef?: string
  secretHint?: string
  secondarySecretRef?: string
  secondarySecretHint?: string
  strength?: VaultSecretStrength
  rotationDays: number
  lastRotatedAt: string
  createdAt: string
  updatedAt: string
}

interface StoredVaultCatalogFile {
  schemaVersion: 1
  updatedAt: string
  items: StoredVaultCatalogItem[]
}

function resolveHome(homeDir?: string): string {
  return resolve(homeDir?.trim() || process.env.SCALE_HOME?.trim() || homedir())
}

export function vaultCatalogFilePath(homeDir?: string): string {
  return join(resolveHome(homeDir), '.scale', 'vault-catalog.json')
}

function readCatalogFile(homeDir?: string): StoredVaultCatalogFile {
  const fp = vaultCatalogFilePath(homeDir)
  if (!existsSync(fp)) {
    return { schemaVersion: 1, updatedAt: '', items: [] }
  }
  try {
    const parsed = JSON.parse(readFileSync(fp, 'utf-8')) as Partial<StoredVaultCatalogFile>
    const items = Array.isArray(parsed.items)
      ? parsed.items.filter((i): i is StoredVaultCatalogItem => Boolean(i && typeof i.id === 'string' && VALID_CATEGORIES.includes(i.category as VaultItemCategory)))
      : []
    return { schemaVersion: 1, updatedAt: parsed.updatedAt ?? '', items }
  } catch {
    return { schemaVersion: 1, updatedAt: '', items: [] }
  }
}

function writeCatalogFile(homeDir: string | undefined, data: StoredVaultCatalogFile): void {
  const fp = vaultCatalogFilePath(homeDir)
  mkdirSync(dirname(fp), { recursive: true })
  const tmp = `${fp}.${randomUUID().slice(0, 6)}.tmp`
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 })
  renameSync(tmp, fp)
}

/** 评估密码或密钥强度（不记录原文）。 */
export function assessSecretStrength(secret: string): VaultSecretStrength {
  const v = secret.trim()
  if (v.length < 10) return 'weak'
  let score = 0
  if (v.length >= 16) score += 2
  else if (v.length >= 12) score += 1
  if (/[a-z]/.test(v)) score += 1
  if (/[A-Z]/.test(v)) score += 1
  if (/[0-9]/.test(v)) score += 1
  if (/[^a-zA-Z0-9]/.test(v)) score += 1
  if (score >= 5) return 'strong'
  if (score >= 3) return 'fair'
  return 'weak'
}

/** 生成密码学安全的随机强密码（默认 24 位，排除易混淆字符）。 */
export function generateStrongSecret(length = 24, includeSymbols = true): string {
  const safeLen = Math.max(12, Math.min(64, Math.floor(length)))
  const base = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const symbols = '!@#$%^&*-_=+?'
  const alphabet = includeSymbols ? base + symbols : base
  const bytes = randomBytes(safeLen * 2)
  let out = ''
  for (let i = 0; i < bytes.length && out.length < safeLen; i += 1) {
    out += alphabet[bytes[i]! % alphabet.length]
  }
  return out
}

function isRotationDue(lastRotatedAt: string, rotationDays: number, nowMs = Date.now()): boolean {
  if (!rotationDays || rotationDays <= 0) return false
  const ts = Date.parse(lastRotatedAt)
  if (!Number.isFinite(ts)) return false
  return nowMs - ts >= rotationDays * 86_400_000
}

function normalizeEnvVarName(raw?: string): string | undefined {
  const clean = raw?.trim().replace(/^\$/, '').toUpperCase().replace(/[^A-Z0-9_]/g, '_')
  if (!clean) return undefined
  return /^[A-Z]/.test(clean) ? clean.slice(0, 64) : `SCALE_${clean}`.slice(0, 64)
}

function toEntryView(item: StoredVaultCatalogItem, homeDir?: string): VaultCatalogEntryView {
  const hasSecret = Boolean(item.secretRef && hasVaultSecret(item.secretRef, { homeDir }))
  const hasSecondarySecret = Boolean(item.secondarySecretRef && hasVaultSecret(item.secondarySecretRef, { homeDir }))
  return {
    ...item,
    hasSecret,
    hasSecondarySecret,
    rotationDue: isRotationDue(item.lastRotatedAt, item.rotationDays),
  }
}

/** 读取全量加密凭据中心脱敏快照（零明文返回）。 */
export function getVaultHubSnapshot(options: { homeDir?: string; cloudSyncEncryptedVaultEnabled?: boolean } = {}): VaultHubSnapshot {
  const file = readCatalogFile(options.homeDir)
  const items = file.items
    .map(i => toEntryView(i, options.homeDir))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))

  const byCategory: Record<VaultItemCategory, number> = {
    ssh: 0,
    cloud: 0,
    website: 0,
    'api-key': 0,
    database: 0,
    'env-bundle': 0,
    note: 0,
  }
  let rotationDueCount = 0
  let weakCount = 0
  for (const it of items) {
    byCategory[it.category] = (byCategory[it.category] ?? 0) + 1
    if (it.rotationDue) rotationDueCount += 1
    if (it.strength === 'weak') weakCount += 1
  }

  return {
    catalogPath: vaultCatalogFilePath(options.homeDir),
    total: items.length,
    byCategory,
    rotationDueCount,
    weakCount,
    cloudSyncEncryptedVaultEnabled: Boolean(options.cloudSyncEncryptedVaultEnabled),
    items,
  }
}

/** 新增或更新一条端到端加密凭据（主/次敏感字段强制写入本机 AES-256-GCM CredentialVault）。 */
export function saveVaultCatalogItem(
  input: SaveVaultCatalogInput,
  options: { homeDir?: string } = {},
): VaultCatalogEntryView {
  const title = input.title?.trim()
  if (!title) throw new Error('凭据标题不能为空')
  if (!VALID_CATEGORIES.includes(input.category)) {
    throw new Error(`不支持的凭据分类: ${String(input.category)}`)
  }

  const file = readCatalogFile(options.homeDir)
  const id = input.id?.trim() || `vt_${randomUUID().slice(0, 10)}`
  const existing = file.items.find(i => i.id === id)
  const now = new Date().toISOString()

  let secretRef = existing?.secretRef
  let secretHint = existing?.secretHint
  let strength = existing?.strength
  let lastRotatedAt = existing?.lastRotatedAt ?? now

  const mainPlain = input.secretPlaintext?.trim()
  if (mainPlain) {
    const stored = setVaultSecret(`vault_item.${id}.secret`, mainPlain, { homeDir: options.homeDir })
    secretRef = stored.ref
    secretHint = stored.hint
    strength = assessSecretStrength(mainPlain)
    lastRotatedAt = now
  }

  let secondarySecretRef = existing?.secondarySecretRef
  let secondarySecretHint = existing?.secondarySecretHint
  const secPlain = input.secondarySecretPlaintext?.trim()
  if (secPlain) {
    const storedSec = setVaultSecret(`vault_item.${id}.secondary`, secPlain, { homeDir: options.homeDir })
    secondarySecretRef = storedSec.ref
    secondarySecretHint = storedSec.hint
    lastRotatedAt = now
  }

  const cleanTags = [...new Set((input.tags ?? existing?.tags ?? []).map(t => t.trim()).filter(Boolean))].slice(0, 10)
  const rotationDays = typeof input.rotationDays === 'number' && Number.isFinite(input.rotationDays)
    ? Math.max(0, Math.min(3650, Math.floor(input.rotationDays)))
    : (existing?.rotationDays ?? 90)
  const envVarName = input.envVarName !== undefined ? normalizeEnvVarName(input.envVarName) : existing?.envVarName

  const nextItem: StoredVaultCatalogItem = {
    id,
    title,
    category: input.category,
    ...(input.provider?.trim() ? { provider: input.provider.trim() } : {}),
    ...(input.hostOrUrl?.trim() ? { hostOrUrl: input.hostOrUrl.trim() } : {}),
    ...(typeof input.port === 'number' && input.port > 0 && input.port <= 65535 ? { port: Math.floor(input.port) } : {}),
    ...(input.username?.trim() ? { username: input.username.trim() } : {}),
    ...(envVarName ? { envVarName } : {}),
    ...(input.keyPathHint?.trim() ? { keyPathHint: input.keyPathHint.trim() } : {}),
    ...(input.jumpHost?.trim() ? { jumpHost: input.jumpHost.trim() } : {}),
    ...(input.region?.trim() ? { region: input.region.trim() } : {}),
    ...(input.databaseName?.trim() ? { databaseName: input.databaseName.trim() } : {}),
    ...(input.projectScope?.trim() ? { projectScope: input.projectScope.trim() } : {}),
    tags: cleanTags,
    ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
    ...(secretRef ? { secretRef } : {}),
    ...(secretHint ? { secretHint } : {}),
    ...(secondarySecretRef ? { secondarySecretRef } : {}),
    ...(secondarySecretHint ? { secondarySecretHint } : {}),
    ...(strength ? { strength } : {}),
    rotationDays,
    lastRotatedAt,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }

  const nextItems = existing ? file.items.map(i => (i.id === id ? nextItem : i)) : [nextItem, ...file.items]
  writeCatalogFile(options.homeDir, { schemaVersion: 1, updatedAt: now, items: nextItems })
  return toEntryView(nextItem, options.homeDir)
}

/** 彻底删除凭据条目及其在 CredentialVault 中对应的主/次加密密文。 */
export function deleteVaultCatalogItem(id: string, options: { homeDir?: string } = {}): { removed: boolean } {
  const cleanId = id.trim()
  const file = readCatalogFile(options.homeDir)
  const target = file.items.find(i => i.id === cleanId)
  if (!target) return { removed: false }
  if (target.secretRef) deleteVaultSecret(target.secretRef, { homeDir: options.homeDir })
  if (target.secondarySecretRef) deleteVaultSecret(target.secondarySecretRef, { homeDir: options.homeDir })
  const nextItems = file.items.filter(i => i.id !== cleanId)
  writeCatalogFile(options.homeDir, { schemaVersion: 1, updatedAt: new Date().toISOString(), items: nextItems })
  return { removed: true }
}

/** 人工按需临时解密单条凭据内容（仅限显式人工触发，绝不进默认状态快照）。 */
export function revealVaultCatalogSecret(
  id: string,
  options: { homeDir?: string } = {},
): { id: string; secret: string | null; secondarySecret: string | null } {
  const file = readCatalogFile(options.homeDir)
  const target = file.items.find(i => i.id === id.trim())
  if (!target) throw new Error(`未找到凭据条目: ${id}`)
  const secret = target.secretRef ? getVaultSecret(target.secretRef, { homeDir: options.homeDir }) : null
  const secondarySecret = target.secondarySecretRef ? getVaultSecret(target.secondarySecretRef, { homeDir: options.homeDir }) : null
  return { id: target.id, secret, secondarySecret }
}

/**
 * 构建零明文 AI 协作提示词与 CLI 片段（借鉴 1Password `op://` 与 Infisical 秘密引用机制）：
 * 绝不输出任何明文密码/密钥，指导 AI 通过环境变量、SSH Alias 或 SCALE Vault 引用安全执行任务。
 */
export function buildVaultZeroSecretAiPrompt(
  id: string,
  options: { homeDir?: string; taskGoal?: string } = {},
): VaultAiPromptBundle {
  const file = readCatalogFile(options.homeDir)
  const item = file.items.find(i => i.id === id.trim())
  if (!item) throw new Error(`未找到凭据条目: ${id}`)

  const envName = item.envVarName || `SCALE_${item.id.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`
  const goal = options.taskGoal?.trim() || '执行自动化运维、部署或接口联调任务'
  const safetyNotes = [
    '零明文纪律：提示词中仅含加密引用键与非敏主机/账号元数据，明文绝不进入 LLM 上下文',
    '严禁在命令日志、Git 提交或终端回显中打印环境变量或密钥原文',
  ]

  if (item.category === 'ssh') {
    const port = item.port ?? 22
    const user = item.username || 'root'
    const host = item.hostOrUrl || '<host>'
    const alias = item.title.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || item.id
    const keyFlag = item.keyPathHint ? ` -i "${item.keyPathHint}"` : ''
    const jumpFlag = item.jumpHost ? ` -J "${item.jumpHost}"` : ''
    const cliSnippet = [
      `# 快速连接命令`,
      `ssh -p ${port}${keyFlag}${jumpFlag} ${user}@${host}`,
      '',
      `# ~/.ssh/config 推荐别名`,
      `Host ${alias}`,
      `  HostName ${host}`,
      `  Port ${port}`,
      `  User ${user}`,
      ...(item.keyPathHint ? [`  IdentityFile ${item.keyPathHint}`] : []),
      ...(item.jumpHost ? [`  ProxyJump ${item.jumpHost}`] : []),
    ].join('\n')
    const aiPrompt = [
      `请协助连接远程服务器「${item.title}」并完成任务：${goal}`,
      `- 连接目标：\`ssh -p ${port}${keyFlag}${jumpFlag} ${user}@${host}\``,
      item.secretRef ? `- 凭据引用：\`${item.secretRef}\`（加密存于本机 SCALE Vault，禁止打印明文）` : '',
      item.notes ? `- 环境说明：${item.notes}` : '',
      '- 执行约束：先做只读状态探测（uptime / df / 服务状态），变更前确认回滚路径，严禁输出私钥或口令原文。',
    ].filter(Boolean).join('\n')
    return { itemId: item.id, title: item.title, category: item.category, aiPrompt, cliSnippet, safetyNotes }
  }

  if (item.category === 'cloud') {
    const cliSnippet = [
      `# 云平台环境变量占位（运行前从本机 SCALE Vault 注入）`,
      `# 平台: ${item.provider || item.title}${item.region ? ` | Region: ${item.region}` : ''}`,
      item.username ? `export ${envName}_ID="${item.username}"` : `# AccessKey ID 见 SCALE Vault`,
      `export ${envName}_SECRET="$${envName}_SECRET" # 引用: ${item.secretRef ?? 'vault'}`,
    ].join('\n')
    const aiPrompt = [
      `请使用「${item.provider || item.title}」云平台凭据协助完成任务：${goal}`,
      item.hostOrUrl ? `- 控制台/端点：${item.hostOrUrl}` : '',
      item.region ? `- 默认区域：${item.region}` : '',
      item.username ? `- 公开账号/AccessKey ID：\`${item.username}\`` : '',
      `- 密钥引用：\`${item.secretRef ?? `$${envName}`}\`${item.secondarySecretRef ? ` + 次级密钥 \`${item.secondarySecretRef}\`` : ''}`,
      `- 环境变量约定：优先读取 \`$${envName}\` / \`$${envName}_SECRET\`，严禁在代码或日志中硬编码或打印明文 Secret。`,
    ].filter(Boolean).join('\n')
    return { itemId: item.id, title: item.title, category: item.category, aiPrompt, cliSnippet, safetyNotes }
  }

  if (item.category === 'database') {
    const host = item.hostOrUrl || '127.0.0.1'
    const port = item.port ?? 5432
    const user = item.username || 'postgres'
    const db = item.databaseName || 'app'
    const cliSnippet = `export ${envName}="postgresql://${user}:\${DB_PASSWORD}@${host}:${port}/${db}" # 密码引用: ${item.secretRef ?? 'vault'}`
    const aiPrompt = [
      `请协助排查或操作数据库「${item.title}」：${goal}`,
      `- 连接元数据：host=\`${host}\`, port=\`${port}\`, db=\`${db}\`, user=\`${user}\``,
      `- 密码安全引用：\`${item.secretRef ?? `$${envName}`}\`（通过环境变量 \`$${envName}\` 注入，严禁在 SQL/日志中回显密码）`,
      '- 变更纪律：写操作前先执行只读查询与备份确认。',
    ].join('\n')
    return { itemId: item.id, title: item.title, category: item.category, aiPrompt, cliSnippet, safetyNotes }
  }

  const cliSnippet = item.category === 'website'
    ? `# 网站登录元数据: ${item.hostOrUrl || item.title} | 账号: ${item.username || '<user>'} | 密码引用: ${item.secretRef ?? 'vault'}`
    : `export ${envName}="$${envName}" # Vault 引用: ${item.secretRef ?? 'vault'}`

  const aiPrompt = [
    `请使用凭据「${item.title}」（${item.category}）协助完成任务：${goal}`,
    item.provider ? `- 服务/平台：${item.provider}` : '',
    item.hostOrUrl ? `- 地址/端点：${item.hostOrUrl}` : '',
    item.username ? `- 登录账号/标识：\`${item.username}\`` : '',
    `- 安全凭据引用：\`${item.secretRef ?? `$${envName}`}\`（推荐通过环境变量 \`$${envName}\` 或本机 Vault 读取，严禁向对话输出明文）`,
    item.notes ? `- 备注：${item.notes}` : '',
  ].filter(Boolean).join('\n')

  return { itemId: item.id, title: item.title, category: item.category, aiPrompt, cliSnippet, safetyNotes }
}
