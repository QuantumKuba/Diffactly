// One tab as it goes into a saved session and back (port of SessionCapture.swift):
// texts, files, titles, view settings, comments, highlights, links, pending
// suggestions, accepted rewrites and, through the tab's AI sheet, its choices,
// results and references.
import { defaultOptions } from "../lib/engine";
import type { DiffDocument, Side } from "./DiffDocument";
import { commentsOf } from "./TextComment";
import { sourceMarks } from "./SourceMarks";
import { passageLinks } from "./PassageLinks";
import { rewriteSession } from "./RewriteSession";
import { acceptedRewritesOf, suggestionsOf } from "./AISuggestion";
import { tabsFolder, textExtension, type SessionTab, type SideState } from "./SessionArchive";

export type CapturedTab = { tab: SessionTab; texts: Record<string, string> };

/** Everything about this tab worth keeping. */
export function captureTab(doc: DiffDocument): CapturedTab {
  const folder = `${tabsFolder}/${doc.sessionTabID}`;
  const texts: Record<string, string> = {};
  const side = (s: Side): SideState => {
    const name = doc.name(s);
    const path = `${folder}/${s}.${textExtension(name)}`;
    texts[path] = doc.text(s);
    return { title: doc.title(s), textFile: path, fileName: name, filePath: doc.path(s) };
  };
  const rewrite = rewriteSession(doc);
  const references = rewrite?.references.snapshot(`${folder}/References`);
  if (references) for (const [path, text] of Object.entries(references.texts)) if (!(path in texts)) texts[path] = text;
  const comments = commentsOf(doc).snapshot();
  const accepted = acceptedRewritesOf(doc).snapshot();
  const links = passageLinks(doc).snapshot();
  const tab: SessionTab = {
    id: doc.sessionTabID,
    title: doc.tabTitle,
    left: side("left"),
    right: side("right"),
    view: {
      mode: doc.mode, options: doc.options, collapseUnchanged: doc.collapseUnchanged, wrapLines: doc.wrapLines,
      showInsights: doc.showInsights, showsResolvedComments: comments.showsResolvedComments, showsComments: comments.showsComments,
    },
    comments: comments.comments,
    highlights: sourceMarks(doc).snapshot(),
    suggestions: suggestionsOf(doc).snapshot(),
    ai: rewrite?.snapshot(),
    references: references?.references ?? [],
    acceptedRewrites: accepted.length ? accepted : undefined,
    links: links.length ? links : undefined,
  };
  return { tab, texts };
}

/** Puts a saved tab back into a document (meant for a fresh one). Resolves once every passage has been found again. */
export async function restoreTab(doc: DiffDocument, tab: SessionTab, texts: Record<string, string>) {
  doc.sessionTabID = tab.id;
  // References first: the files below would otherwise pull in the ones remembered for their folder.
  rewriteSession(doc)?.references.restore(tab.references ?? [], texts);
  for (const [s, state] of [["left", tab.left], ["right", tab.right]] as const) {
    doc.setTitle(state.title, s);
    doc.restoreFile(state.filePath, state.fileName, s);
    doc.setText(texts[state.textFile] ?? "", s);
  }
  const view = tab.view;
  doc.options = { ...defaultOptions(), ...view.options };
  doc.collapseUnchanged = view.collapseUnchanged;
  doc.wrapLines = view.wrapLines;
  doc.showInsights = view.showInsights;
  doc.mode = view.mode;

  const waits: Promise<void>[] = [
    commentsOf(doc).restore({ comments: tab.comments ?? [], showsResolvedComments: view.showsResolvedComments, showsComments: view.showsComments }),
    sourceMarks(doc).restore(tab.highlights ?? []),
  ];
  // Suggestions before accepted rewrites, like the macOS app (a rewrite's history can hold a suggestion of its own).
  waits.push(suggestionsOf(doc).restore(tab.suggestions ?? []).then(() => acceptedRewritesOf(doc).restore(tab.acceptedRewrites ?? [])));
  waits.push(passageLinks(doc).restore(tab.links ?? []));
  if (tab.ai) rewriteSession(doc)?.restore(tab.ai);
  doc.tabTitle = tab.title ?? "";
  doc.changed();
  await Promise.all(waits);
}
