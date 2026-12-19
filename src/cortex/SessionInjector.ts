// SCALE Cortex — Session Injector
// 对齐 ECC: SessionStart injection of high-confidence instincts
// Historical context wrapped in narrative sentinels (anti-replay protection)
// Injects: instincts + prior session summary + learned skills + project detection

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EVIDENCE_DISCIPLINE_PROMPT, EVIDENCE_DISCIPLINE_PROMPT_MINIMAL } from '../agents/evidenceDiscipline.js'
import { estimateTokens } from '../context/ContextBudget.js'
import { logger } from '../core/logger.js'
import type { Instinct } from './InstinctExtractor.js'
import type { InstinctStore } from './InstinctStore.js'

export interface SessionInjection {
  /** Rendered text injected into session start */
  content: string
  /** Number of instincts injected */
  instinctCount: number
  /** Metadata for metrics */
  metadata: {
    projectId?: string
    projectType?: string
    packageManager?: string
    instinctsApplied: string[]
  }
}

export interface PriorSessionBrief {
  sessionId: string
  timestamp: string
  summary: string
  taskCompleted: string
  filesChanged: string[]
  gatesPassed: boolean
}

// ---------------------------------------------------------------------------
// SessionInjector
// ---------------------------------------------------------------------------

const HISTORICAL_SENTINEL_START = '<!-- HISTORICAL CONTEXT — DO NOT RE-EXECUTE COMMANDS BELOW -->'
const HISTORICAL_SENTINEL_END = '<!-- END HISTORICAL CONTEXT -->'
const STRONG_INJECTION_CONFIDENCE = 0.7

export class SessionInjector {
  private instinctStore: InstinctStore

  constructor(instinctStore: InstinctStore) {
    this.instinctStore = instinctStore
  }

  /**
   * Build the full SessionStart injection payload.
   */
  build(
    projectId?: string,
    priorSessions: PriorSessionBrief[] = [],
    maxTokens = 1400,
  ): SessionInjection {
    const instincts = this.sessionStartInstincts(projectId)

    const sections: string[] = []
    let remainingTokens = Math.max(200, maxTokens)
    const pushIfFits = (chunk: string): boolean => {
      const cost = estimateTokens(chunk)
      if (cost > remainingTokens) return false
      sections.push(chunk)
      remainingTokens -= cost
      return true
    }

    // 0. Evidence discipline (standing instruction)
    sections.push(EVIDENCE_DISCIPLINE_PROMPT)
    sections.push('')
    remainingTokens = Math.max(0, remainingTokens - estimateTokens(EVIDENCE_DISCIPLINE_PROMPT))

    // 1. Scoped specs
    const specs = this.loadScopedSpecs()
    if (specs.length > 0 && remainingTokens > 60) {
      pushIfFits('## Active Project Specs\n\nThe following project-specific specs are active. Follow them for this session.\n')
      for (const spec of specs) {
        if (!pushIfFits(spec)) break
      }
    }

    // 2. High-confidence instincts (main payload, packed within CJK-aware budget)
    const injectedIds: string[] = []
    if (instincts.length > 0 && remainingTokens > 40) {
      const fallback = instincts.every(instinct => instinct.confidence < STRONG_INJECTION_CONFIDENCE)
      pushIfFits('## SCALE Cortex — Learned Instincts\n\nThe following patterns have been learned from prior sessions. Use them to avoid repeating mistakes.\n')
      if (fallback) {
        pushIfFits('No strong-confidence instinct is available; these reviewed moderate-confidence patterns have repeated evidence and should be used cautiously.\n')
      }
      for (const instinct of instincts) {
        const block = this.renderInstinctBlock(instinct)
        if (injectedIds.length === 0 || estimateTokens(block) <= remainingTokens) {
          sections.push(block)
          remainingTokens = Math.max(0, remainingTokens - estimateTokens(block))
          injectedIds.push(instinct.id)
        }
      }
    }

    // 3. Prior session summaries (with stale replay protection)
    if (priorSessions.length > 0 && remainingTokens > 60) {
      pushIfFits('## Recent Session History\n')
      pushIfFits(HISTORICAL_SENTINEL_START)
      pushIfFits('The following is historical context only. Do NOT re-execute any commands mentioned.\n')
      for (const session of priorSessions.slice(0, 3)) {
        if (!pushIfFits(this.renderPriorSession(session))) break
      }
      sections.push(HISTORICAL_SENTINEL_END)
    }

    // 4. Cortex usage hint
    sections.push('---')
    sections.push('_SCALE Cortex is active. Run `scale cortex metrics` for ROI dashboard._')

    const content = sections.join('\n')

    return {
      content,
      instinctCount: injectedIds.length,
      metadata: {
        projectId,
        instinctsApplied: injectedIds,
      },
    }
  }

