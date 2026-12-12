import { describe, it, expect } from "vitest";
import { formatCompactAuditJson } from "../src/audit/format.js";
import type { AuditReport, LayoutDefect } from "../src/types.js";

function makeReport(defects: LayoutDefect[], vps: string[] = ["390x844"]): AuditReport {
  return {
    url: "http://127.0.0.1:3000/",
    timestamp: "2026-11-30T16:00:00.000Z",
    durationMs: 1914,
    totalDefects: defects.length,
    viewports: vps.map((vp) => ({
      vp,
      width: Number(vp.split("x")[0]),
      height: Number(vp.split("x")[1]),
      defects: defects.filter((d) => d.vp === vp),
      elementCount: 21,
      durationMs: 900,
    })),
  };
}

const UPGRADE_CSS = "line 106 (.upgrade-btn { width: 92px; overflow: hidden; white-space: nowrap })";

// The seven defects the built-in demo reports on 390x844, in detection order.
function demoDefects(): LayoutDefect[] {
  const btn = (n: number) => `div.plan-card:nth-of-type(${n}) > button.upgrade-btn:nth-of-type(1)`;
  return [
    {
      kind: "OVERLAP",
      vp: "390x844",
      a: "button.nav-cta",
      b: "h1.hero-title",
      area_px: 4536,
      winning_css: "line 89 (.nav-cta { position: absolute; left: 16px; top: 52px })",
    },
    {
      kind: "H_OVERFLOW",
      vp: "390x844",
      el: "div.pricing-grid",
      parent: "main.hero-section",
      parent_content_px: 342,
      overflow_px: 72,
      winning_css: "line 102 (.pricing-grid { width: 438px; grid-template-columns: repeat(3, 136px) })",
    },
    { kind: "TEXT_CLIPPED", vp: "390x844", el: btn(1), clipped_px: 75, winning_css: UPGRADE_CSS },
    { kind: "TEXT_CLIPPED", vp: "390x844", el: btn(2), clipped_px: 53, winning_css: UPGRADE_CSS },
    { kind: "TEXT_CLIPPED", vp: "390x844", el: btn(3), clipped_px: 67, winning_css: UPGRADE_CSS },
    { kind: "OFF_SCREEN", vp: "390x844", el: btn(3), overflow_px: 51, winning_css: UPGRADE_CSS },
    {
      kind: "OCCLUDED",
      vp: "390x844",
      el: "button.checkout-btn",
      occluded_by: "div.cookie-banner",
      hit_point: [119, 403.6875],
      winning_css: "line 115 (.cookie-banner { display: block; position: fixed; left: 0px })",
    },
  ];
}

