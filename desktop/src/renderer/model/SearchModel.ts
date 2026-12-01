// Find in both texts (port of SearchModel.swift).
import { Observable, uuid } from "../lib/observable";
import { native } from "../lib/platform";
import type { Range } from "../lib/range";
import type { DiffResult } from "../lib/engine";
import type { DiffDocument, Side } from "./DiffDocument";

export type SearchScope = "both" | "left" | "right";

export type SearchMatch = {
  id: string;
  side: Side;
  /** 1-based line number in that side's text. */
  line: number;
  /** UTF-16 range in the whole text. */
  range: Range;
  /** UTF-16 range within the line. */
  lineRange: Range;
  /** Row in `result.rows`, if any. */
  rowID?: number;
};

/** The macOS find pasteboard, shared by every window. */
let findPasteboard = "";

export class SearchModel extends Observable {
  isPresented = false;
  private _query = "";
  private _scope: SearchScope = "both";
  private _caseSensitive = false;
  private _wholeWord = false;
  private _useRegex = false;
  matches: SearchMatch[] = [];
  private _current?: number;
  /** Changes whenever the current match should be scrolled to. */
  scrollKey?: string;
  regexError?: string;
  private bySideAndLine: Record<Side, Map<number, SearchMatch[]>> = { left: new Map(), right: new Map() };
  /** Moves keyboard focus into the find field when the bar opens. */
  focusKey = 0;

  constructor(readonly document: DiffDocument) {
    super();
    document.textListeners.add(() => this.performSearch());
    document.analyzed = () => this.updateRowIDs(document.result);
  }

  get query() { return this._query; }
  set query(v: string) { if (v !== this._query) { this._query = v; this.performSearch(); } }
  get scope() { return this._scope; }
  set scope(v: SearchScope) { if (v !== this._scope) { this._scope = v; this.performSearch(); } }
  get caseSensitive() { return this._caseSensitive; }
  set caseSensitive(v: boolean) { if (v !== this._caseSensitive) { this._caseSensitive = v; this.performSearch(); } }
  get wholeWord() { return this._wholeWord; }
  set wholeWord(v: boolean) { if (v !== this._wholeWord) { this._wholeWord = v; this.performSearch(); } }
  get useRegex() { return this._useRegex; }
  set useRegex(v: boolean) { if (v !== this._useRegex) { this._useRegex = v; this.performSearch(); } }

  get currentMatchIndex() { return this._current; }
  set currentMatchIndex(i: number | undefined) {
    this._current = i;
    this.scrollKey = i !== undefined && this.matches[i] ? uuid() : undefined;
    this.changed();
    this.document.changed();
  }
  get currentMatch(): SearchMatch | undefined { return this._current === undefined ? undefined : this.matches[this._current]; }

  get matchSummary(): string {
    if (!this._query) return "";
    if (this.regexError) return "Invalid regex";
    if (!this.matches.length) return "No matches";
    return `${(this._current ?? -1) + 1} of ${this.matches.length}`;
  }

  matchesFor(side: Side, line: number): SearchMatch[] { return this.bySideAndLine[side].get(line) ?? []; }
  matchesOn(side: Side): SearchMatch[] { return this.matches.filter((m) => m.side === side); }

  performSearch() {
    this.regexError = undefined;
    if (!this._query) {
      this.matches = [];
      this.bySideAndLine = { left: new Map(), right: new Map() };
      this.currentMatchIndex = undefined;
      return;
    }
    const doc = this.document;
    const found: SearchMatch[] = [];
    for (const side of ["left", "right"] as Side[]) {
      if (this._scope !== "both" && this._scope !== side) continue;
      const { matches, error } = findMatches(doc.text(side), side, this._query, this._caseSensitive, this._wholeWord, this._useRegex, doc.result);
      found.push(...matches);
      if (error) this.regexError = error;
    }
    this.matches = found;
    this.index();
    if (!found.length) this.currentMatchIndex = undefined;
    else if (this._current !== undefined && this._current < found.length) this.currentMatchIndex = this._current;
    else this.currentMatchIndex = 0;
  }

