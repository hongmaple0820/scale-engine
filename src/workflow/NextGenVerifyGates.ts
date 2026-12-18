import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  auditRepoGovernanceContract,
  type AuditFinding,
  type RepoGovernanceAuditReport,
} from '../orchestrator/SwarmContractAudit.js'
import { auditE2eAciDirectory, type E2eAciAuditReport } from '../qa/E2eAciAudit.js'
import {
  verifySkillsLock,
  type SkillsLockDriftItem,
  type SkillsLockVerifyReport,
} from '../skills/SkillsAudit.js'
import type {
  VerificationEngineeringStandardsGateMode,
  VerificationPolicy,
} from './VerificationProfile.js'

export type NextGenVerifyGateMode = VerificationEngineeringStandardsGateMode

export interface NextGenVerifyGatesInput {
  projectDir: string
  scaleDir?: string
  e2eDir?: string
  policy?: VerificationPolicy
  cliModes?: {
    orchContract?: string | NextGenVerifyGateMode
    e2eAci?: string | NextGenVerifyGateMode
    skillsLock?: string | NextGenVerifyGateMode
  }
  requireLockFile?: boolean
  skillsIncludeGlobalRoots?: boolean
}

export interface OrchContractGateResult {
  mode: NextGenVerifyGateMode
  checked: boolean
  skipped: boolean
  passed: boolean
  blocked: boolean
  errors: number
  warnings: number
  findings: AuditFinding[]
  report?: RepoGovernanceAuditReport
}

export interface E2eAciGateResult {
  mode: NextGenVerifyGateMode
  checked: boolean
  skipped: boolean
  passed: boolean
  blocked: boolean
  targetDir: string
  scannedFiles: number
  errors: number
  warnings: number
  summary?: string
  report?: E2eAciAuditReport
}

export interface SkillsLockGateResult {
  mode: NextGenVerifyGateMode
  checked: boolean
  skipped: boolean
  passed: boolean
  blocked: boolean
  lockExists: boolean
  lockPath: string
  total: number
  present: number
  missing: string[]
  drifted: SkillsLockDriftItem[]
  report?: SkillsLockVerifyReport
}

export interface NextGenVerifyGatesReport {
  blocked: boolean
  blockers: string[]
  warnings: string[]
  gates: {
    orchContract: OrchContractGateResult
    e2eAci: E2eAciGateResult
    skillsLock: SkillsLockGateResult
  }
}

function normalizeCliGateMode(value: unknown, gateName: string): NextGenVerifyGateMode | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const normalized = String(value).trim().toLowerCase()
  if (normalized === 'off' || normalized === 'warn' || normalized === 'block') {
    return normalized
  }
  throw new Error(`Invalid ${gateName} mode "${String(value)}"; expected off, warn, or block.`)
}

function normalizePolicyGateMode(value: unknown): NextGenVerifyGateMode | undefined {
  if (value === 'off' || value === 'warn' || value === 'block') return value
  return undefined
}

function resolveGateMode(
  cliMode: unknown,
  policyMode: unknown,
  gateName: string,
): NextGenVerifyGateMode {
  return (
    normalizeCliGateMode(cliMode, gateName) ??
    normalizePolicyGateMode(policyMode) ??
    'warn'
  )
}

function evaluateOrchContractGate(
  projectDir: string,
  mode: NextGenVerifyGateMode,
  blockers: string[],
  warnings: string[],
): OrchContractGateResult {
  if (mode === 'off') {
    return {
      mode,
      checked: false,
      skipped: true,
      passed: true,
      blocked: false,
      errors: 0,
      warnings: 0,
      findings: [],
    }
  }

  const report = auditRepoGovernanceContract(projectDir)
  const passed = report.ok
  const blocked = mode === 'block' && !report.ok

  if (!report.ok) {
    const errorDetail = report.findings
      .filter(finding => finding.severity === 'error')
      .map(finding => `${finding.ruleId}: ${finding.message}`)
      .join('; ')
    const message = `[orchContract] ${errorDetail || `${report.errors} governance contract error(s)`}`
    if (blocked) blockers.push(message)
    else warnings.push(message)
  }

  for (const finding of report.findings) {
    if (finding.severity === 'warn') {
      warnings.push(`[orchContract] ${finding.ruleId}: ${finding.message}`)
    }
  }

  return {
    mode,
    checked: true,
    skipped: false,
    passed,
    blocked,
    errors: report.errors,
    warnings: report.warnings,
    findings: report.findings,
    report,
  }
}

function evaluateE2eAciGate(
  targetDir: string,
  mode: NextGenVerifyGateMode,
  blockers: string[],
  warnings: string[],
): E2eAciGateResult {
  if (mode === 'off') {
    return {
      mode,
      checked: false,
      skipped: true,
      passed: true,
      blocked: false,
      targetDir,
      scannedFiles: 0,
      errors: 0,
      warnings: 0,
    }
  }

  const report = auditE2eAciDirectory(targetDir, { allowEmpty: true })
  const passed = report.ok
  const blocked = mode === 'block' && !report.ok

  if (!report.ok) {
    const errorFindings = report.findings.filter(finding => finding.severity === 'error')
    const preview = errorFindings
      .slice(0, 3)
      .map(finding => `${finding.checkId}@${finding.file}${finding.line ? `:${finding.line}` : ''}`)
      .join(', ')
    const extra = errorFindings.length > 3 ? ` (+${errorFindings.length - 3} more)` : ''
    const message = `[e2eAci] ${report.summary}${preview ? ` [${preview}${extra}]` : ''}`
    if (blocked) blockers.push(message)
    else warnings.push(message)
  }

  if (report.warnCount > 0) {
    warnings.push(`[e2eAci] ${report.warnCount} E2E/ACI warning(s) across ${report.scannedFiles.length} script(s)`)
  }

  return {
    mode,
    checked: true,
    skipped: false,
    passed,
    blocked,
    targetDir: report.targetDir,
    scannedFiles: report.scannedFiles.length,
    errors: report.errorCount,
    warnings: report.warnCount,
    summary: report.summary,
    report,
  }
}

