// SCALE Engine — Deterministic Output Spill & Compressor (SWE-Compressor / ACE inspired)
// Keeps short tool outputs verbatim; spills oversized outputs to disk and returns
// a bounded high-signal digest (errors, assertions, stack frames, summaries + head/tail).

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface OutputSpillOptions {
  maxChars?: number
  spillDir?: string
  label?: string
  exitCode?: number
}

export interface CompressedToolOutput {
  compressed: boolean
  output: string
  originalChars: number
  compressedChars: number
  savedRatio: number
  spillPath?: string
  originalLines: number
  signalLineCount: number
}

interface ScoredLine {
  index: number
  text: string
  score: number
}

const DEFAULT_MAX_CHARS = 4000
const MIN_EFFECTIVE_MAX_CHARS = 80
let spillSequence = 0

const ERROR_PATTERN =
  /\b(error|err!|fatal|panic|exception|unhandled|rejected|syntaxerror|typeerror|referenceerror|rangeerror|cannot find|enoent|econnrefused|eacces|ts\d{4}:|traceback)\b/i

const FAILURE_ASSERT_PATTERN =
  /(\bFAIL\b|\bFAILED\b|\bFAILURE\b|AssertionError|AssertionFailed|Expected:|Received:|Actual:|Expected\s+\S+|×\s|✗\s|✖\s|---\s+FAIL\b|failures?:|failed:)/i

const STACK_FRAME_PATTERN =
  /^(\s*at\s+.+\(.+:\d+(:\d+)?\)|\s*at\s+\S+:\d+|\s*File\s+".+",\s+line\s+\d+|\s*-->\s+.+:\d+:\d+|\s*\S+\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs):\d+(:\d+)?)/

const SUMMARY_PATTERN =
  /(Test Files\b|Tests\s+\d|Duration\s+\d|passed|failed|skipped|total\b|Summary:|exit code|exited with|Done in\b|Built in\b|Found \d+ error|\bPASS\b|---\s+PASS\b|^ok\s+\S+\s+\d|\d+\s+passing|\d+\s+failing)/i

const WARNING_PATTERN = /\b(warn(ing)?|deprecated|timeout|timed out)\b/i

function sanitizeLabel(label?: string): string {
  const cleaned = (label ?? 'output')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
  return cleaned || 'output'
}

function writeSpillFile(spillDir: string, rawOutput: string, label?: string): string {
  mkdirSync(spillDir, { recursive: true })
  spillSequence += 1
  const timestamp = `${Date.now()}-${spillSequence.toString(36)}`
  const safeLabel = sanitizeLabel(label)
  const filePath = join(spillDir, `spill-${timestamp}-${safeLabel}.log`)
  writeFileSync(filePath, rawOutput, 'utf8')
  return filePath
}

function scoreLine(line: string, exitCode?: number): number {
  const trimmed = line.trim()
  if (!trimmed) return 0
  let score = 0
  if (FAILURE_ASSERT_PATTERN.test(trimmed)) score += 10
  if (ERROR_PATTERN.test(trimmed)) score += 9
  if (STACK_FRAME_PATTERN.test(line)) score += 7
  if (SUMMARY_PATTERN.test(trimmed)) score += 6
  if (WARNING_PATTERN.test(trimmed)) score += 3
  if (score > 0 && exitCode !== undefined && exitCode !== 0) {
    score += 2
  }
  return score
}

function clipLine(line: string, maxLineChars: number): string {
  if (line.length <= maxLineChars) return line
  if (maxLineChars <= 3) return line.slice(0, maxLineChars)
  return `${line.slice(0, maxLineChars - 3)}...`
}

function collapseConsecutiveDuplicates(lines: string[]): string[] {
  if (lines.length === 0) return []
  const result: string[] = []
  let prev = lines[0]
  let count = 1
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === prev) {
      count += 1
    } else {
      result.push(count > 1 ? `${prev} (x${count})` : prev)
      prev = lines[i]
      count = 1
    }
  }
  result.push(count > 1 ? `${prev} (x${count})` : prev)
  return result
}

function joinWithinBudget(lines: string[], budget: number, maxLineChars: number): string[] {
  if (budget <= 0) return []
  const out: string[] = []
  let used = 0
  for (const rawLine of lines) {
    const line = clipLine(rawLine, maxLineChars)
    const add = line.length + (out.length > 0 ? 1 : 0)
    if (used + add > budget) break
    out.push(line)
    used += add
  }
  return out
}

function joinTailWithinBudget(lines: string[], budget: number, maxLineChars: number): string[] {
  if (budget <= 0) return []
  const reversed: string[] = []
  let used = 0
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = clipLine(lines[i], maxLineChars)
    const add = line.length + (reversed.length > 0 ? 1 : 0)
    if (used + add > budget) break
    reversed.push(line)
    used += add
  }
  return reversed.reverse()
}

