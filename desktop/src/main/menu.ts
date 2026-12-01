// The application menu. Items carry command ids that are sent to the focused
// window's renderer, which reports back labels and enabled/checked states.
import { Menu, BrowserWindow, app, type MenuItemConstructorOptions } from "electron";

export type MenuState = {
  labels?: Record<string, string>;
  enabled?: Record<string, boolean>;
  checked?: Record<string, boolean>;
  recents?: { path: string; title: string }[];
};

const mac = process.platform === "darwin";
/** Accelerator: the macOS one, or a separate one where ⌃⌘ combos make no sense. */
const acc = (macKeys: string, other?: string) => (mac ? macKeys : other ?? macKeys);

type Item = { id: string; label: string; accelerator?: string; type?: "checkbox" | "radio" } | "-" | { submenu: string; items: Item[] } | { role: MenuItemConstructorOptions["role"] };

function file(state: MenuState): Item[] {
  return [
    { id: "newTab", label: "New Tab", accelerator: "CmdOrCtrl+T" },
    { id: "newWindow", label: "New Window", accelerator: "CmdOrCtrl+N" },
    "-",
    { id: "openLeft", label: "Open Original…", accelerator: "CmdOrCtrl+O" },
    { id: "openRight", label: "Open Changed…", accelerator: "CmdOrCtrl+Shift+O" },
    "-",
    { id: "openSession", label: "Open Session…", accelerator: "CmdOrCtrl+Alt+O" },
    {
      submenu: "Open Recent Session",
      items: [
        ...(state.recents ?? []).map((r) => ({ id: `openRecent:${r.path}`, label: r.title })),
        ...(state.recents?.length ? ["-" as const] : []),
        { id: "clearRecentSessions", label: "Clear Menu" },
      ],
    },
    "-",
    { id: "saveSession", label: "Save Session", accelerator: "CmdOrCtrl+S" },
    { id: "saveSessionAs", label: "Save Session As…", accelerator: "CmdOrCtrl+Shift+S" },
    { id: "showSessionInFolder", label: mac ? "Show Session in Finder" : "Show Session in Folder" },
    "-",
    { id: "closeTab", label: "Close Tab", accelerator: "CmdOrCtrl+W" },
    ...(mac ? [] : (["-", { id: "settings", label: "Settings…", accelerator: "Ctrl+," }, "-", { role: "quit" }] as Item[])),
  ];
}

