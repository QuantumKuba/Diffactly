// Small building blocks shared by the views: sheets, pop-up menus, icons.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ContextMenuItem } from "./CodeEditor";

/** Open sheets, oldest first: Esc closes only the topmost. */
const sheetStack: object[] = [];

/** A modal sheet over the window. Esc or `onClose` dismisses it. */
export function Sheet({ children, onClose, width = 480, className = "" }: { children: ReactNode; onClose(): void; width?: number | string; className?: string }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const me = {};
    sheetStack.push(me);
    const key = (e: KeyboardEvent) => {
      // An open pop-up menu or a sheet on top takes the Esc.
      if (e.key !== "Escape" || sheetStack[sheetStack.length - 1] !== me || document.querySelector(".popup-menu")) return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("keydown", key, true); sheetStack.splice(sheetStack.indexOf(me), 1); };
  }, []);
  return createPortal(
    <div className="sheet-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`sheet ${className}`} style={{ width }} role="dialog" aria-modal="true">{children}</div>
    </div>,
    document.body,
  );
}

export type MenuEntry =
  | { label: string; action: () => void; enabled?: boolean; checked?: boolean; danger?: boolean; shortcut?: string }
  | { section: string }
  | { submenu: string; items: MenuEntry[] }
  | "-";

/** A floating menu at a point (context menus, menu buttons). */
export function PopupMenu({ items, x, y, onClose }: { items: MenuEntry[]; x: number; y: number; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [open, setOpen] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("mousedown", close, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("blur", onClose);
    return () => { window.removeEventListener("mousedown", close, true); window.removeEventListener("keydown", key, true); window.removeEventListener("blur", onClose); };
  }, [onClose]);
  // Keyboard: focus the first item on open, arrows/Home/End move between enabled items, focus goes back on close.
  const enabledItems = () => [...(ref.current?.querySelectorAll<HTMLElement>(":scope > [role=menuitem]:not(:disabled)") ?? [])];
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    previous.current = document.activeElement as HTMLElement | null;
    enabledItems()[0]?.focus();
    return () => { if (document.activeElement === document.body || !document.activeElement) previous.current?.focus(); };
  }, []);
  // Give focus back before an item acts: Cut/Copy use execCommand, which works on the focused editor.
  const choose = () => { previous.current?.focus(); onClose(); };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const all = enabledItems();
    const i = all.indexOf(document.activeElement as HTMLElement);
    const next = ({ ArrowDown: i + 1, ArrowUp: (i < 0 ? 0 : i) - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[e.key];
    if (next === undefined || !all.length) return;
    e.preventDefault();
    all[(next + all.length) % all.length].focus();
  };
  return createPortal(
    <div className="popup-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu" onKeyDown={onKeyDown}>
      {items.map((item, i) => {
        if (item === "-") return <div key={i} className="menu-separator" />;
        if ("section" in item) return <div key={i} className="menu-section">{item.section}</div>;
        if ("submenu" in item) {
          return (
            <div key={i} className="menu-item has-submenu" onMouseEnter={() => setOpen(i)} onMouseLeave={() => setOpen(null)}>
              <span>{item.submenu}</span><span className="menu-chevron">›</span>
              {open === i && <div className="popup-menu submenu" role="menu">{renderFlat(item.items, choose)}</div>}
            </div>
          );
        }
        return renderItem(item, i, choose);
      })}
    </div>,
    document.body,
  );
}

function renderFlat(items: MenuEntry[], onClose: () => void) {
  return items.map((item, i) => {
    if (item === "-") return <div key={i} className="menu-separator" />;
    if ("section" in item) return <div key={i} className="menu-section">{item.section}</div>;
    if ("submenu" in item) return null;
    return renderItem(item, i, onClose);
  });
}

function renderItem(item: Exclude<MenuEntry, "-" | { section: string } | { submenu: string; items: MenuEntry[] }>, i: number, onClose: () => void) {
  const enabled = item.enabled !== false;
  return (
    <button key={i} className={`menu-item${item.danger ? " danger" : ""}`} disabled={!enabled} role="menuitem"
      onClick={() => { onClose(); item.action(); }}>
      <span className="menu-check">{item.checked ? "✓" : ""}</span>
      <span className="menu-label">{item.label}</span>
      {item.shortcut && <span className="menu-shortcut">{item.shortcut}</span>}
    </button>
  );
}

/** Converts editor context-menu items to menu entries. */
export const fromContextItems = (items: ContextMenuItem[]): MenuEntry[] =>
  items.map((i) => (i === "-" ? "-" : { label: i.label, action: i.action, enabled: i.enabled, danger: i.danger }));

