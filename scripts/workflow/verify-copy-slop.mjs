#!/usr/bin/env node
// Zero-dependency static gate for AI copy slop, empty reassurances,
// obvious UI narration, and clipped single-character Chinese UI action verbs.
// Supports: --dir <path>, --files <a,b>, --json, --negative-test

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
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
  '.next',
  '.scale',
  'tmp',
  'temp',
  'vendor',
])

const SCANNABLE_EXTENSIONS = new Set([
  '.md',
  '.mdx',
  '.html',
  '.htm',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.svelte',
  '.json',
])

const RULE_PATTERNS = [
  {
    ruleId: 'false-contrast-slop',
    severity: 'fail',
    pattern: /并非[^，。,\n]{1,24}[，,]?\s*而是|\bnot\s+just\s+[^,.\n]{1,32},\s*but\b|\bit(?:'s|\s+is)\s+not\s+about\s+[^,.\n]{1,32},\s*it(?:'s|\s+is)\s+about\b/i,
    message: 'Unsolicited AI false-contrast phrasing ("not A, but B" / "并非 A 而是 B").',
    fix: 'State what the feature or behavior actually does directly.',
  },
  {
    ruleId: 'empty-reassurance-slop',
    severity: 'fail',
    pattern: /请放心|优雅地|无缝地|丝滑地|\brest\s+assured\b|\bseamlessly\b|\beffortlessly\b|\bmagically\b/i,
    message: 'Hollow self-praising or reassuring filler weakens technical precision.',
    fix: 'Replace vague adjectives with concrete behavior, numbers, or recovery steps.',
  },
  {
    ruleId: 'obvious-ui-narration',
    severity: 'fail',
    pattern: /点击下方按钮即可|点击这里即可|\bclick\s+the\s+button\s+below\s+to\b|\bsimply\s+click\b/i,
    message: 'Obvious UI narration adds noise without helping the user.',
    fix: 'Use a direct action label on the control itself and delete the narration.',
  },
  {
    ruleId: 'clipped-zh-ui-verb',
    severity: 'fail',
    pattern: /<(?:button|a|span)[^>]*>\s*(?:问|看|改|选|填|停|换)\s*<\/(?:button|a|span)>|\b(?:label|text|title|cta)\s*:\s*['"](?:问|看|改|选|填|停|换)['"]/,
    message: 'Clipped single-character Chinese UI verb detected on an interactive label.',
    fix: 'Use clear two-character Chinese verbs (询问/查看/修改/选择/填写/停止/更换).',
  },
]

const SELF_REFERENCE_PATH_RE = /(?:^|\/)(?:verify-copy-slop\.mjs|code-review\/SKILL\.md|AGENTS\.enterprise-template\.md)$/i
// Read-only federation snapshots synced from upstream master site (scale-os);
// copy edits belong in the upstream repository rather than downstream copies.
const SYNCED_FEDERATION_ASSET_RE = /(?:^|\/)(?:docs|site)\/assets\/maple-(?:ecosystem-layer|portal-fallback|data-client)\.js$/i

function normalizePath(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

function collectFiles(root, explicitFiles) {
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
      } else if (entry.isFile() && SCANNABLE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        if (statSync(full).size <= 1024 * 1024) files.push(full)
      }
    }
  }
  walk(root)
  return files
}

export function scanCopySlop(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const files = collectFiles(root, options.files)
  const findings = []

  for (const fullPath of files) {
    const relPath = normalizePath(relative(root, fullPath))
    if (SELF_REFERENCE_PATH_RE.test(relPath) || SYNCED_FEDERATION_ASSET_RE.test(relPath)) continue

    const isMarkdown = /\.(?:md|mdx)$/i.test(relPath)
    const content = readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '')
    const lines = content.split(/\r?\n/)
    let inFence = false

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (isMarkdown && /^\s*(?:```|~~~)/.test(line)) {
        inFence = !inFence
        continue
      }
      if (inFence) continue
      if (/copy-slop-ignore/.test(line)) continue

      for (const rule of RULE_PATTERNS) {
        const match = rule.pattern.exec(line)
        if (!match) continue
        findings.push({
          ruleId: rule.ruleId,
          severity: rule.severity,
          path: relPath,
          line: i + 1,
          match: match[0],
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
  const dir = mkdtempSync(join(tmpdir(), 'scale-verify-copy-slop-'))
  try {
    writeFileSync(
      join(dir, 'dirty-doc.md'),
      [
        '# Bad Copy Fixture',
        '',
        '这并非普通工具，而是革命性的方案。',
        '系统会自动优雅地处理一切，请放心使用。',
        '点击下方按钮即可开始体验。',
        '',
        '```md',
        '请放心 — inside fenced code block must be ignored',
        '```',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(dir, 'dirty-ui.tsx'),
      [
        'export const action = { label: "改" }',
        'export const tpl = "<button>选</button>"',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(dir, 'clean-doc.md'),
      [
        '# Clean Technical Doc',
        '',
        'Run `scale standards ratchet --changed` before committing.',
        'When validation fails, inspect the reported file and line number.',
        'export const ok = { label: "修改" }',
        '',
      ].join('\n'),
      'utf8',
    )

    mkdirSync(join(dir, 'docs', 'assets'), { recursive: true })
    writeFileSync(
      join(dir, 'docs', 'assets', 'maple-ecosystem-layer.js'),
      'export const note = "Click the button below to open the link manually.";\n',
      'utf8',
    )

    const dirtyReport = scanCopySlop({
      root: dir,
      files: ['dirty-doc.md', 'dirty-ui.tsx'],
    })
    const cleanReport = scanCopySlop({
      root: dir,
      files: ['clean-doc.md', 'docs/assets/maple-ecosystem-layer.js'],
    })

    const ruleIds = new Set(dirtyReport.findings.map(f => f.ruleId))
    const expectedRules = [
      'false-contrast-slop',
      'empty-reassurance-slop',
      'obvious-ui-narration',
      'clipped-zh-ui-verb',
    ]
    const missingRules = expectedRules.filter(id => !ruleIds.has(id))
    const fenceLeaked = dirtyReport.findings.some(f => f.path === 'dirty-doc.md' && f.line === 8)

    const ok =
      dirtyReport.ok === false &&
      missingRules.length === 0 &&
      !fenceLeaked &&
      cleanReport.ok === true &&
      cleanReport.findings.length === 0

    return {
      ok,
      expectedRules,
      detectedRules: [...ruleIds],
      missingRules,
      fenceLeaked,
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
    else console.log(`[verify-copy-slop] negative-test: ${res.ok ? 'passed' : 'failed'} (detected: ${res.detectedRules.join(', ')})`)
    process.exit(res.ok ? 0 : 1)
  }
  const report = scanCopySlop({ root: args.dir, files: args.files })
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`[verify-copy-slop] ${report.ok ? 'passed' : 'failed'} (${report.filesScanned} files, ${report.findings.length} findings)`)
    for (const f of report.findings.slice(0, 30)) {
      console.log(`  [${f.severity.toUpperCase()}] ${f.ruleId} ${f.path}:${f.line} (${f.match}): ${f.message}`)
    }
  }
  process.exit(report.ok ? 0 : 1)
}
