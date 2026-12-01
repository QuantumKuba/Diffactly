// Inline AI suggestions: a proposed rewrite of one passage, waiting in the
// editor to be accepted or rejected (nothing in the text changes until then).
// Port of AISuggestion.swift and the suggestion parts of DiffDocument.swift
// (tracking, marks, presenting, accepting) and SessionCapture.swift (states).
//
// Each answer the model gives becomes a version (V1, V2, …). Parts of a
// version can be rewritten again on their own (refinements), each with
// versions of its own; what the card, Compare and Accept use is the version on
// show with each part's chosen rewrite in place.
import { Observable, uuid } from "../lib/observable";
import { engine } from "../lib/engine";
import { type Range, intersects, isValid, maxRange, range as mkRange, substring } from "../lib/range";
import { other, type DiffDocument, type DocumentFeature, type Side } from "./DiffDocument";
import { PassageTracker } from "./PassageTracker";
import { trimmedRange } from "./TextComment";
import { relocate } from "./SourceMarks";
import { passageLinks } from "./PassageLinks";
import { counterpart } from "./RewriteSession";
import type { RewriteTruncation, SecondPassMode } from "./RewriteRunner";
import type { RewriteStrength, ThinkingEffort } from "../lib/engine";
import { acceptedRewritesOf, type AcceptedRewrite } from "./RewriteHistory";
import { claimCard, registerCard } from "./Cards";

export { acceptedRewritesOf } from "./RewriteHistory";
export type { AcceptedRewriteState } from "./RewriteHistory";

// MARK: - Helpers (SelectionRewrite.fit / replacing, PassageAlignment.trimmed)

/** The answer without its own outer whitespace, wrapped in the passage's. */
export function fit(replacement: string, original: string): string {
  const core = replacement.trim();
  if (!original.trim()) return core;
  return original.match(/^\s*/)![0] + core + original.match(/\s*$/)![0];
}

/** `r` replaced by `replacement` in `text`, or undefined when it's out of bounds. */
export function replacing(r: Range, text: string, replacement: string): string | undefined {
  return r.location < 0 || maxRange(r) > text.length ? undefined : text.slice(0, r.location) + replacement + text.slice(maxRange(r));
}

// MARK: - Status

export type Status =
  /** Waiting in its card for the user to pick settings and start it; nothing has been sent to the model yet. */
  | "configuring"
  | "drafting" | "auditing"
  | "ready"
  | { failed: string }
  /** The user edited the passage after asking, so the suggestion no longer replaces what's there. */
  | "stale";
export const isRunning = (s: Status) => s === "drafting" || s === "auditing";
export const isFailed = (s: Status): s is { failed: string } => typeof s === "object";
export const sameStatus = (a: Status, b: Status) => a === b || (isFailed(a) && isFailed(b) && a.failed === b.failed);

/** The choices an inline suggestion is written with, to tell when they changed after it was asked for (SuggestionSettings). */
export type SuggestionSettings = {
  promptID: string; strength: RewriteStrength; includeOtherSide: boolean; passageWeight: number; avoidAITells: boolean;
  academic: boolean; secondPass: SecondPassMode; extraNotes: string; providerID?: string; model: string;
  thinking?: ThinkingEffort; temperature?: number;
};

/** Everything the card shows about one answer. */
export type Answer = {
  replacement: string; status: Status; isThinking: boolean; reasoningCharacters: number; truncation?: RewriteTruncation;
  didAudit: boolean; label: string; basisLabel?: string;
  /** ms since 1970. */
  startedAt: number;
  /** Seconds. */
  duration?: number;
  isComplete: boolean;
};
const newAnswer = (label = "", basisLabel?: string): Answer => ({
  replacement: "", status: "drafting", isThinking: false, reasoningCharacters: 0, didAudit: false, label, basisLabel,
  startedAt: Date.now(), isComplete: false,
});

/** One finished answer. */
export type Version = {
  id: string; text: string; label: string; basisLabel?: string;
  /** ms since 1970. */
  date: number;
  duration?: number; didAudit: boolean; truncation?: RewriteTruncation;
};
const versionOf = (a: Answer): Version => ({
  id: uuid(), text: a.replacement, label: a.label, basisLabel: a.basisLabel, date: a.startedAt, duration: a.duration, didAudit: a.didAudit, truncation: a.truncation,
});
const answerOf = (v: Version): Answer => ({
  replacement: v.text, status: "ready", isThinking: false, reasoningCharacters: 0, truncation: v.truncation, didAudit: v.didAudit,
  label: v.label, basisLabel: v.basisLabel, startedAt: v.date, duration: v.duration, isComplete: true,
});

