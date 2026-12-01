// The AI sheet of one tab: its choices, reference documents, the streaming
// results and what was last written into an editor (so it can be reverted).
// Port of RewriteSession.swift (the inline suggestion parts live with the
// suggestions feature, which builds on the hooks and helpers exported here).
import { Observable, uuid } from "../lib/observable";
import { prefs } from "../lib/prefs";
import { intersects, maxRange, range as mkRange, type Range } from "../lib/range";
import {
  engine, errorMessage, isCancelled, isIdentical,
  type Markup, type Messages, type PassageMatch, type ReferenceDocument, type RewriteSource, type RewriteSpec, type RewriteStrength,
  type SelectionRewriteSpec, type SummaryDetail, type SummaryFocus, type SummarySpec, type TellsReport,
} from "../lib/engine";
import { other, type AITask, type DiffDocument, type Side } from "./DiffDocument";
import { academicID, aiStore, builtInPrompts, currentCatalog, displayName, humanizeID, type AIProvider, type RewritePreset } from "./AIStore";
import { ReferenceLibrary, type ReferenceState } from "./ReferenceLibrary";
import { outputBudget, passageBudget, request, runRewrite, streamAnswer, usesEmDashes, type RewriteTruncation, type RunnerUpdate, type SecondPassMode } from "./RewriteRunner";
import type { Tab } from "../app/WindowModel";
import { passageCounterpart, passageLinks } from "./PassageLinks";
import { sourceMarks } from "./SourceMarks";
import { commentsOf } from "./TextComment";

export const aiTaskTitle = (t: AITask) => (t === "rewrite" ? "Rewrite" : "Summarize Differences");

/** What a rewrite works on: a whole text, both blended, or the passage selected in an editor. */
export type RewriteTarget = RewriteSource | "selection";

export type Phase = "idle" | "drafting" | "auditing" | "summarizing" | "finished" | "failed";
export const isRunning = (p: Phase) => p === "drafting" || p === "auditing" || p === "summarizing";

/** A passage selected in an editor, captured when the sheet opened. */
export type Passage = { side: Side; range: Range; text: string };
export type Applied = { side: Side; previousText: string };

/** What a result was made from. Results for the same subject are versions of one another (V1, V2, …). */
export type Subject =
  | { kind: "text"; source: RewriteSource }
  | { kind: "passage"; side: Side; text: string }
  | { kind: "summary" };
const subjectKey = (s: Subject) => JSON.stringify(s);
export const sameSubject = (a: Subject | undefined, b: Subject | undefined) => !!a && !!b && subjectKey(a) === subjectKey(b);

/** One finished result: a version in its subject's series. */
export type HistoryItem = {
  id: string;
  task: AITask;
  text: string;
  label: string;
  /** ms since 1970. */
  date: number;
  /** Set when the result replaces a passage rather than a whole text. */
  passage?: Passage;
  sourceText: string;
  subject: Subject;
  /** Seconds. */
  duration?: number;
  didAudit: boolean;
  truncation?: RewriteTruncation;
  outputBudget: number;
};

/** A version of a passage result handed to the suggestions feature ("Review in Text"). */
export type ReviewVersion = { text: string; label: string; date: number; duration?: number; didAudit: boolean; truncation?: RewriteTruncation };

/**
 * What the suggestions feature provides to AI rewrites (it owns inline
 * suggestions and the accepted-rewrite history). Each is optional: without it
 * the sheet simply goes without.
 */
export const aiHooks: {
  /** Takes the accepted-rewrite records inside `range` off the list before it's replaced. */
  takeRewrites?(doc: DiffDocument, side: Side, range: Range): unknown[];
  /** Remembers that `range` now holds `rewrite` in place of `original`. */
  recordRewrite?(doc: DiffDocument, r: { side: Side; range: Range; original: string; rewrite: string; label: string; earlier?: unknown[] }): void;
  /** Shows a passage result as an inline suggestion to accept or reject; true when it did. */
  reviewInText?(tab: Tab, r: { side: Side; range: Range; original: string; versions: ReviewVersion[]; shownIndex: number }): boolean;
  /** Starts an inline suggestion for a passage (⌥⌘E; with options, ⌥⇧⌘E). */
  suggest?(tab: Tab, side: Side, range: Range, text: string, withOptions: boolean): void;
} = {};

// MARK: Choices (remembered between launches, shared by every tab)

export type Choices = {
  source: RewriteSource;
  leftWeight: number;
  strength: RewriteStrength;
  promptID: string;
  providerID?: string;
  avoidAITells: boolean;
  /** Apply the academic humanizer rules on top of the chosen prompt. See `appliesAcademic`. */
  academicVoice: boolean;
  secondPass: SecondPassMode;
  preserveFormatting: boolean;
  useCustomTemperature: boolean;
  temperature: number;
  summaryDetail: SummaryDetail;
  summaryFocus: SummaryFocus;
  /** When rewriting a passage, also show the model the other side. */
  includeOtherSide: boolean;
  /**
   * When rewriting a passage that has a counterpart on the other side, the
   * share of the result that comes from the passage itself (1 = the other
   * version is background only, 0.5 = even merge, 0 = follow the other).
   */
  passageWeight: number;
};

const Keys: Record<keyof Choices, string> = {
  source: "rewrite.source", leftWeight: "rewrite.leftWeight", strength: "rewrite.strength", promptID: "rewrite.prompt",
  providerID: "rewrite.provider", avoidAITells: "rewrite.avoidAITells", academicVoice: "rewrite.academicVoice",
  secondPass: "rewrite.secondPassMode", preserveFormatting: "rewrite.preserveFormatting", useCustomTemperature: "rewrite.useCustomTemperature",
  temperature: "rewrite.temperature", summaryDetail: "summary.detail", summaryFocus: "summary.focus",
  includeOtherSide: "rewrite.includeOtherSide", passageWeight: "rewrite.passageWeight",
};

