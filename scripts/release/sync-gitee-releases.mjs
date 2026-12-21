#!/usr/bin/env node
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const defaults = {
  githubOwner: 'hongmaple0820',
  githubRepo: 'scale-engine',
  giteeOwner: 'hongmaple',
  giteeRepo: 'scale-engine',
  tags: [],
  allowMissingTags: false,
  dryRun: false,
  json: false,
  help: false,
}

function appendTags(target, rawValue) {
  const parts = String(rawValue ?? '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (parts.length === 0) {
    throw new Error('Missing value for --tag')
  }
  for (const tag of parts) {
    if (!target.includes(tag)) target.push(tag)
  }
}

export function parseArgs(argv) {
  const options = { ...defaults, tags: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const next = () => {
      index += 1
      if (index >= argv.length || !argv[index]) throw new Error(`Missing value for ${arg}`)
      return argv[index]
    }
    if (arg === '--github-owner') options.githubOwner = next()
    else if (arg.startsWith('--github-owner=')) options.githubOwner = arg.slice('--github-owner='.length)
    else if (arg === '--github-repo') options.githubRepo = next()
    else if (arg.startsWith('--github-repo=')) options.githubRepo = arg.slice('--github-repo='.length)
    else if (arg === '--gitee-owner') options.giteeOwner = next()
    else if (arg.startsWith('--gitee-owner=')) options.giteeOwner = arg.slice('--gitee-owner='.length)
    else if (arg === '--gitee-repo') options.giteeRepo = next()
    else if (arg.startsWith('--gitee-repo=')) options.giteeRepo = arg.slice('--gitee-repo='.length)
    else if (arg === '--tag') appendTags(options.tags, next())
    else if (arg.startsWith('--tag=')) appendTags(options.tags, arg.slice('--tag='.length))
    else if (arg === '--allow-missing-tags') options.allowMissingTags = true
    else if (arg === '--dry-run') options.dryRun = true
    else if (arg === '--json') options.json = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`Unknown argument: ${arg}`)
  }
  return options
}

export function printHelp() {
  process.stdout.write(`Sync GitHub releases to Gitee with optional single-tag filtering and preflight tag verification.

Usage:
  node scripts/release/sync-gitee-releases.mjs [options]

Options:
  --github-owner <owner>  GitHub owner, default hongmaple0820
  --github-repo <repo>    GitHub repo, default scale-engine
  --gitee-owner <owner>   Gitee owner, default hongmaple
  --gitee-repo <repo>     Gitee repo, default scale-engine
  --tag <tag>             Sync only the specified release tag (repeatable or comma-separated, e.g. --tag v0.61.1)
  --allow-missing-tags    Bypass preflight check that blocks syncing releases whose Git tags are missing on Gitee
  --dry-run               Show missing releases and missing Gitee tags without creating releases
  --json                  Emit machine-readable summary
  --help, -h              Show this help message
`)
}

