import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { browserPath, hasBrowser, NO_BROWSER_REASON } from "./helpers/browser.js";

// The single place that reports a missing browser. Every test that drives a real browser is skipped
// when none is found; this test says why, and fails when CI is set so a runner without a browser
// cannot pass by skipping.
describe("a browser for the tests that drive one", () => {
  it("finds Chrome, Edge, Chromium or Brave (a failure when CI is set, a skip otherwise)", (ctx) => {
    if (!hasBrowser) {
      if (process.env.CI) {
        throw new Error(`${NO_BROWSER_REASON} CI is set, so this is a failure and not a skip.`);
      }
      ctx.skip(NO_BROWSER_REASON);
      return;
    }
    expect(existsSync(browserPath!)).toBe(true);
  });
});
