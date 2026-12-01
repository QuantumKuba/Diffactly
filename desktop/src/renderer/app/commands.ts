// Menu commands: built-in ones for the comparison, plus those features register.
import { commands, menuState, type CommandContext, type MenuStateFragment } from "./extensions";
import type { WindowModel } from "./WindowModel";
import { native } from "../lib/platform";
import { undoInFocusedEditor } from "../views/CodeEditor";
import { appearance } from "../model/Appearance";
import type { DiffLevel, DiffOptions } from "../lib/engine";
import type { Mode } from "../model/DiffDocument";

export function contextFor(window: WindowModel): CommandContext {
  return { window, tab: window.selected, doc: window.doc };
}

export function runCommand(window: WindowModel, id: string) {
  const ctx = contextFor(window);
  const exact = commands[id];
  if (exact) { exact(ctx); return; }
  const colon = id.indexOf(":");
  if (colon > 0) commands[id.slice(0, colon + 1)]?.(ctx, id.slice(colon + 1));
}

/** Labels and enabled/checked states for the menu, merged from every contributor. */
export function currentMenuState(window: WindowModel): Required<MenuStateFragment> {
  const ctx = contextFor(window);
  const out: Required<MenuStateFragment> = { labels: {}, enabled: {}, checked: {}, recents: [] };
  for (const f of menuState) {
    const s = f(ctx);
    Object.assign(out.labels, s.labels);
    Object.assign(out.enabled, s.enabled);
    Object.assign(out.checked, s.checked);
    if (s.recents) out.recents = s.recents;
  }
  return out;
}

/** Runs `id` if enabled (for toolbar buttons that mirror menu items). */
export const isEnabled = (window: WindowModel, id: string) => currentMenuState(window).enabled[id] !== false;

const toggle = (key: keyof DiffOptions) => (c: CommandContext) => c.doc.setOption(key, !c.doc.options[key] as never);

Object.assign(commands, {
  newTab: (c) => c.window.newTab(),
  closeTab: (c) => c.window.closeTab(),
  openLeft: (c) => c.doc.showOpenPanel("left"),
  openRight: (c) => c.doc.showOpenPanel("right"),
  undo: () => { if (!undoInFocusedEditor()) document.execCommand("undo"); },
  redo: () => { if (!undoInFocusedEditor(true)) document.execCommand("redo"); },
  copyUnifiedDiff: async (c) => native.clipboard.write(await c.doc.unifiedPatch()),
  find: (c) => c.doc.search.openSearch(),
  findNext: (c) => c.doc.search.findNext(),
  findPrevious: (c) => c.doc.search.findPrevious(),
  useSelectionForFind: (c) => c.doc.search.useSelectionForSearch(),
  "mode:": (c, mode) => { c.doc.mode = mode as Mode; },
  nextChange: (c) => c.doc.nextChange(),
  previousChange: (c) => c.doc.previousChange(),
  "level:": (c, level) => c.doc.setOption("level", level as DiffLevel),
  ignoreWhitespace: toggle("ignoreWhitespace"),
  ignoreCase: toggle("ignoreCase"),
  ignoreQuotes: toggle("ignoreQuotes"),
  ignoreDashes: toggle("ignoreDashes"),
  detectMoves: toggle("detectMoves"),
  ignoreRules: (c) => { c.doc.showIgnoreRules = true; c.doc.changed(); },
  "transform:": (c, t) => c.doc.applyTransform(t!),
  swapSides: (c) => c.doc.swapSides(),
  clearSide: (c) => c.doc.clear(c.doc.sideToClear),
  clearBoth: (c) => c.doc.clearAll(),
  collapseUnchanged: (c) => { c.doc.collapseUnchanged = !c.doc.collapseUnchanged; },
  wrapLines: (c) => { c.doc.wrapLines = !c.doc.wrapLines; },
  showInsights: (c) => { c.doc.showInsights = !c.doc.showInsights; },
  "appearance:": (_c, mode) => appearance.set(mode as "system" | "dark" | "light"),
  toggleTabBar: (c) => c.window.toggleTabBar(),
  renameTab: (c) => { c.doc.isRenamingTab = true; c.doc.changed(); },
  previousTab: (c) => c.window.selectOffset(-1),
  nextTab: (c) => c.window.selectOffset(1),
  "tab:": (c, n) => c.window.selectNumber(Number(n)),
  about: (c) => c.window.showSheet("about"),
  checkUpdates: (c) => c.window.showSheet("updates"),
  settings: (c) => c.window.showSheet("settings"),
  openRepo: () => native.shell.openExternal("https://github.com/QuantumKuba/Diffactly"),
  reportIssue: () => native.shell.openExternal("https://github.com/QuantumKuba/Diffactly/issues"),
} satisfies Record<string, (c: CommandContext, arg?: string) => void>);

menuState.push(({ doc, window }) => {
  const o = doc.options;
  const has = doc.hasChanges;
  return {
    labels: {
      openLeft: `Open ${doc.title("left")}…`,
      openRight: `Open ${doc.title("right")}…`,
      clearSide: `Clear ${doc.title(doc.sideToClear)}`,
      toggleTabBar: window.showsTabBar ? "Hide Tab Bar" : "Show Tab Bar",
    },
    enabled: {
      copyUnifiedDiff: has, nextChange: has, previousChange: has,
      findNext: doc.search.matches.length > 0, findPrevious: doc.search.matches.length > 0,
      clearSide: !doc.isEmpty(doc.sideToClear), clearBoth: !(doc.isEmpty("left") && doc.isEmpty("right")),
    },
    checked: {
      "mode:edit": doc.mode === "edit", "mode:split": doc.mode === "split", "mode:unified": doc.mode === "unified",
      "level:smart": o.level === "smart", "level:word": o.level === "word", "level:character": o.level === "character",
      ignoreWhitespace: o.ignoreWhitespace, ignoreCase: o.ignoreCase, ignoreQuotes: o.ignoreQuotes, ignoreDashes: o.ignoreDashes,
      detectMoves: o.detectMoves, collapseUnchanged: doc.collapseUnchanged, wrapLines: doc.wrapLines, showInsights: doc.showInsights,
      "appearance:system": appearance.mode === "system", "appearance:dark": appearance.mode === "dark", "appearance:light": appearance.mode === "light",
    },
  };
});
