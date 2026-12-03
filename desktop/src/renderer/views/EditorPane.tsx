// One side in Edit mode: header (title, file, clear, open) and the editor.
import { useMemo, useState } from "react";
import type { Side } from "../model/DiffDocument";
import { additions, removals } from "../lib/engine";
import { native, shortcut } from "../lib/platform";
import { CodeEditor, type ContextMenuItem, type EditorHandle } from "./CodeEditor";
import { EditableTitle } from "./EditableTitle";
import { Icon, MenuButton, fromContextItems, useContextMenu } from "./ui";
import { editorAddons } from "../app/extensions";
import type { Tab } from "../app/WindowModel";

export function EditorPane({ tab, side }: { tab: Tab; side: Side }) {
  const doc = tab.doc;
  const [editor, setEditor] = useState<EditorHandle>();
  const menu = useContextMenu();
  const stats = doc.result.stats;
  const title = doc.title(side);
  const name = doc.name(side);
  const marks = useMemo(() => editorAddons.flatMap((a) => a.marks?.(doc, side) ?? []), [doc, side, doc.getVersion()]);
  const gutterMarks = useMemo(() => editorAddons.flatMap((a) => a.gutterMarks?.(tab, side) ?? []), [tab, side, doc.getVersion()]);
  const focus = doc.focusRequest;
  const sel = doc.selectionRequest?.side === side ? doc.selectionRequest : undefined;

  const contextMenu = (selection: { text: string; range: { location: number; length: number } }, at: number): ContextMenuItem[] => {
    const groups = editorAddons.map((a) => a.contextMenu?.(tab, side, selection, at) ?? []).filter((g) => g.length);
    const base: ContextMenuItem[] = [
      { label: "Cut", action: () => document.execCommand("cut"), enabled: !!selection.text },
      { label: "Copy", action: () => document.execCommand("copy"), enabled: !!selection.text },
      { label: "Paste", action: async () => { const t = await native.clipboard.read(); editor?.view.dispatch(editor.view.state.replaceSelection(t)); } },
    ];
    return [...groups.flatMap((g) => [...g, "-" as const]), ...base];
  };

  return (
    <div className="editor-pane" onMouseDown={() => (doc.activeSide = side)}>
      <div className="pane-header">
        <EditableTitle doc={doc} side={side} />
        {name && <span className="file-name" title={doc.path(side)}><Icon name="doc" size={12} /> {name}</span>}
        <span className="spacer" />
        {side === "left" && removals(stats) > 0 && <span className="count removed">−{removals(stats)}</span>}
        {side === "right" && additions(stats) > 0 && <span className="count added">+{additions(stats)}</span>}
        <button className="icon-button" disabled={doc.isEmpty(side)} onClick={() => doc.clear(side)} aria-label="Clear"
          title={`Clear the ${title.toLowerCase()} text (${shortcut("⌘K")} clears the focused side, ${shortcut("⇧⌘K")} both)`}>
          <Icon name="clear" />
        </button>
        <button className="icon-button" onClick={() => doc.showOpenPanel(side)} aria-label="Open File…" title={`Open a file as the ${title.toLowerCase()} text`}>
          <Icon name="folder" />
        </button>
        <MenuButton className="borderless" label={<Icon name="more" />} ariaLabel="More" items={() => [
          { label: `Open ${title}…`, action: () => doc.showOpenPanel(side) },
          { label: "Paste", action: async () => doc.setText(await native.clipboard.read(), side) },
          "-",
          { label: "Clear", action: () => doc.clear(side), danger: true },
        ]} />
      </div>
      <div className="editor-host">
        <CodeEditor
          text={doc.text(side)}
          onChange={(t) => doc.setText(t, side)}
          highlights={side === "left" ? doc.leftHighlights : doc.rightHighlights}
          placeholder={`Paste or drop the ${title.toLowerCase()} text…`}
          wrapLines={doc.wrapLines}
          focusLines={focus ? (side === "left" ? focus.leftLines : focus.rightLines) : undefined}
          focusKey={focus?.id}
          selectRange={sel?.range}
          selectKey={sel?.id}
          searchMatches={doc.search.isPresented ? doc.search.matchesOn(side).map((m) => m.range) : []}
          currentMatch={doc.search.currentMatch?.side === side ? doc.search.currentMatch.range : undefined}
          marks={marks}
          gutterMarks={gutterMarks}
          onMarkClick={(mark) => { for (const a of editorAddons) if (a.markClick?.(tab, side, mark)) break; }}
          onMarkHover={(mark) => { for (const a of editorAddons) a.markHover?.(tab, side, mark); }}
          onSelectionChange={(text, range) => doc.updateSelection(side, text, range)}
          onFocus={() => { doc.activeSide = side; doc.changed(); }}
          onFileDrop={(path) => doc.open(path, side)}
          contextMenu={contextMenu}
          onContextMenu={(items, x, y) => menu.show(fromContextItems(items), x, y)}
          onReady={setEditor}
        />
        {editorAddons.map((a, i) => a.Overlay && <a.Overlay key={i} tab={tab} side={side} editor={editor} />)}
      </div>
      {menu.element}
    </div>
  );
}
