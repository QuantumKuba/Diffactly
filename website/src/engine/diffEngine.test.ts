import { describe, expect, it } from "vitest";
import {
  applyTextTransform,
  compareTexts,
  DEFAULT_DIFF_OPTIONS,
  formatUnifiedPatch,
} from "./diffEngine";

describe("compareTexts", () => {
  it("detects identical texts with 100% similarity", () => {
    const res = compareTexts("hello\nworld\n", "hello\nworld\n");
    expect(res.hunks).toHaveLength(0);
    expect(res.stats.similarity).toBe(1);
    expect(res.stats.unchangedLines).toBe(2);
  });

  it("pairs modified lines and highlights typo-level changes in smart precision", () => {
    const res = compareTexts(
      "Dashboards load much faster than before.\nTeams can have up to 10 members.",
      "Dashboards now load up to 3x faster than before.\nTeams can have up to 25 members.",
      { ...DEFAULT_DIFF_OPTIONS, level: "smart" }
    );
    expect(res.rows.every((r) => r.kind === "modified")).toBe(true);
    const secondRight = res.rows[1].right!.segments;
    expect(secondRight.some((s) => s.changed && s.text.includes("25"))).toBe(true);
    expect(secondRight.some((s) => !s.changed && s.text.includes("Teams can have up to "))).toBe(true);
  });

  it("detects moved blocks across non-adjacent sections", () => {
    const left = [
      "# Release Notes",
      "Intro paragraph.",
      "",
      "## Features",
      "- Faster parser",
      "",
      "## Upgrading",
      "Download the latest installer from the releases page.",
      "Your existing sessions migrate automatically on launch.",
    ].join("\n");

    const right = [
      "# Release Notes",
      "Intro paragraph.",
      "",
      "## Upgrading",
      "Download the latest installer from the releases page.",
      "Your existing sessions migrate automatically on launch.",
      "",
      "## Features",
      "- Faster parser",
    ].join("\n");

    const res = compareTexts(left, right, { ...DEFAULT_DIFF_OPTIONS, detectMoves: true });
    expect(res.moves.length).toBeGreaterThanOrEqual(1);
    expect(res.stats.movedLines).toBeGreaterThanOrEqual(2);
    expect(res.rows.some((r) => r.moveId !== null && r.left?.text === "## Features")).toBe(true);
  });

  it("respects ignoreCase, ignoreWhitespace, ignoreQuotes, and ignoreDashes", () => {
    const left = `  “Hello — world”  `;
    const right = `"hello - world"`;
    const strict = compareTexts(left, right, DEFAULT_DIFF_OPTIONS);
    expect(strict.hunks.length).toBe(1);

    const relaxed = compareTexts(left, right, {
      ...DEFAULT_DIFF_OPTIONS,
      ignoreCase: true,
      ignoreWhitespace: true,
      ignoreQuotes: true,
      ignoreDashes: true,
    });
    expect(relaxed.hunks.length).toBe(0);
    expect(relaxed.rows[0].hasIgnoredDifferences).toBe(true);
  });

  it("formats a valid unified patch", () => {
    const res = compareTexts("alpha\nbeta\ngamma\n", "alpha\nbeta2\ngamma\n");
    const patch = formatUnifiedPatch(res, "a.txt", "b.txt");
    expect(patch).toContain("--- a.txt");
    expect(patch).toContain("+++ b.txt");
    expect(patch).toContain("-beta");
    expect(patch).toContain("+beta2");
  });

  it("applies text transforms cleanly", () => {
    expect(applyTextTransform("B\nA\nC\n", "sort")).toBe("A\nB\nC\n");
    expect(applyTextTransform("  hi \n  there ", "trim")).toBe("hi\nthere");
    expect(applyTextTransform("Line 1\n\nLine 2", "join")).toBe("Line 1 Line 2");
    expect(applyTextTransform("Hello", "lowercase")).toBe("hello");
  });
});