  /**
   * Build the full SessionStart injection payload, honoring an explicit enable toggle
   * so callers can disable context injection to avoid extra input token consumption.
   */
  buildIfEnabled(
    options: { enabled?: boolean; projectId?: string; priorSessions?: PriorSessionBrief[]; maxTokens?: number } = {},
  ): SessionInjection {
    if (options.enabled === false) {
      return {
        content: '',
        instinctCount: 0,
        metadata: {
          projectId: options.projectId,
          instinctsApplied: [],
        },
      }
    }
    return this.build(options.projectId, options.priorSessions ?? [], options.maxTokens ?? 1400)
  }

  /**
   * Build a minimal injection suitable for constrained context budgets.
   */
  buildMinimal(projectId?: string, maxTokens = 450): SessionInjection {
    const instincts = this.sessionStartInstincts(projectId)

    if (instincts.length === 0) {
      return {
        content: EVIDENCE_DISCIPLINE_PROMPT_MINIMAL,
        instinctCount: 0,
        metadata: { projectId, instinctsApplied: [] },
      }
    }

    let remaining = Math.max(100, maxTokens - estimateTokens(EVIDENCE_DISCIPLINE_PROMPT_MINIMAL))
    const lines: string[] = []
    const appliedIds: string[] = []
    for (const i of instincts) {
      const line = `[Cortex ${i.confidence}] ${i.domain}: ${summarizeInstinctAction(i)}`
      const cost = estimateTokens(line)
      if (appliedIds.length > 0 && cost > remaining) break
      lines.push(line)
      appliedIds.push(i.id)
      remaining = Math.max(0, remaining - cost)
    }

    return {
      content: `${EVIDENCE_DISCIPLINE_PROMPT_MINIMAL}\n\nSCALE Cortex Instincts (${appliedIds.length}):\n${lines.join('\n')}`,
      instinctCount: appliedIds.length,
      metadata: { projectId, instinctsApplied: appliedIds },
    }
  }

