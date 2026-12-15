import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

export type BranchMergeStatus =
  | 'merged'
  | 'cherry_merged'
  | 'squash_merged'
  | 'unmerged'
  | 'unknown'

export type HygieneTier = 0 | 1 | 2 | 3

export interface WorktreeEntry {
  path: string
  head: string
  branch: string | null
  isMain: boolean
  locked: boolean
  prunable: boolean
  clean: boolean | null
  ageHours: number
  mergeStatus: BranchMergeStatus
  tier: HygieneTier
  reasons: string[]
  cacheDirs: SlimmableCacheCandidate[]
}

export interface BranchHygieneEntry {
  branch: string
  sha: string
  ageHours: number
  mergeStatus: BranchMergeStatus
  hasWorktree: boolean
  tier: HygieneTier
  reasons: string[]
}

export interface SlimmableCacheCandidate {
  worktreePath: string
  relativeDir: string
  absoluteDir: string
  bytes: number
}

export interface WorktreeHygieneReport {
  generatedAt: string
  repoDir: string
  baseBranch: string
  graceHours: number
  worktrees: WorktreeEntry[]
  branches: BranchHygieneEntry[]
  slimmableCaches: SlimmableCacheCandidate[]
  summary: {
    tier0Worktrees: number
    tier0Branches: number
    tier1CacheBytes: number
    tier2Review: number
    tier3Protected: number
  }
}

export interface VaultReceipt {
  id: string
  createdAt: string
  repoDir: string
  branch: string | null
  worktreePath: string | null
  headSha: string
  mergeStatus: BranchMergeStatus
  bundlePath: string
  bundleRef: string
  patchPath?: string
  untrackedManifestPath?: string
  sha256: string
}

export interface HygieneScanOptions {
  repoDir?: string
  baseBranch?: string
  graceHours?: number
  extraProtectedBranches?: string[]
}

export interface CleanTier0Options extends HygieneScanOptions {
  scaleDir?: string
  apply?: boolean
}

export interface CleanTier0Action {
  kind: 'worktree' | 'branch'
  target: string
  branch: string | null
  mergeStatus: BranchMergeStatus
  vaultReceiptId?: string
  removed: boolean
  skippedReason?: string
}

export interface CleanTier0Result {
  mode: 'dry-run' | 'apply'
  repoDir: string
  baseBranch: string
  actions: CleanTier0Action[]
  removedCount: number
  vaultedCount: number
}

export interface SlimCachesOptions {
  repoDir?: string
  includeMain?: boolean
  apply?: boolean
  cacheNames?: string[]
}

export interface SlimCachesResult {
  mode: 'dry-run' | 'apply'
  repoDir: string
  candidates: SlimmableCacheCandidate[]
  reclaimedBytes: number
  removedCount: number
}

export interface RestoreVaultOptions {
  repoDir?: string
  scaleDir?: string
  branchName?: string
  apply?: boolean
}

export interface RestoreVaultResult {
  mode: 'dry-run' | 'apply'
  found: boolean
  receipt?: VaultReceipt
  targetBranch?: string
  restored: boolean
  message: string
}

const DEFAULT_CACHE_DIR_NAMES = [
  'node_modules',
  '.next',
  'target',
  'dist',
  '.venv',
  '.pytest_cache',
  '.turbo',
]

const PROTECTED_BRANCH_PREFIXES = ['release/', 'prod']
const PROTECTED_BRANCH_EXACT = new Set(['main', 'master', 'develop', 'dev'])

function runGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): string {
  return execFileSync('git', ['--no-optional-locks', ...args], {
    cwd,
    env: env ?? process.env,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function tryGit(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
): { ok: boolean; stdout: string } {
  try {
    const stdout = runGit(cwd, args, env)
    return { ok: true, stdout }
  } catch {
    return { ok: false, stdout: '' }
  }
}

export function detectBaseBranch(repoDir: string, explicitBase?: string): string {
  if (explicitBase && explicitBase.trim()) return explicitBase.trim()
  const symbolic = tryGit(repoDir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
  if (symbolic.ok && symbolic.stdout.trim()) {
    return symbolic.stdout.trim().replace(/^origin\//, '')
  }
  for (const candidate of ['main', 'master', 'develop']) {
    if (tryGit(repoDir, ['rev-parse', '--verify', `refs/heads/${candidate}`]).ok) {
      return candidate
    }
  }
  const current = tryGit(repoDir, ['branch', '--show-current'])
  return current.stdout.trim() || 'HEAD'
}

function isProtectedBranchName(
  branch: string | null,
  baseBranch: string,
  currentHeadBranch: string | null,
  extraProtected: string[] = [],
): boolean {
  if (!branch) return false
  if (branch === baseBranch || branch === currentHeadBranch) return true
  if (PROTECTED_BRANCH_EXACT.has(branch)) return true
  if (extraProtected.includes(branch)) return true
  return PROTECTED_BRANCH_PREFIXES.some(prefix => branch.startsWith(prefix))
}

/**
 * Zero-Write 3-Step Merge Waterfall:
 * 1) git merge-base --is-ancestor -> merged
 * 2) git cherry -> cherry_merged
 * 3) Isolated temp GIT_OBJECT_DIRECTORY virtual squash-merge probe -> squash_merged
 */
export function probeBranchMergeStatus(
  repoDir: string,
  branchOrRef: string,
  baseBranch?: string,
): BranchMergeStatus {
  const absRepo = resolve(repoDir)
  const base = detectBaseBranch(absRepo, baseBranch)
  if (!branchOrRef || branchOrRef === base) return 'unmerged'

  const verifyRef = tryGit(absRepo, ['rev-parse', '--verify', branchOrRef])
  if (!verifyRef.ok) return 'unknown'
  const branchSha = verifyRef.stdout.trim()

  const verifyBase = tryGit(absRepo, ['rev-parse', '--verify', base])
  if (!verifyBase.ok) return 'unknown'

  // Step 1: Standard ancestry check
  if (tryGit(absRepo, ['merge-base', '--is-ancestor', branchSha, base]).ok) {
    return 'merged'
  }

  // Step 2: Patch-id cherry check (handles rebases & cherry-picks)
  const cherry = tryGit(absRepo, ['cherry', base, branchSha])
  if (cherry.ok) {
    const lines = cherry.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    if (lines.length > 0 && lines.every(l => l.startsWith('-'))) {
      return 'cherry_merged'
    }
  }

  // Step 3: Isolated virtual squash-merge probe (writes zero objects to real .git/objects)
  const mergeBaseRes = tryGit(absRepo, ['merge-base', base, branchSha])
  const treeRes = tryGit(absRepo, ['rev-parse', `${branchSha}^{tree}`])
  const objDirRes = tryGit(absRepo, ['rev-parse', '--git-path', 'objects'])
  if (!mergeBaseRes.ok || !treeRes.ok || !objDirRes.ok) {
    return 'unmerged'
  }

  const mergeBase = mergeBaseRes.stdout.trim()
  const branchTree = treeRes.stdout.trim()
  const rawObjPath = objDirRes.stdout.trim()
  const realObjectsDir = isAbsolute(rawObjPath) ? rawObjPath : resolve(absRepo, rawObjPath)
  const tmpObjDir = mkdtempSync(join(tmpdir(), 'scale-squash-probe-'))

  try {
    const isolatedEnv: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_OBJECT_DIRECTORY: tmpObjDir,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: realObjectsDir,
    }
    const virtualCommitRes = tryGit(
      absRepo,
      ['commit-tree', branchTree, '-p', mergeBase, '-m', 'scale-squash-probe'],
      isolatedEnv,
    )
    if (!virtualCommitRes.ok || !virtualCommitRes.stdout.trim()) {
      return 'unmerged'
    }
    const virtualCommit = virtualCommitRes.stdout.trim()
    const squashCherry = tryGit(absRepo, ['cherry', base, virtualCommit], isolatedEnv)
    if (squashCherry.ok) {
      const lines = squashCherry.stdout.split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      if (lines.length > 0 && lines.every(l => l.startsWith('-'))) {
        return 'squash_merged'
      }
    }
  } finally {
    rmSync(tmpObjDir, { recursive: true, force: true })
  }

  return 'unmerged'
}

interface RawWorktreeRecord {
  path: string
  head: string
  branch: string | null
  locked: boolean
  prunable: boolean
}

function parseWorktreeList(repoDir: string): RawWorktreeRecord[] {
  const res = tryGit(repoDir, ['worktree', 'list', '--porcelain'])
  if (!res.ok) return []

  const records: RawWorktreeRecord[] = []
  let current: Partial<RawWorktreeRecord> = {}

  const pushCurrent = () => {
    if (!current.path) return
    records.push({
      path: current.path,
      head: current.head ?? '',
      branch: current.branch ?? null,
      locked: Boolean(current.locked),
      prunable: Boolean(current.prunable),
    })
    current = {}
  }

  for (const line of res.stdout.split(/\r?\n/)) {
    if (!line.trim()) {
      pushCurrent()
      continue
    }
    if (line.startsWith('worktree ')) {
      current.path = line.slice('worktree '.length).trim()
    } else if (line.startsWith('HEAD ')) {
      current.head = line.slice('HEAD '.length).trim()
    } else if (line.startsWith('branch ')) {
      const ref = line.slice('branch '.length).trim()
      current.branch = ref.replace(/^refs\/heads\//, '')
    } else if (line === 'detached') {
      current.branch = null
    } else if (line === 'locked' || line.startsWith('locked ')) {
      current.locked = true
    } else if (line === 'prunable' || line.startsWith('prunable ')) {
      current.prunable = true
    }
  }
  pushCurrent()
  return records
}

function getWorktreeAgeHours(worktreePath: string, headSha: string, repoDir: string): number {
  const commitTsRes = headSha
    ? tryGit(repoDir, ['show', '-s', '--format=%ct', headSha])
    : { ok: false, stdout: '' }
  const commitSec = Number.parseInt(commitTsRes.stdout.trim(), 10)
  let mtimeMs = Date.now()
  try {
    mtimeMs = statSync(worktreePath).mtimeMs
  } catch {
    // keep now
  }
  const latestMs = Number.isFinite(commitSec) ? Math.max(mtimeMs, commitSec * 1000) : mtimeMs
  return Math.max(0, (Date.now() - latestMs) / 3_600_000)
}

function hasIndexLock(worktreePath: string): boolean {
  const gitDirRes = tryGit(worktreePath, ['rev-parse', '--git-dir'])
  if (!gitDirRes.ok || !gitDirRes.stdout.trim()) return false
  const gitDir = isAbsolute(gitDirRes.stdout.trim())
    ? gitDirRes.stdout.trim()
    : resolve(worktreePath, gitDirRes.stdout.trim())
  return existsSync(join(gitDir, 'index.lock'))
}

function measureDirectoryBytes(dirPath: string): number {
  let total = 0
  let entries: string[] = []
  try {
    entries = readdirSync(dirPath)
  } catch {
    return 0
  }
  for (const name of entries) {
    const child = join(dirPath, name)
    try {
      const st = lstatSync(child)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) total += measureDirectoryBytes(child)
      else if (st.isFile()) total += st.size
    } catch {
      // ignore unreadable entry
    }
  }
  return total
}

function findSlimmableCachesForWorktree(
  worktreePath: string,
  cacheNames: string[] = DEFAULT_CACHE_DIR_NAMES,
): SlimmableCacheCandidate[] {
  if (!existsSync(worktreePath)) return []
  const candidates: SlimmableCacheCandidate[] = []
  const cacheSet = new Set(cacheNames)

  const walk = (dir: string, depth: number) => {
    if (depth > 3) return
    let entries: string[] = []
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries) {
      if (name === '.git') continue
      const full = join(dir, name)
      let st
      try {
        st = lstatSync(full)
      } catch {
        continue
      }
      if (st.isSymbolicLink() || !st.isDirectory()) continue

      if (cacheSet.has(name)) {
        const rel = relative(worktreePath, full).replace(/\\/g, '/')
        // Safety invariant: never slim directories containing git-tracked files
        const tracked = tryGit(worktreePath, ['ls-files', '--', rel])
        if (tracked.ok && tracked.stdout.trim().length > 0) continue
        candidates.push({
          worktreePath: worktreePath.replace(/\\/g, '/'),
          relativeDir: rel,
          absoluteDir: full.replace(/\\/g, '/'),
          bytes: measureDirectoryBytes(full),
        })
        continue
      }
      walk(full, depth + 1)
    }
  }

  walk(worktreePath, 0)
  return candidates
}

export function scanWorktreeHygiene(options: HygieneScanOptions = {}): WorktreeHygieneReport {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const baseBranch = detectBaseBranch(repoDir, options.baseBranch)
  const graceHours = options.graceHours ?? 24
  const extraProtected = options.extraProtectedBranches ?? []

  const topLevelRes = tryGit(repoDir, ['rev-parse', '--show-toplevel'])
  const mainRoot = resolve(topLevelRes.stdout.trim() || repoDir).replace(/\\/g, '/')
  const currentHeadBranch = tryGit(repoDir, ['branch', '--show-current']).stdout.trim() || null

  const rawWorktrees = parseWorktreeList(repoDir)
  const worktrees: WorktreeEntry[] = []
  const branchToWorktree = new Set<string>()
  const slimmableCaches: SlimmableCacheCandidate[] = []

  for (const wt of rawWorktrees) {
    const normalizedPath = resolve(wt.path).replace(/\\/g, '/')
    const isMain = normalizedPath.toLowerCase() === mainRoot.toLowerCase()
    if (wt.branch) branchToWorktree.add(wt.branch)

    const statusRes = existsSync(wt.path)
      ? tryGit(wt.path, ['status', '--porcelain=v1'])
      : { ok: false, stdout: '' }
    const clean = statusRes.ok ? statusRes.stdout.trim().length === 0 : null
    const ageHours = getWorktreeAgeHours(wt.path, wt.head, repoDir)
    const refToProbe = wt.branch ?? wt.head
    const mergeStatus = isMain
      ? 'unmerged'
      : probeBranchMergeStatus(repoDir, refToProbe, baseBranch)

    const cacheDirs = isMain ? [] : findSlimmableCachesForWorktree(wt.path)
    slimmableCaches.push(...cacheDirs)

    const reasons: string[] = []
    let tier: HygieneTier = 2

    const hasKeepMarker = existsSync(join(wt.path, '.scale-keep')) || existsSync(join(wt.path, '.delivery'))
    const lockActive = wt.locked || hasIndexLock(wt.path)
    const protectedBranch = isProtectedBranchName(wt.branch, baseBranch, currentHeadBranch, extraProtected)

    if (isMain || protectedBranch || lockActive || hasKeepMarker || clean === null || ageHours < graceHours) {
      tier = 3
      if (isMain) reasons.push('main-checkout')
      if (protectedBranch) reasons.push(`protected-branch:${wt.branch}`)
      if (lockActive) reasons.push('locked-or-index-lock')
      if (hasKeepMarker) reasons.push('keep-or-delivery-marker')
      if (clean === null) reasons.push('unknown-git-status')
      if (!isMain && ageHours < graceHours) reasons.push(`within-grace-period(${ageHours.toFixed(1)}h<${graceHours}h)`)
    } else if (
      clean === true &&
      (mergeStatus === 'merged' || mergeStatus === 'cherry_merged' || mergeStatus === 'squash_merged')
    ) {
      tier = 0
      reasons.push(`clean-${mergeStatus}`)
    } else if (cacheDirs.length > 0) {
      tier = 1
      reasons.push(`slimmable-caches:${cacheDirs.length}`)
    } else {
      tier = 2
      if (!clean) reasons.push('dirty-worktree')
      if (mergeStatus === 'unmerged') reasons.push('unmerged-commits')
    }

    worktrees.push({
      path: normalizedPath,
      head: wt.head,
      branch: wt.branch,
      isMain,
      locked: wt.locked,
      prunable: wt.prunable,
      clean,
      ageHours: Number(ageHours.toFixed(2)),
      mergeStatus,
      tier,
      reasons,
      cacheDirs,
    })
  }

  const refsRes = tryGit(repoDir, ['for-each-ref', '--format=%(refname:short)\t%(objectname)\t%(committerdate:unix)', 'refs/heads'])
  const branches: BranchHygieneEntry[] = []

  if (refsRes.ok) {
    for (const line of refsRes.stdout.split(/\r?\n/)) {
      if (!line.trim()) continue
      const [branch, sha, tsRaw] = line.split('\t')
      if (!branch || !sha) continue
      const ts = Number.parseInt(tsRaw ?? '0', 10)
      const ageHours = Number.isFinite(ts) && ts > 0 ? Math.max(0, (Date.now() - ts * 1000) / 3_600_000) : 0
      const hasWorktree = branchToWorktree.has(branch)
      const protectedBranch = isProtectedBranchName(branch, baseBranch, currentHeadBranch, extraProtected)
      const mergeStatus = protectedBranch ? 'unmerged' : probeBranchMergeStatus(repoDir, branch, baseBranch)

      const reasons: string[] = []
      let tier: HygieneTier = 2
      if (protectedBranch || hasWorktree || ageHours < graceHours) {
        tier = 3
        if (protectedBranch) reasons.push(`protected-branch:${branch}`)
        if (hasWorktree) reasons.push('attached-to-worktree')
        if (ageHours < graceHours) reasons.push(`within-grace-period(${ageHours.toFixed(1)}h<${graceHours}h)`)
      } else if (mergeStatus === 'merged' || mergeStatus === 'cherry_merged' || mergeStatus === 'squash_merged') {
        tier = 0
        reasons.push(`branch-${mergeStatus}`)
      } else {
        tier = 2
        reasons.push('unmerged-branch')
      }

      branches.push({
        branch,
        sha,
        ageHours: Number(ageHours.toFixed(2)),
        mergeStatus,
        hasWorktree,
        tier,
        reasons,
      })
    }
  }

  const summary = {
    tier0Worktrees: worktrees.filter(w => w.tier === 0).length,
    tier0Branches: branches.filter(b => b.tier === 0).length,
    tier1CacheBytes: slimmableCaches.reduce((sum, c) => sum + c.bytes, 0),
    tier2Review: worktrees.filter(w => w.tier === 2).length + branches.filter(b => b.tier === 2).length,
    tier3Protected: worktrees.filter(w => w.tier === 3).length + branches.filter(b => b.tier === 3).length,
  }

  return {
    generatedAt: new Date().toISOString(),
    repoDir: repoDir.replace(/\\/g, '/'),
    baseBranch,
    graceHours,
    worktrees,
    branches,
    slimmableCaches,
    summary,
  }
}

function getVaultPaths(repoDir: string, scaleDir?: string): { vaultRoot: string; receiptsPath: string } {
  const baseScale = scaleDir
    ? (isAbsolute(scaleDir) ? scaleDir : resolve(repoDir, scaleDir))
    : resolve(repoDir, process.env.SCALE_DIR ?? '.scale')
  const vaultRoot = join(baseScale, 'vault')
  return { vaultRoot, receiptsPath: join(vaultRoot, 'receipts.jsonl') }
}

function collectUntrackedFiles(worktreePath: string): string[] {
  const res = tryGit(worktreePath, ['ls-files', '--others', '--exclude-standard'])
  if (!res.ok) return []
  return res.stdout
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean)
    .filter(rel => !DEFAULT_CACHE_DIR_NAMES.some(cache => rel.startsWith(`${cache}/`) || rel === cache))
}

export function createVaultBackup(options: {
  repoDir: string
  scaleDir?: string
  branch: string | null
  worktreePath: string | null
  headSha: string
  mergeStatus: BranchMergeStatus
}): VaultReceipt {
  const repoDir = resolve(options.repoDir)
  const { vaultRoot, receiptsPath } = getVaultPaths(repoDir, options.scaleDir)
  const id = `VAULT-${new Date().toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`
  const entryDir = join(vaultRoot, id)
  mkdirSync(entryDir, { recursive: true })

  const bundlePath = join(entryDir, 'backup.bundle')
  const bundleSourceDir = options.worktreePath && existsSync(options.worktreePath) ? options.worktreePath : repoDir
  const bundleRef = options.branch ? `refs/heads/${options.branch}` : 'HEAD'

  runGit(bundleSourceDir, ['bundle', 'create', bundlePath, bundleRef])
  runGit(bundleSourceDir, ['bundle', 'verify', bundlePath])

  let patchPath: string | undefined
  let untrackedManifestPath: string | undefined

  if (options.worktreePath && existsSync(options.worktreePath)) {
    const diffRes = tryGit(options.worktreePath, ['diff', 'HEAD'])
    if (diffRes.ok && diffRes.stdout.trim().length > 0) {
      patchPath = join(entryDir, 'working-tree.patch')
      writeFileSync(patchPath, diffRes.stdout, 'utf-8')
    }
    const untracked = collectUntrackedFiles(options.worktreePath)
    if (untracked.length > 0) {
      const untrackedDir = join(entryDir, 'untracked')
      mkdirSync(untrackedDir, { recursive: true })
      const backedUp: string[] = []
      for (const rel of untracked) {
        const src = join(options.worktreePath, rel)
        try {
          if (lstatSync(src).isSymbolicLink()) continue
          const dst = join(untrackedDir, rel)
          mkdirSync(dirname(dst), { recursive: true })
          copyFileSync(src, dst)
          backedUp.push(rel)
        } catch {
          // skip unreadable untracked item
        }
      }
      if (backedUp.length > 0) {
        untrackedManifestPath = join(entryDir, 'untracked-files.json')
        writeFileSync(untrackedManifestPath, JSON.stringify(backedUp, null, 2), 'utf-8')
      }
    }
  }

  const bundleBytes = readFileSync(bundlePath)
  const digest = createHash('sha256').update(bundleBytes).digest('hex')

  const receipt: VaultReceipt = {
    id,
    createdAt: new Date().toISOString(),
    repoDir: repoDir.replace(/\\/g, '/'),
    branch: options.branch,
    worktreePath: options.worktreePath ? options.worktreePath.replace(/\\/g, '/') : null,
    headSha: options.headSha,
    mergeStatus: options.mergeStatus,
    bundlePath: bundlePath.replace(/\\/g, '/'),
    bundleRef,
    ...(patchPath ? { patchPath: patchPath.replace(/\\/g, '/') } : {}),
    ...(untrackedManifestPath ? { untrackedManifestPath: untrackedManifestPath.replace(/\\/g, '/') } : {}),
    sha256: digest,
  }

  appendFileSync(receiptsPath, JSON.stringify(receipt) + '\n', 'utf-8')
  return receipt
}

export function listVaultReceipts(repoDir: string, scaleDir?: string): VaultReceipt[] {
  const { receiptsPath } = getVaultPaths(resolve(repoDir), scaleDir)
  if (!existsSync(receiptsPath)) return []
  const raw = readFileSync(receiptsPath, 'utf-8')
  const receipts: VaultReceipt[] = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      receipts.push(JSON.parse(trimmed) as VaultReceipt)
    } catch {
      // skip malformed line
    }
  }
  return receipts.reverse()
}

