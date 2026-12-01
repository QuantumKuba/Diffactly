// Talks to the engine the way the app does (`diffactly rpc`, JSON lines) — no GUI needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const exe = process.platform === "win32" ? "diffactly.exe" : "diffactly";
const bin = [join(import.meta.dirname, "..", "engine", exe), join(import.meta.dirname, "..", "..", "DiffactlyKit", ".build", "debug", exe)].find(existsSync);

function rpc(requests) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, ["rpc"]);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", () => resolve(Object.fromEntries(out.trim().split("\n").map((l) => JSON.parse(l)).filter((m) => "result" in m || "error" in m).map((m) => [m.id, m]))));
    child.stdin.end(requests.map((r, i) => JSON.stringify({ id: i + 1, ...r })).join("\n") + "\n");
  });
}

test("engine binary exists", () => assert.ok(bin, "run `npm run engine` first"));

test("analyze, track, CRLF and errors", async () => {
  const r = await rpc([
    { method: "analyze", params: { left: "a\nb\nc\n", right: "a\nB\nc\nd\n" } },
    { method: "track", params: { old: "hello world", new: "hello big world", items: [{ range: { location: 6, length: 5 }, passage: "world" }] } },
    { method: "compare", params: { left: "a\r\nb\r\n", right: "a\nb\n" } },
    { method: "nope" },
    { method: "catalog" },
  ]);
  assert.equal(r[1].result.result.hunks.length, 2);
  assert.equal(r[1].result.unified.length, 5);
  assert.deepEqual(r[2].result.items[0], { kind: "intact", range: { location: 10, length: 5 } });
  assert.equal(r[3].result.hunks.length, 0, "CRLF alone is not a change");
  assert.equal(r[3].result.stats.lineEndingsDiffer, true);
  assert.match(r[4].error, /unknown method/);
  assert.ok(r[5].result.providers.some((p) => p.id === "anthropic"));
});

test("AI tells and prompts", async () => {
  const r = await rpc([
    { method: "tells", params: { text: "Let's delve into this rich tapestry. It is not just fast, but robust." } },
    { method: "selectionMessages", params: { spec: { documentText: "One. Two three. Four.", range: { location: 5, length: 10 }, strength: "light", instructions: "Humanize it." } } },
  ]);
  assert.ok(r[1].result.hits.length >= 2);
  assert.equal(r[2].result.passage, "Two three.");
  assert.match(r[2].result.user, /Two three\./);
});
