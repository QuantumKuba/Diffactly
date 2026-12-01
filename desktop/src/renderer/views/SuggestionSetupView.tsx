// The card for a passage waiting to be humanized: its settings, and a button
// that starts it. Nothing is sent to the model before that; Cancel (or Esc)
// drops the passage's highlight again. Also the settings form the suggestion
// card shows, and the "settings changed" banner. Port of SuggestionSetupView.swift.
import { useEffect, useState } from "react";
import { useModel } from "../lib/observable";
import { shortcut } from "../lib/platform";
import { isValid, substring } from "../lib/range";
import type { PassageMatch } from "../lib/engine";
import { other, type DiffDocument, type Side } from "../model/DiffDocument";
import { aiStore, currentCatalog } from "../model/AIStore";
import { counterpart, showsOptionsFirst, type RewriteSession } from "../model/RewriteSession";
import { secondPassModes } from "../model/RewriteRunner";
import { sourceMarks } from "../model/SourceMarks";
import { isFailed, suggestionsOf, type AISuggestion } from "../model/AISuggestion";
import { settingsChanged, startSuggestion, suggestionBlocker } from "../model/SuggestionSetup";
import type { WindowModel } from "../app/WindowModel";
import { AcademicVoiceToggle, FormRow, ModelControls, PassageBasisControl, PromptPicker, Segmented } from "./RewriteControls";
import { openSettings } from "./AISettingsView";
import { Icon } from "./ui";

/** The other side's matching part of a suggestion's passage, looked up when the card opens; `refresh` looks again. */
export function useCounterpart(s: AISuggestion, doc: DiffDocument): [PassageMatch | undefined, () => void] {
  const [match, setMatch] = useState<PassageMatch>();
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    let live = true;
    void counterpart(s.side, s.range, doc).then((m) => { if (live) setMatch(m); });
    return () => { live = false; };
  }, [s, doc, generation]);
  return [match, () => setGeneration((g) => g + 1)];
}

export function SuggestionSetupView({ suggestion, doc, session, window }: { suggestion: AISuggestion; doc: DiffDocument; session: RewriteSession; window: WindowModel }) {
  useModel(session);
  useModel(aiStore);
  const [match, refreshMatch] = useCounterpart(suggestion, doc);
  const [optionsFirst, setOptionsFirst] = useState(showsOptionsFirst.get());
  const promptName = session.resolvedPrompt().name;
  const blocker = suggestionBlocker(session);
  const text = doc.text(suggestion.side);
  // The passage no longer reads as it did when it was selected.
  const isEdited = !isValid(suggestion.range, text) || substring(text, suggestion.range) !== suggestion.original;
  const words = suggestion.original.split(/\s+/).filter(Boolean).length;
  const start = () => { if (!blocker) startSuggestion(suggestion, doc); };
  return (
    <div className="suggestion-card-body" onKeyDown={(e) => {
      if (e.key === "Enter" && !e.shiftKey && !(e.target instanceof HTMLTextAreaElement)) { e.preventDefault(); start(); }
    }}>
      <div className="suggestion-header">
        <span className="suggestion-icon"><Icon name="sparkles" size={14} /></span>
        <div className="grow">
          <b>Suggestion Settings</b>
          <div className="caption nowrap ellipsis">{words.toLocaleString()} word{words === 1 ? "" : "s"} from “{doc.title(suggestion.side)}”. Nothing is sent until you start.</div>
        </div>
      </div>
      <hr />
      <SuggestionSettingsForm session={session} doc={doc} side={suggestion.side} counterpart={match} window={window}
        onClearHighlights={() => { sourceMarks(doc).clear(other(suggestion.side)); refreshMatch(); }} />
      {isEdited && <p className="caption"><Icon name="edit" size={11} /> You edited the passage since selecting it; {promptName} uses it as it reads now.</p>}
      {blocker && (
        <p className="caption warning-line">
          ⚠︎ {blocker} <button type="button" className="link-button" onClick={() => openSettings(window)}>Open Settings…</button>
        </p>
      )}
      <hr />
      <div className="row-flex">
        <label className="check small" title={`Open these settings every time you use ${promptName} Selection (${shortcut("⌥⌘E")}) instead of starting at once. ${shortcut("⌥⇧⌘E")} always shows them.`}>
          <input type="checkbox" checked={optionsFirst} onChange={(e) => { setOptionsFirst(e.target.checked); showsOptionsFirst.set(e.target.checked); }} />
          Always show these first
        </label>
        <span className="spacer" />
        <button type="button" onClick={() => suggestionsOf(doc).reject(suggestion.id)} title="Discard and keep the passage as it is">Cancel</button>
        <button type="button" className="primary" disabled={!!blocker} onClick={start}
          title={blocker ?? `Send the passage to ${session.resolvedProvider()?.model ?? "the model"} with these settings (Return)`}>
          <Icon name="sparkles" size={12} /> {promptName}
        </button>
      </div>
    </div>
  );
}

/** The settings an inline suggestion is written with. They are the AI session's own, so a change here also shows in the AI sheet. */
export function SuggestionSettingsForm({ session, doc, side, counterpart: match, window, onClearHighlights }: {
  session: RewriteSession; doc: DiffDocument; side: Side; counterpart?: PassageMatch; window: WindowModel; onClearHighlights?: () => void;
}) {
  useModel(session);
  const strengths = currentCatalog()?.strengths ?? [];
  return (
    <div className="suggestion-settings stack">
      <PromptPicker session={session} window={window} />
      <FormRow label="Strength">
        <Segmented value={session.strength} options={strengths} onChange={(strength) => session.set({ strength })} />
      </FormRow>
      <p className="caption">{strengths.find((s) => s.id === session.strength)?.summary}</p>
      {doc.text(other(side)).trim() && (
        <PassageBasisControl session={session} title={doc.title(side)} otherTitle={doc.title(other(side))} counterpart={match} onClearHighlights={onClearHighlights} />
      )}
      <label className="check"><input type="checkbox" checked={session.avoidAITells} onChange={(e) => session.set({ avoidAITells: e.target.checked })} /> Avoid AI tells</label>
      <AcademicVoiceToggle session={session} showsCaption={false} />
      <FormRow label="Second pass">
        <select className="full" value={session.secondPass} onChange={(e) => session.set({ secondPass: e.target.value as typeof session.secondPass })}>
          {secondPassModes.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
        </select>
      </FormRow>
      <FormRow label="Extra instructions">
        <textarea className="full" rows={1} placeholder="e.g. British spelling" value={session.extraNotes} onChange={(e) => session.update({ extraNotes: e.target.value })} />
      </FormRow>
      <ModelControls session={session} />
      {session.references.hasEnabledItems && (
        <p className="caption">Also reads your reference documents and the other open tabs (manage them in the AI panel, {shortcut("⌥⌘R")}).</p>
      )}
    </div>
  );
}

/** Shown on a finished suggestion once the settings no longer match the ones it was written with, so regenerating is the obvious next step. */
export function SettingsChangedBanner({ suggestion, session, regenerate }: { suggestion: AISuggestion; session: RewriteSession; regenerate(): void }) {
  useModel(session);
  useModel(aiStore);
  const finished = suggestion.status === "ready" || isFailed(suggestion.status);
  if (!finished || !settingsChanged(session, suggestion)) return null;
  return (
    <div className="row-flex">
      <span className="caption grow">The settings changed since this was written.</span>
      <button type="button" className="primary small-button" onClick={regenerate} title="Ask again with the new settings">↻ Regenerate</button>
    </div>
  );
}
