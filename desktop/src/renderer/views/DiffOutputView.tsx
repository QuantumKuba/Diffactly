// Read-only, aligned comparison: side by side (with ribbons for moves,
// split/merge relations and user links) or unified. Port of DiffOutputView.swift.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DiffDocument, Mode, Side } from "../model/DiffDocument";
import { additions, removals, type DiffRow, type DiffSegment, type Lines, type UnifiedLine } from "../lib/engine";
import { useModel } from "../lib/observable";
import { scrollBehavior } from "../lib/platform";
import { EditableTitle } from "./EditableTitle";
import { Icon } from "./ui";
import type { SearchMatch } from "../model/SearchModel";

const CONTEXT = 3;

type Item =
  | { id: string; kind: "split"; left?: DiffRow; right?: DiffRow; rowIDs: number[] }
  | { id: string; kind: "unified"; line: UnifiedLine; rowIDs: number[] }
  | { id: string; kind: "fold"; fold: number; count: number; rowIDs: number[] };

type Link = { id: string; type: "move" | "relation" | "user"; left: Lines; right: Lines };

/** Unchanged/modified rows pair with themselves; runs of removed and added rows sit side by side. */
export function zipRows(rows: DiffRow[]): [DiffRow | undefined, DiffRow | undefined][] {
  const out: [DiffRow | undefined, DiffRow | undefined][] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind === "unchanged" || rows[i].kind === "modified") { out.push([rows[i], rows[i]]); i++; continue; }
    const lefts: DiffRow[] = [], rights: DiffRow[] = [];
    while (i < rows.length && (rows[i].kind === "removed" || rows[i].kind === "added")) {
      (rows[i].kind === "removed" ? lefts : rights).push(rows[i]);
      i++;
    }
    for (let k = 0; k < Math.max(lefts.length, rights.length); k++) out.push([lefts[k], rights[k]]);
  }
  return out;
}

function buildItems(doc: DiffDocument, layout: Mode): { items: Item[]; rowToItem: Map<number, string>; rowToFold: Map<number, number> } {
  const result = doc.result;
  let raw: Item[];
  if (layout === "unified") {
    raw = (doc.analysis?.unified ?? []).map((line) => ({
      id: `u${line.rowID}${line.kind === "added" ? "+" : line.kind === "removed" ? "-" : "="}`, kind: "unified", line, rowIDs: [line.rowID],
    }));
  } else {
    raw = zipRows(result.rows).map(([l, r]) => ({
      id: `s${l?.id ?? -1}_${r?.id ?? -1}`, kind: "split", left: l, right: r, rowIDs: [l?.id, r?.id].filter((x): x is number => x !== undefined),
    }));
  }
  const isChange = (it: Item) =>
    it.kind === "split" ? !it.left || !it.right || it.left.kind !== "unchanged" || it.right.kind !== "unchanged"
      : it.kind === "unified" ? it.line.kind !== "context" : false;

  const items: Item[] = [];
  const rowToFold = new Map<number, number>();
  if (doc.collapseUnchanged) {
    const keep = raw.map(() => false);
    raw.forEach((it, i) => { if (isChange(it)) for (let k = Math.max(0, i - CONTEXT); k <= Math.min(raw.length - 1, i + CONTEXT); k++) keep[k] = true; });
    let i = 0;
    while (i < raw.length) {
      if (keep[i]) { items.push(raw[i++]); continue; }
      const start = i;
      while (i < raw.length && !keep[i]) i++;
      if (doc.expandedFolds.has(start)) items.push(...raw.slice(start, i));
      else {
        for (let k = start; k < i; k++) for (const r of raw[k].rowIDs) rowToFold.set(r, start);
        items.push({ id: `f${start}`, kind: "fold", fold: start, count: i - start, rowIDs: [] });
      }
    }
  } else items.push(...raw);
  const rowToItem = new Map<number, string>();
  for (const it of items) for (const r of it.rowIDs) if (!rowToItem.has(r)) rowToItem.set(r, it.id);
  return { items, rowToItem, rowToFold };
}

