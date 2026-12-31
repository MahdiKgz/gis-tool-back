import { z } from "zod";

import { AppError } from "../middlewares/errorHandler";

// Anchor notes to projected endpoints (10 µm units), not to a mutable edge index.
// Only expert annotations travel with the drawing. All lengths are derived.
const field = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\u0000-\u001f\u007f]+$/u);
const annotation = z
  .object({
    key: z.string().regex(/^(?:[1-9]|[1-5]\d|60)[NS](?::\d{1,12},\d{1,13}){2}$/),
    direction: z.enum(["N", "E", "S", "W"]),
    neighbor: field.max(120),
    basis: field.max(320),
  })
  .strict();
export type BoundaryNote = z.infer<typeof annotation>;
export const maxBoundaryNotes = 8000;

export function parseBoundaryNotes(input: unknown, remaining: number) {
  const invalid = () =>
    new AppError(400, "یادداشت حدود اربعه نامعتبر یا تکراری است.", "INVALID_BOUNDARY_NOTES");
  if (!Array.isArray(input) || input.length > remaining) throw invalid();
  const parsed = z.array(annotation).safeParse(input);
  if (!parsed.success) throw invalid();
  const keys = new Set<string>();
  for (const { key } of parsed.data) {
    const [, from, to] = key.split(":");
    if (keys.has(key) || from === to) throw invalid();
    keys.add(key);
  }
  return parsed.data;
}
