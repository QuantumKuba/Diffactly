// Electron main process: windows, menus, the engine, files, dialogs and secrets.
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, safeStorage, shell, clipboard, screen } from "electron";
import { promises as fs, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, basename } from "node:path";
import { Engine } from "./engine";
import { installMenu, focusedWindow, type MenuState } from "./menu";
import { installSessions, sessionsToRestore } from "./sessions";

const engine = new Engine();
const menuStates = new Map<number, MenuState>();
/** Files to open once a window is ready to receive them. */
const pendingOpen = new Map<number, string[]>();

app.setName("Diffactly");
if (process.platform === "win32") app.setAppUserModelId("Minimal.Diffactly");

// MARK: Windows

function filesFromArgs(argv: string[], cwd: string): string[] {
  // argv[0] is the executable; in development argv[1] is the app folder.
  const args = argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith("-"));
  return args.map((a) => resolve(cwd, a)).filter((p) => existsSync(p));
}

function windowBoundsFile() { return join(app.getPath("userData"), "window.json"); }

function savedBounds(): Electron.Rectangle | undefined {
  try {
    const b = JSON.parse(readFileSync(windowBoundsFile(), "utf8"));
    const area = screen.getDisplayMatching(b).workArea;
    const visible = b.x < area.x + area.width && b.y < area.y + area.height && b.x + b.width > area.x && b.y + b.height > area.y;
    return visible ? b : undefined;
  } catch { return undefined; }
}

