// Passages an AI rewrite was accepted into. Each keeps what the passage said
// before, every rewrite accepted on top of it, and the suggestion the last one
// was picked from, so the text can be compared with any of them, put back, or
// reopened as a suggestion. Nothing here changes the text by itself.
// Port of RewriteHistory.swift (AcceptedRewrite and its DiffDocument parts).
import { uuid } from "../lib/observable";
import { type Range, isValid, maxRange, range as mkRange, substring } from "../lib/range";
import { other, type DiffDocument, type DocumentFeature, type Side } from "./DiffDocument";
import { PassageTracker } from "./PassageTracker";
import { relocate } from "./SourceMarks";
import { replacing, restoredSuggestion, suggestionsOf, type SuggestionMark, type SuggestionState, type AISuggestion } from "./AISuggestion";

/** One accepted rewrite: the text it replaced and what it put in. */
export type Step = {
  original: string; rewrite: string;
  /** What produced it, e.g. "Humanize · Moderate · gpt-5". */
  label: string;
  /** ms since 1970. */
  date: number;
  /** The suggestion it was accepted from (every version and rewritten part), to reopen it; undefined for rewrites from the AI panel and for steps that no longer line up with the passage. */
  suggestion?: SuggestionState;
};

/** applied: reads as the last rewrite accepted; reverted: back to the text from before any rewrite; step: another step (index into `texts`); edited: edited by hand since. */
export type RewriteState = { kind: "applied" } | { kind: "reverted" } | { kind: "step"; index: number } | { kind: "edited" };

export type AcceptedRewrite = {
  readonly id: string;
  side: Side;
  /** Where the passage is now (kept current through edits). */
  range: Range;
  /** The passage as it reads now. */
  text: string;
  /** Oldest first; never empty. */
  steps: Step[];
};

/** The passage before the first rewrite. */
export const originalOf = (r: AcceptedRewrite) => r.steps[0]?.original ?? r.text;
/** The last rewrite accepted. */
export const latestOf = (r: AcceptedRewrite) => r.steps[r.steps.length - 1]?.rewrite ?? r.text;
/** Every text the passage has had: the original, then each rewrite. */
export const textsOf = (r: AcceptedRewrite) => [originalOf(r), ...r.steps.map((s) => s.rewrite)];
export function stateOf(r: AcceptedRewrite): RewriteState {
  if (r.text === latestOf(r)) return { kind: "applied" };
  if (r.text === originalOf(r)) return { kind: "reverted" };
  const i = textsOf(r).indexOf(r.text);
  return i >= 0 ? { kind: "step", index: i } : { kind: "edited" };
}
/** The step on show in the editor, as an index into `texts`; undefined when edited. */
export function currentIndexOf(r: AcceptedRewrite): number | undefined {
  const i = textsOf(r).lastIndexOf(r.text);
  return i < 0 ? undefined : i;
}

/** A passage with accepted AI rewrites, as saved in a session (SessionManifest.AcceptedRewriteState; dates ISO 8601). */
export type AcceptedRewriteState = {
  side: Side; location: number; length: number; text: string;
  steps: { original: string; rewrite: string; label: string; date: string; suggestion?: SuggestionState }[];
};

export class RewriteHistory implements DocumentFeature {
  records: AcceptedRewrite[] = [];
  private readonly tracker = new PassageTracker();

  constructor(readonly doc: DiffDocument) {
    doc.features.push(this);
  }

  private changed() { suggestionsOf(this.doc).changed(); }

  settled() { return this.tracker.settled(); }

  /** One side's accepted rewrites in reading order. */
  on(side: Side) { return this.records.filter((r) => r.side === side).sort((a, b) => a.range.location - b.range.location); }

  record(id: string | undefined) { return id ? this.records.find((r) => r.id === id) : undefined; }

  /** Takes the records inside `r` off the list, before the range is replaced, to carry into the record of what replaces it. */
  takeRewrites(r: Range, side: Side): AcceptedRewrite[] {
    const inside = this.records.filter((x) => x.side === side && x.range.location >= r.location && maxRange(x.range) <= maxRange(r));
    if (inside.length) this.records = this.records.filter((x) => !inside.includes(x));
    return inside;
  }

  /** Puts records taken with `takeRewrites` back (the edit they were taken for didn't happen). */
  putBack(records: AcceptedRewrite[]) {
    for (const r of records) r.range = this.tracker.pin(r.range, this.doc.text(r.side));
    this.records = [...this.records, ...records];
    this.changed();
  }

  /**
   * Remembers that `range` on `side` now holds `rewrite` in place of `original`.
   * `earlier` are the records that were inside the replaced text (from
   * `takeRewrites`): their steps come first, so the passage's first original is never lost.
   */
  recordRewrite({ side, range, original, rewrite, label, suggestion, earlier = [], date = Date.now() }: {
    side: Side; range: Range; original: string; rewrite: string; label: string; suggestion?: SuggestionState; earlier?: AcceptedRewrite[]; date?: number;
  }): AcceptedRewrite | undefined {
    if (original === rewrite) return undefined;
    const step: Step = { original, rewrite, label, date, suggestion };
    let steps: Step[] = [];
    const previous = earlier.reduce<AcceptedRewrite | undefined>((best, r) => (!best || r.range.length > best.range.length ? r : best), undefined);
    if (previous && previous.range.location >= range.location && maxRange(previous.range) <= range.location + original.length) {
      // Widen its steps to the whole passage that was replaced.
      const prefix = original.slice(0, previous.range.location - range.location);
      const suffix = original.slice(maxRange(previous.range) - range.location);
      const same = !prefix && !suffix;
      // Reopening a step needs the passage it was asked for exactly.
      steps = previous.steps.map((s) => ({ ...s, original: prefix + s.original + suffix, rewrite: prefix + s.rewrite + suffix, suggestion: same ? s.suggestion : undefined }));
    }
    const record: AcceptedRewrite = { id: uuid(), side, range: this.tracker.pin(range, this.doc.text(side)), text: rewrite, steps: [...steps, step] };
    this.records = [...this.records, record];
    this.changed();
    return record;
  }

