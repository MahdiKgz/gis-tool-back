import { difference, intersection, union, xor } from "polyclip-ts";
import proj4 from "proj4";

import { AppError } from "../middlewares/errorHandler";
import { inspectDrawing } from "./cadastral-analysis.service";
import { type Shape, parseDrawing } from "./cadastral-drawing.service";
import type { teamPreview } from "./cadastral-team.service";
import { type Config, type XY, gridArea, ring } from "./survey-config";

type Row = Awaited<ReturnType<typeof teamPreview>>[number];
type Ref = { userId: string; author: string; shapeId: string; revision: number };
type Problem = {
  code: string;
  refs: Ref[];
  value?: number;
  point?: XY;
  polygon?: XY[][];
  detail?: string;
};
type Lot = { ref: Ref; shape: Shape };
const multiArea = (m: XY[][][]) =>
  m.reduce((n, rings) => n + rings.reduce((s, r, i) => s + (i ? -1 : 1) * gridArea(r), 0), 0);
const plate = (text: string) =>
  text
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) & 15))
    .trim()
    .toLowerCase();
export function checkSurvey(records: Row[], config: Config, openNotes: number) {
  const lots: Lot[] = [];
  const problems: Problem[] = [];
  const totals: Record<string, number> = {};
  const flag = (p: Problem) => {
    totals[p.code] = (totals[p.code] ?? 0) + 1;
    if (problems.length < 1000) problems.push(p);
  };
  const zones = new Set<number>();
  let wrongCRS = false;
  const projection = proj4(
    "WGS84",
    `+proj=utm +zone=${config.zone} ${config.hemisphere === "S" ? "+south" : ""} +datum=WGS84 +units=m +no_defs`,
  );
  const validGrid = ([x, y]: XY) => {
    zones.add(Math.min(60, Math.floor((x + 180) / 6) + 1));
    return (
      y >= -80 &&
      y <= 84 &&
      Math.abs(x - (config.zone * 6 - 183)) <= 3.0000001 &&
      y < 0 === (config.hemisphere === "S")
    );
  };
  // Never project an out-of-zone feature, or use its area for certification.
  const validateGrid = (points: XY[], ref?: Ref) => {
    if (points.every(validGrid)) return;
    wrongCRS = true;
    flag({ code: "CRS", detail: [...zones].join(", "), refs: ref ? [ref] : [] });
  };
  const grid = (points: XY[]) => points.map((p) => projection.forward([...p]) as XY);
  if (config.boundary) validateGrid(config.boundary);
  for (const block of config.blocks) validateGrid(block.boundary);
  for (const row of records) {
    const { features } = parseDrawing(row);
    for (const shape of features) {
      const ref = {
        userId: row.authorId,
        author: row.authorName,
        shapeId: shape.id,
        revision: row.revision,
      };
      validateGrid(shape.vertices, ref);
      if (shape.kind === "parcel") lots.push({ shape, ref });
    }
  }
  const plates = new Map<string, Ref>();
  const polygons = lots.map(({ shape, ref }) => {
    const info = shape.info;
    const area = wrongCRS ? 0 : gridArea(grid(shape.vertices));
    const missing = ["main", "sub", "owner", "use", "deed"].filter(
      (k) => !info?.[k as keyof typeof info],
    );
    missing.push(...config.fields.filter((k) => !info?.extra[k]?.trim()));
    if (missing.length) flag({ code: "INCOMPLETE", refs: [ref], detail: missing.join("، ") });
    if (info?.main && info.sub) {
      const key = plate(info.main) + "/" + plate(info.sub);
      const other = plates.get(key);
      if (other) flag({ code: "DUPLICATE_PLATE", refs: [other, ref], detail: key });
      else plates.set(key, ref);
    }
    if (info?.deed && !wrongCRS && Math.abs(area - info.deed) > config.areaTolerance)
      flag({ code: "AREA", value: area - info.deed, refs: [ref] });
    return [ring(shape.vertices)];
  });
  if (!lots.length) flag({ code: "EMPTY", refs: [] });
  // One common cadastral parcel plane, even when contributors use different display layers.
  if (lots.length) {
    const { report } = inspectDrawing(
      lots.map(({ shape }, i) => ({ ...shape, id: String(i), layerId: "0" })),
      config.tolerance,
    );
    for (const issue of report.issues) {
      const first = lots[issue.featureIndex],
        second = issue.relatedFeatureIndex == null ? undefined : lots[issue.relatedFeatureIndex];
      if (!first) continue;
      const refs = second ? [first.ref, second.ref] : [first.ref];
      const d = issue.details;
      let code = issue.code;
      const p: Problem = { code, refs };
      if (code === "POLYGON_OVERLAP" && second) {
        const a = polygons[issue.featureIndex]!,
          b = polygons[issue.relatedFeatureIndex!]!;
        if (xor(a, b).length === 0) p.code = "DUPLICATE_GEOMETRY";
        const common = intersection(a, b);
        if (common.length) p.polygon = common[0]!;
        p.value = Number(d.overlapAreaM2);
      } else {
        const point = d.nearestPosition ?? d.vertexPosition ?? d.tipPosition ?? d.insertionPosition;
        if (Array.isArray(point)) p.point = point as XY;
        const length = d.distanceMeters ?? d.offsetMeters;
        if (typeof length === "number") p.value = length;
      }
      flag(p);
    }
  }
  const combined = polygons.length ? union(polygons[0]!, ...polygons.slice(1)) : [];
  function coverage(extent: XY[], source: XY[][][], report = false) {
    if (wrongCRS) return null;
    const boundary = [ring(extent)];
    const gaps = source.length ? difference(boundary, source) : [boundary];
    const projectArea = gridArea(grid(extent));
    if (wrongCRS || !Number.isFinite(projectArea) || !projectArea) return null;
    const uncovered = multiArea(gaps.map((p) => p.map(grid)));
    if (report) {
      for (const poly of gaps) {
        const value = multiArea([poly.map(grid)]);
        if (value > 0.0001) flag({ code: "UNCOVERED", value, polygon: poly, refs: [] });
      }
    }
    return Math.min(100, Math.max(0, 100 * (1 - uncovered / projectArea)));
  }
  const covered = config.boundary ? coverage(config.boundary, combined, true) : null;
  if (!config.boundary) flag({ code: "NO_BOUNDARY", refs: [] });
  else {
    const area = [ring(config.boundary)];
    polygons.forEach((p, i) => {
      const outside = difference(p, area);
      if (outside.length) flag({ code: "OUTSIDE", refs: [lots[i]!.ref], polygon: outside[0]! });
    });
  }
  const byUser = new Map<string, XY[][][]>();
  const blocks = config.blocks.map((b) => {
    const id = b.assignee;
    if (id && !byUser.has(id)) {
      const assigned = polygons.filter((_, i) => lots[i]!.ref.userId === id);
      byUser.set(id, assigned.length ? union(assigned[0]!, ...assigned.slice(1)) : []);
    }
    const value = coverage(b.boundary, id ? byUser.get(id)! : []);
    return { id: b.id, progress: value };
  });

  const unapproved = records
    .filter((r) => !r.mine && r.features.length && r.reviewStatus !== "approved")
    .map((r) => r.authorName);
  const pendingBlocks = config.blocks.filter(
    (b, i) => !b.assignee || b.state !== "approved" || (blocks[i]?.progress ?? 0) < config.coverage,
  ).length;
  const count = Object.values(totals).reduce((a, b) => a + b, 0);
  const ready =
    !!lots.length &&
    covered !== null &&
    covered >= config.coverage &&
    !unapproved.length &&
    !pendingBlocks &&
    !openNotes &&
    !wrongCRS &&
    count === (totals.UNCOVERED ?? 0);
  return {
    problems,
    totals,
    count,
    ready,
    covered,
    blocks,
    unapproved,
    pendingBlocks,
    openNotes,
    parcels: lots.length,
    revisions: records.map((r) => ({
      userId: r.authorId,
      revision: r.revision,
      reviewStatus: r.reviewStatus,
    })),
    checkedAt: new Date().toISOString(),
  };
}

export function inspectProject(rows: Row[], config: Config, notes: number) {
  try {
    return checkSurvey(rows, config, notes);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(
      422,
      "محاسبهٔ هندسه کامل نشد. مرزها و زون را بازبینی کنید.",
      "SURVEY_COMPUTE_FAILED",
    );
  }
}
