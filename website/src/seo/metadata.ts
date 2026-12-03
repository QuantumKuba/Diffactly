export type AppRoute = "/" | "/diff";

export const DEFAULT_SITE_URL = "https://diffactly.vercel.app";
export const APP_VERSION = "3.4.1";
export const LAST_MODIFIED_DATE = "2026-12-01";
export const GITHUB_URL = "https://github.com/QuantumKuba/Diffactly";

export function normalizeSiteUrl(raw?: string): string {
  const base = (raw || DEFAULT_SITE_URL).trim().replace(/\/+$/, "");
  return base || DEFAULT_SITE_URL;
}

export interface RouteSeoMeta {
  route: AppRoute;
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
  ogImagePath: string;
  ogImageAlt: string;
  ogImageWidth: number;
  ogImageHeight: number;
}

export const ROUTE_SEO: Record<AppRoute, RouteSeoMeta> = {
  "/": {
    route: "/",
    // 59 chars (within 30-60 display sweet spot)
    title: "Diffactly — Private Online Diff Checker & Desktop Workbench",
    // 155 chars (within 120-160 display sweet spot)
    description:
      "Compare text, code, and documents 100% locally in your browser with Smart precision and moved-block detection. Upgrade to Diffactly Desktop Pro ($49 once).",
    ogTitle: "Diffactly — Private Online Diff Checker & Desktop Workbench",
    ogDescription:
      "Free 100% client-side text diff checker in your browser. Upgrade to Diffactly Desktop Pro ($49 lifetime) for Insights, AI-tell scanning, BYO-model rewrites, and CLI.",
    ogImagePath: "/screenshots/insights-light.png",
    ogImageAlt:
      "Diffactly split view comparing release notes with moved-block ribbons and the Insights panel",
    ogImageWidth: 3424,
    ogImageHeight: 2124,
  },
  "/diff": {
    route: "/diff",
    // 55 chars
    title: "Free Online Text Diff Checker (100% Local) — Diffactly",
    // 156 chars
    description:
      "Distraction-free side-by-side and unified text diff tool running entirely in your browser. Zero server uploads, Smart typo diffs, moved blocks, and .patch.",
    ogTitle: "Diffactly Text Compare — 100% Client-Side Online Diff Tool",
    ogDescription:
      "Compare code, configs, and prose privately in your browser on desktop or mobile. Split and Unified views, ignore rules, transforms, and .patch export.",
    ogImagePath: "/screenshots/split-view-dark.png",
    ogImageAlt: "Diffactly split diff view comparing TypeScript code in dark mode",
    ogImageWidth: 3224,
    ogImageHeight: 1634,
  },
};

export function canonicalUrl(route: AppRoute, siteUrl: string): string {
  const base = normalizeSiteUrl(siteUrl);
  return route === "/" ? `${base}/` : `${base}${route}`;
}

/**
 * Verified Schema.org @graph JSON-LD (2026 Google Search compliant).
 * Uses only active, verified types: Organization, WebSite, WebApplication,
 * SoftwareApplication, Offer, and BreadcrumbList (no deprecated FAQPage/HowTo).
 */
