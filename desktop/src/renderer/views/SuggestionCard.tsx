// The card shown on a passage with a pending AI suggestion: the proposed text
// with its changes marked, and Accept / Reject / Regenerate / settings /
// side-by-side comparison. Nothing changes in the text until Accept. Also the
// card's host over the editor and the side-by-side compare sheet.
// Port of SuggestionCard.swift (and the suggestion card parts of CodeEditor.swift).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EditorView } from "@codemirror/view";
import { useModel } from "../lib/observable";
import { uuid } from "../lib/observable";
import { shortcut } from "../lib/platform";
import { engine, type TellsReport } from "../lib/engine";
import { type Range, range as mkRange } from "../lib/range";
import { DiffDocument, other, type Side } from "../model/DiffDocument";
import { rewriteSession, type RewriteSession } from "../model/RewriteSession";
import type { RewriteTruncation } from "../model/RewriteRunner";
import { sourceMarks } from "../model/SourceMarks";
import { AISuggestion, isFailed, isRunning, suggestionsOf, type SuggestionsModel } from "../model/AISuggestion";
import { acceptedRewritesOf } from "../model/RewriteHistory";
import { refine, regenerate } from "../model/SuggestionSetup";
import type { Tab, WindowModel } from "../app/WindowModel";
import type { EditorHandle } from "./CodeEditor";
import { DiffOutputView } from "./DiffOutputView";
import { SettingsChangedBanner, SuggestionSettingsForm, SuggestionSetupView, useCounterpart } from "./SuggestionSetupView";
import { SuggestionDisplay, SuggestionPartsSection, SuggestionTextView, useInlineChanges, type TextSelectionRequest } from "./SuggestionText";
import { RewriteHistoryCard } from "./RewriteHistoryCard";
import { VersionSwitcher, VersionTitle } from "./VersionSwitcher";
import { Icon, Sheet, type MenuEntry } from "./ui";

/** The window of each tab (the card's settings open Settings and edit prompts there). */
export const tabWindows = new WeakMap<Tab, WindowModel>();

const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);

// MARK: - Over the editor

/** The card over the passage of the suggestion (or accepted rewrite) presented in this editor. */
export function SuggestionOverlay({ tab, side, editor }: { tab: Tab; side: Side; editor?: EditorHandle }) {
  const model = useModel(suggestionsOf(tab.doc));
  const p = model.presented;
  const target = p ? (model.suggestion(p.id) ?? acceptedRewritesOf(tab.doc).record(p.id)) : undefined;
  const shown = !!(editor && p && target && target.side === side);
  const card = useRef<HTMLDivElement>(null);
  const [, redraw] = useState(0);

  // Follow the passage while the editor scrolls or resizes.
  useEffect(() => {
    if (!shown || !editor) return;
    const update = () => redraw((n) => n + 1);
    editor.view.scrollDOM.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => { editor.view.scrollDOM.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, [shown, editor]);

  // A card opened on purpose brings its passage into view.
  useEffect(() => {
    if (!shown || !editor || !p!.pinned || !target) return;
    const host = editor.view.scrollDOM.getBoundingClientRect();
    const rect = editor.rectFor(target.range);
    if (!rect || rect.bottom < host.top || rect.top > host.bottom) {
      editor.view.dispatch({ effects: EditorView.scrollIntoView(Math.min(target.range.location, editor.view.state.doc.length), { y: "center" }) });
    }
  }, [p?.requestID, shown]); // eslint-disable-line react-hooks/exhaustive-deps

  // A click elsewhere or Esc closes it (like a transient popover). Menus the card opened, and its own passage, don't count.
  const id = shown ? p!.id : undefined;
  useEffect(() => {
    if (!id) return;
    const down = (e: MouseEvent) => {
      const t = e.target as Element | null;
      if (card.current?.contains(t) || t?.closest?.(".popup-menu") || t?.closest?.(`[data-mark-id="${id}"]`)) return;
      model.cardClosed(id);
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".popup-menu, .sheet-backdrop")) model.cardClosed(id); };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down, true); window.removeEventListener("keydown", key); };
  }, [id, model]);

  // Below the passage, or above it when there's no room below.
  useLayoutEffect(() => {
    const el = card.current;
    if (!el || !editor || !target) return;
    const host = el.offsetParent?.getBoundingClientRect();
    const rect = editor.rectFor(target.range);
    if (!host || !rect || rect.bottom < host.top || rect.top > host.bottom) { el.style.visibility = "hidden"; return; }
    const h = el.offsetHeight, w = el.offsetWidth, gap = 6;
    let top = rect.bottom - host.top + gap;
    if (top + h > host.height && rect.top - host.top - gap - h >= 0) top = rect.top - host.top - gap - h;
    el.style.top = `${Math.max(4, top)}px`;
    el.style.left = `${Math.max(8, Math.min(rect.left - host.left, host.width - w - 8))}px`;
    el.style.visibility = "visible";
  });

  if (!shown) return null;
  return (
    <div className="card suggestion-card" ref={card} style={{ visibility: "hidden" }}
      onMouseEnter={() => model.cardHover(true)} onMouseLeave={() => model.cardHover(false)}
      onMouseDown={() => { if (!model.presented?.pinned) model.present(p!.id, true); }}>
      <SuggestionCardHost tab={tab} id={p!.id} />
    </div>
  );
}

