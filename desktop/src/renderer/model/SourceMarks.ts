// Text the user highlighted in one editor so passage rewrites know exactly what
// to draw on. Marks on the other side replace the automatically matched
// counterpart; marks elsewhere on the passage's own side are sent as extra
// excerpts. Port of SourceMarks.swift.
import { uuid } from "../lib/observable";
import { engine, type PassageMatch } from "../lib/engine";
import { type Range, contains, intersects, isValid, maxRange, range as mkRange, substring } from "../lib/range";
import { other, type DiffDocument, type DocumentFeature, type Side } from "./DiffDocument";
import { PassageTracker } from "./PassageTracker";

export type SourceMark = { id: string; side: Side; /** Where the text is now (kept current through edits). */ range: Range; /** The marked text, as it reads now. */ text: string };
/** A mark as saved in a session (SessionManifest.HighlightState). */
export type HighlightState = { side: Side; location: number; length: number; text: string };

const isBlank = (s: string) => s.trim() === "";
/** NSLocationInRange, or the index right at the end. */
const touches = (r: Range, index: number) => index >= r.location && index <= maxRange(r);

/** The selection, found again in its side's text when the editor's range is stale. */
export async function locatedSelection(doc: DiffDocument): Promise<{ side: Side; range: Range; text: string } | undefined> {
  const s = doc.selection;
  if (!s || !s.text) return undefined;
  const text = doc.text(s.side);
  if (isValid(s.range, text) && substring(text, s.range) === s.text) return { side: s.side, range: s.range, text: s.text };
  return { side: s.side, range: (await engine.locate(s.text, text, s.range)) ?? s.range, text: s.text };
}

/** `text` at `range` in `full`, or found again nearby (undefined when it's gone). */
export async function relocate(text: string, full: string, range: Range): Promise<Range | undefined> {
  if (range.length > 0 && isValid(range, full) && substring(full, range) === text) return range;
  if (!text) return undefined;
  return (await engine.locate(text, full, mkRange(Math.min(range.location, full.length), 0))) ?? undefined;
}

export class SourceMarks implements DocumentFeature {
  marks: SourceMark[] = [];
  private readonly tracker = new PassageTracker();

  constructor(readonly doc: DiffDocument) {
    doc.features.push(this);
  }

  /** One side's marks in reading order. */
  on(side: Side): SourceMark[] {
    return this.marks.filter((m) => m.side === side).sort((a, b) => a.range.location - b.range.location);
  }

  /** Marks a range. Overlapping or touching marks on the same side merge into one. */
  mark(range: Range, side: Side) {
    const text = this.doc.text(side);
    if (range.location < 0 || range.length <= 0 || maxRange(range) > text.length || isBlank(substring(text, range))) return;
    let start = range.location, end = maxRange(range);
    const touching = this.marks.filter((m) => m.side === side && maxRange(m.range) >= start && m.range.location <= end);
    for (const m of touching) { start = Math.min(start, m.range.location); end = Math.max(end, maxRange(m.range)); }
    const merged = this.tracker.pin(mkRange(start, end - start), text);
    this.marks = [...this.marks.filter((m) => !touching.includes(m)), { id: uuid(), side, range: merged, text: substring(text, merged) }];
    this.doc.changed();
  }

  /** The mark covering `index` (or ending right at it). */
  markAt(index: number, side: Side) { return this.marks.find((m) => m.side === side && touches(m.range, index)); }

  removeAt(index: number, side: Side) {
    const m = this.markAt(index, side);
    if (m) this.remove(m.id);
  }

  remove(id: string) {
    this.marks = this.marks.filter((m) => m.id !== id);
    this.doc.changed();
  }

  /** Clears one side's marks, or both sides' (undefined). */
  clear(side?: Side) {
    this.marks = this.marks.filter((m) => side !== undefined && m.side !== side);
    this.doc.changed();
  }