/** One stretch of the combined text: the version's own wording, or a rewritten part. */
export type ComposedPart = { text: string; refinement?: AISuggestion; versionRange: Range };

// MARK: - AISuggestion

export class AISuggestion extends Observable {
  static readonly versionLimit = 20;

  readonly id = uuid();
  replacement = "";
  isThinking = false;
  reasoningCharacters = 0;
  truncation?: RewriteTruncation;
  didAudit = false;
  /** What produced it, e.g. "Humanize · Moderate · gpt-5". */
  label = "";
  /** The blend that was used, e.g. "Based on the selection" (undefined without a counterpart). */
  basisLabel?: string;
  startedAt = Date.now();
  duration?: number;
  /** The settings it was last asked with (undefined when it came from the AI sheet). */
  settings?: SuggestionSettings;
  /** The request streaming into this suggestion. */
  job?: AbortController;
  /** The model finished its answer (so `replacement` is complete). */
  isComplete = false;

  /** The finished answers, oldest first (V1, V2, …). */
  versions: Version[] = [];
  /** The version on show; undefined while the answer being written (or one that failed) is on show, or for an answer set directly. */
  shownVersionID?: string;
  /** There's an answer being written, or one that failed, that isn't a version. */
  hasAttempt = false;
  /** That answer while an earlier version is on show. */
  private stashedAttempt?: Answer;
  /** Identifies the request writing the attempt, so a cancelled one can't write into the next. */
  private attemptToken = uuid();

  /** For a refinement: the suggestion whose version it rewrites part of, and that version. */
  parent?: AISuggestion;
  parentVersionID?: string;
  private _usesParentWording = false;
  /** The rewritten parts of each version, by version id, in text order. */
  refinementsByVersion = new Map<string, AISuggestion[]>();
  /** Part of the version on show (in its text) the user picked in the editor to rewrite, waiting in the card for them to start it. */
  proposedRefinement?: Range;
  private refinementWatchers = new Map<string, () => void>();

  constructor(
    /** The editor the passage is in (flips when the sides are swapped). */
    public side: Side,
    /** Where the passage is now (kept current by the document). For a refinement: where its part is in the version it belongs to. */
    public range: Range,
    /** The passage as it was when the suggestion was requested. */
    readonly original: string,
    public status: Status = "drafting",
  ) { super(); }

  /** A refinement switched back to the wording of the version it's part of. */
  get usesParentWording() { return this._usesParentWording; }
  set usesParentWording(v: boolean) { this._usesParentWording = v; this.changed(); }

  get isReady() { return this.status === "ready" && this.replacement.trim() !== ""; }

  /** The text that goes into the editor: the answer, with its rewritten parts, wrapped in the passage's own whitespace. */
  get fittedReplacement() { return fit(this.composedReplacement, this.original); }

  /** Ready, and none of the rewritten parts on show is still being written. */
  get isAcceptable() { return this.isReady && !this.refinements.some((p) => isRunning(p.status) && !p.usesParentWording); }

  cancel() {
    this.job?.abort();
    this.job = undefined;
    // An answer cut off behind an earlier version can't finish now.
    if (this.stashedAttempt && isRunning(this.stashedAttempt.status)) {
      this.stashedAttempt = undefined;
      this.hasAttempt = false;
      this.changed();
    }
  }

  /** Stops this suggestion's request and those of all its rewritten parts. */
  cancelAll() {
    this.cancel();
    for (const parts of this.refinementsByVersion.values()) for (const p of parts) p.cancelAll();
  }

  // MARK: Versions

  private get answer(): Answer {
    return {
      replacement: this.replacement, status: this.status, isThinking: this.isThinking, reasoningCharacters: this.reasoningCharacters,
      truncation: this.truncation, didAudit: this.didAudit, label: this.label, basisLabel: this.basisLabel,
      startedAt: this.startedAt, duration: this.duration, isComplete: this.isComplete,
    };
  }
  private set answer(a: Answer) {
    Object.assign(this, a);
    this.changed();
  }

  /** How many versions there are to pick from, counting the answer being written (or that failed). */
  get versionCount() { return this.versions.length + (this.hasAttempt ? 1 : 0); }

  /** The number of the version on show (1 for V1); undefined for an answer that isn't numbered. */
  get shownVersionNumber(): number | undefined {
    if (this.shownVersionID) { const i = this.versions.findIndex((v) => v.id === this.shownVersionID); return i < 0 ? undefined : i + 1; }
    return this.hasAttempt ? this.versions.length + 1 : undefined;
  }

  /** Where the answer being written (or that failed) is at; undefined without one. */
  get attemptStatus(): Status | undefined { return this.hasAttempt ? (this.stashedAttempt?.status ?? this.status) : undefined; }