const defaults: Choices = {
  source: "both", leftWeight: 0.5, strength: "moderate", promptID: humanizeID, providerID: undefined, avoidAITells: true,
  academicVoice: false, secondPass: "auto", preserveFormatting: true, useCustomTemperature: false, temperature: 0.8,
  summaryDetail: "brief", summaryFocus: "meaning", includeOtherSide: true, passageWeight: 1,
};

function loadChoices(): Choices {
  const c = { ...defaults } as Record<string, unknown>;
  for (const key of Object.keys(Keys) as (keyof Choices)[]) c[key] = prefs.get(Keys[key], defaults[key]);
  return c as Choices;
}

/** The name of the prompt rewrites use, for menu titles ("Humanize Selection"). */
export function currentPromptName(): string {
  const id = prefs.get(Keys.promptID, humanizeID);
  return (aiStore.prompt(id) ?? builtInPrompts[0]).name;
}

const optionsFirstKey = "rewrite.showOptionsFirst";
/** Humanize Selection opens the suggestion's settings first (Settings ▸ Suggestions). */
export const showsOptionsFirst = {
  get: () => prefs.get(optionsFirstKey, false),
  set: (v: boolean) => prefs.set(optionsFirstKey, v),
};

/** Versions kept per subject. */
export const versionLimit = 20;

/** Opens the AI sheet on `task`; `selection` makes a rewrite start on the selected passage. */
export function showAI(doc: DiffDocument, task: AITask, selection = false) {
  doc.aiTask = task;
  doc.aiStartsWithSelection = selection && !!doc.selection;
  doc.isShowingAI = true;
  doc.changed();
}

/**
 * What the user highlighted on the other side when there is any; otherwise
 * the text linked to it, or the part the comparison lines up with the passage.
 */
export async function counterpart(side: Side, range: Range, doc: DiffDocument): Promise<PassageMatch | undefined> {
  return (await passageCounterpart(doc, side, range).catch(() => null)) ?? undefined;
}

/** `range` replaced by `replacement` in `text`, or undefined when the range is out of bounds. */
export function replacing(r: Range, text: string, replacement: string): string | undefined {
  if (r.location < 0 || maxRange(r) > text.length) return undefined;
  return text.slice(0, r.location) + replacement + text.slice(maxRange(r));
}

/** "Based on the selection", "Even mix with Original", … */
export function basisDescription(weight: number, otherTitle: string) {
  if (weight >= 0.9) return "Based on the selection";
  if (weight >= 0.65) return `Mostly the selection, some of ${otherTitle}`;
  if (weight >= 0.35) return `Even mix with ${otherTitle}`;
  if (weight >= 0.1) return `Mostly ${otherTitle}, some of the selection`;
  return `Based on ${otherTitle}`;
}

/** LaTeX when the file names say so (the text itself is checked by the engine later). */
function markupFromNames(names: (string | undefined)[]): Markup | undefined {
  return names.some((n) => n && /\.(tex|ltx|latex|sty|cls|bib)$/i.test(n)) ? "latex" : undefined;
}

export const strengthTitle = (s: RewriteStrength) => currentCatalog()?.strengths.find((x) => x.id === s)?.title ?? s[0].toUpperCase() + s.slice(1);
const detailTitle = (d: SummaryDetail) => currentCatalog()?.summaryDetails.find((x) => x.id === d)?.title ?? d[0].toUpperCase() + d.slice(1);

export class RewriteSession extends Observable implements Choices {
  // MARK: Choices
  task: AITask = "rewrite";
  /** Rewrite only `passage` instead of whole texts. */
  rewritesSelection = false;
  /** One-off notes for this tab; not persisted. */
  extraNotes = "";

  source!: RewriteSource;
  leftWeight!: number;
  strength!: RewriteStrength;
  promptID!: string;
  providerID?: string;
  avoidAITells!: boolean;
  academicVoice!: boolean;
  secondPass!: SecondPassMode;
  preserveFormatting!: boolean;
  useCustomTemperature!: boolean;
  temperature!: number;
  summaryDetail!: SummaryDetail;
  summaryFocus!: SummaryFocus;
  includeOtherSide!: boolean;
  passageWeight!: number;

  /** Supplementary documents for this tab. */
  readonly references: ReferenceLibrary;

  // MARK: Results
  /** The selection captured when the sheet opened (undefined when nothing was selected). */
  passage?: Passage;
  /** The part of the other side that lines up with `passage`, found when the sheet opens and again before each run. */
  passageCounterpart?: PassageMatch;
  /** AI tells of the captured passage (for the sheet's tell chips). */
  passageTells?: TellsReport;
  /** The rewritten text or passage (editable). */
  output = "";
  /** The passage `output` replaces; undefined when `output` is a whole text. */
  outputPassage?: Passage;
  /** The difference summary, as Markdown. */
  summary = "";
  phase: Phase = "idle";
  /** The message of a failed run. */
  failure?: string;
  /** Which task the current or last run belonged to. */
  runTask?: AITask;
  /** The model is reasoning and hasn't started its answer yet. */
  isThinking = false;
  reasoningCharacters = 0;
  /** Set when the last run hit the output token limit. */
  truncation?: RewriteTruncation;
  /** The output token limit of the last run. */
  outputBudget = 0;
  startedAt?: number;
  /** Seconds. */
  duration?: number;
  /** Whether the last rewrite ran the checking pass. */
  didAudit = false;
  applied?: Applied;
  outputTells?: TellsReport;
  outputVerification?: { sourceNumberCount: number; missingNumbers: string[]; burstinessCV: number; allNumbersPreserved: boolean };
  /** Every result in this tab, newest first; see `versions`. */
  history: HistoryItem[] = [];
  /** The subject of each task's result on show (or being written). */
  resultSubject: Partial<Record<AITask, Subject>> = {};
  /** The version on show for each task; none while a result is being written, after a failure, or for one that wasn't kept. */
  shownVersion: Partial<Record<AITask, string>> = {};
  /** A problem using the result (e.g. the passage changed in the meantime). */
  applyError?: string;

