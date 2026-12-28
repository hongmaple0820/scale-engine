import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  PROJECT_PROFILE_IDS,
  inferBlastRadiusFromFiles,
  inferProjectProfile,
  loadWorkflowProfile,
  resolveWorkflowOrchestrationPlan,
  workflowProfilePath,
  writeWorkflowProfile,
} from '../../src/workflow/WorkflowProfileResolver.js'
import { safeRmSync } from '../helpers/fs.js'

let dirs: string[] = []

afterEach(() => {
  for (const dir of dirs) safeRmSync(dir)
  dirs = []
})

function makeProject(): string {
  const dir = mkdtempSync(join(tmpdir(), 'scale-workflow-profile-'))
  dirs.push(dir)
  return dir
}

function write(projectDir: string, relativePath: string, content: string): void {
  const target = join(projectDir, ...relativePath.split('/'))
  mkdirSync(target.split(/[\\/]/).slice(0, -1).join('/'), { recursive: true })
  writeFileSync(target, content, 'utf-8')
}

describe('WorkflowProfileResolver', () => {
  it('resolves all 6 built-in project profile presets deterministically', () => {
    const projectDir = makeProject()

    for (const profileId of PROJECT_PROFILE_IDS) {
      const plan = resolveWorkflowOrchestrationPlan({
        projectDir,
        profileOverride: profileId,
        intent: 'feature',
        blastRadius: 'local',
      })
      expect(plan.projectProfile).toBe(profileId)
      expect(plan.profileSource).toBe('override')
      expect(plan.skills.length).toBeGreaterThanOrEqual(3)
      expect(plan.gates.length).toBeGreaterThanOrEqual(2)
      expect(plan.verificationLadder.length).toBeGreaterThanOrEqual(2)
    }

    const desktopPlan = resolveWorkflowOrchestrationPlan({
      projectDir,
      profileOverride: 'desktop-native',
    })
    expect(desktopPlan.gates).toContain('desktop-prepack-gate')
    expect(desktopPlan.guardrails).toContain('BACKGROUND_LAUNCH=1')

    const staticPlan = resolveWorkflowOrchestrationPlan({
      projectDir,
      profileOverride: 'static-site',
    })
    expect(staticPlan.gates).toContain('docs:i18n-layout')
    expect(staticPlan.guardrails).toContain('bump-asset-cache-buster-version')
  })

  it('infers project profile from workspace markers when workflow.profile.json is absent', () => {
    const desktopDir = makeProject()
    write(desktopDir, 'src-tauri/Cargo.toml', '[package]\nname = "demo"\n')
    expect(inferProjectProfile(desktopDir)).toBe('desktop-native')

    const monoDir = makeProject()
    write(monoDir, 'package.json', JSON.stringify({ name: 'mono', workspaces: ['packages/*'] }))
    expect(inferProjectProfile(monoDir)).toBe('monorepo')

    const agentDir = makeProject()
    write(agentDir, 'package.json', JSON.stringify({ name: 'agent', dependencies: { '@modelcontextprotocol/sdk': '^1.0.0' } }))
    expect(inferProjectProfile(agentDir)).toBe('agent-runtime')

    const goDir = makeProject()
    write(goDir, 'go.mod', 'module example.com/svc\n')
    expect(inferProjectProfile(goDir)).toBe('backend-service')

    const siteDir = makeProject()
    write(siteDir, 'docs/index.html', '<!doctype html>\n')
    expect(inferProjectProfile(siteDir)).toBe('static-site')
  })

  it('infers blast radius from changed files across local, cross-module, public-contract, and persistence-or-security', () => {
    expect(inferBlastRadiusFromFiles(['src/workflow/helper.ts'])).toBe('local')
    expect(inferBlastRadiusFromFiles(['src/workflow/authorInfo.ts'])).toBe('local')
    expect(inferBlastRadiusFromFiles([
      'src/workflow/a.ts',
      'src/skills/b.ts',
      'src/output/c.ts',
    ])).toBe('cross-module')
    expect(inferBlastRadiusFromFiles(['src/api/mcp.ts'])).toBe('public-contract')
    expect(inferBlastRadiusFromFiles(['src/shield/CraftsmanshipGate.ts'])).toBe('persistence-or-security')
    expect(inferBlastRadiusFromFiles(['src/artifact/sqliteStore.ts'])).toBe('persistence-or-security')
    expect(inferBlastRadiusFromFiles(['src/api/authMiddleware.ts'])).toBe('persistence-or-security')
  })

  it('composes intent overlays, risk escalations, execution modes, and repo patches cleanly', () => {
    const projectDir = makeProject()
    write(projectDir, '.scale/workflow.profile.json', JSON.stringify({
      version: 1,
      projectProfile: 'agent-runtime',
      executionMode: 'always-on',
      patches: {
        disableGates: ['lint'],
        extraSkills: ['custom-security-check'],
        extraGates: ['verify:custom-contract'],
      },
    }, null, 2))

    const bugfixPlan = resolveWorkflowOrchestrationPlan({
      projectDir,
      intent: 'bugfix',
      changedFiles: ['src/shield/DangerousCommandDetector.ts'],
    })

    expect(bugfixPlan.profileSource).toBe('file')
    expect(bugfixPlan.blastRadius).toBe('persistence-or-security')
    expect(bugfixPlan.blastRadiusSource).toBe('inferred-from-files')
    expect(bugfixPlan.mappedAdaptiveProfile).toBe('critical')
    expect(bugfixPlan.collaboration).toBe('swarm-lane-isolated')
    expect(bugfixPlan.skills).toEqual(expect.arrayContaining(['debugging', 'security-audit', 'custom-security-check']))
    expect(bugfixPlan.gates).toContain('verify:custom-contract')
    expect(bugfixPlan.gates).not.toContain('lint')
    expect(bugfixPlan.guardrails).toEqual(expect.arrayContaining([
      'durable-event-inbox-with-source-id-dedupe',
      'single-active-worker-per-session',
      'idempotent-outbox-delivery',
    ]))
    expect(bugfixPlan.policies).toMatchObject({
      requireRedToGreenProof: true,
      requireReadOnlyMapFirst: true,
      requireAdr: true,
      requireIndependentVerifier: true,
      requireHumanConfirm: true,
    })

    const perfPlan = resolveWorkflowOrchestrationPlan({
      projectDir,
      intent: 'perf',
      blastRadius: 'local',
    })
    expect(perfPlan.skills).toContain('performance')
    expect(perfPlan.verificationLadder).toEqual(['static', 'typecheck', 'focused-unit', 'perf-ab'])
    expect(perfPlan.policies.requireIsolatedBenchmark).toBe(true)
  })

  it('writes and reloads a valid .scale/workflow.profile.json roundtrip', () => {
    const projectDir = makeProject()
    const written = writeWorkflowProfile(projectDir, 'agent-runtime')
    expect(written.path).toBe(workflowProfilePath(projectDir))
    expect(existsSync(written.path)).toBe(true)

    const loaded = loadWorkflowProfile(projectDir)
    expect(loaded.exists).toBe(true)
    expect(loaded.inferred).toBe(false)
    expect(loaded.profile.projectProfile).toBe('agent-runtime')
    expect(JSON.parse(readFileSync(written.path, 'utf-8'))).toMatchObject({
      version: 1,
      projectProfile: 'agent-runtime',
      executionMode: 'interactive',
    })
  })

  it('fails loud on malformed JSON or invalid enum values in workflow.profile.json', () => {
    const badJsonDir = makeProject()
    write(badJsonDir, '.scale/workflow.profile.json', '{ malformed')
    expect(() => loadWorkflowProfile(badJsonDir)).toThrow(/Invalid JSON in workflow profile/)

    const badProfileDir = makeProject()
    write(badProfileDir, '.scale/workflow.profile.json', JSON.stringify({ projectProfile: 'unknown-type' }))
    expect(() => loadWorkflowProfile(badProfileDir)).toThrow(/Invalid projectProfile/)

    const badIntentDir = makeProject()
    write(badIntentDir, '.scale/workflow.profile.json', JSON.stringify({
      projectProfile: 'web-app',
      intentOverlays: { magic: { addSkills: ['planning'] } },
    }))
    expect(() => loadWorkflowProfile(badIntentDir)).toThrow(/Unknown intent overlay/)
  })
})
