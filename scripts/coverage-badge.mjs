#!/usr/bin/env node
// Turns `swift test --enable-code-coverage` output into a shields.io endpoint badge
// for the shared engine (DiffactlyCore), the code all three apps run.
// Usage: node scripts/coverage-badge.mjs <codecov.json> [out.json]
import { readFileSync, writeFileSync } from "node:fs";

const [input, out] = process.argv.slice(2);
const report = JSON.parse(readFileSync(input, "utf8"));
let covered = 0, total = 0;
for (const file of report.data[0].files) {
  if (!/\/Sources\/DiffactlyCore\//.test(file.filename)) continue;
  covered += file.summary.lines.covered;
  total += file.summary.lines.count;
}
if (!total) throw new Error("no DiffactlyCore files in the coverage report");
const percent = (100 * covered) / total;
const color = percent >= 85 ? "brightgreen" : percent >= 70 ? "green" : percent >= 50 ? "yellow" : "red";
const badge = { schemaVersion: 1, label: "engine coverage", message: `${percent.toFixed(0)}%`, color };
console.log(`DiffactlyCore line coverage: ${percent.toFixed(1)}% (${covered}/${total})`);
if (out) writeFileSync(out, JSON.stringify(badge) + "\n");
