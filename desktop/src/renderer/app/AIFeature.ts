// Registers the AI writing tools: one RewriteSession per tab, the AI sheet,
// Settings, their menu commands and the editor's "Rewrite … with AI…" item
// (the macOS app wires these up in ContentView and DiffToolbar).
import { tabSetup } from "./WindowModel";
import { commands, editorAddons, menuState, tabSheets, windowSetup, windowSheets } from "./extensions";
import { uuid } from "../lib/observable";
import { engine } from "../lib/engine";
import { range as mkRange, type Range } from "../lib/range";
import { aiStore } from "../model/AIStore";
import { aiHooks, attachSession, currentPromptName, showAI, showsOptionsFirst } from "../model/RewriteSession";
import type { DiffDocument } from "../model/DiffDocument";
import type { Tab } from "./WindowModel";
import { RewriteSheetHost } from "../views/RewriteSheet";
import { SettingsSheet } from "../views/AISettingsView";

tabSetup.push((tab, window) => {
  const doc = tab.doc;
  const session = attachSession(doc, () => window.tabs.map((t) => t.doc));
  doc.features.push({ isPristine: () => !session.hasWork });
  // The sheet captures the selection each time it opens, whoever opened it.
  let showing = doc.isShowingAI;
  let folder: string | undefined;
  const follow = () => {
    if (doc.isShowingAI && !showing) void session.prepare(doc);
    showing = doc.isShowingAI;
    if (doc.projectFolder !== folder) { folder = doc.projectFolder; void session.references.setProjectFolder(folder); }
  };
  doc.subscribe(follow);
  follow();
  // Menu titles follow the chosen prompt ("Paraphrase Selection").
  let prompt = session.promptID;
  session.subscribe(() => { if (session.promptID !== prompt) { prompt = session.promptID; window.changed(); } });
  const closing = (closed: Tab) => { if (closed === tab) { session.stop(); window.closing.delete(closing); } };
  window.closing.add(closing);
});

windowSetup.push((window) => { aiStore.subscribe(() => window.changed()); });

tabSheets.push(RewriteSheetHost);
windowSheets.push(SettingsSheet);

/** Asks for an inline suggestion of the selection; without the suggestions feature, opens the AI sheet on it. */
async function suggestSelection(tab: Tab, withOptions: boolean) {
  const doc = tab.doc;
  const selection = doc.selection;
  if (!selection?.text) return;
  const found = await engine.locate(selection.text, doc.text(selection.side), selection.range).catch(() => null);
  if (aiHooks.suggest) aiHooks.suggest(tab, selection.side, found ?? selection.range, selection.text, withOptions || showsOptionsFirst.get());
  else showAI(doc, "rewrite", true);
}

Object.assign(commands, {
  rewriteAI: (c) => showAI(c.doc, "rewrite"),
  summarizeAI: (c) => showAI(c.doc, "summary"),
  suggestSelection: (c) => void suggestSelection(c.tab, false),
  suggestSelectionOptions: (c) => void suggestSelection(c.tab, true),
} satisfies typeof commands);

menuState.push(({ doc }) => {
  const name = currentPromptName();
  return {
    labels: {
      suggestSelection: `${name} Selection`,
      suggestSelectionOptions: `${name} Selection with Options…`,
      rewriteAI: doc.selection ? "Rewrite Selection with AI…" : "Rewrite with AI…",
    },
    enabled: { suggestSelection: !!doc.selection, suggestSelectionOptions: !!doc.selection },
  };
});

/** The paragraph around `index`, without its line break (empty lines have none). */
export function paragraphAt(text: string, index: number): Range | undefined {
  const at = Math.min(index, Math.max(0, text.length - 1));
  const breaks = /[\n\r\u2028\u2029]/;
  let start = at, end = at;
  while (start > 0 && !breaks.test(text[start - 1])) start--;
  while (end < text.length && !breaks.test(text[end])) end++;
  return end > start ? mkRange(start, end - start) : undefined;
}

/** Selects `range` in its editor and opens the AI sheet on it. */
function rewriteWithAI(doc: DiffDocument, side: "left" | "right", r: Range) {
  const text = doc.text(side).slice(r.location, r.location + r.length);
  doc.selectionRequest = { id: uuid(), side, range: r };
  doc.updateSelection(side, text, r);
  showAI(doc, "rewrite", true);
}

editorAddons.push({
  contextMenu(tab, side, selection, at) {
    const doc = tab.doc;
    if (!doc.text(side)) return [];
    const target = selection.text ? selection.range : paragraphAt(doc.text(side), at);
    if (!target) return [];
    return [{ label: `Rewrite ${selection.text ? "Selection" : "Paragraph"} with AI…`, action: () => rewriteWithAI(doc, side, target) }];
  },
});
