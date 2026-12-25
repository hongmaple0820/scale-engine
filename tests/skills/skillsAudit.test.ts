// Skills governance audit — productized from the 2026-10-24 one-off that
// found 37/64 references missing and a waiver expired for three months.
// The repo self-check hard-enforces the machine-independent invariants
// (waiver validity, config health) everywhere, and full REQUIRED resolution
// wherever the global skill roots exist (CI runners don't have them).

import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { auditSkillPackageDir, auditSkills, auditSkillsForCI, buildSkillsLock, verifySkillsLock } from '../../src/skills/SkillsAudit.js'
import { safeRmSync } from '../helpers/fs.js'

const root = mkdtempSync(join(tmpdir(), 'skills-audit-'))
afterAll(() => safeRmSync(root))

function fixture(name: string, options: { waived?: Array<{ id: string; expiresAt: string }>; localSkills?: string[] } = {}) {
  const dir = join(root, name)
  mkdirSync(join(dir, '.scale', 'skills'), { recursive: true })
  for (const skill of options.localSkills ?? []) {
    mkdirSync(join(dir, '.scale', 'skills', skill), { recursive: true })
  }
  writeFileSync(join(dir, '.scale', 'skills.json'), JSON.stringify({
    version: 1,
    policy: { mode: 'warn', waivedRecommendedSkills: options.waived ?? [] },
    skillSources: { primaryRoot: '.scale/skills', fallbackRoots: [], globalRoots: ['~/.no-such-root-scale-test'] },
    domains: {
      ui: { requiredSkills: ['impeccable'], recommendedSkills: ['taste-skill'] },
      review: { requiredSkills: ['code-reviewer'], recommendedSkills: [] },
    },
  }), 'utf-8')
  return dir
}

describe('auditSkills (fixture semantics)', () => {
  it('flags missing REQUIRED vs recommended distinctly', () => {
    const report = auditSkills(fixture('missing'), { includeGlobalRoots: false })
    expect(report.missingRequired).toBe(2)
    expect(report.missing.some(m => !m.required)).toBe(true)
    expect(report.ok).toBe(false)
  })

  it('resolves installed project-local skills and passes', () => {
    const report = auditSkills(fixture('installed', { localSkills: ['impeccable', 'code-reviewer', 'taste-skill'] }), { includeGlobalRoots: false })
    expect(report.missingRequired).toBe(0)
    expect(report.ok).toBe(true)
    expect(report.present).toBe(3)
  })

  it('resolves skills installed as directory symlinks (e.g. wewrite install.sh)', () => {
    const dir = fixture('symlinked', { localSkills: ['impeccable'] })
    const target = join(root, 'symlink-target', 'code-reviewer')
    mkdirSync(target, { recursive: true })
    try {
      symlinkSync(target, join(dir, '.scale', 'skills', 'code-reviewer'), 'dir')
    } catch {
      return // Windows without symlink privilege — the invariant is covered on other platforms
    }
    const report = auditSkills(dir, { includeGlobalRoots: false })
    expect(report.missingRequired).toBe(0)
    expect(report.ok).toBe(true)
    expect(report.present).toBe(2)
  })

  it('waived recommended entries are deliberate gaps, not failures', () => {
    const report = auditSkills(
      fixture('waived', {
        localSkills: ['impeccable', 'code-reviewer'],
        waived: [{ id: 'taste-skill', expiresAt: '2099-01-01' }],
      }),
      { includeGlobalRoots: false },
    )
    expect(report.missing).toEqual([])
    expect(report.ok).toBe(true)
  })

  it('expired waivers fail the audit regardless of resolution', () => {
    const report = auditSkills(
      fixture('expired', {
        localSkills: ['impeccable', 'code-reviewer'],
        waived: [{ id: 'taste-skill', expiresAt: '2026-07-31' }],
      }),
      { includeGlobalRoots: false, now: new Date('2026-10-25T00:00:00Z') },
    )
    expect(report.expiredWaivers).toEqual([{ id: 'taste-skill', expiresAt: '2026-07-31' }])
    expect(report.ok).toBe(false)
  })

  it('unreadable skills.json fails loudly', () => {
    const dir = join(root, 'no-config')
    mkdirSync(join(dir, '.scale'), { recursive: true })
    const report = auditSkillsForCI(dir)
    expect(report.ok).toBe(false)
    expect(report.missingRequired).toBe(1)
  })
})

