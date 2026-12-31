// Dashboard layout (pages, widgets with size and grid position), edited on the screen in editor mode.
// Stored as layout.json in the project folder: no secrets, and Claude can read/adjust it.
// The browser knows which widgets exist (web/index.html); the server only checks the shape.
//
// Version 3: every widget has a fixed cell (col 0-11, row 0-1) on the 12 x 2 grid; empty cells stay empty.
// Version 2 files (order only, no col/row) are converted with the old packing rule. Same rules as web/layout.js.

import fs from "node:fs";
import path from "node:path";

export const MAX_PAGES = 6; // more page buttons do not fit into the right bar
const COLUMNS = 12;
const ROWS = 2;
const ID = /^[a-z0-9-]{1,32}$/;
const ICON = /^[A-Za-z]{1,24}$/;

// Old (version 2) rule, only for converting: widgets follow each other from the left; two half-height
// widgets in a row stack in one column block.
export function legacyPositions(widgets) {
  let x = 0;
  let open = null; // half-height widget in the top row still waiting for a partner below
  return widgets.map((w) => {
    if (w.rows >= 2) {
      open = null;
      const p = { col: x, row: 0 };
      x += w.cols;
      return p;
    }
    if (open) {
      const p = { col: open.col, row: 1 };
      x = open.col + Math.max(open.cols, w.cols);
      open = null;
      return p;
    }
    open = { col: x, cols: w.cols };
    const p = { col: x, row: 0 };
    x += w.cols;
    return p;
  });
}

// true if w (with col/row) lies inside the grid and does not overlap any of the placed widgets
export function fitsAt(placed, w) {
  if (w.col < 0 || w.row < 0 || w.col + w.cols > COLUMNS || w.row + w.rows > ROWS) return false;
  return placed.every((o) => w.col >= o.col + o.cols || o.col >= w.col + w.cols || w.row >= o.row + o.rows || o.row >= w.row + w.rows);
}

// first free cell for a widget, top row first, left to right (null = page full)
function firstSpot(placed, w) {
  for (let row = 0; row + w.rows <= ROWS; row++) {
    for (let col = 0; col + w.cols <= COLUMNS; col++) {
      if (fitsAt(placed, { ...w, col, row })) return { col, row };
    }
  }
  return null;
}

// Returns a clean copy or throws a German message for the editor.
export function normalizeLayout(input) {
  if (!input || typeof input !== "object" || !Array.isArray(input.pages)) throw new Error("Ungültiges Layout.");
  if (input.pages.length < 1 || input.pages.length > MAX_PAGES) throw new Error(`Es sind 1 bis ${MAX_PAGES} Seiten möglich.`);
  const pageIds = new Set();
  const pages = input.pages.map((p, i) => {
    if (!p || typeof p !== "object") throw new Error("Ungültige Seite.");
    const id = String(p.id || "");
    if (!ID.test(id) || pageIds.has(id)) throw new Error("Ungültige Seiten-ID.");
    pageIds.add(id);
    const name = String(p.name || "")
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 40) || `Seite ${i + 1}`;
    const icon = ICON.test(String(p.icon || "")) ? String(p.icon) : "grid";
    if (!Array.isArray(p.widgets)) throw new Error("Ungültige Widget-Liste.");
    const widgetIds = new Set(); // a widget may be on several pages, but only once per page
    const widgets = p.widgets.map((w) => {
      const wid = String(w?.id || "");
      if (!ID.test(wid) || widgetIds.has(wid)) throw new Error("Ein Widget ist auf einer Seite doppelt oder ungültig.");
      widgetIds.add(wid);
      // older layouts only had a width ("span") and were always full height
      const cols = Number(w.cols ?? w.span);
      const rows = w.rows === undefined ? 2 : Number(w.rows);
      if (!Number.isInteger(cols) || cols < 1 || cols > COLUMNS) throw new Error("Ungültige Widget-Breite.");
      if (rows !== 1 && rows !== 2) throw new Error("Ungültige Widget-Höhe.");
      const size = /^[skml]$/.test(String(w.size || "")) ? String(w.size) : null;
      const hasPos = Number.isInteger(w.col) && Number.isInteger(w.row);
      return { id: wid, size, cols, rows, col: hasPos ? w.col : null, row: hasPos ? w.row : null };
    });
    // version 2 page (no positions at all): convert with the old packing rule
    if (widgets.length && widgets.every((w) => w.col === null)) {
      legacyPositions(widgets).forEach((pos, k) => Object.assign(widgets[k], pos));
    }
    const placed = [];
    for (const w of widgets) {
      if (w.col === null) Object.assign(w, firstSpot(placed, w) || { col: -1, row: -1 });
      if (!fitsAt(placed, w)) throw new Error(`Auf „${name}“ ist nicht genug Platz.`);
      placed.push(w);
    }
    return { id, name, icon, widgets };
  });
  return { version: 3, pages };
}

export function createLayoutStore(root, log) {
  const file = path.join(root, "layout.json");

  function read() {
    let raw;
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      return null; // no saved layout -> the page uses its built-in default
    }
    try {
      return normalizeLayout(JSON.parse(raw));
    } catch (err) {
      log.warn(`layout.json ignored: ${err.message}`);
      return null;
    }
  }

  function write(layout) {
    const clean = normalizeLayout(layout);
    const text = JSON.stringify(clean, null, 2) + "\n";
    const tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, text);
      fs.renameSync(tmp, file);
    } catch {
      // OneDrive can briefly lock the target; fall back to a direct write
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        /* ignore */
      }
      fs.writeFileSync(file, text);
    }
    return clean;
  }

  function reset() {
    fs.rmSync(file, { force: true });
  }

  // Notice edits made outside the dashboard (e.g. by Claude) and hand them to the caller.
  function watch(onChange) {
    let last = JSON.stringify(read());
    let timer = null;
    try {
      const watcher = fs.watch(root, (_event, name) => {
        if (name !== "layout.json") return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          const now = read();
          const key = JSON.stringify(now);
          if (key === last) return;
          last = key;
          onChange(now);
        }, 300);
      });
      watcher.on("error", (err) => log.warn(`layout watch: ${err.message}`));
    } catch (err) {
      log.warn(`layout watch unavailable: ${err.message}`);
    }
    return {
      remember(layout) {
        last = JSON.stringify(layout);
      },
    };
  }

  return { file, read, write, reset, watch };
}
