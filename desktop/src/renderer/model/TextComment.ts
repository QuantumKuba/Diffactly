// Comments pinned to passages in the editors, like review comments in a
// document editor (port of the macOS app's TextComment.swift).
//
// The comments of a tab live in a `CommentsModel` (get it with `commentsOf(doc)`).
// It keeps each comment on its passage while the text is edited; when an edit
// deletes the whole passage the comment is *detached*: it stays listed with the
// text it was on, and comes back if the passage does (e.g. after an undo).
// Comments on files are saved per file under the app's data folder and come
// back when the file is opened again. Sessions use `snapshot()` / `restore()`.
import { Observable, uuid } from "../lib/observable";
import { native } from "../lib/platform";
import { engine, type Change } from "../lib/engine";
import { type Range, range as mkRange, maxRange, substring, intersection, rangeEquals, isValid } from "../lib/range";
import { type DiffDocument, type DocumentFeature, type Side, other, joinPath } from "./DiffDocument";
import { claimCard, registerCard } from "./Cards";

export class TextComment {
  /** The passage was deleted; the comment no longer marks any text. */
  isDetached = false;
  isResolved = false;
  editedAt: Date;
  /** The passage when the comment was written. */
  readonly originalQuote: string;

  constructor(
    /** The editor the passage is in (flips when the sides are swapped). */
    public side: Side,
    /** Where the passage is now. For a detached comment, an empty range where it used to be. */
    public range: Range,
    /** The passage as it reads now (as it last read, once detached). */
    public quote: string,
    public body = "",
    readonly id = uuid(),
    originalQuote?: string,
    readonly createdAt = new Date(),
  ) {
    this.originalQuote = originalQuote ?? quote;
    this.editedAt = createdAt;
  }

  /** Blank comments (abandoned before anything was written) are discarded. */
  get isBlank() { return this.body.trim() === ""; }

  /** Shows in the editor (open, or resolved while those are shown). */
  isVisible(showingResolved: boolean) { return !this.isDetached && (!this.isResolved || showingResolved); }

  /** The passage for lists and cards: one line, shortened. */
  get snippet() {
    const flat = (this.isDetached ? this.originalQuote : this.quote).split(/\r\n|\r|\n/).join(" ").trim();
    return [...flat].length > 140 ? [...flat].slice(0, 140).join("") + "…" : flat;
  }
}

/** Which comment's card is open, and whether the user opened it on purpose (pinned) or it only shows while pointed at. */
export type CommentPresentation = { requestID: string; id: string; pinned: boolean; startsEditing: boolean };

/** A comment as saved in a session (SessionManifest.CommentState). */
export type CommentState = {
  id: string; side: Side; location: number; length: number; quote: string; originalQuote: string; body: string;
  isResolved: boolean; isDetached: boolean; created: string; edited: string;
};
/** The comments part of a saved tab (its comments plus the two view flags of SessionManifest.ViewState). */
export type CommentsSnapshot = { comments: CommentState[]; showsResolvedComments: boolean; showsComments: boolean };

/** `range` without leading and trailing whitespace. */
export function trimmedRange(r: Range, text: string): Range {
  let { location, length } = r;
  while (length > 0 && /\s/.test(text[location])) { location++; length--; }
  while (length > 0 && /\s/.test(text[location + length - 1])) length--;
  return mkRange(location, length);
}

/** Where a single position ends up after an edit (TrackedRange.shift). */
export function shift(location: number, change: Change): number {
  if (maxRange(change.old) <= location) return location + change.new.length - change.old.length;
  if (change.old.location < location) return change.new.location;
  return location;
}

const byReadingOrder = (a: TextComment, b: TextComment) =>
  (a.side === "left" ? 0 : 1) - (b.side === "left" ? 0 : 1) || a.range.location - b.range.location;

export class CommentsModel extends Observable implements DocumentFeature {
  /** Notes pinned to passages in either editor, in the order they were added. */
  comments: TextComment[] = [];
  /** The comment whose card is open. */
  presented?: CommentPresentation;
  /** Paint resolved comments in the editors too (they're always listed). */
  showsResolved = false;
  /** Drives the comments sidebar. */
  isShowing = false;
  /** The comment last shown, where next / previous continue from. */
  currentID?: string;
  /** Where comments on files are saved (none: kept in this tab only). */
  store?: CommentStore;

