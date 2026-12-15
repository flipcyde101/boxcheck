import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/cli.js";
import { domCollectorScript } from "../src/audit/collector.js";
import { checkId, diagnoseOcclusion } from "../src/audit/diagnostics.js";
import { detectLayoutDefects } from "../src/audit/detector.js";
import { formatCompactAuditJson, formatTerminalAudit } from "../src/audit/format.js";
import { buildManifest, matchChecks, prepareImages, writeImages } from "../src/report/comparison.js";
import { renderCollisionOverlayHtml } from "../src/report/overlay.js";
import type { AuditReport, CheckReference, CollectedElement, CollectedPageSnapshot, HitNode } from "../src/types.js";

const vp = "390x480";
const viewport = { label: vp, width: 390, height: 480 };
const rect = { x: 20, y: 100.25, w: 150, h: 41 };
const point = { x: 95, y: 120.75 };
const blocker: HitNode = {
  selector: "span#mask", box: { x: 60, y: 110, w: 110, h: 50 },
  css: { position: "static", zIndex: "auto", pointerEvents: "auto" },
};
const parent: HitNode = {
  selector: "aside#notice", box: { x: 50, y: 100, w: 140, h: 64 },
  css: { position: "fixed", zIndex: "23", pointerEvents: "auto" },
};
const target: CollectedElement = {
  id: 1, selector: "button#go", tag: "button", parentId: null, ancestorIds: [], interactive: true,
  role: null, text: "PRIVATE LABEL", hasDirectText: true, rect, scrollWidth: 150, clientWidth: 150,
  scrollHeight: 41, clientHeight: 41, overflowX: "visible", overflowY: "visible", textOverflow: "clip",
  whiteSpace: "normal", position: "static", pointerEvents: "auto", ariaHidden: false, visibility: "visible",
  opacity: 1, zIndex: 0, occludedBySelector: blocker.selector, occludedById: null,
  hitTest: { probe: "click", point, hit: blocker.selector, onTarget: false, blocker, parent, inStack: true },
};
const snapshot = (...elements: CollectedElement[]): CollectedPageSnapshot => ({
  url: "http://localhost/", viewport, elements, documentClientWidth: 390, documentScrollWidth: 390,
});
const prior: CheckReference = {
  id: checkId(vp, target.selector, "click"), vp, el: target.selector, probe: "click", status: "blocked",
};
const observed = (el: CollectedElement) => matchChecks(snapshot(el), detectLayoutDefects(snapshot(el)), [prior]);

