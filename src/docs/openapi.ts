import { businessPaths } from "./business-openapi";
import { articlePaths } from "./article-openapi";
const compactReportParameter = {
  name: "report",
  in: "query",
  required: false,
  schema: { type: "string", enum: ["compact"] },
  description:
    "Compact map response: unchanged counts/groups/geometry, empty checks, manual marker issues with stable issueIndex and empty details. Read complete issue details from /heal/{jobId}/issues. Omit for the legacy full report.",
};

const errorResponses = {
  "400": { $ref: "#/components/responses/BadRequest" },
  "401": { $ref: "#/components/responses/Unauthorized" },
  "500": { $ref: "#/components/responses/InternalError" },
};

export const openApiDocument = {
  openapi: "3.0.3",
  info: {
    title: "SnapGIS API",
    version: "1.0.0",
    description:
      "Authentication and topology analysis/healing API. Original and healed map previews and linework downloads are served by the authenticated API, including in S3 mode. Access tokens are short-lived Bearer JWTs. The refresh token is rotated in an HttpOnly cookie and is never exposed to JavaScript.",
  },
  servers: [{ url: "/api", description: "Current server" }],
  tags: [
    {
      name: "Business",
      description: "User plans, company membership and activity",
    },
    {
      name: "Articles",
      description: "Public knowledge base and writer publishing",
    },
    { name: "Conversion", description: "Standalone format and CRS conversion" },
    { name: "System", description: "Service health" },
    { name: "Authentication", description: "Account and session lifecycle" },
    { name: "Topology", description: "GIS validation and healing workflow" },
    {
      name: "Files",
      description: "Authenticated file ownership and management",
    },
  ],
  paths: {
    ...businessPaths,
    ...articlePaths,
    "/upload/presign": {
      post: {
        tags: ["Upload"],
        summary: "Authorize a direct MinIO multipart POST (15 minutes)",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["fileName", "size"],
                properties: {
                  fileName: { type: "string", maxLength: 255 },
                  size: { type: "integer", minimum: 1, maximum: 262144000 },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description:
              "data contains uploadId, method, url, fields, expiresAt and completePath. Append all fields, then file last. Exact-size POST policy is enforced by MinIO.",
          },
          "413": { description: "Invalid or excessive size" },
          "503": { description: "S3 storage unavailable" },
          ...errorResponses,
        },
      },
    },
    "/upload/{uploadId}/complete": {
      post: {
        tags: ["Upload"],
        summary: "Claim an owned uploaded object and perform dry-run analysis",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "uploadId",
            in: "path",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
          compactReportParameter,
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["name"],
                properties: {
                  name: { type: "string" },
                  tolerance: {
                    type: "number",
                    minimum: 0,
                    exclusiveMinimum: true,
                  },
                  sourceCrs: { type: "string", example: "EPSG:32639" },
                },
              },
            },
          },
        },
        responses: {
          "201": {
            description:
              "Existing dry-run response; original and normalized snapshots persisted",
          },
          "404": { description: "Upload not found or not owned" },
          "409": { description: "Upload already claimed" },
          "410": { description: "Upload authorization expired" },
          "422": { description: "Size mismatch or invalid GIS content" },
          ...errorResponses,
        },
      },
    },
    "/convert": {
      post: {
        tags: ["Conversion"],
        security: [{ bearerAuth: [] }],
        summary:
          "Convert one GeoJSON, Shapefile ZIP or DXF and/or reproject its CRS",
        description:
          "Independent of topology healing. Up to 5 MiB returns a binary file; over 5 MiB and up to 250 MiB returns a queued job. DXF requires sourceCRS; Shapefile detects PRJ. Omitted target options preserve input format/CRS.",
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["file"],
                properties: {
                  file: { type: "string", format: "binary" },
                  targetFormat: {
                    type: "string",
                    enum: ["geojson", "shapefile", "dxf"],
                  },
                  sourceCRS: { type: "string", example: "EPSG:32639" },
                  targetCRS: { type: "string", example: "EPSG:4326" },
                  splitShapefile: {
                    type: "string",
                    enum: ["true"],
                    description: "For GeoJSON to Shapefile, place each geometry family in its own layer inside the ZIP.",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description:
              "Converted attachment (Shapefile is a ZIP). X-Conversion-Result is a URI-encoded JSON report containing feature count, CRS and warnings.",
            content: {
              "application/octet-stream": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          "202": {
            description:
              "Queued conversion: data.jobId identifies the owner's polling/download resource.",
          },
          "413": { description: "Upload or converter resource limit exceeded" },
          "422": {
            description:
              "Invalid file, unsupported geometry/attributes, or conversion would lose data",
          },
          "503": { description: "GIS runtime or conversion queue unavailable" },
          ...errorResponses,
        },
      },
    },
    "/convert/{id}": {
      get: {
        tags: ["Conversion"],
        security: [{ bearerAuth: [] }],
        summary: "Read owner-scoped conversion status",
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          "200": {
            description:
              "data.status is processing, completed (with result), or failed (with error).",
          },
          "404": {
            description: "Not found, expired, or owned by another user",
          },
          ...errorResponses,
        },
      },
    },
    "/convert/{id}/download": {
      get: {
        tags: ["Conversion"],
        security: [{ bearerAuth: [] }],
        summary: "Download the owner's completed conversion",
        parameters: [
          {
            in: "path",
            name: "id",
            required: true,
            schema: { type: "string", format: "uuid" },
          },
        ],
        responses: {
          "200": {
            description:
              "Converted attachment with X-Conversion-Result metadata",
            content: {
              "application/octet-stream": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          "404": { description: "Not found or not owned" },
          "409": { description: "Conversion is not ready" },
          "410": { description: "Output has expired" },
          ...errorResponses,
        },
      },
    },

    "/health": {
      get: {
        tags: ["System"],
        summary: "Check API health",
        responses: {
          "200": {
            description: "API is running",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", example: "ok" },
                    timestamp: { type: "string", format: "date-time" },
                  },
                  required: ["status", "timestamp"],
                },
              },
            },
          },
        },
      },
    },
    "/auth/register": {
      post: {
        tags: ["Authentication"],
        summary: "Create an account",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/RegisterRequest" },
            },
          },
        },
        responses: {
          "201": { $ref: "#/components/responses/AuthSuccess" },
          "409": {
            description: "Phone already registered",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Error" },
              },
            },
          },
          "429": { $ref: "#/components/responses/RateLimited" },
          ...errorResponses,
        },
      },
    },
    "/auth/login": {
      post: {
        tags: ["Authentication"],
        summary: "Sign in",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/LoginRequest" },
            },
          },
        },
        responses: {
          "200": { $ref: "#/components/responses/AuthSuccess" },
          "429": { $ref: "#/components/responses/RateLimited" },
          ...errorResponses,
        },
      },
    },
    "/auth/refresh": {
      post: {
        tags: ["Authentication"],
        summary: "Rotate the refresh session and obtain an access token",
        security: [{ refreshCookie: [] }],
        responses: {
          "200": { $ref: "#/components/responses/AuthSuccess" },
          "429": { $ref: "#/components/responses/RateLimited" },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "500": { $ref: "#/components/responses/InternalError" },
        },
      },
    },
    "/auth/logout": {
      post: {
        tags: ["Authentication"],
        summary: "Revoke the current refresh session",
        security: [{ refreshCookie: [] }],
        responses: {
          "204": { description: "Signed out" },
          "500": { $ref: "#/components/responses/InternalError" },
        },
      },
    },
    "/auth/me": {
      get: {
        tags: ["Authentication"],
        summary: "Get the authenticated account",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Current account",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    success: { type: "boolean", example: true },
                    data: {
                      type: "object",
                      properties: {
                        user: { $ref: "#/components/schemas/User" },
                      },
                      required: ["user"],
                    },
                  },
                  required: ["success", "data"],
                },
              },
            },
          },
          "401": { $ref: "#/components/responses/Unauthorized" },
          "500": { $ref: "#/components/responses/InternalError" },
        },
      },
    },
    "/upload": {
      post: {
        tags: ["Topology"],
        summary: "Upload and dry-run analyze a GIS file",
        parameters: [compactReportParameter],
        description:
          "Accepts GeoJSON, JSON, KML, KMZ, SHP, ZIP shapefile bundles, DWG, DGN and DXF. CAD requires sourceCrs (EPSG code). Conversion is server-side; DGN v8 requires an ODA-enabled runtime. No repair is performed by this request.",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                properties: {
                  name: {
                    type: "string",
                    minLength: 2,
                    maxLength: 150,
                    description:
                      "User-facing name for identifying the uploaded dataset",
                  },
                  file: { type: "string", format: "binary" },
                  sourceCrs: {
                    type: "string",
                    pattern: "^EPSG:[1-9][0-9]{3,5}$",
                    example: "EPSG:32639",
                    description:
                      "Required for DWG, DGN and DXF. The actual source CRS; no CRS is guessed. Coordinates are transformed to EPSG:4326.",
                  },
                  tolerance: {
                    type: "number",
                    minimum: 0,
                    maximum: 100000,
                    default: 25,
                    description: "Topology tolerance in millimeters",
                  },
                },
                required: ["name", "file"],
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Dry run completed",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/UploadResponse" },
              },
            },
          },
          "413": { description: "File is larger than 5 MB" },
          "422": { description: "GIS file could not be parsed" },
          ...errorResponses,
        },
      },
    },
    "/files": {
      get: {
        tags: ["Files"],
        summary: "List files owned by the authenticated user",
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: "skip",
            in: "query",
            schema: { type: "integer", minimum: 0, default: 0 },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 50, default: 10 },
          },
          {
            name: "search",
            in: "query",
            description:
              "Literal case-insensitive substring in display name or original filename (trimmed).",
            schema: { type: "string", maxLength: 150 },
          },
          {
            name: "fileType",
            in: "query",
            schema: {
              type: "string",
              enum: [
                "geojson",
                "json",
                "kml",
                "kmz",
                "shp",
                "zip",
                "dwg",
                "dgn",
              ],
            },
          },
          {
            name: "needsReview",
            in: "query",
            description: "Failed or cancelled jobs, plus analyzed files with issues not yet submitted for repair.",
            schema: { type: "boolean" },
          },
          {
            name: "hasIssues",
            in: "query",
            description: "Whether the original analysis identified any issues.",
            schema: { type: "boolean" },
          },
          {
            name: "uploadedFrom",
            in: "query",
            description:
              "Inclusive upload timestamp, canonical UTC ISO format with milliseconds, e.g. 2026-09-01T00:00:00.000Z.",
            schema: { type: "string", format: "date-time" },
          },
          {
            name: "uploadedTo",
            in: "query",
            description:
              "Exclusive upload timestamp in the same canonical UTC format. For an inclusive calendar-day range, send the following local midnight converted to UTC.",
            schema: { type: "string", format: "date-time" },
          },
        ],
        responses: {
          "200": {
            description:
              "Current user's filtered file page; total and hasMore use the same filters before pagination.",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/FileListResponse" },
              },
            },
          },
          ...errorResponses,
        },
      },
    },
    "/files/summary": {
      get: {
        tags: ["Files"],
        summary: "Get the authenticated user's dashboard summary",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Current plan and persisted upload activity totals",
            content: {
              "application/json": {
                schema: {
                  $ref: "#/components/schemas/DashboardSummaryResponse",
                },
              },
            },
          },
          ...errorResponses,
        },
      },
    },
    "/files/{fileId}": {
      parameters: [{ $ref: "#/components/parameters/FileId" }],
      get: {
        tags: ["Files"],
        summary: "Get an owned file with its analysis and healing details",
        parameters: [compactReportParameter],
        security: [{ bearerAuth: [] }],
        responses: {
          "200": {
            description: "Owned file detail",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/FileDetailResponse" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
      patch: {
        tags: ["Files"],
        summary: "Rename an owned file",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  name: { type: "string", minLength: 2, maxLength: 150 },
                },
                required: ["name"],
              },
            },
          },
        },
        responses: {
          "200": {
            description: "Renamed file summary",
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/FileSummaryResponse" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
      delete: {
        tags: ["Files"],
        summary: "Delete an owned file and its managed artifacts",
        security: [{ bearerAuth: [] }],
        responses: {
          "204": { description: "File deleted" },
          "404": { $ref: "#/components/responses/NotFound" },
          "409": { description: "Healing is queued or processing" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/issues": {
      parameters: [{ $ref: "#/components/parameters/JobId" }],
      get: {
        tags: ["Topology"],
        security: [{ bearerAuth: [] }],
        summary:
          "Read an owned analysis's complete issue details in bounded pages",
        parameters: [
          {
            name: "page",
            in: "query",
            schema: { type: "integer", minimum: 1, default: 1 },
          },
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 100, default: 25 },
          },
          {
            name: "code",
            in: "query",
            schema: { type: "string", maxLength: 128 },
          },
          { name: "source", in: "query", schema: { type: "string", enum: ["input", "output"], default: "input" } },
          { name: "disposition", in: "query", schema: { type: "string", enum: ["AutoRepairAvailable", "ManualReview"] } },
          { name: "feature", in: "query", description: "One-based feature number or part of a primary or related ID", schema: { type: "string", maxLength: 128 } },
        ],
        responses: {
          "200": {
            description:
              "data: {items, page, limit, total}. Each item includes a source-relative issueIndex and details. A linked output finding also includes its original reviewIssueIndex.",
          },
          "409": { description: "Output validation is unavailable or has been superseded by edits" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}": {
      parameters: [{ $ref: "#/components/parameters/JobId" }],
      post: {
        tags: ["Topology"],
        summary: "Queue healing for a completed dry run",
        security: [{ bearerAuth: [] }],
        responses: {
          "202": { $ref: "#/components/responses/HealStatus" },
          "404": { $ref: "#/components/responses/NotFound" },
          "410": { description: "Uploaded source file has expired" },
          ...errorResponses,
        },
      },
      get: {
        tags: ["Topology"],
        summary: "Read healing status",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { $ref: "#/components/responses/HealStatus" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/events": {
      get: {
        tags: ["Topology"],
        summary: "Stream healing lifecycle events",
        description:
          "Authenticated SSE stream with per-job Redis replay via Last-Event-ID. Emits snapshot, progress, completed, failed, and cancelled events, plus heartbeat comments every 20 seconds.",
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: "#/components/parameters/JobId" }],
        responses: {
          "200": {
            description: "Healing lifecycle event stream",
            content: {
              "text/event-stream": {
                schema: { type: "string" },
              },
            },
          },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/cancel": {
      post: {
        tags: ["Topology"],
        summary: "Cancel queued or active healing",
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: "#/components/parameters/JobId" }],
        responses: {
          "200": { $ref: "#/components/responses/HealStatus" },
          "409": { description: "Healing is not cancellable" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/original": {
      get: {
        tags: ["Topology"],
        summary: "Preview original input as GeoJSON",
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: "#/components/parameters/JobId" }],
        responses: {
          "200": {
            description: "Original input converted to GeoJSON",
            content: { "application/geo+json": { schema: { type: "object" } } },
          },
          "410": { description: "Source upload has expired" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/reviews/{issueIndex}": {
      get: {
        tags: ["Topology"],
        summary: "Get the parcel geometry and revision for a manual review",
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: "#/components/parameters/JobId" },
          { name: "issueIndex", in: "path", required: true, schema: { type: "integer", minimum: 0 } },
        ],
        responses: {
          "200": { description: "data contains geometry, revision and confirmed" },
          "404": { $ref: "#/components/responses/NotFound" },
          "409": { description: "Parcel review is unavailable" },
          ...errorResponses,
        },
      },
      patch: {
        tags: ["Topology"],
        summary: "Record a manual-review decision",
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: "#/components/parameters/JobId" },
          {
            name: "issueIndex",
            in: "path",
            required: true,
            schema: { type: "integer", minimum: 0 },
          },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  action: {
                    type: "string",
                    enum: ["approved", "rejected", "manual-edit"],
                  },
                  revision: { type: "string", description: "Required for manual-edit. Use the revision returned by GET." },
                  geometry: { type: "object", description: "Required for manual-edit. A valid Polygon or MultiPolygon." },
                },
                required: ["action"],
              },
            },
          },
        },
        responses: {
          "200": { description: "Review decision saved" },
          "404": { $ref: "#/components/responses/NotFound" },
          "409": { description: "Review is unavailable or the parcel revision has changed" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/export": {
      parameters: [{ $ref: "#/components/parameters/JobId" }],
      post: {
        tags: ["Conversion"],
        security: [{ bearerAuth: [] }],
        summary:
          "Export owned healed output in a selected format and target CRS",
        description:
          "Exports linework from healed or manually reviewed geometry. DXF polylines retain their CAD layer assignments. Source CRS is fixed to EPSG:4326. Up to 5 MiB converts synchronously; larger inputs use the existing conversion queue.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  targetFormat: {
                    type: "string",
                    enum: ["geojson", "shapefile", "dxf"],
                    default: "geojson",
                  },
                  targetCRS: {
                    type: "string",
                    example: "EPSG:32639",
                    default: "EPSG:4326",
                  },
                },
              },
            },
          },
        },
        responses: {
          "200": {
            description:
              "Binary converted file with Content-Disposition and X-Conversion-Result headers",
          },
          "202": {
            description:
              "Conversion job receipt; use GET /convert/{id} and /convert/{id}/download",
          },
          "404": { $ref: "#/components/responses/NotFound" },
          "409": { description: "Healing output is not ready" },
          "410": { description: "Stored output has expired or is unavailable" },
          "413": { description: "Output exceeds conversion limits" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/output": {
      get: {
        tags: ["Topology"],
        summary: "Preview healed GeoJSON",
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: "#/components/parameters/JobId" }],
        responses: {
          "200": {
            description: "Healed GeoJSON",
            content: { "application/geo+json": { schema: { type: "object" } } },
          },
          "409": { description: "Healing has not completed" },
          "410": { description: "Output has expired" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
    "/heal/{jobId}/download": {
      get: {
        tags: ["Topology"],
        summary: "Download healed output",
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: "#/components/parameters/JobId" }],
        responses: {
          "200": {
            description: "GeoJSON linework attachment with polygon rings and lines as MultiLineString",
            content: {
              "application/geo+json": {
                schema: { type: "string", format: "binary" },
              },
            },
          },
          "409": { description: "Healing has not completed" },
          "410": { description: "Output has expired" },
          "404": { $ref: "#/components/responses/NotFound" },
          ...errorResponses,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      refreshCookie: { type: "apiKey", in: "cookie", name: "snapgis_refresh" },
    },
    parameters: {
      JobId: {
        name: "jobId",
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
      },
      FileId: {
        name: "fileId",
        in: "path",
        required: true,
        schema: { type: "string", format: "uuid" },
      },
    },
    schemas: {
      LoginRequest: {
        type: "object",
        properties: {
          phone: {
            type: "string",
            pattern: "^09[0-9]{9}$",
            example: "09123456789",
          },
          password: {
            type: "string",
            format: "password",
            minLength: 8,
            maxLength: 128,
          },
        },
        required: ["phone", "password"],
      },
      RegisterRequest: {
        allOf: [
          { $ref: "#/components/schemas/LoginRequest" },
          {
            type: "object",
            properties: {
              name: { type: "string", minLength: 2, maxLength: 100 },
            },
            required: ["name"],
          },
        ],
      },
      User: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          name: { type: "string" },
          phone: { type: "string" },
          roles: { type: "array", items: { type: "string" } },
          createdAt: { type: "string", format: "date-time" },
        },
        required: ["id", "name", "phone", "roles", "createdAt"],
      },
      AuthResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: {
            type: "object",
            properties: {
              accessToken: {
                type: "string",
                description: "Short-lived Bearer access token",
              },
              user: { $ref: "#/components/schemas/User" },
            },
            required: ["accessToken", "user"],
          },
        },
        required: ["success", "data"],
      },
      Error: {
        type: "object",
        properties: {
          success: { type: "boolean", example: false },
          code: { type: "string", example: "INVALID_REQUEST" },
          message: { type: "string" },
        },
        required: ["success", "code", "message"],
      },
      UploadResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          message: { type: "string" },
          data: {
            type: "object",
            properties: {
              jobId: { type: "string", format: "uuid" },
              userId: { type: "string", format: "uuid" },
              name: { type: "string" },
              status: { type: "string", example: "dry-run-complete" },
              originalName: { type: "string" },
              sizeInBytes: { type: "integer" },
              appliedTolerance: { type: "number" },
              sourceCrs: {
                type: "string",
                description: "Present for CAD uploads",
              },
              outputCrs: { type: "string", enum: ["EPSG:4326"] },
              report: { type: "object", additionalProperties: true },
              heal: {
                type: "object",
                properties: {
                  method: { type: "string" },
                  path: { type: "string" },
                },
              },
            },
            required: ["jobId", "userId", "name", "status", "report", "heal"],
          },
        },
        required: ["success", "data"],
      },
      FileSummary: {
        type: "object",
        properties: {
          id: { type: "string", format: "uuid" },
          name: { type: "string" },
          originalName: { type: "string" },
          sizeInBytes: { type: "integer" },
          uploadedAt: { type: "string", format: "date-time" },
          updatedAt: { type: "string", format: "date-time" },
          status: {
            type: "string",
            enum: [
              "dry-run-complete",
              "queued",
              "processing",
              "completed",
              "failed",
              "unavailable",
            ],
          },
          isHealed: { type: "boolean" },
          issuesFound: { type: "integer", nullable: true },
        },
        required: [
          "id",
          "name",
          "originalName",
          "sizeInBytes",
          "uploadedAt",
          "updatedAt",
          "status",
          "isHealed",
          "issuesFound",
        ],
      },
      DashboardSummaryResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: {
            type: "object",
            properties: {
              plan: {
                type: "object",
                properties: {
                  code: {
                    type: "string",
                    enum: ["starter", "pro", "advanced"],
                  },
                  name: { type: "string", example: "رایگان" },
                  expiresAt: {
                    type: "string",
                    format: "date-time",
                    nullable: true,
                  },
                  remainingDays: { type: "integer", nullable: true },
                },
                required: ["code", "name", "expiresAt", "remainingDays"],
              },
              usage: {
                type: "object",
                properties: {
                  files: { type: "integer", minimum: 0 },
                  identifiedIssues: { type: "integer", minimum: 0 },
                  needsReview: { type: "integer", minimum: 0 },
                  healedIssues: { type: "integer", minimum: 0 },
                },
                required: ["files", "identifiedIssues", "healedIssues", "needsReview"],
              },
            },
            required: ["plan", "usage"],
          },
        },
        required: ["success", "data"],
      },
      FileSummaryResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: { $ref: "#/components/schemas/FileSummary" },
        },
        required: ["success", "data"],
      },
      FileListResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: {
            type: "object",
            properties: {
              items: {
                type: "array",
                items: { $ref: "#/components/schemas/FileSummary" },
              },
              pagination: {
                type: "object",
                properties: {
                  skip: { type: "integer" },
                  limit: { type: "integer" },
                  total: { type: "integer" },
                  hasMore: { type: "boolean" },
                },
                required: ["skip", "limit", "total", "hasMore"],
              },
            },
            required: ["items", "pagination"],
          },
        },
        required: ["success", "data"],
      },
      FileDetailResponse: {
        type: "object",
        properties: {
          success: { type: "boolean", example: true },
          data: {
            allOf: [
              { $ref: "#/components/schemas/FileSummary" },
              {
                type: "object",
                properties: {
                  mimeType: { type: "string" },
                  report: {
                    type: "object",
                    nullable: true,
                    additionalProperties: true,
                  },
                  healing: { type: "object", additionalProperties: true },
                },
                required: ["mimeType", "report", "healing"],
              },
            ],
          },
        },
        required: ["success", "data"],
      },
      HealStatus: {
        type: "object",
        properties: {
          jobId: { type: "string", format: "uuid" },
          dryRunJobId: { type: "string", format: "uuid" },
          status: {
            type: "string",
            enum: [
              "dry-run-complete",
              "queued",
              "processing",
              "completed",
              "failed",
              "cancelled",
            ],
          },
          progress: { type: "number", minimum: 0, maximum: 100 },
          queuedAt: { type: "string", format: "date-time", nullable: true },
          startedAt: { type: "string", format: "date-time", nullable: true },
          completedAt: { type: "string", format: "date-time", nullable: true },
          failedAt: { type: "string", format: "date-time", nullable: true },
          error: { type: "string", nullable: true },
          progressDetail: {
            type: "object",
            nullable: true,
            properties: {
              value: { type: "number", minimum: 0, maximum: 100 },
              stage: {
                type: "string",
                enum: [
                  "parsing",
                  "error-detection",
                  "healing",
                  "report-generation",
                ],
              },
              issueCounts: {
                type: "object",
                properties: {
                  gap: { type: "integer", minimum: 0 },
                  sliver: { type: "integer", minimum: 0 },
                  kink: { type: "integer", minimum: 0 },
                  spike: { type: "integer", minimum: 0 },
                },
                required: ["gap", "sliver", "kink", "spike"],
              },
            },
            required: ["value", "stage", "issueCounts"],
          },
          result: {
            type: "object",
            nullable: true,
            additionalProperties: true,
          },
          links: { type: "object", additionalProperties: { type: "string" } },
        },
        required: [
          "jobId",
          "dryRunJobId",
          "status",
          "progress",
          "progressDetail",
          "links",
        ],
      },
    },
    responses: {
      AuthSuccess: {
        description:
          "Authenticated. Also sets the rotating HttpOnly refresh cookie.",
        headers: { "Set-Cookie": { schema: { type: "string" } } },
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/AuthResponse" },
          },
        },
      },
      HealStatus: {
        description: "Healing lifecycle status",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                success: { type: "boolean", example: true },
                data: { $ref: "#/components/schemas/HealStatus" },
              },
            },
          },
        },
      },
      BadRequest: {
        description: "Invalid request",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Error" },
          },
        },
      },
      Unauthorized: {
        description: "Authentication failed",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Error" },
          },
        },
      },
      NotFound: {
        description: "Job not found or not owned by the authenticated user",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Error" },
          },
        },
      },
      RateLimited: {
        description: "Authentication rate limit exceeded",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Error" },
          },
        },
      },
      InternalError: {
        description: "Unexpected server error",
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Error" },
          },
        },
      },
    },
  },
};