function extractHighSignalLines(lines: string[], exitCode?: number): ScoredLine[] {
  const picked = new Map<number, ScoredLine>()
  for (let i = 0; i < lines.length; i += 1) {
    const score = scoreLine(lines[i], exitCode)
    if (score > 0) {
      picked.set(i, { index: i, text: lines[i], score })
      // Include immediate follow-up line for high-severity error/assertion blocks
      if (score >= 9 && i + 1 < lines.length) {
        const nextTrimmed = lines[i + 1].trim()
        if (nextTrimmed && !picked.has(i + 1)) {
          picked.set(i + 1, { index: i + 1, text: lines[i + 1], score: Math.max(4, score - 3) })
        }
      }
    }
  }
  return Array.from(picked.values()).sort((a, b) => a.index - b.index)
}

export function compressToolOutput(
  rawOutput: string,
  options: OutputSpillOptions = {},
): CompressedToolOutput {
  const maxChars = Math.max(
    MIN_EFFECTIVE_MAX_CHARS,
    typeof options.maxChars === 'number' && Number.isFinite(options.maxChars)
      ? Math.floor(options.maxChars)
      : DEFAULT_MAX_CHARS,
  )
  const originalChars = rawOutput.length
  const lines = rawOutput.length === 0 ? [] : rawOutput.split(/\r?\n/)
  const originalLines = lines.length

  if (originalChars <= maxChars) {
    return {
      compressed: false,
      output: rawOutput,
      originalChars,
      compressedChars: originalChars,
      savedRatio: 0,
      originalLines,
      signalLineCount: 0,
    }
  }

  const spillPath = options.spillDir
    ? writeSpillFile(options.spillDir, rawOutput, options.label)
    : undefined

  const headerParts = [
    `[output compressed: ${originalChars} chars, ${originalLines} lines -> <=${maxChars} chars]`,
  ]
  if (typeof options.exitCode === 'number') {
    headerParts.push(`exitCode=${options.exitCode}`)
  }
  if (spillPath) {
    headerParts.push(`fullLog=${spillPath}`)
  }
  const header = headerParts.join(' | ')

  const maxLineChars = Math.max(80, Math.min(240, Math.floor(maxChars * 0.25)))
  const remainingAfterHeader = Math.max(0, maxChars - header.length - 4)

  const headCandidates = collapseConsecutiveDuplicates(lines.slice(0, 8).filter(l => l.trim().length > 0))
  const tailCandidates = collapseConsecutiveDuplicates(lines.slice(-10).filter(l => l.trim().length > 0))
  const scoredSignals = extractHighSignalLines(lines, options.exitCode)

  // Budget allocation: when high-signal lines exist, reserve most budget for them;
  // otherwise expand head/tail preview to use the available budget effectively.
  const sectionOverhead = 64
  const contentBudget = Math.max(0, remainingAfterHeader - sectionOverhead)
  const hasSignals = scoredSignals.length > 0
  const headBudget = Math.floor(contentBudget * (hasSignals ? 0.18 : 0.45))
  const tailBudget = Math.floor(contentBudget * (hasSignals ? 0.22 : 0.55))

  const headLines = joinWithinBudget(headCandidates, headBudget, maxLineChars)
  const tailLines = joinTailWithinBudget(tailCandidates, tailBudget, maxLineChars)

  const headUsed = headLines.join('\n').length
  const tailUsed = tailLines.join('\n').length
  const signalBudget = Math.max(0, contentBudget - headUsed - tailUsed)

  // If there are many signal lines, select top-scored entries first, then preserve original line order
  let orderedSignals = scoredSignals
  if (scoredSignals.length > 60) {
    const byScore = [...scoredSignals].sort((a, b) => b.score - a.score || a.index - b.index)
    orderedSignals = byScore.slice(0, 60).sort((a, b) => a.index - b.index)
  }

  const formattedSignals = collapseConsecutiveDuplicates(
    orderedSignals.map(item => `L${item.index + 1}: ${item.text.trimEnd()}`),
  )
  const signalLines = joinWithinBudget(formattedSignals, signalBudget, maxLineChars)

  const sections: string[] = [header]
  if (headLines.length > 0) {
    sections.push(`--- head ---\n${headLines.join('\n')}`)
  }
  if (signalLines.length > 0) {
    sections.push(`--- high-signal (${scoredSignals.length} matches) ---\n${signalLines.join('\n')}`)
  }
  if (tailLines.length > 0) {
    sections.push(`--- tail ---\n${tailLines.join('\n')}`)
  }

  let output = sections.join('\n')
  if (output.length > maxChars) {
    output = `${output.slice(0, Math.max(0, maxChars - 3))}...`
  }

  const compressedChars = output.length
  const savedRatio = originalChars > 0
    ? Number(Math.max(0, (originalChars - compressedChars) / originalChars).toFixed(4))
    : 0

  return {
    compressed: true,
    output,
    originalChars,
    compressedChars,
    savedRatio,
    ...(spillPath ? { spillPath } : {}),
    originalLines,
    signalLineCount: scoredSignals.length,
  }
}
