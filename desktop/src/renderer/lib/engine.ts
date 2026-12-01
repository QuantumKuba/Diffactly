// Typed access to the Swift engine (DiffactlyCore via `diffactly rpc`).
// Shapes mirror the Swift types' JSON; ranges are UTF-16 like JS strings.
import { native } from "./platform";
import type { Range } from "./range";

export type DiffLevel = "smart" | "word" | "character";
export type DiffOptions = {
  level: DiffLevel;
  ignoreWhitespace: boolean;
  ignoreCase: boolean;
  ignoreQuotes: boolean;
  ignoreDashes: boolean;
  ignoredStrings: string[];
  detectMoves: boolean;
};
export const defaultOptions = (): DiffOptions => ({
  level: "smart", ignoreWhitespace: false, ignoreCase: false, ignoreQuotes: false, ignoreDashes: false, ignoredStrings: [], detectMoves: true,
});

export type RowKind = "unchanged" | "modified" | "removed" | "added";
export type DiffSegment = { text: string; isChanged: boolean };
export type DiffLine = { number: number; text: string; segments: DiffSegment[] };
export type DiffRow = { id: number; kind: RowKind; left?: DiffLine; right?: DiffLine; moveID?: number; hasIgnoredDifferences: boolean };
/** Closed range [lower, upper] as Swift encodes ClosedRange. */
export type Lines = [number, number];
export type DiffHunk = { id: number; rowRange: [number, number]; leftLines?: Lines; rightLines?: Lines };
export type DiffMove = { id: number; from: Lines; to: Lines; similarity: number };
export type DiffRelation = { id: number; left: number; right: number; similarity: number };
export type DiffStats = {
  unchangedLines: number; modifiedLines: number; removedLines: number; addedLines: number; movedLines: number;
  removedWords: number; addedWords: number; removedCharacters: number; addedCharacters: number;
  leftLineCount: number; rightLineCount: number; similarity: number; lineEndingsDiffer: boolean; trailingNewlineDiffers: boolean;
};
export type DiffResult = {
  rows: DiffRow[]; hunks: DiffHunk[]; moves: DiffMove[]; relations: DiffRelation[]; stats: DiffStats; options: DiffOptions;
  leftHasTrailingNewline: boolean; rightHasTrailingNewline: boolean;
};
export const removals = (s: DiffStats) => s.removedLines + s.modifiedLines;
export const additions = (s: DiffStats) => s.addedLines + s.modifiedLines;
export const isIdentical = (r: DiffResult) => r.hunks.length === 0;
export const isChange = (row: DiffRow) => row.kind !== "unchanged";

export const emptyStats = (): DiffStats => ({
  unchangedLines: 0, modifiedLines: 0, removedLines: 0, addedLines: 0, movedLines: 0, removedWords: 0, addedWords: 0,
  removedCharacters: 0, addedCharacters: 0, leftLineCount: 0, rightLineCount: 0, similarity: 1, lineEndingsDiffer: false,
  trailingNewlineDiffers: false,
});
export const emptyResult = (): DiffResult => ({
  rows: [], hunks: [], moves: [], relations: [], stats: emptyStats(), options: defaultOptions(),
  leftHasTrailingNewline: false, rightHasTrailingNewline: false,
});

export type TextCounts = { words: number; characters: number; lines: number };
export type TellCategory = "vocabulary" | "phrase" | "structure" | "chatbot";
export type TellsReport = {
  hits: { text: string; category: TellCategory; range: Range }[];
  wordCount: number; emDashes: number; burstinessCV: number; hasUniformCadence: boolean;
  density: number; level: "low" | "some" | "high"; levelTitle: string;
  topPhrases: { phrase: string; count: number }[];
};
export const emptyTells = (): TellsReport => ({
  hits: [], wordCount: 0, emDashes: 0, burstinessCV: 0, hasUniformCadence: false, density: 0, level: "low", levelTitle: "", topPhrases: [],
});
export type WordShift = { word: string; leftCount: number; rightCount: number };
export type Bucket = { id: number; start: number; end: number; removed: number; added: number; modified: number; moved: number; firstRow: number; firstChangedRow?: number };
export type InsightCategory = "unchanged" | "modified" | "removed" | "added" | "moved";
export type Slice = { category: InsightCategory; lines: number };
export type UnifiedLine = { kind: "context" | "removed" | "added"; leftNumber: number | null; rightNumber: number | null; rowID: number; moveID: number | null };

