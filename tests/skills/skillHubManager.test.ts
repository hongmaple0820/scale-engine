import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectSkillHubRoots,
  invalidateSkillHubCache,
  listTrashSkills,
  planAndCleanDuplicates,
  readUnifiedSkill,
  restoreSkillFromTrash,
  saveUnifiedSkill,
  scanUnifiedSkills,
  syncSkillAcrossPlatforms,
  toggleUnifiedSkill,
  uninstallUnifiedSkill,
} from '../../src/skills/SkillHubManager.js'
import { safeRmSync } from '../helpers/fs.js'

function writeSkill(rootDir: string, slug: string, content: string, extraFiles: Record<string, string> = {}) {
  const dir = join(rootDir, slug)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'SKILL.md'), content, 'utf-8')
  for (const [rel, body] of Object.entries(extraFiles)) {
    const abs = join(dir, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, body, 'utf-8')
  }
}

describe('SkillHubManager', () => {
  let root: string
  let homeDir: string
  let projectDir: string

  beforeEach(() => {
    invalidateSkillHubCache()
    root = mkdtempSync(join(tmpdir(), 'scale-skill-hub-'))
    homeDir = join(root, 'home')
    projectDir = join(root, 'project')
    mkdirSync(homeDir, { recursive: true })
    mkdirSync(projectDir, { recursive: true })
  })

  afterEach(() => {
    invalidateSkillHubCache()
    safeRmSync(root)
  })

  it('scans project, universal, agent, and plugin roots and detects duplicates + content drift', () => {
    const projectSkills = join(projectDir, '.scale', 'skills')
    const agentsSkills = join(homeDir, '.agents', 'skills')
    const claudeSkills = join(homeDir, '.claude', 'skills')
    const pluginSkills = join(homeDir, '.gemini', 'config', 'plugins', 'third-party', 'skills')

    writeSkill(projectSkills, 'alpha-tool', '---\nname: alpha-tool\ndescription: Project version of alpha\n---\n# Alpha v1')
    writeSkill(agentsSkills, 'alpha-tool', '---\nname: alpha-tool\ndescription: Drifted version of alpha\n---\n# Alpha v2')
    writeSkill(claudeSkills, 'beta-tool', '---\nname: beta-tool\ndescription: Beta helper\ntags: [helper, cli]\n---\n# Beta', { 'scripts/run.js': 'console.log(1)' })
    writeSkill(pluginSkills, 'gamma-plugin', '---\nname: gamma-plugin\ndescription: Read-only third party plugin skill\n---\n# Gamma')

    const scan = scanUnifiedSkills({ projectDir, homeDir, forceRefresh: true })
    expect(scan.totalSkills).toBe(4)
    expect(scan.uniqueSlugs).toBe(3)
    expect(scan.duplicateCount).toBe(1)
    expect(scan.conflictCount).toBe(1)

    const dup = scan.duplicates.find(d => d.slug === 'alpha-tool')
    expect(dup?.hasContentDrift).toBe(true)
    expect(dup?.platforms.length).toBe(2)

    const beta = scan.skills.find(s => s.slug === 'beta-tool')
    expect(beta?.hasScripts).toBe(true)
    expect(beta?.editable).toBe(true)

    const gamma = scan.skills.find(s => s.slug === 'gamma-plugin')
    expect(gamma?.scope).toBe('plugin')
    expect(gamma?.editable).toBe(false)
  })

  it('flags overloaded roots when skillCount exceeds threshold', () => {
    const agentsSkills = join(homeDir, '.agents', 'skills')
    for (let i = 0; i < 4; i += 1) {
      writeSkill(agentsSkills, `bulk-${i}`, `---\nname: bulk-${i}\ndescription: Bulk ${i}\n---\n# Bulk`)
    }
    const scan = scanUnifiedSkills({ projectDir, homeDir, forceRefresh: true, maxSkillsPerRoot: 3 })
    const universal = scan.roots.find(r => r.id === 'universal')
    expect(universal?.overloaded).toBe(true)
    expect(scan.overloadedRootCount).toBe(1)
  })

  it('toggles skills atomically via .disabled directory', () => {
    const agentsSkills = join(homeDir, '.agents', 'skills')
    writeSkill(agentsSkills, 'toggle-me', '---\nname: toggle-me\ndescription: Toggle test\n---\n# Toggle')
    const roots = collectSkillHubRoots({ projectDir, homeDir })

    const off = toggleUnifiedSkill({ rootDir: agentsSkills, slug: 'toggle-me', enabled: false, roots })
    expect(off.ok).toBe(true)
    expect(existsSync(join(agentsSkills, '.disabled', 'toggle-me', 'SKILL.md'))).toBe(true)

    const scanDisabled = scanUnifiedSkills({ projectDir, homeDir, forceRefresh: true })
    expect(scanDisabled.disabledCount).toBe(1)
    expect(scanDisabled.skills.find(s => s.slug === 'toggle-me')?.enabled).toBe(false)

    const on = toggleUnifiedSkill({ rootDir: agentsSkills, slug: 'toggle-me', enabled: true, roots })
    expect(on.ok).toBe(true)
    expect(existsSync(join(agentsSkills, 'toggle-me', 'SKILL.md'))).toBe(true)
  })

  it('reads/saves SKILL.md safely and blocks path traversal outside allowed roots', () => {
    const agentsSkills = join(homeDir, '.agents', 'skills')
    writeSkill(agentsSkills, 'edit-me', '---\nname: edit-me\ndescription: Original\n---\n# Original')
    const roots = collectSkillHubRoots({ projectDir, homeDir })
    const filePath = join(agentsSkills, 'edit-me', 'SKILL.md')

    const read = readUnifiedSkill(filePath, roots)
    expect(read.content).toContain('# Original')

    const saved = saveUnifiedSkill(filePath, '---\nname: edit-me\ndescription: Updated\n---\n# Updated', roots)
    expect(saved.ok).toBe(true)
    expect(saved.frontmatterValid).toBe(true)
    expect(readFileSync(filePath, 'utf-8')).toContain('# Updated')

    expect(() => readUnifiedSkill(join(root, 'outside.md'), roots)).toThrow(/outside allowed skill roots/i)
    expect(() => saveUnifiedSkill(join(root, 'outside', 'SKILL.md'), 'hacked', roots)).toThrow(/outside allowed skill roots/i)
  })

  it('syncs skills across writable platforms with SHA-256 verification and uninstalls to trash', () => {
    const agentsSkills = join(homeDir, '.agents', 'skills')
    const claudeSkills = join(homeDir, '.claude', 'skills')
    const codexSkills = join(homeDir, '.codex', 'skills')
    mkdirSync(claudeSkills, { recursive: true })
    mkdirSync(codexSkills, { recursive: true })
    writeSkill(agentsSkills, 'sync-me', '---\nname: sync-me\ndescription: Cross-platform sync\n---\n# Sync')

    const roots = collectSkillHubRoots({ projectDir, homeDir })
    const syncRes = syncSkillAcrossPlatforms({
      sourceSkillDir: join(agentsSkills, 'sync-me'),
      slug: 'sync-me',
      targetPlatformIds: ['claude-code', 'codex'],
      roots,
    })
    expect(syncRes.ok).toBe(true)
    expect(syncRes.synced).toHaveLength(2)
    expect(existsSync(join(claudeSkills, 'sync-me', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(codexSkills, 'sync-me', 'SKILL.md'))).toBe(true)

    const preview = uninstallUnifiedSkill({ rootDir: claudeSkills, slug: 'sync-me', dryRun: true, homeDir, roots })
    expect(preview.ok).toBe(true)
    expect(preview.dryRun).toBe(true)
    expect(existsSync(join(claudeSkills, 'sync-me', 'SKILL.md'))).toBe(true)

    const applied = uninstallUnifiedSkill({ rootDir: claudeSkills, slug: 'sync-me', dryRun: false, homeDir, roots })
    expect(applied.ok).toBe(true)
    expect(existsSync(join(claudeSkills, 'sync-me', 'SKILL.md'))).toBe(false)
    expect(existsSync(join(applied.trashPath, 'SKILL.md'))).toBe(true)
    // Codex copy remains untouched
    expect(existsSync(join(codexSkills, 'sync-me', 'SKILL.md'))).toBe(true)
  })

  it('lists trash entries and restores skills safely with overwrite protection and traversal blocking', () => {
    const agentsSkills = join(homeDir, '.agents', 'skills')
    const codexSkills = join(homeDir, '.codex', 'skills')
    mkdirSync(codexSkills, { recursive: true })
    writeSkill(agentsSkills, 'trash-demo', '---\nname: trash-demo\ndescription: Recoverable skill\n---\n# Recoverable', {
      'references/guide.md': '# Guide',
    })

    const roots = collectSkillHubRoots({ projectDir, homeDir })
    const removed = uninstallUnifiedSkill({ rootDir: agentsSkills, slug: 'trash-demo', dryRun: false, homeDir, roots })
    expect(removed.ok).toBe(true)

    const trash = listTrashSkills(homeDir)
    expect(trash).toHaveLength(1)
    expect(trash[0]?.slug).toBe('trash-demo')
    expect(trash[0]?.hasSkillMd).toBe(true)
    expect(trash[0]?.fileCount).toBe(2)

    const badTraversal = restoreSkillFromTrash({
      trashName: '../outside',
      targetPlatformId: 'universal',
      roots,
      homeDir,
    })
    expect(badTraversal.ok).toBe(false)

    // Pre-create conflicting copy in codex to test overwrite protection
    writeSkill(codexSkills, 'trash-demo', '---\nname: trash-demo\ndescription: Existing\n---\n# Existing')
    const blockedNoOverwrite = restoreSkillFromTrash({
      trashName: trash[0]!.trashName,
      targetPlatformId: 'codex',
      overwrite: false,
      roots,
      homeDir,
    })
    expect(blockedNoOverwrite.ok).toBe(false)
    expect(listTrashSkills(homeDir)).toHaveLength(1)

    const restored = restoreSkillFromTrash({
      trashName: trash[0]!.trashName,
      targetPlatformId: 'codex',
      overwrite: true,
      roots,
      homeDir,
    })
    expect(restored.ok).toBe(true)
    expect(readFileSync(join(codexSkills, 'trash-demo', 'SKILL.md'), 'utf-8')).toContain('# Recoverable')
    expect(existsSync(join(codexSkills, 'trash-demo', 'references', 'guide.md'))).toBe(true)
    expect(listTrashSkills(homeDir)).toHaveLength(0)
  })

  it('plans and cleans redundant duplicates into trash while protecting drifted copies and reducing overloaded roots', () => {
    const projectSkills = join(projectDir, '.scale', 'skills')
    const agentsSkills = join(homeDir, '.agents', 'skills')
    const claudeSkills = join(homeDir, '.claude', 'skills')

    const identicalA = '---\nname: dup-a\ndescription: Identical A\n---\n# A'
    const identicalB = '---\nname: dup-b\ndescription: Identical B\n---\n# B'
    writeSkill(projectSkills, 'dup-a', identicalA)
    writeSkill(agentsSkills, 'dup-a', identicalA)
    writeSkill(claudeSkills, 'dup-a', identicalA)

    writeSkill(projectSkills, 'dup-b', identicalB)
    writeSkill(agentsSkills, 'dup-b', identicalB)

    // Drifted duplicate (must be protected unless keepPlatform is specified)
    writeSkill(projectSkills, 'drift-c', '---\nname: drift-c\ndescription: Project version\n---\n# Project Drift')
    writeSkill(agentsSkills, 'drift-c', '---\nname: drift-c\ndescription: Universal version\n---\n# Universal Drift')

    // With maxSkillsPerRoot=2, agentsSkills (3 skills) and projectSkills (3 skills) are overloaded
    const preview = planAndCleanDuplicates({
      dryRun: true,
      keepScopePriority: ['project', 'universal', 'agent', 'plugin'],
      projectDir,
      homeDir,
      maxSkillsPerRoot: 2,
    })
    expect(preview.ok).toBe(true)
    expect(preview.dryRun).toBe(true)
    expect(preview.totalDuplicateGroups).toBe(3)
    expect(preview.plannedRemovals).toBe(3) // dup-a (agents + claude) + dup-b (agents)
    expect(preview.removedCount).toBe(0)
    expect(preview.skippedConflictCount).toBe(1) // drift-c protected
    expect(preview.overloadedRootsBefore).toBe(2)
    expect(preview.overloadedRootsAfter).toBe(1) // agents drops from 3 -> 1

    const applied = planAndCleanDuplicates({
      dryRun: false,
      keepScopePriority: ['project', 'universal', 'agent', 'plugin'],
      projectDir,
      homeDir,
      maxSkillsPerRoot: 2,
    })
    expect(applied.ok).toBe(true)
    expect(applied.removedCount).toBe(3)
    expect(applied.skippedConflictCount).toBe(1)
    expect(applied.overloadedRootsAfter).toBe(1)
    expect(existsSync(join(projectSkills, 'dup-a', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(agentsSkills, 'dup-a', 'SKILL.md'))).toBe(false)
    expect(existsSync(join(claudeSkills, 'dup-a', 'SKILL.md'))).toBe(false)
    // Both copies of drifted skill remain untouched
    expect(existsSync(join(projectSkills, 'drift-c', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(agentsSkills, 'drift-c', 'SKILL.md'))).toBe(true)
    // All 3 removed copies are recoverable in trash
    expect(listTrashSkills(homeDir)).toHaveLength(3)

    // Explicit keepPlatform allows resolving drifted duplicate into trash
    const resolveDrift = planAndCleanDuplicates({
      dryRun: false,
      keepPlatform: 'project',
      slugs: ['drift-c'],
      projectDir,
      homeDir,
      maxSkillsPerRoot: 2,
    })
    expect(resolveDrift.removedCount).toBe(1)
    expect(existsSync(join(projectSkills, 'drift-c', 'SKILL.md'))).toBe(true)
    expect(existsSync(join(agentsSkills, 'drift-c', 'SKILL.md'))).toBe(false)
    expect(listTrashSkills(homeDir)).toHaveLength(4)
  })
})