  /** Stopping the answer being written would leave an earlier version to use. */
  get canDiscardAttempt() { return this.hasAttempt && this.versions.length > 0; }

  /** Starts a new answer, on show as the newest version while it streams. Returns the token its updates must carry. */
  beginAnswer(label: string, basisLabel?: string): string {
    // An answer set directly (from the AI panel, say) becomes V1.
    if (this.shownVersionID === undefined && !this.hasAttempt && this.isReady && this.isComplete) this.file(versionOf(this.answer));
    this.stashedAttempt = undefined;
    this.hasAttempt = true;
    this.shownVersionID = undefined;
    this.proposedRefinement = undefined;
    this.attemptToken = uuid();
    this.answer = newAnswer(label, basisLabel);
    return this.attemptToken;
  }

  /** Changes the answer being written, whether it's on show or behind an earlier version. Ignored for an answer that has been replaced. */
  updateAnswer(token: string, change: (a: Answer) => void) {
    if (!this.hasAttempt || token !== this.attemptToken) return;
    if (this.stashedAttempt) {
      const before = this.stashedAttempt.status;
      change(this.stashedAttempt);
      if (!sameStatus(this.stashedAttempt.status, before)) this.changed();
    } else {
      const live = this.answer;
      change(live);
      this.answer = live;
    }
  }

  /** Files the answer as the newest version once it's ready. One that failed or came back empty stays as the last attempt, next to the versions. */
  answerFinished(token: string) {
    if (!this.hasAttempt || token !== this.attemptToken) return;
    const finished = this.stashedAttempt ?? this.answer;
    if (finished.status !== "ready" || !finished.isComplete || !finished.replacement.trim()) return;
    const version = versionOf(finished);
    this.hasAttempt = false;
    this.file(version);
    // The user is looking at an earlier version: leave it on show.
    if (this.stashedAttempt) this.stashedAttempt = undefined; else this.shownVersionID = version.id;
    this.changed();
  }

  /** Shows a finished version, or with undefined the answer being written (or that failed). Not while the suggestion is out of date. */
  showVersion(id: string | undefined) {
    if (this.status === "stale" || id === this.shownVersionID) return;
    this.proposedRefinement = undefined;
    if (id) {
      const version = this.versions.find((v) => v.id === id);
      if (!version) return;
      if (this.hasAttempt && !this.stashedAttempt) this.stashedAttempt = this.answer;
      this.shownVersionID = id;
      this.answer = answerOf(version);
    } else if (this.stashedAttempt) {
      const stashed = this.stashedAttempt;
      this.stashedAttempt = undefined;
      this.shownVersionID = undefined;
      this.answer = stashed;
    }
  }

  /** Shows V`number` (the answer being written counts as the newest). */
  showVersionNumber(number: number) {
    if (number >= 1 && number <= this.versions.length) this.showVersion(this.versions[number - 1].id);
    else if (number === this.versions.length + 1 && this.hasAttempt) this.showVersion(undefined);
  }

  /** Stops the answer being written and goes back to the newest version. */
  discardAttempt() {
    this.job?.abort();
    this.job = undefined;
    if (!this.hasAttempt) return;
    this.hasAttempt = false;
    const last = this.versions[this.versions.length - 1];
    if (this.stashedAttempt) this.stashedAttempt = undefined;
    else if (last) { this.shownVersionID = last.id; this.answer = answerOf(last); }
    this.changed();
  }

  /** Takes over finished versions (the AI panel's for the same passage) and shows the one at `index`. */
  adoptVersions(list: Version[], index: number) {
    if (index < 0 || index >= list.length) return;
    this.cancelAll();
    this.refinementsByVersion = new Map();
    for (const unsubscribe of this.refinementWatchers.values()) unsubscribe();
    this.refinementWatchers = new Map();
    this.proposedRefinement = undefined;
    this.stashedAttempt = undefined;
    this.hasAttempt = false;
    this.versions = list;
    this.shownVersionID = list[index].id;
    this.answer = answerOf(list[index]);
  }

  private file(version: Version) {
    this.versions = [...this.versions, version];
    // Drop the oldest, but never the one on show.
    while (this.versions.length > AISuggestion.versionLimit) {
      const i = this.versions.findIndex((v) => v.id !== this.shownVersionID);
      if (i < 0) break;
      const [dropped] = this.versions.splice(i, 1);
      for (const part of this.refinementsByVersion.get(dropped.id) ?? []) { part.cancelAll(); this.unwatch(part); }
      this.refinementsByVersion.delete(dropped.id);
    }
  }

  // MARK: Refinements

  get isRefinement() { return !!this.parent; }

  /** The rewritten parts of the version on show, in text order. */
  get refinements(): AISuggestion[] { return (this.shownVersionID && this.refinementsByVersion.get(this.shownVersionID)) || []; }

