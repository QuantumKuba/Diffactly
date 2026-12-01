// Settings (⌘, / Ctrl+,): AI providers, the user's own rewrite prompts and
// inline suggestion options. Port of AISettingsView.swift.
import { useEffect, useState } from "react";
import { useModel } from "../lib/observable";
import { engine, errorMessage, type ProviderKind } from "../lib/engine";
import { shortcut } from "../lib/platform";
import {
  aiStore, builtInPrompts, currentCatalog, displayName, humanizeID, kindInfo, listFormat, thinking, withModels,
  type AIProvider, type RewritePreset,
} from "../model/AIStore";
import { showsOptionsFirst } from "../model/RewriteSession";
import type { WindowModel } from "../app/WindowModel";
import { Icon, MenuButton, Sheet, type MenuEntry } from "./ui";
import { FormRow } from "./RewriteControls";

export type SettingsPane = "providers" | "prompts" | "suggestions";
let requestedPane: SettingsPane | undefined;

/** Opens Settings, optionally on one of its panes. */
export function openSettings(window: WindowModel, pane?: SettingsPane) {
  requestedPane = pane;
  window.showSheet("settings");
}

export function SettingsSheet({ window }: { window: WindowModel }) {
  useModel(window);
  if (window.sheet !== "settings") return null;
  return <AISettingsView close={() => window.showSheet(undefined)} />;
}

const panes: { id: SettingsPane; title: string }[] = [
  { id: "providers", title: "AI Providers" }, { id: "prompts", title: "Prompts" }, { id: "suggestions", title: "Suggestions" },
];

function AISettingsView({ close }: { close(): void }) {
  const [pane, setPane] = useState<SettingsPane>(() => { const p = requestedPane ?? "providers"; requestedPane = undefined; return p; });
  return (
    <Sheet onClose={close} width="min(760px, calc(100vw - 40px))" className="settings-sheet">
      <div className="settings-tabs">
        <div className="segmented" role="tablist">
          {panes.map((p) => <button key={p.id} role="tab" aria-selected={pane === p.id} className={pane === p.id ? "on" : ""} onClick={() => setPane(p.id)}>{p.title}</button>)}
        </div>
      </div>
      <div className="settings-body">
        {pane === "providers" && <ProvidersSettings />}
        {pane === "prompts" && <PromptsSettings />}
        {pane === "suggestions" && <InlineSuggestionSettings />}
      </div>
      <div className="settings-footer"><button className="primary" onClick={close}>Done</button></div>
    </Sheet>
  );
}

// MARK: Providers

function ProvidersSettings() {
  const store = useModel(aiStore);
  const [selection, setSelection] = useState<string | undefined>(store.providers[0]?.id);
  const [detectStatus, setDetectStatus] = useState<string>();
  const [detecting, setDetecting] = useState(false);
  const catalog = currentCatalog();
  const add = (kind: ProviderKind) => setSelection(store.addProvider(kind).id);
  const addItems = (): MenuEntry[] => {
    const kinds = catalog?.providers ?? [];
    return [
      { section: "Cloud" }, ...kinds.filter((k) => !k.isLocal && k.id !== "custom").map((k): MenuEntry => ({ label: k.title, action: () => add(k.id) })),
      { section: "Local" }, ...kinds.filter((k) => k.isLocal).map((k): MenuEntry => ({ label: k.title, action: () => add(k.id) })),
      "-", { label: kindInfo("custom")?.title ?? "Custom", action: () => add("custom") },
    ];
  };
  const detect = async () => {
    setDetecting(true);
    const found = await store.detectLocalServers().catch(() => []);
    setDetecting(false);
    setDetectStatus(found.length ? `Found ${listFormat(found)}.` : "No local server answered on the default ports.");
    setSelection((s) => s ?? aiStore.providers[0]?.id);
  };
  const provider = store.provider(selection);
  return (
    <div className="settings-split">
      <div className="settings-list">
        <div className="list" role="listbox">
          {store.providers.map((p) => (
            <div key={p.id} role="option" aria-selected={p.id === selection} className={`list-item${p.id === selection ? " selected" : ""}`} onClick={() => setSelection(p.id)}>
              <Icon name={kindInfo(p.kind)?.isLocal ? "doc" : "sparkles"} size={14} />
              <span className="list-text">
                <span>{displayName(p)}</span>
                <span className="caption">{p.model || "No model chosen"}</span>
              </span>
            </div>
          ))}
          {store.providers.length === 0 && <p className="list-empty tertiary">No providers yet</p>}
        </div>
        <div className="list-bar">
          <MenuButton className="borderless" label={<Icon name="plus" />} title="Add a provider" items={addItems} />
          <button className="icon-button" disabled={!selection} title="Remove the selected provider and its API key"
            onClick={() => { if (selection) store.removeProvider(selection); setSelection(aiStore.providers[0]?.id); }}>−</button>
          <span className="spacer" />
          <button className="link-button" disabled={detecting} title="Look for LM Studio, oMLX, Ollama and llama.cpp on their default ports" onClick={() => void detect()}>
            {detecting ? <span className="spinner" /> : "Detect Local"}
          </button>
        </div>
      </div>
      <div className="settings-detail">
        {provider ? <ProviderDetail key={provider.id} provider={provider} /> : (
          <div className="settings-empty">
            <p className="secondary">Add a cloud API or a local server with +, or press Detect Local.</p>
            {detectStatus && <p className="secondary small">{detectStatus}</p>}
          </div>
        )}
      </div>
    </div>
  );
}

