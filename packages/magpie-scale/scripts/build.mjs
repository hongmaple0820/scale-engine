#!/usr/bin/env node
// Build @hongmaple0820/magpie-scale standalone npm plugin package.

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_DIR = resolve(__dirname, '..')
const REPO_ROOT = resolve(PKG_DIR, '../..')
const DIST_DIR = join(PKG_DIR, 'dist')

async function main() {
  const manifestDist = join(REPO_ROOT, 'dist', 'adapters', 'AgentPluginManifest.js')
  if (!existsSync(manifestDist)) {
    throw new Error(`Root build artifacts missing (${manifestDist}); run "npm run build" in repository root first.`)
  }
  const { scaffoldMagpieLibraryPluginBundle } = await import(`file:///${manifestDist.replace(/\\/g, '/')}`)
  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8'))
  const rootVersion = String(rootPkg.version ?? '0.59.0')

  rmSync(DIST_DIR, { recursive: true, force: true })
  mkdirSync(DIST_DIR, { recursive: true })

  scaffoldMagpieLibraryPluginBundle(DIST_DIR, {
    packageRoot: REPO_ROOT,
    version: rootVersion,
    portable: true,
    runtimeMode: 'shared',
    includeMarketplace: true,
    skillsSourceDir: join(REPO_ROOT, 'standards', 'skills'),
  })

  const licenseSrc = join(REPO_ROOT, 'LICENSE')
  if (existsSync(licenseSrc)) {
    copyFileSync(licenseSrc, join(PKG_DIR, 'LICENSE'))
  }

  for (const entry of ['bin/scale-mcp.mjs', 'bin/scale-gate.mjs']) {
    const target = join(DIST_DIR, entry)
    if (existsSync(target)) {
      execFileSync(process.execPath, ['--check', target], { stdio: 'inherit' })
    }
  }
  process.stdout.write(`[magpie-scale] built package dist -> ${DIST_DIR}\n`)
}

main().catch((err) => {
  process.stderr.write(`[magpie-scale] ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
