// A pane title that can be renamed: double-click it, or right-click ▸ Rename….
import { useEffect, useRef, useState } from "react";
import { defaultTitle, type DiffDocument, type Side } from "../model/DiffDocument";
import { useContextMenu } from "./ui";

export function EditableTitle({ doc, side }: { doc: DiffDocument; side: Side }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const menu = useContextMenu();
  useEffect(() => { if (editing) input.current?.select(); }, [editing]);
  const start = () => { setDraft(doc.title(side)); setEditing(true); };
  const commit = () => { if (editing) { doc.setTitle(draft, side); setEditing(false); } };
  if (editing) {
    return (
      <input ref={input} className="title-input" value={draft} placeholder={defaultTitle(side)} autoFocus
        onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { e.stopPropagation(); setEditing(false); } }} />
    );
  }
  return (
    <>
      <span className="pane-title" title="Double-click to rename" onDoubleClick={start}
        onContextMenu={(e) => {
          e.preventDefault();
          menu.show([
            { label: "Rename…", action: start },
            ...(doc.title(side) !== defaultTitle(side) ? [{ label: `Reset to “${defaultTitle(side)}”`, action: () => doc.setTitle(defaultTitle(side), side) }] : []),
          ], e.clientX, e.clientY);
        }}>
        {doc.title(side)}
      </span>
      {menu.element}
    </>
  );
}
