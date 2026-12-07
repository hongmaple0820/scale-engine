import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  diagnoseGovernanceHealth,
  isNonProjectSystemPath,
  isPluginInstallPath,
  previewSelfHealPlan,
  rememberWorkspaceDir,
  resolveActiveWorkspaceDir,
  runGovernanceSelfHeal,
  runSafeL1AutoHeal,
} from '../../src/standards/GovernanceSelfHeal.js'
import { syncGlobalStandards } from '../../src/standards/GlobalStandardsManager.js'

let tmpHome: string
let tmpProj: string

describe('GovernanceSelfHeal & real workspace resolution', () => {
  beforeEach(() => {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    tmpHome = mkdtempSync(join(tmpdir(), `scale-heal-home-${suffix}-`))
    tmpProj = mkdtempSync(join(tmpdir(), `scale-heal-proj-${suffix}-`))
    mkdirSync(join(tmpProj, '.git'), { recursive: true })
  })

  afterEach(() => {
    if (existsSync(tmpHome)) rmSync(tmpHome, { recursive: true, force: true })
    if (existsSync(tmpProj)) rmSync(tmpProj, { recursive: true, force: true })
  })

  it('rejects plugin install directories as workspaces and recalls valid recent workspaces', () => {
    const fakePluginDir = join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine')
    mkdirSync(fakePluginDir, { recursive: true })

    expect(isPluginInstallPath(fakePluginDir)).toBe(true)
    expect(isPluginInstallPath(tmpProj)).toBe(false)
    expect(() => rememberWorkspaceDir(fakePluginDir, tmpHome)).toThrow(/插件安装目录/)

    // When only plugin path is passed and no workspace is remembered, return null
    expect(resolveActiveWorkspaceDir(fakePluginDir, tmpHome)).toBeNull()

    expect(isNonProjectSystemPath(tmpHome, tmpHome)).toBe(true)
    expect(isNonProjectSystemPath(tmpProj, tmpHome)).toBe(false)
    mkdirSync(join(tmpHome, '.scale'), { recursive: true })
    expect(() => rememberWorkspaceDir(tmpHome, tmpHome)).toThrow(/用户家目录或系统根目录/)
    expect(resolveActiveWorkspaceDir(tmpHome, tmpHome)).toBeNull()

    const list = rememberWorkspaceDir(tmpProj, tmpHome)
    expect(list[0]).toBe(tmpProj)
    // Falls back from plugin dir and home dir to remembered project dir
    expect(resolveActiveWorkspaceDir(fakePluginDir, tmpHome)).toBe(tmpProj)
    expect(resolveActiveWorkspaceDir(tmpHome, tmpHome)).toBe(tmpProj)
  })

  it('diagnoses broken overrides, missing agent sync, and stale AGY sidecars, then self-heals to higher score', () => {
    mkdirSync(join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine', 'sidecars', 'dashboard'), { recursive: true })
    mkdirSync(join(tmpHome, '.claude'), { recursive: true })
    writeFileSync(
      join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine', 'sidecars', 'dashboard', 'sidecar.json'),
      '{}',
      'utf-8',
    )

    const customDir = join(tmpHome, '.scale', 'custom-standards')
    mkdirSync(customDir, { recursive: true })
    writeFileSync(join(customDir, 'overrides.json'), '{broken json', 'utf-8')

    rememberWorkspaceDir(tmpProj, tmpHome)

    const before = diagnoseGovernanceHealth({ homeDir: tmpHome, projectDir: tmpProj })
    expect(before.score).toBeLessThan(80)
    expect(before.autoHealableCount).toBeGreaterThanOrEqual(3)
    expect(before.checks.find(c => c.id === 'custom-standards-integrity')?.tier).toBe('L1')
    expect(before.checks.find(c => c.id === 'detected-agents-synced')?.tier).toBe('L2')
    expect(before.checks.find(c => c.id === 'workspace-gate-status')?.tier).toBe('L3')

    const preview = previewSelfHealPlan({ homeDir: tmpHome, projectDir: tmpProj })
    expect(preview.estimatedAfterScore).toBeGreaterThan(preview.beforeScore)
    expect(preview.planItems.some(p => p.tier === 'L1')).toBe(true)

    const l1Healed = runSafeL1AutoHeal({ homeDir: tmpHome, projectDir: tmpProj })
    expect(l1Healed).toContain('custom-standards-integrity')

    const heal = runGovernanceSelfHeal({ homeDir: tmpHome, projectDir: tmpProj })
    expect(heal.ok).toBe(true)
    expect(heal.afterScore).toBeGreaterThanOrEqual(heal.beforeScore)
    expect(heal.healedChecks).toEqual(expect.arrayContaining([
      'detected-agents-synced',
      'antigravity-plugin-integrity',
    ]))
    expect(existsSync(`${join(customDir, 'overrides.json')}.bak`)).toBe(true)
    expect(existsSync(join(tmpHome, '.gemini', 'config', 'plugins', 'scale-engine', 'mcp_config.json'))).toBe(true)
    expect(existsSync(join(tmpHome, '.claude', 'SCALE_STANDARDS.md'))).toBe(true)

    // Ensure full sync keeps Antigravity clean
    syncGlobalStandards({ homeDir: tmpHome, agents: ['antigravity'] })
    const cleanCheck = diagnoseGovernanceHealth({ homeDir: tmpHome, projectDir: tmpProj })
    expect(cleanCheck.checks.find(c => c.id === 'custom-standards-integrity')?.status).toBe('ok')
    expect(cleanCheck.checks.find(c => c.id === 'detected-agents-synced')?.status).toBe('ok')
  })

  it('repairs non-array overrides schema, creates missing evolution dirs, supports autoHealL1, and honors selective checkIds', () => {
    const customDir = join(tmpHome, '.scale', 'custom-standards')
    mkdirSync(customDir, { recursive: true })
    writeFileSync(join(customDir, 'overrides.json'), JSON.stringify({ customRules: 'invalid' }), 'utf-8')
    writeFileSync(join(customDir, 'rules.local.md'), '# local rules\n', 'utf-8')

    rememberWorkspaceDir(tmpProj, tmpHome)

    // Evolution dir is missing initially, and overrides.json has invalid schema
    const l1 = runSafeL1AutoHeal({ homeDir: tmpHome, projectDir: tmpProj })
    expect(l1).toEqual(expect.arrayContaining([
      'custom-standards-integrity',
      'evolution-dirs-integrity',
    ]))
    expect(existsSync(`${join(customDir, 'overrides.json')}.bak`)).toBe(true)
    const repaired = JSON.parse(readFileSync(join(customDir, 'overrides.json'), 'utf-8')) as { customRules: unknown[] }
    expect(Array.isArray(repaired.customRules)).toBe(true)

    // Remove evolution dir again and test diagnoseGovernanceHealth({ autoHealL1: true })
    rmSync(join(tmpHome, '.scale', 'evolution'), { recursive: true, force: true })
    const autoReport = diagnoseGovernanceHealth({ homeDir: tmpHome, projectDir: tmpProj, autoHealL1: true })
    expect(autoReport.autoHealedL1).toContain('evolution-dirs-integrity')

    // Selective checkIds in previewSelfHealPlan & runGovernanceSelfHeal
    rmSync(join(tmpHome, '.scale', 'evolution'), { recursive: true, force: true })
    mkdirSync(join(tmpHome, '.claude'), { recursive: true })
    const previewFiltered = previewSelfHealPlan({
      homeDir: tmpHome,
      projectDir: tmpProj,
      checkIds: ['evolution-dirs-integrity'],
    })
    expect(previewFiltered.planItems.map(p => p.id)).toEqual(['evolution-dirs-integrity'])
    expect(previewFiltered.agentsToSync).toEqual([])

    const healFiltered = runGovernanceSelfHeal({
      homeDir: tmpHome,
      projectDir: tmpProj,
      checkIds: ['evolution-dirs-integrity'],
    })
    expect(healFiltered.healedChecks).toEqual(['evolution-dirs-integrity'])
    expect(healFiltered.syncReport).toBeUndefined()
    expect(existsSync(join(tmpHome, '.claude', 'SCALE_STANDARDS.md'))).toBe(false)
  })
})
