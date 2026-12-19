import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getVaultSecret, setVaultSecret } from '../../src/security/CredentialVault.js'
import { decryptOrPassThrough, encryptSyncPayload } from '../../src/sync/crypto.js'
import { CloudSyncEngine } from '../../src/sync/CloudSyncEngine.js'
import {
  detectLocalCloudTargets,
  FolderSyncDriver,
  GitSyncDriver,
  S3SigV4SyncDriver,
  WebDavSyncDriver,
} from '../../src/sync/drivers.js'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('CloudSync E2EE crypto', () => {
  it('roundtrips UTF-8 plaintext and rejects wrong passphrase', () => {
    const secret = JSON.stringify({ rule: '严禁明文密钥', count: 42 })
    const encrypted = encryptSyncPayload(secret, 'correct-horse-battery')
    expect(encrypted).toContain('"scaleEncrypted": 1')
    expect(encrypted).not.toContain('严禁明文密钥')
    expect(decryptOrPassThrough(encrypted, 'correct-horse-battery')).toBe(secret)
    expect(() => decryptOrPassThrough(encrypted, 'wrong-passphrase')).toThrow(/解密失败/)
    expect(() => decryptOrPassThrough(encrypted)).toThrow(/主口令/)
  })
})

describe('CloudSyncEngine 3-way merge, conflicts, snapshots & Vault re-sealing', () => {
  it('syncs two devices via FolderSyncDriver with E2EE, detects true conflicts, resolves all strategies, and restores snapshots', async () => {
    const sharedCloud = makeTemp('scale-sync-cloud-')
    const homeA = makeTemp('scale-sync-a-')
    const projA = makeTemp('scale-sync-pa-')
    const homeB = makeTemp('scale-sync-b-')
    const projB = makeTemp('scale-sync-pb-')

    // Seed Device A data + Vault secret
    mkdirSync(join(homeA, '.scale', 'custom-standards'), { recursive: true })
    writeFileSync(join(homeA, '.scale', 'custom-standards', 'rules.local.md'), '# Rule v1\nInitial rule from A', 'utf-8')
    mkdirSync(join(projA, '.scale', 'content', 'wechat'), { recursive: true })
    writeFileSync(join(projA, '.scale', 'content', 'wechat', 'post.md'), '# Draft A', 'utf-8')
    setVaultSecret('content.openai_api', 'sk-test-secret-1234', { homeDir: homeA })

    const engineA = new CloudSyncEngine(homeA)
    engineA.saveConfig({
      provider: 'folder',
      enabled: true,
      folderPath: sharedCloud,
      e2eeEnabled: true,
      domains: { encryptedVault: true },
      credentials: { e2eePassphrase: 'shared-passphrase-99' },
    })

    const testConn = await engineA.testConnection()
    expect(testConn.ok).toBe(true)

    const pushA = await engineA.syncNow({ direction: 'both', projectDir: projA })
    expect(pushA.ok).toBe(true)
    expect(pushA.pushed).toBeGreaterThanOrEqual(3)
    expect(pushA.encrypted).toBe(true)

    // Device B pulls with same E2EE passphrase
    const engineB = new CloudSyncEngine(homeB)
    engineB.saveConfig({
      provider: 'folder',
      enabled: true,
      folderPath: sharedCloud,
      e2eeEnabled: true,
      domains: { encryptedVault: true },
      credentials: { e2eePassphrase: 'shared-passphrase-99' },
    })

    const diffB = await engineB.checkRemoteDiff({ projectDir: projB })
    expect(diffB.ok).toBe(true)
    expect(diffB.remoteOnlyCount).toBeGreaterThanOrEqual(3)

    const pullB = await engineB.syncNow({ direction: 'both', projectDir: projB })
    expect(pullB.pulled).toBeGreaterThanOrEqual(3)
    expect(readFileSync(join(homeB, '.scale', 'custom-standards', 'rules.local.md'), 'utf-8')).toContain('Initial rule from A')
    expect(readFileSync(join(projB, '.scale', 'content', 'wechat', 'post.md'), 'utf-8')).toBe('# Draft A')
    expect(getVaultSecret('content.openai_api', { homeDir: homeB })).toBe('sk-test-secret-1234')

    // Simulate offline concurrent edit on BOTH Device A and Device B
    writeFileSync(join(homeA, '.scale', 'custom-standards', 'rules.local.md'), '# Rule v2-A\nEdited on A', 'utf-8')
    await engineA.syncNow({ direction: 'push', projectDir: projA })

    writeFileSync(join(homeB, '.scale', 'custom-standards', 'rules.local.md'), '# Rule v2-B\nEdited on B', 'utf-8')
    const conflictDiff = await engineB.checkRemoteDiff({ projectDir: projB })
    expect(conflictDiff.trueConflictsCount).toBe(1)

    const conflictSync = await engineB.syncNow({ direction: 'both', projectDir: projB })
    expect(conflictSync.conflictsCount).toBe(1)
    const conflicts = engineB.listConflicts()
    expect(conflicts.length).toBe(1)
    // Local edit must NOT be silently overwritten!
    expect(readFileSync(join(homeB, '.scale', 'custom-standards', 'rules.local.md'), 'utf-8')).toContain('Edited on B')

    // Resolve with use-remote and verify snapshot rollback exists
    const res = engineB.resolveConflict(conflicts[0]!.id, 'use-remote', { projectDir: projB })
    expect(res.ok).toBe(true)
    expect(res.remaining).toBe(0)
    expect(readFileSync(join(homeB, '.scale', 'custom-standards', 'rules.local.md'), 'utf-8')).toContain('Edited on A')

    const snaps = engineB.listSnapshots()
    expect(snaps.length).toBeGreaterThanOrEqual(1)
    const restored = engineB.restoreSnapshot(snaps[0]!.id, projB)
    expect(restored.ok).toBe(true)
    expect(readFileSync(join(homeB, '.scale', 'custom-standards', 'rules.local.md'), 'utf-8')).toContain('Edited on B')
  })

  it('exports and imports encrypted portable packs across devices', () => {
    const homeSrc = makeTemp('scale-pack-src-')
    const homeDst = makeTemp('scale-pack-dst-')
    mkdirSync(join(homeSrc, '.scale', 'custom-standards'), { recursive: true })
    writeFileSync(join(homeSrc, '.scale', 'custom-standards', 'rules.local.md'), '# Portable Rule', 'utf-8')

    const srcEngine = new CloudSyncEngine(homeSrc)
    const pack = srcEngine.exportPortablePack({ passphrase: 'pack-password' })
    expect(pack.format).toBe('scale-sync-pack')
    expect(pack.encrypted).toBe(true)

    const dstEngine = new CloudSyncEngine(homeDst)
    expect(() => dstEngine.importPortablePack(pack, { passphrase: 'wrong' })).toThrow(/解密失败/)
    const imported = dstEngine.importPortablePack(pack, { passphrase: 'pack-password' })
    expect(imported.ok).toBe(true)
    expect(imported.imported).toBeGreaterThanOrEqual(1)
    expect(readFileSync(join(homeDst, '.scale', 'custom-standards', 'rules.local.md'), 'utf-8')).toBe('# Portable Rule')
  })

  it('auto-detects local cloud drives and Memloom reuse config', () => {
    const fakeHome = makeTemp('scale-discover-')
    mkdirSync(join(fakeHome, 'OneDrive'), { recursive: true })
    mkdirSync(join(fakeHome, '.memloom'), { recursive: true })
    writeFileSync(join(fakeHome, '.memloom', 'settings.json'), JSON.stringify({
      sync: { provider: 'folder', folderPath: join(fakeHome, 'OneDrive') },
    }), 'utf-8')

    const targets = detectLocalCloudTargets(fakeHome)
    expect(targets.some(t => t.source === 'memloom-reuse')).toBe(true)
    expect(targets.some(t => t.source === 'local-cloud-drive')).toBe(true)
  })
})

