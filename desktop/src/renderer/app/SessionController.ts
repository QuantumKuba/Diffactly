// Saved sessions (port of SessionController.swift): saves the tabs of a window
// as a `.diffactly` session, opens sessions into windows, and keeps them saved:
// after any change (once things are quiet for a moment), when a tab closes, and
// when the window closes or the app quits.
//
// On macOS each tab was a window and one controller served them all; here each
// window runs its own page, so each has a controller and at most one session,
// which all its tabs belong to (a new tab joins it). The main process knows
// which window has which session open (a session opened again comes forward
// instead), and reopens the sessions that were open at quit.
//
// Closing a tab removes it from its session; closing the window (or quitting)
// keeps every tab, ready for the session to be reopened.
import { tabSetup, type Tab, type WindowModel } from "./WindowModel";
import { commands, fileOpeners, menuState, windowSetup } from "./extensions";
import { native, isMac } from "../lib/platform";
import { prefs } from "../lib/prefs";
import { commentsOf } from "../model/TextComment";
import { rewriteSession } from "../model/RewriteSession";
import { DiffDocument, basename, dirname, joinPath } from "../model/DiffDocument";
import { captureTab, restoreTab } from "../model/SessionCapture";
import { suggestionsOf } from "../model/AISuggestion";
import { sourceMarks } from "../model/SourceMarks";
import { passageLinks } from "../model/PassageLinks";
import {
  currentFormat, encodeManifest, isSessionPath, packagePath, removeTabs, replaceTab, sessionName,
  type SessionManifest, type SessionPackage, type SessionTab,
} from "../model/SessionArchive";

type Session = {
  path: string;
  /** As last read or saved, plus the latest state of tabs that just closed. */
  package: SessionPackage;
  /** The texts on disk (undefined before the first save). */
  written?: Record<string, string>;
  /** What was last written, to skip saves that would change nothing. */
  writtenKey?: string;
  /** The last save failed (its error was shown; later ones aren't, until one works). */
  failed: boolean;
};

/** A session in File ▸ Open Recent Session. */
export type RecentSession = { path: string };

export const autosaveDelay = 1500;
export const recentLimit = 12;
const recentsKey = "sessions.recent";

let appVersion: string | undefined;
void native.app.info().then((i) => { appVersion = i.version; }, () => undefined);

