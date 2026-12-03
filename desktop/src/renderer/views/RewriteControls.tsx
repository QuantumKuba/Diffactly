// Controls shared by the AI sheet and the inline suggestion card. Both edit the
// same RewriteSession settings, so a change in one shows in the other.
// Port of RewriteControls.swift.
import { useState, type ReactNode } from "react";
import { useModel } from "../lib/observable";
import { engine, errorMessage, type PassageMatch } from "../lib/engine";
import { aiStore, builtInPrompts, currentCatalog, displayName, kindInfo, thinking, withModels } from "../model/AIStore";
import type { RewriteSession } from "../model/RewriteSession";
import { shortcut } from "../lib/platform";
import { Icon, MenuButton, type MenuEntry } from "./ui";
import { openSettings } from "./AISettingsView";
import type { WindowModel } from "../app/WindowModel";

/** A labelled row of a form: the label on the left, the control on the right. */
export function FormRow({ label, children, title }: { label: ReactNode; children: ReactNode; title?: string }) {
  return <div className="form-row" title={title}><span className="form-label">{label}</span><div className="form-control">{children}</div></div>;
}

/** A segmented control for a small set of choices. */
export function Segmented<T extends string | number>({ value, options, onChange, title }: {
  value: T; options: { id: T; title: string }[]; onChange(v: T): void; title?: string;
}) {
  return (
    <div className="segmented small" role="radiogroup" title={title}>
      {options.map((o) => (
        <button key={String(o.id)} type="button" role="radio" aria-checked={o.id === value} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>{o.title}</button>
      ))}
    </div>
  );
}