export function restoreVaultReceipt(
  receiptId: string,
  options: RestoreVaultOptions = {},
): RestoreVaultResult {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const receipt = listVaultReceipts(repoDir, options.scaleDir).find(r => r.id === receiptId)
  if (!receipt) {
    return {
      mode: options.apply ? 'apply' : 'dry-run',
      found: false,
      restored: false,
      message: `Vault receipt not found: ${receiptId}`,
    }
  }

  if (!existsSync(receipt.bundlePath)) {
    return {
      mode: options.apply ? 'apply' : 'dry-run',
      found: true,
      receipt,
      restored: false,
      message: `Vault bundle missing on disk: ${receipt.bundlePath}`,
    }
  }

  const targetBranch = options.branchName ?? receipt.branch ?? `restored/${receipt.id.toLowerCase()}`
  if (!options.apply) {
    return {
      mode: 'dry-run',
      found: true,
      receipt,
      targetBranch,
      restored: false,
      message: `Dry-run: would verify ${receipt.bundlePath} and restore branch "${targetBranch}" (${receipt.headSha}). Pass --apply to execute.`,
    }
  }

  runGit(repoDir, ['bundle', 'verify', receipt.bundlePath])
  runGit(repoDir, ['fetch', receipt.bundlePath, `${receipt.bundleRef}:refs/heads/${targetBranch}`])

  return {
    mode: 'apply',
    found: true,
    receipt,
    targetBranch,
    restored: true,
    message: `Restored branch "${targetBranch}" from vault receipt ${receipt.id}.`,
  }
}