/** Looks up what the card shows by id (it may be gone by the time it redraws). */
function SuggestionCardHost({ tab, id }: { tab: Tab; id: string }) {
  const doc = tab.doc;
  const model = useModel(suggestionsOf(doc));
  const session = rewriteSession(doc);
  const window = tabWindows.get(tab);
  if (acceptedRewritesOf(doc).record(id)) return <RewriteHistoryCard doc={doc} id={id} />;
  const s = model.suggestion(id);
  if (!s || !session || !window) return <div className="secondary" style={{ padding: 4 }}>This suggestion is gone.</div>;
  return s.status === "configuring"
    ? <SuggestionSetupView key={s.id} suggestion={s} doc={doc} session={session} window={window} />
    : <SuggestionCard key={s.id} suggestion={s} doc={doc} session={session} window={window} />;
}

// MARK: - The card

function runningText(s: AISuggestion) {
  if (s.isThinking) return s.reasoningCharacters > 0 ? `Thinking… (${compact(s.reasoningCharacters)})` : "Thinking…";
  return s.status === "auditing" ? "Second pass…" : "Writing…";
}

function readyText(s: AISuggestion, duration: number) {
  const time = duration < 60 ? `${Math.round(duration)} s` : `${Math.floor(duration / 60)} min ${Math.floor(duration) % 60} s`;
  return s.didAudit ? `2 passes · ${time}` : time;
}

function truncationText(t: RewriteTruncation) {
  switch (t) {
    case "thinking": return "The model used its whole output budget thinking.";
    case "secondPass": return "The second pass ran out of tokens while thinking, so this is the first draft.";
    case "answer": return "The answer hit the output token limit and may be cut off.";
  }
}