/** The rewrite prompt, with a shortcut to editing prompts in Settings. */
export function PromptPicker({ session, window }: { session: RewriteSession; window: WindowModel }) {
  useModel(session);
  const store = useModel(aiStore);
  return (
    <FormRow label="Prompt">
      <div className="row-flex">
        <select className="grow" value={session.promptID} onChange={(e) => session.set({ promptID: e.target.value })}>
          <optgroup label="Built-in">{builtInPrompts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
          {store.customPrompts.length > 0 && <optgroup label="My Prompts">{store.customPrompts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
        </select>
        <button type="button" className="icon-button" title="Write your own rewriting and paraphrasing prompts in Settings → Prompts"
          onClick={() => openSettings(window, "prompts")}><Icon name="edit" /></button>
      </div>
    </FormRow>
  );
}

/** Layers the academic humanizer rules onto the chosen prompt. Always on (and locked) for the Academic Humanize prompt, which is nothing without them. */
export function AcademicVoiceToggle({ session, showsCaption = true }: { session: RewriteSession; showsCaption?: boolean }) {
  useModel(session);
  return (
    <>
      <label className="check" title="For papers, theses, rebuttals and funding proposals. Keeps the scholarly register, calibrated hedging, terms, equations and every citation; fixes over-claiming, hype and padding; matches each claim to the evidence in the text. Works with any prompt.">
        <input type="checkbox" checked={session.appliesAcademic} disabled={session.promptIsAcademic} onChange={(e) => session.set({ academicVoice: e.target.checked })} />
        Academic humanizer
      </label>
      {showsCaption && session.appliesAcademic && !session.promptIsAcademic && (
        <p className="caption">Applies the prompt in an academic voice: hedges, terms, equations and citations are kept, and claims are matched to their evidence.</p>
      )}
    </>
  );
}

/** A 0–1 slider shown left to right as "this ⟷ that", with preset buttons. */
function BlendSlider({ value, onChange, minLabel, maxLabel, presets }: {
  value: number; onChange(v: number): void; minLabel: string; maxLabel: string; presets: [number, string][];
}) {
  return (
    <div className="blend">
      <div className="row-flex">
        <span className="caption nowrap">{minLabel}</span>
        <input type="range" className="grow" min={0} max={1} step={0.05} value={value} onChange={(e) => onChange(Number(e.target.value))} />
        <span className="caption nowrap">{maxLabel}</span>
      </div>
      <div className="row-flex wrap">
        {presets.map(([v, label]) => (
          <button key={v} type="button" className={`small-button${Math.abs(value - v) < 0.01 ? " on" : ""}`} aria-pressed={Math.abs(value - v) < 0.01} onClick={() => onChange(v)}>{label}</button>
        ))}
      </div>
    </div>
  );
}

/** How a whole-text rewrite blends the two sides (1 = like the left). */
export function BlendControl({ session, leftTitle, rightTitle }: { session: RewriteSession; leftTitle: string; rightTitle: string }) {
  useModel(session);
  const w = session.leftWeight;
  const l = Math.round(w * 100);
  const description = w >= 0.9 ? `Follows ${leftTitle} and only borrows missing details from ${rightTitle}.`
    : w >= 0.65 ? `Built on ${leftTitle} (${l}%), with the best of ${rightTitle} folded in.`
    : w >= 0.35 ? `One merged text taking the clearer version of each point (${l}/${100 - l}).`
    : w >= 0.1 ? `Built on ${rightTitle} (${100 - l}%), with the best of ${leftTitle} folded in.`
    : `Follows ${rightTitle} and only borrows missing details from ${leftTitle}.`;
  return (
    <>
      {/* The slider runs from the left text to the right one; the weight is the left's share. */}
      <BlendSlider value={1 - w} onChange={(v) => session.set({ leftWeight: round(1 - v) })} minLabel={leftTitle} maxLabel={rightTitle}
        presets={[[0, `Like ${leftTitle}`], [0.5, "Even mix"], [1, `Like ${rightTitle}`]]} />
      <p className="caption">{description}</p>
    </>
  );
}

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * How a passage rewrite uses the matching part of the other side: from
 * "background only" through an even merge to "follow the other version".
 * Text the user highlighted on the other side replaces the automatic match.
 */
export function PassageBasisControl({ session, title, otherTitle, counterpart, onClearHighlights }: {
  session: RewriteSession; title: string; otherTitle: string; counterpart?: PassageMatch; onClearHighlights?: () => void;
}) {
  useModel(session);
  const [open, setOpen] = useState(false);
  const blend = (match: PassageMatch, disclosure: string) => {
    const w = session.passageWeight;
    const percent = Math.round(w * 100);
    const marked = match.isMarked;
    const otherName = marked ? `your highlights in “${otherTitle}”` : `“${otherTitle}”`;
    const otherVersion = marked ? "the highlighted text" : `“${otherTitle}”’s version`;
    const description = w >= 0.9 ? `Rewrites the selection. ${otherName[0].toUpperCase() + otherName.slice(1)} ${marked ? "are" : "is"} only checked for facts and missing details.`
      : w >= 0.65 ? `Built on the selection (${percent}%), with the best of ${otherName} folded in.`
      : w >= 0.35 ? `Merges the selection and ${otherVersion} (${percent}/${100 - percent}).`
      : w >= 0.1 ? `Built on ${otherVersion} (${100 - percent}%), with the best of the selection folded in.`
      : `Follows ${otherVersion}, fitted into ${title}.`;
    return (
      <>
        <BlendSlider value={1 - w} onChange={(v) => session.set({ passageWeight: round(1 - v) })} minLabel="Selection" maxLabel={otherTitle}
          presets={[[0, "Selection"], [0.5, "Even mix"], [1, otherTitle]]} />
        <p className="caption">{description}</p>
        <details className="caption" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
          <summary>{disclosure}</summary>
          <p className="quote clamp">{match.text}</p>
        </details>
      </>
    );
  };
  if (counterpart?.isMarked) {
    return (
      <div className="stack">
        <div className="row-flex">
          <span className="source-mark-label grow"><Icon name="highlighter" size={13} /> Using your highlights in “{otherTitle}”</span>
          {onClearHighlights && <button type="button" className="small-button" onClick={onClearHighlights}
            title={`Remove the highlights in “${otherTitle}” and go back to the automatic match`}>Clear</button>}
        </div>
        {counterpart.isIdentical
          ? <p className="caption">The highlighted text reads the same as the passage, so there’s nothing to blend.</p>
          : blend(counterpart, `Highlighted text in “${otherTitle}”`)}
        <label className="check" title="Send the whole other version too, for context. The highlighted text is used either way.">
          <input type="checkbox" checked={session.includeOtherSide} onChange={(e) => session.set({ includeOtherSide: e.target.checked })} />
          Also show the rest of “{otherTitle}” as background
        </label>
      </div>
    );
  }
  return (
    <div className="stack">
      <label className="check" title="Show the model the other side too: as background, or to blend with its version of this passage.">
        <input type="checkbox" checked={session.includeOtherSide} onChange={(e) => session.set({ includeOtherSide: e.target.checked })} />
        Use “{otherTitle}” as well
      </label>
      {session.includeOtherSide && (counterpart && !counterpart.isIdentical
        ? blend(counterpart, `Matching passage in “${otherTitle}”`)
        : <p className="caption">{!counterpart
          ? `“${otherTitle}” has no matching passage, so it’s read as background only.`
          : `This passage reads the same in “${otherTitle}”, so there’s nothing to blend; it’s read as background.`}</p>)}
      <p className="caption tertiary">To choose exactly what to take from “{otherTitle}”, select it there and choose Use as AI Source ({shortcut("⌥⌘U")}).</p>
    </div>
  );
}

/** Provider, model and thinking effort. */
export function ModelControls({ session }: { session: RewriteSession }) {
  useModel(session);
  const store = useModel(aiStore);
  const [fetching, setFetching] = useState(false);
  const [modelError, setModelError] = useState<string>();
  const provider = session.resolvedProvider();
  const efforts = provider ? kindInfo(provider.kind)?.thinkingOptions ?? [] : [];
  const fetchModels = async () => {
    if (!provider) return;
    setFetching(true);
    setModelError(undefined);
    try {
      const models = await engine.models(await store.endpoint(provider));
      store.update(withModels(store.provider(provider.id) ?? provider, models));
      if (!models.length) setModelError("The server listed no models.");
    } catch (e) {
      setModelError(errorMessage(e));
    } finally {
      setFetching(false);
    }
  };
  const modelItems = (): MenuEntry[] => [
    ...(provider?.knownModels.length ? provider.knownModels.map((m): MenuEntry => ({ label: m, checked: m === provider.model, action: () => store.update({ ...provider, model: m }) }))
      : [{ section: "No models fetched yet" } as MenuEntry]),
    "-",
    { label: "Fetch Models", action: () => void fetchModels() },
  ];
  return (
    <>
      <FormRow label="Provider">
        <select className="full" value={provider?.id ?? ""} onChange={(e) => session.set({ providerID: e.target.value })}>
          {store.providers.map((p) => <option key={p.id} value={p.id}>{displayName(p)}{kindInfo(p.kind)?.isLocal ? " (local)" : ""}</option>)}
        </select>
      </FormRow>
      {provider && (
        <>
          <FormRow label="Model">
            <div className="row-flex">
              <input className="grow" value={provider.model} placeholder="model name" onChange={(e) => store.update({ ...provider, model: e.target.value })} />
              {fetching ? <span className="spinner" /> : <MenuButton className="borderless" label={<Icon name="filter" />} title="Pick from the models this server offers" items={modelItems} />}
            </div>
          </FormRow>
          {modelError && <p className="caption removed">{modelError}</p>}
          {efforts.length > 0 && (
            <FormRow label="Thinking" title="How long a reasoning model may think before answering. Lower is much faster; Off skips thinking, which usually rewrites less thoroughly. Saved with the provider.">
              <select className="full" value={thinking(provider)} onChange={(e) => store.update({ ...provider, thinkingEffort: e.target.value as typeof efforts[number] })}>
                {efforts.map((t) => <option key={t} value={t}>{currentCatalog()?.thinking.find((x) => x.id === t)?.title ?? t}</option>)}
              </select>
            </FormRow>
          )}
        </>
      )}
    </>
  );
}

/** Custom temperature toggle and slider. */
export function TemperatureControls({ session }: { session: RewriteSession }) {
  useModel(session);
  return (
    <>
      <label className="check" title="Off leaves sampling to the model’s default. 0.7–1.0 suits rewriting; higher drifts from the meaning. Summaries are capped at 0.7.">
        <input type="checkbox" checked={session.useCustomTemperature} onChange={(e) => session.set({ useCustomTemperature: e.target.checked })} />
        Custom temperature
      </label>
      {session.useCustomTemperature && (
        <div className="row-flex">
          <input type="range" className="grow" min={0} max={1.5} step={0.05} value={session.temperature} onChange={(e) => session.set({ temperature: Number(e.target.value) })} />
          <span className="numeric" style={{ width: 36, textAlign: "right" }}>{session.temperature.toFixed(2)}</span>
        </div>
      )}
    </>
  );
}
