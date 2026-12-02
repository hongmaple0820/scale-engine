// SCALE Engine — Standards Evolution & Review Engine
// 采集高频拦截/用户纠正观察 -> 生成待审核候选（绝不自动生效）-> 人工审核（approve/edit-approve/shadow/reject）-> 快照写入、同步全 Agent 与一键回滚。

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  addOrUpdateCustomRule,
  ensureCustomStandardsFiles,
  readOverridesFile,
  syncGlobalStandards,
  writeOverridesFile,
  type GlobalSyncReport,
  type RuleSeverity,
} from './GlobalStandardsManager.js'

export type CandidateStatus = 'pending-review' | 'shadow' | 'approved' | 'rejected'
export type ReviewDecision = 'approve' | 'edit-approve' | 'shadow' | 'reject'

export interface StandardObservation {
  id: string
  timestamp: string
  ruleId: string
  category: string
  sessionId?: string
  projectDir?: string
  summary: string
  evidenceRef?: string
}

export interface EvolutionCandidate {
  id: string
  title: string
  category: string
  severity: RuleSeverity
  targetLayer: 'custom-markdown' | 'custom-rule'
  proposedRuleText: string
  pattern?: string
  source: 'gate-frequency' | 'user-correction' | 'defect-retro'
  evidence: string[]
  hitCount: number
  status: CandidateStatus
  createdAt: string
  updatedAt: string
  shadowHits?: number
  reviewedBy?: string
  reviewedAt?: string
  rationale?: string
  auditId?: string
}

export interface EvolutionAuditEntry {
  auditId: string
  timestamp: string
  action: 'review' | 'rollback'
  candidateId?: string
  decision?: ReviewDecision
  reviewer: string
  rationale: string
  snapshotDir?: string
  rolledBackFromAuditId?: string
}

export function getEvolutionDir(homeDir: string = homedir()): string {
  return join(homeDir, '.scale', 'evolution')
}

export function ensureEvolutionDirs(homeDir: string = homedir()): {
  evolutionDir: string
  candidatesDir: string
  snapshotsDir: string
  observationsPath: string
  auditPath: string
} {
  const evolutionDir = getEvolutionDir(homeDir)
  const candidatesDir = join(evolutionDir, 'candidates')
  const snapshotsDir = join(evolutionDir, 'snapshots')
  mkdirSync(candidatesDir, { recursive: true })
  mkdirSync(snapshotsDir, { recursive: true })
  return {
    evolutionDir,
    candidatesDir,
    snapshotsDir,
    observationsPath: join(evolutionDir, 'observations.jsonl'),
    auditPath: join(evolutionDir, 'audit.jsonl'),
  }
}

/**
 * 记录一条规范观察事件；当同一 ruleId 累计命中 >= 2 次且尚无活跃候选时，自动生成一条待审候选（status='pending-review'，未审核不生效）。
 */
