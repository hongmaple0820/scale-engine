import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getScaleEngineVersion, getScaleEngineReleaseManifest, SCALE_ENGINE_VERSION } from '../../src/version.js'

describe('version', () => {
  it('uses package.json as the runtime version source', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf-8')) as { version: string }

    expect(getScaleEngineVersion()).toBe(packageJson.version)
    expect(SCALE_ENGINE_VERSION).toBe(packageJson.version)
  })

  it('returns a schema-versioned manifest with explicit unknown provenance in source mode', () => {
    const manifest = getScaleEngineReleaseManifest()
    expect(manifest.schemaVersion).toBe(1)
    expect(manifest.package.version).toBe(SCALE_ENGINE_VERSION)
    expect(manifest.source).toEqual({ commit: null, dirty: null })
    expect(manifest.build).toEqual({ timestamp: null, node: null })
  })

  it('keeps a single release readiness script for publishing gates', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf-8')) as { scripts: Record<string, string> }
    const script = packageJson.scripts['release:check']

    expect(script).toContain('npm run typecheck')
    expect(script).toContain('npm run lint')
    expect(script).toContain('npm test')
    expect(script).toContain('npm run smoke:setup')
    expect(script).toContain('npm run smoke:providers -- --write-report')
    expect(script).toContain('npm run build')
    expect(script).toContain('npm audit --omit=dev')
    expect(script).toContain('npm pack --dry-run')
    expect(script).toContain('npm run typecheck --prefix packages/dsh-scale')
  })

  it('exposes repeatable real-provider rehearsal scripts and keeps stricter variants explicit', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf-8')) as { scripts: Record<string, string>; files: string[] }

    expect(packageJson.scripts['smoke:providers']).toBe('node scripts/workflow/provider-rehearsal.mjs')
    expect(packageJson.scripts['smoke:gbrain']).toContain('--require-gbrain')
    expect(packageJson.scripts['smoke:graphify']).toContain('--require-graphify')
    expect(packageJson.scripts['release:check']).not.toContain('--require-gbrain')
    expect(packageJson.scripts['release:check']).not.toContain('--require-graphify')
    expect(packageJson.files).toContain('scripts/workflow/lib')
    expect(packageJson.files).toContain('scripts/workflow/provider-rehearsal.mjs')
  })
  it('retires GitHub Actions npm publish workflow and keeps manifest/registry smoke in local-release', () => {
    expect(existsSync('.github/workflows/publish.yml')).toBe(false)
    const workflows = readdirSync('.github/workflows')
      .filter(name => name.endsWith('.yml') || name.endsWith('.yaml'))
    for (const file of workflows) {
      const content = readFileSync(`.github/workflows/${file}`, 'utf-8')
      expect(content).not.toMatch(/^\s*environment:\s*npm\b/m)
    }

    const releaseScript = readFileSync('scripts/release/local-release.mjs', 'utf-8')
    expect(releaseScript).toContain('verify-release-manifest.mjs')
    expect(releaseScript).toContain('eval:golden')
    expect(releaseScript).toContain('post-publish-smoke.mjs')
    expect(releaseScript).toContain("'--mode'")
    expect(releaseScript).toContain("'registry'")
  })

  it('exposes release manifest verification and tarball/registry smoke scripts', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf-8')) as { scripts: Record<string, string> }
    expect(packageJson.scripts['release:verify-manifest']).toBe('node scripts/release/verify-release-manifest.mjs')
    expect(packageJson.scripts['smoke:tarball']).toContain('--mode tarball')
    expect(packageJson.scripts['smoke:post-publish']).toContain('--mode registry')
    expect(packageJson.scripts['release:check']).toContain('npm run release:verify-manifest')
    expect(packageJson.scripts['release:check']).toContain('npm run smoke:tarball')
  })

  it('explicitly documents vscode-extension as independent and paused for v1.0 Beta', () => {
    expect(existsSync('vscode-extension/README.md')).toBe(true)
    const readme = readFileSync('vscode-extension/README.md', 'utf-8')
    expect(readme).toContain('Paused')
    expect(readme).toContain('v1.0.0-beta.1')
  })

  it('verifies built release-manifest.json and rejects mismatched expected version or SHA', () => {
    if (!existsSync('dist/release-manifest.json')) return
    const okOut = execFileSync(process.execPath, ['scripts/release/verify-release-manifest.mjs', '--json'], {
      encoding: 'utf-8',
    })
    const parsed = JSON.parse(okOut) as { ok: boolean; version: string }
    expect(parsed.ok).toBe(true)
    expect(parsed.version).toBe(SCALE_ENGINE_VERSION)

    expect(() => execFileSync(
      process.execPath,
      ['scripts/release/verify-release-manifest.mjs', '--expected-version', '9.9.9'],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] },
    )).toThrow()

    expect(() => execFileSync(
      process.execPath,
      ['scripts/release/verify-release-manifest.mjs', '--expected-sha', '0'.repeat(40)],
      { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] },
    )).toThrow()
  })
})