  refinementCount(versionID: string) { return this.refinementsByVersion.get(versionID)?.length ?? 0; }

  /** What a rewritten part puts in its place: its answer on show (as far as it's written), or the version's own wording when switched back or when it failed. */
  get chosenText(): string {
    if (this.usesParentWording || !this.replacement.trim()) return this.original;
    return isRunning(this.status) || this.status === "ready" ? fit(this.replacement, this.original) : this.original;
  }

  /** The version on show split into its own wording and the rewritten parts. */
  get composedParts(): ComposedPart[] {
    const text = this.replacement;
    const parts: ComposedPart[] = [];
    let cursor = 0;
    const plain = (end: number) => {
      if (end <= cursor) return;
      const r = mkRange(cursor, end - cursor);
      parts.push({ text: substring(text, r), versionRange: r });
    };
    for (const part of this.refinements) {
      if (part.range.location < cursor || maxRange(part.range) > text.length) continue;
      plain(part.range.location);
      parts.push({ text: part.chosenText, refinement: part, versionRange: part.range });
      cursor = maxRange(part.range);
    }
    plain(text.length);
    return parts;
  }

  /** The version on show with each rewritten part's chosen text in place. */
  get composedReplacement(): string {
    return this.refinements.length === 0 ? this.replacement : this.composedParts.map((p) => p.text).join("");
  }

  /** Where each of `parts` is in the combined text. */
  static composedRanges(parts: ComposedPart[]): Range[] {
    let location = 0;
    return parts.map((p) => { const r = mkRange(location, p.text.length); location += p.text.length; return r; });
  }

  /** Parts of the version on show can be rewritten: it's a finished answer and the passage hasn't been edited since. */
  get canRefine() {
    return !this.isRefinement && this.status === "ready" && this.isComplete && (this.shownVersionID !== undefined || !this.hasAttempt);
  }

  /** The part of the version on show behind `range` of the combined text, without surrounding whitespace. Undefined when it touches a rewritten part or there's nothing left. */
  versionRangeForComposed(r: Range): Range | undefined {
    const parts = this.composedParts;
    const ranges = AISuggestion.composedRanges(parts);
    const composed = parts.map((p) => p.text).join("");
    if (r.location < 0 || maxRange(r) > composed.length) return undefined;
    const core = trimmedRange(r, composed);
    if (core.length <= 0) return undefined;
    for (let i = 0; i < parts.length; i++) {
      const at = ranges[i];
      if (parts[i].refinement) continue;
      if (core.location >= at.location && maxRange(core) <= maxRange(at)) return mkRange(parts[i].versionRange.location + core.location - at.location, core.length);
    }
    return undefined;
  }

  /** Where `r` of the version on show is in the combined text; undefined when it overlaps a rewritten part. */
  composedRangeForVersion(r: Range): Range | undefined {
    const parts = this.composedParts;
    const ranges = AISuggestion.composedRanges(parts);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.refinement) continue;
      if (r.location >= p.versionRange.location && maxRange(r) <= maxRange(p.versionRange)) return mkRange(ranges[i].location + r.location - p.versionRange.location, r.length);
    }
    return undefined;
  }

  /** Where `r` of the passage (relative to its start) went in the version on show, for a selection made in the editor. Undefined when it can't be told, or it lands on a part that's already rewritten. */
  async versionRangeForPassage(r: Range): Promise<Range | undefined> {
    if (!this.canRefine) return undefined;
    const mapped = await engine.alignMap(r, this.original, this.replacement).catch(() => null);
    if (!mapped) return undefined;
    return this.refinements.some((p) => intersects(p.range, mapped)) ? undefined : mapped;
  }

  /**
   * Adds `r` of the version on show (in its text) as a part to rewrite on its
   * own; an answer set directly is filed as V1 first. Undefined when the range
   * is blank, overlaps a part that's already rewritten, or the version can't be
   * refined. Nothing is sent to the model here.
   */
  addRefinement(r: Range): AISuggestion | undefined {
    if (!this.canRefine) return undefined;
    const text = this.replacement;
    if (r.location < 0 || maxRange(r) > text.length) return undefined;
    const core = trimmedRange(r, text);
    if (core.length <= 0 || this.refinements.some((p) => intersects(p.range, core))) return undefined;
    if (this.shownVersionID === undefined) {
      const version = versionOf(this.answer);
      this.file(version);
      this.shownVersionID = version.id;
    }
    const versionID = this.shownVersionID!;
    const part = new AISuggestion(this.side, core, substring(text, core));
    part.parent = this;
    part.parentVersionID = versionID;
    part.settings = this.settings;
    this.insertPart(versionID, part);
    this.proposedRefinement = undefined;
    this.changed();
    return part;
  }

  /** Puts a saved rewritten part back on the version at `versionIndex`. */
  restoreRefinement(versionIndex: number, r: Range, original: string, list: Version[], index: number | undefined, usesParentWording: boolean) {
    const version = this.versions[versionIndex];
    if (!version || !list.length) return;
    if (maxRange(r) > version.text.length || substring(version.text, r) !== original
      || (this.refinementsByVersion.get(version.id) ?? []).some((p) => intersects(p.range, r))) return;
    const part = new AISuggestion(this.side, r, original, "ready");
    part.parent = this;
    part.parentVersionID = version.id;
    part.adoptVersions(list, Math.min(Math.max(index ?? list.length - 1, 0), list.length - 1));
    part._usesParentWording = usesParentWording || index === undefined;
    this.insertPart(version.id, part);
  }

  /** Drops a rewritten part (its versions go with it). */
  removeRefinement(part: AISuggestion) {
    const versionID = part.parentVersionID;
    if (!versionID) return;
    part.cancelAll();
    const left = (this.refinementsByVersion.get(versionID) ?? []).filter((p) => p !== part);
    if (left.length) this.refinementsByVersion.set(versionID, left); else this.refinementsByVersion.delete(versionID);
    this.unwatch(part);
    this.changed();
  }

  private insertPart(versionID: string, part: AISuggestion) {
    const parts = [...(this.refinementsByVersion.get(versionID) ?? []), part].sort((a, b) => a.range.location - b.range.location);
    this.refinementsByVersion.set(versionID, parts);
    // Repaints whatever shows this suggestion when one of its parts changes.
    this.refinementWatchers.set(part.id, part.subscribe(() => this.changed()) as () => void);
  }

  private unwatch(part: AISuggestion) {
    this.refinementWatchers.get(part.id)?.();
    this.refinementWatchers.delete(part.id);
  }
}

