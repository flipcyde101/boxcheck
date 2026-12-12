import { it, expect, afterEach } from "vitest";
import http from "node:http";
import { existsSync } from "node:fs";
import { findChromeExecutable, launchHeadlessBrowser } from "../src/cdp/browser.js";
import { CdpClient } from "../src/cdp/client.js";
import { runAudit } from "../src/audit/runner.js";
import { describeWithBrowser } from "./helpers/browser.js";
import { startDemoSiteServer } from "../src/demo/server.js";
import type { AuditReport, LayoutDefect } from "../src/types.js";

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

describeWithBrowser("raw CDP native-WebSocket browser runner & cascade attribution (Review Focus #2)", () => {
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

    // Use the browser and close it the way an audit does: open a page, close it, ask the browser to
    // exit over CDP, then close(). A browser killed in the instant it starts is a different case:
    // its child processes are still being created and can hold the folder far longer.
    const cdp = await CdpClient.connect(browser.wsUrl, 30_000);
    const created = await cdp.send("Target.createTarget", { url: "about:blank" });
    await cdp.send("Target.closeTarget", { targetId: created.targetId }).catch(() => {});
    await cdp.send("Browser.close").catch(() => {});
    cdp.close();

    // close() waits for Chrome to exit and retries the removal while Windows still holds the folder,
    // so the profile must be gone the moment it resolves. The timeout allows for a machine at full
    // load, where the start, the exit and the wait for the folder can each take many seconds.
    await browser.close();
    expect(existsSync(profileDir!)).toBe(false);
  }, 90_000);

  it("distinguishes a zero-width block from a boxless parent", async () => {
    const site = await startTestSite(`<!doctype html><style>
      body { margin: 0 } main { width: 0; height: 50px } aside { display: contents }
      section { width: 450px; height: 40px }
    </style><main><section id="one"></section></main><aside><section id="two"></section></aside>`);
    servers.push(site.server);
    const report = await runAudit({ url: site.url, viewports: [{ width: 390, height: 844, label: "390x844" }] });
    const overflows = report.viewports[0].defects.filter(d => d.kind === "H_OVERFLOW");
    expect(overflows.find(d => d.parent === "main")).toMatchObject({ overflow_px: 60, parent_content_px: 0 });
    const boxless = overflows.find(d => d.parent === "aside");
    expect(boxless).toMatchObject({ overflow_px: 60 });
    expect(boxless).not.toHaveProperty("parent_content_px");
  }, 60_000);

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
    expect(defects.find((d) => d.kind === "H_OVERFLOW")).toMatchObject({ parent: "body", parent_content_px: 390 });
    expect(defects.some((d) => d.kind === "TEXT_CLIPPED")).toBe(true);
    expect(defects.some((d) => d.kind === "OCCLUDED")).toBe(true);
    // At least one defect has CDP winning_css populated!
    expect(defects.some((d) => typeof d.winning_css === "string" && d.winning_css.length > 0)).toBe(true);
    // Real PNG screenshot captured
    expect(report.viewports[0].screenshotBase64?.length).toBeGreaterThan(100);
  }, 60_000);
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

describeWithBrowser("winning_css line numbers in real Chrome", () => {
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
  }, 60_000);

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
  }, 60_000);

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
  }, 60_000);
});

