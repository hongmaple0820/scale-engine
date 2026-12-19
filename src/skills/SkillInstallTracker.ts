import { randomUUID } from 'node:crypto'
import type { SkillInstallJobRecord, SkillInstallStage } from '../shared/skillHubTypes.js'

const MAX_RECENT_JOBS = 40
const recentJobs: SkillInstallJobRecord[] = []

export function startSkillInstallJob(input: {
  slug: string
  sourceId: string
  targetPlatformIds: string[]
}): SkillInstallJobRecord {
  const record: SkillInstallJobRecord = {
    jobId: `sjob_${randomUUID().slice(0, 10)}`,
    slug: input.slug,
    sourceId: input.sourceId,
    targetPlatformIds: [...input.targetPlatformIds],
    status: 'running',
    progressPct: 12,
    startedAt: new Date().toISOString(),
    summaryMessage: `正在拉取 ${input.slug} 并校验来源…`,
    stages: [
      { id: 'fetch', label: '拉取与校验', status: 'running', durationMs: 0, detail: '正在获取 SKILL.md 与哈希校验…' },
      { id: 'audit', label: '安全审计', status: 'pending', durationMs: 0, detail: '等待静态扫描' },
      { id: 'write', label: '写入平台', status: 'pending', durationMs: 0, detail: `目标 ${input.targetPlatformIds.length} 个平台` },
      { id: 'ledger', label: '账本更新', status: 'pending', durationMs: 0, detail: '等待写入完成' },
    ],
    installedCount: 0,
    skippedCount: 0,
  }
  recentJobs.unshift(record)
  if (recentJobs.length > MAX_RECENT_JOBS) {
    recentJobs.length = MAX_RECENT_JOBS
  }
  return record
}

export function updateSkillInstallStage(
  jobId: string,
  stage: SkillInstallStage,
  options?: { progressPct?: number; summaryMessage?: string; nextStageId?: SkillInstallStage['id'] },
): void {
  const target = recentJobs.find(j => j.jobId === jobId)
  if (!target) return
  const idx = target.stages.findIndex(s => s.id === stage.id)
  if (idx >= 0) target.stages[idx] = { ...stage }
  else target.stages.push({ ...stage })
  if (options?.nextStageId) {
    const next = target.stages.find(s => s.id === options.nextStageId)
    if (next && next.status === 'pending') next.status = 'running'
  }
  if (typeof options?.progressPct === 'number') target.progressPct = options.progressPct
  if (options?.summaryMessage) target.summaryMessage = options.summaryMessage
}

export function finishSkillInstallJob(
  jobId: string,
  patch: {
    status: SkillInstallJobRecord['status']
    durationMs: number
    summaryMessage: string
    error?: string
    stages: SkillInstallStage[]
    installedCount: number
    skippedCount: number
  },
): void {
  const target = recentJobs.find(j => j.jobId === jobId)
  if (!target) return
  target.status = patch.status
  target.progressPct = 100
  target.finishedAt = new Date().toISOString()
  target.durationMs = patch.durationMs
  target.summaryMessage = patch.summaryMessage
  target.error = patch.error
  target.stages = patch.stages
  target.installedCount = patch.installedCount
  target.skippedCount = patch.skippedCount
}

export function listRecentSkillInstallJobs(limit = 20): SkillInstallJobRecord[] {
  return recentJobs.slice(0, Math.max(1, Math.min(MAX_RECENT_JOBS, limit)))
}
