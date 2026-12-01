#!/usr/bin/env node
// Keeps the macOS app (Diffactly/) and the Windows/Linux app (desktop/) feature-for-feature
// in step. Reads git history since the last point both apps matched, finds commits that
// changed only one of them, and says what to reproduce on the other and where.
//
//   node scripts/parity.mjs                 what still has to be ported (default: status)
//   node scripts/parity.mjs report [--diff] [--out FILE]
//                                           a Markdown brief an AI agent can work from
//   node scripts/parity.mjs show <sha>      one commit: files, feature areas, counterpart files
//   node scripts/parity.mjs mark <sha>... [--by <sha>] [--skip] [--note "..."]
//                                           record a commit as ported (or as platform-only)
//   node scripts/parity.mjs check [--strict] [--summary FILE]
//                                           for CI: pending ports + files missing from the map
//   node scripts/parity.mjs install-hook    remind after each one-platform commit
//
// A commit is settled when it touches both apps, when it says `Parity: skip` (or `none`,
// `n/a`) in its message, when a later commit says `Ports: <sha>`, or when it is marked
// in parity/ledger.json. Feature areas and file pairs live in parity/features.json.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, chmodSync, mkdirSync } from "node:fs";
import { join, dirname, resolve } from "node:path";

const root = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const mapPath = join(root, "parity", "features.json");
const ledgerPath = join(root, "parity", "ledger.json");
const map = JSON.parse(readFileSync(mapPath, "utf8"));
const PLATFORM = { mac: "macOS (Diffactly/)", desktop: "Windows/Linux (desktop/)" };
const other = (p) => (p === "mac" ? "desktop" : "mac");

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

// MARK: Patterns

const regexCache = new Map();
export function globToRegExp(pattern) {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*" && pattern[i + 1] === "*") { re += ".*"; i++; if (pattern[i + 1] === "/") i++; }
    else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}
export const matches = (file, patterns) =>
  patterns.some((p) => {
    if (!regexCache.has(p)) regexCache.set(p, globToRegExp(p));
    return regexCache.get(p).test(file);
  });

export function platformOf(file) {
  if (matches(file, map.shared.paths)) return "shared";
  if (matches(file, map.platforms.mac)) return "mac";
  if (matches(file, map.platforms.desktop)) return "desktop";
  return "shared"; // anything else (new top-level files) is common to both
}

export function areaOf(file, platform) {
  for (const [id, area] of Object.entries(map.areas)) if (matches(file, area[platform] ?? [])) return id;
  return undefined;
}

// MARK: Ledger

function readLedger() {
  if (!existsSync(ledgerPath)) return { baseline: null, resolved: {} };
  return JSON.parse(readFileSync(ledgerPath, "utf8"));
}
function writeLedger(ledger) {
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, JSON.stringify(ledger, null, 2) + "\n");
}

// MARK: History

const PORTS = /^Ports:\s*(.+)$/gim;
const PARITY_SKIP = /^Parity:\s*(skip|none|n\/a|platform-only)\b/im;

function commitsSince(baseline) {
  const range = baseline ? [`${baseline}..HEAD`] : ["HEAD"];
  const raw = git("log", "--no-merges", "--reverse", "--format=%H%x1f%an%x1f%ad%x1f%s%x1f%B%x1e", "--date=short", ...range);
  return raw.split("\x1e").map((s) => s.trim()).filter(Boolean).map((rec) => {
    const [sha, author, date, subject, body] = rec.split("\x1f");
    const files = git("diff-tree", "--no-commit-id", "--name-only", "-r", "-z", "--root", sha).split("\0").filter(Boolean);
    const ports = [...body.matchAll(PORTS)].flatMap((m) => m[1].split(/[\s,]+/).filter(Boolean));
    return { sha, short: sha.slice(0, 9), author, date, subject, body, files, ports, skip: PARITY_SKIP.test(body) };
  });
}

