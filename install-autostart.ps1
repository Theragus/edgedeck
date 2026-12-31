# Sets up EdgeDeck to start automatically when you sign in to Windows:
#   Task "EdgeDeck Server"  - starts the server hidden, restarts it if it crashes
#   Task "EdgeDeck Anzeige" - waits for the server, then opens the dashboard full screen on the XENEON EDGE
#   Task "EdgeDeck Maussperre" - keeps the mouse off the XENEON EDGE (mouse-guard\MouseGuard.cs)
# All run as YOUR user in your desktop session (needed for Discord, media and the kiosk window).
#
#   powershell -ExecutionPolicy Bypass -File install-autostart.ps1          install / update
#   powershell -ExecutionPolicy Bypass -File install-autostart.ps1 -Remove  remove
param([switch]$Remove)

$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
$user = "$env:USERDOMAIN\$env:USERNAME"
$names = @('EdgeDeck Server', 'EdgeDeck Anzeige', 'EdgeDeck Maussperre')
$guard = "$dir\mouse-guard\bin\MouseGuard.exe"
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"

# Installing replaces existing tasks in one step (Register-ScheduledTask -Force): if that fails, the old task stays.
if ($Remove) {
    foreach ($n in $names) {
        if (Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $n -Confirm:$false }
    }
}
# End a running mouse guard properly (it lets go of the cursor), also so that build.ps1 can replace the file.
if (Test-Path $guard) {
    Start-Process $guard -ArgumentList '--stop' -Wait
    Get-Process MouseGuard -ErrorAction SilentlyContinue | Wait-Process -Timeout 5 -ErrorAction SilentlyContinue
}
# Replacing or removing a task does not end a running show-on-edge.ps1 watcher; a leftover one would keep acting on the
# dashboard window next to the new one (two watchers = window reopened twice).
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like '*show-on-edge.ps1*' -and $_.ProcessId -ne $PID } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if ($Remove) {
    # nobody keeps the taskbar on the XENEON EDGE hidden any more: show it again
    & $ps -NoProfile -ExecutionPolicy Bypass -File "$dir\show-on-edge.ps1" -RestoreTaskbar
    Write-Host 'Autostart entfernt.'
    return
}

$source = "$dir\mouse-guard\MouseGuard.cs"
if (-not (Test-Path $guard) -or (Get-Item $guard).LastWriteTime -lt (Get-Item $source).LastWriteTime) { & "$dir\mouse-guard\build.ps1" }

$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
# Windows 11 opens console programs in Windows Terminal, which ignores -WindowStyle Hidden.
# Starting them through conhost.exe uses the classic console, which does hide the window.
$conhost = "$env:SystemRoot\System32\conhost.exe"

# --- server
$serverAction = New-ScheduledTaskAction -Execute $conhost -WorkingDirectory $dir `
    -Argument "`"$ps`" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dir\run-server.ps1`""
$serverTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$serverSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -Force -TaskName 'EdgeDeck Server' -Action $serverAction -Trigger $serverTrigger `
    -Principal $principal -Settings $serverSettings -Description 'EdgeDeck Dashboard-Server (127.0.0.1:47800)' | Out-Null

# --- kiosk window on the Edge (15 s after sign-in; the script also waits for the server)
$showAction = New-ScheduledTaskAction -Execute $conhost -WorkingDirectory $dir `
    -Argument "`"$ps`" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dir\show-on-edge.ps1`" -WaitForServer"
$showTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$showTrigger.Delay = 'PT15S'
# no time limit: the script keeps watching the window (hides its taskbar button, reopens it after an error page)
$showSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -Force -TaskName 'EdgeDeck Anzeige' -Action $showAction -Trigger $showTrigger `
    -Principal $principal -Settings $showSettings -Description 'EdgeDeck im Kiosk-Modus auf der XENEON EDGE' | Out-Null

# --- mouse guard (a program without a window, so no conhost needed; "Beenden" in its tray menu ends it until the next sign-in)
$guardAction = New-ScheduledTaskAction -Execute $guard -WorkingDirectory $dir
$guardTrigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$guardTrigger.Delay = 'PT10S'
# priority 4 = normal; the default 7 is below normal, the guard could then react late while a game uses the CPU
$guardSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 4 `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
Register-ScheduledTask -Force -TaskName 'EdgeDeck Maussperre' -Action $guardAction -Trigger $guardTrigger `
    -Principal $principal -Settings $guardSettings -Description 'Haelt die Maus von der XENEON EDGE fern' | Out-Null

Write-Host 'Autostart eingerichtet. Ab der naechsten Anmeldung startet EdgeDeck automatisch.'
Write-Host 'Jetzt sofort starten: neustart.cmd'
Write-Host "Server-Log: $env:LOCALAPPDATA\EdgeDeck\logs\server.log"
