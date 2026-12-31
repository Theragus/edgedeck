// EdgeDeck mouse guard: keeps the mouse on the normal monitors and holds the cursor still while the XENEON EDGE
// is touched.
//
// Deliberately built without anything an anti-cheat could object to: no mouse/keyboard hook, no simulated input
// (SendInput), no driver, no access to other processes. It only uses
//   - ClipCursor / SetCursorPos: Windows itself keeps the cursor inside a rectangle (no "jump back" flicker),
//   - Raw Input (listen only) to learn that the touchscreen is being touched.
// While a program from PauseFor is running, it lets go of the cursor and stops listening.
//
// Built by build.ps1 with the C# compiler that is part of Windows (.NET Framework, C# 5 syntax only).
// Switches: --observe  change nothing, only log what a tap does to the cursor
//           --log      log every touch (logs/mouse-guard.log, positions only)
//           --stop     end the running instance
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Native
{
    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X, Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT
    {
        public int L, T, R, B;
        public RECT(int l, int t, int r, int b) { L = l; T = t; R = r; B = b; }
        public bool Same(RECT o) { return L == o.L && T == o.T && R == o.R && B == o.B; }
        public bool Intersects(RECT o) { return L < o.R && o.L < R && T < o.B && o.T < B; }
        public bool Contains(POINT p) { return p.X >= L && p.X < R && p.Y >= T && p.Y < B; }
        public override string ToString() { return L + "," + T + " - " + R + "," + B; }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct RAWINPUTDEVICE { public ushort UsagePage, Usage; public uint Flags; public IntPtr Target; }

    public delegate bool MonitorEnumProc(IntPtr monitor, IntPtr hdc, ref RECT rect, IntPtr data);

    [DllImport("user32.dll", SetLastError = true)] public static extern bool ClipCursor(ref RECT r);
    [DllImport("user32.dll", EntryPoint = "ClipCursor")] public static extern bool ReleaseClip(IntPtr zero);
    [DllImport("user32.dll")] public static extern bool GetClipCursor(out RECT r);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorEnumProc cb, IntPtr data);
    [DllImport("user32.dll", SetLastError = true)] public static extern bool RegisterRawInputDevices(RAWINPUTDEVICE[] d, uint n, uint size);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr icon);
}

// Tray icon in the flat Windows 11 style: a mouse pointer above the edge it may not cross.
static class TrayIcon
{
    public static bool LightTaskbar()
    {
        return Convert.ToInt32(Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "SystemUsesLightTheme", 0) ?? 0) != 0;
    }

    // drawn on a 16 x 16 grid; edge = color of the line, faded = guard does nothing right now
    public static Bitmap Draw(int size, bool light, bool faded, Color edge)
    {
        var bmp = new Bitmap(size, size);
        using (var g = Graphics.FromImage(bmp))
        using (var arrow = new GraphicsPath())
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.ScaleTransform(size / 16f, size / 16f);
            Color ink = Color.FromArgb(faded ? 120 : 255, light ? Color.FromArgb(28, 28, 28) : Color.White);
            arrow.AddPolygon(new[] { new PointF(4.2f, 1.4f), new PointF(4.2f, 10.6f), new PointF(6.9f, 8.3f), new PointF(11.2f, 8.1f) });
            using (var fill = new SolidBrush(ink)) g.FillPath(fill, arrow);
            if (!faded)     // a second pass with a round pen would show through a half transparent fill
                using (var round = new Pen(ink, 1.2f)) { round.LineJoin = LineJoin.Round; g.DrawPath(round, arrow); }
            using (var line = new Pen(edge, 2f)) { line.StartCap = line.EndCap = LineCap.Round; g.DrawLine(line, 2.2f, 14f, 13.8f, 14f); }
        }
        return bmp;
    }
}

sealed class Guard : Form
{
    // Programs that make the guard let go completely (process names without .exe).
    static readonly string[] PauseFor = { "VALORANT", "VALORANT-Win64-Shipping" };

