import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface BroDecisionCard {
  id: string
  title: string
  context: string
  optionA: string
  optionB: string
  recommended: 'A' | 'B'
}

export interface BroTaskBrief {
  id: string
  name: string
  phase: string
  status: string
}

export interface BroSessionBrief {
  sessionId: string
  name: string
  status?: string
  pendingCount?: number
  lastError?: string
}

export interface BroSummary {
  generatedAt: string
  branch: string
  dirtyFilesCount: number
  dirtySample: string[]
  activeTasks: BroTaskBrief[]
  activeSessionsCount: number
  pendingMessagesCount: number
  blockers: string[]
  decisionsNeeded: BroDecisionCard[]
  headline: string
  plainTextSummary: string
}

function readGitBranch(cwd: string): string {
  try {
    return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || 'unknown'
  } catch {
    return 'unknown'
  }
}

function readGitDirty(cwd: string): string[] {
  try {
    const out = execFileSync('git', ['status', '--short'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  } catch {
    return []
  }
}

function readTasks(cwd: string): BroTaskBrief[] {
  const tasksDir = join(cwd, '.scale', 'tasks')
  if (!existsSync(tasksDir)) return []
  const items: BroTaskBrief[] = []
  try {
    for (const entry of readdirSync(tasksDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const taskFile = join(tasksDir, entry.name, 'task.json')
      if (!existsSync(taskFile)) continue
      try {
        const parsed = JSON.parse(readFileSync(taskFile, 'utf-8')) as {
          id?: string
          name?: string
          title?: string
          phase?: string
          currentPhase?: string
          status?: string
        }
        items.push({
          id: parsed.id ?? entry.name,
          name: parsed.name ?? parsed.title ?? entry.name,
          phase: parsed.phase ?? parsed.currentPhase ?? 'unknown',
          status: parsed.status ?? 'active',
        })
      } catch {
        // skip unreadable task.json
      }
    }
  } catch {
    return []
  }
  return items.slice(0, 12)
}

function readBlockers(cwd: string): string[] {
  const blockers: string[] = []
  const reviewsDir = join(cwd, '.scale', 'reviews')
  if (existsSync(reviewsDir)) {
    try {
      for (const file of readdirSync(reviewsDir)) {
        if (!file.endsWith('.json')) continue
        try {
          const data = JSON.parse(readFileSync(join(reviewsDir, file), 'utf-8')) as {
            verdict?: string
            blockers?: Array<{ message?: string; title?: string }>
          }
          if (data.verdict === 'BLOCK' || (Array.isArray(data.blockers) && data.blockers.length > 0)) {
            const first = data.blockers?.[0]?.message ?? data.blockers?.[0]?.title ?? 'Review blocker present'
            blockers.push(`${file}: ${first}`)
          }
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }
  return blockers.slice(0, 8)
}

export function buildBroSummary(
  cwd: string = process.cwd(),
  options: { sessions?: BroSessionBrief[] } = {},
): BroSummary {
  const branch = readGitBranch(cwd)
  const dirty = readGitDirty(cwd)
  const tasks = readTasks(cwd)
  const activeTasks = tasks.filter(t => t.status !== 'completed' && t.status !== 'done' && t.status !== 'archived')
  const blockers = readBlockers(cwd)
  const sessions = options.sessions ?? []
  const activeSessionsCount = sessions.filter(s => s.status !== 'stopped' && s.status !== 'closed').length
  const pendingMessagesCount = sessions.reduce((sum, s) => sum + (Number(s.pendingCount) || 0), 0)
  const erroredSessions = sessions.filter(s => Boolean(s.lastError))

  const decisionsNeeded: BroDecisionCard[] = []
  if (blockers.length > 0) {
    decisionsNeeded.push({
      id: 'resolve-blockers',
      title: '评审存在阻断项，如何推进？',
      context: blockers[0],
      optionA: '按根因修复阻断项并重新跑验证门禁',
      optionB: '暂时延后该分支并先隔离审查',
      recommended: 'A',
    })
  }
  if (erroredSessions.length > 0) {
    const firstErr = erroredSessions[0]
    decisionsNeeded.push({
      id: 'session-error-recovery',
      title: `会话 ${firstErr.name} 执行异常，如何处理？`,
      context: firstErr.lastError ?? 'Agent session reported an error',
      optionA: '切换到 /sharpen 聚焦根因重构并重跑验证',
      optionB: '暂停该会话，改用 /arena 开隔离 worktree 对比方案',
      recommended: 'A',
    })
  }
  if (dirty.length > 15) {
    decisionsNeeded.push({
      id: 'split-dirty-tree',
      title: `当前工作区有 ${dirty.length} 个未提交改动，是否按 Wave 切片提交？`,
      context: `分支 ${branch} 改动较多，直接继续叠加会增加排查成本。`,
      optionA: '先运行验证门禁并按当前切片提交一个干净 commit',
      optionB: '继续在当前工作区累积改动',
      recommended: 'A',
    })
  }
  if (decisionsNeeded.length === 0) {
    decisionsNeeded.push({
      id: 'ready-next-slice',
      title: '当前无阻塞，选择下一步推进动作',
      context: activeTasks.length > 0 || pendingMessagesCount > 0
        ? `活跃任务 ${activeTasks.length} 个、待处理消息 ${pendingMessagesCount} 条，分支 ${branch} 状态正常。`
        : `分支 ${branch} 空闲，可直接从 Prompt Studio 发起新需求对齐。`,
      optionA: activeTasks.length > 0 ? '继续推进当前活跃任务并跑验证' : '用 /align 对齐一个新目标并生成合约',
      optionB: '运行 scale verify / rules audit 检查仓库健康度',
      recommended: 'A',
    })
  }

  const headline = blockers.length > 0 || erroredSessions.length > 0
    ? `⚠️ ${blockers.length + erroredSessions.length} 个阻断/异常待处理 · 分支 ${branch} (${dirty.length} 改动)`
    : `✅ 状态正常 · 分支 ${branch} · ${activeTasks.length} 活跃任务 · ${activeSessionsCount} 在线会话 · ${dirty.length} 未提交`

  const lines = [
    `# /bro 30秒拍板摘要`,
    headline,
    '',
    `- 活跃任务 (${activeTasks.length}): ${activeTasks.length ? activeTasks.map(t => `${t.name}[${t.phase}]`).join(', ') : '无'}`,
    `- 在线会话 (${activeSessionsCount}) / 待处理消息 (${pendingMessagesCount})`,
    `- 阻断项 (${blockers.length}): ${blockers.length ? blockers.join(' | ') : '无'}`,
    '',
    '## 需要你拍板',
    ...decisionsNeeded.map((d, idx) => [
      `${idx + 1}. **${d.title}** (${d.context})`,
      `   - A: ${d.optionA}${d.recommended === 'A' ? ' [推荐]' : ''}`,
      `   - B: ${d.optionB}${d.recommended === 'B' ? ' [推荐]' : ''}`,
    ].join('\n')),
  ]

  return {
    generatedAt: new Date().toISOString(),
    branch,
    dirtyFilesCount: dirty.length,
    dirtySample: dirty.slice(0, 10),
    activeTasks,
    activeSessionsCount,
    pendingMessagesCount,
    blockers,
    decisionsNeeded,
    headline,
    plainTextSummary: lines.join('\n'),
  }
}
