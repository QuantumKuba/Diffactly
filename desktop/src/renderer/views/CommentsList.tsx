// The comments sidebar, the status-bar item, the Edit menu commands and the
// editor marks (port of CommentsList.swift and the comment parts of CodeEditor.swift).
import { useEffect, useRef, useState } from "react";
import { useModel } from "../lib/observable";
import { scrollBehavior, shortcut } from "../lib/platform";
import { range as mkRange } from "../lib/range";
import type { Side } from "../model/DiffDocument";
import { type CommentsModel, type TextComment, commentsOf } from "../model/TextComment";
import { tabSetup, type Tab, type WindowModel } from "../app/WindowModel";
import { commands, editorAddons, menuState, sidePanels, statusItems, windowSetup } from "../app/extensions";
import { CommentCard, CommentOverlay, commentEditors, relativeTime } from "./CommentPopover";
import { Icon, MenuButton, useContextMenu, type MenuEntry } from "./ui";

// MARK: - Sidebar

/** Every comment in the tab, by editor and position: click one to select its passage and open it. Resolved and detached comments are listed too. */
function CommentsSidebar({ tab }: { tab: Tab }) {
  const model = useModel(commentsOf(tab.doc));
  const [showsResolved, setShowsResolved] = useState(true);
  if (!model.isShowing) return null;
  const sorted = [...model.comments].sort((a, b) => (a.side === "left" ? 0 : 1) - (b.side === "left" ? 0 : 1) || a.range.location - b.range.location);
  const open = sorted.filter((c) => !c.isResolved && !c.isDetached);
  const detached = sorted.filter((c) => !c.isResolved && c.isDetached);
  const resolved = sorted.filter((c) => c.isResolved);
  const none = model.navigable.length === 0;
  return (
    <div className="side-panel comments-panel">
      <div className="side-panel-header">
        <span>Comments</span>
        {model.openCount > 0 && <span className="comment-count">{model.openCount}</span>}
        <span className="spacer" />
        <button className="icon-button" onClick={() => model.showPrevious()} disabled={none} title={`Previous comment (${shortcut("⌥⌘[")})`} aria-label="Previous comment"><Icon name="up" /></button>
        <button className="icon-button" onClick={() => model.showNext()} disabled={none} title={`Next comment (${shortcut("⌥⌘]")})`} aria-label="Next comment"><Icon name="down" /></button>
        <MenuButton className="borderless" label={<Icon name="more" />} items={() => [
          { label: "Highlight Resolved Comments in Text", checked: model.showsResolved, action: () => model.setShowsResolved(!model.showsResolved) },
          "-",
          { label: "Delete Resolved Comments", danger: true, enabled: model.comments.some((c) => c.isResolved), action: () => model.deleteWhere((c) => c.isResolved) },
          { label: "Delete Detached Comments", danger: true, enabled: model.comments.some((c) => c.isDetached), action: () => model.deleteWhere((c) => c.isDetached) },
        ]} />
        <button className="icon-button" onClick={() => model.setShowing(false)} title="Hide comments" aria-label="Hide comments"><Icon name="close" /></button>
      </div>
      {model.comments.length === 0 ? (
        <div className="comments-empty">
          <span className="tertiary"><Icon name="comment" size={28} /></span>
          <b className="secondary">No Comments</b>
          <span className="secondary">Select text in either editor and choose Add Comment… from the context menu, or press {shortcut("⇧⌘M")}.</span>
        </div>
      ) : (
        <div className="side-panel-body comments-list">
          {(["left", "right"] as Side[]).map((side) => {
            const rows = open.filter((c) => c.side === side);
            return rows.length > 0 && (
              <section key={side}>
                <div className="comments-section">{tab.doc.title(side)}</div>
                {rows.map((c) => <CommentRow key={c.id} model={model} comment={c} />)}
              </section>
            );
          })}
          {detached.length > 0 && (
            <section>
              <div className="comments-section" title="The text these comments were on was deleted.">Detached</div>
              {detached.map((c) => <CommentRow key={c.id} model={model} comment={c} />)}
            </section>
          )}
          {resolved.length > 0 && (
            <section>
              <button className="comments-section disclosure" onClick={() => setShowsResolved(!showsResolved)} aria-expanded={showsResolved}>
                <span className="disclosure-arrow">{showsResolved ? "▾" : "▸"}</span> Resolved ({resolved.length})
              </button>
              {showsResolved && resolved.map((c) => <CommentRow key={c.id} model={model} comment={c} />)}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/** One comment in the sidebar: the passage, the note and its state. Detached comments have no passage to open over, so they open here. */
function CommentRow({ model, comment }: { model: CommentsModel; comment: TextComment }) {
  const [showsCard, setShowsCard] = useState(false);
  const menu = useContextMenu();
  const ref = useRef<HTMLDivElement>(null);
  const isPresented = model.presented?.id === comment.id;
  useEffect(() => { if (isPresented) ref.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() }); }, [isPresented, model.presented?.requestID]);

  const closeCard = () => {
    setShowsCard(false);
    if (model.comment(comment.id)?.isBlank) model.delete(comment.id);
  };
  const open = (editing = false) => {
    if (comment.isDetached || editing && showsCard) { model.currentID = comment.id; setShowsCard(true); model.changed(); }
    else model.reveal(comment.id, editing);
  };
  const items = (): MenuEntry[] => [
    { label: "Show in Text", enabled: !comment.isDetached, action: () => model.reveal(comment.id) },
    { label: "Edit…", action: () => (comment.isDetached ? open() : model.reveal(comment.id, true)) },
    { label: comment.isResolved ? "Reopen" : "Resolve", action: () => model.setResolved(comment.id, !comment.isResolved) },
    "-",
    { label: "Delete", danger: true, action: () => model.delete(comment.id) },
  ];
  const quiet = comment.isDetached || comment.isResolved;
  return (
    <div ref={ref}>
      <div className={`comment-row${isPresented || (showsCard && comment.isDetached) ? " current" : ""}`}
        onClick={() => (showsCard ? closeCard() : open())}
        onContextMenu={(e) => { e.preventDefault(); menu.show(items(), e.clientX, e.clientY); }}
        title={comment.isDetached ? "Its text was deleted. Click to read or edit the comment." : "Click to show this comment in the text"}>
        <div className={`comment-quote small${quiet ? " detached" : ""}`}>“{comment.snippet}”</div>
        <div className={`comment-row-body${comment.isBlank ? " tertiary" : comment.isResolved ? " secondary" : ""}`}>{comment.isBlank ? "Empty comment" : comment.body}</div>
        <div className="tertiary small comment-meta">
          <span>{relativeTime(comment.editedAt)}</span>
          {comment.isDetached && <span>⚠︎ Detached</span>}
          {comment.isResolved && <span><Icon name="check" size={11} /> Resolved</span>}
        </div>
      </div>
      {showsCard && (
        <div className="comment-inline-card" onKeyDown={(e) => { if (e.key === "Escape") closeCard(); }}>
          <CommentCard model={model} comment={comment} onDone={() => setShowsCard(false)} />
        </div>
      )}
      {menu.element}
    </div>
  );
}

// MARK: - Status bar

/** "3 comments" in the status bar: shows or hides the sidebar, with next / previous in its menu. */
function CommentsStatusItem({ tab, compact }: { tab: Tab; compact: boolean }) {
  const model = useModel(commentsOf(tab.doc));
  const menu = useContextMenu();
  const open = model.openCount, total = model.comments.length;
  if (total === 0) return null;
  const title = compact ? `${open > 0 ? open : total}` : open > 0 ? `${open} comment${open === 1 ? "" : "s"}` : `${total} resolved`;
  const items = (): MenuEntry[] => [
    { label: model.isShowing ? "Hide Comments" : "Show Comments", action: () => model.setShowing(!model.isShowing) },
    "-",
    { label: "Next Comment", enabled: model.navigable.length > 0, action: () => model.showNext() },
    { label: "Previous Comment", enabled: model.navigable.length > 0, action: () => model.showPrevious() },
    "-",
    { label: "Highlight Resolved Comments in Text", checked: model.showsResolved, action: () => model.setShowsResolved(!model.showsResolved) },
  ];
  return (
    <>
      <button className={`status-button${open > 0 ? " comment-status" : " secondary"}`}
        onClick={() => model.setShowing(!model.isShowing)}
        onContextMenu={(e) => { e.preventDefault(); menu.show(items(), e.clientX, e.clientY); }}
        title={`Comments: ${open} open, ${total - open} resolved. Click to ${model.isShowing ? "hide" : "show"} the list.`}>
        <Icon name="comment" size={13} /> {title}
      </button>
      {menu.element}
    </>
  );
}

// MARK: - Registration

/** The line around `at`, without its line break (the "paragraph" a command acts on when nothing is selected). */
function paragraphAt(text: string, at: number) {
  const start = at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
  const newline = text.indexOf("\n", at);
  let end = newline < 0 ? text.length : newline;
  while (end > start && /[\r\n]/.test(text[end - 1])) end--;
  return mkRange(start, end - start);
}

/** Comments the paragraph at `at`. */
function commentParagraph(tab: Tab, side: Side, at: number) {
  const r = paragraphAt(tab.doc.text(side), at);
  if (r.length === 0) return;
  commentsOf(tab.doc).add(side, r);
}

tabSetup.push((tab) => { commentsOf(tab.doc); });
windowSetup.push((window: WindowModel) => window.closing.add((tab) => commentsOf(tab.doc).saveFileComments()));

editorAddons.push({
  marks: (doc, side) => commentsOf(doc).marks(side).map((c) => ({
    range: c.range, id: c.id, kind: "comment", className: c.isResolved ? "comment-mark resolved" : "comment-mark",
  })),
  contextMenu(tab, side, selection, at) {
    const doc = tab.doc;
    if (!doc.text(side)) return [];
    const model = commentsOf(doc);
    const items = [];
    const under = model.commentAt(side, at);
    if (under) items.push({ label: "Show Comment", action: () => model.present(under.id, true) });
    items.push(selection.text
      ? { label: "Add Comment…", action: () => model.add(side, selection.range) }
      : { label: "Add Comment to Paragraph…", action: () => commentParagraph(tab, side, at) });
    return items;
  },
  // A bubble beside the first line of each passage; clicking it opens the comment.
  gutterMarks: (tab, side) => commentsOf(tab.doc).marks(side).map((c) => ({
    location: c.range.location, className: c.isResolved ? "comment-bubble resolved" : "comment-bubble",
    title: "Comment", onClick: () => commentsOf(tab.doc).present(c.id, true),
  })),
  markClick(tab, _side, mark) {
    if (mark.kind !== "comment" || !mark.id) return false;
    commentsOf(tab.doc).present(mark.id, true);
    return true;
  },
  markHover(tab, _side, mark) {
    commentsOf(tab.doc).hoverChanged(mark?.kind === "comment" ? mark.id : undefined);
  },
  Overlay: CommentOverlay,
});

sidePanels.push(CommentsSidebar);
statusItems.push(CommentsStatusItem);

Object.assign(commands, {
  // The focused editor comments the paragraph at the caret when nothing is selected.
  addComment: ({ tab, doc }) => {
    if (doc.selection) { void commentsOf(doc).addForSelection(); return; }
    const side = doc.activeSide;
    const view = side && commentEditors.get(doc)?.[side]?.view;
    if (side && view) commentParagraph(tab, side, view.state.selection.main.head);
  },
  toggleComments: ({ doc }) => { const m = commentsOf(doc); m.setShowing(!m.isShowing); },
  nextComment: ({ doc }) => commentsOf(doc).showNext(),
  previousComment: ({ doc }) => commentsOf(doc).showPrevious(),
  showResolvedComments: ({ doc }) => { const m = commentsOf(doc); m.setShowsResolved(!m.showsResolved); },
} satisfies typeof commands);

menuState.push(({ doc }) => {
  const m = commentsOf(doc);
  const navigable = m.navigable.length > 0;
  return {
    labels: { toggleComments: m.isShowing ? "Hide Comments" : "Show Comments" },
    enabled: {
      addComment: doc.mode === "edit" && (!!doc.selection || (!!doc.activeSide && doc.text(doc.activeSide) !== "")),
      nextComment: navigable, previousComment: navigable,
    },
    checked: { showResolvedComments: m.showsResolved },
  };
});
