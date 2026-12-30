import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

import { drawingAttributes } from "./cadastral-attributes";

const columns = ["text", "date", "number", "boolean"].map((type) => ({
  id: randomUUID(),
  name: type,
  type,
}));
const [text, date, number, flag] = columns.map((c) => c.id) as [string, string, string, string];

test("typed drawing cells preserve empty, zero and false separately", () => {
  const cells = { [text]: "۰۰۱", [date]: "2024-02-29", [number]: 0, [flag]: false };
  const table = drawingAttributes(columns, true);
  assert.deepEqual(table.parse(cells), cells);
  assert.deepEqual(table.parse({}), {});
  assert.deepEqual(drawingAttributes([], true).columns, []);
  assert.equal(drawingAttributes(undefined, false).columns, undefined);
});

test("invalid definitions and unrelated or mistyped values cannot reach storage", () => {
  const table = drawingAttributes(columns, true);
  for (const value of [
    null,
    [],
    { unknown: "a" },
    { [text]: null },
    { [text]: "a".repeat(121) },
    { [number]: "2" },
    { [number]: Infinity },
    { [date]: "2025-02-29" },
    { [flag]: 0 },
  ])
    assert.throws(() => table.parse(value), /جدول/);
  for (const def of [
    { ...columns[0], name: "other" },
    { id: randomUUID(), name: " TEXT ", type: "number" },
    { id: randomUUID(), name: "[a]", type: "number" },
    { id: randomUUID(), name: "a", type: "code" },
  ])
    assert.throws(() => drawingAttributes([...columns, def], true), /جدول/);
  assert.throws(() => drawingAttributes(columns, false), /جدول/);
  assert.throws(() => drawingAttributes(undefined, true).parse({ [text]: "a" }), /جدول/);
});
