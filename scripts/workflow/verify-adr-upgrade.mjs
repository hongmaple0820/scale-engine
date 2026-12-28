#!/usr/bin/env node
// Zero-dependency static gate for 4-state ADRs, breaking-change upgrade guides (<=500 words),
// and systemic escape postmortems (30s executive summary + prevention gate link).
// Supports: --dir <path>, --json, --negative-test

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const ADR_LIFECYCLE_STATES = new Set(['proposed', 'implemented', 'rejected', 'archived'])
const MAX_UPGRADE_GUIDE_WORDS = 500

function normalizePath(p) {
  return p.replace(/\\/g, '/').replace(/^\.\//, '')
}

function walkMarkdown(dir) {
  const files = []
  if (!existsSync(dir)) return files
  const walk = current => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && entry.name.endsWith('.md') && !/^readme(?:\.[a-z-]+)?\.md$/i.test(entry.name)) {
        files.push(full)
      }
    }
  }
  walk(dir)
  return files
}

function countWords(text) {
  const stripped = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`>|_[\]()]/g, ' ').trim()
  if (!stripped) return 0
  const latinWords = stripped.match(/[A-Za-z0-9_.-]+/g)?.length ?? 0
  const cjkChars = stripped.match(/[\u4E00-\u9FFF]/g)?.length ?? 0
  return latinWords + cjkChars
}

function checkAdrFile(root, fullPath, findings) {
  const relPath = normalizePath(relative(root, fullPath))
  const text = readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '')
  const segments = relPath.split('/')
  const pathState = segments.find(seg => ADR_LIFECYCLE_STATES.has(seg))

  const statusMatch = /^\s*(?:[-*]\s*)?(?:\*\*)?Status(?:\*\*)?\s*[:：]\s*`?([a-z-]+)`?/im.exec(text)
  const declaredStatus = statusMatch ? statusMatch[1].toLowerCase() : null

  if (pathState && declaredStatus !== pathState) {
    findings.push({
      ruleId: 'adr-status-mismatch',
      path: relPath,
      message: `ADR under "${pathState}/" must declare "Status: ${pathState}" (found: ${declaredStatus ?? 'missing'}).`,
    })
  }

  if (!/^##\s+Alternatives\s+considered\b/im.test(text) && !/^##\s+备选方案(?:与否决原因)?\b/im.test(text)) {
    findings.push({
      ruleId: 'adr-missing-alternatives',
      path: relPath,
      message: 'ADR must include a "## Alternatives considered" (or "## 备选方案") section recording rejected options.',
    })
  }

  if (pathState === 'implemented') {
    if (/^##\s+(?:Proposal|Implementation\s+Plan|Acceptance\s+Criteria)\b/im.test(text) || /\bTBD\b/.test(text)) {
      findings.push({
        ruleId: 'adr-implemented-spec-prose',
        path: relPath,
        message: 'Implemented ADR must describe delivered reality in present tense without Proposal/Plan/TBD prose.',
      })
    }
  }
}

function checkPostmortemFile(root, fullPath, findings) {
  const relPath = normalizePath(relative(root, fullPath))
  const text = readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '')
  if (!/^##\s+(?:Executive\s+Summary|30-Second\s+Summary|执行摘要)\b/im.test(text)) {
    findings.push({
      ruleId: 'postmortem-missing-summary',
      path: relPath,
      message: 'Postmortem must open with a "## Executive Summary" (or "## 30-Second Summary" / "## 执行摘要") section.',
    })
  }
  const hasSafetyNetAnalysis = /safety\s+net|防护|门禁|gate|regression\s+test|回归测试|scripts\/|tests\//i.test(text)
  if (!hasSafetyNetAnalysis) {
    findings.push({
      ruleId: 'postmortem-missing-prevention-link',
      path: relPath,
      message: 'Postmortem must link the newly added automated gate or regression test that closes the escape.',
    })
  }
}

function checkUpgradeGuideFile(root, fullPath, findings) {
  const relPath = normalizePath(relative(root, fullPath))
  const text = readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '')
  const words = countWords(text)
  if (words > MAX_UPGRADE_GUIDE_WORDS) {
    findings.push({
      ruleId: 'upgrade-guide-word-budget',
      path: relPath,
      message: `Breaking-change upgrade guide has ${words} words, exceeding the ${MAX_UPGRADE_GUIDE_WORDS}-word budget.`,
    })
  }
}

export function verifyAdrAndUpgradeSurface(options = {}) {
  const root = resolve(options.root ?? process.cwd())
  const findings = []

  const adrFiles = [
    ...walkMarkdown(join(root, '.agents', 'notes')),
    ...walkMarkdown(join(root, 'docs', 'adr')),
  ]
  for (const file of adrFiles) checkAdrFile(root, file, findings)

  const postmortemFiles = walkMarkdown(join(root, 'docs', 'postmortem'))
  for (const file of postmortemFiles) checkPostmortemFile(root, file, findings)

  const upgradeFiles = walkMarkdown(join(root, 'docs', 'upgrade-guides'))
  for (const file of upgradeFiles) checkUpgradeGuideFile(root, file, findings)

  return {
    ok: findings.length === 0,
    root,
    checked: {
      adrs: adrFiles.length,
      postmortems: postmortemFiles.length,
      upgradeGuides: upgradeFiles.length,
    },
    findings,
  }
}

export function runNegativeSelfTest() {
  const badDir = mkdtempSync(join(tmpdir(), 'scale-verify-adr-bad-'))
  const goodDir = mkdtempSync(join(tmpdir(), 'scale-verify-adr-good-'))
  try {
    mkdirSync(join(badDir, '.agents', 'notes', 'implemented'), { recursive: true })
    mkdirSync(join(badDir, 'docs', 'postmortem'), { recursive: true })
    mkdirSync(join(badDir, 'docs', 'upgrade-guides'), { recursive: true })

    writeFileSync(
      join(badDir, '.agents', 'notes', 'implemented', '2026-12-28-bad.md'),
      '# Bad ADR\n\nStatus: proposed\n\n## Proposal\n\nTBD details.\n',
      'utf8',
    )
    writeFileSync(
      join(badDir, 'docs', 'postmortem', '0001-bad.md'),
      '# Incident\n\nSomething broke yesterday and we restarted the process.\n',
      'utf8',
    )
    writeFileSync(
      join(badDir, 'docs', 'upgrade-guides', 'v2-upgrade.md'),
      `# Upgrade Guide\n\n${'migration '.repeat(520)}\n`,
      'utf8',
    )

    mkdirSync(join(goodDir, '.agents', 'notes', 'implemented'), { recursive: true })
    mkdirSync(join(goodDir, 'docs', 'postmortem'), { recursive: true })
    mkdirSync(join(goodDir, 'docs', 'upgrade-guides'), { recursive: true })

    writeFileSync(
      join(goodDir, '.agents', 'notes', 'implemented', '2026-12-28-ratchet.md'),
      [
        '# Ratchet Standards Gate',
        '',
        'Status: implemented',
        '',
        '## Decision',
        '',
        'Standards baseline absorption uses per-file count caps and monotonic tightening.',
        '',
        '## Alternatives considered',
        '',
        '- Boolean file-level suppression: rejected because it hides new violations in already-baselined files.',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(goodDir, 'docs', 'postmortem', '0001-escape.md'),
      [
        '# Postmortem: Baseline Masking Escape',
        '',
        '## Executive Summary',
        '',
        'A second empty-catch slipped past a file-level baseline entry.',
        '',
        '## Prevention',
        '',
        'Added per-file count caps and regression test `tests/workflow/engineeringStandards.test.ts`.',
        '',
      ].join('\n'),
      'utf8',
    )
    writeFileSync(
      join(goodDir, 'docs', 'upgrade-guides', 'v2-upgrade.md'),
      '# Upgrade to v2\n\nRun `scale standards ratchet --dir .` to verify baseline compliance.\n',
      'utf8',
    )

    const badReport = verifyAdrAndUpgradeSurface({ root: badDir })
    const goodReport = verifyAdrAndUpgradeSurface({ root: goodDir })

    const detectedRules = new Set(badReport.findings.map(f => f.ruleId))
    const expectedRules = [
      'adr-status-mismatch',
      'adr-missing-alternatives',
      'adr-implemented-spec-prose',
      'postmortem-missing-summary',
      'postmortem-missing-prevention-link',
      'upgrade-guide-word-budget',
    ]
    const missingRules = expectedRules.filter(id => !detectedRules.has(id))

    const ok =
      badReport.ok === false &&
      missingRules.length === 0 &&
      goodReport.ok === true &&
      goodReport.findings.length === 0

    return {
      ok,
      expectedRules,
      detectedRules: [...detectedRules],
      missingRules,
      goodFindings: goodReport.findings.length,
    }
  } finally {
    rmSync(badDir, { recursive: true, force: true })
    rmSync(goodDir, { recursive: true, force: true })
  }
}

function parseCliArgs(argv) {
  const args = { dir: process.cwd(), json: false, negativeTest: false }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--json') args.json = true
    else if (token === '--negative-test') args.negativeTest = true
    else if (token === '--dir' && argv[i + 1]) args.dir = argv[++i]
  }
  return args
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])
if (isMain) {
  const args = parseCliArgs(process.argv.slice(2))
  if (args.negativeTest) {
    const res = runNegativeSelfTest()
    if (args.json) console.log(JSON.stringify(res, null, 2))
    else console.log(`[verify-adr-upgrade] negative-test: ${res.ok ? 'passed' : 'failed'} (detected: ${res.detectedRules.join(', ')})`)
    process.exit(res.ok ? 0 : 1)
  }
  const report = verifyAdrAndUpgradeSurface({ root: args.dir })
  if (args.json) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`[verify-adr-upgrade] ${report.ok ? 'passed' : 'failed'} (adrs=${report.checked.adrs}, postmortems=${report.checked.postmortems}, upgrades=${report.checked.upgradeGuides}, findings=${report.findings.length})`)
    for (const f of report.findings) {
      console.log(`  [FAIL] ${f.ruleId} ${f.path}: ${f.message}`)
    }
  }
  process.exit(report.ok ? 0 : 1)
}