  private lastSourceText = "";
  private job?: AbortController;
  private tellsToken = 0;

  constructor(readonly doc: DiffDocument, openDocuments: () => DiffDocument[] = () => []) {
    super();
    Object.assign(this, loadChoices());
    this.references = new ReferenceLibrary(doc, openDocuments);
    this.references.subscribe(() => this.changed());
  }

  /** Changes choices (remembered for every tab and the next launch). */
  set(patch: Partial<Choices>) {
    for (const key of Object.keys(patch) as (keyof Choices)[]) {
      if (!(key in Keys)) continue;
      (this as Record<string, unknown>)[key] = patch[key];
      prefs.set(Keys[key], patch[key]);
    }
    this.changed();
  }

  /** Changes state that isn't remembered (task, notes, the output being edited). */
  update(patch: Partial<Pick<RewriteSession, "task" | "extraNotes" | "output" | "summary" | "applyError">>) {
    Object.assign(this, patch);
    if ("output" in patch && !isRunning(this.phase)) void this.refreshTells();
    this.changed();
  }

  get isRunning() { return isRunning(this.phase); }

  // MARK: Opening

  /**
   * Called when the sheet opens: picks the task and captures the selection.
   * With text selected, a rewrite works on just that passage; rewriting a whole
   * text has to be chosen in the sheet.
   */
  async prepare(doc = this.doc) {
    let task = doc.aiTask;
    const selection = doc.selection;
    let passage: Passage | undefined;
    if (selection && selection.text) {
      const found = await engine.locate(selection.text, doc.text(selection.side), selection.range).catch(() => null);
      passage = { side: selection.side, range: found ?? selection.range, text: selection.text };
    }
    if (doc.aiStartsWithSelection && passage) task = "rewrite";
    this.task = task;
    this.setPassage(passage);
    this.rewritesSelection = !!passage;
    doc.aiStartsWithSelection = false;
    this.changed();
    this.references.syncOpenTabs();
    await this.refreshCounterpart(doc);
  }

  private setPassage(passage: Passage | undefined) {
    if (JSON.stringify(passage) !== JSON.stringify(this.passage)) {
      this.passageCounterpart = undefined;
      this.passageTells = undefined;
      if (passage) void engine.tells(passage.text).then((t) => { if (this.passage === passage) { this.passageTells = t; this.changed(); } });
    }
    this.passage = passage;
  }

  /** Finds the other side's matching part of the passage again. */
  async refreshCounterpart(doc = this.doc) {
    const p = this.passage;
    const match = p ? await counterpart(p.side, p.range, doc) : undefined;
    if (p !== this.passage) return;
    this.passageCounterpart = match;
    this.changed();
  }

  /** Whether a passage rewrite reads `counterpart`: highlighted text always counts (the user picked it); a matched one only with “Use … as well” on. */
  usesCounterpart(match: PassageMatch | undefined): boolean {
    return !!match && (match.isMarked || this.includeOtherSide);
  }

  /** The blend can lean on the other version: it has a differing match. */
  get canBlendPassage() { return this.usesCounterpart(this.passageCounterpart) && this.passageCounterpart?.isIdentical === false; }

  get target(): RewriteTarget { return this.rewritesSelection ? "selection" : this.source; }
  setTarget(target: RewriteTarget) {
    if (target !== "selection") { this.rewritesSelection = false; this.set({ source: target }); } else if (this.passage) { this.rewritesSelection = true; this.changed(); }
  }

  // MARK: Resolving choices

  /** The chosen provider, or the first configured one. */
  resolvedProvider(): AIProvider | undefined { return aiStore.provider(this.providerID) ?? aiStore.providers[0]; }
  resolvedPrompt(): RewritePreset { return aiStore.prompt(this.promptID) ?? builtInPrompts[0]; }

  /** The Academic Humanize prompt always uses the academic rules; any other prompt uses them when the option is on. */
  get promptIsAcademic() { return this.promptID === academicID; }
  get appliesAcademic() { return this.academicVoice || this.promptIsAcademic; }

  /** "Paraphrase + Academic": the prompt, with the academic option when it's layered on. */
  styleName() {
    const name = this.resolvedPrompt().name;
    return this.appliesAcademic && !this.promptIsAcademic ? `${name} + Academic` : name;
  }

  /** Files already open in this tab aren't sent again as references. */
  openFileNames(doc = this.doc) { return new Set([doc.leftName, doc.rightName].filter((n): n is string => !!n)); }
  referenceDocuments(doc = this.doc): ReferenceDocument[] { return this.references.documents(this.openFileNames(doc)); }

