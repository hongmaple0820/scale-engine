import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { estimateTokens } from '../context/ContextBudget.js'

export interface RulesAuditFile {
  path: string
  bytes: number
  tokens: number
  kind: 'resident' | 'rule' | 'skill'
}

export interface DuplicateSkillPair {
  canonical: string
  duplicate: string
  reason: string
}

export interface StackMismatchFinding {
  path: string
  finding: string
}

export interface ShieldPromotionCandidate {
  sourcePath: string
  ruleSummary: string
  targetGate: 'tsc' | 'eslint' | 'shield-policy' | 'test'
}

export interface ShieldPromotionSnippet {
  id: string
  targetGate: 'tsc' | 'eslint' | 'shield-policy' | 'test'
  summary: string
  snippet: string
}

export interface RulesAuditReport {
  cwd: string
  tokenBudget: number
  residentRuleTokens: number
  withinBudget: boolean
  residentFiles: RulesAuditFile[]
  duplicateSkills: DuplicateSkillPair[]
  stackMismatches: StackMismatchFinding[]
  optionalReferenceMatches: StackMismatchFinding[]
  shieldCandidates: ShieldPromotionCandidate[]
  prunedActions: string[]
  recommendations: string[]
}

const KNOWN_OVERLAPPING_SKILLS: Array<[string, string, string]> = [
  ['planning', 'PLAN', 'Duplicate planning skill directories (lowercase vs uppercase phase folder)'],
  ['code-review', 'REVIEW', 'Duplicate code review instructions across code-review/ and REVIEW/'],
  ['fix', 'BUILD', 'Overlapping implementation/fix workflows across fix/ and BUILD/'],
  ['tdd', 'VERIFY', 'Overlapping testing guidance across tdd/ and VERIFY/'],
  ['release', 'SHIP', 'Overlapping release/commit workflows across release/ and SHIP/'],
]

function detectRepoStack(cwd: string): Set<string> {
  const stack = new Set<string>()
  const pkgPath = join(cwd, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8')) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
      }
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
        stack.add(dep.toLowerCase())
      }
    } catch {
      // ignore
    }
  }
  if (existsSync(join(cwd, 'tsconfig.json'))) stack.add('typescript')
  return stack
}

function collectMarkdownFiles(dir: string, cwd: string, out: string[]): void {
  if (!existsSync(dir)) return
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectMarkdownFiles(abs, cwd, out)
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      out.push(relative(cwd, abs).replace(/\\/g, '/'))
    }
  }
}

