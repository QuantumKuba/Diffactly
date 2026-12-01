// Runs one rewrite: a draft and, depending on the settings, a checking pass.
// Shared by the AI sheet and inline suggestions, which only differ in where the
// streaming text and progress go. Port of RewriteRunner.swift.
import { engine, type Endpoint, type LLMRequest, type Messages } from "../lib/engine";
import { contextLength, kindInfo, type AIProvider } from "./AIStore";

/** How the output token limit cut a run short. */
export type RewriteTruncation =
  /** The budget ran out while the model was still thinking: no answer at all. */
  | "thinking"
  /** The answer started but is cut off. */
  | "answer"
  /** The second pass ran out while thinking, so the result is the first draft. */
  | "secondPass";

/** When to run the second, checking pass of a rewrite. */
export type SecondPassMode = "off" | "auto" | "always";
export const secondPassModes: { id: SecondPassMode; title: string }[] = [
  { id: "off", title: "Off" }, { id: "auto", title: "If tells remain" }, { id: "always", title: "Always" },
];

export type Stage = "drafting" | "auditing";

/** Progress reported while a rewrite streams. */
export type RunnerUpdate =
  | { kind: "stage"; stage: Stage }
  /** The cleaned answer so far. */
  | { kind: "text"; text: string }
  /** Whether the model is reasoning before answering, and how much it has written. */
  | { kind: "thinking"; thinking: boolean; characters: number }
  /** The output token limit of the request now running. */
  | { kind: "budget"; tokens: number };

export type RewriteJob = {
  endpoint: Endpoint;
  first: Messages;
  audit: (draft: string, flagged: string[], missingNumbers: string[]) => Promise<Messages>;
  secondPass: SecondPassMode;
  checkTells: boolean;
  /** The rewrite follows the academic rules, so the draft is also checked for academic padding and for any em dash. */
  academic?: boolean;
  sourceUsesDashes: boolean;
  sourceText?: string;
  temperature?: number;
  maxTokens: number;
};

export type RewriteOutcome = { text: string; truncation?: RewriteTruncation; didAudit: boolean };

/**
 * Streams the draft, then runs the second pass when it's always on, or when the
 * scan still finds tells or missing numbers. Rejects when `signal` aborts.
 */
export async function runRewrite(job: RewriteJob, update: (u: RunnerUpdate) => void, signal?: AbortSignal): Promise<RewriteOutcome> {
  update({ kind: "stage", stage: "drafting" });
  const { text: draft, truncated: draftCut } = await streamAnswer(job.endpoint, request(job.first, job.temperature, job.maxTokens), update, signal);
  signal?.throwIfAborted();
  let truncation: RewriteTruncation | undefined = draftCut ? (draft ? "answer" : "thinking") : undefined;

  const scan = await engine.tells(draft);
  const flagged = scan.topPhrases.map((p) => p.phrase);
  if (job.checkTells && !job.sourceUsesDashes && scan.emDashes > 0) flagged.push("—");
  let academicFlagged: string[] = [];
  if (job.academic) {
    academicFlagged = (await engine.academicFlags(draft)).filter((p) => !flagged.includes(p));
    if (scan.emDashes > 0 && !flagged.includes("—")) academicFlagged.push("—");
    flagged.push(...academicFlagged);
  }
  const missingNumbers = job.sourceText ? await engine.missingNumbers(job.sourceText, draft) : [];
  const needsAutoAudit = missingNumbers.length > 0 || academicFlagged.length > 0
    || (job.checkTells && (flagged.length > 0 || scan.hasUniformCadence));
  const runAudit = !!draft && (job.secondPass === "always" || (job.secondPass === "auto" && needsAutoAudit));
  signal?.throwIfAborted();
  if (!runAudit) return { text: draft, truncation, didAudit: false };

  update({ kind: "stage", stage: "auditing" });
  const auditPrompt = await job.audit(draft, flagged, missingNumbers);
  const { text: revised, truncated: auditCut } = await streamAnswer(job.endpoint, request(auditPrompt, job.temperature, job.maxTokens), update, signal, true);
  signal?.throwIfAborted();
  // An empty audit keeps the draft.
  const text = revised || draft;
  if (!revised) update({ kind: "text", text: draft });
  if (auditCut) truncation = revised ? "answer" : (truncation ?? "secondPass");
  return { text, truncation, didAudit: true };
}

export function request(m: Messages, temperature: number | undefined, maxTokens: number): LLMRequest {
  return { context: m.context, system: m.system, messages: [{ role: "user", content: m.user }], temperature, maxTokens };
}

/**
 * Streams one request, reporting the cleaned text and the "thinking" state, and
 * returns the final cleaned text. With `keepUntilText`, no text is reported
 * until the new answer starts (a second pass shouldn't blank the draft while
 * the model thinks).
 */
export async function streamAnswer(endpoint: Endpoint, req: LLMRequest, update: (u: RunnerUpdate) => void, signal?: AbortSignal, keepUntilText = false): Promise<{ text: string; truncated: boolean }> {
  let raw = "", reasoning = 0, truncated = false, last = 0, cleaning = false, again = false, done = false;
  update({ kind: "budget", tokens: req.maxTokens ?? 8192 });
  update({ kind: "thinking", thinking: false, characters: 0 });
  const report = (cleaned: string, source: string) => {
    if (!(keepUntilText && !cleaned)) update({ kind: "text", text: cleaned });
    const inlineThinking = source.includes("<think>") && !source.includes("</think>");
    update({ kind: "thinking", thinking: !cleaned && (reasoning > 0 || inlineThinking), characters: reasoning });
  };
  // Cleaning runs in the engine; one at a time, always on the latest text.
  const publish = () => {
    last = Date.now();
    if (cleaning) { again = true; return; }
    cleaning = true;
    void (async () => {
      do {
        again = false;
        const source = raw;
        const cleaned = await engine.clean(source).catch(() => "");
        if (done) break;
        report(cleaned, source);
      } while (again);
      cleaning = false;
    })();
  };
  await engine.stream(endpoint, req, (e) => {
    if (e.text) raw += e.text;
    if (e.reasoning) reasoning += e.reasoning.length;
    if (e.truncated) truncated = true;
    // Repainting on every token is wasteful; ~20 fps is plenty.
    if (Date.now() - last > 50) publish();
  }, signal);
  done = true;
  const text = await engine.clean(raw);
  report(text, raw);
  update({ kind: "thinking", thinking: false, characters: reasoning });
  return { text, truncated };
}

/** Local servers get room for long thinking; see OutputBudget in the engine. */
export function outputBudget(answerTokens: number, cloud: number, input: Messages, provider: AIProvider): Promise<number> {
  return engine.outputBudget({
    answerTokens, cloud, inputTokens: input.estimatedTokens, contextLength: contextLength(provider), isLocal: kindInfo(provider.kind)?.isLocal ?? false,
  });
}

/** Output budget for rewriting one passage. */
export function passageBudget(passage: string, input: Messages, provider: AIProvider): Promise<number> {
  return outputBudget(Math.floor(passage.length / 4), Math.min(16_000, Math.max(6_144, Math.floor(passage.length / 2) + 4_096)), input, provider);
}

/** Whether a text writes em dashes, in its markup (LaTeX writes them as ---). */
export async function usesEmDashes(text: string, markup: "plain" | "latex"): Promise<boolean> {
  if (text.includes("—")) return true;
  return markup === "latex" && (await engine.tells(text)).emDashes > 0;
}
