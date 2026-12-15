import { createHash } from "node:crypto";
import type { CollectedElement, HitNode, HitTest, OcclusionDiagnostic } from "../types.js";

// Ignore the blocker and coordinates. Both can change while the same target is being repaired.
export function checkId(vp: string, el: string, probe: HitTest["probe"]): string {
  return createHash("sha256").update(JSON.stringify([vp, el, probe])).digest("hex").slice(0, 16);
}

type Explanation = Pick<OcclusionDiagnostic, "constraint" | "hint">;

function explain(test: HitTest, blocker: HitNode): Explanation {
  if (test.clip && test.inStack === false) {
    const { box, css } = test.clip;
    const x = css.overflowX && (test.point.x < box.x || test.point.x >= box.x + box.w);
    return {
      constraint: { source: "clip", property: x ? "overflow-x" : "overflow-y", value: (x ? css.overflowX : css.overflowY)! },
      hint: "The center lies outside a clipping ancestor and the target is absent from the hit stack. Check its bounds and scroll offset.",
    };
  }
  const nodes = [["blocker", blocker], ["parent", test.parent]] as const;
  for (const [source, node] of nodes) {
    if (!node || !["fixed", "sticky", "absolute"].includes(node.css.position)) continue;
    return {
      constraint: { source, property: "position", value: node.css.position },
      hint: `The ${node.css.position} ${source} may overlap the target. Check its offsets, size and stacking context.`,
    };
  }
  for (const [source, node] of nodes) {
    if (!node) continue;
    const { css } = node;
    const stacking = css.zIndex !== "auto" ? ["z-index", css.zIndex]
      : css.transformed ? ["transform", "present"]
      : css.isolation ? ["isolation", css.isolation]
      : css.opacity !== undefined ? ["opacity", String(css.opacity)]
      : null;
    if (stacking) {
      return {
        constraint: { source, property: stacking[0], value: stacking[1] },
        hint: "Stacking may affect hit order. Compare the nearest stacking contexts before changing z-index.",
      };
    }
  }
  return { hint: "Another element received the hit. Check paint order, offsets and pointer events. The cause is uncertain." };
}

export function diagnoseOcclusion(el: CollectedElement, vp: string): OcclusionDiagnostic | undefined {
  const test = el.hitTest;
  if (!test?.blocker || test.onTarget) return;
  return {
    id: checkId(vp, el.selector, test.probe),
    probe: test.probe,
    point: test.point,
    target: el.rect,
    blocker: test.blocker,
    parent: test.parent,
    clip: test.clip,
    in_stack: test.inStack,
    ...explain(test, test.blocker),
  };
}

export function describeNode(node: HitNode): string {
  const { css } = node;
  const properties = [`position: ${css.position}`, `z-index: ${css.zIndex}`];
  if (css.overflowX) properties.push(`overflow-x: ${css.overflowX}`);
  if (css.overflowY) properties.push(`overflow-y: ${css.overflowY}`);
  if (css.transformed) properties.push("transform present");
  if (css.isolation) properties.push(`isolation: ${css.isolation}`);
  if (css.opacity !== undefined) properties.push(`opacity: ${css.opacity}`);
  return `${node.selector} (${properties.join(", ")})`;
}
