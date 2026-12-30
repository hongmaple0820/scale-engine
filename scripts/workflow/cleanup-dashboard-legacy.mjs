import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * Pre-build hygiene cleaner (Phase 2):
 * Runs BEFORE `tsc` in `npm run build` so deleted source modules (such as
 * `dist/orchestration/`, `dist/workflows/`, retired adapter shells, or legacy
 * Vue SPA assets) never accumulate as orphan build artifacts in `dist/` or
 * leak into `npm pack`.
 *
 * Separate release-archive staging directories (`platform-plugins`,
 * `release-bundles`) are preserved when present.
 */
const PRESERVED_DIST_ENTRIES = new Set([
  'platform-plugins',
  'release-bundles',
])

export function cleanStaleDistArtifacts(rootDir = resolve(import.meta.dirname, '..', '..')) {
  const removed = []
  const distDir = join(rootDir, 'dist')

  if (existsSync(distDir)) {
    for (const entry of readdirSync(distDir)) {
      if (PRESERVED_DIST_ENTRIES.has(entry)) continue
      const target = join(distDir, entry)
      rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      removed.push(`dist/${entry}`)
    }
  }

  // Also clean any leftover retired Vue SPA scratch build directory if recreated locally.
  const retiredWebTmp = join(rootDir, 'dashboard', 'web')
  if (existsSync(retiredWebTmp)) {
    rmSync(retiredWebTmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    removed.push('dashboard/web')
  }

  return { removed }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  cleanStaleDistArtifacts()
}
