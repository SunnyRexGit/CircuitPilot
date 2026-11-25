param([switch]$AllowWrites)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try {
    node scripts/setup.mjs
    if ($LASTEXITCODE -ne 0) { throw 'Local configuration failed' }
    if ($AllowWrites) { $env:CIRCUITPILOT_ALLOW_WRITES = '1' }
    else { $env:CIRCUITPILOT_ALLOW_WRITES = '0' }
    node dist/bridge/main.js
} finally { Pop-Location }