export function SuggestionCard({ suggestion, doc, session, window }: { suggestion: AISuggestion; doc: DiffDocument; session: RewriteSession; window: WindowModel }) {
  const s = useModel(suggestion);
  const model = suggestionsOf(doc);
  const [showsSettings, setShowsSettings] = useState(false);
  const [showsChanges, setShowsChanges] = useState(true);
  const [match, refreshMatch] = useCounterpart(s, doc);
  /** The selection in the combined text, for rewriting part of it. */
  const [selection, setSelection] = useState<Range>(mkRange(0, 0));
  const [request, setRequest] = useState<TextSelectionRequest>();
  /** The rewritten part under the pointer (its row or its text). */
  const [focusedPart, setFocusedPart] = useState<string>();

  // Selects the words picked in the editor, ready to rewrite on their own.
  useEffect(() => {
    const proposed = s.proposedRefinement;
    if (!proposed) return;
    s.proposedRefinement = undefined;
    const r = s.composedRangeForVersion(proposed);
    if (!r) return;
    setShowsChanges(false);
    setSelection(r);
    setRequest({ id: uuid(), range: r });
  }, [s.proposedRefinement]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setSelection(mkRange(0, 0)); setFocusedPart(undefined); }, [s.shownVersionID]);

  const composed = s.composedReplacement;
  const changesOn = s.isReady && showsChanges;
  const changes = useInlineChanges(s.original, composed, changesOn);
  const display = new SuggestionDisplay(s, changesOn, focusedPart, changes);

  // The numbers kept and the tells still flagged in the suggestion.
  const [checks, setChecks] = useState<{ key: string; verification: Awaited<ReturnType<typeof engine.verify>>; tells: TellsReport }>();
  const checkKey = s.isReady ? `${s.original}\u0000${composed}` : "";
  useEffect(() => {
    if (!checkKey) return;
    let live = true;
    void Promise.all([engine.verify(s.original, composed), engine.tells(composed)])
      .then(([verification, tells]) => { if (live) setChecks({ key: checkKey, verification, tells }); }, () => {});
    return () => { live = false; };
  }, [checkKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const shownChecks = checks?.key === checkKey ? checks : undefined;

  const refineSelection = () => {
    const r = s.versionRangeForComposed(selection);
    if (!r) return;
    refine(s, r, doc);
    setSelection(mkRange(0, 0));
    model.statusChanged();
  };
  const ask = () => { regenerate(s, doc); setShowsSettings(false); };
  const accept = () => { void model.accept(s.id); };

  let status = null;
  if (isRunning(s.status)) status = <span className="caption numeric nowrap"><span className="spinner" /> {runningText(s)}</span>;
  else if (s.status === "ready" && s.duration !== undefined) status = <span className="caption numeric nowrap">{readyText(s, s.duration)}</span>;
  else if (isFailed(s.status)) status = <span className="caption removed nowrap">⚠︎ Failed</span>;
  else if (s.status === "stale") status = <span className="caption nowrap">Out of date</span>;

  let content;
  if (isFailed(s.status)) content = <p className="suggestion-failure">{s.status.failed}</p>;
  else if (s.status === "stale") content = <p className="secondary">You edited this passage after asking, so the suggestion no longer fits. Regenerate to get one for the passage as it reads now.</p>;
  else if (!s.replacement) content = <p className="tertiary suggestion-waiting">{s.isThinking ? "The model is thinking before it answers…" : "Waiting for the model…"}</p>;
  else {
    content = (
      <div className="stack">
        {s.isReady && (
          <div><Segmented2 value={showsChanges} onChange={setShowsChanges} /></div>
        )}
        <SuggestionTextView display={display} onSelection={setSelection} request={request}
          onPartClicked={(id) => setFocusedPart(focusedPart === id ? undefined : id)} />
        <SuggestionPartsSection suggestion={s} doc={doc} selection={selection} focusedPart={focusedPart} setFocusedPart={setFocusedPart} onRefine={refineSelection} />
      </div>
    );
  }
  const v = shownChecks?.verification;
  return (
    <div className="suggestion-card-body" onKeyDown={(e) => {
      // Return accepts, except while the settings (and their text field) are open.
      if (e.key === "Enter" && !e.shiftKey && !showsSettings && !(e.target instanceof HTMLButtonElement) && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); accept(); }
    }}>
      <div className="suggestion-header">
        <span className="suggestion-icon"><Icon name="sparkles" size={14} /></span>
        <div className="grow min0">
          <b className="nowrap ellipsis block" title={s.label}>{s.label || "AI suggestion"}</b>
          {s.basisLabel && <div className="caption">{s.basisLabel}</div>}
        </div>
        <SuggestionVersionPicker suggestion={s} model={model} />
        {status}
      </div>
      {content}
      {s.truncation && <p className="caption warning-line">⚠︎ {truncationText(s.truncation)}</p>}
      {s.isReady && v && v.sourceNumberCount > 0 && (
        <p className={`caption numeric ${v.allNumbersPreserved ? "added" : "removed"}`}>
          {v.allNumbersPreserved ? `✓ All ${v.sourceNumberCount} number${v.sourceNumberCount === 1 ? "" : "s"} kept` : `⚠︎ Missing: ${v.missingNumbers.join(", ")}`}
        </p>
      )}
      {s.isReady && shownChecks && shownChecks.tells.hits.length > 0 && (
        <p className="caption clamp2">Still flagged: {shownChecks.tells.topPhrases.slice(0, 6).map((p) => p.phrase).join(", ")}</p>
      )}
      {showsSettings && (
        <>
          <hr />
          <SuggestionSettingsForm session={session} doc={doc} side={s.side} counterpart={match} window={window}
            onClearHighlights={() => { sourceMarks(doc).clear(other(s.side)); refreshMatch(); }} />
        </>
      )}
      <SettingsChangedBanner suggestion={s} session={session} regenerate={ask} />
      <hr />
      <div className="row-flex">
        <button type="button" onClick={ask} title={showsSettings ? "Ask again with these settings" : "Ask again (uses the current AI settings)"} aria-label="Regenerate">↻</button>
        <button type="button" className={showsSettings ? "on" : undefined} aria-pressed={showsSettings} onClick={() => setShowsSettings(!showsSettings)}
          title="Prompt, strength, how much to draw on the other side, and model"><Icon name="filter" size={13} /> Settings</button>
        <button type="button" disabled={!s.isAcceptable} onClick={() => model.showCompare(s)}
          title={`See the whole ${doc.title(s.side).toLowerCase()} text with this suggestion side by side with the current one`}><Icon name="split" size={13} /> Compare</button>
        <span className="spacer" />
        <button type="button" onClick={() => {
          if (isRunning(s.status) && s.canDiscardAttempt) { s.discardAttempt(); model.statusChanged(); } else model.reject(s.id);
        }} title={isRunning(s.status)
          ? (s.canDiscardAttempt ? "Stop this version and go back to the earlier ones" : "Stop and discard this suggestion")
          : "Discard this suggestion and keep the passage as it is"}>{isRunning(s.status) ? "Cancel" : "Reject"}</button>
        <button type="button" className="primary" disabled={!s.isAcceptable} onClick={accept}
          title={s.isReady && !s.isAcceptable ? "Wait for the rewritten parts to finish, or pick another of their versions"
            : `Replace the passage with the suggestion, as shown (${shortcut("⌘Z")} in the editor undoes it)`}>Accept</button>
      </div>
    </div>
  );
}

