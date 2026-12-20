import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'

export type E2eAciSeverity = 'error' | 'warn'

export type E2eAciCheckId =
  | 'files-present'
  | 'no-hard-sleep'
  | 'no-blind-coords'
  | 'post-state-assertions'
  | 'runtime-error-trap'
  | 'no-fragile-nth-chain'
  | 'semantic-locator-preference'
  | 'hybrid-e2e-deterministic-assert'

export interface E2eAciAuditOptions {
  strict?: boolean
  allowEmpty?: boolean
  excludeDirs?: string[]
}

export interface E2eAciFinding {
  checkId: E2eAciCheckId
  severity: E2eAciSeverity
  file: string
  line?: number
  message: string
  snippet?: string
}

export interface E2eAciCheckSummary {
  checkId: E2eAciCheckId
  passed: boolean
  errorCount: number
  warnCount: number
}

export interface E2eAciAuditReport {
  ok: boolean
  strict: boolean
  targetDir: string
  scannedFiles: string[]
  findings: E2eAciFinding[]
  checks: E2eAciCheckSummary[]
  errorCount: number
  warnCount: number
  summary: string
}

const ALL_CHECKS: readonly E2eAciCheckId[] = [
  'files-present',
  'no-hard-sleep',
  'no-blind-coords',
  'post-state-assertions',
  'runtime-error-trap',
  'no-fragile-nth-chain',
  'semantic-locator-preference',
  'hybrid-e2e-deterministic-assert',
]

const DEFAULT_EXCLUDE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  'fixtures',
  '.tmp',
  '.vitest',
  'playwright-report',
  'test-results',
])

const SCRIPT_EXT_RE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/i
const DTS_EXT_RE = /\.d\.ts$/i

const E2E_FILENAME_RE =
  /(?:^|[._/\\-])(?:e2e|playwright|cua|browser[-_]?qa|computer[-_]?use)(?:[._/\\-]|$)|(?:RealE2e|E2e)(?:[._/\\-]|$)|(?:[Pp]laywright|[Bb]rowserQa|[Cc]omputerUse)(?:[A-Z._/\\-]|$)/

const AUTOMATION_CALL_RE =
  /\b(?:page\.(?:goto|click|fill|press|type|locator|getBy[A-Z]\w*|waitFor(?:Selector|Function|Timeout|LoadState|URL|Event)?|evaluate|screenshot|setViewportSize|on|mouse|keyboard|accessibility)|browser\.(?:newPage|newContext|close)|chromium\.launch|mouse\.(?:click|move)|win_Click|BrowserQACapability|agent\.(?:act|assert)|HybridE2eReplayRunner)\b/

const AGENT_AI_STEP_RE = /\bagent\.(?:act|assert)\s*\(/

const WAIT_FOR_TIMEOUT_RE = /(?:^|[^\w$])waitForTimeout\s*\([^)]*\)/
const PAGE_WAIT_FOR_NUM_RE = /\bpage\.waitFor\s*\(\s*\d+/
const SLEEP_NUM_RE = /(?:^|[^\w$])sleep\s*\(\s*\d+/
const FUNCTION_DECL_SLEEP_RE = /\bfunction\s+(?:sleep|waitForTimeout)\b/

const VIEWPORT_OR_DPI_LOCK_RE = /\b(?:setViewportSize|deviceScaleFactor|viewport|dpiScale)\b/
const BLIND_COORDS_RE = /\b(?:mouse\.(?:click|move)|win_Click)\s*\([^)]*,[^)]*\)/

