import type { AuditReport, DefectKind, LayoutDefect } from "../types.js";
import { describeNode } from "./diagnostics.js";

const DEFAULT_MAX_CHARS = 1_750; // Keeps default JSON payload reliably under ~450 tokens

// Lower rank is more serious and is listed first, so the budget cuts the least serious entries.
// A covered control cannot be used at all; clipped text is still readable in part.
const SEVERITY_RANK: Record<DefectKind, number> = {
  OCCLUDED: 0,
  OVERLAP: 1,
  H_OVERFLOW: 2,
  OFF_SCREEN: 3,
  TEXT_CLIPPED: 4,
};

interface DefectGroup {
  /** The element with the largest measurement in the group (the earliest one on a tie). */
  worst: LayoutDefect;
  count: number;
}

function measurement(d: LayoutDefect): number {
  return d.area_px ?? d.overflow_px ?? d.clipped_px ?? 0;
}

/**
 * Single elements that hit the same kind of defect in the same viewport because of the same
 * winning CSS rule (and, for OCCLUDED, the same blocker) share one fix, so they share one entry.
 * Pairs (OVERLAP) and defects with no known rule are never merged.
 */
function groupKey(d: LayoutDefect): string | null {
  if (!d.el || !d.winning_css || d.diagnostic) return null;
  return JSON.stringify([d.kind, d.vp, d.winning_css, d.occluded_by ?? ""]);
}

function groupDefects(all: LayoutDefect[]): DefectGroup[] {
  const groups: DefectGroup[] = [];
  const byKey = new Map<string, DefectGroup>();
  for (const d of all) {
    const key = groupKey(d);
    const existing = key === null ? undefined : byKey.get(key);
    if (existing) {
      existing.count += 1;
      if (measurement(d) > measurement(existing.worst)) existing.worst = d;
      continue;
    }
    const group: DefectGroup = { worst: d, count: 1 };
    groups.push(group);
    if (key !== null) byKey.set(key, group);
  }
  // Array.prototype.sort is stable, so detection order is kept inside one severity.
  return groups.sort((x, y) => SEVERITY_RANK[x.worst.kind] - SEVERITY_RANK[y.worst.kind]);
}

function toCompactDefect({ worst: d, count }: DefectGroup): Record<string, unknown> {
  const out: Record<string, unknown> = { kind: d.kind, vp: d.vp };
  if (d.a) out.a = d.a;
  if (d.b) out.b = d.b;
  if (d.el) out.el = d.el;
  if (count > 1) out.count = count;
  if (d.area_px !== undefined) out.area_px = d.area_px;
  if (d.overflow_px !== undefined) out.overflow_px = d.overflow_px;
  if (d.clipped_px !== undefined) out.clipped_px = d.clipped_px;
  if (d.occluded_by) out.occluded_by = d.occluded_by;
  if (d.winning_css) out.winning_css = d.winning_css;
  if (d.diagnostic) out.diagnostic = d.diagnostic;
  return out;
}

// A very long selector or CSS rule must not crowd the first measured point out of MCP.
function shortenedEntry(group: DefectGroup): Record<string, unknown> {
  const entry = toCompactDefect(group);
  const short = (s: string) => s.length > 80 ? s.slice(0, 77) + "..." : s;
  delete entry.winning_css;
  for (const key of ["a", "b", "el", "occluded_by"]) {
    if (typeof entry[key] === "string") entry[key] = short(entry[key]);
  }
  const d = group.worst.diagnostic;
  if (d) {
    const selector = (node: typeof d.parent) => node ? { selector: short(node.selector) } : undefined;
    entry.diagnostic = {
      id: d.id, probe: d.probe, point: d.point, blocker: selector(d.blocker), parent: selector(d.parent),
      clip: selector(d.clip), constraint: d.constraint, hint: d.hint,
    };
  }
  return { ...entry, shortened: true };
}