export type Analysis = {
  result: DiffResult;
  wordShifts: WordShift[];
  changeMap: Bucket[];
  composition: Slice[];
  unified: UnifiedLine[];
  leftTells: TellsReport;
  rightTells: TellsReport;
  leftCounts: TextCounts;
  rightCounts: TextCounts;
};

export type Messages = { context: string; system: string; user: string; estimatedTokens: number };
export type Markup = "plain" | "latex";
export type ReferenceDocument = { name: string; text: string };
export type RewriteSource = "left" | "both" | "right";
export type RewriteStrength = "light" | "moderate" | "strong";
export type RewriteSpec = {
  leftText: string; rightText: string; leftTitle?: string; rightTitle?: string; source: RewriteSource; leftWeight?: number;
  strength: RewriteStrength; instructions: string; extraNotes?: string; avoidAITells?: boolean; preserveFormatting?: boolean;
  references?: ReferenceDocument[]; markup?: Markup; academic?: boolean;
};
export type SelectionRewriteSpec = {
  documentText: string; documentTitle?: string; fileName?: string; range: Range; otherText?: string; otherTitle?: string;
  counterpart?: string; counterpartIsMarked?: boolean; markedExcerpts?: string[]; passageWeight?: number;
  strength: RewriteStrength; instructions: string; extraNotes?: string; avoidAITells?: boolean;
  references?: ReferenceDocument[]; markup?: Markup; academic?: boolean;
};
export type SummaryDetail = "brief" | "detailed";
export type SummaryFocus = "meaning" | "everything";
export type SummarySpec = {
  leftText: string; rightText: string; leftTitle?: string; rightTitle?: string; options?: DiffOptions;
  detail: SummaryDetail; focus: SummaryFocus; extraNotes?: string; references?: ReferenceDocument[];
};
export type PassageMatch = { lines: number[]; text: string; isIdentical: boolean; isMarked: boolean };
export type TrackOutcome = { kind: "intact" | "edited"; range: Range } | { kind: "removed" };
export type Change = { old: Range; new: Range };

export type ProviderKind = "openAI" | "anthropic" | "gemini" | "openRouter" | "lmStudio" | "oMLX" | "ollama" | "llamaCpp" | "custom";
export type ThinkingEffort = "full" | "medium" | "low" | "off";
export type Endpoint = { kind: ProviderKind; baseURL: string; apiKey: string; model: string; thinking?: ThinkingEffort };
export type LLMMessage = { role: "user" | "assistant"; content: string };
export type LLMRequest = { context?: string; system: string; messages: LLMMessage[]; temperature?: number; maxTokens?: number };
export type StreamEvent = { text?: string; reasoning?: string; truncated?: boolean };
export type ModelInfo = { id: string; contextLength?: number };

export type Catalog = {
  providers: {
    id: ProviderKind; title: string; apiStyle: "openAI" | "anthropic" | "gemini"; isLocal: boolean; requiresAPIKey: boolean;
    defaultBaseURL: string; defaultModel: string; apiKeyHelp: string; thinkingOptions: ThinkingEffort[];
  }[];
  thinking: { id: ThinkingEffort; title: string; tokenBudget?: number }[];
  strengths: { id: RewriteStrength; title: string; summary: string }[];
  levels: { id: DiffLevel; title: string }[];
  transforms: { id: string; title: string }[];
  summaryDetails: { id: SummaryDetail; title: string }[];
  summaryFocuses: { id: SummaryFocus; title: string }[];
  tellCategories: { id: TellCategory; title: string }[];
  placeholders: string[];
  academicPhrases: string[];
  limits: { referenceCharacters: number; summaryFullText: number; summaryPatch: number; selectionDocument: number; selectionOther: number; passageMatch: number };
  markers: { start: string; end: string };
  version: string;
};

const call = <T>(method: string, params: object = {}): Promise<T> => native.engine.call(method, params) as Promise<T>;

let catalogPromise: Promise<Catalog> | undefined;

