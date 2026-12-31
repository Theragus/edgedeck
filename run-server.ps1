# Runs the EdgeDeck server without a console window (used by the autostart task).
# Output goes to %LOCALAPPDATA%\EdgeDeck\logs\server.log
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$logDir = Join-Path $env:LOCALAPPDATA 'EdgeDeck\logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'server.log'
if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item $log "$log.old" -Force }

# Redirect through cmd.exe, not PowerShell: Windows PowerShell 5.1's `*>>` re-encodes native output as UTF-16
# (the log turned into "s p a c e d" text next to the UTF-8 header lines) and, with ErrorActionPreference=Stop,
# can turn a stderr line from node into a terminating error. cmd passes node's UTF-8 bytes through unchanged.
$ErrorActionPreference = 'Continue'
if (-not (Test-Path (Join-Path $PSScriptRoot 'node_modules\ws'))) {
    & cmd.exe /d /c "npm install --omit=dev --no-audit --no-fund >> `"$log`" 2>&1"
}

"==== $(Get-Date -Format s) EdgeDeck start ====" | Add-Content -Encoding UTF8 $log
& cmd.exe /d /c "node --watch-path=server --watch-path=modules server/index.js >> `"$log`" 2>&1"
exit $LASTEXITCODE
