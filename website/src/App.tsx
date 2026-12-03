import { useCallback, useEffect, useState } from "react";
import {
  AppleLogo,
  ArrowDown,
  DownloadSimple,
  GithubLogo,
  LinuxLogo,
  ShieldCheck,
  WindowsLogo,
} from "@phosphor-icons/react";
import { Navbar } from "./components/Navbar";
import { DiffWorkbench } from "./components/DiffWorkbench";
import { ProShowcase } from "./components/ProShowcase";
import { PricingSection } from "./components/PricingSection";
import { FaqSection } from "./components/FaqSection";
import { ProFeatureModal } from "./components/ProFeatureModal";
import { StandaloneDiffPage } from "./pages/StandaloneDiffPage";
import { useLatestRelease } from "./hooks/useLatestRelease";
import { scrollBehavior } from "./lib/diffView";
import {
  GITHUB_ISSUES,
  GITHUB_RELEASES,
  GITHUB_REPO,
  type ProFeatureDetail,
} from "./data/catalog";
import {
  canonicalUrl,
  DEFAULT_SITE_URL,
  ROUTE_SEO,
  type AppRoute,
} from "./seo/metadata";

type Theme = "light" | "dark";

const THEME_KEY = "diffactly-theme";

function readSavedTheme(): Theme | null {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    return saved === "dark" || saved === "light" ? saved : null;
  } catch {
    return null;
  }
}

function normalizeRoute(pathname: string): AppRoute {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return clean === "/diff" ? "/diff" : "/";
}

interface AppProps {
  initialRoute?: AppRoute;
}

