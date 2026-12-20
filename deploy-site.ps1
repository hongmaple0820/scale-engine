<#
.SYNOPSIS
SCALE Engine Dual-Host Website Deploy Wrapper (GitHub Pages & Cloudflare + Custom Domain)
#>
param(
  [ValidateSet('github-pages', 'cloudflare', 'both')]
  [string]$Target = 'both',
  [string]$Project = 'scale-engine',
  [string]$Domain = 'scale-engine.hongmaple.top',
  [string]$PagesDomain = '',
  [string]$VerifyUrl = '',
  [switch]$DryRun,
  [switch]$Json
)

$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'scripts\deploy-site.mjs'
if (-not (Test-Path $scriptPath)) {
  Write-Error "Missing deploy script: $scriptPath"
  exit 1
}

$nodeArgs = @($scriptPath, '--target', $Target, '--project', $Project)
if ($Domain) { $nodeArgs += @('--domain', $Domain) }
if ($PagesDomain) { $nodeArgs += @('--pages-domain', $PagesDomain) }
if ($VerifyUrl) { $nodeArgs += @('--verify-url', $VerifyUrl) }
if ($DryRun) { $nodeArgs += '--dry-run' }
if ($Json) { $nodeArgs += '--json' }

& node @nodeArgs
exit $LASTEXITCODE