describe('repo self-check (governance self-heal)', () => {
  const repoRoot = process.cwd()

  it('no expired waivers and skills.json healthy — machine-independent, CI-enforced', () => {
    const report = auditSkillsForCI(repoRoot)
    expect(report.expiredWaivers).toEqual([])
    expect(report.totalReferenced).toBeGreaterThan(0)
  })

  const globalRootsExist = existsSync(join(homedir(), '.agents', 'skills'))
  it.runIf(globalRootsExist)('every REQUIRED skill resolves (global roots present on this machine)', () => {
    const report = auditSkills(repoRoot)
    expect(report.missing.filter(m => m.required)).toEqual([])
  })
})

describe('plugin discovery, overload warning, skills.lock, and package audit', () => {
  it('discovers skills installed inside plugin containers (<container>/*/skills)', () => {
    const dir = fixture('plugin-discovery', { localSkills: ['impeccable'] })
    const pluginContainer = join(dir, 'plugins')
    mkdirSync(join(pluginContainer, 'maple-skills', 'skills', 'code-reviewer'), { recursive: true })
    writeFileSync(
      join(pluginContainer, 'maple-skills', 'skills', 'code-reviewer', 'SKILL.md'),
      '---\nname: code-reviewer\ndescription: Review code.\n---\n# code-reviewer\n',
      'utf8',
    )

    const report = auditSkills(dir, {
      includeGlobalRoots: true,
      pluginContainers: [pluginContainer],
    })
    expect(report.missingRequired).toBe(0)
    expect(report.ok).toBe(true)
  })

  it('flags overloaded skill roots exceeding maxSkillsPerRoot', () => {
    const dir = fixture('overloaded', { localSkills: ['impeccable', 'code-reviewer'] })
    for (let i = 0; i < 6; i++) {
      mkdirSync(join(dir, '.scale', 'skills', `extra-skill-${i}`), { recursive: true })
    }
    const report = auditSkills(dir, { includeGlobalRoots: false, maxSkillsPerRoot: 5 })
    expect(report.overloadedRoots).toHaveLength(1)
    expect(report.rootStats[0]?.skillCount).toBeGreaterThan(5)
  })

  it('builds and verifies skills.lock.json without writing machine-local absolute paths, and detects sha256 drift', () => {
    const dir = fixture('lock-test', { localSkills: ['impeccable', 'code-reviewer'] })
    writeFileSync(
      join(dir, '.scale', 'skills', 'impeccable', 'SKILL.md'),
      '---\nname: impeccable\ndescription: Design gate.\nmetadata:\n  version: "1.0.0"\n---\n# impeccable\n',
      'utf8',
    )
    writeFileSync(
      join(dir, '.scale', 'skills', 'code-reviewer', 'SKILL.md'),
      '---\nname: code-reviewer\ndescription: Review gate.\nmetadata:\n  version: "1.0.0"\n---\n# code-reviewer\n',
      'utf8',
    )

    const lock = buildSkillsLock(dir, { includeGlobalRoots: false, write: true })
    expect(lock.skills).toHaveLength(2)
    for (const entry of lock.skills) {
      expect(entry.source).not.toMatch(/^[A-Za-z]:\\/)
    }

    const okCheck = verifySkillsLock(dir, { includeGlobalRoots: false })
    expect(okCheck.ok).toBe(true)
    expect(okCheck.present).toBe(2)

    // Mutate SKILL.md to simulate drift
    writeFileSync(
      join(dir, '.scale', 'skills', 'impeccable', 'SKILL.md'),
      '---\nname: impeccable\ndescription: Mutated.\n---\n# mutated\n',
      'utf8',
    )
    const driftedCheck = verifySkillsLock(dir, { includeGlobalRoots: false })
    expect(driftedCheck.ok).toBe(false)
    expect(driftedCheck.drifted[0]?.reason).toBe('sha256-drift')
  })

  it('skips machine-local global lock entries when includeGlobalRoots is false while enforcing local ones', () => {
    const dir = fixture('lock-ci-safe', { localSkills: ['impeccable'] })
    const fakeHome = join(root, 'ci-empty-home')
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(
      join(dir, '.scale', 'skills', 'impeccable', 'SKILL.md'),
      '---\nname: impeccable\ndescription: Design gate.\nmetadata:\n  version: "1.0.0"\n---\n# impeccable\n',
      'utf8',
    )
    const lock = buildSkillsLock(dir, { includeGlobalRoots: false, homeDir: fakeHome, write: false })
    lock.skills.push({
      id: 'global-only-skill',
      name: 'global-only-skill',
      version: '1.0.0',
      sha256: '0'.repeat(64),
      source: '~/.agents/skills/global-only-skill',
    })
    writeFileSync(join(dir, '.scale', 'skills.lock.json'), `${JSON.stringify(lock, null, 2)}\n`, 'utf8')

    // CI-safe mode skips missing global entry and still passes for intact local entry
    const ciReport = verifySkillsLock(dir, { includeGlobalRoots: false, homeDir: fakeHome })
    expect(ciReport.ok).toBe(true)
    expect(ciReport.total).toBe(2)
    expect(ciReport.present).toBe(1)
    expect(ciReport.missing).toEqual([])
    expect(ciReport.drifted).toEqual([])

    // Strict local mode still reports drift when a global entry is checked with includeGlobalRoots: true
    const fullReport = verifySkillsLock(dir, { includeGlobalRoots: true, homeDir: fakeHome })
    expect(fullReport.ok).toBe(false)
    expect(fullReport.missing).toContain('global-only-skill')

    // Local entry drift is still caught under CI-safe mode
    writeFileSync(
      join(dir, '.scale', 'skills', 'impeccable', 'SKILL.md'),
      '---\nname: impeccable\ndescription: Drifted locally.\n---\n# drifted\n',
      'utf8',
    )
    const localDriftReport = verifySkillsLock(dir, { includeGlobalRoots: false, homeDir: fakeHome })
    expect(localDriftReport.ok).toBe(false)
    expect(localDriftReport.drifted.map(d => d.id)).toEqual(['impeccable'])
  })

  it('audits skill package quality (clean passes, broken link or local path fails)', () => {
    const cleanPkg = join(root, 'pkg-clean')
    mkdirSync(join(cleanPkg, 'skills', 'sample-skill', 'references'), { recursive: true })
    writeFileSync(
      join(cleanPkg, 'skills', 'sample-skill', 'SKILL.md'),
      '---\nname: sample-skill\ndescription: Sample.\n---\n# sample-skill\nSee `references/guide.md`.\n',
      'utf8',
    )
    writeFileSync(join(cleanPkg, 'skills', 'sample-skill', 'references', 'guide.md'), '# Guide\n', 'utf8')
    const cleanReport = auditSkillPackageDir(cleanPkg)
    expect(cleanReport.ok).toBe(true)
    expect(cleanReport.skillCount).toBe(1)

    const dirtyPkg = join(root, 'pkg-dirty')
    mkdirSync(join(dirtyPkg, 'skills', 'bad-pkg', 'references'), { recursive: true })
    writeFileSync(
      join(dirtyPkg, 'skills', 'bad-pkg', 'SKILL.md'),
      '---\nname: wrong-name\ndescription: Dirty.\n---\n# bad-pkg\nRead `references/missing.md`.\n',
      'utf8',
    )
    writeFileSync(join(dirtyPkg, 'skills', 'bad-pkg', 'references', 'leak.md'), 'Path: E:\\project\\secret\n', 'utf8')
    const dirtyReport = auditSkillPackageDir(dirtyPkg)
    expect(dirtyReport.ok).toBe(false)
    const rules = new Set(dirtyReport.issues.map(i => i.rule))
    expect(rules.has('frontmatter')).toBe(true)
    expect(rules.has('link-integrity')).toBe(true)
    expect(rules.has('local-path-leak')).toBe(true)
  })
})
