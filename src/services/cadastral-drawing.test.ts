import assert from "node:assert/strict";
import test from "node:test";
import { parseDrawing } from "./cadastral-drawing.service";

const line = { id: "line-1", kind: "line", vertices: [[51, 35], [52, 35]] };
const parcel = { id: "parcel-1", kind: "parcel", vertices: [[51, 35], [52, 35], [52, 36], [51, 36]] };
const point = { id: "point-1", kind: "point", vertices: [[51.5, 35.5]] };

test("validates cadastral drawing revisions and normalizes the persisted payload", () => {
  assert.deepEqual(parseDrawing({ revision: 0, features: [{ ...line, ignored: "value" }, parcel, point] }), {
    revision: 0, features: [line, parcel, point],
  });
  assert.deepEqual(parseDrawing({ revision: 3, features: [] }), { revision: 3, features: [] });
  assert.throws(() => parseDrawing({ revision: -1, features: [] }), { code: "INVALID_DRAWING" });
  assert.throws(() => parseDrawing({ revision: 0, features: [line, line] }), { code: "INVALID_DRAWING" });
  assert.throws(
    () => parseDrawing({ revision: 0, features: [{ ...point, vertices: [[51, 35], [52, 36]] }] }),
    { code: "INVALID_DRAWING" },
  );
});

test("rejects out-of-range coordinates, repeated vertices, collinear rings and crossed parcels", () => {
  for (const vertices of [
    [[181, 35], [52, 35], [52, 36]],
    [[51, 35], [52, 35], [52, 36], [51, 35]],
    [[51, 35], [52, 35], [53, 35]],
    [[51, 35], [52, 36], [51, 36], [53, 35]],
  ]) {
    assert.throws(() => parseDrawing({ revision: 1, features: [{ ...parcel, vertices }] }), { code: "INVALID_DRAWING" });
  }
});

const boundaryNote = {
  key: "39N:50000000000,390000000000:50001000000,390000000000",
  direction: "N", neighbor: "معبر", basis: "unknown",
};

test("only parcels accept bounded, unique manual boundary annotations, never supplied lengths", () => {
  const parse = (boundaryNotes: unknown) =>
    parseDrawing({revision: 0,features:[{...parcel,boundaryNotes}]}).features[0];
  assert.deepEqual(parse([{...boundaryNote,neighbor:"  معبر "}])?.boundaryNotes, [boundaryNote]);
  assert.deepEqual(parse([]),parcel);
  for (const invalid of [
    null, [boundaryNote,boundaryNote], [{...boundaryNote,key:"39N:1,1:1,1"}],
    [{...boundaryNote,key:"edge-1"}], [{...boundaryNote,direction:"NW"}],
    [{...boundaryNote,length:4}], [{...boundaryNote,neighbor:" "}],
    [{...boundaryNote,neighbor:"x".repeat(121)}], Array(8001).fill(boundaryNote),
  ]) assert.throws(() => parse(invalid), {code:"INVALID_BOUNDARY_NOTES"});
  for (const feature of [point,line]) assert.throws(()=>parseDrawing({
    revision: 0,features:[{...feature,boundaryNotes:[boundaryNote]}],
  }),{code:"INVALID_DRAWING"});
});

const base = { id: "0", name: "0", color: "#0ea5e9", width: 3, lineType: "solid" };
const roads = { id: "a", name: "معابر", color: "#f00aaa", width: 1.5, lineType: "dash-dot" };
const layered = {
  revision: 1, layers: [base, roads], activeLayerId: roads.id,
  features: [parcel, { ...line, layerId: roads.id }],
};

test("keeps layers, including empty layers, and normalizes layer names", () => {
  assert.deepEqual(parseDrawing(layered), layered);
  assert.deepEqual(parseDrawing({ ...layered, features: [], layers: [base, { ...roads, name: " معابر " }] }),
    { ...layered, features: [] });
});

test("rejects duplicate names, ids, invalid styles and unknown layer references", () => {
  for (const patch of [
    { layers: [] }, { layers: [roads] }, { activeLayerId: "unknown" },
    { features: [{ ...line, layerId: "unknown" }] },
    ...[{ id: "0" }, { name: " 0 " }, { name: " " }, { width: -1 }, { width: NaN },
      { lineType: "weird" }, { color: "red" }].map((change) => ({ layers: [base, { ...roads, ...change }] })),
  ]) {
    assert.throws(() => parseDrawing({ ...layered, ...patch }), { code: "INVALID_DRAWING_LAYERS" });
  }
});
