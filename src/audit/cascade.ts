import type { CdpClient } from "../cdp/client.js";
import type { LayoutDefect } from "../types.js";

const LAYOUT_PROPS = new Set([
  "display",
  "position",
  "flex-wrap",
  "width",
  "min-width",
  "max-width",
  "height",
  "overflow",
  "overflow-x",
  "overflow-y",
  "white-space",
  "z-index",
  "left",
  "right",
  "top",
  "grid-template-columns",
]);

interface CdpCssProp {
  name?: string;
  value?: string;
  disabled?: boolean;
}

interface CdpMatchedRule {
  rule?: {
    styleSheetId?: string;
    origin?: string;
    selectorList?: { text?: string };
    style?: {
      styleSheetId?: string;
      cssProperties?: CdpCssProp[];
      range?: { startLine?: number };
    };
  };
}

/** The parts of CDP's CSSStyleSheetHeader (from CSS.styleSheetAdded) needed to place a rule in its file. */
export interface StyleSheetHeader {
  /** True only for a <style> tag the HTML parser created; false for <link> sheets and script-inserted <style>. */
  isInline?: boolean;
  /** Zero-based line of the stylesheet inside its resource (the <style> tag's line for inline blocks). */
  startLine?: number;
  /** The CSS file URL, or the document URL for parser-created inline blocks; empty for script-inserted <style>. */
  sourceURL?: string;
}

/**
 * CDP reports a rule's line relative to its stylesheet text. That is the file line for a linked CSS
 * file, but for an inline <style> block it counts from the <style> tag, so the tag's own line is added
 * to give the line in the HTML file. A <style> block inserted by script has no place in any file, so
 * its line is labelled as relative to the block.
 */
export function formatCssLocation(rangeStartLine: number | undefined, header: StyleSheetHeader | undefined): string {
  if (typeof rangeStartLine !== "number") return "";
  if (!header) return `line ${rangeStartLine + 1} `;
  if (header.isInline) return `line ${(header.startLine ?? 0) + rangeStartLine + 1} `;
  if (header.sourceURL) return `line ${rangeStartLine + 1} `;
  return `style block line ${rangeStartLine + 1} `;
}

type SheetHeaders = Map<string, StyleSheetHeader>;

// CSS.enable replays CSS.styleSheetAdded for every existing stylesheet, but only the first time it is
// called on a session, so headers are collected once per session and kept for later viewport passes.
const sheetHeadersByClient = new WeakMap<CdpClient, Map<string, SheetHeaders>>();

function trackStyleSheetHeaders(cdp: CdpClient, sessionId: string): SheetHeaders {
  let bySession = sheetHeadersByClient.get(cdp);
  if (!bySession) {
    bySession = new Map();
    sheetHeadersByClient.set(cdp, bySession);
  }
  const known = bySession.get(sessionId);
  if (known) return known;

  const headers: SheetHeaders = new Map();
  bySession.set(sessionId, headers);
  cdp.on(
    "CSS.styleSheetAdded",
    (ev) => {
      const h = ev.params?.header as (StyleSheetHeader & { styleSheetId?: string }) | undefined;
      if (!h || typeof h.styleSheetId !== "string") return;
      headers.set(h.styleSheetId, {
        isInline: h.isInline === true,
        startLine: typeof h.startLine === "number" ? h.startLine : 0,
        sourceURL: typeof h.sourceURL === "string" ? h.sourceURL : "",
      });
    },
    sessionId
  );
  return headers;
}

function dedupeLayoutProps(props: CdpCssProp[]): Array<{ name: string; value: string }> {
  const seen = new Map<string, string>();
  for (const p of props) {
    if (p.disabled) continue;
    if (typeof p.name !== "string" || typeof p.value !== "string") continue;
    const name = p.name.trim();
    const val = p.value.trim();
    if (!LAYOUT_PROPS.has(name) || !val) continue;
    seen.set(name, val);
  }
  return Array.from(seen.entries()).map(([name, value]) => ({ name, value }));
}

async function resolveWinningCss(
  cdp: CdpClient,
  sessionId: string,
  rootNodeId: number,
  selector: string,
  sheetHeaders: SheetHeaders
): Promise<string | null> {
  try {
    const q = await cdp.send("DOM.querySelector", { nodeId: rootNodeId, selector }, sessionId);
    const nodeId = typeof q.nodeId === "number" ? q.nodeId : 0;
    if (nodeId <= 0) return null;

    const matched = await cdp.send("CSS.getMatchedStylesForNode", { nodeId }, sessionId);

    // 1. Check inline style first (highest specificity)
    const inlineProps = dedupeLayoutProps(
      ((matched.inlineStyle as { cssProperties?: CdpCssProp[] } | undefined)?.cssProperties) ?? []
    );
    if (inlineProps.length > 0) {
      const decls = inlineProps
        .slice(0, 3)
        .map((p) => `${p.name}: ${p.value}`)
        .join("; ");
      return `inline (${decls})`;
    }

    // 2. Walk author CSS rules from most specific backwards
    const matchedRules = (matched.matchedCSSRules as CdpMatchedRule[] | undefined) ?? [];
    for (let i = matchedRules.length - 1; i >= 0; i--) {
      const r = matchedRules[i].rule;
      if (!r || r.origin === "user-agent") continue;
      const props = dedupeLayoutProps(r.style?.cssProperties ?? []);
      if (props.length === 0) continue;

      const rawSel = (r.selectorList?.text ?? selector).replace(/\s+/g, " ").trim();
      const selText = rawSel.length > 44 ? `${rawSel.slice(0, 41)}...` : rawSel;
      const sheetId = r.styleSheetId ?? r.style?.styleSheetId;
      const loc = formatCssLocation(r.style?.range?.startLine, sheetId ? sheetHeaders.get(sheetId) : undefined);
      const decls = props
        .slice(0, 3)
        .map((p) => `${p.name}: ${p.value}`)
        .join("; ");
      return `${loc}(${selText} { ${decls} })`;
    }
  } catch {
    return null;
  }
  return null;
}

export async function enrichDefectsWithCascade(
  cdp: CdpClient,
  sessionId: string,
  defects: LayoutDefect[]
): Promise<void> {
  if (defects.length === 0) return;

  try {
    await cdp.send("DOM.enable", {}, sessionId);
    // Listen before CSS.enable: Chrome sends the header of every existing stylesheet before it answers.
    const sheetHeaders = trackStyleSheetHeaders(cdp, sessionId);
    await cdp.send("CSS.enable", {}, sessionId);
    const doc = await cdp.send("DOM.getDocument", { depth: 1 }, sessionId);
    const rootNodeId = (doc.root as { nodeId?: number } | undefined)?.nodeId;
    if (!rootNodeId) return;

    const cache = new Map<string, string | null>();
    const lookup = async (sel: string | undefined): Promise<string | null> => {
      if (!sel || sel === "document.documentElement") return null;
      if (cache.has(sel)) return cache.get(sel) ?? null;
      const val = await resolveWinningCss(cdp, sessionId, rootNodeId, sel, sheetHeaders);
      cache.set(sel, val);
      return val;
    };

    for (const d of defects.slice(0, 12)) {
      const primary = d.kind === "OCCLUDED" ? d.occluded_by : (d.el ?? d.a);
      const fallback = d.kind === "OCCLUDED" ? d.el : d.b;
      const css = (await lookup(primary)) ?? (await lookup(fallback));
      if (css) {
        d.winning_css = css;
      }
    }
  } catch {
    // Non-fatal: return geometry defects cleanly even if CSS domain fails
  }
}
