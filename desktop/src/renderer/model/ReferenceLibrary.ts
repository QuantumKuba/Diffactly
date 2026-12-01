// The supplementary documents attached to one tab's AI session, such as the
// other `.tex` files of the paper being edited. They're sent as background with
// every rewrite and summary while enabled. Port of ReferenceLibrary.swift.
//
// The other open tabs are listed automatically (and follow their edits). Files,
// folders and pasted text the user attaches are remembered for the project
// folder of the open file, and come back the next time a file from that folder
// (or one inside it) is opened.
import { Observable, uuid } from "../lib/observable";
import { native, isMac } from "../lib/platform";
import type { ReferenceDocument } from "../lib/engine";
import { basename, dirname, joinPath, type DiffDocument, type Side } from "./DiffDocument";

export type ReferenceOrigin =
  | { kind: "file"; path: string }
  /** Another open comparison tab (followed live while it stays open). */
  | { kind: "tab"; doc: DiffDocument; side: Side }
  | { kind: "pasted" };

export type ReferenceItem = {
  id: string;
  name: string;
  text: string;
  origin: ReferenceOrigin;
  isEnabled: boolean;
  /** Last modification time of a file (ms). */
  modified?: number;
  /** For a tab, the file open on that side (if any). */
  tabFileName?: string;
};

/** The file this text is, if any: a reference file, or the file open in a tab. */
export const fileName = (item: ReferenceItem) =>
  item.origin.kind === "file" ? basename(item.origin.path) : item.origin.kind === "tab" ? item.tabFileName : undefined;
export const isTab = (item: ReferenceItem) => item.origin.kind === "tab";
const sameOrigin = (a: ReferenceOrigin, b: ReferenceOrigin) =>
  a.kind === b.kind && (a.kind === "file" ? a.path === (b as typeof a).path : a.kind === "tab" ? a.doc === (b as typeof a).doc && a.side === (b as typeof a).side : true);

/** A reference document as a saved session keeps it (SessionManifest.ReferenceState). */
export type ReferenceState = {
  id: string; name: string; kind: "file" | "pasted"; isEnabled: boolean;
  /** A copy of its text, inside the session (so it works even where the original file isn't). */
  textFile: string;
  filePath?: string;
  /** ISO 8601. */
  modified?: string;
};

/** Prose-like files picked up when a whole folder is added. */
export const folderExtensions = new Set(["tex", "ltx", "bib", "md", "markdown", "mdx", "txt", "text", "rst", "org", "typ", "adoc", "asciidoc"]);
/** Folders that hold build output rather than sources. */
export const skippedFolders = new Set(["node_modules", "build", "out", "dist", "_minted", "__pycache__", "venv", ".venv"]);
const maxFileSize = 2_000_000;
const maxFiles = 400;

const extension = (path: string) => { const n = basename(path); const i = n.lastIndexOf("."); return i > 0 ? n.slice(i + 1).toLowerCase() : ""; };
const tokens = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);

export class ReferenceLibrary extends Observable {
  items: ReferenceItem[] = [];
  isLoading = false;
  lastMessage?: string;
  /** The folder whose saved references this library follows (undefined while no file is open). */
  projectFolder?: string;
  /** False once the list comes from a saved session: it's kept with the session, and the folder's remembered references don't merge into it. */
  followsProjectFolder = true;

  /** The key the current project is saved under (its folder, or the enclosing folder it was first saved for). */
  private projectKey?: string;
  /** Files and folders the user added. Folders are scanned again when restored. */
  private sources = new Set<string>();
  /** Reference files the user removed from a folder they added. */
  private removedPaths = new Set<string>();

  /**
   * @param owner this tab's document: its own texts are never references.
   * @param openDocuments every document open in the window (for the other tabs).
   */
  constructor(readonly owner: DiffDocument, private readonly openDocuments: () => DiffDocument[] = () => []) {
    super();
  }

  // MARK: Reading

  /**
   * Enabled documents, minus any file already open in this tab (it's in the
   * prompt anyway, possibly in a newer version) and any file another tab has
   * open (that tab's live text is used instead).
   */
  documents(open: Set<string>): ReferenceDocument[] {
    return this.items.filter((i) => i.isEnabled && !this.isOpen(i, open) && !this.isSuperseded(i)).map((i) => ({ name: i.name, text: i.text }));
  }

  isOpen(item: ReferenceItem, open: Set<string>) {
    const name = fileName(item);
    return name !== undefined && open.has(name);
  }

  /** A reference file that another tab has open: the tab's text wins. */
  isSuperseded(item: ReferenceItem) {
    if (item.origin.kind !== "file") return false;
    const name = fileName(item);
    return this.items.some((i) => isTab(i) && i.isEnabled && i.tabFileName === name);
  }

