# Opens the EdgeDeck dashboard full screen (Edge kiosk mode) on the XENEON EDGE (Windows "desktop mode").
# Uses a separate Microsoft Edge profile so it does not merge into your normal Edge window
# (a running Edge would otherwise ignore the window/full-screen switches).
# The dashboard is never shown on another monitor: the autostart task waits for the XENEON EDGE, closes the window
# when the monitor goes away and opens it again when it is back.
param(
    [string]$Url = 'http://127.0.0.1:47800/',
    [int]$Width = 2560,
    [int]$Height = 720,
    [switch]$WaitForServer,  # autostart task: wait for the server, then keep watching the window
    [switch]$ShowInTaskbar,  # keep Edge's taskbar button for the dashboard
    [switch]$KeepTaskbar,    # leave the Windows taskbar on the XENEON EDGE visible
    [switch]$RestoreTaskbar  # only show that taskbar again, then exit
)

if ($WaitForServer -and -not $RestoreTaskbar) {
    # used by the autostart task: wait up to 2 minutes for the EdgeDeck server
    for ($i = 0; $i -lt 60; $i++) {
        try { Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Seconds 2 }
    }
}

$profileDir = Join-Path $env:LOCALAPPDATA 'EdgeDeck\browser-profile'
function Get-DashboardProcessIds {
    @(Get-CimInstance Win32_Process -Filter "Name = 'msedge.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -like '*EdgeDeck\browser-profile*' } | ForEach-Object { [int]$_.ProcessId })
}

# Window helpers: find the dashboard window, hide its taskbar button (tool window = no taskbar button,
# not in Alt+Tab), read its title (an error page has no "EdgeDeck" title).
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class EdgeDeckWindow {
  delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] static extern IntPtr GetWindowLongPtr(IntPtr hWnd, int index);
  [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int index, IntPtr value);
  [ComImport, Guid("56FDF342-FD6D-11d0-958A-006097C9A090"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface ITaskbarList { void HrInit(); void AddTab(IntPtr hWnd); void DeleteTab(IntPtr hWnd); void ActivateTab(IntPtr hWnd); void SetActiveAlt(IntPtr hWnd); }
  [ComImport, Guid("56FDF344-FD6D-11d0-958A-006097C9A090")] class TaskbarList { }

  public static IntPtr Find(int[] pids) {
    IntPtr found = IntPtr.Zero;
    var set = new HashSet<int>(pids);
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!set.Contains((int)pid) || !IsWindowVisible(h)) return true;
      var cls = new StringBuilder(64); GetClassName(h, cls, 64);
      if (cls.ToString() != "Chrome_WidgetWin_1" || Title(h).Length == 0) return true;
      found = h; return false;
    }, IntPtr.Zero);
    return found;
  }
  public static string Title(IntPtr h) { var sb = new StringBuilder(256); GetWindowText(h, sb, 256); return sb.ToString(); }
  // returns true when something had to be changed
  public static bool HideFromTaskbar(IntPtr h) {
    const int GWL_EXSTYLE = -20; const long WS_EX_TOOLWINDOW = 0x80; const long WS_EX_APPWINDOW = 0x40000;
    long ex = GetWindowLongPtr(h, GWL_EXSTYLE).ToInt64();
    long want = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
    if (want == ex) return false;
    SetWindowLongPtr(h, GWL_EXSTYLE, new IntPtr(want));
    var tb = (ITaskbarList)new TaskbarList(); tb.HrInit(); tb.DeleteTab(h);
    return true;
  }

  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int cbSize; public RECT Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hWnd, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
  delegate bool MonitorProc(IntPtr monitor, IntPtr hdc, ref RECT rect, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorProc cb, IntPtr data);
  static bool IsSize(RECT r, int width, int height) {
    int w = r.R - r.L, h = r.B - r.T;
    return (w == width && h == height) || (w == height && h == width);
  }
  static bool IsOn(IntPtr h, int width, int height) {
    var mi = new MONITORINFO(); mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    return GetMonitorInfo(MonitorFromWindow(h, 2), ref mi) && IsSize(mi.Monitor, width, height);
  }
  public static bool IsWindowOn(IntPtr h, int width, int height) { return IsOn(h, width, height); }
  // X, Y, width, height of the monitor with this size (upright or turned), or null when it is not connected. Asks
  // Windows every time (WinForms' Screen.AllScreens keeps an old list in a script that runs for days).
  public static int[] FindMonitor(int width, int height) {
    int[] found = null;
    EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr m, IntPtr hdc, ref RECT r, IntPtr d) => {
      if (found == null && IsSize(r, width, height)) found = new[] { r.L, r.T, r.R - r.L, r.B - r.T };
      return true;
    }, IntPtr.Zero);
    return found;
  }

  // Windows can only switch the taskbar off on all secondary monitors at once. Each of them has its own taskbar
  // window though: hide or show just the one on the monitor of the given size (upright or turned).
  public static int SetTaskbar(int width, int height, bool visible) {
    int changed = 0;
    EnumWindows((h, l) => {
      var cls = new StringBuilder(64); GetClassName(h, cls, 64);
      if (cls.ToString() != "Shell_SecondaryTrayWnd" || IsWindowVisible(h) == visible) return true;
      if (!IsOn(h, width, height)) return true;
      ShowWindow(h, visible ? 5 : 0);
      changed++;
      return true;
    }, IntPtr.Zero);
    return changed;
  }

  [StructLayout(LayoutKind.Sequential, Pack = 4)] struct PROPERTYKEY { public Guid Format; public uint Id; }
  [StructLayout(LayoutKind.Explicit, Size = 24)] struct PROPVARIANT { [FieldOffset(0)] public ushort Type; [FieldOffset(8)] public short Bool; [FieldOffset(8)] public IntPtr Text; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore { void GetCount(out uint n); void GetAt(uint i, out PROPERTYKEY key); void GetValue(ref PROPERTYKEY key, out PROPVARIANT v); void SetValue(ref PROPERTYKEY key, ref PROPVARIANT v); void Commit(); }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT v);
  [DllImport("shell32.dll", PreserveSig = false)] static extern void SHGetPropertyStoreForWindow(IntPtr hWnd, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore store);
  // System.EdgeGesture.DisableTouchWhenFullscreen: no Windows edge gestures (swipe up = Start menu) while this
  // window is active and full screen. Applies to the dashboard window only. Returns true when it had to be set.
  public static bool BlockEdgeGestures(IntPtr h) {
    var iid = typeof(IPropertyStore).GUID;
    var key = new PROPERTYKEY(); key.Format = new Guid("32CE38B2-2C9A-41B1-9BC5-B3784394AA44"); key.Id = 2;
    IPropertyStore store; SHGetPropertyStoreForWindow(h, ref iid, out store);
    try {
      PROPVARIANT v; store.GetValue(ref key, out v);
      // a window hands its values back as text (VT_LPWSTR "-1"), even when they were set as VT_BOOL
      bool on = v.Type == 31 ? Marshal.PtrToStringUni(v.Text) == "-1" : v.Type == 11 && v.Bool != 0;
      PropVariantClear(ref v);
      if (on) return false;
      v = new PROPVARIANT(); v.Type = 11; v.Bool = -1;   // VT_BOOL, VARIANT_TRUE
      store.SetValue(ref key, ref v);
      return true;
    } finally { Marshal.ReleaseComObject(store); }
  }
}
"@

