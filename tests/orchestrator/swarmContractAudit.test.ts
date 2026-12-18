import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  auditRepoGovernanceContract,
  auditSwarmContract,
  estimateCjkAwareTokens,
  formatSwarmContractReport,
  type CombinedOrchAuditReport,
  type SwarmContractSpec,
} from '../../src/orchestrator/SwarmContractAudit.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function writeRepoFile(root: string, relPath: string, content: string): void {
  const abs = join(root, relPath)
  mkdirSync(join(abs, '..'), { recursive: true })
  writeFileSync(abs, content, 'utf-8')
}

function validAgentsDoc(extra = ''): string {
  return [
    '# AGENTS.md',
    '',
    '- Verification gate: run `npm run typecheck` and `vitest` before completion.',
    '- Redline: never run `git push`, never touch `.env*` or `secrets/`, and do not use `any`.',
    '- Review policy: author lanes and independent `@verifier` must remain separate.',
    extra,
  ].filter(Boolean).join('\n')
}

function validPolicyDoc(overrides?: { maxParallel?: number; maxTurns?: number; timeoutMinutes?: number }): string {
  const maxParallel = overrides?.maxParallel ?? 3
  const maxTurns = overrides?.maxTurns ?? 50
  const timeoutMinutes = overrides?.timeoutMinutes ?? 30
  return [
    '---',
    'version: 1',
    'polling:',
    `  maxParallelWorkspaces: ${maxParallel}`,
    'agent:',
    `  maxTurns: ${maxTurns}`,
    `  timeoutMinutes: ${timeoutMinutes}`,
    '---',
    '# SCALE Policy',
  ].join('\n')
}