  characterCount(open: Set<string>) {
    return this.items.reduce((n, i) => n + (i.isEnabled && !this.isOpen(i, open) && !this.isSuperseded(i) ? i.text.length : 0), 0);
  }

  get hasEnabledItems() { return this.items.some((i) => i.isEnabled); }
  /** Items the user attached (not the automatic tabs). */
  get attachedItems() { return this.items.filter((i) => !isTab(i)); }
  get tabItems() { return this.items.filter(isTab); }

  /** "≈ 1.2K tokens · pasted". */
  detail(item: ReferenceItem) {
    const size = `≈ ${tokens(Math.floor(item.text.length / 4))} tokens`;
    return item.origin.kind === "tab" ? `${size} · open tab, follows its edits` : item.origin.kind === "pasted" ? `${size} · pasted` : size;
  }

  // MARK: Editing the list

  setEnabled(enabled: boolean, id: string) {
    const item = this.items.find((i) => i.id === id);
    if (!item || item.isEnabled === enabled) return;
    item.isEnabled = enabled;
    this.items = [...this.items];
    if (!isTab(item)) void this.persist();
    this.changed();
  }

  setAllEnabled(enabled: boolean) {
    if (!this.items.some((i) => i.isEnabled !== enabled)) return;
    this.items = this.items.map((i) => ({ ...i, isEnabled: enabled }));
    void this.persist();
    this.changed();
  }

  remove(id: string) {
    const item = this.items.find((i) => i.id === id);
    if (!item || isTab(item)) return;
    if (item.origin.kind === "file" && !this.sources.delete(item.origin.path)) this.removedPaths.add(item.origin.path);
    this.items = this.items.filter((i) => i.id !== id);
    void this.persist();
    this.changed();
  }

  /** Removes everything the user attached; open tabs stay listed. */
  removeAll() {
    this.items = this.items.filter(isTab);
    this.sources.clear();
    this.removedPaths.clear();
    void this.persist();
    this.changed();
  }

  async addFromClipboard() {
    const text = await native.clipboard.read().catch(() => "");
    if (!text.trim()) { this.lastMessage = "The clipboard has no text."; this.changed(); return; }
    const number = this.items.filter((i) => i.origin.kind === "pasted").length + 1;
    this.items = [...this.items, { id: uuid(), name: `Pasted text ${number}`, text, origin: { kind: "pasted" }, isEnabled: true }];
    void this.persist();
    this.changed();
  }

  /** Lists every side of every other open tab that has text, follows their edits, and drops tabs that were closed. A tab the user turned off stays off. */
  syncOpenTabs(documents = this.openDocuments()) {
    const wanted: ReferenceOrigin[] = [];
    let items = [...this.items];
    let changed = false;
    for (const doc of documents.filter((d) => d !== this.owner)) {
      for (const side of ["left", "right"] as Side[]) {
        const text = doc.text(side);
        if (!text.trim()) continue;
        const origin: ReferenceOrigin = { kind: "tab", doc, side };
        wanted.push(origin);
        const name = doc.name(side) ?? `${doc.displayTabTitle} · ${doc.title(side)}`;
        const tabFileName = doc.name(side);
        const i = items.findIndex((it) => sameOrigin(it.origin, origin));
        if (i >= 0) {
          const it = items[i];
          if (it.text !== text || it.name !== name || it.tabFileName !== tabFileName) { items[i] = { ...it, text, name, tabFileName }; changed = true; }
        } else {
          items.push({ id: uuid(), name, text, origin, isEnabled: true, tabFileName });
          changed = true;
        }
      }
    }
    const kept = items.filter((i) => !isTab(i) || wanted.some((o) => sameOrigin(o, i.origin)));
    if (kept.length !== items.length) { items = kept; changed = true; }
    if (changed) { this.items = items; this.changed(); }
  }

  /** Lets the user pick files and/or folders (one dialog can't do both outside macOS). */
  async addViaDialog(folders = isMac) {
    const paths = await native.dialog.open({
      title: "Add Reference Documents",
      properties: folders ? (isMac ? ["openFile", "openDirectory", "multiSelections"] : ["openDirectory", "multiSelections"]) : ["openFile", "multiSelections"],
      message: "Choose reference files, or a folder such as your paper’s project folder",
      buttonLabel: "Add",
      defaultPath: this.projectFolder,
    });
    if (paths.length) await this.add(paths);
  }

  /** Adds files, and the prose files inside folders (recursively). */
  async add(paths: string[]) {
    for (const p of paths) { this.sources.add(p); this.removedPaths.delete(p); }
    await this.load(paths, {}, new Set(), true);
  }

