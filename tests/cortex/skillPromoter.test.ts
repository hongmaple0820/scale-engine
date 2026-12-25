import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Instinct } from '../../src/cortex/InstinctExtractor.js'
import {
  deriveSkillId,
  proposeSkillPromotion,
  sanitizeLocalPaths,
  writeSkillPromotionBundle,
} from '../../src/cortex/SkillPromoter.js'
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
})