  /** The record still points at its text (the editor hasn't moved on). */
  private isCurrent(r: AcceptedRewrite) {
    const text = this.doc.text(r.side);
    return isValid(r.range, text) && substring(text, r.range) === r.text;
  }

  /** Puts `texts[index]` of a rewrite's history back into the passage (one undoable edit). Index 0 is the original. */
  async showStep(index: number, id: string): Promise<boolean> {
    await this.settled();
    const r = this.record(id);
    if (!r) return false;
    const target = textsOf(r)[index];
    if (target === undefined || target === r.text || !this.isCurrent(r)) return false;
    return this.doc.replace(r.range, r.side, target);
  }

  revert(id: string) { return this.showStep(0, id); }

  /**
   * Puts the passage back as it was before the last rewrite and opens that
   * rewrite's suggestion again, with all its versions and rewritten parts, to
   * pick again. The step leaves the history (accepting adds it back).
   */
  async reopen(id: string): Promise<AISuggestion | undefined> {
    await this.settled();
    const r = this.record(id);
    const step = r?.steps[r.steps.length - 1];
    if (!r || !step?.suggestion || r.text !== step.rewrite || !this.isCurrent(r)) return undefined;
    const location = r.range.location;
    // Off the list first, so the edit isn't followed as a change to it.
    const rest = r.steps.slice(0, -1);
    this.records = this.records.filter((x) => x !== r);
    if (!this.doc.replace(r.range, r.side, step.original)) { this.putBack([r]); return undefined; }
    const at = mkRange(location, step.original.length);
    if (rest.length) {
      // The earlier steps still end in the text now in place.
      this.records = [...this.records, { ...r, range: this.tracker.pin(at, this.doc.text(r.side)), text: step.original, steps: rest }];
    }
    const s = restoredSuggestion({ ...step.suggestion, side: r.side, location: at.location, length: at.length }, at);
    if (!s) return undefined;
    s.status = "ready";
    suggestionsOf(this.doc).add(s);
    return s;
  }

  /** Stops keeping a passage's history; the text stays as it is. */
  forget(id: string) {
    this.records = this.records.filter((r) => r.id !== id);
    const s = suggestionsOf(this.doc);
    if (s.presented?.id === id) s.presented = undefined;
    this.changed();
  }

  forgetAll() {
    const s = suggestionsOf(this.doc);
    if (s.presented && this.record(s.presented.id)) s.presented = undefined;
    this.records = [];
    this.changed();
  }

  /** The editor marks for accepted rewrites (clicked, not hovered, to open). */
  marks(side: Side): SuggestionMark[] {
    return this.on(side).map((r) => ({ id: r.id, range: r.range, style: stateOf(r).kind === "applied" ? "accepted" : "history" }));
  }

  /** The side's text with the passage reading `texts[index]`, for previews. */
  textShowing(r: AcceptedRewrite, index: number): string | undefined {
    const t = textsOf(r)[index];
    return t === undefined ? undefined : replacing(r.range, this.doc.text(r.side), t);
  }

  // MARK: Following the text (DocumentFeature)

  /** Moves each record on `side` along with its passage. An edit inside it (including putting back an earlier step) leaves it covering the new text; one whose passage is gone is dropped. */
  textChanged(side: Side, old: string, now: string) {
    if (!this.records.some((r) => r.side === side)) return;
    if (!now) { this.records = this.records.filter((r) => r.side !== side); this.changed(); return; }
    this.tracker.follow(old, now, () => this.records.filter((r) => r.side === side).map((r) => ({
      range: r.range, passage: r.text,
      update: (o) => {
        if (o.kind !== "removed" && o.range.length > 0 && maxRange(o.range) <= now.length) { r.range = o.range; r.text = substring(now, o.range); }
        else this.records = this.records.filter((x) => x !== r);
      },
    })), () => this.changed());
  }

  swapped() { for (const r of this.records) r.side = other(r.side); }

  isPristine() { return this.records.length === 0; }

  // MARK: Sessions

  snapshot(): AcceptedRewriteState[] {
    return this.records.map((r) => ({
      side: r.side, location: r.range.location, length: r.range.length, text: r.text,
      steps: r.steps.map((s) => ({ original: s.original, rewrite: s.rewrite, label: s.label, date: new Date(s.date).toISOString(), suggestion: s.suggestion })),
    }));
  }

  /** Puts saved records back, each found again in the current text (dropped when gone). Call after the texts are in place. */
  async restore(states: AcceptedRewriteState[]) {
    this.records = [];
    for (const saved of states) {
      if (!saved.steps.length) continue;
      const full = this.doc.text(saved.side);
      const found = await relocate(saved.text, full, mkRange(saved.location, saved.length));
      if (!found) continue;
      this.records.push({
        id: uuid(), side: saved.side, range: this.tracker.pin(found, full), text: saved.text,
        steps: saved.steps.map((s) => ({ original: s.original, rewrite: s.rewrite, label: s.label, date: Date.parse(s.date) || Date.now(), suggestion: s.suggestion })),
      });
    }
    this.changed();
  }
}

const models = new WeakMap<DiffDocument, RewriteHistory>();
/** The accepted-rewrite history of a document (created on first use). */
export function acceptedRewritesOf(doc: DiffDocument): RewriteHistory {
  let m = models.get(doc);
  if (!m) { m = new RewriteHistory(doc); models.set(doc, m); }
  return m;
}
