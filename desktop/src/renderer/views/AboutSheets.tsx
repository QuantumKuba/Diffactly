// About and Check for Updates (port of MenuBarView.swift).
import { useEffect, useState } from "react";
import type { WindowModel } from "../app/WindowModel";
import { updates } from "../model/UpdateChecker";
import { useModel } from "../lib/observable";
import { native } from "../lib/platform";
import { Sheet } from "./ui";

export function AppSheets({ window }: { window: WindowModel }) {
  useModel(window);
  const [version, setVersion] = useState("");
  useEffect(() => { native.app.info().then((i) => setVersion(i.version)); }, []);
  useEffect(() => { if (window.sheet === "updates") void updates.check(); }, [window.sheet]);
  if (window.sheet === "about") return <About version={version} close={() => window.showSheet(undefined)} />;
  if (window.sheet === "updates") return <Updates version={version} close={() => window.showSheet(undefined)} />;
  return null;
}

function About({ version, close }: { version: string; close(): void }) {
  return (
    <Sheet onClose={close} width={320} className="centered">
      <img src="icon.png" width={72} height={72} alt="" />
      <h2>Diffactly</h2>
      <p className="secondary">Version {version}</p>
      <p className="small secondary">Accurate text diffs, with optional AI writing tools.</p>
      <p className="small"><a href="https://github.com/QuantumKuba/Diffactly" target="_blank" rel="noreferrer">github.com/QuantumKuba/Diffactly</a></p>
      <p className="small tertiary">MIT License</p>
      <div className="sheet-buttons center"><button className="primary" onClick={close} autoFocus>OK</button></div>
    </Sheet>
  );
}

function Updates({ version, close }: { version: string; close(): void }) {
  const u = useModel(updates);
  return (
    <Sheet onClose={close} width={320} className="centered">
      <img src="icon.png" width={64} height={64} alt="" />
      <p className="secondary small">Version {version}</p>
      {u.isChecking ? <p><span className="spinner" /> Checking for updates…</p>
        : u.error ? <p className="removed">{u.error}</p>
        : u.updateAvailable ? (
          <>
            <h3>Version {u.latestVersion} Available</h3>
            {u.releaseNotes && <div className="release-notes small secondary">{u.releaseNotes}</div>}
            <button className="primary" autoFocus onClick={() => { if (u.downloadURL) native.shell.openExternal(u.downloadURL); close(); }}>Download Update</button>
          </>
        ) : <h3 className="added">Diffactly is up to date</h3>}
      <div className="sheet-buttons center">
        <button onClick={() => updates.check()}>Check Again</button>
        <button onClick={close}>Close</button>
      </div>
      <p className="small tertiary">Built by <a href="https://github.com/QuantumKuba" target="_blank" rel="noreferrer">QuantumKuba</a></p>
    </Sheet>
  );
}
