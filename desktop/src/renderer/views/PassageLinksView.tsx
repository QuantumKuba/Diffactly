// Passage links in the editors: blue tint (stronger while either end is under
// the pointer), context-menu items, the "Linking …" bar and the Edit menu commands.
import { useModel } from "../lib/observable";
import { shortcut } from "../lib/platform";
import { other } from "../model/DiffDocument";
import { linkRange, passageLinks } from "../model/PassageLinks";
import { commands, editorAddons, menuState, topBars } from "../app/extensions";
import type { Tab } from "../app/WindowModel";
import type { ContextMenuItem, EditorMark } from "./CodeEditor";
import { Icon, snippet } from "./ui";

editorAddons.push({
  marks: (doc, side) => {
    const links = passageLinks(doc);
    const marks: EditorMark[] = links.links.map((l) => ({
      range: linkRange(l, side), id: l.id, kind: "link", className: `link-mark${l.id === links.hoveredID ? " strong" : ""}`,
    }));
    if (links.pending?.side === side) marks.push({ range: links.pending.range, className: "link-mark strong pending" });
    return marks;
  },
  markHover: (tab, _side, mark) => {
    const links = passageLinks(tab.doc);
    const id = mark?.kind === "link" ? mark.id : undefined;
    if (id || links.hoveredID) links.setHovered(id);
  },
  contextMenu: (tab, side, selection, at) => {
    const links = passageLinks(tab.doc);
    const doc = tab.doc;
    const otherTitle = doc.title(other(side));
    const items: ContextMenuItem[] = [];
    const hasSelection = selection.range.length > 0;
    if (hasSelection) {
      const pendingOther = links.pending?.side === other(side);
      items.push({
        label: pendingOther ? `Link to the Text Picked in ${otherTitle}` : `Link Selection to Text in ${otherTitle}…`,
        action: () => links.linkRange(selection.range, side),
      });
    }
    const [link] = links.linksAt(hasSelection ? selection.range.location : at, side);
    if (link) {
      items.push({ label: `Go to Linked Text in ${otherTitle}`, action: () => links.reveal(link.id, side) });
      items.push({ label: "Remove Link", action: () => links.remove(link.id) });
    }
    if (links.pending?.side === side) items.push({ label: "Cancel Linking", action: () => links.cancelPending() });
    return items;
  },
});

/** Shown while one end of a link is picked: what's picked, and what to do next to finish it. */
function PendingLinkBar({ tab }: { tab: Tab }) {
  const doc = useModel(tab.doc);
  const links = passageLinks(doc);
  const anchor = links.pending;
  if (!anchor) return null;
  return (
    <div className="top-bar pending-link-bar">
      <span className="link-icon"><Icon name="link" size={14} /></span>
      <span className="grow">
        Linking “{snippet(anchor.text)}” in {doc.title(anchor.side)}. Select the text that says the same in {doc.title(other(anchor.side))}, then press {shortcut("⌥⌘L")}.
      </span>
      {doc.mode !== "edit" && <button onClick={() => (doc.mode = "edit")}>Show Editors</button>}
      <button onClick={() => links.cancelPending()}>Cancel</button>
    </div>
  );
}
topBars.push(PendingLinkBar);

Object.assign(commands, {
  linkSelection: ({ doc }) => { void passageLinks(doc).linkSelection(); },
  removeAllLinks: ({ doc }) => passageLinks(doc).removeAll(),
} satisfies typeof commands);

menuState.push(({ doc }) => {
  const links = passageLinks(doc);
  return {
    labels: { linkSelection: links.pending ? "Link to Picked Text" : "Link Selection to Other Side" },
    enabled: { linkSelection: !!doc.selection, removeAllLinks: links.links.length > 0 },
  };
});
