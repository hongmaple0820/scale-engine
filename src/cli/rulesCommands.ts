import { defineCommand } from 'citty'
import { auditRepoRules, buildShieldPromotionSnippets } from '../prompts/RulesAuditor.js'
import { printJsonOrText, resolveRepoDir } from './cliUtils.js'

export const rulesCommand = defineCommand({
  meta: {
    name: 'rules',
    description: 'Audit resident rule tokens, duplicate skills, and Correction Pyramid promotion candidates',
  },
  subCommands: {
    audit: defineCommand({
      meta: { name: 'audit', description: 'Audit resident rules against token budget and duplicate skills' },
      args: {
        dir: { type: 'string', description: 'Repository directory' },
        budget: { type: 'string', default: '1500', description: 'Resident token budget ceiling' },
        prune: { type: 'boolean', default: false, description: 'Write audit baseline artifact (.scale/rules-audit.json)' },
        'emit-shield': { type: 'boolean', default: false, description: 'Output Shield/ESLint hard-gate snippets replacing prose rules' },
        json: { type: 'boolean', default: false, description: 'Print JSON report' },
      },
      run({ args }) {
        const budget = Number.parseInt(String(args.budget ?? '1500'), 10) || 1500
        const report = auditRepoRules(resolveRepoDir(args.dir), {
          tokenBudget: budget,
          prune: Boolean(args.prune),
        })
        const shieldSnippets = args['emit-shield'] ? buildShieldPromotionSnippets(report) : undefined
        printJsonOrText(Boolean(args.json), shieldSnippets ? { ...report, shieldSnippets } : report, () => {
          console.log(`Resident Rule Tokens: ${report.residentRuleTokens}/${report.tokenBudget} (${report.withinBudget ? 'PASS' : 'OVER BUDGET'})`)
          for (const file of report.residentFiles) {
            console.log(`  - ${file.path}: ${file.tokens} tokens (${file.bytes} B)`)
          }
          console.log(`Duplicate Skill Pairs: ${report.duplicateSkills.length}`)
          console.log(`Stack Mismatches: ${report.stackMismatches.length}`)
          console.log(`Shield/Lint Promotion Candidates: ${report.shieldCandidates.length}`)
          if (report.recommendations.length > 0) {
            console.log('Recommendations:')
            for (const rec of report.recommendations) console.log(`  * ${rec}`)
          }
          if (shieldSnippets && shieldSnippets.length > 0) {
            console.log('\nShield / Hard-Gate Snippets:')
            for (const item of shieldSnippets) {
              console.log(`--- [${item.targetGate}] ${item.summary} ---\n${item.snippet}`)
            }
          }
        })
      },
    }),
  },
})