function createWindow(files: string[] = []): BrowserWindow {
  const bounds = BrowserWindow.getAllWindows().length === 0 ? savedBounds() : undefined;
  const win = new BrowserWindow({
    width: bounds?.width ?? 1200,
    height: bounds?.height ?? 760,
    x: bounds?.x,
    y: bounds?.y,
    minWidth: 760,
    minHeight: 440,
    show: false,
    title: "Diffactly",
    icon: join(__dirname, "icon.png"),
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
    webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  if (files.length) pendingOpen.set(win.webContents.id, files);
  win.once("ready-to-show", () => win.show());
  win.on("focus", () => refreshMenu());
  win.on("close", () => {
    if (BrowserWindow.getAllWindows().length === 1) {
      try { writeFileSync(windowBoundsFile(), JSON.stringify(win.getNormalBounds())); } catch { /* not worth failing a close */ }
    }
  });
  const id = win.webContents.id;
  win.on("closed", () => { menuStates.delete(id); pendingOpen.delete(id); });
  // Links open in the browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.loadFile(join(__dirname, "index.html"));
  if (process.env.DIFFACTLY_SCREENSHOT) captureForTests(win, process.env.DIFFACTLY_SCREENSHOT);
  return win;
}

function sendCommand(id: string, win = focusedWindow()) {
  if (!win) {
    if (id === "newWindow" || id === "newTab") createWindow();
    return;
  }
  if (id === "newWindow") { createWindow(); return; }
  win.webContents.send("command", id);
}

let menuTimer: NodeJS.Timeout | undefined;
function refreshMenu() {
  clearTimeout(menuTimer);
  menuTimer = setTimeout(() => {
    const win = focusedWindow();
    installMenu((win && menuStates.get(win.webContents.id)) ?? {}, (id) => sendCommand(id));
  }, 30);
}

function openFiles(files: string[]) {
  if (!files.length) return;
  const win = focusedWindow();
  if (!win) { createWindow(files); return; }
  if (win.isMinimized()) win.restore();
  win.focus();
  win.webContents.send("open-files", files);
}

/**
 * Test hook: DIFFACTLY_SCREENSHOT=out.png [DIFFACTLY_EVAL=script.js] runs the script in the
 * page (it may return a promise), saves a screenshot and quits. Used by the smoke tests.
 */
function captureForTests(win: BrowserWindow, out: string) {
  win.webContents.once("did-finish-load", async () => {
    let code = 0;
    try {
      await new Promise((r) => setTimeout(r, 1500));
      if (process.env.DIFFACTLY_EVAL) {
        const result = await win.webContents.executeJavaScript(readFileSync(process.env.DIFFACTLY_EVAL, "utf8"));
        if (result !== undefined) console.log(typeof result === "string" ? result : JSON.stringify(result));
      }
      await new Promise((r) => setTimeout(r, 600));
      // Headless X servers sometimes fail a capture (UnknownVizError); try again.
      for (let attempt = 1; ; attempt++) {
        try {
          writeFileSync(out, (await win.webContents.capturePage()).toPNG());
          break;
        } catch (e) {
          if (attempt >= 4) throw e;
          await new Promise((r) => setTimeout(r, 500 * attempt));
        }
      }
    } catch (e) {
      console.error(e);
      code = 1;
    }
    app.exit(code);
  });
}

// MARK: IPC

function senderWindow(e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  return BrowserWindow.fromWebContents(e.sender) ?? undefined;
}

ipcMain.handle("engine:call", (_e, method: string, params: unknown) => engine.request(method, params).result);

const streams = new Map<string, number>();
ipcMain.handle("engine:stream", async (e, key: string, method: string, params: unknown) => {
  const { id, result } = engine.request(method, params, (event) => {
    if (!e.sender.isDestroyed()) e.sender.send("engine:event", key, event);
  });
  streams.set(key, id);
  try { return await result; } finally { streams.delete(key); }
});
ipcMain.on("engine:cancel", (_e, key: string) => {
  const id = streams.get(key);
  if (id !== undefined) engine.cancel(id);
});

class NotTextError extends Error {}

/** Reads a text file the way the macOS app does: refuses binaries, then UTF-8, UTF-16 (BOM) or Windows-1252. */
async function readText(path: string): Promise<string> {
  const data = await fs.readFile(path);
  if (data.length >= 2 && data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data.subarray(2));
  if (data.length >= 2 && data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data.subarray(2));
  if (data.subarray(0, 8000).includes(0)) throw new NotTextError(`“${basename(path)}” doesn’t look like a text file. Diffactly compares text.`);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(data);
  } catch {
    return new TextDecoder("windows-1252").decode(data);
  }
}

ipcMain.handle("fs:readText", (_e, path: string) => readText(path));
ipcMain.handle("fs:writeText", async (_e, path: string, text: string) => {
  // Write then rename, so a crash never leaves half a file.
  const tmp = `${path}.${process.pid}.tmp`;
  await fs.writeFile(tmp, text, "utf8");
  await fs.rename(tmp, path);
});
ipcMain.handle("fs:mkdir", (_e, path: string) => fs.mkdir(path, { recursive: true }).then(() => undefined));
ipcMain.handle("fs:remove", (_e, path: string) => fs.rm(path, { recursive: true, force: true }));
ipcMain.handle("fs:rename", (_e, from: string, to: string) => fs.rename(from, to));
ipcMain.handle("fs:copy", (_e, from: string, to: string) => fs.cp(from, to, { recursive: true }));
ipcMain.handle("fs:exists", (_e, path: string) => existsSync(path));
ipcMain.handle("fs:stat", async (_e, path: string) => {
  try {
    const s = await fs.stat(path);
    return { isDirectory: s.isDirectory(), isFile: s.isFile(), size: s.size, mtimeMs: s.mtimeMs };
  } catch { return null; }
});
ipcMain.handle("fs:list", async (_e, dir: string, recursive = false) => {
  const out: string[] = [];
  async function walk(d: string, depth: number) {
    for (const entry of await fs.readdir(d, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const full = join(d, entry.name);
      if (entry.isDirectory()) { if (recursive && depth < 8) await walk(full, depth + 1); } else out.push(full);
    }
  }
  await walk(dir, 0);
  return out;
});

ipcMain.handle("dialog:open", async (e, options: Electron.OpenDialogOptions) => {
  const win = senderWindow(e);
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle("dialog:save", async (e, options: Electron.SaveDialogOptions) => {
  const win = senderWindow(e);
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
  return r.canceled ? null : r.filePath ?? null;
});
ipcMain.handle("dialog:message", async (e, options: Electron.MessageBoxOptions) => {
  const win = senderWindow(e);
  return (win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)).response;
});

ipcMain.handle("shell:showItem", (_e, path: string) => shell.showItemInFolder(path));
ipcMain.handle("shell:openExternal", (_e, url: string) => { if (/^https?:/.test(url)) return shell.openExternal(url); });
ipcMain.handle("clipboard:read", () => clipboard.readText());
ipcMain.handle("clipboard:write", (_e, text: string) => clipboard.writeText(text));

// API keys, encrypted with the OS keystore (Keychain, DPAPI, libsecret/kwallet).
function secretsFile() { return join(app.getPath("userData"), "secrets.json"); }
function readSecrets(): Record<string, string> {
  try { return JSON.parse(readFileSync(secretsFile(), "utf8")); } catch { return {}; }
}
ipcMain.handle("secrets:get", (_e, key: string) => {
  const stored = readSecrets()[key];
  if (!stored) return "";
  try {
    return stored.startsWith("enc:") ? safeStorage.decryptString(Buffer.from(stored.slice(4), "base64")) : stored.slice(6);
  } catch { return ""; }
});
ipcMain.handle("secrets:set", (_e, key: string, value: string) => {
  const all = readSecrets();
  if (!value) delete all[key];
  // shortcut: without an OS keystore (some bare Linux sessions) the key is stored unencrypted in the profile.
  else all[key] = safeStorage.isEncryptionAvailable() ? "enc:" + safeStorage.encryptString(value).toString("base64") : "plain:" + value;
  writeFileSync(secretsFile(), JSON.stringify(all), { mode: 0o600 });
});

ipcMain.handle("app:info", () => ({
  version: app.getVersion(), platform: process.platform, arch: process.arch,
  userData: app.getPath("userData"), documents: app.getPath("documents"), temp: app.getPath("temp"),
}));
ipcMain.handle("app:pendingFiles", (e) => {
  const files = pendingOpen.get(e.sender.id) ?? [];
  pendingOpen.delete(e.sender.id);
  return files;
});
ipcMain.handle("app:addRecent", (_e, path: string) => app.addRecentDocument(path));
ipcMain.on("theme:set", (_e, source: "system" | "dark" | "light") => { nativeTheme.themeSource = source; });
ipcMain.on("menu:state", (e, state: MenuState) => {
  menuStates.set(e.sender.id, state);
  if (focusedWindow()?.webContents.id === e.sender.id) refreshMenu();
});
ipcMain.on("window:title", (e, title: string) => senderWindow(e)?.setTitle(title));
ipcMain.on("window:new", (_e, files?: string[]) => createWindow(files ?? []));
ipcMain.on("window:close", (e) => senderWindow(e)?.close());
ipcMain.on("window:focus", (e) => senderWindow(e)?.focus());

// Asks each window to save before quitting (sessions save themselves as you work).
ipcMain.handle("app:windows", () => BrowserWindow.getAllWindows().length);

// MARK: Lifecycle

// Smoke tests run side by side: each gets its own profile and skips the single-instance lock.
const testing = !!process.env.DIFFACTLY_SCREENSHOT;
if (testing) app.setPath("userData", join(app.getPath("temp"), `diffactly-test-${process.pid}`));

if (!testing && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv, cwd) => {
    const files = filesFromArgs(argv, cwd);
    if (files.length) openFiles(files);
    else {
      const win = focusedWindow();
      if (win) { if (win.isMinimized()) win.restore(); win.focus(); } else createWindow();
    }
  });
  app.on("open-file", (e, path) => {
    e.preventDefault();
    if (app.isReady()) openFiles([path]); else initialFiles.push(path);
  });
  const initialFiles: string[] = [];
  installSessions();
  app.whenReady().then(() => {
    refreshMenu();
    // The sessions open at the last quit come back, each in its own window.
    const restored = testing ? [] : sessionsToRestore();
    createWindow([...restored.slice(0, 1), ...initialFiles, ...filesFromArgs(process.argv, process.cwd())]);
    for (const path of restored.slice(1)) createWindow([path]);
    app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
  app.on("will-quit", () => engine.stop());
}