  /** Re-reads files changed on disk and pulls the current text of the other tabs, so a request always sees the latest versions. */
  async refresh() {
    this.syncOpenTabs();
    const updated = new Map<string, { text: string; modified: number }>();
    await Promise.all(this.items.map(async (item) => {
      if (item.origin.kind !== "file") return;
      const stat = await native.fs.stat(item.origin.path);
      if (!stat || stat.mtimeMs === item.modified) return;
      try {
        updated.set(item.id, { text: await native.fs.readText(item.origin.path), modified: stat.mtimeMs });
      } catch { /* unreadable now: keep the copy on hand */ }
    }));
    if (!updated.size) return;
    this.items = this.items.map((i) => ({ ...i, ...updated.get(i.id) }));
    this.changed();
  }

  // MARK: Remembering references per project folder

  /** Follows the tab's project folder: restores what was saved for it (or for a folder it's inside), or saves what's attached now under it. */
  async setProjectFolder(folder: string | undefined) {
    if (folder === this.projectFolder) return;
    this.projectFolder = folder;
    this.changed();
    if (!folder || !this.followsProjectFolder) { this.projectKey = undefined; return; }
    const found = await referenceStore.project(folder);
    if (this.projectFolder !== folder) return;
    if (found) {
      this.projectKey = found.key;
      await this.restoreProject(found.project);
    } else {
      this.projectKey = folder;
      if (this.attachedItems.length) void this.persist();
    }
  }

  private async restoreProject(saved: SavedProject) {
    for (const p of saved.sources) this.sources.add(p);
    for (const p of saved.removed) this.removedPaths.add(p);
    const pasted = saved.pasted.filter((p) => !this.items.some((i) => i.id === p.id));
    if (pasted.length) {
      this.items = [...this.items, ...pasted.map((p) => ({ id: p.id, name: p.name, text: p.text, origin: { kind: "pasted" } as const, isEnabled: p.isEnabled }))];
      this.changed();
    }
    if (!saved.sources.length) {
      if (saved.pasted.length) { this.lastMessage = "Restored the references saved for this folder."; this.changed(); }
    } else {
      await this.load(saved.sources, saved.states, this.removedPaths, false);
    }
  }

  /** Saves the attached references for the current project folder. */
  private async persist() {
    const key = this.projectKey;
    if (!key) return;
    const states: Record<string, boolean> = {};
    for (const i of this.items) if (i.origin.kind === "file" && !(i.origin.path in states)) states[i.origin.path] = i.isEnabled;
    const pasted = this.items.filter((i) => i.origin.kind === "pasted").map((i) => ({ id: i.id, name: i.name, text: i.text, isEnabled: i.isEnabled }));
    const project: SavedProject = { sources: [...this.sources].sort(), states, removed: [...this.removedPaths].sort(), pasted, saved: new Date().toISOString() };
    await referenceStore.save(project.sources.length || project.pasted.length ? project : undefined, key);
  }

  // MARK: Loading

  /**
   * Reads `paths` and merges the files in.
   * @param states saved on/off choices by path (otherwise bibliographies start off).
   * @param removed paths not to list again.
   */
  private async load(paths: string[], states: Record<string, boolean>, removed: Set<string>, announce: boolean) {
    this.isLoading = true;
    this.changed();
    const result = await loadFiles(paths);
    this.isLoading = false;
    let added = 0;
    const items = [...this.items];
    for (const loaded of result.files) {
      if (removed.has(loaded.path)) continue;
      const i = items.findIndex((it) => it.origin.kind === "file" && it.origin.path === loaded.path);
      if (i >= 0) {
        items[i] = { ...items[i], text: loaded.text, modified: loaded.modified };
      } else {
        // Bibliographies are long and rarely help a rewrite; opt in.
        items.push({ id: uuid(), name: loaded.name, text: loaded.text, origin: { kind: "file", path: loaded.path }, modified: loaded.modified,
          isEnabled: states[loaded.path] ?? extension(loaded.path) !== "bib" });
        added++;
      }
    }
    this.items = items;
    if (announce) {
      const notes: string[] = [];
      const n = result.files.length;
      if (n) notes.push(`Added ${n} file${n === 1 ? "" : "s"}.`);
      if (result.skipped) notes.push(`Skipped ${result.skipped} that weren’t text or were too large.`);
      if (!n && !result.skipped) notes.push("No text files found.");
      if (this.projectFolder) notes.push("They’ll be attached again whenever you open a file from this folder.");
      this.lastMessage = notes.join(" ");
      void this.persist();
    } else if (added) {
      this.lastMessage = `Restored ${added} reference document${added === 1 ? "" : "s"} saved for this folder.`;
    }
    this.changed();
  }

  // MARK: Saved sessions

