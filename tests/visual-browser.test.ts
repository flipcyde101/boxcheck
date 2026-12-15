import { expect, it } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatCompactAuditJson } from "../src/audit/format.js";
import { runAudit } from "../src/audit/runner.js";
import { startDemoSiteServer } from "../src/demo/server.js";
import { renderCollisionOverlayHtml } from "../src/report/overlay.js";
import { describeWithBrowser } from "./helpers/browser.js";

const viewports = [{ width: 390, height: 480, label: "390x480" }];

async function auditFixture(html: string) {
  const server = createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end(html));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing fixture port.");
    return await runAudit({ url: `http://127.0.0.1:${address.port}/`, viewports, diagnostics: true });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describeWithBrowser("visual diagnostics against real local Chromium geometry", () => {
  it("keeps the exact sibling hit without blaming a shared fixed parent", async () => {
    const report = await auditFixture(`<!doctype html><style>
      #sheet { position:fixed; left:20px; top:100.25px; display:grid; width:150px; height:41px }
      #sheet > * { grid-area:1 / 1 }
      #mask { background:rgba(0,0,0,.2) }
    </style><body>
      <section id="sheet"><button id="go">Continue</button><div id="mask"></div></section>
    </body>`);
    const [defect] = report.viewports[0].defects;
    expect(defect).toMatchObject({
      kind: "OCCLUDED", el: "button#go", occluded_by: "div#mask",
      diagnostic: {
        probe: "click", point: { x: 95, y: 120.75 }, in_stack: true,
        blocker: { selector: "div#mask", box: { x: 20, y: 100.25, w: 150, h: 41 }, css: { position: "static" } },
      },
    });
    expect(defect.diagnostic?.parent).toBeUndefined();
    expect(defect.diagnostic?.constraint).toBeUndefined();
    expect(defect.diagnostic?.hint).toMatch(/uncertain/);
  }, 60_000);

  it("captures a nested hit and matches it to a fresh, shifted, reachable center across runs", async () => {
    const root = mkdtempSync(join(tmpdir(), "boxcheck-visual-"));
    const before = join(root, "before");
    const after = join(root, "after");
    async function capture(state: "blocked" | "repaired", directory: string, compare?: string) {
      const site = await startDemoSiteServer(state);
      try {
        const report = await runAudit({ url: site.url + "?local=fixture#fragment", viewports, images: { directory, compare } });
        const compact = formatCompactAuditJson(report);
        expect(compact.length).toBeLessThanOrEqual(1750);
        expect(compact).not.toMatch(/iVBOR|Draft saved|local=fixture|fragment/);
        expect(report.viewports[0].screenshotBase64).toBeUndefined();
        const manifest = JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8"));
        expect(manifest).toEqual(report.visual);
        expect(JSON.stringify(manifest)).not.toMatch(/127\.0\.0\.1|Export file|Draft saved|iVBOR/);
        expect(manifest.checks).toHaveLength(1);
        const check = manifest.checks[0];
        expect(readdirSync(directory).sort()).toEqual([check.file, "manifest.json"].sort());
        const image = readFileSync(join(directory, check.file));
        expect(image.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        expect(image.readUInt32BE(16)).toBe(390);
        expect(image.readUInt32BE(20)).toBeGreaterThan(480); // legend below the original viewport
        const html = renderCollisionOverlayHtml(report);
        expect(html).toContain(`translate(${check.point.x} ${check.point.y})`);
        return { report, check, image };
      } finally {
        await site.close();
      }
    }
    try {
      const first = await capture("blocked", before);
      expect(first.report.totalDefects).toBe(1);
      expect(first.report.viewports[0].defects[0]).toMatchObject({
        kind: "OCCLUDED", el: "button#export", occluded_by: "div#message",
        diagnostic: {
          probe: "click", point: { x: 195, y: 322.75 }, in_stack: true,
          blocker: { selector: "div#message", box: { x: 171, y: 296, w: 180, h: 52 }, css: { position: "static", zIndex: "auto" } },
          parent: { selector: "aside#toast", box: { x: 163, y: 288, w: 196, h: 68 }, css: { position: "fixed", zIndex: "40" } },
          constraint: { source: "parent", property: "position", value: "fixed" },
        },
      });
      const second = await capture("repaired", after, before);
      expect(second.report.totalDefects).toBe(0);
      expect(second.check).toMatchObject({
        previous: "blocked", status: "clear", id: first.check.id, file: first.check.file, el: "button#export",
        point: { x: 195, y: 336.75 }, target: { x: 20, y: 310.25, w: 350, h: 53 }, hit: "button#export",
      });
      expect(second.check).not.toHaveProperty("blocker");
      expect(second.image.equals(first.image)).toBe(false);
      expect(readFileSync(join(before, first.check.file)).equals(first.image)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 90_000);

  it("distinguishes target clipping, a painted text layer, and a pointer-transparent overlay", async () => {
    const html = `<!doctype html><style>
      body { margin:0 }
      #under { position:absolute; top:20px; width:220px; height:50px }
      #clip { position:absolute; top:20px; width:48px; overflow:hidden }
      button { width:160px; height:44px }
      #article { position:absolute; top:100px; width:220px; height:48px; margin:0 }
      #layer { position:fixed; top:100px; background:black; width:220px; height:48px }
      #layer > div, #inner { height:100% }
      #free, #glass { position:absolute; top:200px; left:0; width:160px; height:44px }
      #glass { background:red; pointer-events:none }
    </style><body>
      <div id="under"></div><div id="clip"><button id="part">Clipped</button></div>
      <p id="article">Text under a bar</p><aside id="layer"><div><div id="inner"></div></div></aside>
      <button id="free">Reachable</button><div id="glass"></div>
    </body>`;
    const report = await auditFixture(html);
    const { defects, screenshotBase64 } = report.viewports[0];
    expect(screenshotBase64).toBeUndefined();
    expect(defects.filter((d) => d.kind === "OCCLUDED")).toMatchObject([
      { el: "button#part", diagnostic: {
        point: { x: 80, y: 42 }, probe: "click", blocker: { selector: "div#under" }, in_stack: false,
        clip: { selector: "div#clip" }, constraint: { source: "clip", property: "overflow-x", value: "hidden" },
      } },
      { el: "p#article", occluded_by: "aside#layer", diagnostic: {
        probe: "text", point: { x: 110, y: 124 }, blocker: { selector: "div#inner" }, parent: { selector: "aside#layer" },
      } },
    ]);
    expect(defects.some((d) => d.el === "button#free")).toBe(false);
  }, 60_000);
});