export function buildJsonLd(route: AppRoute, siteUrl: string): Record<string, unknown> {
  const base = normalizeSiteUrl(siteUrl);
  const pageUrl = canonicalUrl(route, base);
  const logoUrl = `${base}/icon.png`;

  const orgNode = {
    "@type": "Organization",
    "@id": `${base}/#organization`,
    name: "Diffactly",
    url: `${base}/`,
    logo: {
      "@type": "ImageObject",
      url: logoUrl,
      width: 1024,
      height: 1024,
    },
    sameAs: [GITHUB_URL],
  };

  const webSiteNode = {
    "@type": "WebSite",
    "@id": `${base}/#website`,
    name: "Diffactly",
    url: `${base}/`,
    publisher: { "@id": `${base}/#organization` },
  };

  const webAppNode = {
    "@type": "WebApplication",
    "@id": `${base}/diff#webapp`,
    name: "Diffactly Web Diff Checker",
    url: `${base}/diff`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "Any",
    browserRequirements: "Requires a modern web browser with JavaScript enabled",
    isAccessibleForFree: true,
    description:
      "100% client-side online text and code diff checker with Split and Unified views, Smart typo-level precision, moved-block detection, ignore rules, transforms, and unified patch export.",
    screenshot: `${base}/screenshots/split-view-dark.png`,
    publisher: { "@id": `${base}/#organization` },
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      url: `${base}/diff`,
    },
    featureList: [
      "100% client-side comparison with zero server uploads",
      "Split and Unified diff views",
      "Smart, Word, and Character inline precision",
      "Moved-block and moved-and-edited block detection",
      "Ignore whitespace, case, smart quotes, and dash styles",
      "Text transforms and unified .patch export",
    ],
  };

  if (route === "/diff") {
    return {
      "@context": "https://schema.org",
      "@graph": [
        orgNode,
        webSiteNode,
        webAppNode,
        {
          "@type": "WebPage",
          "@id": `${pageUrl}#webpage`,
          url: pageUrl,
          name: ROUTE_SEO["/diff"].title,
          description: ROUTE_SEO["/diff"].description,
          isPartOf: { "@id": `${base}/#website` },
          mainEntity: { "@id": `${base}/diff#webapp` },
          dateModified: LAST_MODIFIED_DATE,
        },
        {
          "@type": "BreadcrumbList",
          "@id": `${pageUrl}#breadcrumb`,
          itemListElement: [
            {
              "@type": "ListItem",
              position: 1,
              name: "Diffactly",
              item: `${base}/`,
            },
            {
              "@type": "ListItem",
              position: 2,
              name: "Online Diff Checker",
              item: `${base}/diff`,
            },
          ],
        },
      ],
    };
  }

  const desktopAppNode = {
    "@type": "SoftwareApplication",
    "@id": `${base}/#desktop-pro`,
    name: "Diffactly Desktop Pro",
    url: `${base}/`,
    downloadUrl: `${GITHUB_URL}/releases/latest`,
    applicationCategory: "DeveloperApplication",
    operatingSystem: "macOS 14+, Windows 10+, Linux x64",
    softwareVersion: APP_VERSION,
    description:
      "Offline-first desktop diff checker and writing workbench for macOS, Windows, and Linux powered by a compiled Swift diff engine, with Insights, AI-tell scanning, BYO-model rewrites, .diffactly sessions, and CLI.",
    screenshot: `${base}/screenshots/insights-light.png`,
    publisher: { "@id": `${base}/#organization` },
    offers: {
      "@type": "Offer",
      price: "49",
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      url: `${base}/#pricing`,
      description: "One-time lifetime license for macOS, Windows, and Linux",
    },
    featureList: [
      "Native SwiftUI macOS app and cross-platform Windows/Linux desktop app",
      "Multi-tab comparisons and autosaved .diffactly session packages",
      "Insights panel with 24-bucket clickable change map and word-frequency shifts",
      "AI-writing tell scanner and sentence cadence burstiness analysis",
      "Bring-your-own-model AI Humanizer, Academic Humanizer, Blend, and Diff Summary",
      "Local AI support via Ollama, LM Studio, and oMLX",
      "Compiled Swift diffactly CLI and external git diff integration",
    ],
  };

  return {
    "@context": "https://schema.org",
    "@graph": [
      orgNode,
      webSiteNode,
      webAppNode,
      desktopAppNode,
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: ROUTE_SEO["/"].title,
        description: ROUTE_SEO["/"].description,
        isPartOf: { "@id": `${base}/#website` },
        about: { "@id": `${base}/#desktop-pro` },
        dateModified: LAST_MODIFIED_DATE,
      },
    ],
  };
}
