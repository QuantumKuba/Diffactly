import { describe, expect, it } from "vitest";
import { buildJsonLd, canonicalUrl, ROUTE_SEO } from "./metadata";

describe("SEO metadata and JSON-LD", () => {
  it("keeps titles (30-60 chars) and meta descriptions (120-160 chars) within quality gates", () => {
    for (const meta of Object.values(ROUTE_SEO)) {
      expect(meta.title.length).toBeGreaterThanOrEqual(30);
      expect(meta.title.length).toBeLessThanOrEqual(60);
      expect(meta.description.length).toBeGreaterThanOrEqual(120);
      expect(meta.description.length).toBeLessThanOrEqual(160);
    }
  });

  it("emits valid Schema.org @graph blocks with absolute URLs and no deprecated FAQPage", () => {
    const home = buildJsonLd("/", "https://diffactly.com") as {
      "@context": string;
      "@graph": Array<{ "@type": string }>;
    };
    expect(home["@context"]).toBe("https://schema.org");
    const homeTypes = home["@graph"].map((n) => n["@type"]);
    expect(homeTypes).toContain("Organization");
    expect(homeTypes).toContain("SoftwareApplication");
    expect(homeTypes).toContain("WebApplication");
    expect(homeTypes).not.toContain("FAQPage");

    const diff = buildJsonLd("/diff", "https://diffactly.com/") as {
      "@context": string;
      "@graph": Array<{ "@type": string }>;
    };
    expect(diff["@graph"].map((n) => n["@type"])).toContain("BreadcrumbList");
    expect(canonicalUrl("/diff", "https://diffactly.com/")).toBe("https://diffactly.com/diff");
  });
});
