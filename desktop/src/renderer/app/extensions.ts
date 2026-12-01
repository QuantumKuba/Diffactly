// Extension points. Features (search, AI, suggestions, comments, sessions…)
// register here instead of editing the shared views, so each lives in its own files.
import type { ComponentType } from "react";
import type { DiffDocument, Side } from "../model/DiffDocument";
import type { ContextMenuItem, EditorHandle, EditorMark, GutterMark } from "../views/CodeEditor";
import type { Tab, WindowModel } from "./WindowModel";
import type { Range } from "../lib/range";

export type EditorAddon = {
  /** Tinted passages for one editor. */
  marks?(doc: DiffDocument, side: Side): EditorMark[];
  /** Items for the editor's context menu (shown in registration order, separated). */
  contextMenu?(tab: Tab, side: Side, selection: { text: string; range: Range }, at: number): ContextMenuItem[];
  /** A click on one of this addon's marks; return true when handled. */
  markClick?(tab: Tab, side: Side, mark: EditorMark): boolean;
  markHover?(tab: Tab, side: Side, mark: EditorMark | undefined): void;
  /** Markers in the editor's gutter (comment bubbles). */
  gutterMarks?(tab: Tab, side: Side): GutterMark[];
  /** Floating UI over the editor (suggestion and comment cards). */
  Overlay?: ComponentType<{ tab: Tab; side: Side; editor?: EditorHandle }>;
};
export const editorAddons: EditorAddon[] = [];

/** Items in the status bar, right of the change counts. */
export const statusItems: ComponentType<{ tab: Tab; compact: boolean }>[] = [];

/** Bars above the comparison (e.g. "Linking … press ⌥⌘L"). */
export const topBars: ComponentType<{ tab: Tab }>[] = [];
/** Panels at the right edge of the comparison (comments, insights). */
export const sidePanels: ComponentType<{ tab: Tab; window: WindowModel }>[] = [];
/** Sheets and other modal UI a tab may show. */
export const tabSheets: ComponentType<{ tab: Tab; window: WindowModel }>[] = [];
/** Sheets that belong to the window (settings, updates). */
export const windowSheets: ComponentType<{ window: WindowModel }>[] = [];
/** Toolbar controls before the view picker (the session menu). */
export const toolbarLeadingItems: ComponentType<{ tab: Tab; window: WindowModel }>[] = [];
/** Extra toolbar controls, after the built-in ones. */
export const toolbarItems: ComponentType<{ tab: Tab; window: WindowModel }>[] = [];

export type CommandContext = { window: WindowModel; tab: Tab; doc: DiffDocument };
/** Menu commands, by id (see src/main/menu.ts). A prefix ending in ":" matches ids like "openRecent:<path>". */
export const commands: Record<string, (ctx: CommandContext, arg?: string) => void> = {};

export type MenuStateFragment = {
  labels?: Record<string, string>;
  enabled?: Record<string, boolean>;
  checked?: Record<string, boolean>;
  recents?: { path: string; title: string }[];
};
/** Contributions to the menu's labels and enabled/checked states. */
export const menuState: ((ctx: CommandContext) => MenuStateFragment)[] = [];

/** Runs when a window starts (restore sessions, open files passed on the command line…). */
export const windowSetup: ((window: WindowModel) => void)[] = [];

/** Claim paths handed to the window (command line, file manager, drops) before they open as texts; true when handled (saved sessions). */
export const fileOpeners: ((window: WindowModel, path: string) => boolean)[] = [];
