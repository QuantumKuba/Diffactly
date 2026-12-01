// The card on a passage an AI rewrite was accepted into: every text it has had
// (the original first), a preview of any of them, and putting one back.
// Switching is one undoable edit and keeps the whole history, so it's safe to
// try each in place. Port of RewriteHistoryCard.swift.
import { useState } from "react";
import { useModel } from "../lib/observable";
import { shortcut } from "../lib/platform";
import type { DiffDocument } from "../model/DiffDocument";
import { suggestionsOf } from "../model/AISuggestion";
import { acceptedRewritesOf, currentIndexOf, latestOf, originalOf, stateOf, textsOf, type AcceptedRewrite } from "../model/RewriteHistory";
import { useInlineChanges, type InlineChange } from "./SuggestionText";
import { Icon } from "./ui";

const isToday = (d: Date) => d.toDateString() === new Date().toDateString();
export const shortDateTime = (ms: number) => {
  const d = new Date(ms);
  return isToday(d) ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
};

const stepName = (index: number, r: AcceptedRewrite) => (index === 0 ? "Original" : r.steps.length === 1 ? "Rewrite" : `Rewrite ${index}`);

/** `to` with what it drops from `from` struck out and what it adds tinted. */
export function ChangesText({ changes, fallback }: { changes?: InlineChange[]; fallback: string }) {
  if (!changes) return <>{fallback.trim()}</>;
  return <>{changes.map((c, i) => <span key={i} className={c.kind === "equal" ? undefined : `sg-${c.kind}`}>{c.text}</span>)}</>;
}

export function RewriteHistoryCard({ doc, id }: { doc: DiffDocument; id: string }) {
  useModel(suggestionsOf(doc));
  const history = acceptedRewritesOf(doc);
  const record = history.record(id);
  /** The step being looked at (index into `texts`); undefined for the text now. */
  const [preview, setPreview] = useState<number>();
  const texts = record ? textsOf(record) : [];
  const target = preview !== undefined && preview < texts.length ? preview : undefined;
  const showsOther = !!record && target !== undefined && texts[target] !== record.text;
  const state = record ? stateOf(record) : { kind: "applied" as const };
  const from = !record ? "" : showsOther || state.kind === "reverted" ? record.text : originalOf(record);
  const to = !record ? "" : showsOther ? texts[target!] : state.kind === "reverted" ? latestOf(record) : record.text;
  const changes = useInlineChanges(from, to, !!record);
  if (!record) return <div className="secondary" style={{ padding: 4 }}>This history is gone.</div>;

  const last = record.steps[record.steps.length - 1];
  const status = state.kind === "applied" ? `Accepted ${last ? shortDateTime(last.date) : ""}${last?.label ? ` · ${last.label}` : ""}`
    : state.kind === "reverted" ? "Showing the original"
    : state.kind === "step" ? `Showing ${stepName(state.index, record)}` : "Edited since it was accepted";
  const caption = showsOther ? `What switching to ${stepName(target!, record)} would change`
    // Back on the original: show what the rewrite would bring back.
    : state.kind === "reverted" ? "What using the rewrite again would change" : "What the AI changed";
  const current = currentIndexOf(record);
  const use = (index: number) => { void history.showStep(index, record.id); setPreview(undefined); };

  return (
    <div className="suggestion-card-body history-card" onKeyDown={(e) => {
      if (e.key === "Enter" && showsOther && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); use(target!); }
    }}>
      <div className="suggestion-header">
        <span className="suggestion-icon"><Icon name="history" size={14} /></span>
        <div className="grow">
          <b>AI rewrite history</b>
          <div className="caption nowrap ellipsis">{status}</div>
        </div>
      </div>
      {/* One row per text the passage has had; the one in the text is ticked, clicking one previews it below. */}
      <div className="history-steps">
        {texts.map((t, index) => {
          const isCurrent = current === index && t === record.text;
          const step = index > 0 ? record.steps[index - 1] : undefined;
          return (
            <button key={index} type="button" className={`history-step${target === index ? " previewed" : ""}`} onClick={() => setPreview(target === index ? undefined : index)}
              title={isCurrent ? "This is what the passage says now" : "Preview this text against the passage as it reads now"}>
              <span className={isCurrent ? "suggestion-icon" : "tertiary"}>{isCurrent ? "●" : "○"}</span>
              <span className={isCurrent ? "strong" : undefined}>{stepName(index, record)}</span>
              {step && <span className="caption nowrap ellipsis grow">{[shortDateTime(step.date), step.label].filter(Boolean).join(" · ")}</span>}
              {!step && <span className="grow" />}
              {isCurrent && <span className="caption">In the text</span>}
            </button>
          );
        })}
      </div>
      <div className="stack">
        <span className="caption">{caption}</span>
        <div className="suggestion-text history-text"><ChangesText changes={changes} fallback={to} /></div>
      </div>
      {state.kind === "edited" && (
        <p className="caption"><Icon name="edit" size={11} /> You edited this passage after accepting. Switching puts in the text you pick, without those edits ({shortcut("⌘Z")} brings them back).</p>
      )}
      <hr />
      <div className="row-flex">
        <button type="button" onClick={() => history.forget(record.id)} title="Stop keeping this passage’s history; the text stays as it is">Forget</button>
        {last?.suggestion && state.kind === "applied" && (
          <button type="button" onClick={() => void history.reopen(record.id)}
            title="Put back the text from before the last rewrite and open its suggestion again, with every version and rewritten part, to pick again">Reopen Versions</button>
        )}
        <span className="spacer" />
        {showsOther ? (
          <button type="button" className="primary" onClick={() => use(target!)}
            title={`Put this text into the passage (${shortcut("⌘Z")} in the editor undoes it). The history keeps every step.`}>
            {target === 0 ? "Revert to Original" : `Use ${stepName(target!, record)}`}
          </button>
        ) : state.kind !== "reverted" ? (
          <button type="button" onClick={() => void history.revert(record.id)}
            title={`Put back what the passage said before any AI rewrite (${shortcut("⌘Z")} in the editor undoes it)`}>Revert to Original</button>
        ) : texts.length > 1 && (
          <button type="button" className="primary" onClick={() => use(texts.length - 1)} title="Put the accepted rewrite back">Use Rewrite Again</button>
        )}
      </div>
    </div>
  );
}