  /** Selects and scrolls to the mark after the current selection (wrapping). */
  revealNext() {
    const ordered = [...this.on("left"), ...this.on("right")];
    if (!ordered.length) return;
    const s = this.doc.selection;
    const current = s ? ordered.findIndex((m) => m.side === s.side && m.range.location === s.range.location && m.range.length === s.range.length) : -1;
    const mark = ordered[current >= 0 ? (current + 1) % ordered.length : 0];
    if (this.doc.mode !== "edit") this.doc.mode = "edit";
    this.doc.selectionRequest = { id: uuid(), side: mark.side, range: mark.range };
    this.doc.updateSelection(mark.side, mark.text, mark.range);
  }

  /** Menu command: marks the selection, or unmarks it when it's already inside a mark. */
  async toggleSelection() {
    const s = await locatedSelection(this.doc);
    if (!s) return;
    const covering = this.marks.find((m) => m.side === s.side && contains(m.range, s.range));
    if (covering) this.remove(covering.id); else this.mark(s.range, s.side);
  }

  /** Whether the selection is already covered by a mark (for menu titles). */
  get selectionIsMarked(): boolean {
    const s = this.doc.selection;
    return !!s?.text && this.marks.some((m) => m.side === s.side && contains(m.range, s.range));
  }

  /** Ranges marked on one side, in reading order: what passage rewrites on the other side use. */
  rangesOn(side: Side): Range[] { return this.on(side).map((m) => m.range); }

  /** The other side's marked text for a passage on `side`, as a counterpart (null when nothing is marked there). */
  async markedCounterpart(side: Side, passage: string): Promise<PassageMatch | null> {
    const marks = this.rangesOn(other(side));
    if (!marks.length) return null;
    return engine.marked(marks, this.doc.text(other(side)), passage);
  }

  /** Marks on the passage's own side outside the passage, as excerpts. */
  markedExcerpts(side: Side, excluding: Range): string[] {
    return this.on(side).filter((m) => !intersects(m.range, excluding)).map((m) => m.text);
  }

  // MARK: Following the text

  textChanged(side: Side, old: string, now: string) {
    if (!this.marks.some((m) => m.side === side)) return;
    this.tracker.follow(old, now, () => this.marks.filter((m) => m.side === side).map((mark) => ({
      range: mark.range, passage: mark.text,
      update: (o) => {
        // A mark whose text was edited keeps covering what's left of it; one whose text is gone is dropped.
        const keep = o.kind !== "removed" && o.range.length > 0 && maxRange(o.range) <= now.length && !isBlank(substring(now, o.range));
        if (keep) { mark.range = o.range; mark.text = substring(now, o.range); } else this.marks = this.marks.filter((m) => m !== mark);
      },
    })), () => this.doc.changed());
  }

  swapped() {
    for (const m of this.marks) m.side = other(m.side);
  }

  isPristine() { return this.marks.length === 0; }

  /** Settles once edits made so far have been followed. */
  settled() { return this.tracker.settled(); }

  // MARK: Sessions

  snapshot(): HighlightState[] {
    return this.marks.map((m) => ({ side: m.side, location: m.range.location, length: m.range.length, text: m.text }));
  }

  /** Replaces the marks with saved ones, each found again in the current text (dropped when gone). */
  async restore(states: HighlightState[]) {
    this.marks = [];
    for (const s of states) {
      const full = this.doc.text(s.side);
      const found = await relocate(s.text, full, mkRange(s.location, s.length));
      if (found) this.marks.push({ id: uuid(), side: s.side, range: this.tracker.pin(found, full), text: s.text });
    }
    this.doc.changed();
  }
}

const models = new WeakMap<DiffDocument, SourceMarks>();
/** The AI source highlights of a document (created on first use). */
export function sourceMarks(doc: DiffDocument): SourceMarks {
  let m = models.get(doc);
  if (!m) { m = new SourceMarks(doc); models.set(doc, m); }
  return m;
}
