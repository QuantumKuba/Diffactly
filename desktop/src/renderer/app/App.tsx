// A window: tab bar, toolbar, the selected tab's comparison and its status bar.
import { useEffect, useRef, useState } from "react";
import { useModel } from "../lib/observable";
import type { Tab, WindowModel } from "./WindowModel";
import { Toolbar } from "../views/Toolbar";
import { EditorPane } from "../views/EditorPane";
import { DiffOutputView } from "../views/DiffOutputView";
import { StatusBar } from "../views/StatusBar";
import { SearchBar } from "../views/SearchBar";
import { IgnoreRulesSheet, RenameTabSheet, ErrorSheet } from "../views/Sheets";
import { Icon, useContextMenu } from "../views/ui";
import { sidePanels, tabSheets, topBars, windowSheets } from "./extensions";
import { shortcut } from "../lib/platform";

export function App({ window }: { window: WindowModel }) {
  useModel(window);
  const tab = window.selected;
  const doc = useModel(tab.doc);
  return (
    <div className="window">
      {window.showsTabBar && <TabBar window={window} />}
      <Toolbar window={window} tab={tab} />
      <div className="main">
        <div className="comparison">
          {topBars.map((Bar, i) => <Bar key={i} tab={tab} />)}
          <div className="comparison-body">
            {doc.mode === "edit" ? (
              <div className="editors">
                <EditorPane key={`${tab.id}-l`} tab={tab} side="left" />
                <div className="pane-divider" />
                <EditorPane key={`${tab.id}-r`} tab={tab} side="right" />
              </div>
            ) : (
              <DiffOutputView key={tab.id} doc={doc} layout={doc.mode} />
            )}
            {doc.search.isPresented && <SearchBar doc={doc} />}
          </div>
        </div>
        {sidePanels.map((Panel, i) => <Panel key={i} tab={tab} window={window} />)}
      </div>
      <StatusBar tab={tab} />
      {doc.showIgnoreRules && <IgnoreRulesSheet doc={doc} />}
      {doc.isRenamingTab && <RenameTabSheet doc={doc} />}
      {doc.errorMessage && <ErrorSheet doc={doc} />}
      {tabSheets.map((S, i) => <S key={i} tab={tab} window={window} />)}
      {windowSheets.map((S, i) => <S key={i} window={window} />)}
    </div>
  );
}

function TabBar({ window }: { window: WindowModel }) {
  const menu = useContextMenu();
  const [dragging, setDragging] = useState<string>();
  return (
    <div className="tab-bar" role="tablist">
      {window.tabs.map((t, i) => (
        <TabButton key={t.id} tab={t} window={window} index={i} dragging={dragging} setDragging={setDragging}
          onMenu={(x, y) => menu.show([
            { label: "Rename Tab…", action: () => { window.select(t.id); t.doc.isRenamingTab = true; t.doc.changed(); } },
            "-",
            { label: "Close Tab", action: () => window.closeTab(t.id) },
            { label: "Close Other Tabs", action: () => window.tabs.filter((o) => o !== t).forEach((o) => window.closeTab(o.id)), enabled: window.tabs.length > 1 },
          ], x, y)} />
      ))}
      <button className="tab-new" onClick={() => window.newTab()} title={`New tab (${shortcut("⌘T")})`} aria-label="New tab"><Icon name="plus" size={13} /></button>
      {menu.element}
    </div>
  );
}

function TabButton({ tab, window, index, onMenu, dragging, setDragging }: {
  tab: Tab; window: WindowModel; index: number; onMenu(x: number, y: number): void; dragging?: string; setDragging(id?: string): void;
}) {
  const doc = useModel(tab.doc);
  const selected = tab.id === window.selected.id;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (selected) ref.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [selected]);
  return (
    <div ref={ref} className={`tab${selected ? " selected" : ""}`} role="tab" aria-selected={selected} title={doc.displayTabTitle}
      draggable onDragStart={() => setDragging(tab.id)} onDragEnd={() => setDragging(undefined)}
      onDragOver={(e) => { if (dragging) e.preventDefault(); }} onDrop={() => { if (dragging) window.move(dragging, index); }}
      onMouseDown={(e) => { if (e.button === 0) window.select(tab.id); if (e.button === 1) { e.preventDefault(); window.closeTab(tab.id); } }}
      onDoubleClick={() => { doc.isRenamingTab = true; doc.changed(); }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY); }}>
      <span className="tab-title">{doc.displayTabTitle}</span>
      {doc.sessionName && <span className="tab-session">{doc.sessionName}</span>}
      <button className="tab-close" title="Close tab" aria-label="Close tab" onMouseDown={(e) => e.stopPropagation()} onClick={() => window.closeTab(tab.id)}><Icon name="close" size={11} /></button>
    </div>
  );
}
