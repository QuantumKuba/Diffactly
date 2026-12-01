// Saved sessions on disk (port of SessionPackage in SessionArchive.swift), plus
// which window has which session open, so a session is never open in two
// windows at once and the sessions open at quit come back at the next launch.
//
//   Thesis.diffactly/
//     Session.json                      tabs, settings, comments, AI versions…
//     Tabs/<tab id>/left.tex            each tab's texts, as plain files
//     Tabs/<tab id>/right.tex
//     Tabs/<tab id>/References/<id>.txt attached reference documents
//
// The renderer builds Session.json (in the macOS app's exact encoding); this
// side reads and writes the folder. Writes are synchronous so a window that's
// closing can save on its way out (see `session:writeSync`).
import { app, BrowserWindow, ipcMain } from "electron";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

export const manifestName = "Session.json";
export const tabsFolder = "Tabs";
const currentFormat = 1;

type Manifest = { format: number; tabs: { id: string; left: { textFile: string }; right: { textFile: string }; references?: { textFile: string }[] }[] };
export type ReadResult = { manifest?: unknown; texts?: Record<string, string>; error?: string };

/** A relative path that stays inside the package. */
export function isSafe(path: string): boolean {
  return !!path && !/^[\\/]/.test(path) && !/^[a-zA-Z]:/.test(path) && !path.split(/[\\/]/).includes("..");
}

/** The package a path names: the folder itself, or the folder of a Session.json picked inside it. */
export function packagePath(path: string): string {
  const p = resolve(path);
  return basename(p) === manifestName ? dirname(p) : p;
}

// MARK: Reading

export function readSession(path: string): ReadResult {
  const dir = packagePath(path);
  const name = basename(dir);
  let data: string;
  try { data = readFileSync(join(dir, manifestName), "utf8"); } catch { return { error: `“${name}” isn’t a Diffactly session.` }; }
  let manifest: Manifest;
  try { manifest = JSON.parse(data); } catch { return { error: `“${name}” isn’t a Diffactly session.` }; }
  if (typeof manifest?.format !== "number") return { error: `“${name}” isn’t a Diffactly session.` };
  if (manifest.format > currentFormat) return { error: `“${name}” was saved by a newer version of Diffactly. Update Diffactly to open it.` };
  const damaged = (reason: string) => ({ error: `“${name}” is damaged and can’t be opened (${reason}).` });
  const missing = checkShape(manifest);
  if (missing) return damaged(`no “${missing}”`);

  const texts: Record<string, string> = {};
  const tabTexts = new Set(manifest.tabs.flatMap((t) => [t.left.textFile, t.right.textFile]));
  for (const path of textFiles(manifest)) {
    if (path in texts) continue;
    if (!isSafe(path)) return damaged("a text is stored outside the session");
    try {
      // Like String(decoding:as:): never refuses a text over an odd byte.
      texts[path] = new TextDecoder("utf-8").decode(readFileSync(join(dir, path)));
    } catch {
      if (tabTexts.has(path)) return { error: `“${name}” is missing one of its texts (${path}).` };
      texts[path] = ""; // A reference's copy is only a fallback for its file.
    }
  }
  return { manifest, texts };
}

/** The first required key that's missing (what Swift's decoder would refuse), if any. */
function checkShape(m: Manifest): string | undefined {
  if (!Array.isArray(m.tabs)) return "tabs";
  for (const tab of m.tabs) {
    for (const key of ["id", "title", "left", "right", "view", "comments", "highlights", "suggestions", "references"] as const) {
      if ((tab as Record<string, unknown>)[key] === undefined) return key;
    }
    for (const side of [tab.left, tab.right]) if (typeof side?.textFile !== "string") return "textFile";
    if (!Array.isArray(tab.references) || tab.references.some((r) => typeof r?.textFile !== "string")) return "references";
  }
  return undefined;
}

/** Every text file the manifest refers to: the tabs' texts, then the references'. */
function textFiles(m: Manifest): string[] {
  return [...m.tabs.flatMap((t) => [t.left.textFile, t.right.textFile]), ...m.tabs.flatMap((t) => (t.references ?? []).map((r) => r.textFile))];
}

// MARK: Writing

/** Writes a file by writing a temporary one and renaming it over, so a failed write never leaves half a file. */
function writeAtomically(file: string, text: string) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, "utf8");
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/**
 * Writes a session. With `previous` (what was last written there) only texts
 * that changed are rewritten and files the session no longer uses are removed;
 * without, the whole package is written beside it and then put in its place,
 * so whatever was there survives a save that fails.
 */
