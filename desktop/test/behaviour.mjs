// Runs each script in test/behaviour/ inside the real app (see DIFFACTLY_EVAL in
// src/main/main.ts). A script throws on any failed check, which fails the run.
// Usage: node test/behaviour.mjs [extra electron args]   (Linux CI: under xvfb-run, with --no-sandbox)
import { spawnSync } from "node:child_process";
import { readdirSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import electron from "electron";

const dir = join(import.meta.dirname, "behaviour");
const out = mkdtempSync(join(tmpdir(), "diffactly-behaviour-"));
let failed = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
  const r = spawnSync(electron, [join(import.meta.dirname, ".."), ...process.argv.slice(2)], {
    env: { ...process.env, DIFFACTLY_SCREENSHOT: join(out, file.replace(/\.js$/, ".png")), DIFFACTLY_EVAL: join(dir, file) },
    encoding: "utf8", timeout: 180_000,
  });
  const ok = r.status === 0;
  if (!ok) failed++;
  console.log(`${ok ? "✔" : "✖"} ${file}${ok ? "" : `\n${(r.stdout + r.stderr).split("\n").filter((l) => !/Gtk|dbus|GPU|viz|libva/i.test(l)).slice(-15).join("\n")}`}`);
}
console.log(`screenshots in ${out}`);
process.exit(failed ? 1 : 0);
