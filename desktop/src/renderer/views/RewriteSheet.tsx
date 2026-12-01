// The AI sheet: rewrite (humanize, paraphrase or merge) the texts, or summarize
// the main differences between them, with a cloud or local model.
// Port of RewriteSheet.swift.
import { useEffect, useState, type ReactNode } from "react";
import { useModel } from "../lib/observable";
import { native, shortcut, modKey } from "../lib/platform";
import { textCounts } from "../lib/counts";
import { engine, type Messages, type TellsReport } from "../lib/engine";
import { other, type AITask, type DiffDocument, type Side } from "../model/DiffDocument";
import { aiStore, contextLength, currentCatalog, kindInfo, listFormat } from "../model/AIStore";
import { aiTaskTitle, rewriteSession, type RewriteSession, type RewriteTarget, type Subject } from "../model/RewriteSession";
import { secondPassModes, type RewriteTruncation } from "../model/RewriteRunner";
import type { Tab, WindowModel } from "../app/WindowModel";
import { Icon, MenuButton, Sheet, type MenuEntry } from "./ui";
import { AcademicVoiceToggle, BlendControl, FormRow, ModelControls, PassageBasisControl, PromptPicker, Segmented, TemperatureControls } from "./RewriteControls";
import { ReferenceDocumentsSection } from "./ReferenceDocumentsSection";
import { VersionSwitcher, VersionTitle, shortTime } from "./VersionSwitcher";
import { openSettings } from "./AISettingsView";
import { sourceMarks } from "../model/SourceMarks";

const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: "compact" }).format(n);
const tasks: { id: AITask; title: string }[] = [{ id: "rewrite", title: aiTaskTitle("rewrite") }, { id: "summary", title: aiTaskTitle("summary") }];

/** Shown over the tab while its document asks for the AI sheet. */
export function RewriteSheetHost({ tab, window }: { tab: Tab; window: WindowModel }) {
  const doc = useModel(tab.doc);
  const session = rewriteSession(doc);
  if (!doc.isShowingAI || !session) return null;
  return <RewriteSheet tab={tab} doc={doc} session={session} window={window} />;
}

function RewriteSheet({ tab, doc, session, window }: { tab: Tab; doc: DiffDocument; session: RewriteSession; window: WindowModel }) {
  useModel(session);
  const store = useModel(aiStore);
  const [showPrompt, setShowPrompt] = useState(false);
  const running = session.isRunning;
  const dismiss = () => { doc.isShowingAI = false; doc.changed(); };
  const close = () => { session.stop(); dismiss(); };

  // ⌘↩ runs; Return stops a run (when not typing).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || window.sheet) return;
      const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
      if ((e.metaKey || e.ctrlKey) && !session.isRunning && !session.blocker(doc) && store.providers.length) { e.preventDefault(); void session.run(doc); }
      else if (session.isRunning && !typing && !e.metaKey && !e.ctrlKey) { e.preventDefault(); session.stop(); }
    };
    globalThis.addEventListener("keydown", key);
    return () => globalThis.removeEventListener("keydown", key);
  }, [session, doc, store, window.sheet]);

  return (
    <Sheet onClose={close} width="min(940px, calc(100vw - 40px))" className="ai-sheet">
      {store.providers.length === 0 ? <NoProviders window={window} /> : (
        <>
          <div className="ai-task-bar">
            <fieldset disabled={running} className="plain">
              <Segmented value={session.task} options={tasks} onChange={(task) => session.update({ task })} />
            </fieldset>
          </div>
          <div className="ai-body">
            <fieldset className="ai-controls plain" disabled={running}>
              {session.task === "rewrite" ? <RewriteControls doc={doc} session={session} window={window} /> : <SummaryControls doc={doc} session={session} />}
              <section className="form-section">
                <textarea className="full" rows={3} value={session.extraNotes} aria-label="Extra instructions"
                  placeholder={session.task === "rewrite" ? "Extra instructions, e.g. British spelling, keep under 200 words" : "Extra instructions, e.g. focus on legal or pricing changes"}
                  onChange={(e) => session.update({ extraNotes: e.target.value })} />
                <button type="button" className="link-button" onClick={() => setShowPrompt(true)}>Show Full Prompt…</button>
              </section>
              <ReferenceDocumentsSection library={session.references} openFileNames={session.openFileNames(doc)} />
              <section className="form-section">
                <h4>Model</h4>
                <ModelControls session={session} />
                <TemperatureControls session={session} />
              </section>
            </fieldset>
            <ResultPane doc={doc} session={session} />
          </div>
        </>
      )}
      <Footer tab={tab} doc={doc} session={session} close={close} dismiss={dismiss} />
      {showPrompt && <PromptPreview session={session} doc={doc} close={() => setShowPrompt(false)} />}
    </Sheet>
  );
}

