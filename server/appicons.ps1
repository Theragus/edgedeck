# Reads the icons of installed apps (as Windows shows them) for the notification switches and rows.
# Desktop apps: their Start-menu shortcut -> icon file (SHDefExtractIcon, 128 px).
# Store/MSIX apps: the logo from the package manifest.
# stdout: one JSON line per icon {key, mime, data(base64)}; nothing for apps that are not installed.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class EdgeDeckIcon {
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern int SHDefExtractIcon(string pszIconFile, int iIndex, uint uFlags, out IntPtr phiconLarge, out IntPtr phiconSmall, uint nIconSize);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr hIcon);
}
"@

function Emit($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}

function Get-IconPng([string]$file, [int]$index) {
    $large = [IntPtr]::Zero
    $small = [IntPtr]::Zero
    $size = [uint32](128 -bor (16 -shl 16)) # low word: large icon size, high word: small icon size
    $hr = [EdgeDeckIcon]::SHDefExtractIcon($file, $index, 0, [ref]$large, [ref]$small, $size)
    if ($hr -ne 0 -or $large -eq [IntPtr]::Zero) { return $null }
    try {
        $bmp = ([System.Drawing.Icon]::FromHandle($large)).ToBitmap()
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bmp.Dispose()
        return [Convert]::ToBase64String($ms.ToArray())
    } finally {
        [void][EdgeDeckIcon]::DestroyIcon($large)
        if ($small -ne [IntPtr]::Zero) { [void][EdgeDeckIcon]::DestroyIcon($small) }
    }
}

$shell = New-Object -ComObject WScript.Shell
$shortcuts = @()
foreach ($dir in @([Environment]::GetFolderPath('Programs'), [Environment]::GetFolderPath('CommonPrograms'))) {
    if ($dir -and (Test-Path -LiteralPath $dir)) {
        $shortcuts += Get-ChildItem -LiteralPath $dir -Recurse -Filter *.lnk -ErrorAction SilentlyContinue
    }
}

function From-Shortcut([string]$pattern) {
    $lnk = $shortcuts | Where-Object { $_.BaseName -match $pattern } | Select-Object -First 1
    if (-not $lnk) { return $null }
    $sc = $shell.CreateShortcut($lnk.FullName)
    $file = $sc.TargetPath
    $index = 0
    if ($sc.IconLocation -match '^(.+),(-?\d+)$' -and $Matches[1]) {
        $file = [Environment]::ExpandEnvironmentVariables($Matches[1])
        $index = [int]$Matches[2]
    }
    if (-not $file -or -not (Test-Path -LiteralPath $file)) { return $null }
    return Get-IconPng $file $index
}

function From-Package([string]$name) {
    $pkg = Get-AppxPackage -Name $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $pkg) { return $null }
    [xml]$manifest = Get-Content -LiteralPath (Join-Path $pkg.InstallLocation 'AppxManifest.xml') -Raw
    $app = @($manifest.Package.Applications.Application)[0]
    $ve = $app.VisualElements
    $rel = if ($ve.Square150x150Logo) { $ve.Square150x150Logo } else { $ve.Square44x44Logo }
    if (-not $rel) { return $null }
    $full = Join-Path $pkg.InstallLocation $rel
    $dir = Split-Path $full -Parent
    $base = [IO.Path]::GetFileNameWithoutExtension($full)
    $ext = [IO.Path]::GetExtension($full)
    # logos come in scale/targetsize variants (Logo.scale-200.png ...): take the biggest file
    $best = Get-ChildItem -LiteralPath $dir -Filter "$base*$ext" -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -notmatch 'contrast-|altform-lightunplated' } |
        Sort-Object Length -Descending | Select-Object -First 1
    if (-not $best) { return $null }
    return [Convert]::ToBase64String([IO.File]::ReadAllBytes($best.FullName))
}

$targets = @(
    @{ key = 'discord'; shortcut = '^Discord$'; package = '*Discord*' },
    @{ key = 'steam'; shortcut = '^Steam$'; package = $null },
    @{ key = 'claude'; shortcut = '^Claude$'; package = '*Claude*' },
    @{ key = 'windows'; shortcut = $null; package = 'windows.immersivecontrolpanel' },
    @{ key = 'phonelink'; shortcut = '^(Smartphone-Link|Phone Link|Ihr Smartphone|Your Phone)$'; package = 'Microsoft.YourPhone' }
)
foreach ($t in $targets) {
    $data = $null
    try { if ($t.shortcut) { $data = From-Shortcut $t.shortcut } } catch { }
    try { if (-not $data -and $t.package) { $data = From-Package $t.package } } catch { }
    if ($data) { Emit ([ordered]@{ key = $t.key; mime = 'image/png'; data = $data }) }
}