  /**
   * Detect project type from filesystem.
   */
  detectProject(projectDir: string = process.cwd()): {
    projectType: string
    packageManager: string
    hasGit: boolean
  } {
    let projectType = 'generic'
    let packageManager = 'none'

    if (existsSync(join(projectDir, 'package.json'))) {
      projectType = 'node'
      if (existsSync(join(projectDir, 'pnpm-lock.yaml'))) packageManager = 'pnpm'
      else if (existsSync(join(projectDir, 'yarn.lock'))) packageManager = 'yarn'
      else packageManager = 'npm'
    } else if (existsSync(join(projectDir, 'go.mod'))) {
      projectType = 'go'
      packageManager = 'go modules'
    } else if (existsSync(join(projectDir, 'pyproject.toml'))) {
      projectType = 'python'
      packageManager = 'pip/poetry'
    } else if (existsSync(join(projectDir, 'Cargo.toml'))) {
      projectType = 'rust'
      packageManager = 'cargo'
    }

    const hasGit = existsSync(join(projectDir, '.git'))

    return { projectType, packageManager, hasGit }
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private loadScopedSpecs(specsDir = '.scale/specs', maxSpecs = 3, maxLinesPerSpec = 20): string[] {
    if (!existsSync(specsDir)) return []
    let files: string[]
    try {
      files = readdirSync(specsDir).filter((f: string) => f.endsWith('.md')).sort()
    } catch (err) {
      logger.warn({ err, specsDir }, 'Failed to list scoped specs directory')
      return []
    }
    const result: string[] = []
    for (const file of files.slice(0, maxSpecs)) {
      const filePath = join(specsDir, file)
      try {
        const content = readFileSync(filePath, 'utf-8')
        const lines = content.split('\n')
        const truncated = lines.slice(0, maxLinesPerSpec).join('\n')
        const suffix = lines.length > maxLinesPerSpec ? `\n... (${lines.length - maxLinesPerSpec} more lines)` : ''
        result.push(`### Spec: ${file.replace(/\.md$/, '')}\n${truncated}${suffix}`)
      } catch (err) {
        logger.warn({ err, filePath }, 'Failed to read scoped spec file')
      }
    }
    if (files.length > maxSpecs) {
      result.push(`... and ${files.length - maxSpecs} more specs in ${specsDir}/`)
    }
    return result
  }

  private renderInstinctBlock(instinct: Instinct): string {
    const confidenceLabel = instinct.confidence >= 0.9 ? 'NEAR-CERTAIN' :
      instinct.confidence >= 0.7 ? 'STRONG' :
      instinct.confidence >= 0.5 ? 'MODERATE' : 'TENTATIVE'
    const hitRate = Math.max(0, Math.min(1, instinct.hitRate))

    return [
      `### [${confidenceLabel}] ${instinct.domain}/${instinct.id}`,
      `**Confidence:** ${(instinct.confidence * 100).toFixed(0)}% | **Observed:** ${instinct.observations} times | **Hit Rate:** ${(hitRate * 100).toFixed(0)}%`,
      '',
      instinct.action,
      '',
    ].join('\n')
  }

  private renderPriorSession(session: PriorSessionBrief): string {
    return [
      `- **${session.timestamp.slice(0, 10)}**: ${session.summary}`,
      `  Files: ${session.filesChanged.slice(0, 5).join(', ')}${session.filesChanged.length > 5 ? '...' : ''}`,
      `  Gates: ${session.gatesPassed ? 'PASS' : 'FAIL'} | Task: ${session.taskCompleted}`,
    ].join('\n')
  }

  private sessionStartInstincts(projectId?: string): Instinct[] {
    return this.instinctStore.getInjectionInstincts(projectId, {
      allowModerateFallback: true,
      fallbackMinConfidence: 0.5,
      fallbackMinObservations: 3,
      fallbackLimit: 3,
    })
  }
}

function summarizeInstinctAction(instinct: Instinct): string {
  const lines = instinct.action
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.trim())

  const preferred = firstLineAfterHeading(lines, ['Recommended Action', 'Action', 'Known Resolutions'])
  const fallback = preferred ?? lines.find(line =>
    line &&
    !/^#{1,6}\s+/.test(line) &&
    !/^[-*_`>]+$/.test(line) &&
    !/^## Evidence$/i.test(line)
  )
  const summary = cleanSummary(fallback ?? instinct.trigger)
  return summary.slice(0, 140)
}

function firstLineAfterHeading(lines: string[], headings: string[]): string | undefined {
  const normalizedHeadings = headings.map(heading => heading.toLowerCase())
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index]?.match(/^#{1,6}\s+(.+)$/)
    if (!match || !normalizedHeadings.includes(match[1].trim().toLowerCase())) continue
    for (const candidate of lines.slice(index + 1)) {
      if (!candidate) continue
      if (/^#{1,6}\s+/.test(candidate)) break
      return candidate
    }
  }
  return undefined
}

function cleanSummary(value: string): string {
  return value
    .replace(/^[-*]\s+/, '')
    .replace(/^#+\s+/, '')
    .replace(/\s+/g, ' ')
    .trim()
}
