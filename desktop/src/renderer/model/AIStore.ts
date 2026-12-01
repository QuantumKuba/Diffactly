// App-wide AI settings: providers (API keys in the OS keystore) and the user's
// prompts. Port of AIStore.swift.
import { Observable, uuid } from "../lib/observable";
import { prefs } from "../lib/prefs";
import { native } from "../lib/platform";
import { engine, type Catalog, type Endpoint, type ModelInfo, type ProviderKind, type ThinkingEffort } from "../lib/engine";

/** One configured AI service: a cloud API or a local server (same JSON as the macOS app's AIProvider). */
export type AIProvider = {
  id: string;
  name: string;
  kind: ProviderKind;
  baseURL: string;
  model: string;
  /** Models last fetched from the server, offered in pickers. */
  knownModels: string[];
  /** Context windows the server reported, by model. */
  contextLengths?: Record<string, number>;
  /** How much a reasoning model may think (undefined means Full). */
  thinkingEffort?: ThinkingEffort;
};

export type KindInfo = Catalog["providers"][number];

export const displayName = (p: AIProvider) => p.name.trim() || kindInfo(p.kind)?.title || p.kind;
export const thinking = (p: AIProvider): ThinkingEffort => p.thinkingEffort ?? "full";
/** The chosen model's context window, when known. */
export const contextLength = (p: AIProvider): number | undefined => p.contextLengths?.[p.model];

/** The provider with a server's model list (and their context windows). */
export function withModels(p: AIProvider, models: ModelInfo[]): AIProvider {
  const knownModels = models.map((m) => m.id);
  const lengths: Record<string, number> = {};
  for (const m of models) if (m.contextLength !== undefined && !(m.id in lengths)) lengths[m.id] = m.contextLength;
  return {
    ...p, knownModels,
    contextLengths: Object.keys(lengths).length ? lengths : undefined,
    model: p.model ? p.model : knownModels[0] ?? "",
  };
}

// MARK: Prompts

/** A rewrite style: a built-in preset or one the user wrote. */
export type RewritePreset = { id: string; name: string; instructions: string; isBuiltIn?: boolean };

export const humanizeID = "builtin.humanize";
export const academicID = "builtin.academic";

export const builtInPrompts: RewritePreset[] = [
  { id: humanizeID, name: "Humanize", isBuiltIn: true, instructions: "Rewrite the text so it reads as naturally human-written. Strip the signs of AI writing (stock vocabulary, formulaic contrasts, throat-clearing openers, participial -ing tails, summary endings, and chatbot residue) and vary sentence lengths and openings naturally, while keeping every fact, number, and nuance in the writer's voice." },
  { id: academicID, name: "Academic Humanize", isBuiltIn: true, instructions: "Edit this scholarly text (a paper, thesis, rebuttal or funding proposal) so it reads as careful human academic writing. Strip the signs of AI writing and academic padding, match every claim to the evidence the text gives for it, and keep the precise, neutral register, the calibrated hedging, and every number, equation and citation exactly as they are. Follow the “Academic voice” rules below." },
  { id: "builtin.paraphrase", name: "Paraphrase", isBuiltIn: true, instructions: "Paraphrase the text: express the same content in clearly different wording, clause order, and sentence structure, so the result is not a near-copy of the source, while every point, number, and nuance stays exactly the same." },
  { id: "builtin.polish", name: "Polish", isBuiltIn: true, instructions: "Correct grammar, spelling, punctuation and awkward phrasing, and smooth the flow between sentences. Do not change the content, the structure or the tone." },
  { id: "builtin.concise", name: "Make Concise", isBuiltIn: true, instructions: "Make the text noticeably shorter and tighter, roughly a third shorter. Remove padding, repetition and throat-clearing. Keep every substantive point." },
  { id: "builtin.simplify", name: "Plain Language", isBuiltIn: true, instructions: "Rewrite in plain language that a general reader understands on first read: short common words, one idea per sentence, jargon explained or replaced. Keep it accurate and don't talk down to the reader." },
  { id: "builtin.formal", name: "Formal", isBuiltIn: true, instructions: "Rewrite in a formal, professional register suitable for academic or business writing: precise and measured, with no slang or contractions, and without stiff filler or jargon for its own sake." },
  { id: "builtin.casual", name: "Conversational", isBuiltIn: true, instructions: "Rewrite in a relaxed, conversational register, as a knowledgeable person would explain it to a colleague. Use contractions and everyday words. Keep it accurate." },
];

// MARK: Catalog (provider kinds come from the engine)

let catalog: Catalog | undefined;
/** Provider kinds, thinking efforts, strengths… once the engine answered (see `loadCatalog`). */
export const currentCatalog = () => catalog;
export const kindInfo = (kind: ProviderKind) => catalog?.providers.find((p) => p.id === kind);

const Keys = { providers: "ai.providers", prompts: "ai.customPrompts" };

