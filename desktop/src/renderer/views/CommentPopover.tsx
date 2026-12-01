// A comment's card over its passage (port of CommentPopover.swift): it opens
// after the pointer rests on the passage (closing again when it leaves) or on a
// click (staying open), follows the passage while it moves, and closes on a
// click elsewhere or Esc. The card shows the passage, the note, and Edit /
// Resolve / Delete; a new comment opens in editing mode and is discarded when
// closed before anything was written.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useModel } from "../lib/observable";
import { shortcut } from "../lib/platform";
import type { Side } from "../model/DiffDocument";
import { type CommentsModel, type TextComment, commentsOf } from "../model/TextComment";
import type { EditorHandle } from "./CodeEditor";
import type { Tab } from "../app/WindowModel";
import { Icon } from "./ui";

/** "now", "3 min. ago", "yesterday"… like SwiftUI's relative date format. */
export function relativeTime(date: Date, now = Date.now()): string {
  const seconds = Math.round((date.getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });
  const units: [Intl.RelativeTimeFormatUnit, number][] = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, size] of units) if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit);
  return rtf.format(0, "second");
}

/** The editors of each tab's document, so ⇧⌘M can comment the paragraph at the caret. */
export const commentEditors = new WeakMap<object, Partial<Record<Side, EditorHandle>>>();

/** The card over the passage of the comment presented in this editor. */
export function CommentOverlay({ tab, side, editor }: { tab: Tab; side: Side; editor?: EditorHandle }) {
  const model = useModel(commentsOf(tab.doc));
  useEffect(() => {
    if (!editor) return;
    const handles = commentEditors.get(tab.doc) ?? {};
    handles[side] = editor;
    commentEditors.set(tab.doc, handles);
  }, [editor, tab.doc, side]);

  const p = model.presented;
  const comment = p ? model.comment(p.id) : undefined;
  const shown = !!(editor && p && comment && comment.side === side && model.marks(side).includes(comment));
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

  // A click elsewhere or Esc closes it (like a transient popover).
  const id = shown ? p!.id : undefined;
  useEffect(() => {
    if (!id) return;
    const down = (e: MouseEvent) => { if (!card.current?.contains(e.target as Node)) model.cardClosed(id); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") model.cardClosed(id); };
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mousedown", down, true); window.removeEventListener("keydown", key); };
  }, [id, model]);

  // Below the passage, or above it when there's no room below.
  useLayoutEffect(() => {
    const el = card.current;
    if (!el || !editor || !comment) return;
    const host = el.offsetParent?.getBoundingClientRect();
    const rect = editor.rectFor(comment.range);
    if (!host || !rect || rect.bottom < host.top || rect.top > host.bottom) { el.style.visibility = "hidden"; return; }
    const h = el.offsetHeight, w = el.offsetWidth, gap = 6;
    let top = rect.bottom - host.top + gap;
    if (top + h > host.height && rect.top - host.top - gap - h >= 0) top = rect.top - host.top - gap - h;
    el.style.top = `${Math.max(4, top)}px`;
    el.style.left = `${Math.max(8, Math.min(rect.left - host.left, host.width - w - 8))}px`;
    el.style.visibility = "visible";
  });

  if (!shown || !comment) return null;
  return (
    <div className="card comment-card" ref={card} style={{ visibility: "hidden" }}
      onMouseEnter={() => model.cardHover(true)} onMouseLeave={() => model.cardHover(false)}
      onMouseDown={() => { if (!model.presented?.pinned) model.present(comment.id, true); }}>
      <CommentCard key={comment.id} model={model} comment={comment} startsEditing={p!.startsEditing} />
    </div>
  );
}

/** A comment: the passage it's on, the note, and Edit / Resolve / Delete. */
export function CommentCard({ model, comment, startsEditing = false, onDone }: {
  model: CommentsModel; comment: TextComment; startsEditing?: boolean;
  /** Called after Delete or a Cancel that discards the comment (e.g. to close a card that isn't over the editor). */
  onDone?: () => void;
}) {
  const [editing, setEditing] = useState(false);
  /** The text before editing began, restored by Cancel. */
  const [before, setBefore] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);

  const begin = () => { setBefore(comment.body); setEditing(true); };
  useEffect(() => { if (startsEditing || comment.isBlank) begin(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (editing) field.current?.focus(); }, [editing]);

  const finish = () => {
    const trimmed = comment.body.trim();
    if (!trimmed) return;
    comment.body = trimmed;
    if (comment.body !== before) comment.editedAt = new Date();
    setEditing(false);
    model.commentsChanged();
  };
  const cancel = () => {
    if (before === "") {
      // Never written: Cancel takes the new comment away again.
      model.delete(comment.id);
      onDone?.();
    } else {
      comment.body = before;
      setEditing(false);
      model.commentsChanged();
    }
  };
  const remove = () => { model.delete(comment.id); onDone?.(); };
  const toggleResolved = () => model.setResolved(comment.id, !comment.isResolved);

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (editing && e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); finish(); }
    else if (editing && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (!editing && e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); toggleResolved(); }
  };

  const isNew = editing && before === "";
  return (
    <div className="comment-card-body" onKeyDown={onKeyDown} tabIndex={-1}>
      <div className="comment-header">
        <span className={comment.isResolved ? "secondary" : "comment-icon"}><Icon name={comment.isResolved ? "check" : "comment"} size={14} /></span>
        <b>{comment.isBlank && editing ? "New Comment" : "Comment"}</b>
        <span className="secondary comment-side">· {model.doc.title(comment.side)}</span>
        <span className="spacer" />
        {comment.isResolved
          ? <span className="secondary small comment-resolved-label"><Icon name="check" size={12} /> Resolved</span>
          : !comment.isBlank && <span className="secondary small">{relativeTime(comment.editedAt)}</span>}
      </div>
      {comment.isDetached && <div className="secondary small">⚠︎ The text this comment was on was deleted.</div>}
      <div className={`comment-quote${comment.isDetached ? " detached" : ""}`}>“{comment.snippet}”</div>
      {editing ? (
        <textarea ref={field} className="comment-field" placeholder="Add a comment…" value={comment.body}
          onChange={(e) => { comment.body = e.target.value; model.commentsChanged(); }} />
      ) : (
        <div className="comment-note" onDoubleClick={begin}>{comment.body}</div>
      )}
      <hr />
      <div className="comment-buttons">
        {/* A comment being written for the first time has Cancel instead. */}
        {!isNew && <button className="icon-button danger" onClick={remove} title="Delete this comment" aria-label="Delete"><TrashIcon /></button>}
        <span className="spacer" />
        {editing ? (
          <>
            <button onClick={cancel}>Cancel</button>
            <button className="primary" onClick={finish} disabled={comment.isBlank} title={`Save the comment (${shortcut("⌘↩")})`}>
              {comment.isResolved || before !== "" ? "Save" : "Comment"}
            </button>
          </>
        ) : (
          <>
            <button onClick={begin}>Edit</button>
            <button className="primary" onClick={toggleResolved}
              title={comment.isResolved ? "Mark the comment as open again" : "Mark the comment as done. Resolved comments stay in the list but no longer mark the text."}>
              {comment.isResolved ? "Reopen" : "Resolve"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

const TrashIcon = () => (
  <svg width={14} height={14} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5M7 7v4M9 7v4" />
  </svg>
);
