import { describe, it, expect, afterEach } from 'vitest'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  cleanTier0Worktrees,
  listVaultReceipts,
  probeBranchMergeStatus,
  restoreVaultReceipt,
  scanWorktreeHygiene,
  slimWorktreeCaches,
} from '../../src/workflow/WorktreeHygiene.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function listGitObjectFiles(objectsDir: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(objectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    if (/^[0-9a-f]{2}$/.test(entry.name)) {
      for (const name of readdirSync(join(objectsDir, entry.name))) {
        if (/^[0-9a-f]{38}$/.test(name)) files.push(`${entry.name}/${name}`)
      }
    } else if (entry.name === 'pack') {
      for (const name of readdirSync(join(objectsDir, 'pack'))) {
        if (name.endsWith('.pack')) files.push(`pack/${name}`)
      }
    }
  }
  return files.sort()
}

function setupRepoWithSquashWorktree(): { repo: string; wtPath: string; scaleDir: string; featureSha: string } {
  const base = makeTempDir('scale-hygiene-')
  const repo = join(base, 'repo')
  const wtPath = join(base, 'wt-feat')
  const scaleDir = join(base, 'scale-state')
  mkdirSync(repo, { recursive: true })

  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['config', 'gc.auto', '0'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['config', 'maintenance.auto', 'false'], { cwd: repo, stdio: 'ignore' })
  writeFileSync(join(repo, 'index.ts'), 'export const v = 1\n')
  execFileSync('git', ['add', '.'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' })

  // Create feature branch in linked worktree with two commits
  execFileSync('git', ['worktree', 'add', '-b', 'feat/squash-me', wtPath], { cwd: repo, stdio: 'ignore' })
  writeFileSync(join(wtPath, 'feat.ts'), 'export const feat = 42\n')
  execFileSync('git', ['add', 'feat.ts'], { cwd: wtPath, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'feat part 1'], { cwd: wtPath, stdio: 'ignore' })
  writeFileSync(join(wtPath, 'feat.ts'), 'export const feat = 43\n')
  execFileSync('git', ['add', 'feat.ts'], { cwd: wtPath, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'feat part 2'], { cwd: wtPath, stdio: 'ignore' })
  const featureSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wtPath, encoding: 'utf-8' }).trim()

  // Squash-merge feat/squash-me into main
  execFileSync('git', ['merge', '--squash', 'feat/squash-me'], { cwd: repo, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'squash feat (#1)'], { cwd: repo, stdio: 'ignore' })

  return { repo, wtPath, scaleDir, featureSha }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true })
  }
})

describe('WorktreeHygiene (zero-write squash probe, Recovery Vault, cache slim)', () => {
  it('detects squash-merged branch with ZERO writes to real .git/objects', () => {
    const { repo } = setupRepoWithSquashWorktree()
    const objectsDir = join(repo, '.git', 'objects')
    const objectsBefore = listGitObjectFiles(objectsDir)

    const status = probeBranchMergeStatus(repo, 'feat/squash-me', 'main')
    const objectsAfter = listGitObjectFiles(objectsDir)

    expect(status).toBe('squash_merged')
    expect(objectsAfter).toEqual(objectsBefore)
  })

  it('protects Tier 3 worktrees (.scale-keep / grace period) and vaults + restores squash-merged cleanup', () => {
    const { repo, wtPath, scaleDir, featureSha } = setupRepoWithSquashWorktree()

    // With default 24h grace period, fresh worktree is protected as Tier 3
    const protectedScan = scanWorktreeHygiene({ repoDir: repo, baseBranch: 'main', graceHours: 24 })
    const wtProtected = protectedScan.worktrees.find(w => w.branch === 'feat/squash-me')
    expect(wtProtected?.tier).toBe(3)
    expect(wtProtected?.reasons.some(r => r.startsWith('within-grace-period'))).toBe(true)

    // With .scale-keep marker, stays Tier 3 even at graceHours: 0
    writeFileSync(join(wtPath, '.scale-keep'), 'active\n')
    const keepScan = scanWorktreeHygiene({ repoDir: repo, baseBranch: 'main', graceHours: 0 })
    expect(keepScan.worktrees.find(w => w.branch === 'feat/squash-me')?.tier).toBe(3)
    rmSync(join(wtPath, '.scale-keep'))

    // Now graceHours: 0 classifies clean squash-merged worktree as Tier 0
    const dryRun = cleanTier0Worktrees({ repoDir: repo, baseBranch: 'main', graceHours: 0, scaleDir, apply: false })
    expect(dryRun.mode).toBe('dry-run')
    expect(dryRun.actions.some(a => a.kind === 'worktree' && a.mergeStatus === 'squash_merged')).toBe(true)
    expect(existsSync(wtPath)).toBe(true)

    // Apply cleanup: vaults bundle, removes worktree & branch
    const applied = cleanTier0Worktrees({ repoDir: repo, baseBranch: 'main', graceHours: 0, scaleDir, apply: true })
    expect(applied.removedCount).toBeGreaterThanOrEqual(1)
    expect(applied.vaultedCount).toBeGreaterThanOrEqual(1)
    expect(existsSync(wtPath)).toBe(false)

    const receipts = listVaultReceipts(repo, scaleDir)
    expect(receipts.length).toBeGreaterThanOrEqual(1)
    const receipt = receipts[0]
    expect(receipt.headSha).toBe(featureSha)

    // Dry-run restore then apply restore
    const restorePreview = restoreVaultReceipt(receipt.id, { repoDir: repo, scaleDir, apply: false })
    expect(restorePreview.found).toBe(true)
    expect(restorePreview.restored).toBe(false)

    const restored = restoreVaultReceipt(receipt.id, {
      repoDir: repo,
      scaleDir,
      branchName: 'feat/restored-squash',
      apply: true,
    })
    expect(restored.restored).toBe(true)
    const restoredSha = execFileSync('git', ['rev-parse', 'refs/heads/feat/restored-squash'], {
      cwd: repo,
      encoding: 'utf-8',
    }).trim()
    expect(restoredSha).toBe(featureSha)
  })

  it('slims untracked cache dirs in linked worktrees while skipping git-tracked directories', () => {
    const { repo, wtPath } = setupRepoWithSquashWorktree()

    // Untracked node_modules cache in linked worktree -> slimmable
    const nmDir = join(wtPath, 'node_modules', 'pkg')
    mkdirSync(nmDir, { recursive: true })
    writeFileSync(join(nmDir, 'index.js'), 'x'.repeat(2048))

    // Tracked dist directory -> must NEVER be slimmed
    const trackedDist = join(wtPath, 'dist')
    mkdirSync(trackedDist, { recursive: true })
    writeFileSync(join(trackedDist, 'committed.js'), 'export const keep = true\n')
    execFileSync('git', ['add', 'dist/committed.js'], { cwd: wtPath, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'track dist'], { cwd: wtPath, stdio: 'ignore' })

    const preview = slimWorktreeCaches({ repoDir: repo, apply: false })
    expect(preview.candidates.some(c => c.relativeDir === 'node_modules')).toBe(true)
    expect(preview.candidates.some(c => c.relativeDir === 'dist')).toBe(false)
    expect(preview.reclaimedBytes).toBeGreaterThanOrEqual(2048)

    const applied = slimWorktreeCaches({ repoDir: repo, apply: true })
    expect(applied.removedCount).toBe(1)
    expect(existsSync(join(wtPath, 'node_modules'))).toBe(false)
    expect(existsSync(join(trackedDist, 'committed.js'))).toBe(true)
  })
})
