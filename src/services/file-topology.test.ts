import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import area from "@turf/area";
import { lineString } from "@turf/helpers";
import { processInvalidHoles } from "../processing/invalid-holes";
import { processNeighborConsistency } from "../processing/neighbor-consistency";
import { subtractSharedPolygonAreas } from "../processing/overlaps/repair";
import { analyzeGeoJson } from "./dry-run.service";

const polygon = (coordinates: number[][][], properties = {}) =>
  ({ type: "Feature", geometry: { type: "Polygon", coordinates }, properties });
const featureCollection = <T>(features: T[]) => ({ type: "FeatureCollection", features });
const inspect = (data: unknown) =>
  analyzeGeoJson(data, { toleranceMillimeters: 25, fileTopology: true });
const check = { checkSharedEdges: true };
const rect = (x: number, y: number, w: number, h: number) =>
  [[x,y], [w,y], [w,h], [x,h], [x,y]];

test("one missing T-node on a shared edge: lossless, idempotent and file-only", () => {
  const input = JSON.parse(readFileSync("src/test-data/geojson/file-boundary-coincidence.geojson", "utf8"));
  const before = JSON.stringify(input);
  assert.equal(analyzeGeoJson(input, { toleranceMillimeters: 25 }).summary.issuesFound, 0);
  const report = inspect(input);
  assert.deepEqual(report.issues.map(i => i.code), ["NEIGHBOR_VERTEX_MISMATCH"]);
  assert.equal(report.issues[0]?.disposition, "AutoRepairAvailable");
  const result = processNeighborConsistency(input, check, true);
  assert.equal(result.report.verticesInserted, 1);
  assert.deepEqual(result.geojson.features[0].geometry.coordinates[0][2], [51.001, 35.001]);
  assert.equal(area(result.geojson), area(input));
  assert.equal(JSON.stringify(input), before);
  assert.equal(inspect(result.geojson).summary.issuesFound, 0);
  assert.equal(processNeighborConsistency(result.geojson, check, true).report.verticesInserted, 0);
});

test("point contact, same-side edges and different drawing layers do not establish adjacency", () => {
  const west = polygon([rect(0,0,1,2)]);
  const east = polygon([rect(1,0,2,1)], { Layer: "Layer", layerId: "east" });
  for (const other of [polygon([[[1,1],[2,0],[2,2],[1,1]]]), polygon([rect(0.5,0,1,1)]), east]) {
    const data = featureCollection([west, other]);
    assert.equal(processNeighborConsistency(data, check).report.mismatchesFound, 0);
  }
});

test("an island sharing two edges of a hole inserts both nodes on the correct inner ring", () => {
  const data = featureCollection([
    polygon([rect(0,0,4,4), rect(1,1,3,3).reverse()]),
    polygon([rect(1,1,2,2).reverse()]),
  ]);
  const result = processNeighborConsistency(data, check, true);
  assert.equal(result.report.verticesInserted, 2);
  assert.equal(result.geojson.features[0]!.geometry.coordinates[1]!.length, 7);
  assert.equal(processNeighborConsistency(result.geojson, check).report.mismatchesFound, 0);
});

test("an offset shared edge and multiple possible targets must stay manual", () => {
  for (const targets of [[polygon([rect(0,0,1 + 5e-10,2)])],
    [polygon([rect(0,0,1,2)]), polygon([rect(-1,0,1,2)])]]) {
    const data = featureCollection([polygon([rect(1,0,2,1)]), ...targets]);
    const result = processNeighborConsistency(data, check, true);
    assert.ok(result.report.mismatchesFound > 0);
    assert.equal(result.report.verticesInserted, 0);
    assert.deepEqual(result.geojson, data);
  }
});

test("the specified tolerance is an upper bound for automatic gap closure", () => {
  for (const gap of [1e-7, 3e-7, 1e-5]) {
    const data = featureCollection([polygon([rect(0,0,.001,.001)]), polygon([rect(.001+gap,0,.002,.001)])]);
    assert.equal(inspect(data).issues.find(i => i.code === "POLYGON_GAP")?.disposition,
      gap === 1e-7 ? "AutoRepairAvailable" : "ManualReview");
  }
});

