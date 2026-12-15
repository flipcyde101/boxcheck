import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isVisibleCandidate } from "../audit/detector.js";
import { checkId } from "../audit/diagnostics.js";
import type { CheckReference, CollectedPageSnapshot, LayoutDefect, VisualCheck, VisualManifest } from "../types.js";

export interface ImageOptions {
  directory: string;
  compare?: string;
  limit?: number;
}

const MAX_BYTES = 4 * 1024 * 1024;
const invalid = () => new Error("Invalid visual manifest. Use a complete Boxcheck v1 image directory with --compare.");

/** Read only the identity and status of a previous observation. Never follow paths from an artifact. */
export function prepareImages(opts: ImageOptions, viewports: string[]): CheckReference[] {
  if (new Set(viewports).size !== viewports.length) throw new Error("Use distinct viewports with --images.");
  const limit = opts.limit ?? 12;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("Image limit must be 1..100.");
  const prior: CheckReference[] = [];
  if (opts.compare) {
    const path = join(opts.compare, "manifest.json");
    let parsed: VisualManifest;
    try {
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > MAX_BYTES) throw invalid();
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch {
      throw invalid();
    }
    if (parsed?.version !== 1 || !Array.isArray(parsed.checks) || parsed.checks.length > 100) throw invalid();
    if (parsed.truncated) throw new Error("Incomplete comparison. Recapture with a larger --max-defects or fewer viewports.");
    if (parsed.checks.length > limit) throw new Error("Increase --max-defects to include all prior checks.");
    for (const check of parsed.checks) {
      if (!check || typeof check.el !== "string" || !check.el ||
          typeof check.vp !== "string" || !/^\d{3,4}x\d{3,4}$/.test(check.vp) ||
          !["click", "text"].includes(check.probe) || !["blocked", "clear", "unverified"].includes(check.status) ||
          check.id !== checkId(check.vp, check.el, check.probe) || prior.some((p) => p.id === check.id)) throw invalid();
      const { id, vp, el, probe, status } = check;
      prior.push({ id, vp, el, probe, status });
    }
  }
  mkdirSync(opts.directory, { recursive: true, mode: 0o700 });
  if (readdirSync(opts.directory).length) throw new Error("Choose a new or empty --images directory. Existing files are preserved.");
  return prior;
}

/** A vanished defect alone is never evidence that the center is clear. */
export function matchChecks(
  snapshot: CollectedPageSnapshot,
  defects: LayoutDefect[],
  prior: CheckReference[]
): VisualCheck[] {
  const vp = snapshot.viewport.label;
  const checks = new Map<string, VisualCheck>();
  for (const p of prior) {
    if (p.vp !== vp) continue;
    const ref = { id: p.id, vp, el: p.el, probe: p.probe, previous: p.status };
    const candidates = snapshot.elements.filter((el) => el.selector === p.el);
    const [el] = candidates;
    const test = el?.hitTest;
    if (candidates.length === 1 && isVisibleCandidate(el) && test?.probe === p.probe && test.onTarget) {
      checks.set(p.id, { ...ref, status: "clear", point: test.point, target: el.rect, hit: test.hit, file: `${p.id}.png` });
    } else {
      const reason = !el ? "target-missing" : candidates.length > 1 ? "ambiguous" : "no-confirmed-hit";
      checks.set(p.id, { ...ref, status: "unverified", reason });
    }
  }
  for (const { diagnostic: d, el } of defects) {
    if (!d || !el) continue;
    const existing = checks.get(d.id);
    if (existing?.status === "unverified" && existing.reason === "ambiguous") continue;
    checks.set(d.id, { ...d, el, vp, previous: existing?.previous, status: "blocked", file: `${d.id}.png` });
  }
  return [...checks.values()];
}

export function buildManifest(observed: VisualCheck[], prior: CheckReference[], limit = 12): VisualManifest {
  const current = new Map(observed.map((check) => [check.id, check]));
  const checks = prior.map((p): VisualCheck => {
    const match = current.get(p.id);
    current.delete(p.id);
    return match ?? { ...p, previous: p.status, status: "unverified", reason: "viewport-missing" };
  });
  checks.push(...current.values());
  const truncated = checks.length - limit;
  return { version: 1, checks: checks.slice(0, limit), ...(truncated > 0 && { truncated }) };
}

export async function writeImages(
  directory: string,
  manifest: VisualManifest,
  render: (check: Exclude<VisualCheck, { status: "unverified" }>) => Promise<Buffer>
): Promise<void> {
  const json = JSON.stringify(manifest, null, 2) + "\n";
  if (Buffer.byteLength(json) > MAX_BYTES) throw new Error("Visual manifest too large. Capture fewer viewports.");
  const options = { flag: "wx", mode: 0o600 };
  for (const check of manifest.checks) {
    if (check.status === "unverified") continue;
    const png = await render(check);
    writeFileSync(join(directory, check.file), png, options);
  }
  // Emit the manifest last so an interrupted render cannot be used as a complete baseline.
  writeFileSync(join(directory, "manifest.json"), json, options);
}