export function recordStandardObservation(
  obs: Omit<StandardObservation, 'id' | 'timestamp'>,
  options: { homeDir?: string; autoProposeThreshold?: number } = {},
): { observation: StandardObservation; createdCandidate?: EvolutionCandidate } {
  const homeDir = options.homeDir ?? homedir()
  const { observationsPath } = ensureEvolutionDirs(homeDir)
  const entry: StandardObservation = {
    id: `obs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...obs,
  }
  appendFileSync(observationsPath, JSON.stringify(entry) + '\n', 'utf-8')

  const threshold = options.autoProposeThreshold ?? 2
  const allObs = readObservations(homeDir).filter(o => o.ruleId === obs.ruleId)
  if (allObs.length < threshold) {
    return { observation: entry }
  }

  const existing = listCandidates({ homeDir }).find(
    c => (c.status === 'pending-review' || c.status === 'shadow') && c.evidence.some(e => e.includes(obs.ruleId)),
  )
  if (existing) {
    existing.hitCount += 1
    existing.updatedAt = new Date().toISOString()
    if (obs.evidenceRef && !existing.evidence.includes(obs.evidenceRef)) {
      existing.evidence.push(obs.evidenceRef)
    }
    saveCandidate(existing, homeDir)
    return { observation: entry }
  }

  const candidate = proposeStandardCandidate({
    title: `高频触发规范加固：${obs.ruleId}`,
    category: obs.category || 'craftsmanship',
    severity: 'block',
    targetLayer: 'custom-markdown',
    proposedRuleText: `针对多次触发的 [${obs.ruleId}] 问题：${obs.summary}。请在修改前先核对相关规范并主动避免同类返工。`,
    source: 'gate-frequency',
    evidence: [`ruleId=${obs.ruleId}`, ...(obs.evidenceRef ? [obs.evidenceRef] : [])],
    hitCount: allObs.length,
  }, { homeDir })

  return { observation: entry, createdCandidate: candidate }
}

/**
 * 手动或自动提交一条候选规范进待审核队列。绝不直接写入正式规范。
 */
export function proposeStandardCandidate(
  input: {
    id?: string
    title: string
    category: string
    severity?: RuleSeverity
    targetLayer?: 'custom-markdown' | 'custom-rule'
    proposedRuleText: string
    pattern?: string
    source?: EvolutionCandidate['source']
    evidence?: string[]
    hitCount?: number
  },
  options: { homeDir?: string } = {},
): EvolutionCandidate {
  const homeDir = options.homeDir ?? homedir()
  ensureEvolutionDirs(homeDir)
  const now = new Date().toISOString()
  const id = input.id?.trim() || `cand-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const candidate: EvolutionCandidate = {
    id,
    title: input.title.trim(),
    category: input.category.trim() || 'general',
    severity: input.severity ?? 'block',
    targetLayer: input.targetLayer ?? (input.pattern ? 'custom-rule' : 'custom-markdown'),
    proposedRuleText: input.proposedRuleText.trim(),
    pattern: input.pattern,
    source: input.source ?? 'user-correction',
    evidence: input.evidence ?? [],
    hitCount: input.hitCount ?? 1,
    status: 'pending-review',
    createdAt: now,
    updatedAt: now,
  }
  saveCandidate(candidate, homeDir)
  return candidate
}

export function listCandidates(options: {
  homeDir?: string
  status?: CandidateStatus
} = {}): EvolutionCandidate[] {
  const homeDir = options.homeDir ?? homedir()
  const { candidatesDir } = ensureEvolutionDirs(homeDir)
  const list: EvolutionCandidate[] = []
  for (const name of readdirSync(candidatesDir)) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(readFileSync(join(candidatesDir, name), 'utf-8')) as EvolutionCandidate
      if (!options.status || parsed.status === options.status) {
        list.push(parsed)
      }
    } catch {
      // ignore corrupted candidate file
    }
  }
  return list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function getCandidate(id: string, homeDir: string = homedir()): EvolutionCandidate | null {
  const { candidatesDir } = ensureEvolutionDirs(homeDir)
  const path = join(candidatesDir, `${id}.json`)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf-8')) as EvolutionCandidate
  } catch {
    return null
  }
}

/**
 * 审核一条候选规则：approve / edit-approve 会先快照当前自定义层，再写入正式规范并自动同步到全平台 Agent。
 */
export function reviewCandidate(
  id: string,
  input: {
    decision: ReviewDecision
    editedText?: string
    rationale: string
    reviewer?: string
    sync?: boolean
  },
  options: { homeDir?: string; packageRoot?: string } = {},
): {
  candidate: EvolutionCandidate
  audit: EvolutionAuditEntry
  syncReport?: GlobalSyncReport
} {
  const homeDir = options.homeDir ?? homedir()
  const candidate = getCandidate(id, homeDir)
  if (!candidate) {
    throw new Error(`Candidate "${id}" not found`)
  }
  const { auditPath, snapshotsDir } = ensureEvolutionDirs(homeDir)
  const now = new Date().toISOString()
  const auditId = `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const reviewer = input.reviewer?.trim() || 'human'

  let snapshotDir: string | undefined
  let syncReport: GlobalSyncReport | undefined

  if (input.decision === 'approve' || input.decision === 'edit-approve') {
    const finalText = input.editedText?.trim() || candidate.proposedRuleText
    candidate.proposedRuleText = finalText
    candidate.status = 'approved'
    snapshotDir = createCustomStandardsSnapshot(snapshotsDir, auditId, homeDir)

    const { localMarkdownPath } = ensureCustomStandardsFiles(homeDir)
    if (candidate.targetLayer === 'custom-rule' || candidate.pattern) {
      addOrUpdateCustomRule(
        {
          id: candidate.id,
          title: candidate.title,
          category: candidate.category,
          severity: candidate.severity,
          guidance: finalText,
          pattern: candidate.pattern,
          enabled: true,
        },
        { homeDir, sync: false },
      )
    } else {
      const currentMd = readFileSync(localMarkdownPath, 'utf-8').trimEnd()
      const entryBlock = `\n\n### [${candidate.id}] ${candidate.title}\n- 类别：${candidate.category} · 级别：${candidate.severity} · 审核：${reviewer} (${now.slice(0, 10)})\n- 规范：${finalText}\n`
      if (!currentMd.includes(`[${candidate.id}]`)) {
        writeFileSync(localMarkdownPath, `${currentMd}${entryBlock}`, 'utf-8')
      }
    }

    if (input.sync !== false) {
      syncReport = syncGlobalStandards({ homeDir, packageRoot: options.packageRoot })
    }
  } else if (input.decision === 'shadow') {
    candidate.status = 'shadow'
    candidate.shadowHits = candidate.shadowHits ?? 0
  } else {
    candidate.status = 'rejected'
  }

  candidate.reviewedBy = reviewer
  candidate.reviewedAt = now
  candidate.rationale = input.rationale.trim()
  candidate.auditId = auditId
  candidate.updatedAt = now
  saveCandidate(candidate, homeDir)

  const audit: EvolutionAuditEntry = {
    auditId,
    timestamp: now,
    action: 'review',
    candidateId: candidate.id,
    decision: input.decision,
    reviewer,
    rationale: candidate.rationale,
    snapshotDir,
  }
  appendFileSync(auditPath, JSON.stringify(audit) + '\n', 'utf-8')

  return { candidate, audit, syncReport }
}

