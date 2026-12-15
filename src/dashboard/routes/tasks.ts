import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DashboardRouteContext } from './types.js'

const execFileAsync = promisify(execFile)

async function runGitAsync(args: string[], cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, { cwd, maxBuffer: 1024 * 1024 })
    return stdout
  } catch {
    return ''
  }
}

export function registerTaskReviewRoutes(ctx: DashboardRouteContext): void {
  const { app } = ctx

  app.get('/api/git/diff', async (c) => {
    const cwd = ctx.getProjectDir()
    const [branch, statusRaw, statRaw, diffRaw] = await Promise.all([
      runGitAsync(['rev-parse', '--abbrev-ref', 'HEAD'], cwd),
      runGitAsync(['status', '--short'], cwd),
      runGitAsync(['diff', '--stat'], cwd),
      runGitAsync(['diff', '--unified=3'], cwd),
    ])
    const changedFiles = statusRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
    return c.json({
      ok: true,
      branch: branch.trim() || 'unknown',
      changedCount: changedFiles.length,
      changedFiles: changedFiles.slice(0, 60),
      diffStat: statRaw,
      diffPreview: diffRaw.slice(0, 24_000),
      truncated: diffRaw.length > 24_000,
    })
  })

  app.get('/api/reviews/summary', (c) => {
    const reviewsDir = join(ctx.getScaleDir(), 'reviews')
    const reviews: unknown[] = []
    if (existsSync(reviewsDir)) {
      for (const file of readdirSync(reviewsDir)) {
        if (!file.endsWith('.json')) continue
        try {
          reviews.push({
            file,
            ...JSON.parse(readFileSync(join(reviewsDir, file), 'utf-8')) as Record<string, unknown>,
          })
        } catch {
          // ignore malformed review json
        }
      }
    }
    return c.json({
      ok: true,
      total: reviews.length,
      reviews: reviews.slice(0, 30),
    })
  })

  app.get('/api/ship/checklist', async (c) => {
    const cwd = ctx.getProjectDir()
    const statusRaw = await runGitAsync(['status', '--short'], cwd)
    const dirtyCount = statusRaw.split(/\r?\n/).map(s => s.trim()).filter(Boolean).length
    const hasDist = existsSync(join(cwd, 'dist', 'api', 'cli.js'))
    const hasSpa = existsSync(join(cwd, 'dist', 'dashboard', 'spa', 'index.html'))
    const hasManifest = existsSync(join(cwd, 'dist', 'release-manifest.json'))

    return c.json({
      ok: true,
      checks: [
        { id: 'working-tree', label: 'Working tree clean', passed: dirtyCount === 0, detail: `${dirtyCount} uncommitted change(s)` },
        { id: 'dist-cli', label: 'CLI built (dist/api/cli.js)', passed: hasDist, detail: hasDist ? 'ready' : 'run npm run build' },
        { id: 'dist-spa', label: 'Dashboard SPA built', passed: hasSpa, detail: hasSpa ? 'ready' : 'run npm run build' },
        { id: 'release-manifest', label: 'Release manifest present', passed: hasManifest, detail: hasManifest ? 'ready' : 'run npm run build' },
      ],
    })
  })
}
