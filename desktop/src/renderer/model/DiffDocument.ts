// State of one comparison tab: the two texts, the comparison settings and the
// latest result. Port of the macOS app's DiffDocument. Diffs run in the engine
// process and are debounced while typing.
import { Observable, uuid } from "../lib/observable";
import { prefs } from "../lib/prefs";
import { native } from "../lib/platform";
import { textCounts } from "../lib/counts";
import { SearchModel } from "./SearchModel";
import { type Range, range as mkRange, maxRange, NOT_FOUND } from "../lib/range";
import {
  engine, emptyResult, emptyTells, defaultOptions, errorMessage, isIdentical,
  type Analysis, type DiffOptions, type DiffResult, type DiffMove, type TextCounts, type Lines,
} from "../lib/engine";

export type Side = "left" | "right";
export const other = (side: Side): Side => (side === "left" ? "right" : "left");
export const defaultTitle = (side: Side) => (side === "left" ? "Original" : "Changed");

export type Mode = "edit" | "split" | "unified";
export const modes: { id: Mode; title: string }[] = [
  { id: "edit", title: "Edit" }, { id: "split", title: "Split" }, { id: "unified", title: "Unified" },
];
export type AITask = "rewrite" | "summary";

/** Asks the editors (or the output view) to bring a change into view. */
export type FocusRequest = { id: string; hunk: number; leftLines?: Lines; rightLines?: Lines; rowID: number };
/** Totals for the text currently selected in an editor. */
export type SelectionCounts = { side: Side; counts: TextCounts; text: string; range: Range };
/** Asks an editor to select (and reveal) a range. */
export type SelectionRequest = { id: string; side: Side; range: Range };

export type HighlightStyle = "removed" | "added" | "modified" | "moved";
/** Highlight ranges (UTF-16) for one editor. */
export type EditorHighlights = {
  lines: { line: number; range: Range; style: HighlightStyle }[];
  words: { range: Range; style: HighlightStyle }[];
  /** The text these ranges were computed for; stale highlights are skipped. */
  text: string;
};
const emptyHighlights = (): EditorHighlights => ({ lines: [], words: [], text: "" });

/**
 * A part of the document that keeps passages pinned to text (suggestions,
 * comments, AI-source marks, links, rewrite history) or otherwise reacts to
 * the document's life cycle.
 */
export interface DocumentFeature {
  /** A side's text changed (not by a swap). */
  textChanged?(side: Side, old: string, now: string): void;
  /** The two sides were swapped. */
  swapped?(): void;
  /** A side is about to be cleared or replaced by a file. */
  releasing?(side: Side): void;
  /** A side was filled from a file. */
  opened?(side: Side, path: string): void;
  /** Nothing of this feature's exists yet. */
  isPristine?(): boolean;
}

const Keys = { options: "diffOptions", mode: "viewMode", collapse: "collapseUnchanged", wrap: "wrapLines", insights: "showInsights" };

export class DiffDocument extends Observable {
  static readonly sampleLeft = "This is some text on the left side";
  static readonly sampleRight = "This is some new text on the right side";

  // MARK: Inputs
  private _leftText: string;
  private _rightText: string;
  leftName?: string;
  rightName?: string;
  /** Where each side was opened from (undefined for pasted or typed text). */
  leftPath?: string;
  rightPath?: string;
  leftTitle = "Original";
  rightTitle = "Changed";
  /** Custom name of this tab; empty means "name it automatically". */
  tabTitle = "";
  isRenamingTab = false;
  /** Drives the AI sheet. */
  isShowingAI = false;
  aiTask: AITask = "rewrite";
  aiStartsWithSelection = false;
  showIgnoreRules = false;

  /** Identifies this tab inside a saved session. */
  sessionTabID = uuid();
  /** Name of the saved session this tab belongs to (set by sessions). */
  sessionName?: string;

  // MARK: Settings (persisted unless this is a throwaway document)
  private _options: DiffOptions;
  private _mode: Mode;
  private _collapse: boolean;
  private _wrap: boolean;
  private _insights: boolean;

  // MARK: Output
  result: DiffResult = emptyResult();
  analysis?: Analysis;
  leftCounts: TextCounts;
  rightCounts: TextCounts;
  selection?: SelectionCounts;
  leftHighlights = emptyHighlights();
  rightHighlights = emptyHighlights();
  leftTells = emptyTells();
  rightTells = emptyTells();
  isComputing = false;
  currentHunk?: number;
  focusRequest?: FocusRequest;
  selectionRequest?: SelectionRequest;
  expandedFolds = new Set<number>();
  errorMessage?: string;
  /** The editor last focused. */
  activeSide?: Side;