export function auditRepoRules(
  cwd: string = process.cwd(),
  options: { tokenBudget?: number; prune?: boolean } = {},
): RulesAuditReport {
  const tokenBudget = options.tokenBudget ?? 1500
  const residentCandidates = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.cursorrules',
    'standards/constitution.md',
  ]

  const residentFiles: RulesAuditFile[] = []
  for (const rel of residentCandidates) {
    const abs = join(cwd, rel)
    if (!existsSync(abs)) continue
    const content = readFileSync(abs, 'utf-8')
    residentFiles.push({
      path: rel,
      bytes: Buffer.byteLength(content, 'utf-8'),
      tokens: estimateTokens(content),
      kind: 'resident',
    })
  }

  // Also check .agent/rules/*.md with always_on
  const agentRulesDir = join(cwd, '.agent', 'rules')
  const agentRulePaths: string[] = []
  collectMarkdownFiles(agentRulesDir, cwd, agentRulePaths)
  for (const rel of agentRulePaths) {
    const content = readFileSync(join(cwd, rel), 'utf-8')
    if (/trigger:\s*always_on/i.test(content)) {
      residentFiles.push({
        path: rel,
        bytes: Buffer.byteLength(content, 'utf-8'),
        tokens: estimateTokens(content),
        kind: 'resident',
      })
    }
  }

  const residentRuleTokens = residentFiles.reduce((sum, f) => sum + f.tokens, 0)
  const withinBudget = residentRuleTokens <= tokenBudget

  // Duplicate skill detection in .scale/skills/
  const skillsRoot = join(cwd, '.scale', 'skills')
  const skillDirs = new Set<string>()
  if (existsSync(skillsRoot)) {
    for (const entry of readdirSync(skillsRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) skillDirs.add(entry.name)
    }
  }

  const duplicateSkills: DuplicateSkillPair[] = []
  for (const [canonical, duplicate, reason] of KNOWN_OVERLAPPING_SKILLS) {
    if (skillDirs.has(canonical) && skillDirs.has(duplicate)) {
      duplicateSkills.push({
        canonical: `.scale/skills/${canonical}`,
        duplicate: `.scale/skills/${duplicate}`,
        reason,
      })
    }
  }

  // Stack mismatch & Correction-Pyramid promotion candidates across rules & standards
  const repoStack = detectRepoStack(cwd)
  const isNodeVueTsRepo = repoStack.has('typescript') && !existsSync(join(cwd, 'pom.xml')) && !existsSync(join(cwd, 'build.gradle'))
  const scanMd: string[] = []
  collectMarkdownFiles(join(cwd, 'rules'), cwd, scanMd)
  collectMarkdownFiles(join(cwd, 'standards'), cwd, scanMd)

  const stackMismatches: StackMismatchFinding[] = []
  const optionalReferenceMatches: StackMismatchFinding[] = []
  const shieldCandidates: ShieldPromotionCandidate[] = []

  const residentAndRulePaths = [...residentFiles.map(f => f.path), ...scanMd]
  for (const rel of residentAndRulePaths) {
    const abs = join(cwd, rel)
    if (!existsSync(abs)) continue
    const content = readFileSync(abs, 'utf-8')
    const isOptionalReferenceDoc = rel.startsWith('standards/modules/') || rel.startsWith('standards/skills/')

    if (isNodeVueTsRepo && /(Spring\s*Boot|MyBatis|uni-app|阿里巴巴.*Java|pom\.xml)/i.test(content)) {
      const target = isOptionalReferenceDoc ? optionalReferenceMatches : stackMismatches
      target.push({
        path: rel,
        finding: 'References Java/Spring/MyBatis/uni-app conventions inside a TypeScript/Node repository',
      })
    }
    if (!repoStack.has('react') && /\bReact\b.*hooks|\bJSX\b/i.test(content) && repoStack.has('vue')) {
      const target = isOptionalReferenceDoc ? optionalReferenceMatches : stackMismatches
      target.push({
        path: rel,
        finding: 'References React rules inside a Vue repository',
      })
    }

    if (/(unused|未使用|noUnusedLocals|typecheck|tsc)/i.test(content)) {
      shieldCandidates.push({
        sourcePath: rel,
        ruleSummary: 'Type safety / unused locals check can be enforced deterministically by tsc/eslint',
        targetGate: 'tsc',
      })
    }
    if (/(secret|密钥|password|api[_-]?key|禁止提交.*dist|worktree)/i.test(content)) {
      shieldCandidates.push({
        sourcePath: rel,
        ruleSummary: 'Secret/artifact protection can be enforced via Shield PreToolUse policy + docs:health',
        targetGate: 'shield-policy',
      })
    }
  }

  const prunedActions: string[] = []
  if (options.prune) {
    const scaleDir = join(cwd, '.scale')
    if (!existsSync(scaleDir)) mkdirSync(scaleDir, { recursive: true })
    const auditOut = join(scaleDir, 'rules-audit.json')
    writeFileSync(
      auditOut,
      JSON.stringify(
        {
          auditedAt: new Date().toISOString(),
          tokenBudget,
          residentRuleTokens,
          withinBudget,
          duplicateSkills,
          stackMismatches,
          shieldCandidates,
        },
        null,
        2,
      ),
      'utf-8',
    )
    prunedActions.push(`Wrote rules audit baseline to .scale/rules-audit.json`)
  }

  const recommendations: string[] = []
  if (!withinBudget) {
    recommendations.push(
      `Resident rule tokens (${residentRuleTokens}) exceed budget (${tokenBudget}). Slim AGENTS.md / CLAUDE.md / standards/constitution.md to concise pointers and move details to on-demand docs/.`,
    )
  }
  if (duplicateSkills.length > 0) {
    recommendations.push(
      `Consolidate ${duplicateSkills.length} overlapping skill pairs in .scale/skills/ (keep canonical lowercase entries referenced by manifest.json).`,
    )
  }
  if (stackMismatches.length > 0) {
    recommendations.push(`Move ${stackMismatches.length} stack-mismatched rules out of resident scope.`)
  }

  return {
    cwd,
    tokenBudget,
    residentRuleTokens,
    withinBudget,
    residentFiles: residentFiles.sort((a, b) => b.tokens - a.tokens),
    duplicateSkills,
    stackMismatches,
    optionalReferenceMatches,
    shieldCandidates,
    prunedActions,
    recommendations,
  }
}

export function buildShieldPromotionSnippets(report: RulesAuditReport): ShieldPromotionSnippet[] {
  const seen = new Set<string>()
  const snippets: ShieldPromotionSnippet[] = []
  for (const cand of report.shieldCandidates) {
    if (seen.has(cand.targetGate)) continue
    seen.add(cand.targetGate)
    if (cand.targetGate === 'shield-policy') {
      snippets.push({
        id: 'promote-shield-protected-paths',
        targetGate: 'shield-policy',
        summary: cand.ruleSummary,
        snippet: [
          '- id: block-sensitive-artifacts-and-secrets',
          '  phase: pre_tool_use',
          '  action: block',
          '  paths: [".env*", "secrets/**", "dist/**", ".scale/audit/**"]',
          '  reason: "Enforced by Correction Pyramid hard gate instead of resident prose."',
        ].join('\n'),
      })
    } else if (cand.targetGate === 'tsc') {
      snippets.push({
        id: 'promote-tsc-eslint-strict',
        targetGate: 'tsc',
        summary: cand.ruleSummary,
        snippet: [
          '// tsconfig.json / eslint.config.mjs',
          '"noUnusedLocals": true,',
          '"noUnusedParameters": true,',
          '"@typescript-eslint/no-explicit-any": "error"',
        ].join('\n'),
      })
    }
  }
  return snippets
}
