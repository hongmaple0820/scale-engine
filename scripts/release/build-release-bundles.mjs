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
  scaffoldMagpieLibraryPluginBundle,
  scaffoldOpenCodeShieldPlugin,
  scaffoldZCodePluginBundle,
} from '../../dist/adapters/AgentPluginManifest.js'
import {
  loadStandardsBundle,
  renderAgentRuleContent,
  renderCustomRulesMarkdown,
} from '../../dist/standards/GlobalStandardsManager.js'
import { computeSha256Hex, createZipBuffer } from '../../dist/standards/OfflineArchive.js'

const ROOT = process.cwd()
const RELEASE_DIR = resolve(ROOT, 'dist', 'release-bundles')

function collectZipEntriesFromDir(baseDir, prefix = '') {
  const results = []
  for (const entry of readdirSync(baseDir, { withFileTypes: true })) {
    const full = join(baseDir, entry.name)
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      results.push(...collectZipEntriesFromDir(full, rel))
      continue
    }
    const mode = rel.endsWith('.sh') || rel.endsWith('.mjs') ? 0o755 : 0o644
    results.push({ name: rel, data: readFileSync(full), mode })
  }
  return results
}

function buildOfflineInstallPs1(version) {
  return `# SCALE Engine v${version} Offline Installer (Windows PowerShell)
param(
  [string[]]$Agents = @(),
  [switch]$All,
  [switch]$DryRun,
  [string]$HomeDir = $HOME
)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Write-Host "SCALE Engine v${version} Offline Installer (DryRun=$DryRun)"
$RuntimeDir = Join-Path $HomeDir '.scale\\offline-runtime'
if (-not $DryRun) {
  New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
  Copy-Item -Recurse -Force (Join-Path $Root 'bin') $RuntimeDir
  Copy-Item -Recurse -Force (Join-Path $Root 'standards') $RuntimeDir
}
$PluginTargets = @{
  'antigravity' = (Join-Path $HomeDir '.gemini\\config\\plugins\\scale-engine')
  'claude-code' = (Join-Path $HomeDir '.claude\\plugins\\scale-engine')
  'zcode'       = (Join-Path $HomeDir '.zcode\\plugins\\scale-engine')
  'opencode'    = (Join-Path $HomeDir '.config\\opencode')
  'magpie'      = (Join-Path $HomeDir '.config\\magpie\\scale-engine-plugin')
}
foreach ($agent in $PluginTargets.Keys) {
  if ($Agents.Count -gt 0 -and ($Agents -notcontains $agent)) { continue }
  $src = Join-Path $Root "plugins\\$agent"
  $dst = $PluginTargets[$agent]
  $parentExists = Test-Path (Split-Path -Parent $dst)
  if (-not $All -and $Agents.Count -eq 0 -and -not $parentExists) { continue }
  Write-Host "  [$agent] -> $dst"
  if (-not $DryRun -and (Test-Path $src)) {
    New-Item -ItemType Directory -Force -Path $dst | Out-Null
    Copy-Item -Recurse -Force (Join-Path $src '*') $dst
  }
}
Write-Host 'Done. For full multi-host rule/MCP merge run: scale install --global --from <archive.zip>'
`
}

function buildOfflineInstallSh(version) {
  return `#!/usr/bin/env sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
HOME_DIR="\${HOME}"
ALL=0
DRY_RUN=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --all) ALL=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --home) shift; HOME_DIR="$1" ;;
  esac
  shift
done
echo "SCALE Engine v${version} Offline Installer (dry-run=$DRY_RUN)"
RUNTIME_DIR="$HOME_DIR/.scale/offline-runtime"
if [ "$DRY_RUN" = "0" ]; then
  mkdir -p "$RUNTIME_DIR"
  cp -R "$ROOT/bin" "$RUNTIME_DIR/"
  cp -R "$ROOT/standards" "$RUNTIME_DIR/"
fi
copy_plugin() {
  AGENT="$1"; SRC="$ROOT/plugins/$AGENT"; DST="$2"
  [ -d "$SRC" ] || return 0
  if [ "$ALL" = "1" ] || [ -d "$(dirname "$DST")" ]; then
    echo "  [$AGENT] -> $DST"
    if [ "$DRY_RUN" = "0" ]; then
      mkdir -p "$DST"
      cp -R "$SRC"/. "$DST"/
    fi
  fi
}
copy_plugin antigravity "$HOME_DIR/.gemini/config/plugins/scale-engine"
copy_plugin claude-code "$HOME_DIR/.claude/plugins/scale-engine"
copy_plugin zcode "$HOME_DIR/.zcode/plugins/scale-engine"
copy_plugin opencode "$HOME_DIR/.config/opencode"
copy_plugin magpie "$HOME_DIR/.config/magpie/scale-engine-plugin"
echo "Done."
`
}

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

function writeZipArchive(outFile, stagingDir) {
  const entries = collectZipEntriesFromDir(stagingDir)
  const buf = createZipBuffer(entries)
  writeFileSync(outFile, buf)
  return { file: outFile, bytes: buf.length, sha256: computeSha256Hex(buf) }
}

function writeSha256SumsFile() {
  const files = readdirSync(RELEASE_DIR)
    .filter(name => name.endsWith('.zip') || name.endsWith('.tgz'))
    .sort()
  const lines = files.map((name) => {
    const hash = computeSha256Hex(readFileSync(join(RELEASE_DIR, name)))
    return `${hash}  ${name}`
  })
  const sumPath = join(RELEASE_DIR, 'SHA256SUMS.txt')
  writeFileSync(sumPath, lines.join('\n') + (lines.length ? '\n' : ''), 'utf-8')
  return { sumPath, count: files.length }
}

