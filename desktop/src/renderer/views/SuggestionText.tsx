// The suggestion card's text and its rewritten parts. Port of SuggestionText.swift.
//
// The card shows the combined text (the version on show with its rewritten
// parts in place), optionally as changes from the passage, with each rewritten
// part tinted and numbered. Struck-out words and part numbers aren't part of
// the combined text, so the display keeps track of which shown characters are
// which, to trace a selection back to it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useModel } from "../lib/observable";
import { engine } from "../lib/engine";
import { type Range, maxRange, range as mkRange } from "../lib/range";
import type { DiffDocument } from "../model/DiffDocument";
import { AISuggestion, isFailed, isRunning } from "../model/AISuggestion";
import { regenerate } from "../model/SuggestionSetup";
import { suggestionsOf } from "../model/AISuggestion";
import { VersionSwitcher, VersionTitle } from "./VersionSwitcher";
import { Icon, type MenuEntry } from "./ui";

export type InlineChange = { kind: "equal" | "removed" | "added"; text: string };

/** Word-level changes from `from` to `to` (trimmed), once the engine has them. */
export function useInlineChanges(from: string, to: string, enabled = true): InlineChange[] | undefined {
  const [state, setState] = useState<{ key: string; changes: InlineChange[] }>();
  const key = JSON.stringify([from, to]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    engine.inlineChanges(from.trim(), to.trim()).then((changes) => { if (live) setState({ key, changes }); }, () => {});
    return () => { live = false; };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return state?.key === key ? state.changes : undefined;
}

// MARK: - What the card's text shows

type Kind = "equal" | "added" | "removed" | "badge";
type Run = { text: string; kind: Kind; composedLocation?: number };
export type Segment = {
  text: string; kind: Kind; display: Range;
  /** Where it starts in the combined text; undefined for text that isn't in it. */
  composedLocation?: number;
  /** The rewritten part it shows, and whether that part stands out. */
  partID?: string; focused?: boolean;
};

/** ① … ⑳, then plain numbers. */
export const badge = (n: number) => (n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : `(${n})`) + " ";

export class SuggestionDisplay {
  readonly segments: Segment[] = [];

  /** `showsChanges` marks what the combined text changes from the passage (with `changes` from `useInlineChanges`); `focused` is the part to stand out. */
  constructor(s: AISuggestion, showsChanges: boolean, focused: string | undefined, changes: InlineChange[] | undefined) {
    const parts = s.composedParts;
    const partRanges = AISuggestion.composedRanges(parts);
    const composed = parts.map((p) => p.text).join("");
    const refined = parts.flatMap((p, i) => (p.refinement ? [{ range: partRanges[i], id: p.refinement.id }] : [])).map((p, i) => ({ ...p, number: i + 1 }));

    let runs = SuggestionDisplay.runs(composed, showsChanges ? changes : undefined);
    runs = SuggestionDisplay.split(runs, new Set(refined.flatMap((p) => [p.range.location, maxRange(p.range)])));
    // A number in front of each rewritten part, matching its row.
    for (const part of [...refined].reverse()) {
      const i = runs.findIndex((r) => r.composedLocation === part.range.location && r.text.length > 0);
      if (i >= 0) runs.splice(i, 0, { text: badge(part.number), kind: "badge" });
    }
    let at = 0;
    for (const run of runs) {
      if (!run.text) continue;
      const c = run.composedLocation;
      const part = c === undefined ? undefined : refined.find((p) => c >= p.range.location && c < maxRange(p.range));
      this.segments.push({ ...run, display: mkRange(at, run.text.length), partID: part?.id, focused: !!part && part.id === focused });
      at += run.text.length;
    }
  }

  /** The pieces to show, each with where it is in the combined text. */
  private static runs(composed: string, changes: InlineChange[] | undefined): Run[] {
    const plain: Run[] = [{ text: composed, kind: "equal", composedLocation: 0 }];
    if (!changes) return plain;
    const lead = composed.match(/^\s*/)![0].length;
    const core = composed.trim();
    // The changes must spell out the combined text exactly, or the selection couldn't be traced back to it.
    if (changes.filter((c) => c.kind !== "removed").map((c) => c.text).join("") !== core) return plain;
    let at = lead;
    return changes.map((c): Run => {
      if (c.kind === "removed") return { text: c.text, kind: "removed" };
      const run: Run = { text: c.text, kind: c.kind, composedLocation: at };
      at += c.text.length;
      return run;
    });
  }

  /** Splits runs so none crosses one of `points` in the combined text. */
  private static split(runs: Run[], points: Set<number>): Run[] {
    return runs.flatMap((run) => {
      const start = run.composedLocation;
      if (start === undefined) return [run];
      const cuts = [...points].filter((p) => p > start && p < start + run.text.length).sort((a, b) => a - b);
      if (!cuts.length) return [run];
      const pieces: Run[] = [];
      let from = start;
      for (const cut of [...cuts, start + run.text.length]) {
        pieces.push({ text: run.text.slice(from - start, cut - start), kind: run.kind, composedLocation: from });
        from = cut;
      }
      return pieces;
    });
  }

  get text() { return this.segments.map((s) => s.text).join(""); }

  /** The part of the combined text a selection of the shown text covers (struck-out words and numbers drop out). */
  composedRange(r: Range): Range {
    const inText = this.segments.filter((s) => s.composedLocation !== undefined);
    const first = inText.find((s) => maxRange(s.display) > r.location);
    const start = first ? first.composedLocation! + Math.max(0, r.location - first.display.location) : undefined;
    const last = [...inText].reverse().find((s) => s.display.location < maxRange(r));
    const end = last ? last.composedLocation! + Math.min(last.display.length, maxRange(r) - last.display.location) : undefined;
    if (start === undefined || end === undefined || end <= start) return mkRange(start ?? 0, 0);
    return mkRange(start, end - start);
  }

  /** Where `r` of the combined text is shown. */
  displayRange(r: Range): Range | undefined {
    const locate = (point: number, atEnd: boolean) => {
      for (const s of this.segments) {
        const c = s.composedLocation;
        if (c === undefined) continue;
        const inside = atEnd ? point > c && point <= c + s.display.length : point >= c && point < c + s.display.length;
        if (inside) return s.display.location + point - c;
      }
      return undefined;
    };
    const start = locate(r.location, false), end = locate(maxRange(r), true);
    return start === undefined || end === undefined || end < start ? undefined : mkRange(start, end - start);
  }
}

// MARK: - The text view

/** A request to select part of the combined text (from the editor). */
export type TextSelectionRequest = { id: string; range: Range };

/** Offset of (node, offset) in the container's text. */
function offsetIn(container: Node, node: Node, offset: number) {
  const r = document.createRange();
  r.selectNodeContents(container);
  r.setEnd(node, offset);
  return r.toString().length;
}

/** The text node and offset at `at` characters into the container. */
function pointAt(container: Node, at: number): [Node, number] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let left = at, last: Node | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (left <= len) return [n, left];
    left -= len;
    last = n;
  }
  return last ? [last, last.textContent?.length ?? 0] : [container, 0];
}

