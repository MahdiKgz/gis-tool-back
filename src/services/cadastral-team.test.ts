import assert from "node:assert/strict";
import test from "node:test";

import { parseLayers } from "./cadastral-layers";

const base = { id: "0", name: "0", color: "#0ea5e9", width: 3, lineType: "solid" };
test("shared layer snapshots round trip without exhausting the 100 local definitions", () => {
  const local = Array.from({ length: 100 }, (_, i) => ({
    ...base,
    id: String(i),
    name: String(i),
  }));
  const linked = { ...base, id: "roads", name: "معابر", shared: true };
  const layers = [...local, linked];
  assert.deepEqual(parseLayers(layers, linked.id)?.layers, layers);
  for (const bad of [
    [...local, { ...linked, shared: undefined }],
    [{ ...base, shared: true }],
    [base, { ...linked, shared: "true" }],
  ]) {
    assert.throws(() => parseLayers(bad, "0"), { code: "INVALID_DRAWING_LAYERS" });
  }
});