/**
 * 根据审核审计 ID 回滚自定义规范层并重新同步全部已安装 Agent。
 */
export function rollbackStandardsByAuditId(
  targetAuditId: string,
  options: { homeDir?: string; packageRoot?: string; reviewer?: string; rationale?: string } = {},
): {
  restoredFrom: string
  audit: EvolutionAuditEntry
  syncReport: GlobalSyncReport
} {
  const homeDir = options.homeDir ?? homedir()
  const { auditPath, snapshotsDir } = ensureEvolutionDirs(homeDir)
  const snapshotDir = join(snapshotsDir, targetAuditId)
  if (!existsSync(snapshotDir)) {
    throw new Error(`Snapshot for audit "${targetAuditId}" not found`)
  }

  const { localMarkdownPath, overridesPath } = ensureCustomStandardsFiles(homeDir)
  const snapMd = join(snapshotDir, 'rules.local.md')
  const snapOverrides = join(snapshotDir, 'overrides.json')
  if (existsSync(snapMd)) {
    writeFileSync(localMarkdownPath, readFileSync(snapMd, 'utf-8'), 'utf-8')
  }
  if (existsSync(snapOverrides)) {
    const parsed = JSON.parse(readFileSync(snapOverrides, 'utf-8'))
    writeOverridesFile(parsed, homeDir)
  } else {
    writeOverridesFile(readOverridesFile(homeDir), homeDir)
  }

  const syncReport = syncGlobalStandards({ homeDir, packageRoot: options.packageRoot })
  const audit: EvolutionAuditEntry = {
    auditId: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    action: 'rollback',
    reviewer: options.reviewer ?? 'human',
    rationale: options.rationale ?? `Rollback to pre-${targetAuditId} snapshot`,
    rolledBackFromAuditId: targetAuditId,
    snapshotDir: overridesPath,
  }
  appendFileSync(auditPath, JSON.stringify(audit) + '\n', 'utf-8')
  return { restoredFrom: snapshotDir, audit, syncReport }
}

export function readEvolutionAuditLog(homeDir: string = homedir()): EvolutionAuditEntry[] {
  const { auditPath } = ensureEvolutionDirs(homeDir)
  if (!existsSync(auditPath)) return []
  return readFileSync(auditPath, 'utf-8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try {
        return JSON.parse(line) as EvolutionAuditEntry
      } catch {
        return null
      }
    })
    .filter((x): x is EvolutionAuditEntry => x !== null)
    .reverse()
}

export function readObservations(homeDir: string = homedir()): StandardObservation[] {
  const { observationsPath } = ensureEvolutionDirs(homeDir)
  if (!existsSync(observationsPath)) return []
  return readFileSync(observationsPath, 'utf-8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try {
        return JSON.parse(line) as StandardObservation
      } catch {
        return null
      }
    })
    .filter((x): x is StandardObservation => x !== null)
}

function saveCandidate(candidate: EvolutionCandidate, homeDir: string): void {
  const { candidatesDir } = ensureEvolutionDirs(homeDir)
  writeFileSync(join(candidatesDir, `${candidate.id}.json`), JSON.stringify(candidate, null, 2), 'utf-8')
}

function createCustomStandardsSnapshot(snapshotsDir: string, auditId: string, homeDir: string): string {
  const { localMarkdownPath, overridesPath } = ensureCustomStandardsFiles(homeDir)
  const dir = join(snapshotsDir, auditId)
  mkdirSync(dir, { recursive: true })
  if (existsSync(localMarkdownPath)) {
    writeFileSync(join(dir, 'rules.local.md'), readFileSync(localMarkdownPath, 'utf-8'), 'utf-8')
  }
  if (existsSync(overridesPath)) {
    writeFileSync(join(dir, 'overrides.json'), readFileSync(overridesPath, 'utf-8'), 'utf-8')
  }
  return dir
}
