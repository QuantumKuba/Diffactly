export const GITHUB_REPO = "https://github.com/QuantumKuba/Diffactly";
export const GITHUB_RELEASES = "https://github.com/QuantumKuba/Diffactly/releases/latest";
export const GITHUB_ISSUES = "https://github.com/QuantumKuba/Diffactly/issues";
export const FALLBACK_VERSION = "v3.4.1";

export interface PlatformAsset {
  os: "macos" | "windows" | "linux-deb" | "linux-appimage";
  label: string;
  requirement: string;
  format: string;
  fileName: string;
  url: string;
}

export const FALLBACK_ASSETS: PlatformAsset[] = [
  {
    os: "macos",
    label: "macOS",
    requirement: "macOS 14+ (Apple Silicon & Intel)",
    format: ".app (.zip)",
    fileName: "Diffactly-3.4.1-macos.zip",
    url: `${GITHUB_REPO}/releases/download/v3.4.1/Diffactly-3.4.1-macos.zip`,
  },
  {
    os: "windows",
    label: "Windows",
    requirement: "Windows 10+ (x64)",
    format: "Installer (.exe)",
    fileName: "Diffactly-3.4.1-win-x64.exe",
    url: `${GITHUB_REPO}/releases/download/v3.4.1/Diffactly-3.4.1-win-x64.exe`,
  },
  {
    os: "linux-deb",
    label: "Linux (.deb)",
    requirement: "Ubuntu / Debian x64 + CLI on PATH",
    format: ".deb package",
    fileName: "Diffactly-3.4.1-linux-amd64.deb",
    url: `${GITHUB_REPO}/releases/download/v3.4.1/Diffactly-3.4.1-linux-amd64.deb`,
  },
  {
    os: "linux-appimage",
    label: "Linux (AppImage)",
    requirement: "Universal Linux x64",
    format: ".AppImage",
    fileName: "Diffactly-3.4.1-linux-x86_64.AppImage",
    url: `${GITHUB_REPO}/releases/download/v3.4.1/Diffactly-3.4.1-linux-x86_64.AppImage`,
  },
];

export interface ProFeatureDetail {
  id: "insights" | "ai-rewrite" | "sessions" | "tabs" | "comments" | "cli";
  title: string;
  badge: string;
  summary: string;
  bullets: string[];
  screenshot?: string;
}

export const PRO_FEATURES: Record<ProFeatureDetail["id"], ProFeatureDetail> = {
  insights: {
    id: "insights",
    title: "Insights & AI-Writing Tell Scanner",
    badge: "Desktop Pro",
    summary:
      "Inspect similarity scores, line composition, a clickable change map, word-frequency shifts, and an instant heuristic scan for overused AI phrasing and flat sentence cadence.",
    bullets: [
      "Flags stock vocabulary, formulaic contrasts, excess em-dashes, and uniform cadence",
      "Clickable 24-bucket change map jumps directly to dense edit regions",
      "Top word-frequency shifts reveal terminology drift between revisions",
    ],
    screenshot: "/screenshots/insights-light.png",
  },
  "ai-rewrite": {
    id: "ai-rewrite",
    title: "BYO-Model AI Rewrites, Humanizer & Diff Summaries",
    badge: "Desktop Pro",
    summary:
      "Connect OpenAI, Anthropic, Gemini, OpenRouter — or run 100% offline with Ollama, LM Studio, and oMLX. Humanize drafts, blend two versions with a slider, or rewrite a single passage in full document context.",
    bullets: [
      "Academic Humanizer preserves LaTeX, equations, \\cite keys, and calibrated claims",
      "Attach reference folders (.tex, notes, specs) with provider prompt caching",
      "AI Difference Summary explains real factual and numeric edits from the computed diff",
    ],
    screenshot: "/screenshots/ai-rewrite-dark.png",
  },
  sessions: {
    id: "sessions",
    title: "Persistent .diffactly Sessions",
    badge: "Desktop Pro",
    summary:
      "Save an entire window of tabs, pane names, view settings, inline comments, rewrite versions, and attached reference files into a single version-controllable .diffactly package.",
    bullets: [
      "Autosaves continuously next to your manuscript, repo, or project folder",
      "Plain-text files alongside readable Session.json — clean Git diffs and backups",
      "Identical format across macOS, Windows, and Linux",
    ],
  },
  tabs: {
    id: "tabs",
    title: "Multi-Tab Workspace & Cross-Pane Find",
    badge: "Desktop Pro",
    summary:
      "Keep dozens of file comparisons open side-by-side in native tabs with ⌘1–⌘9 switching, regex search across both panes, and collapsed unchanged context blocks.",
    bullets: [
      "Open files via drag-and-drop, OS Open With, or diffactly --gui",
      "Regex, whole-word, and case-sensitive Find stepping even through collapsed lines",
      "Connector ribbons trace split, merged, and moved paragraphs visually",
    ],
    screenshot: "/screenshots/split-view-dark.png",
  },
  comments: {
    id: "comments",
    title: "Inline Comments & Passage Links",
    badge: "Desktop Pro",
    summary:
      "Annotate specific ranges on either side, track resolved review notes, and follow passage links across heavily edited drafts without losing your place.",
    bullets: [
      "Comments survive edits and persist inside .diffactly sessions",
      "Review accepted AI suggestions with full per-passage version history",
      "Export clean patches or keep review notes strictly local",
    ],
  },
  cli: {
    id: "cli",
    title: "Native CLI & Git External Diff",
    badge: "Desktop Pro",
    summary:
      "Run the exact same Swift diff engine from your terminal — unified, split, inline, JSON, recursive folders, or hooked directly into git diff.",
    bullets: [
      "git config --global diff.external \"diffactly git\"",
      "diffactly -s -g before.json after.json for terminal composition graphs",
      "diffactly --gui a b hands any terminal comparison straight to the desktop window",
    ],
    screenshot: "/screenshots/unified-view-light.png",
  },
};

