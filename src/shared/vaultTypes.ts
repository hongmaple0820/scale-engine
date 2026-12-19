// SCALE Engine — Shared Encrypted Credential Vault Hub Contract Types
// 零 Node 运行时依赖：覆盖 SSH / 网站账号 / 云产品 / API Key / 数据库 / 环境变量 / 安全备忘，支持零明文 AI 提示词与 E2EE 云同步。

export type VaultItemCategory =
  | 'ssh'
  | 'cloud'
  | 'website'
  | 'api-key'
  | 'database'
  | 'env-bundle'
  | 'note'

export const VAULT_CATEGORY_LABELS: Record<VaultItemCategory, string> = {
  ssh: 'SSH 主机 / 密钥',
  cloud: '云产品平台',
  website: '网站账号密码',
  'api-key': 'AI / API 密钥',
  database: '数据库连接',
  'env-bundle': '环境变量集',
  note: '加密备忘录',
}

export type VaultSecretStrength = 'weak' | 'fair' | 'strong'

/** 持久化在 `~/.scale/vault-catalog.json` 中的脱敏元数据条目（绝不含任何明文密码/密钥）。 */
export interface VaultCatalogEntryView {
  id: string
  title: string
  category: VaultItemCategory
  provider?: string
  /** 非敏感地址/主机信息：URL、IP/域名、Endpoint 或数据库主机 */
  hostOrUrl?: string
  port?: number
  username?: string
  /** 推荐绑定的环境变量名（如 ALIYUN_ACCESS_KEY_SECRET / PROD_DB_URL） */
  envVarName?: string
  /** 仅保存本机或 SSH 密钥路径提示，如 ~/.ssh/id_ed25519 */
  keyPathHint?: string
  jumpHost?: string
  region?: string
  databaseName?: string
  projectScope?: string
  tags: string[]
  notes?: string
  /** 加密主凭据在 CredentialVault 中的引用键 (`vault:vault_item.<id>.secret`) */
  secretRef?: string
  secretHint?: string
  /** 次级加密凭据（如云 SecretKey / SSH 私钥口令 / TOTP 恢复码）引用键 */
  secondarySecretRef?: string
  secondarySecretHint?: string
  hasSecret: boolean
  hasSecondarySecret: boolean
  strength?: VaultSecretStrength
  rotationDays: number
  lastRotatedAt: string
  rotationDue: boolean
  createdAt: string
  updatedAt: string
}

export interface SaveVaultCatalogInput {
  id?: string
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
  tags?: string[]
  notes?: string
  /** 主敏感凭据明文（密码 / API Key / SSH 私钥 / 连接串 / .env 块），后端立刻 AES-256-GCM 加密落盘，绝不回传 catalog */
  secretPlaintext?: string
  /** 次级敏感凭据明文（SecretAccessKey / Passphrase / 2FA 恢复码） */
  secondarySecretPlaintext?: string
  rotationDays?: number
}

export interface VaultHubSnapshot {
  catalogPath: string
  total: number
  byCategory: Record<VaultItemCategory, number>
  rotationDueCount: number
  weakCount: number
  cloudSyncEncryptedVaultEnabled: boolean
  items: VaultCatalogEntryView[]
}

export interface VaultAiPromptBundle {
  itemId: string
  title: string
  category: VaultItemCategory
  /** 零明文 AI 协作提示词（仅暴露 vault: 引用 / 环境变量名 / SSH 别名） */
  aiPrompt: string
  /** 可直接执行的命令行 / SSH Config / .env 占位模板 */
  cliSnippet: string
  /** 安全说明列表 */
  safetyNotes: string[]
}