function edit(): Item[] {
  return [
    { id: "undo", label: "Undo", accelerator: "CmdOrCtrl+Z" },
    { id: "redo", label: "Redo", accelerator: mac ? "Cmd+Shift+Z" : "Ctrl+Y" },
    "-",
    { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" },
    "-",
    { id: "copyUnifiedDiff", label: "Copy as Unified Diff", accelerator: "CmdOrCtrl+Alt+C" },
    "-",
    { id: "addComment", label: "Add Comment…", accelerator: "CmdOrCtrl+Shift+M" },
    { id: "toggleComments", label: "Show Comments", accelerator: "CmdOrCtrl+Alt+Shift+M" },
    { id: "nextComment", label: "Next Comment", accelerator: "CmdOrCtrl+Alt+]" },
    { id: "previousComment", label: "Previous Comment", accelerator: "CmdOrCtrl+Alt+[" },
    { id: "showResolvedComments", label: "Highlight Resolved Comments", type: "checkbox" },
  ];
}

function find(): Item[] {
  return [
    { id: "find", label: "Find…", accelerator: "CmdOrCtrl+F" },
    { id: "findNext", label: "Find Next", accelerator: acc("Cmd+G", "F3") },
    { id: "findPrevious", label: "Find Previous", accelerator: acc("Cmd+Shift+G", "Shift+F3") },
    { id: "useSelectionForFind", label: "Use Selection for Find", accelerator: "CmdOrCtrl+E" },
  ];
}

function compare(): Item[] {
  return [
    { id: "mode:edit", label: "Edit Inputs", accelerator: acc("Ctrl+Cmd+1", "Ctrl+Alt+1"), type: "radio" },
    { id: "mode:split", label: "Split View", accelerator: acc("Ctrl+Cmd+2", "Ctrl+Alt+2"), type: "radio" },
    { id: "mode:unified", label: "Unified View", accelerator: acc("Ctrl+Cmd+3", "Ctrl+Alt+3"), type: "radio" },
    "-",
    { id: "nextChange", label: "Next Change", accelerator: acc("Ctrl+Cmd+Down", "Ctrl+Alt+Down") },
    { id: "previousChange", label: "Previous Change", accelerator: acc("Ctrl+Cmd+Up", "Ctrl+Alt+Up") },
    "-",
    {
      submenu: "Precision",
      items: [
        { id: "level:smart", label: "Smart", type: "radio" },
        { id: "level:word", label: "Word", type: "radio" },
        { id: "level:character", label: "Character", type: "radio" },
      ],
    },
    { id: "ignoreWhitespace", label: "Ignore Whitespace", type: "checkbox" },
    { id: "ignoreCase", label: "Ignore Case", type: "checkbox" },
    { id: "ignoreQuotes", label: "Ignore Quote Style", type: "checkbox" },
    { id: "ignoreDashes", label: "Ignore Dash Style", type: "checkbox" },
    { id: "detectMoves", label: "Detect Moved Lines", type: "checkbox" },
    { id: "ignoreRules", label: "Ignore Rules…" },
    "-",
    {
      submenu: "Transform Text",
      items: [
        { id: "transform:lowercase", label: "To Lowercase" },
        { id: "transform:sort", label: "Sort Lines" },
        { id: "transform:join", label: "Replace Line Breaks with Spaces" },
        { id: "transform:trim", label: "Trim Whitespace" },
      ],
    },
    { id: "swapSides", label: "Swap Sides", accelerator: "CmdOrCtrl+Alt+S" },
    { id: "suggestSelection", label: "Humanize Selection", accelerator: "CmdOrCtrl+Alt+E" },
    { id: "suggestSelectionOptions", label: "Humanize Selection with Options…", accelerator: "CmdOrCtrl+Alt+Shift+E" },
    { id: "rewriteAI", label: "Rewrite with AI…", accelerator: "CmdOrCtrl+Alt+R" },
    { id: "summarizeAI", label: "Summarize Differences with AI…", accelerator: "CmdOrCtrl+Alt+Shift+R" },
    { id: "toggleSourceMark", label: "Use Selection as AI Source", accelerator: "CmdOrCtrl+Alt+U" },
    { id: "clearSourceMarks", label: "Clear AI Source Highlights" },
    { id: "linkSelection", label: "Link Selection to Other Side", accelerator: "CmdOrCtrl+Alt+L" },
    { id: "removeAllLinks", label: "Remove All Links" },
    { id: "forgetRewriteHistory", label: "Forget AI Rewrite History" },
    { id: "nextSuggestion", label: "Show Next AI Suggestion", accelerator: "CmdOrCtrl+Alt+'" },
    { id: "acceptAllSuggestions", label: "Accept All AI Suggestions" },
    { id: "rejectAllSuggestions", label: "Reject All AI Suggestions" },
    "-",
    { id: "clearSide", label: "Clear Original", accelerator: "CmdOrCtrl+K" },
    { id: "clearBoth", label: "Clear Both", accelerator: "CmdOrCtrl+Shift+K" },
    "-",
    { id: "collapseUnchanged", label: "Collapse Unchanged Lines", type: "checkbox" },
    { id: "wrapLines", label: "Wrap Lines", type: "checkbox" },
    { id: "showInsights", label: "Show Insights", accelerator: "CmdOrCtrl+Alt+I", type: "checkbox" },
  ];
}

function view(): Item[] {
  return [
    {
      submenu: "Appearance",
      items: [
        // Elsewhere Ctrl+Alt+1–3 switch views, so these keep no shortcut there.
        { id: "appearance:system", label: "Auto", accelerator: mac ? "Cmd+Alt+0" : undefined, type: "radio" },
        { id: "appearance:dark", label: "Dark", accelerator: mac ? "Cmd+Alt+1" : undefined, type: "radio" },
        { id: "appearance:light", label: "Light", accelerator: mac ? "Cmd+Alt+2" : undefined, type: "radio" },
      ],
    },
    { id: "toggleTabBar", label: "Hide Tab Bar" },
    "-",
    { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
    "-",
    { role: "togglefullscreen" },
    { role: "toggleDevTools" },
  ];
}

function windowMenu(): Item[] {
  return [
    { id: "renameTab", label: "Rename Tab…", accelerator: "CmdOrCtrl+Shift+R" },
    { id: "previousTab", label: "Select Previous Tab", accelerator: acc("Cmd+Shift+[", "Ctrl+Shift+Tab") },
    { id: "nextTab", label: "Select Next Tab", accelerator: acc("Cmd+Shift+]", "Ctrl+Tab") },
    ...Array.from({ length: 9 }, (_, i) => ({ id: `tab:${i + 1}`, label: i === 8 ? "Last Tab" : `Tab ${i + 1}`, accelerator: `CmdOrCtrl+${i + 1}` })),
    "-",
    { role: "minimize" },
  ];
}

function help(): Item[] {
  return [
    ...(mac ? [] : [{ id: "about", label: "About Diffactly" } as Item]),
    { id: "checkUpdates", label: "Check for Updates…", accelerator: "CmdOrCtrl+U" },
    { id: "openRepo", label: "Diffactly on GitHub" },
    { id: "reportIssue", label: "Report an Issue" },
  ];
}

function build(items: Item[], state: MenuState, send: (id: string) => void): MenuItemConstructorOptions[] {
  return items.map((item): MenuItemConstructorOptions => {
    if (item === "-") return { type: "separator" };
    if ("role" in item) return { role: item.role };
    if ("submenu" in item) return { label: item.submenu, submenu: build(item.items, state, send) };
    return {
      label: state.labels?.[item.id] ?? item.label,
      accelerator: item.accelerator,
      type: item.type,
      checked: item.type ? !!state.checked?.[item.id] : undefined,
      enabled: state.enabled?.[item.id] ?? true,
      // Text fields handle these keys themselves; the menu item is there for discovery.
      registerAccelerator: !["undo", "redo"].includes(item.id),
      click: () => send(item.id),
    };
  });
}

export function installMenu(state: MenuState, send: (id: string) => void) {
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [{
          label: app.name,
          submenu: build([{ id: "about", label: "About Diffactly" }, { id: "checkUpdates", label: "Check for Updates…" }, "-",
            { id: "settings", label: "Settings…", accelerator: "Cmd+," }, "-", { role: "hide" }, { role: "hideOthers" }, { role: "quit" }], state, send),
        }]
      : []),
    { label: "File", submenu: build(file(state), state, send) },
    { label: "Edit", submenu: build(edit(), state, send) },
    { label: "Find", submenu: build(find(), state, send) },
    { label: "Compare", submenu: build(compare(), state, send) },
    { label: "View", submenu: build(view(), state, send) },
    { label: "Window", submenu: build(windowMenu(), state, send) },
    { label: "Help", role: "help", submenu: build(help(), state, send) },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

export function focusedWindow(): BrowserWindow | undefined {
  return BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
}
