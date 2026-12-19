// SCALE Engine — Zero-Dependency E2EE Crypto Envelope for Multi-Device Cloud Sync
// Uses scrypt (N=16384, r=8, p=1) + AES-256-GCM; compatible with Memloom's E2EE discipline.

import crypto from 'node:crypto'

export interface ScaleEncryptedEnvelope {
  scaleEncrypted: 1
  alg: 'scrypt-aes-256-gcm'
  salt: string
  iv: string
  tag: string
  ct: string
}

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return crypto.scryptSync(passphrase, salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  })
}

export function encryptSyncPayload(plaintextUtf8: string, passphrase: string): string {
  if (!passphrase || !passphrase.trim()) {
    throw new Error('开启端到端加密 (E2EE) 时必须先设置同步主口令')
  }
  const salt = crypto.randomBytes(16)
  const iv = crypto.randomBytes(12)
  const key = deriveKey(passphrase, salt)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plaintextUtf8, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  const envelope: ScaleEncryptedEnvelope = {
    scaleEncrypted: 1,
    alg: 'scrypt-aes-256-gcm',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  }
  return `${JSON.stringify(envelope, null, 2)}\n`
}

export function isEncryptedSyncEnvelope(rawUtf8: string): boolean {
  const trimmed = rawUtf8.trim()
  if (!trimmed.startsWith('{')) return false
  try {
    const parsed = JSON.parse(trimmed) as Partial<ScaleEncryptedEnvelope>
    return parsed.scaleEncrypted === 1
  } catch {
    return false
  }
}

export function decryptOrPassThrough(rawUtf8: string, passphrase?: string): string {
  const trimmed = rawUtf8.trim()
  if (!trimmed.startsWith('{')) return rawUtf8

  let parsed: Partial<ScaleEncryptedEnvelope>
  try {
    parsed = JSON.parse(trimmed) as Partial<ScaleEncryptedEnvelope>
  } catch {
    return rawUtf8
  }
  if (parsed.scaleEncrypted !== 1) return rawUtf8

  if (!passphrase) {
    throw new Error('远端数据已启用 E2EE 加密，请在当前设备填写相同的同步主口令后再同步')
  }
  if (!parsed.salt || !parsed.iv || !parsed.tag || !parsed.ct) {
    throw new Error('远端 E2EE 加密信封格式损坏')
  }

  const key = deriveKey(passphrase, Buffer.from(parsed.salt, 'base64'))
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(parsed.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'))
  try {
    const plain = Buffer.concat([
      decipher.update(Buffer.from(parsed.ct, 'base64')),
      decipher.final(),
    ])
    return plain.toString('utf8')
  } catch {
    throw new Error('E2EE 解密失败：同步主口令错误或远端密文已被篡改')
  }
}