function evaluateSkillsLockGate(
  projectDir: string,
  mode: NextGenVerifyGateMode,
  requireLockFile: boolean,
  includeGlobalRoots: boolean,
  blockers: string[],
  warnings: string[],
): SkillsLockGateResult {
  const lockPath = join(projectDir, '.scale', 'skills.lock.json')
  const lockExists = existsSync(lockPath)

  if (mode === 'off') {
    return {
      mode,
      checked: false,
      skipped: true,
      passed: true,
      blocked: false,
      lockExists,
      lockPath,
      total: 0,
      present: 0,
      missing: [],
      drifted: [],
    }
  }

  if (!lockExists) {
    if (mode === 'block' && requireLockFile) {
      blockers.push(`[skillsLock] Missing required skills lockfile at ${lockPath}`)
      return {
        mode,
        checked: true,
        skipped: false,
        passed: false,
        blocked: true,
        lockExists: false,
        lockPath,
        total: 0,
        present: 0,
        missing: ['(lockfile missing)'],
        drifted: [],
      }
    }

    if (requireLockFile) {
      warnings.push(`[skillsLock] Missing skills lockfile at ${lockPath}`)
    }
    return {
      mode,
      checked: true,
      skipped: true,
      passed: true,
      blocked: false,
      lockExists: false,
      lockPath,
      total: 0,
      present: 0,
      missing: [],
      drifted: [],
    }
  }

  const report = verifySkillsLock(projectDir, { includeGlobalRoots })
  const passed = report.ok
  const blocked = mode === 'block' && !report.ok

  if (!report.ok) {
    const details: string[] = []
    if (report.missing.length > 0) {
      details.push(`missing: ${report.missing.join(', ')}`)
    }
    if (report.drifted.length > 0) {
      details.push(`drifted: ${report.drifted.map(item => `${item.id}(${item.reason})`).join(', ')}`)
    }
    const message = `[skillsLock] Skills lockfile verification failed (${details.join('; ') || 'lockfile drift'})`
    if (blocked) blockers.push(message)
    else warnings.push(message)
  }

  return {
    mode,
    checked: true,
    skipped: false,
    passed,
    blocked,
    lockExists: true,
    lockPath: report.lockPath,
    total: report.total,
    present: report.present,
    missing: report.missing,
    drifted: report.drifted,
    report,
  }
}

/**
 * Evaluate the composable Next-Gen verification gates (`orchContract`, `e2eAci`, `skillsLock`).
 */
export function evaluateNextGenVerifyGates(input: NextGenVerifyGatesInput): NextGenVerifyGatesReport {
  const projectDir = resolve(input.projectDir)
  const e2eTargetDir = input.e2eDir ? resolve(projectDir, input.e2eDir) : join(projectDir, 'tests')
  const blockers: string[] = []
  const warnings: string[] = []

  const orchMode = resolveGateMode(input.cliModes?.orchContract, input.policy?.orchContractGate, 'orch-gate')
  const e2eMode = resolveGateMode(input.cliModes?.e2eAci, input.policy?.e2eAciGate, 'e2e-gate')
  const skillsLockMode = resolveGateMode(input.cliModes?.skillsLock, input.policy?.skillsLockGate, 'skills-lock-gate')

  const orchContract = evaluateOrchContractGate(projectDir, orchMode, blockers, warnings)
  const e2eAci = evaluateE2eAciGate(e2eTargetDir, e2eMode, blockers, warnings)
  const skillsLock = evaluateSkillsLockGate(
    projectDir,
    skillsLockMode,
    Boolean(input.requireLockFile),
    input.skillsIncludeGlobalRoots ?? true,
    blockers,
    warnings,
  )

  return {
    blocked: blockers.length > 0,
    blockers,
    warnings,
    gates: {
      orchContract,
      e2eAci,
      skillsLock,
    },
  }
}

function gateOutcomeLabel(gate: { mode: NextGenVerifyGateMode; skipped: boolean; passed: boolean; blocked: boolean }): string {
  if (gate.mode === 'off') return 'off'
  if (gate.skipped) return 'skipped'
  if (gate.passed) return 'pass'
  return gate.blocked ? 'block' : 'warn'
}

/**
 * Render a concise multi-line summary of Next-Gen verification gate outcomes.
 */
export function formatNextGenVerifyGateSummary(report: NextGenVerifyGatesReport): string {
  const overall = report.blocked
    ? 'BLOCKED'
    : report.warnings.length > 0
      ? 'WARN'
      : 'PASS'
  const statuses = [
    `orchContract=${gateOutcomeLabel(report.gates.orchContract)}`,
    `e2eAci=${gateOutcomeLabel(report.gates.e2eAci)}`,
    `skillsLock=${gateOutcomeLabel(report.gates.skillsLock)}`,
  ].join(', ')

  const lines = [`Next-gen gates: ${overall} (${statuses})`]
  for (const warning of report.warnings) {
    lines.push(`[WARN] ${warning}`)
  }
  for (const blocker of report.blockers) {
    lines.push(`[BLOCKER] ${blocker}`)
  }
  return lines.join('\n')
}
