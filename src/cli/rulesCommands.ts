import { defineCommand } from 'citty'
import { auditRepoRules } from '../prompts/RulesAuditor.js'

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
        json: { type: 'boolean', default: false, description: 'Print JSON report' },
      },
      run({ args }) {
        const budget = Number.parseInt(String(args.budget ?? '1500'), 10) || 1500
        const report = auditRepoRules(args.dir ? String(args.dir) : process.cwd(), {
          tokenBudget: budget,
          prune: Boolean(args.prune),
        })
        if (args.json) {
          console.log(JSON.stringify(report, null, 2))
          return
        }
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
      },
    }),
  },
})