export function formatCompactAuditJson(
  report: AuditReport,
  maxDefects = 12,
  maxChars = DEFAULT_MAX_CHARS,
  strict = false
): string {
  const all = report.viewports.flatMap((v) => v.defects);
  const capped = groupDefects(all).slice(0, maxDefects);
  const detailed = Boolean(report.visual || all.some((d) => d.diagnostic));
  const enforceLimit = strict || detailed;
  const visual = report.visual;
  const summary = visual && {
    version: visual.version,
    blocked: visual.checks.filter((c) => c.status === "blocked").length,
    clear: visual.checks.filter((c) => c.status === "clear").length,
    unverified: visual.checks.filter((c) => c.status === "unverified").length,
    truncated: visual.truncated,
  };
  let shorten = false;

  const build = (groups: DefectGroup[], shownChecks = 0): string => {
    const shown = groups.reduce((sum, g) => sum + g.count, 0);
    const payload: Record<string, unknown> = {
      url: enforceLimit && JSON.stringify(report.url).length > 384 ? "[long URL omitted]" : report.url,
      durationMs: report.durationMs,
      totalDefects: report.totalDefects,
      defects: groups.map(shorten ? shortenedEntry : toCompactDefect),
    };
    // Defects that are not represented by any entry (a merged entry represents `count` of them).
    if (all.length > shown) payload.truncated = all.length - shown;
    if (visual) {
      payload.visual = {
        ...summary,
        checks: visual.checks.slice(0, shownChecks).map((c) => {
          const ref = { id: c.id, vp: c.vp, el: c.el, status: c.status, previous: c.previous };
          if (c.status === "unverified") return { ...ref, reason: c.reason };
          return { ...ref, file: c.file, point: c.point, ...(c.status === "clear" && { hit: c.hit }) };
        }),
        omitted: visual.checks.length > shownChecks ? visual.checks.length - shownChecks : undefined,
      };
    }
    return JSON.stringify(payload, null, detailed ? undefined : 2);
  };

  const chosen: DefectGroup[] = [];
  for (const group of capped) {
    if (build([...chosen, group]).length > maxChars && (enforceLimit || chosen.length)) {
      if (!chosen.length) {
        shorten = true;
        if (build([group]).length <= maxChars) chosen.push(group);
      }
      break;
    }
    chosen.push(group);
  }

  let entries = 0;
  while (visual && entries < visual.checks.length && build(chosen, entries + 1).length <= maxChars) entries++;
  return build(chosen, entries);
}

export function formatTerminalAudit(report: AuditReport): string {
  const lines: string[] = [];
  const vpList = report.viewports.map((v) => v.vp).join(", ");
  lines.push(
    `boxcheck · ${report.url} (${vpList}) · ${report.durationMs}ms · ${report.totalDefects} defect(s)`
  );

  if (report.totalDefects === 0) {
    if (report.visual?.checks.some((c) => c.status === "unverified")) {
      lines.push("  Some prior checks could not be verified.");
    } else {
      lines.push("  ✓ 0 layout regressions detected.");
    }
  }

  for (const vp of report.totalDefects ? report.viewports : []) {
    if (vp.defects.length === 0) {
      lines.push(`  [${vp.vp}] ✓ clean (${vp.elementCount} elements)`);
      continue;
    }
    lines.push(`  [${vp.vp}] ${vp.defects.length} issue(s):`);
    for (const d of vp.defects) {
      const target = d.a && d.b ? `${d.a} ∩ ${d.b}` : (d.el ?? "page");
      const metric =
        d.area_px !== undefined
          ? `${d.area_px}px²`
          : d.overflow_px !== undefined
            ? `+${d.overflow_px}px`
            : d.clipped_px !== undefined
              ? `-${d.clipped_px}px`
              : d.occluded_by
                ? `blocked by ${d.occluded_by}`
                : "";
      const css = d.winning_css ? ` | ${d.winning_css}` : "";
      lines.push(`    • ${d.kind.padEnd(12)} ${target} (${metric})${css}`);
      const detail = d.diagnostic;
      if (detail) {
        const { point, blocker, parent, clip, hint } = detail;
        lines.push(`      ${detail.probe} center (${point.x}, ${point.y}) CSS px hit ${describeNode(blocker)}`);
        if (parent) lines.push(`      Blocker parent  ${describeNode(parent)}`);
        if (clip) lines.push(`      Target ancestor  ${describeNode(clip)}`);
        lines.push(`      ${hint}`);
      }
    }
  }

  for (const c of report.visual?.checks ?? []) {
    const label = c.previous ? `${c.previous} -> ${c.status}` : c.status;
    const detail = c.status === "unverified" ? c.reason : `(${c.point.x}, ${c.point.y})  ${c.file}`;
    lines.push(`  [${c.vp}] ${c.el}  ${label}  ${detail}`);
  }
  if (report.visual?.truncated) lines.push(`  ${report.visual.truncated} more image checks omitted. Increase --max-defects.`);
  return lines.join("\n");
}
