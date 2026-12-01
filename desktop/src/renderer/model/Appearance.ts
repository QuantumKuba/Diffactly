// Auto / Dark / Light (port of AppearanceManager.swift).
import { Observable } from "../lib/observable";
import { prefs } from "../lib/prefs";
import { native } from "../lib/platform";

export type AppearanceMode = "system" | "dark" | "light";

class Appearance extends Observable {
  mode: AppearanceMode = prefs.get<AppearanceMode>("appearanceMode", "system");
  private media = window.matchMedia("(prefers-color-scheme: dark)");

  constructor() {
    super();
    this.media.addEventListener("change", () => this.apply());
    // Other windows change it too.
    window.addEventListener("storage", (e) => { if (e.key === "appearanceMode") { this.mode = prefs.get("appearanceMode", "system"); this.apply(); } });
    this.apply();
  }

  get isDark() { return this.mode === "dark" || (this.mode === "system" && this.media.matches); }

  set(mode: AppearanceMode) {
    this.mode = mode;
    prefs.set("appearanceMode", mode);
    this.apply();
  }

  private apply() {
    native.app.setTheme(this.mode);
    document.documentElement.dataset.theme = this.isDark ? "dark" : "light";
    this.changed();
  }
}

export const appearance = new Appearance();
