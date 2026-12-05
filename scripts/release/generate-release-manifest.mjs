import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const readJson = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'))
const readText = path => readFileSync(resolve(root, path), 'utf8')
const packageJson = readJson('package.json')
const pluginPackage = readJson('packages/dsh-scale/package.json')
const version = String(packageJson.version ?? '')
const versionMatch = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(version)

// Release tags publish to the default npm dist-tag. Keep this generator stable-only;
// prerelease builds need a separate workflow that explicitly chooses an npm tag.
if (!versionMatch) {
  throw new Error('Release manifest requires a stable x.y.z package version; received: ' + version)
}
const semver = versionMatch.slice(1, 4).map(Number)

function isFullGitSha(value) {
  return value.length === 40 && Array.from(value).every(char => '0123456789abcdefABCDEF'.includes(char))
}

function git(args) {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/**
 * 纯 Node 读取 `.git/HEAD`（支持直接 ref 文件、packed-refs 与 detached HEAD），
 * 避免本机未将 git 放入 PATH 时构建出的 release-manifest 丢失 commit SHA。
 */
function readGitHeadSha(rootDir) {
  try {
    const gitDir = resolve(rootDir, '.git')
    const headPath = resolve(gitDir, 'HEAD')
    if (!existsSync(headPath)) return ''
    const head = readFileSync(headPath, 'utf8').trim()
    if (isFullGitSha(head)) return head
    if (!head.startsWith('ref:')) return ''
    const ref = head.slice(4).trim()
    const refPath = resolve(gitDir, ref)
    if (existsSync(refPath)) {
      const sha = readFileSync(refPath, 'utf8').trim()
      if (isFullGitSha(sha)) return sha
    }
    const packedPath = resolve(gitDir, 'packed-refs')
    if (existsSync(packedPath)) {
      for (const line of readFileSync(packedPath, 'utf8').split(/\r?\n/)) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue
        const [sha, refName] = line.trim().split(/\s+/)
        if (refName === ref && isFullGitSha(sha ?? '')) return sha
      }
    }
  } catch {
    return ''
  }
  return ''
}

function compareVersion(left, right) {
  for (let index = 0; index < 3; index += 1) {
    const delta = Number(left[index]) - Number(right[index])
    if (delta !== 0) return delta
  }
  return 0
}

const peerRange = pluginPackage.peerDependencies?.[packageJson.name]
const minimumPeerMatch = /^>=(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(String(peerRange ?? ''))
if (!minimumPeerMatch) {
  throw new Error('dsh-scale peer dependency must use a stable >=x.y.z range; received: ' + (peerRange ?? 'missing'))
}
const minimumPeer = minimumPeerMatch.slice(1, 4).map(Number)
if (compareVersion(semver, minimumPeer) < 0) {
  throw new Error(`dsh-scale requires SCALE Engine ${peerRange}, but package version is ${version}`)
}

// shields.io 徽章中的连字符需转义为 `--`（如 1.0.0-beta.1 -> 1.0.0--beta.1）
const badgeVersion = version.replace(/-/g, '--')
for (const readmePath of ['README.md', 'README.en.md']) {
  const readme = readText(readmePath)
  if (!readme.includes(`version-${badgeVersion}-`)
    || !readme.includes(`npm-${badgeVersion}-`)
    || !readme.includes(`# SCALE Engine v${version}`)) {
    throw new Error(`${readmePath} version/npm badge or heading must match package.json version ${version}`)
  }
}
if (!readText('CHANGELOG.md').includes(`## ${version} -`)) {
  throw new Error(`CHANGELOG.md must contain a release section for ${version}`)
}

const envSha = process.env.GITHUB_SHA?.trim() ?? ''
const candidateSha = isFullGitSha(envSha) ? envSha : (git(['rev-parse', 'HEAD']) || readGitHeadSha(root))
const sourceCommit = isFullGitSha(candidateSha) ? candidateSha : null
const dirty = git(['status', '--porcelain']).length > 0
if (process.env.GITHUB_ACTIONS === 'true' && (!sourceCommit || dirty)) {
  throw new Error('Release builds require a clean checkout and a full 40-character Git SHA.')
}

const manifest = {
  schemaVersion: 1,
  package: {
    name: packageJson.name,
    version,
    engines: packageJson.engines ?? {},
  },
  source: {
    commit: sourceCommit,
    dirty,
  },
  build: {
    timestamp: new Date().toISOString(),
    node: process.version,
  },
  plugins: {
    dshScale: {
      name: pluginPackage.name,
      version: pluginPackage.version,
      peerDependencies: pluginPackage.peerDependencies ?? {},
    },
  },
}

const outputDir = resolve(root, 'dist')
mkdirSync(outputDir, { recursive: true })
const outputPath = resolve(outputDir, 'release-manifest.json')
writeFileSync(outputPath, JSON.stringify(manifest, null, 2) + String.fromCharCode(10), 'utf8')
process.stdout.write(`Release manifest written: ${outputPath}` + String.fromCharCode(10))
