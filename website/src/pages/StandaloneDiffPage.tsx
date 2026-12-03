import { type MouseEvent } from "react";
import { Desktop, Moon, Sun } from "@phosphor-icons/react";
import type { ProFeatureDetail } from "../data/catalog";
import { DiffCheckerSurface } from "../components/DiffCheckerSurface";

interface StandaloneDiffPageProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  onNavigate: (path: "/" | "/diff", hash?: string) => void;
  onOpenPro: (feature: ProFeatureDetail["id"] | "download") => void;
}

export function StandaloneDiffPage({
  theme,
  onToggleTheme,
  onNavigate,
  onOpenPro,
}: StandaloneDiffPageProps) {
  const handleHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate("/");
  };

  return (
    <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--canvas)] text-[var(--ink)]">
      {/* Minimal Distraction-Free Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[var(--rule)] bg-[var(--surface)] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <a
            href="/"
            onClick={handleHomeClick}
            className="flex items-center gap-2 text-[var(--ink)] hover:opacity-85"
          >
            <img
              src="/icon.png"
              alt=""
              width={24}
              height={24}
              className="h-6 w-6 rounded-md"
            />
            <h1 className="text-sm font-semibold tracking-tight">Diffactly</h1>
          </a>
          <span className="hidden rounded-md border border-[var(--rule)] bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)] sm:inline">
            Online Text Compare
          </span>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/"
            onClick={handleHomeClick}
            className="hidden text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink)] sm:inline"
          >
            Overview & Pricing
          </a>

          <button
            type="button"
            onClick={() => onOpenPro("download")}
            className="pressable tap-target inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--rule-strong)] bg-[var(--surface-subtle)] px-2.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Desktop size={14} />
            <span>Desktop Pro</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            className="pressable tap-target inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>
        </div>
      </header>

      {/* Edge-to-Edge Diffchecker Surface */}
      <DiffCheckerSurface variant="standalone" onOpenPro={(id) => onOpenPro(id)} />
    </div>
  );
}
