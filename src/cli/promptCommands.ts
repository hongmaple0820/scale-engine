import { defineCommand } from 'citty'
import { optimizeCodingPrompt, type PromptOptimizationLanguageInput } from '../prompts/PromptOptimizer.js'
import { alignPrompt } from '../prompts/PromptAlignmentEngine.js'
import { reframePrompt, type ReframeDomain } from '../prompts/DomainReframer.js'
import { sharpenPrompt } from '../prompts/PromptSharpener.js'
import { buildBroSummary } from '../prompts/CrossSessionBrief.js'
import { createArenaPlan } from '../prompts/ArenaWorkflow.js'
import { getDefaultPromptCatalog } from '../prompts/PromptCatalog.js'

export const promptCommand = defineCommand({
  meta: { name: 'prompt', description: 'pstack prompt alignment, reframing, sharpening, /bro, /arena, and catalog utilities' },
  subCommands: {
    optimize: defineCommand({
      meta: { name: 'optimize', description: 'Rewrite a raw coding instruction into a structured executable prompt with ProofContract' },
      args: {
        input: { type: 'string', alias: 'i', description: 'Raw prompt text' },
        title: { type: 'string', description: 'Optional task title' },
        language: { type: 'string', default: 'auto', description: 'Output language: auto, zh, or en' },
        level: { type: 'string', description: 'Task level hint: S, M, L, or CRITICAL' },
        files: { type: 'string', description: 'Comma-separated relevant files' },
        service: { type: 'string', description: 'Comma-separated relevant services' },
        'success-criteria': { type: 'string', alias: 'c', description: 'Comma-separated acceptance criteria' },
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const rawPrompt = String(args.input ?? '').trim()
        const report = optimizeCodingPrompt({
          rawPrompt,
          title: args.title ? String(args.title) : undefined,
          language: normalizeLanguage(args.language),
          level: args.level ? String(args.level) : undefined,
          files: splitCsv(args.files),
          services: splitCsv(args.service),
          successCriteria: splitCsv(args['success-criteria']),
          cwd: args.dir ? String(args.dir) : undefined,
        })

        if (args.json) {
          console.log(JSON.stringify(report, null, 2))
          return
        }

        console.log(report.optimizedPrompt)
        console.log('')
        console.log(`Quality score: ${report.quality.score}/100`)
        if (report.quality.missingInfo.length > 0) {
          console.log(`Missing info: ${report.quality.missingInfo.join(', ')}`)
        }
      },
    }),

    align: defineCommand({
      meta: { name: 'align', description: '3-sentence goal restatement + single-question adaptive grilling' },
      args: {
        input: { type: 'string', alias: 'i', description: 'Raw prompt text' },
        answers: { type: 'string', description: 'JSON map of previous answers, e.g. {"scope-depth":"root-cause"}' },
        language: { type: 'string', default: 'auto', description: 'auto, zh, or en' },
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const rawPrompt = String(args.input ?? '').trim()
        const parsedAnswers = args.answers ? JSON.parse(String(args.answers)) as Record<string, string> : undefined
        const result = alignPrompt({
          rawPrompt,
          answers: parsedAnswers,
          language: normalizeLanguage(args.language),
          cwd: args.dir ? String(args.dir) : undefined,
        })
        if (args.json) {
          console.log(JSON.stringify(result, null, 2))
          return
        }
        console.log(result.alignedPrompt)
        if (result.nextQuestion) {
          console.log('')
          console.log(`Next question [${result.nextQuestion.id}]: ${result.nextQuestion.question}`)
          for (const opt of result.nextQuestion.options) {
            console.log(`  - ${opt.id}: ${opt.label}`)
          }
        }
      },
    }),

    reframe: defineCommand({
      meta: { name: 'reframe', description: 'Translate vague intent into 8-12 domain architectural primitives' },
      args: {
        input: { type: 'string', alias: 'i', description: 'Raw prompt text' },
        domain: { type: 'string', description: 'Optional domain override' },
        terms: { type: 'string', description: 'Comma-separated selected terms' },
        language: { type: 'string', default: 'auto', description: 'auto, zh, or en' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const result = reframePrompt({
          rawPrompt: String(args.input ?? '').trim(),
          domain: args.domain ? String(args.domain) as ReframeDomain : undefined,
          selectedTerms: splitCsv(args.terms),
          language: normalizeLanguage(args.language),
        })
        if (args.json) {
          console.log(JSON.stringify(result, null, 2))
          return
        }
        console.log(result.reframedPrompt)
      },
    }),

    sharpen: defineCommand({
      meta: { name: 'sharpen', description: 'Focus on the primary bottleneck and enforce root-cause depth' },
      args: {
        input: { type: 'string', alias: 'i', description: 'Raw prompt text' },
        files: { type: 'string', description: 'Comma-separated relevant files' },
        language: { type: 'string', default: 'auto', description: 'auto, zh, or en' },
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const result = sharpenPrompt({
          rawPrompt: String(args.input ?? '').trim(),
          files: splitCsv(args.files),
          language: normalizeLanguage(args.language),
          cwd: args.dir ? String(args.dir) : undefined,
        })
        if (args.json) {
          console.log(JSON.stringify(result, null, 2))
          return
        }
        console.log(result.sharpenedPrompt)
      },
    }),

    bro: defineCommand({
      meta: { name: 'bro', description: '30-second plain-language cross-session decision brief' },
      args: {
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const summary = buildBroSummary(args.dir ? String(args.dir) : process.cwd())
        if (args.json) {
          console.log(JSON.stringify(summary, null, 2))
          return
        }
        console.log(summary.plainTextSummary)
      },
    }),

    arena: defineCommand({
      meta: { name: 'arena', description: 'Generate isolated worktree multi-prototype comparison plan' },
      args: {
        goal: { type: 'string', alias: 'g', description: 'Goal for prototype comparison' },
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const goal = String(args.goal ?? '').trim() || 'Compare architectural prototypes'
        const plan = createArenaPlan({
          goal,
          cwd: args.dir ? String(args.dir) : process.cwd(),
        })
        if (args.json) {
          console.log(JSON.stringify(plan, null, 2))
          return
        }
        console.log(`Arena ${plan.arenaId}: ${plan.goal}`)
        for (const c of plan.candidates) {
          console.log(`- ${c.id} (${c.label}): ${c.approach} -> ${c.worktreePath}`)
        }
        console.log(`Verify: ${plan.verifyCommands.join(' && ')}`)
      },
    }),

    catalog: defineCommand({
      meta: { name: 'catalog', description: 'List or render unified PromptCatalog contracts' },
      args: {
        id: { type: 'string', description: 'Template ID to render' },
        kind: { type: 'string', description: 'Filter by kind: vibe, phase, pstack' },
        app: { type: 'string', description: 'App name for rendering' },
        scenario: { type: 'string', description: 'Scenario for rendering' },
        dir: { type: 'string', description: 'Repository directory' },
        json: { type: 'boolean', default: false, description: 'Print JSON output' },
      },
      run({ args }) {
        const catalog = getDefaultPromptCatalog()
        if (args.id) {
          const rendered = catalog.render(String(args.id), {
            appName: args.app ? String(args.app) : undefined,
            scenario: args.scenario ? String(args.scenario) : undefined,
            cwd: args.dir ? String(args.dir) : undefined,
          })
          if (!rendered) {
            console.error(`Unknown catalog template: ${String(args.id)}`)
            process.exit(1)
          }
          if (args.json) {
            console.log(JSON.stringify({ id: args.id, rendered }, null, 2))
            return
          }
          console.log(rendered)
          return
        }
        const kind = args.kind === 'vibe' || args.kind === 'phase' || args.kind === 'pstack' ? args.kind : undefined
        const items = catalog.list(kind)
        if (args.json) {
          console.log(JSON.stringify(items.map(({ body: _b, ...rest }) => rest), null, 2))
          return
        }
        for (const item of items) {
          console.log(`${item.id} [${item.kind}/${item.phase}] - ${item.title}`)
        }
      },
    }),
  },
})

function normalizeLanguage(value: unknown): PromptOptimizationLanguageInput {
  const normalized = String(value ?? 'auto').trim().toLowerCase()
  if (normalized === 'zh' || normalized === 'en' || normalized === 'auto') return normalized
  throw new Error(`Invalid language "${String(value)}"; expected auto, zh, or en.`)
}

function splitCsv(value: unknown): string[] {
  if (!value) return []
  return String(value)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
}