function thinkingHelp(kind: ProviderKind) {
  switch (kind) {
    case "oMLX": return "Sets the model’s reasoning effort (Qwen 3.8 defaults to its highest) and caps its thinking: Low about 2k tokens, Medium about 8k. Lower is much faster; Off skips thinking, which usually rewrites less thoroughly.";
    case "openAI": return "Reasoning effort for o-series and GPT-5 models. Other models reject it, so keep Full for them.";
    case "gemini": return "Thinking budget for Gemini 2.5 and later: Low about 2k tokens, Medium about 8k. Some Pro models can’t turn thinking off.";
    case "openRouter": return "Reasoning effort for models that think; others ignore it.";
    default: return "Off switches thinking off for Qwen-style models (vLLM, llama.cpp); Low and Medium set the effort for gpt-oss and Ollama. Servers ignore what they don’t support.";
  }
}

function localHint(kind: ProviderKind) {
  switch (kind) {
    case "lmStudio": return "In LM Studio open the Developer tab, load a model and start the server (default port 1234).";
    case "oMLX": return "Run `omlx serve` (default port 8000). oMLX serves MLX models on Apple silicon through an OpenAI-compatible API.";
    case "ollama": return "Run `ollama serve` and pull a model, e.g. `ollama pull llama3.2`. Ollama’s OpenAI-compatible API is on port 11434.";
    case "llamaCpp": return "Run `llama-server -m model.gguf` (default port 8080).";
    default: return "";
  }
}

