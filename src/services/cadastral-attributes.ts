import { z } from "zod";

import { AppError } from "../middlewares/errorHandler";

const attributeTypes = {
  text: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .refine((value) => !value.includes("\u0000")),
  number: z.number().finite(),
  date: z.iso.date(),
  boolean: z.boolean(),
};
const column = z
  .object({
    id: z.uuid(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[^\u0000-\u001f\[\]]+$/u),
    type: z.enum(["text", "number", "date", "boolean"]),
  })
  .strict();
const columnsSchema = z.array(column).max(20);
export type Attributes = Record<string, string | number | boolean>;
const invalid = () =>
  new AppError(400, "نام ستون یا مقدار جدول توصیفی معتبر نیست.", "INVALID_ATTRIBUTES");

// A column definition belongs to a drawing revision, including an empty drawing.
// Absent cells are null. Keep zero and false distinct from a missing value.
export function drawingAttributes(input: unknown, layered: boolean) {
  if (input !== undefined && !layered) throw invalid();
  const result = columnsSchema.optional().safeParse(input);
  if (!result.success) throw invalid();
  const columns = result.data;
  const types = new Map(columns?.map((c) => [c.id, c.type]));
  const names = new Set(columns?.map((c) => c.name.normalize("NFKC").toLowerCase()));
  if (columns && (types.size !== columns.length || names.size !== columns.length)) throw invalid();
  function parse(values: unknown): Attributes {
    if (!values || typeof values !== "object" || Array.isArray(values) || !columns) throw invalid();
    const cells: Attributes = {};
    for (const [key, value] of Object.entries(values)) {
      const type = types.get(key);
      if (!type) throw invalid();
      const cell = attributeTypes[type].safeParse(value);
      if (!cell.success) throw invalid();
      cells[key] = cell.data;
    }
    return cells;
  }
  return { columns, parse };
}
