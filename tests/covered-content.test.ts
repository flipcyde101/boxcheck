import { describe, it, expect } from "vitest";
import { detectLayoutDefects } from "../src/audit/detector.js";
import type { CollectedElement, CollectedPageSnapshot } from "../src/types.js";

function makeEl(overrides: Partial<CollectedElement> & { id: number; selector: string }): CollectedElement {
  return {
    parentId: null,
    ancestorIds: [],
    tag: "div",
    role: null,
    text: "Sample text",
    interactive: false,
    hasDirectText: true,
    rect: { x: 20, y: 400, w: 120, h: 40 },
    scrollWidth: 120,
    clientWidth: 120,
    scrollHeight: 40,
    clientHeight: 40,
    overflowX: "visible",
    overflowY: "visible",
    textOverflow: "clip",
    whiteSpace: "normal",
    position: "static",
    pointerEvents: "auto",
    ariaHidden: false,
    visibility: "visible",
    opacity: 1,
    zIndex: 0,
    occludedBySelector: null,
    occludedById: null,
    ...overrides,
  };
}

function snapshot(elements: CollectedElement[]): CollectedPageSnapshot {
  return {
    url: "http://localhost:3000",
    viewport: { width: 390, height: 844, label: "390x844" },
    documentScrollWidth: 390,
    documentClientWidth: 390,
    elements,
  };
}

/** A fixed banner across the viewport at y 392 to 466, as in the built-in demo. */
function banner(overrides: Partial<CollectedElement> = {}): CollectedElement {
  return makeEl({
    id: 90,
    selector: "div.cookie-banner",
    position: "fixed",
    rect: { x: 0, y: 392, w: 390, h: 74 },
    zIndex: 999,
    ...overrides,
  });
}

/** A price label whose centre the collector found under the banner, with no way to scroll it clear. */
function coveredPrice(overrides: Partial<CollectedElement> = {}): CollectedElement {
  return makeEl({
    id: 10,
    selector: "div.price",
    text: "$49",
    rect: { x: 45, y: 404, w: 300, h: 37 },
    coveredBySelector: "div.cookie-banner",
    coveredById: 90,
    coveredCanScrollClear: false,
    ...overrides,
  });
}

const occluded = (snap: CollectedPageSnapshot) => detectLayoutDefects(snap).filter((d) => d.kind === "OCCLUDED");