  rewriteSpec(doc = this.doc): RewriteSpec {
    const sides: Side[] = this.source === "left" ? ["left"] : this.source === "right" ? ["right"] : ["left", "right"];
    return {
      leftText: doc.leftText, rightText: doc.rightText, leftTitle: doc.title("left"), rightTitle: doc.title("right"),
      source: this.source, leftWeight: this.leftWeight, strength: this.strength, instructions: this.resolvedPrompt().instructions,
      extraNotes: this.extraNotes, avoidAITells: this.avoidAITells, preserveFormatting: this.preserveFormatting,
      references: this.referenceDocuments(doc), markup: markupFromNames(sides.map((s) => doc.name(s))), academic: this.appliesAcademic,
    };
  }

  /** @param match the other side's matching part of the passage (only used while `includeOtherSide` is on, or when highlighted). */
  selectionSpec(passage: Passage, doc = this.doc, match?: PassageMatch, withReferences = true): SelectionRewriteSpec {
    const side = passage.side;
    const used = this.usesCounterpart(match) ? match : undefined;
    return {
      documentText: doc.text(side), documentTitle: doc.title(side), fileName: doc.name(side), range: passage.range,
      otherText: this.includeOtherSide ? doc.text(other(side)) : undefined, otherTitle: doc.title(other(side)),
      counterpart: used && !used.isIdentical ? used.text : undefined, counterpartIsMarked: used?.isMarked === true,
      markedExcerpts: sourceMarks(doc).markedExcerpts(side, passage.range), passageWeight: this.passageWeight,
      strength: this.strength, instructions: this.resolvedPrompt().instructions,
      extraNotes: [this.extraNotes, commentNotes(passage, doc)].filter((s) => s.trim()).join("\n\n"),
      avoidAITells: this.avoidAITells, references: withReferences ? this.referenceDocuments(doc) : [],
      markup: markupFromNames([doc.name(side)]), academic: this.appliesAcademic,
    };
  }

  summarySpec(doc = this.doc): SummarySpec {
    return {
      leftText: doc.leftText, rightText: doc.rightText, leftTitle: doc.title("left"), rightTitle: doc.title("right"), options: doc.options,
      detail: this.summaryDetail, focus: this.summaryFocus, extraNotes: this.extraNotes, references: this.referenceDocuments(doc),
    };
  }

  /** Exactly what the current task would send. */
  previewMessages(doc = this.doc): Promise<Messages> {
    if (this.task === "summary") return engine.summaryMessages(this.summarySpec(doc));
    if (this.rewritesSelection && this.passage) return engine.selectionMessages(this.selectionSpec(this.passage, doc, this.passageCounterpart));
    return engine.rewriteMessages(this.rewriteSpec(doc));
  }

  /** Rough input size: references are counted by length and the summary's diff isn't formatted. */
  async estimatedInputTokens(doc = this.doc): Promise<number> {
    const references = Math.floor(this.references.characterCount(this.openFileNames(doc)) / 4);
    if (this.task === "rewrite") {
      if (this.rewritesSelection && this.passage) {
        return (await engine.selectionMessages(this.selectionSpec(this.passage, doc, this.passageCounterpart, false))).estimatedTokens + references;
      }
      return (await engine.rewriteMessages({ ...this.rewriteSpec(doc), references: [] })).estimatedTokens + references;
    }
    const spec = this.summarySpec(doc);
    const result = await doc.currentResult();
    const stats = result.stats;
    const texts = (await engine.summaryIncludesFullTexts(spec)) ? spec.leftText.length + spec.rightText.length : 0;
    // The diff holds the changed text plus a line of context around each change.
    const patchLimit = currentCatalog()?.limits.summaryPatch ?? 60_000;
    const diff = Math.min(patchLimit, stats.removedCharacters + stats.addedCharacters + result.hunks.length * 240);
    return Math.floor((texts + diff + 2_400) / 4) + references;
  }

  /** Why the current task can't run right now, or undefined when it can. */
  blocker(doc = this.doc): string | undefined {
    const provider = this.resolvedProvider();
    if (!provider) return "Add an AI provider in Settings first.";
    if (!provider.model.trim()) return `Choose a model for ${displayName(provider)}.`;
    const left = !!doc.leftText.trim(), right = !!doc.rightText.trim();
    if (this.task === "summary") return left && right ? undefined : "Put text on both sides to compare.";
    if (this.rewritesSelection) {
      if (!this.passage) return "Select a passage in an editor first.";
      return this.passage.text.trim() ? undefined : "The selection is only whitespace.";
    }
    switch (this.source) {
      case "left": return left ? undefined : `There’s no ${doc.title("left").toLowerCase()} text to rewrite.`;
      case "right": return right ? undefined : `There’s no ${doc.title("right").toLowerCase()} text to rewrite.`;
      default: return left || right ? undefined : "There’s no text to rewrite.";
    }
  }

  // MARK: Running

  async run(doc = this.doc) {
    const provider = this.resolvedProvider();
    if (this.isRunning || !provider) return;
    // Taken at once, so a second press can't start another run.
    const controller = new AbortController();
    this.job = controller;
    this.applyError = undefined;
    this.keepEdits();
    const task = this.task;
    this.begin(task, task === "summary" ? "summarizing" : "drafting",
      task === "summary" ? { kind: "summary" } : this.subjectFor(this.rewritesSelection ? this.passage : undefined));
    if (task === "rewrite") { this.output = ""; this.outputTells = undefined; this.outputVerification = undefined; this.didAudit = false; } else this.summary = "";
    this.changed();
    let label = "";
    try {
      await this.references.refresh();
      const endpoint = await aiStore.endpoint(provider);
      if (task === "summary") label = await this.runSummary(provider, endpoint, doc, controller.signal);
      else if (this.rewritesSelection && this.passage) label = await this.runSelectionRewrite(this.passage, provider, endpoint, doc, controller.signal);
      else label = await this.runWholeRewrite(provider, endpoint, doc, controller.signal);
      if (this.job !== controller) return;
      this.finish(label);
    } catch (e) {
      // A newer run owns the sheet now.
      if (this.job && this.job !== controller) return;
      if (controller.signal.aborted || isCancelled(e)) { if (this.pendingLabel) this.finish(this.pendingLabel + " · Stopped", true); return; }
      this.fail(errorMessage(e));
    }
  }

