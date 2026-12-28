import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Instinct } from '../../src/cortex/InstinctExtractor.js'
import {
  deriveSkillId,
  promoteSkillWithBacktest,
  proposeSkillPromotion,
  sanitizeLocalPaths,
  writeSkillPromotionBundle,
} from '../../src/cortex/SkillPromoter.js'
import {
  evaluateSkillPromotionBacktest,
  loadSkillBacktestCases,
} from '../../src/cortex/SkillPromotionBacktest.js'
import { auditSkillPackageDir, verifySkillsLock } from '../../src/skills/SkillsAudit.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs) safeRmSync(dir)
  tempDirs.length = 0
})

function makeInstinct(overrides: Partial<Instinct> = {}): Instinct {
  return {
    id: 'instinct-1',
    trigger: 'TypeScript build failed in src/cli',
    confidence: 0.9,
    domain: 'testing',
    source: 'C:\\Users\\Alice\\project\\observations.jsonl',
    scope: 'project',
    action: 'Run `npm run typecheck` and inspect `E:\\project\\secret-app\\src\\index.ts` before committing.',
    evidence: [
      '[2026-12-17] G5 failed at C:\\Users\\Alice\\repo\\foo.ts',
    ],
    observations: 4,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    appliedCount: 2,
    hitRate: 0.85,
    ...overrides,
  }
}