  readonly features: DocumentFeature[] = [];
  readonly search: SearchModel;
  private generation = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private isSwapping = false;
  /** Listeners for edits (sessions save, search re-runs). */
  readonly textListeners = new Set<(side: Side) => void>();

  constructor(
    left = DiffDocument.sampleLeft,
    right = DiffDocument.sampleRight,
    readonly persistsSettings = true,
  ) {
    super();
    this._leftText = left;
    this._rightText = right;
    this.leftCounts = textCounts(left);
    this.rightCounts = textCounts(right);
    this._options = { ...defaultOptions(), ...prefs.get<Partial<DiffOptions>>(Keys.options, {}) };
    this._mode = prefs.get<Mode>(Keys.mode, "edit");
    this._collapse = prefs.get(Keys.collapse, false);
    this._wrap = prefs.get(Keys.wrap, true);
    this._insights = prefs.get(Keys.insights, false);
    this.search = new SearchModel(this);
    this.search.subscribe(() => this.changed());
    this.scheduleDiff(true);
  }

  // MARK: Text

  get leftText() { return this._leftText; }
  set leftText(v: string) { this.setText(v, "left"); }
  get rightText() { return this._rightText; }
  set rightText(v: string) { this.setText(v, "right"); }

  text(side: Side) { return side === "left" ? this._leftText : this._rightText; }

  setText(text: string, side: Side) {
    const old = this.text(side);
    if (old === text) return;
    if (side === "left") { this._leftText = text; this.leftCounts = textCounts(text); } else { this._rightText = text; this.rightCounts = textCounts(text); }
    this.scheduleDiff();
    if (!this.isSwapping) for (const f of this.features) f.textChanged?.(side, old, text);
    for (const l of this.textListeners) l(side);
    this.changed();
  }

  /** Replaces part of one side (undoable in the editor) and selects the new text. */
  replace(r: Range, side: Side, replacement: string): boolean {
    const text = this.text(side);
    if (r.location < 0 || maxRange(r) > text.length) return false;
    this.setText(text.slice(0, r.location) + replacement + text.slice(maxRange(r)), side);
    const inserted = mkRange(r.location, replacement.length);
    this.selectionRequest = { id: uuid(), side, range: inserted };
    this.updateSelection(side, replacement, inserted);
    return true;
  }

  // MARK: Settings

  get options() { return this._options; }
  set options(o: DiffOptions) {
    if (JSON.stringify(o) === JSON.stringify(this._options)) return;
    this._options = o;
    if (this.persistsSettings) prefs.set(Keys.options, o);
    this.scheduleDiff(true);
    this.changed();
  }
  setOption<K extends keyof DiffOptions>(key: K, value: DiffOptions[K]) { this.options = { ...this._options, [key]: value }; }

  get mode() { return this._mode; }
  set mode(m: Mode) {
    if (m === this._mode) return;
    this._mode = m;
    if (this.persistsSettings) prefs.set(Keys.mode, m);
    // Only the editors report selections; leaving them drops a stale one.
    if (m !== "edit") { this.selection = undefined; this.modeLeftEditors?.(); }
    this.changed();
  }
  /** Set by features that keep popovers open in the editors. */
  modeLeftEditors?: () => void;

  get collapseUnchanged() { return this._collapse; }
  set collapseUnchanged(v: boolean) {
    this._collapse = v;
    if (this.persistsSettings) prefs.set(Keys.collapse, v);
    this.expandedFolds.clear();
    this.changed();
  }
  get wrapLines() { return this._wrap; }
  set wrapLines(v: boolean) { this._wrap = v; if (this.persistsSettings) prefs.set(Keys.wrap, v); this.changed(); }
  get showInsights() { return this._insights; }
  set showInsights(v: boolean) { this._insights = v; if (this.persistsSettings) prefs.set(Keys.insights, v); this.changed(); }

  // MARK: Diffing

  scheduleDiff(immediately = false) {
    clearTimeout(this.timer);
    const token = ++this.generation;
    this.isComputing = true;
    const run = async () => {
      const left = this._leftText, right = this._rightText;
      try {
        const a = await engine.analyze(left, right, this._options);
        if (token !== this.generation) return;
        this.analysis = a;
        this.result = a.result;
        this.leftTells = a.leftTells;
        this.rightTells = a.rightTells;
        this.leftHighlights = highlights(a.result, "left", left);
        this.rightHighlights = highlights(a.result, "right", right);
        if (this.currentHunk !== undefined && this.currentHunk >= a.result.hunks.length) this.currentHunk = undefined;
        this.errorMessage = undefined;
        this.analyzed?.();
      } catch (e) {
        if (token === this.generation) this.errorMessage = errorMessage(e);
      } finally {
        if (token === this.generation) { this.isComputing = false; this.changed(); }
      }
    };
    if (immediately) void run(); else this.timer = setTimeout(run, 120);
  }
  /** Line ranges of passages linked across the sides, for the split view's ribbons (set by PassageLinks). */
  userLinkLines?: () => { id: string; left: Lines; right: Lines }[];
  /** Called after every new comparison (search maps matches to rows). */
  analyzed?: () => void;

