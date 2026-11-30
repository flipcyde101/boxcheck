import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import { existsSync } from "node:fs";
import { findChromeExecutable, launchHeadlessBrowser } from "../src/cdp/browser.js";
import { runAudit } from "../src/audit/runner.js";
import { startDemoSiteServer } from "../src/demo/server.js";
import type { AuditReport } from "../src/types.js";

function startTestSite(html: string): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("bad addr");
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

describe("raw CDP native-WebSocket browser runner & cascade attribution (Review Focus #2)", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it("discovers Chrome/Edge, launches cleanly, and removes isolated temp profile on close", async () => {
    const exe = findChromeExecutable();
    expect(exe).not.toBeNull();

    const browser = await launchHeadlessBrowser({ chromePath: exe! });
    const profileDir = browser.userDataDir;
    expect(profileDir).toBeTruthy();
    expect(existsSync(profileDir!)).toBe(true);
    expect(browser.wsUrl).toMatch(/^ws:\/\/127\.0\.0\.1:\d+\//);

    await browser.close();
    expect(existsSync(profileDir!)).toBe(false);
  }, 15_000);

  it("detects real OVERLAP, H_OVERFLOW, TEXT_CLIPPED, and OCCLUDED with winning_css on a real Chrome DOM", async () => {
    const html = `<!doctype html><html><head><style>
      body { margin: 0; font-family: sans-serif; background: #111; color: #fff; }
      .nav-row { display: flex; flex-wrap: nowrap; position: relative; height: 48px; }
      .nav-cta { position: absolute; left: 20px; top: 10px; width: 150px; height: 40px; }
      .hero { position: absolute; left: 90px; top: 18px; width: 220px; height: 44px; margin: 0; }
      .pricing-grid { margin-top: 90px; width: 450px; height: 60px; background: #222; }
      .buy-btn { margin-top: 20px; margin-left: 16px; width: 70px; height: 32px; overflow: hidden; white-space: nowrap; }
      .blocked-btn { position: absolute; left: 20px; top: 260px; width: 140px; height: 40px; z-index: 1; }
      .blocker { position: fixed; left: 10px; top: 250px; width: 200px; height: 60px; z-index: 99; background: rgba(255,0,0,0.5); }
    </style></head><body>
      <div class="nav-row">
        <button class="nav-cta">Start Free Trial</button>
        <h1 class="hero">Ship Faster Today</h1>
      </div>
      <div class="pricing-grid">Wide 450px pricing table</div>
      <button class="buy-btn">Complete Enterprise Checkout Now</button>
      <button class="blocked-btn">Confirm Payment</button>
      <div class="blocker">Cookie Overlay</div>
    </body></html>`;

    const site = await startTestSite(html);
    servers.push(site.server);

    const report = await runAudit({
      url: site.url,
      viewports: [{ width: 390, height: 844, label: "390x844" }],
      captureScreenshots: true,
    });

    expect(report.totalDefects).toBeGreaterThanOrEqual(3);
    const defects = report.viewports[0].defects;
    expect(defects.some((d) => d.kind === "OVERLAP")).toBe(true);
    expect(defects.some((d) => d.kind === "H_OVERFLOW")).toBe(true);
    expect(defects.some((d) => d.kind === "TEXT_CLIPPED")).toBe(true);
    expect(defects.some((d) => d.kind === "OCCLUDED")).toBe(true);
    // At least one defect has CDP winning_css populated!
    expect(defects.some((d) => typeof d.winning_css === "string" && d.winning_css.length > 0)).toBe(true);
    // Real PNG screenshot captured
    expect(report.viewports[0].screenshotBase64?.length).toBeGreaterThan(100);
  }, 20_000);
});

const MOBILE = [{ width: 390, height: 844, label: "390x844" }];

/** 1-based line of the first line in `text` that contains `needle`. */
function lineOf(text: string, needle: string): number {
  const idx = text.split("\n").findIndex((l) => l.includes(needle));
  if (idx < 0) throw new Error(`needle not found: ${needle}`);
  return idx + 1;
}

function cssFor(report: AuditReport, selectorFragment: string): string {
  const hit = report.viewports
    .flatMap((v) => v.defects)
    .map((d) => d.winning_css ?? "")
    .find((css) => css.includes(selectorFragment));
  if (!hit) throw new Error(`no winning_css mentions ${selectorFragment}`);
  return hit;
}