  /** The label of the run in progress (kept for "· Stopped"). */
  private pendingLabel = "";

  private begin(task: AITask, phase: Phase, subject: Subject) {
    this.resultSubject = { ...this.resultSubject, [task]: subject };
    this.shownVersion = { ...this.shownVersion, [task]: undefined };
    this.runTask = task;
    this.phase = phase;
    this.failure = undefined;
    this.startedAt = Date.now();
    this.duration = undefined;
    this.truncation = undefined;
    this.isThinking = false;
    this.reasoningCharacters = 0;
    this.pendingLabel = "";
  }

  private async runWholeRewrite(provider: AIProvider, endpoint: Awaited<ReturnType<typeof aiStore.endpoint>>, doc: DiffDocument, signal: AbortSignal) {
    const spec = this.rewriteSpec(doc);
    const sourceText = (spec.source !== "right" ? spec.leftText : "") + (spec.source !== "left" ? "\n\n" + spec.rightText : "");
    const markup = spec.markup ?? await engine.markup(sourceText);
    const messages = await engine.rewriteMessages(spec);
    // Room for the answer (≈ 2× the source) plus a reasoning model's thinking.
    const maxTokens = await outputBudget(Math.floor(sourceText.length / 4), Math.min(32_000, Math.max(8_192, Math.floor(sourceText.length / 2) + 4_096)), messages, provider);
    const label = `${this.styleName()} · ${strengthTitle(this.strength)} · ${provider.model}`;
    await this.startRewrite(messages, (draft, flagged, missing) => engine.rewriteAudit(draft, spec, flagged, missing),
      await usesEmDashes(sourceText, markup), sourceText, maxTokens, undefined, label, endpoint, signal);
    return label;
  }

  private async runSelectionRewrite(original: Passage, provider: AIProvider, endpoint: Awaited<ReturnType<typeof aiStore.endpoint>>, doc: DiffDocument, signal: AbortSignal) {
    // The editor may have moved the passage since the sheet opened.
    let passage = original;
    const found = await engine.locate(passage.text, doc.text(passage.side), passage.range).catch(() => null);
    if (found) { passage = { ...passage, range: found }; this.setPassage(passage); }
    await this.refreshCounterpart(doc);
    const spec = this.selectionSpec(passage, doc, this.passageCounterpart);
    const markup = spec.markup ?? await engine.markup(spec.documentText, spec.fileName);
    const messages = await engine.selectionMessages(spec);
    const label = `${this.styleName()} · ${strengthTitle(this.strength)} (selection) · ${provider.model}`;
    this.resultSubject = { ...this.resultSubject, rewrite: this.subjectFor(passage) };
    await this.startRewrite(messages, (draft, flagged, missing) => engine.selectionAudit(draft, spec, flagged, missing),
      await usesEmDashes(passage.text, markup), passage.text, await passageBudget(passage.text, messages, provider), passage, label, endpoint, signal);
    return label;
  }

  /** Shared by whole-text and passage rewrites: a draft, then optionally a checking pass. */
  private async startRewrite(
    first: Messages, audit: (draft: string, flagged: string[], missing: string[]) => Promise<Messages>, sourceUsesDashes: boolean,
    sourceText: string, maxTokens: number, passage: Passage | undefined, label: string,
    endpoint: Awaited<ReturnType<typeof aiStore.endpoint>>, signal: AbortSignal,
  ) {
    this.lastSourceText = sourceText;
    this.outputPassage = passage;
    this.pendingLabel = label;
    this.changed();
    const outcome = await runRewrite({
      endpoint, first, audit, secondPass: this.secondPass, checkTells: this.avoidAITells, academic: this.appliesAcademic,
      sourceUsesDashes, sourceText, temperature: this.useCustomTemperature ? this.temperature : undefined, maxTokens,
    }, (u) => { if (!signal.aborted) this.apply(u); }, signal);
    this.output = outcome.text;
    this.truncation = outcome.truncation;
  }

  /** Mirrors a run's progress in the sheet. */
  private apply(u: RunnerUpdate) {
    switch (u.kind) {
      case "stage":
        this.phase = u.stage === "drafting" ? "drafting" : "auditing";
        if (u.stage === "auditing") this.didAudit = true;
        break;
      case "text": if (this.runTask === "summary") this.summary = u.text; else this.output = u.text; break;
      case "thinking": this.isThinking = u.thinking; this.reasoningCharacters = u.characters; break;
      case "budget": this.outputBudget = u.tokens; break;
    }
    this.changed();
  }

