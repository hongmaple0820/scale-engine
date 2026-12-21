$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'deploy-site.mjs'
if (-not (Test-Path $scriptPath)) {
  Write-Error "Missing deploy script: $scriptPath"
  exit 1
}

& node $scriptPath @args
exit $LASTEXITCODE
