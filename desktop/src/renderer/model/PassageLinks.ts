// A passage in the left text paired with the one in the right text that says
// the same thing, for when the comparison can't line them up on its own (a
// rewrite changed most of the words, say). Links are made by hand, or when an
// AI rewrite is accepted (paired with what the passage matched before its words
// changed). They follow their text through edits, take the place of the
// automatic match for rewrites, and show as ribbons in Split. Port of PassageLinks.swift.
import { uuid } from "../lib/observable";
import { engine, type Lines, type PassageMatch } from "../lib/engine";
import { type Range, intersects, isValid, maxRange, range as mkRange, substring } from "../lib/range";
import { other, type DiffDocument, type DocumentFeature, type Side } from "./DiffDocument";
import { PassageTracker, type Followed } from "./PassageTracker";
import { locatedSelection, relocate, sourceMarks } from "./SourceMarks";

export type PassageLink = {
  id: string; left: Range; leftText: string; right: Range; rightText: string;
  /** Made when an AI rewrite was accepted, rather than by the user. */
  isAutomatic: boolean;
};
/** The first half of a link being made: text picked on one side, waiting for the matching text on the other. */
export type PendingLinkEnd = { side: Side; range: Range; text: string };
/** A link as saved in a session (SessionManifest.LinkState). */
export type LinkState = {
  leftLocation: number; leftLength: number; leftText: string;
  rightLocation: number; rightLength: number; rightText: string; isAutomatic: boolean;
};

export const linkRange = (l: PassageLink, side: Side) => (side === "left" ? l.left : l.right);
export const linkText = (l: PassageLink, side: Side) => (side === "left" ? l.leftText : l.rightText);
function setEnd(l: PassageLink, side: Side, r: Range, text: string) {
  if (side === "left") { l.left = r; l.leftText = text; } else { l.right = r; l.rightText = text; }
}
const isBlank = (s: string) => s.trim() === "";

export class PassageLinks implements DocumentFeature {
  links: PassageLink[] = [];
  pending?: PendingLinkEnd;
  /** The link under the pointer, painted stronger on both sides. */
  hoveredID?: string;
  private readonly tracker = new PassageTracker();

  constructor(readonly doc: DiffDocument) {
    doc.features.push(this);
    doc.userLinkLines = () => this.links.map((l) => ({
      id: l.id, left: linesOf(doc.text("left"), l.left), right: linesOf(doc.text("right"), l.right),
    }));
  }

  /**
   * Links `left` and `right`. A link already joining text that overlaps both is
   * replaced. Undefined when either range is blank or out of bounds.
   */
  addLink(left: Range, right: Range, automatic = false): PassageLink | undefined {
    const l = this.doc.text("left"), r = this.doc.text("right");
    if (left.length <= 0 || right.length <= 0 || !isValid(left, l) || !isValid(right, r)) return undefined;
    const leftText = substring(l, left), rightText = substring(r, right);
    if (isBlank(leftText) || isBlank(rightText)) return undefined;
    this.links = this.links.filter((x) => !(intersects(x.left, left) && intersects(x.right, right)));
    const link: PassageLink = {
      id: uuid(), left: this.tracker.pin(left, l), leftText, right: this.tracker.pin(right, r), rightText, isAutomatic: automatic,
    };
    this.links.push(link);
    this.doc.changed();
    return link;
  }

  /** ⌥⌘L: the first press picks the selection as one end; the second, with text selected on the other side, links the two. */
  async linkSelection() {
    const s = await locatedSelection(this.doc);
    if (!s || isBlank(s.text)) return;
    this.linkRange(s.range, s.side);
  }

  /** Picks `range` as one end, or finishes the link when the other side's end is waiting. Picking again on the same side moves the first end. */
  linkRange(range: Range, side: Side) {
    const text = this.doc.text(side);
    if (range.length <= 0 || !isValid(range, text)) return;
    const anchor = this.pending;
    if (anchor && anchor.side !== side && this.isCurrent(anchor)) {
      const made = side === "right" ? this.addLink(anchor.range, range) : this.addLink(range, anchor.range);
      this.pending = undefined;
      if (made) this.hoveredID = made.id;
    } else {
      this.pending = { side, range: this.tracker.pin(range, text), text: substring(text, range) };
    }
    this.doc.changed();
  }

  cancelPending() { this.pending = undefined; this.doc.changed(); }

  remove(id: string) {
    this.links = this.links.filter((l) => l.id !== id);
    if (this.hoveredID === id) this.hoveredID = undefined;
    this.doc.changed();
  }

  removeAll() {
    this.links = [];
    this.hoveredID = undefined;
    this.doc.changed();
  }

  setHovered(id: string | undefined) {
    if (id === this.hoveredID) return;
    this.hoveredID = id;
    this.doc.changed();
  }

  /** Selects and scrolls to the other end of a link. */
  reveal(id: string, from: Side) {
    const link = this.links.find((l) => l.id === id);
    if (!link) return;
    const side = other(from);
    if (this.doc.mode !== "edit") this.doc.mode = "edit";
    this.hoveredID = id;
    this.doc.selectionRequest = { id: uuid(), side, range: linkRange(link, side) };
    this.doc.updateSelection(side, linkText(link, side), linkRange(link, side));
  }

  /** The links touching `index` on `side`, smallest first. */
  linksAt(index: number, side: Side): PassageLink[] {
    return this.links
      .filter((l) => { const r = linkRange(l, side); return index >= r.location && index < maxRange(r); })
      .sort((a, b) => linkRange(a, side).length - linkRange(b, side).length);
  }

