import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface BrowserHandle {
  wsUrl: string;
  userDataDir: string | null;
  ownedProcess: boolean;
  close: () => Promise<void>;
}

interface ActiveBrowserEntry {
  child: ChildProcess;
  userDataDir: string;
}

const activeBrowsers = new Set<ActiveBrowserEntry>();
let signalHooksInstalled = false;

function killProcessTreeSync(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {
      // ignore
    }
  } else {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // ignore
    }
  }
}

function installGlobalSignalHooks(): void {
  if (signalHooksInstalled) return;
  signalHooksInstalled = true;

  const handleSignal = (sig: NodeJS.Signals, exitCode: number) => {
    for (const entry of activeBrowsers) {
      killProcessTreeSync(entry.child.pid);
      try {
        rmSync(entry.userDataDir, { recursive: true, force: true });
      } catch {
        // best-effort on abrupt signal
      }
    }
    activeBrowsers.clear();
    process.exit(exitCode);
  };

  process.on("SIGINT", () => handleSignal("SIGINT", 130));
  process.on("SIGTERM", () => handleSignal("SIGTERM", 143));
}

/** A readable name for the browser binary that was launched, for error messages. */
export function browserLabel(exe: string): string {
  const file = exe.split(/[\\/]/).pop() ?? exe;
  const name = file.toLowerCase();
  if (name.includes("edge")) return "Microsoft Edge";
  if (name.includes("brave")) return "Brave";
  if (name.includes("chromium")) return "Chromium";
  if (name.includes("chrome")) return "Google Chrome";
  return file;
}

function describeBrowserOutput(stderr: string): string | null {
  const text = stderr.trim();
  return text ? `Last output: ${text.slice(-300).trim()}` : null;
}

/**
 * The error for a browser that exits before it reports its DevTools URL. It names the binary that
 * was launched, how it exited and what it printed. On Windows a browser that cannot start under the
 * current account exits without printing anything, so that case gets a hint.
 */
export function describeBrowserExit(info: {
  exe: string;
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
  platform?: NodeJS.Platform;
}): string {
  const label = browserLabel(info.exe);
  const how =
    info.code !== null ? `exit code ${info.code}` : info.signal ? `killed by ${info.signal}` : "no exit code";
  const head = `${label} exited before it was ready (${how}). Binary: ${info.exe}.`;

  const output = describeBrowserOutput(info.stderr);
  if (output) return `${head} ${output}`;

  const silent = `${head} It printed nothing to stderr.`;
  if ((info.platform ?? process.platform) !== "win32") return silent;
  if (label === "Microsoft Edge") {
    return (
      `${silent} Edge has been seen to exit like this when started by the Windows SYSTEM account ` +
      "(a service, CI agent or scheduled task). Use Chrome with --chrome-path, or run boxcheck as a normal user."
    );
  }
  return (
    `${silent} On Windows this can mean the browser cannot start under the current account or session, ` +
    "for example as SYSTEM. Try another browser with --chrome-path, or attach to a running one with --cdp-url."
  );
}

/** The error for a browser that starts but never reports its DevTools URL. */
export function describeBrowserStartTimeout(info: { exe: string; timeoutMs: number; stderr: string }): string {
  const head = `Timed out after ${info.timeoutMs} ms waiting for ${browserLabel(info.exe)} to report its DevTools URL. Binary: ${info.exe}.`;
  return `${head} ${describeBrowserOutput(info.stderr) ?? "It printed nothing to stderr."}`;
}

export function findChromeExecutable(explicitPath?: string): string | null {
  const candidates: string[] = [];
  if (explicitPath) candidates.push(explicitPath);
  if (process.env.BOXCHECK_CHROME_PATH) candidates.push(process.env.BOXCHECK_CHROME_PATH);
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);

  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const local = process.env.LOCALAPPDATA || "";
    candidates.push(
      join(pf, "Google", "Chrome", "Application", "chrome.exe"),
      join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
      join(local, "Google", "Chrome", "Application", "chrome.exe"),
      join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
      join(pf, "BraveSoftware", "Brave-Browser", "Application", "brave.exe")
    );
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/snap/bin/chromium",
      "/usr/bin/microsoft-edge"
    );
  }

  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

async function resolveExternalCdpWsUrl(cdpUrl: string, timeoutMs: number): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(cdpUrl);
  } catch {
    throw new Error(`Invalid --cdp-url "${cdpUrl}"`);
  }
  if (!["http:", "https:", "ws:", "wss:"].includes(parsed.protocol)) {
    throw new Error(`Unsupported --cdp-url protocol "${parsed.protocol}". Expected http, https, ws, or wss.`);
  }
  if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
    return parsed.toString();
  }
  const base = parsed.toString().replace(/\/+$/, "");
  const res = await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    throw new Error(`Failed to query CDP endpoint ${base}/json/version (HTTP ${res.status})`);
  }
  const data = (await res.json()) as { webSocketDebuggerUrl?: string };
  if (!data.webSocketDebuggerUrl) {
    throw new Error(`CDP endpoint ${base}/json/version did not return webSocketDebuggerUrl`);
  }
  return data.webSocketDebuggerUrl;
}