// MARK: Empty state

function NoProviders({ window }: { window: WindowModel }) {
  const [status, setStatus] = useState<string>();
  const detect = async () => {
    setStatus("Looking for local servers…");
    const found = await aiStore.detectLocalServers().catch(() => []);
    setStatus(found.length
      ? `Found ${listFormat(found)}.`
      : "No local server answered on the default ports. Start LM Studio’s server, `omlx serve`, `ollama serve` or `llama-server`, or add one in Settings.");
  };
  return (
    <div className="ai-empty">
      <Icon name="sparkles" size={40} />
      <h2>Connect an AI model</h2>
      <p className="secondary">Rewrite and difference summaries work with cloud APIs (OpenAI, Anthropic, Google AI Studio, OpenRouter) and local servers (LM Studio, oMLX, Ollama, llama.cpp).</p>
      <div className="row-flex center">
        <button onClick={() => void detect()}>Detect Local Servers</button>
        <button className="primary" onClick={() => openSettings(window, "providers")}>Open AI Settings…</button>
      </div>
      {status && <p className="secondary small">{status}</p>}
    </div>
  );
}

// MARK: Controls

function RewriteControls({ doc, session, window }: { doc: DiffDocument; session: RewriteSession; window: WindowModel }) {
  const strengths = currentCatalog()?.strengths ?? [];
  const passage = session.passage;
  const targets: { id: RewriteTarget; title: string }[] = [
    { id: "left", title: doc.title("left") }, { id: "both", title: "Both" }, { id: "right", title: doc.title("right") },
    ...(passage ? [{ id: "selection" as const, title: "Selection" }] : []),
  ];
  return (
    <>
      <section className="form-section">
        <h4>Source</h4>
        <Segmented value={session.target} options={targets} onChange={(t) => session.setTarget(t)}
          title={passage ? "Rewrite just the selected passage, or choose a whole text (or both) to rewrite everything"
            : "Select a passage in an editor (or right-click a paragraph) to rewrite just that part"} />
        {session.target === "both" && <BlendControl session={session} leftTitle={doc.title("left")} rightTitle={doc.title("right")} />}
        {session.target === "selection" && passage && (
          <>
            <div className="stack">
              <div className="strong small">{textCounts(passage.text).words.toLocaleString()} word{textCounts(passage.text).words === 1 ? "" : "s"} selected in {doc.title(passage.side)}</div>
              <p className="quote clamp">{passage.text.trim()}</p>
              <p className="caption">The model reads the whole {doc.title(passage.side).toLowerCase()} text{session.references.hasEnabledItems ? " and your reference documents" : ""} so the new passage fits in, but rewrites only this part.</p>
            </div>
            {doc.text(other(passage.side)).trim() && (
              <PassageBasisControl session={session} title={doc.title(passage.side)} otherTitle={doc.title(other(passage.side))} counterpart={session.passageCounterpart}
                onClearHighlights={() => { sourceMarks(doc).clear(other(passage.side)); void session.refreshCounterpart(doc); }} />
            )}
          </>
        )}
      </section>
      <section className="form-section">
        <h4>Style</h4>
        <PromptPicker session={session} window={window} />
        <FormRow label="Strength">
          <Segmented value={session.strength} options={strengths} onChange={(strength) => session.set({ strength })} />
        </FormRow>
        <p className="caption">{strengths.find((s) => s.id === session.strength)?.summary}</p>
        <label className="check" title="Adds a humanizer checklist: no “delve”, “testament”, “not just X but Y”, em-dash chains, summary endings, …">
          <input type="checkbox" checked={session.avoidAITells} onChange={(e) => session.set({ avoidAITells: e.target.checked })} /> Avoid AI tells
        </label>
        <AcademicVoiceToggle session={session} />
        <FormRow label="Second pass" title="Sends the draft back to the model to restore lost facts or numbers and rework sentences that still sound machine-written. “If tells remain” runs automatically whenever the scan flags tells, uniform cadence, or any dropped/altered number from the source.">
          <select className="full" value={session.secondPass} onChange={(e) => session.set({ secondPass: e.target.value as typeof session.secondPass })}>
            {secondPassModes.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </FormRow>
        {session.target !== "selection" && (
          <label className="check"><input type="checkbox" checked={session.preserveFormatting} onChange={(e) => session.set({ preserveFormatting: e.target.checked })} /> Keep formatting</label>
        )}
      </section>
    </>
  );
}

function SummaryControls({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const catalog = currentCatalog();
  const [fullTexts, setFullTexts] = useState(true);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => void engine.summaryIncludesFullTexts(session.summarySpec(doc)).then((v) => { if (live) setFullTexts(v); }, () => {}), 150);
    return () => { live = false; clearTimeout(t); };
  }, [doc, session, doc.leftText, doc.rightText]);
  return (
    <section className="form-section">
      <h4>Summary</h4>
      <FormRow label="Detail">
        <Segmented value={session.summaryDetail} options={catalog?.summaryDetails ?? []} onChange={(summaryDetail) => session.set({ summaryDetail })} />
      </FormRow>
      <FormRow label="Report">
        <div className="stack">
          {(catalog?.summaryFocuses ?? []).map((f) => (
            <label key={f.id} className="check"><input type="radio" name="summary-focus" checked={session.summaryFocus === f.id} onChange={() => session.set({ summaryFocus: f.id })} /> {f.title}</label>
          ))}
        </div>
      </FormRow>
      <p className="caption">The model sees “{doc.title("right")}” as the newer version of “{doc.title("left")}”, along with the line diff Diffactly computed (with your ignore options), so it reports real changes. Changed facts and numbers come first.</p>
      {!fullTexts && <p className="caption">ⓘ These texts are long, so only the diff is sent.</p>}
    </section>
  );
}

