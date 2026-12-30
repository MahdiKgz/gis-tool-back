import type { Prisma } from "@prisma/client";
import { AppError } from "../middlewares/errorHandler";

type DrawingLayer = {
  id: string;
  name: string;
  color: string;
  width: number;
  shared?: true;
  lineType: "solid" | "dashed" | "dotted" | "dash-dot";
};

const invalid = () => new AppError(400, "مشخصات لایه‌های ترسیم معتبر نیست.", "INVALID_DRAWING_LAYERS");

export function parseLayers(input: unknown, activeLayerId: unknown) {
  if (input === undefined && activeLayerId === undefined) return undefined;
  // A personal drawing may reference one additional layer per feature and one active layer.
  if (!Array.isArray(input) || !input.length || input.length > 601) throw invalid();
  let owned = 0;
  const ids = new Set<string>();
  const names = new Set<string>();
  const layers: DrawingLayer[] = input.map((item: unknown) => {
    const { id, name, color, width, lineType, shared } = (item ?? {}) as Partial<DrawingLayer>;
    if (typeof id !== "string" || !/^[a-z\d-]{1,64}$/i.test(id) || ids.has(id) ||
        typeof name !== "string" || !name.trim() || name.length > 64 ||
        /[\u0000-\u001f]/.test(name) || names.has(name.trim().toLowerCase()) ||
        typeof color !== "string" || !/^#[a-f\d]{6}$/i.test(color) ||
        typeof width !== "number" || !Number.isFinite(width) || width < 0.5 || width > 12 ||
        !lineType || !["solid", "dashed", "dotted", "dash-dot"].includes(lineType))
      throw invalid();
    if (shared !== undefined && (shared !== true || id === "0")) throw invalid();
    if (!shared && ++owned > 100) throw invalid();
    ids.add(id);
    names.add(name.trim().toLowerCase());
    return { id, name: name.trim(), color, width, lineType, ...(shared && { shared }) };
  });
  if (!ids.has("0") || typeof activeLayerId !== "string" || !ids.has(activeLayerId)) throw invalid();
  return { layers, activeLayerId, ids };
}

// Older revisions store a bare array. Layered revisions keep the whole document
// in the same JSONB value so empty layers and geometry share one revision check.
export function readDrawingData(value: Prisma.JsonValue) {
  if (Array.isArray(value)) return { features: value };
  if (!value || typeof value !== "object" || !Array.isArray(value.features) ||
      !Array.isArray(value.layers) || typeof value.activeLayerId !== "string") throw invalid();
  return {
    features: value.features, layers: value.layers, activeLayerId: value.activeLayerId,
    ...(Array.isArray(value.columns) && { columns: value.columns }),
  };
}

export function parseLayerId(value: unknown, ids?: Set<string>) {
  if (value === undefined) return {};
  if (typeof value !== "string" || !ids?.has(value)) throw invalid();
  return { layerId: value };
}
