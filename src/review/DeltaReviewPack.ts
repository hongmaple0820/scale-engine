import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { shouldReviewFile, type DiffInput } from '../workflow/ReviewAnalyzer.js'
import {
  classifyDiffRiskTier,
  scanMultiLangLeftShiftDiffs,
  type DiffRiskClassification,
} from '../workflow/MultiLangLeftShiftGate.js'
import type { ReviewFinding } from '../workflow/ReviewStore.js'
import type { FreshVerifyInput } from './FreshContextVerifier.js'

export interface R1ChecklistItem {
  id: string
  text: string
  status: 'pending' | 'resolved'
}

export interface DeltaReviewFileSummary {
  status: string
  path: string
  included: boolean
  truncated: boolean
  lineCount: number
}

export interface DeltaReviewPack {
  generatedAt: string
  repoDir: string
  baseRef: string
  headRef: string
  risk: DiffRiskClassification
  diffStat: string
  files: DeltaReviewFileSummary[]
  r1Checklist: R1ChecklistItem[]
  leftShiftFindings: ReviewFinding[]
  deltaDiff: string
  totalDeltaLines: number
  estimatedDeltaTokens: number
  truncated: boolean
}

export interface DeltaReviewPackOptions {
  repoDir?: string
  baseRef: string
  headRef?: string
  r1FindingsPath?: string
  r1Findings?: string[]
  maxDiffChars?: number
  maxHunkLines?: number
  runLeftShiftScan?: boolean
}

function runGit(repoDir: string, args: string[]): string {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: repoDir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function parseNameStatus(raw: string): Array<{ status: string; path: string }> {
  return raw
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const parts = line.split(/\t+/)
      const status = parts[0] ?? 'M'
      const path = (parts[parts.length - 1] ?? '').replace(/\\/g, '/')
      return { status, path }
    })
    .filter(item => item.path.length > 0)
}

function parseNumStatDeltaLines(raw: string): number {
  let total = 0
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const [addedRaw, deletedRaw] = trimmed.split(/\t+/)
    const added = Number.parseInt(addedRaw ?? '0', 10)
    const deleted = Number.parseInt(deletedRaw ?? '0', 10)
    if (Number.isFinite(added)) total += added
    if (Number.isFinite(deleted)) total += deleted
  }
  return total
}

function parseR1Findings(options: DeltaReviewPackOptions, repoDir: string): R1ChecklistItem[] {
  const items: string[] = [...(options.r1Findings ?? [])]
  if (options.r1FindingsPath) {
    const fullPath = resolve(repoDir, options.r1FindingsPath)
    if (existsSync(fullPath)) {
      const raw = readFileSync(fullPath, 'utf-8').trim()
      if (fullPath.toLowerCase().endsWith('.json')) {
        try {
          const parsed = JSON.parse(raw) as unknown
          if (Array.isArray(parsed)) {
            for (const entry of parsed) {
              if (typeof entry === 'string') {
                items.push(entry)
              } else if (entry && typeof entry === 'object' && 'description' in entry) {
                const rec = entry as { severity?: string; file?: string; description?: string }
                items.push(`[${rec.severity ?? 'MEDIUM'}] ${rec.file ? `${rec.file}: ` : ''}${String(rec.description)}`)
              }
            }
          }
        } catch {
          // Fall back to line parsing if JSON is malformed.
        }
      }
      if (items.length === (options.r1Findings?.length ?? 0)) {
        for (const line of raw.split(/\r?\n/)) {
          const trimmed = line.trim()
          if (!trimmed) continue
          const bulletMatch = trimmed.match(/^(?:[-*]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)$/)
          if (bulletMatch) {
            items.push(bulletMatch[1].trim())
          } else if (/^\[(?:CRITICAL|HIGH|MEDIUM|LOW)\]/i.test(trimmed)) {
            items.push(trimmed)
          }
        }
      }
    }
  }

  return items.slice(0, 50).map((text, idx) => ({
    id: `R1-${idx + 1}`,
    text,
    status: 'pending',
  }))
}

