// The toolbar's session menu (port of SessionMenu in DiffToolbar.swift): open a
// saved or recent session, or save this window's tabs as one.
import type { Tab, WindowModel } from "../app/WindowModel";
import { toolbarLeadingItems } from "../app/extensions";
import { controllerFor, menuTitle, recents } from "../app/SessionController";
import { fileManagerName, shortcut } from "../lib/platform";
import { Icon, MenuButton, type MenuEntry } from "./ui";

export function SessionMenu({ tab, window }: { tab: Tab; window: WindowModel }) {
  const controller = controllerFor(window);
  const name = tab.doc.sessionName;
  const items = (): MenuEntry[] => {
    const list = recents();
    return [
      { label: "Open Session…", action: () => void controller.showOpenPanel(), shortcut: shortcut("⌥⌘O") },
      { section: "Recent Sessions" },
      ...(list.length
        ? list.map((r): MenuEntry => ({ label: menuTitle(r, list), action: () => void controller.openRecent(r.path) }))
        : [{ label: "No Recent Sessions", action: () => {}, enabled: false }]),
      "-",
      { label: controller.session ? "Save Session" : "Save Session…", action: () => void controller.saveCommand(tab.doc), shortcut: shortcut("⌘S") },
      { label: "Save Session As…", action: () => void controller.saveAs(tab.doc), shortcut: shortcut("⇧⌘S") },
      { label: `Show Session in ${fileManagerName}`, action: () => controller.showInFolder(), enabled: !!controller.session },
      ...(list.length ? ["-" as const, { label: "Clear Recent Sessions", action: () => controller.clearRecents() }] : []),
    ];
  };
  return (
    <MenuButton className="session-menu" label={<><Icon name="sessions" /><span className="lbl"> {name ?? "Sessions"}</span></>} items={items}
      onPrimary={() => void controller.showOpenPanel()}
      title={name
        ? `Session “${name}”: open, save or switch sessions (${shortcut("⌥⌘O")} opens one)`
        : `Open a saved session or a recent one, or save this window’s tabs as a session (${shortcut("⌥⌘O")}, ${shortcut("⌘S")})`} />
  );
}

toolbarLeadingItems.push(SessionMenu);
