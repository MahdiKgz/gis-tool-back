import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { type Config, type XY, parseConfig, parseParcelInfo } from "./survey-config";
import { checkSurvey } from "./survey-quality";

const box = (w: number, e: number): XY[] => [
  [w, 35],
  [e, 35],
  [e, 35.001],
  [w, 35.001],
];
const config: Config = {
  name: "A",
  zone: 39,
  hemisphere: "N",
  fields: [],
  boundary: box(51, 51.002),
  blocks: [],
  coverage: 100,
  tolerance: 25,
  areaTolerance: 0.1,
};
const row = (i: number, west: number, east: number) => ({
  authorId: "user" + i,
  authorName: "Worker " + i,
  revision: 1,
  mine: false,
  reviewStatus: "approved" as const,
  features: [{ id: "same", kind: "parcel", vertices: box(west, east) }],
});
test("clips coverage to the project, counts overlapping parcels only once, and attributes both owners", () => {
  const q = checkSurvey([row(1, 51, 51.001), row(2, 51.0005, 51.0015)], config, 0);
  assert.ok(q.covered && Math.abs(q.covered - 75) < 0.001);
  const issue = q.problems.find((i) => i.code === "POLYGON_OVERLAP");
  assert.deepEqual(
    issue?.refs.map((r) => r.userId),
    ["user1", "user2"],
  );
  assert.ok(issue?.polygon?.length);
  assert.equal(q.totals.UNCOVERED, 1);
  assert.equal(q.ready, false);
});
test("detects duplicate geometry, not just the same feature id, and never certifies an incorrect zone", () => {
  const a = row(1, 51, 51.002);
  const q = checkSurvey([a, row(2, 51, 51.002)], config, 0);
  assert.equal(q.totals.DUPLICATE_GEOMETRY, 1);
  assert.equal(q.covered, 100);
  const other = checkSurvey([a], { ...config, zone: 38 }, 0);
  assert.ok(other.totals.CRS);
  assert.equal(other.covered, null);
  assert.equal(other.ready, false);
});
test("a shared edge is not an overlap; block assignment and parcel fields are validated", () => {
  const user = randomUUID(),
    block = {
      id: randomUUID(),
      name: "بلوک",
      assignee: user,
      boundary: box(51, 51.001),
      state: "drawing",
    };
  const data = { ...config, blocks: [block] };
  assert.deepEqual(parseConfig(data, new Set([user])), data);
  assert.throws(() => parseConfig(data, new Set()));
  assert.throws(
    () =>
      parseConfig(
        { ...data, blocks: [block, { ...block, name: "دو", id: randomUUID() }] },
        new Set([user]),
      ),
    { code: "BLOCK_OVERLAP" },
  );
  assert.throws(() => parseParcelInfo({ main: "A", deed: -1 }));
  const q = checkSurvey([row(1, 51, 51.001), row(2, 51.001, 51.002)], config, 0);
  assert.equal(q.totals.POLYGON_OVERLAP, undefined);
  assert.equal(q.covered, 100);
});

test("delivery requires complete fields, assigned coverage, approval and no unresolved notes", () => {
  const info = {
    main: "۴۵",
    sub: "۱",
    owner: "مشخص",
    use: "مسکونی",
    deed: 20247,
    extra: { بخش: "۴" },
  };
  const lot = (i: number, w: number, e: number) => {
    const rec = row(i, w, e);
    return { ...rec, features: rec.features.map((s) => ({ ...s, info })) };
  };
  const ready = lot(1, 51, 51.002);
  const cfg: Config = {
    ...config,
    fields: ["بخش"],
    areaTolerance: 20,
    blocks: [
      {
        id: randomUUID(),
        state: "approved",
        assignee: ready.authorId,
        name: "الف",
        boundary: config.boundary!,
      },
    ],
  };
  const ok = checkSurvey([ready], cfg, 0);
  assert.equal(ok.ready, true, JSON.stringify(ok.totals));
  assert.equal(ok.blocks[0]?.progress, 100);
  assert.equal(checkSurvey([ready], cfg, 1).ready, false);
  assert.equal(checkSurvey([{ ...ready, reviewStatus: "pending" }], cfg, 0).ready, false);
  assert.equal(checkSurvey([ready], { ...cfg, fields: ["نوع"] }, 0).totals.INCOMPLETE, 1);
  assert.equal(checkSurvey([ready], { ...cfg, areaTolerance: 0 }, 0).totals.AREA, 1);
  assert.equal(checkSurvey([lot(2, 51, 51.002)], cfg, 0).pendingBlocks, 1);
  const adjacent = lot(2, 51.001, 51.002);
  adjacent.features[0]!.info = { ...info, main: "45", sub: "1" };
  assert.equal(checkSurvey([lot(1, 51, 51.001), adjacent], cfg, 0).totals.DUPLICATE_PLATE, 1);
});
test("wrong projection is attributed to its feature even if the incompatible object is a point", () => {
  const a = row(1, 51, 51.002);
  const wrong = {
    ...row(2, 51, 51.002),
    features: [{ id: "point", kind: "point", vertices: [[139, 35]] }],
  };
  const result = checkSurvey([a, wrong], config, 0);
  assert.equal(result.covered, null);
  assert.equal(result.problems.find((p) => p.code === "CRS")?.refs[0]?.userId, wrong.authorId);
  assert.equal(result.ready, false);
});

test("shared boundary diagnostics link each side to the correct author across display layers", () => {
  const left = row(1, 51, 51.001);
  const right = row(2, 51.001, 51.002);
  right.features[0]!.vertices.push([51.001, 35.0005]);
  const layer = { id: "0", name: "0", color: "#123456", width: 1, lineType: "solid" };
  const other = { id: "other", name: "other", color: "#654321", width: 2, lineType: "solid" };
  const document = {
    ...right,
    activeLayerId: "other",
    layers: [layer, other],
    features: right.features.map((f) => ({ ...f, layerId: "other" })),
  };
  const q = checkSurvey([left, document], config, 0);
  const mismatch = q.problems.find((p) => p.code === "NEIGHBOR_VERTEX_MISMATCH");
  assert.deepEqual(mismatch?.point, [51.001, 35.0005]);
  assert.deepEqual(new Set(mismatch?.refs.map((ref) => ref.userId)), new Set(["user1", "user2"]));
  const gap = checkSurvey([left, row(2, 51.0010002, 51.002)], config, 0)
    .problems.find((p) => p.code === "POLYGON_GAP");
  assert.equal(gap?.refs.length, 2);
  assert.ok(gap?.value && gap.value > 0.018 && gap.value < 0.019);
});
