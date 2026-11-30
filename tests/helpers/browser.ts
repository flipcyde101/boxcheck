import { describe, it } from "vitest";
import { hasBrowser } from "./browser-detect.js";

export { browserPath, hasBrowser, NO_BROWSER_REASON } from "./browser-detect.js";

/** `describe` for a suite in which every test needs a real browser. Skipped when none is installed. */
export const describeWithBrowser = hasBrowser ? describe : describe.skip;

/** `it` for a single test that needs a real browser inside a suite that otherwise does not. */
export const itWithBrowser = hasBrowser ? it : it.skip;
