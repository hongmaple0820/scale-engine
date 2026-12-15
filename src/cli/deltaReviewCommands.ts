import { defineCommand } from 'citty'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PROJECT_DIR, isTruthyFlag } from './engineBootstrap.js'
import { buildDeltaReviewPack, renderDeltaReviewPackMarkdown } from '../review/DeltaReviewPack.js'
import { classifyDiffRiskTier } from '../workflow/MultiLangLeftShiftGate.js'

export const deltaReviewCommand = defineCommand({
  meta: {
    name: 'review-delta',
    description: 'Build a compact R1..R2 delta review pack and classify diff risk tier (T0/T1/T2)',
  },
  args: {
    base: { type: 'string', required: true, description: 'Base git ref or commit SHA (e.g. R1_SHA or main)' },
    head: { type: 'string', default: 'HEAD', description: 'Head git ref or commit SHA' },
    dir: { type: 'string', default: PROJECT_DIR, description: 'Repository directory' },
    'r1-findings': { type: 'string', description: 'Path to R1 findings Markdown or JSON file' },
    out: { type: 'string', description: 'Write Markdown delta review pack to file' },
    'max-diff-chars': { type: 'string', default: '12000', description: 'Maximum diff characters in pack' },
    'classify-only': { type: 'boolean', default: false, description: 'Only classify T0/T1/T2 risk tier without emitting full diff' },
    json: { type: 'boolean', default: false, description: 'Output machine-readable JSON' },
  },
  run({ args }) {
    const repoDir = resolve(String(args.dir ?? PROJECT_DIR))
    const baseRef = String(args.base)
    const headRef = String(args.head ?? 'HEAD')

    if (isTruthyFlag(args['classify-only'])) {
      const namesRaw = execFileSync('git', ['--no-optional-locks', 'diff', '--name-only', `${baseRef}..${headRef}`], {
        cwd: repoDir,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      const files = namesRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      const classification = classifyDiffRiskTier(files)
      if (isTruthyFlag(args.json)) {
        console.log(JSON.stringify(classification, null, 2))
      } else {
        console.log(`Risk Tier: ${classification.tier} (${classification.recommendedReview})`)
        console.log(`Files: ${classification.fileCount} | Est. Savings: ~${classification.estimatedTokenSavingsPct}%`)
        for (const reason of classification.reasons) console.log(`  - ${reason}`)
      }
      return
    }

    const pack = buildDeltaReviewPack({
      repoDir,
      baseRef,
      headRef,
      r1FindingsPath: args['r1-findings'] ? String(args['r1-findings']) : undefined,
      maxDiffChars: Number.parseInt(String(args['max-diff-chars'] ?? '12000'), 10) || 12_000,
    })

    const markdown = renderDeltaReviewPackMarkdown(pack)
    if (args.out) {
      const outPath = resolve(repoDir, String(args.out))
      writeFileSync(outPath, markdown, 'utf-8')
    }

    if (isTruthyFlag(args.json)) {
      console.log(JSON.stringify(pack, null, 2))
      return
    }

    console.log(markdown)
  },
})
