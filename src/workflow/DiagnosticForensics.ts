import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createDiagnosticLoop, type DiagnosticLoop } from './DiagnosticLoop.js'

export type StackLanguage = 'python' | 'ts_js' | 'java' | 'rust' | 'go' | 'generic'

export interface StackFrame {
  language: StackLanguage
  file: string
  normalizedFile: string
  line: number
  symbol?: string
  raw: string
}

export interface DiffHunkRange {
  file: string
  startLine: number
  endLine: number
  header: string
}

export interface StackDiffMatch {
  frame: StackFrame
  matchType: 'EXACT_DIFF_HUNK_HIT' | 'NEARBY_DIFF_HIT'
  hunkHeader: string
  offendingCommit?: string
  offendingAuthor?: string
  offendingSubject?: string
}

export interface StackDiffResult {
  repoDir: string
  frames: StackFrame[]
  hunksScanned: number
  hits: StackDiffMatch[]
  summary: string
}

export interface LogCluster {
  signature: string
  count: number
  fastFailCount: number
  statuses: number[]
  sampleLine: string
}

export interface LogSieveResult {
  totalLines: number
  droppedProbeLines: number
  keptSignalLines: number
  fastFailCount: number
  clusters: LogCluster[]
  focusCorrelatedLines: string[]
  signalLines: string[]
}

export interface FixtureCandidate {
  file: string
  score: number
  matchedMarkers: string[]
  firstHelperLine?: number
  sampleHelper?: string
}

export interface FixtureHuntResult {
  repoDir: string
  hint?: string
  candidates: FixtureCandidate[]
  recommendation: string
}

export interface RedactedEnvReference {
  file: string
  line: number
  varName: string
  pattern: string
}

export interface DiagnosticTriageOptions {
  repoDir?: string
  taskId?: string
  symptom?: string
  hint?: string
  traceText?: string
  logText?: string
  focus?: string
  commitsBack?: number
  windowSec?: number
}

export interface DiagnosticTriageReport {
  generatedAt: string
  repoDir: string
  symptom: string
  stackDiff?: StackDiffResult
  logSieve?: LogSieveResult
  fixtureHunt: FixtureHuntResult
  recentChangedFiles: string[]
  envReferences: RedactedEnvReference[]
  diagnosticLoop: DiagnosticLoop
  circuitBreakerRule: string
}

const CONTAINER_PREFIXES = ['/app/', '/workspace/', '/src/', '/usr/src/app/', '/opt/app/']

const PROBE_NOISE_PATTERNS = [
  /\bpath=\/healthz?\b/i,
  /\bpath=\/readyz?\b/i,
  /\bpath=\/metrics\b/i,
  /\bGET\s+\/(?:healthz?|readyz?|livez|metrics)\b/i,
  /\bkube-probe\b/i,
  /\bELB-HealthChecker\b/i,
]