if ($RestoreTaskbar) { [void][EdgeDeckWindow]::SetTaskbar($Width, $Height, $true); exit 0 }
function Hide-EdgeTaskbar {
    if (-not $KeepTaskbar) { try { [void][EdgeDeckWindow]::SetTaskbar($Width, $Height, $false) } catch { } }
}

function Set-DashboardWindow($h) {
    if (-not $ShowInTaskbar) { try { [void][EdgeDeckWindow]::HideFromTaskbar($h) } catch { } }
    try { [void][EdgeDeckWindow]::BlockEdgeGestures($h) } catch { }
}

function Find-Xeneon {
    $m = [EdgeDeckWindow]::FindMonitor($Width, $Height)
    if ($m) { [pscustomobject]@{ X = $m[0]; Y = $m[1]; Width = $m[2]; Height = $m[3] } }
}

function Stop-Dashboard {
    Get-DashboardProcessIds | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }
}

function Watch-Dashboard {
    # runs as long as the autostart task runs: keep the taskbar and the taskbar button away (Explorer creates the
    # taskbar again after its own restart or a monitor change), close the window while the XENEON EDGE is not
    # connected and recover from an error page
    $bad = 0
    $misplaced = 0
    $waiting = $false   # closed by this script because the monitor is gone
    while ($true) {
        Start-Sleep -Seconds $(if ($waiting) { 3 } else { 10 })
        $now = Find-Xeneon
        if (-not $now -and -not $waiting) { Start-Sleep -Seconds 2; $now = Find-Xeneon }   # not just a short flicker
        if (-not $now) {
            if (-not $waiting) { $waiting = [bool](Get-DashboardProcessIds); Stop-Dashboard }
            continue
        }
        $script:b = $now
        if ($waiting) {
            Start-Sleep -Seconds 2   # let Windows finish arranging the monitors
            $script:b = Find-Xeneon
            if (-not $script:b) { continue }
            Start-Dashboard
            $waiting = $false
            $bad = $misplaced = 0
            continue
        }
        Hide-EdgeTaskbar
        $ids = Get-DashboardProcessIds
        if (-not $ids) { continue }
        $h = [EdgeDeckWindow]::Find([int[]]$ids)
        if ($h -eq [IntPtr]::Zero) { continue }
        Set-DashboardWindow $h
        # Windows may have moved the window to another monitor (short disconnect). Reopen it once, not in a loop.
        if ([EdgeDeckWindow]::IsWindowOn($h, $Width, $Height)) { $misplaced = 0 } else { $misplaced++ }
        if ($misplaced -eq 2) { Stop-Dashboard; Start-Sleep -Seconds 2; Start-Dashboard; continue }
        $serverUp = $false
        try { Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 | Out-Null; $serverUp = $true } catch { }
        if ($serverUp -and [EdgeDeckWindow]::Title($h) -notlike 'EdgeDeck*') { $bad++ } else { $bad = 0 }
        if ($bad -ge 2) {
            # server is up but the window shows an error page (it was opened while the server was down)
            Stop-Dashboard
            Start-Sleep -Seconds 2
            Start-Dashboard
            $bad = 0
        }
    }
}


