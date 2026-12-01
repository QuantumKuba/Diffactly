// Small sheets: ignore rules, rename tab, error alert.
import { useState } from "react";
import type { DiffDocument } from "../model/DiffDocument";
import { Sheet } from "./ui";

export function IgnoreRulesSheet({ doc }: { doc: DiffDocument }) {
  const [rule, setRule] = useState("");
  const o = doc.options;
  const close = () => { doc.showIgnoreRules = false; doc.changed(); };
  const add = () => {
    if (!rule || o.ignoredStrings.includes(rule)) return;
    doc.setOption("ignoredStrings", [...o.ignoredStrings, rule]);
    setRule("");
  };
  const toggle = (key: "ignoreWhitespace" | "ignoreCase" | "ignoreQuotes" | "ignoreDashes", label: string) => (
    <label className="check"><input type="checkbox" checked={o[key]} onChange={(e) => doc.setOption(key, e.target.checked)} /> {label}</label>
  );
  return (
    <Sheet onClose={close} width={420}>
      <h2>Ignore differences in…</h2>
      <div className="stack">
        {toggle("ignoreWhitespace", "Whitespace")}
        {toggle("ignoreCase", "Letter case")}
        {toggle("ignoreQuotes", "Quotation marks (\" ' “ ” ‘ ’)")}
        {toggle("ignoreDashes", "Dashes (- – — −)")}
      </div>
      <hr />
      <h3>Custom rules</h3>
      <p className="secondary small">Words, phrases or characters that should never count as a change.</p>
      <div className="row-flex">
        <input className="grow" placeholder="e.g. TODO, ©, a version string" value={rule} onChange={(e) => setRule(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") add(); }} autoFocus />
        <button onClick={add} disabled={!rule}>Add</button>
      </div>
      {o.ignoredStrings.length === 0 ? <p className="tertiary small">No custom rules.</p> : (
        <ul className="rule-list">
          {o.ignoredStrings.map((r) => (
            <li key={r}><code>{r}</code><button className="icon-button" title="Remove" onClick={() => doc.setOption("ignoredStrings", o.ignoredStrings.filter((x) => x !== r))}>−</button></li>
          ))}
        </ul>
      )}
      <div className="sheet-buttons"><button className="primary" onClick={close}>Done</button></div>
    </Sheet>
  );
}

export function RenameTabSheet({ doc }: { doc: DiffDocument }) {
  const [title, setTitle] = useState(doc.tabTitle);
  const close = () => { doc.isRenamingTab = false; doc.changed(); };
  const commit = () => { doc.setTabTitle(title); close(); };
  return (
    <Sheet onClose={close} width={360}>
      <h2>Rename Tab</h2>
      <input className="full" value={title} placeholder={doc.automaticTabTitle} autoFocus onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") commit(); }} />
      <p className="secondary small">Leave it empty to name the tab after its files.</p>
      <div className="sheet-buttons">
        <button onClick={close}>Cancel</button>
        <button className="primary" onClick={commit}>Rename</button>
      </div>
    </Sheet>
  );
}

export function ErrorSheet({ doc }: { doc: DiffDocument }) {
  const close = () => { doc.errorMessage = undefined; doc.changed(); };
  return (
    <Sheet onClose={close} width={380}>
      <h2>Couldn’t open file</h2>
      <p>{doc.errorMessage}</p>
      <div className="sheet-buttons"><button className="primary" onClick={close} autoFocus>OK</button></div>
    </Sheet>
  );
}