  /** The attached references for a saved session, with a copy of each text under `folder` in the session. */
  snapshot(folder: string): { references: ReferenceState[]; texts: Record<string, string> } {
    const references: ReferenceState[] = [];
    const texts: Record<string, string> = {};
    for (const item of this.attachedItems) {
      const path = `${folder}/${item.id}.txt`;
      texts[path] = item.text;
      if (item.origin.kind === "file") {
        references.push({ id: item.id, name: item.name, kind: "file", isEnabled: item.isEnabled, textFile: path, filePath: item.origin.path,
          modified: item.modified !== undefined ? new Date(item.modified).toISOString() : undefined });
      } else {
        references.push({ id: item.id, name: item.name, kind: "pasted", isEnabled: item.isEnabled, textFile: path });
      }
    }
    return { references, texts };
  }

  /**
   * Replaces the attached references with a saved session's. Files are read
   * again when they've changed (before each request); until then, and wherever
   * the file can't be reached, the saved copy is used.
   */
  restore(references: ReferenceState[], texts: Record<string, string>) {
    this.followsProjectFolder = false;
    this.projectKey = undefined;
    this.sources.clear();
    this.removedPaths.clear();
    const items = this.items.filter(isTab);
    for (const r of references) {
      const text = texts[r.textFile] ?? "";
      if (r.kind === "pasted") items.push({ id: r.id, name: r.name, text, origin: { kind: "pasted" }, isEnabled: r.isEnabled });
      else if (r.filePath) items.push({ id: r.id, name: r.name, text, origin: { kind: "file", path: r.filePath }, isEnabled: r.isEnabled,
        modified: r.modified ? Date.parse(r.modified) : undefined });
    }
    this.items = items;
    this.changed();
  }
}

// MARK: Loading files

export type LoadedFile = { path: string; name: string; text: string; modified?: number };

/** Reads files, and the prose files inside folders (natural order, so 2_background.tex comes before 10_appendix.tex). */
export async function loadFiles(paths: string[]): Promise<{ files: LoadedFile[]; skipped: number }> {
  const files: LoadedFile[] = [];
  let skipped = 0;
  const read = async (path: string, name: string) => {
    if (files.length >= maxFiles) { skipped++; return; }
    const stat = await native.fs.stat(path);
    if (stat && stat.size > maxFileSize) { skipped++; return; }
    try {
      files.push({ path, name, text: await native.fs.readText(path), modified: stat?.mtimeMs });
    } catch { skipped++; }
  };
  for (const path of paths) {
    const stat = await native.fs.stat(path);
    if (!stat?.isDirectory) { await read(path, basename(path)); continue; }
    const base = path.replace(/[\\/]+$/, "");
    const found = (await native.fs.list(path, true).catch(() => [] as string[]))
      .filter((f) => {
        const relative = f.slice(base.length + 1);
        const folders = relative.split(/[\\/]/).slice(0, -1);
        return folderExtensions.has(extension(f)) && !folders.some((d) => skippedFolders.has(d));
      })
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    for (const f of found) await read(f, f.slice(base.length + 1).replace(/\\/g, "/") || basename(f));
  }
  return { files, skipped };
}

// MARK: Saved references

type SavedProject = {
  /** The files and folders the user added. */
  sources: string[];
  /** On/off choices by file path. */
  states: Record<string, boolean>;
  /** Files the user removed from an added folder, by path. */
  removed: string[];
  pasted: { id: string; name: string; text: string; isEnabled: boolean }[];
  /** ISO 8601. */
  saved: string;
};

/** Reference documents saved per project folder, in the app's data folder. */
const referenceStore = {
  /** Most projects kept; the least recently saved go first. */
  projectLimit: 60,
  file: undefined as Promise<string> | undefined,
  path() { return (this.file ??= native.app.info().then((i) => joinPath(i.userData, "References.json"))); },

  async all(): Promise<Record<string, SavedProject>> {
    try { return JSON.parse(await native.fs.readText(await this.path())); } catch { return {}; }
  },

  /** What's saved for `folder`, or for the nearest folder that contains it. */
  async project(folder: string): Promise<{ key: string; project: SavedProject } | undefined> {
    const projects = await this.all();
    let path = folder.replace(/[\\/]+$/, "") || folder;
    for (;;) {
      if (projects[path]) return { key: path, project: projects[path] };
      const parent = dirname(path).replace(/[\\/]+$/, "");
      if (!parent || parent === path || /^[A-Za-z]:$/.test(parent)) return undefined;
      path = parent;
    }
  },

  async save(project: SavedProject | undefined, key: string) {
    const projects = await this.all();
    if (project) projects[key] = project; else delete projects[key];
    const keys = Object.keys(projects);
    if (keys.length > this.projectLimit) {
      for (const old of keys.sort((a, b) => projects[a].saved.localeCompare(projects[b].saved)).slice(0, keys.length - this.projectLimit)) delete projects[old];
    }
    // Losing the saved list only means re-attaching the files later.
    try { await native.fs.writeText(await this.path(), JSON.stringify(projects)); } catch { /* see above */ }
  },
};