/** The card's text: read-only, selectable (the selection is reported in the combined text, for rewriting part of it), with rewritten parts clickable. */
export function SuggestionTextView({ display, onSelection, request, onPartClicked }: {
  display: SuggestionDisplay; onSelection(r: Range): void; request?: TextSelectionRequest; onPartClicked(id: string): void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const displayRef = useRef(display);
  displayRef.current = display;
  const report = useRef(onSelection);
  report.current = onSelection;

  // Only selections made in this text count; clicking a button elsewhere in the card keeps the one made here.
  useEffect(() => {
    const changed = () => {
      const el = ref.current, sel = document.getSelection();
      if (!el || !sel || !sel.rangeCount || !el.contains(sel.anchorNode) || !el.contains(sel.focusNode)) return;
      const r = sel.getRangeAt(0);
      const start = offsetIn(el, r.startContainer, r.startOffset), end = offsetIn(el, r.endContainer, r.endOffset);
      report.current(displayRef.current.composedRange(mkRange(start, end - start)));
    };
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, []);

  const applied = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !request || applied.current === request.id) return;
    applied.current = request.id;
    const r = display.displayRange(request.range);
    if (!r) return;
    const [sn, so] = pointAt(el, r.location), [en, eo] = pointAt(el, maxRange(r));
    const range = document.createRange();
    range.setStart(sn, so);
    range.setEnd(en, eo);
    const sel = document.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    (sn.parentElement ?? el).scrollIntoView({ block: "nearest" });
  });

  return (
    <div className="suggestion-text" ref={ref} aria-label="Suggested text">
      {display.segments.map((s, i) => (
        <span key={i} className={`sg-${s.kind}${s.partID ? " sg-part" : ""}${s.focused ? " focused" : ""}`}
          onClick={s.partID ? () => { if (!document.getSelection()?.toString()) onPartClicked(s.partID!); } : undefined}>{s.text}</span>
      ))}
    </div>
  );
}

// MARK: - Rewritten parts