const samePath = (a: string, b: string) => (isMac || !/^\//.test(a) ? a.toLowerCase() === b.toLowerCase() : a === b);
const keyOf = (pkg: SessionPackage) => encodeManifest(pkg.manifest) + "\u0000" + JSON.stringify(Object.entries(pkg.texts).sort(([a], [b]) => (a < b ? -1 : 1)));

async function alert(title: string, message: string) {
  await native.dialog.message({ type: "warning", message: title, detail: message, buttons: ["OK"] });
}

// MARK: Recent sessions (shared by every window)

export function recents(): RecentSession[] {
  const saved = prefs.get<RecentSession[]>(recentsKey, []);
  return Array.isArray(saved) ? saved.filter((r) => typeof r?.path === "string") : [];
}
const saveRecents = (list: RecentSession[]) => prefs.set(recentsKey, list);

/** Labels for the menu: the name, plus its folder where two share a name. */
export function menuTitle(recent: RecentSession, all = recents()): string {
  const name = sessionName(recent.path);
  return all.filter((r) => sessionName(r.path) === name).length > 1 ? `${name} — ${basename(dirname(recent.path))}` : name;
}

function noteRecent(path: string) {
  const list = recents().filter((r) => !samePath(r.path, path));
  list.unshift({ path });
  saveRecents(list.slice(0, recentLimit));
  // Also in the system's recent documents (Dock menu, jump list).
  void native.app.addRecent(path);
}

// MARK: The controller

export class SessionController {
  session?: Session;
  /** Restoring a session's tabs: their changes aren't edits. */
  private restoring = false;
  private timer?: ReturnType<typeof setTimeout>;
  private saving: Promise<unknown> = Promise.resolve();

  constructor(readonly window: WindowModel) {}

  get name() { return this.session && sessionName(this.session.path); }

  // MARK: Membership

  /** Every tab of the window belongs to its session. */
  private mark() {
    const name = this.name;
    for (const tab of this.window.tabs) if (tab.doc.sessionName !== name) { tab.doc.sessionName = name; tab.doc.changed(); }
    this.window.changed();
  }

  /** A tab was added: it joins the window's session. */
  tabAdded(tab: Tab) {
    tab.doc.sessionName = this.name;
    const changed = () => this.changed();
    tab.doc.subscribe(changed);
    commentsOf(tab.doc).subscribe(changed);
    suggestionsOf(tab.doc).subscribe(changed); // accepted rewrites announce through it too
    const rewrite = rewriteSession(tab.doc);
    rewrite?.subscribe(changed);
    rewrite?.references.subscribe(changed);
    tab.doc.features.push({ isPristine: () => !tab.doc.sessionName });
    tab.doc.openSessionHandler = (path) => {
      if (!isSessionPath(path)) return false;
      void this.open(path);
      return true;
    };
  }

  /** A tab is closing. Unless it's the last (the window is closing, and the session keeps it), it leaves the session. */
  tabClosing(tab: Tab) {
    const session = this.session;
    if (!session || this.restoring) return;
    const captured = captureTab(tab.doc);
    replaceTab(session.package, captured.tab, captured.texts);
    if (this.window.tabs.length <= 1) return;
    removeTabs(session.package, new Set([tab.doc.sessionTabID]));
    tab.doc.sessionName = undefined;
    // Once it's out of the window.
    setTimeout(() => void this.save());
  }

  /** The session was saved over from another window, which has it now. */
  taken(path: string) {
    if (!this.session || !samePath(packagePath(path), this.session.path)) return;
    clearTimeout(this.timer);
    this.session = undefined;
    this.mark();
  }

  // MARK: Saving

  /** Something in the session changed: save once it's been quiet for a moment. */
  changed() {
    if (!this.session || this.restoring) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.save(), autosaveDelay);
  }

  /** The open tabs (in tab-bar order), then the saved tabs no tab shows. */
  makePackage(): SessionPackage {
    const session = this.session!;
    const tabs: SessionTab[] = [];
    const texts: Record<string, string> = {};
    for (const tab of this.window.tabs) {
      if (!tab.doc.sessionName) continue;
      const captured = captureTab(tab.doc);
      tabs.push(captured.tab);
      for (const [path, text] of Object.entries(captured.texts)) if (!(path in texts)) texts[path] = text;
    }
    const open = new Set(tabs.map((t) => t.id));
    for (const tab of session.package.manifest.tabs) {
      if (open.has(tab.id)) continue;
      tabs.push(tab);
      for (const path of [tab.left.textFile, tab.right.textFile, ...tab.references.map((r) => r.textFile)]) texts[path] = session.package.texts[path] ?? "";
    }
    const selected = this.window.tabs.length ? this.window.selected.doc : undefined;
    const active = selected?.sessionName ? selected.sessionTabID : session.package.manifest.activeTab;
    const manifest: SessionManifest = {
      format: currentFormat, app: appVersion, activeTab: tabs.some((t) => t.id === active) ? active : tabs[0]?.id, tabs,
    };
    return { manifest, texts };
  }

  /** Writes the session if anything changed since it was last written. `sync` is for a closing window. */
  save(reportingErrors = false, sync = false): Promise<boolean> | boolean {
    clearTimeout(this.timer);
    const session = this.session;
    if (!session) return true;
    const write = (): boolean | Promise<boolean> => {
      if (this.session !== session) return true;
      const pkg = this.makePackage();
      const key = keyOf(pkg);
      if (key === session.writtenKey) return true;
      const args = [session.path, encodeManifest(pkg.manifest), pkg.texts, session.written ?? null] as const;
      const done = (result: { error?: string }) => {
        if (result.error) {
          if (reportingErrors || !session.failed) {
            void alert(`Couldn’t save the session “${sessionName(session.path)}”`, `${result.error}\n\nChanges will be saved again with the next edit.`);
          }
          session.failed = true;
          return false;
        }
        session.package = pkg;
        session.written = pkg.texts;
        session.writtenKey = key;
        session.failed = false;
        return true;
      };
      return sync ? done(native.session.writeSync(...args)) : native.session.write(...args).then(done, (e) => done({ error: String(e) }));
    };
    if (sync) return write();
    const next = this.saving.then(write, write);
    this.saving = next;
    return next;
  }

  // MARK: Commands

  /** ⌘S: saves the window's session now, or asks where to keep a new one. */
  async saveCommand(doc: DiffDocument) {
    if (this.session) await this.save(true); else await this.saveAs(doc);
  }

  /** ⇧⌘S: saves every tab in the window as a new session. */
  async saveAs(doc: DiffDocument) {
    const session = this.session;
    const name = session ? sessionName(session.path) : suggestedName(doc);
    const folder = session ? dirname(session.path) : doc.projectFolder ?? (await native.app.info()).documents;
    let path = await native.dialog.save({
      title: "Save Session",
      message: "Saves every tab in this window with its texts, comments, AI versions, references and settings. From then on, changes are saved automatically.",
      buttonLabel: "Save",
      defaultPath: joinPath(folder, `${name}.diffactly`),
      filters: [{ name: "Diffactly Session", extensions: ["diffactly"] }],
      properties: ["createDirectory", "showOverwriteConfirmation"],
    });
    if (!path) return;
    if (!/\.diffactly$/i.test(path)) path += ".diffactly";
    // A session is a folder, which the save dialogs outside macOS don't offer to replace.
    if (!isMac && !(session && samePath(path, session.path)) && (await native.fs.exists(path))) {
      const choice = await native.dialog.message({
        type: "warning", message: `“${basename(path)}” already exists. Do you want to replace it?`,
        detail: "Replacing it overwrites its current contents.", buttons: ["Replace", "Cancel"], defaultId: 1, cancelId: 1,
      });
      if (choice !== 0) return;
    }
    await this.create(path);
  }

  /** Makes a session of the window's tabs at `path` (already agreed to replace whatever is there) and writes it. */
  async create(path: string): Promise<boolean> {
    path = packagePath(path);
    const previous = this.session;
    // Saved onto itself: nothing to move.
    if (previous && samePath(previous.path, path)) return this.save(true);
    clearTimeout(this.timer);
    this.session = { path, package: { manifest: { format: currentFormat, tabs: [] }, texts: {} }, failed: false };
    this.mark();
    if (!(await this.save(true))) {
      this.session = previous;
      this.mark();
      return false;
    }
    // Saving over a session open in another window hands it to this one.
    native.session.claim(path);
    noteRecent(path);
    this.window.changed();
    return true;
  }

  async showOpenPanel() {
    const paths = await native.dialog.open({
      title: "Open Session", message: "Choose a Diffactly session", buttonLabel: "Open",
      // A session is a folder: outside macOS only a folder picker can choose it (its Session.json works too, from the editors' Open).
      properties: isMac ? ["openFile", "openDirectory", "multiSelections"] : ["openDirectory", "multiSelections"],
    });
    for (const path of paths) await this.open(path);
  }

  showInFolder() {
    if (this.session) void native.shell.showItem(this.session.path);
  }

  async openRecent(path: string) {
    if (!(await native.fs.exists(path))) {
      saveRecents(recents().filter((r) => r.path !== path));
      this.window.changed();
      await alert(`Couldn’t find “${sessionName(path)}”`, "It may have been moved, renamed or deleted.");
      return;
    }
    await this.open(path);
  }

  clearRecents() {
    saveRecents([]);
    this.window.changed();
  }

  // MARK: Opening

  /** Nothing in this window yet: a session can open into it instead of a new window. */
  private get isPristine() {
    return !this.session && this.window.tabs.length <= 1 && this.window.doc.isPristine;
  }

  /**
   * Opens a session: its tabs go into a window of their own (or this one,
   * while it has nothing in it). A session already open comes forward.
   */
  async open(path: string) {
    path = packagePath(path);
    if (this.session && samePath(this.session.path, path)) {
      this.selectActive();
      native.app.focusWindow();
      return;
    }
    if (await native.session.openElsewhere(path)) return;
    const read = await native.session.read(path);
    if (read.error || !read.manifest || !read.texts) {
      await alert("Couldn’t open the session", read.error ?? "It couldn’t be read.");
      return;
    }
    const pkg: SessionPackage = { manifest: read.manifest as SessionManifest, texts: read.texts };
    if (!pkg.manifest.tabs.length) {
      await alert("Couldn’t open the session", `“${basename(path)}” has no tabs.`);
      return;
    }
    noteRecent(path);
    if (!this.isPristine) {
      native.app.newWindow([path]);
      return;
    }
    await this.load(path, pkg);
  }

  /** Puts every tab of a session read from disk into this window. */
  async load(path: string, pkg: SessionPackage) {
    this.session = { path, package: pkg, written: pkg.texts, failed: false };
    native.session.claim(path);
    this.restoring = true;
    try {
      const waits: Promise<void>[] = [];
      pkg.manifest.tabs.forEach((saved, i) => {
        const tab = i === 0 && this.window.tabs.length ? this.window.selected : this.window.newTab(new DiffDocument("", ""));
        waits.push(restoreTab(tab.doc, saved, pkg.texts));
      });
      await Promise.all(waits);
    } finally {
      this.restoring = false;
    }
    this.mark();
    this.selectActive();
  }

  /** Selects the tab that was selected when the session was saved. */
  private selectActive() {
    const active = this.session?.package.manifest.activeTab;
    const tab = this.window.tabs.find((t) => t.doc.sessionTabID === active);
    if (tab) this.window.select(tab.id);
  }
}

