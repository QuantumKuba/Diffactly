import type { DiffactlyAPI } from "../../main/preload";

/** The system bridge installed by the preload script. */
export const native: DiffactlyAPI = (window as unknown as { diffactly: DiffactlyAPI }).diffactly;

export const isMac = navigator.userAgent.includes("Mac OS X");
/** "⌘" on macOS, "Ctrl+" elsewhere, for help texts and hints. */
export const modKey = isMac ? "⌘" : "Ctrl+";
/** Shortcut text from macOS notation ("⌥⌘R") to the platform's ("Ctrl+Alt+R"). */
export function shortcut(mac: string): string {
  if (isMac) return mac;
  const mods: string[] = [];
  let rest = mac;
  const map: Record<string, string> = { "⌃": "Ctrl", "⌥": "Alt", "⇧": "Shift", "⌘": "Ctrl" };
  while (rest && map[rest[0]]) {
    if (!mods.includes(map[rest[0]])) mods.push(map[rest[0]]);
    rest = rest.slice(1);
  }
  const order = ["Ctrl", "Alt", "Shift"];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...mods, rest].join("+");
}
/** "smooth" scrolling, or "auto" when the system asks to reduce motion. */
export const scrollBehavior = (): ScrollBehavior => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
/** What the file manager is called here. */
export const fileManagerName = isMac ? "Finder" : navigator.userAgent.includes("Windows") ? "Explorer" : "Files";
