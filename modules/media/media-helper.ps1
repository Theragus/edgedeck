# EdgeDeck media helper - reads Windows' "now playing" sessions (System Media Transport Controls:
# browsers incl. YouTube, Spotify, media players) and controls them.
# Runs under Windows PowerShell 5.1 (powershell.exe), which can call WinRT APIs directly.
# Protocol: JSON lines. stdout -> {type:"state",...} / {type:"thumb",...} ; stdin <- {cmd:"..."}
param([int]$PollMs = 700)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.MediaPlaybackAutoRepeatMode, Windows.Media, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IInputStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.InputStreamOptions, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Storage.Streams.IContentTypeProvider, Windows.Storage.Streams, ContentType = WindowsRuntime]

$asTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Await($op, [Type]$resultType) {
    $task = $asTaskOp.MakeGenericMethod($resultType).Invoke($null, @($op))
    if (-not $task.Wait(5000)) { throw 'WinRT call timed out' }
    return $task.Result
}

function Emit($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 6))
    [Console]::Out.Flush()
}

# Display names of apps as the Start menu shows them ("Apple Music" for AppleInc.AppleMusicWin_...!App).
$appNames = @{}
$appNamesLoaded = [DateTime]::MinValue
function Get-AppName($id) {
    if (-not $id) { return $null }
    if (-not $script:appNames.ContainsKey($id) -and ([DateTime]::UtcNow - $script:appNamesLoaded).TotalMinutes -ge 5) {
        $script:appNamesLoaded = [DateTime]::UtcNow
        try {
            Get-StartApps | ForEach-Object { if ($_.AppID) { $script:appNames[[string]$_.AppID] = [string]$_.Name } }
        } catch { }
    }
    if ($script:appNames.ContainsKey($id)) { return $script:appNames[$id] }
    return $null
}

$mgrType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]
$propsType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$manager = Await ($mgrType::RequestAsync()) $mgrType

$preferredId = $null
$nextRepeat = @{
    None  = [Windows.Media.MediaPlaybackAutoRepeatMode]::List
    List  = [Windows.Media.MediaPlaybackAutoRepeatMode]::Track
    Track = [Windows.Media.MediaPlaybackAutoRepeatMode]::None
}

function Get-Session {
    $sessions = @($manager.GetSessions())
    if ($preferredId) {
        $match = $sessions | Where-Object { $_.SourceAppUserModelId -eq $preferredId } | Select-Object -First 1
        if ($match) { return $match }
    }
    $current = $manager.GetCurrentSession()
    if ($current) { return $current }
    return ($sessions | Select-Object -First 1)
}

function Read-Thumbnail($props) {
    # Returns @{ mime; data } or $null (no thumbnail yet; reason in $script:thumbInfo). Throws on read errors.
    $ref = $props.Thumbnail
    if (-not $ref) { $script:thumbInfo = 'Thumbnail property is empty'; return $null }
    $stream = Await ($ref.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $stream) { throw 'OpenReadAsync returned nothing' }
    try {
        # PowerShell sees the stream as a plain __ComObject and cannot convert it to a WinRT interface,
        # so everything that takes the stream is called through .NET reflection (which can).
        $mime = $null
        try { $mime = [string]([Windows.Storage.Streams.IContentTypeProvider].GetProperty('ContentType').GetValue($stream)) } catch { }
        $ctor = [Windows.Storage.Streams.DataReader].GetConstructor([Type[]]@([Windows.Storage.Streams.IInputStream]))
        $reader = $ctor.Invoke(@($stream))
        $reader.InputStreamOptions = [Windows.Storage.Streams.InputStreamOptions]::Partial
        $mem = New-Object System.IO.MemoryStream
        for ($i = 0; $i -lt 64; $i++) {
            $n = [int](Await ($reader.LoadAsync([uint32]262144)) ([uint32]))
            if ($n -le 0) { break }
            $chunk = New-Object byte[] $n
            $reader.ReadBytes($chunk)
            $mem.Write($chunk, 0, $n)
            if ($mem.Length -gt 8MB) { throw 'thumbnail larger than 8 MB' }
        }
        try { $null = $reader.DetachStream() } catch { }
        if ($mem.Length -eq 0) {
            $sz = $null; try { $sz = [Windows.Storage.Streams.IRandomAccessStream].GetProperty('Size').GetValue($stream) } catch { }
            $script:thumbInfo = "stream returned 0 bytes (Size=$sz, ContentType=$mime)"
            return $null
        }
        $bytes = $mem.ToArray()
        if (-not $mime -or $mime -notlike 'image/*') {
            if ($bytes[0] -eq 0x89 -and $bytes[1] -eq 0x50) { $mime = 'image/png' }
            elseif ($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xD8) { $mime = 'image/jpeg' }
            elseif ($bytes[0] -eq 0x42 -and $bytes[1] -eq 0x4D) { $mime = 'image/bmp' }
            elseif ($bytes[0] -eq 0x52 -and $bytes[1] -eq 0x49) { $mime = 'image/webp' }
            else { $mime = 'application/octet-stream' }
        }
        return @{ mime = $mime; data = [Convert]::ToBase64String($bytes) }
    } finally {
        # WinRT streams have no Dispose() in PowerShell 5.1; closing is best effort only
        try { [System.IDisposable].GetMethod('Dispose').Invoke($stream, $null) } catch { }
    }
}

function Seconds($ts) { if ($null -eq $ts) { return $null }; return [math]::Round($ts.TotalSeconds, 2) }

$lastJson = ''
$lastThumbKey = ''
$thumbDone = $false
$thumbTries = 0
$thumbInfo = ''
$nextThumbTry = [DateTime]::MinValue

