# EdgeDeck phone helper - paired smartphones over Bluetooth: name, connected, battery.
# Phone Link has no interface for other apps; Windows itself knows the paired phone (Bluetooth device
# class "Phone"), whether it is connected, and - if the phone reports it over Bluetooth (usually via the
# hands-free/calling connection Phone Link uses) - its battery level as a device property.
# Runs under Windows PowerShell 5.1. stdout: JSON lines {type:"state", phones:[...]} | {type:"log", message}
param([int]$PollSeconds = 30)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Devices.Bluetooth.BluetoothDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
$null = [Windows.Devices.Enumeration.DeviceInformation, Windows.Devices.Enumeration, ContentType = WindowsRuntime]
$null = [Windows.Devices.Enumeration.DeviceInformationCollection, Windows.Devices.Enumeration, ContentType = WindowsRuntime]

$asTaskOp = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1

function Await($op, [Type]$resultType) {
    $task = $asTaskOp.MakeGenericMethod($resultType).Invoke($null, @($op))
    if (-not $task.Wait(10000)) { throw 'WinRT call timed out' }
    return $task.Result
}

function Emit($obj) {
    [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress -Depth 5))
    [Console]::Out.Flush()
}

$BATTERY_KEY = '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2'
$lastJson = ''
$logged = @{}
$listed = $false

function Get-Battery([string]$name, [string]$address) {
    # the level sits on one of the phone's Bluetooth service devices (often "... Hands-Free AG")
    $devices = @(Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object {
        ($_.FriendlyName -and $_.FriendlyName -like "*$name*") -or ($address -and $_.InstanceId -match $address)
    })
    foreach ($d in $devices) {
        try {
            $p = Get-PnpDeviceProperty -InstanceId $d.InstanceId -KeyName $BATTERY_KEY -ErrorAction Stop
            if ($p -and $p.Type -ne 'Empty' -and $null -ne $p.Data) { return [int]$p.Data }
        } catch { }
    }
    return $null
}

while ($true) {
    $phones = @()
    try {
        $selector = [Windows.Devices.Bluetooth.BluetoothDevice]::GetDeviceSelectorFromPairingState($true)
        $infos = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync($selector)) ([Windows.Devices.Enumeration.DeviceInformationCollection])
        foreach ($info in $infos) {
            try {
                $dev = Await ([Windows.Devices.Bluetooth.BluetoothDevice]::FromIdAsync($info.Id)) ([Windows.Devices.Bluetooth.BluetoothDevice])
                if (-not $dev) { continue }
                $major = [string]$dev.ClassOfDevice.MajorClass
                if (-not $listed) { Emit @{ type = 'log'; message = "paired: $($dev.Name) (class $major, $([string]$dev.ConnectionStatus))" } }
                # iPhones report class "Miscellaneous" to Windows, so the name counts too
                if ($major -ne 'Phone' -and [string]$dev.Name -notmatch '(?i)iphone|galaxy|pixel|phone|handy|xperia|oneplus|redmi|xiaomi|nothing') { continue }
                $address = '{0:X12}' -f $dev.BluetoothAddress
                $phones += [ordered]@{
                    name      = [string]$dev.Name
                    connected = ([string]$dev.ConnectionStatus -eq 'Connected')
                    battery   = (Get-Battery ([string]$dev.Name) $address)
                }
                $dev.Dispose()
            } catch {
                if (-not $logged.ContainsKey($info.Name)) { $logged[$info.Name] = $true; Emit @{ type = 'log'; message = "device failed: $($_.Exception.Message)" } }
            }
        }
    } catch {
        Emit @{ type = 'log'; message = "scan failed: $($_.Exception.Message)" }
    }
    if (-not $listed) {
        $listed = $true
        # Bluetooth LE devices are separate; list those once as well
        try {
            $null = [Windows.Devices.Bluetooth.BluetoothLEDevice, Windows.Devices.Bluetooth, ContentType = WindowsRuntime]
            $le = Await ([Windows.Devices.Enumeration.DeviceInformation]::FindAllAsync([Windows.Devices.Bluetooth.BluetoothLEDevice]::GetDeviceSelectorFromPairingState($true))) ([Windows.Devices.Enumeration.DeviceInformationCollection])
            foreach ($i in $le) { Emit @{ type = 'log'; message = "paired (LE): $($i.Name)" } }
            if (-not $infos -or $infos.Count -eq 0) { Emit @{ type = 'log'; message = 'no paired classic Bluetooth devices' } }
        } catch { Emit @{ type = 'log'; message = "LE scan failed: $($_.Exception.Message)" } }
    }
    $state = [ordered]@{ type = 'state'; phones = @($phones) }
    $json = $state | ConvertTo-Json -Compress -Depth 5
    if ($json -ne $lastJson) {
        $lastJson = $json
        [Console]::Out.WriteLine($json)
        [Console]::Out.Flush()
    }
    Start-Sleep -Seconds $PollSeconds
}