const STACK_PATTERNS: Array<{ language: StackLanguage; regex: RegExp }> = [
  {
    language: 'python',
    regex: /File\s+"(?<file>[^"]+\.py)",\s+line\s+(?<line>\d+)(?:,\s+in\s+(?<sym>\S+))?/,
  },
  {
    language: 'ts_js',
    regex: /at\s+(?:(?<sym>[^\s(]+)\s+\()?(?<file>[^\s():]+(?:[\\/][^\s():]+)*\.(?:[cm]?[jt]sx?)):(?<line>\d+):\d+\)?/,
  },
  {
    language: 'java',
    regex: /at\s+(?<sym>[A-Za-z0-9_.$<>]+)\((?<file>[A-Za-z0-9_.-]+\.(?:java|kt)):(?<line>\d+)\)/,
  },
  {
    language: 'rust',
    regex: /(?:at\s+|-->\s+)(?<file>[^\s:]+\.rs):(?<line>\d+)(?::\d+)?/,
  },
  {
    language: 'go',
    regex: /(?<file>[^\s():]+\.go):(?<line>\d+)(?:\s+\+0x[0-9a-fA-F]+|:)?/,
  },
  {
    language: 'generic',
    regex: /(?<file>[^\s"'():]+\.(?:go|py|ts|tsx|js|jsx|mjs|cjs|rs|java|kt|sql)):(?<line>\d+)/,
  },
]

const FIXTURE_MARKERS: Array<{ label: string; regex: RegExp }> = [
  { label: 'temp-helper', regex: /\b(?:makeTemp|createTemp|mkdtempSync|tempdir)\b/i },
  { label: 'fixture-setup', regex: /\b(?:setup|fixture|seed|bootstrap|createTest)\w*\b/i },
  { label: 'lifecycle-hook', regex: /\b(?:beforeAll|beforeEach|afterAll)\b/ },
  { label: 'db-or-server', regex: /\b(?:sqlite|postgres|testcontainers|mockServer|createServer)\b/i },
]

const ENV_READ_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'node-env', regex: /process\.env\.([A-Z][A-Z0-9_]{1,63})/g },
  { label: 'go-env', regex: /os\.Getenv\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g },
  { label: 'py-env', regex: /os\.environ(?:\.get)?\(\s*["']([A-Z][A-Z0-9_]{1,63})["']/g },
  { label: 'py-env-bracket', regex: /os\.environ\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\]/g },
  { label: 'rust-env', regex: /std::env::var\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g },
  { label: 'java-env', regex: /System\.getenv\(\s*"([A-Z][A-Z0-9_]{1,63})"\s*\)/g },
]

function tryGit(repoDir: string, args: string[]): { ok: boolean; stdout: string } {
  try {
    const stdout = execFileSync('git', ['--no-optional-locks', ...args], {
      cwd: repoDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { ok: true, stdout }
  } catch {
    return { ok: false, stdout: '' }
  }
}

export function normalizeFramePath(rawPath: string, repoDir?: string): string {
  let normalized = rawPath.replace(/\\/g, '/').replace(/^file:\/\//, '').trim()
  if (/^\/[A-Za-z]:\//.test(normalized)) {
    normalized = normalized.slice(1)
  }

  for (const prefix of CONTAINER_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      normalized = normalized.slice(prefix.length)
      break
    }
  }

  if (repoDir) {
    const repoNorm = resolve(repoDir).replace(/\\/g, '/')
    if (normalized.toLowerCase().startsWith(repoNorm.toLowerCase() + '/')) {
      normalized = normalized.slice(repoNorm.length + 1)
    }
  }

  return normalized.replace(/^\.\//, '')
}

export function parseStackTrace(traceText: string, repoDir?: string): StackFrame[] {
  const frames: StackFrame[] = []
  const seen = new Set<string>()

  for (const rawLine of traceText.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue

    for (const { language, regex } of STACK_PATTERNS) {
      const match = line.match(regex)
      if (!match?.groups) continue
      const file = match.groups.file
      const lineNum = Number.parseInt(match.groups.line, 10)
      if (!file || !Number.isFinite(lineNum) || lineNum <= 0) continue

      // Skip Node internal frames when parsing application stack traces
      if (file.startsWith('node:') || file.includes('node_modules/')) break

      const normalizedFile = normalizeFramePath(file, repoDir)
      const dedupKey = `${normalizedFile}:${lineNum}`
      if (seen.has(dedupKey)) break
      seen.add(dedupKey)

      frames.push({
        language,
        file,
        normalizedFile,
        line: lineNum,
        symbol: match.groups.sym,
        raw: line,
      })
      break
    }
  }

  return frames
}

function parseUnifiedZeroDiffHunks(diffText: string): DiffHunkRange[] {
  const hunks: DiffHunkRange[] = []
  let currentFile: string | null = null

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice('+++ b/'.length).replace(/\\/g, '/').trim()
      continue
    }
    if (line.startsWith('+++ /dev/null')) {
      currentFile = null
      continue
    }
    if (!currentFile || !line.startsWith('@@ ')) continue

    const match = line.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@/)
    if (!match) continue
    const startLine = Number.parseInt(match[1], 10)
    const count = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1
    if (!Number.isFinite(startLine) || startLine <= 0) continue
    const endLine = count <= 0 ? startLine : startLine + count - 1
    hunks.push({ file: currentFile, startLine, endLine, header: line.trim() })
  }

  return hunks
}

function resolveCommitForLine(
  repoDir: string,
  file: string,
  line: number,
): { commit?: string; author?: string; subject?: string } {
  const res = tryGit(repoDir, ['log', '-n', '1', '-L', `${line},${line}:${file}`, '--format=%h\t%an\t%s'])
  if (!res.ok) return {}
  const firstLine = res.stdout.split(/\r?\n/).find(l => /^[0-9a-f]{7,}\t/.test(l))
  if (!firstLine) return {}
  const [commit, author, subject] = firstLine.split('\t')
  return { commit, author, subject }
}

function filesMatch(framePath: string, diffFile: string): boolean {
  const a = framePath.toLowerCase()
  const b = diffFile.toLowerCase()
  return a === b || b.endsWith(`/${a}`) || a.endsWith(`/${b}`)
}

export function intersectStackWithDiff(options: {
  repoDir?: string
  traceText: string
  commitsBack?: number
}): StackDiffResult {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const commitsBack = Math.max(1, options.commitsBack ?? 5)
  const frames = parseStackTrace(options.traceText, repoDir)

  const diffTexts: string[] = []
  const workingDiff = tryGit(repoDir, ['diff', '--unified=0', '--no-color', 'HEAD'])
  if (workingDiff.ok && workingDiff.stdout.trim()) {
    diffTexts.push(workingDiff.stdout)
  }

  const headExists = tryGit(repoDir, ['rev-parse', '--verify', `HEAD~${commitsBack}`])
  const commitRange = headExists.ok ? `HEAD~${commitsBack}..HEAD` : 'HEAD'
  if (headExists.ok) {
    const recentDiff = tryGit(repoDir, ['diff', '--unified=0', '--no-color', commitRange])
    if (recentDiff.ok && recentDiff.stdout.trim()) {
      diffTexts.push(recentDiff.stdout)
    }
  } else {
    const logPatch = tryGit(repoDir, ['log', `-n`, String(commitsBack), '--unified=0', '--no-color', '-p'])
    if (logPatch.ok && logPatch.stdout.trim()) {
      diffTexts.push(logPatch.stdout)
    }
  }

  const hunks = diffTexts.flatMap(parseUnifiedZeroDiffHunks)
  const hits: StackDiffMatch[] = []
  const seenHit = new Set<string>()

  for (const frame of frames) {
    for (const hunk of hunks) {
      if (!filesMatch(frame.normalizedFile, hunk.file)) continue

      let matchType: StackDiffMatch['matchType'] | null = null
      if (frame.line >= hunk.startLine && frame.line <= hunk.endLine) {
        matchType = 'EXACT_DIFF_HUNK_HIT'
      } else if (Math.abs(frame.line - hunk.startLine) <= 15 || Math.abs(frame.line - hunk.endLine) <= 15) {
        matchType = 'NEARBY_DIFF_HIT'
      }
      if (!matchType) continue

      const key = `${hunk.file}:${frame.line}:${matchType}`
      if (seenHit.has(key)) continue
      seenHit.add(key)

      const blame = resolveCommitForLine(repoDir, hunk.file, frame.line)
      hits.push({
        frame,
        matchType,
        hunkHeader: hunk.header,
        offendingCommit: blame.commit,
        offendingAuthor: blame.author,
        offendingSubject: blame.subject,
      })
    }
  }

  const exactCount = hits.filter(h => h.matchType === 'EXACT_DIFF_HUNK_HIT').length
  const summary = hits.length > 0
    ? `${hits.length} stack-to-diff hit(s) (${exactCount} exact hunk overlap) across ${frames.length} parsed frame(s).`
    : `0 stack-to-diff hits across ${frames.length} parsed frame(s) and ${hunks.length} recent diff hunk(s).`

  return {
    repoDir: repoDir.replace(/\\/g, '/'),
    frames,
    hunksScanned: hunks.length,
    hits,
    summary,
  }
}

function extractTimestampMs(line: string): number | null {
  const isoMatch = line.match(/\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\b/)
  if (!isoMatch) return null
  const parsed = Date.parse(isoMatch[1])
  return Number.isFinite(parsed) ? parsed : null
}

function extractHttpStatus(line: string): number | null {
  const match = line.match(/\bstatus[=:]\s*(\d{3})\b|\bHTTP\/\d(?:\.\d)?["']?\s+(\d{3})\b|\b([45]\d{2})\s+(?:Internal Server Error|Service Unavailable|Bad Gateway|Forbidden|Unauthorized)\b/i)
  const codeRaw = match?.[1] ?? match?.[2] ?? match?.[3]
  if (!codeRaw) return null
  const code = Number.parseInt(codeRaw, 10)
  return Number.isFinite(code) ? code : null
}

function extractDurationMs(line: string): number | null {
  const match = line.match(/\bduration[=:]\s*(\d+(?:\.\d+)?)\s*(ms|s)\b/i)
  if (!match) return null
  const val = Number.parseFloat(match[1])
  if (!Number.isFinite(val)) return null
  return match[2].toLowerCase() === 's' ? val * 1000 : val
}

function normalizeLogSignature(line: string): string {
  return line
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b/g, '<TS>')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<UUID>')
    .replace(/\bduration[=:]\s*\d+(?:\.\d+)?(?:ms|s)\b/gi, 'duration=<DUR>')
    .replace(/\b(?:req|trace|span)[_-]?id[=:]\s*[A-Za-z0-9_-]+\b/gi, 'id=<ID>')
    .trim()
}

export function sieveLogs(options: {
  logText: string
  focus?: string
  windowSec?: number
  maxLines?: number
}): LogSieveResult {
  const rawLines = options.logText.split(/\r?\n/).filter(l => l.trim().length > 0)
  const windowMs = Math.max(1, options.windowSec ?? 5) * 1000
  const maxLines = Math.max(10, options.maxLines ?? 80)
  const focusLower = options.focus?.trim().toLowerCase()

  let droppedProbeLines = 0
  let fastFailCount = 0
  const clusterMap = new Map<string, LogCluster>()
  const parsedKept: Array<{ line: string; tsMs: number | null; matchesFocus: boolean; isHighSignal: boolean }> = []
  const focusTimestamps: number[] = []

  for (const line of rawLines) {
    if (PROBE_NOISE_PATTERNS.some(re => re.test(line))) {
      droppedProbeLines += 1
      continue
    }

    const status = extractHttpStatus(line)
    const durationMs = extractDurationMs(line)
    const tsMs = extractTimestampMs(line)
    const matchesFocus = Boolean(focusLower && line.toLowerCase().includes(focusLower))
    const isError = (status !== null && status >= 400) ||
      /\b(?:error|fatal|panic|exception|traceback|failed|timeout)\b/i.test(line)
    const isFastFail = status !== null && status >= 400 && durationMs !== null && durationMs < 100

    if (isFastFail) fastFailCount += 1
    if (matchesFocus && tsMs !== null) focusTimestamps.push(tsMs)

    if (isError || matchesFocus) {
      const sig = normalizeLogSignature(line)
      const existing = clusterMap.get(sig)
      if (existing) {
        existing.count += 1
        if (isFastFail) existing.fastFailCount += 1
        if (status !== null && !existing.statuses.includes(status)) existing.statuses.push(status)
      } else {
        clusterMap.set(sig, {
          signature: sig,
          count: 1,
          fastFailCount: isFastFail ? 1 : 0,
          statuses: status !== null ? [status] : [],
          sampleLine: line,
        })
      }
    }

    parsedKept.push({ line, tsMs, matchesFocus, isHighSignal: isError || matchesFocus })
  }

  const focusCorrelatedLines: string[] = []
  const signalLines: string[] = []

  for (const entry of parsedKept) {
    const withinFocusWindow = entry.tsMs !== null &&
      focusTimestamps.some(ts => Math.abs(entry.tsMs! - ts) <= windowMs)

    if ((entry.matchesFocus || withinFocusWindow) && focusCorrelatedLines.length < maxLines) {
      focusCorrelatedLines.push(entry.line)
    }
    if ((entry.isHighSignal || withinFocusWindow) && signalLines.length < maxLines) {
      signalLines.push(entry.line)
    }
  }

  const clusters = [...clusterMap.values()].sort((a, b) => b.count - a.count).slice(0, 20)

  return {
    totalLines: rawLines.length,
    droppedProbeLines,
    keptSignalLines: signalLines.length,
    fastFailCount,
    clusters,
    focusCorrelatedLines,
    signalLines,
  }
}

function walkTestFiles(dir: string, out: string[], depth = 0): void {
  if (depth > 5 || out.length >= 400) return
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry.name === '.git' || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'target') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      walkTestFiles(full, out, depth + 1)
    } else if (entry.isFile() && /\.(?:ts|tsx|js|jsx|go|py|rs|java|kt)$/i.test(entry.name)) {
      out.push(full)
    }
  }
}