/** Every commit since the baseline, classified and resolved. */
export function analyse() {
  const ledger = readLedger();
  const commits = commitsSince(ledger.baseline);
  const portedBy = new Map();
  for (const c of commits) for (const p of c.ports) portedBy.set(p.toLowerCase(), c.short);
  const resolvedBy = (sha) => {
    for (const [key, by] of portedBy) if (sha.startsWith(key) && key.length >= 7) return by;
    for (const [key, entry] of Object.entries(ledger.resolved ?? {})) {
      if (sha.startsWith(key) && key.length >= 7) return entry.skip ? "skip (ledger)" : entry.by ? `${entry.by.slice(0, 9)} (ledger)` : "ledger";
    }
    return undefined;
  };
  return commits.map((c) => {
    const byPlatform = { mac: [], desktop: [], shared: [] };
    for (const f of c.files) byPlatform[platformOf(f)].push(f);
    let status, from;
    if (byPlatform.mac.length && byPlatform.desktop.length) status = "both";
    else if (!byPlatform.mac.length && !byPlatform.desktop.length) status = "shared";
    else {
      from = byPlatform.mac.length ? "mac" : "desktop";
      // A port (it says `Ports: …`) is the other half of an earlier change, not a new one.
      const by = c.skip ? "skip (commit message)" : c.ports.length ? `is a port of ${c.ports.join(", ")}` : resolvedBy(c.sha);
      status = by ? "resolved" : "pending";
      c.resolvedBy = by;
    }
    // The desktop app reaches DiffactlyCore through the engine's RPC layer.
    const coreAPI = c.files.some((f) => f.startsWith("DiffactlyKit/Sources/DiffactlyCore/"))
      && !c.files.some((f) => f === "DiffactlyKit/Sources/diffactly/RPC.swift");
    return { ...c, byPlatform, status, from, coreAPI };
  });
}

function areasFor(files, platform) {
  const out = new Map();
  for (const f of files) {
    const id = areaOf(f, platform) ?? "unmapped";
    out.set(id, [...(out.get(id) ?? []), f]);
  }
  return out;
}

function counterpartFiles(areaID, platform) {
  const area = map.areas[areaID];
  return area ? area[other(platform)] ?? [] : [];
}

// MARK: Output

function describe(c, { diff = false } = {}) {
  const from = c.from, to = other(from);
  const lines = [];
  lines.push(`### ${c.short} — ${c.subject}`);
  lines.push("");
  lines.push(`- **Made on:** ${PLATFORM[from]} · ${c.date} · ${c.author}`);
  lines.push(`- **Reproduce on:** ${PLATFORM[to]}`);
  lines.push(`- **See the change:** \`git show ${c.short} -- ${c.byPlatform[from].map(quote).join(" ")}\``);
  if (c.byPlatform.shared.length) lines.push(`- **Shared files also changed (already in both apps):** ${c.byPlatform.shared.map((f) => `\`${f}\``).join(", ")}`);
  if (c.coreAPI && to === "desktop") lines.push(`- **Engine API:** DiffactlyCore changed. If the feature needs new or changed public API, expose it in \`DiffactlyKit/Sources/diffactly/RPC.swift\` and \`desktop/src/renderer/lib/engine.ts\`.`);
  lines.push("");
  for (const [areaID, files] of areasFor(c.byPlatform[from], from)) {
    const area = map.areas[areaID];
    lines.push(`**${area ? area.title : "Not in parity/features.json yet"}** (${areaID})`);
    lines.push(`- Changed: ${files.map((f) => `\`${f}\``).join(", ")}`);
    const targets = counterpartFiles(areaID, from);
    lines.push(targets.length
      ? `- Counterparts to update: ${targets.map((f) => `\`${f}\``).join(", ")}`
      : `- Counterparts: none mapped — find where this lives in ${PLATFORM[to]}, then add both sides to parity/features.json`);
    lines.push("");
  }
  if (c.body.trim() !== c.subject.trim()) {
    lines.push("<details><summary>Commit message</summary>", "", "```", c.body.trim(), "```", "", "</details>", "");
  }
  if (diff) {
    const patch = git("show", "--format=", c.sha, "--", ...c.byPlatform[from]);
    const capped = patch.split("\n");
    lines.push("```diff", ...capped.slice(0, 1500), ...(capped.length > 1500 ? [`… ${capped.length - 1500} more lines: run the git show command above`] : []), "```", "");
  }
  lines.push(`When done, commit the port with the trailer \`Ports: ${c.short}\` (or run \`node scripts/parity.mjs mark ${c.short} --by <port sha>\`).`);
  lines.push("");
  return lines.join("\n");
}
const quote = (f) => (/\s/.test(f) ? `"${f}"` : f);

