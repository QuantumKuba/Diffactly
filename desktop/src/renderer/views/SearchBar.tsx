// The floating find bar (port of SearchBarView.swift).
import { useEffect, useRef } from "react";
import type { DiffDocument } from "../model/DiffDocument";
import type { SearchScope } from "../model/SearchModel";
import { useModel } from "../lib/observable";
import { isMac } from "../lib/platform";
import { Icon } from "./ui";

export function SearchBar({ doc }: { doc: DiffDocument }) {
  const search = useModel(doc.search);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, [search.focusKey]);
  const scopeTitle = search.scope === "both" ? "All" : doc.title(search.scope);
  const option = (label: string, tip: string, on: boolean, set: (v: boolean) => void, mono = false) => (
    <button className={`search-option${on ? " on" : ""}${mono ? " mono" : ""}`} title={tip} aria-label={tip} aria-pressed={on} onClick={() => set(!on)}>{label}</button>
  );
  return (
    <div className="search-bar" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); search.closeSearch(); } }}>
      <Icon name="search" size={13} />
      <input ref={field} className="search-field" placeholder={`Find in ${scopeTitle}…`} value={search.query}
        onChange={(e) => { search.query = e.target.value; }}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (e.shiftKey) search.findPrevious(); else search.findNext(); } }} />
      {search.query && <span className={`search-summary${search.matches.length ? "" : " none"}`}>{search.matchSummary}</span>}
      <span className="search-options">
        {option("Aa", "Match Case", search.caseSensitive, (v) => (search.caseSensitive = v))}
        {option("\\b", "Match Whole Word", search.wholeWord, (v) => (search.wholeWord = v))}
        {option(".*", "Regular Expression", search.useRegex, (v) => (search.useRegex = v), true)}
      </span>
      <span className="vsep" />
      <span className="segmented small" role="radiogroup" aria-label="Search in">
        {(["both", "left", "right"] as SearchScope[]).map((s) => (
          <button key={s} className={search.scope === s ? "on" : ""} role="radio" aria-checked={search.scope === s} onClick={() => (search.scope = s)}>{s === "both" ? "All" : doc.title(s)}</button>
        ))}
      </span>
      <span className="vsep" />
      <button className="icon-button" disabled={!search.matches.length} onClick={() => search.findPrevious()} aria-label="Previous match" title={`Previous Match (${isMac ? "⇧⌘G" : "Shift+F3"} or Shift+Enter)`}><Icon name="up" size={13} /></button>
      <button className="icon-button" disabled={!search.matches.length} onClick={() => search.findNext()} aria-label="Next match" title={`Next Match (${isMac ? "⌘G" : "F3"} or Enter)`}><Icon name="down" size={13} /></button>
      <span className="vsep" />
      <button className="icon-button" onClick={() => search.closeSearch()} title="Close (Esc)" aria-label="Close find bar"><Icon name="close" size={12} /></button>
    </div>
  );
}
