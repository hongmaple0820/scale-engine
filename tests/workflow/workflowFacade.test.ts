import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { safeRmSync } from '../helpers/fs.js'
import {
  PROJECT_PROFILE_IDS,
  resolveWorkflowOrchestrationPlan,
} from '../../src/workflow/WorkflowProfileResolver.js'
import { readSkillOutcomes, recordSkillOutcome } from '../../src/skills/SkillOutcomeStore.js'
import {
  BUILTIN_CAPABILITY_MANIFESTS,
  DEFAULT_COMPLIANCE_TIER,
  INDUSTRY_OUTCOME_PROFILE_IDS,
  OUTCOME_PROFILE_IDS,
  PRIORITY_HOST_COMPILERS,
  createWorkflowFacade,
  deriveMinimumRiskLevel,
  inferOutcomeProfile,
  validateCapabilityManifest,
} from '../../src/workflow/WorkflowFacade.js'
import type { CapabilityManifestV1 } from '../../src/shared/workflowIrTypes.js'

let tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs) safeRmSync(dir)
  tempDirs = []
})

function makeWorkspace(): { projectDir: string; scaleDir: string } {
  const projectDir = mkdtempSync(join(tmpdir(), 'scale-workflow-facade-'))
  tempDirs.push(projectDir)
  return { projectDir, scaleDir: join(projectDir, '.scale') }
}

describe('CapabilityManifestV1 validation & risk derivation', () => {
  it('validates every built-in capability manifest with zero issues', () => {
    expect(BUILTIN_CAPABILITY_MANIFESTS.length).toBeGreaterThanOrEqual(30)
    for (const manifest of BUILTIN_CAPABILITY_MANIFESTS) {
      const result = validateCapabilityManifest(manifest)
      expect(result.valid, `Manifest "${manifest.id}" failed: ${JSON.stringify(result.issues)}`).toBe(true)
      expect(result.issues).toHaveLength(0)
    }
  })

  it('rejects under-declared riskLevel and missing allowlists', () => {
    const badManifest: CapabilityManifestV1 = {
      manifestVersion: 1,
      id: 'unsafe-shell-skill',
      kind: 'skill',
      name: 'Unsafe Shell',
      version: '1.0.0',
      summary: 'Runs arbitrary commands',
      sourceRepo: 'https://example.com/unsafe',
      track: 'engineering',
      domains: ['engineering'],
      tags: ['shell'],
      stages: ['BUILD'],
      role: 'alternative',
      verificationStatus: 'community',
      permissions: {
        fs: 'write-host',
        network: 'allowlisted-read',
        shell: 'allowlisted-build',
        secrets: 'raw-credentials',
        sideEffect: 'irreversible-external',
        riskLevel: 'P1', // under-declared: minimum is P3
      },
      license: {
        spdx: 'MIT',
        commercialUse: 'allowed',
        attributionRequired: true,
        dataResidency: 'local-only',
      },
      compatibility: { hosts: ['*'] },
    }

    expect(deriveMinimumRiskLevel(badManifest.permissions)).toBe('P3')
    const validation = validateCapabilityManifest(badManifest)
    expect(validation.valid).toBe(false)
    expect(validation.computedMinRisk).toBe('P3')
    const codes = validation.issues.map(i => i.code)
    expect(codes).toContain('risk-underdeclared')
    expect(codes).toContain('missing-allowed-hosts')
    expect(codes).toContain('missing-allowed-commands')
  })
})