/**
 * How long close() keeps trying to remove the temporary profile before it gives up. On Windows the
 * children of a force-killed browser keep the folder locked after the main process is gone: up to
 * 13.5 seconds was measured on a machine at full load. The removal returns at its first success, so
 * the budget only costs time while the folder is still locked.
 */
const PROFILE_REMOVAL_BUDGET_MS = 20_000;
/** How long close() waits for Chrome itself to exit after it was told to (and, on Windows, force-killed). */
const WINDOWS_EXIT_WAIT_MS = 5_000;

export interface RemoveDirOptions {
  /** Total time to keep retrying, in milliseconds. */
  budgetMs?: number;
  /** Removal function; replaceable so tests can simulate a locked folder. */
  remove?: (dir: string) => void;
}

/**
 * Removes a directory, retrying with a short growing delay while it cannot be removed. On Windows,
 * Chrome's child processes can hold the profile folder (EBUSY, EPERM, ENOTEMPTY) for a moment after the
 * main process exits, and for many seconds on a loaded machine. Returns whether the directory is gone.
 * The first attempt is immediate, so the usual case costs no extra time.
 */
export async function removeDirWithRetry(dir: string, opts: RemoveDirOptions = {}): Promise<boolean> {
  const budgetMs = opts.budgetMs ?? PROFILE_REMOVAL_BUDGET_MS;
  const remove = opts.remove ?? ((target: string) => rmSync(target, { recursive: true, force: true }));
  const deadline = Date.now() + budgetMs;
  let delayMs = 40;

  for (;;) {
    try {
      remove(dir);
    } catch {
      // Still locked: retry below until the budget runs out
    }
    if (!existsSync(dir)) return true;

    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await new Promise((r) => setTimeout(r, Math.min(delayMs, remaining)));
    delayMs = Math.min(delayMs * 2, 320);
  }
}

async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;

  await new Promise<void>((resolve) => {
    let settled = false;
    let hardTimer: ReturnType<typeof setTimeout> | undefined;
    let giveUpTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      if (hardTimer) clearTimeout(hardTimer);
      if (giveUpTimer) clearTimeout(giveUpTimer);
      resolve();
    };
    child.once("exit", finish);

    if (process.platform === "win32") {
      // Give Browser.close 250ms to exit cleanly, then force-kill full tree via taskkill /T /F
      hardTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) {
          killProcessTreeSync(child.pid);
        }
      }, 250);
      giveUpTimer = setTimeout(finish, WINDOWS_EXIT_WAIT_MS);
      return;
    }

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }
    hardTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
      }
    }, 1_500);
    giveUpTimer = setTimeout(finish, 3_500);
  });
}

export async function launchHeadlessBrowser(opts: {
  cdpUrl?: string;
  chromePath?: string;
  timeoutMs?: number;
} = {}): Promise<BrowserHandle> {
  const timeoutMs = opts.timeoutMs ?? 12_000;

  if (opts.cdpUrl) {
    const wsUrl = await resolveExternalCdpWsUrl(opts.cdpUrl, timeoutMs);
    return {
      wsUrl,
      userDataDir: null,
      ownedProcess: false,
      close: async () => {},
    };
  }

  const exe = findChromeExecutable(opts.chromePath);
  if (!exe) {
    throw new Error(
      "No Chrome, Edge, Chromium, or Brave binary found. Pass --chrome-path <path> or --cdp-url <http://127.0.0.1:9222>."
    );
  }

  const userDataDir = mkdtempSync(join(tmpdir(), "boxcheck-chrome-"));
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-sync",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--mute-audio",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
  ];
  if (process.platform === "linux") {
    args.push("--no-sandbox", "--disable-dev-shm-usage");
  }
  args.push("about:blank");

  const child = spawn(exe, args, {
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });

  const activeEntry: ActiveBrowserEntry = { child, userDataDir };
  activeBrowsers.add(activeEntry);
  installGlobalSignalHooks();

  let wsUrl: string;
  try {
    wsUrl = await new Promise<string>((resolve, reject) => {
      let stderrBuf = "";
      const cleanup = () => {
        clearTimeout(timer);
        child.stderr?.off("data", onStderr);
        child.off("error", onError);
        child.off("exit", onExit);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(describeBrowserStartTimeout({ exe, timeoutMs, stderr: stderrBuf })));
      }, timeoutMs);

      const onStderr = (chunk: Buffer) => {
        stderrBuf += chunk.toString("utf8");
        const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
        if (match) {
          cleanup();
          resolve(match[1]);
        }
      };
      const onError = (err: Error) => {
        cleanup();
        reject(err);
      };
      const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
        cleanup();
        reject(new Error(describeBrowserExit({ exe, code, signal, stderr: stderrBuf })));
      };

      child.stderr?.on("data", onStderr);
      child.once("error", onError);
      child.once("exit", onExit);
    });
  } catch (err) {
    activeBrowsers.delete(activeEntry);
    await terminateProcessTree(child);
    await removeDirWithRetry(userDataDir);
    throw err;
  }

  let closed = false;
  return {
    wsUrl,
    userDataDir,
    ownedProcess: true,
    close: async () => {
      if (closed) return;
      closed = true;
      activeBrowsers.delete(activeEntry);
      await terminateProcessTree(child);
      await removeDirWithRetry(userDataDir);
    },
  };
}
