import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Instinct } from '../../src/cortex/InstinctExtractor.js'
import { InstinctStore } from '../../src/cortex/InstinctStore.js'
import {
  extractAndVerifyAnchors,
  exportInstinctsToMemloom,
  formatMemloomSyncReport,
  importMemloomToCortex,
  syncMemloomCortex,
  type MemloomCortexRecord,
} from '../../src/cortex/MemloomBridge.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs) {
    safeRmSync(dir)
  }
  tempDirs.length = 0
})

function makeInstinct(overrides: Partial<Instinct> = {}): Instinct {
  return {
    id: 'instinct-seed-1',
    trigger: 'Typecheck gate failed in src/cortex/InstinctStore.ts#InstinctStore',
    confidence: 0.9,
    domain: 'governance',
    source: 'C:\\Users\\Alice\\project\\observations.jsonl',
    scope: 'project',
    action: 'Run `npm run typecheck` and verify `src/cortex/InstinctStore.ts#InstinctStore` instead of E:\\project\\secret\\local.ts.',
    evidence: [
      'Checked src/cortex/SkillPromoter.ts#proposeSkillPromotion and missing src/ghost/MissingFile.ts#GhostSymbol',
      'Local log at /Users/alice/workspace/debug.log',
    ],
    observations: 4,
    createdAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    appliedCount: 1,
    hitRate: 0.25,
    ...overrides,
  }
}

