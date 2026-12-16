import area from "@turf/area";
import bbox from "@turf/bbox";
import { featureCollection, polygon } from "@turf/helpers";
import intersect from "@turf/intersect";
import { Position } from "./coordinates";

export const measurePolygonAreaM2 = (
  coordinates: Position[][],
): number | null => {
  try {
    const measured = area(polygon(coordinates as any));
    return Number.isFinite(measured) ? measured : null;
  } catch {
    return null;
  }
};

// Exact shared edges can yield tiny clipping artefacts. Use the same noise
// floor for polygon pairs and pairs of interior rings, independent of snap tolerance.
const FLOAT_EDGE_EPSILON_M2 = 1e-8;

export const measurePolygonIntersection = (
  first: ReturnType<typeof polygon>,
  second: ReturnType<typeof polygon>,
) => {
  const overlap = intersect(featureCollection([first, second]));
  if (!overlap) return null;
  const overlapAreaM2 = area(overlap);
  if (!Number.isFinite(overlapAreaM2) || overlapAreaM2 <= FLOAT_EDGE_EPSILON_M2) {
    return null;
  }
  return {
    overlapAreaM2,
    overlapBbox: bbox(overlap) as [number, number, number, number],
  };
};

export const polygonComponentPathKey = (
  featureIndex: number,
  geometryCollectionPath: number[],
  polygonPath: number[],
): string =>
  `${featureIndex}|${geometryCollectionPath.join(".")}|${polygonPath.join(
    ".",
  )}`;