export function DiffOutputView({ doc, layout }: { doc: DiffDocument; layout: Mode }) {
  useModel(doc);
  const { items, rowToItem, rowToFold } = useMemo(() => buildItems(doc, layout), [doc.result, doc.analysis, layout, doc.collapseUnchanged, doc.expandedFolds.size]);
  const scroller = useRef<HTMLDivElement>(null);

  const userLinks = doc.userLinkLines?.() ?? [];
  const userKey = JSON.stringify(userLinks);
  const links: Link[] = useMemo(() => {
    if (layout !== "split") return [];
    return [
      ...doc.result.moves.map((m): Link => ({ id: `m${m.id}`, type: "move", left: m.from, right: m.to })),
      ...doc.result.relations.map((r): Link => ({ id: `r${r.id}`, type: "relation", left: [r.left, r.left], right: [r.right, r.right] })),
      ...userLinks.map((l): Link => ({ ...l, type: "user" })),
    ];
  }, [doc.result, layout, userKey]);
  const linked = useMemo(() => {
    const s = new Set<string>();
    for (const l of links) {
      for (let n = l.left[0]; n <= l.left[1]; n++) s.add(`left:${n}`);
      for (let n = l.right[0]; n <= l.right[1]; n++) s.add(`right:${n}`);
    }
    return s;
  }, [links]);

  const scrollToRow = (rowID: number) => {
    const id = rowToItem.get(rowID);
    const el = id ? scroller.current?.querySelector(`[data-item="${CSS.escape(id)}"]`) : null;
    el?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    return !!el;
  };

  useEffect(() => { if (doc.focusRequest) scrollToRow(doc.focusRequest.rowID); }, [doc.focusRequest?.id]);
  useEffect(() => {
    const m = doc.search.currentMatch;
    if (m?.rowID === undefined) return;
    if (!scrollToRow(m.rowID)) {
      const fold = rowToFold.get(m.rowID);
      if (fold !== undefined) { doc.expandedFolds.add(fold); doc.changed(); setTimeout(() => scrollToRow(m.rowID!), 50); }
    }
  }, [doc.search.scrollKey]);

  const current = doc.currentHunk !== undefined ? doc.result.hunks[doc.currentHunk]?.rowRange : undefined;
  const isCurrent = (it: Item) => !!current && it.rowIDs.some((r) => r >= current[0] && r < current[1]);
  const gutter = `${String(Math.max(doc.result.stats.leftLineCount, doc.result.stats.rightLineCount, 1)).length + 1}ch`;

  return (
    <div className={`output ${layout} ${doc.wrapLines ? "wrap" : "nowrap"}`} style={{ ["--gutter" as string]: gutter }}>
      <OutputHeader doc={doc} layout={layout} />
      {doc.isIdentical ? <IdenticalView doc={doc} /> : (
        <div className="output-scroll" ref={scroller}>
          <div className="output-rows">
            {items.map((it) =>
              it.kind === "fold" ? (
                <button key={it.id} data-item={it.id} className="fold-row" onClick={() => { doc.expandedFolds.add(it.fold); doc.changed(); }}>
                  <span>⇕ {it.count} unchanged line{it.count === 1 ? "" : "s"}</span><span className="fold-show">Show</span>
                </button>
              ) : it.kind === "split" ? (
                <SplitRow key={it.id} id={it.id} doc={doc} left={it.left} right={it.right} current={isCurrent(it)} lane={links.length > 0} linked={linked} />
              ) : (
                <UnifiedRow key={it.id} id={it.id} doc={doc} line={it.line} current={isCurrent(it)} />
              ),
            )}
            {layout === "split" && links.length > 0 && <Ribbons links={links} scroller={scroller} />}
          </div>
        </div>
      )}
    </div>
  );
}

function OutputHeader({ doc, layout }: { doc: DiffDocument; layout: Mode }) {
  const label = (side: Side) => (
    <span className="file-label">
      <EditableTitle doc={doc} side={side} />
      {doc.name(side) && <span className="file-name">{doc.name(side)}</span>}
    </span>
  );
  const r = removals(doc.result.stats), a = additions(doc.result.stats);
  const rem = <span className="count removed">−{r} removal{r === 1 ? "" : "s"}</span>;
  const add = <span className="count added">+{a} addition{a === 1 ? "" : "s"}</span>;
  return layout === "split" ? (
    <div className="pane-header two">
      <div onMouseDown={() => (doc.activeSide = "left")}>{label("left")}<span className="spacer" />{rem}</div>
      <div onMouseDown={() => (doc.activeSide = "right")}>{label("right")}<span className="spacer" />{add}</div>
    </div>
  ) : (
    <div className="pane-header">{label("left")}<span className="dim"><Icon name="arrowRight" size={12} /></span>{label("right")}<span className="spacer" />{rem}{add}</div>
  );
}

