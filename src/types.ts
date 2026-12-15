export interface ViewportSpec {
  width: number;
  height: number;
  label: string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Only the layout properties used to explain a hit. Keep "auto" distinct from zero. */
export interface HitNode {
  selector: string;
  box: Rect;
  css: {
    position: string;
    zIndex: string;
    pointerEvents: string;
    overflowX?: string;
    overflowY?: string;
    transformed?: boolean;
    isolation?: string;
    opacity?: number;
  };
}

export interface HitTest {
  probe: "click" | "text";
  point: Point;
  hit: string;
  onTarget: boolean;
  inStack?: boolean;
  blocker?: HitNode;
  parent?: HitNode;
  clip?: HitNode;
}

export interface OcclusionDiagnostic {
  id: string;
  probe: HitTest["probe"];
  point: Point;
  target: Rect;
  blocker: HitNode;
  parent?: HitNode;
  clip?: HitNode;
  in_stack?: boolean;
  constraint?: {
    source: "blocker" | "parent" | "clip";
    property: string;
    value: string;
  };
  hint: string;
}

export interface CheckReference {
  id: string;
  vp: string;
  el: string;
  probe: HitTest["probe"];
  status: "blocked" | "clear" | "unverified";
}

export type VisualCheck = CheckReference & { previous?: CheckReference["status"] } & (
  | (OcclusionDiagnostic & { status: "blocked"; file: string })
  | { status: "clear"; target: Rect; point: Point; hit: string; file: string }
  | { status: "unverified"; reason: "viewport-missing" | "target-missing" | "ambiguous" | "no-confirmed-hit" }
);

export interface VisualManifest {
  version: 1;
  checks: VisualCheck[];
  truncated?: number;
}

export interface CollectedElement {
  id: number;
  parentId: number | null;
  ancestorIds: number[];
  selector: string;
  tag: string;
  role: string | null;
  text: string;
  interactive: boolean;
  hasDirectText: boolean;
  rect: Rect;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
  overflowX: string;
  overflowY: string;
  textOverflow: string;
  whiteSpace: string;
  position: string;
  pointerEvents: string;
  ariaHidden: boolean;
  visibility: string;
  opacity: number;
  zIndex: number;
  occludedBySelector: string | null;
  occludedById: number | null;
  hitTest?: HitTest;
  /** Readable, non-interactive text only: the fixed or sticky layer painted over its centre point. */
  coveredBySelector?: string | null;
  coveredById?: number | null;
  /** True when scrolling the page (or a scroll container) can move the text out from under that layer. */
  coveredCanScrollClear?: boolean;
  insideHorizontalScroll?: boolean;
  clippedOut?: boolean;
  inert?: boolean;
  lineClamp?: boolean;
}

export interface CollectedPageSnapshot {
  url: string;
  viewport: ViewportSpec;
  documentScrollWidth: number;
  documentClientWidth: number;
  elements: CollectedElement[];
}

export type DefectKind =
  | "OVERLAP"
  | "H_OVERFLOW"
  | "TEXT_CLIPPED"
  | "OFF_SCREEN"
  | "OCCLUDED";

export interface LayoutDefect {
  kind: DefectKind;
  vp: string;
  el?: string;
  a?: string;
  b?: string;
  area_px?: number;
  overflow_px?: number;
  clipped_px?: number;
  occluded_by?: string;
  box?: Rect;
  box_b?: Rect;
  winning_css?: string;
  diagnostic?: OcclusionDiagnostic;
}

export interface ViewportAuditResult {
  vp: string;
  width: number;
  height: number;
  defects: LayoutDefect[];
  screenshotBase64?: string;
  elementCount: number;
  durationMs: number;
}

export interface AuditReport {
  url: string;
  timestamp: string;
  durationMs: number;
  totalDefects: number;
  viewports: ViewportAuditResult[];
  visual?: VisualManifest;
}

export interface BaselineElement {
  selector: string;
  rect: Rect;
}

export interface BaselineViewport {
  vp: string;
  width: number;
  height: number;
  elements: BaselineElement[];
}

export interface BaselineSnapshot {
  url: string;
  createdAt: string;
  viewports: BaselineViewport[];
}

export type GeometryChangeKind = "SHIFTED" | "RESIZED" | "MISSING" | "ADDED";

export interface GeometryDiffItem {
  kind: GeometryChangeKind;
  vp: string;
  el: string;
  dx?: number;
  dy?: number;
  dw?: number;
  dh?: number;
  prev?: Rect;
  curr?: Rect;
}

export interface BaselineDiffReport {
  url: string;
  thresholdPx: number;
  totalChanges: number;
  unmatchedViewports: string[];
  changes: GeometryDiffItem[];
  truncated?: number;
}
