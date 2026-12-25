import { existsSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createFailureEvidenceBundle,
  validateFailureEvidenceBundle,
} from '../../src/qa/FailureEvidenceBundle.js'
import { safeRmSync } from '../helpers/fs.js'

const tempDirs: string[] = []

function makeTempDir(prefix = 'failure-evidence-'): string {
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

describe('FailureEvidenceBundle', () => {
  it('writes manifest, console, network, optional dom/a11y, and summary while redacting secrets', () => {
    const dir = makeTempDir()
    const result = createFailureEvidenceBundle(dir, {
      target: 'https://app.example.com/login?api_key=supersecret123&password=mypassword99',
      failedStep: 'click-submit',
      error: 'Auth failed with Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def and sk-proj1234567890abcdef',
      platform: 'browser',
      viewport: { width: 1440, height: 900, deviceScaleFactor: 2 },
      consoleEntries: [
        {
          level: 'error',
          text: 'Token leak ghp_1234567890abcdefghij and sk-ant-998877665544',
          url: 'https://app.example.com/?password=inlineSecretValue',
        },
      ],
      networkEntries: [
        {
          url: 'https://api.example.com/v1/auth?api_key=leak_key_001',
          method: 'POST',
          status: 401,
          error: 'Invalid Bearer tok_abcdef123456',
        },
      ],
      domHtml: '<div data-token="Bearer domSecretToken12345">Login</div>',
      a11yTree: { role: 'WebArea', name: 'Login', children: [{ role: 'button', name: 'Sign in' }] },
      screenshots: ['step1.png', 'step2.png'],
      sessionTokens: 42_000,
      notes: 'Used ghp_notesSecret123456 during repro',
    })

    expect(result.manifest.schemaVersion).toBe('1.0.0')
    expect(result.manifest.contextCacheHygiene.screenshotCount).toBe(2)
    expect(result.manifest.contextCacheHygiene.delegateToSubagentRecommended).toBe(false)

    expect(existsSync(join(dir, 'manifest.json'))).toBe(true)
    expect(existsSync(join(dir, 'console.json'))).toBe(true)
    expect(existsSync(join(dir, 'network.json'))).toBe(true)
    expect(existsSync(join(dir, 'dom.html'))).toBe(true)
    expect(existsSync(join(dir, 'a11y-tree.json'))).toBe(true)
    expect(existsSync(join(dir, 'summary.md'))).toBe(true)

    const allTexts = [
      readFileSync(join(dir, 'manifest.json'), 'utf-8'),
      readFileSync(join(dir, 'console.json'), 'utf-8'),
      readFileSync(join(dir, 'network.json'), 'utf-8'),
      readFileSync(join(dir, 'dom.html'), 'utf-8'),
      readFileSync(join(dir, 'summary.md'), 'utf-8'),
    ].join('\n')

    expect(allTexts).not.toContain('supersecret123')
    expect(allTexts).not.toContain('mypassword99')
    expect(allTexts).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(allTexts).not.toContain('sk-proj1234567890abcdef')
    expect(allTexts).not.toContain('sk-ant-998877665544')
    expect(allTexts).not.toContain('ghp_1234567890abcdefghij')
    expect(allTexts).not.toContain('inlineSecretValue')
    expect(allTexts).not.toContain('leak_key_001')
    expect(allTexts).not.toContain('tok_abcdef123456')
    expect(allTexts).not.toContain('domSecretToken12345')
    expect(allTexts).not.toContain('ghp_notesSecret123456')
    expect(allTexts).toContain('[REDACTED]')

    const validation = validateFailureEvidenceBundle(dir)
    expect(validation.ok).toBe(true)
    expect(validation.errors).toEqual([])
    expect(validation.leakedSecrets).toEqual([])
    expect(validation.checkedFiles).toContain('dom.html')
    expect(validation.checkedFiles).toContain('a11y-tree.json')
  })

  it('recommends subagent delegation when screenshotCount >= 3 or sessionTokens > 150000', () => {
    const dirByShots = makeTempDir()
    const shotsResult = createFailureEvidenceBundle(dirByShots, {
      target: 'http://localhost:3000',
      failedStep: 'step-3',
      error: 'Timeout',
      screenshots: ['1.png', '2.png', '3.png'],
      sessionTokens: 10_000,
    })
    expect(shotsResult.manifest.contextCacheHygiene.screenshotCount).toBe(3)
    expect(shotsResult.manifest.contextCacheHygiene.estimatedImageTokens).toBe(4800)
    expect(shotsResult.manifest.contextCacheHygiene.delegateToSubagentRecommended).toBe(true)
    expect(shotsResult.manifest.contextCacheHygiene.reason).toContain('screenshotCount (3) >= 3')

    const dirByTokens = makeTempDir()
    const tokensResult = createFailureEvidenceBundle(dirByTokens, {
      target: 'http://localhost:3000',
      failedStep: 'step-1',
      error: 'Assertion failed',
      screenshotCount: 1,
      sessionTokens: 150_001,
    })
    expect(tokensResult.manifest.contextCacheHygiene.delegateToSubagentRecommended).toBe(true)
    expect(tokensResult.manifest.contextCacheHygiene.reason).toContain('sessionTokens (150001) > 150000')
  })

  it('fails validation when declared artifacts are missing on disk', () => {
    const dir = makeTempDir()
    createFailureEvidenceBundle(dir, {
      target: 'http://localhost:3000',
      failedStep: 'verify-modal',
      error: 'Modal closed',
      domHtml: '<div>modal</div>',
    })

    unlinkSync(join(dir, 'network.json'))
    unlinkSync(join(dir, 'dom.html'))

    const validation = validateFailureEvidenceBundle(dir)
    expect(validation.ok).toBe(false)
    expect(validation.errors.some(e => e.includes('network.json'))).toBe(true)
    expect(validation.errors.some(e => e.includes('dom.html'))).toBe(true)
  })

  it('fails validation when viewport or failedStep is missing or schemaVersion mismatches', () => {
    const dir = makeTempDir()
    createFailureEvidenceBundle(dir, {
      target: 'http://localhost:3000',
      failedStep: 'checkout',
      error: '500',
    })

    const manifestPath = join(dir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>
    delete manifest.viewport
    manifest.failedStep = ''
    manifest.schemaVersion = '0.9.0'
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8')

    const validation = validateFailureEvidenceBundle(dir)
    expect(validation.ok).toBe(false)
    expect(validation.errors.some(e => e.includes('viewport'))).toBe(true)
    expect(validation.errors.some(e => e.includes('failedStep'))).toBe(true)
    expect(validation.errors.some(e => e.includes('schemaVersion'))).toBe(true)
  })

  it('detects leaked secrets injected into saved JSON or Markdown bundle logs', () => {
    const dir = makeTempDir()
    createFailureEvidenceBundle(dir, {
      target: 'http://localhost:3000',
      failedStep: 'auth',
      error: 'failed',
    })

    writeFileSync(
      join(dir, 'console.json'),
      JSON.stringify([{ level: 'error', text: 'Bearer rawLeakedJwtToken9999' }], null, 2),
      'utf-8',
    )
    writeFileSync(
      join(dir, 'summary.md'),
      '# Summary\nLeaked key: ghp_rawPatToken12345678 and password=plainTextPass\n',
      'utf-8',
    )

    const validation = validateFailureEvidenceBundle(dir)
    expect(validation.ok).toBe(false)
    expect(validation.leakedSecrets.some(s => s.file === 'console.json' && s.kind === 'bearer-token')).toBe(true)
    expect(validation.leakedSecrets.some(s => s.file === 'summary.md' && s.kind === 'github-pat')).toBe(true)
    expect(validation.leakedSecrets.some(s => s.file === 'summary.md' && s.kind === 'password-param')).toBe(true)
  })
})
