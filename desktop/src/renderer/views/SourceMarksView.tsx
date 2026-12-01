// AI source highlights in the editors: cyan tint, context-menu items, the
// "N highlighted" status item and the Edit menu commands.
import { useModel } from "../lib/observable";
import { contains, maxRange } from "../lib/range";
import { sourceMarks } from "../model/SourceMarks";
import { commands, editorAddons, menuState, statusItems } from "../app/extensions";
import type { Tab } from "../app/WindowModel";
import type { ContextMenuItem } from "./CodeEditor";
import { Icon, MenuButton } from "./ui";

editorAddons.push({
  marks: (doc, side) => {
    const m = sourceMarks(doc);
    return m.on(side).map((mark) => ({ range: mark.range, className: "source-mark" }));
  },
  contextMenu: (tab, side, selection, at) => {
    const m = sourceMarks(tab.doc);
    const items: ContextMenuItem[] = [];
    const hasSelection = selection.range.length > 0;
    const marks = m.on(side);
    const covered = hasSelection && marks.some((x) => contains(x.range, selection.range));
    if (hasSelection && !covered) items.push({ label: "Use Selection as AI Source", action: () => m.mark(selection.range, side) });
    const index = covered ? selection.range.location : at;
    if (marks.some((x) => index >= x.range.location && index <= maxRange(x.range))) {
      items.push({ label: "Remove AI Source Highlight", action: () => m.removeAt(index, side) });
    }
    const total = m.marks.length;
    if (total > 1 || (total === 1 && !items.length)) items.push({ label: "Clear All AI Source Highlights", action: () => m.clear() });
    return items;
  },
});

/** "2 highlighted": click shows the next one; the arrow clears them. */
function SourceMarksStatus({ tab, compact }: { tab: Tab; compact: boolean }) {
  const doc = useModel(tab.doc);
  const m = sourceMarks(doc);
  const count = m.marks.length;
  if (!count) return null;
  return (
    <MenuButton className="status-menu source-mark-status" onPrimary={() => m.revealNext()}
      title="Text highlighted as a source for AI rewrites: a passage rewrite in one editor takes the highlighted text in the other as its counterpart. Click to show the next one."
      label={<><Icon name="highlighter" size={13} /> {compact ? count : `${count} highlighted`}</>}
      items={() => [
        { label: "Show Next Highlight", action: () => m.revealNext() },
        "-",
        ...(["left", "right"] as const).map((side) => {
          const n = m.on(side).length;
          return { label: `Clear ${doc.title(side)} Highlights (${n})`, action: () => m.clear(side), enabled: n > 0 };
        }),
        { label: "Clear All Highlights", action: () => m.clear(), danger: true },
      ]} />
  );
}
statusItems.push(SourceMarksStatus);

Object.assign(commands, {
  toggleSourceMark: ({ doc }) => { void sourceMarks(doc).toggleSelection(); },
  clearSourceMarks: ({ doc }) => sourceMarks(doc).clear(),
} satisfies typeof commands);

menuState.push(({ doc }) => {
  const m = sourceMarks(doc);
  return {
    labels: { toggleSourceMark: m.selectionIsMarked ? "Remove AI Source Highlight" : "Use Selection as AI Source" },
    enabled: { toggleSourceMark: !!doc.selection, clearSourceMarks: m.marks.length > 0 },
  };
});