function Publish-State {
    $sessions = @($manager.GetSessions() | ForEach-Object { $_.SourceAppUserModelId })
    $s = Get-Session
    $names = [ordered]@{}
    foreach ($id in $sessions) { $n = Get-AppName $id; if ($n) { $names[$id] = $n } }
    $state = [ordered]@{ type = 'state'; sessions = $sessions; names = $names; current = $null }
    if ($s) {
        $props = Await ($s.TryGetMediaPropertiesAsync()) $propsType
        $pb = $s.GetPlaybackInfo()
        $tl = $s.GetTimelineProperties()
        $key = "$($s.SourceAppUserModelId)|$($props.Title)|$($props.Artist)|$($props.AlbumTitle)"
        $state.current = [ordered]@{
            app          = $s.SourceAppUserModelId
            title        = $props.Title
            artist       = $props.Artist
            album        = $props.AlbumTitle
            status       = [string]$pb.PlaybackStatus
            canPlayPause = [bool]$pb.Controls.IsPlayPauseToggleEnabled
            canNext      = [bool]$pb.Controls.IsNextEnabled
            canPrevious  = [bool]$pb.Controls.IsPreviousEnabled
            canSeek      = [bool]$pb.Controls.IsPlaybackPositionEnabled
            # Both mode properties are nullable. Toggling requires a known starting state.
            canShuffle   = $pb.Controls.IsShuffleEnabled -and $null -ne $pb.IsShuffleActive
            canRepeat    = $pb.Controls.IsRepeatEnabled -and $nextRepeat.ContainsKey([string]$pb.AutoRepeatMode)
            shuffle      = [bool]$pb.IsShuffleActive
            repeat       = if ($null -eq $pb.AutoRepeatMode) { 'None' } else { [string]$pb.AutoRepeatMode }
            position     = Seconds $tl.Position
            duration     = Seconds ($tl.EndTime - $tl.StartTime)
            updatedAt    = $tl.LastUpdatedTime.ToUnixTimeMilliseconds()
            key          = $key
        }
        # read the thumbnail for a new track; if it is missing (apps often add it a moment later)
        # or reading fails, retry every ~3 s, up to 20 times per track
        if ($key -ne $script:lastThumbKey) {
            $script:lastThumbKey = $key
            $script:thumbDone = $false
            $script:thumbTries = 0
            $script:nextThumbTry = [DateTime]::MinValue
            Emit ([ordered]@{ type = 'thumb'; key = $key; mime = $null; data = $null })
        }
        if (-not $script:thumbDone -and $script:thumbTries -lt 20 -and [DateTime]::UtcNow -ge $script:nextThumbTry) {
            $script:thumbTries++
            $script:nextThumbTry = [DateTime]::UtcNow.AddSeconds(3)
            try {
                $thumb = Read-Thumbnail $props
                if ($thumb) {
                    $script:thumbDone = $true
                    Emit ([ordered]@{ type = 'thumb'; key = $key; mime = $thumb.mime; data = $thumb.data })
                } elseif ($script:thumbTries -eq 20) {
                    Emit @{ type = 'log'; message = "no thumbnail after 20 tries: $($script:thumbInfo)" }
                }
            } catch {
                if ($script:thumbTries -eq 1 -or $script:thumbTries -eq 20) {
                    Emit @{ type = 'log'; message = "thumbnail read failed (try $($script:thumbTries)): $($_.Exception.Message)" }
                }
            }
        }
    }
    $json = $state | ConvertTo-Json -Compress -Depth 6
    if ($json -ne $script:lastJson) {
        $script:lastJson = $json
        [Console]::Out.WriteLine($json)
        [Console]::Out.Flush()
    }
}

function Invoke-MediaCommand($line) {
    $c = $line | ConvertFrom-Json
    if ($c.cmd -eq 'select') { $script:preferredId = [string]$c.app; $script:lastJson = ''; return }
    $s = Get-Session
    if (-not $s) { return }
    switch ($c.cmd) {
        'playPause' { $null = Await ($s.TryTogglePlayPauseAsync()) ([bool]) }
        'next'      { $null = Await ($s.TrySkipNextAsync()) ([bool]) }
        'previous'  { $null = Await ($s.TrySkipPreviousAsync()) ([bool]) }
        'seek'      { $null = Await ($s.TryChangePlaybackPositionAsync([long]([double]$c.seconds * 10000000))) ([bool]) }
        'shuffle' {
            $pb = $s.GetPlaybackInfo()
            if ($pb.Controls.IsShuffleEnabled -and $null -ne $pb.IsShuffleActive) {
                $null = Await ($s.TryChangeShuffleActiveAsync(-not $pb.IsShuffleActive)) ([bool])
            }
        }
        'repeat' {
            $pb = $s.GetPlaybackInfo()
            $mode = $nextRepeat[[string]$pb.AutoRepeatMode]
            if ($pb.Controls.IsRepeatEnabled -and $null -ne $mode) {
                $null = Await ($s.TryChangeAutoRepeatModeAsync($mode)) ([bool])
            }
        }
    }
}

# stdin via a real StreamReader so ReadLineAsync does not block the polling loop
$stdin = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)
$pending = $stdin.ReadLineAsync()

Emit @{ type = 'ready' }
while ($true) {
    while ($pending.IsCompleted) {
        $line = $pending.Result
        if ($null -eq $line) { exit 0 }   # parent (EdgeDeck) went away
        try { Invoke-MediaCommand $line } catch { Emit @{ type = 'error'; message = $_.Exception.Message } }
        $pending = $stdin.ReadLineAsync()
    }
    try { Publish-State } catch { Emit @{ type = 'error'; message = $_.Exception.Message } }
    Start-Sleep -Milliseconds $PollMs
}
