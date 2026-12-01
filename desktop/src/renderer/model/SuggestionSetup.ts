// Asking the model for inline suggestions: starting one (at once, or after its
// settings card), regenerating, rewriting part of one on its own, and the AI
// sheet's "Review in Text". Port of the inline-suggestion parts of
// RewriteSession.swift and of SuggestionSetup.swift.
import { uuid } from "../lib/observable";
import { engine, errorMessage, isCancelled, type SelectionRewriteSpec } from "../lib/engine";
import { type Range, maxRange, range as mkRange, rangeEquals, substring } from "../lib/range";
import { other, type DiffDocument, type Side } from "./DiffDocument";
import { aiStore, thinking, type AIProvider } from "./AIStore";
import { basisDescription, counterpart, rewriteSession, showAI, strengthTitle, type RewriteSession, type ReviewVersion } from "./RewriteSession";
import { passageBudget, runRewrite, usesEmDashes } from "./RewriteRunner";
import { trimmedRange } from "./TextComment";
import { AISuggestion, fit, isRunning, replacing, suggestionsOf, type SuggestionSettings } from "./AISuggestion";

// MARK: Settings

export function suggestionSettings(session: RewriteSession, provider: AIProvider | undefined): SuggestionSettings {
  return {
    promptID: session.promptID, strength: session.strength, includeOtherSide: session.includeOtherSide, passageWeight: session.passageWeight,
    avoidAITells: session.avoidAITells, academic: session.appliesAcademic, secondPass: session.secondPass, extraNotes: session.extraNotes.trim(),
    providerID: provider?.id, model: provider?.model.trim() ?? "", thinking: provider ? thinking(provider) : undefined,
    temperature: session.useCustomTemperature ? session.temperature : undefined,
  };
}

/** The settings changed since `s` was asked for (so regenerating would give a different answer). */
export function settingsChanged(session: RewriteSession, s: AISuggestion): boolean {
  return !!s.settings && JSON.stringify(suggestionSettings(session, session.resolvedProvider())) !== JSON.stringify(s.settings);
}

/** Why a suggestion in setup can't be started yet (undefined when it can). */
export function suggestionBlocker(session: RewriteSession): string | undefined {
  const provider = session.resolvedProvider();
  if (!provider) return "Add an AI provider in Settings first.";
  if (!provider.model.trim()) return "Choose a model first.";
  return undefined;
}

const usableProvider = (session: RewriteSession) => {
  const p = session.resolvedProvider();
  return p && p.model.trim() ? p : undefined;
};

// MARK: Asking

/**
 * Starts an inline suggestion for a passage with the current settings. Its
 * card opens at once and the answer streams into it; the text only changes
 * when the user accepts it. With `showingOptions` the card opens on its
 * settings instead and nothing is sent until the user starts it.
 *
 * A selection inside a passage that already has a finished suggestion doesn't
 * replace it: the whole passage asks for another version, and part of it is
 * carried over to the suggestion's text and offered in its card as a part to
 * rewrite on its own.
 */
export async function suggest(doc: DiffDocument, side: Side, range: Range, text: string, showingOptions = false) {
  const session = rewriteSession(doc);
  if (!text.trim() || !session) return;
  const model = suggestionsOf(doc);
  await model.settled();
  const existing = model.enclosing(range, side);
  if (existing?.canRefine) {
    const local = mkRange(range.location - existing.range.location, range.length);
    const passage = trimmedRange(mkRange(0, existing.original.length), existing.original);
    if (rangeEquals(trimmedRange(local, existing.original), passage)) {
      if (!showingOptions) regenerate(existing, doc);
      model.present(existing.id, true);
      return;
    }
    // When it can't be carried over (it lands on a part that's already rewritten, say), the card opens for picking the words there.
    existing.proposedRefinement = await existing.versionRangeForPassage(local);
    existing.changed();
    model.present(existing.id, true);
    return;
  }
  if (showingOptions) { model.add(new AISuggestion(side, range, text, "configuring")); return; }
  const provider = usableProvider(session);
  // No model yet: the sheet explains how to connect one.
  if (!provider) { showAI(doc, "rewrite", true); return; }
  const s = new AISuggestion(side, range, text);
  model.add(s);
  start(s, provider, doc, session);
}

