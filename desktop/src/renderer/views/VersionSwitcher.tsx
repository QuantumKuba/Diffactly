// "‹ V2 of 3 ›": steps through the versions of an AI answer, with a menu listing
// them all. Used by inline suggestions and the AI sheet. Port of VersionSwitcher.swift.
import { MenuButton, type MenuEntry } from "./ui";

export function VersionSwitcher({ current, count, isWriting = false, isDisabled = false, noneTitle, select, entries }: {
  /** The number on show (1 for V1); undefined when what's on show isn't one of them. */
  current?: number;
  count: number;
  /** The newest version is being written while an earlier one is on show. */
  isWriting?: boolean;
  isDisabled?: boolean;
  /** The title when nothing numbered is on show ("Keep V2 wording", say). */
  noneTitle?: string;
  select(number: number): void;
  entries(): MenuEntry[];
}) {
  const title = current !== undefined ? `V${current} of ${count}` : noneTitle ?? (count === 0 ? "Results" : `${count} Version${count === 1 ? "" : "s"}`);
  // From nothing on show, back goes to the newest and forward to V1.
  const step = (delta: number) => {
    const n = (current ?? (delta < 0 ? count + 1 : 0)) + delta;
    if (n >= 1 && n <= Math.max(count, 1)) select(n);
  };
  return (
    <span className="version-switcher">
      {count > 1 && <button type="button" className="icon-button" disabled={isDisabled || current === 1} title="Previous version" aria-label="Previous Version" onClick={() => step(-1)}>‹</button>}
      <MenuButton className="borderless" label={<span className="numeric">{title}</span>} disabled={isDisabled} items={entries}
        title="Each time the AI answers again it adds a version. Pick the one to show and use." />
      {count > 1 && <button type="button" className="icon-button" disabled={isDisabled || current === count} title="Next version" aria-label="Next Version" onClick={() => step(1)}>›</button>}
      {isWriting && <span className="spinner" title={`V${count} is being written`} />}
    </span>
  );
}

export const VersionTitle = {
  /** " · 2 parts rewritten", for a version with rewritten parts. */
  parts: (count: number) => (count === 0 ? "" : ` · ${count} part${count === 1 ? "" : "s"} rewritten`),
  /** "V2 · 10:42 · Humanize · Moderate · gpt-5", for a version menu. */
  entry: (number: number, date: number, label: string) => `V${number} · ${shortTime(date)}${label ? ` · ${label}` : ""}`,
};

export const shortTime = (date: number) => new Date(date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
