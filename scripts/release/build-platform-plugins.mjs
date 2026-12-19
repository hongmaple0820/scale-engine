#!/usr/bin/env node
// Build 10 standardized native platform plugin bundles under dist/plugins/<id>/
// (lightweight thin-shell shared-kernel bridges by default; `--zip` builds
// standalone portable offline archives under dist/release-bundles/ + SHA256SUMS.txt).

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import {
  scaffoldAntigravityPluginBundle,
  scaffoldClaudePluginBundle,
  scaffoldCodeBuddyPluginBundle,
  scaffoldCodexPluginBundle,
  scaffoldMagpieLibraryPluginBundle,
  scaffoldOpenCodeShieldPlugin,
  scaffoldOrcaPluginBundle,
  scaffoldZCodePluginBundle,
} from '../../dist/adapters/AgentPluginManifest.js'
import {
  loadStandardsBundle,
  renderAgentRuleContent,
  renderCustomRulesMarkdown,
} from '../../dist/standards/GlobalStandardsManager.js'
import { computeSha256Hex, createZipBuffer } from '../../dist/standards/OfflineArchive.js'
import { PLATFORM_PLUGIN_SPECS } from '../../dist/plugins/PluginRegistry.js'

const ROOT = process.cwd()
const OUT_ROOT = resolve(ROOT, 'dist', 'platform-plugins')
const RELEASE_DIR = resolve(ROOT, 'dist', 'release-bundles')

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

function collectZipEntries(baseDir, prefix = '') {
  const results = []
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    const full = join(baseDir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      results.push(...collectZipEntries(full, rel))
      continue
    }
    const mode = rel.endsWith('.sh') || rel.endsWith('.mjs') ? 0o755 : 0o644
    results.push({ name: rel, data: readFileSync(full), mode })
  }
  return results
}

function scaffoldOnePlatform(spec, destDir, opts) {
  rmSync(destDir, { recursive: true, force: true })
  mkdirSync(destDir, { recursive: true })

  const baseOpts = {
    packageRoot: ROOT,
    version: opts.version,
    portable: true,
    runtimeMode: opts.runtimeMode,
    skillsSourceDir: opts.skillsDir,
  }

  switch (spec.id) {
    case 'antigravity':
      scaffoldAntigravityPluginBundle(destDir, {
        ...baseOpts,
        ruleContent: opts.ruleContent,
        localRuleContent: opts.localRuleContent,
        modules: opts.modules,
      })
      break
    case 'zcode':
      scaffoldZCodePluginBundle(destDir, baseOpts)
      break
    case 'orca':
      scaffoldOrcaPluginBundle(destDir, baseOpts)
      break
    case 'claude-code':
      scaffoldClaudePluginBundle(destDir, { ...baseOpts, includeMarketplace: true })
      break
    case 'codex':
      scaffoldCodexPluginBundle(destDir, baseOpts)
      break
    case 'codebuddy':
    case 'workbuddy':
      scaffoldCodeBuddyPluginBundle(destDir, baseOpts)
      break
    case 'magpie':
      scaffoldMagpieLibraryPluginBundle(destDir, { ...baseOpts, includeMarketplace: true })
      writeFileSync(
        join(destDir, 'package.json'),
        JSON.stringify({
          name: '@hongmaple0820/magpie-scale',
          version: opts.version,
          description: 'SCALE Engine governance & MCP App tools plugin for Magpie (shared core kernel).',
          type: 'module',
          main: './bin/scale-mcp.mjs',
          license: 'SEE LICENSE IN LICENSE',
          keywords: ['magpie', 'magpie-plugin', 'scale-engine', 'governance'],
          magpie: {
            name: 'SCALE Engine',
            options: { scaleDir: '.scale' },
          },
        }, null, 2) + '\n',
        'utf-8',
      )
      break
    case 'opencode':
      scaffoldOpenCodeShieldPlugin(destDir, ROOT, { portable: true })
      copyDirRecursive(opts.skillsDir, join(destDir, 'skills'))
      writeFileSync(
        join(destDir, 'index.mjs'),
        "export * from './scale-shield.mjs'\nexport { default } from './scale-shield.mjs'\n",
        'utf-8',
      )
      writeFileSync(
        join(destDir, 'package.json'),
        JSON.stringify({
          name: '@hongmaple0820/opencode-scale',
          version: opts.version,
          description: 'SCALE Engine Shield & workflow governance plugin for OpenCode (shared core kernel).',
          type: 'module',
          main: './index.mjs',
          exports: { '.': './index.mjs', './package.json': './package.json' },
          files: ['index.mjs', 'scale-shield.mjs', 'scale-shield-core.mjs', 'skills', 'README.md', 'LICENSE'],
          license: 'SEE LICENSE IN LICENSE',
          keywords: ['opencode', 'opencode-plugin', 'scale-engine', 'shield'],
        }, null, 2) + '\n',
        'utf-8',
      )
      writeFileSync(
        join(destDir, 'README.md'),
        `# @hongmaple0820/opencode-scale (v${opts.version})\n\nShared-kernel SCALE Shield & skills plugin for OpenCode.\n`,
        'utf-8',
      )
      break
    case 'dsh': {
      const localDsh = resolve(ROOT, 'packages', 'dsh-scale')
      for (const rel of ['cordis.patch.yml', 'README.md']) {
        const src = join(localDsh, rel)
        if (existsSync(src)) copyFileSync(src, join(destDir, rel))
      }
      if (existsSync(join(localDsh, 'lib'))) {
        copyDirRecursive(join(localDsh, 'lib'), join(destDir, 'lib'))
      }
      const dshPkgPath = join(localDsh, 'package.json')
      const dshPkg = existsSync(dshPkgPath)
        ? JSON.parse(readFileSync(dshPkgPath, 'utf-8'))
        : { name: '@hongmaple0820/dsh-scale' }
      dshPkg.version = opts.version
      writeFileSync(join(destDir, 'package.json'), JSON.stringify(dshPkg, null, 2) + '\n', 'utf-8')
      break
    }
  }

  const licenseSrc = resolve(ROOT, 'LICENSE')
  if (existsSync(licenseSrc) && !existsSync(join(destDir, 'LICENSE'))) {
    copyFileSync(licenseSrc, join(destDir, 'LICENSE'))
  }
}

