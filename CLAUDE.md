# EdgeDeck – notes for Claude

Local touch dashboard for the CORSAIR XENEON EDGE (2560x720, 32:9, 14.5", touchscreen), shown in Microsoft Edge
kiosk mode on that screen (Windows desktop mode, no iCUE). Private notes of the owner, if any, are in `CLAUDE.local.md`.

## Working on this project

- **UI text is German** (all labels, toasts, errors shown on the screen). Code comments and these docs: English;
  `README.md` is German.
- The owner throws in ideas while you work: queue them, finish the current thing, then go one by one. Don't stop to
  ask unless a decision is really theirs (credentials, things that cost money, irreversible actions).
- Go MVP first, then single modules, and let the owner verify each on the real screen.
- **Nothing personal in tracked files** (names, places, user paths, account names, private projects): personal settings
  go to `edgedeck.local.json`, private notes to `CLAUDE.local.md`; both are ignored by Git. Screenshots show invented data.
- It is a **touchscreen**: big tap targets (≥ 3 rem), swipe-friendly, no hover-only UI.
- Keep `claude-feed.json` (ignored by Git) updated while you work: it is what the Claude widget shows ("waiting for you" items
  of kind `question` also raise a notification). Format: `{updatedAt, status:{state,text,since}, items:[{id,time,kind,title,text,chatId?}]}`.

## Version control

- Keep the project folder out of OneDrive (file locks, constant sync of logs/node_modules, Git inside a synced
  folder). The autostart tasks store its full path: after moving the folder, re-run `install-autostart.ps1` from the new place.
- Branch `main`, remote `origin` on GitHub. `core.autocrlf=false` for this repo: files stay as written. `logs/` and
  `node_modules/` are ignored. Commit only when the owner asks for it.

## Run, restart, logs

- Autostart (scheduled tasks, created by `install-autostart.ps1`): "EdgeDeck Server" runs `run-server.ps1`
  (`node --watch-path=server --watch-path=modules server/index.js`, output to `%LOCALAPPDATA%\EdgeDeck\logs\server.log`),
  "EdgeDeck Anzeige" runs `show-on-edge.ps1 -WaitForServer` (opens the kiosk window on the Xeneon only: waits for that
  monitor, closes the window while it is disconnected and reopens it afterwards; Alt+F4 by the user stays closed; hides its taskbar button,
  hides the Windows taskbar on the Xeneon only (`-RestoreTaskbar` shows it again), turns off the Windows edge gestures for the dashboard window (swipe up = Start menu;
  window property `System.EdgeGesture.DisableTouchWhenFullscreen`, works only while the window is active), reopens it if it shows an error page; needs the task without time limit → re-run `install-autostart.ps1` once),
  "EdgeDeck Maussperre" runs `mouse-guard/bin/MouseGuard.exe` (the installer builds it when missing or outdated).
- `neustart.cmd` restarts server + kiosk window + mouse guard. `start.cmd` runs the server in a visible console (to see errors).
- Live changes: files in `web/` reload the dashboard by themselves (CSS without reload); `server/` and `modules/`
  restart the server. Seen on this PC: a deploy that **adds new files/folders** sometimes left the server stopped –
  re-save an existing server file (or run `neustart.cmd`) and check that the module logs got new lines.
- The server retries for 60 s if port 47800 is still busy after a restart. Unexpected errors go to
  `logs/server-errors.log`; module diagnostics to `logs/<module>.log` (never message contents – app/device names only).
- `edgedeck.config.json`: port, active `modules`, per-module settings; `edgedeck.local.json` (optional, same structure,
  ignored by Git) overrides single values. Not watched – restart after editing.

## Architecture

- `server/index.js`: HTTP + WebSocket on 127.0.0.1:47800 only. Host header must be `127.0.0.1:47800`/`localhost:47800`
  (DNS rebinding), WebSocket Origin must be the dashboard itself. Modules expose fixed actions only.
  Built-in modules: `notify` (notification store, `%APPDATA%\edgedeck\notifications.json`), `system`
  (shutdown/restart with confirm + 10 s, cancel), `layout` (save/reset `layout.json`). Also serves
  `/layout-data.js` (saved layout before first paint) and `/app-icon/<discord|steam|claude|windows|phonelink>`
  (installed app icons via `server/appicons.ps1`, result in `logs/appicons.log`).
- Modules: `modules/<id>/server.js` default export `create(ctx)` → `{start, stop, command(action, params)}`.
  `ctx = {id, config, root, log, secrets, readSecrets, saveSecrets, publish(state), emit(event,data), notify(n), route(handler)}`.
  `route` serves GET `/api/<id>/...`. Windows tools are started by full path (`server/winpaths.js`).
- Windows access goes through **Windows PowerShell 5.1 helpers** (WinRT via `AsTask` reflection), JSON lines on stdout:
  media (SMTC, thumbnails), winnotify (UserNotificationListener), phone (Bluetooth: paired phone, connected,
  battery via PnP property `{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2`), timer (`toast.ps1`: Windows alarm toast).
- Modules: weather (Open-Meteo + air quality), discord (local RPC over named pipe, OAuth; secret in
  `%APPDATA%\edgedeck\secrets.json` – never read or print it), media, claude (feed + `claude://` links),
  steam (local files: downloads, last 5 games, art from librarycache), winnotify, phone, timer, pc (CPU/GPU load).
- Web: `web/index.html` holds every panel once (`#p-<id>`, `data-sizes="s:3x1,m:3x2,..."`, `data-size` default);
  panels not on a default page live in `#widgetStore`. `web/layout.js` places them on a 12 x 2 grid: layout
  version 3 gives every widget a fixed `col`/`row`, gaps stay empty, overlaps are rejected (`fitsAt`, same rule in
  `server/layout.js`). Version 2 files (order only) are converted with the old packing rule (`legacyPositions`).
  Editor: drag snaps to the cell under the widget's corner; taken place → `nearestSpot()` picks a free one.
  A widget may be on several pages (unique per page only). Its panel exists once (module code uses its ids): it sits
  on the page being looked at (`EdgeLayout.focus`, called by the pager), other pages show a mirror = id-less copy
  (`.mirror[data-w]`, ids moved to `data-mid`, `inert`), refreshed when a swipe starts. app.css matches mirrors via
  `:is(#p-x, [data-mid="p-x"])` – keep that form for new widget id selectors. Modules that render by size can
  listen to `edgedeck:widgets` (panel moved to a page where it has another size).
  `web/editor.js` = edit mode (pencil in the right bar). `web/pager.js` pages/minimap, `web/rail.js` right bar,
  `web/notifications.js` toasts + bell list (design "A", animations), `web/modules/<id>.js` widget code
  registered with `EdgeDeck.register(id, {init, update, tick})`.
- Browser swipe-back is off twice: `overscroll-behavior: none` on html/body and `--disable-features=OverscrollHistoryNavigation`
  in `show-on-edge.ps1` (the old switch `--overscroll-history-navigation=0` is gone from Chromium). Swiping between the pages is the pager's own scroll snapping and not affected.
- Each widget needs a compact layout for its S size (`.panel[data-rows="1"] ...` in `web/app.css`) and must not
  overflow at any of its sizes.

## Mouse guard (`mouse-guard/`, 2026-12-31)

- Small C# tray program, separate from server and kiosk window: keeps the mouse off the Xeneon and holds the cursor
  still during a touch. `build.ps1` compiles it with the csc.exe that is part of Windows (C# 5) to `mouse-guard/bin/`.
- Hard rule: must not cause trouble with games, Valorant (Vanguard) above all. Therefore no mouse/keyboard
  hook, no SendInput, no driver, no access to other processes: only `ClipCursor`/`SetCursorPos` and listening to touch
  via Raw Input. It lets go of everything while a `PauseFor` program (Valorant) runs and leaves a game's own clip alone.
- Works because the two main monitors form one rectangle (0,0-6000,1440) that does not cover the Xeneon. Another monitor
  arrangement can make it go idle (see `logs/mouse-guard.log`).
- Switches: `--observe` (only measure), `--log` (log every touch), `--stop`. End it with `--stop`, not by killing it (the clip would stay). Verified
  on the real screen 2026-12-31: jump up to 1700 px without it, none in 21 touches with it. Not tested: the real
  Valorant (only a stand-in process), other games, long drags.
- It does not handle keyboard focus: taps did change the foreground window in the measurement without the guard.

## Open items (as of 2026-12-07 evening)

- Claude usage bars removed from the widget (2026-12-07): the status line only runs in the Claude Code CLI, so
  the numbers are stale for anyone working in the desktop app. `integrations/claude-statusline.mjs`
  and the `statusLine` entry in `%USERPROFILE%\.claude\settings.json` stay (terminal status line only).
- Not verified on the real PC yet: error-page recovery (`show-on-edge.ps1`); notification logos surviving a
  server restart (winnotify saves them to `%APPDATA%\edgedeck\logos\<hash>.<ext>` since 2026-12-07, served at
  `/api/winnotify/logo?h=<hash>`; the helper sends an app's logo with its first new notification per run).
  Verified 2026-12-07: taskbar hiding (also after 5+ min), restart/shutdown 10 s countdown, redesigned phone
  widget, timer alarm, free grid placement.
- PC load widget (`modules/pc`, 2026-12-07): CPU/RAM from Node `os`, NVIDIA GPU from `nvidia-smi` (System32), every
  2 s, 1 min history kept on the server. No CPU temperature on purpose: needs a hardware driver (LibreHardwareMonitor's
  WinRing0 is flagged by Defender); if it is wanted later, read HWiNFO's shared memory instead.