function makeValidSwarmSpec(): SwarmContractSpec {
  return {
    goal: 'Deliver Anti-MAST orchestration audit gate and E2E ACI audit gate',
    requireIndependentVerifier: true,
    lanes: [
      {
        id: 'orch-gate',
        role: 'author',
        ownedPaths: ['src/orchestrator/SwarmContractAudit.ts', 'src/cli/orchCommands.ts'],
        doneCriteria: 'typecheck, eslint, and swarmContractAudit vitest pass',
        maxTurns: 40,
        timeoutMinutes: 30,
      },
      {
        id: 'e2e-gate',
        role: 'author',
        ownedPaths: ['src/qa/', 'src/cli/qaCommands.ts'],
        doneCriteria: 'typecheck, eslint, and e2eAciAudit vitest pass',
        maxTurns: 40,
        timeoutMinutes: 30,
      },
      {
        id: 'verifier',
        role: 'verifier',
        ownedPaths: [],
        doneCriteria: 'All repo checks verified read-only with real command outputs',
      },
    ],
    handoffs: [
      {
        from: 'orch-gate',
        to: 'verifier',
        artifact: 'src/orchestrator/SwarmContractAudit.ts + src/cli/orchCommands.ts',
        evidenceRequired: 'typecheck, eslint, vitest, and live orch audit CLI output',
      },
      {
        from: 'e2e-gate',
        to: 'verifier',
        artifact: 'src/qa/* + src/cli/qaCommands.ts',
        evidenceRequired: 'typecheck, eslint, vitest, and live qa audit CLI output',
      },
    ],
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('SwarmContractAudit — repo governance contract', () => {
  it('estimates CJK-aware tokens using Math.ceil(cjk * 0.7 + other / 4)', () => {
    expect(estimateCjkAwareTokens('')).toBe(0)
    expect(estimateCjkAwareTokens('abcd')).toBe(1)
    expect(estimateCjkAwareTokens('你好世界')).toBe(Math.ceil(4 * 0.7))
    expect(estimateCjkAwareTokens('你好abcd')).toBe(Math.ceil(2 * 0.7 + 4 / 4))
  })

  it('passes audit on the scale-engine repository itself', () => {
    const repoRoot = resolve('.')
    const report = auditRepoGovernanceContract(repoRoot, { strict: true })

    expect(report.ok).toBe(true)
    expect(report.errors).toBe(0)
    expect(report.warnings).toBe(0)
    expect(report.alwaysOnFiles.map(f => f.path)).toEqual(['AGENTS.md', 'GEMINI.md', 'CLAUDE.md'])
    expect(report.totalAlwaysOnTokens).toBeLessThanOrEqual(1500)
  })

  it('passes when relative refs exclude *.local.*, URLs, globs, and <...> placeholders', () => {
    const dir = makeTempDir('scale-audit-refs-ok-')
    writeRepoFile(dir, 'docs/guide.md', '# Guide\n')
    writeRepoFile(
      dir,
      'AGENTS.md',
      validAgentsDoc([
        '- See [Guide](docs/guide.md) and `docs/guide.md`.',
        '- Ignore `config/secrets.local.json`, `https://example.com/docs/missing.md`, `src/*.ts`, and `<path/to/output.md>`.',
      ].join('\n')),
    )
    writeRepoFile(dir, 'SCALE_POLICY.md', validPolicyDoc())

    const report = auditRepoGovernanceContract(dir, { strict: true })
    expect(report.ok).toBe(true)
    expect(report.findings).toHaveLength(0)
  })

  it('fails always-on-present when AGENTS.md, GEMINI.md, and CLAUDE.md are all missing', () => {
    const dir = makeTempDir('scale-audit-missing-docs-')
    const report = auditRepoGovernanceContract(dir)

    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.ruleId === 'always-on-present' && f.severity === 'error')).toBe(true)
  })

  it('fails always-on-budget when always-on docs exceed maxTokens', () => {
    const dir = makeTempDir('scale-audit-budget-')
    const filler = '规范'.repeat(400)
    writeRepoFile(dir, 'AGENTS.md', validAgentsDoc(filler))

    const report = auditRepoGovernanceContract(dir, { maxTokens: 200 })
    expect(report.ok).toBe(false)
    expect(report.totalAlwaysOnTokens).toBeGreaterThan(200)
    expect(report.findings.some(f => f.ruleId === 'always-on-budget' && f.severity === 'error')).toBe(true)
  })

  it('fails verification-gate-command and redline-boundaries when missing', () => {
    const dir = makeTempDir('scale-audit-no-gates-')
    writeRepoFile(dir, 'AGENTS.md', '# AGENTS.md\n\nPlease write clean code and coordinate with @verifier.\n')

    const report = auditRepoGovernanceContract(dir)
    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.ruleId === 'verification-gate-command' && f.severity === 'error')).toBe(true)
    expect(report.findings.some(f => f.ruleId === 'redline-boundaries' && f.severity === 'error')).toBe(true)
  })

  it('fails no-dead-doc-refs when a relative file path or markdown link does not exist', () => {
    const dir = makeTempDir('scale-audit-dead-ref-')
    writeRepoFile(
      dir,
      'AGENTS.md',
      validAgentsDoc('- Broken ref: `docs/missing/guide.md` and [Missing](scripts/nonexistent.ps1).'),
    )

    const report = auditRepoGovernanceContract(dir)
    expect(report.ok).toBe(false)
    const deadRefs = report.findings.filter(f => f.ruleId === 'no-dead-doc-refs' && f.severity === 'error')
    expect(deadRefs.length).toBeGreaterThanOrEqual(2)
  })

  it('warns on author-reviewer-separation and fails only in strict mode', () => {
    const dir = makeTempDir('scale-audit-review-sep-')
    writeRepoFile(
      dir,
      'AGENTS.md',
      '# AGENTS.md\n- Run `npm test` before done.\n- Redline: never run `git push`.\n',
    )

    const relaxed = auditRepoGovernanceContract(dir, { strict: false })
    expect(relaxed.ok).toBe(true)
    expect(relaxed.warnings).toBe(1)
    expect(relaxed.findings[0]?.ruleId).toBe('author-reviewer-separation')
    expect(relaxed.findings[0]?.severity).toBe('warn')

    const strictReport = auditRepoGovernanceContract(dir, { strict: true })
    expect(strictReport.ok).toBe(false)
  })

  it('fails orchestrator-policy-budget when SCALE_POLICY.md budgets are out of bounds or malformed', () => {
    const dir = makeTempDir('scale-audit-policy-bounds-')
    writeRepoFile(dir, 'AGENTS.md', validAgentsDoc())
    writeRepoFile(dir, 'SCALE_POLICY.md', validPolicyDoc({ maxParallel: 24, maxTurns: 600, timeoutMinutes: 300 }))

    const outOfBounds = auditRepoGovernanceContract(dir)
    expect(outOfBounds.ok).toBe(false)
    const policyErrors = outOfBounds.findings.filter(f => f.ruleId === 'orchestrator-policy-budget' && f.severity === 'error')
    expect(policyErrors).toHaveLength(3)

    writeRepoFile(dir, 'SCALE_POLICY.md', '# No frontmatter here\n')
    const malformed = auditRepoGovernanceContract(dir)
    expect(malformed.ok).toBe(false)
    expect(malformed.findings.some(f => f.ruleId === 'orchestrator-policy-budget' && f.severity === 'error')).toBe(true)
  })
})