function main() {
  const withZip = process.argv.includes('--zip')
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'))
  const version = String(pkg.version ?? '0.60.0')

  const bundle = loadStandardsBundle({ packageRoot: ROOT })
  const opts = {
    version,
    runtimeMode: 'shared',
    skillsDir: resolve(ROOT, 'standards', 'skills'),
    ruleContent: renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: true }),
    localRuleContent: renderCustomRulesMarkdown(bundle, true),
    modules: bundle.modules.map(m => ({ fileName: m.fileName, content: m.content })),
  }

  rmSync(OUT_ROOT, { recursive: true, force: true })
  mkdirSync(OUT_ROOT, { recursive: true })

  for (const spec of PLATFORM_PLUGIN_SPECS) {
    scaffoldOnePlatform(spec, join(OUT_ROOT, spec.bundleDirName), opts)
  }
  process.stdout.write(`[platform-plugins] built ${PLATFORM_PLUGIN_SPECS.length} shared-kernel plugin bundles under ${OUT_ROOT}\n`)

  if (!withZip) return

  mkdirSync(RELEASE_DIR, { recursive: true })
  const stageRoot = resolve(RELEASE_DIR, '.platform-zip-staging')
  rmSync(stageRoot, { recursive: true, force: true })
  mkdirSync(stageRoot, { recursive: true })

  const portableOpts = { ...opts, runtimeMode: 'portable' }
  const produced = []
  try {
    for (const spec of PLATFORM_PLUGIN_SPECS) {
      const stageDir = join(stageRoot, spec.bundleDirName)
      scaffoldOnePlatform(spec, stageDir, portableOpts)
      const entries = collectZipEntries(stageDir)
      const zipBuf = createZipBuffer(entries)
      const zipName = `${spec.assetPrefix}-v${version}.zip`
      const zipPath = join(RELEASE_DIR, zipName)
      writeFileSync(zipPath, zipBuf)
      produced.push({
        name: zipName,
        path: zipPath,
        kb: Math.round(statSync(zipPath).size / 1024),
        sha256: computeSha256Hex(zipBuf),
      })
    }
  } finally {
    rmSync(stageRoot, { recursive: true, force: true })
  }

  const allSums = readdirSync(RELEASE_DIR)
    .filter(name => name.endsWith('.zip') || name.endsWith('.tgz'))
    .sort()
    .map(name => `${computeSha256Hex(readFileSync(join(RELEASE_DIR, name)))}  ${name}`)
  const sumsPath = join(RELEASE_DIR, 'SHA256SUMS.txt')
  writeFileSync(sumsPath, allSums.join('\n') + (allSums.length ? '\n' : ''), 'utf-8')

  for (const item of produced) {
    process.stdout.write(`[platform-plugins] ${item.name} (${item.kb} KB, sha256=${item.sha256.slice(0, 12)}...)\n`)
  }
  process.stdout.write(`[platform-plugins] SHA256SUMS.txt (${allSums.length} entries)\n`)
}

main()