  /** The comparison for the current texts, recomputed if the one on hand is stale. */
  async currentResult(): Promise<DiffResult> {
    if (this.leftHighlights.text === this._leftText && this.rightHighlights.text === this._rightText) return this.result;
    return engine.compare(this._leftText, this._rightText, this._options);
  }

  // MARK: Navigation

  get hasChanges() { return this.result.hunks.length > 0; }
  nextChange() { this.moveToHunk(1); }
  previousChange() { this.moveToHunk(-1); }

  focusHunk(index: number) {
    const h = this.result.hunks[index];
    if (!h) return;
    this.currentHunk = index;
    this.focusRequest = { id: uuid(), hunk: index, leftLines: h.leftLines, rightLines: h.rightLines, rowID: h.rowRange[0] };
    this.changed();
  }

  /** Jump to the change containing (or nearest after) a row. */
  focusRow(row: number) {
    const hunks = this.result.hunks;
    let index = hunks.findIndex((h) => h.rowRange[1] > row);
    if (index < 0) index = hunks.length - 1;
    if (index >= 0) this.focusHunk(index);
  }

  focusMove(move: DiffMove, side: Side) { this.focusLines(side === "left" ? move.from : move.to, side); }

  /** Bring a line range on one side into view (move and relation jumps). */
  focusLines(lines: Lines, side: Side) {
    const row = this.result.rows.find((r) => (side === "left" ? r.left?.number : r.right?.number) === lines[0]);
    this.focusRequest = {
      id: uuid(), hunk: this.currentHunk ?? 0,
      leftLines: side === "left" ? lines : undefined, rightLines: side === "right" ? lines : undefined, rowID: row?.id ?? 0,
    };
    this.changed();
  }

  private moveToHunk(offset: number) {
    const count = this.result.hunks.length;
    if (!count) return;
    const next = this.currentHunk !== undefined ? (this.currentHunk + offset + count) % count : offset > 0 ? 0 : count - 1;
    this.focusHunk(next);
  }

  // MARK: Editing actions

  swapSides() {
    const [l, r] = [this._leftText, this._rightText];
    this.isSwapping = true;
    this.setText(r, "left");
    this.setText(l, "right");
    this.isSwapping = false;
    [this.leftName, this.rightName] = [this.rightName, this.leftName];
    [this.leftPath, this.rightPath] = [this.rightPath, this.leftPath];
    [this.leftTitle, this.rightTitle] = [this.rightTitle, this.leftTitle];
    for (const f of this.features) f.swapped?.();
    if (this.search.scope !== "both") this.search.scope = other(this.search.scope);
    this.changed();
  }

  clear(side: Side) {
    for (const f of this.features) f.releasing?.(side);
    if (side === "left") { this.leftName = undefined; this.leftPath = undefined; } else { this.rightName = undefined; this.rightPath = undefined; }
    this.setText("", side);
    this.changed();
  }
  clearAll() { this.clear("left"); this.clear("right"); }

  /** The side Clear (⌘K) acts on: the editor last focused, or the original. */
  get sideToClear(): Side { return this.activeSide ?? "left"; }
  isEmpty(side: Side) { return this.text(side) === "" && (side === "left" ? this.leftName : this.rightName) === undefined; }

  async applyTransform(transform: string) {
    const [l, r] = await Promise.all([engine.transform(this._leftText, transform), engine.transform(this._rightText, transform)]);
    this.setText(l, "left");
    this.setText(r, "right");
  }

  // MARK: Titles

  /** "a.txt ↔ b.txt" when files are open. */
  get fileSummary(): string | undefined {
    const l = this.leftName, r = this.rightName;
    if (l && r) return `${l} ↔ ${r}`;
    return l ?? r;
  }
  get automaticTabTitle() { return this.fileSummary ?? "Diffactly"; }
  get displayTabTitle() { return this.tabTitle.trim() || this.automaticTabTitle; }
  setTabTitle(title: string) { this.tabTitle = title.trim(); this.changed(); }

  title(side: Side) { return (side === "left" ? this.leftTitle : this.rightTitle).trim() || defaultTitle(side); }
  setTitle(title: string, side: Side) {
    const resolved = title.trim() || defaultTitle(side);
    if (side === "left") this.leftTitle = resolved; else this.rightTitle = resolved;
    this.changed();
  }
  name(side: Side) { return side === "left" ? this.leftName : this.rightName; }
  path(side: Side) { return side === "left" ? this.leftPath : this.rightPath; }