function ProviderDetail({ provider: initial }: { provider: AIProvider }) {
  const store = useModel(aiStore);
  const [provider, setProvider] = useState(initial);
  const [apiKey, setAPIKey] = useState("");
  const [status, setStatus] = useState<{ ok: boolean; text: string }>();
  const [working, setWorking] = useState(false);
  const info = kindInfo(provider.kind);
  const efforts = info?.thinkingOptions ?? [];

  useEffect(() => { void store.apiKey(provider.id).then(setAPIKey); }, [provider.id, store]);
  const change = (patch: Partial<AIProvider>) => {
    const next = { ...provider, ...patch };
    setProvider(next);
    store.update(next);
  };
  const endpoint = () => ({ kind: provider.kind, baseURL: provider.baseURL, apiKey, model: provider.model, thinking: thinking(provider) });

  const fetchModels = async () => {
    setWorking(true);
    setStatus(undefined);
    try {
      const models = await engine.models(endpoint());
      const next = withModels(provider, models);
      change(next);
      const length = next.contextLengths?.[next.model];
      const context = length !== undefined ? ` ${next.model} reads up to ${length.toLocaleString()} tokens.` : "";
      setStatus({ ok: true, text: `${models.length} model${models.length === 1 ? "" : "s"} available.${context}` });
    } catch (e) {
      setStatus({ ok: false, text: errorMessage(e) });
    } finally {
      setWorking(false);
    }
  };

  const test = async () => {
    setWorking(true);
    setStatus(undefined);
    try {
      const started = Date.now();
      let thought = 0;
      const reply = await engine.stream(endpoint(), { system: "", messages: [{ role: "user", content: "Reply with the single word: ready" }], maxTokens: 1_024 },
        (e) => { if (e.reasoning) thought += e.reasoning.length; });
      const text = await engine.clean(reply.text);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      setStatus(text
        // A reasoning model can spend the whole small budget thinking; it still answered.
        ? { ok: true, text: `Connected in ${seconds} s. ${provider.model} replied “${text.slice(0, 60)}”${thought > 0 ? " after thinking" : ""}.` }
        : { ok: true, text: `Connected in ${seconds} s. ${provider.model} is a reasoning model and was still thinking at the test’s token limit.` });
    } catch (e) {
      setStatus({ ok: false, text: errorMessage(e) });
    } finally {
      setWorking(false);
    }
  };

  return (
    <div className="settings-form">
      <section className="form-section">
        <FormRow label="Name"><input className="full" value={provider.name} onChange={(e) => change({ name: e.target.value })} /></FormRow>
        <FormRow label="Type"><span>{info?.title ?? provider.kind}</span></FormRow>
        <FormRow label="Server URL">
          <input className="full" value={provider.baseURL} placeholder={info?.defaultBaseURL} onChange={(e) => change({ baseURL: e.target.value })} />
        </FormRow>
        {info && provider.baseURL !== info.defaultBaseURL && (
          <button className="link-button caption" onClick={() => change({ baseURL: info.defaultBaseURL })}>Reset to {info.defaultBaseURL}</button>
        )}
      </section>
      <section className="form-section">
        <FormRow label={info?.requiresAPIKey === false ? "API key (optional)" : "API key"}>
          <input type="password" className="full" value={apiKey} autoComplete="off" spellCheck={false}
            onChange={(e) => { setAPIKey(e.target.value); void store.setAPIKey(e.target.value, provider.id); }} />
        </FormRow>
        <p className="caption">{info?.apiKeyHelp ?? "The provider’s API key"}. Stored encrypted with your system’s keystore.</p>
      </section>
      <section className="form-section">
        <FormRow label="Model">
          <div className="row-flex">
            <input className="grow" value={provider.model} placeholder={provider.kind === "gemini" ? "e.g. a gemini-… model" : "model name"} onChange={(e) => change({ model: e.target.value })} />
            {provider.knownModels.length > 0 && (
              <MenuButton className="borderless" label={<Icon name="filter" />} title="Pick from the models this server offers"
                items={() => provider.knownModels.map((m) => ({ label: m, checked: m === provider.model, action: () => change({ model: m }) }))} />
            )}
          </div>
        </FormRow>
        {efforts.length > 0 && (
          <>
            <FormRow label="Thinking">
              <select className="full" value={thinking(provider)} onChange={(e) => change({ thinkingEffort: e.target.value as AIProvider["thinkingEffort"] })}>
                {efforts.map((t) => <option key={t} value={t}>{currentCatalog()?.thinking.find((x) => x.id === t)?.title ?? t}</option>)}
              </select>
            </FormRow>
            <p className="caption">{thinkingHelp(provider.kind)}</p>
          </>
        )}
        <div className="row-flex">
          <button disabled={working} onClick={() => void fetchModels()}>Fetch Models</button>
          <button disabled={working} onClick={() => void test()}>Test Connection</button>
          {working && <span className="spinner" />}
        </div>
        {status && (
          <p className={`status-line selectable ${status.ok ? "added" : "removed"}`} role="status">
            <Icon name={status.ok ? "check" : "clear"} size={13} /> {status.text}
          </p>
        )}
      </section>
      {info?.isLocal && <section className="form-section"><p className="secondary small">{localHint(provider.kind)}</p></section>}
    </div>
  );
}