    const int WM_INPUT = 0x00FF, WM_DISPLAYCHANGE = 0x007E, WM_SETTINGCHANGE = 0x001A;
    const uint RIDEV_INPUTSINK = 0x100, RIDEV_REMOVE = 0x1;
    const int TouchEndMs = 120;     // no touch report for this long = finger is up
    const int SampleAgeMs = 10;     // cursor position to keep: the newest one at least this old when a touch starts
    const int PauseCheckMs = 2000;

    struct Sample { public long Ms; public Native.POINT P; }

    readonly bool observe, verbose;
    readonly string logFile;
    readonly EventWaitHandle stopSignal;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly MenuItem enabledItem;
    readonly Queue<Sample> samples = new Queue<Sample>();

    bool layoutOk, enabled = true, paused, listening;
    Native.RECT xeneon, allowed;
    Native.RECT? mine;              // the clip rectangle set by this program, if any
    long nextPauseCheck;
    IntPtr trayHandle;

    // current touch
    bool touching, pinned;
    long touchStart, lastReport;
    int reports, repairs, maxDx, maxDy;
    Native.POINT keep;
    IntPtr foregroundBefore;

    public Guard(bool observe, bool verbose, string logFile, EventWaitHandle stopSignal)
    {
        this.observe = observe;
        this.verbose = verbose || observe;
        this.logFile = logFile;
        this.stopSignal = stopSignal;

        ShowInTaskbar = false;
        FormBorderStyle = FormBorderStyle.None;

        enabledItem = new MenuItem("Maus vom Xeneon fernhalten", delegate { SetEnabled(!enabled); });
        enabledItem.Checked = true;
        tray.ContextMenu = new ContextMenu(new[] { enabledItem, new MenuItem("Beenden", delegate { Close(); }) });
        SetTrayIcon();
        tray.Visible = true;

        CreateHandle();             // hidden window: receives touch reports and display changes
        ReadLayout();
        CheckPause();
        RemoveLeftover();
        UpdateListening();
        UpdateTray();
        timer.Interval = 10;        // Windows rounds this up to about 15 ms
        timer.Tick += delegate { Tick(); };
        timer.Start();
        Log("started" + (observe ? " (observe only)" : ""));
    }

    protected override void SetVisibleCore(bool value) { base.SetVisibleCore(false); }

    bool Active { get { return enabled && !paused && layoutOk; } }

