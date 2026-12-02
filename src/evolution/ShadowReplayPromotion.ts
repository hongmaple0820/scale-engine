// SCALE Engine — Shadow Replay 证据入库、规则晋级门禁与原子回滚管理器

import { createHash, randomUUID } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { PolicyCompiler, type CompilerOutput, type ShieldPolicyRule } from '../shield/PolicyCompiler.js'
import { evaluateRulePromotion, type RuleMaturityRecord, type RulePromotionThresholds } from './RuleMaturity.js'
import type { PersistentRuleMaturityStore } from './RuleMaturityStore.js'
import { canonicalizeShadowReplayJson } from './ShadowReplayArtifact.js'
import {
  verifyShadowReplayEvidenceArtifact,
  type VerifiedShadowReplayEvidence,
} from './ShadowReplayEvaluator.js'
import type { ShadowReplayLedger } from './ShadowReplayLedger.js'

const SINGLE_LINE_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/
const SAFE_MATCHER_RE = /^[a-zA-Z0-9_|.*-]{0,128}$/
const VALID_HOOK_TYPES = new Set<ShieldPolicyRule['hookType']>(['PreToolUse', 'PostToolUse', 'Stop', 'SessionStart'])
const VALID_RULE_ACTIONS = new Set<ShieldPolicyRule['action']>(['block', 'warn', 'allow'])
const VALID_CONDITION_TYPES = new Set([
  'protected_path', 'dangerous_command', 'gate_required', 'secret_pattern', 'file_size', 'dirty_tree', 'custom',
])

export type PromotionAuditEventType =
  | 'evidence.ingested'
  | 'stage.candidate-hook'
  | 'rule.promoted'
  | 'rule.rolled-back'
  | 'promotion.rejected'

export interface PromotionAuditEvent {
  event: PromotionAuditEventType
  timestamp: string
  ruleId: string
  promotionId?: string
  actor: string
  runId?: string
  failureId?: string
  reason?: string
  policySha256Before?: string | null
  policySha256After?: string | null
}

export interface PromotionRollbackSnapshot {
  schemaVersion: 1
  promotionId: string
  ruleId: string
  policyRuleId: string
  policyExisted: boolean
  policyContent: string | null
  policySha256: string | null
  previousHooks: Record<string, string>
  approvedBy: string
  rationale: string
  evidenceRunIds: string[]
  failureIds: string[]
  createdAt: string
  snapshotDigest: string
}

function sha256Text(value: string): string {
  return `sha256:${createHash('sha256').update(value, 'utf8').digest('hex')}`
}

function promotionsRootDir(projectDir: string, scaleDir?: string): string {
  const resolvedProject = resolve(projectDir)
  const resolvedScale = resolve(scaleDir ?? join(resolvedProject, '.scale'))
  return join(resolvedScale, 'evolution', 'promotions')
}

function historyFilePath(projectDir: string, scaleDir?: string): string {
  return join(promotionsRootDir(projectDir, scaleDir), 'history.jsonl')
}

function snapshotFilePath(projectDir: string, promotionId: string, scaleDir?: string): string {
  if (!SINGLE_LINE_ID_RE.test(promotionId)) {
    throw new Error(`Invalid promotionId: ${promotionId}`)
  }
  return join(promotionsRootDir(projectDir, scaleDir), 'snapshots', `${promotionId}.json`)
}

function appendPromotionAudit(projectDir: string, event: PromotionAuditEvent, scaleDir?: string): void {
  const target = historyFilePath(projectDir, scaleDir)
  mkdirSync(dirname(target), { recursive: true })
  appendFileSync(target, JSON.stringify(event) + '\n', { encoding: 'utf8', flag: 'a', mode: 0o600 })
}

function assertSafeSingleLine(value: string, label: string): string {
  const trimmed = value.trim()
  if (!trimmed || /[\r\n\0]/.test(trimmed)) {
    throw new Error(`${label} must be a non-empty single-line string`)
  }
  return trimmed
}