  /** The text each comment's range refers to; tracking only moves comments whose base is the edit's old text. */
  private base = new WeakMap<TextComment, string>();
  /** Edits are followed one after another (the engine is asynchronous). */
  private queue: Promise<void> = Promise.resolve();
  private swaps = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;

  constructor(readonly doc: DiffDocument) {
    super();
    if (doc.persistsSettings) this.store = CommentStore.shared;
    doc.features.push(this);
    const previous = doc.modeLeftEditors;
    doc.modeLeftEditors = () => { previous?.(); if (this.presented) { this.presented = undefined; this.changed(); } };
    registerCard(doc, "comment", { pinned: () => this.presented?.pinned, close: () => { const id = this.presented?.id; if (id) this.cardClosed(id); } });
  }

  /** Resolves once every edit so far has been followed. */
  settled(): Promise<void> { return this.queue; }

  private enqueue(step: () => Promise<void>) {
    this.queue = this.queue.then(step).catch((e) => console.error("comments:", e));
  }

  override changed() { super.changed(); this.doc.changed(); }

  comment(id: string | undefined) { return id ? this.comments.find((c) => c.id === id) : undefined; }

  /** Comments that still mark text, in reading order (original first, then top to bottom), for next/previous. */
  get navigable(): TextComment[] {
    return this.comments
      .filter((c) => c.isVisible(this.showsResolved) || (c.id === this.presented?.id && !c.isDetached))
      .sort(byReadingOrder);
  }

  get openCount() { return this.comments.filter((c) => !c.isResolved).length; }

  /** The comments to paint in one editor. */
  marks(side: Side): TextComment[] {
    const length = this.doc.text(side).length;
    return this.comments.filter((c) => c.side === side && !c.isDetached && c.range.length > 0 && maxRange(c.range) <= length
      && (c.isVisible(this.showsResolved) || c.id === this.presented?.id));
  }

  /** The comment painted at `position` (the shortest one where comments overlap). */
  commentAt(side: Side, position: number): TextComment | undefined {
    return this.marks(side).filter((c) => position >= c.range.location && position < maxRange(c.range))
      .sort((a, b) => a.range.length - b.range.length)[0];
  }

  // MARK: Adding and editing

  /** Adds a comment on a passage (without its surrounding whitespace) and, by default, opens its card ready for writing. */
  add(side: Side, r: Range, body = "", present = true): TextComment | undefined {
    const text = this.doc.text(side);
    if (r.location < 0 || maxRange(r) > text.length) return undefined;
    const t = trimmedRange(r, text);
    if (t.length === 0) return undefined;
    const comment = new TextComment(side, t, substring(text, t), body);
    this.base.set(comment, text);
    this.comments.push(comment);
    if (present) {
      if (this.doc.mode !== "edit") this.doc.mode = "edit";
      this.currentID = comment.id;
      claimCard(this.doc, "comment", true);
      this.presented = { requestID: uuid(), id: comment.id, pinned: true, startsEditing: true };
    }
    this.commentsChanged();
    return comment;
  }

  /** Menu command: comments the passage selected in an editor. */
  async addForSelection(): Promise<TextComment | undefined> {
    const sel = this.doc.selection;
    if (!sel || sel.range.location < 0 || !sel.text) return undefined;
    const text = this.doc.text(sel.side);
    const r = substring(text, sel.range) === sel.text ? sel.range : (await engine.locate(sel.text, text, sel.range)) ?? sel.range;
    return this.doc.text(sel.side) === text ? this.add(sel.side, r) : undefined;
  }

  delete(id: string) { this.deleteWhere((c) => c.id === id); }

  deleteWhere(shouldDelete: (c: TextComment) => boolean, save = true) {
    const gone = new Set(this.comments.filter(shouldDelete).map((c) => c.id));
    if (!gone.size) return;
    this.comments = this.comments.filter((c) => !gone.has(c.id));
    if (this.presented && gone.has(this.presented.id)) this.presented = undefined;
    if (this.currentID && gone.has(this.currentID)) this.currentID = undefined;
    if (save) this.commentsChanged(); else this.changed();
  }