/** Sends a suggestion that was waiting in setup to the model. If its passage was edited meanwhile, a new suggestion for the passage as it reads now takes its place. */
export function startSuggestion(s: AISuggestion, doc: DiffDocument) {
  const session = rewriteSession(doc);
  const provider = session && usableProvider(session);
  if (!session || !provider || s.status !== "configuring" || suggestionsOf(doc).suggestion(s.id) !== s) return;
  const text = doc.text(s.side);
  if (maxRange(s.range) > text.length) return;
  const current = substring(text, s.range);
  if (current !== s.original) { void suggest(doc, s.side, s.range, current); return; }
  start(s, provider, doc, session);
}

/** Asks again with the current settings. A stale suggestion is replaced by a new one for the passage as it reads now. */
export function regenerate(s: AISuggestion, doc: DiffDocument) {
  const session = rewriteSession(doc);
  if (!session) return;
  if (s.status === "stale") {
    const text = doc.text(s.side);
    if (maxRange(s.range) <= text.length) void suggest(doc, s.side, s.range, substring(text, s.range));
    return;
  }
  const provider = usableProvider(session);
  if (!provider) { showAI(doc, "rewrite", true); return; }
  s.cancel();
  start(s, provider, doc, session);
}

/** Rewrites `range` of the version on show (in its text) on its own, as a part of the suggestion with versions of its own. */
export function refine(s: AISuggestion, range: Range, doc: DiffDocument) {
  const session = rewriteSession(doc);
  if (!session) return;
  const provider = usableProvider(session);
  if (!provider) { showAI(doc, "rewrite", true); return; }
  const part = s.addRefinement(range);
  if (part) start(part, provider, doc, session);
}