describe('WorkflowFacade — Equivalence with WorkflowProfileResolver (6 Engineering Profiles)', () => {
  it('preserves gates, verification ladder, guardrails, collaboration, and adaptive profile across all 6 ProjectProfileIds', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    for (const profileId of PROJECT_PROFILE_IDS) {
      const legacyPlan = resolveWorkflowOrchestrationPlan({
        projectDir,
        scaleDir,
        profileOverride: profileId,
        intent: 'feature',
        blastRadius: 'local',
      })

      const ir = await facade.planWorkflow({
        projectDir,
        scaleDir,
        prompt: `Implement a new module for ${profileId}`,
        outcomeProfile: profileId,
        intent: 'feature',
        blastRadius: 'local',
        complianceTier: DEFAULT_COMPLIANCE_TIER,
      })

      expect(ir.irVersion).toBe(1)
      expect(ir.task.outcomeProfile).toBe(profileId)
      expect(ir.task.track).toBe('engineering')
      expect(ir.task.collaboration).toBe(legacyPlan.collaboration)
      expect(ir.task.adaptiveProfile).toBe(legacyPlan.mappedAdaptiveProfile)
      expect(ir.compliance.tier).toBe('opensource-pure')

      for (const gate of legacyPlan.gates) {
        expect(ir.gates).toContain(gate)
      }
      for (const step of legacyPlan.verificationLadder) {
        expect(ir.verificationLadder).toContain(step)
      }
      for (const guardrail of legacyPlan.guardrails) {
        expect(ir.guardrails).toContain(guardrail)
      }
      for (const artifact of legacyPlan.requiredArtifacts) {
        expect(ir.requiredArtifacts).toContain(artifact)
      }

      // Every required capability from legacyPlan is represented (either directly or by its mutexGroup winner)
      const selectedCaps = new Set(ir.nodes.map(n => n.capabilityId))
      const selectedGroups = new Set(
        ir.nodes
          .map(n => BUILTIN_CAPABILITY_MANIFESTS.find(m => m.id === n.capabilityId)?.mutexGroup)
          .filter(Boolean),
      )
      for (const reqSkill of legacyPlan.skills) {
        const group = BUILTIN_CAPABILITY_MANIFESTS.find(m => m.id === reqSkill)?.mutexGroup
        const satisfied = selectedCaps.has(reqSkill) || (group ? selectedGroups.has(group) : false)
        expect(satisfied, `Profile "${profileId}" missing required skill "${reqSkill}"`).toBe(true)
      }

      // White-box decision receipt is populated
      expect(ir.receipt.selectedSummary.length).toBe(ir.nodes.length)
      expect(ir.receipt.permissionDigestZh.length).toBeGreaterThan(0)
      expect(ir.receipt.trustShield.commercialOk).toBe(true)
    }
  })

  it('escalates adaptive profile & gates when AdaptiveWorkflowRouter signals are provided', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    const ir = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Update payment settlement pipeline',
      outcomeProfile: 'backend-service',
      intent: 'feature',
      blastRadius: 'local',
      adaptiveInput: {
        governance: { effectiveMode: 'standard' } as never,
        evaluator: {
          riskLevel: 'high',
          uncertainty: { score: 0.85 },
          gates: [
            { id: 'security-threat-model', required: true, reason: 'Payment auth boundary touched' },
          ],
        } as never,
        toolStrategy: {
          summary: { highRiskSteps: 2, fallbackCoveredSteps: 1, totalSteps: 4 },
        } as never,
      },
    })

    expect(ir.task.adaptiveProfile).toBe('critical')
    expect(ir.gates).toContain('security-threat-model')
    expect(ir.hitlCheckpoints.length).toBeGreaterThanOrEqual(1)
    expect(ir.escalationReasons.some(r => r.includes('critical'))).toBe(true)
  })
})

describe('WorkflowFacade — Cross-Industry Outcome Profiles (6 Non-Code Profiles)', () => {
  it('supports all 12 Outcome Profiles and auto-infers industry scenarios from natural language prompts', async () => {
    expect(OUTCOME_PROFILE_IDS).toHaveLength(12)
    expect(INDUSTRY_OUTCOME_PROFILE_IDS).toHaveLength(6)

    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    expect(inferOutcomeProfile('帮我审查这份供应商合作合同的违约和保密条款', projectDir)).toBe('legal-review')
    expect(inferOutcomeProfile('核算本月损益表和现金流预算毛利差异', projectDir)).toBe('finance-analysis')
    expect(inferOutcomeProfile('写一篇公众号深度专栏文章并做封面海报', projectDir)).toBe('content-studio')
    expect(inferOutcomeProfile('做一份竞品分析与行业市场调研报告', projectDir)).toBe('market-research')
    expect(inferOutcomeProfile('帮我对照岗位 JD 优化求职简历并准备面试', projectDir)).toBe('education-career')
    expect(inferOutcomeProfile('帮我扫描C盘磁盘空间占用并整理清理建议', projectDir)).toBe('personal-ops')

    // Legal review under enterprise-strict: local-only, P0/P1, disclaimer + human-signoff
    const legalIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: '审查这份供应商合作合同与保密协议风险条款',
      complianceTier: 'enterprise-strict',
    })
    expect(legalIr.task.outcomeProfile).toBe('legal-review')
    expect(legalIr.task.track).toBe('industry')
    expect(legalIr.nodes.some(n => n.capabilityId === 'legal-contract-review')).toBe(true)
    expect(legalIr.nodes.some(n => n.capabilityId === 'claude-legal')).toBe(false)
    expect(legalIr.verificationLadder).toContain('disclaimer-check')
    expect(legalIr.verificationLadder).toContain('human-signoff')
    expect(legalIr.hitlCheckpoints.length).toBeGreaterThanOrEqual(1)
    expect(legalIr.receipt.trustShield.localOnly).toBe(true)
    expect(legalIr.receipt.trustShield.commercialOk).toBe(true)

    // Finance analysis under enterprise-strict: local deterministic calc, cloud-required stock skill excluded
    const finIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: '帮我分析公司损益表、现金流和股票财报预算',
      complianceTier: 'enterprise-strict',
    })
    expect(finIr.task.outcomeProfile).toBe('finance-analysis')
    expect(finIr.nodes.some(n => n.capabilityId === 'finance-analyst')).toBe(true)
    expect(finIr.nodes.some(n => n.capabilityId === 'stock-analysis-skill')).toBe(false)
    expect(finIr.verificationLadder).toContain('calc-reconcile')
    expect(finIr.excludedByCompliance.some(e => e.capabilityId === 'stock-analysis-skill')).toBe(true)
  })
})