export function writeSession(path: string, manifestJSON: string, texts: Record<string, string>, previous: Record<string, string> | null) {
  for (const p of Object.keys(texts)) if (!isSafe(p)) throw new Error(`A text would be stored outside the session (${p}).`);
  const dir = packagePath(path);
  if (!previous) {
    const stamp = `${process.pid}-${Date.now()}`;
    const fresh = `${dir}.saving-${stamp}`;
    const old = `${dir}.replaced-${stamp}`;
    try {
      writeTexts(fresh, texts, null);
      writeFileSync(join(fresh, manifestName), manifestJSON, "utf8");
    } catch (e) {
      rmSync(fresh, { recursive: true, force: true });
      throw e;
    }
    const replacing = existsSync(dir);
    if (replacing) renameSync(dir, old);
    try {
      renameSync(fresh, dir);
    } catch (e) {
      if (replacing) renameSync(old, dir);
      rmSync(fresh, { recursive: true, force: true });
      throw e;
    }
    if (replacing) rmSync(old, { recursive: true, force: true });
    return;
  }
  if (existsSync(dir) && !statSync(dir).isDirectory()) rmSync(dir);
  writeTexts(dir, texts, previous);
  // Last, so the manifest never refers to a text that isn't there yet.
  writeAtomically(join(dir, manifestName), manifestJSON);
  removeUnusedFiles(dir, texts);
}

function writeTexts(dir: string, texts: Record<string, string>, previous: Record<string, string> | null) {
  mkdirSync(dir, { recursive: true });
  for (const [path, text] of Object.entries(texts)) {
    const file = join(dir, path);
    if (previous?.[path] === text && existsSync(file)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeAtomically(file, text);
  }
}

/** Deletes texts of tabs and references that are gone (only under Tabs/), then the folders that leaves empty. */
function removeUnusedFiles(dir: string, texts: Record<string, string>) {
  const folders: string[] = [];
  const walk = (folder: string, rel: string) => {
    let entries;
    try { entries = readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(folder, e.name), path = `${rel}/${e.name}`;
      if (e.isDirectory()) { folders.push(full); walk(full, path); } else if (!(path in texts)) rmSync(full, { force: true });
    }
  };
  walk(join(dir, tabsFolder), tabsFolder);
  // Deepest first, so a folder emptied by removing its subfolders goes too.
  for (const folder of folders.sort((a, b) => b.length - a.length)) {
    try { if (readdirSync(folder).length === 0) rmdirSync(folder); } catch { /* still in use */ }
  }
}

// MARK: Windows and their sessions

/** The session each window has open, by window (web contents id). */
const owners = new Map<number, string>();
const key = (path: string) => { const p = packagePath(path); return process.platform === "linux" ? p : p.toLowerCase(); };
let quitting = false;

function restoreFile() { return join(app.getPath("userData"), "sessions.json"); }
function persistOpen() {
  try { writeFileSync(restoreFile(), JSON.stringify([...new Set(owners.values())])); } catch { /* only a convenience */ }
}

/** The sessions that were open when the app last quit (each gets a window again). */
export function sessionsToRestore(): string[] {
  try {
    const paths = JSON.parse(readFileSync(restoreFile(), "utf8"));
    return Array.isArray(paths) ? paths.filter((p): p is string => typeof p === "string" && existsSync(join(p, manifestName))) : [];
  } catch { return []; }
}

function ownerOf(path: string): BrowserWindow | undefined {
  const k = key(path);
  for (const [id, p] of owners) {
    if (key(p) !== k) continue;
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.id === id);
    if (win) return win;
    owners.delete(id);
  }
  return undefined;
}

export function installSessions() {
  app.on("before-quit", () => { quitting = true; });
  app.on("browser-window-created", (_e, win) => {
    const id = win.webContents.id;
    win.on("closed", () => {
      if (!owners.has(id)) return;
      owners.delete(id);
      // A window closed while the app keeps running doesn't come back; one open at quit does
      // (closing the last window quits the app outside macOS).
      if (!quitting && (process.platform === "darwin" || BrowserWindow.getAllWindows().length > 0)) persistOpen();
    });
  });

  ipcMain.handle("session:read", (_e, path: string) => readSession(path));
  const write = (path: string, manifest: string, texts: Record<string, string>, previous: Record<string, string> | null) => {
    try { writeSession(path, manifest, texts, previous); return {}; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  };
  ipcMain.handle("session:write", (_e, ...args: Parameters<typeof write>) => write(...args));
  ipcMain.on("session:writeSync", (e, ...args: Parameters<typeof write>) => { e.returnValue = write(...args); });

  /** Whether another window has the session open; that window comes forward. */
  ipcMain.handle("session:openElsewhere", (e, path: string) => {
    const win = ownerOf(path);
    if (!win || win.webContents.id === e.sender.id) return false;
    if (win.isMinimized()) win.restore();
    win.focus();
    return true;
  });
  /** This window now has `path` open (undefined: none). A window that had it loses it ("sessionTaken:" command). */
  ipcMain.on("session:claim", (e, path?: string) => {
    if (path) {
      const other = ownerOf(path);
      if (other && other.webContents.id !== e.sender.id) {
        owners.delete(other.webContents.id);
        other.webContents.send("command", `sessionTaken:${path}`);
      }
      owners.set(e.sender.id, path);
    } else {
      owners.delete(e.sender.id);
    }
    persistOpen();
  });
}