export function huntTestFixtures(options: {
  repoDir?: string
  hint?: string
  maxResults?: number
}): FixtureHuntResult {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const maxResults = Math.max(1, options.maxResults ?? 10)
  const hintTokens = (options.hint ?? '')
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(t => t.length >= 2)

  const roots = ['tests', '__tests__', 'test', 'spec', 'fixtures', 'testutil']
    .map(name => join(repoDir, name))
    .filter(p => existsSync(p))

  const files: string[] = []
  for (const root of roots) walkTestFiles(root, files)
  if (files.length === 0) walkTestFiles(repoDir, files)

  const candidates: FixtureCandidate[] = []

  for (const file of files) {
    const rel = relative(repoDir, file).replace(/\\/g, '/')
    if (!/(?:test|spec|fixture|helper|mock|setup)/i.test(rel)) continue

    let content = ''
    try {
      content = readFileSync(file, 'utf-8').slice(0, 32_000)
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/)
    const matchedMarkers: string[] = []
    let score = 0
    let firstHelperLine: number | undefined
    let sampleHelper: string | undefined

    for (const marker of FIXTURE_MARKERS) {
      const idx = lines.findIndex(l => marker.regex.test(l))
      if (idx >= 0) {
        matchedMarkers.push(marker.label)
        score += 15
        if (firstHelperLine === undefined) {
          firstHelperLine = idx + 1
          sampleHelper = lines[idx].trim().slice(0, 120)
        }
      }
    }

    const lowerRelAndBody = `${rel.toLowerCase()}\n${content.toLowerCase()}`
    for (const token of hintTokens) {
      if (lowerRelAndBody.includes(token)) {
        score += 20
        matchedMarkers.push(`hint:${token}`)
      }
    }

    if (/(?:helper|fixture|setup)/i.test(rel)) score += 10

    if (score > 0) {
      candidates.push({
        file: rel,
        score,
        matchedMarkers: [...new Set(matchedMarkers)],
        firstHelperLine,
        sampleHelper,
      })
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file))
  const top = candidates.slice(0, maxResults)

  return {
    repoDir: repoDir.replace(/\\/g, '/'),
    hint: options.hint,
    candidates: top,
    recommendation: top.length > 0
      ? `Reuse or clone fixture setup from ${top[0].file}${top[0].firstHelperLine ? `#L${top[0].firstHelperLine}` : ''} instead of hand-wiring fixtures from scratch.`
      : 'No existing fixture helpers matched; create a minimal isolated fixture in tests/.',
  }
}

