// Runs the Swift engine (`diffactly rpc`) as a child process and speaks its
// newline-delimited JSON protocol. One engine serves every window.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";

type Pending = {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onEvent?: (event: unknown) => void;
};

export function enginePath(): string {
  const exe = process.platform === "win32" ? "diffactly.exe" : "diffactly";
  const candidates = [
    process.env.DIFFACTLY_ENGINE,
    join(process.resourcesPath ?? "", "bin", exe),
    join(app.getAppPath(), "engine", exe),
    join(app.getAppPath(), "..", "DiffactlyKit", ".build", "release", exe),
    join(app.getAppPath(), "..", "DiffactlyKit", ".build", "debug", exe),
  ].filter((p): p is string => !!p);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error(`Diffactly engine not found. Run "npm run engine". Looked in:\n${candidates.join("\n")}`);
  return found;
}

export class Engine {
  private child?: ChildProcessWithoutNullStreams;
  private nextID = 1;
  private pending = new Map<number, Pending>();
  private buffer = "";

  private ensure(): ChildProcessWithoutNullStreams {
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    const child = spawn(enginePath(), ["rpc"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => this.receive(chunk));
    child.stderr.on("data", (d) => process.stderr.write(`[engine] ${d}`));
    child.on("exit", (code) => {
      // Fail whatever was in flight; the next call starts a fresh engine.
      for (const p of this.pending.values()) p.reject(new Error(`The Diffactly engine stopped (code ${code}).`));
      this.pending.clear();
      this.buffer = "";
      if (this.child === child) this.child = undefined;
    });
    this.child = child;
    return child;
  }

  private receive(chunk: string) {
    this.buffer += chunk;
    let nl: number;
    while ((nl = this.buffer.indexOf("\n")) >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      if (!line.trim()) continue;
      let msg: { id: number; result?: unknown; error?: string; event?: unknown; cancelled?: boolean };
      try { msg = JSON.parse(line); } catch { continue; }
      const p = this.pending.get(msg.id);
      if (!p) continue;
      if ("event" in msg) { p.onEvent?.(msg.event); continue; }
      this.pending.delete(msg.id);
      if (msg.error !== undefined) {
        const e = new Error(msg.error);
        if (msg.cancelled) e.name = "AbortError";
        p.reject(e);
      } else p.resolve(msg.result);
    }
  }

  /** Sends a request; `onEvent` receives streaming events. Returns the id (for cancel) and the result. */
  request(method: string, params: unknown, onEvent?: (event: unknown) => void): { id: number; result: Promise<unknown> } {
    const id = this.nextID++;
    const result = new Promise<unknown>((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onEvent });
      try {
        this.ensure().stdin.write(JSON.stringify({ id, method, params }) + "\n");
      } catch (e) {
        this.pending.delete(id);
        reject(e as Error);
      }
    });
    return { id, result };
  }

  cancel(id: number) {
    if (this.pending.has(id)) this.child?.stdin.write(JSON.stringify({ method: "cancel", params: { id } }) + "\n");
  }

  stop() {
    this.child?.stdin.end();
    this.child?.kill();
  }
}
