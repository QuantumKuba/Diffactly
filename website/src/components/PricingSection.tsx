import {
  Check,
  Desktop,
  DownloadSimple,
  Minus,
} from "@phosphor-icons/react";
import { GITHUB_RELEASES, PLAN_MATRIX } from "../data/catalog";

interface PricingSectionProps {
  version: string;
  onOpenDownload: () => void;
}

export function PricingSection({ version, onOpenDownload }: PricingSectionProps) {
  const categories = ["Core Diff", "Workflow", "AI & Analysis", "Platform"] as const;

  return (
    <section id="pricing" className="border-t border-[var(--rule)] py-20 sm:py-28">
      {/* Header */}
      <div className="mb-12 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-end">
        <div className="lg:col-span-7">
          <div className="mb-3 text-sm font-semibold text-[var(--ink-secondary)]">
            Pricing & plans
          </div>
          <h2 className="text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-5xl sm:leading-[1.04]">
            Free in the browser.
            <br />
            <span className="text-[var(--ink-secondary)]">
              Pay once for the desktop workbench.
            </span>
          </h2>
        </div>

        <div className="flex flex-col items-start gap-2 lg:col-span-5 lg:items-end">
          <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--ink)]">
            <span className="h-2 w-2 rounded-full bg-[var(--diff-added)]" />
            <span>Lifetime license · No recurring subscription</span>
          </div>
          <span className="text-[11px] text-[var(--ink-tertiary)]">
            No login needed for Web · Desktop includes macOS, Windows & Linux
          </span>
        </div>
      </div>

      {/* Asymmetric 2-Column Tier Comparison (no 3-equal-card slop) */}
      <div className="mb-16 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Web Free Tier (5 cols) */}
        <div className="flex flex-col justify-between rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)] p-7 lg:col-span-5">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-[var(--ink-secondary)]">
                Diffactly Web
              </span>
              <span className="rounded-full border border-[var(--rule)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] text-[var(--ink-secondary)]">
                Client-side
              </span>
            </div>

            <div className="mt-5 flex items-baseline gap-2">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-[var(--ink)]">
                $0
              </span>
              <span className="text-sm text-[var(--ink-secondary)]">forever · no signup</span>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-[var(--ink-secondary)]">
              Full client-side diff checker right here in your browser. Zero upload limits on
              sessions, zero paywalled basic features — everything runs in your tab.
            </p>

            <ul className="mt-6 space-y-2.5 border-t border-[var(--rule)] pt-6 text-sm text-[var(--ink)]">
              {[
                "Unlimited local comparisons in Split, Unified & Edit views",
                "Smart, Word & Character precision with moved-block detection",
                "Ignore whitespace, case, smart quotes & dash styles",
                "Text transforms, drag-and-drop files & .patch export",
                "100% browser execution — your text never hits a server",
              ].map((item) => (
                <li key={item} className="flex items-start gap-2.5">
                  <Check size={15} weight="bold" className="mt-0.5 shrink-0 text-[var(--diff-added-text)]" />
                  <span className="leading-snug">{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-8">
            <a
              href="#workbench"
              className="pressable inline-flex w-full items-center justify-center rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-4 py-2.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              Use Web Diff above
            </a>
          </div>
        </div>

        {/* Desktop Pro Tier (7 cols, emphasized with Cobalt accent border — one-time lifetime license) */}
        <div
          className="relative flex flex-col justify-between rounded-2xl border-2 border-[var(--accent)] bg-[var(--surface)] p-7 lg:col-span-7"
          style={{ boxShadow: "var(--shadow-workbench)" }}
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-[var(--accent)]">
                  Diffactly Desktop Pro
                </span>
                <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  Lifetime license
                </span>
              </div>
              <span className="text-xs text-[var(--ink-tertiary)]">
                macOS · Windows · Linux ({version})
              </span>
            </div>

            <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-4xl font-semibold tracking-tight tabular-nums text-[var(--ink)]">
                $49
              </span>
              <span className="text-sm text-[var(--ink-secondary)]">
                one-time payment · own forever, zero subscription
              </span>
            </div>

            <p className="mt-3 max-w-[60ch] text-sm leading-relaxed text-[var(--ink-secondary)]">
              Pay once and run the full offline-first desktop workbench on macOS, Windows, and
              Linux. Powered by our compiled Swift engine for engineers, technical writers, and
              researchers comparing codebases, manuscripts, and multi-file revisions every day.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-[var(--rule)] pt-6 text-sm text-[var(--ink)] sm:grid-cols-2">
              {[
                "Everything in Diffactly Web, at native speed",
                "Multi-tab window & persistent .diffactly Sessions",
                "Insights panel, clickable change map & word shifts",
                "AI-writing tell scanner & cadence burstiness check",
                "BYO-model AI Humanizer, Academic Humanizer & Blend",
                "In-context passage rewrites & reference folders",
                "Local models via Ollama, LM Studio & oMLX",
                "Inline comments, connector ribbons & diffactly CLI",
              ].map((item) => (
                <div key={item} className="flex items-start gap-2.5">
                  <Check size={15} weight="bold" className="mt-0.5 shrink-0 text-[var(--accent)]" />
                  <span className="leading-snug">{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button
              type="button"
              onClick={onOpenDownload}
              className="pressable inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent-fill)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
            >
              <DownloadSimple size={16} weight="bold" />
              <span>Get Lifetime License · Download ({version})</span>
            </button>
            <a
              href={GITHUB_RELEASES}
              target="_blank"
              rel="noreferrer"
              className="pressable inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface)] px-4 py-2.5 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
            >
              <Desktop size={15} />
              <span>All installers</span>
            </a>
          </div>
        </div>
      </div>

      {/* Hairline-divided Complete Feature Matrix (zero card bloat) */}
      <div className="overflow-x-auto">
        <div className="min-w-[600px]">
          <div className="grid grid-cols-12 border-b border-[var(--rule-strong)] pb-3 text-xs font-semibold text-[var(--ink-tertiary)]">
            <div className="col-span-6">Capability</div>
            <div className="col-span-3 text-center">Web ($0)</div>
            <div className="col-span-3 text-center text-[var(--accent)]">Desktop Pro ($49 once)</div>
          </div>

          {categories.map((cat) => (
            <div key={cat} className="mt-6">
              <div className="mb-2 text-xs font-semibold text-[var(--ink-secondary)]">
                {cat}
              </div>
              <div className="divide-y divide-[var(--rule)] border-y border-[var(--rule)]">
                {PLAN_MATRIX.filter((r) => r.category === cat).map((row) => (
                  <div
                    key={row.capability}
                    className="grid grid-cols-12 items-center py-3 text-[13.5px]"
                  >
                    <div className="col-span-6 pr-4 text-[var(--ink)]">{row.capability}</div>
                    <div className="col-span-3 flex justify-center text-xs text-[var(--ink-secondary)]">
                      {row.web === true ? (
                        <>
                          <Check size={16} weight="bold" className="text-[var(--diff-added-text)]" aria-hidden="true" />
                          <span className="sr-only">Included</span>
                        </>
                      ) : row.web === false ? (
                        <>
                          <Minus size={15} className="text-[var(--ink-tertiary)] opacity-50" aria-hidden="true" />
                          <span className="sr-only">Not included</span>
                        </>
                      ) : (
                        <span className="text-xs">{row.web}</span>
                      )}
                    </div>
                    <div className="col-span-3 flex justify-center text-xs font-medium text-[var(--ink)]">
                      {row.pro === true ? (
                        <>
                          <Check size={16} weight="bold" className="text-[var(--accent)]" aria-hidden="true" />
                          <span className="sr-only">Included</span>
                        </>
                      ) : (
                        <span className="text-xs text-[var(--accent)]">
                          {row.pro}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
