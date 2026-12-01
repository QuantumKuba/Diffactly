// The "Reference Documents" part of the AI sheet: background files for this
// tab's session, such as the rest of the paper being edited.
// Port of ReferenceDocumentsSection.swift.
import { useState } from "react";
import { useModel } from "../lib/observable";
import { isMac, native } from "../lib/platform";
import { isTab, type ReferenceItem, type ReferenceLibrary } from "../model/ReferenceLibrary";
import { basename } from "../model/DiffDocument";
import { Icon, MenuButton, type MenuEntry } from "./ui";

const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);

export function ReferenceDocumentsSection({ library, openFileNames }: {
  library: ReferenceLibrary;
  /** Files open in this tab; references with the same name are skipped. */
  openFileNames: Set<string>;
}) {
  useModel(library);
  const [expanded, setExpanded] = useState(true);
  const [dropping, setDropping] = useState(false);
  const items = library.items;
  const inUse = items.filter((i) => i.isEnabled && !library.isOpen(i, openFileNames) && !library.isSuperseded(i)).length;

  const row = (item: ReferenceItem) => {
    const open = library.isOpen(item, openFileNames);
    const superseded = library.isSuperseded(item);
    return (
      <div key={item.id} className="reference-row" title={item.name}>
        <label className="check grow">
          <input type="checkbox" checked={item.isEnabled} disabled={open || superseded} onChange={(e) => library.setEnabled(e.target.checked, item.id)} />
          <span className="reference-text">
            <span className="reference-name">{item.name}</span>
            <span className="caption">{open ? "Open in this tab, so not sent twice" : superseded ? "Open in another tab; that version is used" : library.detail(item)}</span>
          </span>
        </label>
        {!isTab(item) && <button type="button" className="icon-button" title={`Remove ${item.name}`} onClick={() => library.remove(item.id)}><Icon name="clear" size={13} /></button>}
      </div>
    );
  };

  const more = (): MenuEntry[] => [
    ...(isMac ? [] : [{ label: "Add Folder…", action: () => void library.addViaDialog(true) }]),
    { label: "Add Text from Clipboard", action: () => void library.addFromClipboard() },
    "-",
    { label: "Turn All On", action: () => library.setAllEnabled(true), enabled: items.length > 0 },
    { label: "Turn All Off", action: () => library.setAllEnabled(false), enabled: items.length > 0 },
    { label: "Remove All Attached", action: () => library.removeAll(), enabled: library.attachedItems.length > 0, danger: true },
  ];

  return (
    <section className={`form-section${dropping ? " dropping" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        const paths = [...e.dataTransfer.files].map((f) => native.fs.pathForFile(f)).filter(Boolean);
        if (paths.length) void library.add(paths);
      }}>
      <h4 className="row-flex">
        <span className="grow">Reference Documents</span>
        {items.length > 0 && <span className="caption numeric">≈ {compact(Math.floor(library.characterCount(openFileNames) / 4))} tokens</span>}
      </h4>
      {items.length === 0 ? (
        <p className="caption">Attach the rest of your paper or project, for example its folder of .tex files. The model reads them as background to keep terms, notation and facts consistent. Other open tabs are listed here automatically.</p>
      ) : (
        <details open={expanded} onToggle={(e) => setExpanded((e.target as HTMLDetailsElement).open)}>
          <summary>{inUse} of {items.length} document{items.length === 1 ? "" : "s"} in use</summary>
          {library.attachedItems.map(row)}
          {library.tabItems.length > 0 && <div className="caption strong" style={{ marginTop: library.attachedItems.length ? 4 : 0 }}>Other open tabs</div>}
          {library.tabItems.map(row)}
        </details>
      )}
      <div className="row-flex">
        <button type="button" onClick={() => void library.addViaDialog()}>{isMac ? "Add Files or Folder…" : "Add Files…"}</button>
        <MenuButton label="More" items={more} />
        {library.isLoading && <span className="spinner" />}
      </div>
      {library.lastMessage && <p className="caption">{library.lastMessage}</p>}
      {library.projectFolder && (
        <p className="caption tertiary" title={library.projectFolder}><Icon name="folder" size={12} /> Files you attach are remembered for “{basename(library.projectFolder)}”.</p>
      )}
    </section>
  );
}