// MARK: - Marks and presentation

export type SuggestionMarkStyle = "pending" | "ready" | "stale" | "accepted" | "history";
/** How a suggestion's passage (or an accepted rewrite) is painted in its editor. Accepted rewrites open on a click, not hovering. */
export type SuggestionMark = { id: string; range: Range; style: SuggestionMarkStyle };
export const isHistoryStyle = (s: SuggestionMarkStyle) => s === "accepted" || s === "history";

/** Which suggestion's card is open, and whether the user opened it on purpose (pinned) or it's only showing while the pointer rests on the passage. */
export type SuggestionPresentation = { requestID: string; id: string; pinned: boolean };

// MARK: - Session states (SessionManifest.SuggestionState / VersionState / RefinementState; dates ISO 8601, durations in seconds)

export type VersionState = {
  text: string; label: string; basisLabel?: string; date: string; duration?: number; didAudit: boolean; truncation?: RewriteTruncation;
  /** Parts of this version rewritten on their own (absent in older sessions). */
  refinements?: RefinementState[];
};
/** A part of a suggestion's version rewritten on its own, with its versions. */
export type RefinementState = {
  /** Where the part is in the version's text (UTF-16). */
  location: number; length: number; original: string;
  /** Index into `versions` of the one on show; absent when the version's own wording is used instead. */
  shownVersion?: number;
  versions: VersionState[];
};
/** An inline AI suggestion waiting for review, with all its versions. */
export type SuggestionState = {
  side: Side; location: number; length: number; original: string; isStale: boolean;
  /** Index into `versions` of the one on show. */
  shownVersion: number;
  versions: VersionState[];
};

const versionState = (v: Version): VersionState => ({
  text: v.text, label: v.label, basisLabel: v.basisLabel, date: new Date(v.date).toISOString(), duration: v.duration, didAudit: v.didAudit, truncation: v.truncation,
});
const versionFromState = (s: VersionState): Version => ({
  id: uuid(), text: s.text, label: s.label, basisLabel: s.basisLabel, date: Date.parse(s.date) || Date.now(), duration: s.duration, didAudit: !!s.didAudit, truncation: s.truncation,
});

/** Suggestions are kept with their finished versions; one still being set up, written or that failed before giving any answer has nothing to keep. */
export function suggestionState(s: AISuggestion): SuggestionState | undefined {
  const versions = s.versions;
  if (!versions.length) return undefined;
  const at = versions.findIndex((v) => v.id === s.shownVersionID);
  return {
    side: s.side, location: s.range.location, length: s.range.length, original: s.original, isStale: s.status === "stale",
    shownVersion: at < 0 ? versions.length - 1 : at,
    versions: versions.map((v) => {
      const parts = (s.refinementsByVersion.get(v.id) ?? []).map(refinementState).filter((p): p is RefinementState => !!p);
      return parts.length ? { ...versionState(v), refinements: parts } : versionState(v);
    }),
  };
}

