import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assessSecretStrength,
  buildVaultZeroSecretAiPrompt,
  deleteVaultCatalogItem,
  generateStrongSecret,
  getVaultHubSnapshot,
  revealVaultCatalogSecret,
  saveVaultCatalogItem,
  vaultCatalogFilePath,
} from '../../src/security/VaultCatalogStore.js'
import {
  buildAcademyCoachPrompt,
  computeSm2Schedule,
  deleteAcademyCard,
  deleteAcademyPath,
  getAcademySnapshot,
  reviewAcademyCard,
  saveAcademyCard,
  saveAcademyPath,
  seedAcademyTemplate,
  updateAcademyMilestone,
} from '../../src/knowledge/HumanAcademyStore.js'
import { CloudSyncEngine } from '../../src/sync/CloudSyncEngine.js'

const tempDirs: string[] = []
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    if (existsSync(d)) rmSync(d, { recursive: true, force: true })
  }
})

describe('Encrypted Credential Vault Hub (VaultCatalogStore + E2EE CloudSync)', () => {
  it('encrypts secrets into CredentialVault, leaves zero plaintext in catalog or AI prompts, and supports reveal/delete', () => {
    const homeDir = makeTemp('scale-vault-hub-')
    const generated = generateStrongSecret(24, true)
    expect(generated.length).toBe(24)
    expect(assessSecretStrength('12345')).toBe('weak')
    expect(assessSecretStrength(generated)).toBe('strong')

    const sshSecret = 'SuperSecret_SSH_Pass_9988!'
    const sshItem = saveVaultCatalogItem({
      title: '香港生产跳板机',
      category: 'ssh',
      hostOrUrl: '10.20.30.40',
      port: 2222,
      username: 'deploy',
      keyPathHint: '~/.ssh/id_prod',
      jumpHost: 'bastion.internal',
      secretPlaintext: sshSecret,
      secondarySecretPlaintext: 'key-passphrase-abc',
      tags: ['prod', 'hk'],
    }, { homeDir })

    expect(sshItem.hasSecret).toBe(true)
    expect(sshItem.hasSecondarySecret).toBe(true)
    expect(sshItem.secretRef).toMatch(/^vault:vault_item\./)

    // Catalog JSON on disk MUST contain zero plaintext secrets
    const rawCatalog = readFileSync(vaultCatalogFilePath(homeDir), 'utf-8')
    expect(rawCatalog).not.toContain(sshSecret)
    expect(rawCatalog).not.toContain('key-passphrase-abc')

    // Zero-secret AI prompt MUST NEVER expose plaintext secrets
    const aiBundle = buildVaultZeroSecretAiPrompt(sshItem.id, { homeDir, taskGoal: '排查 nginx 502' })
    expect(aiBundle.aiPrompt).toContain('10.20.30.40')
    expect(aiBundle.aiPrompt).toContain(sshItem.secretRef!)
    expect(aiBundle.aiPrompt).not.toContain(sshSecret)
    expect(aiBundle.cliSnippet).toContain('ssh -p 2222')
    expect(aiBundle.cliSnippet).toContain('ProxyJump bastion.internal')

    // Explicit human reveal decrypts accurately
    const revealed = revealVaultCatalogSecret(sshItem.id, { homeDir })
    expect(revealed.secret).toBe(sshSecret)
    expect(revealed.secondarySecret).toBe('key-passphrase-abc')

    const snap = getVaultHubSnapshot({ homeDir })
    expect(snap.total).toBe(1)
    expect(snap.byCategory.ssh).toBe(1)

    expect(deleteVaultCatalogItem(sshItem.id, { homeDir }).removed).toBe(true)
    expect(getVaultHubSnapshot({ homeDir }).total).toBe(0)
  })

  it('syncs both Vault Hub items (with E2EE re-sealing) and Academy progress across two devices via CloudSyncEngine', async () => {
    const cloudDir = makeTemp('scale-va-cloud-')
    const homeA = makeTemp('scale-va-homeA-')
    const homeB = makeTemp('scale-va-homeB-')

    const cloudSecret = 'ali-secret-access-key-007'
    const cloudItem = saveVaultCatalogItem({
      title: '阿里云 OSS 生产',
      category: 'cloud',
      provider: 'Aliyun',
      region: 'cn-hangzhou',
      username: 'LTAI5tDemoKeyId',
      secretPlaintext: cloudSecret,
    }, { homeDir: homeA })
    seedAcademyTemplate('tpl-system-arch', homeA)

    const syncA = new CloudSyncEngine(homeA)
    syncA.saveConfig({
      provider: 'folder',
      enabled: true,
      folderPath: cloudDir,
      e2eeEnabled: true,
      domains: { encryptedVault: true, memoryHub: true },
      credentials: { e2eePassphrase: 'vault-academy-pass-42' },
    })
    const pushRes = await syncA.syncNow({ direction: 'both' })
    expect(pushRes.ok).toBe(true)

    const syncB = new CloudSyncEngine(homeB)
    syncB.saveConfig({
      provider: 'folder',
      enabled: true,
      folderPath: cloudDir,
      e2eeEnabled: true,
      domains: { encryptedVault: true, memoryHub: true },
      credentials: { e2eePassphrase: 'vault-academy-pass-42' },
    })
    const pullRes = await syncB.syncNow({ direction: 'both' })
    expect(pullRes.ok).toBe(true)

    // Device B has re-sealed Vault secret AND synced Academy paths/cards!
    const snapB = getVaultHubSnapshot({ homeDir: homeB })
    expect(snapB.total).toBe(1)
    expect(snapB.items[0]!.hasSecret).toBe(true)
    expect(revealVaultCatalogSecret(cloudItem.id, { homeDir: homeB }).secret).toBe(cloudSecret)

    const acadB = getAcademySnapshot(homeB)
    expect(acadB.paths).toHaveLength(1)
    expect(acadB.cards.length).toBeGreaterThanOrEqual(1)
  })
})

