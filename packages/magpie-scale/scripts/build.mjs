#!/usr/bin/env node
// Build @hongmaple0820/magpie-scale standalone npm plugin package (portable offline fallback + zero path leak).

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_DIR = resolve(__dirname, '..')
const REPO_ROOT = resolve(PKG_DIR, '../..')
const DIST_DIR = join(PKG_DIR, 'dist')
const LOCAL_PATH_RE = /[A-Za-z]:[\\/](?:project|Users|Program Files)\b/i
const TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.txt', '.yml', '.yaml'])

function assertNoLocalPathLeaks(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      assertNoLocalPathLeaks(full)
      continue
    }
    if (!TEXT_EXTS.has(extname(entry.name).toLowerCase())) continue
    const text = readFileSync(full, 'utf-8')
    const match = LOCAL_PATH_RE.exec(text)
    if (match) {
      throw new Error(`Hardcoded local path leaked into ${full}: ${match[0]}`)
    }
  }
}

async function main() {
  const manifestDist = join(REPO_ROOT, 'dist', 'adapters', 'AgentPluginManifest.js')
  if (!existsSync(manifestDist)) {
    throw new Error(`Root build artifacts missing (${manifestDist}); run "npm run build" in repository root first.`)
  }
  const { scaffoldMagpieLibraryPluginBundle } = await import(`file:///${manifestDist.replace(/\\/g, '/')}`)
  const rootPkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf-8'))
  const rootVersion = String(rootPkg.version ?? '0.61.1')

  rmSync(DIST_DIR, { recursive: true, force: true })
  mkdirSync(DIST_DIR, { recursive: true })

  scaffoldMagpieLibraryPluginBundle(DIST_DIR, {
    packageRoot: REPO_ROOT,
    version: rootVersion,
    portable: true,
    runtimeMode: 'portable',
    includeMarketplace: true,
    skillsSourceDir: join(REPO_ROOT, 'standards', 'skills'),
  })

  const licenseSrc = join(REPO_ROOT, 'LICENSE')
  if (existsSync(licenseSrc)) {
    copyFileSync(licenseSrc, join(PKG_DIR, 'LICENSE'))
  }

  for (const entry of ['bin/scale-mcp.mjs', 'bin/scale-gate.mjs', 'bin/scale-shield-loader.mjs']) {
    const target = join(DIST_DIR, entry)
    if (existsSync(target)) {
      execFileSync(process.execPath, ['--check', target], { stdio: 'inherit' })
    }
  }

  const offlineMcp = join(DIST_DIR, 'bin', 'offline', 'scale-mcp.mjs')
  if (!existsSync(offlineMcp) || statSync(offlineMcp).size < 4096) {
    throw new Error(`Standalone offline runtime missing or too small: ${offlineMcp}`)
  }
  assertNoLocalPathLeaks(DIST_DIR)

  process.stdout.write(`[magpie-scale] built portable package dist -> ${DIST_DIR}\n`)
}

main().catch((err) => {
  process.stderr.write(`[magpie-scale] ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
