import { defineCommand } from 'citty'
import { existsSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { InstinctExtractor } from '../cortex/InstinctExtractor.js'
import { InstinctStore, proposeShieldPromotion } from '../cortex/InstinctStore.js'
import { promoteSkillWithBacktest, proposeSkillPromotion } from '../cortex/SkillPromoter.js'
import { ReflexionEngine } from '../cortex/ReflexionEngine.js'
import { SessionInjector } from '../cortex/SessionInjector.js'
import { GovernanceMetricsCalculator } from '../cortex/GovernanceMetrics.js'
import { candidateReviewSummary, formatRejectedCandidate, reviewInstinctCandidates, selectReviewedInstinctCandidates } from '../cortex/InstinctCandidateReview.js'
import { cortexApplyCommand } from './cortexApplyCommand.js'
import { cortexApproveCommand, cortexRejectCommand } from './cortexCandidateCommands.js'
import {
  formatMemloomSyncReport,
  syncMemloomCortex,
  type MemloomSyncDirection,
} from '../cortex/MemloomBridge.js'
import {
  readLearningDistillationConfig,
  saveLearningDistillationConfig,
} from '../evolution/LearningDistillationConfig.js'
import {
  applySkillDistillation,
  planSkillDistillation,
} from '../evolution/SkillDistillationEngine.js'
import {
  applyPromptDistillation,
  capturePromptSignal,
  planPromptDistillation,
} from '../evolution/PromptDistillationEngine.js'
// ---------------------------------------------------------------------------
// scale cortex extract
// ---------------------------------------------------------------------------

export const cortexExtractCommand = defineCommand({
  meta: {
    name: 'extract',
    description: 'Extract instincts from observation logs — detect failure patterns and create learning entries',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    'min-confidence': { type: 'string', default: '0.5', description: 'Minimum confidence threshold (0.3-0.9)' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview extracted instincts without saving them' },
    'include-stale': { type: 'boolean', default: false, description: 'Save stale or review-only candidates for backwards-compatible extraction' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const minConfidence = parseFloat(String(args['min-confidence'] ?? 0.5))
    const dryRun = args['dry-run'] === true
    const includeStale = args['include-stale'] === true

    const extractor = new InstinctExtractor(scaleDir)
    const store = new InstinctStore(join(scaleDir, 'instincts'))

    console.log('SCALE Cortex — Extracting Instincts\n')

    const observations = extractor.loadObservations()
    console.log(`  Observations loaded: ${observations.length}`)

    if (observations.length === 0) {
      console.log('  No observations found. Instincts are built from gate failure data.')
      console.log('  Run gates first, then re-run: scale cortex extract\n')
      return
    }

    const patterns = extractor.detectPatterns(observations)
    console.log(`  Patterns detected:  ${patterns.length}`)

    const instincts = extractor.extract(patterns)
    const reviewed = reviewInstinctCandidates(instincts, patterns, observations)
    const selection = selectReviewedInstinctCandidates(reviewed, minConfidence, includeStale)
    const filtered = selection.instincts
    const { eligibleReviews, saveableReviews, rejectedReviews, summary: reviewSummary } = selection
    const reviewLine = `  Candidate review: accepted=${reviewSummary.accepted}, stale=${reviewSummary.stale}, needs-review=${reviewSummary['needs-review']}`

    console.log(`  Instincts extracted: ${instincts.length} (${filtered.length} ≥ ${minConfidence} confidence)\n`)

    console.log(`  Eligible above threshold: ${eligibleReviews.length}; saveable=${filtered.length}`)
    console.log(reviewLine)
    if (!includeStale && rejectedReviews.length > 0) {
      console.log(`  Filtered out: ${rejectedReviews.length} stale/review-only candidate(s)`)
    }

    let saved = 0
    if (!dryRun) {
      for (const review of saveableReviews) {
        if (store.save(review.instinct)) saved++
      }
    }

    console.log(dryRun
      ? '  Dry run: no instincts saved to .scale/instincts/'
      : `  Saved: ${saved} instincts to .scale/instincts/`)

    if (args.json) {
      console.log(JSON.stringify({
        instincts: filtered,
        rejected: rejectedReviews.map(formatRejectedCandidate),
        review: reviewSummary,
      }, null, 2))
      return
    }

    if (filtered.length > 0) {
      console.log('\n  Top instincts:')
      for (const i of filtered.slice(0, 5)) {
        console.log(`  [${(i.confidence * 100).toFixed(0)}%] ${i.domain}: ${i.trigger}`)
      }
    }
    if (rejectedReviews.length > 0) {
      console.log('\n  Rejected candidates:')
      for (const review of rejectedReviews.slice(0, 5)) {
        console.log(`  [${review.status}] ${review.instinct.trigger} - ${review.reasons[0]}`)
      }
    }
    console.log()
  },
})

// ---------------------------------------------------------------------------
// scale cortex inject
// ---------------------------------------------------------------------------

export const cortexInjectCommand = defineCommand({
  meta: {
    name: 'inject',
    description: 'Preview what SCALE Cortex would inject at SessionStart — high-confidence instincts',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    minimal: { type: 'boolean', default: false, description: 'Show minimal (low-context) injection format' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const injector = new SessionInjector(store)

    const injection = args.minimal
      ? injector.buildMinimal()
      : injector.build()

    if (args.json) {
      console.log(JSON.stringify(injection, null, 2))
      return
    }

    console.log('SCALE Cortex — SessionStart Injection Preview\n')
    console.log(`  Instincts: ${injection.instinctCount}`)
    console.log(`  Character count: ${injection.content.length}\n`)
    console.log('─── Injection Content ───\n')
    console.log(injection.content || '(no high-confidence instincts to inject)')
    console.log()
  },
})

// ---------------------------------------------------------------------------
// scale cortex metrics
// ---------------------------------------------------------------------------

export const cortexMetricsCommand = defineCommand({
  meta: {
    name: 'metrics',
    description: 'Compute SCALE Cortex governance ROI — gate pass rates, instinct hit rates, cost savings',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    days: { type: 'string', default: '30', description: 'Lookback period in days' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const calculator = new GovernanceMetricsCalculator(scaleDir)
    const days = parseInt(String(args.days ?? 30), 10)

    const instincts = store.loadAll()
    const metrics = calculator.compute(instincts, days)

    if (args.json) {
      console.log(JSON.stringify(metrics, null, 2))
      return
    }

    console.log(calculator.render(metrics))
  },
})

// ---------------------------------------------------------------------------
// scale cortex evolve
// ---------------------------------------------------------------------------

export const cortexEvolveCommand = defineCommand({
  meta: {
    name: 'evolve',
    description: 'Run full Cortex evolution cycle: reflect → extract → save high-confidence instincts',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    'include-stale': { type: 'boolean', default: false, description: 'Save stale or review-only candidates for backwards-compatible evolution' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const includeStale = args['include-stale'] === true

    const extractor = new InstinctExtractor(scaleDir)
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const learningCfg = readLearningDistillationConfig({ projectDir, scaleDir })
    const allowReflexionLlm = learningCfg.tokenControls.allowBackgroundReflexion
    const reflector = new ReflexionEngine({ allowLlm: allowReflexionLlm })
    const reflexionMode = allowReflexionLlm ? 'llm-authorized' : 'zero-token-heuristic'

    console.log('SCALE Cortex — Evolution Cycle\n')

    // 1. Load observations
    const observations = extractor.loadObservations()
    console.log(`  1. Observations: ${observations.length}`)

    // 2. Reflect on failures
    const reflections = await reflector.reflectAll(observations)
    console.log(`  2. Reflections:  ${reflections.length}`)

    // 3. Extract patterns
    const patterns = extractor.detectPatterns(observations)
    console.log(`  3. Patterns:     ${patterns.length}`)

    // 4. Extract instincts (merge ReflexionEngine instincts with pattern extractor)
    const patternInstincts = extractor.extract(patterns)
    const reflexionInstincts = reflections
      .map(r => r.instinct)
      .filter((inst): inst is NonNullable<typeof inst> => Boolean(inst))
    const mergedById = new Map(patternInstincts.map(i => [i.id, i]))
    for (const ri of reflexionInstincts) {
      if (!mergedById.has(ri.id)) mergedById.set(ri.id, ri)
    }
    const instincts = Array.from(mergedById.values())
    console.log(`  4. Instincts:    ${instincts.length}`)

    // 5. Save high-confidence (0.7+) instincts (preserving resolved lessons with documented fixes)
    const reviewed = reviewInstinctCandidates(instincts, patterns, observations, { preserveResolvedLessons: true })
    const selection = selectReviewedInstinctCandidates(reviewed, 0.7, includeStale)
    const { saveableReviews, summary: reviewSummary } = selection
    let saved = 0
    for (const review of saveableReviews) {
      if (store.save(review.instinct)) saved++
    }
    const shieldPromotions = instincts
      .map(i => proposeShieldPromotion(i))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
    console.log(`  5. Candidate review: accepted=${reviewSummary.accepted}, stale=${reviewSummary.stale}, needs-review=${reviewSummary['needs-review']}`)
    console.log(`  5. Saved:        ${saved} (confidence ≥ 0.7)\n`)

    // 6. Show reflection results
    for (const r of reflections.slice(0, 5)) {
      console.log(`  [${(r.confidence * 100).toFixed(0)}%] ${r.rootCause}`)
      console.log(`  Action: ${r.suggestedAction}\n`)
    }

    // 7. Stats
    const stats = store.stats()
    console.log(`  Store: ${stats.total} total instincts`)
    for (const [bucket, count] of Object.entries(stats.byConfidence)) {
      if (count > 0) console.log(`    ${bucket}: ${count}`)
    }
    console.log()

    if (args.json) {
      console.log(JSON.stringify({
        observations: observations.length,
        reflections: reflections.length,
        patterns: patterns.length,
        instincts: instincts.length,
        saved,
        review: reviewSummary,
        shieldPromotions,
        reflexionMode,
        stats,
      }, null, 2))
    }
  },
})

// ---------------------------------------------------------------------------
// scale cortex verify
// ---------------------------------------------------------------------------

export const cortexVerifyCommand = defineCommand({
  meta: {
    name: 'verify',
    description: 'Verify Cortex pipeline health — instinct store integrity, observation data, injection readiness',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    'require-local-model': { type: 'boolean', default: false, description: 'Fail verification when SCALE_LOCAL_MODEL is not configured' },
    json: { type: 'boolean', default: false },
  },
  async run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const requireLocalModel = args['require-local-model'] === true

    const checks: { name: string; status: 'PASS' | 'WARN' | 'FAIL'; detail: string }[] = []

    // 1. Instinct store integrity
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const allInstincts = store.loadAll()
    const storeStats = store.stats()

    let storeIssues = 0
    for (const instinct of allInstincts) {
      if (!instinct.id || !instinct.trigger) { storeIssues++; continue }
      if (instinct.confidence < 0 || instinct.confidence > 1) storeIssues++
      if (instinct.hitRate < 0 || instinct.hitRate > 1) storeIssues++
      if (instinct.observations < 0) storeIssues++
    }

    checks.push({
      name: 'Instinct store integrity',
      status: storeIssues > 0 ? 'WARN' : 'PASS',
      detail: storeIssues > 0
        ? `${storeIssues} instinct(s) with invalid fields out of ${allInstincts.length}`
        : `${allInstincts.length} instincts loaded, all fields valid`,
    })

    // 2. Observation data validity
    const extractor = new InstinctExtractor(scaleDir)
    const observations = extractor.loadObservations()
    let validObs = 0
    let invalidObs = 0
    for (const obs of observations) {
      if (obs.timestamp && obs.gateName && obs.gateStatus) validObs++
      else invalidObs++
    }

    checks.push({
      name: 'Observation data',
      status: invalidObs > 0 ? 'WARN' : observations.length === 0 ? 'WARN' : 'PASS',
      detail: observations.length === 0
        ? 'No observations found — run gates first to generate data'
        : invalidObs > 0
          ? `${invalidObs} malformed observation(s) out of ${observations.length}`
          : `${observations.length} observations, all valid`,
    })

    // 3. Pipeline connectivity (observations → patterns → instincts)
    if (observations.length > 0) {
      const patterns = extractor.detectPatterns(observations)
      const extracted = extractor.extract(patterns)
      const reviewed = reviewInstinctCandidates(extracted, patterns, observations)
      const reviewSummary = candidateReviewSummary(reviewed)

      checks.push({
        name: 'Pipeline connectivity',
        status: patterns.length > 0 && extracted.length > 0 ? 'PASS' : 'WARN',
        detail: `${observations.length} observations → ${patterns.length} patterns → ${extracted.length} instincts`,
      })
      checks.push({
        name: 'Candidate review',
        status: reviewSummary['needs-review'] > 0 ? 'WARN' : 'PASS',
        detail: `accepted=${reviewSummary.accepted}, stale-filtered=${reviewSummary.stale}, needs-review=${reviewSummary['needs-review']}`,
      })
    } else {
      checks.push({
        name: 'Pipeline connectivity',
        status: 'WARN',
        detail: 'No observations to test pipeline — skipped',
      })
    }

    // 4. Injection readiness
    const injector = new SessionInjector(store)
    const injection = injector.build()

    checks.push({
      name: 'Injection readiness',
      status: injection.instinctCount > 0 ? 'PASS' : 'WARN',
      detail: injection.instinctCount > 0
        ? `${injection.instinctCount} reviewed instinct(s) ready for SessionStart (${injection.content.length} chars)`
        : 'No high-confidence instincts (≥0.7) for injection',
    })

    // 5. Metrics computability
    try {
      const calculator = new GovernanceMetricsCalculator(scaleDir)
      const metrics = calculator.compute(allInstincts, 30)
      const hasPlaceholders = metrics.cost.estimatedSavingsFromCaching > 0 &&
        metrics.trends.instinctHitRateDelta === 0

      checks.push({
        name: 'Metrics computability',
        status: 'PASS',
        detail: hasPlaceholders
          ? `Gate pass rate: ${(metrics.gates.passRate * 100).toFixed(0)}%, instinct hit rate: ${(metrics.instincts.hitRate * 100).toFixed(0)}% (some values use estimates)`
          : `Gate pass rate: ${(metrics.gates.passRate * 100).toFixed(0)}%, instinct hit rate: ${(metrics.instincts.hitRate * 100).toFixed(0)}%`,
      })
    } catch (err: unknown) {
      checks.push({
        name: 'Metrics computability',
        status: 'FAIL',
        detail: `Failed to compute metrics: ${err instanceof Error ? err.message : String(err)}`,
      })
    }

    // 6. Reflexion engine availability
    const hasLocalModel = !!process.env.SCALE_LOCAL_MODEL
    checks.push({
      name: 'Reflexion engine',
      status: hasLocalModel ? 'PASS' : requireLocalModel ? 'FAIL' : 'PASS',
      detail: hasLocalModel
        ? `Local model configured: ${process.env.SCALE_LOCAL_MODEL}`
        : requireLocalModel
          ? 'SCALE_LOCAL_MODEL not set and --require-local-model was requested'
          : 'SCALE_LOCAL_MODEL not set — deterministic heuristic fallback available',
    })

    // Output
    const passed = checks.filter(c => c.status === 'PASS').length
    const warned = checks.filter(c => c.status === 'WARN').length
    const failed = checks.filter(c => c.status === 'FAIL').length
    const overall = failed > 0 ? 'FAIL' : warned > 0 ? 'WARN' : 'PASS'
    if (failed > 0) process.exitCode = 1

    if (args.json) {
      console.log(JSON.stringify({ overall, checks, store: storeStats }, null, 2))
      return
    }

    console.log('SCALE Cortex — Pipeline Verification\n')
    for (const check of checks) {
      const icon = check.status === 'PASS' ? '[OK]' : check.status === 'WARN' ? '[WARN]' : '[FAIL]'
      console.log(`  ${icon} ${check.name}: ${check.detail}`)
    }
    console.log(`\n  Overall: ${overall} (${passed} passed, ${warned} warnings, ${failed} failures)`)
    console.log(`  Store: ${storeStats.total} instincts across ${Object.keys(storeStats.byDomain).length} domain(s)\n`)
  },
})

// ---------------------------------------------------------------------------
// scale cortex repair
// ---------------------------------------------------------------------------

export const cortexRepairCommand = defineCommand({
  meta: {
    name: 'repair',
    description: 'Normalize existing Cortex instinct files and record repair audit entries',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const report = store.repairIntegrity()

    if (args.json) {
      console.log(JSON.stringify(report, null, 2))
      return
    }

    console.log('SCALE Cortex - Instinct Store Repair\n')
    console.log(`  Scanned:  ${report.scanned}`)
    console.log(`  Repaired: ${report.repaired.length}`)
    if (report.repaired.length > 0) {
      for (const id of report.repaired) console.log(`    ${id}`)
    }
    if (report.skipped.length > 0) {
      console.log(`  Skipped:  ${report.skipped.length}`)
      for (const skipped of report.skipped) {
        console.log(`    ${skipped.id}: ${skipped.reasons.join('; ')}`)
      }
    }
  },
})

// ---------------------------------------------------------------------------
// scale cortex audit
// ---------------------------------------------------------------------------

export const cortexAuditCommand = defineCommand({
  meta: {
    name: 'audit',
    description: 'List append-only Cortex instinct audit history',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    id: { type: 'string', description: 'Filter by instinct id' },
    limit: { type: 'string', default: '20', description: 'Maximum entries to show' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const limit = Math.max(1, parseInt(String(args.limit ?? 20), 10) || 20)
    const entries = store.history(args.id ? String(args.id) : undefined).slice(-limit)

    if (args.json) {
      console.log(JSON.stringify({ count: entries.length, entries }, null, 2))
      return
    }

    console.log('SCALE Cortex - Instinct Audit\n')
    if (entries.length === 0) {
      console.log('  No audit entries found.')
      return
    }
    for (const entry of entries) {
      const scope = [entry.scope, entry.projectId].filter(Boolean).join(':') || 'unknown-scope'
      const reason = entry.reason ? ` reason=${entry.reason}` : ''
      console.log(`  ${entry.ts} ${entry.op} ${entry.id} scope=${scope} audit=${entry.auditId}${reason}`)
    }
  },
})

// scale cortex restore
// ---------------------------------------------------------------------------

export const cortexRestoreCommand = defineCommand({
  meta: {
    name: 'restore',
    description: 'Restore a Cortex instinct from an audit entry snapshot',
  },
  args: {
    auditId: { type: 'positional', required: true, description: 'Audit entry id to restore' },
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = String(args.dir ?? process.cwd())
    const scaleDir = join(projectDir, '.scale')
    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const auditId = String(args.auditId)
    const restored = store.restore(auditId)

    if (args.json) {
      console.log(JSON.stringify({ restored, auditId }, null, 2))
      if (!restored) process.exitCode = 1
      return
    }

    if (restored) {
      console.log(`Restored Cortex instinct snapshot from audit entry: ${auditId}`)
    } else {
      console.error(`No restorable Cortex audit entry found: ${auditId}`)
      process.exitCode = 1
    }
  },
})

// ---------------------------------------------------------------------------
// scale cortex promote --to-skill
// ---------------------------------------------------------------------------

export const cortexPromoteCommand = defineCommand({
  meta: {
    name: 'promote',
    description: 'Promote high-confidence Cortex instincts into reusable SKILL.md bundles with Baseline-vs-Candidate backtest & lock refresh',
  },
  args: {
    'to-skill': { type: 'boolean', default: true, description: 'Generate agentskills.io/v1 skill bundles' },
    id: { type: 'string', description: 'Optional single instinct id to promote' },
    'out-dir': { type: 'string', default: '.scale/promoted-skills', description: 'Output directory for promoted skills' },
    'min-confidence': { type: 'string', default: '0.8', description: 'Minimum confidence threshold (0-1)' },
    'memloom-dir': { type: 'string', description: 'Optional Memloom vault directory containing skills/evals.json' },
    'evals-file': { type: 'string', description: 'Optional explicit EvalCase JSON file for Baseline-vs-Candidate backtest' },
    'require-backtest': { type: 'boolean', default: false, description: 'Fail closed when 0 executable EvalCase records are found' },
    'min-delta': { type: 'string', default: '0', description: 'Minimum required candidateScore - baselineScore delta' },
    'no-refresh-lock': { type: 'boolean', default: false, description: 'Skip refreshing .scale/skills.lock.json after promotion' },
    force: { type: 'boolean', default: false, description: 'Bypass backtest regression gate (manual override)' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview promoted skills without writing files' },
    overwrite: { type: 'boolean', default: false, description: 'Overwrite existing skill bundle directories' },
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const scaleDir = join(projectDir, '.scale')
    const outDir = resolve(projectDir, String(args['out-dir'] ?? '.scale/promoted-skills'))
    const parsedConf = parseFloat(String(args['min-confidence'] ?? '0.8'))
    const minConfidence = Number.isFinite(parsedConf) ? parsedConf : 0.8
    const parsedDelta = parseFloat(String(args['min-delta'] ?? '0'))
    const minDelta = Number.isFinite(parsedDelta) ? parsedDelta : 0
    const dryRun = args['dry-run'] === true
    const overwrite = args.overwrite === true
    const force = args.force === true
    const requireCases = args['require-backtest'] === true
    const refreshLock = args['no-refresh-lock'] !== true
    const targetId = args.id ? String(args.id).trim() : ''
    const memloomDirArg = typeof args['memloom-dir'] === 'string' && args['memloom-dir'].trim()
      ? resolve(projectDir, args['memloom-dir'].trim())
      : join(projectDir, '.mnemon')
    const evalsFileArg = typeof args['evals-file'] === 'string' && args['evals-file'].trim()
      ? resolve(projectDir, args['evals-file'].trim())
      : undefined

    const store = new InstinctStore(join(scaleDir, 'instincts'))
    const allInstincts = store.loadAll()
    const candidates = targetId
      ? allInstincts.filter(item => item.id === targetId)
      : allInstincts

    const proposals = candidates
      .map(inst => proposeSkillPromotion(inst, { minConfidence, force: Boolean(targetId) }))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))

    const results = proposals.map(proposal =>
      promoteSkillWithBacktest(proposal, outDir, {
        projectDir,
        scaleDir,
        memloomDir: memloomDirArg,
        evalsFile: evalsFileArg,
        requireCases,
        minDelta,
        overwrite,
        dryRun,
        force,
        refreshLock,
      }),
    )

    const blockedCount = results.filter(r => r.blocked).length
    const ok = blockedCount === 0
    if (!ok) process.exitCode = 1

    if (args.json) {
      console.log(JSON.stringify({
        ok,
        mode: args['to-skill'] === false ? 'preview' : 'to-skill',
        outDir,
        minConfidence,
        minDelta,
        requireBacktest: requireCases,
        refreshLock,
        dryRun,
        totalInstincts: allInstincts.length,
        promotedCount: results.filter(r => r.promoted || (r.dryRun && !r.skipped && !r.blocked)).length,
        blockedCount,
        results,
      }, null, 2))
      return
    }

    console.log('\nSCALE Cortex — Skill Promotion (Backtest-Gated)\n')
    console.log(`  Instincts scanned: ${allInstincts.length}`)
    console.log(`  Eligible proposals: ${results.length} (minConfidence=${minConfidence}, blocked=${blockedCount})`)
    for (const r of results) {
      const tag = r.blocked ? 'BLOCKED' : (r.dryRun ? 'DRY-RUN' : (r.skipped ? 'SKIPPED' : 'WRITTEN'))
      const scoreText = r.backtest.evaluatedCases > 0
        ? ` backtest=${r.backtest.baselineScore}->${r.backtest.candidateScore}`
        : ''
      const lockText = r.lockUpdated ? ' [lock-updated]' : ''
      console.log(`  [${tag}] ${r.skillId} <- ${r.instinctId} (conf=${r.confidence.toFixed(2)})${scoreText}${lockText} -> ${r.dir}`)
      for (const reason of r.blockedReasons) {
        console.log(`    reason: ${reason}`)
      }
    }
    console.log()
  },
})

// ---------------------------------------------------------------------------
// scale cortex memloom-sync
// ---------------------------------------------------------------------------

const VALID_MEMLOOM_DIRECTIONS = new Set<MemloomSyncDirection>(['export', 'import', 'both'])

export const cortexMemloomSyncCommand = defineCommand({
  meta: {
    name: 'memloom-sync',
    description: 'Synchronize Cortex instincts with Memloom anti-rot memory records',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    direction: { type: 'string', default: 'both', description: 'Sync direction: export, import, or both' },
    'memloom-dir': { type: 'string', description: 'Optional override for Memloom memory directory' },
    'min-confidence': { type: 'string', default: '0.7', description: 'Minimum confidence threshold (0-1)' },
    'promote-skills': { type: 'boolean', default: false, description: 'Promote qualifying imported instincts into SKILL.md bundles' },
    'skill-out-dir': { type: 'string', description: 'Optional output directory for promoted skill bundles' },
    'evals-file': { type: 'string', description: 'Optional explicit EvalCase JSON file for promotion backtest' },
    'require-backtest': { type: 'boolean', default: false, description: 'Fail closed when 0 executable EvalCase records are found' },
    'min-delta': { type: 'string', default: '0', description: 'Minimum required candidateScore - baselineScore delta' },
    'no-refresh-lock': { type: 'boolean', default: false, description: 'Skip refreshing .scale/skills.lock.json after promotion' },
    overwrite: { type: 'boolean', default: false, description: 'Overwrite existing promoted skill bundles when backtest passes' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview sync without writing files' },
    json: { type: 'boolean', default: false, description: 'Output structured JSON report' },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const rawDirection = String(args.direction ?? 'both').trim().toLowerCase()
    if (!VALID_MEMLOOM_DIRECTIONS.has(rawDirection as MemloomSyncDirection)) {
      const message = `Invalid --direction "${rawDirection}". Expected export, import, or both.`
      if (args.json) {
        console.log(JSON.stringify({ ok: false, error: message }, null, 2))
      } else {
        console.error(message)
      }
      process.exitCode = 1
      return
    }
    const direction = rawDirection as MemloomSyncDirection
    const parsedConf = parseFloat(String(args['min-confidence'] ?? '0.7'))
    const minConfidence = Number.isFinite(parsedConf) ? Math.max(0, Math.min(1, parsedConf)) : 0.7
    const parsedDelta = parseFloat(String(args['min-delta'] ?? '0'))
    const minBacktestDelta = Number.isFinite(parsedDelta) ? parsedDelta : 0
    const memloomDirArg = typeof args['memloom-dir'] === 'string' && args['memloom-dir'].trim()
      ? resolve(projectDir, args['memloom-dir'].trim())
      : undefined
    const skillOutDirArg = typeof args['skill-out-dir'] === 'string' && args['skill-out-dir'].trim()
      ? resolve(projectDir, args['skill-out-dir'].trim())
      : undefined
    const evalsFileArg = typeof args['evals-file'] === 'string' && args['evals-file'].trim()
      ? resolve(projectDir, args['evals-file'].trim())
      : undefined

    const report = syncMemloomCortex({
      projectDir,
      direction,
      memloomDir: memloomDirArg,
      minConfidence,
      promoteSkills: args['promote-skills'] === true,
      skillOutDir: skillOutDirArg,
      overwriteSkills: args.overwrite === true,
      evalsFile: evalsFileArg,
      requireBacktest: args['require-backtest'] === true,
      minBacktestDelta,
      refreshLock: args['no-refresh-lock'] !== true,
      dryRun: args['dry-run'] === true,
    })

    if (!report.ok) {
      process.exitCode = 1
    }

    if (args.json) {
      console.log(JSON.stringify(report, null, 2))
      return
    }
    console.log(formatMemloomSyncReport(report))
  },
})

// ---------------------------------------------------------------------------
// scale cortex distill-config / distill-skills / distill-prompts
// ---------------------------------------------------------------------------

export const cortexDistillConfigCommand = defineCommand({
  meta: {
    name: 'distill-config',
    description: 'View or toggle learning distillation and extra-token switches (all default to false)',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    scope: { type: 'string', default: 'project', description: 'Save scope: project or global' },
    'enable-skills': { type: 'boolean', default: false },
    'disable-skills': { type: 'boolean', default: false },
    'enable-prompts': { type: 'boolean', default: false },
    'disable-prompts': { type: 'boolean', default: false },
    'allow-llm-synthesis': { type: 'boolean', default: false },
    'disallow-llm-synthesis': { type: 'boolean', default: false },
    'allow-background-reflexion': { type: 'boolean', default: false },
    'disallow-background-reflexion': { type: 'boolean', default: false },
    'daily-token-budget': { type: 'string', description: 'Set daily token budget' },
    'max-tokens-per-run': { type: 'string', description: 'Set max tokens per run (0 = zero token)' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const patch: {
      skillDistillation?: Record<string, unknown>
      promptDistillation?: Record<string, unknown>
      tokenControls?: Record<string, unknown>
    } = {}
    if (args['enable-skills']) patch.skillDistillation = { enabled: true }
    if (args['disable-skills']) patch.skillDistillation = { ...(patch.skillDistillation ?? {}), enabled: false }
    if (args['enable-prompts']) patch.promptDistillation = { enabled: true }
    if (args['disable-prompts']) patch.promptDistillation = { ...(patch.promptDistillation ?? {}), enabled: false }
    if (args['allow-llm-synthesis']) patch.tokenControls = { allowLlmSynthesis: true }
    if (args['disallow-llm-synthesis']) patch.tokenControls = { ...(patch.tokenControls ?? {}), allowLlmSynthesis: false }
    if (args['allow-background-reflexion']) patch.tokenControls = { ...(patch.tokenControls ?? {}), allowBackgroundReflexion: true }
    if (args['disallow-background-reflexion']) patch.tokenControls = { ...(patch.tokenControls ?? {}), allowBackgroundReflexion: false }
    if (args['daily-token-budget'] !== undefined) patch.tokenControls = { ...(patch.tokenControls ?? {}), dailyTokenBudget: Number(args['daily-token-budget']) }
    if (args['max-tokens-per-run'] !== undefined) patch.tokenControls = { ...(patch.tokenControls ?? {}), maxTokensPerRun: Number(args['max-tokens-per-run']) }
    const hasChanges = Object.keys(patch).length > 0
    const cfg = hasChanges
      ? saveLearningDistillationConfig(patch, { projectDir, scope: args.scope === 'global' ? 'global' : 'project' })
      : readLearningDistillationConfig({ projectDir })
    if (args.json) {
      console.log(JSON.stringify({ ok: true, updated: hasChanges, config: cfg }, null, 2))
      return
    }
    console.log(`Skills distillation: ${cfg.skillDistillation.enabled ? 'ON' : 'OFF'} | Prompts distillation: ${cfg.promptDistillation.enabled ? 'ON' : 'OFF'}`)
    console.log(`Budget controls: synthesis=${cfg.tokenControls.allowLlmSynthesis}, mergeSplit=${cfg.tokenControls.allowLlmSkillMergeSplit}, promptOpt=${cfg.tokenControls.allowLlmPromptOptimization}, injection=${cfg.tokenControls.allowSessionContextInjection}, reflexion=${cfg.tokenControls.allowBackgroundReflexion}, dailyBudget=${cfg.tokenControls.dailyTokenBudget}`)
  },
})

export const cortexDistillSkillsCommand = defineCommand({
  meta: {
    name: 'distill-skills',
    description: 'Plan or apply zero-token skill generation, self-evolution, classification, merge, and split',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview without writing files' },
    apply: { type: 'boolean', default: false, description: 'Apply planned skill updates (requires switch enabled or --force)' },
    force: { type: 'boolean', default: false, description: 'Allow preview/apply even when switch is off' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const plan = planSkillDistillation({ projectDir, forcePreview: args.force === true || args.apply !== true })
    if (args.apply && !args['dry-run']) {
      const result = applySkillDistillation({ projectDir, plan, allowWhenDisabled: args.force === true })
      if (!result.ok) process.exitCode = 1
      console.log(args.json ? JSON.stringify({ plan, result }, null, 2) : `Applied skills distillation: gen=${result.generated.length}, evo=${result.evolved.length}, merge=${result.merged.length}, split=${result.split.length}${result.blockedReason ? ` (blocked: ${result.blockedReason})` : ''}`)
      return
    }
    console.log(args.json ? JSON.stringify(plan, null, 2) : `Skills plan: scanned=${plan.scannedSkillsCount}, gen=${plan.generations.length}, evo=${plan.evolutions.length}, merge=${plan.merges.length}, split=${plan.splits.length}`)
  },
})

export const cortexDistillPromptsCommand = defineCommand({
  meta: {
    name: 'distill-prompts',
    description: 'Capture, deduplicate, score, and optimize high-frequency quality prompts (zero-token by default)',
  },
  args: {
    dir: { type: 'string', default: process.cwd(), description: 'Project directory' },
    capture: { type: 'string', description: 'Capture a prompt sample text before planning' },
    'dry-run': { type: 'boolean', default: false, description: 'Preview without saving prompts' },
    apply: { type: 'boolean', default: false, description: 'Persist curated prompts into CustomPromptStore' },
    'prune-duplicates': { type: 'boolean', default: false, description: 'Remove redundant duplicate project prompts' },
    force: { type: 'boolean', default: false, description: 'Bypass disabled switch guard' },
    json: { type: 'boolean', default: false },
  },
  run({ args }) {
    const projectDir = resolve(String(args.dir ?? process.cwd()))
    const captureText = args.capture ? String(args.capture).trim() : ''
    if (captureText) {
      capturePromptSignal({ projectDir, text: captureText, source: 'cli', force: args.force === true })
    }
    const plan = planPromptDistillation({ projectDir, forcePreview: args.force === true || args.apply !== true })
    if (args.apply && !args['dry-run']) {
      const result = applyPromptDistillation({
        projectDir,
        plan,
        pruneDuplicates: args['prune-duplicates'] === true,
        allowWhenDisabled: args.force === true,
      })
      if (!result.ok) process.exitCode = 1
      console.log(args.json ? JSON.stringify({ plan, result }, null, 2) : `Applied prompt distillation: saved=${result.savedIds.length}, pruned=${result.prunedDuplicateIds.length}${result.blockedReason ? ` (blocked: ${result.blockedReason})` : ''}`)
      return
    }
    console.log(args.json ? JSON.stringify(plan, null, 2) : `Prompt plan: candidates=${plan.candidates.length}, duplicateClusters=${plan.duplicateClusters.length}, skippedBuiltin=${plan.skippedBuiltinDuplicates}, filtered=${plan.filteredOutCount}`)
  },
})

export const cortexCommand = defineCommand({
  meta: {
    name: 'cortex',
    description: 'SCALE Cortex — Evidence-driven continuous learning and governance evolution',
  },
  subCommands: {
    extract: cortexExtractCommand,
    inject: cortexInjectCommand,
    metrics: cortexMetricsCommand,
    evolve: cortexEvolveCommand,
    promote: cortexPromoteCommand,
    'memloom-sync': cortexMemloomSyncCommand,
    'distill-config': cortexDistillConfigCommand,
    'distill-skills': cortexDistillSkillsCommand,
    'distill-prompts': cortexDistillPromptsCommand,
    approve: cortexApproveCommand,
    reject: cortexRejectCommand,
    verify: cortexVerifyCommand,
    repair: cortexRepairCommand,
    apply: cortexApplyCommand,
    audit: cortexAuditCommand,
    restore: cortexRestoreCommand,
  },
})