describe('Human+AI Co-Learning Academy (SM-2 Spaced Repetition + Feynman Coach)', () => {
  it('computes SM-2 schedules, manages roadmaps/milestones/cards, tracks streaks, and builds AI coach prompts', () => {
    const homeDir = makeTemp('scale-academy-')
    const now = Date.parse('2026-12-20T08:00:00.000Z')

    const s1 = computeSm2Schedule({ easeFactor: 2.5, intervalDays: 0, repetitions: 0, masteryScore: 20 }, 3, now)
    expect(s1.intervalDays).toBe(1)
    expect(s1.repetitions).toBe(1)
    expect(s1.masteryScore).toBe(36)

    const s2 = computeSm2Schedule(s1, 4, now + 86_400_000)
    expect(s2.intervalDays).toBe(7)
    expect(s2.repetitions).toBe(2)

    const reset = computeSm2Schedule(s2, 1, now + 2 * 86_400_000)
    expect(reset.repetitions).toBe(0)
    expect(reset.intervalDays).toBe(1)

    const seeded = seedAcademyTemplate('tpl-ai-agent', homeDir)
    expect(seeded.milestones).toHaveLength(3)
    const updatedPath = updateAcademyMilestone(seeded.id, seeded.milestones[0]!.id, { status: 'mastered', note: '已把常驻规则压到 4.8KB' }, homeDir)
    expect(updatedPath.milestones[0]!.status).toBe('mastered')

    const customPath = saveAcademyPath({ title: 'Rust 异步运行时', domain: 'architecture' }, homeDir)
    const card = saveAcademyCard({
      pathId: customPath.id,
      domain: 'architecture',
      title: 'Pin 与自引用结构',
      question: '为什么 Rust async Future 状态机在 poll 时需要 Pin？',
      answer: '跨 await 的局部变量会产生自引用指针，Pin 保证其在内存中不被移动从而避免悬垂指针。',
      tags: ['rust', 'async'],
    }, homeDir)

    const reviewed = reviewAcademyCard(card.id, 4, { feynmanNote: '防止跨 await 移动导致内部引用失效', homeDir, nowMs: now })
    expect(reviewed.intervalDays).toBe(3)
    expect(reviewed.feynmanNote).toContain('失效')

    const snap = getAcademySnapshot(homeDir, now)
    expect(snap.streakDays).toBe(1)
    expect(snap.reviewedToday).toBe(1)

    const feynmanPrompt = buildAcademyCoachPrompt({
      mode: 'feynman',
      topic: 'Pin 与自引用结构',
      feynmanNote: '用来锁住内存地址',
    })
    expect(feynmanPrompt.prompt).toContain('苏格拉底')

    const researchPrompt = buildAcademyCoachPrompt({ mode: 'research', topic: 'WebGPU Compute Shaders' })
    expect(researchPrompt.prompt).toContain('主动回忆闪卡')

    expect(deleteAcademyCard(card.id, homeDir).removed).toBe(true)
    expect(deleteAcademyPath(customPath.id, homeDir).removed).toBe(true)
  })
})