export interface ComparisonRow {
  capability: string;
  category: "Core Diff" | "Workflow" | "AI & Analysis" | "Platform";
  web: string | boolean;
  pro: string | boolean;
}

export const PLAN_MATRIX: ComparisonRow[] = [
  { capability: "100% client-side — text never uploaded", category: "Core Diff", web: true, pro: true },
  { capability: "Edit, Split & Unified comparison views", category: "Core Diff", web: true, pro: true },
  { capability: "Smart, Word & Character inline precision", category: "Core Diff", web: true, pro: true },
  { capability: "Moved-block & edited-move detection", category: "Core Diff", web: true, pro: true },
  { capability: "Ignore whitespace, case, smart quotes & dashes", category: "Core Diff", web: true, pro: true },
  { capability: "Text transforms (sort, trim, lowercase, join)", category: "Core Diff", web: true, pro: true },
  { capability: "Drag-and-drop local files & export .patch", category: "Core Diff", web: true, pro: true },
  { capability: "Find in comparison (regex / case / side filter)", category: "Workflow", web: "Basic search", pro: "Full regex + collapsed hits" },
  { capability: "Multi-tab workspace & window restoration", category: "Workflow", web: false, pro: true },
  { capability: "Saved .diffactly sessions with autosave", category: "Workflow", web: false, pro: true },
  { capability: "Connector ribbons for split & merged paragraphs", category: "Workflow", web: false, pro: true },
  { capability: "Inline review comments & passage links", category: "Workflow", web: false, pro: true },
  { capability: "Insights panel (change map, composition, word shifts)", category: "AI & Analysis", web: false, pro: true },
  { capability: "AI-writing tell scanner & cadence burstiness", category: "AI & Analysis", web: false, pro: true },
  { capability: "BYO-model Humanizer, Academic Humanizer & Blend", category: "AI & Analysis", web: false, pro: true },
  { capability: "In-context passage rewrite & reference folders", category: "AI & Analysis", web: false, pro: true },
  { capability: "AI difference summary from real line diffs", category: "AI & Analysis", web: false, pro: true },
  { capability: "Native macOS (SwiftUI) + Windows & Linux apps", category: "Platform", web: "Browser", pro: "macOS, Windows & Linux" },
  { capability: "diffactly CLI, folder diff & git diff integration", category: "Platform", web: false, pro: true },
];
