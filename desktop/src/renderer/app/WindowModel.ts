// The tabs of one window. On macOS each tab was a native tabbed window; here
// the window draws its own tab bar.
import { Observable, uuid } from "../lib/observable";
import { prefs } from "../lib/prefs";
import { DiffDocument } from "../model/DiffDocument";

export class Tab {
  readonly id = uuid();
  constructor(readonly doc: DiffDocument) {}
}

/** Called for every new tab, so features can attach their models to it. */
export const tabSetup: ((tab: Tab, window: WindowModel) => void)[] = [];

export class WindowModel extends Observable {
  tabs: Tab[] = [];
  selectedID = "";
  /** View ▸ Hide Tab Bar. */
  showsTabBar = prefs.get("showsTabBar", true);
  /** Sheets that belong to the window rather than to a tab. */
  sheet?: "settings" | "about" | "updates";

  constructor() {
    super();
    this.newTab();
  }

  get selected(): Tab { return this.tabs.find((t) => t.id === this.selectedID) ?? this.tabs[0]; }
  get doc(): DiffDocument { return this.selected.doc; }

  newTab(doc = new DiffDocument(), select = true): Tab {
    const tab = new Tab(doc);
    for (const setup of tabSetup) setup(tab, this);
    doc.subscribe(() => { if (tab === this.selected) this.changed(); });
    const index = this.tabs.findIndex((t) => t.id === this.selectedID);
    this.tabs.splice(index < 0 ? this.tabs.length : index + 1, 0, tab);
    if (select) this.selectedID = tab.id;
    this.changed();
    return tab;
  }

  select(id: string) {
    if (this.selectedID === id) return;
    this.selectedID = id;
    this.changed();
  }

  /** Hooks run before a tab closes (sessions take it out of the session). */
  readonly closing = new Set<(tab: Tab) => void>();

  closeTab(id = this.selectedID) {
    const index = this.tabs.findIndex((t) => t.id === id);
    if (index < 0) return;
    for (const hook of this.closing) hook(this.tabs[index]);
    this.tabs.splice(index, 1);
    if (this.tabs.length === 0) {
      this.onEmpty?.();
      return;
    }
    if (this.selectedID === id) this.selectedID = this.tabs[Math.min(index, this.tabs.length - 1)].id;
    this.changed();
  }
  /** What happens when the last tab closes (the window closes). */
  onEmpty?: () => void;

  selectNumber(n: number) {
    const tab = n >= 9 ? this.tabs[this.tabs.length - 1] : this.tabs[n - 1];
    if (tab) this.select(tab.id);
  }
  selectOffset(offset: number) {
    const i = this.tabs.findIndex((t) => t.id === this.selectedID);
    this.select(this.tabs[(i + offset + this.tabs.length) % this.tabs.length].id);
  }
  move(id: string, toIndex: number) {
    const from = this.tabs.findIndex((t) => t.id === id);
    if (from < 0) return;
    const [tab] = this.tabs.splice(from, 1);
    this.tabs.splice(Math.max(0, Math.min(toIndex, this.tabs.length)), 0, tab);
    this.changed();
  }
  toggleTabBar() {
    this.showsTabBar = !this.showsTabBar;
    prefs.set("showsTabBar", this.showsTabBar);
    this.changed();
  }
  showSheet(sheet: WindowModel["sheet"]) { this.sheet = sheet; this.changed(); }
}
