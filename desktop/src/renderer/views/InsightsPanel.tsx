// Optional side panel with graphs derived from the comparison (View ▸ Show
// Insights). Port of InsightsPanel.swift; charts are plain SVG/CSS.
import { useRef, useState, type ReactNode } from "react";
import { useModel } from "../lib/observable";
import { prefs } from "../lib/prefs";
import type { Bucket, DiffStats, InsightCategory, Lines, Slice, TellCategory, TellsReport, WordShift } from "../lib/engine";
import type { DiffDocument, Side } from "../model/DiffDocument";
import { sidePanels } from "../app/extensions";
import type { Tab } from "../app/WindowModel";
import { Icon } from "./ui";

const categories: InsightCategory[] = ["unchanged", "modified", "removed", "added", "moved"];
const color: Record<InsightCategory, string> = {
  unchanged: "var(--gray)", modified: "var(--orange)", removed: "var(--red)", added: "var(--green)", moved: "var(--purple)",
};
const title = (c: string) => c[0].toUpperCase() + c.slice(1);
const levelColor = { low: "var(--green)", some: "var(--orange)", high: "var(--red)" };
const tellTitles: Record<TellCategory, string> = {
  vocabulary: "Overused words", phrase: "Stock phrases", structure: "Formulaic structure", chatbot: "Chatbot residue",
};
const span = (r: Lines) => (r[0] === r[1] ? `${r[0]}` : `${r[0]}–${r[1]}`);
const minWidth = 260, maxWidth = 460;

