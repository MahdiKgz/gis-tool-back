import { calculateRingOrientation } from "../ring-orientation/orientation";
import RBush from "rbush";
import { cadLayer } from "../shared/cad-layer";
import { Position } from "../shared/coordinates";
import { getFeatureId } from "../shared/feature-id";
import { FeatureCollectionLike } from "../shared/geojson";
import { visitPolygonComponents } from "../shared/polygon-components";
import {
  closestPointOnSegment,
  distanceMetersBetweenPositions,
  expandBoundsByMeters,
  segmentBounds,
  SpatialBounds,
} from "../shared/spatial-segments";
import {
  NeighborConsistencyDetectionResult,
  NeighborConsistencyFinding,
  NeighborConsistencyOptions,
} from "./types";

export const DEFAULT_NEIGHBOR_COINCIDENCE_TOLERANCE_METERS = 1e-4;

interface BoundaryComponent {
  componentIndex: number;
  featureIndex: number;
  featureId: string | number | null;
  geometryType: "Polygon" | "MultiPolygon";
  geometryCollectionPath: number[];
  polygonPath: number[];
  ringIndex: number;
  interiorSide: number;
  ring: Position[];
}

interface IndexedBoundarySegment extends SpatialBounds {
  componentIndex: number;
  featureIndex: number;
  segmentIndex: number;
  start: Position;
  end: Position;
}

interface TargetCandidate {
  segment: IndexedBoundarySegment;
  position: Position;
  fraction: number;
  distanceMeters: number;
}

const normalizeTolerance = (options: NeighborConsistencyOptions): number => {
  const tolerance =
    options.coincidenceToleranceMeters ??
    DEFAULT_NEIGHBOR_COINCIDENCE_TOLERANCE_METERS;
  if (!Number.isFinite(tolerance) || tolerance <= 0) {
    throw new RangeError(
      "coincidenceToleranceMeters must be a finite positive number",
    );
  }
  return tolerance;
};

const interpolateTargetPosition = (
  start: Position,
  end: Position,
  fraction: number,
  xy: Position,
): Position => {
  const dimension = Math.max(start.length, end.length);
  const result: Position = [xy[0]!, xy[1]!];
  for (let ordinate = 2; ordinate < dimension; ordinate++) {
    const startValue = start[ordinate];
    const endValue = end[ordinate];
    if (typeof startValue === "number" && typeof endValue === "number") {
      result.push(startValue + (endValue - startValue) * fraction);
    }
  }
  return result;
};

const collectBoundaries = (
  geojson: FeatureCollectionLike,
  checkSharedEdges: boolean,
): BoundaryComponent[] => {
  const boundaries: BoundaryComponent[] = [];
  geojson.features?.forEach((feature, featureIndex) => {
    visitPolygonComponents(feature.geometry, (component) => {
      component.coordinates.forEach((ring, ringIndex) => {
        if (!checkSharedEdges && ringIndex > 0) return;
        const orientation = checkSharedEdges ? calculateRingOrientation(ring) : null;
        if (orientation === "indeterminate") return;
        boundaries.push({
          componentIndex: boundaries.length,
          featureIndex,
          featureId: getFeatureId(feature),
          geometryType: component.geometryType,
          geometryCollectionPath: [...component.geometryCollectionPath],
          polygonPath: [...component.polygonPath],
          ringIndex,
          interiorSide: (orientation === "clockwise" ? -1 : 1) * (ringIndex === 0 ? 1 : -1),
          ring,
        });
      });
    });
  });
  return boundaries;
};

const indexSegments = (
  boundaries: BoundaryComponent[],
): IndexedBoundarySegment[] =>
  boundaries.flatMap((boundary) =>
    boundary.ring.slice(0, -1).flatMap((start, segmentIndex) => {
      const end = boundary.ring[segmentIndex + 1]!;
      if (start[0] === end[0] && start[1] === end[1]) return [];
      return [
        {
          ...segmentBounds(start, end),
          componentIndex: boundary.componentIndex,
          featureIndex: boundary.featureIndex,
          segmentIndex,
          start,
          end,
        },
      ];
    }),
  );

