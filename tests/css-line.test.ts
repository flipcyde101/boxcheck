import { describe, it, expect, afterEach } from "vitest";
import http from "node:http";
import { formatCssLocation } from "../src/audit/cascade.js";
import { runAudit } from "../src/audit/runner.js";
import { startDemoSiteServer } from "../src/demo/server.js";
import type { AuditReport } from "../src/types.js";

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

describe("formatCssLocation: where a winning rule's line number is counted from", () => {
  it("adds the <style> tag's own line for a parser-inserted inline block, giving the HTML file line", () => {
    // Demo page: the tag is on file line 7 (zero-based 6) and the rule is zero-based line 88 of the block.
    expect(formatCssLocation(88, { isInline: true, startLine: 6, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 95 ");
    expect(formatCssLocation(0, { isInline: true, startLine: 0, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 1 ");
    // A header without a start line counts as starting on the first line.
    expect(formatCssLocation(4, { isInline: true, sourceURL: "http://127.0.0.1:3000/" })).toBe("line 5 ");
  });

  it("keeps the stylesheet's own line for an external file", () => {
    expect(formatCssLocation(41, { isInline: false, startLine: 0, sourceURL: "http://127.0.0.1:3000/styles.css" })).toBe(
      "line 42 "
    );
  });

  it("labels a script-inserted <style> block, whose position in the file is unknown", () => {
    expect(formatCssLocation(2, { isInline: false, startLine: 0, sourceURL: "" })).toBe("style block line 3 ");
    expect(formatCssLocation(2, { isInline: false, startLine: 0 })).toBe("style block line 3 ");
  });

  it("falls back to the bare stylesheet line when Chrome sent no header, and to nothing without a range", () => {
    expect(formatCssLocation(9, undefined)).toBe("line 10 ");
    expect(formatCssLocation(undefined, { isInline: true, startLine: 7 })).toBe("");
    expect(formatCssLocation(undefined, undefined)).toBe("");
  });
});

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
      // 7 on Windows and Linux, 6 on macOS: the exact count depends on the platform's fonts.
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
