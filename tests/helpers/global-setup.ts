import { hasBrowser, NO_BROWSER_REASON } from "./browser-detect.js";

/** Runs once before the test files: says, one time, why the browser tests are not running. */
export default function setup(): void {
  if (hasBrowser) return;
  const outcome = process.env.CI
    ? "CI is set, so tests/browser-required.test.ts fails; the other browser tests are skipped."
    : "Those tests are skipped. With CI set this would be a failure.";
  console.warn(`\n[boxcheck tests] ${NO_BROWSER_REASON}\n[boxcheck tests] ${outcome}\n`);
}