describe("opt-in visual diagnostics", () => {
  it("collects the same blocked control by default and with false, adding hit evidence only on opt-in", () => {
    // Run the actual page script against two sibling elements, without starting Chromium.
    const node = (tagName: string, id: string, { x, y, w, h }: HitNode["box"]) => ({
      tagName, id, childNodes: [], children: [], clientWidth: w, scrollWidth: w, clientHeight: h, scrollHeight: h,
      getBoundingClientRect: () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h }),
      getAttribute: () => null, hasAttribute: () => false, contains: () => false,
    });
    const button = node("BUTTON", "go", rect);
    const mask = node("SPAN", "mask", blocker.box);
    const nodes = [button, mask];
    const collect = (script: string) => {
      const page = runInNewContext(script, {
        SVGElement: class {},
        window: {
          innerWidth: viewport.width, innerHeight: viewport.height, scrollY: 0, location: { href: "http://localhost/" },
          getComputedStyle: () => ({
            ...blocker.css, visibility: "visible", opacity: "1", transform: "none",
            overflowX: "visible", overflowY: "visible", getPropertyValue: () => "",
          }),
        },
        document: {
          documentElement: { scrollWidth: viewport.width, clientWidth: viewport.width, scrollHeight: viewport.height },
          querySelectorAll: (sel: string) => sel === "body *" ? nodes :
            nodes.filter((n) => sel === `${n.tagName.toLowerCase()}#${n.id}`),
          elementFromPoint: () => mask,
          elementsFromPoint: () => [mask, button],
        },
      }) as Omit<CollectedPageSnapshot, "viewport">;
      return detectLayoutDefects({ ...page, viewport });
    };
    const expected = { kind: "OCCLUDED", vp, el: target.selector, occluded_by: blocker.selector, box: { ...rect, y: 100 } };
    expect(collect(domCollectorScript())).toEqual([expected]);
    expect(collect(domCollectorScript(false))).toEqual([expected]);
    expect(collect(domCollectorScript(true))).toMatchObject([{
      ...expected, diagnostic: { probe: "click", point, target: rect, blocker, in_stack: true },
    }]);
  });

  it("requires an unrelated blocker before diagnosing a hit", () => {
    const clear = { ...target, occludedBySelector: null };
    expect(diagnoseOcclusion({ ...clear, hitTest: undefined }, vp)).toBeUndefined();
    // A hit on a containing element is off target but has no unrelated blocker.
    expect(diagnoseOcclusion({ ...clear, hitTest: {
      probe: "click", point, hit: "div#container", onTarget: false,
    } }, vp)).toBeUndefined();
    expect(diagnoseOcclusion({ ...clear, hitTest: {
      probe: "click", point, hit: "span#icon", onTarget: true,
    } }, vp)).toBeUndefined();
  });

  it("keeps measured positioning evidence when the hit stack misses the target without a clipping ancestor", () => {
    const diagnostic = diagnoseOcclusion({ ...target, hitTest: { ...target.hitTest!, inStack: false } }, vp);
    expect(diagnostic).toMatchObject({
      in_stack: false, blocker, parent, constraint: { source: "parent", property: "position", value: "fixed" },
    });
    expect(diagnostic?.clip).toBeUndefined();
  });

  // The button center is (95, 120.75). A short ancestor ends at y=114 and still shows part of the button.
  it.each([
    { where: "at the excluded right edge", left: 35, height: 70, overflowX: "hidden", axis: "x" },
    { where: "just outside the left edge", left: 95.25, height: 70, overflowX: "hidden", axis: "x" },
    { where: "at the included left edge below the box", left: 95, height: 34, overflowX: "hidden", axis: "y" },
    { where: "inside the horizontal span below the box", left: 55, height: 34, overflowX: "hidden", axis: "y" },
    { where: "outside both axes with only vertical clipping", left: 30, height: 34, overflowX: undefined, axis: "y" },
  ])("attributes the clipping axis $where", ({ left, height, overflowX, axis }) => {
    const clip: HitNode = {
      selector: "div#panel", box: { x: left, y: 80, w: 60, h: height },
      css: { ...blocker.css, overflowX, overflowY: overflowX ? "auto" : "clip" },
    };
    const diagnostic = diagnoseOcclusion({ ...target, hitTest: { ...target.hitTest!, inStack: false, clip } }, vp);
    expect(diagnostic?.constraint).toEqual({
      source: "clip", property: `overflow-${axis}`, value: axis === "x" ? "hidden" : clip.css.overflowY,
    });
  });

  it("keeps defaults quiet and rejects ambiguous CLI combinations", () => {
    expect(parseCliArgs(["--demo"]).diagnostics).toBeUndefined();
    expect(parseCliArgs(["audit", "http://localhost/", "--diagnostics"]).images).toBeUndefined();
    expect(parseCliArgs(["--demo", "--overlay", "repaired", "--images", "new", "--compare", "old"]))
      .toMatchObject({ overlay: "repaired", images: "new", compare: "old", diagnostics: true });
    expect(() => parseCliArgs(["audit", "--overlay", "blocked"])).toThrow(/demo/);
    expect(() => parseCliArgs(["--demo", "--overlay", "other"])).toThrow(/blocked or repaired/);
    expect(() => parseCliArgs(["--demo", "--compare", "old"])).toThrow(/images/);
    expect(() => parseCliArgs(["mcp", "--images", "old"])).toThrow(/audit/);
    expect(() => parseCliArgs(["--demo", "--images", "out", "--out", "out/manifest.json"])).toThrow(/outside/);
  });

  it("preserves the sampled fractional point and distinguishes positioning, stacking and unknown causes", () => {
    const [defect] = detectLayoutDefects(snapshot(target));
    expect(defect.box?.y).toBe(100);
    expect(defect.diagnostic).toMatchObject({
      id: prior.id, target: rect, probe: "click", point, blocker, parent, in_stack: true,
      constraint: { source: "parent", property: "position", value: "fixed" },
    });
    expect(defect.diagnostic?.hint).toMatch(/may/);
    const inspect = (node?: HitNode) => diagnoseOcclusion({ ...target, hitTest: { ...target.hitTest!, parent: node } }, vp)!;
    expect(inspect({ ...parent, css: { ...parent.css, position: "relative" } }).constraint)
      .toEqual({ source: "parent", property: "z-index", value: "23" });
    expect(inspect().constraint).toBeUndefined();
    expect(inspect().hint).toContain("uncertain");
    expect(detectLayoutDefects(snapshot({ ...target, hitTest: undefined }))[0]).not.toHaveProperty("diagnostic");
  });

  it("keeps a new blocker on the same check but verifies a moved target using its current descendant hit", () => {
    const replacement = { ...blocker, selector: "div#second" };
    const [blocked] = observed({ ...target, occludedBySelector: replacement.selector,
      hitTest: { ...target.hitTest!, blocker: replacement, hit: replacement.selector } });
    expect(blocked).toMatchObject({ id: prior.id, previous: "blocked", status: "blocked", blocker: replacement });
    const moved = { ...target, rect: { ...rect, y: 170 }, occludedBySelector: null,
      hitTest: { probe: "click" as const, point: { x: 95, y: 190.5 }, hit: "span#icon", onTarget: true } };
    expect(observed(moved)).toEqual([{
      ...prior, previous: "blocked", status: "clear", file: `${prior.id}.png`, target: moved.rect,
      point: moved.hitTest.point, hit: "span#icon",
    }]);
    for (const patch of [{ hitTest: undefined }, { inert: true }, { pointerEvents: "none" },
      { hitTest: { ...moved.hitTest, probe: "text" as const } }, { hitTest: { ...moved.hitTest, onTarget: false } }]) {
      expect(observed({ ...moved, ...patch })[0]).toMatchObject({ status: "unverified", reason: "no-confirmed-hit" });
    }
  });

  it("does not paint stale markers for missing, ambiguous or unmeasured checks", () => {
    const missing = matchChecks(snapshot(), [], [prior]);
    expect(missing[0]).toMatchObject({ status: "unverified", reason: "target-missing" });
    const ambiguous = matchChecks(snapshot(target, target), [], [prior]);
    expect(ambiguous[0]).toMatchObject({ status: "unverified", reason: "ambiguous" });
    const absent = buildManifest([], [prior]).checks;
    expect(absent[0]).toMatchObject({ status: "unverified", reason: "viewport-missing" });
    for (const check of [missing[0], ambiguous[0], absent[0]]) {
      expect(check).not.toHaveProperty("file");
      expect(check).not.toHaveProperty("point");
    }
    const another = observed({ ...target, selector: "button#next" }).find((c) => c.id !== prior.id)!;
    const limited = buildManifest([another, ...observed(target)], [prior], 1);
    expect(limited.truncated).toBe(1);
    expect(limited.checks.map((c) => c.id)).toEqual([prior.id]);
  });

  it("keeps individual points, escapes labels, and fits even an oversized first result inside the agent budget", () => {
    const [defect] = detectLayoutDefects(snapshot(target));
    const report: AuditReport = {
      url: "http://localhost/", timestamp: "", durationMs: 1, totalDefects: 2,
      viewports: [{ vp, width: 390, height: 480, elementCount: 3, durationMs: 1,
        defects: [target.selector, "button#other"].map((el) => ({ ...defect, el, winning_css: "same rule" })) }],
    };
    expect(JSON.parse(formatCompactAuditJson(report, 12, 10_000)).defects).toHaveLength(2);
    const raw = formatCompactAuditJson(report);
    expect(JSON.parse(raw).defects[0].diagnostic.point).toEqual(point);
    expect(raw).not.toContain("PRIVATE LABEL");
    expect(formatTerminalAudit(report)).toContain("Blocker parent  aside#notice");
    report.viewports[0].defects[0].el = "<script>unsafe()</script>" + "x".repeat(3_000);
    const html = renderCollisionOverlayHtml(report);
    expect(html).toContain('translate(95 120.75)');
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<script>unsafe");
    const compact = formatCompactAuditJson(report);
    expect(compact.length).toBeLessThanOrEqual(1_750);
    expect(JSON.parse(compact)).toMatchObject({ defects: [{ shortened: true, diagnostic: { point } }], truncated: 1 });
  });

  it("preserves existing files, refuses invalid references and never completes a failed render", async () => {
    const root = mkdtempSync(join(tmpdir(), "boxcheck-images-"));
    try {
      const baseline = join(root, "manifest.json");
      const output = join(root, "new");
      const prepare = () => prepareImages({ directory: output, compare: root }, [vp]);
      for (const bad of ["{", '{"version":2,"checks":[]}', JSON.stringify({ version: 1, checks: [{ ...prior, id: "../x" }] })]) {
        writeFileSync(baseline, bad);
        expect(prepare).toThrow(/manifest/);
      }
      writeFileSync(baseline, JSON.stringify({ version: 1, checks: [{ ...prior, file: "../untrusted.png" }] }));
      expect(prepare()).toEqual([prior]);
      expect(() => prepareImages({ directory: root }, [vp])).toThrow(/empty/);
      expect(readFileSync(baseline, "utf8")).toContain("untrusted.png");
      const manifest = buildManifest(observed(target), [prior]);
      await expect(writeImages(output, manifest, async () => { throw new Error("capture failed"); })).rejects.toThrow(/capture/);
      expect(() => readFileSync(join(output, "manifest.json"))).toThrow(/ENOENT/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
