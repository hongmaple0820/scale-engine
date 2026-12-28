import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseSkillFrontmatter } from '../../src/skills/SkillFrontmatter.js'

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '../../..')

function runGateScript(scriptRelPath: string, args: string[]): { stdout: string } {
  const stdout = execFileSync(process.execPath, [join(REPO_ROOT, scriptRelPath), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { stdout }
}

describe('Wave 2 zero-dependency static quality gates and decision-adr-and-postmortem skill', () => {
  it('verify-copy-slop.mjs passes its --negative-test self-verification', () => {
    const { stdout } = runGateScript('scripts/workflow/verify-copy-slop.mjs', ['--negative-test', '--json'])
    const report = JSON.parse(stdout) as {
      ok: boolean
      missingRules: string[]
      fenceLeaked: boolean
      cleanFindings: number
    }
    expect(report.ok).toBe(true)
    expect(report.missingRules).toEqual([])
    expect(report.fenceLeaked).toBe(false)
    expect(report.cleanFindings).toBe(0)
  })

  it('verify-test-antipatterns.mjs passes its --negative-test self-verification', () => {
    const { stdout } = runGateScript('scripts/workflow/verify-test-antipatterns.mjs', ['--negative-test', '--json'])
    const report = JSON.parse(stdout) as {
      ok: boolean
      missingRules: string[]
      cleanFindings: number
    }
    expect(report.ok).toBe(true)
    expect(report.missingRules).toEqual([])
    expect(report.cleanFindings).toBe(0)
  })

  it('verify-adr-upgrade.mjs passes its --negative-test self-verification and repo scan', () => {
    const neg = runGateScript('scripts/workflow/verify-adr-upgrade.mjs', ['--negative-test', '--json'])
    const negReport = JSON.parse(neg.stdout) as {
      ok: boolean
      missingRules: string[]
      goodFindings: number
    }
    expect(negReport.ok).toBe(true)
    expect(negReport.missingRules).toEqual([])
    expect(negReport.goodFindings).toBe(0)

    const live = runGateScript('scripts/workflow/verify-adr-upgrade.mjs', ['--dir', REPO_ROOT, '--json'])
    const liveReport = JSON.parse(live.stdout) as { ok: boolean; findings: unknown[] }
    expect(liveReport.ok).toBe(true)
    expect(liveReport.findings).toEqual([])
  })

  it('ships decision-adr-and-postmortem skill with valid frontmatter and manifest registration', () => {
    const skillPath = join(REPO_ROOT, '.scale', 'skills', 'decision-adr-and-postmortem', 'SKILL.md')
    expect(existsSync(skillPath)).toBe(true)

    const raw = readFileSync(skillPath, 'utf8')
    const parsed = parseSkillFrontmatter(raw)
    expect(parsed.errors).toEqual([])
    expect(parsed.frontmatter).toMatchObject({
      name: 'decision-adr-and-postmortem',
    })
    expect(parsed.frontmatter?.description).toContain('Four-state ADR')
    expect(parsed.frontmatter?.triggers).toEqual(expect.arrayContaining(['adr', 'postmortem', 'upgrade guide']))
    expect(raw).toContain('version: 2.0.0')
    expect(raw).toContain('## Alternatives considered')
    expect(raw).toContain('<= 500')
    expect(raw).toContain('scripts/workflow/verify-adr-upgrade.mjs')

    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, '.scale', 'skills', 'manifest.json'), 'utf8'),
    ) as { skills: Array<{ name: string; path: string }> }
    expect(manifest.skills).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'decision-adr-and-postmortem',
        path: 'decision-adr-and-postmortem/SKILL.md',
      }),
    ]))

    const indexMd = readFileSync(join(REPO_ROOT, '.scale', 'skills', '_INDEX.md'), 'utf8')
    expect(indexMd).toContain('decision-adr-and-postmortem')
  })
})