const isStraightPassThroughVertex = (
  previous: Position,
  vertex: Position,
  next: Position,
  toleranceMeters: number,
): boolean => {
  const passThrough = closestPointOnSegment(vertex, previous, next);
  if (passThrough.distanceMeters > toleranceMeters) return false;
  const previousDistance = distanceMetersBetweenPositions(previous, vertex);
  const nextDistance = distanceMetersBetweenPositions(vertex, next);
  return (
    previousDistance > toleranceMeters &&
    nextDistance > toleranceMeters &&
    passThrough.fraction > 0 &&
    passThrough.fraction < 1
  );
};

const directionsAreCoincident = (
  sourceStart: Position,
  sourceEnd: Position,
  targetStart: Position,
  targetEnd: Position,
  latitude: number,
  toleranceMeters: number,
): boolean => {
  const longitudeMetersPerDegree =
    111_320 * Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
  const vector = (start: Position, end: Position) => ({
    x: (end[0]! - start[0]!) * longitudeMetersPerDegree,
    y: (end[1]! - start[1]!) * 110_574,
  });
  const source = vector(sourceStart, sourceEnd);
  const target = vector(targetStart, targetEnd);
  const sourceLength = Math.hypot(source.x, source.y);
  const targetLength = Math.hypot(target.x, target.y);
  if (sourceLength <= toleranceMeters || targetLength <= toleranceMeters) {
    return false;
  }
  const sine =
    Math.abs(source.x * target.y - source.y * target.x) /
    (sourceLength * targetLength);
  const angularTolerance = Math.min(
    1,
    toleranceMeters / Math.min(sourceLength, targetLength),
  );
  return sine <= angularTolerance;
};

// A corner on a segment is a T-junction only if a real edge is shared.
// Opposite interior half-planes exclude contact from the same side (overlap).
const sharesEdge = (
  source: BoundaryComponent,
  start: Position,
  end: Position,
  target: BoundaryComponent,
  segment: IndexedBoundarySegment,
  tolerance: number,
): boolean => {
  if (!directionsAreCoincident(start, end, segment.start, segment.end, start[1]!, tolerance)) {
    return false;
  }
  const dot =
    (end[0]! - start[0]!) * (segment.end[0]! - segment.start[0]!) +
    (end[1]! - start[1]!) * (segment.end[1]! - segment.start[1]!);
  return Math.sign(dot) * source.interiorSide === -target.interiorSide;
};

const targetKey = (candidate: TargetCandidate): string =>
  `${candidate.segment.featureIndex}|${candidate.segment.componentIndex}|${candidate.segment.segmentIndex}`;