function unmappedFiles() {
  const tracked = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  const out = [];
  for (const f of tracked) {
    const p = platformOf(f);
    if (p === "shared") continue;
    if (!areaOf(f, p)) out.push(f);
  }
  return out;
}

function status() {
  const all = analyse();
  const ledger = readLedger();
  const pending = all.filter((c) => c.status === "pending");
  console.log(`Parity since ${ledger.baseline ? ledger.baseline.slice(0, 9) : "the first commit"}: ${all.length} commit(s) checked.`);
  if (!pending.length) {
    console.log("✔ Both apps are in step. Nothing to port.");
  } else {
    for (const dir of ["mac", "desktop"]) {
      const list = pending.filter((c) => c.from === dir);
      if (!list.length) continue;
      console.log(`\n${list.length} change(s) made on ${PLATFORM[dir]} to reproduce on ${PLATFORM[other(dir)]}:`);
      for (const c of list) {
        const areas = [...areasFor(c.byPlatform[dir], dir).keys()].join(", ");
        console.log(`  ${c.short}  ${c.date}  ${c.subject}  [${areas}]`);
      }
    }
    console.log(`\nDetails: node scripts/parity.mjs show <sha>   ·   Agent brief: node scripts/parity.mjs report --out parity/PENDING.md`);
  }
  const resolved = all.filter((c) => c.status === "resolved");
  if (resolved.length) console.log(`\n${resolved.length} one-platform commit(s) already settled (ported or platform-only).`);
  const unmapped = unmappedFiles();
  if (unmapped.length) console.log(`\n⚠ ${unmapped.length} file(s) not in any feature area of parity/features.json:\n  ${unmapped.join("\n  ")}`);
  return pending;
}

function report({ diff, out }) {
  const all = analyse();
  const pending = all.filter((c) => c.status === "pending");
  const ledger = readLedger();
  const parts = [
    "# Pending parity work",
    "",
    `Generated by \`node scripts/parity.mjs report\` at ${git("rev-parse", "--short", "HEAD").trim()}, from commits since ${ledger.baseline ? `\`${ledger.baseline.slice(0, 9)}\`` : "the first commit"}.`,
    "",
    "Each section below is a change made in one app that the other app doesn't have yet. Reproduce the *behaviour* (same labels, help texts, shortcuts, edge cases and tests), not the code line by line: the macOS app is Swift/SwiftUI/AppKit, the Windows/Linux app is TypeScript/React/Electron with the same Swift engine. How to work: see AGENTS.md (\"Keeping the apps in step\").",
    "",
  ];
  if (!pending.length) parts.push("Nothing to port: both apps are in step.", "");
  for (const c of pending) parts.push(describe(c, { diff }));
  const text = parts.join("\n");
  if (out) { writeFileSync(join(process.cwd(), out), text); console.log(`Wrote ${out} (${pending.length} pending)`); }
  else process.stdout.write(text);
}

function show(sha) {
  const full = git("rev-parse", sha).trim();
  const c = analyse().find((x) => x.sha === full);
  if (!c) { console.error(`${sha} is not after the parity baseline (or is a merge).`); process.exit(2); }
  if (c.status === "both") console.log(`${c.short} changed both apps — nothing to port.`);
  else if (c.status === "shared") console.log(`${c.short} only changed shared files — both apps get it as is.${c.coreAPI ? "\nDiffactlyCore changed: check that the desktop engine RPC exposes what it needs." : ""}`);
  else {
    if (c.status === "resolved") console.log(`(Settled: ${c.resolvedBy})\n`);
    console.log(describe(c, { diff: process.argv.includes("--diff") }));
  }
}

function mark(args) {
  const ledger = readLedger();
  ledger.resolved ??= {};
  const by = valueOf(args, "--by"), note = valueOf(args, "--note"), skip = args.includes("--skip");
  const shas = args.filter((a, i) => !a.startsWith("--") && !["--by", "--note"].includes(args[i - 1]));
  if (!shas.length || (!by && !skip)) { console.error("usage: mark <sha>... (--by <port sha> | --skip) [--note \"...\"]"); process.exit(2); }
  for (const s of shas) {
    const full = git("rev-parse", s).trim();
    ledger.resolved[full] = { by: by ? git("rev-parse", by).trim() : null, skip, note: note ?? "", date: new Date().toISOString().slice(0, 10) };
    console.log(`Marked ${full.slice(0, 9)} ${skip ? "as platform-only" : `as ported by ${by}`}.`);
  }
  writeLedger(ledger);
}
const valueOf = (args, flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };

function check(args) {
  const all = analyse();
  const pending = all.filter((c) => c.status === "pending");
  const unmapped = unmappedFiles();
  const summary = valueOf(args, "--summary");
  if (summary) {
    const lines = ["## Feature parity (macOS ↔ Windows/Linux)", ""];
    lines.push(pending.length ? `**${pending.length} change(s) still to port:**` : "✅ Both apps are in step.", "");
    for (const c of pending) lines.push(`- \`${c.short}\` ${c.subject} — made on ${PLATFORM[c.from]}, reproduce on ${PLATFORM[other(c.from)]}`);
    if (unmapped.length) lines.push("", `⚠️ Not in \`parity/features.json\`: ${unmapped.map((f) => `\`${f}\``).join(", ")}`);
    lines.push("", "Run `node scripts/parity.mjs report` locally for the full brief.", "");
    writeFileSync(summary, lines.join("\n"), { flag: "a" });
  }
  for (const c of pending) console.log(`::warning title=Parity::${c.short} "${c.subject}" changed only ${PLATFORM[c.from]}; reproduce it on ${PLATFORM[other(c.from)]} and commit with "Ports: ${c.short}" (or "Parity: skip" if it is platform-specific).`);
  for (const f of unmapped) console.log(`::warning file=${f},title=Parity map::${f} is not in any feature area of parity/features.json`);
  console.log(`${pending.length} pending, ${unmapped.length} unmapped.`);
  if (args.includes("--strict") && (pending.length || unmapped.length)) process.exit(1);
}

function installHook() {
  const hookPath = resolve(root, git("rev-parse", "--git-path", "hooks").trim(), "post-commit");
  const body = `#!/bin/sh