test("competing endpoints remain manual for both extension and trimming", () => {
  for (const direction of [1, -1]) {
    const target = (n: number) => {
      const x = .001 + direction * n * 1e-7;
      return lineString([[x,-n],[x,n]]);
    };
    const source = lineString([[0,0],[.001,0]]);
    const issue = (...targets: ReturnType<typeof lineString>[]) =>
      inspect(featureCollection([source, ...targets])).issues.find(i => i.featureIndex === 0 &&
        i.code === (direction === 1 ? "LINE_UNDERSHOOT" : "LINE_OVERSHOOT"));
    assert.equal(issue(target(1), target(2))?.disposition, "ManualReview");
    assert.equal(issue(target(1))?.disposition, "AutoRepairAvailable");
  }
});

test("a short extension and a short overrun competing for the same endpoint require review", () => {
  const lines = featureCollection([
    lineString([[0, 0], [.001, 0]]),
    lineString([[.0009999, -1], [.0009999, 1]]),
    lineString([[.0010001, -1], [.0010001, 1]]),
  ]);
  assert.equal(inspect(lines).issues.find(i => i.code === "LINE_OVERSHOOT")?.disposition, "ManualReview");
});

test("parallel lines do not pull connected endpoints sideways", () => {
  const lines = featureCollection([lineString([[0,0],[.001,0]]), lineString([[0,1e-7],[.001,1e-7]])]);
  assert.equal(inspect(lines).issues.some(i => i.code === "LINE_UNDERSHOOT"), false);
});

test("ownership of an overlap is manual and neither parcel is deleted", () => {
  const input = featureCollection([polygon([rect(0,0,1,1)]), polygon([rect(.25,.25,.5,.5)])]);
  assert.equal(inspect(input).issues.find(i => i.code === "POLYGON_OVERLAP")?.disposition, "ManualReview");
  assert.deepEqual(subtractSharedPolygonAreas(input.features, true).features, input.features);
});

test("P-10 courtyard overlap survives repair and dry-run exposes the two ring locations", () => {
  const input = JSON.parse(readFileSync("src/test-data/geojson/geo-005-overlapping-holes.geojson", "utf8"));
  const original = structuredClone(input);
  const result = processInvalidHoles(input);
  assert.equal(result.report.invalidHolesFound, 2);
  assert.equal(result.report.overlappingHolePairs, 1);
  assert.equal(result.report.holesRemoved, 0);
  assert.deepEqual(result.report.unresolvedFeatureIndexes, [0]);
  assert.deepEqual(result.geojson, original);
  for (const data of [input, result.geojson]) {
    const report = inspect(data);
    assert.equal(report.issues.length, 1);
    const issue = report.issues[0]!;
    assert.equal(issue.featureId, "P-10");
    assert.equal(issue.code, "OVERLAPPING_HOLES");
    assert.equal(issue.disposition, "ManualReview");
    assert.deepEqual(issue.location.coordinatePath, [1]);
    assert.deepEqual(issue.location.relatedCoordinatePath, [2]);
    assert.equal(issue.relatedFeatureIndex, null);
    assert.ok(Math.abs(Number(issue.details.overlapAreaM2) - 30) < 0.05);
    assert.equal(report.summary.autoRepairableIssues, 0);
  }
  assert.deepEqual(input, original);
});

test("both ring locations include their parent paths in a nested MultiPolygon", () => {
  const block = [rect(0,0,10,10), rect(1,1,6,6).reverse(), rect(5,5,9,9).reverse()];
  const input = featureCollection([{
    type: "Feature",
    properties: {},
    geometry: {
      type: "GeometryCollection",
      geometries: [{
        type: "MultiPolygon",
        coordinates: [[rect(11,11,12,12)], block],
      }],
    },
  }]);
  const issue = inspect(input).issues.find(i => i.code === "OVERLAPPING_HOLES");
  assert.ok(issue);
  assert.deepEqual(issue.location, {
    geometryCollectionPath: [0],
    relatedGeometryCollectionPath: [0],
    polygonPath: [1],
    relatedPolygonPath: [1],
    coordinatePath: [1, 1],
    relatedCoordinatePath: [1, 2],
  });
});
