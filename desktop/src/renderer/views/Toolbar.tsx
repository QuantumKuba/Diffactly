// The window toolbar (port of DiffToolbar.swift).
import { modes } from "../model/DiffDocument";
import type { Tab, WindowModel } from "../app/WindowModel";
import { runCommand, currentMenuState } from "../app/commands";
import { toolbarItems, toolbarLeadingItems } from "../app/extensions";
import { shortcut, isMac } from "../lib/platform";
import { Icon, MenuButton, type MenuEntry } from "./ui";
import type { DiffLevel } from "../lib/engine";

export function Toolbar({ window, tab }: { window: WindowModel; tab: Tab }) {
  const doc = tab.doc;
  const o = doc.options;
  const optionsActive = o.ignoreWhitespace || o.ignoreCase || o.ignoreQuotes || o.ignoreDashes || o.ignoredStrings.length > 0;
  const state = currentMenuState(window);
  const item = (id: string, fallback: string): MenuEntry => ({
    label: state.labels[id] ?? fallback, action: () => runCommand(window, id), enabled: state.enabled[id] !== false,
  });
  const check = (id: string, label: string): MenuEntry => ({ label, checked: !!state.checked[id], action: () => runCommand(window, id) });
  return (
    <div className="toolbar">
      {toolbarLeadingItems.map((I, i) => <I key={i} tab={tab} window={window} />)}
      <div className="segmented" role="radiogroup" title={`Edit the inputs, or view the aligned comparison side by side or unified (${isMac ? "⌃⌘1–3" : "Ctrl+Alt+1–3"})`}>
        {modes.map((m) => (
          <button key={m.id} className={doc.mode === m.id ? "on" : ""} role="radio" aria-checked={doc.mode === m.id} onClick={() => (doc.mode = m.id)}>
            <Icon name={m.id} size={13} /><span className="lbl"> {m.title}</span>
          </button>
        ))}
      </div>
      <span className="spacer" />
      <select className="tool-select" value={o.level} title="How finely changes inside a line are highlighted"
        onChange={(e) => doc.setOption("level", e.target.value as DiffLevel)}>
        <option value="smart">Smart</option><option value="word">Word</option><option value="character">Character</option>
      </select>
      <MenuButton label={<><Icon name="filter" /><span className="lbl"> Options</span>{optionsActive ? " •" : ""}</>} title="Ignore whitespace, case, quotes, dashes or custom strings" items={() => [
        check("ignoreWhitespace", "Ignore Whitespace"), check("ignoreCase", "Ignore Case"), check("ignoreQuotes", "Ignore Quote Style"),
        check("ignoreDashes", "Ignore Dash Style"), "-", check("detectMoves", "Detect Moved Lines"),
        check("collapseUnchanged", "Collapse Unchanged Lines"), check("wrapLines", "Wrap Lines"), "-", item("ignoreRules", "Ignore Rules…"),
      ]} />
      <MenuButton label={<><Icon name="wand" /><span className="lbl"> Transform</span></>} title="Transform both texts (undoable)" items={() => [
        item("transform:lowercase", "To Lowercase"), item("transform:sort", "Sort Lines"),
        item("transform:join", "Replace Line Breaks with Spaces"), item("transform:trim", "Trim Whitespace"),
      ]} />
      <MenuButton label={<><Icon name="sparkles" /><span className="lbl"> AI</span></>} onPrimary={() => runCommand(window, "rewriteAI")}
        title={`With text selected: suggest a rewrite of just the selection (${shortcut("⌥⌘E")}), or open the AI panel on it (${shortcut("⌥⌘R")}). Without: humanize, paraphrase or merge whole texts, or summarize the differences (${shortcut("⇧⌥⌘R")}).`}
        items={() => [
          item("suggestSelection", "Humanize Selection"), item("suggestSelectionOptions", "Humanize Selection with Options…"),
          item("rewriteAI", doc.selection ? "Rewrite Selection with AI…" : "Rewrite with AI…"), item("summarizeAI", "Summarize Differences with AI…"),
          ...(state.enabled.nextSuggestion ? ["-" as const, item("nextSuggestion", "Show Next Suggestion"), item("acceptAllSuggestions", "Accept All Ready Suggestions"), item("rejectAllSuggestions", "Reject All Suggestions")] : []),
        ]} />
      <button className="tool" onClick={() => doc.swapSides()} title="Swap original and changed"><Icon name="swap" /><span className="lbl"> Swap</span></button>
      <span className="control-group">
        <button className="tool" disabled={!doc.hasChanges} onClick={() => doc.previousChange()} title={`Previous change (${isMac ? "⌃⌘↑" : "Ctrl+Alt+↑"})`} aria-label="Previous change"><Icon name="up" /></button>
        <button className="tool" disabled={!doc.hasChanges} onClick={() => doc.nextChange()} title={`Next change (${isMac ? "⌃⌘↓" : "Ctrl+Alt+↓"})`} aria-label="Next change"><Icon name="down" /></button>
      </span>
      <button className={`tool${doc.search.isPresented ? " on" : ""}`} aria-pressed={doc.search.isPresented} aria-label="Find" title={`Find text (${shortcut("⌘F")})`}
        onClick={() => (doc.search.isPresented ? doc.search.closeSearch() : doc.search.openSearch())}><Icon name="search" /></button>
      <button className={`tool${doc.showInsights ? " on" : ""}`} aria-pressed={doc.showInsights} aria-label="Insights" title={`Show graphs about this comparison (${shortcut("⌥⌘I")})`}
        onClick={() => (doc.showInsights = !doc.showInsights)}><Icon name="chart" /></button>
      {toolbarItems.map((I, i) => <I key={i} tab={tab} window={window} />)}
    </div>
  );
}