describe('CloudSync drivers (WebDAV, S3 SigV4, Git bare repo, Folder)', () => {
  it('supports FolderSyncDriver test/put/get roundtrip', async () => {
    const dir = makeTemp('scale-folder-drv-')
    const drv = new FolderSyncDriver(dir)
    expect((await drv.testConnection()).ok).toBe(true)
    await drv.putObject('records/a.json', '{"ok":true}')
    expect(await drv.getObject('records/a.json')).toBe('{"ok":true}')
    expect(await drv.getObject('records/missing.json')).toBeNull()
  })

  it('supports WebDavSyncDriver and S3SigV4SyncDriver against local mock HTTP server', async () => {
    const store = new Map<string, string>()
    const srv = createServer((req, res) => {
      const url = req.url ?? '/'
      if (req.method === 'PROPFIND') { res.writeHead(207); res.end(); return }
      if (req.method === 'MKCOL') { res.writeHead(201); res.end(); return }
      if (req.method === 'GET') {
        const val = store.get(url)
        if (!val) { res.writeHead(404); res.end(); return }
        res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(val); return
      }
      if (req.method === 'PUT') {
        const chunks: Buffer[] = []
        req.on('data', c => chunks.push(c as Buffer))
        req.on('end', () => {
          store.set(url, Buffer.concat(chunks).toString('utf-8'))
          res.writeHead(201); res.end()
        })
        return
      }
      res.writeHead(405); res.end()
    })
    await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()))
    const addr = srv.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const base = `http://127.0.0.1:${port}`
    try {
      const dav = new WebDavSyncDriver(base, 'alice', 'secret')
      expect((await dav.testConnection()).ok).toBe(true)
      await dav.putObject('records/test.json', '{"dav":1}')
      expect(await dav.getObject('records/test.json')).toBe('{"dav":1}')

      const s3 = new S3SigV4SyncDriver({ endpoint: base, bucket: 'my-bucket', region: 'auto', accessKeyId: 'ak', secretAccessKey: 'sk' })
      expect((await s3.testConnection()).ok).toBe(true)
      await s3.putObject('records/s3.json', '{"s3":1}')
      expect(await s3.getObject('records/s3.json')).toBe('{"s3":1}')
    } finally {
      await new Promise<void>(r => srv.close(() => r()))
    }
  })

  it('supports GitSyncDriver against a local bare repository', async () => {
    const bareRepo = makeTemp('scale-git-bare-')
    const syncHome = makeTemp('scale-git-home-')
    execFileSync('git', ['init', '--bare', '-b', 'main', bareRepo], { stdio: 'ignore' })
    const drv = new GitSyncDriver(syncHome, bareRepo, 'main')
    expect((await drv.testConnection()).ok).toBe(true)
    await drv.putObject('records/g.json', '{"git":true}')
    await drv.finalizePush('sync commit')
    expect(await drv.getObject('records/g.json')).toBe('{"git":true}')
  })
})