function InsightsPanel({ tab }: { tab: Tab }) {
  const doc = useModel(tab.doc);
  const [width, setWidth] = useState(() => prefs.get("insightsWidth", 310));
  const drag = useRef<{ x: number; w: number }>(undefined);
  if (!doc.showInsights) return null;

  const result = doc.result;
  const analysis = doc.analysis;
  const identical = doc.isIdentical;
  const resize = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: width };
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current) setWidth(Math.max(minWidth, Math.min(maxWidth, drag.current.w + drag.current.x - e.clientX)));
  };
  const end = () => { if (drag.current) { drag.current = undefined; prefs.set("insightsWidth", width); } };

  return (
    <aside className="side-panel insights" style={{ width }} aria-label="Insights">
      <div className="panel-resizer" onPointerDown={resize} onPointerMove={move} onPointerUp={end} onPointerCancel={end} title="Drag to resize" />
      <div className="side-panel-body">
        <SimilarityCard stats={result.stats} identical={identical} />
        <StatTiles stats={result.stats} />
        <Card title="AI writing tells" subtitle="Stock words, phrases and sentence shapes models overuse">
          <AITellsSummary doc={doc} />
        </Card>
        {identical ? (
          <p className="insights-empty secondary">Charts appear once the texts differ.</p>
        ) : (
          <>
            <Card title="Composition" subtitle="Every line, by what happened to it">
              <CompositionChart slices={analysis?.composition ?? []} />
            </Card>
            <Card title="Change map" subtitle="Where the changes are · click to jump">
              <ChangeMapChart buckets={analysis?.changeMap ?? []} jump={(row) => doc.focusRow(row)} />
            </Card>
            <Card title="Word shifts" subtitle="Words used more (+) or less (−) often">
              <WordShiftChart shifts={analysis?.wordShifts ?? []} />
            </Card>
            {result.moves.length > 0 && (
              <Card title="Moved blocks">
                <div className="move-list">
                  {result.moves.map((m) => (
                    <button key={m.id} className="move-item" onClick={() => doc.focusMove(m, "left")}>
                      <span className="moved"><Icon name="swap" size={13} /></span>
                      <span className="grow">Lines {span(m.from)} → {span(m.to)}</span>
                      <span className="pill">{m.similarity < 1 ? "edited" : "exact"}</span>
                    </button>
                  ))}
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
sidePanels.push(InsightsPanel);

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <section className="insight-card">
      <h3>{title}</h3>
      {subtitle && <div className="insight-subtitle">{subtitle}</div>}
      {children}
    </section>
  );
}

function SimilarityCard({ stats, identical }: { stats: DiffStats; identical: boolean }) {
  const percent = (stats.similarity * 100).toFixed(identical ? 0 : 1);
  return (
    <section className="insight-card">
      <div className="row-flex similarity-head">
        <h3>Similarity</h3>
        <span className="spacer" />
        <span className="similarity-value">{percent}%</span>
      </div>
      <div className="similarity-bar"><div style={{ width: `max(6px, ${stats.similarity * 100}%)` }} /></div>
      <div className="insight-subtitle">{stats.leftLineCount} → {stats.rightLineCount} lines</div>
      {(stats.lineEndingsDiffer || stats.trailingNewlineDiffers) && (
        <div className="insight-subtitle">ⓘ {stats.lineEndingsDiffer ? "Line endings differ (CRLF vs LF)" : "Newline at end of file differs"}</div>
      )}
    </section>
  );
}

function StatTiles({ stats }: { stats: DiffStats }) {
  const tile = (name: string, value: number, c: InsightCategory, detail: string) => (
    <div className="stat-tile">
      <div className="insight-subtitle"><span className="dot" style={{ background: color[c] }} /> {name}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-detail">{detail}</div>
    </div>
  );
  return (
    <div className="stat-tiles">
      {tile("Added", stats.addedLines, "added", `+${stats.addedWords} words · +${stats.addedCharacters} chars`)}
      {tile("Removed", stats.removedLines, "removed", `−${stats.removedWords} words · −${stats.removedCharacters} chars`)}
      {tile("Modified", stats.modifiedLines, "modified", "edited in place")}
      {tile("Moved", stats.movedLines, "moved", "lines")}
    </div>
  );
}

function CompositionChart({ slices }: { slices: Slice[] }) {
  const visible = slices.filter((s) => s.lines > 0);
  const total = visible.reduce((n, s) => n + s.lines, 0) || 1;
  return (
    <div className="composition">
      <div className="composition-bar">
        {visible.map((s) => (
          <div key={s.category} style={{ flexGrow: s.lines / total, background: color[s.category] }} title={`${title(s.category)}: ${s.lines} line${s.lines === 1 ? "" : "s"}`} />
        ))}
      </div>
      <div className="legend">
        {categories.map((c) => <span key={c}><span className="dot" style={{ background: color[c] }} />{title(c)}</span>)}
      </div>
    </div>
  );
}

/** Stacked bars of changed lines along the comparison; a click jumps to the nearest change. */
function ChangeMapChart({ buckets, jump }: { buckets: Bucket[]; jump(row: number): void }) {
  const peak = Math.max(1, ...buckets.map((b) => b.removed + b.added + b.modified + b.moved));
  const ticks = [...new Set([0, Math.round(peak / 2), peak])];
  const n = Math.max(1, buckets.length);
  const click = (index: number) => {
    const target = buckets.slice(index).find((b) => b.firstChangedRow != null)?.firstChangedRow
      ?? buckets.slice(0, index).reverse().find((b) => b.firstChangedRow != null)?.firstChangedRow;
    if (target != null) jump(target);
  };
  return (
    <div className="change-map">
      <div className="change-map-plot">
        <div className="change-map-axis">
          {ticks.map((t) => <span key={t} style={{ bottom: `${(t / peak) * 100}%` }}>{t}</span>)}
        </div>
        <svg viewBox={`0 0 ${n} 100`} preserveAspectRatio="none" role="img" aria-label="Change map">
          {ticks.map((t) => <line key={t} x1={0} x2={n} y1={100 - t / peak * 100} y2={100 - t / peak * 100} className="grid-line" vectorEffect="non-scaling-stroke" />)}
          {buckets.map((b, i) => {
            let y = 100;
            return (
              <g key={b.id} className="bucket" onClick={() => click(i)}>
                <rect x={i} width={1} y={0} height={100} fill="transparent" />
                {(["removed", "added", "modified", "moved"] as const).filter((k) => b[k] > 0).map((k) => {
                  const height = (b[k] / peak) * 100;
                  y -= height;
                  return <rect key={k} x={i + 0.125} width={0.75} y={y} height={height} fill={color[k]} />;
                })}
              </g>
            );
          })}
        </svg>
      </div>
      <div className="row-flex stat-detail change-map-ends"><span>Start</span><span className="spacer" /><span>End</span></div>
    </div>
  );
}

function WordShiftChart({ shifts }: { shifts: WordShift[] }) {
  if (!shifts.length) return <p className="secondary small">No word frequency changes.</p>;
  const peak = Math.max(1, ...shifts.map((s) => Math.abs(s.rightCount - s.leftCount)));
  return (
    <div className="word-shifts">
      {shifts.map((s) => {
        const delta = s.rightCount - s.leftCount;
        const v = delta / peak;
        return (
          <div key={s.word} className="word-shift" title={`“${s.word}”: ${s.leftCount} → ${s.rightCount}`}>
            <span className="word">{s.word}</span>
            <span className="diverging">
              <span className="axis" />
              <span className="bar" style={{
                width: `max(2px, ${Math.abs(v) * 50}%)`, background: delta >= 0 ? "var(--green)" : "var(--red)",
                ...(delta >= 0 ? { left: "50%" } : { right: "50%" }),
              }} />
            </span>
            <span className={`delta ${delta > 0 ? "added" : "removed"}`}>{delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Per-side count of AI-writing tells with the most frequent ones, plus shortcuts into the AI sheet. */
function AITellsSummary({ doc }: { doc: DiffDocument }) {
  const showAI = (task: "rewrite" | "summary") => {
    doc.aiTask = task;
    doc.aiStartsWithSelection = false;
    doc.isShowingAI = true;
    doc.changed();
  };
  return (
    <div className="stack tells">
      <TellsRow doc={doc} side="left" report={doc.leftTells} />
      <TellsRow doc={doc} side="right" report={doc.rightTells} />
      <div className="row-flex">
        <button className="small" onClick={() => showAI("rewrite")}
          title={doc.selection ? "Open the AI panel on the selected passage" : "Open the AI panel to rewrite a whole text (select a passage in Edit mode to rewrite only that)"}>
          {doc.selection ? "Humanize Selection…" : "Humanize…"}
        </button>
        <button className="small" onClick={() => showAI("summary")}>Summarize Differences…</button>
      </div>
      <div className="stat-detail">A heuristic, not an AI detector: people use these words too.</div>
    </div>
  );
}

function TellsRow({ doc, side, report }: { doc: DiffDocument; side: Side; report: TellsReport }) {
  const byCategory = (Object.keys(tellTitles) as TellCategory[])
    .map((c) => [c, report.hits.filter((h) => h.category === c).length] as const)
    .filter(([, n]) => n > 0);
  return (
    <div className="tells-row" title={`${report.hits.length} tells in ${report.wordCount} words, ${report.emDashes} em dashes`}>
      <div className="row-flex">
        <span className="dot" style={{ background: levelColor[report.level] }} />
        <b className="tells-side">{doc.title(side)}</b>
        <span className="spacer" />
        <span className="insight-subtitle">{report.wordCount === 0 ? "empty" : `${report.hits.length} · ${report.levelTitle.toLowerCase()}`}</span>
      </div>
      {byCategory.length > 0 && (
        <div className="tells-categories">{byCategory.map(([c, n]) => <span key={c} className="pill">{tellTitles[c]} {n}</span>)}</div>
      )}
      {report.hits.length > 0 && (
        <div className="insight-subtitle tells-phrases">
          {report.topPhrases.slice(0, 6).map((p) => (p.count > 1 ? `${p.phrase} ×${p.count}` : p.phrase)).join(", ")}
        </div>
      )}
      {report.hasUniformCadence && <div className="stat-detail">Uniform cadence (CV {report.burstinessCV.toFixed(2)})</div>}
    </div>
  );
}
