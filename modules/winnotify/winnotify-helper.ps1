# EdgeDeck Windows-notifications helper: polls the Windows notification center (UserNotificationListener)
# and prints NEW notifications as JSON lines. Read-only. Notifications present at start are skipped.
# stdout: {type:"ready"} | {type:"notification",id,app,title,body,time} | {type:"logo",app,mime,data} | {type:"log",message}
param([int]$PollMs = 1500)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.UI.Notifications.Management.UserNotificationListener, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.NotificationKinds, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.UserNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.KnownNotificationBindings, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InputStreamOptions, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IContentTypeProvider, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await($op, [Type]$t) {
    $task = $asTaskOp.MakeGenericMethod($t).Invoke($null, @($op))
    if (-not $task.Wait(10000)) { throw 'WinRT call timed out' }
    return $task.Result
}
function Emit($obj) { [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush() }

$listener = [Windows.UI.Notifications.Management.UserNotificationListener]::Current
$status = $listener.GetAccessStatus()
if ([string]$status -ne 'Allowed') {
    try { $status = Await ($listener.RequestAccessAsync()) ([Windows.UI.Notifications.Management.UserNotificationListenerAccessStatus]) } catch { }
}
if ([string]$status -ne 'Allowed') { Emit @{ type = 'error'; message = "Zugriff auf Windows-Benachrichtigungen: $status" }; exit 3 }

$listType = [System.Collections.Generic.IReadOnlyList[Windows.UI.Notifications.UserNotification]]
$seen = @{}
$logoDone = @{}

function Read-Stream($ref) {
    # same reflection trick as the media helper: PowerShell cannot convert WinRT streams itself
    $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    try {
        $mime = $null
        try { $mime = [string]([Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType').GetValue($stream)) } catch { }
        $ctor = [Windows.Storage.Streams.DataReader].GetConstructor([Type[]]@([Windows.Storage.Streams.IInputStream]))
        $reader = $ctor.Invoke(@($stream))
        $reader.InputStreamOptions = [Windows.Storage.Streams.InputStreamOptions]::Partial
        $mem = New-Object System.IO.MemoryStream
        for ($i = 0; $i -lt 32; $i++) {
            $n = [int](Await ($reader.LoadAsync([uint32]262144)) ([uint32]))
            if ($n -le 0) { break }
            $chunk = New-Object byte[] $n
            $reader.ReadBytes($chunk)
            $mem.Write($chunk, 0, $n)
        }
        if ($mem.Length -eq 0) { return $null }
        if (-not $mime -or $mime -notlike 'image/*') { $mime = 'image/png' }
        return @{ mime = $mime; data = [Convert]::ToBase64String($mem.ToArray()) }
    } finally {
        try { [System.IDisposable].GetMethod('Dispose').Invoke($stream, $null) } catch { }
    }
}

function Get-Texts($un) {
    $texts = @()
    try {
        $binding = $un.Notification.Visual.GetBinding([Windows.UI.Notifications.KnownNotificationBindings]::ToastGeneric)
        if ($binding) { foreach ($t in $binding.GetTextElements()) { if ($t.Text) { $texts += [string]$t.Text } } }
    } catch { }
    if ($texts.Count -eq 0) {
        try { foreach ($b in $un.Notification.Visual.Bindings) { foreach ($t in $b.GetTextElements()) { if ($t.Text) { $texts += [string]$t.Text } } } } catch { }
    }
    return ,$texts
}

function Poll([bool]$initial) {
    $list = Await ($listener.GetNotificationsAsync([Windows.UI.Notifications.NotificationKinds]::Toast)) $listType
    $current = @{}
    foreach ($un in $list) {
        $id = [string]$un.Id
        $current[$id] = $true
        if ($seen.ContainsKey($id)) { continue }
        $seen[$id] = $true
        if ($initial) { continue }
        try {
            $app = '(unbekannt)'
            try { $app = [string]$un.AppInfo.DisplayInfo.DisplayName } catch { }
            $texts = Get-Texts $un
            $title = if ($texts.Count -gt 0) { $texts[0] } else { $app }
            $body = if ($texts.Count -gt 1) { ($texts[1..($texts.Count - 1)] -join "`n") } else { '' }
            $time = $null
            try { $time = $un.CreationTime.ToUnixTimeMilliseconds() } catch { }
            if (-not $logoDone.ContainsKey($app)) {
                $logoDone[$app] = $true
                try {
                    $ref = $un.AppInfo.DisplayInfo.GetLogo((New-Object Windows.Foundation.Size(64, 64)))
                    $logo = Read-Stream $ref
                    if ($logo) { Emit ([ordered]@{ type = 'logo'; app = $app; mime = $logo.mime; data = $logo.data }) }
                } catch { Emit @{ type = 'log'; message = "logo $app failed: $($_.Exception.Message)" } }
            }
            Emit ([ordered]@{ type = 'notification'; id = $id; app = $app; title = $title; body = $body; time = $time })
        } catch {
            Emit @{ type = 'log'; message = "notification read failed: $($_.Exception.Message)" }
        }
    }
    # forget ids that are gone, so the table does not grow forever
    foreach ($k in @($seen.Keys)) { if (-not $current.ContainsKey($k)) { $seen.Remove($k) } }
}

$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$pending = $stdin.ReadLineAsync()

Poll $true
Emit @{ type = 'ready'; existing = $seen.Count }
while ($true) {
    if ($pending.IsCompleted -and $null -eq $pending.Result) { exit 0 }   # EdgeDeck went away
    if ($pending.IsCompleted) { $pending = $stdin.ReadLineAsync() }
    try { Poll $false } catch { Emit @{ type = 'log'; message = "poll failed: $($_.Exception.Message)" } }
    Start-Sleep -Milliseconds $PollMs
}