describe("winning_css line numbers in real Chrome", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  async function serve(routes: Record<string, { type: string; body: string }>): Promise<string> {
    const server = http.createServer((req, res) => {
      const route = routes[req.url ?? "/"];
      if (!route) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "content-type": route.type });
      res.end(route.body);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  }

  it("reports the HTML file line for rules in inline <style> blocks, including a second block", async () => {
    const html = [
      "<!doctype html>",
      "<html>",
      "<head>",
      "<title>inline</title>",
      "<!-- padding so the style tag does not start on line 1 -->",
      "",
      "<style>",
      "  body { margin: 0; font-family: sans-serif; }",
      "",
      "  .clip-one {",
      "    width: 60px;",
      "    overflow: hidden;",
      "    white-space: nowrap;",
      "  }",
      "</style>",
      "</head>",
      "<body>",
      '<button class="clip-one">Upgrade to the Starter plan</button>',
      "<p>spacer</p>",
      "<style>",
      "  .clip-two { width: 70px; overflow: hidden; white-space: nowrap; }",
      "</style>",
      '<button class="clip-two">Upgrade to the Scale plan</button>',
      "</body>",
      "</html>",
    ].join("\n");
    const url = await serve({ "/": { type: "text/html", body: html } });

    const report = await runAudit({ url, viewports: MOBILE });

    expect(lineOf(html, ".clip-one {")).toBe(10);
    expect(cssFor(report, ".clip-one")).toBe(
      "line 10 (.clip-one { width: 60px; overflow: hidden; white-space: nowrap })"
    );
    expect(lineOf(html, ".clip-two {")).toBe(21);
    expect(cssFor(report, ".clip-two")).toBe(
      "line 21 (.clip-two { width: 70px; overflow: hidden; white-space: nowrap })"
    );
  }, 20_000);

  it("keeps the CSS file's own line for a linked stylesheet", async () => {
    const css = ["/* external */", "body { margin: 0; }", "", ".clip-ext {", "  width: 60px;", "  overflow: hidden;", "  white-space: nowrap;", "}"].join(
      "\n"
    );
    const html = [
      "<!doctype html>",
      "<html><head>",
      "",
      "",
      "",
      '<link rel="stylesheet" href="/styles.css">',
      "</head><body>",
      '<button class="clip-ext">Upgrade to the Starter plan</button>',
      "</body></html>",
    ].join("\n");
    const url = await serve({ "/": { type: "text/html", body: html }, "/styles.css": { type: "text/css", body: css } });

    const report = await runAudit({ url, viewports: MOBILE });

    expect(lineOf(css, ".clip-ext {")).toBe(4);
    expect(cssFor(report, ".clip-ext")).toBe(
      "line 4 (.clip-ext { width: 60px; overflow: hidden; white-space: nowrap })"
    );
  }, 20_000);

  it("labels a <style> block that a script inserted instead of claiming a file line", async () => {
    const html = [
      "<!doctype html>",
      "<html><head><title>injected</title></head>",
      "<body>",
      '<button class="clip-js">Upgrade to the Starter plan</button>',
      "<script>",
      "  const s = document.createElement('style');",
      "  s.textContent = 'body { margin: 0; }\\n\\n.clip-js { width: 60px; overflow: hidden; white-space: nowrap; }';",
      "  document.head.appendChild(s);",
      "</script>",
      "</body></html>",
    ].join("\n");
    const url = await serve({ "/": { type: "text/html", body: html } });

    const report = await runAudit({ url, viewports: MOBILE });

    expect(cssFor(report, ".clip-js")).toBe(
      "style block line 3 (.clip-js { width: 60px; overflow: hidden; white-space: nowrap })"
    );
  }, 20_000);

  it("points every demo defect at the line of the served HTML that holds its selector, on both viewport passes", async () => {
    const demo = await startDemoSiteServer();
    try {
      const html = await (await fetch(demo.url)).text();
      const lines = html.split("\n");
      // Desktop first, so the mobile pass is the second cascade lookup on one CDP session.
      const report = await runAudit({
        url: demo.url,
        viewports: [{ width: 1440, height: 900, label: "1440x900" }, ...MOBILE],
      });
      const defects = report.viewports.flatMap((v) => v.defects);
      // 7 on Windows and Linux, 6 on the macOS CI runner, so the exact count is not pinned.
      expect(defects.length).toBeGreaterThanOrEqual(3);

      for (const d of defects) {
        const m = /^line (\d+) \((\.[\w-]+) \{/.exec(d.winning_css ?? "");
        expect(m, `unexpected winning_css: ${d.winning_css}`).not.toBeNull();
        expect(lines[Number(m![1]) - 1]).toContain(`${m![2]} {`);
      }

      // The mobile override of .nav-cta, not the base rule earlier in the file.
      const overlap = defects.find((d) => d.kind === "OVERLAP")!;
      const navLine = Number(/^line (\d+)/.exec(overlap.winning_css!)![1]);
      expect(lines.slice(navLine - 1, navLine + 6).join("\n")).toContain("position: absolute");
    } finally {
      await demo.close();
    }
  }, 30_000);
});