  /** The project folder: the folder of the original file, or of the changed one. */
  get projectFolder(): string | undefined {
    const p = this.leftPath ?? this.rightPath;
    return p ? dirname(p) : undefined;
  }

  /** Nothing done in this tab yet: a session can open into it instead of a new tab. */
  get isPristine(): boolean {
    return !this.leftPath && !this.rightPath
      && (this._leftText === "" || this._leftText === DiffDocument.sampleLeft)
      && (this._rightText === "" || this._rightText === DiffDocument.sampleRight)
      && !this.tabTitle && this.features.every((f) => f.isPristine?.() ?? true);
  }

  /** Puts back the file a side was opened from without reading it. */
  restoreFile(path: string | undefined, name: string | undefined, side: Side) {
    if (side === "left") { this.leftPath = path; this.leftName = name; } else { this.rightPath = path; this.rightName = name; }
    this.changed();
  }

  // MARK: Files

  /** Hook for sessions: a `.diffactly` path chosen as a side opens as a session instead. */
  openSessionHandler?: (path: string) => boolean;

  async open(path: string, side: Side) {
    if (this.openSessionHandler?.(path)) return;
    try {
      const text = await native.fs.readText(path);
      for (const f of this.features) f.releasing?.(side);
      if (side === "left") { this.leftName = basename(path); this.leftPath = path; } else { this.rightName = basename(path); this.rightPath = path; }
      this.setText(text, side);
      for (const f of this.features) f.opened?.(side, path);
      this.changed();
    } catch (e) {
      this.errorMessage = errorMessage(e);
      this.changed();
    }
  }

  /** Opens files handed to the app (command line, file manager, drops). */
  async openMany(paths: string[]) {
    if (paths.length >= 2) {
      await this.open(paths[0], "left");
      await this.open(paths[1], "right");
    } else if (paths[0]) {
      // Fill the original first; once both are files, replace the changed side.
      await this.open(paths[0], this.leftName === undefined ? "left" : "right");
    }
    if (this.mode === "edit" && paths.length >= 2) this.mode = "split";
  }

  async showOpenPanel(side: Side) {
    const label = this.title(side);
    const [path] = await native.dialog.open({
      title: `Open ${label}`, buttonLabel: `Open ${label}`, properties: ["openFile"],
      message: `Choose the ${label.toLowerCase()} file, or a saved Diffactly session`,
    });
    if (path) await this.open(path, side);
  }

  /** Called by an editor whenever its selection changes. */
  updateSelection(side: Side, selectedText: string, r: Range = mkRange(NOT_FOUND, 0)) {
    if (!selectedText) {
      if (this.selection?.side === side) this.selection = undefined;
    } else if (!(this.selection?.side === side && this.selection.text === selectedText && this.selection.range.location === r.location)) {
      this.selection = { side, counts: textCounts(selectedText), text: selectedText, range: r };
    }
    this.activeSide = side;
    this.changed();
  }

  // MARK: Export

  unifiedPatch(): Promise<string> {
    return engine.patch(
      this._leftText, this._rightText, this._options,
      this.leftName ? `a/${this.leftName}` : this.title("left").toLowerCase(),
      this.rightName ? `b/${this.rightName}` : this.title("right").toLowerCase(),
    );
  }

  get isIdentical() { return isIdentical(this.result); }
}

export function basename(path: string) { return path.split(/[\\/]/).filter(Boolean).pop() ?? path; }
export function dirname(path: string) {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i <= 0 ? path.slice(0, i + 1) : path.slice(0, i);
}
export function joinPath(dir: string, ...parts: string[]) {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return [dir.replace(/[\\/]+$/, ""), ...parts].join(sep);
}

/** Line and word highlight ranges for one editor (port of EditorHighlights). */
export function highlights(result: DiffResult, side: Side, text: string): EditorHighlights {
  const out: EditorHighlights = { lines: [], words: [], text };
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  for (const row of result.rows) {
    if (row.kind === "unchanged") continue;
    const line = side === "left" ? row.left : row.right;
    if (!line || line.number - 1 >= starts.length) continue;
    const start = starts[line.number - 1];
    const style: HighlightStyle = row.kind === "modified" ? "modified" : row.moveID !== undefined ? "moved" : row.kind === "removed" ? "removed" : "added";
    out.lines.push({ line: line.number, range: mkRange(start, line.text.length), style });
    if (row.kind !== "modified" && row.moveID === undefined) continue;
    let cursor = start;
    for (const seg of line.segments) {
      if (seg.isChanged) out.words.push({ range: mkRange(cursor, seg.text.length), style: row.moveID !== undefined ? "moved" : side === "left" ? "removed" : "added" });
      cursor += seg.text.length;
    }
  }
  return out;
}
