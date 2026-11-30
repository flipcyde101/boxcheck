import { describe, it, expect } from "vitest";
import { formatCssLocation } from "../src/audit/cascade.js";

// The real-Chrome checks of these line numbers live in tests/browser-cdp.test.ts, so that this
// branch does not add another test file that launches Chrome in parallel with the others.

describe("formatCssLocation: where a winning rule's line number is counted from", () => {
  it("adds the <style> tag's own line for a parser-inserted inline block, giving the HTML file line", () => {
    // Demo page: the tag is on file line 7 (zero-based 6) and the rule is zero-based line 82 of the block.
    expect(formatCssLocation(82, { isInline: true, startLine: 6, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 89 ");
    expect(formatCssLocation(0, { isInline: true, startLine: 0, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 1 ");
    // A header without a start line counts as starting on the first line.
    expect(formatCssLocation(4, { isInline: true, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 5 ");
  });

  it("keeps the stylesheet's own line for an external file", () => {
    expect(formatCssLocation(41, { isInline: false, startLine: 0, sourceURL: "http://127.0.0.1:3000/styles.css" })).toBe(
      "line 42 "
    );
  });

  it("labels a script-inserted <style> block, whose position in the file is unknown", () => {
    expect(formatCssLocation(2, { isInline: false, startLine: 0, sourceURL: "" })).toBe("style block line 3 ");
    expect(formatCssLocation(2, { isInline: false, startLine: 0 })).toBe("style block line 3 ");
  });

  it("falls back to the bare stylesheet line when Chrome sent no header, and to nothing without a range", () => {
    expect(formatCssLocation(9, undefined)).toBe("line 10 ");
    expect(formatCssLocation(undefined, { isInline: true, startLine: 7 })).toBe("");
    expect(formatCssLocation(undefined, undefined)).toBe("");
  });
});
