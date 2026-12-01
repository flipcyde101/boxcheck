import { describe, it, expect } from "vitest";
import { basename } from "node:path";
import {
  browserLabel,
  describeBrowserExit,
  describeBrowserStartTimeout,
  launchHeadlessBrowser,
} from "../src/cdp/browser.js";

const EDGE_WIN = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const CHROME_WIN = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

describe("browserLabel: names the browser that was actually launched", () => {
  it("recognises the supported browsers on each system", () => {
    expect(browserLabel(EDGE_WIN)).toBe("Microsoft Edge");
    expect(browserLabel(CHROME_WIN)).toBe("Google Chrome");
    expect(browserLabel("C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe")).toBe("Brave");
    expect(browserLabel("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")).toBe("Google Chrome");
    expect(browserLabel("/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge")).toBe("Microsoft Edge");
    expect(browserLabel("/Applications/Brave Browser.app/Contents/MacOS/Brave Browser")).toBe("Brave");
    expect(browserLabel("/Applications/Chromium.app/Contents/MacOS/Chromium")).toBe("Chromium");
    expect(browserLabel("/usr/bin/google-chrome-stable")).toBe("Google Chrome");
    expect(browserLabel("/usr/bin/chromium-browser")).toBe("Chromium");
    expect(browserLabel("/snap/bin/chromium")).toBe("Chromium");
    expect(browserLabel("/usr/bin/microsoft-edge")).toBe("Microsoft Edge");
  });

  it("falls back to the file name for anything else", () => {
    expect(browserLabel("/opt/tools/my-browser")).toBe("my-browser");
    expect(browserLabel("D:\\tools\\thing.exe")).toBe("thing.exe");
  });
});

describe("describeBrowserExit: the error when the browser exits before it is ready", () => {
  it("names Edge, its path and its exit code, and adds the SYSTEM account hint when Windows shows no output", () => {
    const msg = describeBrowserExit({ exe: EDGE_WIN, code: 1002, signal: null, stderr: "", platform: "win32" });
    expect(msg).toBe(
      `Microsoft Edge exited before it was ready (exit code 1002). Binary: ${EDGE_WIN}. It printed nothing to stderr. ` +
        "Edge has been seen to exit like this when started by the Windows SYSTEM account (a service, CI agent or scheduled task). " +
        "Use Chrome with --chrome-path, or run boxcheck as a normal user."
    );
    expect(msg).not.toMatch(/Chrome exited/);
  });

  it("gives other browsers on Windows a general hint, not the Edge one", () => {
    const msg = describeBrowserExit({ exe: CHROME_WIN, code: 1, signal: null, stderr: "  \n", platform: "win32" });
    expect(msg).toBe(
      `Google Chrome exited before it was ready (exit code 1). Binary: ${CHROME_WIN}. It printed nothing to stderr. ` +
        "On Windows this can mean the browser cannot start under the current account or session, for example as SYSTEM. " +
        "Try another browser with --chrome-path, or attach to a running one with --cdp-url."
    );
  });

  it("adds no Windows hint on other systems", () => {
    const msg = describeBrowserExit({ exe: "/usr/bin/chromium", code: 127, signal: null, stderr: "", platform: "linux" });
    expect(msg).toBe("Chromium exited before it was ready (exit code 127). Binary: /usr/bin/chromium. It printed nothing to stderr.");
  });

  it("shows the end of stderr instead of a hint when there is output", () => {
    const stderr = `${"x".repeat(400)}\n[1130/205251:FATAL:sandbox.cc(12)] Check failed: sandbox is required\n`;
    const msg = describeBrowserExit({ exe: EDGE_WIN, code: 1002, signal: null, stderr, platform: "win32" });
    expect(msg.startsWith(`Microsoft Edge exited before it was ready (exit code 1002). Binary: ${EDGE_WIN}. Last output: `)).toBe(true);
    expect(msg.endsWith("Check failed: sandbox is required")).toBe(true);
    expect(msg).not.toMatch(/SYSTEM/);
    // Only the last 300 characters of output are kept.
    expect(msg.split("Last output: ")[1].length).toBeLessThanOrEqual(300);
  });

  it("reports a signal when there is no exit code, and says so when there is neither", () => {
    expect(describeBrowserExit({ exe: "/usr/bin/chromium", code: null, signal: "SIGKILL", stderr: "", platform: "linux" })).toBe(
      "Chromium exited before it was ready (killed by SIGKILL). Binary: /usr/bin/chromium. It printed nothing to stderr."
    );
    expect(describeBrowserExit({ exe: "/usr/bin/chromium", code: null, signal: null, stderr: "", platform: "linux" })).toBe(
      "Chromium exited before it was ready (no exit code). Binary: /usr/bin/chromium. It printed nothing to stderr."
    );
    // Exit code 0 is still an exit code.
    expect(describeBrowserExit({ exe: "/usr/bin/chromium", code: 0, signal: null, stderr: "", platform: "linux" })).toContain("(exit code 0)");
  });
});

describe("describeBrowserStartTimeout: the error when the browser never reports its DevTools URL", () => {
  it("names the browser, the wait and the binary, with and without output", () => {
    expect(describeBrowserStartTimeout({ exe: EDGE_WIN, timeoutMs: 12_000, stderr: "" })).toBe(
      `Timed out after 12000 ms waiting for Microsoft Edge to report its DevTools URL. Binary: ${EDGE_WIN}. It printed nothing to stderr.`
    );
    expect(describeBrowserStartTimeout({ exe: "/usr/bin/chromium", timeoutMs: 500, stderr: "some warning\n" })).toBe(
      "Timed out after 500 ms waiting for Chromium to report its DevTools URL. Binary: /usr/bin/chromium. Last output: some warning"
    );
  });
});

describe("launchHeadlessBrowser with a binary that is not a browser", () => {
  it("rejects with the launched binary's name, exit code and output, without needing a real browser", async () => {
    // Node itself rejects Chrome's flags and exits at once, which is a real early exit.
    const exe = process.execPath;
    let message = "";
    try {
      const handle = await launchHeadlessBrowser({ chromePath: exe, timeoutMs: 10_000 });
      await handle.close();
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain(`${basename(exe)} exited before it was ready (exit code `);
    expect(message).toContain(`Binary: ${exe}.`);
    expect(message).toContain("Last output: ");
    expect(message).not.toMatch(/Chrome/);
  }, 20_000);
});
