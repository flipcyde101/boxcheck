import { describe, it, expect } from "vitest";
import { formatCompactAuditJson, formatTerminalAudit } from "../src/audit/format.js";
import { renderCollisionOverlayHtml } from "../src/report/overlay.js";
import type { AuditReport } from "../src/types.js";

function makeSampleReport(defectCount = 2): AuditReport {
  const defects = Array.from({ length: defectCount }, (_, idx) => ({
    kind: idx % 2 === 0 ? ("OVERLAP" as const) : ("H_OVERFLOW" as const),
    vp: "390x844",
    a: idx % 2 === 0 ? `button.cta-${idx}` : undefined,
    b: idx % 2 === 0 ? `h1.hero-${idx}` : undefined,
    el: idx % 2 === 1 ? `div.grid-${idx}` : undefined,
    area_px: idx % 2 === 0 ? 412 : undefined,
    overflow_px: idx % 2 === 1 ? 48 : undefined,
    box: { x: 12, y: 20 + idx * 40, w: 140, h: 42 },
    winning_css: "styles.css:42 (.nav-row { flex-wrap: nowrap })",
  }));

  return {
    url: "http://127.0.0.1:3000",
    timestamp: "2026-11-21T16:00:00.000Z",
    durationMs: 420,
    totalDefects: defects.length,
    viewports: [
      {
        vp: "390x844",
        width: 390,
        height: 844,
        defects,
        screenshotBase64: "iVBORw0KGgo=",
        elementCount: 48,
        durationMs: 420,
      },
    ],
  };
}

describe("compact <500-token formatter & collision overlay HTML", () => {
  it("escapes the review details and keeps control markers above all boxes", () => {
    const report = makeSampleReport(2);
    const vp = report.viewports[0];
    vp.defects[0] = { kind: "OCCLUDED", vp: vp.vp, el: "button<unsafe>", occluded_by: "div&banner", hit_point: [40.5, 22] };
    vp.defects[1].parent = "main<unsafe>";
    vp.defects[1].parent_content_px = 0;
    const html = renderCollisionOverlayHtml(report);
    expect(html).not.toContain("<unsafe>");
    expect(html).toContain("button&lt;unsafe&gt;</code>");
    expect(html).toContain("div&amp;banner</code>");
    expect(html).toContain("main&lt;unsafe&gt;</code>");
    expect(html).toContain("0 px content width");
    expect(html.indexOf('<circle cx="40.5" cy="22"')).toBeGreaterThan(html.lastIndexOf("<rect"));
    expect(html.indexOf("#1 Blocked center")).toBeGreaterThan(html.indexOf("</svg>"));
    expect(html).toContain("#2 Horizontal overflow");
    expect(formatTerminalAudit(report)).toContain("Parent to inspect: main<unsafe> (0 px content width)");
    expect(formatTerminalAudit(report)).toContain("Center tested at (40.5, 22) CSS px");
    delete vp.defects[0].hit_point;
    delete vp.defects[1].parent_content_px;
    const legacy = renderCollisionOverlayHtml(report);
    expect(legacy).not.toContain("<circle");
    expect(legacy).not.toContain("Blocked center");
    expect(legacy).not.toContain("content width");
    expect(formatTerminalAudit(report)).not.toContain("content width");
  });

  it("keeps compact JSON output tightly bounded under ~500 tokens even with 40 defects", () => {
    const jsonStr = formatCompactAuditJson(makeSampleReport(40), 10);
    const parsed = JSON.parse(jsonStr);
    expect(parsed.totalDefects).toBe(40);
    expect(parsed.defects.length).toBeGreaterThan(0);
    expect(parsed.defects.length).toBeLessThanOrEqual(10);
    expect(parsed.truncated).toBe(40 - parsed.defects.length);
    // Strict token budget check (~4 chars/token -> <= 1800 chars = <450 tokens)
    expect(jsonStr.length).toBeLessThanOrEqual(1800);
  });

  it("renders readable terminal summary and self-contained HTML collision overlay with SVG bounding boxes", () => {
    const term = formatTerminalAudit(makeSampleReport(2));
    expect(term).toContain("OVERLAP");
    expect(term).toContain("H_OVERFLOW");
    expect(term).toContain("390x844");

    const html = renderCollisionOverlayHtml(makeSampleReport(2));
    expect(html).toContain("<svg");
    expect(html).toContain("OVERLAP");
    expect(html).toContain("data:image/png;base64,iVBORw0KGgo=");
    // XSS escaping check
    const xssReport = makeSampleReport(1);
    xssReport.url = 'http://localhost:3000/?x="><script>alert(1)</script>';
    const safeHtml = renderCollisionOverlayHtml(xssReport);
    expect(safeHtml).not.toContain("<script>alert(1)</script>");
  });
});
