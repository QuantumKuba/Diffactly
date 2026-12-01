// Registers inline AI suggestions and the accepted-rewrite history: the AI
// hooks, editor marks and cards, context-menu items, the status-bar item, the
// compare sheet and the Edit menu commands (the macOS app wires these up in
// ContentView, CodeEditor and DiffToolbar).
import type { MouseEvent } from "react";
import { useModel } from "../lib/observable";
import { maxRange } from "../lib/range";
import { aiHooks, currentPromptName } from "../model/RewriteSession";
import { acceptedRewritesOf, isHistoryStyle, suggestionsOf } from "../model/AISuggestion";
import { reviewInText, suggest } from "../model/SuggestionSetup";
import { paragraphAt } from "./AIFeature";
import { tabSetup, type Tab } from "./WindowModel";
import { commands, editorAddons, menuState, statusItems, tabSheets } from "./extensions";
import { SuggestionCompareHost, SuggestionOverlay, tabWindows } from "../views/SuggestionCard";
import { Icon, useContextMenu, type MenuEntry } from "../views/ui";

tabSetup.push((tab, window) => {
  tabWindows.set(tab, window);
  const model = suggestionsOf(tab.doc);
  acceptedRewritesOf(tab.doc);
  const closing = (closed: Tab) => {
    if (closed !== tab) return;
    for (const s of model.suggestions) s.cancelAll();
    window.closing.delete(closing);
  };
  window.closing.add(closing);
});

Object.assign(aiHooks, {
  suggest: (tab, side, range, text, withOptions) => void suggest(tab.doc, side, range, text, withOptions),
  reviewInText: (tab, r) => reviewInText(tab.doc, r),
  takeRewrites: (doc, side, range) => acceptedRewritesOf(doc).takeRewrites(range, side),
  recordRewrite: (doc, r) => { acceptedRewritesOf(doc).recordRewrite({ ...r, earlier: r.earlier as ReturnType<ReturnType<typeof acceptedRewritesOf>["takeRewrites"]> }); },
} satisfies typeof aiHooks);

// The suggestion items go first in the editor's context menu ("Humanize Selection", then the AI sheet's "Rewrite … with AI…").
editorAddons.unshift({
  contextMenu(tab, side, selection, at) {
    const doc = tab.doc;
    const text = doc.text(side);
    if (!text) return [];
    const items = [];
    const target = selection.text ? selection.range : paragraphAt(text, at);
    if (target) {
      const noun = selection.text ? "Selection" : "Paragraph";
      const passage = text.slice(target.location, maxRange(target));
      const name = currentPromptName();
      items.push(
        { label: `${name} ${noun}`, action: () => void suggest(doc, side, target, passage) },
        { label: `${name} ${noun} with Options…`, action: () => void suggest(doc, side, target, passage, true) },
      );
    }
    // "Show AI Rewrite History…" on a passage an AI rewrite was accepted into.
    const index = selection.text ? selection.range.location : at;
    const mark = acceptedRewritesOf(doc).marks(side)
      .filter((m) => index >= m.range.location && index <= maxRange(m.range))
      .sort((a, b) => a.range.length - b.range.length)[0];
    if (mark) items.push({ label: "Show AI Rewrite History…", action: () => suggestionsOf(doc).present(mark.id, true) });
    return items;
  },
});

// Pushed after the comments, so suggestions paint over them and win under the pointer.
editorAddons.push({
  marks: (doc, side) => suggestionsOf(doc).marks(side).map((m) => ({
    range: m.range, id: m.id, kind: isHistoryStyle(m.style) ? "rewrite-history" : "suggestion", className: `suggestion-mark ${m.style}`,
    title: isHistoryStyle(m.style) ? "AI rewrite: click to see what it said before" : undefined,
  })),
  markClick(tab, _side, mark) {
    if ((mark.kind !== "suggestion" && mark.kind !== "rewrite-history") || !mark.id) return false;
    suggestionsOf(tab.doc).present(mark.id, true);
    return true;
  },
  // Accepted rewrites open on a click only: they'd pop up all over a rewritten text.
  markHover(tab, _side, mark) { suggestionsOf(tab.doc).hoverChanged(mark?.kind === "suggestion" ? mark.id : undefined); },
  Overlay: SuggestionOverlay,
});

/** "✦ 2 suggestions": click shows the next; its menu accepts or rejects them all. */
function SuggestionsStatusItem({ tab, compact }: { tab: Tab; compact: boolean }) {
  const model = useModel(suggestionsOf(tab.doc));
  const menu = useContextMenu();
  const all = model.suggestions.length;
  if (all === 0) return null;
  const ready = model.readyCount, running = model.runningCount;
  const items = (): MenuEntry[] => [
    { label: "Show Next Suggestion", action: () => model.presentNext() },
    "-",
    { label: `Accept All Ready (${ready})`, enabled: ready > 0, action: () => void model.acceptAll() },
    { label: "Reject All", danger: true, action: () => model.rejectAll() },
  ];
  const openMenu = (e: MouseEvent) => {
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    menu.show(items(), r.left, r.top);
  };
  return (
    <span className="suggestion-status">
      <button className="status-button" onClick={() => model.presentNext()} onContextMenu={openMenu}
        title={running > 0 ? `AI suggestions: ${running} being written, ${ready} ready to review. Click to show the next.`
          : "AI suggestions waiting for review. Click to show the next one, or use the menu to accept or reject them all."}>
        {running > 0 ? <span className="spinner" /> : <Icon name="sparkles" size={13} />} {compact ? `${all}` : `${all} suggestion${all === 1 ? "" : "s"}`}
      </button>
      <button className="status-button status-arrow" onClick={openMenu} aria-label="Suggestion actions">▾</button>
      {menu.element}
    </span>
  );
}

statusItems.push(SuggestionsStatusItem);
tabSheets.push(SuggestionCompareHost);

Object.assign(commands, {
  nextSuggestion: ({ doc }) => suggestionsOf(doc).presentNext(),
  acceptAllSuggestions: ({ doc }) => void suggestionsOf(doc).acceptAll(),
  rejectAllSuggestions: ({ doc }) => suggestionsOf(doc).rejectAll(),
  forgetRewriteHistory: ({ doc }) => acceptedRewritesOf(doc).forgetAll(),
} satisfies typeof commands);

menuState.push(({ doc }) => {
  const m = suggestionsOf(doc);
  const any = m.suggestions.length > 0;
  return {
    enabled: {
      nextSuggestion: any, acceptAllSuggestions: m.suggestions.some((s) => s.isReady), rejectAllSuggestions: any,
      forgetRewriteHistory: acceptedRewritesOf(doc).records.length > 0,
    },
  };
});
