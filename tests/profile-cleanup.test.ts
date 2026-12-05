import { describe, it, expect, afterEach, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeDirWithRetry } from "../src/cdp/browser.js";

function busyError(code: string): NodeJS.ErrnoException {
  const err = new Error(`${code}: resource busy or locked`) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

describe("temporary Chrome profile cleanup", () => {
  const dirs: string[] = [];
  const children: ChildProcess[] = [];

  afterEach(() => {
    // Two tests run on fake time; a failure in one must not leave it switched on for the next
    vi.useRealTimers();
    for (const c of children.splice(0)) {
      try {
        c.kill();
      } catch {
        // already gone
      }
    }
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function tempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "boxcheck-cleanup-test-"));
    dirs.push(dir);
    writeFileSync(join(dir, "Local State"), "{}");
    return dir;
  }

  it("removes a directory at the first attempt and reports success", async () => {
    const dir = tempDir();
    const started = Date.now();
    expect(await removeDirWithRetry(dir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("reports success for a directory that is already gone", async () => {
    const dir = tempDir();
    rmSync(dir, { recursive: true, force: true });
    expect(await removeDirWithRetry(dir)).toBe(true);
  });

  it("retries while the folder is locked (EBUSY, EPERM, ENOTEMPTY) and succeeds once it is released", async () => {
    for (const code of ["EBUSY", "EPERM", "ENOTEMPTY"]) {
      const dir = tempDir();
      let calls = 0;
      const ok = await removeDirWithRetry(dir, {
        budgetMs: 2_000,
        remove: (target) => {
          calls += 1;
          if (calls <= 3) throw busyError(code);
          rmSync(target, { recursive: true, force: true });
        },
      });
      expect(ok, code).toBe(true);
      expect(calls, code).toBe(4);
      expect(existsSync(dir), code).toBe(false);
    }
  });

  it("gives up after its time budget, reports failure and does not throw", async () => {
    const dir = tempDir();
    let calls = 0;
    const started = Date.now();
    const ok = await removeDirWithRetry(dir, {
      budgetMs: 300,
      remove: () => {
        calls += 1;
        throw busyError("EBUSY");
      },
    });
    const elapsed = Date.now() - started;
    expect(ok).toBe(false);
    expect(existsSync(dir)).toBe(true);
    expect(calls).toBeGreaterThan(1);
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(2_000);
  });

  it("also retries when the removal returns without error but the folder is still there", async () => {
    const dir = tempDir();
    let calls = 0;
    const ok = await removeDirWithRetry(dir, {
      budgetMs: 2_000,
      remove: (target) => {
        calls += 1;
        if (calls >= 3) rmSync(target, { recursive: true, force: true });
      },
    });
    expect(ok).toBe(true);
    expect(calls).toBe(3);
  });

  it("by default outlasts the longest lock measured after a forced kill on a machine at full load (13.5 s)", async () => {
    // Measured on Windows at 100% CPU: the children of a force-killed Chrome kept the profile folder
    // locked for up to 13.5 seconds after the main process had exited.
    const dir = tempDir();
    vi.useFakeTimers();
    const releasedAt = Date.now() + 13_500;
    let ok: boolean | undefined;
    void removeDirWithRetry(dir, {
      remove: (target) => {
        if (Date.now() < releasedAt) throw busyError("EBUSY");
        rmSync(target, { recursive: true, force: true });
      },
    }).then((result) => {
      ok = result;
    });

    // `ok` stays undefined while the removal is still retrying
    await vi.advanceTimersByTimeAsync(13_000);
    expect(ok).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(ok).toBe(true);
    expect(existsSync(dir)).toBe(false);
  });

  it("by default gives up 20 seconds after the first attempt, not sooner and not later", async () => {
    const dir = tempDir();
    vi.useFakeTimers();
    let ok: boolean | undefined;
    void removeDirWithRetry(dir, {
      remove: () => {
        throw busyError("EBUSY");
      },
    }).then((result) => {
      ok = result;
    });

    await vi.advanceTimersByTimeAsync(19_900);
    expect(ok).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(ok).toBe(false);
    expect(existsSync(dir)).toBe(true);
  });

  it("outlasts a process that keeps the folder locked for 2.5 seconds", async () => {
    // On Windows a process's working directory cannot be removed until the process exits, which is how
    // a slow-to-exit Chrome child keeps the profile folder alive. Elsewhere the removal succeeds at once.
    const dir = tempDir();
    const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 2500)"], {
      cwd: dir,
      stdio: "ignore",
      windowsHide: true,
    });
    children.push(holder);
    await new Promise<void>((resolve, reject) => {
      holder.once("spawn", () => resolve());
      holder.once("error", reject);
    });
    await new Promise((r) => setTimeout(r, 150));

    expect(await removeDirWithRetry(dir)).toBe(true);
    expect(existsSync(dir)).toBe(false);
  }, 15_000);
});