// The launch material quotes these boxes, measurements and line numbers, so they are pinned.
// Clipped amounts are left out here: they depend on glyph widths and are checked separately.
const UPGRADE_BTN = (n: number) => `div.plan-card:nth-of-type(${n}) > button.upgrade-btn:nth-of-type(1)`;
const UPGRADE_CSS = "line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })";
const DEMO_PHONE_DEFECTS = [
  {
    kind: "OVERLAP",
    a: "button.nav-cta",
    b: "h1.hero-title",
    area_px: 4536,
    box: { x: 16, y: 52, w: 170, h: 36 },
    box_b: { x: 24, y: 60, w: 342, h: 32 },
    winning_css: "line 89 (.nav-cta { position: absolute; left: 16px; top: 52px })",
  },
  {
    kind: "H_OVERFLOW",
    el: "div.pricing-grid",
    parent: "main.hero-section",
    parent_content_px: 342,
    overflow_px: 72,
    box: { x: 24, y: 174, w: 438, h: 161 },
    winning_css: "line 102 (.pricing-grid { width: 438px; grid-template-columns: repeat(3, 136px) })",
  },
  { kind: "TEXT_CLIPPED", el: UPGRADE_BTN(1), box: { x: 45, y: 278, w: 92, h: 36 }, winning_css: UPGRADE_CSS },
  { kind: "TEXT_CLIPPED", el: UPGRADE_BTN(2), box: { x: 197, y: 278, w: 92, h: 36 }, winning_css: UPGRADE_CSS },
  { kind: "TEXT_CLIPPED", el: UPGRADE_BTN(3), box: { x: 349, y: 278, w: 92, h: 36 }, winning_css: UPGRADE_CSS },
  { kind: "OFF_SCREEN", el: UPGRADE_BTN(3), overflow_px: 51, box: { x: 349, y: 278, w: 92, h: 36 }, winning_css: UPGRADE_CSS },
  {
    kind: "OCCLUDED",
    el: "button.checkout-btn",
    occluded_by: "div.cookie-banner",
    hit_point: [119, 403.6875],
    box: { x: 24, y: 383, w: 190, h: 41 },
    winning_css: "line 115 (.cookie-banner { display: block; position: fixed; left: 0px })",
  },
];

function withoutClippedAmount(defects: LayoutDefect[]): Array<Record<string, unknown>> {
  return defects.map((d) => {
    const { vp: _vp, clipped_px: _clipped, ...rest } = d;
    return rest;
  });
}

