import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppError } from "../middlewares/errorHandler";
import { saveAnalysis } from "./analysis-store.service";
import { analyzeGeoJson, type DryRunReport } from "./dry-run.service";
import { objectKey, objectStorageEnabled, putStoredFile, removeStoredFile } from "./object-storage.service";

type DrawingFeature = {
  id: string;
  layerId?: string;
  kind: "point" | "line" | "parcel";
  vertices: [number, number][];
};

const tolerance = 25;

export const inspectDrawing = (features: DrawingFeature[], teamTolerance?: number) => {
  if (!features.length)
    throw new AppError(409, "ترسیم خالی قابل تحلیل نیست.", "EMPTY_DRAWING");
  const collection = {
    type: "FeatureCollection" as const,
    features: features.map(({ id, layerId, kind, vertices }) => ({
      type: "Feature" as const,
      id,
      snapgisCadLayer: layerId ?? "0",
      properties: { id, kind },
      geometry:
        kind === "point"
          ? { type: "Point", coordinates: vertices[0]! }
          : kind === "parcel"
            ? { type: "Polygon", coordinates: [[...vertices, vertices[0]!]] }
            : { type: "LineString", coordinates: vertices },
    })),
  };
  return { collection, report: analyzeGeoJson(collection, { toleranceMillimeters: teamTolerance ?? tolerance, fileTopology: teamTolerance !== undefined }) };
};

// Each run gets a separate source and output, even for the same unsaved drawing.
export const storeDrawingAnalysis = async (
  ownerId: string,
  originalName: string,
  collection: ReturnType<typeof inspectDrawing>["collection"],
  report: DryRunReport,
) => {
  const id = randomUUID();
  const remote = objectStorageEnabled();
  const directory = remote
    ? await fs.mkdtemp(path.join(os.tmpdir(), "snapgis-drawing-analysis-"))
    : path.resolve("uploads/gis_files");
  const fileName = `drawing-${id}.geojson`;
  const localPath = path.join(directory, fileName);
  let filePath: string | undefined;
  try {
    await fs.mkdir(directory, { recursive: true });
    const data = JSON.stringify(collection);
    await fs.writeFile(localPath, data, { encoding: "utf8", flag: "wx" });
    filePath = remote
      ? await putStoredFile(objectKey(ownerId, id, "normalized", "drawing.geojson"), localPath, "application/geo+json")
      : localPath;
    return await saveAnalysis({
      ownerId, fileName, originalName, filePath, size: Buffer.byteLength(data), tolerance,
    }, report, undefined, ownerId, id);
  } catch (error) {
    if (filePath) await removeStoredFile(filePath).catch(() => undefined);
    throw error;
  } finally {
    if (remote) await fs.rm(directory, { recursive: true, force: true });
  }
};