export function cleanTier0Worktrees(options: CleanTier0Options = {}): CleanTier0Result {
  const report = scanWorktreeHygiene(options)
  const apply = options.apply === true
  const actions: CleanTier0Action[] = []
  let removedCount = 0
  let vaultedCount = 0

  for (const wt of report.worktrees) {
    if (wt.tier !== 0) continue
    const needsVault = wt.mergeStatus !== 'merged' || wt.clean === false
    let vaultReceiptId: string | undefined

    if (!apply) {
      actions.push({
        kind: 'worktree',
        target: wt.path,
        branch: wt.branch,
        mergeStatus: wt.mergeStatus,
        removed: false,
      })
      continue
    }

    try {
      if (needsVault) {
        const receipt = createVaultBackup({
          repoDir: report.repoDir,
          scaleDir: options.scaleDir,
          branch: wt.branch,
          worktreePath: wt.path,
          headSha: wt.head,
          mergeStatus: wt.mergeStatus,
        })
        vaultReceiptId = receipt.id
        vaultedCount += 1
      }
      runGit(report.repoDir, ['worktree', 'remove', wt.path])
      removedCount += 1
      if (wt.branch) {
        tryGit(report.repoDir, ['branch', '-D', wt.branch])
      }
      actions.push({
        kind: 'worktree',
        target: wt.path,
        branch: wt.branch,
        mergeStatus: wt.mergeStatus,
        vaultReceiptId,
        removed: true,
      })
    } catch (error) {
      actions.push({
        kind: 'worktree',
        target: wt.path,
        branch: wt.branch,
        mergeStatus: wt.mergeStatus,
        vaultReceiptId,
        removed: false,
        skippedReason: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const removedBranches = new Set(actions.filter(a => a.removed && a.branch).map(a => a.branch!))
  for (const b of report.branches) {
    if (b.tier !== 0 || removedBranches.has(b.branch)) continue
    const needsVault = b.mergeStatus !== 'merged'
    let vaultReceiptId: string | undefined

    if (!apply) {
      actions.push({
        kind: 'branch',
        target: b.branch,
        branch: b.branch,
        mergeStatus: b.mergeStatus,
        removed: false,
      })
      continue
    }

    try {
      if (needsVault) {
        const receipt = createVaultBackup({
          repoDir: report.repoDir,
          scaleDir: options.scaleDir,
          branch: b.branch,
          worktreePath: null,
          headSha: b.sha,
          mergeStatus: b.mergeStatus,
        })
        vaultReceiptId = receipt.id
        vaultedCount += 1
      }
      runGit(report.repoDir, ['branch', needsVault ? '-D' : '-d', b.branch])
      removedCount += 1
      actions.push({
        kind: 'branch',
        target: b.branch,
        branch: b.branch,
        mergeStatus: b.mergeStatus,
        vaultReceiptId,
        removed: true,
      })
    } catch (error) {
      actions.push({
        kind: 'branch',
        target: b.branch,
        branch: b.branch,
        mergeStatus: b.mergeStatus,
        vaultReceiptId,
        removed: false,
        skippedReason: error instanceof Error ? error.message : String(error),
      })
    }
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    repoDir: report.repoDir,
    baseBranch: report.baseBranch,
    actions,
    removedCount,
    vaultedCount,
  }
}

export function slimWorktreeCaches(options: SlimCachesOptions = {}): SlimCachesResult {
  const repoDir = resolve(options.repoDir ?? process.cwd())
  const cacheNames = options.cacheNames ?? DEFAULT_CACHE_DIR_NAMES
  const worktrees = parseWorktreeList(repoDir)
  const topLevelRes = tryGit(repoDir, ['rev-parse', '--show-toplevel'])
  const mainRoot = resolve(topLevelRes.stdout.trim() || repoDir).replace(/\\/g, '/').toLowerCase()

  const candidates: SlimmableCacheCandidate[] = []
  for (const wt of worktrees) {
    const norm = resolve(wt.path).replace(/\\/g, '/').toLowerCase()
    if (!options.includeMain && norm === mainRoot) continue
    candidates.push(...findSlimmableCachesForWorktree(wt.path, cacheNames))
  }

  const apply = options.apply === true
  let reclaimedBytes = 0
  let removedCount = 0

  if (apply) {
    for (const candidate of candidates) {
      try {
        const st = lstatSync(candidate.absoluteDir)
        if (st.isSymbolicLink()) continue
        rmSync(candidate.absoluteDir, { recursive: true, force: true })
        reclaimedBytes += candidate.bytes
        removedCount += 1
      } catch {
        // leave unremovable directory untouched
      }
    }
  } else {
    reclaimedBytes = candidates.reduce((sum, c) => sum + c.bytes, 0)
  }

  return {
    mode: apply ? 'apply' : 'dry-run',
    repoDir: repoDir.replace(/\\/g, '/'),
    candidates,
    reclaimedBytes,
    removedCount,
  }
}