export function buildDeltaReviewPack(options: DeltaReviewPackOptions): DeltaReviewPack {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const baseRef = options.baseRef.trim()
  const headRef = (options.headRef ?? 'HEAD').trim()
  const maxDiffChars = Math.max(1000, options.maxDiffChars ?? 12_000)
  const maxHunkLines = Math.max(20, options.maxHunkLines ?? 250)
  const range = `${baseRef}..${headRef}`

  const diffStat = runGit(repoDir, ['diff', '--stat', '--no-color', range]).trim()
  const numStatRaw = runGit(repoDir, ['diff', '--numstat', '--no-color', range])
  const totalDeltaLines = parseNumStatDeltaLines(numStatRaw)
  const nameStatus = parseNameStatus(runGit(repoDir, ['diff', '--name-status', '--no-color', range]))

  const reviewablePaths = nameStatus.map(item => item.path).filter(shouldReviewFile)
  const risk = classifyDiffRiskTier(reviewablePaths, totalDeltaLines)

  const files: DeltaReviewFileSummary[] = []
  const diffsForLeftShift: DiffInput[] = []
  const diffChunks: string[] = []
  let usedChars = 0
  let truncated = false

  for (const entry of nameStatus) {
    if (!shouldReviewFile(entry.path)) {
      files.push({
        status: entry.status,
        path: entry.path,
        included: false,
        truncated: false,
        lineCount: 0,
      })
      continue
    }

    let fileDiff = ''
    try {
      fileDiff = runGit(repoDir, ['diff', '--unified=2', '--no-color', range, '--', entry.path]).trimEnd()
    } catch {
      fileDiff = ''
    }

    if (fileDiff) {
      diffsForLeftShift.push({ file: entry.path, text: fileDiff.slice(0, 20_000) })
    }

    const lines = fileDiff ? fileDiff.split(/\r?\n/) : []
    let fileTruncated = false
    let boundedText = fileDiff
    if (lines.length > maxHunkLines) {
      boundedText = [
        ...lines.slice(0, maxHunkLines),
        `... [${lines.length - maxHunkLines} diff lines omitted for ${entry.path}] ...`,
      ].join('\n')
      fileTruncated = true
      truncated = true
    }

    if (usedChars + boundedText.length > maxDiffChars) {
      const remaining = Math.max(0, maxDiffChars - usedChars)
      if (remaining > 200) {
        diffChunks.push(
          `${boundedText.slice(0, remaining)}\n... [delta diff capped at ${maxDiffChars} chars] ...`,
        )
        usedChars = maxDiffChars
      }
      fileTruncated = true
      truncated = true
      files.push({
        status: entry.status,
        path: entry.path,
        included: remaining > 200,
        truncated: true,
        lineCount: lines.length,
      })
      continue
    }

    if (boundedText) {
      diffChunks.push(boundedText)
      usedChars += boundedText.length + 2
    }

    files.push({
      status: entry.status,
      path: entry.path,
      included: true,
      truncated: fileTruncated,
      lineCount: lines.length,
    })
  }

  const leftShiftFindings = options.runLeftShiftScan === false
    ? []
    : scanMultiLangLeftShiftDiffs(diffsForLeftShift)

  const deltaDiff = diffChunks.join('\n\n')
  const r1Checklist = parseR1Findings(options, repoDir)
  const renderedEstimated = Math.ceil((deltaDiff.length + diffStat.length + 400) / 4)

  return {
    generatedAt: new Date().toISOString(),
    repoDir,
    baseRef,
    headRef,
    risk,
    diffStat,
    files,
    r1Checklist,
    leftShiftFindings,
    deltaDiff,
    totalDeltaLines,
    estimatedDeltaTokens: renderedEstimated,
    truncated,
  }
}

export function renderDeltaReviewPackMarkdown(pack: DeltaReviewPack): string {
  const lines: string[] = []
  lines.push(`# R2 Delta Review Pack (${pack.baseRef}..${pack.headRef})`)
  lines.push('')
  lines.push(`- Risk Tier: **${pack.risk.tier}** (${pack.risk.recommendedReview}, ~${pack.risk.estimatedTokenSavingsPct}% token savings)`)
  lines.push(`- Changed Files: ${pack.files.length} | Total Line Delta: ${pack.totalDeltaLines} | Est. Delta Tokens: ~${pack.estimatedDeltaTokens}`)
  if (pack.risk.t2Triggers.length > 0) {
    lines.push(`- T2 Triggers: ${pack.risk.t2Triggers.join(', ')}`)
  }
  lines.push('')

  if (pack.r1Checklist.length > 0) {
    lines.push('## R1 Findings Verification Checklist')
    for (const item of pack.r1Checklist) {
      lines.push(`- [ ] **${item.id}**: ${item.text}`)
    }
    lines.push('')
  }

  lines.push('## 0-Token Left-Shift Preflight')
  if (pack.leftShiftFindings.length === 0) {
    lines.push('- Passed: 0 static left-shift findings in delta diff.')
  } else {
    for (const f of pack.leftShiftFindings) {
      lines.push(`- [${f.severity}] ${f.file ?? '(general)'}: ${f.description}${f.evidence ? ` (${f.evidence})` : ''}`)
    }
  }
  lines.push('')

  lines.push('## Diff Stat')
  lines.push('```text')
  lines.push(pack.diffStat || '(no diff)')
  lines.push('```')
  lines.push('')

  lines.push('## Bounded Delta Diff')
  lines.push('```diff')
  lines.push(pack.deltaDiff || '(empty diff)')
  lines.push('```')
  return lines.join('\n')
}

export function toFreshVerifyInput(
  pack: DeltaReviewPack,
  options: { outcome?: string; verificationSurface?: string[]; gateSummary?: string } = {},
): FreshVerifyInput {
  const leftShiftSummary = pack.leftShiftFindings.length === 0
    ? 'left-shift-gate=passed (0 findings)'
    : `left-shift-gate=findings:${pack.leftShiftFindings.length} (${pack.leftShiftFindings.map(f => `${f.severity}:${f.file ?? ''}`).slice(0, 5).join(', ')})`

  const checklistNote = pack.r1Checklist.length > 0
    ? `\nR1 checklist (${pack.r1Checklist.length}): ${pack.r1Checklist.map(c => c.text).slice(0, 6).join(' | ')}`
    : ''

  return {
    outcome: options.outcome ?? `Delta review for ${pack.baseRef}..${pack.headRef} (tier=${pack.risk.tier})`,
    verificationSurface: options.verificationSurface ?? pack.files.filter(f => f.included).map(f => f.path),
    gateSummary: `${options.gateSummary ? `${options.gateSummary}; ` : ''}${leftShiftSummary}${checklistNote}`,
    diffSummary: pack.deltaDiff || pack.diffStat,
  }
}
