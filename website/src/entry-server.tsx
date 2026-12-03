import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { MotionConfig } from "framer-motion";
import App from "./App";
import {
  buildJsonLd,
  canonicalUrl,
  normalizeSiteUrl,
  ROUTE_SEO,
  type AppRoute,
} from "./seo/metadata";

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function renderRoute(route: AppRoute, rawSiteUrl?: string): { html: string; head: string } {
  const siteUrl = normalizeSiteUrl(rawSiteUrl);
  const seo = ROUTE_SEO[route];
  const canonical = canonicalUrl(route, siteUrl);
  const ogImage = `${siteUrl}${seo.ogImagePath}`;
  const jsonLd = JSON.stringify(buildJsonLd(route, siteUrl)).replace(/</g, "\\u003c");

  const head = [
    `<title>${escapeHtml(seo.title)}</title>`,
    `<meta name="description" content="${escapeAttr(seo.description)}" />`,
    `<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1" />`,
    `<link rel="canonical" href="${escapeAttr(canonical)}" />`,
    `<meta property="og:site_name" content="Diffactly" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:url" content="${escapeAttr(canonical)}" />`,
    `<meta property="og:title" content="${escapeAttr(seo.ogTitle)}" />`,
    `<meta property="og:description" content="${escapeAttr(seo.ogDescription)}" />`,
    `<meta property="og:image" content="${escapeAttr(ogImage)}" />`,
    `<meta property="og:image:alt" content="${escapeAttr(seo.ogImageAlt)}" />`,
    `<meta property="og:image:width" content="${seo.ogImageWidth}" />`,
    `<meta property="og:image:height" content="${seo.ogImageHeight}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeAttr(seo.ogTitle)}" />`,
    `<meta name="twitter:description" content="${escapeAttr(seo.ogDescription)}" />`,
    `<meta name="twitter:image" content="${escapeAttr(ogImage)}" />`,
    `<meta name="twitter:image:alt" content="${escapeAttr(seo.ogImageAlt)}" />`,
    `<script type="application/ld+json">${jsonLd}</script>`,
  ].join("\n    ");

  const html = renderToString(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <App initialRoute={route} />
      </MotionConfig>
    </StrictMode>
  );

  return { html, head };
}
