import { existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectCommandCenterSnapshot,
  promoteObservationToCandidate,
} from '../../src/dashboard/CommandCenterFacade.js'
import { listCandidates, recordStandardObservation } from '../../src/standards/StandardsEvolution.js'

let tmpHome: string
let tmpProj: string

describe('CommandCenterFacade', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-cc-home-${suffix}-`))
    tmpProj = mkdtempSync(join(tmpdir(), `scale-cc-proj-${suffix}-`))
  })

  afterEach(() => {
    if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    if (existsSync(tmpProj)) rmSync(tmpProj, { recursive: true, force: true })
  })

  it('aggregates Shield observations, 7-day trend, and promotes observations into pending candidates', () => {
    mkdirSync(join(tmpProj, '.scale'), { recursive: true })
    recordStandardObservation({
      ruleId: 'ui-unsolicited-hint',
      category: 'ui-ux',
      projectDir: tmpProj,
      summary: '检测到未在原型中的表单提示小字',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'ui-unsolicited-hint',
      category: 'ui-ux',
      projectDir: tmpProj,
      summary: '第二次检测到提示条 form-hint',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'security-hardcoded-secret',
      category: 'security',
      projectDir: tmpProj,
      summary: '发现疑似硬编码 Token',
    }, { homeDir: tmpHome })

    const snap = collectCommandCenterSnapshot({
      homeDir: tmpHome,
      projectDir: tmpProj,
      sinceDays: 7,
    })

    expect(snap.totalObservations).toBe(3)
    expect(snap.observationTrend).toHaveLength(7)
    expect(snap.ruleHitSummary[0]).toMatchObject({
      ruleId: 'ui-unsolicited-hint',
      count: 2,
    })
    expect(snap.metrics.modelUsage.totalTokens).toBe(0)

    const cand = promoteObservationToCandidate({
      homeDir: tmpHome,
      ruleId: 'ui-unsolicited-hint',
      message: '严禁新增原型未要求的表单说明文字',
      category: 'ui-ux',
      severity: 'block',
      file: 'src/views/Form.vue',
    })
    expect(cand.status).toBe('pending-review')
    expect(cand.evidence.some(e => e.includes('src/views/Form.vue'))).toBe(true)
    const pending = listCandidates({ homeDir: tmpHome, status: 'pending-review' })
    expect(pending.some(c => c.id === cand.id)).toBe(true)
  })

  it('returns empty metrics when projectDir is missing or uninitialized and orders rule hits by latest timestamp', () => {
    const emptyNoProj = collectCommandCenterSnapshot({
      homeDir: tmpHome,
      projectDir: null,
      sinceDays: 5,
    })
    expect(emptyNoProj.totalObservations).toBe(0)
    expect(emptyNoProj.observationTrend).toHaveLength(5)
    expect(emptyNoProj.metrics.sinceDays).toBe(5)
    expect(emptyNoProj.metrics.taskMetrics.total).toBe(0)

    const emptyNoScale = collectCommandCenterSnapshot({
      homeDir: tmpHome,
      projectDir: tmpProj,
      sinceDays: 3,
    })
    expect(emptyNoScale.metrics.sinceDays).toBe(3)
    expect(emptyNoScale.metrics.commandRuns.total).toBe(0)

    // Record newer observation first, older second, then newer third for same ruleId
    recordStandardObservation({
      ruleId: 'no-duplicate-ui',
      category: 'dry',
      projectDir: tmpProj,
      summary: 'mid entry',
      timestamp: '2026-12-05T10:00:00.000Z',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'no-duplicate-ui',
      category: 'dry',
      projectDir: tmpProj,
      summary: 'older entry',
      timestamp: '2026-12-04T09:00:00.000Z',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'no-duplicate-ui',
      category: 'dry',
      projectDir: tmpProj,
      summary: 'latest entry',
      timestamp: '2026-12-06T08:00:00.000Z',
    }, { homeDir: tmpHome })
    recordStandardObservation({
      ruleId: 'old-outside-window',
      category: 'security',
      projectDir: tmpProj,
      summary: 'outside 3-day bucket',
      timestamp: '2026-11-20T08:00:00.000Z',
    }, { homeDir: tmpHome })

    const snap = collectCommandCenterSnapshot({
      homeDir: tmpHome,
      projectDir: tmpProj,
      sinceDays: 3,
      limit: 1,
      now: () => new Date('2026-12-06T12:00:00.000Z'),
    })
    expect(snap.totalObservations).toBe(4)
    expect(snap.observations).toHaveLength(1)
    expect(snap.ruleHitSummary[0]).toMatchObject({
      ruleId: 'no-duplicate-ui',
      count: 3,
      lastSeenAt: '2026-12-06T08:00:00.000Z',
      latestSummary: 'latest entry',
    })
    const dec6Bucket = snap.observationTrend.find(b => b.date === '2026-12-06')
    expect(dec6Bucket?.count).toBe(1)
  })

  it('validates inputs and supports evidenceRef defaults in promoteObservationToCandidate', () => {
    expect(() => promoteObservationToCandidate({
      homeDir: tmpHome,
      ruleId: '   ',
      message: 'valid message',
    })).toThrow('ruleId and message are required')

    expect(() => promoteObservationToCandidate({
      homeDir: tmpHome,
      ruleId: 'valid-rule',
      message: '  ',
    })).toThrow('ruleId and message are required')

    const cand = promoteObservationToCandidate({
      homeDir: tmpHome,
      ruleId: 'kebab-case-rule',
      message: 'Keep helpers small',
      evidenceRef: 'obs-42',
    })
    expect(cand.category).toBe('craftsmanship')
    expect(cand.severity).toBe('block')
    expect(cand.evidence).toContain('ref: obs-42')
  })
})
