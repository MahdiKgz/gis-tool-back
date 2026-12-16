# Neighbor Consistency Validation

SnapGIS validates that adjacent polygon exterior boundaries use compatible
vertex segmentation. Two parcels can share the same straight boundary while
only one stores an intermediate vertex. That hidden T-node is geometrically
subtle but makes later editing, exchange and topology operations inconsistent.

## Default detection

The detector visits structurally valid Polygon and MultiPolygon exterior
rings. A vertex is eligible only when it is a straight pass-through vertex,
not a corner. An RBush index then finds boundary segments from distinct
features on the same CAD layer that contain the vertex in their strict
interior.

This deliberately excludes:

- real corners and ordinary T-junction contacts;
- segment endpoints, where the neighbor already has the vertex;
- interior-hole rings;
- different CAD layers;
- ambiguous matches against more than one target segment.

Candidate discovery is spatially indexed and avoids an all-pairs polygon scan.
The default coincidence epsilon is 0.1 mm and exists only to absorb numeric
serialization noise; it is not the user-configured snapping tolerance.

## Repair

A unique match is high confidence. SnapGIS inserts the point interpolated on
the neighbor's existing segment, including interpolated extra ordinates. This
splits one segment into two without moving the boundary or changing area.

Repairs are grouped per ring and segment, applied without mutating input and
accepted only when the target endpoints are still current and the resulting
feature passes self-intersection, hole and multipart validation. Stale or
invalid candidates remain unresolved for manual review.

The dry-run report uses `NEIGHBOR_VERTEX_MISMATCH` under the
`neighborConsistency` check. Healing exposes `neighborVerticesInserted` and a
detailed `neighborConsistencyValidationReport`.

## Boundary coincidence in uploaded files

File uploads persist the `fileTopology` option in the analysis. The worker
uses the same setting during repair and during a fresh analysis of the rounded
output. Existing analyses and the cadastral drawing workflow keep their
original detection and repair settings.

For these files the spatial index includes exterior rings and holes. A vertex
strictly inside a neighboring segment qualifies when an incident edge runs
along that segment and the polygon interiors are on opposite sides. The
interior side accounts for winding and for the ring's role. A crossing,
a corner touching at a single point and a same-side contact are excluded.
Coincident requests to split the same segment at one XY count once.

The 0.1 mm coincidence search is independent of the file tolerance. Automatic
insertion requires a single target, an offset of at most 0.001 mm and top-level
Polygon or MultiPolygon geometry. The dry run simulates the same insertion and
validity checks as the worker. The target supplies the interpolated Z.
The regression fixture is `src/test-data/geojson/file-boundary-coincidence.geojson`.

Full-edge gap closure and endpoint extension or trimming are limited to the
user's tolerance. A candidate outside that distance can still appear for
review. A nearby forward extension needs a direction within 45 degrees of the
terminal segment. Competing targets, opposing choices and polygon overlaps
require manual review. Manual decisions about ownership take precedence over
automatic subtraction of shared areas.

## Inspection API

Use `GET /api/heal/{jobId}/issues` with `source=input` or `source=output`.
The optional `code`, `disposition` and `feature` filters are applied before
pagination. Feature search checks both involved parcels by one-based number
or a case-insensitive ID fragment. Indexes in results are zero-based and
belong to the selected source. Output findings expose `reviewIssueIndex` only
for a unique original manual finding with the same rule and mapped parcels.
Pass the original `issueIndex` to the review group GET or PATCH to restrict the
edit to that finding's parcels. A subsequent manual edit invalidates the
automatic output snapshot. An unavailable output report returns HTTP 409.
