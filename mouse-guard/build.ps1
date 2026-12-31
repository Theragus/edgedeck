# Builds mouse-guard\bin\MouseGuard.exe with the C# compiler that is part of Windows (nothing to install).
$ErrorActionPreference = 'Stop'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$out = Join-Path $PSScriptRoot 'bin'
New-Item -ItemType Directory -Force $out | Out-Null
& $csc /nologo /target:winexe /platform:x64 /optimize+ /warn:4 /codepage:65001 `
    /reference:System.Windows.Forms.dll /reference:System.Drawing.dll `
    "/out:$out\MouseGuard.exe" "$PSScriptRoot\MouseGuard.cs"
if ($LASTEXITCODE -ne 0) { throw "csc.exe failed ($LASTEXITCODE)" }
Write-Host "OK: $out\MouseGuard.exe"