describe('WorkflowFacade — Compliance Ceilings & Mutex-Group Arbitration', () => {
  it('enforces enterprise-strict and opensource-pure ceilings against non-commercial, unverified, and cloud-required skills', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    const unverifiedSkill: CapabilityManifestV1 = {
      manifestVersion: 1,
      id: 'mystery-unverified-tool',
      kind: 'skill',
      name: 'Mystery Tool',
      version: '0.1.0',
      summary: 'Unaudited community helper for legal contract review',
      sourceRepo: 'https://example.com/mystery',
      track: 'industry',
      domains: ['legal-review'],
      tags: ['legal', 'contract'],
      stages: ['BUILD'],
      role: 'alternative',
      verificationStatus: 'unverified',
      permissions: {
        fs: 'read-workspace',
        network: 'none',
        shell: 'none',
        secrets: 'none',
        sideEffect: 'none',
        riskLevel: 'P0',
      },
      license: {
        spdx: 'UNKNOWN',
        commercialUse: 'unknown',
        attributionRequired: false,
        dataResidency: 'local-only',
      },
      compatibility: { hosts: ['*'] },
    }

    const strictIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Review NDA contract clauses',
      outcomeProfile: 'legal-review',
      complianceTier: 'enterprise-strict',
      additionalManifests: [unverifiedSkill],
      pinnedCapabilities: ['claude-legal', 'mystery-unverified-tool'],
    })

    // Compliance hard filter MUST override pins for non-commercial & unverified capabilities
    const selected = strictIr.nodes.map(n => n.capabilityId)
    expect(selected).not.toContain('claude-legal')
    expect(selected).not.toContain('mystery-unverified-tool')
    expect(strictIr.excludedByCompliance.some(e => e.capabilityId === 'claude-legal')).toBe(true)
    expect(strictIr.excludedByCompliance.some(e => e.capabilityId === 'mystery-unverified-tool')).toBe(true)

    // Under personal-lite, non-commercial claude-legal CAN be pinned for personal use
    const personalIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Review my personal rental contract',
      outcomeProfile: 'legal-review',
      complianceTier: 'personal-lite',
      pinnedCapabilities: ['claude-legal'],
    })
    expect(personalIr.nodes.map(n => n.capabilityId)).toContain('claude-legal')
    expect(personalIr.nodes.map(n => n.capabilityId)).not.toContain('legal-contract-review')
  })

  it('elects at most 1 active capability per mutexGroup and lets SkillOutcomeStore Bayesian boosts break ties deterministically', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    // Baseline: canonical `tdd` beats alternative `mp-tdd`
    const baseIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Implement new API handler with tdd tests',
      outcomeProfile: 'backend-service',
      intent: 'feature',
    })
    const baseGroupCounts = new Map<string, number>()
    for (const node of baseIr.nodes) {
      const group = BUILTIN_CAPABILITY_MANIFESTS.find(m => m.id === node.capabilityId)?.mutexGroup
      if (group) baseGroupCounts.set(group, (baseGroupCounts.get(group) ?? 0) + 1)
    }
    for (const [group, count] of baseGroupCounts.entries()) {
      expect(count, `Mutex group "${group}" emitted ${count} winners`).toBeLessThanOrEqual(1)
    }
    expect(baseIr.nodes.some(n => n.capabilityId === 'tdd')).toBe(true)
    expect(baseIr.nodes.some(n => n.capabilityId === 'mp-tdd')).toBe(false)
    expect(baseIr.arbitrationLog.some(a => a.mutexGroup === 'eng.tdd' && a.winnerId === 'tdd')).toBe(true)

    // Record strong positive outcomes for `mp-tdd` + repeated failures for `tdd` in SkillOutcomeStore
    for (let i = 0; i < 12; i++) {
      recordSkillOutcome(scaleDir, {
        domain: 'backend-service',
        skillIds: ['planning', 'mp-tdd'],
        success: true,
        gatePassed: true,
      })
      recordSkillOutcome(scaleDir, {
        domain: 'backend-service',
        skillIds: ['tdd'],
        success: false,
        gatePassed: false,
      })
    }

    const boostedIr = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Implement new API handler with tdd tests',
      outcomeProfile: 'backend-service',
      intent: 'feature',
    })
    expect(boostedIr.nodes.some(n => n.capabilityId === 'mp-tdd')).toBe(true)
    expect(boostedIr.nodes.some(n => n.capabilityId === 'tdd')).toBe(false)
    const tddArb = boostedIr.arbitrationLog.find(a => a.mutexGroup === 'eng.tdd')
    expect(tddArb?.winnerId).toBe('mp-tdd')
    expect(tddArb?.rejected.some(r => r.capabilityId === 'tdd' && r.reason === 'lower-score')).toBe(true)
  })

  it('enforces explicit conflictsWith and trims optional supporting nodes when context budget is tight', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    const extraA: CapabilityManifestV1 = {
      manifestVersion: 1,
      id: 'helper-alpha',
      kind: 'skill',
      name: 'Helper Alpha',
      version: '1.0.0',
      summary: 'Alpha backend helper for endpoint scaffolding',
      sourceRepo: 'https://example.com/alpha',
      track: 'engineering',
      domains: ['backend-service'],
      tags: ['alpha', 'endpoint', 'backend'],
      stages: ['BUILD'],
      role: 'canonical',
      conflictsWith: ['helper-beta'],
      verificationStatus: 'verified',
      permissions: { fs: 'read-workspace', network: 'none', shell: 'none', secrets: 'none', sideEffect: 'none', riskLevel: 'P0' },
      license: { spdx: 'MIT', commercialUse: 'allowed', attributionRequired: true, dataResidency: 'local-only' },
      compatibility: { hosts: ['*'] },
      contextCostTokens: 900,
      staticPriority: 99,
    }
    const extraB: CapabilityManifestV1 = {
      ...extraA,
      id: 'helper-beta',
      name: 'Helper Beta',
      conflictsWith: ['helper-alpha'],
      role: 'alternative',
      staticPriority: 50,
    }

    const ir = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Build alpha beta backend endpoint',
      outcomeProfile: 'backend-service',
      additionalManifests: [extraA, extraB],
      maxContextTokens: 1600,
    })

    const ids = ir.nodes.map(n => n.capabilityId)
    expect(ids.includes('helper-alpha') && ids.includes('helper-beta')).toBe(false)
    // Required capabilities are preserved while non-required bulky helpers are trimmed under tight budget
    expect(ids).toContain('planning')
    expect(ids).toContain('tdd')
  })
})