  updateRowIDs(result: DiffResult) {
    if (!this.matches.length) return;
    const rows: Record<Side, Map<number, number>> = { left: new Map(), right: new Map() };
    for (const row of result.rows) {
      if (row.left) rows.left.set(row.left.number, row.id);
      if (row.right) rows.right.set(row.right.number, row.id);
    }
    for (const m of this.matches) m.rowID = rows[m.side].get(m.line);
    this.index();
    this.changed();
  }

  private index() {
    this.bySideAndLine = { left: new Map(), right: new Map() };
    for (const m of this.matches) {
      const map = this.bySideAndLine[m.side];
      map.set(m.line, [...(map.get(m.line) ?? []), m]);
    }
  }

  findNext() {
    if (!this.matches.length) { this.currentMatchIndex = undefined; return; }
    this.currentMatchIndex = this._current === undefined ? 0 : (this._current + 1) % this.matches.length;
  }
  findPrevious() {
    if (!this.matches.length) { this.currentMatchIndex = undefined; return; }
    this.currentMatchIndex = this._current === undefined ? this.matches.length - 1 : (this._current - 1 + this.matches.length) % this.matches.length;
  }

  openSearch(focusedSide?: Side) {
    const side = focusedSide ?? this.document.activeSide;
    if (side) this._scope = side;
    this.isPresented = true;
    this.focusKey++;
    this.performSearch();
    if (this._current === undefined && this.matches.length) this.currentMatchIndex = 0;
    this.changed();
    this.document.changed();
  }

  closeSearch() {
    this.isPresented = false;
    this.currentMatchIndex = undefined;
  }

  async useSelectionForSearch() {
    let text = this.document.selection?.text ?? "";
    if (!text) text = findPasteboard || (await native.clipboard.read().catch(() => ""));
    if (text) { findPasteboard = text; this._query = text; }
    this.openSearch(this.document.selection?.side);
  }
}

const isWordUnit = (c: string | undefined) => !!c && /[\p{L}\p{N}_]/u.test(c);

export function findMatches(
  text: string, side: Side, query: string, caseSensitive: boolean, wholeWord: boolean, useRegex: boolean, result?: DiffResult,
): { matches: SearchMatch[]; error?: string } {
  if (!text || !query) return { matches: [] };
  const raw: Range[] = [];
  if (useRegex) {
    const pattern = wholeWord ? `\\b(?:${query})\\b` : query;
    let re: RegExp;
    try {
      re = new RegExp(pattern, "gu" + (caseSensitive ? "" : "i"));
    } catch {
      try { re = new RegExp(pattern, "g" + (caseSensitive ? "" : "i")); } catch (e) { return { matches: [], error: (e as Error).message }; }
    }
    for (const m of text.matchAll(re)) if (m[0].length > 0) raw.push({ location: m.index!, length: m[0].length });
  } else {
    const hay = caseSensitive ? text : text.toLowerCase();
    const needle = caseSensitive ? query : query.toLowerCase();
    // toLowerCase can change lengths (e.g. "İ"); fall back to a case-insensitive regex then.
    if (hay.length !== text.length || needle.length !== query.length) {
      return findMatches(text, side, query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), caseSensitive, wholeWord, true, result);
    }
    const startsWord = isWordUnit(query[0]), endsWord = isWordUnit(query[query.length - 1]);
    let from = 0;
    while (from < hay.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      let ok = true;
      if (wholeWord) {
        if (startsWord && at > 0 && isWordUnit(text[at - 1])) ok = false;
        if (endsWord && at + needle.length < text.length && isWordUnit(text[at + needle.length])) ok = false;
      }
      if (ok) raw.push({ location: at, length: needle.length });
      from = at + Math.max(needle.length, 1);
    }
  }
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  const rowByLine = new Map<number, number>();
  for (const row of result?.rows ?? []) {
    const n = side === "left" ? row.left?.number : row.right?.number;
    if (n !== undefined) rowByLine.set(n, row.id);
  }
  const matches = raw.map((r): SearchMatch => {
    const line = lineNumber(r.location, starts);
    return { id: uuid(), side, line, range: r, lineRange: { location: r.location - starts[line - 1], length: r.length }, rowID: rowByLine.get(line) };
  });
  return { matches };
}

function lineNumber(location: number, starts: number[]) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= location) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}
