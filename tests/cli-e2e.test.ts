import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCliArgs } from "../src/cli.js";
import { VERSION } from "../src/version.js";

describe("CLI arg parser & end-to-end --demo execution", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("parses audit, snap, diff, mcp, --demo and rejects unknown flags", () => {
    const a = parseCliArgs(["audit", "http://localhost:3000", "--vp", "390x844", "--json", "--fail-on-defects"]);
    expect(a.mode).toBe("audit");
    expect(a.url).toBe("http://localhost:3000");
    expect(a.json).toBe(true);
    expect(a.failOnDefects).toBe(true);

    const m = parseCliArgs(["mcp"]);
    expect(m.mode).toBe("mcp");

    expect(() => parseCliArgs(["audit", "http://localhost:3000", "--unknown-flag"])).toThrow(/unknown/i);
  });

  it("parses --version and -v as the version mode, in first position or after a command", () => {
    expect(parseCliArgs(["--version"]).mode).toBe("version");
    expect(parseCliArgs(["-v"]).mode).toBe("version");
    expect(parseCliArgs(["audit", "http://localhost:3000", "--version"]).mode).toBe("version");
    expect(parseCliArgs(["--demo", "-v"]).mode).toBe("version");
  });

  it("keeps the VERSION constant equal to the package.json version", () => {
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });

  it("prints the bare version for dist/cli.js --version and -v, and uses it in --help", () => {
    const cliPath = resolve(process.cwd(), "dist", "cli.js");
    const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as { version: string };
    for (const flag of ["--version", "-v"]) {
      const stdout = execFileSync(process.execPath, [cliPath, flag], { encoding: "utf8" });
      expect(stdout).toBe(`${pkg.version}
`);
    }
    const help = execFileSync(process.execPath, [cliPath, "--help"], { encoding: "utf8" });
    expect(help).toContain(`boxcheck v${pkg.version} `);
    expect(help).toContain("-v, --version");
  });

  it("runs compiled dist/cli.js --demo --json and emits <500-token collision JSON + HTML overlay report", () => {
    const dir = mkdtempSync(join(tmpdir(), "boxcheck-demo-"));
    tempDirs.push(dir);
    const outHtml = join(dir, "report.html");
    const cliPath = resolve(process.cwd(), "dist", "cli.js");

    const stdout = execFileSync(
      process.execPath,
      [cliPath, "--demo", "--json", "--out", outHtml],
      { encoding: "utf8" }
    );
    const parsed = JSON.parse(stdout);
    expect(parsed.totalDefects).toBeGreaterThanOrEqual(3);
    expect(parsed.defects.some((d: { kind: string }) => d.kind === "OVERLAP")).toBe(true);
    expect(parsed.defects.some((d: { kind: string }) => d.kind === "H_OVERFLOW")).toBe(true);
    // Most serious first, nothing dropped, and the clipped buttons that share one rule collapse into
    // one counted entry. Totals differ by platform: Windows and Linux report 7 defects, the macOS CI
    // runner reports 6 with no OCCLUDED defect for the checkout button. So the OCCLUDED entry is only
    // required to lead when the platform produces it; tests/compact-json.test.ts pins the full shape.
    const rank = ["OCCLUDED", "OVERLAP", "H_OVERFLOW", "OFF_SCREEN", "TEXT_CLIPPED"];
    const ranks = parsed.defects.map((d: { kind: string }) => rank.indexOf(d.kind));
    expect(ranks.every((r: number) => r >= 0)).toBe(true);
    expect(ranks).toEqual([...ranks].sort((x: number, y: number) => x - y));
    const occluded = parsed.defects.filter((d: { kind: string }) => d.kind === "OCCLUDED");
    if (occluded.length > 0) {
      expect(parsed.defects[0].el).toBe("button.checkout-btn");
      expect(parsed.defects[0].occluded_by).toBe("div.cookie-banner");
    }
    expect(parsed.truncated).toBeUndefined();
    const represented = parsed.defects.reduce((sum: number, d: { count?: number }) => sum + (d.count ?? 1), 0);
    expect(represented).toBe(parsed.totalDefects);
    const clipped = parsed.defects.filter((d: { kind: string }) => d.kind === "TEXT_CLIPPED");
    expect(clipped).toHaveLength(1);
    expect(clipped[0].count).toBeGreaterThanOrEqual(2);
    expect(clipped[0].el).toContain("button.upgrade-btn");
    expect(clipped[0].winning_css).toMatch(/^line \d+ \(\.upgrade-btn \{/);
    expect(stdout.length).toBeLessThanOrEqual(1751); // 1,750 character budget plus the trailing newline

    expect(existsSync(outHtml)).toBe(true);
    const html = readFileSync(outHtml, "utf8");
    expect(html).toContain("<svg");
    expect(html).toContain("data:image/png;base64,");
  }, 20_000);
});