describe("compact JSON keeps the most serious defects inside the token budget", () => {
  it("reports all seven demo defects in five entries, checkout occlusion first, with nothing truncated", () => {
    const jsonStr = formatCompactAuditJson(makeReport(demoDefects()));
    const parsed = JSON.parse(jsonStr);

    expect(parsed.totalDefects).toBe(7);
    expect(parsed.truncated).toBeUndefined();
    expect(parsed.defects.map((d: { kind: string }) => d.kind)).toEqual([
      "OCCLUDED",
      "OVERLAP",
      "H_OVERFLOW",
      "OFF_SCREEN",
      "TEXT_CLIPPED",
    ]);
    expect(parsed.defects[0]).toEqual({
      kind: "OCCLUDED",
      vp: "390x844",
      el: "button.checkout-btn",
      occluded_by: "div.cookie-banner",
      hit_point: [119, 403.6875],
      winning_css: "line 115 (.cookie-banner { display: block; position: fixed; left: 0px })",
    });
    expect(parsed.defects[2]).toMatchObject({ parent: "main.hero-section", parent_content_px: 342 });
    expect(jsonStr.length).toBeLessThanOrEqual(1750);
  });

  it("merges defects of one kind, viewport and winning rule into the worst element with a count", () => {
    const parsed = JSON.parse(formatCompactAuditJson(makeReport(demoDefects())));
    const clipped = parsed.defects.filter((d: { kind: string }) => d.kind === "TEXT_CLIPPED");
    expect(clipped).toEqual([
      {
        kind: "TEXT_CLIPPED",
        vp: "390x844",
        el: "div.plan-card:nth-of-type(1) > button.upgrade-btn:nth-of-type(1)",
        count: 3,
        clipped_px: 75,
        winning_css: UPGRADE_CSS,
      },
    ]);
    // A single defect never carries a count.
    for (const d of parsed.defects) {
      if (d.kind !== "TEXT_CLIPPED") expect(d.count).toBeUndefined();
    }
  });

  it("picks the element with the largest measurement as the merged entry, wherever it sits in the group", () => {
    const css = "line 12 (.btn { width: 60px; overflow: hidden })";
    const parsed = JSON.parse(
      formatCompactAuditJson(
        makeReport([
          { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.a", clipped_px: 10, winning_css: css },
          { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.b", clipped_px: 40, winning_css: css },
          { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.c", clipped_px: 40, winning_css: css },
          { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.d", clipped_px: 25, winning_css: css },
        ])
      )
    );
    expect(parsed.defects).toHaveLength(1);
    // Ties keep the earlier element, so the choice is deterministic.
    expect(parsed.defects[0].el).toBe("button.b");
    expect(parsed.defects[0].clipped_px).toBe(40);
    expect(parsed.defects[0].count).toBe(4);
  });

  it("does not merge across kinds, viewports, rules, occluders, or when the rule is unknown", () => {
    const css = "line 12 (.btn { width: 60px; overflow: hidden })";
    const defects: LayoutDefect[] = [
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.a", clipped_px: 10, winning_css: css },
      { kind: "OFF_SCREEN", vp: "390x844", el: "button.a", overflow_px: 10, winning_css: css },
      { kind: "TEXT_CLIPPED", vp: "1440x900", el: "button.a", clipped_px: 10, winning_css: css },
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.b", clipped_px: 10, winning_css: "line 30 (.other { width: 1px })" },
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.c", clipped_px: 10 },
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.d", clipped_px: 10 },
      { kind: "OCCLUDED", vp: "390x844", el: "button.e", occluded_by: "div.banner", winning_css: css },
      { kind: "OCCLUDED", vp: "390x844", el: "button.f", occluded_by: "div.modal", winning_css: css },
    ];
    const parsed = JSON.parse(formatCompactAuditJson(makeReport(defects, ["390x844", "1440x900"]), 50, 100_000));
    expect(parsed.defects).toHaveLength(8);
    expect(parsed.defects.every((d: { count?: number }) => d.count === undefined)).toBe(true);
    expect(parsed.truncated).toBeUndefined();
  });

  it("merges controls blocked by the same occluder", () => {
    const css = "line 123 (.cookie-banner { position: fixed })";
    const parsed = JSON.parse(
      formatCompactAuditJson(
        makeReport([
          { kind: "OCCLUDED", vp: "390x844", el: "button.pay", occluded_by: "div.cookie-banner", winning_css: css },
          { kind: "OCCLUDED", vp: "390x844", el: "a.terms", occluded_by: "div.cookie-banner", winning_css: css },
        ])
      )
    );
    expect(parsed.defects).toEqual([
      { kind: "OCCLUDED", vp: "390x844", el: "button.pay", count: 2, occluded_by: "div.cookie-banner", winning_css: css },
    ]);
  });

  it("leaves overlap pairs unmerged even when they share a rule", () => {
    const css = "line 5 (.tag { position: absolute })";
    const parsed = JSON.parse(
      formatCompactAuditJson(
        makeReport([
          { kind: "OVERLAP", vp: "390x844", a: "span.t1", b: "h1.title", area_px: 100, winning_css: css },
          { kind: "OVERLAP", vp: "390x844", a: "span.t2", b: "h1.title", area_px: 200, winning_css: css },
        ])
      )
    );
    expect(parsed.defects).toHaveLength(2);
    expect(parsed.defects.map((d: { a: string }) => d.a)).toEqual(["span.t1", "span.t2"]);
  });

  it("orders by severity and keeps detection order inside one severity", () => {
    const defects: LayoutDefect[] = [
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "p.one", clipped_px: 9 },
      { kind: "OFF_SCREEN", vp: "390x844", el: "a.two", overflow_px: 30 },
      { kind: "H_OVERFLOW", vp: "390x844", el: "div.three", overflow_px: 12 },
      { kind: "OVERLAP", vp: "390x844", a: "a.four", b: "h1.x", area_px: 50 },
      { kind: "OCCLUDED", vp: "390x844", el: "button.five", occluded_by: "div.m" },
      { kind: "OVERLAP", vp: "1440x900", a: "a.six", b: "h1.x", area_px: 900 },
      { kind: "OCCLUDED", vp: "1440x900", el: "button.seven", occluded_by: "div.m" },
    ];
    const parsed = JSON.parse(formatCompactAuditJson(makeReport(defects, ["390x844", "1440x900"])));
    expect(parsed.defects.map((d: { el?: string; a?: string }) => d.el ?? d.a)).toEqual([
      "button.five",
      "button.seven",
      "a.four",
      "a.six",
      "div.three",
      "a.two",
      "p.one",
    ]);
  });

  it("drops the least serious entries first when the character budget runs out", () => {
    // 20 distinct clipped labels, then one covered button in last place: the 0.1.1 output dropped the button.
    const defects: LayoutDefect[] = Array.from({ length: 20 }, (_, i) => ({
      kind: "TEXT_CLIPPED" as const,
      vp: "390x844",
      el: `div.card:nth-of-type(${i + 1}) > button.label-with-a-long-selector-name`,
      clipped_px: 10 + i,
      winning_css: `line ${200 + i} (.label-${i} { width: 60px; overflow: hidden; white-space: nowrap })`,
    }));
    defects.push({
      kind: "OCCLUDED",
      vp: "390x844",
      el: "button.checkout-btn",
      occluded_by: "div.cookie-banner",
      winning_css: "line 115 (.cookie-banner { display: block; position: fixed; left: 0px })",
    });

    const jsonStr = formatCompactAuditJson(makeReport(defects), 50);
    const parsed = JSON.parse(jsonStr);
    expect(jsonStr.length).toBeLessThanOrEqual(1750);
    expect(parsed.defects[0].kind).toBe("OCCLUDED");
    expect(parsed.defects.length).toBeGreaterThan(1);
    expect(parsed.defects.length).toBeLessThan(21);
    expect(parsed.truncated).toBe(21 - parsed.defects.length);
    // The clipped labels that remain are the first ones detected, in order.
    expect(parsed.defects[1].el).toBe("div.card:nth-of-type(1) > button.label-with-a-long-selector-name");
  });

  it("counts every defect inside a merged entry as shown when computing truncated", () => {
    const css = "line 12 (.btn { width: 60px; overflow: hidden })";
    const defects: LayoutDefect[] = [
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.a", clipped_px: 10, winning_css: css },
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.b", clipped_px: 11, winning_css: css },
      { kind: "TEXT_CLIPPED", vp: "390x844", el: "button.c", clipped_px: 12, winning_css: css },
      { kind: "OFF_SCREEN", vp: "390x844", el: "a.x", overflow_px: 40 },
      { kind: "OFF_SCREEN", vp: "390x844", el: "a.y", overflow_px: 41 },
    ];
    // maxDefects = 2 entries: both OFF_SCREEN links outrank the merged clipped group of three.
    const two = JSON.parse(formatCompactAuditJson(makeReport(defects), 2));
    expect(two.defects.map((d: { el: string }) => d.el)).toEqual(["a.x", "a.y"]);
    expect(two.truncated).toBe(3);
    // maxDefects = 3 entries covers all five defects.
    const three = JSON.parse(formatCompactAuditJson(makeReport(defects), 3));
    expect(three.defects).toHaveLength(3);
    expect(three.defects[2].count).toBe(3);
    expect(three.truncated).toBeUndefined();
  });

  it("always emits the first entry even when it alone exceeds the budget", () => {
    const parsed = JSON.parse(formatCompactAuditJson(makeReport(demoDefects()), 12, 10));
    expect(parsed.defects).toHaveLength(1);
    expect(parsed.defects[0].kind).toBe("OCCLUDED");
    expect(parsed.truncated).toBe(6);
  });

  it("is deterministic and does not mutate the report", () => {
    const report = makeReport(demoDefects());
    const before = JSON.stringify(report);
    const first = formatCompactAuditJson(report);
    const second = formatCompactAuditJson(report);
    expect(second).toBe(first);
    expect(JSON.stringify(report)).toBe(before);
  });
});
