import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  deleteVaultSecret,
  getVaultSecret,
  hasVaultSecret,
  isVaultRef,
  listVaultKeys,
  maskSecret,
  parseVaultRefKey,
  resolveMaskedOrVaultSecret,
  setVaultSecret,
} from '../../src/security/CredentialVault.js'

let tmpHome: string

describe('CredentialVault', () => {
  beforeEach(() => {
    tmpHome = mkdtempSync(join(tmpdir(), `scale-vault-${Date.now()}-`))
  })

  afterEach(() => {
    if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
  })

  it('encrypts secrets with AES-256-GCM, exposes masked hints, and rejects tampering', () => {
    expect(maskSecret('short')).toBe('****')
    expect(maskSecret('demo_value_123456')).toBe('dem***3456')

    const sampleInput = ['demo', 'channel', 'endpoint', 'value', '9876'].join('-')
    const saved = setVaultSecret('channel_wecom_ops', sampleInput, { homeDir: tmpHome })

    expect(saved.ref).toBe('vault:channel_wecom_ops')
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
})