/** A rewritten part is kept with its finished versions, like a suggestion. */
function refinementState(part: AISuggestion): RefinementState | undefined {
  const versions = part.versions;
  if (!versions.length) return undefined;
  const at = versions.findIndex((v) => v.id === part.shownVersionID);
  return {
    location: part.range.location, length: part.range.length, original: part.original,
    shownVersion: part.usesParentWording ? undefined : at < 0 ? versions.length - 1 : at, versions: versions.map(versionState),
  };
}

/** A suggestion with its saved versions and rewritten parts (not added). */
export function restoredSuggestion(saved: SuggestionState, r?: Range): AISuggestion | undefined {
  if (!saved.versions.length) return undefined;
  const s = new AISuggestion(saved.side, r ?? mkRange(saved.location, saved.length), saved.original, "ready");
  s.adoptVersions(saved.versions.map(versionFromState), Math.min(Math.max(saved.shownVersion, 0), saved.versions.length - 1));
  saved.versions.forEach((v, index) => {
    for (const part of v.refinements ?? []) {
      s.restoreRefinement(index, mkRange(part.location, part.length), part.original, part.versions.map(versionFromState), part.shownVersion, part.shownVersion === undefined);
    }
  });
  return s;
}

// MARK: - The suggestions of a document

export class SuggestionsModel extends Observable implements DocumentFeature {
  /** Pending AI rewrites of passages, in the order they were asked for. */
  suggestions: AISuggestion[] = [];
  /** The suggestion (or accepted rewrite) whose card is open. */
  presented?: SuggestionPresentation;
  /** The suggestion being compared side by side with the current text. */
  compared?: AISuggestion;
  private readonly tracker = new PassageTracker();

  constructor(readonly doc: DiffDocument) {
    super();
    doc.features.push(this);
    const previous = doc.modeLeftEditors;
    doc.modeLeftEditors = () => { previous?.(); if (this.presented) { this.presented = undefined; this.changed(); } };
    registerCard(doc, "suggestion", {
      pinned: () => this.presented?.pinned,
      close: () => { const id = this.presented?.id; if (id) this.cardClosed(id); },
    });
  }

  override changed() { super.changed(); this.doc.changed(); }

  /** Resolves once every edit so far has been followed. */
  settled() { return Promise.all([this.tracker.settled(), acceptedRewritesOf(this.doc).settled()]).then(() => undefined); }

  suggestion(id: string | undefined) { return id ? this.suggestions.find((s) => s.id === id) : undefined; }

  /** The pending suggestion on `side` whose passage takes in all of `r`. */
  enclosing(r: Range, side: Side) {
    return this.suggestions.find((s) => s.side === side && s.range.location <= r.location && maxRange(r) <= maxRange(s.range));
  }

  get readyCount() { return this.suggestions.filter((s) => s.isReady).length; }
  get runningCount() { return this.suggestions.filter((s) => isRunning(s.status)).length; }

  /** The tints for one editor. Accepted rewrites come first, so pending suggestions paint over them. */
  marks(side: Side): SuggestionMark[] {
    return [
      ...acceptedRewritesOf(this.doc).marks(side),
      ...this.suggestions.filter((s) => s.side === side).map((s): SuggestionMark => ({
        id: s.id, range: s.range,
        style: s.status === "ready" ? (s.isAcceptable ? "ready" : "pending") : s.status === "stale" || isFailed(s.status) ? "stale" : "pending",
      })),
    ];
  }

  /** Adds a suggestion, replacing any pending one for an overlapping passage, and opens its card. */
  add(s: AISuggestion, present = true) {
    this.remove((x) => x.side === s.side && intersects(x.range, s.range));
    s.range = this.tracker.pin(s.range, this.doc.text(s.side));
    this.suggestions = [...this.suggestions, s];
    if (present) {
      if (this.doc.mode !== "edit") this.doc.mode = "edit";
      claimCard(this.doc, "suggestion", true);
      this.presented = { requestID: uuid(), id: s.id, pinned: true };
    }
    this.changed();
  }

  /** Opens (id) or closes (undefined) a card. Merely pointing at a passage (`pinned` false) never replaces or closes a card the user opened on purpose. */
  present(id: string | undefined, pinned: boolean) {
    const current = this.presented;
    if (current?.pinned && !pinned && id !== current.id) return;
    if (!id) { this.presented = undefined; this.changed(); return; }
    if (!claimCard(this.doc, "suggestion", pinned)) return;
    this.presented = { requestID: uuid(), id, pinned };
    this.changed();
  }