/** A line's segments with changed ones emphasised and search matches marked. */
function LineText({ segments, emphasis, matches, currentID }: { segments: DiffSegment[]; emphasis?: string; matches: SearchMatch[]; currentID?: string }) {
  if (!matches.length) {
    return <>{segments.map((s, i) => (s.isChanged && emphasis ? <span key={i} className={emphasis}>{s.text}</span> : s.text))}{segments.every((s) => !s.text) ? " " : null}</>;
  }
  // Split segments at match boundaries.
  const pieces: ReactNode[] = [];
  let offset = 0, k = 0;
  for (const s of segments) {
    let pos = 0;
    while (pos < s.text.length) {
      const abs = offset + pos;
      const m = matches.find((m) => abs >= m.lineRange.location && abs < m.lineRange.location + m.lineRange.length);
      const nextBoundary = Math.min(
        s.text.length,
        ...matches.flatMap((m) => [m.lineRange.location - offset, m.lineRange.location + m.lineRange.length - offset]).filter((b) => b > pos),
      );
      const text = s.text.slice(pos, nextBoundary);
      const cls = [s.isChanged && emphasis ? emphasis : "", m ? (m.id === currentID ? "search-current" : "search-match") : ""].filter(Boolean).join(" ");
      pieces.push(cls ? <span key={k++} className={cls}>{text}</span> : text);
      pos = nextBoundary;
    }
    offset += s.text.length;
  }
  return <>{pieces}</>;
}

function MoveBadge({ doc, row, side }: { doc: DiffDocument; row: DiffRow; side: Side }) {
  const move = doc.result.moves.find((m) => m.id === row.moveID);
  if (!move) return null;
  const first = side === "left" ? row.left?.number === move.from[0] : row.right?.number === move.to[0];
  if (!first) return null;
  const target = side === "left" ? move.to : move.from;
  return (
    <button className="badge moved" title={move.similarity < 1 ? `Moved and edited (${Math.round(move.similarity * 100)}% similar)` : "Moved block. Click to jump to its other location"}
      onClick={() => doc.focusMove(move, side === "left" ? "right" : "left")}>
      ⇄ {side === "left" ? `moved to ${target[0]}` : `moved from ${target[0]}`}
    </button>
  );
}

function RelationBadges({ doc, n, side }: { doc: DiffDocument; n: number; side: Side }) {
  return (
    <>
      {doc.result.relations.filter((r) => (side === "left" ? r.left : r.right) === n).map((r) => {
        const target = side === "left" ? r.right : r.left;
        return (
          <button key={r.id} className="badge related"
            title={`Shares content with ${side === "left" ? "changed" : "original"} line ${target} (${Math.round(r.similarity * 100)}% similar), part of a split or merge. Click to jump there.`}
            onClick={() => doc.focusLines([target, target], side === "left" ? "right" : "left")}>
            {side === "left" ? `↗ also in ${target}` : `↘ also from ${target}`}
          </button>
        );
      })}
    </>
  );
}

function SplitRow({ id, doc, left, right, current, lane, linked }: {
  id: string; doc: DiffDocument; left?: DiffRow; right?: DiffRow; current: boolean; lane: boolean; linked: Set<string>;
}) {
  const cell = (row: DiffRow | undefined, side: Side) => {
    const line = side === "left" ? row?.left : row?.right;
    const moved = row?.moveID !== undefined;
    const tint = !row || !line ? "filler" : moved ? "tint-moved" : row.kind === "unchanged" ? "" : side === "left" ? "tint-removed" : "tint-added";
    const emphasis = row && (row.kind === "modified" || moved) ? (moved ? "emph-moved" : side === "left" ? "emph-removed" : "emph-added") : undefined;
    const matches = doc.search.isPresented && line ? doc.search.matchesFor(side, line.number) : [];
    const end = line && linked.has(`${side}:${line.number}`) ? `${side}:${line.number}` : undefined;
    return (
      <div className={`cell ${tint}`} data-end={end} onMouseDown={() => (doc.activeSide = side)}>
        <span className="ln">{line?.number ?? ""}</span>
        {line && <span className="code"><LineText segments={line.segments} emphasis={emphasis} matches={matches} currentID={doc.search.currentMatch?.id} /></span>}
        {line && row && moved && <MoveBadge doc={doc} row={row} side={side} />}
        {line && <RelationBadges doc={doc} n={line.number} side={side} />}
      </div>
    );
  };
  return (
    <div className={`row split-row${current ? " current" : ""}`} data-item={id}>
      {cell(left, "left")}
      <div className={lane ? "lane" : "divider"} />
      {cell(right, "right")}
    </div>
  );
}

