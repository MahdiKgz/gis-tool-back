import assert from "node:assert/strict";
import test from "node:test";
import { inspectDrawing } from "./cadastral-analysis.service";

const parcel = {
  id: "lot", kind: "parcel" as const,
  vertices: [[51, 35], [51.001, 35], [51.001, 35.001], [51, 35.001]] as [number, number][],
};

test("draft inspection uses the original vertex order and identifies a repairable ring", () => {
  assert.throws(() => inspectDrawing([]), { code: "EMPTY_DRAWING" });
  assert.equal(inspectDrawing([parcel]).report.summary.issuesFound, 0);
  const { report } = inspectDrawing([{ ...parcel, vertices: [...parcel.vertices].reverse() }]);
  assert.equal(report.summary.autoRepairableIssues, 1);
  assert.equal(report.issueGroups[0]?.code, "INCORRECT_RING_ORIENTATION");
  assert.deepEqual(report.issueGroups[0]?.affectedFeatureIndexes, [0]);
});

test("overlapping parcels are compared only within the same drawing layer", () => {
  const other = { ...parcel, id: "second", vertices: parcel.vertices.map(([x,y]): [number,number] => [x + 0.0005,y]) };
  assert.ok(inspectDrawing([parcel,other]).report.issueGroups.some(group => group.code === "POLYGON_OVERLAP"));
  assert.equal(inspectDrawing([parcel,{...other,layerId:"buildings"}]).report.summary.issuesFound, 0);
});