  /** The user closed a card (clicked elsewhere or pressed Esc). */
  cardClosed(id: string) {
    if (this.presented?.id === id) this.presented = undefined;
    // A passage still in setup has nothing to keep once its card is dismissed.
    if (this.suggestion(id)?.status === "configuring") this.remove((s) => s.id === id);
    this.changed();
  }

  /** The model's progress changed a suggestion's status (repaints the tints). */
  statusChanged() { this.changed(); }

  /** The side's text with the suggestion applied, for the side-by-side preview. */
  textApplying(s: AISuggestion): string | undefined { return replacing(s.range, this.doc.text(s.side), s.fittedReplacement); }

  /** Swaps the passage for the suggestion as one undoable edit and selects the new text. Resolves false when there's nothing to accept. */
  async accept(id: string): Promise<boolean> {
    await this.settled();
    const s = this.suggestion(id);
    if (!s || !s.isAcceptable) return false;
    const current = this.doc.text(s.side);
    if (!isValid(s.range, current) || substring(current, s.range) !== s.original) {
      s.status = "stale";
      s.changed();
      this.changed();
      return false;
    }
    // What the passage matches on the other side, while its words still line up.
    const match = await counterpart(s.side, s.range, this.doc);
    if (this.doc.text(s.side) !== current || this.suggestion(id) !== s || !s.isAcceptable) return false;
    const saved = suggestionState(s);
    const replacement = s.fittedReplacement;
    const at = { ...s.range };
    // Take it (and any history inside the passage) off the lists first so the edit isn't tracked as a change to them.
    this.remove((x) => x.id === id);
    const history = acceptedRewritesOf(this.doc);
    const earlier = history.takeRewrites(at, s.side);
    if (!this.doc.replace(at, s.side, replacement)) { history.putBack(earlier); return false; }
    const r = mkRange(at.location, replacement.length);
    history.recordRewrite({ side: s.side, range: r, original: s.original, rewrite: replacement, label: s.label, suggestion: saved, earlier });
    passageLinks(this.doc).linkAcceptedRewrite(s.side, r, match);
    return true;
  }

  reject(id: string) { this.remove((s) => s.id === id); }

  /** Accepts every ready suggestion in one edit per side (one undo step). */
  async acceptAll() {
    await this.settled();
    const history = acceptedRewritesOf(this.doc);
    for (const side of ["left", "right"] as Side[]) {
      const text = this.doc.text(side);
      const ready = this.suggestions
        .filter((s) => s.side === side && s.isAcceptable && isValid(s.range, text) && substring(text, s.range) === s.original)
        .sort((a, b) => b.range.location - a.range.location);
      if (!ready.length) continue;
      const applied: AISuggestion[] = [];
      let previousStart = Infinity;
      for (const s of ready) if (maxRange(s.range) <= previousStart) { applied.push(s); previousStart = s.range.location; }
      const counterparts = await Promise.all(applied.map((s) => counterpart(side, s.range, this.doc)));
      if (this.doc.text(side) !== text) return;
      const saved = applied.map(suggestionState);
      const fitted = applied.map((s) => s.fittedReplacement);
      const ranges = applied.map((s) => ({ ...s.range }));
      const earlier = ranges.map((r) => history.takeRewrites(r, side));
      const ids = new Set(ready.map((s) => s.id));
      this.remove((s) => ids.has(s.id));
      let updated = text;
      applied.forEach((_, i) => { updated = replacing(ranges[i], updated, fitted[i])!; });
      this.doc.setText(updated, side);
      // Each passage moves by what the ones before it (later in `applied`) changed.
      applied.forEach((s, i) => {
        let before = 0;
        for (let j = i + 1; j < applied.length; j++) before += fitted[j].length - ranges[j].length;
        const r = mkRange(ranges[i].location + before, fitted[i].length);
        const carried = earlier[i].map((rec) => ({ ...rec, range: mkRange(rec.range.location + before, rec.range.length) }));
        history.recordRewrite({ side, range: r, original: s.original, rewrite: fitted[i], label: s.label, suggestion: saved[i], earlier: carried });
        passageLinks(this.doc).linkAcceptedRewrite(side, r, counterparts[i]);
      });
    }
  }

  rejectAll() { this.remove(() => true); }

  private remove(shouldRemove: (s: AISuggestion) => boolean) {
    const gone = this.suggestions.filter(shouldRemove);
    if (!gone.length) return;
    for (const s of gone) s.cancelAll();
    this.suggestions = this.suggestions.filter((s) => !gone.includes(s));
    if (this.presented && gone.some((s) => s.id === this.presented!.id)) this.presented = undefined;
    if (this.compared && gone.includes(this.compared)) this.compared = undefined;
    this.changed();
  }