/** A button that opens a menu; `onPrimary` makes a plain click act instead (the menu then opens from the arrow). */
export function MenuButton({ label, items, title, onPrimary, className = "", disabled, ariaLabel }: {
  label: ReactNode; items: () => MenuEntry[]; title?: string; onPrimary?: () => void; className?: string; disabled?: boolean; ariaLabel?: string;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const openMenu = () => {
    const r = ref.current!.getBoundingClientRect();
    setMenu({ x: r.left, y: r.bottom + 2 });
  };
  return (
    <div className={`menu-button ${className}`} ref={ref} title={title}>
      <button className="tool" disabled={disabled} aria-label={ariaLabel} onClick={() => (onPrimary ? onPrimary() : openMenu())}>{label}</button>
      {onPrimary && <button className="tool menu-arrow" disabled={disabled} onClick={openMenu} aria-label="More">▾</button>}
      {menu && <PopupMenu items={items()} x={menu.x} y={menu.y} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** Context-menu state for a component. */
export function useContextMenu() {
  const [menu, setMenu] = useState<{ items: MenuEntry[]; x: number; y: number } | null>(null);
  const element = menu ? <PopupMenu items={menu.items} x={menu.x} y={menu.y} onClose={() => setMenu(null)} /> : null;
  return { show: (items: MenuEntry[], x: number, y: number) => setMenu({ items, x, y }), element };
}

/** Line icons (stroke follows the text colour). */
export function Icon({ name, size = 15 }: { name: keyof typeof icons; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

const icons = {
  edit: <><path d="M3 13h3l7-7-3-3-7 7z" /><path d="M9 4l3 3" /></>,
  split: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M8 3v10" /></>,
  unified: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M2 8h12" /></>,
  folder: <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3H6l1.5 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z" />,
  clear: <><circle cx="8" cy="8" r="6" /><path d="M6 6l4 4M10 6l-4 4" /></>,
  more: <><circle cx="8" cy="8" r="6" /><path d="M5.5 8h.01M8 8h.01M10.5 8h.01" strokeWidth="2" /></>,
  swap: <><path d="M3 5.5h10l-2.5-2.5M13 10.5H3l2.5 2.5" /></>,
  up: <path d="M4 10l4-4 4 4" />,
  down: <path d="M4 6l4 4 4-4" />,
  search: <><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></>,
  chart: <><path d="M2 14h12" /><path d="M4 11V7M7.5 11V4M11 11V8.5" /></>,
  sparkles: <><path d="M6 2.5l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM11.5 9l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6z" /></>,
  wand: <><path d="M3 13l7-7M9 3.5l.5 1.5 1.5.5-1.5.5L9 7.5 8.5 6 7 5.5l1.5-.5zM12.5 7l.3.9.9.3-.9.3-.3.9-.3-.9-.9-.3.9-.3z" /></>,
  filter: <><path d="M2.5 4h11M4.5 8h7M6.5 12h3" /></>,
  sessions: <><path d="M8 2l6 3-6 3-6-3z" /><path d="M2 8l6 3 6-3M2 11l6 3 6-3" /></>,
  plus: <path d="M8 3v10M3 8h10" />,
  close: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  doc: <><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3" /></>,
  check: <><circle cx="8" cy="8" r="6" /><path d="M5.5 8.2l1.8 1.8 3.2-3.6" /></>,
  link: <><path d="M6.5 9.5l3-3" /><path d="M7 5l1.2-1.2a2.5 2.5 0 0 1 3.5 3.5L10.5 8.5M9 11l-1.2 1.2a2.5 2.5 0 0 1-3.5-3.5L5.5 7.5" /></>,
  comment: <path d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" />,
  highlighter: <><path d="M4 12l1.5-4L11 2.5l2.5 2.5L8 10.5z" /><path d="M3 14h5" /></>,
  eyeSlash: <><path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z" /><path d="M3 13L13 3" /></>,
  arrowRight: <path d="M3 8h10M9.5 4.5L13 8l-3.5 3.5" />,
  gear: <><circle cx="8" cy="8" r="2" /><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6L5 5M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4" /></>,
  history: <><path d="M2.5 8a5.5 5.5 0 1 0 1.6-3.9" /><path d="M2.5 2.5v2.5H5M8 5v3l2 1.5" /></>,
};

/** Shortens long text for labels. */
export const snippet = (text: string, max = 48) => {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > max ? t.slice(0, max - 2) + "…" : t;
};
