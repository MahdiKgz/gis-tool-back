# GEO-005 Invalid Hole Validation

## Scope

The invalid-hole stage validates interior rings in `Polygon`,
`MultiPolygon`, and nested `GeometryCollection` geometries. It runs after
ring structure, closure, duplicate-vertex, and orientation validation so
malformed rings remain the responsibility of GEO-001 through GEO-004.

The stage checks the following conditions.

- Holes outside or partially outside their exterior ring
- Strictly nested holes
- Overlapping hole pairs within the same polygon component
- Duplicate holes independent of starting vertex or winding
- Self-intersecting holes
- Holes touching the exterior boundary
- Holes below the configured area threshold
- Holes whose area exceeds their exterior ring's area

## Detection

Containment checks every hole vertex and uses boundary intersections as a
second gate. This catches concave-exterior crossings where every hole vertex
is inside but an edge leaves the polygon.

Self-intersecting holes are reported before containment or area
classification. Their area is treated as indeterminate so a bow-tie ring
does not create misleading tiny or oversized findings.

Duplicate-hole signatures are invariant to cyclic rotation and winding.
Booth's least-rotation algorithm builds them in linear time without rounding
coordinates or allocating every possible rotation.

Each polygon has one RBush index of unique, simple holes. Candidate pairs
are visited once. Strict containment yields a nested hole with the smallest
containing parent. For other pairs, the engine clips the rings as filled
polygons and measures the intersection with the same area function and
noise floor (1e-8 m²) used for parcel overlaps. A shared point or edge alone
does not count as an overlap.

`OVERLAPPING_HOLES` contains both ring paths, `overlapAreaM2` and
`overlapBbox`. The API exposes both paths in `location` on the same feature.
`overlappingHolePairs` counts pairs while `invalidHolesFound` counts each
participating ring once. If clipping fails, `INDETERMINATE_HOLE_INTERSECTION`
requests manual inspection without reporting a positive overlap.

Exterior area is calculated once per polygon and reused for every hole.
Structurally invalid or open rings are deferred to the earlier validation
stages instead of being interpreted again.

## Repair policy

Automatic repair is deliberately conservative:

- Overlapping or indeterminate pairs require manual review. Neither participant
  nor a duplicate copy can be deleted by an outside or tiny finding.
- Other proven outside holes and holes below the configured threshold are removed.
- Incorrect interior-ring orientation is normalized by the GEO-004 module.
- Nested, duplicate, self-intersecting, boundary-touching, and otherwise
  ambiguous holes are retained for manual review.

When a hole has more than one finding, removing it resolves every finding
attached to that ring. Removal is immutable and grouped per polygon so
multiple original ring indexes can be removed safely in one update.

The repair boundary verifies the current ring's canonical signature before
removal. A stale finding cannot remove a different ring that later occupied
the same coordinate path.

## Configuration

`processInvalidHoles` accepts `tinyHoleAreaM2`, a finite non-negative area in
square metres. Its standalone default is `0.01`.

The worker uses the existing tolerance-derived sliver threshold:

`tinyHoleAreaM2 = (toleranceMeters * 10)²`

This keeps small-polygon and small-hole classification consistent for a
single job. A threshold of zero disables tiny-hole findings.

## Pipeline integration

GEO-005 runs before polygon duplicate, overlap, sliver, and Mapshaper work.
Features with unresolved invalid-hole findings are preserved in output and
quarantined from those downstream topology operations.

Worker results expose:

- `invalidHolesFound`
- `holesRemoved`
- `tinyHolesRemoved`
- `outsideHolesRemoved`
- `holeOrientationsNormalized`
- `invalidHoleIssuesUnresolved`
- `invalidHoleValidationReport`
- `appliedTinyHoleAreaM2`

Each issue includes its feature identifier, geometry-collection path,
polygon and ring paths, related-hole path when applicable, measured areas,
repair eligibility, final status, and recommended action.

## Test data

The integration dataset is:

`src/test-data/geojson/geo-005-invalid-holes.geojson`

It covers containment, duplicate and self-crossing holes, safe removals, orientation
normalization, unresolved-feature quarantine, and immutable processing.
Additional tests cover concave containment, exact duplicate precision,
multipart and nested geometry paths, disabled repair, malformed-ring
deferral, and stale repair targets.

The regression fixture `src/test-data/geojson/geo-005-overlapping-holes.geojson`
contains synthetic parcel P-10. Its two courtyard rings share about 30 m².
Dry-run and output validation must each report exactly one manual pair.
Both rings must survive repair. Tests cover crossing strips, concavities,
collinear edges, contact, duplicate copies, unsafe removal, clipping failure
and ring paths inside nested geometries.

## Follow-up observations from the nine synthetic files

The 25 mm file replay surfaced these separate issues for further investigation.

- In `03-courtyards` the exterior of P-12 still self-intersects after healing.
  The outside-hole rule removes its second ring despite that ambiguity.
  The new pair protection only applies to conflicts between holes.
- Output coordinate rounding produced five line-end residuals in `04-networks`
  and one in `07-survey-UTM39N`. The latter also gained three small parcel
  overlaps across boundaries between rounded and reserved features.
  These effects disappeared in an isolated replay without final rounding.
- Twelve automatic missing-node suggestions persisted where one parcel was
  reserved for manual review. Six open rings had two separate report rows.
- In `06-district-660` the B10-18/B10-19 overlap of about 5.1 m² was visible
  after spike repair. The initial relationship checks excluded the feature.