export async function syncGiteeReleases(options, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch
  const githubToken = deps.githubToken ?? (process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '')
  const giteeToken = deps.giteeToken ?? (process.env.GITEE_TOKEN || '')

  if (!options.dryRun && !giteeToken) {
    throw new Error('GITEE_TOKEN is required unless --dry-run is used.')
  }

  const githubReleases = await listGithubReleases(options, githubToken, fetchImpl)
  const publishable = githubReleases.filter(release => !release.draft)

  let scopedReleases = publishable
  if (options.tags.length > 0) {
    const publishableByTag = new Map(publishable.map(release => [release.tag_name, release]))
    const unknownTags = options.tags.filter(tag => !publishableByTag.has(tag))
    if (unknownTags.length > 0) {
      throw new Error(
        `GitHub release not found (or still draft) in ${options.githubOwner}/${options.githubRepo} for tag(s): ${unknownTags.join(', ')}`,
      )
    }
    scopedReleases = options.tags.map(tag => publishableByTag.get(tag))
  }

  const giteeReleases = await listGiteeReleases(options, giteeToken, fetchImpl)
  const existingTags = new Set(giteeReleases.map(release => release.tag_name).filter(Boolean))
  const missing = scopedReleases.filter(release => !existingTags.has(release.tag_name))
  const skipped = scopedReleases.filter(release => existingTags.has(release.tag_name)).map(release => release.tag_name)

  let missingGiteeTags = []
  if (missing.length > 0) {
    const giteeTags = await listGiteeTags(options, giteeToken, fetchImpl)
    const giteeTagSet = new Set(giteeTags)
    missingGiteeTags = missing
      .map(release => release.tag_name)
      .filter(tag => !giteeTagSet.has(tag))
  }

  const blocked = missingGiteeTags.length > 0 && !options.allowMissingTags
  if (blocked && !options.dryRun) {
    throw new Error(
      `Preflight blocked: tag(s) missing on Gitee remote ${options.giteeOwner}/${options.giteeRepo}: ${missingGiteeTags.join(', ')}. `
      + `Push missing tag(s) first (e.g. git push gitee ${missingGiteeTags.join(' ')}) or pass --allow-missing-tags to bypass.`,
    )
  }

  const created = []
  for (const release of missing) {
    if (options.dryRun) continue
    const createdRelease = await createGiteeRelease(options, giteeToken, release, fetchImpl)
    created.push(createdRelease.tag_name ?? release.tag_name)
  }

  return {
    github: `${options.githubOwner}/${options.githubRepo}`,
    gitee: `${options.giteeOwner}/${options.giteeRepo}`,
    requestedTags: options.tags,
    sourceReleases: scopedReleases.length,
    existing: skipped.length,
    missing: missing.map(release => release.tag_name),
    missingGiteeTags,
    blocked,
    created,
    dryRun: options.dryRun,
    assetNote: assetNote(scopedReleases),
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (options.help) {
    printHelp()
    return
  }

  const summary = await syncGiteeReleases(options)

  if (options.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
    return
  }

  const lines = [
    ...(summary.requestedTags.length ? [`Requested tags: ${summary.requestedTags.join(', ')}`] : []),
    `GitHub releases: ${summary.sourceReleases}`,
    `Gitee existing releases: ${summary.existing}`,
    options.dryRun ? `Gitee releases to create: ${summary.missing.length}` : `Gitee releases created: ${summary.created.length}`,
    summary.missing.length ? `Missing releases: ${summary.missing.join(', ')}` : 'Missing releases: none',
    summary.missingGiteeTags.length
      ? `Preflight missing Gitee tags (${summary.blocked ? 'BLOCKED' : 'bypassed'}): ${summary.missingGiteeTags.join(', ')} — run: git push gitee ${summary.missingGiteeTags.join(' ')}`
      : 'Preflight Gitee tags: all ready',
    summary.assetNote,
    '',
  ]
  process.stdout.write(lines.filter(Boolean).join('\n'))
}

export async function listGithubReleases(options, token, fetchImpl = globalThis.fetch) {
  const releases = []
  for (let page = 1; ; page += 1) {
    const url = `https://api.github.com/repos/${options.githubOwner}/${options.githubRepo}/releases?per_page=100&page=${page}`
    const batch = await requestJson(url, {
      headers: {
        Accept: 'application/vnd.github+json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    }, fetchImpl)
    if (!Array.isArray(batch) || batch.length === 0) break
    releases.push(...batch)
    if (batch.length < 100) break
  }
  return releases
}

export async function listGiteeReleases(options, token, fetchImpl = globalThis.fetch) {
  const releases = []
  for (let page = 1; ; page += 1) {
    const params = new URLSearchParams({ per_page: '100', page: String(page) })
    if (token) params.set('access_token', token)
    const url = `https://gitee.com/api/v5/repos/${options.giteeOwner}/${options.giteeRepo}/releases?${params}`
    const batch = await requestJson(url, {}, fetchImpl)
    if (!Array.isArray(batch) || batch.length === 0) break
    releases.push(...batch)
    if (batch.length < 100) break
  }
  return releases
}

export async function listGiteeTags(options, token, fetchImpl = globalThis.fetch) {
  const seen = new Set()
  const maxPages = 50
  for (let page = 1; page <= maxPages; page += 1) {
    const params = new URLSearchParams({ per_page: '100', page: String(page) })
    if (token) params.set('access_token', token)
    const url = `https://gitee.com/api/v5/repos/${options.giteeOwner}/${options.giteeRepo}/tags?${params}`
    const batch = await requestJson(url, {}, fetchImpl)
    if (!Array.isArray(batch) || batch.length === 0) break
    let added = 0
    for (const item of batch) {
      const name = typeof item?.name === 'string' ? item.name.trim() : ''
      if (name && !seen.has(name)) {
        seen.add(name)
        added += 1
      }
    }
    if (added === 0 || batch.length < 100) break
  }
  return [...seen]
}

export async function createGiteeRelease(options, token, githubRelease, fetchImpl = globalThis.fetch) {
  const url = `https://gitee.com/api/v5/repos/${options.giteeOwner}/${options.giteeRepo}/releases`
  const params = new URLSearchParams({
    access_token: token,
    tag_name: githubRelease.tag_name,
    name: githubRelease.name || githubRelease.tag_name,
    body: buildGiteeBody(options, githubRelease),
    prerelease: String(Boolean(githubRelease.prerelease)),
  })
  if (githubRelease.target_commitish) params.set('target_commitish', githubRelease.target_commitish)

  return requestJson(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  }, fetchImpl)
}

export function buildGiteeBody(options, release) {
  const lines = []
  if (release.body) lines.push(release.body.trim())
  lines.push('', '---')
  lines.push(`Synced from GitHub release: https://github.com/${options.githubOwner}/${options.githubRepo}/releases/tag/${encodeURIComponent(release.tag_name)}`)
  if (release.published_at) lines.push(`Published at: ${release.published_at}`)
  if (Array.isArray(release.assets) && release.assets.length > 0) {
    lines.push('', 'GitHub release assets:')
    for (const asset of release.assets) {
      lines.push(`- ${asset.name}: ${asset.browser_download_url}`)
    }
  }
  return lines.join('\n')
}

function assetNote(releases) {
  const assetCount = releases.reduce((sum, release) => sum + (Array.isArray(release.assets) ? release.assets.length : 0), 0)
  if (assetCount === 0) return ''
  return `Note: ${assetCount} GitHub release asset(s) are linked in Gitee release notes; binary asset upload is not mirrored by this script.`
}

async function requestJson(url, init = {}, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(url, init)
  const text = await response.text()
  let payload
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = text
  }
  if (!response.ok) {
    const message = typeof payload === 'object' && payload && 'message' in payload
      ? payload.message
      : text.slice(0, 300)
    throw new Error(`${init.method ?? 'GET'} ${url.replace(/access_token=[^&]+/g, 'access_token=***')} failed: ${response.status} ${message}`)
  }
  return payload
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  })
}
