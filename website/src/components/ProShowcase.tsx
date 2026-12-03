import { useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  Copy,
  LockSimple,
  TerminalWindow,
} from "@phosphor-icons/react";
import type { ProFeatureDetail } from "../data/catalog";

interface ProShowcaseProps {
  onOpenPro: (feature: ProFeatureDetail["id"]) => void;
  onOpenDownload: () => void;
}

const CLI_SNIPPETS = [
  {
    id: "split",
    label: "Terminal split diff",
    command: "diffactly -f split -l smart draft-v1.md draft-v2.md",
    note: "Runs the exact same Swift diff engine as the desktop app with word- and typo-level ANSI highlights.",
  },
  {
    id: "graph",
    label: "Composition & change map",
    command: "diffactly -s -g before.json after.json",
    note: "Prints similarity percentage, line composition bars, change-map buckets, and word shifts directly in your shell.",
  },
  {
    id: "git",
    label: "Drop-in git diff",
    command: 'git config --global diff.external "diffactly git"',
    note: "Replaces plain git diff output with moved-block detection and inline highlights across every repository.",
  },
  {
    id: "gui",
    label: "Hand off to Desktop",
    command: "diffactly --gui src/old-client.ts src/new-client.ts",
    note: "Opens the comparison straight into a new tab in the native macOS, Windows, or Linux window.",
  },
];