export default function App({ initialRoute }: AppProps = {}) {
  const [route, setRoute] = useState<AppRoute>(() => {
    if (initialRoute) return initialRoute;
    return typeof window === "undefined" ? "/" : normalizeRoute(window.location.pathname);
  });
  const [theme, setTheme] = useState<Theme>("light");
  const [modalFeature, setModalFeature] = useState<ProFeatureDetail["id"] | "download" | null>(
    null
  );
  const { version, assets, detectedOS } = useLatestRelease();

  // The inline script in index.html sets data-theme before paint (saved choice, else the system
  // appearance); read it after mount so the SSR HTML matches the first client render.
  useEffect(() => {
    const root = document.documentElement;
    setTheme(root.dataset.theme === "dark" ? "dark" : "light");
    // Follow the system appearance until the visitor picks one with the toggle
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      if (readSavedTheme()) return;
      const next: Theme = e.matches ? "dark" : "light";
      root.dataset.theme = next;
      setTheme(next);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  // Keep per-route <title>, <meta name="description">, and <link rel="canonical"> in sync on SPA nav
  useEffect(() => {
    const seo = ROUTE_SEO[route];
    const siteUrl = import.meta.env.VITE_SITE_URL || DEFAULT_SITE_URL;
    document.title = seo.title;
    const descEl = document.querySelector('meta[name="description"]');
    if (descEl) descEl.setAttribute("content", seo.description);
    const canonEl = document.querySelector('link[rel="canonical"]');
    if (canonEl) canonEl.setAttribute("href", canonicalUrl(route, siteUrl));
  }, [route]);

  useEffect(() => {
    const onPopState = () => {
      setRoute(normalizeRoute(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((to: AppRoute, hash?: string) => {
    const targetUrl = hash ? `${to}${hash}` : to;
    if (window.location.pathname + window.location.hash !== targetUrl) {
      window.history.pushState({}, "", targetUrl);
    }
    setRoute(to);
    if (hash) {
      const id = hash.replace(/^#/, "");
      requestAnimationFrame(() => {
        setTimeout(() => {
          document.getElementById(id)?.scrollIntoView({ behavior: scrollBehavior() });
        }, 40);
      });
    } else {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  const toggleTheme = useCallback(() => {
    const next: Theme = theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage blocked: the choice lasts for this page view only
    }
    setTheme(next);
  }, [theme]);

  const primaryAsset =
    assets.find((a) =>
      detectedOS === "macos"
        ? a.os === "macos"
        : detectedOS === "windows"
          ? a.os === "windows"
          : a.os === "linux-deb"
    ) ?? assets[0];

  const primaryOsIcon =
    detectedOS === "macos" ? (
      <AppleLogo size={16} weight="bold" />
    ) : detectedOS === "windows" ? (
      <WindowsLogo size={16} weight="bold" />
    ) : detectedOS === "linux" ? (
      <LinuxLogo size={16} weight="bold" />
    ) : (
      <DownloadSimple size={16} weight="bold" />
    );

  const proModal = (
    <ProFeatureModal
      featureId={modalFeature}
      onClose={() => setModalFeature(null)}
      version={version}
      assets={assets}
      detectedOS={detectedOS}
      onShowDownloads={() => setModalFeature("download")}
      onJumpToPricing={() => {
        if (route !== "/") {
          navigate("/", "#pricing");
        } else {
          document.getElementById("pricing")?.scrollIntoView({ behavior: scrollBehavior() });
        }
      }}
    />
  );

  if (route === "/diff") {
    return (
      <>
        <StandaloneDiffPage
          theme={theme}
          onToggleTheme={toggleTheme}
          onNavigate={navigate}
          onOpenPro={(id) => setModalFeature(id)}
        />
        {proModal}
      </>
    );
  }

  return (
    <div className="relative min-h-[100dvh] overflow-x-clip bg-[var(--canvas)] text-[var(--ink)]">
      <Navbar
        theme={theme}
        onToggleTheme={toggleTheme}
        version={version}
        onOpenDownload={() => setModalFeature("download")}
        onNavigate={navigate}
      />

      <main className="relative">
        <div className="relative mx-auto max-w-[1380px] px-4 sm:px-6 lg:px-8">
          {/* Asymmetric Editorial Masthead (Left 7 / Right 5 — zero centered hero slop) */}
          <section className="grid grid-cols-1 gap-8 pb-10 pt-10 sm:pt-14 lg:grid-cols-12 lg:items-end lg:pb-12">
            <div className="lg:col-span-7">
              <div className="mb-4 inline-flex max-w-full flex-wrap items-center gap-2 rounded-full border border-[var(--rule-strong)] bg-[var(--surface)] px-3 py-1 text-xs text-[var(--ink-secondary)]">
                <ShieldCheck size={14} className="shrink-0 text-[var(--diff-added-text)]" weight="bold" />
                <span>Zero server uploads · Diffs run locally in your browser</span>
              </div>

              <h1 className="text-3xl font-semibold tracking-tight text-[var(--ink)] sm:text-5xl lg:text-[52px] lg:leading-[1.04]">
                Exact diffs in your browser.
                <br />
                <span className="text-[var(--ink-secondary)]">
                  Full workbench on desktop.
                </span>
              </h1>

              <p className="mt-4 max-w-[58ch] text-[15.5px] leading-relaxed text-[var(--ink-secondary)]">
                Compare code, configs, and drafts immediately with Smart typo-level precision and
                moved-block detection. Upgrade to{" "}
                <strong className="font-medium text-[var(--ink)]">Diffactly Desktop Pro</strong> for
                Insights, AI-tell scanning, BYO-model rewrites, saved{" "}
                <code className="rounded bg-[var(--surface-subtle)] px-1 py-0.5 font-mono text-xs text-[var(--ink)]">
                  .diffactly
                </code>{" "}
                sessions, and native CLI speed.
              </p>
            </div>

            {/* Right-aligned OS-aware Download Strip */}
            <div className="lg:col-span-5">
              <div className="rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <img
                      src="/icon.png"
                      alt=""
                      className="h-10 w-10 rounded-xl shadow-xs"
                      width={40}
                      height={40}
                    />
                    <div>
                      <div className="text-sm font-semibold text-[var(--ink)]">
                        Diffactly Desktop Pro
                      </div>
                      <div className="text-xs text-[var(--ink-secondary)]">
                        {version} · macOS, Windows & Linux
                      </div>
                    </div>
                  </div>
                  <a
                    href="#workbench"
                    className="hidden items-center gap-1 text-xs text-[var(--ink-tertiary)] hover:text-[var(--ink)] sm:inline-flex"
                  >
                    <span>Web tool</span>
                    <ArrowDown size={11} />
                  </a>
                </div>

                <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                  {detectedOS === "other" ? (
                    <button
                      type="button"
                      onClick={() => setModalFeature("download")}
                      className="pressable inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent-fill)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
                    >
                      {primaryOsIcon}
                      <span>See all downloads</span>
                    </button>
                  ) : (
                    <a
                      href={primaryAsset.url}
                      className="pressable inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent-fill)] px-4 py-2.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
                    >
                      {primaryOsIcon}
                      <span>Download for {primaryAsset.label}</span>
                    </a>
                  )}
                  {detectedOS !== "other" && (
                  <button
                    type="button"
                    onClick={() => setModalFeature("download")}
                    className="pressable inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                  >
                    <DownloadSimple size={14} />
                    <span>Other OS</span>
                  </button>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--rule)] pt-2.5 text-[11px] text-[var(--ink-tertiary)]">
                  <span>Swift diff core · MIT open engine</span>
                  <a
                    href={GITHUB_REPO}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink)]"
                  >
                    <GithubLogo size={13} />
                    <span>QuantumKuba/Diffactly</span>
                  </a>
                </div>
              </div>
            </div>
          </section>

          {/* Live Client-Side Interactive Diff Workbench */}
          <DiffWorkbench
            onOpenPro={(id) => setModalFeature(id)}
            onOpenStandalone={() => navigate("/diff")}
          />

          {/* Desktop Pro Editorial Showcase */}
          <ProShowcase
            onOpenPro={(id) => setModalFeature(id)}
            onOpenDownload={() => setModalFeature("download")}
          />

          {/* Pricing & Complete Web vs. Pro Matrix */}
          <PricingSection
            version={version}
            onOpenDownload={() => setModalFeature("download")}
          />

          {/* GEO-ready Straight Answers & FAQ */}
          <FaqSection />
        </div>
      </main>

      {/* Architectural Footer */}
      <footer className="border-t border-[var(--rule)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-[1380px] flex-col gap-6 px-4 py-10 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <img
              src="/icon.png"
              alt=""
              className="h-7 w-7 rounded-lg"
              width={28}
              height={28}
            />
            <div>
              <div className="text-sm font-semibold text-[var(--ink)]">Diffactly</div>
              <div className="text-xs text-[var(--ink-tertiary)]">
                Client-side diffing · Native macOS, Windows & Linux workbench
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-[var(--ink-secondary)]">
            <a href="#workbench" className="hover:text-[var(--ink)]">
              Web Diff
            </a>
            <a
              href="/diff"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate("/diff");
              }}
              className="hover:text-[var(--ink)]"
            >
              Full-Screen Diff
            </a>
            <a href="#desktop-pro" className="hover:text-[var(--ink)]">
              Desktop Pro
            </a>
            <a href="#pricing" className="hover:text-[var(--ink)]">
              Pricing
            </a>
            <a href="#faq" className="hover:text-[var(--ink)]">
              FAQ
            </a>
            <a
              href={GITHUB_RELEASES}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--ink)]"
            >
              Releases ({version})
            </a>
            <a
              href={GITHUB_REPO}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--ink)]"
            >
              GitHub
            </a>
            <a
              href={GITHUB_ISSUES}
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--ink)]"
            >
              Report an issue
            </a>
          </div>
        </div>
      </footer>

      {proModal}
    </div>
  );
}
