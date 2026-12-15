$ErrorActionPreference = 'Stop'
$scriptPath = Join-Path $PSScriptRoot 'local-release.mjs'
if (-not (Test-Path $scriptPath)) {
  Write-Error "Missing release script: $scriptPath"
  exit 1
}

& node $scriptPath @args
exit $LASTEXITCODE