describe("OCCLUDED for readable content under a fixed or sticky layer", () => {
  it("flags text whose centre is covered by an unrelated fixed layer", () => {
    expect(occluded(snapshot([coveredPrice(), banner()]))).toEqual([
      {
        kind: "OCCLUDED",
        vp: "390x844",
        el: "div.price",
        occluded_by: "div.cookie-banner",
        box: { x: 45, y: 404, w: 300, h: 37 },
      },
    ]);
  });

  it("does not flag text that is not covered, or that can be scrolled clear of the layer", () => {
    expect(occluded(snapshot([coveredPrice({ coveredBySelector: null, coveredById: null }), banner()]))).toEqual([]);
    expect(occluded(snapshot([coveredPrice({ coveredBySelector: undefined, coveredById: undefined }), banner()]))).toEqual([]);
    expect(occluded(snapshot([coveredPrice({ coveredCanScrollClear: true }), banner()]))).toEqual([]);
  });

  it("ignores elements without readable text of their own", () => {
    expect(occluded(snapshot([coveredPrice({ hasDirectText: false }), banner()]))).toEqual([]);
    expect(occluded(snapshot([coveredPrice({ text: "   " }), banner()]))).toEqual([]);
  });

  it("keeps the existing shields: hidden, inert, transparent or click-through content and layers", () => {
    for (const hide of [
      { ariaHidden: true },
      { inert: true },
      { visibility: "hidden" },
      { opacity: 0.01 },
      { pointerEvents: "none" },
      { clippedOut: true },
    ] as Array<Partial<CollectedElement>>) {
      expect(occluded(snapshot([coveredPrice(hide), banner()])), `content ${JSON.stringify(hide)}`).toEqual([]);
      expect(occluded(snapshot([coveredPrice(), banner(hide)])), `layer ${JSON.stringify(hide)}`).toEqual([]);
    }
  });

  it("treats dialogs, menus, listboxes and tooltips as intended overlays", () => {
    for (const layer of [
      { role: "dialog" },
      { role: "alertdialog" },
      { role: "menu" },
      { role: "listbox" },
      { role: "tooltip" },
      { tag: "dialog" },
    ] as Array<Partial<CollectedElement>>) {
      expect(occluded(snapshot([coveredPrice(), banner(layer)])), JSON.stringify(layer)).toEqual([]);
    }
  });

  it("never reports a layer as covering its own content or its own ancestors", () => {
    // Text inside the banner itself.
    expect(occluded(snapshot([banner(), coveredPrice({ ancestorIds: [90], parentId: 90 })]))).toEqual([]);
    // The banner sits inside the element that the collector marked as covered.
    expect(occluded(snapshot([coveredPrice(), banner({ ancestorIds: [10], parentId: 10 })]))).toEqual([]);
    // The element named itself as its cover.
    expect(occluded(snapshot([coveredPrice({ coveredById: 10, coveredBySelector: "div.price" }), banner()]))).toEqual([]);
  });

  it("skips text whose centre is outside the viewport", () => {
    expect(occluded(snapshot([coveredPrice({ rect: { x: 400, y: 404, w: 300, h: 37 } }), banner()]))).toEqual([]);
    expect(occluded(snapshot([coveredPrice({ rect: { x: 45, y: 900, w: 300, h: 37 } }), banner()]))).toEqual([]);
  });

  it("reports a covered control once, not again for the covered container around it", () => {
    // The demo's own case: the checkout button is already OCCLUDED, so a text-bearing bar around it adds nothing.
    const bar = coveredPrice({ id: 20, selector: "div.checkout-bar", text: "Total", rect: { x: 0, y: 383, w: 390, h: 41 } });
    const button = makeEl({
      id: 21,
      selector: "button.checkout-btn",
      tag: "button",
      interactive: true,
      parentId: 20,
      ancestorIds: [20],
      rect: { x: 24, y: 383, w: 190, h: 41 },
      occludedBySelector: "div.cookie-banner",
      occludedById: 90,
    });
    expect(occluded(snapshot([bar, button, banner()]))).toEqual([
      {
        kind: "OCCLUDED",
        vp: "390x844",
        el: "button.checkout-btn",
        occluded_by: "div.cookie-banner",
        hit_point: [119, 403.5],
        box: { x: 24, y: 383, w: 190, h: 41 },
      },
    ]);
  });

  it("reports nested covered text once, on the outer element", () => {
    const outer = coveredPrice({ id: 30, selector: "p.note", text: "Prices exclude", rect: { x: 20, y: 400, w: 300, h: 40 } });
    const inner = coveredPrice({ id: 31, selector: "p.note > strong", text: "VAT", parentId: 30, ancestorIds: [30], rect: { x: 120, y: 410, w: 40, h: 20 } });
    expect(occluded(snapshot([outer, inner, banner()])).map((d) => d.el)).toEqual(["p.note"]);
  });

  it("reports separate covered texts separately and after the covered controls", () => {
    const control = makeEl({
      id: 40,
      selector: "a.terms",
      tag: "a",
      interactive: true,
      rect: { x: 20, y: 420, w: 80, h: 20 },
      occludedBySelector: "div.cookie-banner",
      occludedById: 90,
    });
    const first = coveredPrice({ id: 41, selector: "h3.pro", text: "Pro" });
    const second = coveredPrice({ id: 42, selector: "div.price", text: "$49" });
    expect(occluded(snapshot([first, second, control, banner()])).map((d) => d.el)).toEqual(["a.terms", "h3.pro", "div.price"]);
  });

  it("leaves controls on the existing rule, which does not use the content-only fields", () => {
    const button = makeEl({
      id: 50,
      selector: "button.buy",
      tag: "button",
      interactive: true,
      rect: { x: 20, y: 400, w: 120, h: 40 },
      coveredBySelector: "div.cookie-banner",
      coveredById: 90,
      coveredCanScrollClear: false,
    });
    expect(occluded(snapshot([button, banner()]))).toEqual([]);
  });
});