function main() {
  const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf-8'))
  const version = String(pkg.version ?? '0.58.0')
  mkdirSync(RELEASE_DIR, { recursive: true })

  if (process.argv.includes('--checksums-only')) {
    const res = writeSha256SumsFile()
    process.stdout.write(`[release-bundles] checksums updated for ${res.count} files -> ${res.sumPath}\n`)
    return
  }

  for (const required of ['scale-mcp.mjs', 'scale-gate.mjs', 'scale-shield.mjs']) {
    const bundlePath = resolve(ROOT, 'dist', 'plugin-bundle', required)
    if (!existsSync(bundlePath)) {
      throw new Error(`Missing standalone runtime bundle: ${bundlePath}. Run npm run build first.`)
    }
  }

  const stageRoot = resolve(RELEASE_DIR, '.staging')
  rmSync(stageRoot, { recursive: true, force: true })
  mkdirSync(stageRoot, { recursive: true })

  const bundle = loadStandardsBundle({ packageRoot: ROOT })
  const skillsDir = join(ROOT, 'standards', 'skills')

  const agyStage = join(stageRoot, 'antigravity')
  scaffoldAntigravityPluginBundle(agyStage, {
    packageRoot: ROOT,
    version,
    portable: true,
    skillsSourceDir: skillsDir,
    ruleContent: renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: true }),
    localRuleContent: renderCustomRulesMarkdown(bundle, true),
    modules: bundle.modules.map(m => ({ fileName: m.fileName, content: m.content })),
  })

  const claudeStage = join(stageRoot, 'claude-code')
  scaffoldClaudePluginBundle(claudeStage, {
    packageRoot: ROOT,
    version,
    portable: true,
    includeMarketplace: true,
    skillsSourceDir: skillsDir,
  })
  writeFileSync(
    join(claudeStage, 'SCALE_STANDARDS.md'),
    renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: false }),
    'utf-8',
  )

  const zcodeStage = join(stageRoot, 'zcode')
  scaffoldZCodePluginBundle(zcodeStage, {
    packageRoot: ROOT,
    version,
    portable: true,
    skillsSourceDir: skillsDir,
  })
  writeFileSync(
    join(zcodeStage, 'AGENTS.md'),
    renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: false }),
    'utf-8',
  )

  const opencodeStage = join(stageRoot, 'opencode')
  scaffoldOpenCodeShieldPlugin(join(opencodeStage, 'plugins'), ROOT)
  copyDirRecursive(skillsDir, join(opencodeStage, 'skills'))
  writeFileSync(
    join(opencodeStage, 'AGENTS.md'),
    renderAgentRuleContent(bundle, { withAlwaysOnFrontmatter: false }),
    'utf-8',
  )

  const magpieStage = join(stageRoot, 'magpie')
  scaffoldMagpieLibraryPluginBundle(magpieStage, {
    packageRoot: ROOT,
    version,
    portable: true,
    includeMarketplace: true,
    skillsSourceDir: skillsDir,
  })

  const allStage = join(stageRoot, 'all-agents')
  mkdirSync(allStage, { recursive: true })
  copyDirRecursive(agyStage, join(allStage, 'plugins', 'antigravity'))
  copyDirRecursive(claudeStage, join(allStage, 'plugins', 'claude-code'))
  copyDirRecursive(zcodeStage, join(allStage, 'plugins', 'zcode'))
  copyDirRecursive(opencodeStage, join(allStage, 'plugins', 'opencode'))
  copyDirRecursive(magpieStage, join(allStage, 'plugins', 'magpie'))
  copyDirRecursive(resolve(ROOT, 'dist', 'plugin-bundle'), join(allStage, 'bin'))
  copyDirRecursive(resolve(ROOT, 'standards'), join(allStage, 'standards'))
  writeFileSync(join(allStage, 'install.ps1'), buildOfflineInstallPs1(version), 'utf-8')
  writeFileSync(join(allStage, 'install.sh'), buildOfflineInstallSh(version), 'utf-8')
  writeFileSync(
    join(allStage, 'manifest.json'),
    JSON.stringify({
      schemaVersion: 1,
      format: 'scale-offline-bundle-v1',
      version,
      createdAt: new Date().toISOString(),
      agents: ['antigravity', 'claude-code', 'zcode', 'opencode', 'magpie', 'codex', 'workbuddy', 'codebuddy'],
    }, null, 2),
    'utf-8',
  )

  const produced = [
    writeZipArchive(join(RELEASE_DIR, `scale-engine-v${version}-antigravity-plugin.zip`), agyStage),
    writeZipArchive(join(RELEASE_DIR, `scale-engine-v${version}-claude-plugin.zip`), claudeStage),
    writeZipArchive(join(RELEASE_DIR, `scale-engine-v${version}-zcode-plugin.zip`), zcodeStage),
    writeZipArchive(join(RELEASE_DIR, `scale-engine-v${version}-all-agents-offline.zip`), allStage),
  ]

  rmSync(stageRoot, { recursive: true, force: true })
  const sums = writeSha256SumsFile()
  for (const item of produced) {
    const kb = Math.round(statSync(item.file).size / 1024)
    process.stdout.write(`[release-bundles] ${item.file} (${kb} KB, sha256=${item.sha256.slice(0, 12)}...)\n`)
  }
  process.stdout.write(`[release-bundles] SHA256SUMS.txt (${sums.count} entries)\n`)
}

main()