describeWithBrowser("built-in demo reports the same seven phone defects on every operating system", () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    while (servers.length > 0) {
      const s = servers.pop()!;
      await new Promise<void>((r) => s.close(() => r()));
    }
  });

  it("is clean from 1440 down to 481 wide and reports the pinned seven at 390x844", async () => {
    const demo = await startDemoSiteServer();
    try {
      const html = await (await fetch(demo.url)).text();
      const lines = html.split("\n");
      const wide = [1440, 1280, 1024, 768, 600, 520, 481].map((w) => ({ width: w, height: 844, label: `${w}x844` }));
      // Wide passes first, so the phone pass is a later cascade lookup on one CDP session.
      const report = await runAudit({
        url: demo.url,
        viewports: [{ width: 1440, height: 900, label: "1440x900" }, ...wide, ...MOBILE],
      });

      for (const v of report.viewports.slice(0, -1)) {
        expect(v.defects, `defects at ${v.vp}`).toEqual([]);
      }
      const phone = report.viewports[report.viewports.length - 1];
      expect(phone.vp).toBe("390x844");
      expect(withoutClippedAmount(phone.defects)).toEqual(DEMO_PHONE_DEFECTS);

      const clipped = phone.defects.filter((d) => d.kind === "TEXT_CLIPPED").map((d) => d.clipped_px);
      for (const px of clipped) expect(px).toBeGreaterThanOrEqual(6);
      // The exact amounts depend on Arial's glyph widths; the launch material quotes the Windows ones.
      if (process.platform === "win32") expect(clipped).toEqual([75, 53, 67]);

      // Every reported line of the served page holds that defect's selector.
      for (const d of phone.defects) {
        const m = /^line (\d+) \((\.[\w-]+) \{/.exec(d.winning_css ?? "");
        expect(m, `unexpected winning_css: ${d.winning_css}`).not.toBeNull();
        expect(lines[Number(m![1]) - 1]).toContain(`${m![2]} {`);
      }
      // Line 89 is the phone override of .nav-cta, not the base rule earlier in the file.
      expect(lines.slice(88, 95).join("\n")).toContain("position: absolute");
    } finally {
      await demo.close();
    }
  }, 120_000);

  it("keeps every defect box when the page's fonts are swapped, so the result cannot depend on system fonts", async () => {
    const demo = await startDemoSiteServer();
    let html: string;
    try {
      html = await (await fetch(demo.url)).text();
    } finally {
      await demo.close();
    }
    const BODY_FONT = "system-ui, -apple-system, Segoe UI, sans-serif";
    const BUTTON_FONT = "Arial, sans-serif";
    expect(html).toContain(BODY_FONT);
    expect(html).toContain(BUTTON_FONT);

    const swaps = [
      { body: "Verdana, Geneva, DejaVu Sans, sans-serif", button: "Georgia, Times New Roman, DejaVu Serif, serif" },
      { body: "Courier New, Courier, monospace", button: "Verdana, Geneva, DejaVu Sans, sans-serif" },
      { body: "Times New Roman, Times, serif", button: "Courier New, Courier, monospace" },
    ];
    for (const swap of swaps) {
      const swapped = html.split(BODY_FONT).join(swap.body).split(BUTTON_FONT).join(swap.button);
      const site = await startTestSite(swapped);
      servers.push(site.server);
      const report = await runAudit({
        url: site.url,
        viewports: [{ width: 1440, height: 900, label: "1440x900" }, ...MOBILE],
      });
      expect(report.viewports[0].defects, `desktop defects with ${swap.body}`).toEqual([]);
      expect(withoutClippedAmount(report.viewports[1].defects), `phone defects with ${swap.body}`).toEqual(DEMO_PHONE_DEFECTS);
    }
  }, 180_000);

  it("flags the Pro card text left under the cookie banner once the other phone bugs are fixed", async () => {
    // The demo page with every phone bug fixed except the banner (the fixes an agent would make for
    // lines 89, 102 and 106). The banner then sits on the Pro card: text, not a control.
    const demo = await startDemoSiteServer();
    let html: string;
    try {
      html = await (await fetch(demo.url)).text();
    } finally {
      await demo.close();
    }
    const fixPhoneRule = (page: string, selector: string, body: string): string => {
      // Rules inside the 480px block are indented by six spaces; the base rules by four.
      const rule = new RegExp(`\\n      \\${selector} \\{[^}]*\\}`);
      expect(rule.test(page), `phone rule for ${selector}`).toBe(true);
      return page.replace(rule, `\n      ${selector} { ${body} }`);
    };
    let fixed = html;
    fixed = fixPhoneRule(fixed, ".nav-cta", "padding: 10px 14px;");
    fixed = fixPhoneRule(fixed, ".hero-section", "padding-top: 24px;");
    fixed = fixPhoneRule(fixed, ".hero-title", "font-size: 28px;");
    fixed = fixPhoneRule(fixed, ".pricing-grid", "grid-template-columns: 1fr;");
    fixed = fixPhoneRule(fixed, ".upgrade-btn", "width: 100%;");

    const site = await startTestSite(fixed);
    servers.push(site.server);
    const report = await runAudit({
      url: site.url,
      viewports: [{ width: 1440, height: 900, label: "1440x900" }, ...MOBILE],
    });

    expect(report.viewports[0].defects).toEqual([]);
    const banner = report.viewports[1].defects.map(({ winning_css: _css, ...rest }) => rest);
    expect(banner).toEqual([
      {
        kind: "OCCLUDED",
        vp: "390x844",
        el: "div.plan-card:nth-of-type(2) > h3:nth-of-type(1)",
        occluded_by: "div.cookie-banner",
        box: { x: 45, y: 400, w: 300, h: 24 },
      },
      {
        kind: "OCCLUDED",
        vp: "390x844",
        el: "div.plan-card:nth-of-type(2) > div.price:nth-of-type(1)",
        occluded_by: "div.cookie-banner",
        box: { x: 45, y: 432, w: 300, h: 37 },
      },
    ]);
    for (const d of report.viewports[1].defects) {
      expect(d.winning_css).toMatch(/\(\.cookie-banner \{ display: block; position: fixed; left: 0px \}\)$/);
    }
  }, 120_000);

  it("flags covered text only when a layer really hides it and it cannot be scrolled clear", async () => {
    const block = (id: string, top: number, text: string) =>
      `<p id="${id}" style="position:absolute; left:20px; top:${top}px; width:300px; height:40px; margin:0; line-height:40px;">${text}</p>`;
    const layer = (id: string, top: number, extra: string, attrs = "") =>
      `<div id="${id}" ${attrs} style="position:fixed; left:0; right:0; top:${top}px; height:60px; ${extra}"></div>`;
    const staticPage = `<!doctype html><html><head><style>
      html, body { margin: 0; height: 100%; overflow: hidden; font: 16px/24px sans-serif; }
    </style></head><body>
      ${block("solid-text", 100, "Hidden by a solid fixed bar")}
      ${layer("solid", 90, "background:#c00;")}
      ${block("clickthrough-text", 200, "Under a click-through layer")}
      ${layer("clickthrough", 190, "background:#c00; pointer-events:none;")}
      ${block("clear-text", 300, "Under a see-through layer")}
      ${layer("clear", 290, "background:transparent;")}
      ${block("dialog-text", 400, "Under a dialog")}
      ${layer("dialog", 390, "background:#c00;", 'role="dialog"')}
      ${block("faded-text", 500, "Under an invisible layer")}
      ${layer("faded", 490, "background:#c00; opacity:0;")}
      ${block("edge-text", 600, "Only its top edge is covered")}
      ${layer("edge", 550, "background:#c00;")}
      <div id="own" style="position:fixed; left:0; right:0; top:700px; height:60px; background:#c00;"><p id="own-text" style="margin:10px 20px; line-height:40px;">Text that belongs to its own bar</p></div>
    </body></html>`;
    const fixedSite = await startTestSite(staticPage);
    servers.push(fixedSite.server);
    const fixedReport = await runAudit({ url: fixedSite.url, viewports: MOBILE });
    expect(fixedReport.viewports[0].defects.map(({ box: _box, winning_css: _css, ...rest }) => rest)).toEqual([
      { kind: "OCCLUDED", vp: "390x844", el: "p#solid-text", occluded_by: "div#solid" },
    ]);

    // A long page with a fixed bar at the bottom: the paragraph under the bar can be scrolled into view.
    const paragraphs = Array.from({ length: 40 }, (_, i) => `<p style="margin:0; height:60px; line-height:60px;">Paragraph ${i + 1}</p>`).join("");
    const longPage = `<!doctype html><html><head><style>
      body { margin: 0; font: 16px/24px sans-serif; }
      #bar { position: fixed; left: 0; right: 0; bottom: 0; height: 90px; background: #c00; }
    </style></head><body>${paragraphs}<div id="bar"></div></body></html>`;
    const longSite = await startTestSite(longPage);
    servers.push(longSite.server);
    const longReport = await runAudit({ url: longSite.url, viewports: MOBILE });
    expect(longReport.viewports[0].defects).toEqual([]);

    // The same bar on a page too short to scroll hides its paragraph for good.
    const shortParagraphs = Array.from({ length: 14 }, (_, i) => `<p style="margin:0; height:60px; line-height:60px;">Paragraph ${i + 1}</p>`).join("");
    const shortSite = await startTestSite(longPage.replace(paragraphs, shortParagraphs));
    servers.push(shortSite.server);
    const shortReport = await runAudit({ url: shortSite.url, viewports: MOBILE });
    expect(shortReport.viewports[0].defects.map((d) => [d.kind, d.el, d.occluded_by])).toEqual([
      ["OCCLUDED", "p:nth-of-type(14)", "div#bar"],
    ]);
  }, 180_000);
});