function validatePolicyRule(rule: ShieldPolicyRule): ShieldPolicyRule {
  const id = assertSafeSingleLine(rule.id, 'rule.id')
  if (!SINGLE_LINE_ID_RE.test(id)) throw new Error('rule.id contains unsupported characters')
  const description = assertSafeSingleLine(rule.description, 'rule.description')
  if (!VALID_HOOK_TYPES.has(rule.hookType)) throw new Error(`Unsupported hookType: ${rule.hookType}`)
  if (!VALID_RULE_ACTIONS.has(rule.action)) throw new Error(`Unsupported rule action: ${rule.action}`)
  const matcher = (rule.matcher ?? '').trim()
  if (/[\r\n\0]/.test(matcher) || !SAFE_MATCHER_RE.test(matcher)) {
    throw new Error('rule.matcher contains unsupported characters')
  }
  if (!Array.isArray(rule.conditions) || rule.conditions.length === 0) {
    throw new Error('rule.conditions must contain at least one condition')
  }
  const conditions = rule.conditions.map((cond, index) => {
    if (!VALID_CONDITION_TYPES.has(cond.type)) {
      throw new Error(`conditions[${index}].type is unsupported: ${cond.type}`)
    }
    const message = assertSafeSingleLine(cond.message, `conditions[${index}].message`)
    const pattern = cond.pattern !== undefined ? assertSafeSingleLine(cond.pattern, `conditions[${index}].pattern`) : undefined
    if (cond.type === 'custom' && pattern) {
      try {
        // 预先校验自定义正则有效性，防止带病规则进入策略编译阶段
        new RegExp(pattern, 'i')
      } catch (err) {
        throw new Error(`conditions[${index}].pattern is not a valid RegExp: ${(err as Error).message}`)
      }
    }
    return {
      type: cond.type,
      ...(pattern !== undefined ? { pattern } : {}),
      ...(cond.value !== undefined ? { value: cond.value } : {}),
      message,
    }
  })
  return { id, description, hookType: rule.hookType, matcher, action: rule.action, conditions }
}

function serializeShieldRuleYaml(rule: ShieldPolicyRule): string {
  const lines = [
    `  - id: ${rule.id}`,
    `    description: ${rule.description}`,
    `    hookType: ${rule.hookType}`,
    `    matcher: ${rule.matcher}`,
    `    action: ${rule.action}`,
    '    conditions:',
  ]
  for (const cond of rule.conditions) {
    lines.push(`      - type: ${cond.type}`)
    if (cond.pattern !== undefined) lines.push(`        pattern: ${cond.pattern}`)
    if (cond.value !== undefined) lines.push(`        value: ${String(cond.value)}`)
    lines.push(`        message: ${cond.message}`)
  }
  return lines.join('\n') + '\n'
}

function appendRuleToPolicyYaml(existingYaml: string | null, rule: ShieldPolicyRule): string {
  const ruleBlock = serializeShieldRuleYaml(rule)
  if (!existingYaml || !existingYaml.trim()) {
    return `version: 1\nblockMode: strict\nrules:\n${ruleBlock}`
  }
  const suffix = existingYaml.endsWith('\n') ? '' : '\n'
  if (/^\s*rules:\s*$/m.test(existingYaml)) {
    return `${existingYaml}${suffix}${ruleBlock}`
  }
  return `${existingYaml}${suffix}rules:\n${ruleBlock}`
}

function collectExistingHooks(hooksDir: string): Record<string, string> {
  if (!existsSync(hooksDir)) return {}
  const hooks: Record<string, string> = {}
  for (const name of readdirSync(hooksDir).sort()) {
    if (name.startsWith('.')) continue
    const full = join(hooksDir, name)
    hooks[name] = readFileSync(full, 'utf8')
  }
  return hooks
}