export function ProShowcase({ onOpenPro, onOpenDownload }: ProShowcaseProps) {
  const [activeCli, setActiveCli] = useState(CLI_SNIPPETS[0]);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(activeCli.command);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1600);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div id="desktop-pro" className="space-y-24 py-20 sm:space-y-32 sm:py-28">
      {/* Section Header — Asymmetric left-aligned editorial intro */}
      <div className="grid grid-cols-1 gap-8 border-t border-[var(--rule)] pt-12 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-7">
          <div className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-[var(--ink-secondary)]">
            <LockSimple size={14} weight="bold" className="text-[var(--accent)]" />
            <span>Diffactly Pro · Desktop application</span>
          </div>
          <h2 className="text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-5xl sm:leading-[1.04]">
            The web tool handles quick checks.
            <br />
            <span className="text-[var(--ink-secondary)]">
              Desktop Pro is built for real revisions.
            </span>
          </h2>
        </div>
        <div className="lg:col-span-5">
          <p className="max-w-[52ch] text-[15px] leading-relaxed text-[var(--ink-secondary)]">
            Native SwiftUI on macOS and a shared Swift diff core on Windows and Linux. Open
            multi-tab reviews, save entire{" "}
            <code className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--ink)]">
              .diffactly
            </code>{" "}
            sessions next to your papers or repos, scan for AI-writing tells, and rewrite drafts
            with your own cloud or local models.
          </p>
        </div>
      </div>

      {/* Chapter 01 — Insights & AI-Writing Tell Scanner (7 / 5 split) */}
      <motion.article
        initial={{ y: 18 }}
        whileInView={{ y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ type: "spring", stiffness: 120, damping: 24 }}
        className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12"
      >
        <div className="lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)] p-2 shadow-sm">
            <img
              src="/screenshots/insights-light.png"
              alt="Diffactly Desktop split view with connector ribbon for moved sections and the Insights inspector showing similarity, AI writing tells, composition, and change map"
              width={3424}
              height={2124}
              loading="lazy"
              decoding="async"
              className="block h-auto w-full rounded-xl border border-[var(--rule)]"
            />
          </div>
        </div>

        <div className="space-y-5 lg:col-span-5">
          <div className="text-sm font-semibold text-[var(--ink-secondary)]">Insights & ribbons</div>
          <h3 className="text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl">
            Follow moved paragraphs and spot machine cadence at a glance.
          </h3>
          <p className="text-[15px] leading-relaxed text-[var(--ink-secondary)]">
            Connector ribbons trace where sections moved, split into two, or merged back together.
            Toggle the Insights panel to read line composition, click any slice on the 24-bucket
            change map, track word-frequency shifts, and audit both sides for overused AI phrasing.
          </p>

          <dl className="grid grid-cols-2 gap-4 border-y border-[var(--rule)] py-4 text-xs">
            <div>
              <dt className="text-[var(--ink-tertiary)]">Tell heuristic</dt>
              <dd className="mt-1 text-sm font-medium text-[var(--ink)]">
                Lexicon + cadence CV
              </dd>
            </div>
            <div>
              <dt className="text-[var(--ink-tertiary)]">Navigation</dt>
              <dd className="mt-1 text-sm font-medium text-[var(--ink)]">
                Clickable change map
              </dd>
            </div>
          </dl>

          <button
            type="button"
            onClick={() => onOpenPro("insights")}
            className="pressable inline-flex items-center gap-1.5 text-sm font-medium text-[var(--accent)] hover:underline"
          >
            <span>Inspect Insights in Desktop Pro</span>
            <ArrowRight size={15} />
          </button>
        </div>
      </motion.article>

      {/* Chapter 02 — BYO-Model AI Rewrites & Academic Humanizer (5 / 7 zig-zag split) */}
      <motion.article
        initial={{ y: 18 }}
        whileInView={{ y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ type: "spring", stiffness: 120, damping: 24 }}
        className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12"
      >
        <div className="order-2 space-y-5 lg:order-1 lg:col-span-5">
          <div className="text-sm font-semibold text-[var(--ink-secondary)]">Bring-your-own-model AI</div>
          <h3 className="text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl">
            Rewrite drafts with your own model — or stay 100% offline.
          </h3>
          <p className="text-[15px] leading-relaxed text-[var(--ink-secondary)]">
            AI stays completely off until you configure a provider. Connect OpenAI, Anthropic,
            Gemini, or OpenRouter with keys encrypted in your OS keystore — or click{" "}
            <span className="font-medium text-[var(--ink)]">Detect Local</span> to run against
            Ollama, LM Studio, or oMLX with zero network traffic.
          </p>

          <ul className="space-y-2.5 border-y border-[var(--rule)] py-4 text-sm text-[var(--ink)]">
            <li className="flex items-start gap-2.5">
              <Check size={15} weight="bold" className="mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                <strong>Academic Humanizer:</strong> preserves LaTeX commands, equations,{" "}
                <code className="font-mono text-xs">\cite</code> keys, and calibrated hedging.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check size={15} weight="bold" className="mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                <strong>In-context passage rewrite:</strong> select one paragraph; the model reads
                surrounding prose and attached reference files before rewriting.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check size={15} weight="bold" className="mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                <strong>Factual diff summaries:</strong> grounded directly in the computed line diff
                so changed numbers and claims come first.
              </span>
            </li>
          </ul>

          <button
            type="button"
            onClick={() => onOpenPro("ai-rewrite")}
            className="pressable inline-flex items-center gap-1.5 text-sm font-medium text-[var(--accent)] hover:underline"
          >
            <span>Explore BYO-model AI tools</span>
            <ArrowRight size={15} />
          </button>
        </div>

        <div className="order-1 lg:order-2 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[#141416] p-2 shadow-sm">
            <img
              src="/screenshots/ai-rewrite-dark.png"
              alt="Diffactly AI rewrite sheet humanizing a launch post with a local Mistral Small model, reducing AI tells from 12 to 0"
              width={3092}
              height={1892}
              loading="lazy"
              decoding="async"
              className="block h-auto w-full rounded-xl border border-white/10"
            />
          </div>
        </div>
      </motion.article>

      {/* Chapter 03 — Multi-Tab Workspace, Sessions & CLI (7 / 5 split) */}
      <motion.article
        id="cli"
        initial={{ y: 18 }}
        whileInView={{ y: 0 }}
        viewport={{ once: true, margin: "-80px" }}
        transition={{ type: "spring", stiffness: 120, damping: 24 }}
        className="grid grid-cols-1 items-start gap-10 lg:grid-cols-12 lg:gap-12"
      >
        <div className="min-w-0 space-y-4 lg:col-span-7">
          <div className="overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[#141416] p-2 shadow-sm">
            <img
              src="/screenshots/split-view-dark.png"
              alt="Diffactly dark mode split view comparing two versions of a TypeScript file with four comparison tabs open"
              width={3224}
              height={1634}
              loading="lazy"
              decoding="async"
              className="block h-auto w-full rounded-xl border border-white/10"
            />
          </div>

          {/* Interactive CLI switcher */}
          <div className="overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--rule)] bg-[var(--surface-subtle)] px-4 py-2.5">
              <div className="flex items-center gap-2 font-mono text-xs font-medium text-[var(--ink)]">
                <TerminalWindow size={15} className="text-[var(--accent)]" />
                <span>diffactly CLI (Swift engine)</span>
              </div>
              <div role="tablist" aria-label="CLI examples" className="flex flex-wrap gap-1">
                {CLI_SNIPPETS.map((s) => (
                  <button
                    key={s.id}
                    id={`cli-tab-${s.id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeCli.id === s.id}
                    aria-controls="cli-panel"
                    onClick={() => setActiveCli(s)}
                    className={`pressable rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      activeCli.id === s.id
                        ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div
              id="cli-panel"
              role="tabpanel"
              aria-labelledby={`cli-tab-${activeCli.id}`}
              className="p-4"
            >
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--rule)] bg-[var(--surface-subtle)] px-3.5 py-2.5 font-mono text-xs text-[var(--ink)]">
                <code className="overflow-x-auto whitespace-nowrap">
                  <span className="mr-2 select-none text-[var(--ink-tertiary)]">$</span>
                  {activeCli.command}
                </code>
                <button
                  type="button"
                  onClick={handleCopyCli}
                  aria-label={copiedCmd ? "Copied" : "Copy command"}
                  className="pressable shrink-0 rounded-md p-1 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
                >
                  {copiedCmd ? (
                    <Check size={14} className="text-[var(--diff-added-text)]" />
                  ) : (
                    <Copy size={14} />
                  )}
                </button>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                {activeCli.note}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-5 lg:pt-2">
          <div className="text-sm font-semibold text-[var(--ink-secondary)]">Workspace, sessions & CLI</div>
          <h3 className="text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl">
            Built for ten open files, saved sessions, and terminal muscle memory.
          </h3>
          <p className="text-[15px] leading-relaxed text-[var(--ink-secondary)]">
            Save an entire window of comparisons into a single{" "}
            <code className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--ink)]">
              .diffactly
            </code>{" "}
            session folder. Each tab’s text, comments, rewrite history, and attached reference files
            stay plain-text next to a readable{" "}
            <code className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--ink)]">
              Session.json
            </code>{" "}
            so you can sync or commit them cleanly.
          </p>

          <div className="divide-y divide-[var(--rule)] border-y border-[var(--rule)] text-sm">
            <div className="py-3.5">
              <div className="font-medium text-[var(--ink)]">Cross-platform session parity</div>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Open the exact same .diffactly session on macOS, Windows, or Linux with identical
                diff results from DiffactlyCore.
              </p>
            </div>
            <div className="py-3.5">
              <div className="font-medium text-[var(--ink)]">Inline comments & passage links</div>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Pin review notes to any line range and track accepted rewrites without mutating your
                source files until you decide.
              </p>
            </div>
            <div className="py-3.5">
              <div className="font-medium text-[var(--ink)]">Keyboard-first navigation</div>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                Jump tabs with ⌘1–⌘9, cycle views with ⌃⌘1–3, and step through regex matches even
                inside collapsed unchanged blocks.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenDownload}
            className="pressable inline-flex items-center gap-2 rounded-xl bg-[var(--ink)] px-4 py-2.5 text-sm font-semibold text-[var(--canvas)] hover:opacity-90"
          >
            <span>Download Desktop App</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </motion.article>
    </div>
  );
}