/** Under the text: rewriting the selected words on their own, and the parts rewritten so far, each with its own versions. What the text above shows is the combination Accept puts in. */
export function SuggestionPartsSection({ suggestion, doc, selection, focusedPart, setFocusedPart, onRefine }: {
  suggestion: AISuggestion; doc: DiffDocument; selection: Range; focusedPart?: string; setFocusedPart(id: string | undefined): void; onRefine(): void;
}) {
  useModel(suggestion);
  const parts = suggestion.refinements;
  const model = suggestionsOf(doc);
  const snippet = () => {
    const text = suggestion.composedReplacement;
    return maxRange(selection) <= text.length ? text.slice(selection.location, maxRange(selection)).trim().replace(/\n/g, " ") : "";
  };
  let bar = null;
  if (suggestion.canRefine) {
    if (selection.length > 0) {
      bar = suggestion.versionRangeForComposed(selection) ? (
        <div className="row-flex">
          <span className="caption grow nowrap ellipsis">“{snippet()}”</span>
          <button type="button" className="small-button" onClick={onRefine}
            title="Rewrite only the selected words, keeping the rest of this version. The part gets versions of its own."><Icon name="sparkles" size={12} /> Rewrite Just This</button>
        </div>
      ) : <p className="caption">This overlaps a part that’s already rewritten. Pick words outside it, or use that part’s own versions below.</p>;
    } else if (!parts.length) {
      bar = <p className="caption tertiary">Select words above to rewrite just them. Each part keeps versions of its own.</p>;
    }
  }
  return (
    <>
      {bar}
      {parts.length > 0 && (
        <div className="refined-parts">
          {parts.map((part, i) => (
            <RefinedPartRow key={part.id} part={part} number={i + 1} versionNumber={suggestion.shownVersionNumber} isFocused={focusedPart === part.id}
              onHover={(inside) => { if (inside) setFocusedPart(part.id); else if (focusedPart === part.id) setFocusedPart(undefined); }}
              onRegenerate={() => { regenerate(part, doc); model.statusChanged(); }}
              onRemove={() => { suggestion.removeRefinement(part); if (focusedPart === part.id) setFocusedPart(undefined); model.statusChanged(); }} />
          ))}
        </div>
      )}
    </>
  );
}

/** One rewritten part: its number (as in the text), what it reads now, and its versions, including keeping the paragraph version's own wording. */
function RefinedPartRow({ part, number, versionNumber, isFocused, onHover, onRegenerate, onRemove }: {
  part: AISuggestion; number: number; versionNumber?: number; isFocused: boolean;
  onHover(inside: boolean): void; onRegenerate(): void; onRemove(): void;
}) {
  useModel(part);
  const keepTitle = versionNumber !== undefined ? `Keep V${versionNumber} wording` : "Keep this wording";
  const note = part.usesParentWording ? "Using the paragraph version’s own words"
    : part.status === "drafting" ? (part.isThinking ? "Thinking…" : "Writing…")
    : part.status === "auditing" ? "Second pass…"
    : isFailed(part.status) ? part.status.failed : undefined;
  const attempt = part.attemptStatus;
  const entries = (): MenuEntry[] => [
    { label: keepTitle, checked: part.usesParentWording, action: () => { part.usesParentWording = true; } },
    "-",
    ...part.versions.map((v, i): MenuEntry => ({
      label: VersionTitle.entry(i + 1, v.date, v.label), checked: !part.usesParentWording && part.shownVersionID === v.id,
      action: () => { part.usesParentWording = false; part.showVersion(v.id); },
    })),
    ...(attempt ? [{
      label: `V${part.versions.length + 1} · ${isRunning(attempt) ? "Writing…" : "Failed"}`, checked: !part.usesParentWording && part.shownVersionID === undefined,
      action: () => { part.usesParentWording = false; part.showVersion(undefined); },
    } as MenuEntry] : []),
  ];
  return (
    <div className={`refined-part${isFocused ? " focused" : ""}`} onMouseEnter={() => onHover(true)} onMouseLeave={() => onHover(false)}>
      <span className="refined-badge">{badge(number).trim()}</span>
      <div className="grow">
        <div className={`small nowrap ellipsis${part.usesParentWording ? " secondary" : ""}`}>{part.chosenText.trim().replace(/\n/g, " ")}</div>
        {note && <div className={`caption clamp2${isFailed(part.status) && !part.usesParentWording ? " removed" : ""}`} title={note}>{note}</div>}
      </div>
      {isRunning(part.status) && !part.usesParentWording && <span className="spinner" />}
      <VersionSwitcher current={part.usesParentWording ? undefined : part.shownVersionNumber} count={part.versionCount}
        isWriting={!!attempt && isRunning(attempt) && part.shownVersionID !== undefined} noneTitle={keepTitle}
        select={(n) => { part.usesParentWording = false; part.showVersionNumber(n); }} entries={entries} />
      <button type="button" className="icon-button" onClick={onRegenerate} title="Rewrite this part again (adds a version)" aria-label={`Rewrite part ${number} again`}>↻</button>
      <button type="button" className="icon-button" onClick={onRemove} title="Drop this part’s rewrites and go back to the version’s own wording" aria-label={`Remove part ${number}`}><Icon name="close" size={13} /></button>
    </div>
  );
}
