// Checks GitHub for a newer release (port of UpdateChecker.swift).
import { Observable } from "../lib/observable";
import { native } from "../lib/platform";

const repo = "QuantumKuba/Diffactly";

export function isNewer(current: string, latest: string): boolean {
  const parts = (v: string) => { const p = v.replace(/^v/, "").split(".").map((x) => parseInt(x, 10)).filter((n) => !isNaN(n)); while (p.length < 3) p.push(0); return p; };
  const a = parts(current), b = parts(latest);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (b[i] > a[i]) return true;
    if (b[i] < a[i]) return false;
  }
  return false;
}

class UpdateChecker extends Observable {
  updateAvailable = false;
  latestVersion?: string;
  releaseNotes?: string;
  downloadURL?: string;
  isChecking = false;
  error?: string;
  currentVersion = "1.0.0";
  /** Shows the update sheet when an automatic check finds something. */
  onUpdateAvailable?: () => void;
  private started = false;

  start() {
    if (this.started) return;
    this.started = true;
    setTimeout(() => this.check(true), 2000);
    setInterval(() => this.check(true), 24 * 60 * 60 * 1000);
  }

  async check(automatic = false) {
    this.isChecking = true;
    this.error = undefined;
    this.changed();
    try {
      this.currentVersion = (await native.app.info()).version;
      const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: "application/vnd.github.v3+json" } });
      if (!r.ok) throw new Error(`Server error: ${r.status}`);
      const release = (await r.json()) as { tag_name: string; body: string; html_url: string };
      this.latestVersion = release.tag_name.replace(/^v/, "");
      this.releaseNotes = release.body;
      this.downloadURL = release.html_url;
      this.updateAvailable = isNewer(this.currentVersion, this.latestVersion);
      if (this.updateAvailable && automatic) this.onUpdateAvailable?.();
    } catch (e) {
      this.error = e instanceof TypeError ? `Network error: ${e.message}` : (e as Error).message;
    } finally {
      this.isChecking = false;
      this.changed();
    }
  }
}

export const updates = new UpdateChecker();
