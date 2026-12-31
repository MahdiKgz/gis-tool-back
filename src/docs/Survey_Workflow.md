# Cadastral survey workflow

Apply the additive migration `20261230093000_survey_projects` with `pnpm exec prisma migrate deploy` and regenerate the client. A ready company image is the project key. Each existing drawing is copied to one baseline snapshot with the existing revision and timestamp. No earlier history is inferred. Deleting an image also deletes its survey configuration, notes and drawing snapshots.

## Parcel boundaries

Each parcel may have `boundaryNotes` in the existing revisioned drawing. These are manual descriptions, separate from the project review notes. No new database migration or access grant is required. Only the author may change the current drawing. The existing owner preview and version APIs include the annotations. A repair preserves them by feature ID.

Each note carries a unique `key` within its parcel, a cardinal `direction`, the entered `neighbor` and a short `basis` describing the automatically detected adjacency when the note was saved. Up to 8,000 notes are accepted per drawing. The key uses the grid identifier and ordered clockwise segment endpoints measured in 10 micrometre units. This is a stable storage key, not a statement about survey accuracy. The server validates structure and limits. Neither hand-entered lengths nor geometry overrides are permitted in notes.

The editor calculates lengths and outward-facing directions in the active UTM grid. A note with no matching endpoint pair is listed for review and is excluded from the current report. A change to the detected neighbor reopens the review flag. Automatic matches are derived from the current view, which can include multiple team drawings for the company owner.

## Drawing attributes

The existing drawing PUT accepts an optional `columns` array alongside `layers` and `activeLayerId`. Each definition needs a UUID `id`, a unique trimmed `name` (1–48 characters, no square brackets or control characters) and a `type` of `text`, `number`, `boolean` or `date`. A drawing may define 20 columns, even if it has no features. Each feature can carry an `attributes` object keyed by column UUID. Text is trimmed and limited to 120 characters. Numbers must be finite. Dates use Gregorian YYYY-MM-DD. Omit empty cells and preserve false and zero. Unknown keys and type mismatches fail the whole write with `INVALID_ATTRIBUTES`.

Definitions and cells are saved in the existing drawing document and its history under the same revision check. No separate migration is needed. Send `columns: []` to delete the last column. An older editor omitting a populated schema receives a 409 conflict. Restore can intentionally return to a pre-schema version. Repair retains attributes by feature ID. Parcel identity and required project fields stay in `info`, independent from personal columns.

Company owners can inspect stored attributes through the existing managed drawing and team preview routes. Personal columns do not grant access to another drawing. The browser combines columns by normalized name and type in team view and can export selected rows to an XLSX file.

## Authenticated API

The prefix is `/api/business/company/spatial-images/:imageId/project`. Only active company members can access the current company's ready images.

| Method and suffix | Scope | Result |
| --- | --- | --- |
| GET | Member | Project settings, current collaborators and the caller's active notes. Owners see all active notes. |
| PUT | Owner | Save `{revision, config}` with optimistic concurrency. Start at revision 0. |
| POST /notes | Owner | Link a message to a saved drawing revision, feature and optional zero-based edge. |
| PATCH /notes | Assignee or owner | Assignees may submit after saving a later revision. The owner may close or return an item. |
| GET /history/:userId | Author or owner | Revision metadata, newest first. |
| GET /history/:userId/:revision | Author or owner | Snapshot with geometry, parcel fields and layer definitions when available. |
| POST /restore | Author | Restore `{revision, from}` to a new pending revision in the caller's drawing. |
| POST /check | Owner | Integrated quality report for saved revisions of current contributors. |

`GET /api/business/company/survey-inbox` lists open and resubmitted notes across ready images with the same role filtering. The UI polls while the drawing tool is active. Conflicting revisions return 409. Configuration and notes use the company lock. Snapshots are written in the drawing transaction. A local edit may carry a client-provided repair indicator. Manager repair records are written by the server.

## Geometry and decisions

- Geographic positions use longitude and latitude. Project and block rings are unclosed, simple arrays of 3–1000 distinct vertices. Blocks must be disjoint within the project. A project allows 60 blocks, 8000 block vertices and 20 required custom fields.
- Use one WGS84 UTM zone and hemisphere per project. Grid shoelace areas use square metres. A zone mismatch invalidates coverage. Coverage is clipped and unioned, with holes subtracted. Block progress uses only the assignee's lots.
- The topology engine evaluates parcels together across display layers. Temporary numeric IDs map to author, feature ID and revision. Linear and point features participate in coordinate checks. Reported distances use metres and the topology tolerance is set in millimetres. The quality check never edits another user's boundaries.
- Delivery readiness requires a valid boundary, parcels, threshold coverage, complete records, valid geometry, confirmed colleague drawings and assigned approved blocks meeting the coverage target. All review notes must be closed. Uncovered areas within the configured allowance remain visible. Counts cover the entire analysis. The response includes detail for the first 1000 issues.
- A report is tied to project revision, contributors' revisions and approvals, open note count and check time. The UI retains the prior distinct check for comparison within the active drawing panel. Recheck before exporting. Reports do not prevent exporting a draft.

## Verification

Run `pnpm build` and `STORAGE_DRIVER=local CADASTRAL_INTEGRATION=1 pnpm test` against a local migrated PostgreSQL database. The HTTP integration fixture creates temporary companies and removes its own records on teardown.