  private async runSummary(provider: AIProvider, endpoint: Awaited<ReturnType<typeof aiStore.endpoint>>, doc: DiffDocument, signal: AbortSignal) {
    const spec = this.summarySpec(doc);
    const result = await doc.currentResult();
    // Nothing to ask a model about.
    if (isIdentical(result)) {
      this.summary = `**In short:** the two texts are identical${result.rows.some((r) => r.hasIgnoredDifferences) ? " once the current ignore options are applied" : ""}.`;
      return "";
    }
    const temperature = this.useCustomTemperature ? Math.min(this.temperature, 0.7) : undefined;
    const m = await engine.summaryMessages(spec);
    const cloud = this.summaryDetail === "brief" ? 8_192 : 16_384;
    const maxTokens = await outputBudget(cloud / 4, cloud, m, provider);
    const label = `${detailTitle(this.summaryDetail)} summary · ${provider.model}`;
    this.pendingLabel = label;
    const { text, truncated } = await streamAnswer(endpoint, request(m, temperature, maxTokens), (u) => { if (u.kind !== "stage" && !signal.aborted) this.apply(u); }, signal);
    this.summary = text;
    if (truncated) this.truncation = text ? "answer" : "thinking";
    return label;
  }

  stop() {
    const job = this.job;
    if (!job) return;
    job.abort();
    if (this.isRunning) this.finish(undefined);
  }

  /** @param stopped the run was stopped: keep what it wrote so far under `label`. */
  private finish(label: string | undefined, stopped = false) {
    if (!stopped) this.job = undefined;
    this.phase = "finished";
    this.isThinking = false;
    if (this.startedAt !== undefined) this.duration = (Date.now() - this.startedAt) / 1000;
    if (this.runTask === "rewrite") void this.refreshTells();
    const task = this.runTask;
    const text = task === "summary" ? this.summary : this.output;
    if (label && task && text) {
      const isRewrite = task === "rewrite";
      this.record({
        id: uuid(), task, text, label, date: Date.now(), passage: isRewrite ? this.outputPassage : undefined, sourceText: this.lastSourceText,
        subject: this.resultSubject[task] ?? (isRewrite ? this.subjectFor(this.outputPassage) : { kind: "summary" }),
        duration: this.duration, didAudit: isRewrite && this.didAudit, truncation: this.truncation, outputBudget: this.outputBudget,
      });
    }
    this.changed();
  }

  /** Adds a result as the newest version of its subject and shows it. */
  private record(item: HistoryItem) {
    let history = [item, ...this.history];
    this.resultSubject = { ...this.resultSubject, [item.task]: item.subject };
    this.shownVersion = { ...this.shownVersion, [item.task]: item.id };
    const series = history.filter((h) => sameSubject(h.subject, item.subject));
    if (series.length > versionLimit) { const oldest = series[series.length - 1]; history = history.filter((h) => h.id !== oldest.id); }
    // A bound for the whole tab, oldest first.
    if (history.length > versionLimit * 5) history = history.slice(0, versionLimit * 5);
    this.history = history;
  }

  private subjectFor(passage: Passage | undefined): Subject {
    return passage ? { kind: "passage", side: passage.side, text: passage.text } : { kind: "text", source: this.source };
  }

  /** The versions of `task`'s result on show, oldest first (V1, V2, …). */
  versions(task: AITask): HistoryItem[] {
    const subject = this.resultSubject[task];
    if (!subject) return [];
    return this.history.filter((h) => sameSubject(h.subject, subject)).reverse();
  }

  /** Which of `versions(task)` is on show (1 for V1). */
  shownVersionNumber(task: AITask): number | undefined {
    const id = this.shownVersion[task];
    if (!id) return undefined;
    const i = this.versions(task).findIndex((h) => h.id === id);
    return i < 0 ? undefined : i + 1;
  }

  /** The newest version of every other subject `task` has results for, newest first, with how many versions each has. */
  otherResults(task: AITask): { item: HistoryItem; count: number }[] {
    const seen = new Set<string>();
    const current = this.resultSubject[task];
    if (current) seen.add(subjectKey(current));
    const results: { item: HistoryItem; count: number }[] = [];
    for (const item of this.history) {
      if (item.task !== task || seen.has(subjectKey(item.subject))) continue;
      seen.add(subjectKey(item.subject));
      results.push({ item, count: this.history.filter((h) => sameSubject(h.subject, item.subject)).length });
    }
    return results;
  }

  /** Keeps edits made in the output with the version they were made to. */
  private keepEdits() {
    const id = this.shownVersion.rewrite;
    if (this.isRunning || !this.output || !id) return;
    const i = this.history.findIndex((h) => h.id === id);
    if (i < 0 || this.history[i].text === this.output) return;
    this.history = this.history.map((h, j) => (j === i ? { ...h, text: this.output } : h));
  }

  private fail(message: string) {
    this.phase = "failed";
    this.failure = message;
    this.job = undefined;
    this.isThinking = false;
    if (this.runTask === "rewrite") void this.refreshTells();
    this.changed();
  }

  async refreshTells() {
    const token = ++this.tellsToken;
    const output = this.output, source = this.lastSourceText;
    const [tells, verification] = await Promise.all([
      output ? engine.tells(output) : undefined,
      output && source ? engine.verify(source, output) : undefined,
    ]).catch(() => [undefined, undefined] as const);
    if (token !== this.tellsToken) return;
    this.outputTells = tells;
    this.outputVerification = verification;
    this.changed();
  }

  /** Puts a version back on show: the output (or summary) shows it, and Copy, Use Result and Review in Text work on it. */
  restoreVersion(item: HistoryItem) {
    if (this.isRunning) return;
    this.keepEdits();
    this.task = item.task;
    if (item.task === "rewrite") {
      this.output = item.text;
      this.outputPassage = item.passage;
      this.lastSourceText = item.sourceText;
      this.didAudit = item.didAudit;
      void this.refreshTells();
    } else {
      this.summary = item.text;
    }
    this.resultSubject = { ...this.resultSubject, [item.task]: item.subject };
    this.shownVersion = { ...this.shownVersion, [item.task]: item.id };
    this.runTask = item.task;
    this.phase = "finished";
    this.failure = undefined;
    this.truncation = item.truncation;
    this.outputBudget = item.outputBudget;
    this.duration = item.duration;
    this.changed();
  }

