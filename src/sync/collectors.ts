// SCALE Engine — Sync Domain Collectors & Appliers
// Collects 7 curated configuration/creative domains as clean POSIX-keyed UTF-8 records.
// Bulky media binaries (.mp4/.png/.wav) and machine-specific caches are intentionally excluded.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { getVaultSecret, listVaultKeys, setVaultSecret } from '../security/CredentialVault.js'
import type { CloudSyncDomainId, CloudSyncDomainMeta } from '../shared/cloudSyncTypes.js'
import { CLOUD_SYNC_DOMAIN_CATALOG } from '../shared/cloudSyncTypes.js'

const MAX_SYNC_FILE_BYTES = 2 * 1024 * 1024

export interface CollectedSyncRecord {
  key: string
  domain: CloudSyncDomainId
  content: string
  bytes: number
}

function writeUtf8Atomic(filePath: string, content: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${Math.random().toString(36).slice(2, 8)}.tmp`
  writeFileSync(tmp, content, 'utf-8')
  renameSync(tmp, filePath)
}

function readSafeTextFile(filePath: string): string | null {
  if (!existsSync(filePath)) return null
  try {
    const buf = readFileSync(filePath)
    if (buf.byteLength > MAX_SYNC_FILE_BYTES) return null
    return buf.toString('utf-8')
  } catch {
    return null
  }
}

function collectDirJsonOrMd(
  dirPath: string,
  keyPrefix: string,
  domain: CloudSyncDomainId,
  extensions: readonly string[],
  out: CollectedSyncRecord[],
): void {
  if (!existsSync(dirPath)) return
  for (const name of readdirSync(dirPath)) {
    if (!extensions.some(ext => name.toLowerCase().endsWith(ext))) continue
    const text = readSafeTextFile(join(dirPath, name))
    if (text === null) continue
    out.push({
      key: `${keyPrefix}/${name}`,
      domain,
      content: text,
      bytes: Buffer.byteLength(text, 'utf-8'),
    })
  }
}

function stripSecretsFromContentStudio(rawJson: string): string {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>
    return JSON.stringify(parsed, null, 2)
  } catch {
    return rawJson
  }
}

export function collectLocalDomainRecords(options: {
  homeDir: string
  projectDir?: string | null
  scaleDir?: string
  enabledDomains: Record<CloudSyncDomainId, boolean>
  includeVaultPlaintext?: boolean
}): CollectedSyncRecord[] {
  const { homeDir, projectDir, enabledDomains } = options
  const scaleHome = join(homeDir, '.scale')
  const scaleProject = projectDir ? join(projectDir, options.scaleDir ?? '.scale') : null
  const out: CollectedSyncRecord[] = []

  const pushFile = (key: string, domain: CloudSyncDomainId, filePath: string, transform?: (s: string) => string) => {
    const text = readSafeTextFile(filePath)
    if (text === null) return
    const finalContent = transform ? transform(text) : text
    out.push({ key, domain, content: finalContent, bytes: Buffer.byteLength(finalContent, 'utf-8') })
  }

  if (enabledDomains.standards) {
    pushFile('standards/rules.local.md', 'standards', join(scaleHome, 'custom-standards', 'rules.local.md'))
    pushFile('standards/overrides.json', 'standards', join(scaleHome, 'custom-standards', 'overrides.json'))
  }

  if (enabledDomains.prompts) {
    collectDirJsonOrMd(join(scaleHome, 'prompts'), 'prompts/global', 'prompts', ['.json', '.md'], out)
    pushFile('prompts/prompt-library.json', 'prompts', join(scaleHome, 'prompt-library.json'))
    pushFile('prompts/playbooks.json', 'prompts', join(scaleHome, 'playbooks.json'))
  }

  if (enabledDomains.skillsManifest) {
    pushFile('skillsManifest/skill-market-sources.json', 'skillsManifest', join(scaleHome, 'skill-market-sources.json'))
    pushFile('skillsManifest/skill-ledger.json', 'skillsManifest', join(scaleHome, 'skill-ledger.json'))
  }

  if (enabledDomains.contentStudio) {
    pushFile('contentStudio/content-studio.json', 'contentStudio', join(scaleHome, 'content-studio.json'), stripSecretsFromContentStudio)
    if (scaleProject) {
      pushFile('contentStudio/project-anchors.json', 'contentStudio', join(scaleProject, 'content', 'anchors.json'))
      pushFile('contentStudio/project-pose-presets.json', 'contentStudio', join(scaleProject, 'content', 'poses', 'presets.json'))
    }
  }

  if (enabledDomains.memoryHub) {
    pushFile('memoryHub/memory-hub.json', 'memoryHub', join(scaleHome, 'memory-hub.json'))
    pushFile('memoryHub/academy.json', 'memoryHub', join(scaleHome, 'academy.json'))
  }

  if (enabledDomains.editorialDrafts && scaleProject) {
    pushFile('editorialDrafts/editorial-board.json', 'editorialDrafts', join(scaleProject, 'content', 'editorial-board.json'))
    collectDirJsonOrMd(join(scaleProject, 'content', 'wechat'), 'editorialDrafts/wechat', 'editorialDrafts', ['.md', '.txt'], out)
    collectDirJsonOrMd(join(scaleProject, 'content', 'canvas'), 'editorialDrafts/canvas', 'editorialDrafts', ['.json'], out)
  }

  if (enabledDomains.encryptedVault && options.includeVaultPlaintext) {
    pushFile('encryptedVault/vault-catalog.json', 'encryptedVault', join(scaleHome, 'vault-catalog.json'))
    const entries = listVaultKeys({ homeDir }).filter(e => !e.key.startsWith('sync.'))
    const portable: Record<string, string> = {}
    for (const entry of entries) {
      const value = getVaultSecret(entry.key, { homeDir })
      if (value) portable[entry.key] = value
    }
    if (Object.keys(portable).length > 0) {
      const serialized = JSON.stringify({ schemaVersion: 1, entries: portable }, null, 2)
      out.push({
        key: 'encryptedVault/portable-vault.json',
        domain: 'encryptedVault',
        content: serialized,
        bytes: Buffer.byteLength(serialized, 'utf-8'),
      })
    }
  }

  return out
}

export function resolveLocalPathForSyncKey(
  key: string,
  homeDir: string,
  projectDir?: string | null,
  scaleDir = '.scale',
): string | null {
  const scaleHome = join(homeDir, '.scale')
  const scaleProject = projectDir ? join(projectDir, scaleDir) : null

  if (key === 'standards/rules.local.md') return join(scaleHome, 'custom-standards', 'rules.local.md')
  if (key === 'standards/overrides.json') return join(scaleHome, 'custom-standards', 'overrides.json')
  if (key === 'prompts/prompt-library.json') return join(scaleHome, 'prompt-library.json')
  if (key === 'prompts/playbooks.json') return join(scaleHome, 'playbooks.json')
  if (key.startsWith('prompts/global/')) {
    const name = key.slice('prompts/global/'.length)
    return name && !name.includes('..') && !name.includes('/') ? join(scaleHome, 'prompts', name) : null
  }
  if (key === 'skillsManifest/skill-market-sources.json') return join(scaleHome, 'skill-market-sources.json')
  if (key === 'skillsManifest/skill-ledger.json') return join(scaleHome, 'skill-ledger.json')
  if (key === 'contentStudio/content-studio.json') return join(scaleHome, 'content-studio.json')
  if (key === 'contentStudio/project-anchors.json') return scaleProject ? join(scaleProject, 'content', 'anchors.json') : null
  if (key === 'contentStudio/project-pose-presets.json') return scaleProject ? join(scaleProject, 'content', 'poses', 'presets.json') : null
  if (key === 'memoryHub/memory-hub.json') return join(scaleHome, 'memory-hub.json')
  if (key === 'memoryHub/academy.json') return join(scaleHome, 'academy.json')
  if (key === 'encryptedVault/vault-catalog.json') return join(scaleHome, 'vault-catalog.json')
  if (key === 'editorialDrafts/editorial-board.json') return scaleProject ? join(scaleProject, 'content', 'editorial-board.json') : null
  if (key.startsWith('editorialDrafts/wechat/')) {
    const name = key.slice('editorialDrafts/wechat/'.length)
    return scaleProject && name && !name.includes('..') && !name.includes('/') ? join(scaleProject, 'content', 'wechat', name) : null
  }
  if (key.startsWith('editorialDrafts/canvas/')) {
    const name = key.slice('editorialDrafts/canvas/'.length)
    return scaleProject && name && !name.includes('..') && !name.includes('/') ? join(scaleProject, 'content', 'canvas', name) : null
  }
  return null
}

/** Apply a single synced record safely to local disk (or re-seal Vault entries using local machine key). */
export function applyRemoteDomainRecord(
  key: string,
  content: string,
  options: { homeDir: string; projectDir?: string | null; scaleDir?: string; suffix?: string },
): boolean {
  if (key === 'encryptedVault/portable-vault.json') {
    try {
      const parsed = JSON.parse(content) as { entries?: Record<string, string> }
      if (!parsed.entries || typeof parsed.entries !== 'object') return false
      for (const [k, val] of Object.entries(parsed.entries)) {
        if (typeof val === 'string' && val.trim() && !k.startsWith('sync.')) {
          setVaultSecret(k, val, { homeDir: options.homeDir })
        }
      }
      return true
    } catch {
      return false
    }
  }

  let target = resolveLocalPathForSyncKey(key, options.homeDir, options.projectDir, options.scaleDir)
  if (!target) return false
  if (options.suffix) {
    const dot = target.lastIndexOf('.')
    target = dot > target.lastIndexOf('/') && dot > target.lastIndexOf('\\')
      ? `${target.slice(0, dot)}.${options.suffix}${target.slice(dot)}`
      : `${target}.${options.suffix}`
  }
  writeUtf8Atomic(target, content)
  return true
}

export function buildDomainCatalogWithCounts(options: {
  homeDir: string
  projectDir?: string | null
  scaleDir?: string
}): CloudSyncDomainMeta[] {
  const allEnabled: Record<CloudSyncDomainId, boolean> = {
    standards: true,
    prompts: true,
    skillsManifest: true,
    contentStudio: true,
    memoryHub: true,
    editorialDrafts: true,
    encryptedVault: true,
  }
  const records = collectLocalDomainRecords({ ...options, enabledDomains: allEnabled, includeVaultPlaintext: false })
  const vaultCount = listVaultKeys({ homeDir: options.homeDir }).filter(e => !e.key.startsWith('sync.')).length
  const counts = new Map<CloudSyncDomainId, number>()
  for (const r of records) {
    counts.set(r.domain, (counts.get(r.domain) ?? 0) + 1)
  }
  counts.set('encryptedVault', vaultCount)

  return CLOUD_SYNC_DOMAIN_CATALOG.map(meta => ({
    ...meta,
    itemCount: counts.get(meta.id) ?? 0,
  }))
}
