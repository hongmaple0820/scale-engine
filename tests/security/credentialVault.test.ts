import { createCipheriv, randomBytes, scryptSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  buildKeychainCommandSpec,
  deleteVaultSecret,
  getVaultSecret,
  hasVaultSecret,
  inspectVaultProtectionStatus,
  isVaultRef,
  listVaultKeys,
  maskSecret,
  migrateLegacyVaultEntries,
  parseVaultRefKey,
  resolveMaskedOrVaultSecret,
  setVaultSecret,
  withVaultSecret,
  type VaultKeychainDriver,
} from '../../src/security/CredentialVault.js'
import { safeRmSync } from '../helpers/fs.js'

let tmpHome: string

function createMockDriver(
  tier: VaultKeychainDriver['tier'],
  options: { available?: boolean; failSave?: boolean } = {},
): VaultKeychainDriver {
  const store = new Map<string, Buffer>()
  return {
    tier,
    isAvailable: () => options.available !== false,
    loadMasterKey: (homeDir: string) => {
      const saved = store.get(homeDir)
      return saved ? Buffer.from(saved) : null
    },
    saveMasterKey: (homeDir: string, masterKey: Buffer) => {
      if (options.failSave) throw new Error('simulated keychain locked')
      store.set(homeDir, Buffer.from(masterKey))
    },
    deleteMasterKey: (homeDir: string) => store.delete(homeDir),
  }
}