  /** Opens the next suggestion's card (after the one showing), switching to the editors if needed. */
  presentNext() {
    if (!this.suggestions.length) return;
    const ordered = [...this.suggestions].sort((a, b) => (a.side === "left" ? 0 : 1) - (b.side === "left" ? 0 : 1) || a.range.location - b.range.location);
    const at = this.presented ? ordered.findIndex((s) => s.id === this.presented!.id) : -1;
    const next = at < 0 ? 0 : (at + 1) % ordered.length;
    if (this.doc.mode !== "edit") this.doc.mode = "edit";
    claimCard(this.doc, "suggestion", true);
    this.presented = { requestID: uuid(), id: ordered[next].id, pinned: true };
    this.changed();
  }

  showCompare(s: AISuggestion | undefined) { this.compared = s; this.changed(); }

  // MARK: Hover (a card opens after the pointer rests on a passage, and closes shortly after it leaves)

  private hoverID?: string;
  private cardHovered = false;
  private openTimer?: ReturnType<typeof setTimeout>;
  private closeTimer?: ReturnType<typeof setTimeout>;

  /** The pointer moved onto (id) or off (undefined) a suggestion's passage. */
  hoverChanged(id: string | undefined) {
    if (id === this.hoverID) return;
    this.hoverID = id;
    clearTimeout(this.openTimer);
    if (!id) { this.scheduleHoverClose(); return; }
    clearTimeout(this.closeTimer);
    // Pointing at another passage doesn't take over a card opened on purpose.
    if (this.presented?.id === id || this.presented?.pinned) return;
    this.openTimer = setTimeout(() => { if (this.hoverID === id) this.present(id, false); }, 350);
  }

  cardHover(inside: boolean) {
    this.cardHovered = inside;
    if (inside) clearTimeout(this.closeTimer); else this.scheduleHoverClose();
  }

  private scheduleHoverClose() {
    if (!this.presented || this.presented.pinned) return;
    clearTimeout(this.closeTimer);
    this.closeTimer = setTimeout(() => {
      const shown = this.presented;
      if (!shown || shown.pinned || this.cardHovered || this.hoverID === shown.id) return;
      this.present(undefined, false);
    }, 450);
  }

  // MARK: Following the text (DocumentFeature)

  /** Moves each suggestion on `side` along with its passage. One whose passage was edited goes stale; one whose passage is gone is dropped. */
  textChanged(side: Side, old: string, now: string) {
    if (!this.suggestions.some((s) => s.side === side)) return;
    const removed = new Set<string>();
    this.tracker.follow(old, now, () => this.suggestions.filter((s) => s.side === side).map((s) => ({
      range: s.range, passage: s.original,
      update: (o) => {
        if (o.kind === "removed") { removed.add(s.id); return; }
        s.range = o.range;
        if (o.kind === "intact") {
          // Undoing an edit brings the passage back.
          if (s.status === "stale") s.status = s.isComplete ? "ready" : { failed: "The passage was edited while the model was writing. Rewrite it again." };
        } else if (s.status !== "stale" && s.status !== "configuring") {
          // One still in setup asked for nothing yet; it starts on the passage as it reads then.
          s.cancel();
          s.status = "stale";
        }
        s.changed();
      },
    })), () => { if (removed.size) this.remove((s) => removed.has(s.id)); else this.changed(); });
  }

  /** Suggestions travel with their text when the sides are swapped. */
  swapped() { for (const s of this.suggestions) s.side = other(s.side); }

  /** Suggestions belong to the text being replaced. */
  releasing(side: Side) { this.remove((s) => s.side === side); }

  isPristine() { return this.suggestions.length === 0; }

  // MARK: Sessions

  snapshot(): SuggestionState[] { return this.suggestions.map(suggestionState).filter((s): s is SuggestionState => !!s); }

  /** Puts saved suggestions back (call after the texts are in place). One whose passage was edited comes back stale, to regenerate. */
  async restore(states: SuggestionState[]) {
    this.rejectAll();
    this.presented = undefined;
    for (const saved of states) {
      const full = this.doc.text(saved.side);
      const found = await relocate(saved.original, full, mkRange(saved.location, saved.length));
      const s = restoredSuggestion(saved, found);
      if (!s) continue;
      if (!found) {
        if (maxRange(s.range) > full.length) continue;
        s.status = "stale";
      }
      this.add(s, false);
    }
  }
}

const models = new WeakMap<DiffDocument, SuggestionsModel>();
/** The inline suggestions of a document (created on first use). */
export function suggestionsOf(doc: DiffDocument): SuggestionsModel {
  let m = models.get(doc);
  if (!m) { m = new SuggestionsModel(doc); models.set(doc, m); }
  return m;
}

export type { AcceptedRewrite };