  /** The other side's text linked to a passage on `side`, as a counterpart (null when no link touches it). */
  async linkedCounterpart(side: Side, range: Range, passage: string): Promise<PassageMatch | null> {
    const touching = this.links.filter((l) => intersects(linkRange(l, side), range));
    if (!touching.length) return null;
    return engine.marked(touching.map((l) => linkRange(l, other(side))), this.doc.text(other(side)), passage);
  }

  /**
   * After a rewrite was accepted into `range` on `side`: links it to what the
   * passage matched on the other side before (`counterpart`), unless a link already covers it.
   */
  linkAcceptedRewrite(side: Side, range: Range, counterpart: PassageMatch | null | undefined) {
    if (!counterpart || this.links.some((l) => intersects(linkRange(l, side), range))) return;
    const otherRange = rangeOfLines(counterpart.lines, this.doc.text(other(side)));
    if (!otherRange) return;
    if (side === "right") this.addLink(otherRange, range, true); else this.addLink(range, otherRange, true);
  }

  private isCurrent(anchor: PendingLinkEnd) {
    const text = this.doc.text(anchor.side);
    return isValid(anchor.range, text) && substring(text, anchor.range) === anchor.text;
  }

  // MARK: Following the text

  /** Moves each link's end on `side` with its text. A link whose text is gone on either side is dropped. */
  textChanged(side: Side, old: string, now: string) {
    if (!this.links.length && this.pending?.side !== side) return;
    this.tracker.follow(old, now, () => {
      const items: Followed[] = this.links.map((link) => ({
        range: linkRange(link, side), passage: linkText(link, side),
        update: (o) => {
          if (o.kind !== "removed" && o.range.length > 0 && maxRange(o.range) <= now.length) setEnd(link, side, o.range, substring(now, o.range));
          else this.links = this.links.filter((l) => l !== link);
        },
      }));
      const anchor = this.pending;
      if (anchor?.side === side) {
        items.push({
          range: anchor.range, passage: anchor.text,
          update: (o) => {
            if (this.pending !== anchor) return;
            this.pending = o.kind !== "removed" && o.range.length > 0 ? { side, range: o.range, text: substring(now, o.range) } : undefined;
          },
        });
      }
      return items;
    }, () => this.doc.changed());
  }

  swapped() {
    for (const l of this.links) [l.left, l.leftText, l.right, l.rightText] = [l.right, l.rightText, l.left, l.leftText];
    if (this.pending) this.pending.side = other(this.pending.side);
  }

  isPristine() { return this.links.length === 0; }

  settled() { return this.tracker.settled(); }

  // MARK: Sessions

  snapshot(): LinkState[] {
    return this.links.map((l) => ({
      leftLocation: l.left.location, leftLength: l.left.length, leftText: l.leftText,
      rightLocation: l.right.location, rightLength: l.right.length, rightText: l.rightText, isAutomatic: l.isAutomatic,
    }));
  }

  /** Replaces the links with saved ones, each end found again in the current text (dropped when either is gone). */
  async restore(states: LinkState[] = []) {
    this.links = [];
    this.pending = undefined;
    this.hoveredID = undefined;
    for (const s of states) {
      const l = this.doc.text("left"), r = this.doc.text("right");
      const left = await relocate(s.leftText, l, mkRange(s.leftLocation, s.leftLength));
      const right = await relocate(s.rightText, r, mkRange(s.rightLocation, s.rightLength));
      if (!left || !right) continue;
      this.links.push({
        id: uuid(), left: this.tracker.pin(left, l), leftText: s.leftText, right: this.tracker.pin(right, r), rightText: s.rightText, isAutomatic: s.isAutomatic,
      });
    }
    this.doc.changed();
  }
}

/** The text from the start of the first of `lines` (1-based) to the end of the last, without the final line break. */
export function rangeOfLines(lines: number[], text: string): Range | undefined {
  if (!lines.length) return undefined;
  const first = Math.min(...lines), last = Math.max(...lines);
  if (first < 1) return undefined;
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0 && starts.length <= last; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  if (first > starts.length) return undefined;
  const start = starts[first - 1];
  let end = last < starts.length ? starts[last] : text.length;
  while (end > start && /[\n\r\u000b\u000c\u0085\u2028\u2029]/.test(text[end - 1])) end--;
  return end > start ? mkRange(start, end - start) : undefined;
}

/** The 1-based lines `range` spans in `text`. */
export function linesOf(text: string, range: Range): Lines {
  const lineAt = (index: number) => {
    let line = 1;
    const end = Math.min(index, text.length);
    for (let i = text.indexOf("\n"); i >= 0 && i < end; i = text.indexOf("\n", i + 1)) line++;
    return line;
  };
  const first = lineAt(range.location);
  return [first, Math.max(first, lineAt(Math.max(range.location, maxRange(range) - 1)))];
}

const models = new WeakMap<DiffDocument, PassageLinks>();
/** The passage links of a document (created on first use). */
export function passageLinks(doc: DiffDocument): PassageLinks {
  let m = models.get(doc);
  if (!m) { m = new PassageLinks(doc); models.set(doc, m); }
  return m;
}

/**
 * The other side's text a rewrite of the passage at `range` on `side` should
 * draw on: the user's highlights there, else the linked text, else the
 * comparison's automatic match (port of RewriteSession.counterpart).
 */
export async function passageCounterpart(doc: DiffDocument, side: Side, range: Range): Promise<PassageMatch | null> {
  const text = doc.text(side);
  const passage = isValid(range, text) ? substring(text, range) : "";
  return (await sourceMarks(doc).markedCounterpart(side, passage))
    ?? (await passageLinks(doc).linkedCounterpart(side, range, passage))
    ?? engine.counterpart({ fromLeft: side === "left", range, text, otherText: doc.text(other(side)), options: doc.options });
}