function restoreHooksSnapshot(hooksDir: string, previousHooks: Record<string, string>): void {
  if (existsSync(hooksDir)) {
    for (const currentFile of readdirSync(hooksDir)) {
      if (!Object.prototype.hasOwnProperty.call(previousHooks, currentFile)) {
        rmSync(join(hooksDir, currentFile), { force: true })
      }
    }
  }
  const entries = Object.entries(previousHooks)
  if (entries.length === 0) return
  mkdirSync(hooksDir, { recursive: true })
  for (const [name, content] of entries) {
    writeFileSync(join(hooksDir, name), content, 'utf8')
  }
}

export interface IngestShadowReplayEvidenceInput {
  projectDir: string
  scaleDir?: string
  ruleId: string
  artifactPath: string
  ledger: ShadowReplayLedger
  maturityStore: PersistentRuleMaturityStore
  rollback: string
  scenarioPath?: string
  candidatePath?: string
  actor?: string
  now?: number
}

/**
 * 将经过严格核验的 Docker Shadow Replay 产物计入规则成熟度账本。
 * 拒绝非 Docker 证明（dry-run-non-promotable）、伪造清单及同一 `failureId` 重复计数。
 */
export function ingestShadowReplayEvidence(input: IngestShadowReplayEvidenceInput): {
  record: RuleMaturityRecord
  verified: VerifiedShadowReplayEvidence
} {
  const now = input.now ?? Date.now()
  const actor = (input.actor ?? 'shadow-replay-pipeline').trim() || 'shadow-replay-pipeline'
  const verified = verifyShadowReplayEvidenceArtifact({
    projectDir: input.projectDir,
    artifactPath: input.artifactPath,
    ledger: input.ledger,
    scenarioPath: input.scenarioPath,
    candidatePath: input.candidatePath,
  })

  if (!verified.dockerAttested) {
    appendPromotionAudit(input.projectDir, {
      event: 'promotion.rejected',
      timestamp: new Date(now).toISOString(),
      ruleId: input.ruleId,
      actor,
      runId: verified.runId,
      failureId: verified.failureId,
      reason: 'dry_run_non_promotable',
    }, input.scaleDir)
    throw new Error('Shadow Replay evidence is dry-run-non-promotable; only digest-pinned Docker Runner artifacts can advance rule maturity')
  }

  const existing = input.maturityStore.get(input.ruleId)
  if (existing?.evidenceArtifacts?.length) {
    for (const recordedArtifact of existing.evidenceArtifacts) {
      const prior = verifyShadowReplayEvidenceArtifact({
        projectDir: input.projectDir,
        artifactPath: recordedArtifact.path,
        ledger: input.ledger,
      })
      if (prior.failureId === verified.failureId) {
        appendPromotionAudit(input.projectDir, {
          event: 'promotion.rejected',
          timestamp: new Date(now).toISOString(),
          ruleId: input.ruleId,
          actor,
          runId: verified.runId,
          failureId: verified.failureId,
          reason: 'duplicate_failure_id',
        }, input.scaleDir)
        throw new Error(`Duplicate failureId evidence cannot be counted twice for rule maturity: ${verified.failureId}`)
      }
    }
  }

  if (!existing) {
    input.maturityStore.create({
      ruleId: input.ruleId,
      rollback: input.rollback,
      defectEvidenceIds: [verified.failureId],
    })
  }

  const record = input.maturityStore.recordHit({
    ruleId: input.ruleId,
    evidenceId: verified.fileDigest,
    evidenceArtifact: {
      path: verified.relativePath,
      sizeBytes: verified.sizeBytes,
    },
    falsePositive: !verified.passed,
    now,
  })

  appendPromotionAudit(input.projectDir, {
    event: 'evidence.ingested',
    timestamp: new Date(now).toISOString(),
    ruleId: input.ruleId,
    actor,
    runId: verified.runId,
    failureId: verified.failureId,
  }, input.scaleDir)

  return { record, verified }
}