// MARK: Inline suggestions

function InlineSuggestionSettings() {
  const [optionsFirst, setOptionsFirst] = useState(showsOptionsFirst.get());
  return (
    <div className="settings-form padded">
      <section className="form-section">
        <h4>Humanize Selection</h4>
        <label className="check top">
          <input type="checkbox" checked={optionsFirst} onChange={(e) => { setOptionsFirst(e.target.checked); showsOptionsFirst.set(e.target.checked); }} />
          <span>
            Show options before humanizing
            <span className="caption block">Humanize Selection ({shortcut("⌥⌘E")}) opens the suggestion’s settings (prompt, strength, blend with the other side, model) and waits for you to start it. Humanize Selection with Options… ({shortcut("⌥⇧⌘E")}) always does.</span>
          </span>
        </label>
      </section>
    </div>
  );
}

// MARK: Prompts

function PromptsSettings() {
  const store = useModel(aiStore);
  const [selection, setSelection] = useState<string>(humanizeID);
  const prompt = store.prompt(selection);
  const item = (p: RewritePreset) => (
    <div key={p.id} role="option" aria-selected={p.id === selection} className={`list-item${p.id === selection ? " selected" : ""}`} onClick={() => setSelection(p.id)}>{p.name}</div>
  );
  return (
    <div className="settings-split">
      <div className="settings-list">
        <div className="list" role="listbox">
          <div className="list-section">Built-in</div>
          {builtInPrompts.map(item)}
          <div className="list-section">My Prompts</div>
          {store.customPrompts.map(item)}
          {store.customPrompts.length === 0 && <p className="list-empty tertiary">None yet</p>}
        </div>
        <div className="list-bar">
          <button className="icon-button" title="New prompt" onClick={() => setSelection(store.addPrompt().id)}><Icon name="plus" /></button>
          <button className="icon-button" title="Delete the selected prompt" disabled={!prompt || !!prompt.isBuiltIn}
            onClick={() => { store.removePrompt(selection); setSelection(aiStore.customPrompts[aiStore.customPrompts.length - 1]?.id ?? humanizeID); }}>−</button>
        </div>
      </div>
      <div className="settings-detail">
        {prompt ? <PromptDetail key={prompt.id} prompt={prompt} duplicate={() => setSelection(store.addPrompt(prompt).id)} />
          : <div className="settings-empty secondary">Select a prompt</div>}
      </div>
    </div>
  );
}

function PromptDetail({ prompt: initial, duplicate }: { prompt: RewritePreset; duplicate(): void }) {
  const [prompt, setPrompt] = useState(initial);
  const builtIn = !!prompt.isBuiltIn;
  const change = (patch: Partial<RewritePreset>) => { const next = { ...prompt, ...patch }; setPrompt(next); aiStore.updatePrompt(next); };
  const placeholders = currentCatalog()?.placeholders.join(" ") ?? "";
  return (
    <div className="prompt-detail">
      <div className="row-flex">
        <input className="grow prompt-name" value={prompt.name} disabled={builtIn} onChange={(e) => change({ name: e.target.value })} aria-label="Name" />
        <button onClick={duplicate}>Duplicate</button>
      </div>
      <div className="strong small">Instructions</div>
      <textarea className="prompt-instructions" value={prompt.instructions} readOnly={builtIn} onChange={(e) => change({ instructions: e.target.value })} spellCheck={!builtIn} />
      <p className="caption">
        {builtIn ? "Built-in prompts can’t be edited. Duplicate this one to make your own version." : <>
          Describe the rewrite you want. Diffactly adds the source and blend settings, the strength, the fact-keeping rules, the AI-tell checklist (if on) and the output rules for you.<br />
          For full control, use placeholders and the prompt becomes the message itself: {placeholders}. {"{{text}}"} is whatever the Source setting picks.
        </>}
      </p>
    </div>
  );
}