describe('CredentialVault', () => {
  beforeEach(() => {
    tmpHome = mkdtempSync(join(tmpdir(), `scale-vault-${Date.now()}-`))
  })

  afterEach(() => {
    safeRmSync(tmpHome)
  })

  it('encrypts secrets with AES-256-GCM, exposes masked hints, and rejects tampering', () => {
    expect(maskSecret('short')).toBe('****')
    expect(maskSecret('demo_value_123456')).toBe('dem***3456')

    const sampleInput = ['demo', 'channel', 'endpoint', 'value', '9876'].join('-')
    const saved = setVaultSecret('channel_wecom_ops', sampleInput, { homeDir: tmpHome })

    expect(saved.ref).toBe('vault:channel_wecom_ops')
    expect(saved.protection).toBe('machine-salt')
    expect(isVaultRef(saved.ref)).toBe(true)
    expect(parseVaultRefKey(saved.ref)).toBe('channel_wecom_ops')
    expect(hasVaultSecret('channel_wecom_ops', { homeDir: tmpHome })).toBe(true)
    expect(getVaultSecret('channel_wecom_ops', { homeDir: tmpHome })).toBe(sampleInput)
    expect(resolveMaskedOrVaultSecret(saved.ref, { homeDir: tmpHome })).toBe(sampleInput)

    const rawFile = readFileSync(join(tmpHome, '.scale', 'vault.enc.json'), 'utf-8')
    expect(rawFile).not.toContain(sampleInput)

    const keys = listVaultKeys({ homeDir: tmpHome })
    expect(keys).toHaveLength(1)
    expect(keys[0].hint).toBe(saved.hint)
    expect(keys[0].entryVersion).toBe(2)

    // Tamper ciphertext and confirm GCM auth tag rejects decryption
    const parsed = JSON.parse(rawFile) as { entries: Record<string, { ciphertext: string }> }
    parsed.entries.channel_wecom_ops.ciphertext = Buffer.from('tampered-bytes').toString('base64')
    writeFileSync(join(tmpHome, '.scale', 'vault.enc.json'), JSON.stringify(parsed), 'utf-8')
    expect(getVaultSecret('channel_wecom_ops', { homeDir: tmpHome })).toBeNull()

    expect(deleteVaultSecret('channel_wecom_ops', { homeDir: tmpHome })).toBe(true)
    expect(hasVaultSecret('channel_wecom_ops', { homeDir: tmpHome })).toBe(false)
  })

  it('resolves $ENV_VAR references cleanly without touching disk', () => {
    const resolved = resolveMaskedOrVaultSecret('$DEMO_ENDPOINT', {
      homeDir: tmpHome,
      env: { DEMO_ENDPOINT: 'https://example.invalid/hook' },
    })
    expect(resolved).toBe('https://example.invalid/hook')
    expect(resolveMaskedOrVaultSecret('plaintext-raw-value', { homeDir: tmpHome })).toBeUndefined()
  })

  it('binds v2 entries with AAD so copying ciphertext across keys is rejected', () => {
    const secretA = ['secret', 'alpha', 'token', '998877'].join('-')
    setVaultSecret('key_alpha', secretA, { homeDir: tmpHome })
    setVaultSecret('key_beta', 'beta-original-value-1234', { homeDir: tmpHome })

    const vaultPath = join(tmpHome, '.scale', 'vault.enc.json')
    const store = JSON.parse(readFileSync(vaultPath, 'utf-8')) as {
      entries: Record<string, Record<string, unknown>>
    }
    // 尝试将 key_alpha 的密文原样挪用到 key_beta
    store.entries.key_beta = { ...store.entries.key_alpha }
    writeFileSync(vaultPath, JSON.stringify(store), 'utf-8')

    expect(getVaultSecret('key_alpha', { homeDir: tmpHome })).toBe(secretA)
    expect(getVaultSecret('key_beta', { homeDir: tmpHome })).toBeNull()
  })

  it('supports OS Keychain drivers (DPAPI / macOS Keychain / Linux libsecret) and honest degradation when unavailable', () => {
    for (const tier of ['os-dpapi', 'os-keychain', 'os-libsecret'] as const) {
      const driver = createMockDriver(tier)
      const val = ['master', tier, 'secret', '2026'].join('_')
      const saved = setVaultSecret(`k_${tier}`, val, { homeDir: tmpHome, keychainDriver: driver })
      expect(saved.protection).toBe(tier)
      expect(getVaultSecret(`k_${tier}`, { homeDir: tmpHome, keychainDriver: driver })).toBe(val)

      const status = inspectVaultProtectionStatus({ homeDir: tmpHome, keychainDriver: driver })
      expect(status.activeBackend).toBe(tier)
      expect(status.osKeychainAvailable).toBe(true)
      expect(status.degraded).toBe(false)
    }

    // 驱动不可用或保存失败时诚实降级至 machine-salt
    const brokenDriver = createMockDriver('os-libsecret', { available: false })
    const degradedStatus = inspectVaultProtectionStatus({ homeDir: tmpHome, keychainDriver: brokenDriver })
    expect(degradedStatus.activeBackend).toBe('machine-salt')
    expect(degradedStatus.degraded).toBe(true)
    expect(degradedStatus.degradedReason).toContain('os-libsecret')

    const failSaveDriver = createMockDriver('os-dpapi', { available: true, failSave: true })
    const fallbackSaved = setVaultSecret('fallback_key', 'secret-value-fallback-001', {
      homeDir: tmpHome,
      keychainDriver: failSaveDriver,
    })
    expect(fallbackSaved.protection).toBe('machine-salt')
    expect(getVaultSecret('fallback_key', { homeDir: tmpHome })).toBe('secret-value-fallback-001')
  })

  it('never passes secret material in argv across win32/darwin/linux keychain command specs', () => {
    const fakeMasterB64 = Buffer.alloc(32, 0x42).toString('base64')
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const spec = buildKeychainCommandSpec(platform, 'store', 'tester-scope', fakeMasterB64)
      expect(spec).not.toBeNull()
      expect(spec!.args.join(' ')).not.toContain(fakeMasterB64)
      expect(spec!.stdin).toContain(fakeMasterB64)
    }
  })

  it('reads legacy v1 vault entries seamlessly and migrates them to v2 with AAD', () => {
    const scaleDir = join(tmpHome, '.scale')
    mkdirSync(scaleDir, { recursive: true })
    const salt = randomBytes(32)
    writeFileSync(join(scaleDir, '.vault.salt'), salt.toString('hex'), 'utf-8')
    const username = userInfo().username || 'scale-user'
    const legacyKey = scryptSync(`${hostname()}::${username}::scale-vault-v1`, salt, 32)
    const iv = randomBytes(12)
    const legacyPlain = ['legacy', 'v1', 'secret', '556677'].join('-')
    const cipher = createCipheriv('aes-256-gcm', legacyKey, iv)
    const enc = Buffer.concat([cipher.update(legacyPlain, 'utf-8'), cipher.final()])
    const tag = cipher.getAuthTag()

    writeFileSync(
      join(scaleDir, 'vault.enc.json'),
      JSON.stringify({
        version: 1,
        entries: {
          old_api_key: {
            iv: iv.toString('base64'),
            tag: tag.toString('base64'),
            ciphertext: enc.toString('base64'),
            hint: maskSecret(legacyPlain),
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
        },
      }),
      'utf-8',
    )

    // 兼容直接读取 v1
    expect(getVaultSecret('old_api_key', { homeDir: tmpHome })).toBe(legacyPlain)
    expect(inspectVaultProtectionStatus({ homeDir: tmpHome }).legacyV1EntryCount).toBe(1)

    // 迁移至 v2 (带模拟 OS Keychain 驱动)
    const driver = createMockDriver('os-keychain')
    const mig = migrateLegacyVaultEntries({ homeDir: tmpHome, keychainDriver: driver })
    expect(mig).toEqual({ migrated: 1, skipped: 0, failed: [], activeBackend: 'os-keychain' })
    expect(getVaultSecret('old_api_key', { homeDir: tmpHome, keychainDriver: driver })).toBe(legacyPlain)
    expect(inspectVaultProtectionStatus({ homeDir: tmpHome, keychainDriver: driver }).v2EntryCount).toBe(1)
    expect(inspectVaultProtectionStatus({ homeDir: tmpHome, keychainDriver: driver }).legacyV1EntryCount).toBe(0)
  })

  it('zeros sensitive buffers after withVaultSecret callback completes or throws', async () => {
    const val = 'ephemeral-vault-secret-999'
    setVaultSecret('ephemeral_key', val, { homeDir: tmpHome })

    let leakedBufRef: Buffer | null = null
    const len = await withVaultSecret(
      'ephemeral_key',
      (buf) => {
        leakedBufRef = buf
        expect(buf.toString('utf-8')).toBe(val)
        return buf.length
      },
      { homeDir: tmpHome },
    )
    expect(len).toBe(val.length)
    expect(leakedBufRef).not.toBeNull()
    expect(leakedBufRef!.every(b => b === 0)).toBe(true)

    let errBufRef: Buffer | null = null
    await expect(
      withVaultSecret(
        'ephemeral_key',
        (buf) => {
          errBufRef = buf
          throw new Error('boom')
        },
        { homeDir: tmpHome },
      ),
    ).rejects.toThrow('boom')
    expect(errBufRef!.every(b => b === 0)).toBe(true)
  })
})