  // MARK: Using the result

  /** What produced the result being applied, for its history. */
  private get appliedLabel() { return this.history.find((h) => h.task === this.task)?.label ?? ""; }

  /** Writes a whole-text result into one side. */
  applyToSide(side: Side, compare: boolean, doc = this.doc) {
    if (!this.output || this.outputPassage) return;
    this.applyError = undefined;
    const previous = doc.text(side);
    this.applied = { side, previousText: previous };
    const earlier = aiHooks.takeRewrites?.(doc, side, mkRange(0, previous.length));
    doc.setText(this.output, side);
    // The whole text keeps what it said before, like an accepted suggestion.
    aiHooks.recordRewrite?.(doc, { side, range: mkRange(0, this.output.length), original: previous, rewrite: this.output, label: this.appliedLabel, earlier });
    if (compare && doc.mode === "edit") doc.mode = "split";
    this.changed();
  }

  /**
   * Puts a passage result back. In place replaces the selection in its own
   * editor; otherwise the other side gets a copy of the document with the
   * passage replaced, so the comparison shows exactly what changed. Resolves
   * false (and sets `applyError`) when the passage can't be found.
   */
  async applyPassage(inPlace: boolean, doc = this.doc): Promise<boolean> {
    const passage = this.outputPassage;
    if (!passage || !this.output) return false;
    const current = doc.text(passage.side);
    const found = await engine.locate(passage.text, current, passage.range).catch(() => null);
    if (!found) {
      this.applyError = "The selected passage changed after the rewrite, so it can’t be replaced. Select it again and rewrite.";
      this.changed();
      return false;
    }
    this.applyError = undefined;
    const replacement = await engine.fit(this.output, passage.text);
    if (inPlace) {
      this.applied = { side: passage.side, previousText: current };
      const match = await counterpart(passage.side, found, doc);
      const earlier = aiHooks.takeRewrites?.(doc, passage.side, found);
      doc.replace(found, passage.side, replacement);
      const inserted = mkRange(found.location, replacement.length);
      aiHooks.recordRewrite?.(doc, { side: passage.side, range: inserted, original: passage.text, rewrite: replacement, label: this.appliedLabel, earlier });
      passageLinks(doc).linkAcceptedRewrite(passage.side, inserted, match);
      // Rewriting again now targets the new text.
      const updated: Passage = { side: passage.side, range: inserted, text: replacement };
      this.setPassage(updated);
      this.outputPassage = updated;
    } else {
      const otherSide = other(passage.side);
      const edited = replacing(found, current, replacement);
      if (edited === undefined) return false;
      this.applied = { side: otherSide, previousText: doc.text(otherSide) };
      doc.setText(edited, otherSide);
      // The copy's passage keeps what it said before (still on its own side).
      aiHooks.recordRewrite?.(doc, { side: otherSide, range: mkRange(found.location, replacement.length), original: passage.text, rewrite: replacement, label: this.appliedLabel });
      if (doc.mode === "edit") doc.mode = "split";
    }
    this.changed();
    return true;
  }

  revert(doc = this.doc) {
    if (!this.applied) return;
    doc.setText(this.applied.previousText, this.applied.side);
    this.applied = undefined;
    this.changed();
  }

  /** Whether the suggestions feature can show a passage result in the text. */
  get canReviewInText() { return !!aiHooks.reviewInText; }

  /** Turns the sheet's passage result into an inline suggestion, so it can be reviewed (and accepted or rejected) where it goes. */
  async reviewPassageInText(tab: Tab): Promise<boolean> {
    const passage = this.outputPassage;
    const doc = tab.doc;
    if (!passage || !this.output.trim() || !aiHooks.reviewInText) return false;
    const found = await engine.locate(passage.text, doc.text(passage.side), passage.range).catch(() => null);
    if (!found) {
      this.applyError = "The selected passage changed after the rewrite, so it can’t be reviewed in place. Select it again and rewrite.";
      this.changed();
      return false;
    }
    this.applyError = undefined;
    this.keepEdits();
    const series = this.versions("rewrite");
    const index = series.findIndex((h) => h.id === this.shownVersion.rewrite);
    const versions: ReviewVersion[] = index >= 0
      // The passage's versions come along, so the card can switch between them.
      ? series.map((h) => ({ text: h.text, label: h.label, date: h.date, duration: h.duration, didAudit: h.didAudit, truncation: h.truncation }))
      : [{ text: this.output, label: this.history.find((h) => h.task === "rewrite")?.label ?? "", date: Date.now(), duration: this.duration, didAudit: this.didAudit }];
    return aiHooks.reviewInText(tab, { side: passage.side, range: found, original: passage.text, versions, shownIndex: Math.max(0, index) });
  }

  // MARK: Saved sessions

  /** Results, references or notes worth keeping in this tab. */
  get hasWork() { return this.history.length > 0 || this.references.attachedItems.length > 0 || !!this.extraNotes; }

