import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  listGiteeTags,
  parseArgs,
  syncGiteeReleases,
} from '../../scripts/release/sync-gitee-releases.mjs'

const REPO_ROOT = resolve(process.cwd())
const SCRIPT_PATH = join(REPO_ROOT, 'scripts', 'release', 'sync-gitee-releases.mjs')

function jsonResponse(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(payload),
  }
}

describe('sync-gitee-releases script', () => {
  it('prints --tag and --allow-missing-tags in --help output', () => {
    const out = execFileSync(process.execPath, [SCRIPT_PATH, '--help'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    })
    expect(out).toContain('--tag <tag>')
    expect(out).toContain('--allow-missing-tags')
    expect(out).toContain('--dry-run')
  })

  it('parses single, repeated, equals, and comma-separated --tag flags cleanly', () => {
    const opts = parseArgs([
      '--tag', 'v0.61.1',
      '--tag=v0.61.0,v0.60.0',
      '--tag', 'v0.61.1',
      '--dry-run',
      '--json',
    ])
    expect(opts.tags).toEqual(['v0.61.1', 'v0.61.0', 'v0.60.0'])
    expect(opts.dryRun).toBe(true)
    expect(opts.json).toBe(true)
    expect(opts.allowMissingTags).toBe(false)

    expect(() => parseArgs(['--tag'])).toThrow(/Missing value for --tag/)
    expect(() => parseArgs(['--tag='])).toThrow(/Missing value for --tag/)
  })

  it('syncs only the requested --tag release when its Gitee tag exists (ignoring other missing historical tags)', async () => {
    const postCalls: Array<{ url: string; body: string }> = []
    const fetchImpl = async (url: string, init: { method?: string; body?: URLSearchParams } = {}) => {
      if (url.includes('api.github.com')) {
        return jsonResponse([
          { tag_name: 'v0.61.1', name: 'v0.61.1', body: 'notes 0.61.1', draft: false, prerelease: false, assets: [] },
          { tag_name: 'v0.61.0', name: 'v0.61.0', body: 'notes 0.61.0', draft: false, prerelease: false, assets: [] },
        ])
      }
      if (url.includes('/releases') && init.method === 'POST') {
        postCalls.push({ url, body: String(init.body ?? '') })
        return jsonResponse({ tag_name: 'v0.61.1' }, 201)
      }
      if (url.includes('/releases')) {
        return jsonResponse([{ tag_name: 'v0.60.0' }])
      }
      if (url.includes('/tags')) {
        // Only v0.61.1 exists on Gitee; v0.61.0 is missing, which must NOT block --tag v0.61.1
        return jsonResponse([{ name: 'v0.61.1' }])
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    const summary = await syncGiteeReleases(
      parseArgs(['--tag', 'v0.61.1']),
      { fetchImpl, giteeToken: 'mock-gitee-token', githubToken: 'mock-gh-token' },
    )

    expect(summary.requestedTags).toEqual(['v0.61.1'])
    expect(summary.missing).toEqual(['v0.61.1'])
    expect(summary.missingGiteeTags).toEqual([])
    expect(summary.blocked).toBe(false)
    expect(summary.created).toEqual(['v0.61.1'])
    expect(postCalls).toHaveLength(1)
    expect(postCalls[0].body).toContain('tag_name=v0.61.1')
  })

  it('throws a clear error when requested --tag does not exist in publishable GitHub releases', async () => {
    const fetchImpl = async (url: string) => {
      if (url.includes('api.github.com')) {
        return jsonResponse([
          { tag_name: 'v0.61.1', name: 'v0.61.1', draft: true },
          { tag_name: 'v0.61.0', name: 'v0.61.0', draft: false },
        ])
      }
      throw new Error(`Should not query Gitee before validating requested tags: ${url}`)
    }

    await expect(
      syncGiteeReleases(parseArgs(['--tag', 'v0.61.1', '--dry-run']), { fetchImpl }),
    ).rejects.toThrow(/GitHub release not found .*v0\.61\.1/)
  })

  it('blocks real sync before any POST when target tag is missing on Gitee remote', async () => {
    let postCalled = false
    const fetchImpl = async (url: string, init: { method?: string } = {}) => {
      if (url.includes('api.github.com')) {
        return jsonResponse([
          { tag_name: 'v0.61.1', name: 'v0.61.1', draft: false, assets: [] },
          { tag_name: 'v0.61.0', name: 'v0.61.0', draft: false, assets: [] },
        ])
      }
      if (init.method === 'POST') {
        postCalled = true
        return jsonResponse({}, 201)
      }
      if (url.includes('/releases')) {
        return jsonResponse([])
      }
      if (url.includes('/tags')) {
        return jsonResponse([{ name: 'v0.61.1' }])
      }
      throw new Error(`Unexpected URL: ${url}`)
    }

    await expect(
      syncGiteeReleases(parseArgs([]), { fetchImpl, giteeToken: 'mock-gitee-token' }),
    ).rejects.toThrow(/Preflight blocked: tag\(s\) missing on Gitee remote .*v0\.61\.0.*git push gitee v0\.61\.0/)
    expect(postCalled).toBe(false)

    // In --dry-run mode, report missingGiteeTags and blocked=true without throwing
    const drySummary = await syncGiteeReleases(parseArgs(['--dry-run']), { fetchImpl })
    expect(drySummary.missing).toEqual(['v0.61.1', 'v0.61.0'])
    expect(drySummary.missingGiteeTags).toEqual(['v0.61.0'])
    expect(drySummary.blocked).toBe(true)

    // Explicit --allow-missing-tags bypasses preflight check
    const bypassSummary = await syncGiteeReleases(
      parseArgs(['--allow-missing-tags']),
      { fetchImpl, giteeToken: 'mock-gitee-token' },
    )
    expect(bypassSummary.blocked).toBe(false)
    expect(bypassSummary.created).toEqual(['v0.61.1', 'v0.61.0'])
    expect(postCalled).toBe(true)
  })

  it('terminates safely in listGiteeTags even if API ignores page param and repeats full tag list', async () => {
    let calls = 0
    const hundredTags = Array.from({ length: 100 }, (_, i) => ({ name: `v0.${i}.0` }))
    const fetchImpl = async () => {
      calls += 1
      return jsonResponse(hundredTags)
    }

    const tags = await listGiteeTags(parseArgs([]), '', fetchImpl)
    expect(tags).toHaveLength(100)
    expect(calls).toBe(2) // Page 1 adds 100 tags; Page 2 sees 0 new tags and breaks immediately
  })
})
