#!/usr/bin/env node
// Build @hongmaple0820/opencode-scale standalone npm plugin package (portable offline fallback + zero path leak).

import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const PKG_DIR = resolve(__dirname, '..')
const REPO_ROOT = resolve(PKG_DIR, '../..')
const DIST_DIR = join(PKG_DIR, 'dist')
const LOCAL_PATH_RE = /[A-Za-z]:[\\/](?:project|Users|Program Files)\b/i

function copyDirRecursive(src, dest) {
  if (!existsSync(src)) return
  mkdirSync(dest, { recursive: true })
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const s = join(src, entry.name)
    const d = join(dest, entry.name)
    if (entry.isDirectory()) copyDirRecursive(s, d)
    else copyFileSync(s, d)
  }
}

async function main() {
  const manifestDist = join(REPO_ROOT, 'dist', 'adapters', 'AgentPluginManifest.js')
  if (!existsSync(manifestDist)) {
    throw new Error(`Root build artifacts missing (${manifestDist}); run "npm run build" in repository root first.`)
  }
  const { scaffoldOpenCodeShieldPlugin } = await import(`file:///${manifestDist.replace(/\\/g, '/')}`)

  rmSync(DIST_DIR, { recursive: true, force: true })
  mkdirSync(DIST_DIR, { recursive: true })

  scaffoldOpenCodeShieldPlugin(DIST_DIR, REPO_ROOT, { portable: true })
  copyDirRecursive(join(REPO_ROOT, 'standards', 'skills'), join(DIST_DIR, 'skills'))
  writeFileSync(
    join(DIST_DIR, 'index.mjs'),
    "export * from './scale-shield.mjs'\nexport { default } from './scale-shield.mjs'\n",
    'utf-8',
  )

  const licenseSrc = join(REPO_ROOT, 'LICENSE')
  if (existsSync(licenseSrc)) {
    copyFileSync(licenseSrc, join(PKG_DIR, 'LICENSE'))
  }

  for (const entry of ['index.mjs', 'scale-shield.mjs']) {
    const target = join(DIST_DIR, entry)
    if (existsSync(target)) {
      execFileSync(process.execPath, ['--check', target], { stdio: 'inherit' })
    }
  }

  const shieldCore = join(DIST_DIR, 'scale-shield-core.mjs')
  if (!existsSync(shieldCore)) {
    throw new Error(`Standalone OpenCode shield core missing: ${shieldCore}`)
  }
  const shieldText = readFileSync(join(DIST_DIR, 'scale-shield.mjs'), 'utf-8')
  const match = LOCAL_PATH_RE.exec(shieldText)
  if (match) {
    throw new Error(`Hardcoded local path leaked into scale-shield.mjs: ${match[0]}`)
  }

  process.stdout.write(`[opencode-scale] built portable package dist -> ${DIST_DIR}\n`)
}

main().catch((err) => {
  process.stderr.write(`[opencode-scale] ERROR: ${err instanceof Error ? err.message : String(err)}\n`)
  process.exit(1)
})
