// Checks scripts/parity.mjs against a throwaway repository: node --test scripts/parity.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";

const here = import.meta.dirname;
const repo = mkdtempSync(join(tmpdir(), "parity-"));
const git = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" }).trim();
const parity = (...a) => spawnSync("node", [join(repo, "scripts", "parity.mjs"), ...a], { cwd: repo, encoding: "utf8" });
const write = (file, text) => { mkdirSync(dirname(join(repo, file)), { recursive: true }); writeFileSync(join(repo, file), text); };
const commit = (message, files) => { for (const [f, t] of Object.entries(files)) write(f, t); git("add", "-A"); git("commit", "-q", "-m", message); return git("rev-parse", "--short=9", "HEAD"); };

git("init", "-q");
git("config", "user.email", "test@example.com");
git("config", "user.name", "Test");
cpSync(join(here, "parity.mjs"), join(repo, "scripts", "parity.mjs"));
cpSync(join(here, "..", "parity", "features.json"), join(repo, "parity", "features.json"));
commit("both apps", {
  "Diffactly/Models/TextComment.swift": "1", "desktop/src/renderer/model/TextComment.ts": "1", "DiffactlyKit/Sources/DiffactlyCore/A.swift": "1",
});
parity("baseline");

test("a macOS-only change is pending, with the desktop files to update", () => {
  const sha = commit("Comments can be pinned", { "Diffactly/Models/TextComment.swift": "2" });
  const out = parity().stdout;
  assert.match(out, new RegExp(`${sha}.*Comments can be pinned.*\\[comments\\]`));
  const brief = parity("report").stdout;
  assert.match(brief, /Reproduce on:\*\* Windows\/Linux/);
  assert.match(brief, /desktop\/src\/renderer\/model\/TextComment\.ts/);
  assert.match(brief, new RegExp(`Ports: ${sha}`));
});

test("a commit with Ports: settles the original", () => {
  const mac = parity().stdout.match(/([0-9a-f]{9}) .*Comments can be pinned/)[1];
  commit(`Pin comments on Windows and Linux\n\nPorts: ${mac}`, { "desktop/src/renderer/model/TextComment.ts": "2" });
  const out = parity().stdout;
  assert.doesNotMatch(out, /Comments can be pinned/);
  assert.match(out, /Nothing to port/);
});

test("Parity: skip marks a platform-only change", () => {
  commit("Windows installer icon\n\nParity: skip", { "desktop/resources/icon.png": "x" });
  assert.match(parity().stdout, /Nothing to port/);
});

test("changes to shared code need no port", () => {
  commit("Faster diff", { "DiffactlyKit/Sources/DiffactlyCore/A.swift": "2" });
  assert.match(parity().stdout, /Nothing to port/);
});

test("a desktop-only change points back at the macOS files; mark settles it", () => {
  const sha = commit("Search history", { "desktop/src/renderer/model/SearchModel.ts": "1" });
  const brief = parity("show", sha).stdout;
  assert.match(brief, /Reproduce on:\*\* macOS/);
  assert.match(brief, /Diffactly\/Models\/SearchModel\.swift/);
  const check = parity("check", "--strict");
  assert.equal(check.status, 1);
  assert.match(check.stdout, /::warning title=Parity::/);
  assert.equal(parity("mark", sha, "--skip", "--note", "desktop only for now").status, 0);
  assert.equal(JSON.parse(readFileSync(join(repo, "parity", "ledger.json"), "utf8")).resolved[git("rev-parse", sha)].skip, true);
  assert.equal(parity("check", "--strict").status, 0);
});

test("files outside the feature map are reported", () => {
  commit("New exporter", { "Diffactly/Views/Exporter.swift": "1" });
  const out = parity().stdout;
  assert.match(out, /\[unmapped\]/);
  assert.match(out, /not in any feature area[\s\S]*Diffactly\/Views\/Exporter\.swift/);
});

test("the post-commit hook reminds about one-platform commits", () => {
  assert.equal(parity("install-hook").status, 0);
  write("Diffactly/Views/InsightsPanel.swift", "2");
  git("add", "-A");
  // git sends hook output to stderr.
  const r = spawnSync("git", ["commit", "-m", "Insights: show sentence lengths"], { cwd: repo, encoding: "utf8" });
  const out = r.stdout + r.stderr;
  assert.match(out, /parity: this commit changed only macOS/);
  assert.match(out, /Ports: [0-9a-f]{9}/);
});
