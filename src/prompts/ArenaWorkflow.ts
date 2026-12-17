import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { collectRepoFacts } from './ProofContract.js'

export interface ArenaCandidateSpec {
  id: string
  label: string
  approach: string
  worktreePath: string
  branchName: string
}

export interface ArenaPlan {
  arenaId: string
  goal: string
  cwd: string
  verifyCommands: string[]
  candidates: ArenaCandidateSpec[]
  cleanupCommands: string[]
}

export interface ArenaRunResult {
  candidateId: string
  label: string
  buildOk: boolean
  typecheckOk: boolean
  lintOk: boolean
  testsPassed: number
  testsTotal: number
  durationMs: number
  bundleKb?: number
  notes?: string
}

export interface ArenaScoredEntry extends ArenaRunResult {
  score: number
  passRate: number
  disqualified: boolean
  reasons: string[]
}

export interface ArenaComparisonReport {
  winnerId: string | null
  winnerLabel: string | null
  entries: ArenaScoredEntry[]
  markdownSummary: string
}

export function createArenaPlan(options: {
  goal: string
  candidates?: Array<{ id?: string; label: string; approach: string }>
  verifyCommands?: string[]
  cwd?: string
}): ArenaPlan {
  const cwd = options.cwd ?? process.cwd()
  const facts = collectRepoFacts(cwd)
  const arenaId = `arena-${Date.now()}`
  const rawCandidates = options.candidates?.length
    ? options.candidates.slice(0, 3)
    : [
        { id: 'proto-a', label: 'Candidate A', approach: 'Minimal modular refactor' },
        { id: 'proto-b', label: 'Candidate B', approach: 'Full root-cause architecture rewrite' },
      ]

  const candidates: ArenaCandidateSpec[] = rawCandidates.map((c, idx) => {
    const id = (c.id ?? `proto-${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase()
    const branchName = `${arenaId}/${id}`
    const worktreePath = join(cwd, '.scale', 'worktrees', arenaId, id)
    return {
      id,
      label: c.label,
      approach: c.approach,
      worktreePath,
      branchName,
    }
  })

  const verifyCommands = options.verifyCommands?.length
    ? options.verifyCommands
    : facts.verifyCommands.slice(0, 4)

  const cleanupCommands = candidates.map(c => `git worktree remove --force "${c.worktreePath}"`)

  return {
    arenaId,
    goal: options.goal.trim(),
    cwd,
    verifyCommands,
    candidates,
    cleanupCommands,
  }
}

export function scoreArenaResults(runs: ArenaRunResult[]): ArenaComparisonReport {
  const entries: ArenaScoredEntry[] = runs.map(run => {
    const passRate = run.testsTotal > 0 ? run.testsPassed / run.testsTotal : 0
    const reasons: string[] = []
    let disqualified = false

    if (!run.buildOk) {
      disqualified = true
      reasons.push('build failed')
    }
    if (!run.typecheckOk) {
      disqualified = true
      reasons.push('typecheck failed')
    }
    if (run.testsTotal > 0 && run.testsPassed < run.testsTotal) {
      disqualified = true
      reasons.push(`tests ${run.testsPassed}/${run.testsTotal}`)
    }
    if (!run.lintOk) reasons.push('lint warnings/errors')

    let score = 0
    if (run.buildOk) score += 25
    if (run.typecheckOk) score += 25
    if (run.lintOk) score += 10
    score += Math.round(passRate * 30)

    // Speed bonus (up to 5 points) & bundle bonus (up to 5 points)
    const speedScore = run.durationMs > 0 ? Math.max(0, Math.min(5, Math.round(5000 / Math.max(run.durationMs, 500)))) : 3
    const bundleScore = run.bundleKb !== undefined ? Math.max(0, Math.min(5, Math.round(300 / Math.max(run.bundleKb, 60)))) : 3
    score += speedScore + bundleScore

    return {
      ...run,
      score,
      passRate: Number(passRate.toFixed(3)),
      disqualified,
      reasons,
    }
  })

  entries.sort((a, b) => {
    if (a.disqualified !== b.disqualified) return a.disqualified ? 1 : -1
    if (b.score !== a.score) return b.score - a.score
    return a.durationMs - b.durationMs
  })

  const winner = entries.find(e => !e.disqualified) ?? entries[0] ?? null
  const lines = [
    '| Candidate | Build | Typecheck | Lint | Tests | Duration | Bundle | Score | Status |',
    '| --- | --- | --- | --- | --- | --- | --- | ---: | --- |',
  ]
  for (const e of entries) {
    lines.push(
      `| ${e.label} | ${e.buildOk ? 'PASS' : 'FAIL'} | ${e.typecheckOk ? 'PASS' : 'FAIL'} | ${e.lintOk ? 'PASS' : 'WARN'} | ${e.testsPassed}/${e.testsTotal} | ${e.durationMs}ms | ${e.bundleKb ?? '-'} kB | ${e.score} | ${e.disqualified ? 'DISQUALIFIED' : 'ELIGIBLE'} |`,
    )
  }
  if (winner) {
    lines.push('', `Recommended Winner: **${winner.label}** (${winner.candidateId}, score=${winner.score})`)
  }

  return {
    winnerId: winner?.candidateId ?? null,
    winnerLabel: winner?.label ?? null,
    entries,
    markdownSummary: lines.join('\n'),
  }
}

/**
 * Evaluate Arena candidate directories on disk (or fallback to plan.cwd when `fallbackToPlanCwd` is set)
 * by running `plan.verifyCommands` and computing an objective ArenaComparisonReport.
 */
export function evaluateArenaCandidates(
  plan: ArenaPlan,
  options: { timeoutMs?: number; fallbackToPlanCwd?: boolean } = {},
): ArenaComparisonReport {
  const timeout = options.timeoutMs ?? 60_000
  const runs: ArenaRunResult[] = []

  for (const candidate of plan.candidates) {
    const targetDir = existsSync(candidate.worktreePath)
      ? candidate.worktreePath
      : (options.fallbackToPlanCwd ? plan.cwd : null)

    if (!targetDir) {
      runs.push({
        candidateId: candidate.id,
        label: candidate.label,
        buildOk: false,
        typecheckOk: false,
        lintOk: false,
        testsPassed: 0,
        testsTotal: 0,
        durationMs: 0,
        notes: `Worktree not created yet: ${candidate.worktreePath}`,
      })
      continue
    }

    const start = Date.now()
    let buildOk = true
    let typecheckOk = true
    let lintOk = true
    let testsPassed = 0
    let testsTotal = 0

    for (const cmd of plan.verifyCommands) {
      const lower = cmd.toLowerCase()
      let ok = true
      try {
        execSync(cmd, { cwd: targetDir, timeout, stdio: 'ignore' })
      } catch {
        ok = false
      }
      if (lower.includes('typecheck') || lower.includes('tsc')) {
        if (!ok) typecheckOk = false
      } else if (lower.includes('lint')) {
        if (!ok) lintOk = false
      } else if (lower.includes('build')) {
        if (!ok) buildOk = false
      } else if (lower.includes('test')) {
        testsTotal += 1
        if (ok) testsPassed += 1
      }
    }

    runs.push({
      candidateId: candidate.id,
      label: candidate.label,
      buildOk,
      typecheckOk,
      lintOk,
      testsPassed,
      testsTotal,
      durationMs: Date.now() - start,
    })
  }

  return scoreArenaResults(runs)
}
