// The bar under the comparison: change counts, similarity, word totals, position.
import { useLayoutEffect, useRef, useState } from "react";
import { additions, removals } from "../lib/engine";
import { plural } from "../lib/counts";
import { statusItems } from "../app/extensions";
import type { Tab } from "../app/WindowModel";
import { Icon } from "./ui";

type Detail = "full" | "compact" | "minimal";

export function StatusBar({ tab }: { tab: Tab }) {
  const doc = tab.doc;
  const ref = useRef<HTMLDivElement>(null);
  const [detail, setDetail] = useState<Detail>("full");
  // Pick the richest layout that fits, like SwiftUI's ViewThatFits. The content
  // differs per layout, so only the one on screen can be measured: a layout that
  // overflowed is retried only with more room or once the document changed
  // (otherwise a bar right at the edge flips between layouts forever).
  const tooWide = useRef<{ version: number; at: Partial<Record<Detail, number>> }>({ version: -1, at: {} });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const order: Detail[] = ["full", "compact", "minimal"];
    if (tooWide.current.version !== doc.getVersion()) tooWide.current = { version: doc.getVersion(), at: {} };
    const fit = () => {
      const width = el.clientWidth, i = order.indexOf(detail);
      if (el.scrollWidth > width + 1) {
        tooWide.current.at[detail] = width;
        if (i < order.length - 1) setDetail(order[i + 1]);
      } else if (i > 0 && width > (tooWide.current.at[order[i - 1]] ?? -1)) {
        setDetail(order[i - 1]);
      }
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  });
  const s = doc.result.stats;
  const left = doc.leftCounts, right = doc.rightCounts;
  const delta = right.words - left.words;
  const total = doc.result.hunks.length;
  const position = doc.currentHunk !== undefined ? `Change ${doc.currentHunk + 1} of ${total}` : `${total} change${total === 1 ? "" : "s"}`;
  const sel = doc.selection;
  return (
    <div className="status-bar" ref={ref} data-detail={detail}>
      {doc.isIdentical ? (
        <span className="secondary"><Icon name="check" size={13} /> {!doc.leftText && !doc.rightText ? "Nothing to compare" : "Identical"}</span>
      ) : (
        <>
          <span className="chip"><b className="removed">−{removals(s)}</b> removals</span>
          <span className="chip"><b className="added">+{additions(s)}</b> additions</span>
          {s.movedLines > 0 && <span className="chip"><b className="moved">⇄ {s.movedLines}</b> moved</span>}
          {detail !== "minimal" && <span className="secondary">{Math.floor(s.similarity * 100)}% similar</span>}
        </>
      )}
      {detail !== "minimal" && doc.result.rows.some((r) => r.hasIgnoredDifferences) && (
        <span className="tertiary"><Icon name="eyeSlash" size={13} /> Ignored differences hidden</span>
      )}
      <span className="spacer" />
      {statusItems.map((Item, i) => <Item key={i} tab={tab} compact={detail === "minimal"} />)}
      {doc.isComputing && <span className="spinner" aria-label="Comparing" />}
      {sel && (
        <span className="accent" title={`Selected in ${doc.title(sel.side).toLowerCase()} text: ${plural(sel.counts.words, "word")}, ${plural(sel.counts.characters, "character")}, ${plural(sel.counts.lines, "line")}`}>
          {detail === "full" ? `${plural(sel.counts.words, "word")}, ${plural(sel.counts.characters, "char")} selected` : `${plural(sel.counts.words, "word")} selected`}
        </span>
      )}
      <span title={`${doc.title("left")}: ${plural(left.words, "word")}, ${plural(left.characters, "character")}, ${plural(left.lines, "line")}\n${doc.title("right")}: ${plural(right.words, "word")}, ${plural(right.characters, "character")}, ${plural(right.lines, "line")}`}>
        {detail === "full" ? (
          <><span className="secondary">{doc.title("left")}</span> {left.words.toLocaleString()} <span className="tertiary">·</span> <span className="secondary">{doc.title("right")}</span> {right.words.toLocaleString()} <span className="secondary">words</span></>
        ) : (
          <>{right.words.toLocaleString()} <span className="secondary">{right.words === 1 ? "word" : "words"}</span></>
        )}
        {delta !== 0 && detail !== "minimal" && <span className={delta > 0 ? "added" : "removed"}> ({delta > 0 ? "+" : "−"}{Math.abs(delta).toLocaleString()})</span>}
      </span>
      {detail !== "minimal" && doc.hasChanges && <span className="secondary">{position}</span>}
      {detail === "full" && <span className="tertiary">{doc.options.level[0].toUpperCase() + doc.options.level.slice(1)}</span>}
    </div>
  );
}
