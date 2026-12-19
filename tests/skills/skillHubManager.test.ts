import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectSkillHubRoots,
  invalidateSkillHubCache,
  readUnifiedSkill,
  saveUnifiedSkill,
  scanUnifiedSkills,
  syncSkillAcrossPlatforms,
  toggleUnifiedSkill,
  uninstallUnifiedSkill,
} from '../../src/skills/SkillHubManager.js'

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
    rmSync(root, { recursive: true, force: true })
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
})
