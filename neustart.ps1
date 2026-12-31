# Restarts EdgeDeck in the background (no window stays open):
# stops the "EdgeDeck Server" task and any leftover EdgeDeck node process, closes the dashboard
# window (only the Edge instance with the separate EdgeDeck profile - your normal Edge is not touched),
# then starts the server again, opens the dashboard in kiosk mode on the XENEON EDGE and restarts the mouse guard.
$ErrorActionPreference = 'SilentlyContinue'

Stop-ScheduledTask -TaskName 'EdgeDeck Server'
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like '*--watch-path=modules server/index.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# Stop the display watcher too. Otherwise "EdgeDeck Anzeige" is still running, Start-ScheduledTask below is
# ignored (MultipleInstances IgnoreNew) and nothing reopens the window we close next. Stop-ScheduledTask alone
# only ends the conhost wrapper, not the powershell.exe running show-on-edge.ps1, so end that by command line.
Stop-ScheduledTask -TaskName 'EdgeDeck Anzeige'
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
    Where-Object { $_.CommandLine -like '*show-on-edge.ps1*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" |
    Where-Object { $_.CommandLine -like '*EdgeDeck\browser-profile*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# Ask the mouse guard to end itself: it lets go of the cursor, a killed one would not.
$guard = Join-Path $PSScriptRoot 'mouse-guard\bin\MouseGuard.exe'
if (Test-Path $guard) { Start-Process $guard -ArgumentList '--stop' -Wait }

Start-Sleep -Seconds 1
Start-ScheduledTask -TaskName 'EdgeDeck Server'
if (-not (Get-ScheduledTask -TaskName 'EdgeDeck Server')) {
    Write-Warning 'Task "EdgeDeck Server" fehlt - zuerst install-autostart.ps1 ausfuehren.'
    Start-Sleep -Seconds 5
    exit 1
}
Start-ScheduledTask -TaskName 'EdgeDeck Anzeige'
Start-ScheduledTask -TaskName 'EdgeDeck Maussperre'
