import { findChromeExecutable } from "../../src/cdp/browser.js";

/**
 * Some tests drive a real browser. On a machine without one (GitHub's arm64 Linux runner, for example,
 * since Google Chrome has no arm64 Linux build) they cannot run, and each would fail with the same
 * launch error. Instead they are skipped as a group, the reason is printed once by the global setup,
 * and tests/browser-required.test.ts turns it into one failure when CI is set.
 *
 * BOXCHECK_TEST_NO_BROWSER=1 pretends no browser is installed, so this behaviour can be checked on a
 * machine that has one. It only affects the tests.
 *
 * This file must not import from "vitest": the global setup loads it outside any test.
 */
export const browserPath: string | null = process.env.BOXCHECK_TEST_NO_BROWSER ? null : findChromeExecutable();

export const hasBrowser = browserPath !== null;

export const NO_BROWSER_REASON =
  "No Chrome, Edge, Chromium or Brave was found, so the tests that drive a real browser cannot run. " +
  "Install one, or set BOXCHECK_CHROME_PATH (or CHROME_PATH) to its executable.";