function scanEnvReferences(repoDir: string, files: string[]): RedactedEnvReference[] {
  const refs: RedactedEnvReference[] = []
  const seen = new Set<string>()

  for (const rel of files.slice(0, 30)) {
    const abs = resolve(repoDir, rel)
    if (!existsSync(abs)) continue
    let content = ''
    try {
      content = readFileSync(abs, 'utf-8').slice(0, 40_000)
    } catch {
      continue
    }
    const lines = content.split(/\r?\n/)
    lines.forEach((line, idx) => {
      for (const pat of ENV_READ_PATTERNS) {
        pat.regex.lastIndex = 0
        let match: RegExpExecArray | null
        while ((match = pat.regex.exec(line)) !== null) {
          const varName = match[1]
          const key = `${rel}:${varName}`
          if (seen.has(key)) continue
          seen.add(key)
          refs.push({
            file: rel,
            line: idx + 1,
            varName,
            pattern: pat.label,
          })
        }
      }
    })
  }
  return refs
}

export function runDiagnosticTriage(options: DiagnosticTriageOptions = {}): DiagnosticTriageReport {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const symptom = options.symptom ?? 'Investigate runtime or test failure'
  const taskId = options.taskId ?? 'TRIAGE'

  const stackDiff = options.traceText
    ? intersectStackWithDiff({ repoDir, traceText: options.traceText, commitsBack: options.commitsBack })
    : undefined

  const logSieve = options.logText
    ? sieveLogs({ logText: options.logText, focus: options.focus, windowSec: options.windowSec })
    : undefined

  const fixtureHunt = huntTestFixtures({ repoDir, hint: options.hint ?? options.focus })

  const statusRes = tryGit(repoDir, ['status', '--porcelain=v1'])
  const dirtyFiles = statusRes.ok
    ? statusRes.stdout.split(/\r?\n/).map(l => l.trim().slice(3).trim()).filter(Boolean)
    : []
  const recentRes = tryGit(repoDir, ['diff', '--name-only', 'HEAD~3..HEAD'])
  const recentFiles = recentRes.ok
    ? recentRes.stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    : []
  const recentChangedFiles = [...new Set([...dirtyFiles, ...recentFiles])].map(f => f.replace(/\\/g, '/'))

  const targetFilesForEnv = [
    ...(stackDiff?.hits.map(h => h.frame.normalizedFile) ?? []),
    ...recentChangedFiles,
  ]
  const envReferences = scanEnvReferences(repoDir, [...new Set(targetFilesForEnv)])

  const diagnosticLoop = createDiagnosticLoop({
    taskId,
    symptom,
    changedFiles: recentChangedFiles.slice(0, 10),
  })

  if (stackDiff && stackDiff.hits.length > 0) {
    const topHit = stackDiff.hits[0]
    diagnosticLoop.hypotheses[0] = {
      id: 'H1',
      statement: `Stack frame ${topHit.frame.normalizedFile}:${topHit.frame.line} intersects recent diff (${topHit.matchType}${topHit.offendingCommit ? ` @ ${topHit.offendingCommit}` : ''}).`,
      evidenceToCollect: `Inspect ${topHit.frame.normalizedFile}:${topHit.frame.line} and hunk ${topHit.hunkHeader}.`,
      falsification: 'Reverting or adjusting that diff hunk resolves the failure in a single minimal repro slice.',
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    repoDir: repoDir.replace(/\\/g, '/'),
    symptom,
    stackDiff,
    logSieve,
    fixtureHunt,
    recentChangedFiles,
    envReferences,
    diagnosticLoop,
    circuitBreakerRule: '3-turn sunk-cost circuit breaker: if the current hypothesis fails to narrow down after 3 attempts, stop patching and pivot to env-parity, stack-diff, fixture-hunt, or git bisect.',
  }
}