  /** The choices and every result, for a saved session (SessionManifest.AIState). Edits made to the output on show go with its version. */
  snapshot(): AIState {
    let items = this.history;
    const id = this.shownVersion.rewrite;
    if (!this.isRunning && this.output && id) items = items.map((h) => (h.id === id ? { ...h, text: this.output } : h));
    return {
      task: this.task, source: this.source, leftWeight: this.leftWeight, strength: this.strength, promptID: this.promptID,
      providerID: this.providerID, avoidAITells: this.avoidAITells, academicVoice: this.academicVoice, secondPass: this.secondPass,
      preserveFormatting: this.preserveFormatting, useCustomTemperature: this.useCustomTemperature, temperature: this.temperature,
      summaryDetail: this.summaryDetail, summaryFocus: this.summaryFocus, includeOtherSide: this.includeOtherSide,
      passageWeight: this.passageWeight, extraNotes: this.extraNotes, history: items.map(resultState),
      shownRewrite: this.shownVersion.rewrite, shownSummary: this.shownVersion.summary,
    };
  }

  /** Puts back a saved session's choices and results, showing the versions that were on show. */
  restore(state: AIState) {
    this.stop();
    this.job = undefined;
    const { task, extraNotes, history, shownRewrite, shownSummary, ...choices } = state;
    this.set({ ...defaults, ...choices });
    this.extraNotes = extraNotes ?? "";
    this.history = (history ?? []).map(historyItem);
    this.resultSubject = {};
    this.shownVersion = {};
    this.output = "";
    this.outputPassage = undefined;
    this.summary = "";
    this.applied = undefined;
    this.phase = "idle";
    for (const id of [shownSummary, shownRewrite]) {
      const item = id ? this.history.find((h) => h.id === id) : undefined;
      if (item) this.restoreVersion(item);
    }
    this.task = task ?? "rewrite";
    this.changed();
  }

  /** Tests: pretend the model returned `text` for the current target. */
  setResultForTesting(text: string, label = "Test") {
    this.keepEdits();
    this.output = text;
    this.outputPassage = this.rewritesSelection ? this.passage : undefined;
    if (this.outputPassage) this.lastSourceText = this.outputPassage.text;
    this.resultSubject = { ...this.resultSubject, rewrite: this.subjectFor(this.outputPassage) };
    this.runTask = "rewrite";
    this.finish(label);
  }

  /** Tests: pretend the model returned `text` as a difference summary. */
  setSummaryForTesting(text: string, label = "Test") {
    this.summary = text;
    this.resultSubject = { ...this.resultSubject, summary: { kind: "summary" } };
    this.runTask = "summary";
    this.finish(label);
  }
}

/** The open comments on a passage, as instructions for the model (the user's notes on that text, e.g. “too formal here”). */
export function commentNotes(passage: Passage, doc: DiffDocument): string {
  const notes = commentsOf(doc).comments
    .filter((c) => c.side === passage.side && !c.isDetached && !c.isResolved && !c.isBlank && intersects(c.range, passage.range))
    .sort((a, b) => a.range.location - b.range.location)
    .map((c) => `- On “${c.snippet}”: ${c.body.trim()}`);
  return notes.length ? "The user left these comments on the passage. Address each one in the rewrite:\n" + notes.join("\n") : "";
}

// MARK: Session JSON (mirrors SessionManifest.AIState / ResultState; dates ISO 8601, durations in seconds)

export type PassageState = { side: Side; location: number; length: number; text: string };
export type SubjectState = { kind: "text" | "passage" | "summary"; source?: RewriteSource; side?: Side; text?: string };
export type ResultState = {
  id: string; task: AITask; text: string; label: string; date: string; passage?: PassageState; sourceText: string;
  subject: SubjectState; duration?: number; didAudit: boolean; truncation?: RewriteTruncation; outputBudget: number;
};
export type AIState = Choices & {
  task: AITask; extraNotes: string;
  /** Newest first. */
  history: ResultState[];
  shownRewrite?: string; shownSummary?: string;
};
export type { ReferenceState };

function resultState(item: HistoryItem): ResultState {
  const s = item.subject;
  return {
    id: item.id, task: item.task, text: item.text, label: item.label, date: new Date(item.date).toISOString(),
    passage: item.passage && { side: item.passage.side, location: item.passage.range.location, length: item.passage.range.length, text: item.passage.text },
    sourceText: item.sourceText,
    subject: s.kind === "text" ? { kind: "text", source: s.source } : s.kind === "passage" ? { kind: "passage", side: s.side, text: s.text } : { kind: "summary" },
    duration: item.duration, didAudit: item.didAudit, truncation: item.truncation, outputBudget: item.outputBudget,
  };
}

function historyItem(s: ResultState): HistoryItem {
  const subject: Subject = s.subject.kind === "text" ? { kind: "text", source: s.subject.source ?? "both" }
    : s.subject.kind === "passage" ? { kind: "passage", side: s.subject.side ?? "left", text: s.subject.text ?? "" } : { kind: "summary" };
  return {
    id: s.id, task: s.task, text: s.text, label: s.label, date: Date.parse(s.date) || Date.now(),
    passage: s.passage && { side: s.passage.side, range: mkRange(s.passage.location, s.passage.length), text: s.passage.text },
    sourceText: s.sourceText ?? "", subject, duration: s.duration, didAudit: !!s.didAudit, truncation: s.truncation, outputBudget: s.outputBudget ?? 0,
  };
}

// MARK: One session per tab

const sessions = new WeakMap<DiffDocument, RewriteSession>();
/** The AI session of a tab's document (created by the tab setup in AIFeature). */
export const rewriteSession = (doc: DiffDocument) => sessions.get(doc);
export function attachSession(doc: DiffDocument, openDocuments: () => DiffDocument[]): RewriteSession {
  let s = sessions.get(doc);
  if (!s) { s = new RewriteSession(doc, openDocuments); sessions.set(doc, s); }
  return s;
}