function UnifiedRow({ id, doc, line, current }: { id: string; doc: DiffDocument; line: UnifiedLine; current: boolean }) {
  const side: Side = line.kind === "added" ? "right" : "left";
  const row = doc.result.rows[line.rowID];
  const moved = line.moveID !== null && line.moveID !== undefined;
  const dl = side === "left" ? row?.left : row?.right;
  const emphasis = row && (row.kind === "modified" || moved) && line.kind !== "context" ? (moved ? "emph-moved" : side === "left" ? "emph-removed" : "emph-added") : undefined;
  const n = side === "left" ? line.leftNumber : line.rightNumber;
  const matches = doc.search.isPresented && n ? doc.search.matchesFor(side, n) : [];
  const tint = line.kind === "context" ? "" : moved ? "tint-moved" : side === "left" ? "tint-removed" : "tint-added";
  return (
    <div className={`row unified-row ${tint}${current ? " current" : ""}`} data-item={id}>
      <span className="ln">{line.leftNumber ?? ""}</span>
      <span className="ln">{line.rightNumber ?? ""}</span>
      <span className={`sign ${line.kind}`}>{line.kind === "removed" ? "−" : line.kind === "added" ? "+" : " "}</span>
      <span className="code">{dl && <LineText segments={dl.segments} emphasis={emphasis} matches={matches} currentID={doc.search.currentMatch?.id} />}</span>
      {row && moved && <MoveBadge doc={doc} row={row} side={side} />}
      {line.kind !== "context" && n && <RelationBadges doc={doc} n={n} side={side} />}
    </div>
  );
}

/** Bands across the centre lane joining a block to where it went. */
function Ribbons({ links, scroller }: { links: Link[]; scroller: React.RefObject<HTMLDivElement | null> }) {
  const [paths, setPaths] = useState<{ id: string; d: string; edge: string; type: Link["type"] }[]>([]);
  const [box, setBox] = useState({ x0: 0, x1: 0, h: 0 });
  const raf = useRef(0);
  const svg = useRef<SVGSVGElement>(null);

  useLayoutEffect(() => {
    // The scroller's ref isn't attached yet when this (child) effect first runs.
    const root = scroller.current ?? svg.current?.closest<HTMLDivElement>(".output-scroll");
    if (!root) return;
    const measure = () => {
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => {
        const rows = root.querySelector(".output-rows") as HTMLElement | null;
        const lane = root.querySelector(".lane") as HTMLElement | null;
        if (!rows || !lane) return;
        const origin = rows.getBoundingClientRect();
        const l = lane.getBoundingClientRect();
        const x0 = l.left - origin.left, x1 = l.right - origin.left;
        const ends = new Map<string, { top: number; bottom: number }>();
        for (const el of rows.querySelectorAll<HTMLElement>("[data-end]")) {
          const r = el.getBoundingClientRect();
          ends.set(el.dataset.end!, { top: r.top - origin.top, bottom: r.bottom - origin.top });
        }
        const span = (side: Side, lines: Lines) => {
          let top = Infinity, bottom = -Infinity;
          for (let n = lines[0]; n <= lines[1]; n++) {
            const e = ends.get(`${side}:${n}`);
            if (e) { top = Math.min(top, e.top); bottom = Math.max(bottom, e.bottom); }
          }
          return top === Infinity ? null : [top, bottom] as const;
        };
        const out: typeof paths = [];
        for (const link of links) {
          const a = span("left", link.left), b = span("right", link.right);
          if (!a || !b) continue; // an end inside a folded region
          const mid = (x0 + x1) / 2;
          const top = `M${x0},${a[0]} C${mid},${a[0]} ${mid},${b[0]} ${x1},${b[0]}`;
          const bottom = `M${x1},${b[1]} C${mid},${b[1]} ${mid},${a[1]} ${x0},${a[1]}`;
          out.push({ id: link.id, type: link.type, d: `${top} L${x1},${b[1]} C${mid},${b[1]} ${mid},${a[1]} ${x0},${a[1]} Z`, edge: `${top} ${bottom}` });
        }
        setBox({ x0, x1, h: rows.scrollHeight });
        setPaths(out);
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); };
  }, [links, scroller]);

  return (
    <svg ref={svg} className="ribbons" style={{ left: 0, top: 0, height: box.h }} width="100%" height={box.h}>
      {paths.map((p) => (
        <g key={p.id} className={`ribbon ${p.type}`}>
          <path d={p.d} className="band" />
          <path d={p.edge} className="edge" fill="none" />
        </g>
      ))}
    </svg>
  );
}

function IdenticalView({ doc }: { doc: DiffDocument }) {
  const empty = !doc.leftText && !doc.rightText;
  const ignored = doc.result.rows.some((r) => r.hasIgnoredDifferences);
  return (
    <div className="identical">
      <div className={`identical-icon${empty ? " dim" : " ok"}`}><Icon name={empty ? "doc" : "check"} size={44} /></div>
      <h2>{empty ? "Nothing to compare yet" : "The two texts are identical"}</h2>
      <p className="secondary">{empty ? "Paste or open text in Edit mode." : ignored ? "Some differences are hidden by your ignore settings." : "There is no difference to show between these two texts."}</p>
      {!empty && <p className="secondary small">{doc.result.stats.leftLineCount} lines</p>}
      {empty && <button onClick={() => (doc.mode = "edit")}>Show Editors</button>}
    </div>
  );
}
