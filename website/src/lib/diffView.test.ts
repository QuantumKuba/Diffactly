import { describe, expect, it } from "vitest";
import { compareTexts, DEFAULT_DIFF_OPTIONS } from "../engine/diffEngine";
import { buildDisplayChunks } from "./diffView";

describe("buildDisplayChunks", () => {
  it("collapses long unchanged spans and expands them when requested", () => {
    const unchanged = Array.from({ length: 18 }, (_, i) => `line ${i + 1}`);
    const left = [...unchanged, "old tail"].join("\n");
    const right = [...unchanged, "new tail"].join("\n");
    const diff = compareTexts(left, right, DEFAULT_DIFF_OPTIONS);

    const collapsed = buildDisplayChunks(diff.rows, true, new Set(), "");
    const hiddenChunk = collapsed.find((c) => c.type === "collapsed");
    expect(hiddenChunk).toBeDefined();
    expect(hiddenChunk!.hiddenRows!.length).toBeGreaterThanOrEqual(4);

    const expanded = buildDisplayChunks(diff.rows, true, new Set([hiddenChunk!.id]), "");
    expect(expanded.every((c) => c.type === "row")).toBe(true);
    expect(expanded.length).toBe(diff.rows.length);
  });

  it("shows all rows when a search query is active", () => {
    const unchanged = Array.from({ length: 18 }, (_, i) => `line ${i + 1}`);
    const diff = compareTexts(
      [...unchanged, "old"].join("\n"),
      [...unchanged, "new"].join("\n"),
      DEFAULT_DIFF_OPTIONS
    );
    const chunks = buildDisplayChunks(diff.rows, true, new Set(), "line 5");
    expect(chunks.every((c) => c.type === "row")).toBe(true);
  });
});