  setResolved(id: string, resolved: boolean) {
    const c = this.comment(id);
    if (!c || c.isResolved === resolved) return;
    c.isResolved = resolved;
    c.editedAt = new Date();
    this.commentsChanged();
  }

  setShowsResolved(v: boolean) { this.showsResolved = v; this.changed(); }
  setShowing(v: boolean) { this.isShowing = v; this.changed(); }

  // MARK: Card

  /** Opens (id) or closes (undefined) a comment's card. Pointing at a passage never replaces a card the user opened on purpose. */
  present(id: string | undefined, pinned: boolean, editing = false) {
    const current = this.presented;
    if (current?.pinned && !pinned && id !== current.id) return;
    if (!id) { this.presented = undefined; this.changed(); return; }
    if (!claimCard(this.doc, "comment", pinned)) return;
    this.currentID = id;
    this.presented = { requestID: uuid(), id, pinned, startsEditing: editing };
    this.changed();
  }

  /** The user closed a card. A comment closed before anything was written in it goes away. */
  cardClosed(id: string) {
    if (this.presented?.id === id) this.presented = undefined;
    if (this.comment(id)?.isBlank) this.delete(id); else this.commentsChanged();
  }

  /** Selects a comment's passage, scrolls to it and opens its card. */
  reveal(id: string, editing = false) {
    const c = this.comment(id);
    if (!c) return;
    if (this.doc.mode !== "edit") this.doc.mode = "edit";
    this.currentID = id;
    if (!c.isDetached) {
      this.doc.selectionRequest = { id: uuid(), side: c.side, range: c.range };
      claimCard(this.doc, "comment", true);
      this.presented = { requestID: uuid(), id, pinned: true, startsEditing: editing };
    }
    this.changed();
  }

  showNext() { this.move(1); }
  showPrevious() { this.move(-1); }

  private move(offset: number) {
    const ordered = this.navigable;
    if (!ordered.length) return;
    const id = this.presented?.id ?? this.currentID;
    const current = ordered.findIndex((c) => c.id === id);
    const next = current >= 0 ? (current + offset + ordered.length) % ordered.length : offset > 0 ? 0 : ordered.length - 1;
    this.reveal(ordered[next].id);
  }

  // MARK: Hover (a card opens after the pointer rests on a passage, and closes when it leaves)

  private hoverID?: string;
  private cardHovered = false;
  private openTimer?: ReturnType<typeof setTimeout>;
  private closeTimer?: ReturnType<typeof setTimeout>;