$b = Find-Xeneon
if (-not $b -and -not $WaitForServer) { Write-Warning 'XENEON EDGE nicht gefunden. Bitte anschliessen und noch einmal starten.'; exit 1 }
while (-not $b) { Start-Sleep -Seconds 3; $b = Find-Xeneon }
Write-Host "Bildschirm: $($b.Width)x$($b.Height) an Position $($b.X),$($b.Y)"

$exe = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $exe) { Write-Warning 'msedge.exe nicht gefunden.'; exit 1 }

function Start-Dashboard {
# Kiosk "Digital/Interactive signage" mode = full screen without title bar (documented by Microsoft).
# --window-position picks the monitor. To close: tap the dashboard, then press Alt+F4.
$edgeArgs = @(
    "--kiosk", $Url,
    '--edge-kiosk-type=fullscreen',
    '--no-first-run',
    '--disable-features=OverscrollHistoryNavigation',  # a sideways swipe must not go back in the browser history
    "--user-data-dir=`"$profileDir`"",
    "--window-position=$($b.X),$($b.Y)",
    "--window-size=$($b.Width),$($b.Height)"
)
Start-Process -FilePath $exe -ArgumentList $edgeArgs
}

Hide-EdgeTaskbar

# do not open a second dashboard window (the autostart task still watches the existing one)
if (Get-DashboardProcessIds) {
    Write-Host 'Dashboard laeuft bereits.'
    if ($WaitForServer) { Watch-Dashboard }
    exit 0
}

Start-Dashboard
# hide the taskbar button and turn off the edge gestures as soon as the window exists
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Milliseconds 500
    $ids = Get-DashboardProcessIds
    if (-not $ids) { continue }
    $h = [EdgeDeckWindow]::Find([int[]]$ids)
    if ($h -ne [IntPtr]::Zero) { Set-DashboardWindow $h; break }
}
if ($WaitForServer) { Watch-Dashboard }
