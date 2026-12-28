#!/usr/bin/env node
// Zero-dependency static gate for high-signal testing discipline:
// blocks committed .only/.skip, wall-clock timing assertions in unit tests,
// hardcoded waitForTimeout sleeps, and empty test bodies.
// Supports: --dir <path>, --files <a,b>, --json, --negative-test

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  'test-results',
  'playwright-report',
  '.scale',
  'tmp',
  'temp',
])

const TEST_FILE_RE = /\.(?:test|spec)\.[cm]?[jt]sx?$/i
const PERF_TEST_FILE_RE = /\.performance\.(?:test|spec)\.[cm]?[jt]sx?$/i

const RULES = [
  {
    ruleId: 'skipped-or-focused-test',
    severity: 'fail',
    pattern: /^\s*(?:(?:describe|it|test|context|suite)\.(?:only|skip)|(?:fit|xit|fdescribe|xdescribe))\s*\(/,
    message: 'Unconditional .skip / .only test modifier committed to suite.',
    fix: 'Remove .only / .skip or use a documented conditional gate (e.g. it.skipIf) with an issue reference.',
  },
  {
    ruleId: 'wall-clock-timing-assertion',
    severity: 'fail',
    skipPerformanceTests: true,
    pattern: /\bexpect\s*\(\s*(?:elapsed(?:Ms)?|duration(?:Ms)?|latency(?:Ms)?|Date\.now\s*\(\)\s*-|performance\.now\s*\(\)\s*-)[^)]*\)\s*\.\s*toBeLessThan(?:OrEqual)?\s*\(/,
    message: 'Wall-clock timing assertion inside a standard unit test causes environment-dependent flakiness.',
    fix: 'Move performance contracts to *.performance.test.* using operation counts or isolated A/B benchmarks.',
  },
  {
    ruleId: 'hardcoded-test-sleep',
    severity: 'fail',
    pattern: /\.waitForTimeout\s*\(\s*\d+/,
    message: 'Hardcoded waitForTimeout() sleep makes UI/E2E tests slow and flaky.',
    fix: 'Replace waitForTimeout with Web-First auto-retrying assertions or explicit state/event waiters.',
  },
  {
    ruleId: 'empty-test-body',
    severity: 'fail',
    pattern: /^\s*(?:it|test)\s*\(\s*['"`][^'"`]+['"`]\s*,\s*(?:async\s*)?(?:\(\s*\)\s*=>|function\s*\(\s*\))\s*\{\s*\}\s*\)/,
    message: 'Empty test body passes without asserting any behavior.',
    fix: 'Add deterministic assertions for observable behavior or delete the placeholder test.',
  },
]

function normalizePath(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

function collectTestFiles(root, explicitFiles) {
  if (Array.isArray(explicitFiles) && explicitFiles.length > 0) {
    return explicitFiles
      .map(item => (isAbsolute(item) ? item : resolve(root, item)))
      .filter(p => existsSync(p) && statSync(p).isFile())
  }
  const files = []
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name)) continue
        walk(full)
      } else if (entry.isFile() && TEST_FILE_RE.test(entry.name)) {
        if (statSync(full).size <= 1024 * 1024) files.push(full)
      }
    }
  }
  walk(root)
  return files
}

export function scanTestAntipatterns(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const files = collectTestFiles(root, options.files)
  const findings = []

  for (const fullPath of files) {
    const relPath = normalizePath(relative(root, fullPath))
    const isPerfFile = PERF_TEST_FILE_RE.test(relPath)
    const content = readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '')
    const lines = content.split(/\r?\n/)

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (/test-antipattern-ignore/.test(line)) continue
      const trimmed = line.trim()
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) continue

      for (const rule of RULES) {
        if (rule.skipPerformanceTests && isPerfFile) continue
        if (!rule.pattern.test(line)) continue
        findings.push({
          ruleId: rule.ruleId,
          severity: rule.severity,
          path: relPath,
          line: i + 1,
          evidence: trimmed.slice(0, 140),
          message: rule.message,
          fix: rule.fix,
        })
      }
    }
  }

  return {
    ok: findings.length === 0,
    root,
    filesScanned: files.length,
    findings,
  }
}

export function runNegativeSelfTest() {
  const dir = mkdtempSync(join(tmpdir(), 'scale-verify-test-antipatterns-'))
  try {
    writeFileSync(
      join(dir, 'bad.test.ts'),
      [
        'describe("bad suite", () => {',
        '  it.skip("skipped case", () => { expect(1).toBe(1) })',
        '  it.only("focused case", () => { expect(1).toBe(1) })',
        '  it("empty placeholder", () => {})',
        '  it("flaky timing and sleep", async () => {',
        '    const elapsedMs = 12',
        '    expect(elapsedMs).toBeLessThan(50)',
        '    await page.waitForTimeout(500)',
        '  })',
        '})',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(dir, 'ok.performance.test.ts'),
      [
        'describe("perf contract", () => {',
        '  it.skipIf(!process.env.BENCH)("isolated timing", () => {',
        '    const elapsedMs = 5',
        '    expect(elapsedMs).toBeLessThan(20)',
        '  })',
        '})',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(dir, 'clean.test.ts'),
      [
        'describe("clean suite", () => {',
        '  it.skipIf(!process.env.LIVE_API)("optional live check", () => { expect(true).toBe(true) })',
        '  it("verifies deterministic state", () => {',
        '    expect({ status: "ok" }).toEqual({ status: "ok" })',
        '  })',
        '})',
        '',
      ].join('\n'),
      'utf8',
    )

    const badReport = scanTestAntipatterns({ root: dir, files: ['bad.test.ts'] })
    const cleanReport = scanTestAntipatterns({ root: dir, files: ['ok.performance.test.ts', 'clean.test.ts'] })

    const detectedRules = new Set(badReport.findings.map(f => f.ruleId))
    const expectedRules = [
      'skipped-or-focused-test',
      'wall-clock-timing-assertion',
      'hardcoded-test-sleep',
      'empty-test-body',
    ]
    const missingRules = expectedRules.filter(id => !detectedRules.has(id))

    const ok =
      badReport.ok === false &&
      missingRules.length === 0 &&
      cleanReport.ok === true &&
      cleanReport.findings.length === 0

    return {
      ok,
      expectedRules,
      detectedRules: [...detectedRules],
      missingRules,
      cleanFindings: cleanReport.findings.length,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function parseCliArgs(argv) {
  const args = { dir: process.cwd(), files: [], json: false, negativeTest: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--json') args.json = true
    else if (token === '--negative-test') args.negativeTest = true
    else if (token === '--dir' && argv[i + 1]) args.dir = argv[++i]
    else if (token === '--files' && argv[i + 1]) {
      args.files.push(...argv[++i].split(/[,\r\n]+/).map(s => s.trim()).filter(Boolean))
    }
  }
  return args
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.negativeTest) {
    const res = runNegativeSelfTest()
    if (args.json) console.log(JSON.stringify(res, null, 2))
    else console.log(`[verify-test-antipatterns] negative-test: ${res.ok ? 'passed' : 'failed'} (detected: ${res.detectedRules.join(', ')})`)
    process.exit(res.ok ? 0 : 1)
  }
  const report = scanTestAntipatterns({ root: args.dir, files: args.files })
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`[verify-test-antipatterns] ${report.ok ? 'passed' : 'failed'} (${report.filesScanned} files, ${report.findings.length} findings)`)
    for (const f of report.findings.slice(0, 30)) {
      console.log(`  [${f.severity.toUpperCase()}] ${f.ruleId} ${f.path}:${f.line}: ${f.message}`)
    }
  }
  process.exit(report.ok ? 0 : 1)
}
