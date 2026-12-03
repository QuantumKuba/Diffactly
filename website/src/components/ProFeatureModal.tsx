import { AnimatePresence, motion } from "framer-motion";
import {
  AppleLogo,
  Check,
  Desktop,
  DownloadSimple,
  LinuxLogo,
  LockSimple,
  WindowsLogo,
  X,
} from "@phosphor-icons/react";
import {
  GITHUB_RELEASES,
  PRO_FEATURES,
  type PlatformAsset,
  type ProFeatureDetail,
} from "../data/catalog";
import type { DetectedOS } from "../hooks/useLatestRelease";
import { useModalDialog } from "../hooks/useModalDialog";

interface ProFeatureModalProps {
  featureId: ProFeatureDetail["id"] | "download" | null;
  onClose: () => void;
  version: string;
  assets: PlatformAsset[];
  detectedOS: DetectedOS;
  onJumpToPricing: () => void;
  /** Switches the modal to the download list (used when no installer fits the visitor's OS) */
  onShowDownloads: () => void;
}

export function ProFeatureModal({
  featureId,
  onClose,
  version,
  assets,
  detectedOS,
  onJumpToPricing,
  onShowDownloads,
}: ProFeatureModalProps) {
  const { dialogRef, closeButtonRef } = useModalDialog(featureId !== null, onClose);

  const detail = featureId && featureId !== "download" ? PRO_FEATURES[featureId] : null;
  const primaryAsset =
    assets.find((a) =>
      detectedOS === "macos"
        ? a.os === "macos"
        : detectedOS === "windows"
          ? a.os === "windows"
          : a.os === "linux-deb"
    ) ?? assets[0];

  const osIcon = (os: PlatformAsset["os"]) => {
    if (os === "macos") return <AppleLogo size={16} weight="regular" />;
    if (os === "windows") return <WindowsLogo size={16} weight="regular" />;
    return <LinuxLogo size={16} weight="regular" />;
  };

  return (
    <AnimatePresence>
      {featureId && (
        <motion.div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
        >
          <div
            className="absolute inset-0 bg-black/45 backdrop-blur-[3px]"
            onClick={onClose}
            aria-hidden="true"
          />

          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pro-modal-title"
            className="relative w-full max-w-2xl overflow-hidden rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)] text-[var(--ink)]"
            style={{ boxShadow: "var(--shadow-popover)" }}
            initial={{ opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 260, damping: 26 }}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-4 border-b border-[var(--rule)] px-6 py-5">
              <div>
                <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-[var(--rule)] bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  {detail ? (
                    <>
                      <LockSimple size={12} weight="bold" />
                      <span>{detail.badge}</span>
                    </>
                  ) : (
                    <>
                      <Desktop size={12} weight="bold" />
                      <span>Diffactly Desktop {version}</span>
                    </>
                  )}
                </div>
                <h3
                  id="pro-modal-title"
                  className="text-xl font-semibold tracking-tight text-[var(--ink)]"
                >
                  {detail ? detail.title : "Download Diffactly Desktop"}
                </h3>
              </div>
              <button
                type="button"
                ref={closeButtonRef}
                onClick={onClose}
                aria-label="Close modal"
                className="pressable rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div className="max-h-[75dvh] overflow-y-auto px-6 py-5">
              {detail ? (
                <div className="space-y-5">
                  <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
                    {detail.summary}
                  </p>

                  {detail.screenshot && (
                    <div className="overflow-hidden rounded-xl border border-[var(--rule)] bg-[var(--surface-subtle)]">
                      <img
                        src={detail.screenshot}
                        alt={detail.title}
                        className="block h-auto w-full object-cover"
                      />
                    </div>
                  )}

                  <ul className="space-y-2.5">
                    {detail.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2.5 text-sm text-[var(--ink)]">
                        <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                          <Check size={11} weight="bold" />
                        </span>
                        <span className="leading-snug">{b}</span>
                      </li>
                    ))}
                  </ul>

                  <div className="flex flex-col gap-3 border-t border-[var(--rule)] pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <div className="text-xs text-[var(--ink-secondary)]">
                      Included in <strong className="text-[var(--ink)]">Diffactly Pro Desktop</strong>{" "}
                      — one-time lifetime license (macOS, Windows & Linux · {version})
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onJumpToPricing();
                        }}
                        className="pressable rounded-lg border border-[var(--rule-strong)] bg-[var(--surface)] px-3.5 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                      >
                        Compare plans
                      </button>
                      {detectedOS === "other" ? (
                        <button
                          type="button"
                          onClick={onShowDownloads}
                          className="pressable inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-fill)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
                        >
                          <DownloadSimple size={14} weight="bold" />
                          <span>See all downloads</span>
                        </button>
                      ) : (
                        <a
                          href={primaryAsset.url}
                          className="pressable inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-fill)] px-4 py-2 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-fill-hover)]"
                        >
                          <DownloadSimple size={14} weight="bold" />
                          <span>Download for {primaryAsset.label}</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <p className="text-sm leading-relaxed text-[var(--ink-secondary)]">
                    Run the exact same Swift diff engine locally with native speed, multi-tab
                    workspaces, .diffactly sessions, Insights, BYO-model AI rewrites, and the{" "}
                    <code className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-xs text-[var(--ink)]">
                      diffactly
                    </code>{" "}
                    CLI.
                  </p>

                  <div className="divide-y divide-[var(--rule)] overflow-hidden rounded-xl border border-[var(--rule)]">
                    {assets.map((asset) => {
                      const isPrimary = detectedOS !== "other" && asset.os === primaryAsset.os;
                      return (
                        <a
                          key={asset.os}
                          href={asset.url}
                          className="pressable flex items-center justify-between gap-4 bg-[var(--surface)] px-4 py-3.5 hover:bg-[var(--surface-hover)]"
                        >
                          <div className="flex items-center gap-3">
                            <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] text-[var(--ink)]">
                              {osIcon(asset.os)}
                            </span>
                            <div>
                              <div className="flex items-center gap-2 text-sm font-medium text-[var(--ink)]">
                                <span>{asset.label}</span>
                                {isPrimary && (
                                  <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                                    Detected
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[var(--ink-secondary)]">
                                {asset.requirement}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-3 text-right">
                            <span className="hidden font-mono text-xs text-[var(--ink-tertiary)] sm:inline">
                              {asset.format}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)]">
                              <DownloadSimple size={13} weight="bold" />
                              <span>Get</span>
                            </span>
                          </div>
                        </a>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[var(--ink-secondary)]">
                    <span>CLI archives & checksums available on GitHub Releases.</span>
                    <a
                      href={GITHUB_RELEASES}
                      target="_blank"
                      rel="noreferrer"
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      View all {version} release assets
                    </a>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