const INTERACTIVE_ACTION_RE = /\.(?:goto|click|fill|press|type)\s*\(|\bwin_Click\s*\(/
const ASSERTION_RE = /\b(?:expect|assert)\s*(?:\(|\.)/

const PLAYWRIGHT_PAGE_CALL_RE =
  /\bpage\.(?:goto|click|fill|press|type|locator|getBy[A-Z]\w*|waitFor(?:Selector|Function|Timeout|LoadState|URL|Event)?|evaluate|screenshot|setViewportSize|mouse|keyboard|on)\s*\(/
const RUNTIME_ERROR_TRAP_RE = /\bpage\.on\s*\(\s*['"`](?:pageerror|console)['"`]/

const FRAGILE_NTH_CHAIN_RE = /:nth-(?:child|of-type)\s*\([^)]*\)[^\n]*:nth-(?:child|of-type)\s*\(/i

const SEMANTIC_LOCATOR_RE = /\b(?:getByRole|getByLabel|getByTestId|getByText)\b|aria-label/i
const RAW_XPATH_RE = /(?:xpath\s*=|['"`]\s*\(?\/\/(?:\*|[a-zA-Z][\w-]*)[^\n'"]*['"`])/
const DEEP_DIV_CHAIN_RE = />\s*div\s*>\s*div\b/i

function isCommentOnlyLine(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')
}

function collectCandidateFiles(dir: string, excludedDirs: Set<string>, out: string[]): void {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (excludedDirs.has(entry.name)) continue
      collectCandidateFiles(fullPath, excludedDirs, out)
      continue
    }
    if (!entry.isFile()) continue
    if (!SCRIPT_EXT_RE.test(entry.name) || DTS_EXT_RE.test(entry.name)) continue
    out.push(fullPath)
  }
}

function stripCommentsAndStrings(code: string): string {
  const out: string[] = []
  let i = 0
  while (i < code.length) {
    const ch = code[i]
    const next = code[i + 1]
    if (ch === '/' && next === '/') {
      i += 2
      while (i < code.length && code[i] !== '\n') i += 1
      out.push('\n')
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) {
        if (code[i] === '\n') out.push('\n')
        i += 1
      }
      i += 2
      out.push(' ')
      continue
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      const quote = ch
      i += 1
      while (i < code.length && code[i] !== quote) {
        if (code[i] === '\\') {
          i += 2
          continue
        }
        if (code[i] === '\n') out.push('\n')
        i += 1
      }
      i += 1
      out.push(' ')
      continue
    }
    out.push(ch)
    i += 1
  }
  return out.join('')
}

function isE2eAciScript(filePath: string, content: string): boolean {
  const fileName = basename(filePath)
  if (E2E_FILENAME_RE.test(fileName)) return true
  return AUTOMATION_CALL_RE.test(stripCommentsAndStrings(content))
}

function auditSingleFile(relPath: string, content: string, findings: E2eAciFinding[]): void {
  const lines = content.split(/\r?\n/)
  const hasViewportLock = VIEWPORT_OR_DPI_LOCK_RE.test(content)
  const hasSemanticLocator = SEMANTIC_LOCATOR_RE.test(content)
  const hasRuntimeTrap = RUNTIME_ERROR_TRAP_RE.test(content)

  let firstInteractiveLine: number | undefined
  let firstAgentStepLine: number | undefined
  let hasAssertion = false
  let firstPlaywrightPageLine: number | undefined

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? ''
    if (isCommentOnlyLine(line)) continue
    const lineNumber = i + 1
    const trimmed = line.trim()

    // (2) no-hard-sleep
    if (!FUNCTION_DECL_SLEEP_RE.test(line)) {
      if (WAIT_FOR_TIMEOUT_RE.test(line) || PAGE_WAIT_FOR_NUM_RE.test(line) || SLEEP_NUM_RE.test(line)) {
        findings.push({
          checkId: 'no-hard-sleep',
          severity: 'error',
          file: relPath,
          line: lineNumber,
          message: 'Hard sleep detected (waitForTimeout / page.waitFor(N) / sleep(N)); await explicit UI state or network condition instead.',
          snippet: trimmed,
        })
      }
    }

    // (3) no-blind-coords
    if (!hasViewportLock && BLIND_COORDS_RE.test(line)) {
      findings.push({
        checkId: 'no-blind-coords',
        severity: 'error',
        file: relPath,
        line: lineNumber,
        message: 'Raw coordinate click/move without viewport or DPI lock (setViewportSize / deviceScaleFactor / viewport / dpiScale).',
        snippet: trimmed,
      })
    }

    // Track (4) post-state-assertions & (8) hybrid-e2e-deterministic-assert
    if (firstInteractiveLine === undefined && INTERACTIVE_ACTION_RE.test(line)) {
      firstInteractiveLine = lineNumber
    }
    if (firstAgentStepLine === undefined && AGENT_AI_STEP_RE.test(line)) {
      firstAgentStepLine = lineNumber
    }
    if (!hasAssertion && ASSERTION_RE.test(line) && !/\bagent\.assert\s*\(/.test(line)) {
      hasAssertion = true
    }

    // Track (5) runtime-error-trap
    if (firstPlaywrightPageLine === undefined && PLAYWRIGHT_PAGE_CALL_RE.test(line)) {
      firstPlaywrightPageLine = lineNumber
    }

    // (6) no-fragile-nth-chain
    if (FRAGILE_NTH_CHAIN_RE.test(line)) {
      findings.push({
        checkId: 'no-fragile-nth-chain',
        severity: 'warn',
        file: relPath,
        line: lineNumber,
        message: 'Multi-level :nth-child / :nth-of-type selector chain is fragile; prefer stable test IDs or ARIA roles.',
        snippet: trimmed,
      })
    }

    // (7) semantic-locator-preference
    if (!hasSemanticLocator && (RAW_XPATH_RE.test(line) || DEEP_DIV_CHAIN_RE.test(line))) {
      findings.push({
        checkId: 'semantic-locator-preference',
        severity: 'warn',
        file: relPath,
        line: lineNumber,
        message: 'Raw XPath or deep "> div > div" chain used without semantic locators (getByRole/getByLabel/getByTestId/getByText/aria-label).',
        snippet: trimmed,
      })
    }
  }

  // (4) post-state-assertions
  if (firstInteractiveLine !== undefined && !hasAssertion) {
    findings.push({
      checkId: 'post-state-assertions',
      severity: 'error',
      file: relPath,
      line: firstInteractiveLine,
      message: 'Interactive E2E/CUA script performs actions (goto/click/fill/press/type) without expect/assert post-state verification.',
    })
  }

  // (5) runtime-error-trap
  if (firstPlaywrightPageLine !== undefined && !hasRuntimeTrap) {
    findings.push({
      checkId: 'runtime-error-trap',
      severity: 'error',
      file: relPath,
      line: firstPlaywrightPageLine,
      message: "Playwright script uses page.* without page.on('pageerror' | 'console', ...) runtime error trap.",
    })
  }

  // (8) hybrid-e2e-deterministic-assert
  if (firstAgentStepLine !== undefined && !hasAssertion) {
    findings.push({
      checkId: 'hybrid-e2e-deterministic-assert',
      severity: 'warn',
      file: relPath,
      line: firstAgentStepLine,
      message: 'Hybrid AI E2E script uses agent.act()/agent.assert() without deterministic expect()/assert() verification; pair AI actions with explicit code assertions for business state truth.',
    })
  }
}

export function auditE2eAciDirectory(
  targetDir: string,
  options: E2eAciAuditOptions = {},
): E2eAciAuditReport {
  const resolvedDir = resolve(targetDir)
  const strict = Boolean(options.strict)
  const allowEmpty = Boolean(options.allowEmpty)
  const excludedDirs = new Set(DEFAULT_EXCLUDE_DIRS)
  for (const dir of options.excludeDirs ?? []) {
    excludedDirs.add(dir)
  }

  const candidateFiles: string[] = []
  if (existsSync(resolvedDir)) {
    collectCandidateFiles(resolvedDir, excludedDirs, candidateFiles)
  }
  candidateFiles.sort((a, b) => a.localeCompare(b))

  const scannedFiles: string[] = []
  const findings: E2eAciFinding[] = []

  for (const filePath of candidateFiles) {
    const content = readFileSync(filePath, 'utf-8')
    if (!isE2eAciScript(filePath, content)) continue
    const relPath = relative(resolvedDir, filePath).replace(/\\/g, '/') || basename(filePath)
    scannedFiles.push(relPath)
    auditSingleFile(relPath, content, findings)
  }

  if (scannedFiles.length === 0 && !allowEmpty) {
    findings.push({
      checkId: 'files-present',
      severity: 'error',
      file: '.',
      message: `No E2E, Playwright, or CUA automation scripts found in ${resolvedDir}.`,
    })
  }

  const checks: E2eAciCheckSummary[] = ALL_CHECKS.map((checkId) => {
    const matched = findings.filter(f => f.checkId === checkId)
    const errorCount = matched.filter(f => f.severity === 'error').length
    const warnCount = matched.filter(f => f.severity === 'warn').length
    const passed = strict ? errorCount === 0 && warnCount === 0 : errorCount === 0
    return { checkId, passed, errorCount, warnCount }
  })

  const errorCount = findings.filter(f => f.severity === 'error').length
  const warnCount = findings.filter(f => f.severity === 'warn').length
  const ok = strict ? errorCount === 0 && warnCount === 0 : errorCount === 0

  const summary = `${ok ? 'PASS' : 'FAIL'} — ${scannedFiles.length} script(s) audited, ${errorCount} error(s), ${warnCount} warning(s)${strict ? ' [strict]' : ''}`

  return {
    ok,
    strict,
    targetDir: resolvedDir,
    scannedFiles,
    findings,
    checks,
    errorCount,
    warnCount,
    summary,
  }
}

export function formatE2eAciReport(report: E2eAciAuditReport): string {
  const lines: string[] = [
    `E2E / ACI Audit: ${report.summary}`,
    `Target: ${report.targetDir}`,
    `Scripts (${report.scannedFiles.length}): ${report.scannedFiles.length > 0 ? report.scannedFiles.join(', ') : '(none)'}`,
    '',
    'Checks:',
    ...report.checks.map(
      c => `  - ${c.passed ? 'PASS' : 'FAIL'} ${c.checkId} (errors: ${c.errorCount}, warns: ${c.warnCount})`,
    ),
  ]

  if (report.findings.length > 0) {
    lines.push('', 'Findings:')
    for (const f of report.findings) {
      const loc = f.line !== undefined ? `${f.file}:${f.line}` : f.file
      lines.push(`  [${f.severity.toUpperCase()}] (${f.checkId}) ${loc} — ${f.message}`)
      if (f.snippet) {
        lines.push(`    > ${f.snippet}`)
      }
    }
  }

  return lines.join('\n')
}
