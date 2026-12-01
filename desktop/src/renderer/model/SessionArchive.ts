// A saved session's manifest, `Session.json` (port of SessionManifest in
// SessionArchive.swift). Everything about a session except the texts, which it
// refers to by their paths inside the package. The macOS app reads what this
// writes and the other way round, so the shapes and the JSON encoding match
// Swift's exactly: sorted keys, pretty-printed with " : ", ISO 8601 dates with
// milliseconds, upper-case UUIDs, absent optionals left out. (`fileBookmark`
// is the macOS app's own: it isn't written here and is ignored when read.)
// Reading and writing the package itself happens in main/sessions.ts.
import type { DiffOptions } from "../lib/engine";
import type { Mode } from "./DiffDocument";
import type { CommentState } from "./TextComment";
import type { HighlightState } from "./SourceMarks";
import type { LinkState } from "./PassageLinks";
import type { AIState, ReferenceState } from "./RewriteSession";
import type { AcceptedRewriteState, SuggestionState } from "./AISuggestion";

/** Bumped when the format changes in a way older versions can't read. */
export const currentFormat = 1;
export const tabsFolder = "Tabs";
export const sessionExtension = "diffactly";

export type SessionManifest = {
  format: number;
  /** The Diffactly version that wrote it. */
  app?: string;
  /** The tab that was selected. */
  activeTab?: string;
  tabs: SessionTab[];
};

/** One tab (comparison). */
export type SessionTab = {
  id: string;
  /** The custom tab name ("" names it after the open files). */
  title: string;
  left: SideState;
  right: SideState;
  view: ViewState;
  comments: CommentState[];
  highlights: HighlightState[];
  /** Inline AI suggestions waiting for review, with all their versions. */
  suggestions: SuggestionState[];
  ai?: AIState;
  references: ReferenceState[];
  /** Passages AI rewrites were accepted into (absent when there are none). */
  acceptedRewrites?: AcceptedRewriteState[];
  /** Passages paired across the sides (absent when there are none). */
  links?: LinkState[];
};

export type SideState = {
  /** The pane's title ("Original", "Draft", …). */
  title: string;
  /** Where the text is, inside the package. */
  textFile: string;
  /** The file the text was opened from, if any. */
  fileName?: string;
  filePath?: string;
};

export type ViewState = {
  mode: Mode; options: DiffOptions; collapseUnchanged: boolean; wrapLines: boolean;
  showInsights: boolean; showsResolvedComments: boolean; showsComments: boolean;
};

/** A session as it is on disk: the manifest plus the text files it refers to (by path inside the package). */
export type SessionPackage = { manifest: SessionManifest; texts: Record<string, string> };

/** Every text file a tab refers to. */
export const filesOf = (tab: SessionTab) => [tab.left.textFile, tab.right.textFile, ...tab.references.map((r) => r.textFile)];

/** Puts a freshly captured tab in place of its saved version (or adds it). */
export function replaceTab(pkg: SessionPackage, tab: SessionTab, texts: Record<string, string>) {
  const index = pkg.manifest.tabs.findIndex((t) => t.id === tab.id);
  if (index >= 0) for (const path of filesOf(pkg.manifest.tabs[index])) delete pkg.texts[path];
  if (index >= 0) pkg.manifest.tabs[index] = tab; else pkg.manifest.tabs.push(tab);
  Object.assign(pkg.texts, texts);
}

export function removeTabs(pkg: SessionPackage, ids: Set<string>) {
  for (const tab of pkg.manifest.tabs) if (ids.has(tab.id)) for (const path of filesOf(tab)) delete pkg.texts[path];
  pkg.manifest.tabs = pkg.manifest.tabs.filter((t) => !ids.has(t.id));
  if (pkg.manifest.activeTab && ids.has(pkg.manifest.activeTab)) pkg.manifest.activeTab = pkg.manifest.tabs[0]?.id;
}

/** The text file's extension: the open file's, so it opens in the right editor (".tex", ".md"), or "txt". */
export function textExtension(fileName: string | undefined): string {
  const name = fileName ?? "";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return ext && ext.length <= 12 && /^[a-z0-9]+$/.test(ext) ? ext : "txt";
}

/** Whether a path is a saved session (its folder, or the Session.json inside it). */
export function isSessionPath(path: string): boolean {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  const last = parts[parts.length - 1] ?? "";
  if (last.toLowerCase().endsWith(`.${sessionExtension}`)) return true;
  return last === "Session.json" && (parts[parts.length - 2] ?? "").toLowerCase().endsWith(`.${sessionExtension}`);
}

/** The package folder a session path names. */
export function packagePath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return /[\\/]Session\.json$/.test(trimmed) ? trimmed.replace(/[\\/]Session\.json$/, "") : trimmed;
}

/** "Thesis" for ".../Thesis.diffactly". */
export function sessionName(path: string): string {
  const last = packagePath(path).split(/[\\/]/).pop() ?? path;
  return last.replace(/\.diffactly$/i, "");
}

/**
 * JSON as Swift's JSONEncoder writes it with `[.prettyPrinted, .sortedKeys,
 * .withoutEscapingSlashes]`: two-space indents, `"key" : value`, keys in
 * code-unit order, empty containers as "[\n\n<indent>]", undefined left out.
 */
export function swiftJSON(value: unknown, indent = ""): string {
  if (value === null) return "null";
  if (Array.isArray(value)) {
    const inner = indent + "  ";
    if (!value.length) return `[\n\n${indent}]`;
    return `[\n${value.map((v) => inner + swiftJSON(v === undefined ? null : v, inner)).join(",\n")}\n${indent}]`;
  }
  if (typeof value === "object") {
    const inner = indent + "  ";
    const keys = Object.keys(value as object).filter((k) => (value as Record<string, unknown>)[k] !== undefined).sort();
    if (!keys.length) return `{\n\n${indent}}`;
    return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)} : ${swiftJSON((value as Record<string, unknown>)[k], inner)}`).join(",\n")}\n${indent}}`;
  }
  if (typeof value === "number" && !Number.isFinite(value)) return "0";
  return JSON.stringify(value);
}

/** The bytes of Session.json for a manifest. */
export const encodeManifest = (manifest: SessionManifest) => swiftJSON(manifest);