/** The session's name to suggest: the tab's name, or its file's, or "Untitled". */
export function suggestedName(doc: DiffDocument): string {
  const custom = doc.tabTitle.trim();
  if (custom) return custom;
  const name = doc.leftName ?? doc.rightName;
  if (name) return name.lastIndexOf(".") > 0 ? name.slice(0, name.lastIndexOf(".")) : name;
  return "Untitled";
}

const controllers = new WeakMap<WindowModel, SessionController>();
export function controllerFor(window: WindowModel): SessionController {
  let c = controllers.get(window);
  if (!c) {
    const controller = new SessionController(window);
    c = controller;
    controllers.set(window, controller);
    window.closing.add((tab) => controller.tabClosing(tab));
  }
  return c;
}

// MARK: Wiring

tabSetup.push((tab, window) => controllerFor(window).tabAdded(tab));

fileOpeners.push((window, path) => {
  if (!isSessionPath(path)) return false;
  void controllerFor(window).open(path);
  return true;
});

windowSetup.push((window) => {
  const controller = controllerFor(window);
  // Sessions are saved as they change; this catches the last moments before the window closes or the app quits.
  globalThis.addEventListener("beforeunload", () => { void controller.save(false, true); });
});

Object.assign(commands, {
  openSession: (c) => void controllerFor(c.window).showOpenPanel(),
  "openRecent:": (c, path) => { if (path) void controllerFor(c.window).openRecent(path); },
  clearRecentSessions: (c) => controllerFor(c.window).clearRecents(),
  saveSession: (c) => void controllerFor(c.window).saveCommand(c.doc),
  saveSessionAs: (c) => void controllerFor(c.window).saveAs(c.doc),
  showSessionInFolder: (c) => controllerFor(c.window).showInFolder(),
  "sessionTaken:": (c, path) => { if (path) controllerFor(c.window).taken(path); },
} satisfies typeof commands);

menuState.push(({ window }) => {
  const list = recents();
  return {
    enabled: { showSessionInFolder: !!controllerFor(window).session, clearRecentSessions: list.length > 0 },
    recents: list.map((r) => ({ path: r.path, title: menuTitle(r, list) })),
  };
});

// For the smoke tests.
(globalThis as unknown as { __diffactlySessions: unknown }).__diffactlySessions = {
  controllerFor, captureTab, restoreTab, encodeManifest, commentsOf, rewriteSession, sourceMarks, passageLinks, suggestionsOf,
};
