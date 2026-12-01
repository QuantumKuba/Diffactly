// Builds the Swift engine (`diffactly`, run as `diffactly rpc` by the app) and
// copies it, with the Swift runtime it needs, into engine/ for packaging.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";

const pkg = join(import.meta.dirname, "..", "..", "DiffactlyKit");
const out = join(import.meta.dirname, "..", "engine");
const win = process.platform === "win32";
const args = ["build", "-c", "release", "--product", "diffactly", "--package-path", pkg];
// Linux links the Swift runtime in, so the binary runs on any distribution.
if (process.platform === "linux") args.push("--static-swift-stdlib");
execFileSync("swift", args, { stdio: "inherit" });
const bin = execFileSync("swift", ["build", "-c", "release", "--package-path", pkg, "--show-bin-path"]).toString().trim();

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const exe = win ? "diffactly.exe" : "diffactly";
cpSync(join(bin, exe), join(out, exe));

if (win) {
  // Windows has no static Foundation: ship the runtime DLLs next to the exe.
  const where = execFileSync("where", ["swiftCore.dll"]).toString().split(/\r?\n/).find(Boolean);
  if (!where) throw new Error("swiftCore.dll not found on PATH; is the Swift runtime installed?");
  const runtime = dirname(where.trim());
  for (const f of readdirSync(runtime)) if (f.toLowerCase().endsWith(".dll")) cpSync(join(runtime, f), join(out, f));
  for (const f of readdirSync(bin)) if (f.toLowerCase().endsWith(".dll") && !existsSync(join(out, f))) cpSync(join(bin, f), join(out, f));
}
console.log(`engine → ${join(out, exe)}`);
