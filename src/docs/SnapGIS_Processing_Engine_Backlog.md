# SnapGIS Processing Engine Backlog

> This document defines the implementation roadmap for the SnapGIS
> processing engine.

## Development Order

-   [x] Phase 1 --- Processing Engine
-   [ ] Phase 2 --- Advanced Topology
-   [ ] Phase 3 --- Auto Repair Engine
-   [ ] Phase 4 --- Worker & Reporting
-   [ ] Phase 5 --- Performance
-   [ ] Phase 6 --- Testing

------------------------------------------------------------------------

# Current Status

## Completed

-   [x] Revisioned manual parcel boundary annotations with per-segment validation, history and read-only owner review. See [parcel boundaries](Survey_Workflow.md#parcel-boundaries).

-   [x] Typed cadastral attribute columns and values in drawing revisions, team preview, restore and repair. See [drawing attributes](Survey_Workflow.md#drawing-attributes).

-   [x] Company cadastral projects and integrated delivery review — [workflow and verification](Survey_Workflow.md)

-   [x] Preserve cadastral RGB, lineweight and linetype by layer in individual and team DXF exports. See Format_CRS_Conversion.md.

-   [x] Company-wide cadastral layer discovery and per-image team previews for individual and combined exports. See shared-layers and team-preview in business-openapi.ts.

-   [x] Company spatial imagery with direct MinIO upload and tiled map previews
-   [x] Image-based cadastral drawing for company accounts
-   [x] Personal cadastral draft checks, layer-aware issue groups and optional private repair jobs before saving. See the drawing/analyze operation in business-openapi.ts.
-   [x] Cadastral drawing layers with revisioned membership, color, pixel width and line type. Existing drawings use layer 0. See the drawing PUT schema in business-openapi.ts.
-   [x] Cadastral drawing exports to DXF and layered Shapefile ZIP

### Geometry

-   [x] Self Intersection Detection and Dry-Run Reporting
-   [x] Self Intersection Repair
-   [x] Polygon Overlap Detection
-   [x] Subtract shared polygon area from both parcels after gap repair
-   [x] Gap Detection, Dry-Run Reporting, and Repair Integration
-   [x] Sliver Detection, Dry-Run Reporting, and Minimum-Area Repair
-   [x] Undershoot Detection, Dry-Run Reporting, and Repair
-   [x] Overshoot Detection, Dry-Run Reporting, and Repair
-   [x] Duplicate Polygon Detection
-   [x] Duplicate Vertex Detection and Safe Repair
-   [x] Invalid Ring Detection and Safe Repair
-   [x] Ring Closure Validation and Safe Auto-Close
-   [x] Ring Orientation Validation and Normalization
-   [x] Invalid Hole Validation and Conservative Repair
-   [x] Spike Detection and Safe Repair
-   [x] Zero-Area Polygon Detection
-   [x] Tiny Polygon Detection
-   [x] Collapsed Polygon Detection After Repair
-   [x] Geometry Type Validation
-   [x] Geometry Dimension Validation
-   [x] Multipart Geometry Validation
-   [x] Coordinate Precision and Floating-Point Validation

### Infrastructure

-   [x] User-requested healed MultiLineString downloads, DXF polyline exports, and CAD topology scoped by original drawing layers. See [Dry-run and heal API workflow](API_Dry_Run_Heal_Workflow.md).

-   [x] User-requested simultaneous on-map editing for all parcels on a manual-review card, direct dragging of parcels, edges and vertices, atomic confirmation, and reviewed preview, download and export. See [Dry-run and heal API workflow](API_Dry_Run_Heal_Workflow.md).

-   [x] User-requested account email verification and password recovery. See [Email verification and password recovery](Account_Recovery.md).

-   [x] User-requested admin user management and system reports: admin-only searchable role/plan-filtered accounts, validated name/mobile editing, writer-role controls, cumulative usage and retained-file metadata, UTC date-range system metrics/daily trends including deleted upload history, date indexes, API/UI documentation, unit and real PostgreSQL/HTTP access-boundary tests. See Admin_Management.md.

-   [x] Restore credentialed API CORS for the configured frontend origins before authentication and JSON parsing; regression checks cover login preflight, actual response headers, origin lists and the localhost development default.

-   [x] User-requested map preview repair: serve normalized original and healed GeoJSON through the authenticated API for object-backed files, avoiding storage redirects/CORS failures; preserve healed geometry and authenticated linework downloads, with preview/cleanup regressions and real storage workflow coverage. See CAD_Map_Performance.md.

-   [x] CAD warning policy: accept known GDAL polygon fallbacks and explicitly partial missing-block imports; preserve diagnostics in normalized data and stored/compact reports; show warnings during analysis and saved-file review; reject unknown/native decoding errors; synthetic native, unit and real-project upload checks.

-   [x] User-requested MinIO object storage: private owner/job original, normalized and healed objects; transactional PostgreSQL analysis/report metadata; object-backed queued conversion; owner-scoped 15-minute GET/POST signatures with exact-size upload policy; local Compose scoped credentials, lifecycle/TLS/backup guide, SHA-256 verified legacy migration, regression and real MinIO/CAD/export tests. See Object_Storage.md.

-   [x] User-requested configurable healed-output download: owner-scoped server-side export to GeoJSON, Shapefile ZIP and DXF; fixed WGS84 source, selectable target EPSG, shared bounded sync/queue conversion, source preservation, API docs, unit checks and native HTTP integration including queued output and ownership.

-   [x] User-requested CAD map response performance: opt-in compact upload/file reports, preserved geometry/counts and manual issue identities, owner-scoped paginated issue details (maximum 100/page), API documentation and projection/pagination/ownership regression tests. Analytical reports and healing input remain unchanged. See CAD_Map_Performance.md.

-   [x] User-requested standalone format/CRS conversion on main: GeoJSON, zipped Shapefile and DXF input/output; shared PROJ CRS helpers, explicit CAD source CRS, bounded synchronous/queued conversion, owner-scoped download/status, cleanup and native/HTTP regression tests. KML conversion deferred per the supplied plan. See Format_CRS_Conversion.md.

-   [x] CAD intake: server-side DWG/DGN conversion, explicit EPSG CRS, shared normalized input for dry-run/healing/preview, bounded processing and binary integration tests. DGN v8 requires an ODA-enabled GDAL runtime.

-   [x] User-requested GIS intake review: verify existing Shapefile conversion through dry-run and a healing processor; document DWG/DGN runtime and CRS requirements. CAD conversion remains a follow-up, not implemented.

-   [x] User-requested file-list server search and filters: type, original issue count and upload date range, with validated owner-scoped pagination.

-   [x] RBush Spatial Index
-   [x] BullMQ Worker
-   [x] GeoJSON Support
-   [x] KML Support
-   [x] KMZ Support
-   [x] Background Processing
-   [x] Durable Heal Status, Result Preview, and Download Delivery

------------------------------------------------------------------------

# Phase 1 --- Processing Engine (Highest Priority)

## GEO-001 Duplicate Vertex Detection

-   [x] Detect duplicated vertices
-   [x] Remove redundant vertices safely
-   [x] Validation report
-   [x] Unit tests
-   [x] GeoJSON test dataset

## GEO-002 Invalid Ring Detection

-   [x] Detect unclosed rings
-   [x] Detect corrupted rings
-   [x] Detect rings with insufficient vertices
-   [x] Auto repair when safe

## GEO-003 Ring Closure Validation

-   [x] Detect open rings
-   [x] Auto close rings

## GEO-004 Ring Orientation Validation

-   [x] Validate exterior ring orientation
-   [x] Validate interior ring orientation
-   [x] Normalize orientation

## GEO-005 Invalid Hole Validation

### Detection

-   [x] Hole Outside Polygon
-   [x] Nested Hole
-   [x] Overlapping hole pairs within one polygon, with area and manual review
-   [x] Duplicate Hole
-   [x] Self Intersecting Hole
-   [x] Hole Touching Boundary
-   [x] Tiny Hole
-   [x] Hole Larger Than Polygon

### Repair

-   [x] Remove tiny holes
-   [x] Remove outside holes
-   [x] Normalize hole orientation

## GEO-006 Spike Detection

-   [x] Detect spikes
-   [x] Configurable tolerance
-   [x] Auto repair

## GEO-007 Zero Area Polygon Detection

-   [x] Detect zero-area polygons

## GEO-008 Tiny Polygon Detection

-   [x] Detect tiny polygons

## GEO-009 Collapsed Polygon Detection

-   [x] Detect collapsed polygons after repair

## GEO-010 Geometry Type Validation

-   [x] Validate geometry types

## GEO-011 Geometry Dimension Validation

-   [x] Validate geometry dimensions

## GEO-012 Multipart Geometry Validation

-   [x] Validate MultiPolygon integrity

## GEO-013 Coordinate Precision Validation

-   [x] Coordinate precision
-   [x] Floating point robustness

## Gap and Sliver Repair Hardening

-   [x] Repair complete, parallel exterior gap edges on a neutral midpoint
-   [x] Separate the accepted gap width from the 3x repair radius
-   [x] Reject partial-edge and corner-only gap repair candidates
-   [x] Remove minimum-area Polygon and MultiPolygon sliver components
-   [x] Preserve compactness-only narrow parcels for manual review
-   [x] Keep high-precision safe features eligible for topology healing
-   [x] Add a 50 mm cadastral regression fixture

## Expanded Evidence-Based Auto Repair

-   [x] Repair isolated top-level Polygon and MultiPolygon crossings before
    ring-orientation quarantine
-   [x] Repair strong outward ring spikes beyond the coordinate tolerance
-   [x] Absorb uniquely edge-adjacent compactness slivers into a dominant
    neighbor
-   [x] Repair unique full-edge inferred gaps with absolute and relative width
    gates
-   [x] Repair unique directional polygon-boundary undershoots and overshoots
-   [x] Reject competing targets, intervening lines, invalid output, and new
    third-party overlaps transactionally
-   [x] Run the same transactional feasibility checks during dry-run so failed
    candidates are shown as manual review before healing starts
-   [x] Run line endpoint healing against final polygon boundaries in the
    worker
-   [x] Add combined cadastral dry-run and actual-repair regressions and verify
    the real worker path

# Phase 2 --- Advanced Topology

-   [x] Shared Boundary Validation
-   [x] Neighbor Consistency Validation. See [Neighbor consistency validation](Neighbor_Consistency_Validation.md).
-   [x] Boundary Coincidence Validation for uploaded files. See [file inspection](Neighbor_Consistency_Validation.md#boundary-coincidence-in-uploaded-files).
-   [ ] Polygon Adjacency Validation
-   [ ] Connectivity Validation

# Phase 3 --- Auto Repair Engine

-   [ ] Confidence Engine
-   [ ] Repair Strategy
-   [ ] Repair Metadata
-   [ ] Rollback Metadata

# Phase 4 --- Worker & Reporting

-   [ ] Validation Report Generator
-   [ ] Repair Report Generator
-   [ ] Structured Error Logs
-   [ ] Statistics Generator
-   [ ] Quality Score
-   [ ] JSON Report Export

# Phase 5 --- Performance

-   [ ] Chunk Processing
-   [ ] Streaming Validation
-   [ ] Parallel Processing
-   [ ] Memory Optimization
-   [ ] Benchmark Suite
-   [ ] Stress Testing

# Phase 6 --- Testing

-   [ ] Unit Test Suite
-   [ ] Integration Test Suite
-   [ ] Regression Test Suite
-   [ ] Stress Dataset
-   [ ] GeoJSON Sample Collection
-   [ ] Invalid Geometry Collection

# Definition of Done

-   [ ] Production-ready implementation
-   [ ] Pipeline integrated
-   [ ] Validation implemented
-   [ ] Auto repair implemented (when applicable)
-   [ ] Unit tests
-   [ ] Integration tests
-   [ ] Regression tests
-   [ ] GeoJSON samples
-   [ ] No regression
-   [ ] Documentation updated

# Requested business layer — September 2026

- [x] Writer role, author-owned draft/publishing workflow, searchable category/keyword metadata and cursor-based public article feed.
- [x] Saved-file preview waits for metadata and uses original geometry until healing completes; expected 401/409 responses retain their API contract with concise logs instead of server-failure stack traces. Regression coverage added for preview selection and error handling.

- [x] Persist starter/pro/advanced plans with admin-only audited assignment.
- [x] Company owner plus three colleagues, with in-app invitations requiring colleague acceptance.
- [x] Transactional capacity, membership permissions and retained upload activity.
- [x] Company statistics, admin plan UI, API documentation and regression tests.