export interface RulePromotionGateOptions {
  projectDir: string
  scaleDir?: string
  ledger: ShadowReplayLedger
  maturityStore: PersistentRuleMaturityStore
  policyCompiler?: PolicyCompiler
}

/**
 * 规则晋级门禁：
 * 1) 二次复验所有挂载证据的 SHA-256、Ledger 一致性、Docker 归因与 `failureId` 唯一性；
 * 2) 先推进至 `candidate-hook`，再经人工显式批准与快照留存后方可写入生产 `.scale/policy.yaml` 并编译 Hook。
 */
export class RulePromotionGate {
  private readonly projectDir: string
  private readonly scaleDir: string
  private readonly ledger: ShadowReplayLedger
  private readonly maturityStore: PersistentRuleMaturityStore
  private readonly policyCompiler: PolicyCompiler

  constructor(options: RulePromotionGateOptions) {
    this.projectDir = resolve(options.projectDir)
    this.scaleDir = resolve(options.scaleDir ?? join(this.projectDir, '.scale'))
    this.ledger = options.ledger
    this.maturityStore = options.maturityStore
    this.policyCompiler = options.policyCompiler ?? new PolicyCompiler()
  }

  private verifyAllRecordedEvidence(record: RuleMaturityRecord): VerifiedShadowReplayEvidence[] {
    if (!record.evidenceArtifacts?.length) {
      throw new Error(`Rule ${record.ruleId} has no verifiable Shadow Replay artifact manifest`)
    }
    const verifiedList: VerifiedShadowReplayEvidence[] = []
    const seenFailures = new Set<string>()
    for (const artifact of record.evidenceArtifacts) {
      const verified = verifyShadowReplayEvidenceArtifact({
        projectDir: this.projectDir,
        artifactPath: artifact.path,
        ledger: this.ledger,
      })
      if (!verified.dockerAttested) {
        throw new Error(`Rule ${record.ruleId} contains non-Docker evidence (${verified.runId}); promotion refused`)
      }
      if (seenFailures.has(verified.failureId)) {
        throw new Error(`Rule ${record.ruleId} contains duplicate failureId evidence: ${verified.failureId}`)
      }
      seenFailures.add(verified.failureId)
      verifiedList.push(verified)
    }
    return verifiedList
  }

  promoteToCandidateHook(input: {
    ruleId: string
    requestedBy: string
    thresholds?: RulePromotionThresholds
    now?: number
  }): { record: RuleMaturityRecord; verifiedEvidence: VerifiedShadowReplayEvidence[] } {
    const requestedBy = assertSafeSingleLine(input.requestedBy, 'requestedBy')
    const now = input.now ?? Date.now()
    const current = this.maturityStore.get(input.ruleId)
    if (!current) throw new Error(`Shadow maturity record not found: ${input.ruleId}`)

    const verifiedEvidence = this.verifyAllRecordedEvidence(current)
    const record = this.maturityStore.transitionToCandidateHook(input.ruleId, input.thresholds, now)
    appendPromotionAudit(this.projectDir, {
      event: 'stage.candidate-hook',
      timestamp: new Date(now).toISOString(),
      ruleId: input.ruleId,
      actor: requestedBy,
    }, this.scaleDir)
    return { record, verifiedEvidence }
  }