/** "Changes | New Text". */
function Segmented2({ value, onChange }: { value: boolean; onChange(v: boolean): void }) {
  return (
    <div className="segmented small" role="radiogroup">
      <button type="button" role="radio" aria-checked={value} className={value ? "on" : ""} onClick={() => onChange(true)}>Changes</button>
      <button type="button" role="radio" aria-checked={!value} className={!value ? "on" : ""} onClick={() => onChange(false)}>New Text</button>
    </div>
  );
}

/**
 * The versions of an inline suggestion: each Regenerate adds one, and the one
 * on show is what the card, Compare and Accept use. Hidden until there's more
 * than one, and once the passage has been edited (out of date).
 */
export function SuggestionVersionPicker({ suggestion: s, model }: { suggestion: AISuggestion; model: SuggestionsModel }) {
  useModel(s);
  if (s.versionCount <= 1 || s.status === "stale") return null;
  // Switches, then repaints the passage's tint (a version being written is painted as pending).
  const show = (change: () => void) => { change(); model.statusChanged(); };
  const attempt = s.attemptStatus;
  const entries = (): MenuEntry[] => [
    ...s.versions.map((v, i): MenuEntry => ({
      label: VersionTitle.entry(i + 1, v.date, v.label) + VersionTitle.parts(s.refinementCount(v.id)),
      checked: s.shownVersionID === v.id, action: () => show(() => s.showVersion(v.id)),
    })),
    ...(attempt ? [{ label: `V${s.versions.length + 1} · ${isRunning(attempt) ? "Writing…" : "Failed"}`, checked: s.shownVersionID === undefined, action: () => show(() => s.showVersion(undefined)) } as MenuEntry] : []),
  ];
  return <VersionSwitcher current={s.shownVersionNumber} count={s.versionCount} isWriting={!!attempt && isRunning(attempt) && s.shownVersionID !== undefined}
    select={(n) => show(() => s.showVersionNumber(n))} entries={entries} />;
}

// MARK: - Side by side

/** Shown over the tab while one of its suggestions is being compared. */
export function SuggestionCompareHost({ tab }: { tab: Tab }) {
  const model = useModel(suggestionsOf(tab.doc));
  return model.compared ? <SuggestionCompareSheet key={model.compared.id} doc={tab.doc} model={model} suggestion={model.compared} /> : null;
}

/** The whole side with the suggestion applied next to the current text, as a regular split comparison (with its connector ribbons). */
function SuggestionCompareSheet({ doc, model, suggestion }: { doc: DiffDocument; model: SuggestionsModel; suggestion: AISuggestion }) {
  const s = useModel(suggestion);
  const preview = useMemo(() => {
    const now = doc.text(s.side);
    const p = new DiffDocument(now, model.textApplying(s) ?? now, false);
    p.leftTitle = `${doc.title(s.side)} now`;
    p.rightTitle = "With suggestion";
    p.options = doc.options;
    p.collapseUnchanged = true;
    p.wrapLines = true;
    return p;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useModel(preview);
  // Show the versions picked here or in the card.
  const composed = s.composedReplacement;
  useEffect(() => { preview.setText(model.textApplying(s) ?? doc.text(s.side), "right"); }, [composed]); // eslint-disable-line react-hooks/exhaustive-deps
  const close = () => model.showCompare(undefined);
  return (
    <Sheet onClose={close} width="min(1100px, calc(100vw - 40px))" className="compare-sheet">
      <div className="compare-body"><DiffOutputView doc={preview} layout="split" /></div>
      <div className="row-flex compare-footer" onKeyDown={(e) => { if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement) && s.isAcceptable) { void model.accept(s.id); close(); } }}>
        <label className="check"><input type="checkbox" checked={preview.collapseUnchanged} onChange={(e) => { preview.collapseUnchanged = e.target.checked; }} /> Collapse unchanged</label>
        <SuggestionVersionPicker suggestion={s} model={model} />
        <span className="spacer" />
        <button type="button" onClick={close}>Close</button>
        <button type="button" onClick={() => { model.reject(s.id); close(); }}>Reject</button>
        <button type="button" className="primary" disabled={!s.isAcceptable} onClick={() => { void model.accept(s.id); close(); }}>Accept</button>
      </div>
    </Sheet>
  );
}
