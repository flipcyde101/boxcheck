import type { AuditReport, DefectKind, LayoutDefect } from "../types.js";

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
  if (!d.el || !d.winning_css) return null;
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
  if (d.hit_point) out.hit_point = d.hit_point;
  if (d.parent) out.parent = d.parent;
  if (d.parent_content_px !== undefined) out.parent_content_px = d.parent_content_px;
  if (d.winning_css) out.winning_css = d.winning_css;
  return out;
}

export function formatCompactAuditJson(
  report: AuditReport,
  maxDefects = 12,
  maxChars = DEFAULT_MAX_CHARS
): string {
  const all = report.viewports.flatMap((v) => v.defects);
  const capped = groupDefects(all).slice(0, maxDefects);

  const build = (groups: DefectGroup[]): Record<string, unknown> => {
    const shown = groups.reduce((sum, g) => sum + g.count, 0);
    const payload: Record<string, unknown> = {
      url: report.url,
      durationMs: report.durationMs,
      totalDefects: report.totalDefects,
      defects: groups.map(toCompactDefect),
    };
    // Defects that are not represented by any entry (a merged entry represents `count` of them).
    if (all.length > shown) payload.truncated = all.length - shown;
    return payload;
  };

  const chosen: DefectGroup[] = [];
  for (const group of capped) {
    const serialized = JSON.stringify(build([...chosen, group]), null, 2);
    if (chosen.length > 0 && serialized.length > maxChars) {
      break;
    }
    chosen.push(group);
  }

  return JSON.stringify(build(chosen), null, 2);
}

export function formatTerminalAudit(report: AuditReport): string {
  const lines: string[] = [];
  const vpList = report.viewports.map((v) => v.vp).join(", ");
  lines.push(
    `boxcheck · ${report.url} (${vpList}) · ${report.durationMs}ms · ${report.totalDefects} defect(s)`
  );

  if (report.totalDefects === 0) {
    lines.push("  ✓ 0 layout regressions detected.");
    return lines.join("\n");
  }

  for (const vp of report.viewports) {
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
      if (d.hit_point) lines.push(`      Center tested at (${d.hit_point.join(", ")}) CSS px`);
      if (d.parent) {
        const width = d.parent_content_px === undefined ? "" : ` (${d.parent_content_px} px content width)`;
        lines.push(`      Parent to inspect: ${d.parent}${width}`);
      }
    }
  }

  return lines.join("\n");
}