describe('MemloomBridge', () => {
  describe('extractAndVerifyAnchors', () => {
    it('extracts file and symbol anchors, sanitizes local machine paths, and verifies live files', () => {
      const projectDir = makeTempDir('memloom-anchor-')
      mkdirSync(join(projectDir, 'src', 'core'), { recursive: true })
      writeFileSync(
        join(projectDir, 'src', 'core', 'guard.ts'),
        'export function enforceGuardrail(): boolean { return true }\n',
        'utf-8',
      )

      const text = [
        'Verify src/core/guard.ts#enforceGuardrail and src/core/guard.ts.',
        'Missing symbol src/core/guard.ts#nonExistentFn and missing file src/core/absent.ts.',
        'Ignore local paths C:\\Users\\Alice\\repo\\secret.ts and /home/dev/app/private.ts.',
        'Ignore URL https://example.com/docs/guide.md#Heading.',
      ].join('\n')

      const withoutProject = extractAndVerifyAnchors(text)
      expect(withoutProject.anchors).toEqual([
        'src/core/guard.ts#enforceGuardrail',
        'src/core/guard.ts',
        'src/core/guard.ts#nonExistentFn',
        'src/core/absent.ts',
      ])
      expect(withoutProject.verified).toEqual([])
      expect(withoutProject.stale).toEqual([])

      const withProject = extractAndVerifyAnchors(text, projectDir)
      expect(withProject.verified).toEqual([
        'src/core/guard.ts#enforceGuardrail',
        'src/core/guard.ts',
      ])
      expect(withProject.stale).toEqual([
        'src/core/guard.ts#nonExistentFn',
        'src/core/absent.ts',
      ])
    })
  })

  describe('exportInstinctsToMemloom', () => {
    it('filters by confidence/observations, sanitizes paths, classifies L1/L2, deduplicates, and respects dryRun', () => {
      const projectDir = makeTempDir('memloom-export-')
      mkdirSync(join(projectDir, 'src', 'cortex'), { recursive: true })
      writeFileSync(
        join(projectDir, 'src', 'cortex', 'InstinctStore.ts'),
        'export class InstinctStore {}\n',
        'utf-8',
      )
      writeFileSync(
        join(projectDir, 'src', 'cortex', 'SkillPromoter.ts'),
        'export function proposeSkillPromotion() {}\n',
        'utf-8',
      )

      const store = new InstinctStore(join(projectDir, '.scale', 'instincts'))
      const strongId = store.save(makeInstinct({ confidence: 0.9, observations: 4 }))
      const moderateId = store.save(makeInstinct({
        trigger: 'Keep vitest assertions deterministic across runs',
        confidence: 0.7,
        domain: 'testing',
        action: 'Avoid random delays and assert concrete outputs in tests.',
        evidence: [],
        observations: 2,
      }))
      store.save(makeInstinct({
        trigger: 'Tentative low-confidence hint',
        confidence: 0.5,
        domain: 'testing',
        action: 'Check logs before retrying tests.',
        evidence: [],
        observations: 5,
      }))
      store.save(makeInstinct({
        trigger: 'Single observation below minObservations=2',
        confidence: 0.9,
        domain: 'testing',
        action: 'Verify single observation filter works as expected.',
        evidence: [],
        observations: 1,
      }))

      // Dry-run must not write files or create .mnemon directory
      const dryResult = exportInstinctsToMemloom({
        projectDir,
        minConfidence: 0.7,
        minObservations: 2,
        dryRun: true,
      })
      expect(dryResult.dryRun).toBe(true)
      expect(dryResult.scanned).toBe(4)
      expect(dryResult.eligible).toBe(2)
      expect(dryResult.exported).toBe(2)
      expect(existsSync(dryResult.outputPath)).toBe(false)
      expect(existsSync(join(projectDir, '.mnemon'))).toBe(false)

      // Real export writes default <projectDir>/.mnemon/cortex-instincts.json
      const firstExport = exportInstinctsToMemloom({
        projectDir,
        minConfidence: 0.7,
        minObservations: 2,
      })
      expect(firstExport.dryRun).toBe(false)
      expect(firstExport.created).toBe(2)
      expect(firstExport.updated).toBe(0)
      expect(firstExport.totalStored).toBe(2)
      expect(firstExport.staleAnchorsCount).toBe(1)
      expect(existsSync(firstExport.outputPath)).toBe(true)

      const l1Record = firstExport.records.find(r => r.instinctId === strongId)
      const l2Record = firstExport.records.find(r => r.instinctId === moderateId)
      expect(l1Record).toBeDefined()
      expect(l1Record?.tier).toBe('L1')
      expect(l1Record?.kind).toBe('guardrail')
      expect(l1Record?.summary).not.toMatch(/E:\\project\\secret|C:\\Users\\Alice|\/Users\/alice/i)
      expect(l1Record?.summary).toContain('<project-root>')
      expect(l1Record?.anchors).toEqual([
        'src/cortex/InstinctStore.ts#InstinctStore',
        'src/cortex/SkillPromoter.ts#proposeSkillPromotion',
      ])
      expect(l1Record?.staleAnchors).toEqual(['src/ghost/MissingFile.ts#GhostSymbol'])

      expect(l2Record?.tier).toBe('L2')

      // Re-export merges/deduplicates by instinctId instead of duplicating rows
      store.save(makeInstinct({
        confidence: 0.9,
        observations: 2,
      }))
      const secondExport = exportInstinctsToMemloom({
        projectDir,
        minConfidence: 0.7,
        minObservations: 2,
      })
      expect(secondExport.created).toBe(0)
      expect(secondExport.updated).toBe(2)
      expect(secondExport.totalStored).toBe(2)

      const written = JSON.parse(readFileSync(firstExport.outputPath, 'utf-8')) as {
        records: MemloomCortexRecord[]
      }
      expect(written.records).toHaveLength(2)
      const storedStrong = written.records.find(r => r.instinctId === strongId)
      expect(storedStrong?.observations).toBe(6)
    })
  })

  describe('importMemloomToCortex', () => {
    it('scans JSON, JSONL, and Markdown docs, filters qualifying guardrails/patterns, and merges without losing existing instincts', () => {
      const projectDir = makeTempDir('memloom-import-')
      const memloomDir = join(projectDir, 'custom-memloom')
      mkdirSync(join(memloomDir, 'spaces'), { recursive: true })

      // Seed existing instinct in Cortex that must be preserved & upgraded safely
      const store = new InstinctStore(join(projectDir, '.scale', 'instincts'))
      const existingId = store.save(makeInstinct({
        trigger: 'Existing Cortex rule must stay intact',
        confidence: 0.9,
        domain: 'security',
        action: 'Avoid committing secrets and verify all checks before push.',
        evidence: ['seed-evidence'],
        observations: 5,
      }))
      const upgradeableId = store.save(makeInstinct({
        trigger: 'Always use .js extension in relative ESM imports',
        confidence: 0.5,
        domain: 'testing',
        action: 'Ensure relative ESM imports include .js extensions.',
        evidence: ['initial-seed'],
        observations: 1,
      }))
      expect(existingId).toBeTruthy()
      expect(upgradeableId).toBeTruthy()

      // 1) JSON object with records array
      writeFileSync(
        join(memloomDir, 'guardrails.json'),
        JSON.stringify({
          records: [
            {
              id: 'ml-1',
              kind: 'guardrail',
              title: 'Always use .js extension in relative ESM imports',
              summary: 'Ensure every relative TypeScript import uses a .js extension for NodeNext ESM resolution.',
              domain: 'testing',
              confidence: 0.9,
              observations: 3,
              anchors: ['src/cortex/MemloomBridge.ts'],
            },
            {
              id: 'ml-low',
              kind: 'guardrail',
              title: 'Low confidence noise item',
              summary: 'Avoid doing something unclear.',
              confidence: 0.4,
              observations: 2,
            },
            {
              id: 'ml-chat',
              kind: 'chat',
              title: 'Casual conversation snippet',
              summary: 'Discussed lunch plans.',
              confidence: 0.95,
              observations: 4,
            },
          ],
        }, null, 2),
        'utf-8',
      )

      // 2) JSONL file
      writeFileSync(
        join(memloomDir, 'spaces', 'pitfalls.jsonl'),
        [
          JSON.stringify({
            kind: 'pitfall',
            title: 'Avoid shell && chaining in Windows PowerShell 5.1',
            summary: 'Use semicolons and check $LASTEXITCODE instead of && in PowerShell 5.1.',
            domain: 'workflow',
            confidence: 0.85,
            observations: 2,
          }),
          '{invalid-json-line',
        ].join('\n'),
        'utf-8',
      )

      // 3) Markdown doc with frontmatter + headings
      writeFileSync(
        join(memloomDir, 'MEMORY.md'),
        [
          '---',
          'kind: pattern',
          'domain: security',
          'confidence: 0.9',
          'observations: 3',
          '---',
          '# Validate path boundaries before reading files',
          'Ensure relative path resolution stays inside projectDir before reading file contents.',
          '',
          '## [note] Scratch meeting note',
          'kind: note',
          'confidence: 0.95',
          'Just a scratch reminder for later.',
        ].join('\n'),
        'utf-8',
      )

      const result = importMemloomToCortex({
        projectDir,
        memloomDir,
        minConfidence: 0.7,
      })

      expect(result.filesScanned).toBe(3)
      expect(result.recordsParsed).toBe(6)
      expect(result.selected).toBe(3)
      expect(result.created).toBe(2)
      expect(result.merged).toBe(1)

      const allAfter = store.loadAll()
      expect(allAfter).toHaveLength(4)

      const preservedExisting = store.findById(existingId)
      expect(preservedExisting).not.toBeNull()
      expect(preservedExisting?.confidence).toBe(0.9)
      expect(preservedExisting?.observations).toBe(5)

      const upgraded = store.findById(upgradeableId)
      expect(upgraded).not.toBeNull()
      expect(upgraded?.confidence).toBe(0.9)
      expect(upgraded?.observations).toBe(3)
      expect(upgraded?.evidence).toContain('initial-seed')
    })

    it('runs end-to-end Memloom -> Cortex -> SkillPromoter bundle generation and syncMemloomCortex', () => {
      const projectDir = makeTempDir('memloom-e2e-')
      const memloomDir = join(projectDir, '.mnemon')
      const skillOutDir = join(projectDir, '.scale', 'promoted-skills')
      mkdirSync(memloomDir, { recursive: true })
      mkdirSync(join(projectDir, 'src', 'cli'), { recursive: true })
      writeFileSync(
        join(projectDir, 'src', 'cli', 'cortexCommands.ts'),
        'export const cortexMemloomSyncCommand = {}\n',
        'utf-8',
      )

      writeFileSync(
        join(memloomDir, 'patterns.json'),
        JSON.stringify([
          {
            kind: 'guardrail',
            title: 'Verify CLI subcommand flags in src/cli/cortexCommands.ts#cortexMemloomSyncCommand',
            summary: 'Run typecheck and vitest after modifying src/cli/cortexCommands.ts#cortexMemloomSyncCommand.',
            domain: 'governance',
            confidence: 0.92,
            observations: 3,
          },
        ], null, 2),
        'utf-8',
      )

      const report = syncMemloomCortex({
        projectDir,
        memloomDir,
        direction: 'both',
        minConfidence: 0.7,
        promoteSkills: true,
        skillOutDir,
      })

      expect(report.ok).toBe(true)
      expect(report.direction).toBe('both')
      expect(report.import?.created).toBe(1)
      expect(report.import?.promotedSkills).toHaveLength(1)

      const promoted = report.import?.promotedSkills[0]
      expect(promoted?.dryRun).toBe(false)
      expect(promoted?.skipped).toBe(false)
      expect(promoted?.blocked).toBe(false)
      expect(promoted?.lockUpdated).toBe(true)
      expect(promoted?.files).toHaveLength(4)
      for (const filePath of promoted?.files ?? []) {
        expect(existsSync(filePath)).toBe(true)
      }
      expect(existsSync(join(projectDir, '.scale', 'skills.lock.json'))).toBe(true)

      const skillMd = readFileSync(join(promoted!.dir!, 'SKILL.md'), 'utf-8')
      expect(skillMd).toContain(`name: ${promoted!.skillId}`)
      expect(skillMd).toContain('standard: agentskills.io/v1')

      // Running export again after import sees the newly imported instinct
      const followUpExport = exportInstinctsToMemloom({
        projectDir,
        memloomDir,
        minConfidence: 0.7,
      })
      expect(followUpExport.exported).toBe(1)
      expect(followUpExport.records[0]?.anchors).toContain(
        'src/cli/cortexCommands.ts#cortexMemloomSyncCommand',
      )

      const formatted = formatMemloomSyncReport(report)
      expect(formatted).toContain('SCALE Cortex <-> Memloom Sync')
      expect(formatted).toContain('Promoted skills: 1')
      expect(formatted).toContain(promoted!.skillId)
      expect(formatted).toContain('[lock-updated]')
    })

    it('gates Memloom -> Cortex skill promotion against Memloom skills/evals.json and blocks regressions', () => {
      const projectDir = makeTempDir('memloom-backtest-gate-')
      const memloomDir = join(projectDir, '.mnemon')
      const skillOutDir = join(projectDir, '.scale', 'promoted-skills')
      mkdirSync(join(memloomDir, 'skills'), { recursive: true })

      writeFileSync(
        join(memloomDir, 'patterns.json'),
        JSON.stringify([
          {
            kind: 'guardrail',
            title: 'Verify SQLite WAL durability',
            summary: 'Always verify sqlite wal busy_timeout and transaction rollback in tests.',
            domain: 'persistence',
            confidence: 0.92,
            observations: 3,
          },
        ], null, 2),
        'utf-8',
      )

      // First run with requireBacktest=true and no evals.json -> blocked fail-closed
      const missingEvals = syncMemloomCortex({
        projectDir,
        memloomDir,
        direction: 'import',
        minConfidence: 0.7,
        promoteSkills: true,
        skillOutDir,
        requireBacktest: true,
      })
      expect(missingEvals.ok).toBe(false)
      expect(missingEvals.import?.promotedSkills).toHaveLength(1)
      const skillId = missingEvals.import!.promotedSkills[0].skillId
      expect(missingEvals.import?.promotedSkills[0].blocked).toBe(true)
      expect(existsSync(join(skillOutDir, skillId, 'SKILL.md'))).toBe(false)

      // Add Memloom skills/evals.json matching the skillId -> promotion succeeds & refreshes lock
      writeFileSync(
        join(memloomDir, 'skills', 'evals.json'),
        JSON.stringify({
          version: 1,
          cases: {
            [skillId]: [
              {
                id: 'wal-case-1',
                skillSlug: skillId,
                title: 'WAL durability guardrail',
                prompt: 'Check SQLite WAL persistence',
                enabled: true,
                checks: [
                  { id: 'c1', description: 'Check sqlite wal', severity: 'must', requiredTerms: ['sqlite', 'wal'] },
                ],
              },
            ],
          },
        }, null, 2),
        'utf-8',
      )

      const passed = syncMemloomCortex({
        projectDir,
        memloomDir,
        direction: 'import',
        minConfidence: 0.7,
        promoteSkills: true,
        skillOutDir,
        requireBacktest: true,
      })
      expect(passed.ok).toBe(true)
      const promoted = passed.import?.promotedSkills[0]
      expect(promoted?.blocked).toBe(false)
      expect(promoted?.backtest?.passedGate).toBe(true)
      expect(promoted?.backtest?.candidateScore).toBe(100)
      expect(promoted?.lockUpdated).toBe(true)
      expect(existsSync(join(skillOutDir, skillId, 'SKILL.md'))).toBe(true)
      expect(existsSync(join(projectDir, '.scale', 'skills.lock.json'))).toBe(true)
    })
  })
})