  /** The pointer moved onto (id) or off (undefined) a commented passage. */
  hoverChanged(id: string | undefined) {
    if (id === this.hoverID) return;
    this.hoverID = id;
    clearTimeout(this.openTimer);
    if (!id) { this.scheduleHoverClose(); return; }
    clearTimeout(this.closeTimer);
    if (this.presented?.id === id || this.presented?.pinned) return;
    this.openTimer = setTimeout(() => { if (this.hoverID === id) this.present(id, false); }, 400);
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

  textChanged(side: Side, old: string, now: string) {
    const swaps = this.swaps;
    this.enqueue(() => this.track(swaps % 2 === this.swaps % 2 ? side : other(side), old, now));
  }

  /**
   * Moves each comment on `side` along with its passage. A comment whose
   * passage is deleted is detached (and reattached if the passage comes
   * straight back, e.g. after an undo).
   */
  private async track(sideNow: Side, old: string, now: string) {
    // `track` runs later; the side may have been swapped since the edit was queued.
    const affected = this.comments.filter((c) => c.side === sideNow && this.base.get(c) === old);
    if (!affected.length) return;
    const attached = affected.filter((c) => !c.isDetached);
    const detached = affected.filter((c) => c.isDetached);
    const { change, items } = await engine.track(old, now, attached.map((c) => ({ range: c.range, passage: c.quote })));
    for (const c of detached) {
      c.range = mkRange(Math.min(shift(c.range.location, change), now.length), 0);
      if (change.new.length === 0) continue;
      // Only text that just came back counts, not any other occurrence.
      for (const quote of new Set([c.quote, c.originalQuote])) {
        const found = await engine.locate(quote, now, change.new);
        if (found && found.length > 0 && rangeEquals(intersection(found, change.new), found)) {
          c.range = found;
          c.quote = quote;
          c.isDetached = false;
          break;
        }
      }
    }
    attached.forEach((c, i) => {
      let outcome = items[i];
      if (outcome.kind === "edited" && change.old.location <= c.range.location && maxRange(change.old) >= maxRange(c.range)) {
        // The whole passage was replaced. When the replaced text was mostly the
        // passage (e.g. an accepted rewrite of it), the comment moves to the new
        // text; when it was a much bigger edit (new text pasted over
        // everything), it detaches.
        const replacement = trimmedRange(change.new, now);
        outcome = replacement.length > 0 && c.range.length * 2 >= change.old.length ? { kind: "edited", range: replacement } : { kind: "removed" };
      }
      if (outcome.kind === "intact") c.range = outcome.range;
      else if (outcome.kind === "edited") { c.range = outcome.range; c.quote = substring(now, outcome.range); }
      else { c.range = mkRange(Math.min(shift(c.range.location, change), now.length), 0); c.isDetached = true; }
    });
    for (const c of affected) this.base.set(c, now);
    this.commentsChanged(1000);
  }

  /** Swapping the texts takes their comments along. */
  swapped() {
    this.swaps++;
    for (const c of this.comments) c.side = other(c.side);
    this.changed();
  }

  /**
   * A side's file is about to be replaced or closed: its comments are saved
   * with it and leave the tab (they come back when it's reopened). Comments on
   * pasted text stay and follow the new text instead.
   */
  releasing(side: Side) {
    const path = this.doc.path(side);
    if (!path) return;
    this.saveComments(path);
    this.deleteWhere((c) => c.side === side, false);
  }

  /** Brings back the comments saved for a file just opened on `side`, finding each passage again (or detaching it if the file changed). */
  opened(side: Side, path: string) {
    const store = this.store;
    if (!store) return;
    const text = this.doc.text(side);
    this.enqueue(async () => {
      const saved = await store.comments(path);
      const restored: TextComment[] = [];
      for (const s of saved) {
        if (this.comment(s.id)) continue;
        const c = new TextComment(side, mkRange(0, 0), s.quote, s.body, s.id, s.originalQuote, new Date(s.createdAt));
        c.isResolved = s.isResolved;
        c.editedAt = new Date(s.editedAt);
        const hint = mkRange(Math.min(s.location, text.length), 0);
        const found = s.isDetached ? null : (await engine.locate(s.quote, text, hint)) ?? (await engine.locate(s.originalQuote, text, hint));
        if (found) { c.range = found; c.quote = substring(text, found); } else { c.range = hint; c.isDetached = true; }
        this.base.set(c, text);
        restored.push(c);
      }
      if (!restored.length) return;
      this.comments.push(...restored.filter((c) => !this.comment(c.id)));
      this.changed();
    });
  }

  isPristine() { return this.comments.length === 0; }

  // MARK: Saving with files

  /** Something about the comments changed: save those on files soon. */
  commentsChanged(debounceMs = 400) {
    this.changed();
    if (!this.store || (!this.doc.leftPath && !this.doc.rightPath)) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.saveFileComments(), debounceMs);
  }

  /** Saves the comments of both file-backed sides now. */
  saveFileComments() {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    for (const path of new Set([this.doc.leftPath, this.doc.rightPath].filter((p): p is string => !!p))) this.saveComments(path);
  }

  private saveComments(path: string) {
    if (!this.store) return;
    const sides = (["left", "right"] as Side[]).filter((s) => this.doc.path(s) === path);
    const mine = this.comments.filter((c) => sides.includes(c.side) && !c.isBlank);
    void this.store.save(mine.map(savedComment), path);
  }

  // MARK: Sessions

  snapshot(): CommentsSnapshot {
    return {
      comments: this.comments.filter((c) => !c.isBlank).map((c) => ({
        id: c.id, side: c.side, location: c.range.location, length: c.range.length, quote: c.quote, originalQuote: c.originalQuote,
        body: c.body, isResolved: c.isResolved, isDetached: c.isDetached, created: c.createdAt.toISOString(), edited: c.editedAt.toISOString(),
      })),
      showsResolvedComments: this.showsResolved,
      showsComments: this.isShowing,
    };
  }