  approveAndActivateBlockingHook(input: {
    ruleId: string
    rule: ShieldPolicyRule
    approvedBy: string
    rationale: string
    thresholds?: RulePromotionThresholds
    compileHooks?: boolean
    now?: number
  }): {
    promotionId: string
    snapshotPath: string
    record: RuleMaturityRecord
    policyPath: string
    policySha256Before: string | null
    policySha256After: string
    compiled: CompilerOutput | null
  } {
    const approvedBy = assertSafeSingleLine(input.approvedBy, 'approvedBy')
    const rationale = assertSafeSingleLine(input.rationale, 'rationale')
    const now = input.now ?? Date.now()
    const validatedRule = validatePolicyRule(input.rule)

    const current = this.maturityStore.get(input.ruleId)
    if (!current) throw new Error(`Shadow maturity record not found: ${input.ruleId}`)
    if (current.stage !== 'candidate-hook') {
      throw new Error(`Rule ${input.ruleId} must be in candidate-hook stage before production activation (current: ${current.stage})`)
    }
    const verifiedEvidence = this.verifyAllRecordedEvidence(current)
    const eligibility = evaluateRulePromotion(current, input.thresholds)
    if (!eligibility.eligible) {
      throw new Error(`Rule ${input.ruleId} is not eligible for blocking promotion: ${eligibility.blockers.join('; ')}`)
    }

    const policyPath = join(this.scaleDir, 'policy.yaml')
    const policyExisted = existsSync(policyPath)
    const previousPolicy = policyExisted ? readFileSync(policyPath, 'utf8') : null
    if (previousPolicy && this.policyCompiler.parseYamlPolicy(previousPolicy).rules.some(r => r.id === validatedRule.id)) {
      throw new Error(`Policy rule ${validatedRule.id} already exists in ${policyPath}`)
    }

    const hooksDir = join(this.projectDir, '.claude', 'hooks')
    const previousHooks = collectExistingHooks(hooksDir)
    const policySha256Before = previousPolicy !== null ? sha256Text(previousPolicy) : null
    const promotionId = `PROMO-${now}-${randomUUID().slice(0, 8)}`
    const snapshotTarget = snapshotFilePath(this.projectDir, promotionId, this.scaleDir)

    const unsignedSnapshot: Omit<PromotionRollbackSnapshot, 'snapshotDigest'> = {
      schemaVersion: 1,
      promotionId,
      ruleId: input.ruleId,
      policyRuleId: validatedRule.id,
      policyExisted,
      policyContent: previousPolicy,
      policySha256: policySha256Before,
      previousHooks,
      approvedBy,
      rationale,
      evidenceRunIds: verifiedEvidence.map(item => item.runId),
      failureIds: verifiedEvidence.map(item => item.failureId),
      createdAt: new Date(now).toISOString(),
    }
    const snapshot: PromotionRollbackSnapshot = {
      ...unsignedSnapshot,
      snapshotDigest: sha256Text(canonicalizeShadowReplayJson(unsignedSnapshot)),
    }

    mkdirSync(dirname(snapshotTarget), { recursive: true })
    writeFileSync(snapshotTarget, JSON.stringify(snapshot, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 })

    const updatedPolicy = appendRuleToPolicyYaml(previousPolicy, validatedRule)
    if (!this.policyCompiler.parseYamlPolicy(updatedPolicy).rules.some(r => r.id === validatedRule.id)) {
      throw new Error(`Serialized rule ${validatedRule.id} failed policy YAML round-trip check`)
    }

    let policyWritten = false
    try {
      mkdirSync(dirname(policyPath), { recursive: true })
      writeFileSync(policyPath, updatedPolicy, 'utf8')
      policyWritten = true
      const compiled = input.compileHooks === false ? null : this.policyCompiler.compile(this.projectDir)
      const record = this.maturityStore.approveBlocking(input.ruleId, approvedBy, input.thresholds, now)
      const policySha256After = sha256Text(updatedPolicy)
      appendPromotionAudit(this.projectDir, {
        event: 'rule.promoted',
        timestamp: new Date(now).toISOString(),
        ruleId: input.ruleId,
        promotionId,
        actor: approvedBy,
        reason: rationale,
        policySha256Before,
        policySha256After,
      }, this.scaleDir)
      return {
        promotionId,
        snapshotPath: snapshotTarget,
        record,
        policyPath,
        policySha256Before,
        policySha256After,
        compiled,
      }
    } catch (error) {
      if (policyWritten) {
        if (policyExisted && previousPolicy !== null) writeFileSync(policyPath, previousPolicy, 'utf8')
        else if (existsSync(policyPath)) unlinkSync(policyPath)
        restoreHooksSnapshot(hooksDir, previousHooks)
      }
      throw error
    }
  }
}