export const engine = {
  catalog: () => (catalogPromise ??= call<Catalog>("catalog")),

  analyze: (left: string, right: string, options: DiffOptions) => call<Analysis>("analyze", { left, right, options }),
  compare: (left: string, right: string, options: DiffOptions) => call<DiffResult>("compare", { left, right, options }),
  inlineChanges: (left: string, right: string, options?: DiffOptions) =>
    call<{ kind: "equal" | "removed" | "added"; text: string }[]>("inlineChanges", { left, right, options }),
  patch: (left: string, right: string, options: DiffOptions, leftLabel: string, rightLabel: string, context = 3) =>
    call<string>("patch", { left, right, options, leftLabel, rightLabel, context }),
  transform: (text: string, transform: string) => call<string>("transform", { text, transform }),
  counts: (texts: string[]) => call<TextCounts[]>("counts", { texts }),

  tells: (text: string) => call<TellsReport>("tells", { text }),
  verify: (source: string, result: string) =>
    call<{ sourceNumberCount: number; missingNumbers: string[]; burstinessCV: number; allNumbersPreserved: boolean }>("verify", { source, result }),
  missingNumbers: (source: string, target: string) => call<string[]>("missingNumbers", { source, target }),
  academicFlags: (text: string) => call<string[]>("academicFlags", { text }),
  markup: (text: string, fileName?: string) => call<Markup>("markup", { text, fileName }),

  rewriteMessages: (spec: RewriteSpec) => call<Messages>("rewriteMessages", { spec }),
  rewriteAudit: (draft: string, spec: RewriteSpec, flagged: string[] = [], missingNumbers: string[] = []) =>
    call<Messages>("rewriteAudit", { draft, spec, flagged, missingNumbers }),
  clean: (text: string) => call<string>("clean", { text }),
  summaryMessages: (spec: SummarySpec) => call<Messages>("summaryMessages", { spec }),
  summaryIncludesFullTexts: (spec: SummarySpec) => call<boolean>("summaryIncludesFullTexts", { spec }),
  selectionMessages: (spec: SelectionRewriteSpec) => call<Messages & { passage: string; blendsCounterpart: boolean }>("selectionMessages", { spec }),
  selectionAudit: (draft: string, spec: SelectionRewriteSpec, flagged: string[] = [], missingNumbers: string[] = []) =>
    call<Messages>("selectionAudit", { draft, spec, flagged, missingNumbers }),
  referenceBlock: (references: ReferenceDocument[]) => call<string>("referenceBlock", { references }),
  outputBudget: (p: { answerTokens: number; cloud: number; inputTokens: number; contextLength?: number; isLocal: boolean }) =>
    call<number>("outputBudget", p),

  fit: (replacement: string, original: string) => call<string>("fit", { replacement, original }),
  locate: (passage: string, text: string, near: Range) => call<Range | null>("locate", { passage, text, near }),
  counterpart: (p: { fromLeft: boolean; range: Range; text: string; otherText: string; options: DiffOptions }) =>
    call<PassageMatch | null>("counterpart", p),
  marked: (ranges: Range[], otherText: string, passage = "") => call<PassageMatch | null>("marked", { ranges, otherText, passage }),
  /** Follows many passages through one edit of a text. */
  track: (old: string, next: string, items: { range: Range; passage: string }[]) =>
    call<{ change: Change; items: TrackOutcome[] }>("track", { old, new: next, items }),
  shift: (location: number, change: Change) => call<number>("shift", { location, change }),
  alignMap: (range: Range, old: string, next: string) => call<Range | null>("alignMap", { range, old, new: next }),
  trimmed: (range: Range, text: string) => call<Range>("trimmed", { range, text }),

  models: (endpoint: Endpoint) => call<ModelInfo[]>("models", { endpoint }),
  /** Streams a model's answer; abort the signal to stop it. */
  stream: (endpoint: Endpoint, request: LLMRequest, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) =>
    native.engine.stream("stream", { endpoint, request }, onEvent as (e: unknown) => void,
      signal && ((cancel) => { if (signal.aborted) cancel(); else signal.addEventListener("abort", cancel, { once: true }); })) as Promise<{ text: string; truncated: boolean }>,
};

/** True when an engine call failed because it was cancelled. */
export const isCancelled = (e: unknown) => e instanceof Error && (e.name === "AbortError" || /cancelled/.test(e.message));

/** A readable message from an engine or IPC failure (Electron prefixes the channel name). */
export function errorMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  return raw.replace(/^Error invoking remote method '[^']+': /, "").replace(/^(Error|NotTextError): /, "");
}