  /** Puts a saved tab's comments back (call after its texts are in place). */
  restore(state: CommentsSnapshot): Promise<void> {
    this.comments = [];
    this.presented = undefined;
    this.currentID = undefined;
    this.showsResolved = state.showsResolvedComments;
    this.isShowing = state.showsComments;
    this.changed();
    const texts = { left: this.doc.leftText, right: this.doc.rightText };
    this.enqueue(async () => {
      for (const s of state.comments) {
        const text = texts[s.side];
        const r = mkRange(s.location, s.length);
        const c = new TextComment(s.side, r, s.quote, s.body, s.id, s.originalQuote, new Date(s.created));
        c.isResolved = s.isResolved;
        c.editedAt = new Date(s.edited);
        let found: Range | null = null;
        if (!s.isDetached) {
          if (r.length > 0 && isValid(r, text) && substring(text, r) === s.quote) found = r;
          else if (s.quote) found = await engine.locate(s.quote, text, mkRange(Math.min(s.location, text.length), 0));
        }
        if (found) c.range = found; else { c.range = mkRange(Math.min(s.location, text.length), 0); c.isDetached = true; }
        this.base.set(c, text);
        this.comments.push(c);
      }
      this.changed();
    });
    return this.queue;
  }
}

const models = new WeakMap<DiffDocument, CommentsModel>();
/** The comments of a tab's document (created on first use). */
export function commentsOf(doc: DiffDocument): CommentsModel {
  let m = models.get(doc);
  if (!m) { m = new CommentsModel(doc); models.set(doc, m); }
  return m;
}

// MARK: - Saved comments

/** A comment as saved with its file (CommentStore.Saved). */
export type SavedComment = {
  id: string; body: string;
  /** The passage as it last read in Diffactly, and when first commented. */
  quote: string; originalQuote: string;
  /** Where the passage was (a hint for finding it again). */
  location: number;
  isResolved: boolean; isDetached: boolean; createdAt: string; editedAt: string;
};
type StoreFile = { comments: SavedComment[]; saved: string };

/** ISO 8601 without fractional seconds, as Swift's `.iso8601` strategy writes. */
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

const savedComment = (c: TextComment): SavedComment => ({
  id: c.id, body: c.body, quote: c.quote, originalQuote: c.originalQuote, location: c.range.location,
  isResolved: c.isResolved, isDetached: c.isDetached, createdAt: iso(c.createdAt), editedAt: iso(c.editedAt),
});

/** Comments saved per file (by path) in the app's data folder, so they're back when the file is opened again. */
export class CommentStore {
  /** Most files kept; the least recently saved go first. */
  static readonly fileLimit = 200;
  static readonly shared = new CommentStore(native.app.info().then((i) => joinPath(i.userData, "Comments.json")));

  /** Reads and writes happen one after another, so a read sees every earlier save. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly file: Promise<string>) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async read(): Promise<Record<string, StoreFile>> {
    try {
      const file = await this.file;
      return (await native.fs.exists(file)) ? JSON.parse(await native.fs.readText(file)) ?? {} : {};
    } catch { return {}; }
  }

  all() { return this.serial(() => this.read()); }

  comments(path: string): Promise<SavedComment[]> { return this.serial(async () => (await this.read())[path]?.comments ?? []); }

  /** Replaces what's saved for `path` (nothing saved when `comments` is empty). */
  save(comments: SavedComment[], path: string): Promise<void> {
    return this.serial(async () => {
      const files = await this.read();
      if (JSON.stringify(files[path]?.comments ?? []) === JSON.stringify(comments)) return;
      if (comments.length) files[path] = { comments, saved: iso(new Date()) }; else delete files[path];
      const keys = Object.keys(files);
      if (keys.length > CommentStore.fileLimit) {
        keys.sort((a, b) => Date.parse(files[a].saved) - Date.parse(files[b].saved));
        for (const old of keys.slice(0, keys.length - CommentStore.fileLimit)) delete files[old];
      }
      try {
        const file = await this.file;
        await native.fs.mkdir(file.replace(/[\\/][^\\/]*$/, ""));
        await native.fs.writeText(file, JSON.stringify(files));
      } catch {
        // Losing saved comments only costs the notes on reopening; the tab still has them.
      }
    });
  }
}