export class AIStore extends Observable {
  private _providers: AIProvider[] = prefs.get<AIProvider[]>(Keys.providers, []);
  private _prompts: RewritePreset[] = prefs.get<RewritePreset[]>(Keys.prompts, []);
  /** Bumped when a key changes so views showing "key saved" refresh. */
  keyRevision = 0;

  constructor() {
    super();
    void engine.catalog().then((c) => { catalog = c; this.changed(); }, () => {});
  }

  get providers() { return this._providers; }
  set providers(v: AIProvider[]) { this._providers = v; prefs.set(Keys.providers, v); this.changed(); }
  get customPrompts() { return this._prompts; }
  set customPrompts(v: RewritePreset[]) { this._prompts = v; prefs.set(Keys.prompts, v); this.changed(); }

  get allPrompts() { return [...builtInPrompts, ...this._prompts]; }
  prompt(id: string | undefined) { return this.allPrompts.find((p) => p.id === id); }
  provider(id: string | undefined) { return this._providers.find((p) => p.id === id); }

  update(provider: AIProvider) {
    const i = this._providers.findIndex((p) => p.id === provider.id);
    if (i < 0 || JSON.stringify(this._providers[i]) === JSON.stringify(provider)) return;
    this.providers = this._providers.map((p, j) => (j === i ? provider : p));
  }

  addProvider(kind: ProviderKind): AIProvider {
    const info = kindInfo(kind);
    const title = info?.title ?? kind;
    const sameKind = this._providers.filter((p) => p.kind === kind).length;
    const provider: AIProvider = {
      id: uuid(), kind, name: sameKind > 0 ? `${title} ${sameKind + 1}` : title,
      baseURL: info?.defaultBaseURL ?? "", model: info?.defaultModel ?? "", knownModels: [],
    };
    this.providers = [...this._providers, provider];
    return provider;
  }

  removeProvider(id: string) {
    this.providers = this._providers.filter((p) => p.id !== id);
    void native.secrets.set(id, "");
    this.keyRevision++;
    this.changed();
  }

  async endpoint(provider: AIProvider): Promise<Endpoint> {
    return { kind: provider.kind, baseURL: provider.baseURL, apiKey: await this.apiKey(provider.id), model: provider.model, thinking: thinking(provider) };
  }

  // MARK: API keys (the OS keystore, never the preferences)

  apiKey(id: string): Promise<string> { return native.secrets.get(id).catch(() => ""); }

  async setAPIKey(key: string, id: string) {
    await native.secrets.set(id, key.trim());
    this.keyRevision++;
    this.changed();
  }

  // MARK: Prompts

  addPrompt(base?: RewritePreset): RewritePreset {
    const prompt: RewritePreset = {
      id: `custom.${uuid()}`,
      name: base ? `${base.name} (Copy)` : "New Prompt",
      instructions: base?.instructions ?? "Rewrite the text so that …",
    };
    this.customPrompts = [...this._prompts, prompt];
    return prompt;
  }

  updatePrompt(prompt: RewritePreset) {
    if (prompt.isBuiltIn) return;
    const i = this._prompts.findIndex((p) => p.id === prompt.id);
    if (i < 0 || JSON.stringify(this._prompts[i]) === JSON.stringify(prompt)) return;
    this.customPrompts = this._prompts.map((p, j) => (j === i ? prompt : p));
  }

  removePrompt(id: string) { this.customPrompts = this._prompts.filter((p) => p.id !== id); }

  // MARK: Local servers

  /**
   * Probes the default ports of LM Studio, oMLX, Ollama and llama.cpp and adds
   * every server that answers (and isn't configured yet). Returns the names of
   * the servers found.
   */
  async detectLocalServers(): Promise<string[]> {
    const c = catalog ?? (catalog = await engine.catalog());
    const kinds = c.providers.filter((k) => k.isLocal);
    const results = await Promise.all(kinds.map(async (k) => {
      const probe = engine.models({ kind: k.id, baseURL: k.defaultBaseURL, apiKey: "", model: "" });
      // shortcut: the engine call isn't cancelled after the timeout, it just stops being waited for.
      const timeout = new Promise<undefined>((r) => setTimeout(r, 1500));
      try { return { k, models: await Promise.race([probe, timeout]) }; } catch { return { k, models: undefined }; }
    }));
    const names: string[] = [];
    let providers = this._providers;
    for (const { k, models } of results.sort((a, b) => a.k.title.localeCompare(b.k.title))) {
      if (!models) continue;
      names.push(k.title);
      const i = providers.findIndex((p) => p.kind === k.id && p.baseURL === k.defaultBaseURL);
      if (i >= 0) providers = providers.map((p, j) => (j === i ? withModels(p, models) : p));
      else providers = [...providers, withModels({ id: uuid(), kind: k.id, name: k.title, baseURL: k.defaultBaseURL, model: k.defaultModel, knownModels: [] }, models)];
    }
    if (names.length) this.providers = providers;
    return names;
  }
}

export const aiStore = new AIStore();

/** "A, B and C". */
export function listFormat(items: string[]) {
  return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(items);
}
