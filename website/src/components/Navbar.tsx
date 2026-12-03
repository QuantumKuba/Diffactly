import type { MouseEvent } from "react";
import {
  ArrowsOutSimple,
  Desktop,
  GithubLogo,
  Moon,
  Sun,
} from "@phosphor-icons/react";
import { GITHUB_REPO } from "../data/catalog";

interface NavbarProps {
  theme: "light" | "dark";
  onToggleTheme: () => void;
  version: string;
  onOpenDownload: () => void;
  onNavigate: (path: "/" | "/diff", hash?: string) => void;
}

export function Navbar({
  theme,
  onToggleTheme,
  version,
  onOpenDownload,
  onNavigate,
}: NavbarProps) {
  const handleDiffClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate("/diff");
  };

  const handleHomeClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate("/");
  };

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--rule)] bg-[var(--canvas)]/88 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-[1380px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <a
          href="/"
          onClick={handleHomeClick}
          aria-label="Diffactly home"
          className="flex items-center gap-2.5 text-[var(--ink)]"
        >
          <img
            src="/icon.png"
            alt=""
            className="h-7 w-7 rounded-lg shadow-xs"
            width={28}
            height={28}
          />
          <span className="text-[15px] font-semibold tracking-tight">Diffactly</span>
          <span className="hidden rounded-md border border-[var(--rule)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink-secondary)] sm:inline">
            {version}
          </span>
        </a>

        <nav
          aria-label="Primary"
          className="hidden items-center gap-6 text-[13px] font-medium text-[var(--ink-secondary)] md:flex"
        >
          <a href="#workbench" className="transition-colors hover:text-[var(--ink)]">
            Web Diff
          </a>
          <a
            href="/diff"
            onClick={handleDiffClick}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-[var(--ink)]"
          >
            <ArrowsOutSimple size={13} className="text-[var(--accent)]" />
            <span>Full-Screen Diff</span>
          </a>
          <a href="#desktop-pro" className="transition-colors hover:text-[var(--ink)]">
            Desktop Pro
          </a>
          <a href="#cli" className="transition-colors hover:text-[var(--ink)]">
            CLI & Git
          </a>
          <a href="#pricing" className="transition-colors hover:text-[var(--ink)]">
            Pricing
          </a>
        </nav>

        <div className="flex items-center gap-2">
          <a
            href="/diff"
            onClick={handleDiffClick}
            className="pressable tap-target inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] md:hidden"
          >
            <ArrowsOutSimple size={13} className="text-[var(--accent)]" />
            <span>Diff</span>
          </a>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            className="pressable tap-target inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--rule)] bg-[var(--surface)] text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
          </button>

          <a
            href={GITHUB_REPO}
            target="_blank"
            rel="noreferrer"
            aria-label="Diffactly on GitHub"
            className="pressable tap-target hidden h-8 items-center gap-1.5 rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)] sm:inline-flex"
          >
            <GithubLogo size={15} />
            <span>GitHub</span>
          </a>

          <button
            type="button"
            onClick={onOpenDownload}
            className="pressable tap-target inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--accent-fill)] px-3 text-xs font-semibold sm:text-sm text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
          >
            <Desktop size={14} weight="bold" />
            <span>Get Desktop</span>
          </button>
        </div>
      </div>
    </header>
  );
}
