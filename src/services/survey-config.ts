import { polygon } from "@turf/helpers";
import kinks from "@turf/kinks";
import { difference, intersection } from "polyclip-ts";
import { z } from "zod";

import { AppError } from "../middlewares/errorHandler";

const label = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\u0000-\u001f]+$/)
  .refine((k) => !["constructor", "__proto__", "prototype"].includes(k));
const short = z.string().trim().max(120);
const infoSchema = z
  .object({
    main: short,
    sub: short,
    owner: short,
    use: short,
    deed: z.number().positive().max(1e12).nullable(),
    extra: z.record(label, short).refine((x) => Object.keys(x).length <= 20),
  })
  .strict();
export type ParcelInfo = z.infer<typeof infoSchema>;
export const invalidProject = () =>
  new AppError(400, "اطلاعات پروژه، محدوده یا مشخصات قطعه معتبر نیست.", "INVALID_SURVEY");
export function validated<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw invalidProject();
  return result.data;
}
export const parseParcelInfo = (v: unknown) => validated(infoSchema, v);
export type XY = [number, number];
export const ring = (points: XY[]) => [...points, points[0]!];
const boundary = z
  .array(z.tuple([z.number().min(-180).max(180), z.number().min(-80).max(84)]))
  .min(3)
  .max(1000)
  .refine((points) => {
    if (points.length < 3 || new Set(points.map((point) => point.join(","))).size !== points.length)
      return false;
    const closed = ring(points);
    return !kinks(polygon([closed])).features.length && Math.abs(gridArea(points)) > 1e-16;
  });
export function gridArea(points: XY[]) {
  const [x, y] = points[0]!;
  return Math.abs(
    points.reduce((sum, [a, b], i) => {
      const [c, d] = points[(i + 1) % points.length]!;
      return sum + (a - x) * (d - y) - (c - x) * (b - y);
    }, 0) / 2,
  );
}
const blockSchema = z
  .object({
    id: z.uuid(),
    name: label,
    boundary,
    assignee: z.uuid().nullable(),
    state: z.enum(["drawing", "ready", "returned", "approved"]),
  })
  .strict();
const configSchema = z
  .object({
    name: z.string().trim().min(1).max(150),
    boundary: boundary.nullable(),
    zone: z.number().int().min(1).max(60),
    hemisphere: z.enum(["N", "S"]),
    tolerance: z.number().int().min(1).max(50),
    areaTolerance: z.number().min(0).max(1e8),
    coverage: z.number().min(0).max(100),
    fields: z.array(label).max(20),
    blocks: z.array(blockSchema).max(60),
  })
  .strict();
export type Config = z.infer<typeof configSchema>;
export function parseConfig(value: unknown, users: Set<string>) {
  const config = validated(configSchema, value);
  const { blocks, boundary: extent, fields } = config;
  if (
    fields.some((key) =>
      [
        "id",
        "main",
        "sub",
        "deed",
        "use",
        "owner",
        "شناسه",
        "پلاک اصلی",
        "پلاک فرعی",
        "مالک",
        "کاربری",
        "مساحت سند",
      ].includes(key),
    ) ||
    new Set(fields).size !== fields.length ||
    new Set(blocks.map((b) => b.id)).size !== blocks.length ||
    new Set(blocks.map((b) => b.name)).size !== blocks.length ||
    blocks.reduce((n, b) => n + b.boundary.length, 0) > 8000
  )
    throw invalidProject();
  if (blocks.length && !extent)
    throw new AppError(400, "ابتدا مرز پروژه را مشخص کنید.", "MISSING_EXTENT");
  const used: XY[][][] = [];
  for (const block of blocks) {
    if (block.assignee && !users.has(block.assignee)) throw invalidProject();
    if (!block.assignee && block.state !== "drawing") throw invalidProject();
    const poly = [ring(block.boundary)];
    if (difference(poly, [ring(extent!)]).length)
      throw new AppError(400, "بلوک باید داخل محدودهٔ پروژه باشد.", "BLOCK_OUTSIDE");
    if (used.some((previous) => intersection(previous, poly).length))
      throw new AppError(400, "بلوک‌ها نباید هم‌پوشانی داشته باشند.", "BLOCK_OVERLAP");
    used.push(poly);
  }
  return config;
}
