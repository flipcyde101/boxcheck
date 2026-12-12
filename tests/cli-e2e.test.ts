import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseCliArgs } from "../src/cli.js";
import { VERSION } from "../src/version.js";
import { itWithBrowser } from "./helpers/browser.js";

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
    // Starts Node three times, which alone can pass the default five seconds on a machine at full load
  }, 30_000);

  itWithBrowser("runs compiled dist/cli.js --demo --json and emits <500-token collision JSON + HTML overlay report", () => {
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
    // The demo page fixes its own line heights and button fonts, so every operating system reports
    // the same seven defects. Most serious first: the covered checkout button leads, nothing is
    // dropped, and the three clipped buttons that share one rule are one counted entry.
    expect(parsed.totalDefects).toBe(7);
    expect(parsed.truncated).toBeUndefined();
    expect(parsed.defects.map((d: { kind: string }) => d.kind)).toEqual([
      "OCCLUDED",
      "OVERLAP",
      "H_OVERFLOW",
      "OFF_SCREEN",
      "TEXT_CLIPPED",
    ]);
    expect(parsed.defects[0].el).toBe("button.checkout-btn");
    expect(parsed.defects[0].occluded_by).toBe("div.cookie-banner");
    const [cx, cy] = parsed.defects[0].hit_point;
    expect(cx).toBe(119);
    expect(cy).toBeCloseTo(403.6875, 1);
    expect(parsed.defects[0].winning_css).toMatch(/^line 115 \(\.cookie-banner \{/);
    expect(parsed.defects[1].area_px).toBe(4536);
    expect(parsed.defects[2].overflow_px).toBe(72);
    expect(parsed.defects[2].parent).toBe("main.hero-section");
    expect(parsed.defects[2].parent_content_px).toBe(342);
    expect(parsed.defects[3].overflow_px).toBe(51);
    expect(parsed.defects[4].count).toBe(3);
    expect(parsed.defects[4].el).toBe("div.plan-card:nth-of-type(1) > button.upgrade-btn:nth-of-type(1)");
    if (process.platform === "win32") expect(parsed.defects[4].clipped_px).toBe(75);
    expect(stdout.length).toBeLessThanOrEqual(1751); // 1,750 character budget plus the trailing newline

    expect(existsSync(outHtml)).toBe(true);
    const html = readFileSync(outHtml, "utf8");
    expect(html).toContain("<svg");
    expect(html).toContain("data:image/png;base64,");
    expect(html).toContain(`cx="${cx}" cy="${cy}"`);
    expect(html).toContain("Target</dt><dd><code>button.checkout-btn</code>");
    expect(html).toContain("Hit</dt><dd><code>div.cookie-banner</code>");
    expect(html).toContain("Parent to inspect</dt><dd><code>main.hero-section</code>");
    expect(html).toContain("342 px content width");
  }, 60_000);
});