export const detectNeighborInconsistencies = (
  geojson: FeatureCollectionLike,
  options: NeighborConsistencyOptions = {},
): NeighborConsistencyDetectionResult => {
  const toleranceMeters = normalizeTolerance(options);
  const checkSharedEdges = options.checkSharedEdges === true;
  const boundaries = collectBoundaries(geojson, checkSharedEdges);
  const reportedInsertions = new Set<string>();
  const segments = indexSegments(boundaries);
  const index = new RBush<IndexedBoundarySegment>();
  index.load(segments);
  const layers = geojson.features?.map(cadLayer) ?? [];
  const findings: NeighborConsistencyFinding[] = [];
  let verticesScanned = 0;
  let candidateSegmentsChecked = 0;

  for (const source of boundaries) {
    const open = source.ring.slice(0, -1);
    if (open.length < 3) continue;
    for (let vertexIndex = 0; vertexIndex < open.length; vertexIndex++) {
      verticesScanned++;
      const previous = open[(vertexIndex - 1 + open.length) % open.length]!;
      const vertex = open[vertexIndex]!;
      const next = open[(vertexIndex + 1) % open.length]!;
      if (
        !checkSharedEdges && !isStraightPassThroughVertex(
          previous,
          vertex,
          next,
          toleranceMeters,
        )
      ) {
        continue;
      }

      const pointBounds: SpatialBounds = {
        minX: vertex[0]!,
        minY: vertex[1]!,
        maxX: vertex[0]!,
        maxY: vertex[1]!,
      };
      const candidates = new Map<string, TargetCandidate>();
      for (const segment of index.search(
        expandBoundsByMeters(pointBounds, toleranceMeters),
      )) {
        if (
          segment.featureIndex === source.featureIndex ||
          layers[segment.featureIndex] !== layers[source.featureIndex]
        ) {
          continue;
        }
        candidateSegmentsChecked++;
        const closest = closestPointOnSegment(
          vertex,
          segment.start,
          segment.end,
        );
        if (closest.distanceMeters > toleranceMeters) continue;
        const segmentLength = distanceMetersBetweenPositions(
          segment.start,
          segment.end,
        );
        if (segmentLength <= toleranceMeters) continue;
        const endpointFraction = toleranceMeters / segmentLength;
        if (
          closest.fraction <= endpointFraction ||
          closest.fraction >= 1 - endpointFraction
        ) {
          continue;
        }
        const boundary = boundaries[segment.componentIndex]!;
        const coincident = checkSharedEdges
          ? sharesEdge(source, previous, vertex, boundary, segment, toleranceMeters) ||
            sharesEdge(source, vertex, next, boundary, segment, toleranceMeters)
          : directionsAreCoincident(previous, next, segment.start, segment.end, vertex[1]!, toleranceMeters);
        if (!coincident) continue;

        const candidate: TargetCandidate = {
          segment,
          position: interpolateTargetPosition(
            segment.start,
            segment.end,
            closest.fraction,
            closest.position,
          ),
          fraction: closest.fraction,
          distanceMeters: closest.distanceMeters,
        };
        candidates.set(targetKey(candidate), candidate);
      }

      const ranked = [...candidates.values()].sort(
        (first, second) =>
          first.distanceMeters - second.distanceMeters ||
          first.segment.featureIndex - second.segment.featureIndex ||
          first.segment.componentIndex - second.segment.componentIndex ||
          first.segment.segmentIndex - second.segment.segmentIndex,
      );
      const target = ranked[0];
      if (!target) continue;
      const targetBoundary = boundaries[target.segment.componentIndex]!;
      if (checkSharedEdges && ranked.length === 1) {
        // Both smaller parcels at a T can request the very same insertion.
        const key = JSON.stringify([targetKey(target), ...target.position.slice(0, 2)]);
        if (reportedInsertions.has(key)) continue;
        reportedInsertions.add(key);
      }
      findings.push({
        code: "NEIGHBOR_VERTEX_MISMATCH",
        featureIndex: source.featureIndex,
        featureId: source.featureId,
        relatedFeatureIndex: target.segment.featureIndex,
        relatedFeatureId: targetBoundary.featureId,
        geometryType: source.geometryType,
        relatedGeometryType: targetBoundary.geometryType,
        geometryCollectionPath: [...source.geometryCollectionPath],
        relatedGeometryCollectionPath: [
          ...targetBoundary.geometryCollectionPath,
        ],
        polygonPath: [...source.polygonPath],
        relatedPolygonPath: [...targetBoundary.polygonPath],
        coordinatePath: [...source.polygonPath, source.ringIndex, vertexIndex],
        relatedCoordinatePath: [
          ...targetBoundary.polygonPath,
          targetBoundary.ringIndex,
          target.segment.segmentIndex,
        ],
        vertexPosition: [...vertex],
        insertionPosition: target.position,
        targetSegmentStart: [...target.segment.start],
        targetSegmentEnd: [...target.segment.end],
        targetSegmentFraction: target.fraction,
        offsetMeters: target.distanceMeters,
        candidateTargetCount: ranked.length,
        repairable: ranked.length === 1 && (!checkSharedEdges || (
          target.distanceMeters <= 1e-6 &&
          source.geometryCollectionPath.length === 0 &&
          targetBoundary.geometryCollectionPath.length === 0
        )),
      });
    }
  }

  return {
    polygonComponentsScanned: boundaries.filter((b) => b.ringIndex === 0).length,
    verticesScanned,
    candidateSegmentsChecked,
    findings,
  };
};
