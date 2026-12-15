import { describeNode } from "../audit/diagnostics.js";
import type { CdpClient } from "../cdp/client.js";
import type { OcclusionDiagnostic, Rect, ViewportAuditResult, VisualCheck } from "../types.js";

type MeasuredCheck = Exclude<VisualCheck, { status: "unverified" }>;

export function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const TARGET = "#67dcff";
const BLOCKER = "#ff9966";
const PARENT = "#d8adff";
const CLEAR = "#56f0ba";

function outline(box: Rect, color: string, dash = ""): string {
  if (![box.x, box.y, box.w, box.h].every(Number.isFinite)) throw new Error("Invalid measured box.");
  const attrs = `x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" fill="none" stroke-dasharray="${dash || "none"}"`;
  return `<rect ${attrs} stroke="#0a1827" stroke-width="5"/><rect ${attrs} stroke="${color}" stroke-width="2.5"/>`;
}

/** Positions are the same CSS pixels used by elementFromPoint, including fractional centers. */
export function pointMarkers({ target, point }: Pick<MeasuredCheck, "target" | "point">, failure?: OcclusionDiagnostic): string {
  const color = failure ? BLOCKER : CLEAR;
  const { x, y } = point;
  if (![x, y].every(Number.isFinite)) throw new Error("Invalid measured point.");
  const parent = failure?.clip ?? failure?.parent;
  return `<g>
    ${parent ? outline(parent.box, PARENT, "2 5") : ""}
    ${outline(target, failure ? TARGET : CLEAR)}
    ${failure ? outline(failure.blocker.box, BLOCKER, "10 5") : ""}
    <g transform="translate(${x} ${y})">
      <circle r="10" fill="#091826" fill-opacity=".65" stroke="#091826" stroke-width="5"/>
      <circle r="10" fill="none" stroke="${color}" stroke-width="2.5"/>
      <path d="M-17 0h11 M6 0h11 M0 -17v11 M0 6v11" stroke="#091826" stroke-width="5"/>
      <path d="M-17 0h11 M6 0h11 M0 -17v11 M0 6v11" stroke="white" stroke-width="2"/>
      <circle cx="0" cy="0" r="2.5" fill="${color}"/>
    </g>
  </g>`;
}

export const captionStyles = `
  .evidence { font:14px/1.45 system-ui,sans-serif; background:#0b1929; color:#f4f8fc; padding:16px 18px; overflow-wrap:anywhere; }
  .evidence + .evidence { border-top:1px solid #415267; }
  .evidence header { display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; justify-content:space-between;
    padding:0; margin:0 0 12px; border:0; font:600 12px/1.5 ui-monospace,monospace; color:#d1dfea; }
  .evidence strong { text-transform:uppercase; letter-spacing:.07em; }
  .evidence p { margin:5px 0 0; }
  .evidence code { font:13px/1.55 ui-monospace,monospace; }
  .evidence b { margin-right:7px; }
  .evidence small { display:block; padding-top:11px; margin-top:12px; border-top:1px solid #34485f; color:#c0d1e2; font-size:13px; }
`;

export function evidenceCaption(el: string, check: MeasuredCheck | OcclusionDiagnostic): string {
  const clear = !("blocker" in check);
  const { x, y } = check.point;
  const line = (label: string, color: string, text: string) =>
    `<p><b style="color:${color}">${label}</b><code>${escHtml(text)}</code></p>`;
  return `<div class="evidence">
    <header><strong style="color:${clear ? CLEAR : BLOCKER}">${check.probe === "click" ? "Click" : "Text"} center ${clear ? "clear" : "blocked"}</strong>
      <span>(${x}, ${y}) CSS px</span></header>
    ${line("Target", clear ? CLEAR : TARGET, el)}
    ${clear ? line("Hit", CLEAR, check.hit) : [
      line("Blocker", BLOCKER, describeNode(check.blocker)),
      check.parent ? line("Parent", PARENT, describeNode(check.parent)) : "",
      check.clip ? line("Clip", PARENT, describeNode(check.clip)) : "",
    ].join("")}
    <small>${clear ? "The center hit the target or its descendant. No click was sent." : escHtml(check.hint)}</small>
  </div>`;
}

// The caller supplies a separate blank CDP target. The inspected page never receives its
// screenshot or any injected annotation markup. All page-derived labels are escaped as text.
export async function renderAnnotatedPng(
  cdp: CdpClient, sessionId: string, vp: ViewportAuditResult, check: MeasuredCheck
): Promise<Buffer> {
  const { width, height, screenshotBase64 } = vp;
  if (!screenshotBase64) throw new Error("Missing screenshot. Retry the image capture.");
  const send = (method: string, params: Record<string, unknown>) => cdp.send(method, params, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  const { frameTree } = await send("Page.getFrameTree", {});
  const frameId = (frameTree as { frame: { id: string } }).frame.id;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
    <style>
      body { margin:0; width:${width}px; overflow:hidden; }
      .evidence { box-sizing:border-box; min-height:218px; }
      img { display:block; } svg { position:absolute; inset:0; }
      ${captionStyles}
    </style>
    <body>
      <img alt="" src="data:image/png;base64,${screenshotBase64}">
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
        ${pointMarkers(check, check.status === "blocked" ? check : undefined)}
      </svg>
      ${evidenceCaption(check.el, check)}
    </body></html>`;
  await send("Page.setDocumentContent", { frameId, html });
  const { result } = await send("Runtime.evaluate", {
    expression: `(async () => {
      const img = document.images[0];
      await img.decode();
      return [img.naturalWidth, img.naturalHeight, document.body.offsetHeight];
    })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  const size = (result as { value?: number[] })?.value;
  if (!size || size[0] !== width || size[1] !== height || size[2] <= height) {
    throw new Error("Screenshot dimensions differ from the measured viewport. Retry with a local browser at scale 1.");
  }
  const shot = await send("Page.captureScreenshot", {
    format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width, height: size[2], scale: 1 },
  });
  if (typeof shot.data !== "string" || !shot.data.startsWith("iVBORw0KGgo")) {
    throw new Error("Could not render the annotated PNG. Retry in a fresh image directory.");
  }
  return Buffer.from(shot.data, "base64");
}