# Installed by scripts/parity.mjs: a reminder when a commit changes only one of the two apps.
node "$(git rev-parse --show-toplevel)/scripts/parity.mjs" _after-commit || true
`;
  if (existsSync(hookPath) && !readFileSync(hookPath, "utf8").includes("parity.mjs")) {
    console.error(`${hookPath} already exists; add this line to it yourself:\n  node "$(git rev-parse --show-toplevel)/scripts/parity.mjs" _after-commit || true`);
    process.exit(1);
  }
  writeFileSync(hookPath, body);
  chmodSync(hookPath, 0o755);
  console.log(`Installed ${hookPath}`);
}

function afterCommit() {
  const sha = git("rev-parse", "HEAD").trim();
  const c = analyse().find((x) => x.sha === sha);
  if (!c || c.status !== "pending") return;
  console.log(`\nparity: this commit changed only ${PLATFORM[c.from]}. Reproduce it on ${PLATFORM[other(c.from)]} later and commit that with "Ports: ${c.short}",`);
  console.log(`        or amend this one with "Parity: skip" if it is platform-specific. See: node scripts/parity.mjs show ${c.short}\n`);
}

// MARK: Main

const [command = "status", ...args] = process.argv.slice(2);
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("parity.mjs")) {
  switch (command) {
    case "status": status(); break;
    case "report": report({ diff: args.includes("--diff"), out: valueOf(args, "--out") }); break;
    case "show": show(args[0] ?? "HEAD"); break;
    case "mark": mark(args); break;
    case "check": check(args); break;
    case "install-hook": installHook(); break;
    case "_after-commit": afterCommit(); break;
    case "baseline": {
      const ledger = readLedger();
      ledger.baseline = git("rev-parse", args[0] ?? "HEAD").trim();
      writeLedger(ledger);
      console.log(`Parity baseline set to ${ledger.baseline.slice(0, 9)}: both apps match here.`);
      break;
    }
    default:
      console.error("usage: parity.mjs [status | report [--diff] [--out FILE] | show <sha> [--diff] | mark <sha>... --by <sha>|--skip | check [--strict] [--summary FILE] | baseline [<sha>] | install-hook]");
      process.exit(2);
  }
}