/** 回滚管理器：验证快照完整性并精确恢复策略、Hook 脚本与成熟度阶段。 */
export class ShadowReplayRollbackManager {
  private readonly projectDir: string
  private readonly scaleDir: string
  private readonly maturityStore: PersistentRuleMaturityStore

  constructor(options: {
    projectDir: string
    scaleDir?: string
    maturityStore: PersistentRuleMaturityStore
  }) {
    this.projectDir = resolve(options.projectDir)
    this.scaleDir = resolve(options.scaleDir ?? join(this.projectDir, '.scale'))
    this.maturityStore = options.maturityStore
  }

  rollback(input: {
    promotionId: string
    rolledBackBy: string
    reason: string
    now?: number
  }): {
    promotionId: string
    ruleId: string
    restoredPolicySha256: string | null
    demotedRecord: RuleMaturityRecord | null
  } {
    const rolledBackBy = assertSafeSingleLine(input.rolledBackBy, 'rolledBackBy')
    const reason = assertSafeSingleLine(input.reason, 'reason')
    const now = input.now ?? Date.now()
    const path = snapshotFilePath(this.projectDir, input.promotionId, this.scaleDir)
    if (!existsSync(path)) {
      throw new Error(`Promotion rollback snapshot not found: ${input.promotionId}`)
    }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as PromotionRollbackSnapshot
    const { snapshotDigest, ...unsigned } = parsed
    if (sha256Text(canonicalizeShadowReplayJson(unsigned)) !== snapshotDigest) {
      throw new Error(`Promotion rollback snapshot integrity check failed: ${input.promotionId}`)
    }

    const policyPath = join(this.scaleDir, 'policy.yaml')
    const hooksDir = join(this.projectDir, '.claude', 'hooks')
    if (parsed.policyExisted && parsed.policyContent !== null) {
      mkdirSync(dirname(policyPath), { recursive: true })
      writeFileSync(policyPath, parsed.policyContent, 'utf8')
    } else if (existsSync(policyPath)) {
      unlinkSync(policyPath)
    }
    restoreHooksSnapshot(hooksDir, parsed.previousHooks)

    const currentRecord = this.maturityStore.get(parsed.ruleId)
    const demotedRecord = currentRecord ? this.maturityStore.demoteToShadow(parsed.ruleId, now) : null
    const restoredPolicySha256 = parsed.policyExisted && parsed.policyContent !== null
      ? sha256Text(parsed.policyContent)
      : null

    appendPromotionAudit(this.projectDir, {
      event: 'rule.rolled-back',
      timestamp: new Date(now).toISOString(),
      ruleId: parsed.ruleId,
      promotionId: parsed.promotionId,
      actor: rolledBackBy,
      reason,
      policySha256After: restoredPolicySha256,
    }, this.scaleDir)

    return {
      promotionId: parsed.promotionId,
      ruleId: parsed.ruleId,
      restoredPolicySha256,
      demotedRecord,
    }
  }

  listHistory(query: { ruleId?: string; promotionId?: string; limit?: number } = {}): PromotionAuditEvent[] {
    const target = historyFilePath(this.projectDir, this.scaleDir)
    if (!existsSync(target)) return []
    const limit = Math.max(1, Math.min(1000, query.limit ?? 100))
    const events = readFileSync(target, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map(line => JSON.parse(line) as PromotionAuditEvent)
      .filter(event => (!query.ruleId || event.ruleId === query.ruleId)
        && (!query.promotionId || event.promotionId === query.promotionId))
    return events.slice(-limit).reverse()
  }
}