describe('WorkflowFacade — Host Compiler, WorkflowLockV1 & Outcome Feedback Round-Trip', () => {
  it('compiles WorkflowIRv1 for all 6 priority hosts and generic fallback with reproducible WorkflowLockV1', async () => {
    const { projectDir, scaleDir } = makeWorkspace()
    const facade = createWorkflowFacade()

    const ir = await facade.planWorkflow({
      projectDir,
      scaleDir,
      prompt: 'Prepare a clean v1 release for web-app',
      outcomeProfile: 'web-app',
      intent: 'release',
      complianceTier: 'opensource-pure',
    })

    // `release` is P3 (irreversible-external) -> must inject HITL checkpoint
    expect(ir.hitlCheckpoints.some(cp => cp.trigger === 'irreversible-side-effect')).toBe(true)

    for (const host of [...PRIORITY_HOST_COMPILERS, 'cursor']) {
      const compiled = facade.compileForHost(ir, host)
      expect(compiled.lock.lockVersion).toBe(1)
      expect(compiled.lock.irId).toBe(ir.irId)
      expect(compiled.lock.capabilities.length).toBe(ir.nodes.length)
      expect(compiled.files.some(f => f.path === '.scale/workflow.lock.json')).toBe(true)
      if (host === 'claude-code') {
        expect(compiled.compilerKind).toBe('claude-code')
        expect(compiled.files.some(f => f.path === 'CLAUDE.md')).toBe(true)
      } else if (host === 'dsh') {
        expect(compiled.compilerKind).toBe('dsh')
        expect(compiled.files.some(f => f.path === '.deepseek/instructions.md')).toBe(true)
      } else if (host === 'cursor') {
        expect(compiled.compilerKind).toBe('generic')
        expect(compiled.files.some(f => f.path === 'AGENTS.md')).toBe(true)
      }
    }

    // Outcome feedback round-trip persists into SkillOutcomeStore
    facade.recordExecutionOutcome(
      ir,
      { success: true, gatePassed: true, durationMs: 1420, notes: 'release verified' },
      scaleDir,
    )
    const saved = readSkillOutcomes(scaleDir)
    expect(saved).toHaveLength(1)
    expect(saved[0]?.compositionId).toBe(ir.irId)
    expect(saved[0]?.success).toBe(true)
    expect(saved[0]?.gatePassed).toBe(true)
  })
})