/** "Even mix with Original · 2 highlighted excerpts": the card's blend line. */
function basisLabel(spec: SelectionRewriteSpec, passage: string, weight: number, otherTitle: string): string | undefined {
  const parts: string[] = [];
  const own = passage.trim();
  const c = spec.counterpart?.trim();
  if (c && c !== own) parts.push(basisDescription(weight, otherTitle) + (spec.counterpartIsMarked ? " (highlighted)" : ""));
  const excerpts = (spec.markedExcerpts ?? []).filter((e) => e.trim() && e.trim() !== own).length;
  if (excerpts > 0) parts.push(`${excerpts} highlighted excerpt${excerpts === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" · ") : undefined;
}

export function start(s: AISuggestion, provider: AIProvider, doc: DiffDocument, session: RewriteSession) {
  s.settings = suggestionSettings(session, provider);
  const side = s.side;
  let refined: SelectionRewriteSpec | undefined;
  if (s.parent) {
    refined = refinementSpec(s, s.parent, doc, session);
    if (!refined) { s.status = { failed: "The suggestion this part belongs to has changed, so it can’t be rewritten." }; s.changed(); return; }
  }
  // A new version: earlier answers stay available in the card.
  const token = s.beginAnswer(`${session.styleName()} · ${strengthTitle(session.strength)} · ${provider.model}`);
  // Back on the newest answer, so the new one shows in the text.
  s.usesParentWording = false;
  const model = suggestionsOf(doc);
  model.statusChanged();
  const controller = new AbortController();
  s.job = controller;
  const range = { ...s.range };
  void (async () => {
    try {
      await session.references.refresh();
      const spec = refined ?? session.selectionSpec({ side, range, text: s.original }, doc, await counterpart(side, range, doc));
      const messages = await engine.selectionMessages(spec);
      s.updateAnswer(token, (a) => { a.basisLabel = basisLabel(spec, messages.passage, session.passageWeight, doc.title(other(side))); });
      const markup = spec.markup ?? await engine.markup(spec.documentText, spec.fileName);
      const outcome = await runRewrite({
        endpoint: await aiStore.endpoint(provider), first: messages,
        audit: (draft, flagged, missing) => engine.selectionAudit(draft, spec, flagged, missing),
        secondPass: session.secondPass, checkTells: session.avoidAITells, academic: session.appliesAcademic,
        sourceUsesDashes: await usesEmDashes(s.original, markup), sourceText: s.original,
        temperature: session.useCustomTemperature ? session.temperature : undefined,
        maxTokens: await passageBudget(s.original, messages, provider),
      }, (u) => {
        if (controller.signal.aborted) return;
        s.updateAnswer(token, (a) => {
          switch (u.kind) {
            case "stage":
              // An edit to the passage (stale) wins over progress.
              if (isRunning(a.status)) a.status = u.stage;
              if (u.stage === "auditing") a.didAudit = true;
              break;
            case "text": a.replacement = u.text; break;
            case "thinking": a.isThinking = u.thinking; a.reasoningCharacters = u.characters; break;
            case "budget": break;
          }
        });
      }, controller.signal);
      if (controller.signal.aborted) return;
      s.updateAnswer(token, (a) => {
        a.replacement = outcome.text;
        a.truncation = outcome.truncation;
        a.isComplete = true;
        a.duration = (Date.now() - a.startedAt) / 1000;
        if (!isRunning(a.status)) return;
        if (outcome.text.trim()) a.status = "ready";
        else if (outcome.truncation === "thinking") a.status = { failed: "The model spent its whole output budget thinking and never answered. Lower Thinking in the settings, or give a local model a bigger context window." };
        else a.status = { failed: "The model returned no text." };
      });
      s.answerFinished(token);
      if (s.job === controller) s.job = undefined;
      model.statusChanged();
    } catch (e) {
      if (controller.signal.aborted || isCancelled(e)) return;
      s.updateAnswer(token, (a) => { a.isThinking = false; if (isRunning(a.status)) a.status = { failed: errorMessage(e) }; });
      if (s.job === controller) s.job = undefined;
      model.statusChanged();
    }
  })();
}

/**
 * The request for a rewritten part: the side's text reads as if the suggestion
 * were accepted (with its other parts as chosen), and the part is the
 * selection. The other side isn't blended in: what lines up with the passage
 * there is for the whole passage, not this part.
 */
export function refinementSpec(part: AISuggestion, parent: AISuggestion, doc: DiffDocument, session: RewriteSession): SelectionRewriteSpec | undefined {
  const parts = parent.composedParts;
  const index = parts.findIndex((p) => p.refinement === part);
  if (index < 0) return undefined;
  const before = parts.slice(0, index).map((p) => p.text).join("");
  const after = parts.slice(index + 1).map((p) => p.text).join("");
  const combined = before + part.original + after;
  const documentText = replacing(parent.range, doc.text(parent.side), fit(combined, parent.original));
  if (documentText === undefined) return undefined;
  // `fit` swaps the combined text's own outer whitespace for the passage's.
  const leadingInPassage = parent.original.match(/^\s*/)![0].length;
  const leadingInCombined = combined.match(/^\s*/)![0].length;
  const location = parent.range.location + leadingInPassage + before.length - leadingInCombined;
  const spec = session.selectionSpec({ side: parent.side, range: parent.range, text: parent.original }, doc, undefined);
  return { ...spec, documentText, range: mkRange(location, part.original.length), counterpart: undefined, counterpartIsMarked: false };
}

/** Turns the sheet's passage result into an inline suggestion, so it can be reviewed (and accepted or rejected) where it goes. */
export function reviewInText(doc: DiffDocument, r: { side: Side; range: Range; original: string; versions: ReviewVersion[]; shownIndex: number }): boolean {
  const s = new AISuggestion(r.side, r.range, r.original, "ready");
  // The passage's versions come along, so the card can switch between them.
  s.adoptVersions(r.versions.map((v) => ({ id: uuid(), ...v })), Math.min(Math.max(r.shownIndex, 0), r.versions.length - 1));
  if (!s.versions.length) return false;
  suggestionsOf(doc).add(s);
  return true;
}