describe('SwarmContractAudit — Anti-MAST swarm contract', () => {
  it('passes a valid disjoint multi-lane contract with independent verifier', () => {
    const report = auditSwarmContract(makeValidSwarmSpec(), { strict: true })
    expect(report.ok).toBe(true)
    expect(report.errors).toBe(0)
    expect(report.warnings).toBe(0)
  })

  it('does not falsely collide sibling prefixes like src/qa and src/qaCommands.ts', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes[0].ownedPaths = ['src/qaCommands.ts']
    spec.lanes[1].ownedPaths = ['src/qa']

    const report = auditSwarmContract(spec, { strict: true })
    expect(report.ok).toBe(true)
  })

  it('fails goal-defined [FM-1.1] when goal is empty', () => {
    const spec = makeValidSwarmSpec()
    spec.goal = '   '

    const report = auditSwarmContract(spec)
    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.ruleId === 'goal-defined' && f.mastCode === 'FM-1.1')).toBe(true)
  })

  it('fails unique-lane-ids [FM-1.3] on duplicate or empty lane ids', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes[1].id = 'orch-gate'
    spec.lanes.push({ id: '  ', role: 'monitor', ownedPaths: [] })

    const report = auditSwarmContract(spec)
    expect(report.ok).toBe(false)
    const idFindings = report.findings.filter(f => f.ruleId === 'unique-lane-ids' && f.mastCode === 'FM-1.3')
    expect(idFindings.length).toBe(2)
  })

  it('fails disjoint-write-ownership [FM-2.2] on normalized exact and parent/child overlaps', () => {
    const exactSpec = makeValidSwarmSpec()
    exactSpec.lanes[0].ownedPaths = ['./src/cli/orchCommands.ts']
    exactSpec.lanes[1].ownedPaths = ['src\\cli\\orchCommands.ts']
    const exactReport = auditSwarmContract(exactSpec)
    expect(exactReport.ok).toBe(false)
    expect(exactReport.findings.some(f => f.ruleId === 'disjoint-write-ownership' && f.mastCode === 'FM-2.2')).toBe(true)

    const nestedSpec = makeValidSwarmSpec()
    nestedSpec.lanes[0].ownedPaths = ['src/orchestrator/']
    nestedSpec.lanes[1].ownedPaths = ['src/orchestrator/SwarmContractAudit.ts']
    const nestedReport = auditSwarmContract(nestedSpec)
    expect(nestedReport.ok).toBe(false)
    expect(nestedReport.findings.some(f => f.ruleId === 'disjoint-write-ownership' && f.mastCode === 'FM-2.2')).toBe(true)
  })

  it('fails verifier-read-only [FM-3.1] when verifier owns any path', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes[2].ownedPaths = ['tests/orchestrator/swarmContractAudit.test.ts']

    const report = auditSwarmContract(spec)
    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.ruleId === 'verifier-read-only' && f.mastCode === 'FM-3.1')).toBe(true)
  })

  it('fails independent-verifier-present [FM-3.2] unless requireIndependentVerifier is false', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes = spec.lanes.filter(l => l.role !== 'verifier')
    spec.handoffs = []

    const requiredReport = auditSwarmContract(spec)
    expect(requiredReport.ok).toBe(false)
    expect(
      requiredReport.findings.some(f => f.ruleId === 'independent-verifier-present' && f.mastCode === 'FM-3.2'),
    ).toBe(true)

    spec.requireIndependentVerifier = false
    const waivedReport = auditSwarmContract(spec)
    expect(waivedReport.ok).toBe(true)
  })

  it('fails done-criteria-defined [FM-1.2] when author or verifier lacks doneCriteria', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes[0].doneCriteria = ''
    spec.lanes[2].doneCriteria = undefined

    const report = auditSwarmContract(spec)
    expect(report.ok).toBe(false)
    const findings = report.findings.filter(f => f.ruleId === 'done-criteria-defined' && f.mastCode === 'FM-1.2')
    expect(findings).toHaveLength(2)
  })

  it('fails handoff-integrity [FM-2.4] on bad lane refs, self-handoff, or missing artifact/evidence', () => {
    const spec = makeValidSwarmSpec()
    spec.handoffs = [
      { from: 'missing-from', to: 'verifier', artifact: 'a.ts', evidenceRequired: 'vitest' },
      { from: 'orch-gate', to: 'missing-to', artifact: 'a.ts', evidenceRequired: 'vitest' },
      { from: 'orch-gate', to: 'orch-gate', artifact: 'a.ts', evidenceRequired: 'vitest' },
      { from: 'orch-gate', to: 'verifier', artifact: '   ', evidenceRequired: '' },
    ]

    const report = auditSwarmContract(spec)
    expect(report.ok).toBe(false)
    const findings = report.findings.filter(f => f.ruleId === 'handoff-integrity' && f.mastCode === 'FM-2.4')
    expect(findings.length).toBe(5)
  })

  it('warns on budget-guardrails [FM-1.5] when author lacks bounded maxTurns or timeoutMinutes', () => {
    const spec = makeValidSwarmSpec()
    spec.lanes[0].maxTurns = 250
    spec.lanes[1].timeoutMinutes = undefined

    const relaxed = auditSwarmContract(spec, { strict: false })
    expect(relaxed.ok).toBe(true)
    const warnings = relaxed.findings.filter(f => f.ruleId === 'budget-guardrails' && f.mastCode === 'FM-1.5')
    expect(warnings).toHaveLength(2)

    const strictReport = auditSwarmContract(spec, { strict: true })
    expect(strictReport.ok).toBe(false)
  })

  it('formats repo, swarm, and combined audit reports for terminal display', () => {
    const repoReport = auditRepoGovernanceContract(resolve('.'))
    const swarmReport = auditSwarmContract(makeValidSwarmSpec())
    const combined: CombinedOrchAuditReport = {
      ok: repoReport.ok && swarmReport.ok,
      projectDir: repoReport.projectDir,
      strict: false,
      repo: repoReport,
      swarm: swarmReport,
    }

    const formatted = formatSwarmContractReport(combined)
    expect(formatted).toContain('SCALE Repo Governance Audit — PASS')
    expect(formatted).toContain('SCALE Anti-MAST Swarm Contract Audit — PASS')
    expect(formatted).toContain('Overall: PASS')
  })
})
