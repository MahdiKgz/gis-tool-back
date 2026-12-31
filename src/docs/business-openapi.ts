const security = [{ bearerAuth: [] }];
const responses = {
  "200": { description: "Success envelope: { success: true, data }" },
  "400": { description: "Invalid input" },
  "401": { description: "Authentication required" },
  "403": { description: "Admin or active company-owner permission required" },
  "404": { description: "Resource not found or not owned" },
  "409": { description: "Capacity, membership or invitation conflict" },
};
const id = (name: string) => ({
  name,
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});
const body = (properties: object, required: string[]) => ({
  required: true,
  content: {
    "application/json": { schema: { type: "object", required, properties } },
  },
});
const operation = (summary: string) => ({
  tags: ["Business"],
  summary,
  security,
  responses,
});
export const businessPaths = {
  "/business/plans": {
    get: {
      ...operation(
        "Public catalog: starter, pro and advanced (company, manager + 3 employees)",
      ),
      security: [],
    },
  },
  "/business/me": {
    get: operation(
      "Own personal/effective plan, company role and active incoming invitations",
    ),
  },
  "/business/company/spatial-images": {
    get: operation("List the active company's shared spatial images and quota"),
  },
  "/business/company/spatial-images/{imageId}/shared-layers": {
    get: {
      ...operation("Read saved layer definitions from other drawings in the active company"),
      parameters: [id("imageId")],
      description: "Across ready company images. Excludes the caller's current drawing, layer 0, linked copies and geometry.",
    },
  },
  "/business/company/spatial-images/{imageId}/team-preview": {
    get: {
      ...operation("Owner: preview saved drawings of current members and the owner on one ready image"),
      parameters: [id("imageId")],
      description: "Each author has a separate revision, layer catalog and feature list. No review or geometry is changed.",
    },
  },
  "/business/company/spatial-images/{imageId}/drawing/analyze": {
    post: {
      ...operation("Check your current drawing without saving it or changing its review"),
      parameters: [id("imageId")],
      requestBody: { $ref: "#/paths/~1business~1company~1spatial-images~1{imageId}~1drawing/put/requestBody" },
      description: "Returns summary, issueGroups and a private jobId only for repairable drafts. POST /heal/{jobId}, then GET /heal/{jobId}/output. Save approved edits using the drawing PUT.",
    },
  },
  "/business/company/spatial-images/{imageId}/drawing": {
    get: {
      ...operation("Read your cadastral drawing for a ready company image"),
      parameters: [id("imageId")],
    },
    put: {
      ...operation("Save your cadastral drawing with its current revision"),
      parameters: [id("imageId")],
      requestBody: body({
        revision: { type: "integer", minimum: 0 },
        activeLayerId: { type: "string", description: "Required with layers. Must identify a listed layer." },
        layers: {
          type: "array", minItems: 1, maxItems: 601,
          description: "Include layer 0. Up to 100 local definitions plus snapshots of linked layers. IDs and trimmed names must be unique. Omit both layers and activeLayerId for legacy drawings.",
          items: {
            type: "object", required: ["id", "name", "color", "width", "lineType"],
            properties: {
              id: { type: "string", pattern: "^[A-Za-z0-9-]{1,64}$" },
              name: { type: "string", minLength: 1, maxLength: 64 },
              shared: { type: "boolean", enum: [true], description: "A linked company layer with a fallback style" },
              color: { type: "string", pattern: "^#[a-fA-F0-9]{6}$" },
              width: { type: "number", minimum: 0.5, maximum: 12, description: "Screen pixels" },
              lineType: { type: "string", enum: ["solid", "dashed", "dotted", "dash-dot"] },
            },
          },
        },
        columns: {
          type: "array", maxItems: 20, description: "Per-drawing definitions. Requires layers. Send [] to remove the last column.",
          items: { type: "object", required: ["id", "name", "type"], properties: {
            id: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 48 },
            type: { type: "string", enum: ["text", "number", "boolean", "date"] },
          } },
        },
        features: {
          type: "array", maxItems: 500, items: {
            type: "object", required: ["id", "kind", "vertices"], properties: {
              id: { type: "string", maxLength: 64 },
              layerId: { type: "string", description: "References a listed layer. Defaults to layer 0." },
              kind: { type: "string", enum: ["point", "line", "parcel"] },
              boundaryNotes: {
                type: "array", maxItems: 8000,
                description: "Manual corrections on parcel edges only. Keys must be unique per parcel. The limit applies to all parcels in the drawing.",
                items: { type: "object", additionalProperties: false, required: ["key", "direction", "neighbor", "basis"],
                  properties: {
                    key: { type: "string", description: "UTM zone and hemisphere plus clockwise endpoints in 10 micrometre units", example: "39N:50000000000,390000000000:50001000000,390000000000" },
                    direction: { type: "string", enum: ["N", "E", "S", "W"] },
                    neighbor: { type: "string", minLength: 1, maxLength: 120 },
                    basis: { type: "string", minLength: 1, maxLength: 320, description: "Observed adjacency at edit time, used for re-review after changes." },
                  },
                },
              },
              attributes: { type: "object", description: "Cell values keyed by column UUID. Omit empty values. Dates use YYYY-MM-DD.", additionalProperties: true },
              vertices: {
                type: "array", minItems: 1, maxItems: 1000,
                items: { type: "array", minItems: 2, maxItems: 2, items: { type: "number" } },
              },
            },
          },
        },
      }, ["revision", "features"]),
    },
  },
  "/business/company/spatial-images/{imageId}/drawings": {
    get: operation("Owner: list member drawings for a ready company image, with review and topology status"),
  },
  "/business/company/spatial-images/{imageId}/drawings/{userId}": {
    get: operation("Owner: read one current member drawing for map review"),
  },
  "/business/company/spatial-images/{imageId}/drawings/{userId}/review": {
    patch: operation("Owner: approve or reject an exact drawing revision"),
  },
  "/business/company/spatial-images/{imageId}/drawings/{userId}/analyze": {
    post: operation("Owner: run the topology dry-run against an exact drawing revision"),
  },
  "/business/company/spatial-images/{imageId}/drawings/{userId}/apply-repair": {
    post: operation("Owner: apply the completed healing output if the drawing revision is still current"),
  },
  "/business/company/spatial-images/presign": {
    post: {
      ...operation("Reserve a company image slot and sign a size-bound MinIO POST"),
      requestBody: body({
        fileName: { type: "string", maxLength: 255, example: "orthophoto.tiff" },
        size: { type: "integer", format: "int64", minimum: 1, maximum: 5368709120 },
      }, ["fileName", "size"]),
      responses: { ...responses, "201": { description: "Reservation ID, URL, signed form fields and expiry" } },
    },
  },
  "/business/company/spatial-images/{imageId}/complete": {
    post: {
      ...operation("Confirm the direct upload and schedule map tile preparation"),
      parameters: [id("imageId")],
      responses: { ...responses, "202": { description: "Image status" } },
    },
  },
  "/business/company/spatial-images/{imageId}/preview": {
    get: {
      ...operation("Sign a short-lived Range-readable PMTiles URL for a ready image"),
      parameters: [id("imageId")],
    },
  },
  "/business/company/spatial-images/{imageId}": {
    delete: {
      ...operation("Delete a spatial image as its uploader or the company owner"),
      parameters: [id("imageId")],
    },
  },
  "/business/admin/users": {
    get: {
      ...operation(
        "Admin: search/filter accounts with cumulative upload usage and retained file counts",
      ),
      parameters: [
        {
          name: "search",
          in: "query",
          schema: { type: "string", maxLength: 100 },
        },
        {
          name: "plan",
          in: "query",
          schema: { type: "string", enum: ["starter", "pro", "advanced"] },
        },
        {
          name: "role",
          in: "query",
          description:
            "Membership in the roles array; an account can have multiple roles. Empty value means no filter.",
          schema: { type: "string", enum: ["user", "writer", "admin"] },
        },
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
      ],
    },
  },
  "/business/admin/users/{userId}": {
    get: {
      ...operation(
        "Admin: account with cumulative upload usage and latest 10 retained files (safe metadata only)",
      ),
      parameters: [id("userId")],
    },
    patch: {
      ...operation(
        "Admin: update name and Iranian mobile number; returns the full account list item; extra fields rejected",
      ),
      parameters: [id("userId")],
      requestBody: {
        ...body(
          {
            name: { type: "string", minLength: 2, maxLength: 100 },
            phone: { type: "string", example: "09123456789" },
          },
          ["name", "phone"],
        ),
      },
      responses: {
        ...responses,
        "409": { description: "Phone already belongs to another account" },
      },
    },
  },
  "/business/admin/reports": {
    get: {
      ...operation(
        "Admin: aggregate system report, UTC upload-date buckets including deleted history; current account/company/plan snapshot",
      ),
      description:
        "Defaults to the last 30 UTC calendar days. Inclusive from/to, maximum 366 days. Completed/failed counts represent current status of uploads created in the period, not completion event timestamps. Recent failures only include retained files; no stack traces, object keys or internal paths. See Admin_Management.md for the response contract.",
      parameters: ["from", "to"].map((name) => ({
        name,
        in: "query",
        schema: { type: "string", format: "date" },
      })),
    },
  },
  "/business/admin/users/{userId}/plan": {
    patch: {
      ...operation(
        "Admin: assign a plan and record the change in an audit log",
      ),
      parameters: [id("userId")],
      requestBody: body(
        { planCode: { type: "string", enum: ["starter", "pro", "advanced"] } },
        ["planCode"],
      ),
    },
  },
  "/business/admin/users/{userId}/writer-role": {
    patch: {
      ...operation("Admin: grant or revoke article publishing access"),
      parameters: [id("userId")],
      requestBody: body({ enabled: { type: "boolean" } }, ["enabled"]),
    },
  },
  "/business/company": {
    get: operation(
      "Owner: cumulative company and current-member activity, seats and invitations",
    ),
    patch: {
      ...operation("Owner: rename company"),
      requestBody: body(
        { name: { type: "string", minLength: 2, maxLength: 150 } },
        ["name"],
      ),
    },
  },
  "/business/company/lookup": {
    post: {
      ...operation(
        "Active owner: review a registered colleague by exact phone before confirming",
      ),
      requestBody: body({ phone: { type: "string", example: "09123456789" } }, [
        "phone",
      ]),
      responses: {
        ...responses,
        "429": { description: "Phone lookup rate limit exceeded" },
      },
    },
  },
  "/business/company/members": {
    post: {
      ...operation(
        "Active owner: invite a reviewed colleague; membership requires invitee acceptance; pending invites reserve a seat for 7 days",
      ),
      requestBody: body(
        {
          userId: { type: "string", format: "uuid" },
        },
        ["userId"],
      ),
      responses: {
        ...responses,
        "201": {
          description:
            "Created invitation: data { id, mode: invite }. Legacy direct-add requests are rejected.",
        },
      },
    },
  },
  "/business/company/members/{userId}": {
    delete: {
      ...operation(
        "Owner removes colleague, or colleague leaves; historical activity retained",
      ),
      parameters: [id("userId")],
    },
  },
  "/business/company/invitations/{invitationId}": {
    delete: {
      ...operation("Owner revokes a pending invitation and releases its seat"),
      parameters: [id("invitationId")],
    },
  },
  "/business/invitations/{invitationId}/respond": {
    post: {
      ...operation("Invitee accepts or declines an invitation"),
      parameters: [id("invitationId")],
      requestBody: body(
        { action: { type: "string", enum: ["accept", "decline"] } },
        ["action"],
      ),
      responses: { ...responses, "410": { description: "Invitation expired" } },
    },
  },
};