// MARK: Result

function truncationMessage(t: RewriteTruncation, session: RewriteSession) {
  const budget = compact(session.outputBudget);
  const provider = session.resolvedProvider();
  const room = provider && kindInfo(provider.kind)?.isLocal
    ? "Give the model a bigger context window in your server’s settings, or use a shorter text."
    : "Try a shorter text, or a model that thinks less.";
  switch (t) {
    case "thinking": return `The model spent its whole output budget (${budget} tokens) thinking and never started the answer. ${room}`;
    case "secondPass": return `The second pass spent its whole output budget (${budget} tokens) thinking, so this is the first draft. ${room}`;
    case "answer": return `The answer hit the output token limit (${budget} tokens) and is cut off. ${room}`;
  }
}

function ResultPane({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const task = session.task;
  const showsRun = session.runTask === task;
  return (
    <div className="ai-result">
      <div className="ai-result-header">
        <span className="strong nowrap">{task === "summary" ? "Differences" : session.outputPassage ? "New Passage" : "Result"}</span>
        <VersionMenu doc={doc} session={session} />
        <StatusLabel session={session} />
        <span className="spacer" />
        {task === "rewrite" && <TellComparison doc={doc} session={session} />}
      </div>
      {session.truncation && showsRun && <div className="ai-banner warn"><Icon name="clear" size={13} /> {truncationMessage(session.truncation, session)}</div>}
      {session.phase === "failed" && showsRun && <div className="ai-banner removed ai-failure selectable"><Icon name="clear" size={13} /> {session.failure}</div>}
      {session.applyError && <div className="ai-banner removed"><Icon name="clear" size={13} /> {session.applyError}</div>}
      {task === "rewrite" ? (
        <div className="ai-output-wrap">
          <textarea className="ai-output" value={session.output} readOnly={session.isRunning} spellCheck
            onChange={(e) => session.update({ output: e.target.value })} aria-label="Result" />
          {!session.output && <Placeholder doc={doc} session={session} />}
        </div>
      ) : (
        <div className="ai-output-wrap">
          <div className="ai-summary selectable"><MarkdownText markdown={session.summary} /></div>
          {!session.summary && <Placeholder doc={doc} session={session} />}
        </div>
      )}
      {task === "rewrite" && !session.isRunning && session.outputVerification && (session.outputVerification.sourceNumberCount > 0 || session.outputVerification.burstinessCV > 0) && (
        <VerificationBar v={session.outputVerification} />
      )}
      {task === "rewrite" && !session.isRunning && session.outputTells && session.outputTells.hits.length > 0 && <TellList report={session.outputTells} />}
    </div>
  );
}

function Placeholder({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const mine = session.runTask === session.task;
  const blocker = session.blocker(doc);
  const enter = `${modKey}${modKey === "⌘" ? "↩" : "Enter"}`;
  const text = session.isThinking && mine ? "The model is thinking before it answers…"
    : session.isRunning && mine ? "Waiting for the model…"
    : blocker ? blocker
    : session.task === "rewrite" && session.target === "selection"
      ? `Press Rewrite Selection (${enter}) to rewrite only the selected passage. The new version streams in here; edit it if you like, then review it in the text, where you accept or reject it. Nothing changes until you do.`
    : session.task === "rewrite"
      ? `Press Rewrite (${enter}) to generate. The result streams in here; edit it if you like, then put it into either side to see the changes.`
    : `Press Summarize (${enter}) for a list of the main differences between “${doc.title("left")}” and “${doc.title("right")}”: what was added, removed or changed, and which version suits what.`;
  return <div className="ai-placeholder">{text}</div>;
}

function StatusLabel({ session }: { session: RewriteSession }) {
  if (session.runTask !== session.task && !session.isRunning) return null;
  if (session.isRunning) {
    const chars = session.reasoningCharacters;
    const text = session.isThinking ? (chars > 0 ? `Thinking… (${compact(chars)} chars)` : "Thinking…")
      : session.phase === "auditing" ? "Second pass…" : session.phase === "summarizing" ? "Comparing…" : "Writing…";
    return <span className="row-flex secondary numeric nowrap"><span className="spinner" /> {text}</span>;
  }
  if (session.phase === "finished" && session.duration !== undefined) {
    const d = session.duration;
    const time = d < 60 ? `${Math.round(d)} s` : `${Math.floor(d / 60)} min ${Math.floor(d) % 60} s`;
    const text = session.runTask !== "rewrite" ? `Done in ${time}`
      : `${textCounts(session.output).words.toLocaleString()} words · ${time}${session.didAudit ? " · 2 passes" : ""}`;
    return <span className="secondary numeric nowrap ellipsis" title={text}>{text}</span>;
  }
  return null;
}

const levelClass = (r: TellsReport) => (r.level === "low" ? "added" : r.level === "some" ? "warn" : "removed");

/** "AI tells: Original 9 · Changed 4 · Result 1" (or "Selection 3 · Result 0"). */
function TellComparison({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const chips: [string, TellsReport][] = [];
  if (session.target === "selection" && session.passage) {
    if (session.passageTells) chips.push(["Selection", session.passageTells]);
  } else {
    chips.push([doc.title("left"), doc.leftTells], [doc.title("right"), doc.rightTells]);
  }
  if (session.outputTells) chips.push(["Result", session.outputTells]);
  return (
    <span className="tell-chips nowrap" title={`AI tells: overused AI words, stock phrases and formulaic sentence shapes in each text (${chips.map(([t, r]) => `${t} ${r.hits.length}`).join(", ")}). A heuristic, not a detector.`}>
      <span className="secondary tell-chips-title">AI tells</span>
      {chips.map(([title, r]) => (
        <span key={title} className="tell-chip numeric" title={`${title}: ${r.levelTitle} (${r.hits.length} in ${r.wordCount} words, ${r.emDashes} em dashes)`}>
          <span className={`dot ${levelClass(r)}`} /> <span className="tell-chip-title">{title} </span>{r.hits.length}
        </span>
      ))}
    </span>
  );
}

/** What a series of results was made from, for the version menu. */
function subjectTitle(subject: Subject, doc: DiffDocument) {
  switch (subject.kind) {
    case "text": return subject.source === "both" ? "Both texts" : doc.title(subject.source);
    case "passage": {
      const words = subject.text.split(/\s+/).filter(Boolean);
      return `Selection in ${doc.title(subject.side)}: “${words.slice(0, 5).join(" ")}${words.length > 5 ? "…" : ""}”`;
    }
    case "summary": return "Summary";
  }
}

/** "‹ V2 of 3 ›": the versions of the result on show, and the latest result for anything else this tab rewrote. */
function VersionMenu({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const task = session.task;
  const versions = session.versions(task);
  const others = session.otherResults(task);
  const writing = session.isRunning && session.runTask === task;
  const count = versions.length + (writing ? 1 : 0);
  if (count <= 1 && !others.length) return null;
  const entries = (): MenuEntry[] => [
    ...versions.map((item, i): MenuEntry => ({ label: VersionTitle.entry(i + 1, item.date, item.label), checked: session.shownVersion[task] === item.id, action: () => session.restoreVersion(item) })),
    ...(others.length ? [{ section: "Other Results" } as MenuEntry, ...others.map(({ item, count: n }): MenuEntry => ({
      label: `${subjectTitle(item.subject, doc)} · ${n === 1 ? "1 version" : `${n} versions`} · ${shortTime(item.date)}`, action: () => session.restoreVersion(item),
    }))] : []),
  ];
  return (
    <VersionSwitcher current={writing ? count : session.shownVersionNumber(task)} count={count} isDisabled={session.isRunning}
      select={(n) => { const item = versions[n - 1]; if (item) session.restoreVersion(item); }} entries={entries} />
  );
}

/** Number fidelity and sentence cadence of the result. */
function VerificationBar({ v }: { v: NonNullable<RewriteSession["outputVerification"]> }) {
  const cv = v.burstinessCV.toFixed(2);
  return (
    <div className="ai-strip numeric">
      {v.sourceNumberCount > 0 && (v.allNumbersPreserved
        ? <span className="added" title="Every factual number in the source text is present in the result."><Icon name="check" size={12} /> All {v.sourceNumberCount} number{v.sourceNumberCount === 1 ? "" : "s"} kept</span>
        : <span className="removed" title="These numbers from the source were not found verbatim in the result."><Icon name="clear" size={12} /> Missing/altered numbers: {v.missingNumbers.join(", ")}</span>)}
      {v.burstinessCV > 0 && (
        <span className={v.burstinessCV >= 0.35 ? "secondary" : "warn"} title="Sentence-length coefficient of variation (σ/μ). Human prose usually varies sentence length (CV ≥ 0.40); flat AI cadence is often < 0.32.">
          <Icon name="chart" size={12} /> Cadence CV {cv}
        </span>
      )}
    </div>
  );
}

/** The tells left in the result, as chips. */
function TellList({ report }: { report: TellsReport }) {
  return (
    <div className="ai-strip">
      <span className="secondary">Still flagged:</span>
      {report.topPhrases.slice(0, 14).map((p) => <span key={p.phrase} className="flag-chip">{p.count > 1 ? `${p.phrase} ×${p.count}` : p.phrase}</span>)}
    </div>
  );
}

// MARK: Footer

function Footer({ tab, doc, session, close, dismiss }: { tab: Tab; doc: DiffDocument; session: RewriteSession; close(): void; dismiss(): void }) {
  const store = useModel(aiStore);
  const task = session.task;
  const result = task === "rewrite" ? session.output : session.summary;
  const running = session.isRunning;
  const blocker = session.blocker(doc);
  const runTitle = (() => {
    if (task === "summary") return session.summary ? "Summarize Again" : "Summarize";
    const t = session.target;
    const what = t === "selection" ? "Selection" : t === "both" ? "Both" : doc.title(t);
    return session.output ? `Rewrite ${what} Again` : `Rewrite ${what}`;
  })();
  const use = (side: Side, compare: boolean) => { session.applyToSide(side, compare, doc); if (compare) dismiss(); };
  const usePassage = async (inPlace: boolean) => { if (await session.applyPassage(inPlace, doc)) dismiss(); };
  const review = async () => { if (await session.reviewPassageInText(tab)) dismiss(); };
  const passageSide = session.outputPassage?.side ?? "right";
  return (
    <div className="ai-footer">
      <button onClick={close}>Close</button>
      {task === "rewrite" && session.applied && <button onClick={() => session.revert(doc)} title="Put back the text that the result replaced">Revert Last Use</button>}
      <span className="spacer" />
      {store.providers.length > 0 && (
        <>
          <TokenEstimate doc={doc} session={session} />
          <button disabled={!result || running} title={task === "summary" ? "Copy the summary as Markdown" : "Copy the result"}
            onClick={() => void native.clipboard.write(result)}>Copy</button>
          {task === "rewrite" && (session.outputPassage ? (
            <MenuButton label={session.canReviewInText ? "Review in Text" : `Replace Selection in ${doc.title(passageSide)}`} disabled={!session.output || running}
              onPrimary={() => void (session.canReviewInText ? review() : usePassage(true))}
              title={`Show the new passage as a suggestion on the selection, where you accept or reject it. Or replace the selection straight away (${shortcut("⌘Z")} undoes it), or compare against an edited copy on the other side.`}
              items={() => [
                ...(session.canReviewInText ? [{ label: "Review in Text", action: () => void review() }, "-" as const] : []),
                { label: `Replace Selection in ${doc.title(passageSide)} Now`, action: () => void usePassage(true) },
                { label: `Put Edited Copy in ${doc.title(other(passageSide))} and Compare`, action: () => void usePassage(false) },
              ]} />
          ) : (
            <MenuButton label="Use Result" disabled={!session.output || running} onPrimary={() => use("right", true)}
              title={`Put the result into the ${doc.title("right").toLowerCase()} side and show the differences`}
              items={() => [
                { label: `Replace ${doc.title("right")} and Compare`, action: () => use("right", true) },
                { label: `Replace ${doc.title("left")} and Compare`, action: () => use("left", true) },
                "-",
                { label: `Replace ${doc.title("right")}`, action: () => use("right", false) },
                { label: `Replace ${doc.title("left")}`, action: () => use("left", false) },
              ]} />
          ))}
          {running
            ? <button className="primary" onClick={() => session.stop()}>Stop</button>
            : <button className="primary" disabled={!!blocker} title={blocker ?? shortcut("⌘↩")} onClick={() => void session.run(doc)}>{runTitle}</button>}
        </>
      )}
    </div>
  );
}

/** "≈ 12k tokens in", in orange when it won't fit the model's context window. */
function TokenEstimate({ doc, session }: { doc: DiffDocument; session: RewriteSession }) {
  const [tokens, setTokens] = useState<number>();
  const running = session.isRunning;
  const signature = running ? "" : `${doc.getVersion()}|${session.getVersion()}`;
  useEffect(() => {
    if (running) return;
    let live = true;
    const t = setTimeout(() => void session.estimatedInputTokens(doc).then((n) => { if (live) setTokens(n); }, () => {}), 150);
    return () => { live = false; clearTimeout(t); };
  }, [signature, running, doc, session]);
  if (tokens === undefined) return null;
  const provider = session.resolvedProvider();
  const window = provider ? contextLength(provider) : undefined;
  const tooBig = window !== undefined && tokens > window * 0.85;
  const text = `≈ ${compact(tokens)} tokens in${window !== undefined ? ` / ${compact(window)}` : ""}`;
  return (
    <span className={`caption numeric nowrap ${tooBig ? "warn" : "tertiary"}`}
      title={tooBig
        ? "This request is close to or over the model’s context window, so the model may fail or forget the start. Turn off some reference documents, or use a model with a bigger window."
        : `Rough size of the request${window !== undefined ? `, out of the model’s ${window.toLocaleString()}-token context window` : ""}. Local models need a window at least this big plus room for the answer.`}>
      {tooBig && <Icon name="clear" size={12} />} {text}
    </span>
  );
}

// MARK: Prompt preview

/** Read-only view of exactly what gets sent to the model. */
function PromptPreview({ session, doc, close }: { session: RewriteSession; doc: DiffDocument; close(): void }) {
  const [messages, setMessages] = useState<Messages>();
  const [error, setError] = useState<string>();
  useEffect(() => { void session.previewMessages(doc).then(setMessages, (e) => setError(String(e))); }, [session, doc]);
  return (
    <Sheet onClose={close} width={560} className="prompt-preview">
      <div className="prompt-preview-body selectable">
        {error ? <p className="removed">{error}</p> : !messages ? <span className="spinner" /> : (
          <>
            <h3>System</h3>
            <pre>{messages.system}</pre>
            <hr />
            <h3>User</h3>
            <pre>{messages.user}</pre>
          </>
        )}
      </div>
      <div className="sheet-buttons"><button className="primary" onClick={close}>Done</button></div>
    </Sheet>
  );
}

// MARK: Markdown

type Block =
  | { kind: "heading"; text: string; level: number }
  | { kind: "bullet"; text: string; indent: number }
  | { kind: "numbered"; text: string; marker: string }
  | { kind: "paragraph"; text: string }
  | { kind: "rule" };

/** The blocks of the small Markdown subset models use for summaries. */
export function markdownBlocks(markdown: string): Block[] {
  const result: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => { if (paragraph.length) result.push({ kind: "paragraph", text: paragraph.join(" ") }); paragraph = []; };
  for (const raw of markdown.split("\n")) {
    const indent = Math.floor((raw.match(/^[ \t]*/)?.[0].length ?? 0) / 2);
    const line = raw.trim();
    if (!line) { flush(); continue; }
    let m: RegExpMatchArray | null;
    if (line.startsWith("#")) {
      flush();
      const level = line.match(/^#+/)![0].length;
      result.push({ kind: "heading", text: line.slice(level).trim(), level });
    } else if (line === "---" || line === "***") {
      flush();
      result.push({ kind: "rule" });
    } else if ((m = line.match(/^([-*•]) (.*)$/))) {
      flush();
      result.push({ kind: "bullet", text: m[2], indent });
    } else if ((m = line.match(/^(\d+\.) (.*)$/))) {
      flush();
      result.push({ kind: "numbered", text: m[2], marker: m[1] });
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return result;
}

/** Inline **bold**, *italic* / _italic_ and `code`. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0];
    if (t.startsWith("**") || t.startsWith("__")) out.push(<strong key={i++}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith("`")) out.push(<code key={i++}>{t.slice(1, -1)}</code>);
    else out.push(<em key={i++}>{t.slice(1, -1)}</em>);
    last = m.index + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Renders the small Markdown subset models use for summaries: headings, bullet and numbered lists, paragraphs, and inline bold / italic / code. */
export function MarkdownText({ markdown }: { markdown: string }) {
  return (
    <div className="markdown">
      {markdownBlocks(markdown).map((b, i) => {
        switch (b.kind) {
          case "heading": return b.level <= 2 ? <h3 key={i}>{inline(b.text)}</h3> : <h4 key={i}>{inline(b.text)}</h4>;
          case "bullet": return <div key={i} className="md-item" style={{ paddingLeft: b.indent * 16 }}><span className="secondary">•</span><span>{inline(b.text)}</span></div>;
          case "numbered": return <div key={i} className="md-item"><span className="secondary numeric">{b.marker}</span><span>{inline(b.text)}</span></div>;
          case "paragraph": return <p key={i}>{inline(b.text)}</p>;
          case "rule": return <hr key={i} />;
        }
      })}
    </div>
  );
}