    // ---------------------------------------------------------------- monitors
    void ReadLayout()
    {
        var all = new List<Native.RECT>();
        Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr m, IntPtr h, ref Native.RECT r, IntPtr d) { all.Add(r); return true; }, IntPtr.Zero);

        int edge = all.FindIndex(IsXeneon);
        layoutOk = false;
        if (edge < 0) { Log("no 2560x720 monitor found, guard idle"); return; }
        xeneon = all[edge];
        all.RemoveAt(edge);
        if (all.Count == 0) { Log("only the touch monitor is connected, guard idle"); return; }

        // ClipCursor knows one rectangle only: the box around all other monitors must not cover the touch monitor
        allowed = all[0];
        foreach (var r in all)
            allowed = new Native.RECT(Math.Min(allowed.L, r.L), Math.Min(allowed.T, r.T), Math.Max(allowed.R, r.R), Math.Max(allowed.B, r.B));
        layoutOk = !allowed.Intersects(xeneon);
        Log("touch monitor " + xeneon + ", mouse area " + allowed + (layoutOk ? "" : " -> they overlap, guard idle"));
    }

    static bool IsXeneon(Native.RECT r)
    {
        int w = r.R - r.L, h = r.B - r.T;
        return (w == 2560 && h == 720) || (w == 720 && h == 2560);
    }

    // ---------------------------------------------------------------- on / off
    void SetEnabled(bool on)
    {
        enabled = on;
        enabledItem.Checked = on;
        Log(on ? "switched on" : "switched off");
        ApplyState();
    }

    void CheckPause()
    {
        nextPauseCheck = clock.ElapsedMilliseconds + PauseCheckMs;
        bool found = false;
        foreach (var name in PauseFor)
        {
            // reads the process list only, does not open the game's process
            var list = Process.GetProcessesByName(name);
            if (list.Length > 0) found = true;
            foreach (var p in list) p.Dispose();
        }
        if (found == paused) return;
        paused = found;
        Log(paused ? "paused: a listed game is running" : "game closed, active again");
        ApplyState();
    }

    void ApplyState()
    {
        touching = pinned = false;
        samples.Clear();
        if (!Active) Release();
        UpdateListening();
        UpdateTray();
    }

    void SetTrayIcon()
    {
        bool light = TrayIcon.LightTaskbar();
        Color edge = Active ? (light ? Color.FromArgb(0, 150, 120) : Color.FromArgb(45, 212, 170))
            : paused ? Color.FromArgb(240, 178, 50) : Color.FromArgb(120, 128, 128, 128);
        IntPtr old = trayHandle;
        using (var bmp = TrayIcon.Draw(SystemInformation.SmallIconSize.Width, light, !Active, edge)) trayHandle = bmp.GetHicon();
        tray.Icon = Icon.FromHandle(trayHandle);
        if (old != IntPtr.Zero) Native.DestroyIcon(old);
    }

    void UpdateTray()
    {
        SetTrayIcon();
        tray.Text = observe ? "EdgeDeck Maussperre: nur Messung"
            : !enabled ? "EdgeDeck Maussperre: aus"
            : paused ? "EdgeDeck Maussperre: Pause (Spiel läuft)"
            : !layoutOk ? "EdgeDeck Maussperre: Monitor-Anordnung passt nicht"
            : "EdgeDeck Maussperre: aktiv";
    }

    void UpdateListening()
    {
        if (!IsHandleCreated || Active == listening) return;
        // usage page 0x0D (digitizer), usage 0x04 (touchscreen); INPUTSINK = also while another program is in front
        var d = new[] { new Native.RAWINPUTDEVICE {
            UsagePage = 0x0D, Usage = 0x04,
            Flags = Active ? RIDEV_INPUTSINK : RIDEV_REMOVE,
            Target = Active ? Handle : IntPtr.Zero } };
        if (Native.RegisterRawInputDevices(d, 1, (uint)Marshal.SizeOf(typeof(Native.RAWINPUTDEVICE)))) listening = Active;
        else Log("RegisterRawInputDevices failed, error " + Marshal.GetLastWin32Error());
    }

    // ---------------------------------------------------------------- cursor rectangle
    void SetClip(Native.RECT r)
    {
        if (observe) return;
        if (Native.ClipCursor(ref r)) mine = r;
    }

    void Release()
    {
        Native.RECT now;
        // only remove our own rectangle, never one that a game has set
        if (mine.HasValue && Native.GetClipCursor(out now) && now.Same(mine.Value)) Native.ReleaseClip(IntPtr.Zero);
        mine = null;
    }

    // true when another program confines the cursor and thereby already keeps it off the touch monitor
    bool HeldByOther()
    {
        Native.RECT now;
        if (!Native.GetClipCursor(out now)) return true;
        if (mine.HasValue && now.Same(mine.Value)) return false;
        return !now.Intersects(xeneon);
    }

    // A killed instance leaves its rectangle behind (mouse area, or one pixel during a touch). Remove it once at the
    // start, otherwise it would look like the rectangle of a game and the guard would leave it alone.
    void RemoveLeftover()
    {
        Native.RECT now;
        if (observe || !Active || !Native.GetClipCursor(out now)) return;
        if (now.Same(allowed) || (now.R - now.L <= 1 && now.B - now.T <= 1)) Native.ReleaseClip(IntPtr.Zero);
    }

    void Hold(Native.RECT want)
    {
        Native.RECT now;
        if (!Native.GetClipCursor(out now) || now.Same(want) || HeldByOther()) return;
        // Windows drops the rectangle on focus changes
        SetClip(want);
        if (touching) repairs++;
    }

    static Native.RECT Pixel(Native.POINT p) { return new Native.RECT(p.X, p.Y, p.X + 1, p.Y + 1); }

    // ---------------------------------------------------------------- main loop
    void Tick()
    {
        if (stopSignal.WaitOne(0)) { Close(); return; }
        long now = clock.ElapsedMilliseconds;
        if (now >= nextPauseCheck) CheckPause();
        if (!Active) return;

        if (touching)
        {
            Measure();
            if (now - lastReport > TouchEndMs) EndTouch();
            else if (pinned) Hold(Pixel(keep));
            return;
        }
        Hold(allowed);
        Native.POINT p;
        if (!Native.GetCursorPos(out p)) return;
        samples.Enqueue(new Sample { Ms = now, P = p });
        while (samples.Count > 8) samples.Dequeue();
    }

    void OnTouchReport()
    {
        if (!Active) return;
        lastReport = clock.ElapsedMilliseconds;
        if (!touching) StartTouch();
        reports++;
        Measure();
    }

    void StartTouch()
    {
        touching = true;
        touchStart = lastReport;
        reports = repairs = maxDx = maxDy = 0;
        foregroundBefore = Native.GetForegroundWindow();

        // Windows may already have moved the cursor when the first report arrives: use a slightly older position
        Native.GetCursorPos(out keep);
        foreach (var s in samples) if (touchStart - s.Ms >= SampleAgeMs) keep = s.P;

        pinned = !observe && allowed.Contains(keep) && !HeldByOther();
        if (pinned) { SetClip(Pixel(keep)); Native.SetCursorPos(keep.X, keep.Y); }
    }

    void Measure()
    {
        Native.POINT p;
        if (!Native.GetCursorPos(out p)) return;
        maxDx = Math.Max(maxDx, Math.Abs(p.X - keep.X));
        maxDy = Math.Max(maxDy, Math.Abs(p.Y - keep.Y));
    }

    void EndTouch()
    {
        Native.POINT end;
        Native.GetCursorPos(out end);
        touching = false;
        if (pinned)
        {
            bool other = HeldByOther();
            if (!other) { SetClip(allowed); Native.SetCursorPos(keep.X, keep.Y); }
        }
        if (verbose)
            Log(string.Format("touch {0} ms, {1} reports, cursor before {2},{3} after {4},{5}, largest jump {6}x{7}, on touch monitor {8}, held {9}, re-held {10}, focus changed {11}",
                lastReport - touchStart, reports, keep.X, keep.Y, end.X, end.Y, maxDx, maxDy, xeneon.Contains(end), pinned, repairs,
                Native.GetForegroundWindow() != foregroundBefore));
        pinned = false;
        samples.Clear();
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_INPUT) OnTouchReport();
        base.WndProc(ref m);        // WM_INPUT needs the default handling too (frees the report)
        if (m.Msg == WM_SETTINGCHANGE) SetTrayIcon();       // taskbar switched between light and dark
        if (m.Msg == WM_DISPLAYCHANGE) { Release(); ReadLayout(); ApplyState(); }
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        timer.Stop();
        enabled = false;
        ApplyState();
        tray.Visible = false;
        Log("stopped");
        base.OnFormClosed(e);
    }

    void Log(string text)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(logFile));
            File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + text + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }
}

static class Program
{
    const string MutexName = @"Local\EdgeDeckMouseGuard", StopName = @"Local\EdgeDeckMouseGuardStop";

    [STAThread]
    static int Main(string[] args)
    {
        // real pixels on every monitor (per-monitor DPI aware), before any window exists
        Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
        using (var stop = new EventWaitHandle(false, EventResetMode.AutoReset, StopName))
        {
            bool first;
            using (var mutex = new Mutex(true, MutexName, out first))
            {
                if (Array.IndexOf(args, "--stop") >= 0) { if (!first) stop.Set(); return 0; }
                if (!first) return 0;       // already running, not a failure for the scheduled task
                stop.Reset();
                // <project>\mouse-guard\bin\MouseGuard.exe -> <project>\logs\mouse-guard.log
                string root = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"..\.."));
                var guard = new Guard(Array.IndexOf(args, "--observe") >= 0, Array.IndexOf(args, "--log") >= 0,
                    Path.Combine(root, @"logs\mouse-guard.log"), stop);
                guard.FormClosed += delegate { Application.ExitThread(); };
                Application.Run();
                GC.KeepAlive(mutex);
                return 0;
            }
        }
    }
}
