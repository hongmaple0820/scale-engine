import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { auditE2eAciDirectory, formatE2eAciReport } from '../../src/qa/E2eAciAudit.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix = 'e2e-aci-audit-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) safeRmSync(dir)
  }
})

describe('E2eAciAudit', () => {
  it('fails files-present on empty or unit-test-only directory unless allowEmpty is true', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'pagination.test.ts'),
      `import { describe, expect, it } from 'vitest'
describe('pagination', () => {
  it('tracks page items', () => {
    const page = { items: [1, 2, 3], total: 3 }
    expect(page.items.length).toBe(3)
  })
})
`,
      'utf-8',
    )

    const failed = auditE2eAciDirectory(dir)
    expect(failed.ok).toBe(false)
    expect(failed.scannedFiles).toEqual([])
    expect(failed.findings.some(f => f.checkId === 'files-present' && f.severity === 'error')).toBe(true)

    const allowed = auditE2eAciDirectory(dir, { allowEmpty: true })
    expect(allowed.ok).toBe(true)
    expect(allowed.errorCount).toBe(0)
  })

  it('skips excluded directories such as node_modules, fixtures, dist, and test-results', () => {
    const dir = makeTempDir()
    for (const excluded of ['node_modules', 'fixtures', 'dist', 'test-results', 'playwright-report']) {
      const sub = join(dir, excluded)
      mkdirSync(sub, { recursive: true })
      writeFileSync(join(sub, 'bad.e2e.ts'), 'await page.waitForTimeout(500)\n', 'utf-8')
    }

    const report = auditE2eAciDirectory(dir, { allowEmpty: true })
    expect(report.scannedFiles).toEqual([])
    expect(report.ok).toBe(true)
  })

  it('passes a well-formed Playwright E2E script with traps, viewport lock, semantic locators, and assertions', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'login.e2e.ts'),
      `import { expect } from '@playwright/test'
async function run(browser: { newPage: (opts: { viewport: { width: number; height: number } }) => Promise<unknown> }) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.on('pageerror', (err) => { throw err })
  page.on('console', () => {})
  await page.goto('http://localhost:3000/login')
  await page.getByLabel('Email').fill('user@example.com')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByTestId('dashboard-hero').waitFor({ state: 'visible' })
  await page.mouse.click(20, 40)
  expect(await page.title()).toContain('Dashboard')
}
`,
      'utf-8',
    )

    const report = auditE2eAciDirectory(dir, { strict: true })
    expect(report.ok).toBe(true)
    expect(report.scannedFiles).toEqual(['login.e2e.ts'])
    expect(report.errorCount).toBe(0)
    expect(report.warnCount).toBe(0)

    const formatted = formatE2eAciReport(report)
    expect(formatted).toContain('PASS')
    expect(formatted).toContain('login.e2e.ts')
  })

  it('flags no-hard-sleep for waitForTimeout, page.waitFor(N), and sleep(N)', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'sleepy.spec.ts'),
      `page.on('pageerror', () => {})
await page.setViewportSize({ width: 1280, height: 720 })
await page.goto('http://localhost:3000')
await page.waitForTimeout(500)
await page.waitFor(1000)
await sleep(250)
expect(true).toBe(true)
`,
      'utf-8',
    )

    const report = auditE2eAciDirectory(dir)
    expect(report.ok).toBe(false)
    const sleepFindings = report.findings.filter(f => f.checkId === 'no-hard-sleep')
    expect(sleepFindings).toHaveLength(3)
    expect(sleepFindings.every(f => f.severity === 'error')).toBe(true)
  })

  it('flags no-blind-coords for mouse.click/move and win_Click without viewport or DPI lock, and passes with dpiScale', () => {
    const badDir = makeTempDir()
    writeFileSync(
      join(badDir, 'desktop-cua.ts'),
      `win_Click(320, 480)
mouse.move(100, 200)
assert(true)
`,
      'utf-8',
    )

    const badReport = auditE2eAciDirectory(badDir)
    expect(badReport.ok).toBe(false)
    expect(badReport.findings.filter(f => f.checkId === 'no-blind-coords')).toHaveLength(2)

    const goodDir = makeTempDir()
    writeFileSync(
      join(goodDir, 'desktop-cua.ts'),
      `const dpiScale = 1.0
win_Click(320, 480)
assert(dpiScale === 1.0)
`,
      'utf-8',
    )

    const goodReport = auditE2eAciDirectory(goodDir)
    expect(goodReport.findings.filter(f => f.checkId === 'no-blind-coords')).toHaveLength(0)
    expect(goodReport.ok).toBe(true)
  })

  it('flags post-state-assertions when interactive script lacks expect or assert', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'no-assert.playwright.ts'),
      `page.on('console', () => {})
await page.setViewportSize({ width: 1280, height: 720 })
await page.goto('http://localhost:3000')
await page.getByRole('button', { name: 'Submit' }).click()
`,
      'utf-8',
    )

    const report = auditE2eAciDirectory(dir)
    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.checkId === 'post-state-assertions' && f.severity === 'error')).toBe(true)
  })

  it('flags runtime-error-trap when page.* script omits pageerror/console listener', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'no-trap.test.ts'),
      `await page.setViewportSize({ width: 1280, height: 720 })
await page.goto('http://localhost:3000')
await page.getByTestId('ok').click()
expect(true).toBe(true)
`,
      'utf-8',
    )

    const report = auditE2eAciDirectory(dir)
    expect(report.ok).toBe(false)
    expect(report.findings.some(f => f.checkId === 'runtime-error-trap' && f.severity === 'error')).toBe(true)
  })

  it('warns on no-fragile-nth-chain and semantic-locator-preference, failing only in strict mode', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'fragile.e2e.ts'),
      `page.on('pageerror', () => {})
await page.setViewportSize({ width: 1280, height: 720 })
await page.goto('http://localhost:3000')
await page.locator('ul > li:nth-child(2) > span:nth-of-type(3)').click()
await page.locator('main > div > div > button').click()
await page.locator('//div[@id="root"]//button').click()
expect(1).toBe(1)
`,
      'utf-8',
    )

    const normalReport = auditE2eAciDirectory(dir, { strict: false })
    expect(normalReport.ok).toBe(true)
    expect(normalReport.errorCount).toBe(0)
    expect(normalReport.warnCount).toBe(3)
    expect(normalReport.findings.some(f => f.checkId === 'no-fragile-nth-chain' && f.severity === 'warn')).toBe(true)
    expect(normalReport.findings.filter(f => f.checkId === 'semantic-locator-preference')).toHaveLength(2)

    const strictReport = auditE2eAciDirectory(dir, { strict: true })
    expect(strictReport.ok).toBe(false)

    const formatted = formatE2eAciReport(strictReport)
    expect(formatted).toContain('FAIL')
    expect(formatted).toContain('no-fragile-nth-chain')
    expect(formatted).toContain('semantic-locator-preference')
  })

  it('does not warn on semantic-locator-preference when semantic locators are used', () => {
    const dir = makeTempDir()
    writeFileSync(
      join(dir, 'semantic.e2e.ts'),
      `page.on('pageerror', () => {})
await page.setViewportSize({ width: 1280, height: 720 })
await page.goto('http://localhost:3000')
await page.getByRole('main').locator('div > div > button').click()
expect(1).toBe(1)
`,
      'utf-8',
    )

    const report = auditE2eAciDirectory(dir, { strict: true })
    expect(report.ok).toBe(true)
    expect(report.warnCount).toBe(0)
  })
})
