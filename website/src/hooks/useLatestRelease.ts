import { useEffect, useState } from "react";
import {
  FALLBACK_ASSETS,
  FALLBACK_VERSION,
  GITHUB_REPO,
  type PlatformAsset,
} from "../data/catalog";

/** "other": iOS, iPadOS, Android or anything unrecognised — no desktop installer fits. */
export type DetectedOS = "macos" | "windows" | "linux" | "other";

export function detectUserOS(): DetectedOS {
  if (typeof navigator === "undefined") return "macos";
  const ua = (navigator.userAgent || "").toLowerCase();
  const platform = (navigator.platform || "").toLowerCase();
  if (/iphone|ipad|ipod|android/.test(ua)) return "other";
  if (ua.includes("win") || platform.includes("win")) return "windows";
  if (ua.includes("linux")) return "linux";
  if (ua.includes("mac") || platform.includes("mac")) {
    // iPadOS reports itself as a Mac; only touch distinguishes it
    return navigator.maxTouchPoints > 1 ? "other" : "macos";
  }
  return "other";
}

interface ReleaseState {
  version: string;
  assets: PlatformAsset[];
  detectedOS: DetectedOS;
}

interface GitHubAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name?: string;
  assets?: GitHubAsset[];
}

export function useLatestRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>(() => ({
    version: FALLBACK_VERSION,
    assets: FALLBACK_ASSETS,
    detectedOS: "macos",
  }));

  useEffect(() => {
    const detected = detectUserOS();
    if (detected !== "macos") {
      setState((prev) => ({ ...prev, detectedOS: detected }));
    }
    const controller = new AbortController();
    fetch("https://api.github.com/repos/QuantumKuba/Diffactly/releases/latest", {
      signal: controller.signal,
      headers: { Accept: "application/vnd.github+json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: GitHubRelease | null) => {
        if (!data?.tag_name || !Array.isArray(data.assets)) return;
        const find = (re: RegExp) => data.assets!.find((a) => re.test(a.name));
        const mac = find(/macos.*\.zip$/i);
        const win = find(/win.*\.exe$/i);
        const deb = find(/\.deb$/i);
        const appImage = find(/\.AppImage$/i);

        const nextAssets: PlatformAsset[] = [
          {
            ...FALLBACK_ASSETS[0],
            fileName: mac?.name ?? FALLBACK_ASSETS[0].fileName,
            url: mac?.browser_download_url ?? `${GITHUB_REPO}/releases/latest`,
          },
          {
            ...FALLBACK_ASSETS[1],
            fileName: win?.name ?? FALLBACK_ASSETS[1].fileName,
            url: win?.browser_download_url ?? `${GITHUB_REPO}/releases/latest`,
          },
          {
            ...FALLBACK_ASSETS[2],
            fileName: deb?.name ?? FALLBACK_ASSETS[2].fileName,
            url: deb?.browser_download_url ?? `${GITHUB_REPO}/releases/latest`,
          },
          {
            ...FALLBACK_ASSETS[3],
            fileName: appImage?.name ?? FALLBACK_ASSETS[3].fileName,
            url: appImage?.browser_download_url ?? `${GITHUB_REPO}/releases/latest`,
          },
        ];

        setState((prev) => ({
          ...prev,
          version: data.tag_name!,
          assets: nextAssets,
        }));
      })
      .catch(() => {
        // Silently keep fallback v3.4.1 release links when offline or rate-limited
      });

    return () => controller.abort();
  }, []);

  return state;
}