describe('SkillPromoter', () => {
  it('filters instincts below confidence or observation thresholds unless forced', () => {
    const lowConf = makeInstinct({ confidence: 0.65, observations: 5 })
    const lowObs = makeInstinct({ confidence: 0.95, observations: 1 })

    expect(proposeSkillPromotion(lowConf)).toBeNull()
    expect(proposeSkillPromotion(lowObs)).toBeNull()

    const forced = proposeSkillPromotion(lowConf, { force: true })
    expect(forced).not.toBeNull()
    expect(forced?.skillId).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })

  it('derives deterministic kebab-case skill IDs even for CJK triggers', () => {
    const cjkInstinct = makeInstinct({ domain: 'governance', trigger: '窄屏导航不可直接隐藏' })
    const id1 = deriveSkillId(cjkInstinct)
    const id2 = deriveSkillId(cjkInstinct)
    expect(id1).toBe(id2)
    expect(id1).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    expect(id1.length).toBeGreaterThanOrEqual(3)
    expect(id1.length).toBeLessThanOrEqual(48)
  })

  it('sanitizes local Windows and POSIX paths before emitting SKILL.md and evidence', () => {
    expect(sanitizeLocalPaths('Read E:\\project\\foo\\bar.ts and /Users/alice/app/baz.ts')).toBe(
      'Read <project-root> and <project-root>',
    )

    const proposal = proposeSkillPromotion(makeInstinct())
    expect(proposal).not.toBeNull()
    expect(proposal?.skillMd).not.toMatch(/[A-Za-z]:\\(?:Users|project)/i)
    expect(proposal?.evidenceMd).not.toMatch(/[A-Za-z]:\\(?:Users|project)/i)
    expect(proposal?.skillMd).toContain(`name: ${proposal?.skillId}`)
    expect(proposal?.skillMd).toContain('references/evidence.md')
    expect(proposal?.skillMd.split(/\r?\n/).length).toBeLessThanOrEqual(100)
  })

  it('writes SKILL.md, references/evidence.md, and evals/triggers.json and respects overwrite flag', () => {
    const outRoot = makeTempDir('cortex-skill-promote-')
    const proposal = proposeSkillPromotion(makeInstinct())
    expect(proposal).not.toBeNull()

    const first = writeSkillPromotionBundle(proposal!, outRoot)
    expect(first.skipped).toBe(false)
    expect(first.files).toHaveLength(3)
    for (const file of first.files) {
      expect(existsSync(file)).toBe(true)
    }

    const triggers = JSON.parse(readFileSync(join(first.dir, 'evals', 'triggers.json'), 'utf8')) as {
      should_trigger: string[]
      should_not_trigger: string[]
    }
    expect(triggers.should_trigger.length).toBeGreaterThanOrEqual(5)
    expect(triggers.should_not_trigger.length).toBeGreaterThanOrEqual(3)

    const second = writeSkillPromotionBundle(proposal!, outRoot)
    expect(second.skipped).toBe(true)
    expect(second.files).toHaveLength(0)

    const third = writeSkillPromotionBundle(proposal!, outRoot, { overwrite: true })
    expect(third.skipped).toBe(false)
    expect(third.files).toHaveLength(3)
  })

  describe('Baseline vs Candidate backtest & skills.lock.json refresh', () => {
    it('loads Memloom skills/evals.json, skips image-only cases, promotes passing candidates, and refreshes skills.lock.json', () => {
      const projectDir = makeTempDir('cortex-backtest-pass-')
      const memloomDir = join(projectDir, '.mnemon')
      const outRoot = join(projectDir, '.scale', 'promoted-skills')
      mkdirSync(join(memloomDir, 'skills'), { recursive: true })
      mkdirSync(join(projectDir, '.scale', 'skills', 'keep-me'), { recursive: true })

      // Seed an unrelated locked skill to verify upsertSkillsLockEntry preserves existing entries
      writeFileSync(
        join(projectDir, '.scale', 'skills', 'keep-me', 'SKILL.md'),
        '---\nname: keep-me\ndescription: Existing skill\nmetadata:\n  version: "1.0.0"\n---\n# keep-me\n',
        'utf8',
      )
      writeFileSync(
        join(projectDir, '.scale', 'skills.lock.json'),
        JSON.stringify({
          schemaVersion: '1.0.0',
          skills: [
            {
              id: 'keep-me',
              name: 'keep-me',
              version: '1.0.0',
              sha256: 'deadbeef',
              source: '.scale/skills/keep-me',
            },
          ],
        }, null, 2),
        'utf8',
      )

      const proposal = proposeSkillPromotion(makeInstinct({
        action: 'Run `npm run typecheck` and `vitest run` before committing.',
      }))!

      // Write Memloom-compatible skills/evals.json
      writeFileSync(
        join(memloomDir, 'skills', 'evals.json'),
        JSON.stringify({
          version: 1,
          cases: {
            [proposal.skillId]: [
              {
                id: 'case-1',
                skillSlug: proposal.skillId,
                title: 'Typecheck & test guardrail',
                prompt: 'Verify TypeScript CLI changes safely',
                enabled: true,
                checks: [
                  {
                    id: 'chk-must',
                    description: 'Require npm run typecheck before commit',
                    severity: 'must',
                    requiredTerms: ['typecheck', 'committing'],
                  },
                  {
                    id: 'chk-should',
                    description: 'Run vitest regression tests',
                    severity: 'should',
                    requiredTerms: ['vitest'],
                  },
                ],
              },
              {
                id: 'case-img',
                skillSlug: proposal.skillId,
                title: 'Screenshot-only check',
                prompt: 'Inspect screenshot',
                requiresImage: true,
                enabled: true,
                checks: [
                  { id: 'chk-img', description: 'visual inspection', severity: 'must', requiredTerms: ['nonexistent-visual-term'] },
                ],
              },
            ],
          },
          runs: {},
        }, null, 2),
        'utf8',
      )

      const loaded = loadSkillBacktestCases({ skillId: proposal.skillId, projectDir, memloomDir })
      expect(loaded.cases).toHaveLength(2)

      const result = promoteSkillWithBacktest(proposal, outRoot, {
        projectDir,
        memloomDir,
        requireCases: true,
        minDelta: 50,
      })

      expect(result.promoted).toBe(true)
      expect(result.blocked).toBe(false)
      expect(result.backtest.passedGate).toBe(true)
      expect(result.backtest.evaluatedCases).toBe(1)
      expect(result.backtest.skippedImageCases).toBe(1)
      expect(result.backtest.baselineScore).toBe(0)
      expect(result.backtest.candidateScore).toBe(100)
      expect(result.backtest.delta).toBe(100)
      expect(result.lockUpdated).toBe(true)
      expect(result.lockSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(existsSync(join(result.dir, 'evals', 'backtest-report.json'))).toBe(true)

      // Promoted bundle must pass package audit (including zero local path leaks in backtest-report.json)
      const pkgAudit = auditSkillPackageDir(result.dir)
      expect(pkgAudit.ok).toBe(true)

      // Lockfile contains both existing entry and newly promoted skill
      const lock = JSON.parse(readFileSync(join(projectDir, '.scale', 'skills.lock.json'), 'utf8')) as {
        skills: Array<{ id: string; sha256: string; source: string }>
      }
      expect(lock.skills.map(s => s.id)).toEqual(expect.arrayContaining(['keep-me', proposal.skillId]))

      // Standalone lockfile verification on promoted skill passes cleanly
      const isolatedLockPath = join(projectDir, '.scale', 'promoted-only.lock.json')
      writeFileSync(
        isolatedLockPath,
        JSON.stringify({
          schemaVersion: '1.0.0',
          skills: lock.skills.filter(s => s.id === proposal.skillId),
        }, null, 2),
        'utf8',
      )
      const verifyRes = verifySkillsLock(projectDir, {
        includeGlobalRoots: false,
        lockPath: isolatedLockPath,
      })
      expect(verifyRes.ok).toBe(true)
      expect(verifyRes.present).toBe(1)
      expect(verifyRes.drifted).toEqual([])
    })

    it('blocks promotion on must-check regression and leaves existing SKILL.md and skills.lock.json untouched', () => {
      const projectDir = makeTempDir('cortex-backtest-regress-')
      const outRoot = join(projectDir, '.scale', 'promoted-skills')
      const baseProposal = proposeSkillPromotion(makeInstinct({
        action: 'Run `npm run typecheck` and `scale standards ratchet` before commit.',
      }))!

      const initial = promoteSkillWithBacktest(baseProposal, outRoot, {
        projectDir,
        cases: [
          {
            id: 'c1',
            skillSlug: baseProposal.skillId,
            title: 'Mandatory ratchet check',
            prompt: 'Guardrail check',
            enabled: true,
            checks: [
              { id: 'must-1', description: 'Must enforce ratchet', severity: 'must', requiredTerms: ['ratchet', 'typecheck'] },
            ],
          },
        ],
      })
      expect(initial.promoted).toBe(true)

      const originalSkillMd = readFileSync(join(initial.dir, 'SKILL.md'), 'utf8')
      const originalLockJson = readFileSync(join(projectDir, '.scale', 'skills.lock.json'), 'utf8')

      // Candidate drops the mandatory `ratchet` term -> mustRegressed = true
      const regressedProposal = proposeSkillPromotion(makeInstinct({
        action: 'Just run formatting.',
      }))!
      expect(regressedProposal.skillId).toBe(baseProposal.skillId)

      const blocked = promoteSkillWithBacktest(regressedProposal, outRoot, {
        projectDir,
        overwrite: true,
        cases: [
          {
            id: 'c1',
            skillSlug: baseProposal.skillId,
            title: 'Mandatory ratchet check',
            prompt: 'Guardrail check',
            enabled: true,
            checks: [
              { id: 'must-1', description: 'Must enforce ratchet', severity: 'must', requiredTerms: ['ratchet', 'typecheck'] },
            ],
          },
        ],
      })

      expect(blocked.promoted).toBe(false)
      expect(blocked.blocked).toBe(true)
      expect(blocked.backtest.mustRegressed).toBe(true)
      expect(blocked.backtest.passedGate).toBe(false)
      expect(blocked.lockUpdated).toBe(false)
      expect(readFileSync(join(initial.dir, 'SKILL.md'), 'utf8')).toBe(originalSkillMd)
      expect(readFileSync(join(projectDir, '.scale', 'skills.lock.json'), 'utf8')).toBe(originalLockJson)
    })

    it('fails closed when requireCases is true and 0 executable cases exist, and blocks score drops', () => {
      const proposal = proposeSkillPromotion(makeInstinct())!

      const noCases = evaluateSkillPromotionBacktest({
        skillId: proposal.skillId,
        baselineMarkdown: '',
        candidateMarkdown: proposal.skillMd,
        cases: [],
        requireCases: true,
      })
      expect(noCases.passedGate).toBe(false)
      expect(noCases.blockedReasons.some(r => r.includes('--require-backtest'))).toBe(true)

      const scoreDrop = evaluateSkillPromotionBacktest({
        skillId: proposal.skillId,
        baselineMarkdown: proposal.skillMd,
        candidateMarkdown: proposal.skillMd,
        cases: [
          {
            id: 'c-drop',
            skillSlug: proposal.skillId,
            title: 'Should check regression',
            prompt: 'Evaluate candidate',
            enabled: true,
            checks: [
              { id: 's1', description: 'Nice to have check', severity: 'should' },
            ],
          },
        ],
        judgmentsByCase: {
          'c-drop': [{ checkId: 's1', baselinePassed: true, candidatePassed: false }],
        },
      })
      expect(scoreDrop.mustRegressed).toBe(false)
      expect(scoreDrop.baselineScore).toBe(100)
      expect(scoreDrop.candidateScore).toBe(0)
      expect(scoreDrop.passedGate).toBe(false)
    })
  })
})
